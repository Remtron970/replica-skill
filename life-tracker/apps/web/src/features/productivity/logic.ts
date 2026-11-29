import { localDate } from "../academics/grades";
import { addDaysIso } from "../calendar/recurrence";
import type { Goal, GoalEntry, Habit, HabitLog, Task } from "./types";

// ---------- Tasks ----------
export type TaskBucket = "overdue" | "today" | "upcoming" | "someday" | "done";
export function taskBucket(t: Task, today: string): TaskBucket {
  if (t.doneAt) return "done";
  if (!t.dueOn) return "someday";
  if (t.dueOn < today) return "overdue";
  if (t.dueOn === today) return "today";
  return "upcoming";
}
const PRI = { high: 0, normal: 1, low: 2 } as const;
export function sortTasks(list: Task[]): Task[] {
  return [...list].sort((a, b) => (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999") || PRI[a.priority] - PRI[b.priority] || a.title.localeCompare(b.title));
}
/** Tasks finished per week, oldest first (for the progress chart). */
export function tasksDonePerWeek(tasks: Task[], today: string, weeks: number, weekStartsOn: 0 | 1): { weekOf: string; done: number }[] {
  const wd = new Date(`${today}T00:00:00Z`).getUTCDay();
  const thisWeek = addDaysIso(today, -((wd - weekStartsOn + 7) % 7));
  return Array.from({ length: weeks }, (_, i) => {
    const weekOf = addDaysIso(thisWeek, -7 * (weeks - 1 - i));
    const end = addDaysIso(weekOf, 7);
    return { weekOf, done: tasks.filter((t) => !t.deleted && t.doneAt && localDate(new Date(t.doneAt)) >= weekOf && localDate(new Date(t.doneAt)) < end).length };
  });
}

// ---------- Habits ----------
/** The same id on every device for a habit's day, so check-ins never duplicate. */
export async function habitLogId(habitId: string, day: string): Promise<string> {
  const buf = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`habit-log:${habitId}:${day}`)));
  buf[6] = (buf[6] & 0x0f) | 0x50; // version 5-style
  buf[8] = (buf[8] & 0x3f) | 0x80;
  const h = [...buf.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

export const isPlanned = (h: Pick<Habit, "days">, day: string) => h.days.includes(new Date(`${day}T00:00:00Z`).getUTCDay());

export function countsFor(logs: HabitLog[], habitId: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of logs) if (!l.deleted && l.habitId === habitId) m.set(l.day, Math.max(m.get(l.day) ?? 0, l.count));
  return m;
}

export interface HabitStats {
  doneToday: boolean;
  countToday: number;
  plannedToday: boolean;
  /** Planned days in a row that were done (today counts once it's done; an unfinished today doesn't break it). */
  current: number;
  best: number;
  /** Share of planned days done in the last 30 days (null if none were planned). */
  rate30: number | null;
}

export function habitStats(h: Habit, logs: HabitLog[], today: string, since?: string): HabitStats {
  const counts = countsFor(logs, h.id);
  const done = (d: string) => (counts.get(d) ?? 0) >= h.target;
  const plannedToday = isPlanned(h, today);
  // Current streak: walk back over planned days; days off the plan don't break it.
  let current = 0;
  let d = done(today) || !plannedToday ? today : addDaysIso(today, -1);
  const floor = since ?? addDaysIso(today, -730);
  for (let g = 0; g < 800 && d >= floor; g++, d = addDaysIso(d, -1)) {
    if (!isPlanned(h, d)) {
      if (done(d)) current++; // extra days still count
      continue;
    }
    if (done(d)) current++;
    else break;
  }
  // Best streak from all logged history.
  const logged = [...counts.keys()].filter((k) => counts.get(k)! >= h.target).sort();
  let best = 0;
  if (logged.length) {
    let run = 0;
    for (let day = logged[0]; day <= today; day = addDaysIso(day, 1)) {
      if (done(day)) best = Math.max(best, ++run);
      else if (isPlanned(h, day) && day !== today) run = 0;
    }
  }
  let planned = 0;
  let hit = 0;
  for (let i = 0; i < 30; i++) {
    const day = addDaysIso(today, -i);
    if (since && day < since) break;
    if (!isPlanned(h, day) || (i === 0 && !done(day))) continue;
    planned++;
    if (done(day)) hit++;
  }
  return { doneToday: done(today), countToday: counts.get(today) ?? 0, plannedToday, current, best: Math.max(best, current), rate30: planned ? Math.round((hit / planned) * 100) : null };
}

/** Planned habits done per day over the last `days` days (for the chart). */
export function habitsPerDay(habits: Habit[], logs: HabitLog[], today: string, days: number): { day: string; done: number; planned: number }[] {
  const active = habits.filter((h) => !h.deleted && !h.archived);
  const maps = new Map(active.map((h) => [h.id, countsFor(logs, h.id)]));
  return Array.from({ length: days }, (_, i) => {
    const day = addDaysIso(today, i - days + 1);
    const planned = active.filter((h) => isPlanned(h, day));
    return { day, planned: planned.length, done: planned.filter((h) => (maps.get(h.id)!.get(day) ?? 0) >= h.target).length };
  });
}

// ---------- Goals ----------
export interface GoalProgress {
  value: number;
  target: number;
  /** 0–1 */
  fraction: number;
  done: boolean;
  /** Per-day amount needed to finish by the deadline (number goals). */
  perDayNeeded: number | null;
  daysLeft: number | null;
  /** Running total by date, for the chart. */
  history: { day: string; total: number }[];
}

export function goalProgress(g: Goal, entries: GoalEntry[], today: string): GoalProgress {
  const daysLeft = g.deadline ? Math.round((Date.parse(`${g.deadline}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) : null;
  if (g.kind === "milestones") {
    const total = g.milestones.length;
    const value = g.milestones.filter((m) => m.done).length;
    return { value, target: total, fraction: total ? value / total : 0, done: total > 0 && value === total, perDayNeeded: null, daysLeft, history: [] };
  }
  const mine = entries.filter((e) => !e.deleted && e.goalId === g.id).sort((a, b) => a.day.localeCompare(b.day));
  const byDay = new Map<string, number>();
  for (const e of mine) byDay.set(e.day, (byDay.get(e.day) ?? 0) + Number(e.amount));
  let run = 0;
  const history = [...byDay.entries()].map(([day, amt]) => ({ day, total: Math.round((run += amt) * 100) / 100 }));
  const value = Math.round(run * 100) / 100;
  const target = g.target ?? 0;
  const done = target > 0 && value >= target;
  const remaining = Math.max(0, target - value);
  return {
    value,
    target,
    fraction: target > 0 ? Math.max(0, Math.min(1, value / target)) : 0,
    done,
    perDayNeeded: !done && daysLeft !== null && daysLeft >= 0 ? Math.round((remaining / (daysLeft + 1)) * 100) / 100 : null,
    daysLeft,
    history,
  };
}
