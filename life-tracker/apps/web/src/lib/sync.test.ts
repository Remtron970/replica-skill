import { describe, expect, it } from "vitest";
import { DEFAULT_NOTIFY_SETTINGS, normalizeNotifySettings, DEFAULT_ACADEMIC, DEFAULT_DASHBOARD, DEFAULT_PREFS, normalizeAcademic, normalizeDashboard, normalizeAiSettings, normalizeHealthSettings, normalizeNewsSettings, parsePrefs, pickWinner, prefsToRow, rowToPrefs, type Prefs } from "./sync";

describe("parsePrefs", () => {
  it("returns defaults for missing or broken data", () => {
    for (const raw of [null, "", "not json", "null", "42", "[]"]) expect(parsePrefs(raw)).toEqual(DEFAULT_PREFS);
  });

  it("keeps valid values", () => {
    const p: Prefs = {
      name: "Sam",
      theme: "dark",
      pins: ["health", "news"],
      dashboard: [
        { id: "schedule", visible: true },
        { id: "stats", visible: false },
        { id: "briefing", visible: true },
        { id: "important", visible: true },
      ],
      demo: true,
      academic: { scaleId: "11111111-2222-4333-8444-555555555555", bonus: { regular: 0, honors: 0.5, ap: 1, ib: 1, dual: 0.5, other: 0 } },
      schedule: { schoolDays: [1, 2, 3, 4, 5], fixed: { "1": "t-all" }, rotation: ["t-a", "t-b"], anchorDate: "2026-11-24", anchorIndex: 0, termStart: null, termEnd: "2027-06-10" },
      email: { ai: false, retentionDays: 14 },
      health: { units: "metric", stepGoal: 10000, trackWeight: true },
      news: { location: { label: "Grand Junction, Colorado", lat: 39.0639, lon: -108.5506, country: "US", regionKey: "us-colorado-grand-junction", query: '"Grand Junction" Colorado', timezone: "America/Denver" }, tempUnit: "c", hidden: ["sports"], muted: ["Example Outlet"] },
      calendar: { weekStartsOn: 1, showClasses: false, showAssignments: true, showTasks: false, view: "week" },
      ai: { sections: { academics: true, schedule: true, assignments: true, email: false, health: true, news: true, calendar: true, productivity: false } },
      notify: { ...DEFAULT_NOTIFY_SETTINGS, briefing: { enabled: true, time: "06:45" }, quiet: { enabled: false, start: "23:00", end: "06:30" }, maxPerHour: 4 },
      updatedAt: 1_700_000_000_000,
    };
    expect(parsePrefs(JSON.stringify(p))).toEqual(p);
  });

  it("drops unknown sections, de-duplicates and caps pins, trims long names", () => {
    const p = parsePrefs(JSON.stringify({ name: "x".repeat(99), theme: "neon", pins: ["home", "settings", "bogus", "email", "email", "news", "ai", "health"], demo: "yes", updatedAt: -5 }));
    expect(p.name).toHaveLength(40);
    expect(p.theme).toBe("system");
    expect(p.pins).toEqual(["email", "news", "ai"]);
    expect(p.demo).toBe(false);
    expect(p.updatedAt).toBe(0);
  });
});

describe("normalizeHealthSettings", () => {
  it("keeps weight off by default and rejects silly goals", () => {
    expect(normalizeHealthSettings(undefined)).toEqual({ units: "imperial", stepGoal: 8000, trackWeight: false });
    expect(normalizeHealthSettings({ units: "metric", stepGoal: 3, trackWeight: "yes" })).toEqual({ units: "metric", stepGoal: 8000, trackWeight: false });
    expect(normalizeHealthSettings({ stepGoal: "6500.4" }).stepGoal).toBe(6500);
  });
});

describe("normalizeNewsSettings", () => {
  it("drops a malformed city, unknown categories and duplicate muted outlets", () => {
    expect(normalizeNewsSettings(undefined)).toEqual({ location: null, tempUnit: "f", hidden: [], muted: [] });
    expect(normalizeNewsSettings({ location: { label: "X", lat: 200, lon: 0, regionKey: "x-y", query: "x" }, hidden: ["sports", "gossip", "sports"], muted: ["A", " A ", "", 3] })).toEqual({ location: null, tempUnit: "f", hidden: ["sports"], muted: ["A"] });
  });
});

