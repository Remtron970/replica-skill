-- Life Tracker — Phase 10: AI assistant.
-- Conversations stay on the user's device; only a daily request count is stored,
-- to cap API spending.

create table public.ai_usage (
  user_id  uuid not null references auth.users (id) on delete cascade,
  day      date not null,
  requests integer not null default 0 check (requests >= 0),
  primary key (user_id, day)
);
alter table public.ai_usage enable row level security;
create policy "ai_usage: owner can see" on public.ai_usage for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.ai_usage from anon, authenticated;
grant select on public.ai_usage to authenticated;

-- Counts one request if the user is under today's limit; returns the new count,
-- or null when the limit is reached. Only the server (service role) may call it.
create or replace function public.ai_count_request(p_user uuid, p_day date, p_limit integer)
returns integer
language sql
security definer
set search_path = ''
as $$
  insert into public.ai_usage as u (user_id, day, requests) values (p_user, p_day, 1)
  on conflict (user_id, day) do update set requests = u.requests + 1 where u.requests < p_limit
  returning requests;
$$;
revoke all on function public.ai_count_request(uuid, date, integer) from public, anon, authenticated;

alter table public.profiles
  add column ai_settings jsonb not null default '{}'::jsonb
  check (jsonb_typeof(ai_settings) = 'object');
