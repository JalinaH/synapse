-- Distinct tags of the calling user's notes.
--
-- The notes library used to download the tags column of every note to build
-- its tag filter and note count. PostgREST caps responses at 1,000 rows by
-- default, so users with more notes saw a wrong count and missing tags, and
-- the payload grew with every note.

create or replace function public.user_note_tags()
returns table (tag text)
language sql
stable
security invoker
set search_path = ''
as $$
  select distinct t.tag
    from public.notes n
    cross join lateral unnest(coalesce(n.tags, '{}'::text[])) as t(tag)
   where n.user_id = auth.uid()
     and t.tag <> ''
   order by t.tag;
$$;

revoke all on function public.user_note_tags() from public, anon;
grant execute on function public.user_note_tags() to authenticated;

-- Speeds up the per-user, newest-first queries used across the app.
create index if not exists notes_user_id_created_at_idx
  on public.notes (user_id, created_at desc);

-- Speeds up the library's tag filter (tags @> array[...]).
create index if not exists notes_tags_gin_idx
  on public.notes using gin (tags);
