import { describe, expect, it } from "vitest";
import type { ClassBlock, Occurrence } from "../../lib/schedule";
import { agenda, eventReminders, monthGrid, onDay, weekStart } from "./agenda";
import { parseIcs } from "./ics";
import { occurrences } from "./recurrence";
import type { CalendarEvent } from "./types";
import { zonedTimeToUtc } from "./zone";

let n = 0;
const ev = (o: Partial<CalendarEvent>): CalendarEvent => ({
  id: `e${++n}`, clientUpdatedAt: 1, deleted: false, source: "manual", externalId: null,
  title: "Event", startsAt: new Date(2026, 10, 2, 16, 30).toISOString(), endsAt: new Date(2026, 10, 2, 18, 0).toISOString(),
  allDay: false, location: null, notes: null, calendarName: null, url: null, repeat: "none", repeatUntil: null, reminderMinutes: null, ...o,
});
const range = (a: [number, number, number], b: [number, number, number]) => [new Date(a[0], a[1], a[2]), new Date(b[0], b[1], b[2])] as const;

describe("time zones", () => {
  it("converts wall-clock times in a zone, across daylight saving", () => {
    expect(zonedTimeToUtc(2026, 7, 1, 9, 0, 0, "America/Denver").toISOString()).toBe("2026-07-01T15:00:00.000Z"); // MDT −6
    expect(zonedTimeToUtc(2026, 12, 1, 9, 0, 0, "America/Denver").toISOString()).toBe("2026-12-01T16:00:00.000Z"); // MST −7
    expect(zonedTimeToUtc(2026, 3, 8, 3, 30, 0, "America/Denver").toISOString()).toBe("2026-03-08T09:30:00.000Z"); // just after the spring-forward gap
  });
});

describe("repeating events", () => {
  it("weekly keeps the same local time, even across a daylight-saving change", () => {
    const e = ev({ repeat: "weekly", startsAt: new Date(2026, 9, 26, 16, 30).toISOString(), endsAt: new Date(2026, 9, 26, 18, 0).toISOString() });
    const [from, to] = range([2026, 9, 25], [2026, 10, 16]);
    const o = occurrences(e, from, to);
    expect(o.map((x) => x.firstDay)).toEqual(["2026-10-26", "2026-11-02", "2026-11-09"]);
    expect(o.every((x) => x.start.getHours() === 16 && x.start.getMinutes() === 30 && x.end.getHours() === 18)).toBe(true);
  });

  it("stops after the end date; finds far-future dates without walking forever", () => {
    const e = ev({ repeat: "daily", repeatUntil: "2026-11-04" });
    expect(occurrences(e, ...range([2026, 10, 1], [2026, 10, 30])).map((x) => x.firstDay)).toEqual(["2026-11-02", "2026-11-03", "2026-11-04"]);
    const forever = ev({ repeat: "weekly" });
    expect(occurrences(forever, ...range([2030, 0, 1], [2030, 0, 15])).length).toBe(2);
  });

  it("weekdays skips weekends; monthly skips months without that date", () => {
    const wd = ev({ repeat: "weekdays", startsAt: new Date(2026, 10, 27, 8).toISOString(), endsAt: new Date(2026, 10, 27, 9).toISOString() });
    expect(occurrences(wd, ...range([2026, 10, 27], [2026, 11, 3])).map((x) => x.firstDay)).toEqual(["2026-11-27", "2026-11-30", "2026-12-01", "2026-12-02"]);
    const m = ev({ repeat: "monthly", startsAt: new Date(2026, 0, 31, 10).toISOString(), endsAt: new Date(2026, 0, 31, 11).toISOString() });
    expect(occurrences(m, ...range([2026, 0, 1], [2026, 5, 1])).map((x) => x.firstDay)).toEqual(["2026-01-31", "2026-03-31", "2026-05-31"]);
  });

  it("all-day events keep their dates in any time zone, including multi-day ones", () => {
    const trip = ev({ allDay: true, startsAt: "2026-12-21T00:00:00.000Z", endsAt: "2026-12-24T00:00:00.000Z", title: "Ski trip" });
    const [o] = occurrences(trip, ...range([2026, 11, 1], [2027, 0, 1]));
    expect([o.firstDay, o.lastDay]).toEqual(["2026-12-21", "2026-12-23"]);
    const bday = ev({ allDay: true, repeat: "yearly", startsAt: "2024-02-29T00:00:00.000Z", endsAt: "2024-03-01T00:00:00.000Z" });
    expect(occurrences(bday, ...range([2025, 0, 1], [2029, 0, 1])).map((x) => x.firstDay)).toEqual(["2028-02-29"]);
  });

  it("deleted events never show", () => {
    expect(occurrences(ev({ deleted: true }), ...range([2026, 10, 1], [2026, 11, 1]))).toEqual([]);
  });
});

