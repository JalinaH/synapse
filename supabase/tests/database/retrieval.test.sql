-- Chunked notes and hybrid search (pgTAP). Run with `pnpm test:db`.

begin;

create extension if not exists pgtap with schema extensions;

select plan(11);

-- --- Fixtures -------------------------------------------------------------

insert into auth.users (id, email)
values
  ('11111111-1111-1111-1111-111111111111', 'alice@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'bob@example.test')
on conflict (id) do nothing;

insert into public.profiles (id, tier, credits_used, billing_start_date)
values
  ('11111111-1111-1111-1111-111111111111', 'free', 0, now()),
  ('22222222-2222-2222-2222-222222222222', 'free', 0, now())
on conflict (id) do nothing;

-- Alice: one pending note. Bob: one pending note with the same wording.
insert into public.notes (id, user_id, content)
values
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111',
   'Rust ownership and the borrow checker'),
  ('bbbbbbbb-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222',
   'Rust ownership and the borrow checker');

-- Helpers: a "flat" vector, and one pointing along the first axis only.
create temporary table vec as
select array_fill(0.1, array[768])::extensions.vector(768) as flat,
       (array[1.0] || array_fill(0.0, array[767]))::extensions.vector(768) as axis;
grant select on vec to authenticated;

set local role authenticated;
set local request.jwt.claims to
  '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

-- --- store_note_embeddings ---------------------------------------------------

select ok(
  public.store_note_embeddings(
    'aaaaaaaa-0000-0000-0000-000000000001',
    'Rust ownership and the borrow checker',
    (select flat from vec),
    jsonb_build_array(
      jsonb_build_object('content', 'Rust ownership', 'embedding', (select flat from vec)::text::jsonb),
      jsonb_build_object('content', 'the borrow checker', 'embedding', (select flat from vec)::text::jsonb)
    )
  ),
  'store_note_embeddings stores chunks for the caller''s note'
);

select results_eq(
  $$ select chunk_index, content from public.note_chunks order by chunk_index $$,
  $$ values (0, 'Rust ownership'), (1, 'the borrow checker') $$,
  'Chunks are stored in order and visible to their owner'
);

select is(
  (select embedding_status from public.notes where id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  'indexed',
  'Storing chunks marks the note indexed'
);

select ok(
  not public.store_note_embeddings(
    'aaaaaaaa-0000-0000-0000-000000000001',
    'Rust ownership and the borrow checker',
    (select flat from vec),
    jsonb_build_array(jsonb_build_object('content', 'x', 'embedding', (select flat from vec)::text::jsonb))
  ),
  'An already-indexed note is not overwritten'
);

select ok(
  not public.store_note_embeddings(
    'bbbbbbbb-0000-0000-0000-000000000001',
    'Rust ownership and the borrow checker',
    (select flat from vec),
    jsonb_build_array(jsonb_build_object('content', 'x', 'embedding', (select flat from vec)::text::jsonb))
  ),
  'A user cannot store chunks for another user''s note'
);

select throws_ok(
  $$ insert into public.note_chunks (note_id, user_id, chunk_index, content, embedding)
     values ('aaaaaaaa-0000-0000-0000-000000000001',
             '11111111-1111-1111-1111-111111111111', 9, 'forged',
             array_fill(0.1, array[768])::extensions.vector(768)) $$,
  '42501',
  null,
  'A user cannot write chunks directly'
);

-- --- match_note_chunks -------------------------------------------------------

select is(
  (select count(*)::int
     from public.match_note_chunks((select flat from vec), 'unrelated words', 0.3, 10)),
  2,
  'Vector matches above the threshold are returned'
);

select results_eq(
  $$ select content
       from public.match_note_chunks((select axis from vec), 'borrow', 0.3, 10) $$,
  $$ values ('the borrow checker') $$,
  'A full-text match is returned even when its vector is far from the query'
);

select is(
  (select count(*)::int
     from public.match_note_chunks((select axis from vec), 'nothing matches', 0.3, 10)),
  0,
  'Nothing is returned when neither side matches'
);

-- Bob's identical note gets chunks; Alice must still see only her own.
reset role;
select public.store_note_embeddings(
  'bbbbbbbb-0000-0000-0000-000000000001',
  'Rust ownership and the borrow checker',
  (select flat from vec),
  jsonb_build_array(jsonb_build_object('content', 'bob chunk borrow', 'embedding', (select flat from vec)::text::jsonb))
) from (select set_config('request.jwt.claims', '{"role": "service_role"}', true)) s;
select set_config('request.jwt.claims',
  '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int
     from public.match_note_chunks((select flat from vec), 'borrow', 0.0, 50)
    where content like 'bob%'),
  0,
  'match_note_chunks never returns another user''s chunks'
);

-- --- Edits drop stale chunks -------------------------------------------------

update public.notes set content = 'Rewritten note', embedding = null
 where id = 'aaaaaaaa-0000-0000-0000-000000000001';

select is(
  (select count(*)::int from public.note_chunks
    where note_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  0,
  'Editing a note removes its stale chunks'
);

select * from finish();
rollback;
