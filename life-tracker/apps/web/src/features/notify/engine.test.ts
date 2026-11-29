import { describe, expect, it } from "vitest";
import { DEFAULT_NOTIFY_SETTINGS as S, type NotifySettings } from "../../lib/sync";
import type { ClassBlock } from "../../lib/schedule";
import { decide, detectedAlerts, inQuietHours, relDay, scheduledAlerts, type Alert, type EngineInput } from "./engine";

const d = (day: number, h = 0, m = 0) => new Date(2026, 11, day, h, m); // December 2026, local time
const block: ClassBlock = { id: "b1", title: "Chemistry", days: [], start: "08:00", end: "09:30", room: "Lab 2" };
const input = (over: Partial<EngineInput> = {}): EngineInput => ({
  assignments: [],
  events: [],
  classes: (day) => (day.getDay() >= 1 && day.getDay() <= 5 ? [{ block, start: new Date(day.getFullYear(), day.getMonth(), day.getDate(), 8), end: new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9, 30) }] : []),
  emails: [],
  news: [],
  weatherAlerts: [],
  briefingText: (at) => `Good morning! Briefing for ${at.getDate()}.`,
  weeklyText: () => "You finished 5 assignments this week.",
  ...over,
});
const keys = (a: Alert[]) => a.map((x) => x.key);

describe("scheduled alerts", () => {
  it("morning briefing at the chosen time, class alerts before class (school days only)", () => {
    const a = scheduledAlerts(input(), S, d(1, 0), d(1, 23, 59)); // Tue 1 Dec
    expect(a.map((x) => [x.kind, x.title, new Date(x.at).getHours(), new Date(x.at).getMinutes()])).toEqual([
      ["briefing", "Your morning briefing", 7, 0],
      ["class", "Chemistry starts at 8:00 AM", 7, 55],
    ]);
    expect(a[0]).toMatchObject({ body: "Good morning! Briefing for 1.", to: "/briefing" });
    expect(a[1].body).toBe("Lab 2 · in 5 minutes");
    expect(scheduledAlerts(input(), S, d(5, 0), d(5, 23)).filter((x) => x.kind === "class")).toEqual([]); // Saturday
  });

  it("weekly recap on the chosen day", () => {
    const a = scheduledAlerts(input(), S, d(6, 12), d(6, 23)); // Sunday 6 Dec, 6 PM default
    expect(a).toEqual([expect.objectContaining({ key: "weekly:2026-12-06", kind: "weekly", to: "/briefing?view=week" })]);
  });

  it("deadline alerts the chosen hours before, plus the assignment's own reminder, never for done work", () => {
    const due = d(3, 23, 59);
    const a = scheduledAlerts(input({ assignments: [{ id: "a1", title: "Lab report", course: "Chemistry", due, done: false, reminderMinutes: 60 }, { id: "a2", title: "Done", course: null, due, done: true, reminderMinutes: null }] }), S, d(2, 0), d(3, 23, 59));
    const due1 = a.filter((x) => x.kind === "deadline");
    expect(due1.map((x) => [x.title, x.body])).toEqual([
      ["Due tomorrow: Lab report", "Chemistry · due tomorrow at 11:59 PM"],
      ["Due today: Lab report", "Chemistry · due today at 11:59 PM"],
    ]);
    expect(new Set(keys(due1)).size).toBe(2);
  });

  it("event reminders at each event's reminder time", () => {
    const ev = { id: "e1", clientUpdatedAt: 1, deleted: false, source: "manual" as const, externalId: null, title: "Dentist", startsAt: d(2, 15, 45).toISOString(), endsAt: d(2, 16, 30).toISOString(), allDay: false, location: "Main St", notes: null, calendarName: null, url: null, repeat: "none" as const, repeatUntil: null, reminderMinutes: 30 };
    const a = scheduledAlerts(input({ events: [ev], classes: undefined }), { ...S, briefing: { ...S.briefing, enabled: false } }, d(2, 0), d(2, 23));
    expect(a).toEqual([expect.objectContaining({ kind: "event", title: "Dentist", body: "Starts today at 3:45 PM · Main St", at: d(2, 15, 15).getTime() })]);
  });

  it("windows don't overlap: each alert belongs to exactly one check", () => {
    const one = scheduledAlerts(input(), S, d(1, 0), d(1, 7, 0));
    const two = scheduledAlerts(input(), S, d(1, 7, 0), d(1, 12));
    expect(keys(one)).toEqual(["briefing:2026-12-01"]);
    expect(keys(two)).toEqual(["class:b1:2026-12-01"]);
  });

  it("turned-off kinds produce nothing", () => {
    const off: NotifySettings = { ...S, briefing: { ...S.briefing, enabled: false }, classes: { ...S.classes, enabled: false }, weekly: { ...S.weekly, enabled: false } };
    expect(scheduledAlerts(input(), off, d(1, 0), d(7, 0))).toEqual([]);
  });
});

