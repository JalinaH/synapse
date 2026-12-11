-- Row-level security and billing tests (pgTAP).
--
-- Run without Docker (CI does this):
--   pnpm test:db             -- PGlite + supabase/tests/base-schema.stub.sql
--
-- Or against a local Supabase stack:
--   supabase start && supabase db reset && supabase test db
--
-- NOTE: the base tables (notes, profiles) and their RLS policies were created
-- outside this repo. Until they are committed as a migration
-- (`supabase db pull`), `pnpm test:db` uses a stub of them and a fresh local
-- Supabase stack cannot run these tests.

begin;

create extension if not exists pgtap with schema extensions;

select plan(22);

-- --- Fixtures -------------------------------------------------------------

insert into auth.users (id, email)
values
  ('11111111-1111-1111-1111-111111111111', 'alice@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'bob@example.test')
on conflict (id) do nothing;

-- Profiles may already exist via the auth trigger; normalise them.
insert into public.profiles (id, tier, credits_used, billing_start_date)
values
  ('11111111-1111-1111-1111-111111111111', 'free', 0, now()),
  ('22222222-2222-2222-2222-222222222222', 'free', 0, now())
on conflict (id) do update
  set tier = excluded.tier,
      credits_used = excluded.credits_used,
      billing_start_date = excluded.billing_start_date;

insert into public.notes (id, user_id, content, embedding)
values
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111',
   'alice secret note', array_fill(0.1, array[768])::vector),
  ('bbbbbbbb-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222',
   'bob secret note', array_fill(0.1, array[768])::vector);

-- Act as Alice from here on.
set local role authenticated;
set local request.jwt.claims to
  '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

-- --- Notes isolation --------------------------------------------------------

select results_eq(
  $$ select content from public.notes order by content $$,
  $$ values ('alice secret note') $$,
  'A user can only read their own notes'
);

select is(
  (select count(*)::int from public.match_notes(array_fill(0.1, array[768])::vector, 0.0, 10)),
  1,
  'match_notes returns only the caller''s notes'
);

select is(
  (select content from public.match_notes(array_fill(0.1, array[768])::vector, 0.0, 10) limit 1),
  'alice secret note',
  'match_notes never returns another user''s note'
);

update public.notes set content = 'hacked'
 where id = 'bbbbbbbb-0000-0000-0000-000000000001';
reset role;
select is(
  (select content from public.notes where id = 'bbbbbbbb-0000-0000-0000-000000000001'),
  'bob secret note',
  'A user cannot update another user''s note'
);
set local role authenticated;

-- --- Billing columns are not client-writable --------------------------------

select throws_ok(
  $$ update public.profiles set tier = 'ultra'
      where id = '11111111-1111-1111-1111-111111111111' $$,
  '42501',
  null,
  'A user cannot change their own tier'
);

select throws_ok(
  $$ update public.profiles set credits_used = 0
      where id = '11111111-1111-1111-1111-111111111111' $$,
  '42501',
  null,
  'A user cannot reset their own credits'
);

select lives_ok(
  $$ update public.profiles set first_name = 'Alice'
      where id = '11111111-1111-1111-1111-111111111111' $$,
  'A user can still edit their display name'
);

select throws_ok(
  $$ insert into public.credit_ledger (user_id, amount)
     values ('11111111-1111-1111-1111-111111111111', 1) $$,
  '42501',
  null,
  'A user cannot write to the credit ledger'
);

-- --- consume_credits / refund_credits ---------------------------------------

select isnt(public.consume_credits(1, 'test'), null, 'consume_credits returns a ledger id');

reset role;
select is(
  (select credits_used from public.profiles where id = '11111111-1111-1111-1111-111111111111'),
  1,
  'consume_credits charges the caller'
);
update public.profiles set credits_used = 1000
 where id = '11111111-1111-1111-1111-111111111111';
set local role authenticated;

select throws_like(
  $$ select public.consume_credits(1, 'test') $$,
  '%Monthly AI credit limit (1000)%',
  'consume_credits enforces the free plan limit'
);

-- Refund the earlier charge once; a second refund must do nothing.
select ok(
  public.refund_credits(
    (select id from public.credit_ledger
      where user_id = '11111111-1111-1111-1111-111111111111' limit 1)
  ),
  'A user can refund their own charge'
);

select ok(
  not public.refund_credits(
    (select id from public.credit_ledger
      where user_id = '11111111-1111-1111-1111-111111111111' limit 1)
  ),
  'The same charge cannot be refunded twice'
);

reset role;
select is(
  (select credits_used from public.profiles where id = '11111111-1111-1111-1111-111111111111'),
  999,
  'Refunds return exactly the amount charged'
);


-- --- note_links (trigger-maintained backlinks) ------------------------------

-- Alice links to her own note and tries to link to Bob's.
insert into public.notes (id, user_id, content)
values
  ('aaaaaaaa-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111',
   'see [[aaaaaaaa-0000-0000-0000-000000000001]] and [[bbbbbbbb-0000-0000-0000-000000000001]]');

select results_eq(
  $$ select target_id::text from public.note_links
      where source_id = 'aaaaaaaa-0000-0000-0000-000000000002' $$,
  $$ values ('aaaaaaaa-0000-0000-0000-000000000001') $$,
  'The trigger links only to the author''s own notes'
);

update public.notes set content = 'no links any more'
 where id = 'aaaaaaaa-0000-0000-0000-000000000002';
select is(
  (select count(*)::int from public.note_links
    where source_id = 'aaaaaaaa-0000-0000-0000-000000000002'),
  0,
  'Editing a note rebuilds its links'
);

set local role authenticated;
set local request.jwt.claims to
  '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select throws_ok(
  $$ insert into public.note_links (source_id, target_id, user_id)
     values ('aaaaaaaa-0000-0000-0000-000000000001',
             'bbbbbbbb-0000-0000-0000-000000000001',
             '11111111-1111-1111-1111-111111111111') $$,
  '42501',
  null,
  'A user cannot write note_links directly'
);

-- --- Embedding queue claims -------------------------------------------------

reset role;
insert into public.notes (id, user_id, content, embedding_status)
values
  ('aaaaaaaa-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111',
   'alice pending', 'pending'),
  ('bbbbbbbb-0000-0000-0000-000000000003', '22222222-2222-2222-2222-222222222222',
   'bob pending', 'pending');
set local role authenticated;
set local request.jwt.claims to
  '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select results_eq(
  $$ select content from public.claim_pending_embeddings(10) order by content $$,
  $$ values ('alice pending'), ('no links any more') $$,
  'A user claims only their own pending notes'
);

select is(
  (select count(*)::int from public.claim_pending_embeddings(10)),
  0,
  'A claimed note is not handed out again while its lease is live'
);

reset role;
update public.notes set content = 'alice pending, edited'
 where id = 'aaaaaaaa-0000-0000-0000-000000000003';
select is(
  (select embedding_claimed_at from public.notes
    where id = 'aaaaaaaa-0000-0000-0000-000000000003'),
  null,
  'Editing a note releases its claim'
);

set local role authenticated;
select throws_ok(
  $$ select public.consume_credits_for('22222222-2222-2222-2222-222222222222', 1, 'test') $$,
  '42501',
  null,
  'A user cannot charge another user''s credits'
);

select throws_ok(
  $$ select public.refund_credits_for('22222222-2222-2222-2222-222222222222', gen_random_uuid()) $$,
  '42501',
  null,
  'A user cannot call the service-role refund'
);

select * from finish();
rollback;
