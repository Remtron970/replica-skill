import { Bell, BellRing, Send, Smartphone } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { Badge, Button, SectionCard, Select, Switch, TextField, useToast } from "../../components/ui";
import { useAuth } from "../../lib/auth";
import { usePrefs } from "../../lib/prefs";
import type { NotifySettings } from "../../lib/sync";
import { disablePush, enablePush, pushState, sendTestPush, type PushState } from "./push";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function NotificationSettings() {
  const { prefs, update } = usePrefs();
  const s = prefs.notify;
  const set = (patch: Partial<NotifySettings>) => update({ notify: { ...s, ...patch } });
  const location = useLocation();
  useEffect(() => {
    if (location.hash === "#notifications") document.getElementById("notifications")?.scrollIntoView({ block: "start" });
  }, [location.hash]);
  return (
    <SectionCard title="Notifications" subtitle="Briefings, reminders and alerts" icon={Bell} accent="bg-brand-soft text-brand-ink">
      <div id="notifications" className="scroll-mt-24 space-y-5 text-[14px]">
        <PhoneNotifications />

        <Group title="Briefings">
          <Row>
            <Switch checked={s.briefing.enabled} onChange={(enabled) => set({ briefing: { ...s.briefing, enabled } })} label="Morning briefing" />
            <TimeField label="Briefing time" value={s.briefing.time} onChange={(time) => set({ briefing: { ...s.briefing, time } })} disabled={!s.briefing.enabled} />
          </Row>
          <Row>
            <Switch checked={s.weekly.enabled} onChange={(enabled) => set({ weekly: { ...s.weekly, enabled } })} label="Weekly recap" />
            <div className="flex gap-2">
              <Select label="Recap day" value={String(s.weekly.day)} disabled={!s.weekly.enabled} onChange={(e) => set({ weekly: { ...s.weekly, day: Number(e.target.value) } })}>
                {DAYS.map((d, i) => (
                  <option key={d} value={i}>
                    {d}
                  </option>
                ))}
              </Select>
              <TimeField label="Recap time" value={s.weekly.time} onChange={(time) => set({ weekly: { ...s.weekly, time } })} disabled={!s.weekly.enabled} />
            </div>
          </Row>
        </Group>

        <Group title="Reminders">
          <Row>
            <Switch checked={s.deadlines.enabled} onChange={(enabled) => set({ deadlines: { ...s.deadlines, enabled } })} label="Assignment deadlines" description="Plus any reminder set on an assignment." />
            <Select label="Remind me" value={String(s.deadlines.leadHours)} disabled={!s.deadlines.enabled} onChange={(e) => set({ deadlines: { ...s.deadlines, leadHours: Number(e.target.value) } })}>
              {[2, 6, 12, 24, 48].map((h) => (
                <option key={h} value={h}>
                  {h === 24 ? "1 day before" : h === 48 ? "2 days before" : `${h} hours before`}
                </option>
              ))}
            </Select>
          </Row>
          <Row>
            <Switch checked={s.classes.enabled} onChange={(enabled) => set({ classes: { ...s.classes, enabled } })} label="Next class" />
            <Select label="Before class" value={String(s.classes.leadMinutes)} disabled={!s.classes.enabled} onChange={(e) => set({ classes: { ...s.classes, leadMinutes: Number(e.target.value) } })}>
              {[2, 5, 10, 15].map((m) => (
                <option key={m} value={m}>
                  {m} minutes before
                </option>
              ))}
            </Select>
          </Row>
          <Switch checked={s.events} onChange={(events) => set({ events })} label="Calendar event reminders" description="When an event has a reminder set." />
        </Group>

        <Group title="Alerts">
          <Switch checked={s.email} onChange={(email) => set({ email })} label="Important email" />
          <Switch checked={s.news} onChange={(news) => set({ news })} label="Breaking news" description="At most one every 3 hours." />
          <Switch checked={s.weather} onChange={(weather) => set({ weather })} label="Weather warnings" description="From the National Weather Service for your city." />
          <p className="text-[12.5px] text-muted">These come from what Life Tracker checks while it's open (email, news, weather), so they appear then, not while the app is closed.</p>
        </Group>

        <Group title="Quiet hours & limits">
          <Row>
            <Switch checked={s.quiet.enabled} onChange={(enabled) => set({ quiet: { ...s.quiet, enabled } })} label="Quiet hours" description="Notifications go quietly to the list instead." />
            <div className="flex gap-2">
              <TimeField label="From" value={s.quiet.start} onChange={(start) => set({ quiet: { ...s.quiet, start } })} disabled={!s.quiet.enabled} />
              <TimeField label="Until" value={s.quiet.end} onChange={(end) => set({ quiet: { ...s.quiet, end } })} disabled={!s.quiet.enabled} />
            </div>
          </Row>
          <Switch checked={s.urgentWeatherInQuiet} onChange={(urgentWeatherInQuiet) => set({ urgentWeatherInQuiet })} label="Weather warnings during quiet hours" />
          <Select label="At most" value={String(s.maxPerHour)} onChange={(e) => set({ maxPerHour: Number(e.target.value) })} hint="Extra notifications still appear in the list.">
            {[2, 4, 6, 10, 20].map((n) => (
              <option key={n} value={n}>
                {n} notifications an hour
              </option>
            ))}
          </Select>
        </Group>
      </div>
    </SectionCard>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-3 border-t border-line pt-4">
      <legend className="mb-1 text-[13px] font-semibold tracking-wider text-muted uppercase">{title}</legend>
      {children}
    </fieldset>
  );
}
function Row({ children }: { children: React.ReactNode }) {
  return <div className="grid items-end gap-3 sm:grid-cols-2">{children}</div>;
}
function TimeField({ label, value, onChange, disabled }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return <TextField label={label} type="time" value={value} disabled={disabled} onChange={(e) => /^\d{2}:\d{2}$/.test(e.target.value) && onChange(e.target.value)} />;
}

