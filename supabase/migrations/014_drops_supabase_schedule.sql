-- Run the drop tracker on Supabase's own scheduler (pg_cron + pg_net), because
-- GitHub's scheduled runs are unreliable (only 2 fired on Dec 1-2).
--
-- Free-tier budget (Supabase Free: 500,000 Edge Function invocations/month, 5 GB egress, 500 MB DB):
--   hourly collect 24 x 31 = 744 + daily digest 31 = 775 calls/month (~0.16% of the invocation quota).
--   GitHub's hourly job stays on as the keyed run (Instagram, EDMTrain, Ticketmaster keys live in
--   GitHub secrets); together still under 1,600 calls/month. Responses are a few KB each.
--   The function rate-limits each source itself, so overlapping runs are harmless.
--
-- The anon key is read from Vault (secret name 'drops_anon_key'), created once outside this file:
--   select vault.create_secret('<anon key>', 'drops_anon_key', 'anon key for cron calls to drops-collect');

create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function public.drops_call(p_mode text)
returns bigint
language sql
security definer
set search_path = public, extensions
as $$
  select net.http_post(
    url := 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/drops-collect?mode=' || p_mode,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'drops_anon_key')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
$$;
revoke all on function public.drops_call(text) from public, anon, authenticated;

-- Hourly at :37 (GitHub's keyed run is at :07).
select cron.schedule('everydrop-drops-collect', '37 * * * *', $$select public.drops_call('collect')$$);
-- Daily 12:00 UTC = 7 AM ET; the app push (everydrop-app-daily-push, 12:25 UTC) reads this digest.
select cron.schedule('everydrop-drops-digest', '0 12 * * *', $$select public.drops_call('digest&save=1')$$);
-- Keep the scheduler's own log small (free DB is 500 MB).
select cron.schedule('everydrop-cron-log-cleanup', '15 3 * * 0',
  $$delete from cron.job_run_details where end_time < now() - interval '14 days'$$);
