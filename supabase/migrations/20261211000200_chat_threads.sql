-- Audit P2: store chat threads in Postgres.
--
-- Threads lived in localStorage: they vanished when the browser was cleared,
-- did not sync across devices, hit the 5 MB quota, and the client sent the
-- history to the model (so it could forge earlier turns). Now threads and
-- messages are stored per user, and the server builds the model's history
-- from this table.

begin;

create table if not exists public.chat_threads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null default 'New thread' check (char_length(title) between 1 and 120),
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists chat_threads_user_updated_idx
  on public.chat_threads (user_id, pinned desc, updated_at desc);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.chat_threads (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) between 1 and 100000),
  -- Cited notes: [{id, content, similarity, snippet, highlight, label}].
  sources jsonb,
  -- Failed requests are kept for display but never sent to the model.
  is_error boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists chat_messages_thread_created_idx
  on public.chat_messages (thread_id, created_at);

alter table public.chat_threads enable row level security;
alter table public.chat_messages enable row level security;

drop policy if exists "Users manage their own threads" on public.chat_threads;
create policy "Users manage their own threads"
  on public.chat_threads for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "Users read their own messages" on public.chat_messages;
create policy "Users read their own messages"
  on public.chat_messages for select
  to authenticated
  using (user_id = (select auth.uid()));

-- Messages may only be added to the caller's own threads.
drop policy if exists "Users add messages to their own threads" on public.chat_messages;
create policy "Users add messages to their own threads"
  on public.chat_messages for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.chat_threads t
       where t.id = thread_id and t.user_id = (select auth.uid())
    )
  );

-- Messages are immutable; they go away with their thread.
revoke update, delete on table public.chat_messages from anon, authenticated;
grant select, insert on table public.chat_messages to authenticated;
grant select, insert, update, delete on table public.chat_threads to authenticated;

commit;
