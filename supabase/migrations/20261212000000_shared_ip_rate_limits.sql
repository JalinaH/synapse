-- Shared, per-IP rate limiting for sign-in and sign-up.
--
-- check_rate_limit (20261210000000) keys on auth.uid(), which does not exist
-- before sign-in, so the auth actions kept an in-memory per-process limiter:
-- every server instance had its own counter and a cold start reset it. This
-- keeps one fixed-window counter per (client key, bucket) in Postgres.
--
-- Only the service role may call it. The key is derived from the client IP on
-- the server; if anon could call it, anyone could exhaust another IP's quota
-- and lock that address out of sign-in. The key is an HMAC of the IP, never
-- the raw address.

begin;

create table if not exists public.ip_rate_limits (
  key_hash text not null,
  bucket text not null,
  window_start timestamptz not null default now(),
  request_count integer not null default 0,
  primary key (key_hash, bucket)
);

alter table public.ip_rate_limits enable row level security;
-- No policies: only the function below touches this table.
revoke all on table public.ip_rate_limits from anon, authenticated;

create index if not exists ip_rate_limits_window_idx
  on public.ip_rate_limits (window_start);

-- Records one request for p_key_hash and returns true if it is within
-- p_max_requests per p_window_seconds.
create or replace function public.check_ip_rate_limit(
  p_key_hash text,
  p_bucket text,
  p_max_requests integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$'
     or p_bucket is null or length(p_bucket) = 0 or length(p_bucket) > 32
     or p_max_requests is null or p_max_requests < 1
     or p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'Invalid rate limit arguments' using errcode = '22023';
  end if;

  insert into public.ip_rate_limits as r (key_hash, bucket, window_start, request_count)
  values (p_key_hash, p_bucket, now(), 1)
  on conflict (key_hash, bucket) do update
    set request_count = case
          when r.window_start <= now() - make_interval(secs => p_window_seconds) then 1
          else r.request_count + 1
        end,
        window_start = case
          when r.window_start <= now() - make_interval(secs => p_window_seconds) then now()
          else r.window_start
        end
  returning r.request_count into v_count;

  -- One row per address would otherwise accumulate forever. Windows are at
  -- most a day, so older rows are dead; sweep them on ~1% of calls.
  if random() < 0.01 then
    delete from public.ip_rate_limits where window_start < now() - interval '1 day';
  end if;

  return v_count <= p_max_requests;
end;
$$;

revoke all on function public.check_ip_rate_limit(text, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.check_ip_rate_limit(text, text, integer, integer)
  to service_role;

commit;
