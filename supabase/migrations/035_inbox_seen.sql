-- Comment and DM alerts in the everydrop app (everydrop-app?action=inbox_check).
-- Only a hash of each RobinReach comment/message id is kept, so each one pushes once;
-- comment and DM text is read live from RobinReach and never stored. Rows drop off after 30 days.
create table if not exists public.inbox_seen (
  id text primary key,            -- sha-256 (truncated) of the RobinReach external_id
  thread_id text,
  kind text check (kind in ('comment', 'dm')),
  posted_at timestamptz,
  seen_at timestamptz not null default now()
);
create index if not exists inbox_seen_seen_at on public.inbox_seen (seen_at);
alter table public.inbox_seen enable row level security; -- service role only, no policies

select cron.unschedule('everydrop-inbox-check') where exists (select 1 from cron.job where jobname = 'everydrop-inbox-check');
select cron.schedule('everydrop-inbox-check', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/everydrop-app?action=inbox_check',
    headers := jsonb_build_object('content-type','application/json','x-everydrop-token', (select token from public.notif_config where id = 1)),
    body := '{}'::jsonb, timeout_milliseconds := 60000)
$$);
