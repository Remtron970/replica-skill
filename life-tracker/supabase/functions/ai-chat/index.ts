// POST /functions/v1/ai-chat — one turn of Life Tracker AI, streamed as JSON lines.
// Body: { messages, sections }. Tools run in the app; the app calls again with results.
// Secrets: ANTHROPIC_API_KEY (required); optional AI_MODEL, AI_EFFORT (low|medium|high), AI_DAILY_LIMIT.
import Anthropic from "@anthropic-ai/sdk";
import { buildParams, DEFAULT_CHAT_MODEL, EFFORTS, parseChatRequest, relay, type ClaudeStreamer, type Effort } from "../_shared/ai/chat.ts";
import { todayIn } from "../_shared/email/runEmailSync.ts";
import { cors, json, requireUser, serviceClient } from "../_shared/http.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, 405, { error: "Use POST" });
  const user = await requireUser(req);
  if (!user) return json(req, 401, { error: "Sign in first" });
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) return json(req, 503, { error: "The AI isn't set up on the server yet (ANTHROPIC_API_KEY). See docs/SETUP_AI.md." });

  const raw = await req.text();
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return json(req, 400, { error: "Invalid request" });
  }
  const parsed = parseChatRequest(body, raw.length);
  if (!parsed.ok) return json(req, 400, { error: parsed.error });

  const db = serviceClient();
  const { data: profile } = await db.from("profiles").select("timezone").eq("id", user.id).single();
  const limit = Math.max(1, Number(Deno.env.get("AI_DAILY_LIMIT")) || 150);
  const { data: count, error } = await db.rpc("ai_count_request", { p_user: user.id, p_day: todayIn(profile?.timezone ?? "UTC", new Date()), p_limit: limit });
  if (error) return json(req, 500, { error: "Couldn't check today's AI limit" });
  if (count === null) return json(req, 429, { error: `You've reached today's limit of ${limit} AI requests. It resets tomorrow.` });

  const effortEnv = Deno.env.get("AI_EFFORT") as Effort | undefined;
  const params = buildParams(parsed.messages, parsed.sections, { model: Deno.env.get("AI_MODEL") || DEFAULT_CHAT_MODEL, effort: effortEnv && EFFORTS.includes(effortEnv) ? effortEnv : "medium" });
  const client = new Anthropic({ apiKey: key }) as unknown as ClaudeStreamer;
  const enc = new TextEncoder();
  const out = new ReadableStream({
    async start(controller) {
      for await (const ev of relay(client, params)) controller.enqueue(enc.encode(`${JSON.stringify(ev)}\n`));
      controller.close();
    },
  });
  return new Response(out, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store", ...cors(req) } });
});
