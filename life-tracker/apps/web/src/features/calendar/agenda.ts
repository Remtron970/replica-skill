import { localDate } from "../academics/grades";
import type { Assignment } from "../assignments/types";
import type { DayProvider } from "../../lib/schedule";
import { addDaysIso, occurrences } from "./recurrence";
import type { CalendarEvent } from "./types";

export type ItemKind = "event" | "class" | "assignment" | "task";

/** Anything shown on the calendar, from any source. */
export interface CalItem {
  key: string;
  kind: ItemKind;
  title: string;
  start: Date;
  end: Date;
  allDay: boolean;
  /** For all-day items: first and last date (inclusive). */
  firstDay: string;
  lastDay: string;
  detail: string | null;
  source: string;
  /** Where tapping it goes (an event opens its editor instead). */
  to: string;
  done?: boolean;
  event?: CalendarEvent;
}

export interface TaskLike {
  id: string;
  title: string;
  dueOn: string | null;
  doneAt: string | null;
  deleted: boolean;
}

export interface AgendaInput {
  events: CalendarEvent[];
  classes?: DayProvider;
  assignments?: Assignment[];
  courseName?: (id: string | null) => string | null;
  tasks?: TaskLike[];
  show: { classes: boolean; assignments: boolean; tasks: boolean };
}

const SOURCE_LABEL: Record<string, string> = { manual: "Life Tracker", google_calendar: "Google Calendar", ics: "Imported", demo: "Demo" };

/** Everything between `from` and `to`, sorted (all-day first each day, then by time). */
export function agenda(input: AgendaInput, from: Date, to: Date): CalItem[] {
  const items: CalItem[] = [];
  for (const e of input.events) {
    for (const o of occurrences(e, from, to)) {
      items.push({ key: o.key, kind: "event", title: e.title, start: o.start, end: o.end, allDay: o.allDay, firstDay: o.firstDay, lastDay: o.lastDay, detail: e.location, source: e.calendarName ?? SOURCE_LABEL[e.source] ?? e.source, to: "/calendar", event: e });
    }
  }
  const days: Date[] = [];
  for (let d = new Date(from.getFullYear(), from.getMonth(), from.getDate()); d < to; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) days.push(d);
  if (input.show.classes && input.classes) {
    for (const d of days) {
      for (const o of input.classes(d)) {
        const day = localDate(o.start);
        items.push({ key: `class:${o.block.id}:${day}`, kind: "class", title: o.block.title, start: o.start, end: o.end, allDay: false, firstDay: day, lastDay: day, detail: o.block.room ?? null, source: "Schedule", to: "/schedule" });
      }
    }
  }
  if (input.show.assignments) {
    for (const a of input.assignments ?? []) {
      if (a.deleted || !a.dueAt) continue;
      const due = new Date(a.dueAt);
      if (!a.dueHasTime) due.setHours(23, 59, 0, 0);
      if (due < from || due >= to) continue;
      const day = localDate(due);
      items.push({ key: `asg:${a.id}`, kind: "assignment", title: a.title, start: due, end: due, allDay: !a.dueHasTime, firstDay: day, lastDay: day, detail: input.courseName?.(a.courseId) ?? null, source: "Assignments", to: "/assignments", done: a.status === "done" || a.submitted });
    }
  }
  if (input.show.tasks) {
    const fromDay = localDate(from);
    const toDay = localDate(new Date(to.getTime() - 1));
    for (const t of input.tasks ?? []) {
      if (t.deleted || !t.dueOn || t.dueOn < fromDay || t.dueOn > toDay) continue;
      const start = new Date(`${t.dueOn}T00:00:00`);
      items.push({ key: `task:${t.id}`, kind: "task", title: t.title, start, end: start, allDay: true, firstDay: t.dueOn, lastDay: t.dueOn, detail: null, source: "Tasks", to: "/productivity", done: !!t.doneAt });
    }
  }
  return items.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.getTime() - b.start.getTime() || a.title.localeCompare(b.title));
}

/** Items that fall on a given local date (multi-day all-day events on each of their days). */
export function onDay(items: CalItem[], day: string): CalItem[] {
  return items.filter((i) => (i.allDay ? i.firstDay <= day && i.lastDay >= day : localDate(i.start) === day || (i.start < new Date(`${day}T00:00:00`) && i.end > new Date(`${day}T00:00:00`))));
}

/** The 6×7 (or 5×7) grid of dates for a month view. */
export function monthGrid(year: number, month: number, weekStartsOn: 0 | 1): string[][] {
  const first = `${year}-${String(month + 1).padStart(2, "0")}-01`;
  const lead = (new Date(`${first}T00:00:00Z`).getUTCDay() - weekStartsOn + 7) % 7;
  const start = addDaysIso(first, -lead);
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const weeks = Math.ceil((lead + daysInMonth) / 7);
  return Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, d) => addDaysIso(start, w * 7 + d)));
}

/** First day of the week containing `day`. */
export function weekStart(day: string, weekStartsOn: 0 | 1): string {
  const wd = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDaysIso(day, -((wd - weekStartsOn + 7) % 7));
}

/** Event reminders due in (from, to]. */
export function eventReminders(events: CalendarEvent[], from: Date, to: Date): { key: string; event: CalendarEvent; start: Date }[] {
  const out: { key: string; event: CalendarEvent; start: Date }[] = [];
  for (const e of events) {
    if (e.reminderMinutes === null || e.reminderMinutes === undefined) continue;
    const lead = e.reminderMinutes * 60_000;
    for (const o of occurrences(e, new Date(from.getTime() + lead), new Date(to.getTime() + lead + 1))) {
      const at = o.start.getTime() - lead;
      if (at > from.getTime() && at <= to.getTime()) out.push({ key: o.key, event: e, start: o.start });
    }
  }
  return out;
}
