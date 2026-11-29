import { localDate } from "../academics/grades";
import type { CalendarEvent, Repeat } from "./types";

/** One happening of an event (a repeating event has many). */
export interface EventOccurrence {
  key: string;
  event: CalendarEvent;
  start: Date;
  end: Date;
  allDay: boolean;
  /** For all-day events: first and last date (inclusive), YYYY-MM-DD. */
  firstDay: string;
  lastDay: string;
}

const DAY = 86_400_000;
const isoDay = (iso: string) => iso.slice(0, 10);

/** Add days to a YYYY-MM-DD date (calendar math, no time zones). */
export function addDaysIso(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
const weekdayIso = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

/** Next date for a repeat rule, or null when the rule skips (e.g. the 31st in a short month). */
function step(day: string, repeat: Repeat, n: number, origin: string): string | null {
  const [oy, om, od] = origin.split("-").map(Number);
  if (repeat === "daily") return addDaysIso(origin, n);
  if (repeat === "weekly") return addDaysIso(origin, 7 * n);
  if (repeat === "monthly" || repeat === "yearly") {
    const months = repeat === "monthly" ? n : 12 * n;
    const d = new Date(Date.UTC(oy, om - 1 + months, od));
    return d.getUTCDate() === od ? d.toISOString().slice(0, 10) : null;
  }
  // weekdays: walk forward from the previous date to the next Mon–Fri
  let next = addDaysIso(day, 1);
  while ([0, 6].includes(weekdayIso(next))) next = addDaysIso(next, 1);
  return next;
}

/**
 * Every happening of `e` that overlaps [from, to). Timed events keep their wall-clock
 * time across daylight-saving changes; all-day events keep their dates.
 */
export function occurrences(e: CalendarEvent, from: Date, to: Date): EventOccurrence[] {
  if (e.deleted) return [];
  const out: EventOccurrence[] = [];
  const start0 = new Date(e.startsAt);
  const end0 = new Date(e.endsAt);
  const firstDay0 = e.allDay ? isoDay(e.startsAt) : localDate(start0);
  const spanDays = e.allDay ? Math.max(1, Math.round((Date.parse(e.endsAt) - Date.parse(e.startsAt)) / DAY)) : 0;
  const duration = end0.getTime() - start0.getTime();
  const until = e.repeat !== "none" ? e.repeatUntil : null;
  const fromDay = localDate(from);

  const push = (day: string, i: number) => {
    if (e.allDay) {
      const lastDay = addDaysIso(day, spanDays - 1);
      const start = new Date(`${day}T00:00:00`);
      const end = new Date(`${addDaysIso(lastDay, 1)}T00:00:00`);
      if (end > from && start < to) out.push({ key: `${e.id}:${i}`, event: e, start, end, allDay: true, firstDay: day, lastDay });
    } else {
      const [y, m, d] = day.split("-").map(Number);
      const start = new Date(start0);
      start.setFullYear(y, m - 1, d);
      const end = new Date(start.getTime() + duration);
      if (end > from && start < to) out.push({ key: `${e.id}:${i}`, event: e, start, end, allDay: false, firstDay: day, lastDay: localDate(new Date(end.getTime() - 1)) });
    }
  };

  if (e.repeat === "none") {
    push(firstDay0, 0);
    return out;
  }
  // Jump close to the range for daily/weekly rules instead of walking from the first date.
  let i = 0;
  let day = firstDay0;
  const lead = Math.floor((Date.parse(`${fromDay}T00:00:00Z`) - Date.parse(`${firstDay0}T00:00:00Z`)) / DAY) - spanDays - 2;
  if (lead > 0 && e.repeat === "daily") i = lead;
  if (lead > 0 && e.repeat === "weekly") i = Math.floor(lead / 7);
  if (i > 0) day = step(day, e.repeat, i, firstDay0) ?? day;
  const toDay = localDate(to);
  for (let guard = 0; guard < 3000; guard++, i++) {
    const d = i === 0 ? firstDay0 : step(day, e.repeat, i, firstDay0);
    if (d === null) continue;
    if (until && d > until) break;
    if (d > toDay) break;
    if (!(e.repeat === "weekdays" && i === 0 && [0, 6].includes(weekdayIso(d)))) push(d, i);
    day = d;
  }
  return out;
}
