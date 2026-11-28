import { describe, expect, it } from "vitest";
import { runPushSend } from "../../../../supabase/functions/_shared/push/runPushSend.ts";
import { b64url } from "../../../../supabase/functions/_shared/push/webpush.ts";
import { fakeDb } from "./fakeDb";

const NOW = new Date("2026-12-02T14:00:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();

async function setup(rows: Record<string, unknown>[], subs = 1, settings: Record<string, unknown> = {}) {
  const ua = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const p256dh = b64url.encode(new Uint8Array(await crypto.subtle.exportKey("raw", ua.publicKey)));
  const vp = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])) as CryptoKeyPair;
  const vapid = { publicKey: b64url.encode(new Uint8Array(await crypto.subtle.exportKey("raw", vp.publicKey))), privateKey: (await crypto.subtle.exportKey("jwk", vp.privateKey)).d!, subject: "mailto:me@example.com" };
  const f = fakeDb({
    scheduled_notifications: rows.map((r, i) => ({ id: `n${i}`, user_id: "u1", kind: "deadline", body: "", url: "/assignments", sent_at: null, via: null, ...r })),
    push_subscriptions: Array.from({ length: subs }, (_, i) => ({ id: `s${i}`, user_id: "u1", endpoint: `https://push.example/${i}`, p256dh, auth: b64url.encode(new Uint8Array(16).fill(i + 1)), failures: 0 })),
    profiles: [{ id: "u1", notification_settings: settings }],
  });
  return { ...f, vapid };
}

describe("push-send", () => {
  it("sends due reminders once to every device, skips stale and future ones", async () => {
    const { db, tables, vapid } = await setup([
      { key: "due:a1", title: "Due tomorrow: Lab report", fire_at: ago(1) },
      { key: "old", title: "Too late", fire_at: ago(60) },
      { key: "later", title: "Not yet", fire_at: new Date(NOW.getTime() + 600_000).toISOString() },
    ], 2);
    const posted: string[] = [];
    const ok = (async (url: string) => (posted.push(url), new Response(null, { status: 201 }))) as unknown as typeof fetch;
    expect(await runPushSend({ db, fetch: ok, vapid, now: NOW })).toEqual({ sent: 1, skipped: 1, removedDevices: 0 });
    expect(posted).toEqual(["https://push.example/0", "https://push.example/1"]);
    expect(tables.scheduled_notifications.map((r) => [r.key, r.via])).toEqual([["due:a1", "push"], ["old", "skipped"], ["later", null]]);
    expect(tables.push_subscriptions[0].last_success_at).toBe(NOW.toISOString());
    // A second run doesn't send it again.
    posted.length = 0;
    expect((await runPushSend({ db, fetch: ok, vapid, now: NOW })).sent).toBe(0);
    expect(posted).toEqual([]);
  });

  it("never sends what the open app already showed", async () => {
    const { db, vapid } = await setup([{ key: "k", title: "Shown in app", fire_at: ago(1), sent_at: ago(0.5), via: "app" }]);
    const posted: string[] = [];
    await runPushSend({ db, fetch: (async (u: string) => (posted.push(u), new Response(null, { status: 201 }))) as unknown as typeof fetch, vapid, now: NOW });
    expect(posted).toEqual([]);
  });

  it("respects the hourly limit from the user's settings", async () => {
    const { db, tables, vapid } = await setup([
      { key: "earlier", title: "x", fire_at: ago(30), sent_at: ago(30), via: "push" },
      { key: "a", title: "A", fire_at: ago(2) },
      { key: "b", title: "B", fire_at: ago(1) },
    ], 1, { maxPerHour: 2 });
    const r = await runPushSend({ db, fetch: (async () => new Response(null, { status: 201 })) as unknown as typeof fetch, vapid, now: NOW });
    expect(r).toMatchObject({ sent: 1, skipped: 1 });
    expect(tables.scheduled_notifications.find((x) => x.key === "a")!.via).toBe("push");
    expect(tables.scheduled_notifications.find((x) => x.key === "b")!.via).toBe("skipped");
  });

  it("removes devices the push service says are gone; skips users with no devices", async () => {
    const { db, tables, vapid } = await setup([{ key: "k", title: "x", fire_at: ago(1) }]);
    const r = await runPushSend({ db, fetch: (async () => new Response(null, { status: 410 })) as unknown as typeof fetch, vapid, now: NOW });
    expect(r).toEqual({ sent: 0, skipped: 0, removedDevices: 1 });
    expect(tables.push_subscriptions).toHaveLength(0);
    const none = await setup([{ key: "k2", title: "x", fire_at: ago(1) }], 0);
    expect(await runPushSend({ db: none.db, fetch: fetch, vapid: none.vapid, now: NOW })).toEqual({ sent: 0, skipped: 1, removedDevices: 0 });
  });
});