describe("normalizeAiSettings", () => {
  it("health is off by default; unknown sections and bad values are ignored", () => {
    const d = normalizeAiSettings(undefined);
    expect(d.sections.health).toBe(false);
    expect(Object.values(d.sections).filter(Boolean)).toHaveLength(7);
    expect(normalizeAiSettings({ sections: { health: true, email: "no", hacking: true } }).sections).toMatchObject({ health: true, email: true });
    expect(normalizeAiSettings({ sections: { health: true, hacking: true } }).sections).not.toHaveProperty("hacking");
  });
});

describe("normalizeNotifySettings", () => {
  it("fills defaults (quiet hours on, 7 AM briefing) and rejects bad times and values", () => {
    expect(normalizeNotifySettings(undefined)).toEqual(DEFAULT_NOTIFY_SETTINGS);
    const n = normalizeNotifySettings({ briefing: { enabled: false, time: "25:00" }, classes: { leadMinutes: 7 }, maxPerHour: 1000, weekly: { day: 3, time: "17:30" } });
    expect(n.briefing).toEqual({ enabled: false, time: "07:00" });
    expect(n.classes.leadMinutes).toBe(5);
    expect(n.maxPerHour).toBe(6);
    expect(n.weekly).toEqual({ enabled: true, day: 3, time: "17:30" });
  });
});

describe("normalizeAcademic", () => {
  it("fills defaults and rejects out-of-range bonuses", () => {
    expect(normalizeAcademic(undefined)).toEqual(DEFAULT_ACADEMIC);
    expect(normalizeAcademic({ scaleId: "nope", bonus: { ap: 7, honors: -1, ib: 0.75 } })).toEqual({
      scaleId: DEFAULT_ACADEMIC.scaleId,
      bonus: { ...DEFAULT_ACADEMIC.bonus, ib: 0.75 },
    });
  });
});

describe("normalizeDashboard", () => {
  it("keeps saved order, removes junk and duplicates, appends missing sections", () => {
    expect(normalizeDashboard([{ id: "important", visible: false }, { id: "nope" }, { id: "important", visible: true }, "x", null, { id: "stats" }])).toEqual([
      { id: "important", visible: false },
      { id: "stats", visible: true },
      { id: "briefing", visible: true },
      { id: "schedule", visible: true },
    ]);
  });
  it("falls back to the default layout", () => {
    expect(normalizeDashboard(undefined)).toEqual(DEFAULT_DASHBOARD);
    expect(normalizeDashboard({})).toEqual(DEFAULT_DASHBOARD);
  });
});

describe("profile row mapping", () => {
  it("round-trips preferences through a database row", () => {
    const p: Prefs = { ...DEFAULT_PREFS, name: "Ana", theme: "light", pins: ["calendar"], demo: true, updatedAt: Date.UTC(2026, 10, 27, 8) };
    const row = { id: "u1", ...prefsToRow(p, "America/Chicago") };
    expect(row.timezone).toBe("America/Chicago");
    expect(row.prefs_updated_at).toBe("2026-11-27T08:00:00.000Z");
    expect(rowToPrefs(row)).toEqual(p);
  });

  it("treats a never-changed profile ('epoch') as older than any local change", () => {
    const remote = rowToPrefs({ id: "u", display_name: "", timezone: "UTC", theme: "system", nav_pins: ["ai"], dashboard_layout: [], demo_mode: false, academic_settings: {}, prefs_updated_at: "1970-01-01T00:00:00+00:00" });
    expect(remote.updatedAt).toBe(0);
    expect(pickWinner({ ...DEFAULT_PREFS, updatedAt: 5 }, remote)).toBe("local");
  });
});

describe("pickWinner (last write wins)", () => {
  const at = (updatedAt: number) => ({ ...DEFAULT_PREFS, updatedAt });
  it("prefers the newer copy", () => {
    expect(pickWinner(at(200), at(100))).toBe("local");
    expect(pickWinner(at(100), at(200))).toBe("remote");
    expect(pickWinner(at(100), at(100))).toBe("equal");
  });
  it("a new device with untouched settings takes the cloud copy", () => {
    expect(pickWinner(at(0), at(100))).toBe("remote");
  });
});
