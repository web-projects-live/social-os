-- New source: The Orpheum (Tampa), read from the venue's own site (theorpheum.com home page,
-- which lists its upcoming shows with Eventbrite ticket links; robots.txt allows all).
-- One page read every 6 hours. Its shows are the venue's public listing, so the crew app may show them.
insert into public.drop_source_state (source, enabled, min_interval_minutes, needs)
values ('orpheum', true, 360, null)
on conflict (source) do nothing;

update public.crew_app_config
set public_sources = array_append(public_sources, 'orpheum')
where not ('orpheum' = any(public_sources));
