import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS } from "../../lib/sync";
import { ask, transcript, type ApiMessage, type Send, type TurnResult } from "./chat";
import { appContext, runTool, type AiData } from "./tools";
import { readEvents } from "./transport";
import type { AiSection } from "../../../../../supabase/functions/_shared/ai/tools.ts";

const base = { clientUpdatedAt: 1, deleted: false, source: "manual" as const, externalId: null };
const NOW = new Date(2026, 11, 1, 7, 30); // Tue 1 Dec 2026, 7:30 AM local
function data(over: Partial<AiData> = {}): AiData {
  return {
    prefs: { ...DEFAULT_PREFS, name: "Remy" }, terms: [], scales: [], courses: [], categories: [], items: [], pastCourses: [], dayTypes: [], blocks: [], exceptions: [],
    assignments: [], emails: [], health: [], weights: [], events: [], tasks: [], habits: [], habitLogs: [], goals: [], goalEntries: [], news: [], signedIn: true,
    weather: async () => ({ weather: null, alerts: null, error: "offline" }),
    ...over,
  };
}
const ALL = new Set<AiSection>(["academics", "schedule", "assignments", "email", "health", "news", "calendar", "productivity"]);
const parse = (r: { content: string }) => JSON.parse(r.content);

describe("AI tools on the device", () => {
  const d = data({
    courses: [{ ...base, id: "c1", termId: null, name: "Chemistry", teacher: "Dr. Novak", room: "", color: "blue", credits: 1, level: "honors", gradingMode: "points", manualPercent: null, scaleId: null, archived: false }] as never,
    items: [{ ...base, id: "i1", courseId: "c1", categoryId: null, title: "Lab 4", earned: 18, possible: 20, gradedOn: "2026-11-30", dueOn: null, excused: false, missing: false, notes: "" }] as never,
    assignments: [
      { ...base, id: "a1", courseId: "c1", title: "Lab report", description: "", dueAt: new Date(2026, 11, 2, 12).toISOString(), dueHasTime: false, priority: "high", status: "todo", completedAt: null, submitted: false, url: null, reminderMinutes: null, source: "canvas" },
      { ...base, id: "a2", courseId: null, title: "Old essay", description: "", dueAt: new Date(2026, 10, 28, 9).toISOString(), dueHasTime: true, priority: "normal", status: "todo", completedAt: null, submitted: false, url: null, reminderMinutes: null },
      { ...base, id: "a3", courseId: null, title: "Done thing", description: "", dueAt: new Date(2026, 11, 3).toISOString(), dueHasTime: true, priority: "normal", status: "done", completedAt: null, submitted: false, url: null, reminderMinutes: null },
    ] as never,
    events: [{ ...base, id: "e1", title: "Dentist", startsAt: new Date(2026, 11, 1, 15, 45).toISOString(), endsAt: new Date(2026, 11, 1, 16, 30).toISOString(), allDay: false, location: "Main St", notes: null, calendarName: null, url: null, repeat: "none", repeatUntil: null, reminderMinutes: null }] as never,
  });

  it("grades: classes with percent, letter and GPA from the user's data", async () => {
    const g = parse(await runTool({ id: "t1", name: "get_grades", input: { include_recent: true } }, d, ALL, NOW));
    expect(g.classes[0]).toMatchObject({ name: "Chemistry", percent: 90, missing: 0 });
    expect(g.recent_grades[0]).toMatchObject({ class: "Chemistry", title: "Lab 4", score: "18/20", percent: 90 });
  });

  it("assignments: open includes overdue, sorted, with local due times", async () => {
    const a = parse(await runTool({ id: "t2", name: "get_assignments", input: { filter: "open", due_within_days: 7 } }, d, ALL, NOW));
    expect(a.map((x: { title: string; status: string }) => [x.title, x.status])).toEqual([["Old essay", "overdue"], ["Lab report", "to do"]]);
    expect(a[1]).toMatchObject({ class: "Chemistry", due: { date: "2026-12-02", weekday: "Wednesday", time: "end of day" }, source: "canvas" });
  });

  it("calendar: events in a range with local times", async () => {
    const c = parse(await runTool({ id: "t3", name: "get_calendar", input: { start_date: "2026-12-01", days: 1 } }, d, ALL, NOW));
    expect(c).toEqual([{ title: "Dentist", start: { date: "2026-12-01", weekday: "Tuesday", time: "3:45 PM" }, end: "4:30 PM", location: "Main St", calendar: "Life Tracker", repeats: null }]);
  });

  it("says plainly when a source has no data, instead of returning nothing", async () => {
    expect(parse(await runTool({ id: "t4", name: "get_email_summaries", input: { days: 3, category: "all" } }, d, ALL, NOW)).status).toMatch(/Gmail isn't connected/);
    expect(parse(await runTool({ id: "t5", name: "get_schedule", input: { start_date: "2026-12-01", days: 1 } }, d, ALL, NOW)).status).toMatch(/isn't set up/);
    expect(parse(await runTool({ id: "t6", name: "get_weather", input: {} }, d, ALL, NOW)).status).toMatch(/No city chosen/);
  });

  it("enforces the user's AI permissions and checks inputs", async () => {
    const off = await runTool({ id: "t7", name: "get_health_summary", input: { days: 7 } }, d, new Set<AiSection>(["academics"]), NOW);
    expect(off).toMatchObject({ is_error: true, content: expect.stringMatching(/turned off for the AI/) });
    const bad = await runTool({ id: "t8", name: "get_calendar", input: { start_date: "2026-12", days: 1 } }, d, ALL, NOW);
    expect(bad).toMatchObject({ is_error: true });
    expect(JSON.parse(bad.content).INVALID_INPUT).toMatch(/YYYY-MM-DD/);
    expect(await runTool({ id: "t9", name: "delete_everything", input: {} }, d, ALL, NOW)).toMatchObject({ is_error: true });
  });

  it("health weight stays private unless weight tracking is on", async () => {
    const h = data({ health: [{ ...base, id: "h1", source: "shortcut", day: "2026-12-01", steps: 4000, distanceKm: 3, activeEnergyKcal: null, exerciseMinutes: 20 }] as never, weights: [{ ...base, id: "w1", measuredAt: "2026-11-30T12:00:00Z", weightKg: 60 }] as never });
    expect(parse(await runTool({ id: "t10", name: "get_health_summary", input: { days: 7 } }, h, ALL, NOW)).weight).toMatch(/not tracked/);
  });

  it("the context block lists every section with its status and which are off", () => {
    const ctx = appContext(d, new Set<AiSection>(["academics", "calendar"]), NOW);
    expect(ctx).toMatch(/^<app_context>\nNow: Tuesday, 2026-12-01 7:30 AM/);
    expect(ctx).toContain("- Grades & GPA: 1 classes, 1 with grades");
    expect(ctx).toContain("- Email summaries: TURNED OFF by the user for the AI");
    expect(ctx).toContain("- Calendar: 1 events (sources: manual)");
  });
});

describe("asking the AI", () => {
  const d = data();
  const turn = (content: TurnResult["content"], stop_reason = "end_turn"): TurnResult => ({ content, stop_reason, model: "claude-opus-5-5" });

  it("runs requested tools on the device, sends all results back together, and keeps every block", async () => {
    const sent: ApiMessage[][] = [];
    const replies = [
      turn([{ type: "thinking", thinking: "", signature: "s1" }, { type: "tool_use", id: "tu1", name: "get_calendar", input: { start_date: "2026-12-01", days: 1 } }, { type: "tool_use", id: "tu2", name: "get_productivity", input: {} }], "tool_use"),
      turn([{ type: "text", text: "Nothing on your calendar today." }]),
    ];
    const send: Send = async (m) => (sent.push(structuredClone(m)), replies.shift()!);
    const tools: string[] = [];
    const r = await ask([], "What's on today?", { send, data: () => d, allowed: ALL, now: () => NOW, cb: { onText: () => {}, onTool: (n) => tools.push(n) } });
    expect(sent).toHaveLength(2);
    expect(r.history).toHaveLength(4);
    expect((r.history[1].content as unknown[])[0]).toEqual({ type: "thinking", thinking: "", signature: "s1" }); // passed back unchanged
    const results = r.history[2].content as { type: string; tool_use_id: string }[];
    expect(results.map((x) => [x.type, x.tool_use_id])).toEqual([["tool_result", "tu1"], ["tool_result", "tu2"]]);
    expect(sent[1].slice(0, 2)).toEqual(r.history.slice(0, 2)); // history only grows; earlier turns are sent back unchanged
    expect(transcript(r.history)).toEqual([{ role: "user", text: "What's on today?" }, { role: "assistant", text: "Nothing on your calendar today." }]);
  });

  it("a refusal doesn't leave a half-finished turn in the conversation", async () => {
    const prior: ApiMessage[] = [{ role: "user", content: "hi" }, { role: "assistant", content: [{ type: "text", text: "Hello" }] }];
    const send: Send = async () => turn([{ type: "tool_use", id: "x", name: "get_grades", input: {} }], "refusal");
    const r = await ask(prior, "something", { send, data: () => d, allowed: ALL, now: () => NOW, cb: { onText: () => {}, onTool: () => {} } });
    expect(r.history).toBe(prior);
    expect(r.notice?.kind).toBe("refusal");
  });

  it("doesn't run a tool whose input was cut off; errors keep the conversation as it was", async () => {
    const replies = [turn([{ type: "tool_use", id: "cut", name: "get_schedule", input: { start_date: "2026-12-01" } }], "max_tokens"), turn([{ type: "text", text: "Done." }])];
    const r = await ask([], "Schedule?", { send: async () => replies.shift()!, data: () => d, allowed: ALL, now: () => NOW, cb: { onText: () => {}, onTool: () => {} } });
    expect((r.history[2].content as { is_error: boolean; content: string }[])[0]).toMatchObject({ is_error: true, content: expect.stringMatching(/cut off/) });
    const failed = await ask([], "Hi", { send: async () => ({ error: "Busy", retryable: true }), data: () => d, allowed: ALL, now: () => NOW, cb: { onText: () => {}, onTool: () => {} } });
    expect(failed).toEqual({ history: [], notice: { kind: "error", text: "Busy", retryable: true } });
  });

  it("stops looking things up after 8 rounds and asks for an answer", async () => {
    let n = 0;
    const send: Send = async (m) => {
      n++;
      const last = m[m.length - 1].content as { content?: string }[];
      if (Array.isArray(last) && last[0]?.content?.startsWith?.("Lookup limit")) return turn([{ type: "text", text: "Here's what I have." }]);
      return turn([{ type: "tool_use", id: `t${n}`, name: "get_productivity", input: {} }], "tool_use");
    };
    const r = await ask([], "Loop", { send, data: () => d, allowed: ALL, now: () => NOW, cb: { onText: () => {}, onTool: () => {} } });
    expect(n).toBe(9);
    expect(transcript(r.history).at(-1)!.text).toBe("Here's what I have.");
  });
});

describe("reading the stream", () => {
  const stream = (lines: string[]) =>
    new ReadableStream<Uint8Array>({
      start(c) {
        const enc = new TextEncoder();
        const all = lines.join("");
        // Split mid-line to make sure partial chunks are handled.
        c.enqueue(enc.encode(all.slice(0, 7)));
        c.enqueue(enc.encode(all.slice(7)));
        c.close();
      },
    });
  it("passes text and tool names along and returns the final turn", async () => {
    const texts: string[] = [];
    const tools: string[] = [];
    const r = await readEvents(stream(['{"t":"text","d":"Hel"}\n', '{"t":"text","d":"lo"}\n', '{"t":"tool","name":"get_grades"}\n', '{"t":"done","content":[{"type":"text","text":"Hello"}],"stop_reason":"end_turn","model":"m"}\n']), { onText: (d) => texts.push(d), onTool: (n) => tools.push(n) });
    expect(texts.join("")).toBe("Hello");
    expect(tools).toEqual(["get_grades"]);
    expect(r).toEqual({ content: [{ type: "text", text: "Hello" }], stop_reason: "end_turn", model: "m" });
  });
  it("reports server errors and cut-off streams", async () => {
    expect(await readEvents(stream(['{"t":"error","code":"config","message":"Key bad"}\n']), { onText: () => {}, onTool: () => {} })).toEqual({ error: "Key bad", retryable: false });
    expect(await readEvents(stream(['{"t":"text","d":"Hi"}\n']), { onText: () => {}, onTool: () => {} })).toMatchObject({ retryable: true });
  });
});
