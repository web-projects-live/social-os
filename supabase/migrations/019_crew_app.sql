-- everydrop crew app (everydroplive.com/crew): public Florida show feed + opt-in weekend alerts.
-- Applied Dec 2, 2026 as migrations crew_app_push and crew_app_weekly_cron.
-- Both tables are service role only (RLS on, no policies). The public feed is served by the
-- `crew` Edge Function, which only reads drops whose every source is in public_sources and only
-- returns listing fields. No names, emails, IP addresses or user agents are stored.
create table if not exists public.crew_push_subs (
  id bigint generated always as identity primary key,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  regions text[] not null default '{}',
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,
  last_error text,
  last_test_at timestamptz
);
alter table public.crew_push_subs enable row level security;
comment on table public.crew_push_subs is 'everydrop crew app push alerts (public opt-in). Service role only. No names, emails, IPs or user agents.';

create table if not exists public.crew_app_config (
  id int primary key default 1 check (id = 1),
  alerts_enabled boolean not null default true,
  public_sources text[] not null default array['19hz_miami','technoairlines','insomniac','ticketmaster'],
  last_weekly_at timestamptz,
  last_weekly_result jsonb
);
alter table public.crew_app_config enable row level security;
comment on table public.crew_app_config is 'everydrop crew app settings. public_sources = drop sources that are public listings and may be shown in the public feed (never instagram, radiate or edmtrain).';
insert into public.crew_app_config (id) values (1) on conflict (id) do nothing;

-- Thursday 5 PM Eastern (22:00 UTC in winter): "this weekend in Florida" alert.
select cron.schedule('everydrop-crew-weekly', '0 22 * * 4', $$
  select net.http_post(
    url := 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/crew?action=weekly',
    headers := jsonb_build_object('content-type','application/json','x-everydrop-token',(select token from public.notif_config where id = 1)),
    body := '{}'::jsonb, timeout_milliseconds := 60000)
$$);
