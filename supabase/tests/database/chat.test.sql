-- Chat threads and messages (pgTAP). Run with `pnpm test:db`.

begin;

create extension if not exists pgtap with schema extensions;

select plan(7);

insert into auth.users (id, email)
values
  ('11111111-1111-1111-1111-111111111111', 'alice@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'bob@example.test')
on conflict (id) do nothing;

insert into public.chat_threads (id, user_id, title)
values
  ('bbbbbbbb-0000-0000-0000-00000000000b', '22222222-2222-2222-2222-222222222222', 'Bob thread');
insert into public.chat_messages (thread_id, user_id, role, content)
values
  ('bbbbbbbb-0000-0000-0000-00000000000b', '22222222-2222-2222-2222-222222222222', 'user', 'bob secret');

set local role authenticated;
set local request.jwt.claims to
  '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select lives_ok(
  $$ insert into public.chat_threads (id, title)
     values ('aaaaaaaa-0000-0000-0000-00000000000a', 'Alice thread') $$,
  'A user can create a thread (owner defaults to the caller)'
);

select lives_ok(
  $$ insert into public.chat_messages (thread_id, role, content)
     values ('aaaaaaaa-0000-0000-0000-00000000000a', 'user', 'hello') $$,
  'A user can add a message to their own thread'
);

select results_eq(
  $$ select title from public.chat_threads $$,
  $$ values ('Alice thread') $$,
  'A user sees only their own threads'
);

select is(
  (select count(*)::int from public.chat_messages where content = 'bob secret'),
  0,
  'A user cannot read another user''s messages'
);

select throws_ok(
  $$ insert into public.chat_messages (thread_id, role, content)
     values ('bbbbbbbb-0000-0000-0000-00000000000b', 'user', 'intrusion') $$,
  '42501',
  null,
  'A user cannot add messages to another user''s thread'
);

select throws_ok(
  $$ update public.chat_messages set content = 'edited' $$,
  '42501',
  null,
  'Messages cannot be edited'
);

delete from public.chat_threads where id = 'aaaaaaaa-0000-0000-0000-00000000000a';
select is(
  (select count(*)::int from public.chat_messages),
  0,
  'Deleting a thread deletes its messages'
);

select * from finish();
rollback;
