import { describe, expect, it } from "vitest";
import { weeklyRecap, type RecapInput } from "./weekly";

const base = { clientUpdatedAt: 1, deleted: false, source: "manual" as const, externalId: null };
const NOW = new Date(2026, 11, 6, 18); // Sunday 6 Dec 2026, 6 PM
const empty: RecapInput = { assignments: [], items: [], courseName: () => "Chemistry", emails: [], health: [], tasks: [], habits: [], habitLogs: [] };

describe("weekly recap", () => {
  it("says what isn't set up instead of inventing numbers", () => {
    const r = weeklyRecap(empty, NOW);
    expect(r).toMatchObject({ from: "2026-11-30", to: "2026-12-06", sections: [], unavailable: ["Grades", "Assignments", "Email", "Health", "Tasks & habits"] });
    expect(r.summary).toMatch(/Not much to recap yet/);
  });

  it("covers grades, assignment completion, email, health vs last week, and habits", () => {
    const r = weeklyRecap(
      {
        ...empty,
        items: [{ ...base, id: "i1", courseId: "c1", categoryId: null, title: "Quiz", earned: 9, possible: 10, gradedOn: "2026-12-02", dueOn: null, excused: false, missing: false, notes: "" }] as never,
        assignments: [
          { ...base, id: "a1", courseId: null, title: "Essay", description: "", dueAt: new Date(2026, 11, 3, 23, 59).toISOString(), dueHasTime: true, priority: "normal", status: "done", completedAt: null, submitted: false, url: null, reminderMinutes: null },
          { ...base, id: "a2", courseId: null, title: "Lab", description: "", dueAt: new Date(2026, 11, 4, 12).toISOString(), dueHasTime: true, priority: "normal", status: "todo", completedAt: null, submitted: false, url: null, reminderMinutes: null },
        ] as never,
        emails: [{ ...base, id: "e1", fromName: "Ms. Rivera", fromEmail: "", subject: "Field trip", receivedAt: new Date(2026, 11, 2, 9).toISOString(), category: "important" }] as never,
        health: [
          { ...base, id: "h1", day: "2026-12-05", steps: 8000, distanceKm: null, activeEnergyKcal: null, exerciseMinutes: 30 },
          { ...base, id: "h2", day: "2026-11-28", steps: 5000, distanceKm: null, activeEnergyKcal: null, exerciseMinutes: null },
        ] as never,
        tasks: [{ ...base, id: "t1", title: "Poster", notes: null, dueOn: null, priority: "normal", doneAt: new Date(2026, 11, 4, 9).toISOString(), goalId: null }],
        habits: [{ ...base, id: "hb", name: "Read", days: [1, 2, 3, 4, 5], target: 1, color: null, archived: false, sort: 0 }],
        habitLogs: ["2026-11-30", "2026-12-01", "2026-12-02"].map((day) => ({ ...base, id: day, habitId: "hb", day, count: 1 })),
      },
      NOW,
    );
    expect(r.summary).toBe("You got 1 new grade (average 90%). You finished 1 of 2 assignments due this week. You took 8,000 steps. You finished 1 task.");
    expect(r.sections.map((s) => s.title)).toEqual(["Academic progress", "Assignment completion", "Email activity", "Health activity", "Productivity"]);
    expect(r.sections[1].lines).toEqual(["1 of 2 done", "Still open: Lab"]);
    expect(r.sections[2].lines).toEqual(["1 email summarized, 1 important", "Ms. Rivera: Field trip"]);
    expect(r.sections[3].lines).toEqual(["8,000 steps over 1 day with data (week before: 5,000)", "30 exercise minutes"]);
    expect(r.sections[4].lines).toEqual(["1 task finished", "Read: 3 of 5 planned days · streak 0"]);
    expect(r.unavailable).toEqual([]);
  });
});
