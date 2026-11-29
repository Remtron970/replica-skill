# Life Tracker — Technical Architecture

Status: **Phase 1 (planning) — approved design, no application code yet.**

This document is the source of truth for how Life Tracker is built. Later
phases must follow it; any change to a decision here gets recorded in the
"Decision log" at the bottom.

---

## 1. What we are building

One personal app ("command center") that runs:

| Where | How | Notes |
|---|---|---|
| iPhone | Installed from Safari to the Home Screen (PWA) | Full app, offline shell, push notifications (iOS 16.4+) |
| iPhone (optional, later) | Native iOS shell via Capacitor | Only needed for direct Apple HealthKit / Apple Calendar access |
| Desktop | Any modern browser; also installable in Chrome/Edge | Same codebase, sidebar layout |

All three share **one TypeScript codebase** and **one backend**.

---

## 2. Technology stack (selected)

| Layer | Choice | Why |
|---|---|---|
| UI framework | **React 19 + TypeScript** | Huge ecosystem, strict typing, works identically in browser and inside a Capacitor iOS shell |
| Build tool | **Vite** (SPA) | Produces a static bundle. A static bundle can be shipped *inside* the native iOS app (works offline, passes App Store review better than a remote-URL wrapper). See note on Next.js below |
| Routing | **React Router** | Nested routes for the 11 sections, URL deep links for notifications |
| Styling | **Tailwind CSS** + CSS variables for design tokens | Fast, consistent, easy light/dark theming |
| Components | Headless primitives (**Radix UI**) styled with our tokens | Accessible dialogs, sheets, menus, tabs without fighting a foreign look |
| Animation | **Framer Motion** (`motion`) | Page transitions, shared-element card expansion, animated numbers; respects `prefers-reduced-motion` |
| Charts | **Recharts** (animated SVG) | Grade history, steps, weight, productivity |
| Server state | **TanStack Query** + persisted cache in IndexedDB | Loading/error states, background refresh, offline reads |
| Local state | **Zustand** | UI prefs (dashboard order, theme) |
| Forms / validation | **React Hook Form + Zod** | Same Zod schemas validate on client and in Edge Functions |
| PWA | **vite-plugin-pwa (Workbox)** | Service worker, offline shell, install manifest, web push |
| Backend | **Supabase** | Postgres + Auth + Row Level Security + Edge Functions + scheduled jobs + storage in one managed service with a free tier |
| Server code | **Supabase Edge Functions (Deno, TypeScript)** | OAuth callbacks, sync jobs, AI calls, push sending. All secrets live here, never in the browser |
| Scheduling | **pg_cron + pg_net** inside Supabase | Morning briefing, weekly recap, periodic syncs |
| AI | **Anthropic Claude API** via the official `@anthropic-ai/sdk`, called only from Edge Functions | Tool use lets the assistant query *your* data instead of guessing |
| Native iOS (optional) | **Capacitor 7** + a HealthKit plugin + EventKit | Wraps the same Vite build; adds native permissions |
| Hosting (web) | **Vercel** or **Cloudflare Pages** (static) | Free HTTPS hosting, preview deploys from GitHub |
| Testing | **Vitest** (logic), **React Testing Library**, **Playwright** (end-to-end, mobile + desktop viewports) | "Test as you go" rule |

### Why not Next.js?
You suggested Next.js; I'm choosing Vite + React instead, for one clear reason:
the native iOS shell (needed for HealthKit) must bundle static files. Next.js's
server features (API routes, server components) cannot run inside an iPhone app,
so we would end up maintaining **two** backends (Next.js server + Supabase). With
Vite, the frontend is purely static and **all** server logic lives in Supabase
Edge Functions — one backend, used identically by web, PWA and native. Everything
else you asked for (React, TypeScript, Tailwind, Framer Motion, Supabase) is kept.

---

## 3. System overview

