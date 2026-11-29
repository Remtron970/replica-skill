// POST /functions/v1/push-send — run every minute by a scheduled job (see docs/SETUP_NOTIFICATIONS.md).
// Not called by the app. Protected by the CRON_SECRET header; deploy with --no-verify-jwt.
import { env, serviceClient } from "../_shared/http.ts";
import { runPushSend } from "../_shared/push/runPushSend.ts";

/** Compares without leaking timing (hash both, then compare every byte). */
async function sameSecret(a: string, b: string) {
  const h = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([h(a), h(b)]);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Use POST", { status: 405 });
  const secret = Deno.env.get("CRON_SECRET");
  if (!secret || !(await sameSecret(req.headers.get("x-cron-secret") ?? "", secret))) return new Response("Forbidden", { status: 403 });
  const result = await runPushSend({ db: serviceClient(), fetch, vapid: { publicKey: env("VAPID_PUBLIC_KEY"), privateKey: env("VAPID_PRIVATE_KEY"), subject: env("VAPID_SUBJECT") } });
  return new Response(JSON.stringify(result), { headers: { "Content-Type": "application/json" } });
});
