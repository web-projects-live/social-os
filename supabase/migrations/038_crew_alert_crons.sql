-- 038: schedules for crew alert preferences (037).
--   everydrop-crew-deals:  every 30 min, push new crew deals to phones whose preferences want them.
--   everydrop-crew-digest: Thursdays 22:10 UTC (5:10 PM ET), the Thursday email. It sends nothing while
--                          crew_app_config.digest_enabled is false.
select cron.unschedule(jobname) from cron.job where jobname in ('everydrop-crew-deals', 'everydrop-crew-digest');

select cron.schedule('everydrop-crew-deals', '7,37 * * * *', $$
  select net.http_post(
    url := 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/crew?action=deal_alerts',
    headers := jsonb_build_object('content-type','application/json','x-everydrop-token',(select token from public.notif_config where id = 1)),
    body := '{}'::jsonb, timeout_milliseconds := 60000)
$$);

select cron.schedule('everydrop-crew-digest', '10 22 * * 4', $$
  select net.http_post(
    url := 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/crew-mail?action=digest',
    headers := jsonb_build_object('content-type','application/json','x-everydrop-token',(select token from public.notif_config where id = 1)),
    body := '{}'::jsonb, timeout_milliseconds := 120000)
$$);
