-- Audit P2: note_links table for backlinks, and a durable embedding queue.
--
-- 1. note_links(source_id, target_id) is maintained by a trigger from the
--    [[note-id]] links in note content, so backlinks are an indexed lookup
--    instead of an ILIKE scan over every note.
-- 2. Pending embeddings are claimed with a lease (embedding_claimed_at), so the
--    request-time worker and a scheduled worker never embed the same note
--    twice, and notes whose worker died are retried after the lease expires.
-- 3. Service-role variants of consume_credits/refund_credits let the
--    scheduled worker charge the note's owner.

begin;

-- ---------------------------------------------------------------------------
-- 1. note_links
-- ---------------------------------------------------------------------------

create table if not exists public.note_links (
  source_id uuid not null references public.notes (id) on delete cascade,
  target_id uuid not null references public.notes (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (source_id, target_id)
);

create index if not exists note_links_target_idx
  on public.note_links (target_id);

alter table public.note_links enable row level security;

drop policy if exists "Users read their own note links" on public.note_links;
create policy "Users read their own note links"
  on public.note_links for select
  to authenticated
  using (user_id = (select auth.uid()));

-- Only the trigger writes links.
revoke insert, update, delete on table public.note_links from anon, authenticated;
grant select on table public.note_links to authenticated;

-- Distinct note ids referenced as [[uuid]] or [[uuid|label]] in text.
create or replace function public.extract_note_link_ids(p_content text)
returns uuid[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(distinct m[1]::uuid), '{}')
    from regexp_matches(
      coalesce(p_content, ''),
      '\[\[\s*([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\s*(?:\|[^\]]*)?\]\]',
      'g'
    ) as m;
$$;

-- Rebuilds one note's outgoing links. Links only to the same user's notes.
create or replace function public.sync_note_links()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.note_links where source_id = new.id;

  insert into public.note_links (source_id, target_id, user_id)
  select new.id, n.id, new.user_id
    from public.notes n
   where n.id = any (public.extract_note_link_ids(new.content))
     and n.user_id = new.user_id
     and n.id <> new.id
  on conflict do nothing;

  return null;
end;
$$;

drop trigger if exists notes_sync_links on public.notes;
create trigger notes_sync_links
  after insert or update of content on public.notes
  for each row execute function public.sync_note_links();

revoke all on function public.sync_note_links() from public, anon, authenticated;

-- Backfill links for existing notes.
insert into public.note_links (source_id, target_id, user_id)
select s.id, t.id, s.user_id
  from public.notes s
  join public.notes t
    on t.id = any (public.extract_note_link_ids(s.content))
   and t.user_id = s.user_id
   and t.id <> s.id
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 2. Embedding queue lease
-- ---------------------------------------------------------------------------

alter table public.notes
  add column if not exists embedding_claimed_at timestamptz;

-- An edit invalidates any in-flight claim: the worker's write is conditional
-- on the old content and will be discarded, so the new content must be
-- claimable right away instead of after the lease expires.
create or replace function public.release_embedding_claim_on_edit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.content is distinct from old.content then
    new.embedding_claimed_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists notes_release_embedding_claim on public.notes;
create trigger notes_release_embedding_claim
  before update of content on public.notes
  for each row execute function public.release_embedding_claim_on_edit();

create index if not exists notes_pending_claim_idx
  on public.notes (created_at)
  where embedding_status = 'pending' and embedding is null;

-- Claims up to p_limit pending notes, oldest first, skipping notes another
-- worker holds a live lease on. Signed-in users claim only their own notes;
-- the service role (scheduled worker) claims across users.
create or replace function public.claim_pending_embeddings(
  p_limit integer default 8,
  p_lease_seconds integer default 600
)
returns table (id uuid, user_id uuid, content text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_is_service boolean := coalesce(auth.role(), '') = 'service_role';
begin
  if v_uid is null and not v_is_service then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  return query
  with picked as (
    select n.id
      from public.notes n
     where n.embedding_status = 'pending'
       and n.embedding is null
       and (v_is_service or n.user_id = v_uid)
       and (n.embedding_claimed_at is null
            or n.embedding_claimed_at < now() - make_interval(secs => p_lease_seconds))
     order by n.created_at
     limit least(greatest(coalesce(p_limit, 8), 1), 100)
     for update skip locked
  )
  update public.notes n
     set embedding_claimed_at = now()
    from picked
   where n.id = picked.id
  returning n.id, n.user_id, n.content;
end;
$$;

revoke all on function public.claim_pending_embeddings(integer, integer) from public, anon;
grant execute on function public.claim_pending_embeddings(integer, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Credits charged by the scheduled worker (service role only)
-- ---------------------------------------------------------------------------

create or replace function public.consume_credits_for(
  p_user_id uuid,
  p_amount integer default 1,
  p_reason text default 'ai'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_tier text;
  v_used integer;
  v_start timestamptz;
  v_limit integer;
  v_entry_id uuid;
begin
  if p_user_id is null then
    raise exception 'User required' using errcode = '22023';
  end if;
  if p_amount is null or p_amount < 1 or p_amount > 1000 then
    raise exception 'Invalid credit amount' using errcode = '22023';
  end if;

  select p.tier::text, coalesce(p.credits_used, 0), p.billing_start_date
    into v_tier, v_used, v_start
    from public.profiles p
   where p.id = p_user_id
   for update;

  if not found then
    raise exception 'Profile not found' using errcode = 'P0002';
  end if;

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
   where id = p_user_id;

  insert into public.credit_ledger (user_id, amount, reason)
  values (p_user_id, p_amount, left(coalesce(p_reason, 'ai'), 64))
  returning id into v_entry_id;

  return v_entry_id;
end;
$$;

create or replace function public.refund_credits_for(p_user_id uuid, p_entry_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_amount integer;
  v_created timestamptz;
  v_start timestamptz;
begin
  if p_user_id is null or p_entry_id is null then
    return false;
  end if;

  select p.billing_start_date
    into v_start
    from public.profiles p
   where p.id = p_user_id
   for update;

  update public.credit_ledger l
     set refunded_at = now()
   where l.id = p_entry_id
     and l.user_id = p_user_id
     and l.refunded_at is null
  returning l.amount, l.created_at into v_amount, v_created;

  if v_amount is null then
    return false;
  end if;

  if v_start is not null and v_created < v_start then
    return true;
  end if;

  update public.profiles
     set credits_used = greatest(coalesce(credits_used, 0) - v_amount, 0)
   where id = p_user_id;

  return true;
end;
$$;

revoke all on function public.consume_credits_for(uuid, integer, text) from public, anon, authenticated;
revoke all on function public.refund_credits_for(uuid, uuid) from public, anon, authenticated;
grant execute on function public.consume_credits_for(uuid, integer, text) to service_role;
grant execute on function public.refund_credits_for(uuid, uuid) to service_role;

commit;
