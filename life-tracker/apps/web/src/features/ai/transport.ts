import type { AiSection } from "../../../../../supabase/functions/_shared/ai/tools.ts";
import { supabase } from "../../lib/supabase";
import type { ApiMessage, Callbacks, SendError, TurnResult } from "./chat";

const FN_URL = () => `${(import.meta.env.VITE_SUPABASE_URL as string).replace(/\/+$/, "")}/functions/v1/ai-chat`;

/** Sends one turn to the ai-chat function and reads its streamed answer. */
export async function sendToServer(messages: ApiMessage[], sections: AiSection[], cb: Callbacks, signal?: AbortSignal): Promise<TurnResult | SendError> {
  if (!supabase) return { error: "The AI needs cloud sync, which isn't set up.", retryable: false };
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { error: "Sign in to use the AI.", retryable: false };
  let res: Response;
  try {
    res = await fetch(FN_URL(), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string },
      body: JSON.stringify({ messages, sections }),
      signal,
    });
  } catch {
    return { error: signal?.aborted ? "Stopped." : "Couldn't reach the AI. Check your connection.", retryable: !signal?.aborted };
  }
  if (!res.ok || !res.body) {
    const j = await res.json().catch(() => ({}));
    return { error: (j as { error?: string }).error ?? `The AI service returned an error (${res.status}).`, retryable: res.status === 429 || res.status >= 500 };
  }
  return readEvents(res.body, cb);
}

/** Reads the function's JSON-lines stream. */
export async function readEvents(body: ReadableStream<Uint8Array>, cb: Callbacks): Promise<TurnResult | SendError> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (value) buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const ev = JSON.parse(line) as { t: string; d?: string; name?: string; content?: TurnResult["content"]; stop_reason?: string | null; model?: string; message?: string; code?: string };
        if (ev.t === "text" && ev.d) cb.onText(ev.d);
        else if (ev.t === "tool" && ev.name) cb.onTool(ev.name);
        else if (ev.t === "done") return { content: ev.content ?? [], stop_reason: ev.stop_reason ?? null, model: ev.model ?? "" };
        else if (ev.t === "error") return { error: ev.message ?? "The AI hit an error.", retryable: ev.code !== "config" && ev.code !== "request" };
      }
      if (done) break;
    }
  } catch {
    return { error: "The connection to the AI was interrupted. Try again.", retryable: true };
  }
  return { error: "The answer was cut off. Try again.", retryable: true };
}
