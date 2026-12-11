-- Stand-in for what a hosted Supabase project provides: roles, the auth
-- schema, auth.uid() and the extensions schema. Used only by `pnpm test:db`
-- (scripts/test-db.mjs), which runs the real migrations and pgTAP tests on
-- PGlite (Postgres compiled to WebAssembly) without Docker. The app's own
-- tables come from supabase/migrations, starting with the base schema.

-- --- Supabase platform ------------------------------------------------------
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create schema extensions;
create extension vector with schema extensions;
create table auth.users (
  id uuid primary key, email text, raw_user_meta_data jsonb default '{}',
  created_at timestamptz default now()
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true)::json->>'sub', '')::uuid $$;
create function auth.role() returns text language sql stable as $$
  select current_setting('request.jwt.claims', true)::json->>'role' $$;
grant usage on schema auth, extensions, public to anon, authenticated, service_role;
grant execute on all functions in schema auth to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
-- Supabase puts the extensions schema on the default search path.
set search_path = public, extensions;
