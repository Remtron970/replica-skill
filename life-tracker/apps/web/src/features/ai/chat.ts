/**
 * One question to Life Tracker AI: send → (run tools on the device → send results)* → answer.
 * The conversation is kept exactly as the API returned it (thinking blocks
 * included) and only ever appended to.
 */
import type { BetaContentBlockParam, BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages";
import type { AiSection } from "../../../../../supabase/functions/_shared/ai/tools.ts";
import { appContext, runTool, type AiData } from "./tools";

export type ApiMessage = BetaMessageParam;
export interface TurnResult {
  content: { type: string; [k: string]: unknown }[];
  stop_reason: string | null;
  model: string;
}
export interface SendError {
  error: string;
  /** e.g. rate limits or interruptions: trying again later may work */
  retryable: boolean;
}
export interface Callbacks {
  onText: (delta: string) => void;
  onTool: (name: string) => void;
}
export type Send = (messages: ApiMessage[], sections: AiSection[], cb: Callbacks) => Promise<TurnResult | SendError>;

export interface AskResult {
  history: ApiMessage[];
  /** Shown instead of an answer. */
  notice?: { kind: "error" | "refusal" | "limit"; text: string; retryable?: boolean };
}

const MAX_ROUNDS = 8;
const toolUses = (content: TurnResult["content"]) => content.filter((b) => b.type === "tool_use") as unknown as { id: string; name: string; input: unknown }[];

export async function ask(history: ApiMessage[], question: string, deps: { send: Send; data: () => AiData; allowed: Set<AiSection>; now?: () => Date; cb: Callbacks }): Promise<AskResult> {
  const now = deps.now ?? (() => new Date());
  const sections = [...deps.allowed];
  const msgs: ApiMessage[] = [...history, { role: "user", content: [{ type: "text", text: appContext(deps.data(), deps.allowed, now()) }, { type: "text", text: question.trim().slice(0, 4000) }] }];
  for (let round = 1; ; round++) {
    const res = await deps.send(msgs, sections, deps.cb);
    if ("error" in res) return { history, notice: { kind: "error", text: res.error, retryable: res.retryable } };
    const calls = toolUses(res.content);
    if (res.stop_reason === "refusal") {
      // A refusal can cut a tool call off mid-input: don't keep that turn (or this question).
      return { history, notice: { kind: "refusal", text: "The AI can't help with that request. Try asking another way." } };
    }
    msgs.push({ role: "assistant", content: res.content as unknown as BetaContentBlockParam[] });
    if (!calls.length) return { history: msgs };
    let results: BetaContentBlockParam[];
    if (res.stop_reason === "max_tokens") {
      // The last tool call's input may be cut off: don't run it, let the model retry.
      results = calls.map((c) => ({ type: "tool_result", tool_use_id: c.id, is_error: true, content: "The tool input was cut off. Call it again with shorter input." }));
    } else if (round >= MAX_ROUNDS) {
      results = calls.map((c) => ({ type: "tool_result", tool_use_id: c.id, is_error: true, content: "Lookup limit reached for this question. Answer now with what you already have, and say if something is missing." }));
    } else {
      const data = deps.data();
      results = (await Promise.all(calls.map((c) => runTool(c, data, deps.allowed, now())))) as BetaContentBlockParam[];
    }
    // All results for one turn go back together, in one message.
    msgs.push({ role: "user", content: results });
    if (round > MAX_ROUNDS) return { history: msgs.slice(0, -2), notice: { kind: "limit", text: "That needed too many lookups. Try a more specific question." } };
  }
}

export interface Bubble {
  role: "user" | "assistant";
  text: string;
}

/** What the user sees: their questions and the AI's text (context and tool traffic hidden). */
export function transcript(history: ApiMessage[]): Bubble[] {
  const out: Bubble[] = [];
  for (const m of history) {
    if (m.role !== "user" && m.role !== "assistant") continue;
    const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content }] : (m.content as { type: string; text?: string }[]);
    const texts = blocks.filter((b) => b.type === "text" && b.text && !b.text.startsWith("<app_context>")).map((b) => b.text as string);
    if (!texts.length) continue;
    const text = texts.join(m.role === "assistant" ? "\n\n" : "\n");
    const last = out[out.length - 1];
    if (m.role === "assistant" && last?.role === "assistant") last.text += `\n\n${text}`;
    else out.push({ role: m.role, text });
  }
  return out;
}
