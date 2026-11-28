/**
 * Phone notifications (Web Push). This device subscribes with the browser; the
 * app uploads the next ~36 hours of scheduled reminders, and the server's
 * push-send job sends each one at its time — even when Life Tracker is closed.
 */
import { b64url } from "../../../../../supabase/functions/_shared/push/webpush.ts";
import { isIOS, isStandalone } from "../../lib/install";
import { supabase } from "../../lib/supabase";
import type { NotifySettings } from "../../lib/sync";
import { inQuietHours, type Alert } from "./engine";

const VAPID = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;
const PUSH_KINDS = new Set(["briefing", "weekly", "deadline", "class", "event"]);

export type PushState =
  | { status: "unavailable"; reason: string }
  | { status: "needs-install" }
  | { status: "blocked" }
  | { status: "off" }
  | { status: "on" };

export async function pushState(): Promise<PushState> {
  if (!supabase) return { status: "unavailable", reason: "Phone notifications need cloud sync." };
  if (!VAPID) return { status: "unavailable", reason: "Phone notifications aren't set up on the server yet (docs/SETUP_NOTIFICATIONS.md)." };
  if (isIOS() && !isStandalone()) return { status: "needs-install" };
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return { status: "unavailable", reason: "This browser can't receive notifications." };
  if (Notification.permission === "denied") return { status: "blocked" };
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === "granted" ? { status: "on" } : { status: "off" };
}

const label = () => {
  const ua = navigator.userAgent;
  return /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "This device";
};

/** Asks permission, subscribes this device, and registers it for the signed-in user. */
export async function enablePush(): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!supabase || !VAPID) return { ok: false, error: "Phone notifications aren't set up yet." };
  const { data } = await supabase.auth.getSession();
  if (!data.session) return { ok: false, error: "Sign in first." };
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return { ok: false, error: perm === "denied" ? "Notifications are blocked for Life Tracker. Allow them in your device settings." : "Notifications weren't allowed." };
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64url.decode(VAPID) });
  const j = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  if (!j.endpoint || !j.keys?.p256dh || !j.keys.auth) return { ok: false, error: "The browser didn't return a subscription." };
  const { error } = await supabase.rpc("register_push_subscription", { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_label: label() });
  if (error) return { ok: false, error: "Couldn't register this device. Try again." };
  hasDevicesCache = { at: Date.now(), value: true };
  return { ok: true };
}

export async function disablePush() {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) await sub.unsubscribe().catch(() => undefined);
  // The server removes the registration the next time it tries this device (it no longer exists).
  hasDevicesCache = null;
}

export async function sendTestPush(): Promise<string> {
  if (!supabase) return "Phone notifications need cloud sync.";
  const { data, error } = await supabase.functions.invoke("push-test", { method: "POST" });
  if (error || !data?.ok) return data?.error ?? "The test couldn't be sent. Check the setup (docs/SETUP_NOTIFICATIONS.md).";
  return `Test sent to ${data.sent} device${data.sent === 1 ? "" : "s"}.`;
}

let hasDevicesCache: { at: number; value: boolean } | null = null;
async function userHasDevices(): Promise<boolean> {
  if (hasDevicesCache && Date.now() - hasDevicesCache.at < 30 * 60_000) return hasDevicesCache.value;
  const { count } = await supabase!.from("push_subscriptions").select("id", { count: "exact", head: true });
  hasDevicesCache = { at: Date.now(), value: (count ?? 0) > 0 };
  return hasDevicesCache.value;
}

/** Rows for the server: future scheduled alerts, minus those that fall in quiet hours. */
export function scheduleRows(alerts: Alert[], s: NotifySettings, now: Date) {
  return alerts
    .filter((a) => PUSH_KINDS.has(a.kind) && a.at > now.getTime() && !inQuietHours(s, new Date(a.at)))
    .slice(0, 200)
    .map((a) => ({ key: a.key.slice(0, 300), kind: a.kind, fire_at: new Date(a.at).toISOString(), title: a.title.slice(0, 200) || "Life Tracker", body: a.body.slice(0, 300), url: /^\/[A-Za-z0-9/_?=&.-]*$/.test(a.to) ? a.to : "/" }));
}

/** Replaces the user's upcoming (unsent) reminders on the server. */
export async function uploadSchedule(alerts: Alert[], s: NotifySettings): Promise<void> {
  if (!supabase) return;
  const { data } = await supabase.auth.getSession();
  if (!data.session || !(await userHasDevices())) return;
  const now = new Date();
  await supabase.from("scheduled_notifications").delete().is("sent_at", null).gt("fire_at", now.toISOString());
  const rows = scheduleRows(alerts, s, now);
  if (rows.length) await supabase.from("scheduled_notifications").upsert(rows, { onConflict: "user_id,key", ignoreDuplicates: true });
}

/** Shown in the app already: don't also send it as a phone notification. */
export function afterLocalAlert(a: Alert) {
  if (!supabase || !PUSH_KINDS.has(a.kind)) return;
  void supabase.auth.getSession().then(({ data }) => {
    if (!data.session) return;
    return supabase!.from("scheduled_notifications").update({ sent_at: new Date().toISOString(), via: "app" }).eq("key", a.key).is("sent_at", null);
  });
}
