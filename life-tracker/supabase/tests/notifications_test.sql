\set ON_ERROR_STOP on
\set QUIET on
insert into auth.users (id, email) values ('99990000-1111-1111-1111-111111111111', 't@example.com'), ('88880000-1111-1111-1111-111111111111', 'u@example.com');
create or replace function pg_temp.act_as(uid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, false);
  execute 'set role authenticated';
end $$;

select pg_temp.act_as('99990000-1111-1111-1111-111111111111') \gset
do $$ declare k text := repeat('B', 87); a text := repeat('a', 22); begin
  perform public.register_push_subscription('https://web.push.apple.com/one', k, a, 'iPhone');
  assert (select count(*) from public.push_subscriptions) = 1, 'device registered';
  begin
    perform endpoint from public.push_subscriptions;
    assert false, 'endpoints and keys are not readable from the app';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.push_subscriptions (endpoint, p256dh, auth) values ('https://evil.example/x', k, a);
    assert false, 'register only through the function';
  exception when insufficient_privilege then null; end;
  insert into public.scheduled_notifications (key, kind, fire_at, title, url) values ('briefing:2026-12-02', 'briefing', now() + interval '1 hour', 'Your morning briefing', '/briefing');
  update public.scheduled_notifications set sent_at = now(), via = 'app' where key = 'briefing:2026-12-02';
  raise notice 'PASS devices register through the server; keys stay hidden; reminders are the owner''s';
end $$;

do $$
declare bad text[] := array[
  $q$insert into public.scheduled_notifications (key, kind, fire_at, title, url) values ('x', 'spam', now(), 't', '/')$q$,
  $q$insert into public.scheduled_notifications (key, kind, fire_at, title, url) values ('y', 'event', now(), 't', 'https://evil.example')$q$,
  $q$insert into public.scheduled_notifications (key, kind, fire_at, title, url) values ('z', 'event', now(), '', '/')$q$];
  q text;
begin
  foreach q in array bad loop
    begin
      execute q;
      raise exception 'accepted invalid row: %', q;
    exception when check_violation then null;
    end;
  end loop;
  raise notice 'PASS only in-app links and known kinds can be scheduled';
end $$;
reset role;

-- The same browser later used by someone else moves to them.
select pg_temp.act_as('88880000-1111-1111-1111-111111111111') \gset
do $$ begin
  assert (select count(*) from public.scheduled_notifications) = 0, 'others see no reminders';
  perform public.register_push_subscription('https://web.push.apple.com/one', repeat('C', 87), repeat('b', 22), 'Shared iPad');
  assert (select count(*) from public.push_subscriptions) = 1, 'device now belongs to U';
  begin
    insert into public.scheduled_notifications (user_id, key, kind, fire_at, title) values ('99990000-1111-1111-1111-111111111111', 'k', 'event', now(), 't');
    assert false, 'cannot schedule for someone else';
  exception when insufficient_privilege or check_violation then null; end;
  raise notice 'PASS a shared device follows whoever is signed in; nobody can schedule for others';
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.push_subscriptions where user_id = '99990000-1111-1111-1111-111111111111') = 0, 'T no longer gets pushes on that device';
  raise notice 'ALL NOTIFICATION CHECKS PASSED';
end $$;
