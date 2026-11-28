/**
 * Reads calendar files (.ics) exported from Google Calendar, Apple Calendar,
 * Outlook or a school website. Repeating events are expanded into dated copies
 * for a window around today (imported repeats can't be edited as a series).
 */
import { addDaysIso } from "./recurrence";
import { zonedTimeToUtc } from "./zone";

export interface ImportedEvent {
  externalId: string;
  title: string;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  location: string | null;
  notes: string | null;
  url: string | null;
}

export interface IcsResult {
  calendarName: string | null;
  events: ImportedEvent[];
  /** Plain-language notes about things that were skipped. */
  notes: string[];
}

interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}

function unfold(text: string): string[] {
  return text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n").filter((l) => l.trim());
}

function parseLine(line: string): Prop | null {
  // NAME;PARAM=VAL;PARAM="V:AL":VALUE  (colons inside quotes don't end the name part)
  let i = 0;
  let quoted = false;
  for (; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ":" && !quoted) break;
  }
  if (i >= line.length) return null;
  const [name, ...rawParams] = line.slice(0, i).split(";");
  const params: Record<string, string> = {};
  for (const p of rawParams) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: name.toUpperCase(), params, value: line.slice(i + 1) };
}

const unescape = (v: string) => v.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim();

interface When {
  date: Date;
  allDay: boolean;
  day: string; // YYYY-MM-DD as written
  time: [number, number, number] | null;
  tz: string | null; // null = UTC or floating
  utc: boolean;
}

function parseWhen(p: Prop, defaultTz: string | null): When | null {
  const v = p.value.trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v);
  if (!m) return null;
  const [, Y, Mo, D, h, mi, s, z] = m;
  const day = `${Y}-${Mo}-${D}`;
  if (!h || p.params.VALUE === "DATE") return { date: new Date(`${day}T00:00:00Z`), allDay: true, day, time: null, tz: null, utc: true };
  const time: [number, number, number] = [+h, +mi, +(s ?? 0)];
  if (z) return { date: new Date(Date.UTC(+Y, +Mo - 1, +D, ...time)), allDay: false, day, time, tz: null, utc: true };
  const tz = p.params.TZID ?? defaultTz;
  const date = tz ? zonedTimeToUtc(+Y, +Mo, +D, ...time, tz) : new Date(+Y, +Mo - 1, +D, ...time);
  return { date, allDay: false, day, time, tz, utc: false };
}

function parseDuration(v: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return null;
  const [, sign, w, d, h, mi, s] = m;
  const ms = ((+(w ?? 0) * 7 + +(d ?? 0)) * 86400 + +(h ?? 0) * 3600 + +(mi ?? 0) * 60 + +(s ?? 0)) * 1000;
  return sign === "-" ? -ms : ms;
}

const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

interface Rule {
  freq: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  interval: number;
  count: number | null;
  until: Date | null;
  byDay: number[];
}

function parseRule(v: string, defaultTz: string | null): Rule | null {
  const parts = Object.fromEntries(v.split(";").map((kv) => kv.split("=") as [string, string]));
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(parts.FREQ)) return null;
  // Only plain weekdays (MO, TU…) are understood; "2MO"-style rules aren't.
  if (parts.BYDAY && !/^([A-Z]{2})(,[A-Z]{2})*$/.test(parts.BYDAY)) return null;
  if (parts.BYDAY && !["WEEKLY", "DAILY"].includes(parts.FREQ)) return null;
  if (parts.BYMONTHDAY || parts.BYSETPOS || parts.BYWEEKNO || parts.BYYEARDAY || parts.BYHOUR) return null;
  const until = parts.UNTIL ? parseWhen({ name: "UNTIL", params: {}, value: parts.UNTIL }, defaultTz) : null;
  return {
    freq: parts.FREQ as Rule["freq"],
    interval: Math.max(1, Math.min(1000, Number(parts.INTERVAL) || 1)),
    count: parts.COUNT ? Math.max(1, Math.min(5000, Number(parts.COUNT) || 1)) : null,
    until: until ? (until.allDay ? new Date(`${until.day}T23:59:59Z`) : until.date) : null,
    byDay: parts.BYDAY ? parts.BYDAY.split(",").map((d) => DAYS.indexOf(d)).filter((d) => d >= 0) : [],
  };
}

