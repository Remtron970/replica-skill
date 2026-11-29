/**
 * Runs Life Tracker AI's tools on this device, reading the user's own data.
 * Results are compact JSON with local dates/times. Nothing here changes data.
 */
import { AI_SECTIONS, SECTION_LABEL, TOOL_BY_NAME, validateInput, type AiSection } from "../../../../../supabase/functions/_shared/ai/tools.ts";
import type { Category } from "../../../../../supabase/functions/_shared/news/model.ts";
import { averageOf, cumulativeGpa, localDate, summarizeCourses, termGpa } from "../academics/grades";
import type { Course, GradeCategory, GradeItem, GradingScale, PastCourse, Term } from "../academics/types";
import type { Assignment } from "../assignments/types";
import { occurrences } from "../calendar/recurrence";
import type { CalendarEvent } from "../calendar/types";
import type { EmailRecord } from "../email/types";
import { goalStreak, lastDays, mergeDays, summarize } from "../health/stats";
import type { HealthDay, WeightEntry } from "../health/types";
import { feed, groupStories, type Article } from "../news/newsLogic";
import type { Alert, Weather } from "../news/weather";
import { goalProgress, habitStats, isPlanned, taskBucket } from "../productivity/logic";
import type { Goal, GoalEntry, Habit, HabitLog, Task } from "../productivity/types";
import { occurrencesFor, ScheduleCalendar, type DayType, type ScheduleBlock, type ScheduleException } from "../schedule/blockSchedule";
import type { Prefs } from "../../lib/sync";

/** Everything the tools can read (a snapshot of the device's data). */
export interface AiData {
  prefs: Prefs;
  terms: Term[];
  scales: GradingScale[];
  courses: Course[];
  categories: GradeCategory[];
  items: GradeItem[];
  pastCourses: PastCourse[];
  dayTypes: DayType[];
  blocks: ScheduleBlock[];
  exceptions: ScheduleException[];
  assignments: Assignment[];
  emails: EmailRecord[];
  health: HealthDay[];
  weights: WeightEntry[];
  events: CalendarEvent[];
  tasks: Task[];
  habits: Habit[];
  habitLogs: HabitLog[];
  goals: Goal[];
  goalEntries: GoalEntry[];
  news: Article[];
  signedIn: boolean;
  /** Loads the weather for the chosen city (cached). */
  weather: () => Promise<{ weather: Weather | null; alerts: Alert[] | null; error: string | null }>;
}

const live = <T extends { deleted: boolean }>(l: T[]) => l.filter((x) => !x.deleted);
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const hhmm = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const dayOf = (iso: string) => DAYS[new Date(`${iso}T12:00:00`).getDay()];
const addDays = (iso: string, n: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  return localDate(new Date(y, m - 1, d + n));
};
const when = (d: Date) => ({ date: localDate(d), weekday: DAYS[d.getDay()], time: hhmm(d) });

function schedule(data: AiData) {
  const types = live(data.dayTypes).sort((a, b) => a.sort - b.sort);
  const cal = new ScheduleCalendar(data.prefs.schedule, live(data.exceptions), types);
  return { cal, types, isSetUp: types.length > 0 && live(data.blocks).length > 0 };
}

function currentCourses(data: AiData) {
  const term = live(data.terms).find((t) => t.isCurrent) ?? null;
  const active = live(data.courses).filter((c) => !c.archived);
  const inTerm = term ? active.filter((c) => c.termId === term.id || c.termId === null) : active;
  return { term, summaries: summarizeCourses(inTerm, live(data.categories), live(data.items), live(data.scales), data.prefs.academic) };
}

const courseNameOf = (data: AiData) => {
  const m = new Map(live(data.courses).map((c) => [c.id, c.name]));
  return (id: string | null) => (id ? (m.get(id) ?? null) : null);
};

type Runner = (input: Record<string, unknown>, data: AiData, now: Date) => unknown | Promise<unknown>;

