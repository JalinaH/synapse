-- Shared per-IP rate limit for the auth actions (pgTAP). Run with `pnpm test:db`.

begin;

create extension if not exists pgtap with schema extensions;

select plan(8);

-- Keys are 64 lowercase hex characters (an HMAC-SHA256 of the IP).

-- --- Only the service role can call it -----------------------------------

set local role anon;
select throws_ok(
  $$ select public.check_ip_rate_limit(repeat('a', 64), 'auth', 2, 60) $$,
  '42501',
  null,
  'Anonymous visitors cannot touch another address''s quota'
);
reset role;

set local role authenticated;
set local request.jwt.claims to
  '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
select throws_ok(
  $$ select public.check_ip_rate_limit(repeat('a', 64), 'auth', 2, 60) $$,
  '42501',
  null,
  'Signed-in users cannot call it either'
);
select throws_ok(
  $$ select * from public.ip_rate_limits $$,
  '42501',
  null,
  'Clients cannot read the counters'
);
reset role;

-- --- Counting -------------------------------------------------------------

set local role service_role;

select is(public.check_ip_rate_limit(repeat('a', 64), 'auth', 2, 60), true, 'First request is allowed');
select is(public.check_ip_rate_limit(repeat('a', 64), 'auth', 2, 60), true, 'Second request is allowed');
select is(public.check_ip_rate_limit(repeat('a', 64), 'auth', 2, 60), false, 'Third request in the window is blocked');
select is(public.check_ip_rate_limit(repeat('b', 64), 'auth', 2, 60), true, 'Another address has its own quota');

select throws_ok(
  $$ select public.check_ip_rate_limit('203.0.113.7', 'auth', 2, 60) $$,
  '22023',
  null,
  'A raw IP is rejected: only hashed keys are stored'
);

reset role;

select * from finish();
rollback;
