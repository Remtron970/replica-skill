import type { Course, GradeCategory, GradeItem, GradingScale, PastCourse, Term } from "../../features/academics/types";
import type { Assignment } from "../../features/assignments/types";
import type { EmailRecord } from "../../features/email/types";
import type { HealthDay, WeightEntry } from "../../features/health/types";
import type { CalendarEvent } from "../../features/calendar/types";
import type { Goal, GoalEntry, Habit, HabitLog, Task } from "../../features/productivity/types";
import type { DayType, ScheduleBlock, ScheduleException } from "../../features/schedule/blockSchedule";
import { Collection, type Source, type SyncRecord } from "./collection";
import type { CollectionBinding } from "./engine";

/**
 * Every synced collection, its Supabase table, and how fields map between the
 * app (camelCase) and the database (snake_case). Order matters for sync only
 * in that parents are uploaded first, which keeps other devices tidy.
 */

type FieldMap<T> = { [K in Exclude<keyof T, keyof SyncRecord>]-?: string };

function binding<T extends SyncRecord>(
  collection: Collection<T>,
  table: string,
  fields: FieldMap<T>,
  /** Postgres numeric columns, which can arrive as strings; converted to numbers. */
  numeric: (keyof T)[] = [],
): CollectionBinding<T> {
  const entries = Object.entries(fields) as [keyof T, string][];
  return {
    collection,
    table,
    toRow: (r, userId) => {
      const row: Record<string, unknown> = {
        id: r.id,
        user_id: userId,
        client_updated_at: new Date(r.clientUpdatedAt).toISOString(),
        deleted: r.deleted,
        source: r.source,
        external_id: r.externalId ?? null,
      };
      for (const [k, col] of entries) row[col] = r[k] ?? null;
      return row;
    },
    fromRow: (row) => {
      const r = {
        id: row.id as string,
        clientUpdatedAt: Date.parse(row.client_updated_at as string),
        deleted: row.deleted === true,
        source: row.source as Source,
        externalId: (row.external_id as string | null) ?? null,
      } as Record<string, unknown>;
      for (const [k, col] of entries) {
        const v = row[col];
        r[k as string] = numeric.includes(k) && typeof v === "string" ? Number(v) : v;
      }
      return r as unknown as T;
    },
  };
}

export const store = {
  terms: new Collection<Term>("terms"),
  scales: new Collection<GradingScale>("grading_scales"),
  courses: new Collection<Course>("courses"),
  categories: new Collection<GradeCategory>("grade_categories"),
  items: new Collection<GradeItem>("grade_items"),
  pastCourses: new Collection<PastCourse>("past_courses"),
  dayTypes: new Collection<DayType>("day_types"),
  blocks: new Collection<ScheduleBlock>("schedule_blocks"),
  exceptions: new Collection<ScheduleException>("schedule_exceptions"),
  assignments: new Collection<Assignment>("assignments"),
  emails: new Collection<EmailRecord>("emails"),
  health: new Collection<HealthDay>("health_daily"),
  weights: new Collection<WeightEntry>("weight_entries"),
  events: new Collection<CalendarEvent>("events"),
  tasks: new Collection<Task>("tasks"),
  habits: new Collection<Habit>("habits"),
  habitLogs: new Collection<HabitLog>("habit_logs"),
  goals: new Collection<Goal>("goals"),
  goalEntries: new Collection<GoalEntry>("goal_entries"),
};

export const bindings = [
  binding(store.terms, "terms", { name: "name", startsOn: "starts_on", endsOn: "ends_on", isCurrent: "is_current" }),
  binding(store.scales, "grading_scales", { name: "name", bands: "bands" }),
  binding(store.courses, "courses", {
    termId: "term_id",
    name: "name",
    teacher: "teacher",
    room: "room",
    color: "color",
    credits: "credits",
    level: "level",
    gradingMode: "grading_mode",
    manualPercent: "manual_percent",
    scaleId: "scale_id",
    archived: "archived",
  }, ["credits", "manualPercent"]),
  binding(store.categories, "grade_categories", { courseId: "course_id", name: "name", weight: "weight", sort: "sort" }, ["weight", "sort"]),
  binding(store.items, "grade_items", {
    courseId: "course_id",
    categoryId: "category_id",
    title: "title",
    earned: "earned",
    possible: "possible",
    gradedOn: "graded_on",
    dueOn: "due_on",
    excused: "excused",
    missing: "missing",
    notes: "notes",
  }, ["earned", "possible"]),
  binding(store.pastCourses, "past_courses", { termName: "term_name", name: "name", credits: "credits", level: "level", letter: "letter", points: "points" }, ["credits", "points"]),
  binding(store.dayTypes, "day_types", { name: "name", short: "short", sort: "sort" }, ["sort"]),
  binding(store.blocks, "schedule_blocks", { dayTypeId: "day_type_id", courseId: "course_id", title: "title", room: "room", teacher: "teacher", start: "start_time", end: "end_time" }),
  binding(store.exceptions, "schedule_exceptions", { date: "date", kind: "kind", dayTypeId: "day_type_id", note: "note" }),
  binding(store.assignments, "assignments", {
    courseId: "course_id",
    title: "title",
    description: "description",
    dueAt: "due_at",
    dueHasTime: "due_has_time",
    priority: "priority",
    status: "status",
    completedAt: "completed_at",
    submitted: "submitted",
    url: "url",
    reminderMinutes: "reminder_minutes",
  }),
  binding(store.emails, "emails", {
    threadId: "thread_id",
    fromName: "from_name",
    fromEmail: "from_email",
    subject: "subject",
    snippet: "snippet",
    receivedAt: "received_at",
    labels: "labels",
    unread: "unread",
    category: "category",
    summary: "summary",
    summarySource: "summary_source",
    hasDeadline: "has_deadline",
    deadlineOn: "deadline_on",
    needsReply: "needs_reply",
    isSchool: "is_school",
    importance: "importance",
    webUrl: "web_url",
    dismissed: "dismissed",
  }, ["importance"]),
  binding(store.health, "health_daily", { day: "day", steps: "steps", distanceKm: "distance_km", activeEnergyKcal: "active_energy_kcal", exerciseMinutes: "exercise_minutes" }, ["steps", "distanceKm", "activeEnergyKcal", "exerciseMinutes"]),
  binding(store.weights, "weight_entries", { measuredAt: "measured_at", weightKg: "weight_kg" }, ["weightKg"]),
  binding(store.events, "events", { title: "title", startsAt: "starts_at", endsAt: "ends_at", allDay: "all_day", location: "location", notes: "notes", calendarName: "calendar_name", url: "url", repeat: "repeat", repeatUntil: "repeat_until", reminderMinutes: "reminder_minutes" }),
  binding(store.tasks, "tasks", { title: "title", notes: "notes", dueOn: "due_on", priority: "priority", doneAt: "done_at", goalId: "goal_id" }),
  binding(store.habits, "habits", { name: "name", days: "days", target: "target", color: "color", archived: "archived", sort: "sort" }),
  binding(store.habitLogs, "habit_logs", { habitId: "habit_id", day: "day", count: "count" }),
  binding(store.goals, "goals", { title: "title", kind: "kind", target: "target", unit: "unit", deadline: "deadline", milestones: "milestones", archived: "archived" }, ["target"]),
  binding(store.goalEntries, "goal_entries", { goalId: "goal_id", day: "day", amount: "amount", note: "note" }, ["amount"]),
] as unknown as CollectionBinding<SyncRecord>[];

export const allCollections = Object.values(store) as Collection<SyncRecord>[];
