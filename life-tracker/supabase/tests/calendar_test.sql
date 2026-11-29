\set ON_ERROR_STOP on
\set QUIET on
insert into auth.users (id, email) values ('12121212-1111-1111-1111-111111111111', 'p@example.com'), ('34343434-1111-1111-1111-111111111111', 'q@example.com');
create or replace function pg_temp.act_as(uid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, false);
  execute 'set role authenticated';
end $$;

select pg_temp.act_as('12121212-1111-1111-1111-111111111111') \gset
do $$ begin
  insert into public.events (id, client_updated_at, title, starts_at, ends_at, repeat) values (gen_random_uuid(), now(), 'Practice', now(), now() + interval '1 hour', 'weekly');
  insert into public.tasks (id, client_updated_at, title, due_on) values (gen_random_uuid(), now(), 'Buy poster board', current_date);
  insert into public.habits (id, client_updated_at, name, days) values ('56565656-1111-1111-1111-111111111111', now(), 'Read', '{1,2,3,4,5}');
  insert into public.habit_logs (id, client_updated_at, habit_id, day, count) values (gen_random_uuid(), now(), '56565656-1111-1111-1111-111111111111', current_date, 1);
  insert into public.goals (id, client_updated_at, title, kind, target, unit, milestones) values ('78787878-1111-1111-1111-111111111111', now(), 'Read 12 books', 'number', 12, 'books', '[{"id":"m1","title":"First book","done":true}]');
  insert into public.goal_entries (id, client_updated_at, goal_id, day, amount) values (gen_random_uuid(), now(), '78787878-1111-1111-1111-111111111111', current_date, 1);
  assert (select count(*) from public.events) + (select count(*) from public.tasks) + (select count(*) from public.habits) + (select count(*) from public.habit_logs) + (select count(*) from public.goals) + (select count(*) from public.goal_entries) = 6, 'owner sees own rows';
  raise notice 'PASS calendar, tasks, habits and goals are saved for their owner';
end $$;

do $$
declare bad text[] := array[
  $q$insert into public.events (id, client_updated_at, title, starts_at, ends_at) values (gen_random_uuid(), now(), 'Backwards', now(), now() - interval '1 hour')$q$,
  $q$insert into public.events (id, client_updated_at, title, starts_at, ends_at, url) values (gen_random_uuid(), now(), 'Bad link', now(), now(), 'javascript:alert(1)')$q$,
  $q$insert into public.events (id, client_updated_at, title, starts_at, ends_at, repeat) values (gen_random_uuid(), now(), 'x', now(), now(), 'hourly')$q$,
  $q$insert into public.habits (id, client_updated_at, name, days) values (gen_random_uuid(), now(), 'x', '{7}')$q$,
  $q$insert into public.habits (id, client_updated_at, name, days) values (gen_random_uuid(), now(), 'x', '{}')$q$,
  $q$insert into public.habit_logs (id, client_updated_at, habit_id, day, count) values (gen_random_uuid(), now(), gen_random_uuid(), current_date, -1)$q$,
  $q$insert into public.goals (id, client_updated_at, title, target) values (gen_random_uuid(), now(), 'x', 0)$q$,
  $q$insert into public.tasks (id, client_updated_at, title, priority) values (gen_random_uuid(), now(), 'x', 'urgent')$q$,
  $q$insert into public.integrations (user_id, provider) values ('12121212-1111-1111-1111-111111111111', 'outlook')$q$];
  q text;
begin
  foreach q in array bad loop
    begin
      execute q;
      raise exception 'accepted invalid row: %', q;
    exception when check_violation or insufficient_privilege then null;
    end;
  end loop;
  raise notice 'PASS invalid events, habits, goals and tasks are rejected';
end $$;
reset role;
select pg_temp.act_as('34343434-1111-1111-1111-111111111111') \gset
do $$ begin
  assert (select count(*) from public.events) + (select count(*) from public.tasks) + (select count(*) from public.habits) + (select count(*) from public.habit_logs) + (select count(*) from public.goals) + (select count(*) from public.goal_entries) = 0, 'Q sees none of P''s rows';
  update public.tasks set title = 'hacked';
  assert not exists (select 1 from public.tasks where title = 'hacked'), 'no cross-user writes';
  raise notice 'PASS nobody else can see or change your calendar and productivity data';
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from public.tasks where title = 'hacked'), 'P''s task unchanged';
  raise notice 'ALL CALENDAR & PRODUCTIVITY CHECKS PASSED';
end $$;
