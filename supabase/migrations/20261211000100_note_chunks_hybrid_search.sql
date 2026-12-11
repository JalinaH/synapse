-- Audit P2 (AI and RAG items 1, 4, 5): chunked notes and hybrid search.
--
-- Notes were embedded as one vector, so the tail of a long note was ignored
-- and keyword fallback scanned 200 notes in JavaScript. Now:
--   * each note is split into chunks, each with its own embedding;
--   * every chunk has a full-text vector (the 'simple' configuration, so
--     non-English notes work, audit B14);
--   * match_note_chunks merges vector and full-text rankings with
--     reciprocal rank fusion (RRF).
-- notes.embedding is kept (the normalized mean of its chunks) for
-- match_notes, which powers "related notes".

begin;

create table if not exists public.note_chunks (
  id uuid primary key default gen_random_uuid(),
  note_id uuid not null references public.notes (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  chunk_index integer not null,
  content text not null,
  embedding extensions.vector(768) not null,
  fts tsvector generated always as (to_tsvector('simple', content)) stored,
  created_at timestamptz not null default now(),
  unique (note_id, chunk_index)
);

create index if not exists note_chunks_user_idx on public.note_chunks (user_id);
create index if not exists note_chunks_fts_idx on public.note_chunks using gin (fts);
create index if not exists note_chunks_embedding_idx
  on public.note_chunks using hnsw (embedding extensions.vector_cosine_ops);

alter table public.note_chunks enable row level security;

drop policy if exists "Users read their own note chunks" on public.note_chunks;
create policy "Users read their own note chunks"
  on public.note_chunks for select
  to authenticated
  using (user_id = (select auth.uid()));

-- Chunks are written only by store_note_embeddings below.
revoke insert, update, delete on table public.note_chunks from anon, authenticated;
grant select on table public.note_chunks to authenticated;

-- An edited note's chunks describe old text; drop them until it is re-indexed.
create or replace function public.drop_stale_note_chunks()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.content is distinct from old.content then
    delete from public.note_chunks where note_id = new.id;
  end if;
  return null;
end;
$$;

drop trigger if exists notes_drop_stale_chunks on public.notes;
create trigger notes_drop_stale_chunks
  after update of content on public.notes
  for each row execute function public.drop_stale_note_chunks();

revoke all on function public.drop_stale_note_chunks() from public, anon, authenticated;

-- Backfill: every already-indexed note becomes one chunk with its existing
-- vector, so search keeps working without re-embedding (and re-charging)
-- anyone. Notes are split into proper chunks the next time they are indexed.
insert into public.note_chunks (note_id, user_id, chunk_index, content, embedding)
select n.id, n.user_id, 0, n.content, n.embedding
  from public.notes n
 where n.embedding is not null
   and not exists (select 1 from public.note_chunks c where c.note_id = n.id)
on conflict (note_id, chunk_index) do nothing;

-- Stores a note's chunks and summary vector in one transaction, but only if
-- the note still has the content that was embedded and is not yet indexed.
-- Returns false (and writes nothing) otherwise.
--   p_chunks: [{"content": "...", "embedding": [..768 floats..]}, ...]
create or replace function public.store_note_embeddings(
  p_note_id uuid,
  p_content text,
  p_embedding extensions.vector(768),
  p_chunks jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_is_service boolean := coalesce(auth.role(), '') = 'service_role';
  v_owner uuid;
begin
  if v_uid is null and not v_is_service then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if jsonb_typeof(p_chunks) <> 'array' or jsonb_array_length(p_chunks) = 0 then
    raise exception 'At least one chunk is required' using errcode = '22023';
  end if;

  update public.notes n
     set embedding = p_embedding,
         embedding_status = 'indexed',
         embedding_error = null,
         embedding_claimed_at = null
   where n.id = p_note_id
     and n.content = p_content
     and n.embedding is null
     and (v_is_service or n.user_id = v_uid)
  returning n.user_id into v_owner;

  if v_owner is null then
    return false;
  end if;

  delete from public.note_chunks where note_id = p_note_id;

  insert into public.note_chunks (note_id, user_id, chunk_index, content, embedding)
  select p_note_id,
         v_owner,
         (c.ordinality - 1)::integer,
         c.value->>'content',
         (c.value->'embedding')::text::extensions.vector(768)
    from jsonb_array_elements(p_chunks) with ordinality as c;

  return true;
end;
$$;

revoke all on function public.store_note_embeddings(uuid, text, extensions.vector, jsonb) from public, anon;
grant execute on function public.store_note_embeddings(uuid, text, extensions.vector, jsonb)
  to authenticated, service_role;

-- Hybrid retrieval over the caller's chunks. Each side contributes its top
-- candidates; RRF score = sum of 1 / (k + rank). Vector candidates must clear
-- match_threshold so unrelated notes do not fill the context just because
-- they are the nearest; full-text matches always count. similarity is the
-- chunk's cosine similarity to the query, for display.
create or replace function public.match_note_chunks(
  query_embedding extensions.vector(768),
  query_text text,
  match_threshold double precision default 0.3,
  match_count integer default 8,
  candidate_count integer default 40,
  rrf_k integer default 60
)
returns table (
  chunk_id uuid,
  note_id uuid,
  chunk_index integer,
  content text,
  similarity double precision,
  score double precision
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  with params as (
    select least(greatest(coalesce(match_count, 8), 1), 50) as match_count,
           least(greatest(coalesce(candidate_count, 40), 1), 200) as candidate_count,
           greatest(coalesce(rrf_k, 60), 1) as rrf_k,
           websearch_to_tsquery('simple', coalesce(query_text, '')) as query
  ),
  vector_hits as (
    select c.id, row_number() over (order by c.embedding <=> query_embedding) as rank
      from public.note_chunks c
     where c.user_id = auth.uid()
       and 1 - (c.embedding <=> query_embedding) > coalesce(match_threshold, 0)
     order by c.embedding <=> query_embedding
     limit (select candidate_count from params)
  ),
  text_hits as (
    select c.id,
           row_number() over (order by ts_rank_cd(c.fts, p.query) desc) as rank
      from public.note_chunks c, params p
     where c.user_id = auth.uid()
       and c.fts @@ p.query
     order by ts_rank_cd(c.fts, p.query) desc
     limit (select candidate_count from params)
  ),
  fused as (
    select coalesce(v.id, t.id) as id,
           coalesce(1.0 / ((select rrf_k from params) + v.rank), 0)
         + coalesce(1.0 / ((select rrf_k from params) + t.rank), 0) as score
      from vector_hits v
      full outer join text_hits t on t.id = v.id
  )
  select c.id,
         c.note_id,
         c.chunk_index,
         c.content,
         1 - (c.embedding <=> query_embedding) as similarity,
         f.score
    from fused f
    join public.note_chunks c on c.id = f.id
   order by f.score desc
   limit (select match_count from params);
$$;

revoke all on function public.match_note_chunks(extensions.vector, text, double precision, integer, integer, integer) from public, anon;
grant execute on function public.match_note_chunks(extensions.vector, text, double precision, integer, integer, integer)
  to authenticated;

commit;
