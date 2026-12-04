-- Shows that EDMTrain or SeatGeek flag as missing are looked up on a source we may use
-- (Ticketmaster's Discovery API for now). When it has the same show, the tracker adds it with
-- Ticketmaster's details only; nothing from EDMTrain or SeatGeek is copied into drops.
-- tip_lookups keeps our own lookup log, keyed by a hash so no tip text is stored here.
create table if not exists public.tip_lookups (
  tip_key     text primary key,            -- md5 of date|term|venue
  tip_source  text not null,               -- which private list flagged it: edmtrain or seatgeek
  event_date  date not null,
  looked_at   timestamptz not null default now(),
  found_source text,                       -- e.g. ticketmaster, when an allowed source had it
  found_ref   text
);
alter table public.tip_lookups enable row level security;

insert into public.drop_source_state (source, enabled, min_interval_minutes, needs)
values ('tm_lookup', true, 60, null) on conflict (source) do nothing;

-- Flagged shows not in drops yet and not looked up in the last 3 days, soonest first.
create or replace function public.tip_lookup_queue(p_limit int)
returns table (tip_key text, tip_source text, event_date date, term text, venue text, city text, region text)
language sql stable security definer set search_path to public, extensions as $$
  with tips as (
    select 'edmtrain'::text as s, e.event_date as d,
           coalesce(nullif(e.artists[1], ''), e.title) as term, e.venue as v, e.city as c, e.region as r
      from edmtrain_events e
     where e.event_date >= (now() at time zone 'America/New_York')::date
    union all
    select 'seatgeek', g.event_date, g.title, g.venue, g.city, g.region
      from seatgeek_gaps g
     where g.event_date >= (now() at time zone 'America/New_York')::date
  ), keyed as (
    select distinct on (k) md5(d::text || '|' || lower(term) || '|' || lower(coalesce(v, ''))) as k, s, d, term, v, c, r
      from tips where term is not null
  )
  select k, s, d, term, v, c, r
    from keyed t
    left join tip_lookups l on l.tip_key = t.k
   where (l.tip_key is null or (l.found_source is null and l.looked_at < now() - interval '3 days'))
     and drops_find_match(jsonb_build_object('event_date', t.d, 'title', t.term, 'artists', jsonb_build_array(t.term),
                                             'venue', t.v, 'city', t.c, 'region', t.r)) is null
   order by t.d
   limit p_limit;
$$;
revoke all on function public.tip_lookup_queue(int) from public, anon, authenticated;
grant execute on function public.tip_lookup_queue(int) to service_role;
