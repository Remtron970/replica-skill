// POST /functions/v1/calendar-sync — refresh the signed-in user's Google Calendar events (read-only).
import { runCalendarSync } from "../_shared/calendar/google.ts";
import { cors, env, json, requireUser, serviceClient, tokenKey } from "../_shared/http.ts";
import { SyncError } from "../_shared/school/runSync.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, 405, { error: "Use POST" });
  const user = await requireUser(req);
  if (!user) return json(req, 401, { error: "Sign in first" });
  const db = serviceClient();
  const { data: integration } = await db.from("integrations").select("id, user_id").eq("user_id", user.id).eq("provider", "google_calendar").neq("status", "disconnected").maybeSingle();
  if (!integration) return json(req, 404, { error: "Google Calendar isn't connected" });
  try {
    const result = await runCalendarSync(integration, { db, key: await tokenKey(), fetch, google: { clientId: env("GOOGLE_CLIENT_ID"), clientSecret: env("GOOGLE_CLIENT_SECRET") } });
    return json(req, 200, { ok: true, ...result });
  } catch (e) {
    return json(req, 200, { ok: false, error: e instanceof SyncError ? e.message : "Calendar sync failed" });
  }
});
