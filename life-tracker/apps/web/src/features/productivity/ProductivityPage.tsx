import { Archive, Check, Circle, CircleCheck, Flag, Minus, Pencil, Plus, Target, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { SECTION_BY_ID } from "../../app/sections";
import { BarSeries, TrendChart } from "../../components/charts/Charts";
import { Badge, Button, Card, Chip, EmptyState, PageHeader, ProgressBar, SectionCard, SegmentedControl, Select, Sheet, TextField, useToast } from "../../components/ui";
import { usePrefs } from "../../lib/prefs";
import { store } from "../../lib/store/schema";
import { useCollection } from "../../lib/store/StoreProvider";
import { useNow } from "../../lib/time";
import { localDate } from "../academics/grades";
import type { Priority } from "../assignments/types";
import { addDaysIso } from "../calendar/recurrence";
import { goalProgress, habitLogId, habitStats, habitsPerDay, isPlanned, sortTasks, taskBucket, tasksDonePerWeek, type TaskBucket } from "./logic";
import type { Goal, GoalEntry, Habit, HabitLog, Milestone, Task } from "./types";

type Tab = "tasks" | "habits" | "goals";
const TAB_KEY = "lt.productivityTab";
const shortDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function ProductivityPage() {
  const sec = SECTION_BY_ID.productivity;
  const [tab, setTab] = useState<Tab>(() => {
    try {
      const t = localStorage.getItem(TAB_KEY);
      return t === "habits" || t === "goals" ? t : "tasks";
    } catch {
      return "tasks";
    }
  });
  const choose = (t: Tab) => {
    setTab(t);
    try {
      localStorage.setItem(TAB_KEY, t);
    } catch {
      /* ignore */
    }
  };
  return (
    <>
      <PageHeader title="Productivity" subtitle={sec.tagline} icon={sec.icon} accent={sec.accent} />
      <div className="mb-4">
        <SegmentedControl
          label="Section"
          value={tab}
          onChange={choose}
          options={[
            { value: "tasks", label: "Tasks" },
            { value: "habits", label: "Habits" },
            { value: "goals", label: "Goals" },
          ]}
        />
      </div>
      {tab === "tasks" && <Tasks />}
      {tab === "habits" && <Habits />}
      {tab === "goals" && <Goals />}
    </>
  );
}

// ------------------------------- Tasks -------------------------------

const BUCKET_LABEL: Record<TaskBucket, string> = { overdue: "Overdue", today: "Today", upcoming: "Upcoming", someday: "No date", done: "Done" };

function Tasks() {
  const tasks = useCollection(store.tasks);
  const goals = useCollection(store.goals);
  const { prefs } = usePrefs();
  const now = useNow(60_000);
  const today = localDate(now);
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [due, setDue] = useState(today);
  const [editing, setEditing] = useState<Task | null>(null);
  const [showDone, setShowDone] = useState(false);

  const groups = useMemo(() => {
    const g: Record<TaskBucket, Task[]> = { overdue: [], today: [], upcoming: [], someday: [], done: [] };
    for (const t of sortTasks(tasks)) g[taskBucket(t, today)].push(t);
    g.done.sort((a, b) => (b.doneAt ?? "").localeCompare(a.doneAt ?? ""));
    return g;
  }, [tasks, today]);
  const weekly = tasksDonePerWeek(tasks, today, 8, prefs.calendar.weekStartsOn);
  const dueToday = groups.today.length + groups.done.filter((t) => t.dueOn === today).length;

  const add = () => {
    if (!title.trim()) return;
    store.tasks.put({ title: title.trim().slice(0, 300), notes: null, dueOn: due || null, priority: "normal", doneAt: null, goalId: null } as Task);
    setTitle("");
  };
  const toggle = (t: Task) => {
    const doneAt = t.doneAt ? null : new Date().toISOString();
    store.tasks.patch(t.id, { doneAt });
    if (doneAt) toast({ tone: "success", title: "Done", body: t.title, action: { label: "Undo", onClick: () => store.tasks.patch(t.id, { doneAt: null }) } });
  };

  return (
    <div className="space-y-5">
      <Card>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <div className="min-w-[180px] flex-1">
            <TextField label="New task" placeholder="What needs doing?" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} />
          </div>
          <div className="w-[150px]">
            <TextField label="Due" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </div>
          <Button type="submit" icon={Plus} disabled={!title.trim()}>
            Add
          </Button>
        </form>
      </Card>

      {tasks.length === 0 ? (
        <EmptyState icon={SECTION_BY_ID.productivity.icon} title="No tasks yet" body="Add one above. Tasks with a date also show on your Calendar." />
      ) : (
        <>
          {dueToday > 0 && (
            <p className="text-[13.5px] text-muted">
              Today: <strong className="text-ink">{groups.done.filter((t) => t.dueOn === today).length}</strong> of {dueToday} done.
            </p>
          )}
          {(["overdue", "today", "upcoming", "someday"] as const).map(
            (b) =>
              groups[b].length > 0 && (
                <TaskGroup key={b} title={BUCKET_LABEL[b]} tasks={groups[b]} today={today} goals={goals} onToggle={toggle} onEdit={setEditing} tone={b === "overdue" ? "danger" : undefined} />
              ),
          )}
          {groups.done.length > 0 && (
            <div>
              <Button variant="ghost" size="sm" onClick={() => setShowDone(!showDone)} aria-expanded={showDone}>
                {showDone ? "Hide" : "Show"} done ({groups.done.length})
              </Button>
              {showDone && <TaskGroup title="Done" tasks={groups.done.slice(0, 30)} today={today} goals={goals} onToggle={toggle} onEdit={setEditing} />}
            </div>
          )}
          <SectionCard title="Tasks finished per week" subtitle={`${weekly.at(-1)!.done} this week · ${weekly.reduce((a, w) => a + w.done, 0)} in 8 weeks`} icon={Check} accent="bg-accent-green/12 text-accent-green">
            <BarSeries title="Tasks finished per week" data={weekly.map((w) => ({ label: new Date(`${w.weekOf}T12:00:00`).toLocaleDateString(undefined, { month: "numeric", day: "numeric" }), done: w.done }))} series={[{ key: "done", name: "Finished", color: "var(--accent-green)" }]} height={180} highlightLast />
          </SectionCard>
        </>
      )}
      <Sheet open={!!editing} onClose={() => setEditing(null)} title="Edit task">
        {editing && <TaskEditor task={editing} goals={goals} onDone={() => setEditing(null)} />}
      </Sheet>
    </div>
  );
}

