/**
 * Sends reminders that are due as phone notifications. Run every minute by a
 * scheduled job. Pure apart from the db/fetch it is given (tests use fakes).
 */
import { sendPush, type Subscription, type Vapid } from "./webpush.ts";

// deno-lint-ignore no-explicit-any
type Db = { from: (t: string) => any };

const STALE_MS = 15 * 60_000;
const DEFAULT_MAX_PER_HOUR = 6;

interface Row {
  id: string;
  user_id: string;
  key: string;
  kind: string;
  fire_at: string;
  title: string;
  body: string;
  url: string;
}

export interface PushRunResult {
  sent: number;
  skipped: number;
  removedDevices: number;
}

export async function runPushSend(deps: { db: Db; fetch: typeof fetch; vapid: Vapid; now?: Date }): Promise<PushRunResult> {
  const { db } = deps;
  const now = deps.now ?? new Date();
  const nowIso = now.toISOString();
  const result: PushRunResult = { sent: 0, skipped: 0, removedDevices: 0 };
  const { data } = await db.from("scheduled_notifications").select("id, user_id, key, kind, fire_at, title, body, url").is("sent_at", null).lte("fire_at", nowIso).limit(500);
  const due = ((data ?? []) as Row[]).sort((a, b) => a.fire_at.localeCompare(b.fire_at));

  const skip = async (ids: string[]) => {
    if (!ids.length) return;
    await db.from("scheduled_notifications").update({ sent_at: nowIso, via: "skipped" }).in("id", ids);
    result.skipped += ids.length;
  };
  // Too late to be useful (the job was down, or the phone was off for a long time).
  await skip(due.filter((r) => now.getTime() - Date.parse(r.fire_at) > STALE_MS).map((r) => r.id));
  const fresh = due.filter((r) => now.getTime() - Date.parse(r.fire_at) <= STALE_MS);

  for (const userId of [...new Set(fresh.map((r) => r.user_id))]) {
    const rows = fresh.filter((r) => r.user_id === userId);
    const { data: subs } = await db.from("push_subscriptions").select("id, endpoint, p256dh, auth, failures").eq("user_id", userId);
    if (!subs?.length) {
      await skip(rows.map((r) => r.id));
      continue;
    }
    const { data: profile } = await db.from("profiles").select("notification_settings").eq("id", userId).single();
    const max = Number(profile?.notification_settings?.maxPerHour) || DEFAULT_MAX_PER_HOUR;
    const { data: recent } = await db.from("scheduled_notifications").select("id").eq("user_id", userId).eq("via", "push").gt("sent_at", new Date(now.getTime() - 3_600_000).toISOString());
    let budget = Math.max(0, max - (recent?.length ?? 0));

    for (const row of rows) {
      if (budget <= 0) {
        await skip([row.id]);
        continue;
      }
      // Claim it first so two overlapping runs can't both send it.
      const { data: claimed } = await db.from("scheduled_notifications").update({ sent_at: nowIso, via: "push" }).eq("id", row.id).is("sent_at", null).select("id");
      if (!claimed?.length) continue;
      budget--;
      let delivered = false;
      for (const s of subs as (Subscription & { id: string; failures: number })[]) {
        let r;
        try {
          r = await sendPush(s, { title: row.title, body: row.body, url: row.url, key: row.key }, deps.vapid, deps.fetch, { ttlSeconds: row.kind === "class" ? 600 : 3600, urgency: row.kind === "class" || row.kind === "deadline" ? "high" : "normal" });
        } catch {
          r = { ok: false, gone: false, status: 0 };
        }
        if (r.ok) {
          delivered = true;
          await db.from("push_subscriptions").update({ last_success_at: nowIso, failures: 0 }).eq("id", s.id);
        } else if (r.gone || s.failures >= 9) {
          await db.from("push_subscriptions").delete().eq("id", s.id);
          result.removedDevices++;
        } else {
          await db.from("push_subscriptions").update({ failures: s.failures + 1 }).eq("id", s.id);
        }
      }
      if (delivered) result.sent++;
    }
  }
  return result;
}
