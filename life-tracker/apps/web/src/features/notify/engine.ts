/**
 * Life Tracker's notification engine (pure). Scheduled alerts (briefing, weekly
 * recap, deadlines, classes, events) are worked out ahead of time, so they can
 * also be sent as phone notifications; detected alerts (important email,
 * breaking news, weather warnings) come from data the app has just fetched.
 */
import { localDate } from "../academics/grades";
import { eventReminders } from "../calendar/agenda";
import type { CalendarEvent } from "../calendar/types";
import type { DayProvider } from "../../lib/schedule";
import type { NotifySettings } from "../../lib/sync";

export type AlertKind = "briefing" | "weekly" | "deadline" | "class" | "event" | "email" | "news" | "weather" | "test";

export interface Alert {
  /** Stable id: the same alert is never shown twice. */
  key: string;
  kind: AlertKind;
  title: string;
  body: string;
  /** In-app route to open, e.g. "/assignments". */
  to: string;
  /** When it's due to fire (ms). */
  at: number;
  /** Weather warnings: may break through quiet hours. */
  urgent?: boolean;
}

export interface EngineInput {
  assignments: { id: string; title: string; course: string | null; due: Date | null; done: boolean; reminderMinutes: number | null }[];
  events: CalendarEvent[];
  classes?: DayProvider;
  emails: { id: string; from: string; subject: string; summary: string; receivedAt: string; important: boolean }[];
  news: { id: string; headline: string; source: string; at: Date; breaking: boolean }[];
  weatherAlerts: { id: string; event: string; area: string; isWarning: boolean; ends: string | null }[];
  briefingText: (at: Date) => string;
  weeklyText: (at: Date) => string;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const time = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const at = (day: string, hhmm: string) => {
  const [y, m, d] = day.split("-").map(Number);
  const [h, mi] = hhmm.split(":").map(Number);
  return new Date(y, m - 1, d, h, mi, 0, 0);
};
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** "today", "tomorrow", or a weekday name — relative to `from`. */
export function relDay(d: Date, from: Date): string {
  const a = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const b = new Date(from.getFullYear(), from.getMonth(), from.getDate()).getTime();
  const diff = Math.round((a - b) / DAY);
  if (diff === 0) return "today";
  if (diff === 1) return "tomorrow";
  return d.toLocaleDateString("en-US", { weekday: "long" });
}

function days(from: Date, to: Date): string[] {
  const out: string[] = [];
  for (let d = new Date(from.getFullYear(), from.getMonth(), from.getDate()); d <= to; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) out.push(localDate(d));
  return out;
}

/** Time-based alerts that fire in (from, to]. */
export function scheduledAlerts(input: EngineInput, s: NotifySettings, from: Date, to: Date): Alert[] {
  const out: Alert[] = [];
  const f = from.getTime();
  const t = to.getTime();
  const inWindow = (ms: number) => ms > f && ms <= t;

  for (const day of days(from, to)) {
    if (s.briefing.enabled) {
      const when = at(day, s.briefing.time);
      if (inWindow(when.getTime())) out.push({ key: `briefing:${day}`, kind: "briefing", title: "Your morning briefing", body: clip(input.briefingText(when), 220), to: "/briefing", at: when.getTime() });
    }
    if (s.weekly.enabled && new Date(`${day}T12:00:00`).getDay() === s.weekly.day) {
      const when = at(day, s.weekly.time);
      if (inWindow(when.getTime())) out.push({ key: `weekly:${day}`, kind: "weekly", title: "Your weekly recap", body: clip(input.weeklyText(when), 220), to: "/briefing?view=week", at: when.getTime() });
    }
    if (s.classes.enabled && input.classes) {
      for (const o of input.classes(new Date(`${day}T12:00:00`))) {
        const fire = o.start.getTime() - s.classes.leadMinutes * MIN;
        if (inWindow(fire)) out.push({ key: `class:${o.block.id}:${day}`, kind: "class", title: `${o.block.title} starts at ${time(o.start)}`, body: [o.block.room, `in ${s.classes.leadMinutes} minutes`].filter(Boolean).join(" · "), to: "/schedule", at: fire });
      }
    }
  }

  if (s.deadlines.enabled) {
    for (const a of input.assignments) {
      if (a.done || !a.due) continue;
      const due = a.due.getTime();
      const leads = new Set<number>([s.deadlines.leadHours * 60, ...(a.reminderMinutes !== null ? [a.reminderMinutes] : [])]);
      for (const lead of leads) {
        const fire = due - lead * MIN;
        if (!inWindow(fire)) continue;
        const fd = new Date(fire);
        out.push({ key: `due:${a.id}:${lead}:${due}`, kind: "deadline", title: `Due ${relDay(a.due, fd)}: ${a.title}`, body: [a.course, `due ${relDay(a.due, fd)} at ${time(a.due)}`].filter(Boolean).join(" · "), to: "/assignments", at: fire });
      }
    }
  }

  if (s.events) {
    for (const r of eventReminders(input.events, from, to)) {
      const fire = r.start.getTime() - (r.event.reminderMinutes ?? 0) * MIN;
      out.push({ key: `event:${r.key}`, kind: "event", title: r.event.title, body: r.event.allDay ? `${relDay(r.start, new Date(fire))[0].toUpperCase()}${relDay(r.start, new Date(fire)).slice(1)} · all day` : [`Starts ${relDay(r.start, new Date(fire))} at ${time(r.start)}`, r.event.location].filter(Boolean).join(" · "), to: "/calendar", at: fire });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Alerts for things the app just learned about (fire now). `seen` holds keys already handled. */
export function detectedAlerts(input: EngineInput, s: NotifySettings, seen: Set<string>, now: Date): Alert[] {
  const out: Alert[] = [];
  const n = now.getTime();
  if (s.email) {
    const fresh = input.emails.filter((e) => e.important && n - Date.parse(e.receivedAt) <= DAY && !seen.has(`email:${e.id}`));
    if (fresh.length > 2) {
      out.push({ key: fresh.map((e) => `email:${e.id}`).join("|"), kind: "email", title: `${fresh.length} important emails`, body: clip(fresh.map((e) => e.subject).join(" · "), 200), to: "/email", at: n });
    } else {
      for (const e of fresh) out.push({ key: `email:${e.id}`, kind: "email", title: `Important email from ${e.from}`, body: clip(`${e.subject}: ${e.summary}`, 200), to: "/email", at: n });
    }
  }
  if (s.news) {
    for (const x of input.news) if (x.breaking && n - x.at.getTime() <= 3 * HOUR && !seen.has(`news:${x.id}`)) out.push({ key: `news:${x.id}`, kind: "news", title: `Breaking: ${clip(x.headline, 120)}`, body: x.source, to: "/news", at: n });
  }
  if (s.weather) {
    for (const w of input.weatherAlerts) if (w.isWarning && !seen.has(`weather:${w.id}`)) out.push({ key: `weather:${w.id}`, kind: "weather", title: w.event, body: clip([w.area.split(";")[0], w.ends ? `until ${time(new Date(w.ends))}` : null].filter(Boolean).join(" · "), 200), to: "/news", at: n, urgent: true });
  }
  return out;
}

/** Whether a moment falls in quiet hours (the window can cross midnight). */
export function inQuietHours(s: NotifySettings, when: Date): boolean {
  if (!s.quiet.enabled || s.quiet.start === s.quiet.end) return false;
  const m = when.getHours() * 60 + when.getMinutes();
  const [sh, sm] = s.quiet.start.split(":").map(Number);
  const [eh, em] = s.quiet.end.split(":").map(Number);
  const start = sh * 60 + sm;
  const end = eh * 60 + em;
  return start < end ? m >= start && m < end : m >= start || m < end;
}

export type Delivery = "notify" | "silent";

/**
 * Notify (sound/banner) or just add to the notification center.
 * `recent` = times and kinds of recent notifications (for the hourly limit and the
 * one-breaking-story-per-3-hours rule).
 */
export function decide(a: Alert, s: NotifySettings, recent: { at: number; kind: AlertKind }[], now: Date): Delivery {
  if (a.kind === "test") return "notify";
  if (now.getTime() - a.at > 10 * MIN) return "silent"; // catching up on something missed while closed
  if (inQuietHours(s, new Date(a.at)) && !(a.urgent && s.urgentWeatherInQuiet)) return "silent";
  if (a.urgent) return "notify";
  const hourAgo = now.getTime() - HOUR;
  if (recent.filter((r) => r.at > hourAgo).length >= s.maxPerHour) return "silent";
  if (a.kind === "news" && recent.some((r) => r.kind === "news" && r.at > now.getTime() - 3 * HOUR)) return "silent";
  return "notify";
}
