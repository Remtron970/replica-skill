# Progress Log

## Phase 1 — Planning & architecture (2026-11-27)
**Completed:** technology selection, architecture, auth/security plan,
integration feasibility review, database design, navigation model, design
system spec, 12-phase roadmap, external setup checklist.

**Files:** `README.md`, `PROGRESS.md`, `docs/ARCHITECTURE.md`,
`docs/INTEGRATIONS.md`, `docs/DATABASE.md`, `docs/DESIGN_SYSTEM.md`,
`docs/ROADMAP.md`, `docs/SETUP_CHECKLIST.md`.

**Works:** documentation only — no application code yet (by design).

**Open questions:**
1. Where should the code live long-term (dedicated `life-tracker` repo recommended)?
2. Which school platform(s) does your school use?
3. Personal Gmail or school Google account?
4. Fixed weekly schedule or rotating (A/B / block) days?
5. Will you have access to a Mac (for the optional native iOS app)?

**Next step:** Phase 2 — design system and main interface, on approval.

## Preview app (2026-11-27, requested before Phase 2)
**Built:** `apps/web` — Vite + React 19 + TypeScript + Tailwind 4 + Motion.
App shell (desktop sidebar, tablet rail, phone tab bar + "More" sheet), routes
for all 11 sections, Home (live date/clock/greeting, stat cards in honest
"Not connected" state, schedule and briefing placeholders), Settings (name,
light/dark/system theme, choose pinned phone tabs — saved on this device),
lightbulb app icon (SVG + PNG set), web manifest for Add to Home Screen.

**Verified:** type-check and production build pass; Playwright on iPhone 15
and 1440 px desktop: all routes render, 404 page works, cards/tabs/sidebar/More
navigate, settings persist across reload, no console errors, no horizontal
scroll on phone.

**Not yet:** backend, sign-in, real data, service worker/offline, push — per roadmap.

## Phase 2 — Design system & main interface (2026-11-27)
**Completed**
- Component library in `src/components/ui/`: Button, IconButton, Spinner, Card,
  IconChip, SectionCard (with source/sync footer + DEMO badge), Badge, Chip,
  TextField, Select, Switch, SegmentedControl, Dialog, Sheet (focus trap,
  Escape, drag-to-dismiss), Toast notifications, EmptyState, ErrorState,
  Skeleton/SkeletonCard, ListRow, ProgressBar, ProgressRing, AnimatedNumber,
  Countdown, SyncStatus, PageHeader/SectionTitle.
- Charts in `src/components/charts/`: TrendChart (line/area), BarSeries, Donut —
  themed by tokens, animated, with screen-reader summaries.
- Motion system (`src/lib/motion.ts`): shared springs, page transitions with
  exit animation, stagger; honors iPhone "Reduce Motion".
- Accessibility: contrast-safe token set (brand-ink / brand-strong), skip link,
  focus rings, labeled landmarks, focus-trapped overlays.
- PWA: service worker (offline app shell), generated manifest, update prompt,
  install helper (iPhone steps / Chrome-Edge install button), self-hosted Inter.
- Living design-system gallery (`/#/design`), linked from Settings.
- Home and section screens rebuilt on the new components.

**Verified**: `npm test` 78 unit tests pass (incl. WCAG contrast for every token
pair, both themes); `npm run smoke` 46 checks pass — all routes on iPhone + desktop,
axe-core WCAG 2.1 AA scan with zero serious/critical issues in light and dark,
navigation, settings persistence, dialog focus/Escape, toasts, service worker,
app opens and navigates with the network off.

**Known issues / notes**
- Main JS bundle is ~535 kB (173 kB gzipped); charts load separately. Will be
  revisited when real screens are added.
- "Ready to work offline" toast appears once on first visit.
- Lighthouse itself wasn't run; axe-core covers the accessibility checks and the
  smoke test covers installability/offline directly.
- Install on iPhone requires the app to be hosted over HTTPS (Phase 3 sets up hosting).

**Next step:** Phase 3 — Supabase project, sign-in, Home dashboard with real data model.

