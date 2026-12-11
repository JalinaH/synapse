-- Stand-in for what a hosted Supabase project provides, plus the base tables
-- that are not yet committed as a migration (audit item S3). Used only by
-- `pnpm test:db` (scripts/test-db.mjs), which runs the real migrations and
-- pgTAP tests on PGlite (Postgres compiled to WebAssembly) without Docker.
--
-- The notes/profiles definitions below are a best guess from how the app uses
-- them. Replace them with the real base schema once it is pulled
-- (`supabase db pull`), then delete this file's table section.

-- --- Supabase platform ------------------------------------------------------
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create schema extensions;
create extension vector with schema extensions;
create table auth.users (id uuid primary key, email text, created_at timestamptz default now());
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

-- --- Base tables (to be replaced by the real schema, see header) ------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text, first_name text, last_name text,
  tier text default 'free', credits_used integer default 0,
  billing_start_date timestamptz, created_at timestamptz default now()
);
alter table public.profiles enable row level security;
create policy "own profile read" on public.profiles for select to authenticated using (id = auth.uid());
create policy "own profile update" on public.profiles for update to authenticated using (id = auth.uid());

create table public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  content text not null,
  embedding extensions.vector(768),
  tags text[] not null default '{}',
  created_at timestamptz not null default now()
);
alter table public.notes enable row level security;
create policy "own notes" on public.notes for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
