-- Make match_notes return only the calling user's notes.
--
-- The app calls match_notes from chat, search and the note page with the
-- user's own session, and passes no user id. Its definition was never
-- committed to this repo, so nothing guaranteed it filters by owner: if it
-- was created as SECURITY DEFINER (common in pgvector tutorials), it would
-- bypass RLS on notes and leak other users' notes into chat context.
--
-- This replaces it with a SECURITY INVOKER function that also filters by
-- auth.uid() explicitly, so it is safe even if RLS on notes is changed.
-- Callers use: id, content, similarity.

begin;

-- Drop every existing overload, whatever its exact parameter types.
do $$
declare
  fn regprocedure;
begin
  for fn in
    select p.oid::regprocedure
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname = 'match_notes'
  loop
    execute format('drop function %s', fn);
  end loop;
end;
$$;

create function public.match_notes(
  query_embedding vector(768),
  match_threshold double precision,
  match_count integer
)
returns table (
  id uuid,
  content text,
  similarity double precision
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select
    n.id,
    n.content,
    1 - (n.embedding <=> query_embedding) as similarity
  from public.notes n
  where n.user_id = auth.uid()
    and n.embedding is not null
    and 1 - (n.embedding <=> query_embedding) > match_threshold
  order by n.embedding <=> query_embedding
  limit least(greatest(match_count, 1), 50);
$$;

revoke all on function public.match_notes(vector, double precision, integer) from public, anon;
grant execute on function public.match_notes(vector, double precision, integer) to authenticated;

commit;