/** Dates (YYYY-MM-DD, wall-clock) of a rule's happenings, starting at `first`. */
function* ruleDays(first: string, rule: Rule): Generator<string> {
  const [y, m, d] = first.split("-").map(Number);
  if (rule.freq === "WEEKLY" && rule.byDay.length) {
    const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const weekStart = addDaysIso(first, -weekday);
    for (let w = 0; ; w += rule.interval) {
      for (const bd of [...rule.byDay].sort()) {
        const day = addDaysIso(weekStart, w * 7 + bd);
        if (day >= first) yield day;
      }
    }
  }
  if (rule.freq === "DAILY" && rule.byDay.length) {
    for (let n = 0; ; n += rule.interval) {
      const day = addDaysIso(first, n);
      if (rule.byDay.includes(new Date(`${day}T00:00:00Z`).getUTCDay())) yield day;
    }
  }
  for (let n = 0; ; n++) {
    if (rule.freq === "DAILY") yield addDaysIso(first, n * rule.interval);
    else if (rule.freq === "WEEKLY") yield addDaysIso(first, 7 * n * rule.interval);
    else {
      const months = (rule.freq === "MONTHLY" ? 1 : 12) * n * rule.interval;
      const dt = new Date(Date.UTC(y, m - 1 + months, d));
      if (dt.getUTCDate() === d) yield dt.toISOString().slice(0, 10);
      else yield "skip";
    }
  }
}

function at(w: When, day: string): Date {
  if (w.allDay || !w.time) return new Date(`${day}T00:00:00Z`);
  const [y, m, d] = day.split("-").map(Number);
  if (w.utc) return new Date(Date.UTC(y, m - 1, d, ...w.time));
  return w.tz ? zonedTimeToUtc(y, m, d, ...w.time, w.tz) : new Date(y, m - 1, d, ...w.time);
}

const safeUrl = (u: string | undefined) => {
  if (!u) return null;
  try {
    const x = new URL(u.trim());
    return x.protocol === "https:" ? x.href.slice(0, 2000) : null;
  } catch {
    return null;
  }
};

