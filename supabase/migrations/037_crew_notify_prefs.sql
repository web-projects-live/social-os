-- 037: crew notification preferences. One row per person (by email) or per phone with no email.
--
-- What they get and where: the Thursday weekend roundup and crew deal alerts, each by any mix of
-- push, email and (later, once texting is live) SMS. Easy presets set these; the Advanced part of the
-- app's settings sheet edits them directly. Areas, sounds and show types narrow the roundup.
--
-- Only the crew Edge Function (service role) reads or writes this table. The app proves it may edit a
-- row with an HMAC of the row id (key in crew_app_config.mail_secret), the same token the "Manage what
-- you get" link in every crew email carries. Nothing here is public.

create table if not exists public.crew_prefs (
  id uuid primary key default gen_random_uuid(),
  email text unique check (email is null or email = lower(btrim(email))),
  preset text not null default 'weekend'
    check (preset in ('weekend', 'big', 'deals', 'everything', 'custom', 'off')),
  roundup text[] not null default '{}' check (roundup <@ array['push', 'email', 'sms']),
  deals text[] not null default '{}' check (deals <@ array['push', 'email', 'sms']),
  regions text[] not null default '{}'
    check (regions <@ array['central_fl', 'tampa_bay', 'south_fl', 'north_fl', 'other_fl']),
  genres text[] not null default '{}'
    check (genres <@ array['house', 'techno', 'bass', 'trance', 'dnb', 'bigroom', 'hiphop', 'rock', 'indiepop']),
  kinds text[] not null default '{}' check (kinds <@ array['show', 'festival', 'afters']),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.crew_prefs is 'Crew notification preferences (service role only). roundup/deals = channels for each; empty = off.';
comment on column public.crew_prefs.kinds is 'Show types for the roundup; empty = all.';

alter table public.crew_prefs enable row level security;
revoke all on public.crew_prefs from anon, authenticated;

-- A phone's push alerts follow the preferences it is linked to. Phones with no link keep the old
-- behaviour (the Thursday roundup only, with their own areas and sounds).
alter table public.crew_push_subs
  add column if not exists prefs_id uuid references public.crew_prefs(id) on delete set null;
create index if not exists crew_push_subs_prefs_idx on public.crew_push_subs (prefs_id);

-- Deal alerts go out once per deal. Deals that already exist count as announced, so switching this on
-- doesn't send a burst about old deals.
alter table public.crew_deals add column if not exists alerted_at timestamptz;
update public.crew_deals set alerted_at = now() where alerted_at is null;

-- The Thursday email. Off until John OKs its copy; the app shows email as "first one coming soon" until then.
alter table public.crew_app_config
  add column if not exists digest_enabled boolean not null default false,
  add column if not exists last_digest_at timestamptz,
  add column if not exists last_digest_result jsonb,
  add column if not exists last_deal_alert_result jsonb;
