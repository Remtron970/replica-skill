import { CalendarRange, Sparkles } from "lucide-react";
import { useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { PageHeader, SectionCard, SegmentedControl } from "../../components/ui";
import { usePrefs } from "../../lib/prefs";
import { store } from "../../lib/store/schema";
import { useCollection } from "../../lib/store/StoreProvider";
import { useNow } from "../../lib/time";
import { buildBriefing } from "../home/homeData";
import { useHomeData } from "../home/useHomeData";
import { BriefingView, Sections, Unavailable } from "./BriefingView";
import { weeklyRecap } from "./weekly";

const UNAVAILABLE_TO: Record<string, string> = { Grades: "/academics", Assignments: "/assignments", Email: "/email", Health: "/health", "Tasks & habits": "/productivity" };

export function BriefingPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const view = params.get("view") === "week" ? "week" : "today";
  const { prefs } = usePrefs();
  const now = useNow(60_000);
  const home = useHomeData();
  const assignments = useCollection(store.assignments);
  const items = useCollection(store.items);
  const courses = useCollection(store.courses);
  const emails = useCollection(store.emails);
  const health = useCollection(store.health);
  const tasks = useCollection(store.tasks);
  const habits = useCollection(store.habits);
  const habitLogs = useCollection(store.habitLogs);
  const b = useMemo(() => buildBriefing(home.at(now), now), [home, now]);
  const recap = useMemo(
    () => weeklyRecap({ assignments, items, courseName: (id) => courses.find((c) => c.id === id)?.name ?? null, emails, health, tasks, habits, habitLogs }, now),
    [assignments, items, courses, emails, health, tasks, habits, habitLogs, now],
  );
  const fmt = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });

  return (
    <>
      <PageHeader title="Briefing" subtitle={now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })} icon={Sparkles} accent="bg-brand-soft text-brand-ink" />
      <div className="mb-4">
        <SegmentedControl
          label="Briefing"
          value={view}
          onChange={(v) => navigate(v === "week" ? "/briefing?view=week" : "/briefing", { replace: true })}
          options={[
            { value: "today", label: "Today" },
            { value: "week", label: "This week" },
          ]}
        />
      </div>
      {view === "today" ? (
        <SectionCard title="Daily briefing" subtitle={prefs.notify.briefing.enabled ? `Also sent as a notification at ${prefs.notify.briefing.time}` : "Morning notification is off (Settings)"} icon={Sparkles} accent="bg-brand-soft text-brand-ink" demo={prefs.demo}>
          <BriefingView b={b} demo={prefs.demo} />
        </SectionCard>
      ) : (
        <SectionCard title="Weekly recap" subtitle={`${fmt(recap.from)} – ${fmt(recap.to)}`} icon={CalendarRange} accent="bg-accent-blue/10 text-accent-blue">
          <div className="space-y-5">
            <p className="text-[15px] leading-relaxed">{recap.summary}</p>
            <Sections sections={recap.sections} />
            <Unavailable items={recap.unavailable.map((label) => ({ label, to: UNAVAILABLE_TO[label] }))} what="recap" />
          </div>
        </SectionCard>
      )}
    </>
  );
}
