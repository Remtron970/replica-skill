/**
 * Google Calendar, read-only. Reads the calendars you have turned on in Google
 * Calendar (up to 10), from 30 days ago to 6 months ahead, with repeating events
 * expanded by Google. Free of Deno globals so the tests can run it.
 */
import { decrypt } from "../crypto.ts";
import { cleanText, safeHttps } from "../news/model.ts";
import { justAfter } from "../school/apply.ts";
import { getJson, refreshGoogleToken, SyncError } from "../school/runSync.ts";

export const CALENDAR_SCOPES = ["https://www.googleapis.com/auth/calendar.readonly"];
const API = "https://www.googleapis.com/calendar/v3";
const PAST_DAYS = 30;
const FUTURE_DAYS = 180;

// deno-lint-ignore no-explicit-any
type Db = { from: (t: string) => any };

interface GCalendar {
  id: string;
  summary?: string;
  summaryOverride?: string;
  selected?: boolean;
  primary?: boolean;
  hidden?: boolean;
}
interface GEvent {
  id?: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
  eventType?: string;
}

export interface EventRow {
  id: string;
  user_id: string;
  client_updated_at: string;
  deleted: boolean;
  source: "google_calendar";
  external_id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  all_day: boolean;
  location: string | null;
  notes: string | null;
  calendar_name: string | null;
  url: string | null;
  repeat: "none";
  repeat_until: null;
  reminder_minutes: null;
}

/** One Google event → the fields Life Tracker stores (null = skip it). */
export function mapGoogleEvent(e: GEvent, calendarName: string | null): Omit<EventRow, "id" | "user_id" | "client_updated_at" | "deleted" | "external_id"> | null {
  if (!e.id || e.status === "cancelled" || e.eventType === "workingLocation") return null;
  const allDay = !!e.start?.date;
  let start: string;
  let end: string;
  if (allDay) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.start!.date!)) return null;
    start = `${e.start!.date}T00:00:00.000Z`;
    end = e.end?.date && /^\d{4}-\d{2}-\d{2}$/.test(e.end.date) ? `${e.end.date}T00:00:00.000Z` : new Date(Date.parse(start) + 86_400_000).toISOString();
  } else {
    const s = Date.parse(e.start?.dateTime ?? "");
    const en = Date.parse(e.end?.dateTime ?? "");
    if (!Number.isFinite(s)) return null;
    start = new Date(s).toISOString();
    end = new Date(Number.isFinite(en) && en >= s ? en : s).toISOString();
  }
  if (Date.parse(end) - Date.parse(start) > 62 * 86_400_000) end = new Date(Date.parse(start) + 62 * 86_400_000).toISOString();
  return {
    source: "google_calendar",
    title: cleanText(e.summary, 300) || "(No title)",
    starts_at: start,
    ends_at: end,
    all_day: allDay,
    location: cleanText(e.location, 300) || null,
    notes: cleanText(e.description, 4000) || null,
    calendar_name: calendarName ? calendarName.slice(0, 200) : null,
    url: safeHttps(e.htmlLink),
    repeat: "none",
    repeat_until: null,
    reminder_minutes: null,
  };
}

export interface CalendarIntegration {
  id: string;
  user_id: string;
}

export interface CalendarSyncDeps {
  db: Db;
  key: CryptoKey;
  fetch: typeof fetch;
  google: { clientId: string; clientSecret: string };
  now?: () => Date;
  newId?: () => string;
}

export async function runCalendarSync(integration: CalendarIntegration, deps: CalendarSyncDeps): Promise<{ calendars: number; upserted: number; removed: number }> {
  const now = (deps.now ?? (() => new Date()))();
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const { db, fetch: f } = deps;
  const nowIso = now.toISOString();
  try {
    const tok = await db.from("integration_tokens").select("secret_enc, iv").eq("integration_id", integration.id).single();
    if (tok.error || !tok.data) throw new SyncError("No stored credentials. Reconnect Google Calendar.", "expired");
    const access = await refreshGoogleToken(f, deps.google, await decrypt(deps.key, tok.data.secret_enc, tok.data.iv));

    const { data: list } = await getJson(f, `${API}/users/me/calendarList?minAccessRole=reader&maxResults=50`, access);
    const calendars = (((list as { items?: GCalendar[] }).items ?? []) as GCalendar[]).filter((c) => !c.hidden && (c.selected || c.primary)).slice(0, 10);

    const timeMin = new Date(now.getTime() - PAST_DAYS * 86_400_000).toISOString();
    const timeMax = new Date(now.getTime() + FUTURE_DAYS * 86_400_000).toISOString();
    const found = new Map<string, ReturnType<typeof mapGoogleEvent> & object>();
    for (const cal of calendars) {
      const name = cal.summaryOverride ?? cal.summary ?? null;
      let page: string | undefined;
      for (let i = 0; i < 5; i++) {
        const u = new URL(`${API}/calendars/${encodeURIComponent(cal.id)}/events`);
        u.search = new URLSearchParams({ singleEvents: "true", orderBy: "startTime", timeMin, timeMax, maxResults: "250", ...(page ? { pageToken: page } : {}) }).toString();
        const { data } = await getJson(f, u.toString(), access);
        const d = data as { items?: GEvent[]; nextPageToken?: string };
        for (const e of d.items ?? []) {
          const m = mapGoogleEvent(e, name);
          if (m) found.set(`gcal:${cal.id}:${e.id}`.slice(0, 500), m);
        }
        page = d.nextPageToken;
        if (!page) break;
      }
    }

    const ex = await db.from("events").select("id, external_id, client_updated_at, deleted, starts_at").eq("user_id", integration.user_id).eq("source", "google_calendar");
    if (ex.error) throw new SyncError("Database read failed (events).", "error");
    const existing = new Map<string, { id: string; client_updated_at: string; deleted: boolean; starts_at: string }>((ex.data ?? []).map((r: { external_id: string }) => [r.external_id, r]));
    const stamp = (prev?: string) => (prev && Date.parse(prev) >= now.getTime() ? justAfter(prev) : nowIso);

    const rows: EventRow[] = [];
    for (const [externalId, m] of found) {
      const prev = existing.get(externalId);
      rows.push({ ...m, id: prev?.id ?? newId(), user_id: integration.user_id, client_updated_at: stamp(prev?.client_updated_at), deleted: false, external_id: externalId } as EventRow);
    }
    // Gone from Google (inside the window we read): remove here too.
    const gone = [...existing.entries()].filter(([k, r]) => !found.has(k) && !r.deleted && r.starts_at >= timeMin && r.starts_at < timeMax).map(([, r]) => r);
    for (let i = 0; i < rows.length; i += 200) {
      const r = await db.from("events").upsert(rows.slice(i, i + 200), { onConflict: "id" });
      if (r.error) throw new SyncError("Database write failed (events).", "error");
    }
    for (const r of gone) await db.from("events").update({ deleted: true, client_updated_at: stamp(r.client_updated_at) }).eq("id", r.id);
    await db.from("integrations").update({ status: "connected", last_sync_at: nowIso, last_error: null, settings: { calendars: calendars.map((c) => c.summaryOverride ?? c.summary ?? c.id).slice(0, 10) } }).eq("id", integration.id);
    return { calendars: calendars.length, upserted: rows.length, removed: gone.length };
  } catch (e) {
    const err = e instanceof SyncError ? e : new SyncError("Calendar sync failed unexpectedly.", "error");
    await db.from("integrations").update({ status: err.status, last_error: err.message.slice(0, 500) }).eq("id", integration.id);
    throw err;
  }
}
