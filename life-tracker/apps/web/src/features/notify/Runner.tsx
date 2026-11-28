import { useEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useToast } from "../../components/ui";
import { usePrefs } from "../../lib/prefs";
import { store } from "../../lib/store/schema";
import { useCollection } from "../../lib/store/StoreProvider";
import { weeklyRecap } from "../briefing/weekly";
import { buildBriefing, dueDate } from "../home/homeData";
import { useHomeData } from "../home/useHomeData";
import { feed, groupStories } from "../news/newsLogic";
import { center } from "./center";
import { decide, detectedAlerts, scheduledAlerts, type Alert, type EngineInput } from "./engine";
import { afterLocalAlert, uploadSchedule } from "./push";
import { useAuth } from "../../lib/auth";

const CATCH_UP_MS = 6 * 3600_000;

/** Builds the engine's input from the user's data. */
export function useEngineInput(): EngineInput {
  const { prefs } = usePrefs();
  const home = useHomeData();
  const assignments = useCollection(store.assignments);
  const courses = useCollection(store.courses);
  const events = useCollection(store.events);
  const emails = useCollection(store.emails);
  const items = useCollection(store.items);
  const health = useCollection(store.health);
  const tasks = useCollection(store.tasks);
  const habits = useCollection(store.habits);
  const habitLogs = useCollection(store.habitLogs);
  return useMemo(() => {
    const courseName = (id: string | null) => (id ? (courses.find((c) => c.id === id)?.name ?? null) : null);
    const now = new Date();
    return {
      assignments: assignments.map((a) => ({ id: a.id, title: a.title, course: courseName(a.courseId), due: dueDate(a), done: a.status === "done" || a.submitted, reminderMinutes: a.reminderMinutes })),
      events,
      classes: home.schedule.isSetUp ? home.schedule.forDay : undefined,
      emails: emails.filter((e) => !e.dismissed).map((e) => ({ id: e.id, from: e.fromName || e.fromEmail, subject: e.subject, summary: e.summary, receivedAt: e.receivedAt, important: e.category === "important" })),
      news: feed(groupStories(home.news.articles, now), { category: "top", hidden: prefs.news.hidden, muted: prefs.news.muted }).map((s) => ({ id: s.lead.id, headline: s.lead.title, source: s.lead.sourceName, at: new Date(s.lead.publishedAt), breaking: s.breaking })),
      weatherAlerts: (home.weather.alerts ?? []).map((a) => ({ id: a.id, event: a.event, area: a.area, isWarning: a.isWarning, ends: a.ends })),
      briefingText: (at: Date) => (prefs.demo ? "Your daily briefing is ready." : buildBriefing(home.at(at), at).summary),
      weeklyText: (at: Date) => weeklyRecap({ assignments, items, courseName: (id) => courseName(id), emails, health, tasks, habits, habitLogs }, at).summary,
    };
  }, [assignments, courses, events, emails, items, health, tasks, habits, habitLogs, home, prefs.demo, prefs.news.hidden, prefs.news.muted]);
}

/** Checks for due alerts while the app is open (every 30 s and when it comes back to the foreground). */
export function NotificationRunner() {
  const { prefs } = usePrefs();
  const toast = useToast();
  const navigate = useNavigate();
  const input = useEngineInput();
  const latest = useRef({ input, settings: prefs.notify });
  latest.current = { input, settings: prefs.notify };

  useEffect(() => {
    const show = async (a: Alert) => {
      if (document.visibilityState === "visible") {
        toast({ tone: "notification", title: a.title, body: a.body, duration: a.kind === "class" || a.kind === "news" ? 8000 : 0, action: { label: "Open", onClick: () => (center.markRead(a.key), navigate(a.to)) } });
      } else if ("Notification" in window && Notification.permission === "granted" && "serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        await reg?.showNotification(a.title, { body: a.body, tag: a.key, icon: "icons/icon-192.png", badge: "icons/icon-192.png", data: { url: `#${a.to}`, key: a.key } }).catch(() => undefined);
      }
    };
    const check = () => {
      const { input: inp, settings } = latest.current;
      const now = new Date();
      const last = center.lastCheck();
      if (last === null) {
        // First run: start from now; things that already happened aren't news.
        center.markSeen(detectedAlerts(inp, settings, new Set(), now).map((a) => a.key));
        center.setLastCheck(now.getTime());
        return;
      }
      const from = new Date(Math.max(last, now.getTime() - CATCH_UP_MS));
      const alerts = [...scheduledAlerts(inp, settings, from, now), ...detectedAlerts(inp, settings, center.seen(), now)];
      for (const a of alerts) {
        if (a.kind === "email" || a.kind === "news" || a.kind === "weather") center.markSeen([a.key]);
        const delivery = decide(a, settings, center.deliveries(), now);
        if (!center.add(a, delivery)) continue;
        if (delivery === "notify") void show(a);
        afterLocalAlert(a);
      }
      center.setLastCheck(now.getTime());
    };
    check();
    const id = window.setInterval(check, 30_000);
    const onVisible = () => document.visibilityState === "visible" && check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [toast, navigate]);

  // Keep the server's list of upcoming phone notifications current.
  const { user } = useAuth();
  useEffect(() => {
    if (!user) return;
    const upload = () => {
      const { input: inp, settings } = latest.current;
      const now = new Date();
      void uploadSchedule(scheduledAlerts(inp, settings, now, new Date(now.getTime() + 36 * 3600_000)), settings).catch(() => undefined);
    };
    const t = window.setTimeout(upload, 4000);
    const id = window.setInterval(upload, 30 * 60_000);
    return () => {
      window.clearTimeout(t);
      window.clearInterval(id);
    };
  }, [user, input, prefs.notify]);

  return null;
}
