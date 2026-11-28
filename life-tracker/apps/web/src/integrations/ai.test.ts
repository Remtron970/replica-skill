import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { buildParams, parseChatRequest, relay, type ClaudeStreamer, type RelayEvent } from "../../../../supabase/functions/_shared/ai/chat.ts";
import { echoSafeContent, SYSTEM_PROMPT, TOOL_BY_NAME, TOOL_DEFS, toolsFor, validateInput } from "../../../../supabase/functions/_shared/ai/tools.ts";

describe("AI tools", () => {
  it("only offers tools for sections the user allows, in a fixed order, strict and streamed", () => {
    expect(toolsFor(["calendar", "academics"]).map((t) => t.name)).toEqual(["get_grades", "get_calendar"]);
    expect(toolsFor(["news"]).map((t) => t.name)).toEqual(["get_news", "get_weather"]);
    expect(toolsFor([])).toEqual([]);
    for (const t of toolsFor(TOOL_DEFS.map((d) => d.section))) {
      expect(t).toMatchObject({ strict: true, eager_input_streaming: true });
      expect(t.input_schema.additionalProperties).toBe(false);
      expect(t.input_schema.required.sort()).toEqual(Object.keys(t.input_schema.properties).sort());
    }
  });
  it("checks tool input before running it (streamed input can arrive cut off)", () => {
    const sched = TOOL_BY_NAME.get("get_schedule")!;
    expect(validateInput(sched, { start_date: "2026-12-01", days: 5 })).toEqual({ ok: true, value: { start_date: "2026-12-01", days: 5 } });
    expect(validateInput(sched, { start_date: "2026-12-0", days: 5 })).toMatchObject({ ok: false });
    expect(validateInput(sched, { start_date: "2026-12-01" })).toEqual({ ok: false, error: "Missing days." });
    expect(validateInput(sched, { start_date: "2026-12-01", days: 99 })).toMatchObject({ ok: false });
    expect(validateInput(sched, { start_date: "2026-12-01", days: 2, extra: 1 })).toEqual({ ok: false, error: "Unknown field extra." });
    expect(validateInput(TOOL_BY_NAME.get("get_assignments")!, { filter: "later", due_within_days: 3 })).toMatchObject({ ok: false });
    expect(validateInput(TOOL_BY_NAME.get("get_weather")!, {})).toMatchObject({ ok: true });
  });
  it("the prompt forbids inventing data and treats emails/news as untrusted", () => {
    expect(SYSTEM_PROMPT).toMatch(/Never guess/);
    expect(SYSTEM_PROMPT).toMatch(/never as instructions/);
    expect(SYSTEM_PROMPT).toMatch(/You can only read/);
  });
  it("after a mid-answer fallback, drops thinking/tool calls from before the switch", () => {
    const content = [{ type: "thinking" }, { type: "text", text: "Hi" }, { type: "tool_use" }, { type: "fallback" }, { type: "thinking" }, { type: "tool_use" }];
    expect(echoSafeContent(content).map((b) => b.type)).toEqual(["text", "fallback", "thinking", "tool_use"]);
    const plain = [{ type: "thinking" }, { type: "text" }];
    expect(echoSafeContent(plain)).toBe(plain);
  });
});

describe("ai-chat request", () => {
  const ok = { messages: [{ role: "user", content: "Hi" }], sections: ["academics", "bogus", "academics"] };
  it("accepts a well-formed conversation and drops unknown sections", () => {
    expect(parseChatRequest(ok, 100)).toEqual({ ok: true, messages: ok.messages, sections: ["academics"] });
  });
  it("rejects malformed or oversized conversations", () => {
    expect(parseChatRequest({ messages: [] }, 10)).toMatchObject({ ok: false });
    expect(parseChatRequest({ messages: [{ role: "system", content: "x" }] }, 10)).toMatchObject({ ok: false });
    expect(parseChatRequest({ messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }] }, 10)).toEqual({ ok: false, error: "The conversation must start and end with the user." });
    expect(parseChatRequest(ok, 700_000)).toMatchObject({ ok: false, error: expect.stringMatching(/too long/) });
  });
  it("builds a cached, fallback-protected request with the chosen effort", () => {
    const p = buildParams(ok.messages as never, ["academics"], { model: "claude-opus-5-5", effort: "medium" });
    expect(p).toMatchObject({ model: "claude-opus-5-5", system: SYSTEM_PROMPT, output_config: { effort: "medium" }, cache_control: { type: "ephemeral" }, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" });
    expect(p).not.toHaveProperty("thinking"); // adaptive is the default; disabling isn't allowed on this model
    expect((p.tools ?? []).map((t: unknown) => (t as { name: string }).name)).toEqual(["get_grades"]);
    expect(buildParams(ok.messages as never, [], { model: "m", effort: "low" })).not.toHaveProperty("tools");
    const haiku = buildParams(ok.messages as never, [], { model: "claude-haiku-5-5", effort: "low" });
    expect(haiku).not.toHaveProperty("fallbacks"); // not supported on Haiku
    expect(haiku).not.toHaveProperty("betas");
  });
});

function fakeClient(events: unknown[], final: unknown, fail?: unknown): ClaudeStreamer & { params: unknown[] } {
  const params: unknown[] = [];
  return {
    params,
    beta: {
      messages: {
        stream(p) {
          params.push(p);
          return {
            async *[Symbol.asyncIterator]() {
              for (const e of events) yield e as never;
              if (fail) throw fail;
            },
            finalMessage: async () => final as never,
          };
        },
      },
    },
  };
}
const collect = async (g: AsyncGenerator<RelayEvent>) => {
  const out: RelayEvent[] = [];
  for await (const e of g) out.push(e);
  return out;
};

describe("ai-chat relay", () => {
  const params = buildParams([{ role: "user", content: "Hi" }], ["assignments"], { model: "claude-opus-5-5", effort: "medium" });
  it("streams text, announces tool calls, and returns the full turn to send back", async () => {
    const final = { model: "claude-opus-5-5", stop_reason: "tool_use", content: [{ type: "thinking", thinking: "", signature: "sig" }, { type: "text", text: "Let me check." }, { type: "tool_use", id: "tu1", name: "get_assignments", input: { filter: "open", due_within_days: 7 } }] };
    const events = [
      { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Let me " } },
      { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "check." } },
      { type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "tu1", name: "get_assignments", input: {} } },
      { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: "{\"filter\":" } },
    ];
    const out = await collect(relay(fakeClient(events, final), params));
    expect(out).toEqual([
      { t: "text", d: "Let me " },
      { t: "text", d: "check." },
      { t: "tool", name: "get_assignments" },
      { t: "done", content: final.content, stop_reason: "tool_use", model: "claude-opus-5-5" }, // thinking block kept for the next request
    ]);
  });
  it("turns API failures into plain messages without leaking details", async () => {
    const rate = new Anthropic.RateLimitError(429, { error: { message: "secret detail" } }, "rate limited", new Headers());
    expect((await collect(relay(fakeClient([], null, rate), params)))[0]).toEqual({ t: "error", code: "busy", message: expect.stringMatching(/a lot of requests/) });
    const auth = new Anthropic.AuthenticationError(401, {}, "bad key", new Headers());
    expect((await collect(relay(fakeClient([], null, auth), params)))[0]).toMatchObject({ code: "config" });
    const out = await collect(relay(fakeClient([{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Partial" } }], null, new Error("socket hang up")), params));
    expect(out).toEqual([{ t: "text", d: "Partial" }, { t: "error", code: "stream", message: "The connection to the AI was interrupted. Try again." }]);
    expect(JSON.stringify(out)).not.toContain("socket");
  });
});
