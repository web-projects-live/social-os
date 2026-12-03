-- 028: SeatGeek as a private gap check.
-- SeatGeek's API terms (read Dec 3, 2026) bar systematically downloading or storing their listings
-- and ask for credit with a link to seatgeek.com. So SeatGeek never goes into public.drops or the
-- crew feed. Twice a day drops-collect looks up Florida dance and electronic shows on SeatGeek,
-- checks each against drops, and keeps only the shows the tracker is missing, as plain facts
-- (date, title, venue) plus SeatGeek's link, replaced on every check. The private digest lists
-- them so the show can be added from its venue, promoter or a ticket source the tracker reads.
create table if not exists public.seatgeek_gaps (
  sg_id       bigint primary key,
  event_date  date not null,
  title       text not null,
  venue       text,
  city        text,
  region      text not null default 'other_fl',
  link        text not null,          -- SeatGeek's own event link, unmodified
  hint        text,                   -- which of our sources already covers that venue, if any
  first_seen_at timestamptz not null default now(),
  checked_at  timestamptz not null default now()
);
alter table public.seatgeek_gaps enable row level security;  -- no policies: service role only
comment on table public.seatgeek_gaps is 'Florida dance shows on SeatGeek that drops is missing. Replaced on each check; never SeatGeek''s full listings.';

insert into public.drop_source_state (source, enabled, min_interval_minutes, needs) values
  ('seatgeek', true, 720, 'SEAT-GEEK-KEY secret (SeatGeek client ID); private gap list only (seatgeek_gaps), never merged into drops')
on conflict (source) do update set needs = excluded.needs;
