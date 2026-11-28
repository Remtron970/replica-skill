import { CalendarPlus, Check, ChevronLeft, ChevronRight, ExternalLink, FileUp, Link2, RefreshCw, Repeat as RepeatIcon, Settings2, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { SECTION_BY_ID } from "../../app/sections";
import { Badge, Button, Card, IconButton, PageHeader, SegmentedControl, Select, Sheet, Switch, TextField, useToast, type Tone } from "../../components/ui";
import { formatRelative } from "../../components/ui/SyncStatus";
import { useAuth } from "../../lib/auth";
import { usePrefs } from "../../lib/prefs";
import { store } from "../../lib/store/schema";
import { useCollection, useStoreSync } from "../../lib/store/StoreProvider";
import { supabase } from "../../lib/supabase";
import { useNow } from "../../lib/time";
import { localDate } from "../academics/grades";
import { REMINDER_CHOICES } from "../assignments/logic";
import { useSchedule } from "../schedule/useSchedule";
import { agenda, monthGrid, onDay, weekStart, type CalItem, type ItemKind } from "./agenda";
import { parseIcs, type IcsResult } from "./ics";
import { addDaysIso } from "./recurrence";
import { REPEAT_LABEL, type CalendarEvent, type Repeat } from "./types";

interface GcalIntegration {
  id: string;
  status: "connected" | "error" | "expired" | "blocked" | "disconnected";
  account_label: string;
  last_sync_at: string | null;
  last_error: string | null;
  settings: { calendars?: string[] };
}

const KIND_STYLE: Record<ItemKind, { bar: string; label: string }> = {
  class: { bar: "bg-brand", label: "Class" },
  event: { bar: "bg-accent-blue", label: "Event" },
  assignment: { bar: "bg-accent-red", label: "Due" },
  task: { bar: "bg-accent-green", label: "Task" },
};
const AUTO_SYNC_MS = 30 * 60_000;
const dayDate = (day: string) => new Date(`${day}T12:00:00`); // for labels
const startOf = (day: string) => new Date(`${day}T00:00:00`); // for ranges
const fmtTime = (d: Date) => d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

export function CalendarPage() {
  const sec = SECTION_BY_ID.calendar;
  const { prefs, update } = usePrefs();
  const cs = prefs.calendar;
  const now = useNow(60_000);
  const today = localDate(now);
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const { user } = useAuth();
  const storeSync = useStoreSync();
  const events = useCollection(store.events);
  const assignments = useCollection(store.assignments);
  const tasks = useCollection(store.tasks);
  const courses = useCollection(store.courses);
  const schedule = useSchedule();
  const [cursor, setCursor] = useState(today);
  const [selected, setSelected] = useState(today);
  const [editing, setEditing] = useState<{ event: CalendarEvent | null; day: string } | null>(null);
  const [panel, setPanel] = useState<null | "import" | "settings">(null);
  const [gcal, setGcal] = useState<GcalIntegration | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const view = cs.view;

  const loadGcal = useCallback(async () => {
    if (!supabase || !user) return null;
    const { data } = await supabase.from("integrations").select("id, status, account_label, last_sync_at, last_error, settings").eq("provider", "google_calendar").maybeSingle();
    const row = data && (data as GcalIntegration).status !== "disconnected" ? (data as GcalIntegration) : null;
    setGcal(row);
    return row;
  }, [user]);

  const syncGcal = useCallback(
    async (quiet = false) => {
      if (!supabase) return;
      setBusy("sync");
      const { data, error } = await supabase.functions.invoke("calendar-sync", { method: "POST" });
      setBusy(null);
      if (error || !data?.ok) {
        if (!quiet) toast({ tone: "error", title: "Couldn't refresh Google Calendar", body: data?.error ?? "Try again in a moment." });
      } else if (!quiet) toast({ tone: "success", title: "Google Calendar is up to date" });
      await loadGcal();
      await storeSync.syncNow();
    },
    [toast, loadGcal, storeSync],
  );

  useEffect(() => {
    void loadGcal().then((row) => {
      if (row?.status === "connected" && (!row.last_sync_at || Date.now() - Date.parse(row.last_sync_at) > AUTO_SYNC_MS)) void syncGcal(true);
    });
  }, [loadGcal]); // eslint-disable-line react-hooks/exhaustive-deps

  // Back from Google sign-in (…#/calendar?gcal=connected).
  useEffect(() => {
    const r = new URLSearchParams(location.search).get("gcal");
    if (!r) return;
    const msg: Record<string, ["success" | "error" | "warning" | "info", string]> = {
      connected: ["success", "Google Calendar connected (read-only)."],
      "connected-sync-failed": ["warning", "Google Calendar connected, but the first refresh failed. Try Refresh."],
      cancelled: ["info", "Google Calendar wasn't connected."],
      blocked: ["warning", "Your school doesn't allow this app to read that calendar. You can import a calendar file instead."],
      "missing-permissions": ["warning", "Google didn't grant calendar access. Try again and allow it."],
      error: ["error", "Couldn't connect Google Calendar. Please try again."],
    };
    const [tone, title] = msg[r] ?? msg.error;
    toast({ tone, title });
    void loadGcal().then(() => storeSync.syncNow());
    navigate("/calendar", { replace: true });
  }, [location.search, toast, loadGcal, navigate, storeSync]);

  // The visible range for the current view.
  const [from, to, days] = useMemo(() => {
    if (view === "day") return [startOf(cursor), startOf(addDaysIso(cursor, 1)), [cursor]] as const;
    if (view === "week") {
      const ws = weekStart(cursor, cs.weekStartsOn);
      const d = Array.from({ length: 7 }, (_, i) => addDaysIso(ws, i));
      return [new Date(`${ws}T00:00:00`), new Date(`${addDaysIso(ws, 7)}T00:00:00`), d] as const;
    }
    const [y, m] = cursor.split("-").map(Number);
    const grid = monthGrid(y, m - 1, cs.weekStartsOn);
    return [new Date(`${grid[0][0]}T00:00:00`), new Date(`${addDaysIso(grid.at(-1)!.at(-1)!, 1)}T00:00:00`), grid.flat()] as const;
  }, [view, cursor, cs.weekStartsOn]);

  const courseName = useCallback((id: string | null) => (id ? (courses.find((c) => c.id === id)?.name ?? null) : null), [courses]);
  const items = useMemo(
    () => agenda({ events, classes: schedule.isSetUp ? schedule.forDay : undefined, assignments, tasks, courseName, show: { classes: cs.showClasses, assignments: cs.showAssignments, tasks: cs.showTasks } }, from, to),
    [events, schedule, assignments, tasks, courseName, cs.showClasses, cs.showAssignments, cs.showTasks, from, to],
  );

  // The selected day can be outside the visible month (e.g. today, after paging ahead).
  const selectedItems = useMemo(
    () => onDay(agenda({ events, classes: schedule.isSetUp ? schedule.forDay : undefined, assignments, tasks, courseName, show: { classes: cs.showClasses, assignments: cs.showAssignments, tasks: cs.showTasks } }, startOf(selected), startOf(addDaysIso(selected, 1))), selected),
    [events, schedule, assignments, tasks, courseName, cs.showClasses, cs.showAssignments, cs.showTasks, selected],
  );

  const move = (dir: -1 | 1) => {
    if (view === "day") setCursor(addDaysIso(cursor, dir));
    else if (view === "week") setCursor(addDaysIso(cursor, 7 * dir));
    else {
      const [y, m] = cursor.split("-").map(Number);
      const d = new Date(Date.UTC(y, m - 1 + dir, 1));
      setCursor(d.toISOString().slice(0, 10));
    }
  };
  const title =
    view === "month"
      ? dayDate(cursor).toLocaleDateString(undefined, { month: "long", year: "numeric" })
      : view === "week"
        ? `Week of ${dayDate(days[0]).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
        : dayDate(cursor).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

  const openItem = (i: CalItem) => {
    if (i.kind === "event" && i.event) setEditing({ event: i.event, day: i.firstDay });
    else navigate(i.to);
  };

  return (
    <>
      <PageHeader
        title="Calendar"
        subtitle={sec.tagline}
        icon={sec.icon}
        accent={sec.accent}
        right={
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" icon={Settings2} onClick={() => setPanel("settings")} aria-label="Calendar settings">
              Settings
            </Button>
            <Button size="sm" icon={CalendarPlus} onClick={() => setEditing({ event: null, day: view === "month" ? selected : cursor })}>
              Add
            </Button>
          </div>
        }
      />

      <div className="space-y-4">
        {gcal && gcal.status !== "connected" && (
          <Card className="flex flex-wrap items-center gap-3 text-[13.5px]">
            <Badge tone="warning">Google Calendar</Badge>
            <span className="flex-1 text-muted">{gcal.last_error ?? "Needs attention."}</span>
            <Button size="sm" variant="secondary" onClick={() => setPanel("settings")}>
              Fix
            </Button>
          </Card>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            label="View"
            value={view}
            onChange={(v) => update({ calendar: { ...cs, view: v } })}
            options={[
              { value: "month", label: "Month" },
              { value: "week", label: "Week" },
              { value: "day", label: "Day" },
            ]}
          />
          <div className="ml-auto flex items-center gap-1.5">
            <IconButton icon={ChevronLeft} label={`Previous ${view}`} size="sm" onClick={() => move(-1)} />
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setCursor(today);
                setSelected(today);
              }}
            >
              Today
            </Button>
            <IconButton icon={ChevronRight} label={`Next ${view}`} size="sm" onClick={() => move(1)} />
          </div>
        </div>
        <h2 className="text-[18px] font-semibold" aria-live="polite">
          {title}
        </h2>

        {view === "month" && (
          <>
            <MonthGrid days={days} cursor={cursor} today={today} selected={selected} items={items} weekStartsOn={cs.weekStartsOn} onSelect={setSelected} />
            <DayList day={selected} today={today} items={selectedItems} onOpen={openItem} onAdd={() => setEditing({ event: null, day: selected })} />
          </>
        )}
        {view !== "month" && (
          <div className="space-y-3">
            {days.map((d) => (
              <DayList key={d} day={d} today={today} items={onDay(items, d)} onOpen={openItem} onAdd={() => setEditing({ event: null, day: d })} compact={view === "week"} />
            ))}
          </div>
        )}
        <Legend />
      </div>

      <Sheet open={!!editing} onClose={() => setEditing(null)} title={editing?.event ? (editing.event.source === "google_calendar" ? "Google Calendar event" : "Edit event") : "New event"}>
        {editing && <EventEditor event={editing.event} day={editing.day} onDone={() => setEditing(null)} />}
      </Sheet>
      <Sheet open={panel === "import"} onClose={() => setPanel(null)} title="Import a calendar file">
        {panel === "import" && <ImportForm onDone={() => setPanel(null)} />}
      </Sheet>
      <Sheet open={panel === "settings"} onClose={() => setPanel(null)} title="Calendar settings">
        <CalendarSettingsForm gcal={gcal} busy={busy} onSync={() => void syncGcal()} onChanged={() => void loadGcal()} onImport={() => setPanel("import")} />
      </Sheet>
    </>
  );
}

function Legend() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted" aria-label="Colors">
      {(Object.keys(KIND_STYLE) as ItemKind[]).map((k) => (
        <li key={k} className="flex items-center gap-1.5">
          <span className={`h-2.5 w-2.5 rounded-full ${KIND_STYLE[k].bar}`} aria-hidden /> {k === "assignment" ? "Assignments" : k === "class" ? "Classes" : k === "task" ? "Tasks" : "Events"}
        </li>
      ))}
    </ul>
  );
}

function MonthGrid({ days, cursor, today, selected, items, weekStartsOn, onSelect }: { days: readonly string[]; cursor: string; today: string; selected: string; items: CalItem[]; weekStartsOn: 0 | 1; onSelect: (d: string) => void }) {
  const month = cursor.slice(0, 7);
  const heads = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2026, 10, 1 + ((i + weekStartsOn) % 7))).toLocaleDateString(undefined, { weekday: "short", timeZone: "UTC" }));
  return (
    <Card className="p-2 md:p-3">
      <div role="grid" aria-label="Month" className="grid grid-cols-7 gap-1">
        <div role="row" className="contents">
          {heads.map((h) => (
            <div key={h} role="columnheader" className="pb-1 text-center text-[11.5px] font-semibold text-muted">
              {h}
            </div>
          ))}
        </div>
        {Array.from({ length: days.length / 7 }, (_, w) => (
          <div role="row" key={w} className="contents">
            {days.slice(w * 7, w * 7 + 7).map((d) => {
              const list = onDay(items, d).filter((i) => i.kind !== "class");
              const classes = onDay(items, d).some((i) => i.kind === "class");
              const isSel = d === selected;
              return (
                <div role="gridcell" key={d} aria-selected={isSel}>
                  <button
                    type="button"
                    onClick={() => onSelect(d)}
                    className={`flex min-h-[54px] w-full flex-col items-stretch rounded-xl p-1 text-left md:min-h-[88px] ${isSel ? "bg-brand-soft ring-2 ring-brand" : "hover:bg-surface-2"}`}
                  >
                    <span className={`mx-auto grid h-6 w-6 place-items-center rounded-full text-[12.5px] font-semibold md:mx-0 ${d === today ? "bg-brand-strong text-on-brand" : d.slice(0, 7) !== month ? "text-muted" : ""}`}>{Number(d.slice(8))}</span>
                    <span className="sr-only">
                      {" "}
                      {dayDate(d).toLocaleDateString(undefined, { weekday: "long", month: "long" })}
                      {d === today ? ", today" : ""}: {list.length ? `${list.length} item${list.length === 1 ? "" : "s"}` : "nothing planned"}
                      {classes ? ", school day" : ""}
                    </span>
                    <span className="mt-0.5 flex flex-wrap justify-center gap-0.5 md:hidden" aria-hidden>
                      {list.slice(0, 4).map((i) => (
                        <span key={i.key} className={`h-1.5 w-1.5 rounded-full ${KIND_STYLE[i.kind].bar}`} />
                      ))}
                    </span>
                    <span className="mt-0.5 hidden space-y-0.5 md:block" aria-hidden>
                      {list.slice(0, 3).map((i) => (
                        <span key={i.key} className={`block truncate rounded px-1 text-[11px] ${i.done ? "text-muted line-through" : ""}`}>
                          <span className={`mr-1 inline-block h-1.5 w-1.5 rounded-full align-middle ${KIND_STYLE[i.kind].bar}`} />
                          {i.title}
                        </span>
                      ))}
                      {list.length > 3 && <span className="block px-1 text-[11px] text-muted">+{list.length - 3} more</span>}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </Card>
  );
}

function DayList({ day, today, items, onOpen, onAdd, compact }: { day: string; today: string; items: CalItem[]; onOpen: (i: CalItem) => void; onAdd: () => void; compact?: boolean }) {
  const label = dayDate(day).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  return (
    <section aria-label={label}>
      <Card className="py-2 md:py-3">
        <div className="flex items-center justify-between gap-2 pb-1">
          <h3 className="text-[14.5px] font-semibold">
            {day === today ? "Today · " : ""}
            {label}
          </h3>
          <Button size="sm" variant="ghost" icon={CalendarPlus} onClick={onAdd} aria-label={`Add an event on ${label}`}>
            {compact ? "" : "Add"}
          </Button>
        </div>
        {items.length ? (
          <ul className="divide-y divide-line">
            {items.map((i) => (
              <li key={i.key}>
                <button type="button" onClick={() => onOpen(i)} className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-surface-2">
                  <span className={`w-1 self-stretch rounded-full ${KIND_STYLE[i.kind].bar}`} aria-hidden />
                  <span className="tabular w-[74px] shrink-0 text-[12.5px] text-muted">{i.allDay ? (i.kind === "assignment" ? "Due today" : "All day") : `${fmtTime(i.start)}${i.end > i.start ? `–${fmtTime(i.end)}` : ""}`}</span>
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-[14px] font-medium ${i.done ? "text-muted line-through" : ""}`}>
                      {i.title}
                      {i.event && i.event.repeat !== "none" && <RepeatIcon size={12} className="ml-1 inline text-muted" aria-label="repeats" />}
                    </span>
                    <span className="block truncate text-[12.5px] text-muted">{[KIND_STYLE[i.kind].label, i.detail, i.kind === "event" ? i.source : null].filter(Boolean).join(" · ")}</span>
                  </span>
                  {i.done && <Check size={15} className="text-accent-green" aria-label="done" />}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-1 text-[13.5px] text-muted">Nothing planned.</p>
        )}
      </Card>
    </section>
  );
}