describe("calendar files (.ics)", () => {
  const now = new Date("2026-11-28T12:00:00Z");
  const file = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-CALNAME:School Events", "X-WR-TIMEZONE:America/Denver",
    "BEGIN:VEVENT", "UID:game1", "SUMMARY:Basketball vs. Fruita", "DTSTART;TZID=America/Denver:20261204T180000", "DTEND;TZID=America/Denver:20261204T200000", "LOCATION:Main Gym\\, North", "DESCRIPTION:Bring a\\nwater bottle", "URL:https://school.example/game", "BEGIN:VALARM", "TRIGGER:-PT30M", "SUMMARY:alarm", "END:VALARM", "END:VEVENT",
    "BEGIN:VEVENT", "UID:break", "SUMMARY:Winter Break", "DTSTART;VALUE=DATE:20261221", "DTEND;VALUE=DATE:20270104", "END:VEVENT",
    "BEGIN:VEVENT", "UID:club", "SUMMARY:Robotics Club", "DTSTART:20261201T230000Z", "DURATION:PT1H30M", "RRULE:FREQ=WEEKLY;BYDAY=TU,TH;COUNT=6", "EXDATE:20261203T230000Z", "END:VEVENT",
    "BEGIN:VEVENT", "UID:club", "RECURRENCE-ID:20261208T230000Z", "SUMMARY:Robotics Club (moved)", "DTSTART:20261209T230000Z", "DTEND:20261210T003000Z", "END:VEVENT",
    "BEGIN:VEVENT", "UID:odd", "SUMMARY:Second Mondays", "DTSTART:20261207T150000Z", "DTEND:20261207T160000Z", "RRULE:FREQ=MONTHLY;BYDAY=2MO", "END:VEVENT",
    "BEGIN:VEVENT", "UID:gone", "SUMMARY:Cancelled", "STATUS:CANCELLED", "DTSTART:20261205T150000Z", "DTEND:20261205T160000Z", "END:VEVENT",
    "BEGIN:VEVENT", "UID:old", "SUMMARY:Last year", "DTSTART:20251205T150000Z", "DTEND:20251205T160000Z", "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n").replace("SUMMARY:Basketball vs. Fruita", "SUMMARY:Basketball vs. \r\n Fruita");

  const r = parseIcs(file, { now });
  it("reads names, times in their zone, all-day ranges, folded lines and escapes", () => {
    expect(r.calendarName).toBe("School Events");
    const game = r.events.find((e) => e.externalId === "game1")!;
    expect(game).toMatchObject({ title: "Basketball vs. Fruita", startsAt: "2026-12-05T01:00:00.000Z", endsAt: "2026-12-05T03:00:00.000Z", allDay: false, location: "Main Gym, North", notes: "Bring a\nwater bottle", url: "https://school.example/game" });
    expect(r.events.find((e) => e.externalId === "break")).toMatchObject({ allDay: true, startsAt: "2026-12-21T00:00:00.000Z", endsAt: "2027-01-04T00:00:00.000Z" });
  });

  it("expands repeats with count, skipped dates and moved dates", () => {
    const club = r.events.filter((e) => e.externalId.startsWith("club|")).map((e) => [e.title, e.startsAt.slice(0, 10)]);
    expect(club).toEqual([
      ["Robotics Club", "2026-12-01"],
      ["Robotics Club (moved)", "2026-12-09"],
      ["Robotics Club", "2026-12-10"],
      ["Robotics Club", "2026-12-15"],
      ["Robotics Club", "2026-12-17"],
    ]);
    expect(Date.parse(r.events.find((e) => e.externalId === "club|2026-12-10")!.endsAt) - Date.parse(r.events.find((e) => e.externalId === "club|2026-12-10")!.startsAt)).toBe(90 * 60_000);
  });

  it("says what it skipped instead of guessing", () => {
    expect(r.events.some((e) => e.externalId === "gone" || e.externalId === "old")).toBe(false);
    expect(r.events.filter((e) => e.externalId.startsWith("odd"))).toHaveLength(1);
    expect(r.notes).toEqual(["1 repeating event uses a repeat rule this app can't read; only the first date was imported.", "1 cancelled event was skipped."]);
    expect(parseIcs("hello", { now }).notes[0]).toMatch(/doesn't look like a calendar file/);
  });
});

