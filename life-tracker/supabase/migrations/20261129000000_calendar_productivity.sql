-- Life Tracker — Phase 9: calendar events, tasks, habits and goals.
-- All synced (local-first, newest edit wins), private to each user.

alter table public.integrations drop constraint integrations_provider_check;
alter table public.integrations add constraint integrations_provider_check
  check (provider in ('canvas', 'google_classroom', 'gmail', 'google_calendar'));

create table public.events (
  id                uuid primary key,
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  client_updated_at timestamptz not null,
  updated_at        timestamptz not null default now(),
  deleted           boolean not null default false,
  -- manual = typed in; google_calendar = synced (read-only); ics = imported file
  source            text not null default 'manual' check (source in ('manual', 'google_calendar', 'ics', 'demo')),
  external_id       text check (char_length(external_id) <= 500),
  title             text not null check (char_length(title) between 1 and 300),
  starts_at         timestamptz not null,
  ends_at           timestamptz not null,
  all_day           boolean not null default false,
  location          text check (char_length(location) <= 300),
  notes             text check (char_length(notes) <= 4000),
  calendar_name     text check (char_length(calendar_name) <= 200),
  url               text check (url ~ '^https://' and char_length(url) <= 2000),
  -- Simple repeats for events typed in the app; imported repeats arrive expanded.
  repeat            text not null default 'none' check (repeat in ('none', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly')),
  repeat_until      date,
  reminder_minutes  integer check (reminder_minutes between 0 and 40320),
  check (ends_at >= starts_at),
  check (ends_at - starts_at <= interval '62 days')
);

create table public.tasks (
  id                uuid primary key,
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  client_updated_at timestamptz not null,
  updated_at        timestamptz not null default now(),
  deleted           boolean not null default false,
  source            text not null default 'manual' check (source in ('manual', 'demo')),
  external_id       text check (char_length(external_id) <= 200),
  title             text not null check (char_length(title) between 1 and 300),
  notes             text check (char_length(notes) <= 4000),
  due_on            date,
  priority          text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  done_at           timestamptz,
  goal_id           uuid
);

create table public.habits (
  id                uuid primary key,
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  client_updated_at timestamptz not null,
  updated_at        timestamptz not null default now(),
  deleted           boolean not null default false,
  source            text not null default 'manual' check (source in ('manual', 'demo')),
  external_id       text check (char_length(external_id) <= 200),
  name              text not null check (char_length(name) between 1 and 120),
  -- Days of the week it's planned (0 = Sunday … 6 = Saturday).
  days              smallint[] not null default '{0,1,2,3,4,5,6}' check (cardinality(days) between 1 and 7 and days <@ '{0,1,2,3,4,5,6}'::smallint[]),
  target            smallint not null default 1 check (target between 1 and 50),
  color             text check (color ~ '^[a-z]{3,10}$'),
  archived          boolean not null default false,
  sort              integer not null default 0
);

-- One row per habit per day (the id is derived from both, so two devices agree).
create table public.habit_logs (
  id                uuid primary key,
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  client_updated_at timestamptz not null,
  updated_at        timestamptz not null default now(),
  deleted           boolean not null default false,
  source            text not null default 'manual' check (source in ('manual', 'demo')),
  external_id       text check (char_length(external_id) <= 200),
  habit_id          uuid not null,
  day               date not null,
  count             smallint not null check (count between 0 and 100)
);

create table public.goals (
  id                uuid primary key,
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  client_updated_at timestamptz not null,
  updated_at        timestamptz not null default now(),
  deleted           boolean not null default false,
  source            text not null default 'manual' check (source in ('manual', 'demo')),
  external_id       text check (char_length(external_id) <= 200),
  title             text not null check (char_length(title) between 1 and 200),
  -- number = reach a target (pages, miles, $); milestones = a checklist of steps
  kind              text not null default 'number' check (kind in ('number', 'milestones')),
  target            numeric(12, 2) check (target > 0 and target < 1e10),
  unit              text check (char_length(unit) <= 40),
  deadline          date,
  milestones        jsonb not null default '[]'::jsonb check (jsonb_typeof(milestones) = 'array' and jsonb_array_length(milestones) <= 50),
  archived          boolean not null default false
);

create table public.goal_entries (
  id                uuid primary key,
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  client_updated_at timestamptz not null,
  updated_at        timestamptz not null default now(),
  deleted           boolean not null default false,
  source            text not null default 'manual' check (source in ('manual', 'demo')),
  external_id       text check (char_length(external_id) <= 200),
  goal_id           uuid not null,
  day               date not null,
  amount            numeric(12, 2) not null check (amount > -1e10 and amount < 1e10),
  note              text check (char_length(note) <= 300)
);

select public.enable_sync('public.events');
select public.enable_sync('public.tasks');
select public.enable_sync('public.habits');
select public.enable_sync('public.habit_logs');
select public.enable_sync('public.goals');
select public.enable_sync('public.goal_entries');
create index events_time_idx on public.events (user_id, starts_at);
create index habit_logs_day_idx on public.habit_logs (user_id, habit_id, day);
create index goal_entries_goal_idx on public.goal_entries (user_id, goal_id);

alter table public.profiles
  add column calendar_settings jsonb not null default '{}'::jsonb
  check (jsonb_typeof(calendar_settings) = 'object');
