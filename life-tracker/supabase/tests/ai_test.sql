\set ON_ERROR_STOP on
\set QUIET on
insert into auth.users (id, email) values ('abcdabcd-1111-1111-1111-111111111111', 'r@example.com'), ('dcbadcba-1111-1111-1111-111111111111', 's@example.com');
create or replace function pg_temp.act_as(uid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, false);
  execute 'set role authenticated';
end $$;
do $$
declare n integer;
begin
  assert public.ai_count_request('abcdabcd-1111-1111-1111-111111111111', '2026-11-30', 2) = 1, 'first request counted';
  assert public.ai_count_request('abcdabcd-1111-1111-1111-111111111111', '2026-11-30', 2) = 2, 'second request counted';
  n := public.ai_count_request('abcdabcd-1111-1111-1111-111111111111', '2026-11-30', 2);
  assert n is null, 'third request over the limit';
  assert public.ai_count_request('abcdabcd-1111-1111-1111-111111111111', '2026-12-01', 2) = 1, 'new day resets';
  assert (select requests from public.ai_usage where day = '2026-11-30') = 2, 'count stops at the limit';
  raise notice 'PASS daily AI limit counts requests and stops at the limit';
end $$;
select pg_temp.act_as('abcdabcd-1111-1111-1111-111111111111') \gset
do $$ begin
  assert (select count(*) from public.ai_usage) = 2, 'owner sees own usage';
  begin
    perform public.ai_count_request('abcdabcd-1111-1111-1111-111111111111', '2026-12-02', 1000);
    assert false, 'users must not count their own requests';
  exception when insufficient_privilege then null; end;
  begin
    update public.ai_usage set requests = 0;
    assert false, 'users must not reset their usage';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS users can see but not change their AI usage';
end $$;
reset role;
select pg_temp.act_as('dcbadcba-1111-1111-1111-111111111111') \gset
do $$ begin
  assert (select count(*) from public.ai_usage) = 0, 'others see nothing';
  raise notice 'PASS AI usage is private';
end $$;
reset role;
do $$ begin raise notice 'ALL AI CHECKS PASSED'; end $$;