const RUNNERS: Record<string, Runner> = {
  get_grades: ({ include_recent }, data, now) => {
    const { term, summaries } = currentCourses(data);
    if (!summaries.length) return { status: "No classes entered yet. The user can add them in Academics or connect Canvas/Google Classroom in Settings." };
    const s = data.prefs.academic;
    const gpa = termGpa(summaries, s);
    const cum = cumulativeGpa(summaries, live(data.pastCourses), s);
    const nameOf = courseNameOf(data);
    const since = addDays(localDate(now), -14);
    return {
      term: term?.name ?? null,
      gpa: { unweighted: gpa.unweighted, weighted: gpa.weighted, cumulative_unweighted: cum.unweighted, cumulative_weighted: cum.weighted },
      average_percent: averageOf(summaries),
      classes: summaries.map((x) => ({ name: x.course.name, teacher: x.course.teacher || null, percent: x.result.percent === null ? null : Math.round(x.result.percent * 10) / 10, letter: x.letter, graded_items: x.result.graded, missing: x.result.missing, level: x.course.level, source: x.course.source })),
      ...(include_recent
        ? {
            recent_grades: live(data.items)
              .filter((i) => i.gradedOn && i.gradedOn >= since && i.earned !== null && i.possible)
              .sort((a, b) => (b.gradedOn ?? "").localeCompare(a.gradedOn ?? ""))
              .slice(0, 25)
              .map((i) => ({ class: nameOf(i.courseId), title: i.title, score: `${i.earned}/${i.possible}`, percent: Math.round(((i.earned as number) / (i.possible as number)) * 1000) / 10, date: i.gradedOn, missing: i.missing })),
          }
        : {}),
    };
  },

  get_schedule: ({ start_date, days }, data) => {
    const { cal, types, isSetUp } = schedule(data);
    if (!isSetUp) return { status: "The class schedule isn't set up yet (Schedule → set up)." };
    const typeName = new Map(types.map((t) => [t.id, t.name]));
    return Array.from({ length: days as number }, (_, i) => {
      const iso = addDays(start_date as string, i);
      const d = new Date(`${iso}T12:00:00`);
      const info = cal.dayInfo(d);
      if (!info.school) return { date: iso, weekday: dayOf(iso), school: false, reason: info.why === "no_school" ? (info.note ?? "No school") : info.why.replace(/_/g, " ") };
      return { date: iso, weekday: dayOf(iso), school: true, day_type: typeName.get(info.dayTypeId) ?? null, classes: occurrencesFor(cal, live(data.blocks), d).map((o) => ({ title: o.block.title, start: hhmm(o.start), end: hhmm(o.end), room: o.block.room || null, teacher: o.block.teacher || null })) };
    });
  },

  get_assignments: ({ filter, due_within_days }, data, now) => {
    const nameOf = courseNameOf(data);
    const list = live(data.assignments);
    if (!list.length) return { status: "No assignments yet. They come from Canvas/Google Classroom (Settings) or can be added in Assignments." };
    const t = now.getTime();
    const limit = (due_within_days as number) > 0 ? t + (due_within_days as number) * 86_400_000 : Infinity;
    const out = list
      .map((a) => {
        const due = a.dueAt ? new Date(a.dueAt) : null;
        if (due && !a.dueHasTime) due.setHours(23, 59, 0, 0);
        const done = a.status === "done" || a.submitted;
        return { a, due, done, overdue: !done && !!due && due.getTime() < t };
      })
      .filter((x) => (filter === "done" ? x.done : filter === "open" ? !x.done : filter === "overdue" ? x.overdue : true))
      .filter((x) => x.overdue || !x.due || x.due.getTime() <= limit || filter === "done")
      .sort((x, y) => (x.due?.getTime() ?? Infinity) - (y.due?.getTime() ?? Infinity))
      .slice(0, 40);
    return out.map(({ a, due, done, overdue }) => ({
      title: a.title,
      class: nameOf(a.courseId),
      due: due ? { ...when(due), time: a.dueHasTime ? hhmm(due) : "end of day" } : null,
      status: done ? "done" : overdue ? "overdue" : a.status === "doing" ? "in progress" : "to do",
      priority: a.priority,
      source: a.source,
      description: a.description ? a.description.slice(0, 300) : null,
    }));
  },

  get_email_summaries: ({ days, category }, data, now) => {
    const since = now.getTime() - (days as number) * 86_400_000;
    const list = live(data.emails).filter((e) => !e.dismissed && Date.parse(e.receivedAt) >= since && (category === "all" || e.category === category));
    if (!live(data.emails).length) return { status: "No emails yet: Gmail isn't connected and nothing was pasted (Email)." };
    return list
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
      .slice(0, 40)
      .map((e) => ({ from: e.fromName || e.fromEmail, subject: e.subject, summary: e.summary, received: when(new Date(e.receivedAt)), category: e.category, deadline: e.hasDeadline ? e.deadlineOn : null, needs_reply: e.needsReply, unread: e.unread, school: e.isSchool }));
  },

  get_health_summary: ({ days }, data, now) => {
    const rows = live(data.health);
    const h = data.prefs.health;
    if (!rows.length && !(h.trackWeight && live(data.weights).length)) return { status: "No health data yet. Connect Apple Health with the Shortcut or enter numbers in Health." };
    const merged = mergeDays(rows);
    const today = localDate(now);
    const series = lastDays(merged, today, days as number);
    const imperial = h.units === "imperial";
    const dist = (km: number | null) => (km === null ? null : imperial ? Math.round((km / 1.609344) * 100) / 100 : km);
    return {
      units: imperial ? "miles" : "km",
      step_goal: h.stepGoal,
      goal_streak_days: goalStreak(merged, today, h.stepGoal),
      days: series.filter((d) => merged.has(d.day)).map((d) => ({ date: d.day, steps: d.steps, distance: dist(d.distanceKm), active_kcal: d.activeEnergyKcal, exercise_min: d.exerciseMinutes, from_apple_health: d.fromHealth })),
      totals: { steps: summarize(series, "steps"), exercise_min: summarize(series, "exerciseMinutes") },
      ...(h.trackWeight ? { weight: live(data.weights).sort((a, b) => b.measuredAt.localeCompare(a.measuredAt)).slice(0, 10).map((w) => ({ date: w.measuredAt.slice(0, 10), value: imperial ? Math.round((w.weightKg / 0.45359237) * 10) / 10 : w.weightKg, unit: imperial ? "lb" : "kg" })) } : { weight: "not tracked (turned off by the user)" }),
    };
  },

  get_news: ({ category, limit }, data, now) => {
    if (!data.signedIn) return { status: "Headlines need cloud sync and sign-in (News)." };
    if (!data.news.length) return { status: "No headlines saved yet. Opening News refreshes them." };
    const region = data.prefs.news.location?.regionKey ?? null;
    const stories = feed(groupStories(data.news.filter((a) => a.regionKey === "world" || a.regionKey === region), now), { category: category as Category | "top", hidden: data.prefs.news.hidden, muted: data.prefs.news.muted });
    return stories.slice(0, limit as number).map((s) => ({ headline: s.lead.title, summary: s.lead.summary, outlet: s.lead.sourceName, published: when(new Date(s.lead.publishedAt)), link: s.lead.url, reported_by_outlets: s.sources.length, developing: s.developing, breaking: s.breaking, section: s.lead.category }));
  },

  get_weather: async (_i, data) => {
    const place = data.prefs.news.location;
    if (!place) return { status: "No city chosen yet (News → choose your city)." };
    const r = await data.weather();
    if (!r.weather) return { status: r.error ?? "Weather couldn't be loaded right now.", city: place.label };
    const unit = r.weather.unit === "f" ? "°F" : "°C";
    return { city: place.label, unit, now: r.weather.current, days: r.weather.days, alerts: r.alerts === null ? "couldn't be checked" : r.alerts.map((a) => ({ event: a.event, severity: a.severity, area: a.area, ends: a.ends, instruction: a.instruction })) };
  },

  get_calendar: ({ start_date, days }, data) => {
    const from = new Date(`${start_date}T00:00:00`);
    const to = new Date(`${addDays(start_date as string, days as number)}T00:00:00`);
    const occ = live(data.events).flatMap((e) => occurrences(e, from, to)).sort((a, b) => a.start.getTime() - b.start.getTime());
    if (!live(data.events).length) return { status: "No calendar events yet (Calendar: add events, import a .ics file or connect Google Calendar)." };
    return occ.slice(0, 80).map((o) => ({ title: o.event.title, ...(o.allDay ? { all_day: true, first_day: o.firstDay, last_day: o.lastDay } : { start: when(o.start), end: hhmm(o.end) }), location: o.event.location, calendar: o.event.calendarName ?? (o.event.source === "manual" ? "Life Tracker" : o.event.source), repeats: o.event.repeat !== "none" ? o.event.repeat : null }));
  },

  get_productivity: (_i, data, now) => {
    const today = localDate(now);
    const tasks = live(data.tasks);
    const habits = live(data.habits).filter((h) => !h.archived);
    const goals = live(data.goals).filter((g) => !g.archived);
    if (!tasks.length && !habits.length && !goals.length) return { status: "No tasks, habits or goals yet (Productivity)." };
    const goalName = new Map(goals.map((g) => [g.id, g.title]));
    return {
      tasks: tasks
        .filter((t) => taskBucket(t, today) !== "done" || (t.doneAt && localDate(new Date(t.doneAt)) === today))
        .slice(0, 50)
        .map((t) => ({ title: t.title, due: t.dueOn, status: taskBucket(t, today), priority: t.priority, goal: t.goalId ? (goalName.get(t.goalId) ?? null) : null })),
      habits: habits.map((h) => {
        const s = habitStats(h, live(data.habitLogs), today);
        return { name: h.name, planned_today: isPlanned(h, today), done_today: s.doneToday, current_streak_days: s.current, best_streak_days: s.best, completion_30_days_percent: s.rate30 };
      }),
      goals: goals.map((g) => {
        const p = goalProgress(g, live(data.goalEntries), today);
        return { title: g.title, progress: g.kind === "number" ? `${p.value} of ${p.target}${g.unit ? ` ${g.unit}` : ""}` : `${p.value} of ${p.target} milestones`, percent: Math.round(p.fraction * 100), deadline: g.deadline, days_left: p.daysLeft, per_day_needed: p.perDayNeeded, next_milestones: g.kind === "milestones" ? g.milestones.filter((m) => !m.done).slice(0, 3).map((m) => m.title) : undefined };
      }),
    };
  },
};

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}