describe("agenda", () => {
  const block: ClassBlock = { id: "b1", title: "Chemistry", days: [1, 2, 3, 4, 5], start: "08:00", end: "09:30", room: "Lab 2" };
  const classes = (d: Date): Occurrence[] => (d.getDay() >= 1 && d.getDay() <= 5 ? [{ block, start: new Date(d.getFullYear(), d.getMonth(), d.getDate(), 8), end: new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9, 30) }] : []);
  const events = [ev({ title: "Practice", startsAt: new Date(2026, 11, 1, 16).toISOString(), endsAt: new Date(2026, 11, 1, 17).toISOString() }), ev({ title: "Break", allDay: true, startsAt: "2026-11-30T00:00:00.000Z", endsAt: "2026-12-03T00:00:00.000Z" })];
  const assignments = [{ id: "a1", deleted: false, title: "Lab report", dueAt: new Date(2026, 11, 1, 12).toISOString(), dueHasTime: false, courseId: "c1", status: "todo", submitted: false }] as never;
  const tasks = [{ id: "t1", title: "Buy poster board", dueOn: "2026-12-01", doneAt: null, deleted: false }];
  const all = agenda({ events, classes, assignments, tasks, courseName: () => "Chemistry", show: { classes: true, assignments: true, tasks: true } }, new Date(2026, 11, 1), new Date(2026, 11, 2));

  it("merges classes, events, assignments and tasks for a day, all-day items first", () => {
    expect(all.map((i) => [i.kind, i.title])).toEqual([
      ["event", "Break"],
      ["task", "Buy poster board"],
      ["assignment", "Lab report"], // due "by end of day": listed with the day's all-day items
      ["class", "Chemistry"],
      ["event", "Practice"],
    ]);
    expect(all.find((i) => i.kind === "assignment")!.start.getHours()).toBe(23); // date-only due = 11:59 PM
    expect(onDay(all, "2026-12-01")).toHaveLength(5);
  });

  it("can hide classes, assignments or tasks", () => {
    const only = agenda({ events, classes, assignments, tasks, show: { classes: false, assignments: false, tasks: false } }, new Date(2026, 11, 1), new Date(2026, 11, 2));
    expect(only.map((i) => i.kind)).toEqual(["event", "event"]);
  });

  it("month grid and week start (Sunday or Monday)", () => {
    const g = monthGrid(2026, 11, 0);
    expect(g[0][0]).toBe("2026-11-29");
    expect(g.at(-1)!.at(-1)).toBe("2027-01-02");
    expect(monthGrid(2026, 11, 1)[0][0]).toBe("2026-11-30");
    expect(weekStart("2026-11-28", 1)).toBe("2026-11-23");
    expect(weekStart("2026-11-28", 0)).toBe("2026-11-22");
  });

  it("event reminders fire once, at the right time", () => {
    const e = ev({ startsAt: new Date(2026, 11, 1, 16).toISOString(), endsAt: new Date(2026, 11, 1, 17).toISOString(), reminderMinutes: 30 });
    expect(eventReminders([e], new Date(2026, 11, 1, 15, 29), new Date(2026, 11, 1, 15, 30))).toHaveLength(1);
    expect(eventReminders([e], new Date(2026, 11, 1, 15, 30), new Date(2026, 11, 1, 15, 31))).toHaveLength(0);
  });
});
