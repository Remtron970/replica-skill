/**
 * The ai-chat relay: checks a request from the app, asks Claude (streaming), and
 * turns the stream into small events for the app. Tools run in the app, so this
 * returns after each model turn; the app sends tool results back in a new request.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageStreamParams } from "@anthropic-ai/sdk/resources/beta/messages";
import { AI_SECTIONS, echoSafeContent, SYSTEM_PROMPT, toolsFor } from "./tools.ts";

export const DEFAULT_CHAT_MODEL = "claude-opus-5-5";
export const EFFORTS = ["low", "medium", "high"] as const;
/** Models that accept server-side refusal fallbacks (Haiku does not). */
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1"]);
export type Effort = (typeof EFFORTS)[number];
const MAX_BODY_CHARS = 600_000;
const MAX_MESSAGES = 160;

export type ChatMessage = Anthropic.Beta.BetaMessageParam;

export type RelayEvent =
  | { t: "text"; d: string }
  | { t: "tool"; name: string }
  | { t: "done"; content: unknown[]; stop_reason: string | null; model: string }
  | { t: "error"; code: "busy" | "overloaded" | "config" | "request" | "service" | "stream"; message: string };

export function parseChatRequest(body: unknown, rawLength: number): { ok: true; messages: ChatMessage[]; sections: string[] } | { ok: false; error: string } {
  if (rawLength > MAX_BODY_CHARS) return { ok: false, error: "This conversation is too long. Start a new one." };
  const b = body as { messages?: unknown; sections?: unknown } | null;
  if (!b || !Array.isArray(b.messages) || !b.messages.length) return { ok: false, error: "No messages." };
  if (b.messages.length > MAX_MESSAGES) return { ok: false, error: "This conversation is too long. Start a new one." };
  for (const m of b.messages as { role?: unknown; content?: unknown }[]) {
    if (!m || (m.role !== "user" && m.role !== "assistant") || !(typeof m.content === "string" || Array.isArray(m.content))) return { ok: false, error: "Malformed message." };
  }
  const msgs = b.messages as ChatMessage[];
  if (msgs[0].role !== "user" || msgs[msgs.length - 1].role !== "user") return { ok: false, error: "The conversation must start and end with the user." };
  const sections = Array.isArray(b.sections) ? [...new Set(b.sections.filter((s): s is string => typeof s === "string" && (AI_SECTIONS as readonly string[]).includes(s)))] : [];
  return { ok: true, messages: msgs, sections };
}

export function buildParams(messages: ChatMessage[], sections: string[], opts: { model: string; effort: Effort }): BetaMessageStreamParams {
  const tools = toolsFor(sections);
  return {
    model: opts.model,
    max_tokens: 16000,
    system: SYSTEM_PROMPT,
    ...(tools.length ? { tools } : {}),
    messages,
    output_config: { effort: opts.effort },
    // Same system prompt and tools on every turn, so they're cached.
    cache_control: { type: "ephemeral" },
    // If the model declines on a safety classifier, the API retries on a fallback model.
    ...(FALLBACK_MODELS.has(opts.model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
  };
}

/** What we need from the SDK (lets tests use a fake). */
export interface StreamLike extends AsyncIterable<Anthropic.Beta.BetaRawMessageStreamEvent> {
  finalMessage(): Promise<Anthropic.Beta.BetaMessage>;
}
export interface ClaudeStreamer {
  beta: { messages: { stream(params: BetaMessageStreamParams): StreamLike } };
}

function errorEvent(e: unknown): RelayEvent {
  if (e instanceof Anthropic.APIError) {
    if (e.status === 429) return { t: "error", code: "busy", message: "The AI is getting a lot of requests right now. Try again in a minute." };
    if (e.status === 529 || (e.status ?? 0) >= 500) return { t: "error", code: "overloaded", message: "The AI service is having trouble right now. Try again shortly." };
    if (e.status === 401 || e.status === 403) return { t: "error", code: "config", message: "The server's AI key isn't working. Check ANTHROPIC_API_KEY (docs/SETUP_AI.md)." };
    if (e.status === 400 || e.status === 413) return { t: "error", code: "request", message: "The AI couldn't read this conversation. Start a new one." };
    return { t: "error", code: "service", message: "The AI service returned an error. Try again." };
  }
  // Connection drops and unparseable streamed tool input: safe to retry the same request.
  return { t: "error", code: "stream", message: "The connection to the AI was interrupted. Try again." };
}

export async function* relay(client: ClaudeStreamer, params: BetaMessageStreamParams): AsyncGenerator<RelayEvent> {
  try {
    const stream = client.beta.messages.stream(params);
    for await (const ev of stream) {
      if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") yield { t: "text", d: ev.delta.text };
      else if (ev.type === "content_block_start" && ev.content_block.type === "tool_use") yield { t: "tool", name: ev.content_block.name };
    }
    const msg = await stream.finalMessage();
    yield { t: "done", content: echoSafeContent(msg.content as unknown as { type: string }[]), stop_reason: msg.stop_reason, model: msg.model };
  } catch (e) {
    yield errorEvent(e);
  }
}
