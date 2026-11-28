import { describe, expect, it } from "vitest";
import { mapGoogleEvent, runCalendarSync } from "../../../../supabase/functions/_shared/calendar/google.ts";
import { importKey } from "../../../../supabase/functions/_shared/crypto.ts";
import { saveSecret, SyncError } from "../../../../supabase/functions/_shared/school/runSync.ts";
import { fakeDb } from "./fakeDb";

// Shapes follow the Google Calendar API v3 documentation.
const calendarList = { items: [
  { id: "me@example.com", summary: "me@example.com", primary: true, selected: true },
  { id: "school#holidays@group.v.calendar.google.com", summary: "School Calendar", summaryOverride: "District calendar", selected: true },
  { id: "hidden@group", summary: "Old", selected: false },
] };
let events: Record<string, unknown[]> = {};
const fakeGoogle = (calls: string[], tokenStatus = 200) =>
  (async (url: string) => {
    calls.push(url);
    if (url.startsWith("https://oauth2.googleapis.com/token")) return new Response(JSON.stringify(tokenStatus === 200 ? { access_token: "acc" } : { error: "invalid_grant" }), { status: tokenStatus });
    if (url.includes("/calendarList")) return new Response(JSON.stringify(calendarList));
    const cal = decodeURIComponent(new URL(url).pathname.split("/calendars/")[1].replace("/events", ""));
    return new Response(JSON.stringify({ items: events[cal] ?? [] }));
  }) as unknown as typeof fetch;

describe("Google Calendar events", () => {
  it("maps timed and all-day events; skips cancelled ones; cleans text", () => {
    expect(mapGoogleEvent({ id: "a", summary: "Dentist", location: "Main St", description: "<b>Bring</b> card", htmlLink: "https://www.google.com/calendar/event?eid=a", start: { dateTime: "2026-12-02T15:45:00-07:00" }, end: { dateTime: "2026-12-02T16:30:00-07:00" } }, "me")).toMatchObject({
      title: "Dentist", starts_at: "2026-12-02T22:45:00.000Z", ends_at: "2026-12-02T23:30:00.000Z", all_day: false, notes: "Bring card", calendar_name: "me", url: "https://www.google.com/calendar/event?eid=a",
    });
    expect(mapGoogleEvent({ id: "b", summary: "Winter break", start: { date: "2026-12-21" }, end: { date: "2027-01-04" } }, null)).toMatchObject({ all_day: true, starts_at: "2026-12-21T00:00:00.000Z", ends_at: "2027-01-04T00:00:00.000Z" });
    expect(mapGoogleEvent({ id: "c", status: "cancelled" }, null)).toBeNull();
    expect(mapGoogleEvent({ id: "d", start: { dateTime: "nope" } }, null)).toBeNull();
    expect(mapGoogleEvent({ id: "e", start: { date: "2026-12-01" } }, null)?.title).toBe("(No title)");
  });
});

describe("runCalendarSync (end to end with fakes)", () => {
  const KEY_B64 = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 3)));
  const now = new Date("2026-11-28T18:00:00Z");
  const integration = { id: "int1", user_id: "u1" };

  it("reads turned-on calendars, updates in place, and removes events deleted in Google", async () => {
    events = {
      "me@example.com": [
        { id: "a", summary: "Dentist", start: { dateTime: "2026-12-02T15:45:00-07:00" }, end: { dateTime: "2026-12-02T16:30:00-07:00" } },
        { id: "b", summary: "Practice", start: { dateTime: "2026-12-03T16:00:00-07:00" }, end: { dateTime: "2026-12-03T18:00:00-07:00" } },
      ],
      "school#holidays@group.v.calendar.google.com": [{ id: "h", summary: "No school", start: { date: "2026-12-21" }, end: { date: "2027-01-04" } }],
    };
    const { db, tables } = fakeDb({ events: [] });
    const key = await importKey(KEY_B64);
    await saveSecret(db, key, "int1", "refresh");
    const calls: string[] = [];
    let k = 0;
    const deps = { db, key, fetch: fakeGoogle(calls), google: { clientId: "c", clientSecret: "s" }, now: () => now, newId: () => `id${++k}` };
    expect(await runCalendarSync(integration, deps)).toEqual({ calendars: 2, upserted: 3, removed: 0 });
    expect(calls.some((c) => c.includes("hidden%40group"))).toBe(false);
    const ev = calls.find((c) => c.includes("/calendars/me%40example.com/events"))!;
    expect(ev).toContain("singleEvents=true");
    expect(ev).toContain(`timeMin=${encodeURIComponent("2026-10-29T18:00:00.000Z")}`);
    expect(tables.events.find((e) => e.external_id === "gcal:school#holidays@group.v.calendar.google.com:h")).toMatchObject({ calendar_name: "District calendar", all_day: true, source: "google_calendar", user_id: "u1" });
    expect(tables.integrations[0]).toMatchObject({ status: "connected", last_error: null, settings: { calendars: ["me@example.com", "District calendar"] } });

    // In Google: the dentist moved, practice was deleted.
    events["me@example.com"] = [{ id: "a", summary: "Dentist", start: { dateTime: "2026-12-04T15:45:00-07:00" }, end: { dateTime: "2026-12-04T16:30:00-07:00" } }];
    const later = new Date(now.getTime() + 3600_000);
    expect(await runCalendarSync(integration, { ...deps, now: () => later })).toEqual({ calendars: 2, upserted: 2, removed: 1 });
    const dentist = tables.events.find((e) => e.external_id === "gcal:me@example.com:a")!;
    expect(dentist).toMatchObject({ id: "id1", starts_at: "2026-12-04T22:45:00.000Z", client_updated_at: later.toISOString() });
    expect(tables.events.find((e) => e.external_id === "gcal:me@example.com:b")).toMatchObject({ deleted: true });
    expect(tables.events).toHaveLength(3);
  });

  it("asks to reconnect when Google access was revoked", async () => {
    const { db, tables } = fakeDb({ events: [] });
    const key = await importKey(KEY_B64);
    await saveSecret(db, key, "int1", "refresh");
    const p = runCalendarSync(integration, { db, key, fetch: fakeGoogle([], 400), google: { clientId: "c", clientSecret: "s" }, now: () => now });
    await expect(p).rejects.toBeInstanceOf(SyncError);
    expect(tables.integrations[0]).toMatchObject({ status: "expired", last_error: "Google access expired or was revoked. Reconnect it in Life Tracker." });
  });
});
