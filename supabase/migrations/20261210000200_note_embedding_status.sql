-- Track whether each note is indexed for semantic search.
--
-- Notes are saved first and embedded later in a background job. When that job
-- failed (Gemini error, credit limit), the note silently stayed out of search
-- with no status, no retry, and nothing in the UI.
--
--   pending  - waiting to be embedded (new, edited, or waiting for credits)
--   indexed  - embedding stored; the note is searchable
--   failed   - embedding failed; the user can retry from the note page
--
-- embedding_error holds a short reason code: 'credit_limit' or 'error'.
--
-- Apply this BEFORE deploying the app code that writes embedding_status.

begin;

alter table public.notes
  add column if not exists embedding_status text not null default 'pending',
  add column if not exists embedding_error text;

alter table public.notes
  drop constraint if exists notes_embedding_status_check;
alter table public.notes
  add constraint notes_embedding_status_check
  check (embedding_status in ('pending', 'indexed', 'failed'));

update public.notes
   set embedding_status = case when embedding is null then 'pending' else 'indexed' end,
       embedding_error = null;

-- The background job looks up a user's oldest pending notes.
create index if not exists notes_user_pending_idx
  on public.notes (user_id, created_at)
  where embedding_status = 'pending';

commit;