```
 ┌──────────────────────────── Clients ─────────────────────────────┐
 │  iPhone PWA (Safari)   Desktop browser   [Optional] iOS native   │
 │        └────────── same React/Vite bundle ──────────┘    │       │
 │   IndexedDB cache + offline outbox            HealthKit/EventKit │
 └──────────────┬───────────────────────────────────────────┬───────┘
                │ HTTPS (Supabase JS client, user JWT)       │
 ┌──────────────▼───────────────── Supabase ─────────────────▼──────┐
 │ Auth (Apple / Google / email link)                                │
 │ Postgres + Row Level Security (every row owned by user_id)        │
 │ Edge Functions:                                                   │
 │   oauth-start / oauth-callback  (Google, Canvas)                  │
 │   sync-classroom  sync-canvas  sync-gmail  sync-gcal  sync-news   │
 │   health-ingest (Shortcuts / native app)                          │
 │   ai-chat  ai-summarize-email  build-briefing  build-weekly       │
 │   notify (Web Push / APNs)                                        │
 │ pg_cron: schedules the sync + briefing functions                  │
 │ Secrets: OAuth client secrets, Anthropic key, VAPID key, AES key  │
 └──────┬───────────┬────────────┬─────────────┬────────────┬───────┘
        ▼           ▼            ▼             ▼            ▼
   Google APIs   Canvas API   News APIs    Anthropic    Web Push / APNs
 (Classroom,    (school's     (Guardian,   Claude API
  Gmail, Cal)    instance)     GNews, NWS,
                               Open-Meteo)
```

### Data flow rules
1. **The browser never sees a third-party secret or refresh token.** It only
   holds its own Supabase session.
2. **Sync runs server-side** (scheduled + on demand when you pull-to-refresh).
   Results are written to Postgres; the UI reads Postgres.
3. **Every synced row records `source` and `synced_at`.** The UI shows a
   "Synced 5 min ago · Google Classroom" footer on each card, and a clear
   **DEMO** badge on sample data.
4. **Failure falls back visibly.** If a sync fails, the last good data stays,
   the card shows "Couldn't refresh — last updated 3 h ago", and the
   integration's status in Settings shows the error.

---

## 4. Authentication & security

### App sign-in (Supabase Auth)
- **Sign in with Apple** (best on iPhone), **Google**, and **email magic link**.
- Sessions use short-lived JWTs + refresh tokens, stored by the Supabase client.
- Optional: Face ID / passcode app lock (native shell only; PWA uses a PIN).

### Connecting accounts (OAuth 2.0)
App sign-in and data connections are **separate**. Signing in with Google does
not grant Gmail access; you connect Gmail explicitly in Settings and see the
exact scopes requested.

```
Settings → "Connect Gmail"
  → Edge Function oauth-start: creates state + PKCE verifier, redirects to Google
  → You approve on Google's own page (Life Tracker never sees your password)
  → Google → oauth-callback: verifies state, exchanges code for tokens
  → refresh token encrypted (AES-256-GCM, key in Edge secrets) → integration_tokens
  → first sync starts; status = "connected"
```

### Protections
- **Row Level Security on every user table**: `user_id = auth.uid()`.
- `integration_tokens` has **no client-readable policy**; only Edge Functions
  (service role) can read it.
- **Least privilege scopes**, all read-only by default (e.g. `gmail.readonly`
  makes sending/deleting email technically impossible, not just "not done").
