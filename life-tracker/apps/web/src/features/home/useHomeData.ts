import { useCallback, useMemo } from "react";
import { usePrefs } from "../../lib/prefs";
import { store } from "../../lib/store/schema";
import { useCollection } from "../../lib/store/StoreProvider";
import { localDate } from "../academics/grades";
import { useAcademics } from "../academics/useAcademics";
import { occurrences } from "../calendar/recurrence";
import { mergeDays, summarize, thisWeek } from "../health/stats";
import type { HealthDay } from "../health/types";
import { feed, groupStories } from "../news/newsLogic";
import { useNews, useWeather } from "../news/useNews";
import { describeCode } from "../news/weather";
import { useSchedule } from "../schedule/useSchedule";
import { demoData, liveData, type HomeData } from "./homeData";

function stepsFor(rows: HealthDay[], now: Date) {
  const merged = mergeDays(rows);
  return { today: merged.get(localDate(now))?.steps ?? null, week: summarize(thisWeek(merged, now), "steps").total, hasData: merged.size > 0 };
}

/**
 * Everything Home, the briefing and notifications show, from the user's data.
 * `at(date)` builds it for any moment (e.g. tomorrow's 7 AM briefing).
 */
export function useHomeData({ refreshNews = false }: { refreshNews?: boolean } = {}) {
  const { prefs } = usePrefs();
  const academics = useAcademics();
  const schedule = useSchedule();
  const assignments = useCollection(store.assignments);
  const emails = useCollection(store.emails);
  const healthRows = useCollection(store.health);
  const calEvents = useCollection(store.events);
  const taskRows = useCollection(store.tasks);
  const habitRows = useCollection(store.habits);
  const newsFeed = useNews({ autoRefresh: refreshNews });
  const wx = useWeather();

  const weather = useMemo(() => {
    if (!wx.place || !wx.weather) return undefined;
    const today = wx.weather.days[0];
    return { place: wx.place.label.split(",")[0], temp: wx.weather.current.temp, label: describeCode(wx.weather.current.code).label, hi: today?.hi ?? null, lo: today?.lo ?? null, alerts: (wx.alerts ?? []).map((a) => ({ id: a.id, event: a.event, area: a.area, isWarning: a.isWarning, ends: a.ends })) };
  }, [wx.place, wx.weather, wx.alerts]);

  const at = useCallback(
    (now: Date): HomeData => {
      if (prefs.demo) return demoData(now);
      const from = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const to = new Date(from.getTime() + 8 * 86_400_000);
      const events = calEvents.flatMap((e) => occurrences(e, from, to)).map((o) => ({ id: o.key, title: o.event.title, startsAt: o.start, location: o.event.location ?? undefined })).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
      const today = localDate(now);
      const dueToday = taskRows.filter((t) => t.dueOn === today);
      const tasks = { done: dueToday.filter((t) => t.doneAt).length, total: dueToday.length, today: dueToday.filter((t) => !t.doneAt).map((t) => t.title), overdue: taskRows.filter((t) => !t.doneAt && t.dueOn && t.dueOn < today).map((t) => t.title) };
      const news = feed(groupStories(newsFeed.articles, now), { category: "top", hidden: prefs.news.hidden, muted: prefs.news.muted })
        .slice(0, 8)
        .map((s) => ({ id: s.lead.id, headline: s.lead.title, source: s.sources.length > 1 ? `${s.lead.sourceName} +${s.sources.length - 1}` : s.lead.sourceName, at: new Date(s.lead.publishedAt), breaking: s.breaking }));
      return liveData(
        {
          summaries: academics.summaries,
          items: academics.items,
          gpa: academics.gpa.unweighted,
          average: academics.average,
          schedule: { forDay: schedule.forDay, labelFor: schedule.labelFor, isSetUp: schedule.isSetUp },
          assignments,
          courseNames: new Map(academics.allCourses.map((c) => [c.id, c.name])),
          emails,
          steps: stepsFor(healthRows, now),
          news,
          events,
          tasks,
          hasProductivity: taskRows.length > 0 || habitRows.length > 0,
          weather,
        },
        now,
      );
    },
    [prefs.demo, prefs.news.hidden, prefs.news.muted, academics, schedule, assignments, emails, healthRows, calEvents, taskRows, habitRows, newsFeed.articles, weather],
  );
  return { at, news: newsFeed, weather: wx, schedule, academics };
}
