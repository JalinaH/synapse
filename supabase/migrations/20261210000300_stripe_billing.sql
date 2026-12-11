-- Stripe subscription state on profiles.
--
-- Only the Stripe webhook (using the service-role key) writes these columns.
-- Clients already have no UPDATE privilege on profiles except first_name and
-- last_name (see 20261209000000_lock_down_profile_billing.sql), so they cannot
-- change their own tier or subscription.

begin;

alter table public.profiles
  add column if not exists stripe_customer_id text,
  add column if not exists stripe_subscription_id text,
  add column if not exists subscription_status text,
  add column if not exists subscription_current_period_end timestamptz;

create unique index if not exists profiles_stripe_customer_id_key
  on public.profiles (stripe_customer_id)
  where stripe_customer_id is not null;

commit;
