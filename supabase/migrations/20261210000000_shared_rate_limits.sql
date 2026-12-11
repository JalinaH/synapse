-- Shared, per-user rate limiting.
--
-- The app's limiter was an in-memory Map per server process, so on Vercel or
-- any multi-instance host each instance had its own counters and cold starts
-- reset them. This keeps one fixed-window counter per (user, bucket) in
-- Postgres and updates it atomically.
--
-- The key is always auth.uid(), never a client-supplied value, so a user can
-- only ever consume their own quota.

begin;

create table if not exists public.rate_limits (
  user_id uuid not null references auth.users (id) on delete cascade,
  bucket text not null,
  window_start timestamptz not null default now(),
  request_count integer not null default 0,
  primary key (user_id, bucket)
);

alter table public.rate_limits enable row level security;
-- No policies: only the SECURITY DEFINER function below touches this table.
revoke all on table public.rate_limits from anon, authenticated;

-- Records one request for the calling user and returns true if it is within
-- p_max_requests per p_window_seconds.
create or replace function public.check_rate_limit(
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
  v_uid uuid := auth.uid();
  v_count integer;
begin
  if v_uid is null then
    return false;
  end if;

  if p_bucket is null or length(p_bucket) = 0 or length(p_bucket) > 32
     or p_max_requests is null or p_max_requests < 1
     or p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'Invalid rate limit arguments' using errcode = '22023';
  end if;

  insert into public.rate_limits as r (user_id, bucket, window_start, request_count)
  values (v_uid, p_bucket, now(), 1)
  on conflict (user_id, bucket) do update
    set request_count = case
          when r.window_start <= now() - make_interval(secs => p_window_seconds) then 1
          else r.request_count + 1
        end,
        window_start = case
          when r.window_start <= now() - make_interval(secs => p_window_seconds) then now()
          else r.window_start
        end
  returning r.request_count into v_count;

  return v_count <= p_max_requests;
end;
$$;

revoke all on function public.check_rate_limit(text, integer, integer) from public, anon;
grant execute on function public.check_rate_limit(text, integer, integer) to authenticated;

commit;