export function parseIcs(text: string, opts: { now: Date; pastDays?: number; futureDays?: number; maxEvents?: number }): IcsResult {
  const lines = unfold(text);
  if (!lines.some((l) => l.toUpperCase().startsWith("BEGIN:VCALENDAR"))) return { calendarName: null, events: [], notes: ["This doesn't look like a calendar file (.ics)."] };
  const windowStart = new Date(opts.now.getTime() - (opts.pastDays ?? 60) * 86_400_000);
  const windowEnd = new Date(opts.now.getTime() + (opts.futureDays ?? 365) * 86_400_000);
  const max = opts.maxEvents ?? 3000;
  let calName: string | null = null;
  let defaultTz: string | null = null;
  const raw: Prop[][] = [];
  let cur: Prop[] | null = null;
  let depth = 0; // skip nested blocks such as VALARM
  for (const l of lines) {
    const p = parseLine(l);
    if (!p) continue;
    if (p.name === "BEGIN") {
      if (p.value.toUpperCase() === "VEVENT") cur = [];
      else if (cur) depth++;
      continue;
    }
    if (p.name === "END") {
      if (p.value.toUpperCase() === "VEVENT" && cur) {
        raw.push(cur);
        cur = null;
        depth = 0;
      } else if (cur && depth) depth--;
      continue;
    }
    if (cur && !depth) cur.push(p);
    else if (!cur && p.name === "X-WR-CALNAME") calName = unescape(p.value).slice(0, 200);
    else if (!cur && p.name === "X-WR-TIMEZONE") defaultTz = p.value.trim();
  }

  const notes: string[] = [];
  let skippedRules = 0;
  let cancelled = 0;
  const overrides = new Map<string, Prop[]>(); // UID|RECURRENCE-ID day → replacement
  const masters: Prop[][] = [];
  for (const ev of raw) {
    const get = (n: string) => ev.find((p) => p.name === n);
    const rid = get("RECURRENCE-ID");
    if (rid) {
      const w = parseWhen(rid, defaultTz);
      if (w) overrides.set(`${get("UID")?.value}|${w.day}`, ev);
    } else masters.push(ev);
  }

  const events: ImportedEvent[] = [];
  const build = (ev: Prop[], startW: When, start: Date, end: Date, id: string): ImportedEvent | null => {
    const get = (n: string) => ev.find((p) => p.name === n);
    if (get("STATUS")?.value.trim().toUpperCase() === "CANCELLED") {
      cancelled++;
      return null;
    }
    const title = unescape(get("SUMMARY")?.value ?? "").slice(0, 300) || "(No title)";
    return {
      externalId: id.slice(0, 500),
      title,
      startsAt: start.toISOString(),
      endsAt: (end >= start ? end : start).toISOString(),
      allDay: startW.allDay,
      location: unescape(get("LOCATION")?.value ?? "").slice(0, 300) || null,
      notes: unescape(get("DESCRIPTION")?.value ?? "").slice(0, 4000) || null,
      url: safeUrl(get("URL")?.value),
    };
  };
  const endFor = (ev: Prop[], startW: When, start: Date): Date => {
    const get = (n: string) => ev.find((p) => p.name === n);
    const endP = get("DTEND");
    const dur = get("DURATION") ? parseDuration(get("DURATION")!.value) : null;
    if (endP) {
      const ew = parseWhen(endP, defaultTz);
      if (ew) return ew.date;
    }
    if (dur !== null) return new Date(start.getTime() + dur);
    return startW.allDay ? new Date(start.getTime() + 86_400_000) : start;
  };

  for (const ev of masters) {
    if (events.length >= max) break;
    const get = (n: string) => ev.find((p) => p.name === n);
    const dt = get("DTSTART");
    const startW = dt ? parseWhen(dt, defaultTz) : null;
    if (!startW) continue;
    const uid = get("UID")?.value.trim() || `${startW.day}-${get("SUMMARY")?.value ?? ""}`;
    const firstEnd = endFor(ev, startW, startW.date);
    const length = Math.max(0, Math.min(62 * 86_400_000, firstEnd.getTime() - startW.date.getTime()));
    const rrule = get("RRULE");
    if (!rrule) {
      if (firstEnd > windowStart && startW.date < windowEnd) {
        const e = build(ev, startW, startW.date, new Date(startW.date.getTime() + length), uid);
        if (e) events.push(e);
      }
      continue;
    }
    const rule = parseRule(rrule.value, defaultTz);
    if (!rule) {
      skippedRules++;
      // Keep the first date so the event isn't lost entirely.
      if (firstEnd > windowStart && startW.date < windowEnd) {
        const e = build(ev, startW, startW.date, new Date(startW.date.getTime() + length), uid);
        if (e) events.push(e);
      }
      continue;
    }
    const exdates = new Set(ev.filter((p) => p.name === "EXDATE").flatMap((p) => p.value.split(",").map((v) => parseWhen({ ...p, value: v }, defaultTz)?.day).filter(Boolean) as string[]));
    let n = 0;
    for (const day of ruleDays(startW.day, rule)) {
      if (day === "skip") continue;
      n++;
      if (rule.count !== null && n > rule.count) break;
      const start = at(startW, day);
      if (rule.until && start > rule.until) break;
      if (start >= windowEnd || n > 5000 || events.length >= max) break;
      if (exdates.has(day)) continue;
      const override = overrides.get(`${uid}|${day}`);
      if (override) {
        const ow = override.find((p) => p.name === "DTSTART");
        const ows = ow ? parseWhen(ow, defaultTz) : null;
        if (ows) {
          const oe = build(override, ows, ows.date, endFor(override, ows, ows.date), `${uid}|${day}`);
          if (oe && Date.parse(oe.endsAt) > windowStart.getTime()) events.push(oe);
        }
        continue;
      }
      const end = new Date(start.getTime() + length);
      if (end <= windowStart) continue;
      const e = build(ev, startW, start, end, `${uid}|${day}`);
      if (e) events.push(e);
    }
  }
  if (skippedRules) notes.push(`${skippedRules} repeating event${skippedRules === 1 ? " uses a repeat rule" : "s use repeat rules"} this app can't read; only the first date was imported.`);
  if (cancelled) notes.push(`${cancelled} cancelled event${cancelled === 1 ? " was" : "s were"} skipped.`);
  if (events.length >= max) notes.push(`Only the first ${max} events were imported.`);
  if (!events.length && !notes.length) notes.push("No events found between 2 months ago and a year from now.");
  return { calendarName: calName, events, notes };
}
