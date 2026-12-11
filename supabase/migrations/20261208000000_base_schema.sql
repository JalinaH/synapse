-- Base schema: the notes and profiles tables, their row-level security, and
-- the sign-up trigger that creates a profile for each new auth user.
--
-- These objects were first created by hand in the Supabase dashboard, so they
-- were never in the repo (audit item S3). This migration reconstructs them
-- from what the app and the later migrations depend on, so that:
--   * a fresh project (or `supabase db reset`) gets the whole schema;
--   * the access rules for notes and profiles can be reviewed in one place.
--
-- It sorts before every other migration because they alter these tables.
--
-- Safe to run on an existing project. Tables and columns that already exist
-- are left alone. The RLS policies on notes and profiles are replaced with the
-- set below, so any hand-made policy that granted wider access is removed.
-- On a project whose later migrations are already applied, run it with
-- `supabase db push --include-all`, or paste it into the SQL editor.

begin;

create extension if not exists vector with schema extensions;

-- --- profiles -------------------------------------------------------------
-- One row per auth user. Billing columns (tier, credits_used and the Stripe
-- columns added in 20261210000300) are written only by SECURITY DEFINER
-- functions and the service role; 20261209000000 limits client updates to
-- first_name and last_name with column privileges.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  first_name text,
  last_name text,
  tier text default 'free',
  credits_used integer not null default 0,
  billing_start_date timestamptz default now(),
  created_at timestamptz default now()
);

alter table public.profiles enable row level security;

-- --- notes ----------------------------------------------------------------
-- embedding is the whole-note vector (gemini-embedding-001, 768 dims). The
-- embedding status and queue columns are added in 20261210000200 and
-- 20261211000000; per-chunk vectors live in note_chunks (20261211000100).

create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  content text not null,
  embedding extensions.vector(768),
  tags text[] not null default '{}',
  created_at timestamptz not null default now()
);

alter table public.notes enable row level security;

-- --- Row-level security ---------------------------------------------------
-- Drop every existing policy on the two tables, then create the reviewed set.
-- Policies are permissive (OR-ed), so leaving an unknown one in place could
-- keep wider access than the policies below allow.

do $$
declare
  p record;
begin
  for p in
    select policyname, tablename
    from pg_policies
    where schemaname = 'public' and tablename in ('notes', 'profiles')
  loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end;
$$;

create policy "Users can read their own profile"
  on public.profiles for select
  to authenticated
  using (id = (select auth.uid()));

-- Column privileges (20261209000000) restrict this to first_name/last_name.
create policy "Users can update their own profile"
  on public.profiles for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy "Users can read their own notes"
  on public.notes for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "Users can create their own notes"
  on public.notes for insert
  to authenticated
  with check (user_id = (select auth.uid()));

create policy "Users can update their own notes"
  on public.notes for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "Users can delete their own notes"
  on public.notes for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- Anonymous visitors have no use for either table.
revoke all on table public.notes, public.profiles from anon;

-- --- Profile on sign-up ---------------------------------------------------
-- Creates the profile row from the sign-up metadata (first_name, last_name).
-- ON CONFLICT keeps this harmless if the project already has its own trigger
-- doing the same thing.

create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, first_name, last_name)
  values (
    new.id,
    new.email,
    nullif(left(trim(new.raw_user_meta_data ->> 'first_name'), 100), ''),
    nullif(left(trim(new.raw_user_meta_data ->> 'last_name'), 100), '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke execute on function public.create_profile_for_new_user() from public, anon, authenticated;

drop trigger if exists create_profile_for_new_user on auth.users;
create trigger create_profile_for_new_user
  after insert on auth.users
  for each row execute function public.create_profile_for_new_user();

-- Backfill profiles for users who signed up while no trigger existed.
insert into public.profiles (id, email)
select u.id, u.email
from auth.users u
where not exists (select 1 from public.profiles p where p.id = u.id);

commit;