describe("detected alerts", () => {
  const now = d(1, 12);
  it("important email, combined when several arrive together; already-seen skipped", () => {
    const e = (id: string) => ({ id, from: "Ms. Rivera", subject: `Subject ${id}`, summary: "Return the form.", receivedAt: d(1, 9).toISOString(), important: true });
    expect(detectedAlerts(input({ emails: [e("1")] }), S, new Set(), now)).toEqual([expect.objectContaining({ key: "email:1", title: "Important email from Ms. Rivera", body: "Subject 1: Return the form." })]);
    expect(detectedAlerts(input({ emails: [e("1"), e("2"), e("3")] }), S, new Set(), now)[0]).toMatchObject({ title: "3 important emails" });
    expect(detectedAlerts(input({ emails: [e("1")] }), S, new Set(["email:1"]), now)).toEqual([]);
  });
  it("breaking news only while fresh; weather warnings are urgent", () => {
    const a = detectedAlerts(input({ news: [{ id: "n1", headline: "Summit", source: "BBC News", at: d(1, 11), breaking: true }, { id: "n2", headline: "Old", source: "X", at: d(1, 6), breaking: true }], weatherAlerts: [{ id: "w1", event: "Winter Storm Warning", area: "Grand Valley; Mesa", isWarning: true, ends: null }, { id: "w2", event: "Wind Advisory", area: "x", isWarning: false, ends: null }] }), S, new Set(), now);
    expect(a.map((x) => [x.key, x.urgent ?? false])).toEqual([["news:n1", false], ["weather:w1", true]]);
  });
});

describe("delivery rules", () => {
  const al = (o: Partial<Alert> = {}): Alert => ({ key: "k", kind: "deadline", title: "t", body: "b", to: "/", at: d(1, 12).getTime(), ...o });
  it("quiet hours (crossing midnight) keep alerts silent, except urgent weather if allowed", () => {
    expect(inQuietHours(S, d(1, 23))).toBe(true);
    expect(inQuietHours(S, d(1, 6, 59))).toBe(true);
    expect(inQuietHours(S, d(1, 7, 0))).toBe(false);
    expect(inQuietHours({ ...S, quiet: { enabled: true, start: "13:00", end: "15:00" } }, d(1, 14))).toBe(true);
    expect(decide(al({ at: d(1, 23).getTime() }), S, [], d(1, 23))).toBe("silent");
    expect(decide(al({ at: d(1, 23).getTime(), kind: "weather", urgent: true }), S, [], d(1, 23))).toBe("notify");
    expect(decide(al({ at: d(1, 23).getTime(), kind: "weather", urgent: true }), { ...S, urgentWeatherInQuiet: false }, [], d(1, 23))).toBe("silent");
  });
  it("hourly limit, one breaking story per 3 hours, and no buzzing for old catch-ups", () => {
    const now = d(1, 12);
    const recent = Array.from({ length: 6 }, (_, i) => ({ at: now.getTime() - i * 60_000, kind: "deadline" as const }));
    expect(decide(al(), S, recent, now)).toBe("silent");
    expect(decide(al(), S, recent.slice(0, 5), now)).toBe("notify");
    expect(decide(al({ kind: "news" }), S, [{ at: now.getTime() - 2 * 3600_000, kind: "news" }], now)).toBe("silent");
    expect(decide(al({ at: now.getTime() - 30 * 60_000 }), S, [], now)).toBe("silent");
  });
  it("relative day words", () => {
    expect(relDay(d(2, 9), d(1, 23))).toBe("tomorrow");
    expect(relDay(d(4, 9), d(1, 9))).toBe("Friday");
  });
});

import { scheduleRows } from "./push";
describe("what's uploaded for phone notifications", () => {
  it("only future scheduled kinds outside quiet hours, with safe in-app links", () => {
    const now = d(1, 12);
    const rows = scheduleRows(
      [
        { key: "a", kind: "deadline", title: "Due tomorrow: Lab", body: "Chemistry", to: "/assignments", at: d(1, 15).getTime() },
        { key: "b", kind: "deadline", title: "Night", body: "", to: "/assignments", at: d(1, 23).getTime() }, // quiet hours
        { key: "c", kind: "email", title: "Email", body: "", to: "/email", at: d(1, 15).getTime() }, // detected kinds aren't scheduled
        { key: "d", kind: "event", title: "Past", body: "", to: "/calendar", at: d(1, 11).getTime() },
        { key: "e", kind: "weekly", title: "Recap", body: "", to: "/briefing?view=week", at: d(6, 18).getTime() },
      ],
      S,
      now,
    );
    expect(rows.map((r) => [r.key, r.url])).toEqual([["a", "/assignments"], ["e", "/briefing?view=week"]]);
    expect(rows[0]).toMatchObject({ kind: "deadline", fire_at: d(1, 15).toISOString(), title: "Due tomorrow: Lab", body: "Chemistry" });
  });
});
