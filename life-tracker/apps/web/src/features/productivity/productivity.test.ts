import { describe, expect, it } from "vitest";
import { goalProgress, habitLogId, habitStats, habitsPerDay, sortTasks, taskBucket, tasksDonePerWeek } from "./logic";
import type { Goal, GoalEntry, Habit, HabitLog, Task } from "./types";

const base = { clientUpdatedAt: 1, deleted: false, source: "manual" as const, externalId: null };
let n = 0;
const task = (o: Partial<Task>): Task => ({ ...base, id: `t${++n}`, title: "T", notes: null, dueOn: null, priority: "normal", doneAt: null, goalId: null, ...o });
const habit: Habit = { ...base, id: "h1", name: "Read", days: [1, 2, 3, 4, 5], target: 1, color: null, archived: false, sort: 0 };
const log = (day: string, count = 1): HabitLog => ({ ...base, id: `l-${day}`, habitId: "h1", day, count });

describe("tasks", () => {
  it("buckets and sorts by due date then priority", () => {
    const today = "2026-11-30";
    expect(["2026-11-29", "2026-11-30", "2026-12-02", null].map((d) => taskBucket(task({ dueOn: d }), today))).toEqual(["overdue", "today", "upcoming", "someday"]);
    expect(taskBucket(task({ dueOn: "2026-11-01", doneAt: "x" }), today)).toBe("done");
    const s = sortTasks([task({ title: "b", dueOn: "2026-12-01" }), task({ title: "a", dueOn: "2026-12-01", priority: "high" }), task({ title: "c" }), task({ title: "d", dueOn: "2026-11-30" })]);
    expect(s.map((t) => t.title)).toEqual(["d", "a", "b", "c"]);
  });
  it("counts tasks finished each week", () => {
    const done = [task({ doneAt: new Date(2026, 10, 30, 9).toISOString() }), task({ doneAt: new Date(2026, 10, 24, 9).toISOString() }), task({ doneAt: new Date(2026, 10, 25, 9).toISOString(), deleted: true })];
    expect(tasksDonePerWeek(done, "2026-12-02", 2, 1)).toEqual([{ weekOf: "2026-11-23", done: 1 }, { weekOf: "2026-11-30", done: 1 }]);
  });
});

describe("habit streaks", () => {
  // Mon 23 → Fri 27 Nov done; weekend off-plan; Mon 30 = today.
  const logs = ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27"].map((d) => log(d));
  it("weekends off the plan don't break a streak; an unfinished today doesn't either", () => {
    expect(habitStats(habit, logs, "2026-11-30")).toMatchObject({ current: 5, doneToday: false, plannedToday: true });
    expect(habitStats(habit, [...logs, log("2026-11-30")], "2026-11-30")).toMatchObject({ current: 6, doneToday: true });
  });
  it("a missed planned day ends the streak; best streak is remembered", () => {
    const s = habitStats(habit, [...logs, log("2026-12-02")], "2026-12-02"); // Tue 1 Dec missed
    expect(s).toMatchObject({ current: 1, best: 5 });
  });
  it("needs the daily target; completion rate over planned days", () => {
    const twice = { ...habit, target: 2 };
    expect(habitStats(twice, [log("2026-11-27", 1)], "2026-11-27").doneToday).toBe(false);
    expect(habitStats(twice, [log("2026-11-27", 2)], "2026-11-27").doneToday).toBe(true);
    expect(habitStats(habit, logs, "2026-11-30", "2026-11-23").rate30).toBe(100); // today not done yet isn't counted against you
    expect(habitStats(habit, logs.slice(0, 4), "2026-11-28", "2026-11-23").rate30).toBe(80);
  });
  it("same log id on every device; chart counts planned habits per day", async () => {
    expect(await habitLogId("h1", "2026-11-30")).toBe(await habitLogId("h1", "2026-11-30"));
    expect(await habitLogId("h1", "2026-11-30")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await habitLogId("h1", "2026-12-01")).not.toBe(await habitLogId("h1", "2026-11-30"));
    expect(habitsPerDay([habit], logs, "2026-11-29", 3)).toEqual([{ day: "2026-11-27", planned: 1, done: 1 }, { day: "2026-11-28", planned: 0, done: 0 }, { day: "2026-11-29", planned: 0, done: 0 }]);
  });
});

describe("goals", () => {
  const goal: Goal = { ...base, id: "g1", title: "Read 12 books", kind: "number", target: 12, unit: "books", deadline: "2026-12-31", milestones: [], archived: false };
  const entry = (day: string, amount: number): GoalEntry => ({ ...base, id: `e-${day}-${amount}`, goalId: "g1", day, amount, note: null });
  it("adds up entries, tracks history and the pace needed", () => {
    const p = goalProgress(goal, [entry("2026-10-01", 3), entry("2026-11-01", 4), entry("2026-11-01", 1), { ...entry("2026-11-02", 5), deleted: true }], "2026-11-30");
    expect(p).toMatchObject({ value: 8, target: 12, done: false, daysLeft: 31, perDayNeeded: 0.13 });
    expect(p.fraction).toBeCloseTo(0.667, 2);
    expect(p.history).toEqual([{ day: "2026-10-01", total: 3 }, { day: "2026-11-01", total: 8 }]);
  });
  it("milestone goals count finished steps", () => {
    const m = goalProgress({ ...goal, kind: "milestones", target: null, milestones: [{ id: "a", title: "Outline", done: true }, { id: "b", title: "Draft", done: false }] }, [], "2026-11-30");
    expect(m).toMatchObject({ value: 1, target: 2, fraction: 0.5, done: false });
  });
});
