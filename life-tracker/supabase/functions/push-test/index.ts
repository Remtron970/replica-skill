// POST /functions/v1/push-test — sends a test notification to the signed-in user's devices.
import { cors, env, json, requireUser, serviceClient } from "../_shared/http.ts";
import { sendPush, type Subscription } from "../_shared/push/webpush.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, 405, { error: "Use POST" });
  const user = await requireUser(req);
  if (!user) return json(req, 401, { error: "Sign in first" });
  const db = serviceClient();
  const { data: subs } = await db.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("user_id", user.id);
  if (!subs?.length) return json(req, 404, { error: "No devices are set up for notifications yet." });
  const vapid = { publicKey: env("VAPID_PUBLIC_KEY"), privateKey: env("VAPID_PRIVATE_KEY"), subject: env("VAPID_SUBJECT") };
  let sent = 0;
  for (const s of subs as (Subscription & { id: string })[]) {
    const r = await sendPush(s, { title: "Life Tracker notifications work", body: "You'll get your briefing and reminders here.", url: "/notifications", key: `test:${Date.now()}` }, vapid, fetch, { ttlSeconds: 300 }).catch(() => ({ ok: false, gone: false }));
    if (r.ok) sent++;
    else if (r.gone) await db.from("push_subscriptions").delete().eq("id", s.id);
  }
  return json(req, 200, { ok: sent > 0, sent, devices: subs.length });
});