const toLocalInput = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

function EventEditor({ event, day, onDone }: { event: CalendarEvent | null; day: string; onDone: () => void }) {
  const toast = useToast();
  const readOnly = event?.source === "google_calendar";
  const start0 = event ? new Date(event.startsAt) : new Date(`${day}T15:30:00`);
  const end0 = event ? new Date(event.endsAt) : new Date(`${day}T16:30:00`);
  const [f, setF] = useState({
    title: event?.title ?? "",
    allDay: event?.allDay ?? false,
    date: event ? (event.allDay ? event.startsAt.slice(0, 10) : localDate(start0)) : day,
    endDate: event?.allDay ? addDaysIso(event.endsAt.slice(0, 10), -1) : day,
    start: toLocalInput(start0),
    end: toLocalInput(end0),
    location: event?.location ?? "",
    notes: event?.notes ?? "",
    repeat: (event?.repeat ?? "none") as Repeat,
    repeatUntil: event?.repeatUntil ?? "",
    reminder: event?.reminderMinutes === null || event?.reminderMinutes === undefined ? "" : String(event.reminderMinutes),
  });
  const [error, setError] = useState<string>();
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });

  if (readOnly && event) {
    return (
      <div className="space-y-3 text-[14px]">
        <p className="text-[17px] font-semibold">{event.title}</p>
        <p className="text-muted">
          {event.allDay
            ? `${dayDate(event.startsAt.slice(0, 10)).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}${addDaysIso(event.endsAt.slice(0, 10), -1) !== event.startsAt.slice(0, 10) ? ` – ${dayDate(addDaysIso(event.endsAt.slice(0, 10), -1)).toLocaleDateString(undefined, { month: "long", day: "numeric" })}` : ""} · all day`
            : `${start0.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })} · ${fmtTime(start0)}–${fmtTime(end0)}`}
        </p>
        {event.location && <p>{event.location}</p>}
        {event.notes && <p className="whitespace-pre-line text-muted">{event.notes}</p>}
        <p className="text-[12.5px] text-muted">From Google Calendar{event.calendarName ? ` (${event.calendarName})` : ""}. Life Tracker can only read it; change it in Google Calendar.</p>
        {event.url && (
          <a href={event.url} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 items-center gap-2 rounded-[14px] bg-surface-2 px-4 text-[14px] font-semibold">
            Open in Google Calendar <ExternalLink size={15} aria-hidden />
          </a>
        )}
      </div>
    );
  }

  const save = () => {
    if (!f.title.trim()) return setError("Give the event a name.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) return setError("Pick a date.");
    let startsAt: string;
    let endsAt: string;
    if (f.allDay) {
      const last = f.endDate && f.endDate >= f.date ? f.endDate : f.date;
      if (Date.parse(last) - Date.parse(f.date) > 61 * 86_400_000) return setError("An event can last at most 62 days.");
      startsAt = `${f.date}T00:00:00.000Z`;
      endsAt = `${addDaysIso(last, 1)}T00:00:00.000Z`;
    } else {
      const s = new Date(`${f.date}T${f.start || "00:00"}:00`);
      let e = new Date(`${f.date}T${f.end || f.start}:00`);
      if (e < s) e = new Date(e.getTime() + 86_400_000); // ends after midnight
      startsAt = s.toISOString();
      endsAt = e.toISOString();
    }
    if (f.repeat !== "none" && f.repeatUntil && f.repeatUntil < f.date) return setError("The repeat end date is before the event.");
    store.events.put({
      ...(event ? { id: event.id } : {}),
      title: f.title.trim().slice(0, 300),
      startsAt,
      endsAt,
      allDay: f.allDay,
      location: f.location.trim() || null,
      notes: f.notes.trim() || null,
      calendarName: event?.calendarName ?? null,
      url: event?.url ?? null,
      repeat: f.repeat,
      repeatUntil: f.repeat !== "none" && f.repeatUntil ? f.repeatUntil : null,
      reminderMinutes: f.reminder === "" ? null : Number(f.reminder),
      source: event?.source ?? "manual",
      externalId: event?.externalId ?? null,
    } as CalendarEvent);
    toast({ tone: "success", title: event ? "Event updated" : "Event added" });
    onDone();
  };

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <TextField label="Name" value={f.title} onChange={(e) => set({ title: e.target.value })} maxLength={300} />
      <Switch checked={f.allDay} onChange={(allDay) => set({ allDay })} label="All day" />
      <div className="grid grid-cols-2 gap-3">
        <TextField label={f.allDay ? "First day" : "Date"} type="date" value={f.date} onChange={(e) => set({ date: e.target.value, endDate: e.target.value > f.endDate ? e.target.value : f.endDate })} />
        {f.allDay ? (
          <TextField label="Last day" type="date" value={f.endDate} min={f.date} onChange={(e) => set({ endDate: e.target.value })} />
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <TextField label="Starts" type="time" value={f.start} onChange={(e) => set({ start: e.target.value })} />
            <TextField label="Ends" type="time" value={f.end} onChange={(e) => set({ end: e.target.value })} />
          </div>
        )}
      </div>
      <TextField label="Location (optional)" value={f.location} onChange={(e) => set({ location: e.target.value })} maxLength={300} />
      <div className="grid grid-cols-2 gap-3">
        <Select label="Repeat" value={f.repeat} onChange={(e) => set({ repeat: e.target.value as Repeat })}>
          {(Object.keys(REPEAT_LABEL) as Repeat[]).map((r) => (
            <option key={r} value={r}>
              {REPEAT_LABEL[r]}
            </option>
          ))}
        </Select>
        {f.repeat !== "none" && <TextField label="Until (optional)" type="date" value={f.repeatUntil} min={f.date} onChange={(e) => set({ repeatUntil: e.target.value })} />}
      </div>
      <Select label="Reminder" value={f.reminder} onChange={(e) => set({ reminder: e.target.value })} hint="Shown while Life Tracker is open (phone notifications come later).">
        {REMINDER_CHOICES.map((c) => (
          <option key={String(c.value)} value={c.value === null ? "" : String(c.value)}>
            {c.label}
          </option>
        ))}
      </Select>
      <TextField label="Notes (optional)" value={f.notes} onChange={(e) => set({ notes: e.target.value })} maxLength={4000} />
      {event?.source === "ics" && <p className="text-[12.5px] text-muted">Imported from {event.calendarName ?? "a calendar file"}. Changes here stay in Life Tracker; importing the file again replaces them.</p>}
      {error && (
        <p role="alert" className="text-[13.5px] text-accent-red">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" icon={Check}>
          Save
        </Button>
        {event && (
          <Button
            type="button"
            variant="danger"
            icon={Trash2}
            onClick={() => {
              store.events.remove(event.id);
              toast({ tone: "info", title: event.repeat !== "none" ? "Repeating event deleted (all dates)" : "Event deleted", action: { label: "Undo", onClick: () => store.events.put({ ...event }) } });
              onDone();
            }}
          >
            {event.repeat !== "none" ? "Delete all dates" : "Delete"}
          </Button>
        )}
      </div>
    </form>
  );
}

function ImportForm({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const [result, setResult] = useState<(IcsResult & { file: string }) | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();

  const read = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 5_000_000) return setError("That file is too big (over 5 MB).");
    setError(undefined);
    const r = parseIcs(await file.text(), { now: new Date() });
    setResult({ ...r, file: file.name });
    setName(r.calendarName ?? file.name.replace(/\.ics$/i, ""));
  };

  const doImport = () => {
    if (!result) return;
    const cal = name.trim().slice(0, 200) || "Imported calendar";
    const existing = new Map(store.events.list().filter((e) => e.source === "ics" && e.calendarName === cal).map((e) => [e.externalId, e]));
    const seen = new Set<string>();
    store.events.batch(() => {
      for (const e of result.events) {
        const externalId = `ics:${e.externalId}`.slice(0, 500);
        seen.add(externalId);
        const prev = existing.get(externalId);
        store.events.put({ ...(prev ? { id: prev.id } : {}), title: e.title, startsAt: e.startsAt, endsAt: e.endsAt, allDay: e.allDay, location: e.location, notes: e.notes, url: e.url, calendarName: cal, repeat: "none", repeatUntil: null, reminderMinutes: prev?.reminderMinutes ?? null, source: "ics", externalId } as CalendarEvent);
      }
      // Re-importing the same calendar: events no longer in the file are removed.
      for (const [id, e] of existing) if (id && !seen.has(id)) store.events.remove(e.id);
    });
    toast({ tone: "success", title: `Imported ${result.events.length} event${result.events.length === 1 ? "" : "s"} into “${cal}”` });
    onDone();
  };

  return (
    <div className="space-y-3 text-[14px]">
      <p className="text-muted">
        Export a calendar as an <strong className="text-ink">.ics</strong> file (Google Calendar: Settings → Import & export; Apple Calendar on a computer: File → Export; school websites often have a "Subscribe/iCal" link you can download). Events from 2 months ago to a year ahead are imported.
      </p>
      <label className="flex cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed border-line px-4 py-5 font-semibold hover:bg-surface-2">
        <FileUp size={18} aria-hidden /> Choose a .ics file
        <input type="file" accept=".ics,text/calendar" className="sr-only" onChange={(e) => void read(e.target.files?.[0])} />
      </label>
      {error && (
        <p role="alert" className="text-accent-red">
          {error}
        </p>
      )}
      {result && (
        <div className="space-y-3 rounded-2xl bg-surface-2/70 p-3">
          <p>
            <strong>{result.events.length}</strong> event{result.events.length === 1 ? "" : "s"} found in {result.file}.
          </p>
          {result.notes.map((n) => (
            <p key={n} className="text-[13px] text-muted">
              {n}
            </p>
          ))}
          {result.events.length > 0 && (
            <>
              <TextField label="Calendar name" value={name} onChange={(e) => setName(e.target.value)} hint="Importing the same name again updates it." />
              <Button icon={FileUp} onClick={doImport}>
                Import {result.events.length} event{result.events.length === 1 ? "" : "s"}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function CalendarSettingsForm({ gcal, busy, onSync, onChanged, onImport }: { gcal: GcalIntegration | null; busy: string | null; onSync: () => void; onChanged: () => void; onImport: () => void }) {
  const { prefs, update } = usePrefs();
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const events = useCollection(store.events);
  const cs = prefs.calendar;
  const set = (p: Partial<typeof cs>) => update({ calendar: { ...cs, ...p } });
  const imported = [...new Set(events.filter((e) => e.source === "ics").map((e) => e.calendarName ?? "Imported"))];
  const [connecting, setConnecting] = useState(false);

  const connect = async () => {
    if (!supabase) return;
    setConnecting(true);
    const { data, error } = await supabase.functions.invoke("google-auth", { method: "POST", body: { service: "calendar" } });
    setConnecting(false);
    if (error || !data?.url) return toast({ tone: "error", title: "Couldn't start Google sign-in", body: "Check that the calendar functions are set up (docs/SETUP_CALENDAR.md)." });
    window.location.assign(data.url);
  };
  const disconnect = async () => {
    if (!supabase || !gcal) return;
    await supabase.from("integrations").update({ status: "disconnected" }).eq("id", gcal.id);
    store.events.batch(() => store.events.list().filter((e) => e.source === "google_calendar").forEach((e) => store.events.remove(e.id)));
    toast({ tone: "info", title: "Google Calendar disconnected", body: "Its events were removed from Life Tracker. Nothing changed in Google." });
    onChanged();
  };
  const statusTone: Record<GcalIntegration["status"], [Tone, string]> = { connected: ["success", "Connected"], error: ["warning", "Refresh failed"], expired: ["danger", "Reconnect needed"], blocked: ["danger", "Blocked"], disconnected: ["neutral", "Not connected"] };

  return (
    <div className="space-y-5 text-[14px]">
      <section className="space-y-2">
        <h3 className="font-semibold">Google Calendar</h3>
        {gcal ? (
          <>
            <p>
              <Badge tone={statusTone[gcal.status][0]}>{statusTone[gcal.status][1]}</Badge>{" "}
              <span className="text-muted">
                Read-only.{gcal.settings?.calendars?.length ? ` Calendars: ${gcal.settings.calendars.join(", ")}.` : ""} {gcal.last_sync_at ? `Refreshed ${formatRelative(new Date(gcal.last_sync_at), new Date())}.` : ""}
              </span>
            </p>
            {gcal.last_error && <p className="text-[13px] text-accent-red">{gcal.last_error}</p>}
            <div className="flex flex-wrap gap-2">
              {gcal.status === "connected" ? (
                <Button size="sm" variant="secondary" icon={RefreshCw} loading={busy === "sync"} onClick={onSync}>
                  Refresh now
                </Button>
              ) : (
                <Button size="sm" icon={Link2} loading={connecting} onClick={() => void connect()}>
                  Reconnect
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => void disconnect()}>
                Disconnect
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-muted">See the calendars you've turned on in Google Calendar (30 days back to 6 months ahead). Life Tracker can never add, change or delete anything there.</p>
            {supabase && user ? (
              <Button size="sm" icon={Link2} loading={connecting} onClick={() => void connect()}>
                Connect Google Calendar
              </Button>
            ) : (
              <Button size="sm" variant="secondary" onClick={() => navigate("/account")}>
                {supabase ? "Sign in to connect Google Calendar" : "Set up cloud sync to connect Google Calendar"}
              </Button>
            )}
          </>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="font-semibold">Calendar files</h3>
        <p className="text-muted">Apple Calendar, Outlook, school and team calendars: import their .ics file.</p>
        <Button size="sm" variant="secondary" icon={FileUp} onClick={onImport}>
          Import a .ics file
        </Button>
        {imported.length > 0 && (
          <ul className="space-y-1.5">
            {imported.map((c) => (
              <li key={c} className="flex items-center justify-between gap-2 rounded-xl bg-surface-2/70 px-3 py-2">
                <span className="truncate">{c}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={Trash2}
                  aria-label={`Remove ${c}`}
                  onClick={() => {
                    store.events.batch(() => store.events.list().filter((e) => e.source === "ics" && (e.calendarName ?? "Imported") === c).forEach((e) => store.events.remove(e.id)));
                    toast({ tone: "info", title: `Removed “${c}”` });
                  }}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <h3 className="font-semibold">Show on the calendar</h3>
        <Switch checked={cs.showClasses} onChange={(showClasses) => set({ showClasses })} label="Classes (from your schedule)" />
        <Switch checked={cs.showAssignments} onChange={(showAssignments) => set({ showAssignments })} label="Assignment due dates" />
        <Switch checked={cs.showTasks} onChange={(showTasks) => set({ showTasks })} label="Tasks with a due date" />
        <SegmentedControl
          label="Week starts on"
          value={String(cs.weekStartsOn) as "0" | "1"}
          onChange={(v) => set({ weekStartsOn: v === "1" ? 1 : 0 })}
          options={[
            { value: "0", label: "Sunday" },
            { value: "1", label: "Monday" },
          ]}
        />
      </section>
    </div>
  );
}
