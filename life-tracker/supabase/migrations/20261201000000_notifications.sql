-- Life Tracker — Phase 11: notifications.
-- The app works out upcoming reminders (briefing, deadlines, classes, events) and
-- uploads them here; the push-send function sends each one at its time as a phone
-- notification (Web Push) to the user's registered devices.

create table public.push_subscriptions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint        text not null unique check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  p256dh          text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth            text not null check (auth ~ '^[A-Za-z0-9_-]{16,40}$'),
  label           text check (char_length(label) <= 120),
  created_at      timestamptz not null default now(),
  last_success_at timestamptz,
  failures        integer not null default 0
);
alter table public.push_subscriptions enable row level security;
create policy "push_subscriptions: owner can see" on public.push_subscriptions for select to authenticated using ((select auth.uid()) = user_id);
create policy "push_subscriptions: owner can remove" on public.push_subscriptions for delete to authenticated using ((select auth.uid()) = user_id);
revoke all on public.push_subscriptions from anon, authenticated;
grant select (id, label, created_at, last_success_at), delete on public.push_subscriptions to authenticated;

-- Registers this browser for the signed-in user. A device belongs to whoever is
-- signed in on it now, so an earlier registration of the same browser is replaced.
create or replace function public.register_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_label text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare uid uuid := auth.uid(); new_id uuid;
begin
  if uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  delete from public.push_subscriptions where endpoint = p_endpoint;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, label) values (uid, p_endpoint, p_p256dh, p_auth, left(p_label, 120)) returning id into new_id;
  delete from public.push_subscriptions where user_id = uid and id not in (select id from public.push_subscriptions where user_id = uid order by created_at desc limit 10);
  return new_id;
end $$;
revoke all on function public.register_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.register_push_subscription(text, text, text, text) to authenticated;

create table public.scheduled_notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key        text not null check (char_length(key) between 1 and 300),
  kind       text not null check (kind in ('briefing', 'weekly', 'deadline', 'class', 'event', 'test')),
  fire_at    timestamptz not null,
  title      text not null check (char_length(title) between 1 and 200),
  body       text not null default '' check (char_length(body) <= 300),
  url        text not null default '/' check (url ~ '^/[A-Za-z0-9/_?=&.-]*$' and char_length(url) <= 200),
  created_at timestamptz not null default now(),
  -- Set once handled: sent as a push, already shown in the open app, or skipped (too late / over the limit).
  sent_at    timestamptz,
  via        text check (via in ('push', 'app', 'skipped')),
  unique (user_id, key)
);
create index scheduled_notifications_due_idx on public.scheduled_notifications (fire_at) where sent_at is null;
alter table public.scheduled_notifications enable row level security;
create policy "scheduled_notifications: owner" on public.scheduled_notifications for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.scheduled_notifications from anon, authenticated;
grant select, insert, update, delete on public.scheduled_notifications to authenticated;

alter table public.profiles
  add column notification_settings jsonb not null default '{}'::jsonb
  check (jsonb_typeof(notification_settings) = 'object');
