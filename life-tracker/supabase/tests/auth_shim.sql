-- Minimal stand-in for the parts of Supabase that migrations depend on, so the
-- schema and its Row Level Security can be tested on plain PostgreSQL.
-- (Real Supabase projects already have all of this.)
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true)::json ->> 'sub', '')::uuid
$$;
grant usage on schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;

-- Like a real Supabase project: new tables and functions in public are granted to
-- the app's roles by default, so migrations must revoke what shouldn't be open.
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
