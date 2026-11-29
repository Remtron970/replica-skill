\set ON_ERROR_STOP on
\set QUIET on
-- Every table in the public schema must have row-level security on, and signed-out
-- visitors (anon) must not be able to read or change any of them.
do $$
declare r record; bad text := '';
begin
  for r in select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' loop
    if not r.relrowsecurity then bad := bad || r.relname || ' '; end if;
  end loop;
  if bad <> '' then raise exception 'tables without row-level security: %', bad; end if;
  raise notice 'PASS every table has row-level security (% tables)', (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r');
end $$;

do $$
declare r record; bad text := '';
begin
  for r in select table_name, privilege_type from information_schema.role_table_grants where grantee = 'anon' and table_schema = 'public' loop
    bad := bad || r.table_name || ':' || r.privilege_type || ' ';
  end loop;
  if bad <> '' then raise exception 'signed-out visitors have access to: %', bad; end if;
  raise notice 'PASS signed-out visitors have no table access';
end $$;

-- Server-only functions must not be callable by the app.
do $$
declare f text; bad text := '';
begin
  foreach f in array array['public.ai_count_request(uuid,date,integer)', 'public.enable_sync(regclass)'] loop
    if has_function_privilege('authenticated', f, 'execute') or has_function_privilege('anon', f, 'execute') then bad := bad || f || ' '; end if;
  end loop;
  if bad <> '' then raise exception 'server-only functions callable from the app: %', bad; end if;
  raise notice 'PASS server-only functions can''t be called from the app';
end $$;
do $$ declare r record; list text := ''; begin
  for r in select p.oid::regprocedure::text as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute') and p.prorettype <> 'trigger'::regtype loop
    list := list || r.f || ' ';
  end loop;
  if list <> '' then raise exception 'signed-out visitors can call: %', list; end if;
  raise notice 'PASS signed-out visitors can''t call any database function (trigger helpers can''t be called directly)';
end $$;
do $$ begin raise notice 'ALL SECURITY CHECKS PASSED'; end $$;