function TaskGroup({ title, tasks, today, goals, onToggle, onEdit, tone }: { title: string; tasks: Task[]; today: string; goals: Goal[]; onToggle: (t: Task) => void; onEdit: (t: Task) => void; tone?: "danger" }) {
  return (
    <section aria-label={title}>
      <h2 className={`mb-1.5 text-[14px] font-semibold ${tone === "danger" ? "text-accent-red" : ""}`}>
        {title} <span className="text-muted">· {tasks.length}</span>
      </h2>
      <Card className="py-1 md:py-1">
        <ul className="divide-y divide-line">
          {tasks.map((t) => {
            const goal = t.goalId ? goals.find((g) => g.id === t.goalId) : null;
            return (
              <li key={t.id} className="flex items-center gap-2 py-1.5">
                <button type="button" role="checkbox" aria-checked={!!t.doneAt} aria-label={`${t.doneAt ? "Mark not done" : "Mark done"}: ${t.title}`} onClick={() => onToggle(t)} className="grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-surface-2">
                  {t.doneAt ? <CircleCheck size={22} className="text-accent-green" aria-hidden /> : <Circle size={22} className="text-muted" aria-hidden />}
                </button>
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-[14.5px] ${t.doneAt ? "text-muted line-through" : "font-medium"}`}>{t.title}</p>
                  <p className="flex flex-wrap gap-x-2 text-[12.5px] text-muted">
                    {t.dueOn && <span className={!t.doneAt && t.dueOn < today ? "text-accent-red" : ""}>{t.dueOn === today ? "Today" : shortDay(t.dueOn)}</span>}
                    {t.priority === "high" && (
                      <span className="text-accent-red">
                        <Flag size={11} className="inline" aria-hidden /> High
                      </span>
                    )}
                    {goal && <span>Goal: {goal.title}</span>}
                  </p>
                </div>
                <Button size="sm" variant="ghost" icon={Pencil} aria-label={`Edit ${t.title}`} onClick={() => onEdit(t)}>
                  {""}
                </Button>
              </li>
            );
          })}
        </ul>
      </Card>
    </section>
  );
}

function TaskEditor({ task, goals, onDone }: { task: Task; goals: Goal[]; onDone: () => void }) {
  const [f, setF] = useState({ title: task.title, notes: task.notes ?? "", dueOn: task.dueOn ?? "", priority: task.priority, goalId: task.goalId ?? "" });
  const toast = useToast();
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!f.title.trim()) return;
        store.tasks.patch(task.id, { title: f.title.trim().slice(0, 300), notes: f.notes.trim() || null, dueOn: f.dueOn || null, priority: f.priority, goalId: f.goalId || null });
        onDone();
      }}
    >
      <TextField label="Task" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={300} />
      <div className="grid grid-cols-2 gap-3">
        <TextField label="Due (optional)" type="date" value={f.dueOn} onChange={(e) => setF({ ...f, dueOn: e.target.value })} />
        <Select label="Priority" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as Priority })}>
          <option value="low">Low</option>
          <option value="normal">Normal</option>
          <option value="high">High</option>
        </Select>
      </div>
      <Select label="Part of a goal (optional)" value={f.goalId} onChange={(e) => setF({ ...f, goalId: e.target.value })}>
        <option value="">None</option>
        {goals
          .filter((g) => !g.archived)
          .map((g) => (
            <option key={g.id} value={g.id}>
              {g.title}
            </option>
          ))}
      </Select>
      <TextField label="Notes (optional)" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} maxLength={4000} />
      <div className="flex gap-2">
        <Button type="submit" icon={Check}>
          Save
        </Button>
        <Button
          type="button"
          variant="danger"
          icon={Trash2}
          onClick={() => {
            store.tasks.remove(task.id);
            toast({ tone: "info", title: "Task deleted", action: { label: "Undo", onClick: () => store.tasks.put({ ...task }) } });
            onDone();
          }}
        >
          Delete
        </Button>
      </div>
    </form>
  );
}

// ------------------------------- Habits -------------------------------

async function setHabitCount(h: Habit, day: string, logs: HabitLog[], count: number) {
  const id = await habitLogId(h.id, day);
  const existing = logs.find((l) => l.id === id);
  store.habitLogs.put({ ...(existing ?? {}), id, habitId: h.id, day, count: Math.max(0, Math.min(100, count)) } as HabitLog);
}

function Habits() {
  const habits = useCollection(store.habits);
  const logs = useCollection(store.habitLogs);
  const now = useNow(60_000);
  const today = localDate(now);
  const [editing, setEditing] = useState<Habit | "new" | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const active = habits.filter((h) => !h.archived).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
  const archived = habits.filter((h) => h.archived);
  const chart = habitsPerDay(habits, logs, today, 14);
  const todayPlan = active.filter((h) => isPlanned(h, today));
  const todayDone = todayPlan.filter((h) => habitStats(h, logs, today).doneToday).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13.5px] text-muted">{todayPlan.length ? `Today: ${todayDone} of ${todayPlan.length} planned habits done.` : active.length ? "No habits planned today." : ""}</p>
        <Button icon={Plus} onClick={() => setEditing("new")}>
          New habit
        </Button>
      </div>
      {active.length === 0 ? (
        <EmptyState icon={Target} title="No habits yet" body="Pick something small to do on certain days — reading, practice, a walk. Streaks count only the days you plan." />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {active.map((h) => (
            <li key={h.id}>
              <HabitCard h={h} logs={logs} today={today} onEdit={() => setEditing(h)} />
            </li>
          ))}
        </ul>
      )}
      {active.length > 0 && (
        <SectionCard title="Last 14 days" subtitle="Planned habits done each day" icon={Target} accent="bg-accent-green/12 text-accent-green">
          <BarSeries
            title="Planned habits done each day, last 14 days"
            data={chart.map((c) => ({ label: new Date(`${c.day}T12:00:00`).toLocaleDateString(undefined, { month: "numeric", day: "numeric" }), done: c.done, planned: c.planned }))}
            series={[
              { key: "done", name: "Done", color: "var(--accent-green)" },
              { key: "planned", name: "Planned", color: "var(--chart-grid-strong, var(--text-muted))" },
            ]}
            height={180}
          />
        </SectionCard>
      )}
      {archived.length > 0 && (
        <div>
          <Button variant="ghost" size="sm" onClick={() => setShowArchived(!showArchived)} aria-expanded={showArchived}>
            {showArchived ? "Hide" : "Show"} archived ({archived.length})
          </Button>
          {showArchived && (
            <ul className="mt-2 space-y-1.5">
              {archived.map((h) => (
                <li key={h.id} className="flex items-center justify-between rounded-xl bg-surface-2/70 px-3 py-2 text-[14px]">
                  {h.name}
                  <Button size="sm" variant="ghost" onClick={() => store.habits.patch(h.id, { archived: false })}>
                    Restore
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <Sheet open={!!editing} onClose={() => setEditing(null)} title={editing === "new" ? "New habit" : "Edit habit"}>
        {editing && <HabitEditor habit={editing === "new" ? null : editing} count={habits.length} onDone={() => setEditing(null)} />}
      </Sheet>
    </div>
  );
}

function HabitCard({ h, logs, today, onEdit }: { h: Habit; logs: HabitLog[]; today: string; onEdit: () => void }) {
  const s = habitStats(h, logs, today);
  const week = Array.from({ length: 7 }, (_, i) => addDaysIso(today, i - 6));
  const counts = new Map(logs.filter((l) => l.habitId === h.id && !l.deleted).map((l) => [l.day, l.count]));
  return (
    <Card className="space-y-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold">{h.name}</p>
          <p className="text-[12.5px] text-muted">
            {h.days.length === 7 ? "Every day" : h.days.map((d) => WEEKDAYS[d]).join(", ")}
            {h.target > 1 ? ` · ${h.target}× a day` : ""}
          </p>
        </div>
        <Button size="sm" variant="ghost" icon={Pencil} aria-label={`Edit ${h.name}`} onClick={onEdit}>
          {""}
        </Button>
      </div>
      <div className="flex items-center gap-2">
        {h.target > 1 ? (
          <>
            <Button size="sm" variant="secondary" icon={Minus} aria-label={`One less: ${h.name}`} disabled={!s.countToday} onClick={() => void setHabitCount(h, today, logs, s.countToday - 1)}>
              {""}
            </Button>
            <span className="tabular min-w-[56px] text-center text-[14px] font-semibold" aria-live="polite">
              {s.countToday} / {h.target}
            </span>
            <Button size="sm" variant={s.doneToday ? "secondary" : "primary"} icon={Plus} aria-label={`One more: ${h.name}`} onClick={() => void setHabitCount(h, today, logs, s.countToday + 1)}>
              {""}
            </Button>
          </>
        ) : (
          <Button size="sm" variant={s.doneToday ? "secondary" : "primary"} icon={s.doneToday ? CircleCheck : Check} aria-pressed={s.doneToday} onClick={() => void setHabitCount(h, today, logs, s.doneToday ? 0 : 1)}>
            {s.doneToday ? "Done today" : "Mark done"}
          </Button>
        )}
        {!s.plannedToday && <Badge>Not planned today</Badge>}
      </div>
      <div className="flex items-center justify-between gap-2">
        <ul className="flex gap-1" aria-label="Last 7 days">
          {week.map((d) => {
            const done = (counts.get(d) ?? 0) >= h.target;
            const planned = isPlanned(h, d);
            return (
              <li key={d} title={shortDay(d)} aria-label={`${shortDay(d)}: ${done ? "done" : planned ? "not done" : "not planned"}`} className={`grid h-6 w-6 place-items-center rounded-full text-[10px] font-semibold ${done ? "bg-accent-green text-white" : planned ? "border border-line text-muted" : "text-muted/50"}`}>
                {WEEKDAYS[new Date(`${d}T00:00:00Z`).getUTCDay()][0]}
              </li>
            );
          })}
        </ul>
        <p className="text-right text-[12.5px] text-muted">
          <strong className="text-ink">{s.current}</strong> day streak · best {s.best}
          {s.rate30 !== null && ` · ${s.rate30}% (30 days)`}
        </p>
      </div>
    </Card>
  );
}

function HabitEditor({ habit, count, onDone }: { habit: Habit | null; count: number; onDone: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(habit?.name ?? "");
  const [days, setDays] = useState<number[]>(habit?.days ?? [0, 1, 2, 3, 4, 5, 6]);
  const [target, setTarget] = useState(String(habit?.target ?? 1));
  const [error, setError] = useState<string>();
  const save = () => {
    const t = Math.round(Number(target));
    if (!name.trim()) return setError("Name the habit.");
    if (!days.length) return setError("Pick at least one day.");
    if (!(t >= 1 && t <= 50)) return setError("Times a day must be 1–50.");
    store.habits.put({ ...(habit ?? {}), name: name.trim().slice(0, 120), days: [...days].sort(), target: t, color: habit?.color ?? null, archived: habit?.archived ?? false, sort: habit?.sort ?? count } as Habit);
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
      <TextField label="Habit" placeholder="e.g. Read 20 minutes" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
      <fieldset>
        <legend className="mb-1.5 text-[13px] font-semibold">Days</legend>
        <div className="flex flex-wrap gap-1.5">
          {WEEKDAYS.map((w, i) => (
            <Chip key={w} selected={days.includes(i)} onClick={() => setDays(days.includes(i) ? days.filter((d) => d !== i) : [...days, i])}>
              {w}
            </Chip>
          ))}
        </div>
      </fieldset>
      <TextField label="Times a day" inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value)} />
      {error && (
        <p role="alert" className="text-[13.5px] text-accent-red">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" icon={Check}>
          Save
        </Button>
        {habit && (
          <>
            <Button
              type="button"
              variant="secondary"
              icon={Archive}
              onClick={() => {
                store.habits.patch(habit.id, { archived: true });
                toast({ tone: "info", title: "Habit archived", body: "Its history is kept." });
                onDone();
              }}
            >
              Archive
            </Button>
            <Button
              type="button"
              variant="danger"
              icon={Trash2}
              onClick={() => {
                store.habits.remove(habit.id);
                store.habitLogs.batch(() => store.habitLogs.list().filter((l) => l.habitId === habit.id).forEach((l) => store.habitLogs.remove(l.id)));
                toast({ tone: "info", title: "Habit and its history deleted" });
                onDone();
              }}
            >
              Delete
            </Button>
          </>
        )}
      </div>
    </form>
  );
}

// ------------------------------- Goals -------------------------------

function Goals() {
  const goals = useCollection(store.goals);
  const entries = useCollection(store.goalEntries);
  const tasks = useCollection(store.tasks);
  const now = useNow(60_000);
  const today = localDate(now);
  const [editing, setEditing] = useState<Goal | "new" | null>(null);
  const [adding, setAdding] = useState<Goal | null>(null);
  const active = goals.filter((g) => !g.archived);
  const archived = goals.filter((g) => g.archived);

  return (
    <div className="space-y-5">
      <div className="flex justify-end">
        <Button icon={Plus} onClick={() => setEditing("new")}>
          New goal
        </Button>
      </div>
      {active.length === 0 ? (
        <EmptyState icon={Flag} title="No goals yet" body="Set a number to reach (12 books, 50 miles) or a list of steps (milestones). Link tasks to a goal from the task editor." />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {active.map((g) => (
            <li key={g.id}>
              <GoalCard g={g} entries={entries} tasks={tasks} today={today} onEdit={() => setEditing(g)} onAdd={() => setAdding(g)} />
            </li>
          ))}
        </ul>
      )}
      {archived.length > 0 && (
        <p className="text-[13px] text-muted">
          {archived.length} archived goal{archived.length === 1 ? "" : "s"}:{" "}
          {archived.map((g, i) => (
            <span key={g.id}>
              {i > 0 && ", "}
              <button type="button" className="underline" onClick={() => store.goals.patch(g.id, { archived: false })}>
                restore {g.title}
              </button>
            </span>
          ))}
        </p>
      )}
      <Sheet open={!!editing} onClose={() => setEditing(null)} title={editing === "new" ? "New goal" : "Edit goal"}>
        {editing && <GoalEditor goal={editing === "new" ? null : editing} onDone={() => setEditing(null)} />}
      </Sheet>
      <Sheet open={!!adding} onClose={() => setAdding(null)} title={adding ? `Add progress · ${adding.title}` : ""}>
        {adding && <ProgressForm goal={adding} today={today} onDone={() => setAdding(null)} />}
      </Sheet>
    </div>
  );
}

function GoalCard({ g, entries, tasks, today, onEdit, onAdd }: { g: Goal; entries: GoalEntry[]; tasks: Task[]; today: string; onEdit: () => void; onAdd: () => void }) {
  const p = goalProgress(g, entries, today);
  const linked = tasks.filter((t) => t.goalId === g.id && !t.deleted);
  const linkedDone = linked.filter((t) => t.doneAt).length;
  const toggleMilestone = (m: Milestone) => store.goals.patch(g.id, { milestones: g.milestones.map((x) => (x.id === m.id ? { ...x, done: !x.done, doneAt: !x.done ? new Date().toISOString() : null } : x)) });
  const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  return (
    <Card className="space-y-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold">
            {g.title} {p.done && <Badge tone="success">Reached</Badge>}
          </p>
          <p className="text-[12.5px] text-muted">
            {g.kind === "number" ? `${fmt(p.value)} of ${fmt(p.target)}${g.unit ? ` ${g.unit}` : ""}` : `${p.value} of ${p.target} milestones`}
            {g.deadline && ` · by ${shortDay(g.deadline)}`}
            {p.daysLeft !== null && !p.done && (p.daysLeft >= 0 ? ` (${p.daysLeft} day${p.daysLeft === 1 ? "" : "s"} left)` : " (past the date)")}
          </p>
        </div>
        <Button size="sm" variant="ghost" icon={Pencil} aria-label={`Edit ${g.title}`} onClick={onEdit}>
          {""}
        </Button>
      </div>
      <ProgressBar value={p.fraction} label={`${g.title}: ${Math.round(p.fraction * 100)}%`} color="bg-accent-green" />
      {g.kind === "number" && p.perDayNeeded !== null && p.perDayNeeded > 0 && (
        <p className="text-[12.5px] text-muted">
          About {fmt(p.perDayNeeded)}
          {g.unit ? ` ${g.unit}` : ""} a day to finish on time.
        </p>
      )}
      {g.kind === "milestones" && (
        <ul className="space-y-1">
          {g.milestones.map((m) => (
            <li key={m.id}>
              <button type="button" role="checkbox" aria-checked={m.done} onClick={() => toggleMilestone(m)} className="flex w-full items-center gap-2 rounded-lg px-1 py-1 text-left text-[14px] hover:bg-surface-2">
                {m.done ? <CircleCheck size={18} className="shrink-0 text-accent-green" aria-hidden /> : <Circle size={18} className="shrink-0 text-muted" aria-hidden />}
                <span className={m.done ? "text-muted line-through" : ""}>{m.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {g.kind === "number" && p.history.length >= 2 && (
        <TrendChart title={`${g.title} progress over time`} data={p.history.map((h) => ({ label: new Date(`${h.day}T12:00:00`).toLocaleDateString(undefined, { month: "numeric", day: "numeric" }), total: h.total }))} series={[{ key: "total", name: "Total", color: "var(--accent-green)" }]} unit={g.unit ?? undefined} height={140} area />
      )}
      <div className="flex flex-wrap items-center gap-2">
        {g.kind === "number" && (
          <Button size="sm" icon={Plus} onClick={onAdd}>
            Add progress
          </Button>
        )}
        {linked.length > 0 && (
          <span className="text-[12.5px] text-muted">
            Tasks: {linkedDone} of {linked.length} done
          </span>
        )}
      </div>
    </Card>
  );
}

function ProgressForm({ goal, today, onDone }: { goal: Goal; today: string; onDone: () => void }) {
  const [amount, setAmount] = useState("1");
  const [day, setDay] = useState(today);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  const toast = useToast();
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number(amount.replace(/,/g, ""));
        if (!Number.isFinite(n) || n === 0 || Math.abs(n) >= 1e9) return setError("Enter a number (use a minus sign to correct a mistake).");
        store.goalEntries.put({ goalId: goal.id, day: day || today, amount: Math.round(n * 100) / 100, note: note.trim().slice(0, 300) || null } as GoalEntry);
        toast({ tone: "success", title: `Added ${n}${goal.unit ? ` ${goal.unit}` : ""}` });
        onDone();
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <TextField label={`Amount${goal.unit ? ` (${goal.unit})` : ""}`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} error={error} />
        <TextField label="Date" type="date" value={day} max={today} onChange={(e) => setDay(e.target.value)} />
      </div>
      <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
      <Button type="submit" icon={Check}>
        Add
      </Button>
    </form>
  );
}

function GoalEditor({ goal, onDone }: { goal: Goal | null; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({
    title: goal?.title ?? "",
    kind: goal?.kind ?? ("number" as Goal["kind"]),
    target: goal?.target ? String(goal.target) : "",
    unit: goal?.unit ?? "",
    deadline: goal?.deadline ?? "",
    milestones: goal?.milestones.map((m) => m.title).join("\n") ?? "",
  });
  const [error, setError] = useState<string>();
  const save = () => {
    if (!f.title.trim()) return setError("Name the goal.");
    const target = Number(f.target.replace(/,/g, ""));
    if (f.kind === "number" && !(target > 0 && target < 1e9)) return setError("Set a target above 0.");
    const titles = f.milestones.split("\n").map((t) => t.trim()).filter(Boolean).slice(0, 50);
    if (f.kind === "milestones" && !titles.length) return setError("Add at least one milestone (one per line).");
    const old = goal?.milestones ?? [];
    const milestones: Milestone[] = titles.map((t, i) => old.find((m) => m.title === t) ?? { id: `m${Date.now().toString(36)}${i}`, title: t.slice(0, 200), done: false });
    store.goals.put({ ...(goal ?? {}), title: f.title.trim().slice(0, 200), kind: f.kind, target: f.kind === "number" ? target : null, unit: f.kind === "number" ? f.unit.trim().slice(0, 40) || null : null, deadline: f.deadline || null, milestones, archived: goal?.archived ?? false } as Goal);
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
      <TextField label="Goal" placeholder="e.g. Read 12 books this year" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={200} />
      <SegmentedControl
        label="Kind"
        value={f.kind}
        onChange={(kind) => setF({ ...f, kind })}
        options={[
          { value: "number", label: "Reach a number" },
          { value: "milestones", label: "Milestones" },
        ]}
      />
      {f.kind === "number" ? (
        <div className="grid grid-cols-2 gap-3">
          <TextField label="Target" inputMode="decimal" value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} />
          <TextField label="Unit (optional)" placeholder="books, miles, $" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} maxLength={40} />
        </div>
      ) : (
        <label className="block text-[13px] font-semibold">
          Milestones (one per line)
          <textarea className="mt-1.5 block min-h-[120px] w-full rounded-[14px] border border-line bg-surface px-3.5 py-2.5 text-[15px] font-normal" value={f.milestones} onChange={(e) => setF({ ...f, milestones: e.target.value })} />
        </label>
      )}
      <TextField label="Deadline (optional)" type="date" value={f.deadline} onChange={(e) => setF({ ...f, deadline: e.target.value })} />
      {goal?.kind === "number" && f.kind === "milestones" && <p className="text-[12.5px] text-muted">Progress you added as numbers is kept, but not shown for a milestone goal.</p>}
      {error && (
        <p role="alert" className="text-[13.5px] text-accent-red">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" icon={Check}>
          Save
        </Button>
        {goal && (
          <>
            <Button type="button" variant="secondary" icon={Archive} onClick={() => (store.goals.patch(goal.id, { archived: true }), onDone())}>
              Archive
            </Button>
            <Button
              type="button"
              variant="danger"
              icon={Trash2}
              onClick={() => {
                store.goals.remove(goal.id);
                store.goalEntries.batch(() => store.goalEntries.list().filter((e) => e.goalId === goal.id).forEach((e) => store.goalEntries.remove(e.id)));
                store.tasks.batch(() => store.tasks.list().filter((t) => t.goalId === goal.id).forEach((t) => store.tasks.patch(t.id, { goalId: null })));
                toast({ tone: "info", title: "Goal deleted" });
                onDone();
              }}
            >
              Delete
            </Button>
          </>
        )}
      </div>
    </form>
  );
}

