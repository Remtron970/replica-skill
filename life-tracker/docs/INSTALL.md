# Install Life Tracker — the complete guide

Everything in one place, in order. **Part 1 alone gives you a working app**
(device-only, no accounts). Each later part adds one capability; skip any you
don't want. The detailed guide for each part is linked.

| Part | You get | Cost | Time |
|---|---|---|---|
| 1. Host the app | Life Tracker on your iPhone and computer, working offline | Free | 10 min |
| 2. Cloud sync | Sign-in, your data on every device, required for parts 3–8 | Free | 15 min |
| 3. School | Canvas, Google Classroom; StudentVUE via import | Free | 20 min |
| 4. Email | Gmail recap (read-only) | Free | 10 min |
| 5. AI | AI email summaries + Life Tracker AI | Pay per use (set a limit) | 10 min |
| 6. Health | Apple Health via an iPhone Shortcut | Free | 15 min |
| 7. News | Headlines (weather already works) | Free | 5 min |
| 8. Calendar | Google Calendar (read-only) | Free | 5 min |
| 9. Phone notifications | Reminders when the app is closed | Free | 15 min |

---

## Part 1 — Host the app (free)
You need the code in a GitHub repository (it already is: this repo).

**Vercel (recommended)**
1. vercel.com → sign in with GitHub → **Add New → Project** → import this repository.
2. **Root Directory:** `life-tracker/apps/web`. Vercel reads `vercel.json`
   (build command, output folder, and security headers), so leave the other
   settings alone.
3. **Deploy.** You get an address like `https://life-tracker-you.vercel.app`.

Netlify (`netlify.toml`) and Cloudflare Pages (`public/_headers`) also work: set
the base/root directory to `life-tracker/apps/web`, build `npm run build`, output
`dist`. Details: [DEPLOY.md](DEPLOY.md).

**Install on iPhone:**
1. Open the address in **Safari**.
2. Tap **Share → Add to Home Screen**.
3. Open Life Tracker from the Home Screen icon.

**Install on a computer:** Chrome or Edge → the **Install** icon in the address bar.

✅ Check: open Life Tracker, turn on Airplane Mode, and open it again. It still works.

## Part 2 — Cloud sync and sign-in (free)
[SETUP_SUPABASE.md](SETUP_SUPABASE.md):
1. Create a Supabase project.
2. Run the **10 migrations** in order.
3. Set up email-code sign-in.
4. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to your hosting
   settings and redeploy.

Then add these **Edge Function secrets** (Supabase → Edge Functions → Secrets),
used by parts 3–9:

| Secret | Value |
|---|---|
| `APP_URL` | Your app address from Part 1, e.g. `https://life-tracker-you.vercel.app` (comma-separate several) |
| `TOKEN_ENCRYPTION_KEY` | Output of `openssl rand -base64 32` (encrypts school/Google tokens) |

`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are provided
to functions automatically.

✅ Check: sign in on your phone and a computer. Changing your name on one
appears on the other.

## Part 3 — School
[SETUP_SCHOOL.md](SETUP_SCHOOL.md):
- Canvas access token.
- A Google Cloud project for Classroom, which also gives you the
  `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` secrets used in Parts 4 and 8.
- StudentVUE, PowerSchool and Infinite Campus use **Academics → Import**.

## Part 4 — Email
[SETUP_EMAIL.md](SETUP_EMAIL.md): enable the Gmail API, add the
`gmail.readonly` scope, then **Email → Connect Gmail**. Paste-an-email works
without this.

## Part 5 — AI (Anthropic)
- [SETUP_EMAIL.md](SETUP_EMAIL.md) Part B: create an `ANTHROPIC_API_KEY` and
  **set a monthly spend limit**.
- [SETUP_AI.md](SETUP_AI.md): deploy `ai-chat`. Optional secrets: `AI_MODEL`,
  `AI_EFFORT`, `AI_DAILY_LIMIT`, `EMAIL_MODEL`.

## Part 6 — Health
[SETUP_HEALTH.md](SETUP_HEALTH.md): deploy `health-token` and `health-ingest`,
make a key in **Health**, then build the Shortcut and a daily automation.

## Part 7 — News
[SETUP_NEWS.md](SETUP_NEWS.md): deploy `news-refresh`. Optional
`GUARDIAN_API_KEY` and `GNEWS_API_KEY` add more sources. Pick your city in
**News**.

## Part 8 — Google Calendar
[SETUP_CALENDAR.md](SETUP_CALENDAR.md): enable the Calendar API, add the
`calendar.readonly` scope, deploy `calendar-sync`, then **Calendar → Settings →
Connect**. Calendar files (.ics) work without this.

## Part 9 — Phone notifications
[SETUP_NOTIFICATIONS.md](SETUP_NOTIFICATIONS.md):
1. Run `node scripts/vapid-keys.mjs`.
2. Add `VITE_VAPID_PUBLIC_KEY` to your hosting settings.
3. Add the `VAPID_*` and `CRON_SECRET` secrets.
4. Deploy `push-test` and `push-send --no-verify-jwt`.
5. Schedule the every-minute job.
6. **Settings → Notifications → Turn on**.

---

## Deploy every function at once
From the `life-tracker` folder, after `supabase login` and `supabase link`:
```bash
supabase functions deploy school-sync school-connect-canvas google-auth email-sync email-summarize \
  calendar-sync news-refresh ai-chat health-token push-test
supabase functions deploy health-ingest --no-verify-jwt
supabase functions deploy push-send --no-verify-jwt
```
(`health-ingest` and `push-send` check their own keys instead of a sign-in.)

## All secrets at a glance
| Secret | Part | Required? |
|---|---|---|
| `APP_URL`, `TOKEN_ENCRYPTION_KEY` | 2 | Yes, for any server feature |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | 3, 4, 8 | For Google services |
| `ANTHROPIC_API_KEY` | 5 | For AI |
| `AI_MODEL`, `AI_EFFORT`, `AI_DAILY_LIMIT`, `EMAIL_MODEL` | 5 | Optional |
| `GUARDIAN_API_KEY`, `GNEWS_API_KEY` | 7 | Optional |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `CRON_SECRET` | 9 | For phone notifications |

App (hosting) variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`,
`VITE_VAPID_PUBLIC_KEY`, and optionally `VITE_AUTH_GOOGLE=1`. These are
public by design; **never** put a secret in a `VITE_` variable.

## Updating
Push to GitHub and the host redeploys. Open apps show **"Update available —
Reload"**. Run new migrations (if any) in order, and redeploy changed functions.
Every push also runs all tests on GitHub (Actions → *Life Tracker*); a red ✗
means don't deploy that version.