/** A tool_result for one tool call. Never throws. */
export async function runTool(call: ToolCall, data: AiData, allowed: Set<AiSection>, now = new Date()) {
  const def = TOOL_BY_NAME.get(call.name);
  const result = (content: unknown, isError = false) => ({ type: "tool_result" as const, tool_use_id: call.id, content: typeof content === "string" ? content : JSON.stringify(content), ...(isError ? { is_error: true } : {}) });
  if (!def) return result(`Unknown tool ${call.name}.`, true);
  if (!allowed.has(def.section)) return result(`${SECTION_LABEL[def.section]} is turned off for the AI in AI settings. Tell the user they can turn it on there.`, true);
  const v = validateInput(def, call.input);
  if (!v.ok) return result({ INVALID_INPUT: v.error, received: call.input }, true);
  try {
    return result(await RUNNERS[call.name](v.value, data, now));
  } catch {
    return result("This tool failed on the device. Tell the user the data couldn't be read right now.", true);
  }
}

/** The <app_context> block sent with each user message. */
export function appContext(data: AiData, allowed: Set<AiSection>, now: Date): string {
  const today = localDate(now);
  const status: Record<AiSection, string> = {
    academics: (() => {
      const { summaries } = currentCourses(data);
      return summaries.length ? `${summaries.length} classes, ${summaries.filter((s) => s.result.percent !== null).length} with grades` : "no classes entered";
    })(),
    schedule: schedule(data).isSetUp ? "block schedule set up" : "not set up",
    assignments: (() => {
      const l = live(data.assignments);
      const src = [...new Set(l.map((a) => a.source))].join(", ");
      return l.length ? `${l.length} assignments (sources: ${src})` : "none yet; no school platform has synced";
    })(),
    email: live(data.emails).length ? `${live(data.emails).length} email summaries (sources: ${[...new Set(live(data.emails).map((e) => e.source))].join(", ")})` : "no email connected or pasted",
    health: live(data.health).length ? `data on ${mergeDays(live(data.health)).size} days; weight tracking ${data.prefs.health.trackWeight ? "on" : "off"}` : "no health data",
    news: `${data.prefs.news.location ? `city: ${data.prefs.news.location.label}` : "no city chosen"}; ${data.signedIn ? `${data.news.length} saved headlines` : "headlines need sign-in"}`,
    calendar: live(data.events).length ? `${live(data.events).length} events (sources: ${[...new Set(live(data.events).map((e) => e.source))].join(", ")})` : "no events",
    productivity: `${live(data.tasks).length} tasks, ${live(data.habits).filter((h) => !h.archived).length} habits, ${live(data.goals).filter((g) => !g.archived).length} goals`,
  };
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const lines = AI_SECTIONS.map((s) => `- ${SECTION_LABEL[s]}: ${allowed.has(s) ? status[s] : "TURNED OFF by the user for the AI"}`);
  return `<app_context>\nNow: ${DAYS[now.getDay()]}, ${today} ${hhmm(now)} (${tz})\nName: ${data.prefs.name || "not set"}\nSections:\n${lines.join("\n")}\n</app_context>`;
}
