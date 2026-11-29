# Set up notifications

**Works with no setup:** the notification list (bell), the full daily briefing
and weekly recap (Briefing page), and alerts while Life Tracker is open:
- morning briefing and weekly recap;
- assignment deadlines and next-class reminders;
- calendar event reminders;
- important email, breaking news and weather warnings.

Choose them in **Settings → Notifications**.
Quiet hours (default 10 PM–7 AM) and an hourly limit keep them calm. During
quiet hours, alerts go silently to the list.

The steps below add **phone notifications that arrive even when Life Tracker
is closed** (Web Push). They need cloud sync and sign-in (`SETUP_SUPABASE.md`,
including migration `20261201000000_notifications.sql`).

## iPhone requirements
- iOS/iPadOS **16.4 or later**.
- Life Tracker must be **installed on the Home Screen** (Safari → Share → Add to
  Home Screen) and opened from there. Notifications can't be turned on from a
  Safari tab.

## 1. Make the keys (once)
From `life-tracker/apps/web`:
```bash
node scripts/vapid-keys.mjs
```
It prints a public key and a private key.
- Put `VITE_VAPID_PUBLIC_KEY` in your hosting settings (or `.env.local`) and
  rebuild the app.
- Add `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (your email
  as `mailto:you@example.com`) as Supabase Edge Function secrets.
- Never put the private key in the app.

## 2. Deploy the functions
```bash
supabase functions deploy push-test
supabase functions deploy push-send --no-verify-jwt
```
Add one more secret, `CRON_SECRET`: any long random text, for example the
output of `openssl rand -hex 32`. `push-send` refuses calls without it.

## 3. Run push-send every minute
Supabase → Database → Extensions: enable **pg_cron** and **pg_net**. Then in
the SQL Editor, replacing the two placeholders:
```sql
select cron.schedule(
  'life-tracker-push',
  '* * * * *',
  $$ select net.http_post(
       url := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/push-send',
       headers := '{"x-cron-secret": "YOUR-CRON-SECRET", "Content-Type": "application/json"}'::jsonb,
       body := '{}'::jsonb
     ) $$
);
```
To stop it later: `select cron.unschedule('life-tracker-push');`.

## 4. Turn it on for each device
In the app: **Settings → Notifications → Phone notifications → Turn on for this
device**, allow notifications, then tap **Send a test**.

## How it works
- The app works out the next 36 hours of briefings, deadline, class and event
  reminders (minus quiet hours). It uploads them when you open it and every 30
  minutes while it's open.
- `push-send` sends each one at its time to your registered devices,
  encrypted end to end (only your device can read it).
- If the open app already showed a reminder, it isn't sent again. Reminders
  more than 15 minutes late are dropped, and the hourly limit applies.
- **Briefing content is written when the app last updated the schedule.** The
  notification may miss email that arrived overnight. Opening it shows the
  current briefing.
- Email, news and weather alerts come from what the app checks while open, so
  they don't arrive as phone notifications while it's closed.
- What's stored on the server: each upcoming reminder's title and short text
  (for example "Due tomorrow: Lab report") until it's sent, and each device's
  push address. Nothing else.

## Troubleshooting
| Problem | Fix |
|---|---|
| "Phone notifications aren't set up on the server yet" | Set `VITE_VAPID_PUBLIC_KEY` and rebuild the app. |
| "Open Life Tracker from your Home Screen" (iPhone) | Install it to the Home Screen first. |
| "Blocked" | iPhone: Settings → Notifications → Life Tracker → Allow. Desktop: the site's notification permission. |
| Test works, reminders don't | Check the cron job (step 3) and `CRON_SECRET`; open the app once so it uploads the schedule. |
