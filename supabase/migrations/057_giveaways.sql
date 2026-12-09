-- 057: Crew Ticket Drops (everydrop giveaways) + custom alert requests + auto-draw/auto-purge cron.
--
-- Privacy-first design:
--   - All tables are service-role only (RLS enabled, anon/authenticated revoked).
--   - Entrant contact details live ONLY in public.giveaway_entries (and temporarily in
--     giveaways.winner_info after the drawing until the show ends).
--   - pg_cron calls giveaway?action=tick every 5 minutes to:
--       1. Cryptographically draw the winner at draws_at (midnight) and notify John via push + email.
--       2. Permanently DELETE all giveaway_entries and clear winner_info after purge_after.

create table if not exists public.giveaways (
  id bigint generated always as identity primary key,
  slug text not null unique,
  title text not null,
  event_name text not null,
  venue text not null,
  city text not null default 'Orlando, FL',
  event_date date not null,
  ticket_count int not null default 2 check (ticket_count >= 1),
  winner_count int not null default 1 check (winner_count >= 1),
  min_age int not null default 18 check (min_age >= 18),
  cutoff_at timestamptz not null,
  draws_at timestamptz not null,
  purge_after timestamptz not null,
  status text not null default 'open' check (status in ('draft', 'open', 'closed', 'drawn', 'purged')),
  active boolean not null default true,
  notes text,
  entry_count int not null default 0,
  drawn_at timestamptz,
  winner_info jsonb,
  purged_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.giveaways enable row level security;
revoke all on public.giveaways from anon, authenticated;
create index if not exists giveaways_active_idx on public.giveaways (active, status, draws_at desc);
comment on table public.giveaways is 'everydrop Crew Ticket Drops giveaway metadata and auto-draw/purge lifecycle. Service role only.';

create table if not exists public.giveaway_entries (
  id bigint generated always as identity primary key,
  giveaway_id bigint not null references public.giveaways(id) on delete cascade,
  contact_method text not null check (contact_method in ('phone', 'instagram', 'radiate', 'email', 'other')),
  contact_value text not null,
  contact_norm text not null,
  display_name text,
  is_age_confirmed boolean not null default true,
  via text,
  created_at timestamptz not null default now(),
  unique (giveaway_id, contact_norm)
);
alter table public.giveaway_entries enable row level security;
revoke all on public.giveaway_entries from anon, authenticated;
create index if not exists giveaway_entries_giveaway_idx on public.giveaway_entries (giveaway_id, created_at);
comment on table public.giveaway_entries is 'Temporary entrant contact info for active Crew Ticket Drops. Permanently purged after each show.';

create table if not exists public.crew_feature_requests (
  id bigint generated always as identity primary key,
  source text not null default 'giveaway',
  giveaway_slug text,
  request_text text not null,
  created_at timestamptz not null default now()
);
alter table public.crew_feature_requests enable row level security;
revoke all on public.crew_feature_requests from anon, authenticated;
create index if not exists crew_feature_requests_created_idx on public.crew_feature_requests (created_at desc);
comment on table public.crew_feature_requests is 'Anonymous custom alert/feature suggestions submitted by fans while everydrop is being built. Service role only.';

-- Seed the GorillaT Celine Orlando Thursday Dec 10, 2026 Crew Ticket Drop.
-- Entry cutoff: Wed Dec 9, 2026 at 11:59:59 PM ET.
-- Auto-draw:    Thu Dec 10, 2026 at 12:00:00 AM ET (midnight).
-- Auto-purge:   Fri Dec 11, 2026 at 8:00:00 AM ET (after Thursday's show).
insert into public.giveaways (
  slug, title, event_name, venue, city, event_date,
  ticket_count, winner_count, min_age,
  cutoff_at, draws_at, purge_after,
  status, active, notes
) values (
  'gorillat-celine-2026-12-10',
  'Crew Ticket Drops: GorillaT at Celine',
  'GorillaT',
  'Celine Orlando',
  'Orlando, FL',
  '2026-12-10',
  2,
  1,
  18,
  '2026-12-09 23:59:59-05',
  '2026-12-10 00:00:00-05',
  '2026-12-11 08:00:00-05',
  'open',
  true,
  '2 tickets to 1 winner for GorillaT at Celine Orlando (Thu Dec 10). No follow/like/signup required; contact info deleted after the show.'
) on conflict (slug) do nothing;

-- Tracked short links (/go/gorillat and /go/giveaway).
insert into public.go_links (code, label, channel, event_key, target_url, cost_cents, notes, active)
values
  ('gorillat', 'GorillaT Celine Ticket Drop', 'social', 'gorillat-celine-2026-12-10', 'https://everydroplive.com/giveaway?via=gorillat', 0, 'Crew Ticket Drops: 2 tickets to GorillaT at Celine Orlando Thu Dec 10', true),
  ('giveaway', 'Crew Ticket Drops (Active)', 'social', 'crew-ticket-drops', 'https://everydroplive.com/giveaway?via=giveaway', 0, 'Reusable tracked short link for Crew Ticket Drops', true)
on conflict (code) do update
  set target_url = excluded.target_url,
      label = excluded.label,
      active = true;

-- Auto-draw at midnight & auto-purge after show: runs every 5 minutes via pg_cron.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'everydrop-giveaway-tick') then
    perform cron.unschedule('everydrop-giveaway-tick');
  end if;
end $$;

select cron.schedule('everydrop-giveaway-tick', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/giveaway?action=tick',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-everydrop-token', (select token from public.notif_config where id = 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  )
$$);
