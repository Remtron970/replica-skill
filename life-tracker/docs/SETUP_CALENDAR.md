# Set up Calendar & Productivity

**Works with no setup:** the calendar (month, week and day views), your own
events with repeats and reminders, calendar-file (.ics) import, tasks, habits and
goals. Your classes (from Schedule), assignment due dates and dated tasks show
on the calendar automatically. With cloud sync, all of it syncs between devices
(migration `20261129000000_calendar_productivity.sql`).

## Google Calendar (optional, read-only)
Uses the same Google Cloud project as Classroom and Gmail (`SETUP_SCHOOL.md`
Part C).

1. Google Cloud console → **APIs & Services → Library** → enable **Google
   Calendar API**.
2. **OAuth consent screen → Data access / Scopes** → add
   `.../auth/calendar.readonly`. Read-only: Life Tracker can't add, change or
   delete events in Google.
3. Deploy (from the `life-tracker` folder):
   ```bash
   supabase functions deploy google-auth calendar-sync
   ```
4. In the app: **Calendar → Settings → Connect Google Calendar** → choose your
   account → Allow.

Life Tracker reads the calendars you have **turned on** in Google Calendar
(up to 10), from 30 days ago to 6 months ahead, when you open Calendar (at most
every 30 minutes) or tap **Refresh now**. Events deleted or moved in Google are
removed or moved here too. Google events open read-only with a link back to
Google Calendar. **Disconnect** removes them from Life Tracker; nothing changes
in Google. A school Google account may be blocked by the school, like Gmail.

## Apple Calendar, Outlook, school and team calendars
There's no web access to Apple Calendar without a native app (which needs a Mac),
so use a calendar file:
- **Apple Calendar** (on a Mac or iCloud.com): share or export the calendar as
  .ics. On an iPhone alone, a public iCloud calendar link can be opened in Safari
  to download the .ics.
- **Outlook**: Calendar → Share → Publish → download the ICS link.
- **School/team websites**: look for "iCal", "Subscribe" or "Export".

Then **Calendar → Settings → Import a .ics file**. Events from 2 months ago to a
year ahead are added, with repeating events expanded. Importing a file with the
same calendar name again updates it (and removes events no longer in the file).
Some rare repeat rules ("second Monday of the month") can't be read; the app says
so and imports the first date only.

## Reminders
Event and assignment reminders appear while Life Tracker is open. Phone
notifications when the app is closed come in Phase 11.

## Productivity
- **Tasks**: due date, priority, notes, optional link to a goal; dated tasks
  appear on the calendar and on Home.
- **Habits**: choose the days they're planned and how many times a day. Streaks
  count planned days in a row; days off the plan don't break a streak, and today
  doesn't count against you until it's over.
- **Goals**: reach a number (pages, miles, $) with progress entries and a pace
  ("about 0.4 books a day to finish on time"), or a checklist of milestones.