function PhoneNotifications() {
  const { user } = useAuth();
  const toast = useToast();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => void pushState().then(setState), []);
  useEffect(refresh, [refresh, user]);
  if (!state) return null;

  const turnOn = async () => {
    setBusy(true);
    const r = await enablePush();
    setBusy(false);
    toast(r.ok ? { tone: "success", title: "Phone notifications are on for this device" } : { tone: "error", title: "Couldn't turn on notifications", body: r.error });
    refresh();
  };

  return (
    <div className="rounded-2xl bg-surface-2/70 p-3.5">
      <p className="mb-1 flex flex-wrap items-center gap-2 font-semibold">
        <Smartphone size={16} aria-hidden /> Phone notifications on this device
        {state.status === "on" && <Badge tone="success">On</Badge>}
        {state.status === "off" && <Badge>Off</Badge>}
        {state.status === "blocked" && <Badge tone="danger">Blocked</Badge>}
      </p>
      {state.status === "unavailable" && <p className="text-muted">{state.reason}</p>}
      {state.status === "needs-install" && (
        <p className="text-muted">On iPhone, notifications work only from the installed app: open Life Tracker in Safari → Share → Add to Home Screen, then open it from your Home Screen and come back here (iOS 16.4 or later).</p>
      )}
      {state.status === "blocked" && <p className="text-muted">Notifications are blocked for Life Tracker. Turn them on in your device's Settings → Notifications → Life Tracker, then come back.</p>}
      {(state.status === "off" || state.status === "on") && (
        <>
          <p className="mb-2.5 text-muted">Your briefing, deadline, class and event reminders arrive even when Life Tracker is closed. Quiet hours and the hourly limit apply.</p>
          {!user ? (
            <p className="text-muted">Sign in first (Account), so the reminders can be sent to you.</p>
          ) : state.status === "off" ? (
            <Button size="sm" icon={BellRing} loading={busy} onClick={() => void turnOn()}>
              Turn on for this device
            </Button>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" icon={Send} onClick={() => void sendTestPush().then((msg) => toast({ tone: "info", title: msg }))}>
                Send a test
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void disablePush().then(refresh)}>
                Turn off for this device
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