## Phase 3 — Home dashboard, sign-in & sync (2026-11-27)
**Completed**
- Database (`supabase/migrations/20261127000000_profiles.sql`): `profiles` with
  validated preferences, Row Level Security (owner-only), auto-create on sign-up,
  `updated_at` trigger, `delete_my_account()`.
- Sign-in with an emailed 6-digit code (`src/lib/auth.tsx`), optional Google
  button (off until configured), sign out, friendly error messages.
- Preference sync (`src/lib/prefs.tsx`, `src/lib/sync.ts`): name, theme, phone
  tabs, Home layout and demo mode follow you across devices; saved locally first,
  pushed when signed in, retried when back online; last change wins.
- Account page: status, export my data (JSON), delete account / clear device
  (typed confirmation).
- Home: live greeting + clock; stat cards (animated); Today's schedule with
  current-class indicator, progress, countdown to next class and timeline;
  Important list (overdue, due soon, important email, new grades, developing
  news, today's events); Daily briefing card + full view with suggested
  priorities and an explicit "Unavailable data" list; Customize Home (reorder,
  hide, reset — synced).
- Demo mode: labeled sample data generated around the current time, off by
  default, DEMO badges on every card; live mode never shows invented numbers.
- Setup guides: `docs/SETUP_SUPABASE.md`, `docs/DEPLOY.md`.

**Verified**
- Database: 9 checks on local PostgreSQL 16 (`supabase/tests/run_local.sh`) —
  users see/change only their own profile, invalid values rejected, anonymous
  access denied, account deletion removes only that user. Mutation-tested: a
  deliberately broken policy makes the suite fail.
- Unit: 101 tests (schedule/current-class/next-class incl. weekends, GPA,
  sync merge rules, demo data, Important ordering, briefing content, contrast).
- End-to-end: 81 checks, including Home at a fixed time (Biology "happening now"
  at 50%), customize persists after reload, export/clear data, accessibility
  scans, and sign-in → sync → delete account against a **simulated** Supabase API.

**Waiting for you**
- Create the Supabase project (docs/SETUP_SUPABASE.md). Real sign-in emails and
  cross-device sync have not been tested against a live Supabase project yet.
- Hosting (docs/DEPLOY.md) is needed to install on iPhone.

**Known issues / notes**
- Briefing text is template-based (labeled "Preview"); AI-written briefings are Phase 11.
- GPA here is unweighted on a standard scale; configurable scales and weighted GPA are Phase 4.
- Stat-card numbers count up when scrolled into view.

**Next step:** Phase 4 — Academics (grade entry, GPA calculator, what-if, Classroom/Canvas framework).

## Phase 4 — Academics (2026-11-27)
**Completed**
- Local-first data engine (`src/lib/store/`): collections saved on the device,
  synced per record with Supabase (newest edit wins, soft deletes, offline queue,
  retries, uploads before sign-out, clears an account's data on sign-out).
- Database: `terms`, `grading_scales`, `courses`, `grade_categories`,
  `grade_items`, `past_courses` with RLS and the `sync_row_guard` trigger;
  `integrations`, `integration_tokens` (unreadable through the API), `sync_runs`.
- Grade math (`src/features/academics/grades.ts`): points, weighted categories
  (re-normalized when a category is empty), "Portal %" mode, missing = 0,
  excused ignored, extra credit; three preset scales + custom scales; weighted /
  unweighted GPA with editable honors/AP/IB/dual bonuses; term and cumulative
  GPA (past terms); grade history and 2-week trend; "What do I need?" solver.
- Screens: Academics overview (GPA tiles, class cards with sparkline, trend and
  missing badges, class comparison chart, past terms, terms, GPA settings);
  class page (grade, what-if mode with projected grade and GPA, what-do-I-need,
  categories, history chart, grade list with add/edit/delete); spreadsheet import
  (paste or CSV file; PowerSchool/Infinite Campus copy-paste; preview, duplicate
  skipping, row-level errors).
- Home shows the real GPA, average and new grades; the briefing includes them.
- School connections: Canvas (access token) and Google Classroom (OAuth) — server
  functions `school-connect-canvas`, `google-classroom-auth`, `school-sync`;
  shared mapping/sync code in `supabase/functions/_shared/`; Settings card with
  connect / sync now / disconnect; guide `docs/SETUP_SCHOOL.md`.
- Fixed along the way: bottom sheets only drag from their handle (forms inside
  scroll properly on iPhone); a header button made Academics wider than the phone
  screen; the overflow test now compares with the physical screen width;
  secondary screens load on demand (main bundle 860 → 587 kB).

**Verified**
- Database: 21 checks on PostgreSQL 16 (owner-only access, newest-edit-wins
  trigger, owner can't change, validation, tokens unreadable, connect only via
  server, sync updates keep the user's class settings).
- Unit: 165 tests (sync engine with two simulated devices, grade math with
  hand-worked numbers, CSV parsing/planning, Canvas & Classroom mapping from
  documented response shapes, sync planning, encryption, OAuth state, full sync
  run with fake database/server incl. pagination and revoked access).
- End-to-end: 113 checks incl. a full Academics walkthrough, accessibility scans,
  and cross-device sync / Canvas connect / sync / disconnect against a simulated
  Supabase. Type-checked: app and Edge Functions (Deno type shim).

**Not verified yet (needs your accounts)**
- Edge Functions haven't run on Supabase; Canvas and Google Classroom haven't
  been tried with real accounts. The mapping follows the platforms' documented
  API shapes, so the first real sync may reveal differences to fix.

**Next step:** Phase 5 — Schedule & assignments.

## After Phase 4 — StudentVUE support (2026-11-27)
You use **Canvas, Google Classroom and StudentVUE**.
- Import now reads StudentVUE gradebook tables: "18 out of 20" scores, the
  Points column ("18.00 / 20.00", "/ 25.0000"), Not Graded, Missing and Exc.
  (Before this, "18 out of 20" would have been misread as 1820.)
- Fixed: missing/excused rows now keep their point value, so missing work counts as 0.
- Wording in Import, Settings and Academics mentions StudentVUE; class form explains
  credits 0 for duplicate copies of a class; guide Part D (StudentVUE) and
  "Using Canvas, Classroom and StudentVUE together" in docs/SETUP_SCHOOL.md.
- Verified: 167 unit tests, 113 end-to-end checks.
- Idea for later: link the same class across platforms automatically instead of using credits 0.

## Phase 5 — Schedule & assignments (2026-11-27)
Your school: **modified block** schedule; Canvas, Google Classroom, StudentVUE.

**Completed**
- Block-schedule engine (`src/features/schedule/blockSchedule.ts`): day types
  (e.g. All classes / A day / B day), fixed weekdays (Monday = all classes),
  continuous A/B rotation lined up to a real date, days off that don't use up a
  rotation day, per-date "runs as" swaps, optional term dates.
- Schedule screens: one-tap setup (Modified block / A/B / same every day), class
  times per day type with overlap warnings, "Which day is which" with a live
  "today is an A day" check; Today (current class, progress, countdown, next
  class incl. across holidays), Week, Month (tap a date: no school / runs as…).
- Assignments: Overdue / Due today / Due tomorrow / This week / Later / No due
  date / Done, filter by class, check off with undo, priority, reminders (shown
  while the app is open; phone notifications come in Phase 11), notes.
- Canvas and Google Classroom now also sync assignments (due dates incl.
  Classroom's UTC times, links, descriptions as plain text, turned-in status);
  your priority, progress and reminders are kept across syncs.
- Home: today's schedule with the day type ("A day · 4 classes"), countdown,
  assignments in stats/Important/briefing ("It's an A day: …").
- Database: `day_types`, `schedule_blocks`, `schedule_exceptions`, `assignments`,
  `profiles.schedule_settings` with RLS and validation (times, https links).

**Verified**
- Unit: 196 tests (rotation incl. holidays, weekends, backwards dates, swapped
  days, anchors on non-rotating days; buckets/due text/reminders; assignment
  mapping and sync planning).
- Database: 24 checks. End-to-end: 136 checks incl. a full modified-block setup,
  Thanksgiving off, current/next class, assignments, Home, and a reminder firing
  when the clock reaches it.

**Notes**
- Fixed: an anchor date on a Monday/weekend would have shifted the rotation by a day.
- Reminders only appear while Life Tracker is open until Phase 11 (push).

**Next step:** Phase 6 — Email (Gmail).

## Phase 6 — Email recap (2026-11-27)
You chose: **school email**, plus a **paste** fallback in case the school blocks apps.

**Completed**
- Gmail (read-only, `gmail.readonly`) through one Google sign-in function for
  Classroom and Gmail (`google-auth`); clear "Blocked by school" handling.
- `email-sync`: first 3 days, then new mail since the last check; analyzes new
  messages (max 40 per run), refreshes read status, expires summaries after the
  retention period (30 days default). Full email bodies are never stored.
- Analysis: Claude via the Anthropic SDK with structured (schema-checked) output;
  email text is passed as untrusted data; refusals/errors/bad output fall back to
  the built-in rules. Model: `claude-opus-5-5` (low effort), switch with
  `EMAIL_MODEL=claude-haiku-5-5`.
- Built-in quick summaries (same code on server and device): category, first real
  sentence, deadlines ("by Friday", "12/4", "Dec 4", "tomorrow", "next Monday"),
  reply needed, school mail (school domain or keywords), importance.
- Email screen: daily recap (yesterday), category filters, detail with AI/built-in
  label, Open in Gmail, Add to Assignments from an email's deadline, Hide;
  Paste an email (AI via server when signed in, else built-in on the device);
  settings (AI on/off, keep for 7/14/30/60 days, disconnect).
- Home: unread count, important emails in Important, email lines in the briefing.

**Verified**
- Unit: 223 tests (Gmail parsing incl. MIME/HTML/quoted replies; deadline phrases;
  rules; Claude request/validation/fallbacks with a fake client; email sync end
  to end with fake Gmail + database incl. retention and keeping a newer dismiss).
- Database: 27 checks. End-to-end: 151 checks incl. paste → summary → assignment,
  and recap / AI label / Check now / AI paste against a simulated Supabase.

**Fixed along the way**
- Server refreshes could have overwritten a not-yet-uploaded "done"/"dismiss"
  from a device (school sync too) — now stamped just after the row's own time.
- `school-sync` would have tried to run Gmail as a school platform.
- "by Friday" received on a Friday meant next week; now means today.
- After closing a sheet, focus could land on the "Skip to content" link.

**Not verified yet (needs your setup)**
- Real Gmail (and whether your school allows it) and real Claude calls — no API
  key or Google project exists yet. See docs/SETUP_EMAIL.md.

**Next step:** Phase 7 — Health.

## Phase 7 — Health (2026-11-27)
You chose the **iPhone Shortcut** route (no Mac, so no native HealthKit app).

**Completed**
- Database: `health_daily`, `weight_entries` (synced, private, range-checked),
  `health_ingest_tokens` (only a SHA-256 of the Shortcut key), `profiles.health_settings`.
- `health-token`: makes a personal key (`lth_…`, shown once; a new one turns the
  old off) or turns it off. `health-ingest`: the Shortcut's endpoint; checks the
  key, reads numbers sent as text, miles/km, pounds/kg, today or a list of days
  (≤ 60 days back), ignores impossible values and says why, keeps one row per
  day (re-sends update it), uses your time zone for "today".
- Health screen: today's steps ring vs. goal, distance / active energy /
  exercise / goal streak, source label (Apple Health vs. typed), week and month
  charts per metric with totals and daily averages (empty days stay empty),
  recent days with edit, manual entry with checks, weight history (off by
  default, neutral, no goals), connect guide with copyable address + key and the
  exact Shortcut and automation steps, settings (units, step goal, weight,
  turn off key, delete all health data).
- Home: steps today / this week in At a glance and the briefing.

**Verified**
- Unit: 238 tests (Shortcut payload parsing; merging Health + typed data;
  totals/averages/streaks; ingest end to end with a fake database incl. wrong
  keys, time zones, re-sends, clock skew, weight).
- Database: health privacy (nobody else can read your data or your key's hash;
  impossible values rejected). End-to-end: 172 checks incl. manual entry,
  charts, opt-in weight, making a key and Shortcut rows appearing on Health and
  Home against a simulated Supabase, with accessibility scans.

**Not verified yet (needs your setup)**
- A real Shortcut on your iPhone posting to a real deployed function. See
  docs/SETUP_HEALTH.md. Shortcuts' exact action names can differ slightly by iOS
  version.

**Next step:** Phase 8 — News.

## Phase 8 — News & weather (2026-11-28)
Your city: Grand Junction, Colorado (you pick it once in the app; it isn't hard-coded).

**Completed**
- Weather (Open-Meteo) and official alerts (National Weather Service), fetched
  straight from the app, no key needed: current conditions, 5-day forecast,
  °F/°C, warnings first with details and instructions. Cached 20 minutes.
- City search (Open-Meteo); only the city is saved, synced in your profile.
- `news-refresh` function and a shared, read-only news cache: world news from
  BBC News and NPR feeds (no key) plus The Guardian (optional key, with live-blog
  flags); local news from a Google News search for your city (no key) plus GNews
  (optional key). Each place refreshes at most every 30 minutes for everyone;
  articles kept 3 days; only https links stored.
- News screen: Top stories, Local and 9 sections; the same story from several
  outlets grouped ("Reported by N outlets", never "confirmed"); Developing (the
  outlet marks it live) and Breaking (live + 2 outlets within the hour); source,
  time and a link to the original on every story; hide an outlet; hide
  sections; says when a source didn't answer; works offline from the last copy.
- Home: weather leads the briefing, weather warnings first in Important,
  top headlines in the briefing, Breaking stories in Important.

**Verified**
- Unit: 256 tests (Guardian/GNews/RSS reading incl. Google News outlet names,
  refresh with a fake database and fake servers — partial outages, no keys,
  30-minute limit, cleanup; city search, forecast, alerts, caching; grouping,
  labels, filters).
- Database: news is readable by signed-in users only and can't be written or
  reset through the app; unsafe links and unknown sections are rejected.
- End-to-end: 190 checks incl. choosing Grand Junction, weather, a Winter Storm
  Warning on News and Home, °C switch, and headlines/labels/links/hiding against
  a simulated Supabase. Accessibility scans pass.

**Not verified yet**
- Real responses from the news and weather services: this build environment
  can't reach them, so tests use responses shaped like each service's
  documentation. Real headlines also need the function deployed (docs/SETUP_NEWS.md).

**Next step:** Phase 9 — Calendar & productivity.

## Phase 9 — Calendar & productivity (2026-11-29)

**Completed**
- Calendar: month, week and day views that merge your events, classes (from
  Schedule), assignment due dates and dated tasks, with a color legend and a
  setting to hide each source; Sunday- or Monday-first weeks.
- Events: all-day and multi-day, location, notes, repeats (daily, weekdays,
  weekly, monthly, yearly, with an end date) that keep their local time across
  daylight saving, and reminders shown while the app is open.
- Calendar files (.ics) for Apple Calendar, Outlook and school calendars: time
  zones, all-day ranges, repeat rules with counts, skipped and moved dates,
  cancelled events; re-importing updates; says what it couldn't read.
- Google Calendar, read-only (`calendar.readonly`): turned-on calendars, 30 days
  back to 6 months ahead; changes and deletions in Google carry over; events open
  read-only with a link to Google; disconnect removes them here only.
- Productivity: tasks (due date, priority, notes, link to a goal; overdue/today/
  upcoming; finished-per-week chart), habits (planned days, times a day, streaks
  that skip unplanned days, best streak, 30-day rate, 14-day chart), goals
  (reach a number with progress history and pace, or milestones).
- Home: tasks done today, events this week, today's events in Important, open
  and overdue tasks in the briefing.

**Verified**
- Unit: 281 tests (also run in Mountain Time) — repeats incl. daylight saving,
  short months and leap days; .ics parsing; merged agenda; reminders; streaks;
  goal pace; Google Calendar sync end to end with fakes (moves, deletions,
  revoked access).
- Database: owners only; invalid events/habits/goals/tasks rejected.
- End-to-end: 211 checks incl. creating a weekly event with a reminder, week/day
  views, importing a .ics file, tasks/habits/goals on a phone, Home, connecting
  Google Calendar and read-only Google events against a simulated Supabase.
  Accessibility scans pass.

**Fixed along the way**
- Day view and the selected day's list used noon as the start of the day, which
  would have hidden morning events.
- The selected day's list was empty after paging to another month.
- Low-contrast "today" circle and other-month dates; month-grid button labels.
- Shared Google error text said "Reconnect Google Classroom" for every Google
  service; Home still said connections "arrive in Phases 6–8".

**Not verified yet (needs your setup)**
- Real Google Calendar (enable the API, add the scope, deploy two functions:
  docs/SETUP_CALENDAR.md).

**Next step:** Phase 10 — AI assistant.

## Phase 10 — AI assistant (2026-11-30)

**Completed**
- Life Tracker AI chat: streamed answers, starter questions (the 10 from the
  brief), simple formatting, Stop, "Try again" after errors, New chat.
- Cross-section answers through 9 read-only tools (grades, schedule,
  assignments, email summaries, health, news, weather, calendar, tasks/habits/
  goals) that run on the device against your own data; Claude combines them
  (e.g. "What should I prioritize today?").
- Each question tells the AI today's date and each section's status, so it says
  when something isn't connected or is turned off; the prompt forbids inventing
  data and treats email/news text as untrusted.
- AI access: a switch per section (health off by default; email = summaries
  only; weight only if tracked). Changes apply to the next question.
- Server `ai-chat` function: sign-in required, key stays on the server, daily
  request limit (`AI_DAILY_LIMIT`, default 150), `claude-opus-5-5` at medium
  effort, refusal fallbacks, prompt caching, plain-language errors.
- Conversations are stored on this device only.

**Verified**
- Unit: 304 tests (tool definitions and input checks, request building, stream
  relay with a fake Claude stream and typed API errors, the on-device tools on
  sample data, permission enforcement, the lookup loop incl. refusals, cut-off
  tool input and the 8-round cap, stream parsing).
- Database: daily limit counts and stops; users can see but not reset it.
- End-to-end: 222 checks incl. asking "Summarize my emails from yesterday"
  against a simulated AI server (tool run on the device, result sent back with
  the previous turn unchanged), turning email off mid-conversation, and the
  signed-out setup screen. Accessibility scans pass.

**Fixed along the way**
- A crash when sending a question in newer Chrome (scrolling code returned a
  value React treated as cleanup).
- Fallbacks would have broken requests if `AI_MODEL` were set to Haiku.

**Not verified yet (needs your setup)**
- Real answers from Claude: needs `ANTHROPIC_API_KEY` and `supabase functions
  deploy ai-chat` (docs/SETUP_AI.md). Answer quality on your real data can only
  be judged then.

**Next step:** Phase 11 — Smart automation (briefings, weekly recap,
notifications).

## Phase 11 — Smart automation (2026-12-01)

**Completed**
- **Notification engine:**
  - Scheduled: morning briefing (default 7 AM), weekly recap (default Sunday
    6 PM), assignment deadlines (default 1 day before, plus each assignment's
    own reminder), next class (default 5 min before), calendar event reminders.
  - Detected: important email (grouped when several arrive at once), breaking
    news (at most 1 every 3 h) and weather warnings.
  - Quiet hours (default 10 PM–7 AM, across midnight) send alerts silently to
    the list, except weather warnings if allowed. Hourly limit (default 6).
    Anything missed while the app was closed is added quietly, never as a burst.
- **Notification list:** bell in the sidebar, on Home and in More; unread count;
  "delivered quietly" labels; mark read, clear. Kept on the device for 14 days.
- **Briefing page:** the full daily briefing and a weekly recap (grades,
  assignment completion, email, steps vs. the week before, tasks and habits).
  It lists what isn't set up instead of inventing numbers. "Not connected"
  items now link to where to set them up.
- **Phone notifications (Web Push):**
  - Turn on per device in Settings, then Send a test.
  - The app uploads the next 36 hours of reminders; the `push-send` job (every
    minute) sends them even when Life Tracker is closed.
  - Encryption and sender identity are built with Web Crypto and checked
    against the RFC 8291 example.
  - Reminders already shown in the app aren't sent again; dead devices are
    removed.
- **Settings → Notifications:** every kind on/off, times, lead times, quiet
  hours, hourly limit.

**Verified**
- **Unit: 327 tests.**
  - Engine timing and windows, also in Mountain Time.
  - Quiet hours and limits.
  - Weekly recap.
  - Web Push encryption, byte for byte with RFC 8291.
  - VAPID signatures verify.
  - Sending: once only, limits, dead devices.
  - What gets uploaded.
- **Database:**
  - Devices register only through the server and their keys stay hidden.
  - A shared device follows whoever is signed in.
  - Only in-app links can be scheduled.
- **End-to-end: 236 checks.**
  - An event reminder pops up on time.
  - A late-night deadline goes quietly to the list.
  - The bell count, settings and Briefing pages work.
  - Accessibility scans pass.

**Fixed along the way**
- "Phase N" labels on Home's stats and briefing were replaced with set-up links.
- The Notifications link's screen-reader label now matches its visible text.

**Not verified yet (needs your setup)**
- Real phone notifications: keys, two functions, the cron job and an installed
  iPhone app (docs/SETUP_NOTIFICATIONS.md). Push to Apple's and Google's push
  services can't be tested from here.

**Known limits**
- A briefing notification is written when the app last updated the schedule,
  so it may miss mail that arrived overnight.
- Email, news and weather alerts need the app open, because there is no
  server-side background syncing.
- End-to-end tests reload pages after jumping the test clock hours ahead, which
  freezes page transitions in the test browser only.

**Next step:** Phase 12 — Final testing & deployment.

## Phase 12 — Final testing & deployment (2026-11-29)

**Completed**
- **Full end-to-end pass:**
  - Every screen on phone and desktop, in light and dark mode, with
    accessibility scans.
  - Every section's forms, buttons, charts and calculations, sign-in, cloud
    sync, offline use and notifications.
  - New: every screen runs under the production security policy, unknown
    addresses show "Page not found", and a screen that fails to load shows
    "Life Tracker was updated — Reload" with navigation still working.
- **Performance:**
  - Settings and the background notification checker now load on demand.
  - Libraries are split into separately cached files.
  - Size budget added (`npm run budget`): first screen 197 KB of 210 KB
    (compressed).
  - Measured on a throttled phone (4× slower CPU, slow 4G): Home first
    appears at about 1.9 s and is ready at about 2.1 s. Repeat visits from the
    offline cache take about 0.5 s (`npm run perf`).
- **Error handling:**
  - A friendly error screen per page, with Reload, Home and technical details.
  - A special message for an outdated open copy after an update.
- **Security review** (docs/SECURITY.md):
  - Database-wide check under Supabase's default grants: every table has
    privacy rules, and signed-out visitors have no access.
  - Secrets scan of the built app.
  - Strict security headers for Vercel, Netlify and Cloudflare.
  - The scheduler's secret is compared in constant time.
  - The theme script moved out of `index.html` so no inline scripts are needed.
- **Deployment:** `vercel.json`, `netlify.toml` and `public/_headers`.
  GitHub Actions runs type checks, unit tests (also in Mountain Time), the
  build, size budget, secrets scan, database tests and end-to-end tests on
  every push.
- **Docs:** a complete install guide (`docs/INSTALL.md`) covering every part
  in order, all secrets at a glance, and deploying all functions at once.

**Bugs found and fixed in this phase**
- **Google Calendar could never finish connecting.** The sign-in check only
  knew Classroom and Gmail. Added a test for all three services, and confirmed
  it fails without the fix.
- **Switching screens quickly could leave the app stuck** on the old screen
  (the page exit animation). Removed the exit animation; quick switching is now
  tested.

**Verified**
- Unit: 328 tests. Database: all checks (including the new security checks).
- End-to-end: 244 checks. Size budget and secrets scan pass.

**Not verified (needs your accounts)**
- The production deploy itself, and every connection marked "waiting for
  setup" above: Supabase, Google, Canvas, Anthropic, push services and a real
  iPhone. The install guide walks through each one.
