-- Lock down billing state on public.profiles.
--
-- Before this migration the app charged credits and changed tiers with the
-- user's own Supabase session, which means RLS allowed users to UPDATE their
-- own profile row. Any signed-in user could therefore run, from the browser:
--
--   supabase.from('profiles').update({ tier: 'ultra', credits_used: 0 })
--
-- After this migration:
--   * clients can only update first_name / last_name on profiles;
--   * credits are charged and refunded only through SECURITY DEFINER
--     functions that act on auth.uid();
--   * every charge is recorded in an append-only credit_ledger, and a refund
--     can only reverse a charge the same user made in the current cycle.
--
-- Apply this BEFORE deploying the app code that calls consume_credits().

begin;

-- 1. Normalise billing_start_date to timestamptz (no-op if it already is).
alter table public.profiles
  alter column billing_start_date type timestamptz
  using nullif(billing_start_date::text, '')::timestamptz;

-- 2. Column-level privileges: clients may only edit their display name.
--    Profiles are created by the auth trigger, never by clients.
revoke insert, update, delete on table public.profiles from anon, authenticated;
grant update (first_name, last_name) on table public.profiles to authenticated;

-- 3. Append-only ledger of credit charges.
create table if not exists public.credit_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  amount integer not null check (amount > 0),
  reason text not null default 'ai',
  created_at timestamptz not null default now(),
  refunded_at timestamptz
);

create index if not exists credit_ledger_user_created_idx
  on public.credit_ledger (user_id, created_at desc);

alter table public.credit_ledger enable row level security;

drop policy if exists "Users can read their own credit ledger" on public.credit_ledger;
create policy "Users can read their own credit ledger"
  on public.credit_ledger for select
  to authenticated
  using (user_id = auth.uid());

revoke insert, update, delete on table public.credit_ledger from anon, authenticated;
grant select on table public.credit_ledger to authenticated;

-- 4. Monthly credit limit per tier. Keep in sync with src/lib/tiers.ts.
create or replace function public.tier_credit_limit(p_tier text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_tier
    when 'pro' then 5000
    when 'ultra' then 10000
    else 1000
  end;
$$;

-- 5. Atomically charge credits for the calling user.
--    Returns the ledger entry id, which is needed to refund the charge.
create or replace function public.consume_credits(
  p_amount integer default 1,
  p_reason text default 'ai'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_tier text;
  v_used integer;
  v_start timestamptz;
  v_limit integer;
  v_entry_id uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  if p_amount is null or p_amount < 1 or p_amount > 1000 then
    raise exception 'Invalid credit amount' using errcode = '22023';
  end if;

  -- Row lock serialises concurrent charges for the same user.
  select p.tier::text, coalesce(p.credits_used, 0), p.billing_start_date
    into v_tier, v_used, v_start
    from public.profiles p
   where p.id = v_uid
   for update;

  if not found then
    raise exception 'Profile not found' using errcode = 'P0002';
  end if;

  -- Rolling 30-day cycle, matching CREDIT_RESET_MS in src/lib/helpers.ts.
  if v_start is null or v_now - v_start > interval '30 days' then
    v_used := 0;
    v_start := v_now;
  end if;

  v_limit := public.tier_credit_limit(v_tier);

  if v_used + p_amount > v_limit then
    raise exception 'Monthly AI credit limit (%) reached. Upgrade plan.', v_limit
      using errcode = 'P0001';
  end if;

  update public.profiles
     set credits_used = v_used + p_amount,
         billing_start_date = v_start
   where id = v_uid;

  insert into public.credit_ledger (user_id, amount, reason)
  values (v_uid, p_amount, left(coalesce(p_reason, 'ai'), 64))
  returning id into v_entry_id;

  return v_entry_id;
end;
$$;

-- 6. Refund one earlier charge of the calling user.
--    Only an unrefunded charge from the current billing cycle can be refunded,
--    so a user can never get back more than they spent.
create or replace function public.refund_credits(p_entry_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_amount integer;
  v_created timestamptz;
  v_start timestamptz;
begin
  if v_uid is null or p_entry_id is null then
    return false;
  end if;

  select p.billing_start_date
    into v_start
    from public.profiles p
   where p.id = v_uid
   for update;

  update public.credit_ledger l
     set refunded_at = now()
   where l.id = p_entry_id
     and l.user_id = v_uid
     and l.refunded_at is null
  returning l.amount, l.created_at into v_amount, v_created;

  if v_amount is null then
    return false;
  end if;

  -- A charge from a previous cycle was already wiped by the reset.
  if v_start is not null and v_created < v_start then
    return true;
  end if;

  update public.profiles
     set credits_used = greatest(coalesce(credits_used, 0) - v_amount, 0)
   where id = v_uid;

  return true;
end;
$$;

revoke all on function public.tier_credit_limit(text) from public, anon;
revoke all on function public.consume_credits(integer, text) from public, anon;
revoke all on function public.refund_credits(uuid) from public, anon;
grant execute on function public.tier_credit_limit(text) to authenticated;
grant execute on function public.consume_credits(integer, text) to authenticated;
grant execute on function public.refund_credits(uuid) to authenticated;

commit;
