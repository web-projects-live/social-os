-- everydroplive.com traffic, cookie-free (Dec 2, 2026).
-- The site sends a beacon per page view, ticket-link click, other outbound click and crew signup
-- to the `traffic` edge function. No cookies, no local IDs, no raw IPs: the function stores
-- a one-way visitor code made from that day's random salt + IP + browser, and the salt is
-- deleted after the day ends, so codes can't be linked across days or back to a person.
-- Tracked short links (everydroplive.com/go/<code>) live in go_links; each tap is a 'go' hit.
-- All tables are service-role only; the everydrop app reads them through the function with the app key.

create table if not exists public.traffic_salts (
  day date primary key,
  salt text not null
);

create table if not exists public.site_hits (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kind text not null check (kind in ('view', 'ticket', 'out', 'go', 'signup')),
  path text,
  ref_host text,          -- referrer host only, never the full URL
  app text,               -- in-app browser: instagram, facebook, tiktok, snapchat, ...
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_content text,
  go_code text,           -- tracked link the visitor came through (kind 'go': the link itself)
  event_key text,         -- which show a ticket click was for
  label text,             -- show name or link text
  target_host text,       -- outbound clicks / go links: where they went
  target_path text,
  device text,            -- mobile, tablet, desktop
  visitor text            -- daily one-way code (see top)
);
create index if not exists site_hits_at on public.site_hits (at);
create index if not exists site_hits_go on public.site_hits (go_code, at) where go_code is not null;
create index if not exists site_hits_event on public.site_hits (event_key, at) where event_key is not null;

create table if not exists public.go_links (
  code text primary key check (code ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  label text not null,
  channel text,           -- instagram, tiktok, facebook, listing, flyer, other
  event_key text,
  target_url text not null check (target_url ~ '^https://'),
  cost_cents integer check (cost_cents is null or cost_cents >= 0),
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.traffic_insights (
  week_start date primary key,
  summary text not null,
  stats jsonb,
  created_at timestamptz not null default now()
);

alter table public.traffic_salts enable row level security;
alter table public.site_hits enable row level security;
alter table public.go_links enable row level security;
alter table public.traffic_insights enable row level security;
revoke all on public.traffic_salts, public.site_hits, public.go_links, public.traffic_insights from anon, authenticated;

comment on table public.site_hits is 'everydroplive.com visits and clicks, cookie-free. Daily-salted visitor codes only, no IPs. Service role only.';
comment on table public.go_links is 'Tracked short links everydroplive.com/go/<code>, one per placement (post, bio, listing, flyer). Service role only.';

-- Starter links. The Patch listing ($1.75, Dec 12-18) currently points straight at Posh;
-- patch-wonderland is ready if John swaps the listing's link to it.
insert into public.go_links (code, label, channel, event_key, target_url, cost_cents, notes) values
  ('patch-wonderland', 'Sanford Patch listing', 'listing', 'project-wonderland', 'https://posh.vip/e/project-wonderland-2026?t=john', 175, 'Paid $1.75 for Dec 12-18 in Sanford'),
  ('ig-bio', 'Instagram bio', 'instagram', null, 'https://everydroplive.com/', null, null),
  ('qr-wonderland', 'Wonderland handbill QR', 'flyer', 'project-wonderland', 'https://posh.vip/e/project-wonderland-2026?t=john', null, null)
on conflict (code) do nothing;

-- Weekly insight, Mondays 9 AM ET (14:00 UTC in winter), with a push to John's phone.
do $$ begin
  perform cron.unschedule('everydrop-traffic-weekly') where exists (select 1 from cron.job where jobname = 'everydrop-traffic-weekly');
  perform cron.schedule('everydrop-traffic-weekly', '0 14 * * 1', $c$
    select net.http_post(
      url := 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/traffic?action=weekly',
      headers := jsonb_build_object('content-type','application/json','x-everydrop-token',(select token from public.notif_config where id = 1)),
      body := '{}'::jsonb, timeout_milliseconds := 60000)
  $c$);
end $$;
