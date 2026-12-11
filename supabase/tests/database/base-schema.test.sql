-- Base schema tests (pgTAP): the sign-up profile trigger and the RLS policies
-- on notes and profiles from 20261208000000_base_schema.sql.
--
--   pnpm test:db   (or `supabase test db` against a local stack)

begin;

create extension if not exists pgtap with schema extensions;

select plan(14);

-- --- Policy set -------------------------------------------------------------

select policies_are(
  'public', 'notes',
  array[
    'Users can read their own notes',
    'Users can create their own notes',
    'Users can update their own notes',
    'Users can delete their own notes'
  ],
  'notes has exactly the reviewed policies'
);

select policies_are(
  'public', 'profiles',
  array['Users can read their own profile', 'Users can update their own profile'],
  'profiles has exactly the reviewed policies'
);

-- --- Sign-up trigger --------------------------------------------------------

insert into auth.users (id, email, raw_user_meta_data)
values
  ('11111111-1111-1111-1111-111111111111', 'alice@example.test',
   '{"first_name": " Alice ", "last_name": "Liddell"}'),
  ('22222222-2222-2222-2222-222222222222', 'bob@example.test', '{}');

select results_eq(
  $$ select email, first_name, last_name, tier, credits_used
       from public.profiles where id = '11111111-1111-1111-1111-111111111111' $$,
  $$ values ('alice@example.test'::text, 'Alice'::text, 'Liddell'::text, 'free'::text, 0) $$,
  'Signing up creates a free profile from the sign-up metadata'
);

select is(
  (select first_name from public.profiles where id = '22222222-2222-2222-2222-222222222222'),
  null,
  'Missing sign-up names are stored as null'
);

select isnt(
  (select billing_start_date from public.profiles where id = '22222222-2222-2222-2222-222222222222'),
  null,
  'A new profile starts its billing cycle'
);

insert into public.notes (id, user_id, content)
values ('bbbbbbbb-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'bob note');

-- --- Act as Alice -----------------------------------------------------------

set local role authenticated;
set local request.jwt.claims to
  '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select results_eq(
  $$ select id from public.profiles $$,
  $$ values ('11111111-1111-1111-1111-111111111111'::uuid) $$,
  'A user can only read their own profile'
);

select lives_ok(
  $$ insert into public.notes (id, content)
     values ('aaaaaaaa-0000-0000-0000-000000000001', 'alice note') $$,
  'A user can create a note; user_id defaults to the caller'
);

select throws_ok(
  $$ insert into public.notes (user_id, content)
     values ('22222222-2222-2222-2222-222222222222', 'planted') $$,
  '42501',
  null,
  'A user cannot create a note owned by someone else'
);

select throws_ok(
  $$ update public.notes set user_id = '22222222-2222-2222-2222-222222222222'
      where id = 'aaaaaaaa-0000-0000-0000-000000000001' $$,
  '42501',
  null,
  'A user cannot hand their note to someone else'
);

select is_empty(
  $$ delete from public.notes where id = 'bbbbbbbb-0000-0000-0000-000000000001' returning id $$,
  'A user cannot delete another user''s note'
);

select is_empty(
  $$ update public.profiles set first_name = 'Mallory'
      where id = '22222222-2222-2222-2222-222222222222' returning id $$,
  'A user cannot edit another user''s profile'
);

select isnt_empty(
  $$ delete from public.notes where id = 'aaaaaaaa-0000-0000-0000-000000000001' returning id $$,
  'A user can delete their own note'
);

reset role;

select is(
  (select count(*)::int from public.notes where user_id = '22222222-2222-2222-2222-222222222222'),
  1,
  'Another user''s note survives'
);

-- --- Anonymous visitors -----------------------------------------------------

set local role anon;

select throws_ok(
  $$ select * from public.notes $$,
  '42501',
  null,
  'Anonymous visitors cannot read notes'
);

reset role;

select * from finish();
rollback;