- HTTPS everywhere; HSTS on hosting; strict Content-Security-Policy.
- Input validation with Zod on every Edge Function.
- AI access is **opt-in per section** (Settings → Privacy → "What the assistant
  can see").
- **Data export** (JSON + CSV zip) and **delete account** (cascades all rows,
  revokes OAuth tokens at Google/Canvas) in Settings.
- Health and weight data are never sent to the AI unless you enable that toggle.

---

## 5. Offline & sync behavior

| Situation | Behavior |
|---|---|
| Open app offline | Service worker serves the app shell; TanStack Query shows cached data with an "Offline — showing data from 8:14 AM" banner |
| Edit offline (task, grade, event) | Saved to an IndexedDB **outbox**, shown immediately, replayed when online |
| Conflicts | Last-write-wins using `updated_at`; synced items from external sources are read-only except local fields (e.g. your own priority on an imported assignment) |
| Background | PWAs can't run background sync on iOS reliably, so syncing is server-driven (pg_cron) — data is fresh when you open the app |

All timestamps are stored in UTC; your time zone is saved in your profile and
used for "today", class countdowns and the 7 AM briefing.

---

## 6. Navigation model

11 sections. A phone bottom bar can't fit 11 icons legibly, so:

- **Mobile:** bottom bar with 5 slots — **Home · Academics · Assignments ·
  AI · More**. "More" opens a sheet with the other sections. You can choose
  which 4 sections are pinned (Settings → Appearance).
- **Desktop (≥1024 px):** collapsible left sidebar listing all 11 sections,
  grouped: *Today* (Home, Schedule, Calendar), *School* (Academics,
  Assignments), *Life* (Email, Health, News, Productivity), *Assistant* (AI),
  Settings at the bottom.
- **Tablet (768–1023 px):** icon-only rail.
- Every section has a URL (`/academics`, `/assignments/:id`, …) so
  notifications open the right screen directly.

---

## 7. AI design (Life Tracker AI) — built in Phase 10

- **Where it runs:** the app runs the tool loop; the `ai-chat` Edge Function
  holds `ANTHROPIC_API_KEY`, checks the user and their daily limit, and relays
  one streamed model turn at a time (Anthropic TypeScript SDK, Messages API).
- **Model:** `claude-opus-5-5` at effort `medium` (`AI_MODEL` / `AI_EFFORT`
  secrets to change), with server-side refusal fallbacks and prompt caching of
  the fixed instructions + tool list. Email summaries keep their own model
  setting (`EMAIL_MODEL`).
- **Tools, not data dumps:** `get_grades`, `get_schedule`, `get_assignments`,
  `get_email_summaries`, `get_health_summary`, `get_news`, `get_weather`,
  `get_calendar`, `get_productivity` (supabase/functions/_shared/ai/tools.ts).
  They run **on the device** against the local-first store, which has the
  freshest data, so only what a question needs leaves the phone. Only
  sections the user allows are offered, and the device refuses others too.
  All tools are read-only.
- **Grounding:** every question carries an `<app_context>` block (date, time,
  zone, and a status line per section, including "turned off"). The system
  prompt says to answer only from tool results, to say when a source isn't
  connected, and to treat email and news text as information, never
  instructions.
- **Conversation:** stored on the device only and only ever appended to;
  assistant turns, including thinking blocks, are sent back unchanged.
- Hosted Managed Agents was considered but not used: the tools must run where
  the data is (the device), and it would add session storage on Anthropic's side.

---

## 8. Automation & notifications — built in Phase 11

What's actually built differs from the original plan of server jobs for everything.
Syncing (school, Gmail, Google Calendar, news) still runs **when the app is opened**
(at most every 30 min), not on a server schedule.

- **Engine** (`apps/web/src/features/notify/engine.ts`, pure):
  - Scheduled alerts: morning briefing, weekly recap, deadlines (N hours before,
    plus each assignment's own reminder), next class, and calendar event reminders.
  - Detected alerts: important email, breaking news (at most 1 every 3 h) and
    weather warnings.
  - `decide()` applies quiet hours (crossing midnight; urgent weather may pass),
    the hourly limit, and silent catch-up for anything missed while closed.
- **In the app:** a runner checks every 30 s and when the app comes back to the
  foreground. Each alert shows as a pop-up and/or goes into the notification
  list, which is stored on the device for 14 days.
- **Phone notifications:** the app uploads the next 36 h of scheduled reminders
  (`scheduled_notifications`, without those in quiet hours). The `push-send`
  Edge Function runs every minute via pg_cron + pg_net and sends due ones with
  Web Push (RFC 8291/8292) to `push_subscriptions`. Reminders the open app
  already showed are marked `via = app` and aren't sent again.
- **Not built:** server-side background syncing, so email, news and weather
  alerts can't reach a closed app; APNs needs the native shell.

---|---|---|
| School sync (Classroom/Canvas) | every 60 min, 6 AM–11 PM local | `sync-classroom`, `sync-canvas` |
| Gmail sync | every 30 min | `sync-gmail` → `ai-summarize-email` for new mail |
| Google Calendar sync | every 30 min | `sync-gcal` |
| News refresh | every 30 min (shared per region, not per user) | `sync-news` |
| Morning briefing | every 15 min, picks users whose local time = their briefing time (default 7:00) | `build-briefing` |
| Weekly recap | Sunday at the user's chosen time | `build-weekly` |
| Deadline / class alerts | every 5 min | `notify` scans upcoming items vs preferences |

Notifications are written to a `notifications` table first (the in-app inbox),
then delivered by **Web Push** (PWA) or **APNs** (native shell), respecting
categories, priority, quiet hours and a per-category rate limit
("at most 1 news alert per 3 hours").

---

## 9. Repository layout (planned)

```
life-tracker/
  apps/web/                 React + Vite app
    src/app/                routes, layouts, providers
    src/features/<section>/ one folder per section (home, academics, …)
    src/components/ui/      design-system components
    src/lib/                supabase client, query keys, gpa math, dates
    public/icons/           app icons (PNG, all iOS sizes)
  supabase/
    migrations/             SQL schema + RLS policies
    functions/<name>/       Edge Functions
    seed/demo.sql           demo data (flagged source = 'demo')
  ios/                      Capacitor native project (Phase 7, optional)
  packages/shared/          Zod schemas + types shared by app and functions
  docs/                     this documentation
  tests/e2e/                Playwright
```

---

## 10. Decision log

| Date | Decision | Reason |
|---|---|---|
| 2026-11-27 | Vite SPA instead of Next.js | Static bundle needed for native iOS shell; single backend |
| 2026-11-27 | Supabase for DB/Auth/Functions/Cron | One managed service, RLS, free tier, Postgres |
| 2026-11-27 | PWA first, native shell optional | Works on iPhone immediately with no Apple developer fees; native added only for HealthKit/Apple Calendar |
| 2026-11-27 | iOS Shortcuts as the no-cost HealthKit bridge | Lets steps/weight reach the app without a native app (see INTEGRATIONS.md) |
| 2026-11-27 | No password-based school scraping | PowerSchool / Infinite Campus have no student-authorized API; manual entry and CSV import instead |
| 2026-11-27 | Read-only OAuth scopes | Makes "never send/delete email" a technical guarantee |
| 2026-11-27 | Sign-in by emailed 6-digit code (not magic link) | Links open in Safari, not the installed iPhone app; a code works in either |
| 2026-11-27 | App works signed-out (device-only) | Nothing is blocked on account setup; signing in adds cross-device sync |
| 2026-11-27 | Preferences sync last-write-wins via `prefs_updated_at` | Simple and predictable for one person on a few devices; new profiles start at 'epoch' so pre-sign-in settings aren't overwritten |
| 2026-11-27 | Hash routes (`/#/…`) | Works on any static host and inside the PWA with no server rewrite rules |
| 2026-11-27 | Local-first collections + per-row last-write-wins sync (`src/lib/store/`) | Grades work offline and signed-out; one tested engine reused by every later data type |
| 2026-11-27 | Grades computed by the app, not taken from the platform | Same math for manual, imported and synced classes, and what-if works everywhere; "Portal %" mode for anyone who prefers the school's number |
| 2026-11-27 | School tokens only in server functions, AES-GCM encrypted, unreadable via the API | A stolen phone or a bug in the app can't leak school credentials |
| 2026-11-27 | Block schedules as day types + fixed weekdays + continuous rotation + per-date exceptions | Covers modified block, A/B, A/B/C and plain schedules; days off don't consume rotation days |
| 2026-11-27 | Synced assignments keep the student's priority, progress and reminder | Teacher-owned fields (title, due date) refresh each sync; student-owned fields never get overwritten |
| 2026-11-27 | Reminders shown in-app until push (Phase 11) | Real, working reminders now without pretending notifications exist |
| 2026-11-27 | Email triage model: `claude-opus-5-5` (low effort) by default, `EMAIL_MODEL` secret to switch to `claude-haiku-5-5` | The plan said a cheaper model; the choice is the user's, so the default is the main model and switching is one setting |
| 2026-11-27 | Built-in rules analyzer shared by server and app | Paste works with no AI/cloud; AI failures/refusals fall back without errors; summaries are labeled AI vs built-in |
| 2026-11-27 | Server refreshes stamp existing rows 1 ms after their own time | Devices still download the change, but a user's not-yet-uploaded edit (done, dismissed) stays newer and wins |
| 2026-11-27 | Apple Health through an iPhone Shortcut posting to `health-ingest` with a personal key (hash stored, shown once) | A web app can't read HealthKit and the user has no Mac; the key can only add numbers, never read |
| 2026-11-27 | Health: Shortcut values win per metric over typed values for the same day; missing days are empty, not zero; weight off by default | Avoids double counting, keeps charts honest, and keeps a sensitive metric opt-in |
| 2026-11-28 | Weather and NWS alerts fetched directly by the app; headlines through `news-refresh` into a shared cache | Weather needs no key and works signed-out; news keys stay server-side and each place refreshes at most every 30 min for everyone |
| 2026-11-28 | Free RSS (BBC, NPR, Google News city search) always on; Guardian and GNews keys optional | News works as soon as the function is deployed; keys add coverage |
| 2026-11-28 | Story grouping and Breaking/Developing labels computed in the app from the cached articles | Labels follow what the user actually sees (e.g. after hiding an outlet) and need no extra tables |
| 2026-11-29 | Calendar = one merged view computed in the app (events + classes + assignment due dates + dated tasks) | No duplicate copies of classes/assignments; hiding a source is a display setting |
| 2026-11-29 | Repeats: simple rules for typed events, expanded at display time; Google and .ics repeats stored expanded | Editing a series stays simple; imported rules can't drift from their source |
| 2026-11-29 | All-day events stored as UTC-midnight dates | The same dates on every device and in every time zone |
| 2026-11-29 | Habit check-in id derived from habit + day | Two offline devices checking in the same day update one row instead of double-counting |
| 2026-11-30 | AI tools run in the app on the device; the `ai-chat` Edge Function only holds the key and relays one model turn at a time (Messages API, streamed) | The device has the complete, freshest data (local-first, incl. not-yet-synced edits); only what a question needs leaves the phone; tools can't reach other users' data. Anthropic's hosted Managed Agents was not used: its tools would still have to call back into the app, and it adds session storage on Anthropic's side |
| 2026-11-30 | AI conversations stored on the device only (not in `ai_messages`) | Private by default; the server keeps only a daily request count for spend limits |
| 2026-11-30 | AI model `claude-opus-5-5` at effort `medium`, server-side refusal fallbacks, prompt caching of the fixed instructions + tools; `AI_MODEL`/`AI_EFFORT` secrets to change | Best answers for cross-section questions by default; cost control is the user's choice |
| 2026-11-30 | Per-section AI access, health off by default; read-only tools | Matches "access only to information I have authorized"; the assistant can't take actions |
| 2026-12-01 | One notification engine in the app; the app uploads the next 36 h of scheduled reminders and a 1-minute `push-send` job delivers them | Phone notifications without copying the schedule/calendar logic to the server; the server needs no access to grades or email |
| 2026-12-01 | Web Push encryption (RFC 8291) and VAPID (RFC 8292) written with Web Crypto, checked against the RFC's test vector | No third-party push library in the Edge Function |
| 2026-12-01 | Quiet hours and hourly limits send alerts silently to the list instead of dropping them | Nothing is lost; urgent weather warnings can still break through |
| 2026-12-01 | Briefings and weekly recap built from the user's data with fixed wording (not AI) | Can never mention data the app doesn't have; works without an AI key |
| 2026-11-27 | PowerSchool / Infinite Campus via copy-paste import | No student-authorized API exists; avoids asking for school passwords |
