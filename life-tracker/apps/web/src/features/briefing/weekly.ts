/** The weekly recap: the last 7 days across every section (pure). */
import { localDate } from "../academics/grades";
import type { GradeItem } from "../academics/types";
import type { Assignment } from "../assignments/types";
import type { EmailRecord } from "../email/types";
import { lastDays, mergeDays, summarize } from "../health/stats";
import type { HealthDay } from "../health/types";
import { habitStats, isPlanned } from "../productivity/logic";
import type { Habit, HabitLog, Task } from "../productivity/types";

export interface RecapInput {
  assignments: Assignment[];
  items: GradeItem[];
  courseName: (id: string) => string | null;
  emails: EmailRecord[];
  health: HealthDay[];
  tasks: Task[];
  habits: Habit[];
  habitLogs: HabitLog[];
}

export interface Recap {
  from: string;
  to: string;
  summary: string;
  sections: { title: string; lines: string[] }[];
  /** Sections with nothing to report because they aren't set up. */
  unavailable: string[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const addDays = (iso: string, n: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  return localDate(new Date(y, m - 1, d + n));
};

export function weeklyRecap(input: RecapInput, now: Date): Recap {
  const to = localDate(now);
  const from = addDays(to, -6);
  const inWeek = (iso: string | null | undefined) => !!iso && iso.slice(0, 10) >= from && iso.slice(0, 10) <= to;
  const local = (iso: string | null) => (iso ? localDate(new Date(iso)) : null);
  const summary: string[] = [];
  const sections: Recap["sections"] = [];
  const unavailable: string[] = [];

  // Academics: grades entered this week.
  const graded = input.items.filter((i) => !i.deleted && inWeek(i.gradedOn) && i.earned !== null && i.possible);
  if (graded.length) {
    const pct = (i: GradeItem) => ((i.earned as number) / (i.possible as number)) * 100;
    const avg = Math.round((graded.reduce((a, i) => a + pct(i), 0) / graded.length) * 10) / 10;
    summary.push(`You got ${plural(graded.length, "new grade")} (average ${avg}%).`);
    sections.push({ title: "Academic progress", lines: graded.sort((a, b) => (b.gradedOn ?? "").localeCompare(a.gradedOn ?? "")).slice(0, 8).map((i) => `${input.courseName(i.courseId) ?? "Class"}: ${i.title} — ${Math.round(pct(i) * 10) / 10}%`) });
  } else if (!input.items.some((i) => !i.deleted)) unavailable.push("Grades");
  else sections.push({ title: "Academic progress", lines: ["No new grades this week."] });

  // Assignments due this week, and how many were finished.
  const live = input.assignments.filter((a) => !a.deleted);
  if (live.length) {
    const due = live.filter((a) => inWeek(local(a.dueAt)));
    const done = due.filter((a) => a.status === "done" || a.submitted);
    const late = due.filter((a) => !(a.status === "done" || a.submitted) && a.dueAt && Date.parse(a.dueAt) < now.getTime());
    summary.push(due.length ? `You finished ${done.length} of ${plural(due.length, "assignment")} due this week.` : "Nothing was due this week.");
    sections.push({ title: "Assignment completion", lines: [`${done.length} of ${due.length} done`, ...late.map((a) => `Still open: ${a.title}`)] });
  } else unavailable.push("Assignments");

  // Email.
  const mail = input.emails.filter((e) => !e.deleted && inWeek(local(e.receivedAt)));
  if (input.emails.some((e) => !e.deleted)) {
    const imp = mail.filter((e) => e.category === "important");
    sections.push({ title: "Email activity", lines: [`${plural(mail.length, "email")} summarized, ${imp.length} important`, ...imp.slice(0, 4).map((e) => `${e.fromName || e.fromEmail}: ${e.subject}`)] });
  } else unavailable.push("Email");

  // Health: this week vs the week before.
  const rows = input.health.filter((h) => !h.deleted);
  if (rows.length) {
    const merged = mergeDays(rows);
    const thisWeek = summarize(lastDays(merged, to, 7), "steps");
    const prev = summarize(lastDays(merged, addDays(to, -7), 7), "steps");
    const ex = summarize(lastDays(merged, to, 7), "exerciseMinutes");
    summary.push(`You took ${thisWeek.total.toLocaleString("en-US")} steps.`);
    sections.push({ title: "Health activity", lines: [`${thisWeek.total.toLocaleString("en-US")} steps over ${plural(thisWeek.daysWithData, "day")} with data${prev.daysWithData ? ` (week before: ${prev.total.toLocaleString("en-US")})` : ""}`, ...(ex.daysWithData ? [`${Math.round(ex.total)} exercise minutes`] : [])] });
  } else unavailable.push("Health");

  // Productivity.
  const tasks = input.tasks.filter((t) => !t.deleted);
  const habits = input.habits.filter((h) => !h.deleted && !h.archived);
  if (tasks.length || habits.length) {
    const doneTasks = tasks.filter((t) => inWeek(local(t.doneAt)));
    const lines = [`${plural(doneTasks.length, "task")} finished`];
    for (const h of habits) {
      const planned = Array.from({ length: 7 }, (_, i) => addDays(from, i)).filter((day) => isPlanned(h, day));
      const counts = new Map(input.habitLogs.filter((l) => !l.deleted && l.habitId === h.id).map((l) => [l.day, l.count]));
      const hit = planned.filter((day) => (counts.get(day) ?? 0) >= h.target).length;
      lines.push(`${h.name}: ${hit} of ${planned.length} planned days · streak ${habitStats(h, input.habitLogs, to).current}`);
    }
    summary.push(`You finished ${plural(doneTasks.length, "task")}.`);
    sections.push({ title: "Productivity", lines });
  } else unavailable.push("Tasks & habits");

  return { from, to, summary: summary.join(" ") || "Not much to recap yet. Connect sources or add data, and next week's recap will fill in.", sections, unavailable };
}
