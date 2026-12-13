-- Dec 13, 2026: lasting sources for the last EDMTrain-only Florida shows.
--  * electricfeels: Electric Feels' own site (Florida stops: Orlando Beacham, Miami ZeyZey). Every 12 hours.
--  * stellar_spectrum: Stellar Spectrum Society's own site (Pensacola, The Handlebar). Every 12 hours.
--  * eventbrite: organizers found from Eventbrite links in drops, read through the official API with
--    John's private token (Edge Function secret EVENTBRITE_TOKEN). Waits for the key until it's saved.
--  * dreamlandnye: off. dreamlandnye.com can't be read and its tickets are on Tixr, whose terms bar
--    automated reading without written permission.
create table if not exists public.eventbrite_organizers (
  organizer_id text primary key,
  name text,
  from_event text,
  enabled boolean not null default true,
  added_at timestamptz not null default now()
);
create table if not exists public.eventbrite_event_lookups (
  event_id text primary key,
  organizer_id text,
  looked_at timestamptz not null default now()
);
alter table public.eventbrite_organizers enable row level security;
alter table public.eventbrite_event_lookups enable row level security;

insert into public.drop_source_state (source, enabled, min_interval_minutes, needs) values
  ('electricfeels', true, 720, null),
  ('stellar_spectrum', true, 720, null),
  ('eventbrite', true, 360, 'EVENTBRITE_TOKEN secret (Eventbrite private token, official API only)')
on conflict (source) do nothing;
update public.drop_source_state set enabled = false where source = 'dreamlandnye';

-- These read promoters' own sites and Eventbrite's API, so their rows can show in the crew feed.
update public.crew_app_config
   set public_sources = (select array_agg(distinct s) from unnest(public_sources || array['electricfeels','stellar_spectrum','eventbrite']) s);

-- Instagram guesses for promoters whose shows sell only on Posh. The hourly read keeps the account
-- whose name or bio matches and marks the rest not found.
insert into public.ig_accounts (handle, name, kind, region, expected_words, edmtrain_venues)
select h, 'Blaze Entertainment', 'promoter', 'central_fl', array['blaze'], array['Majestic Event Center']
  from unnest(array['blazeentertainment','blaze.entertainment','blazeentertainmentfl','blaze_entertainment']) h
on conflict (handle) do nothing;
insert into public.ig_accounts (handle, name, kind, region, expected_words, edmtrain_venues)
select h, 'Down2party Events', 'promoter', 'tampa_bay', array['down2party','down 2 party'], array[]::text[]
  from unnest(array['down2partyevents','down2party','down2partyfest','d2pevents']) h
on conflict (handle) do nothing;
insert into public.ig_accounts (handle, name, kind, region, expected_words, edmtrain_venues)
select h, 'Stellar Spectrum Society', 'promoter', 'other_fl', array['stellar spectrum'], array['Handlebar Pensacola','The Handlebar']
  from unnest(array['stellarspectrumsociety','stellar.spectrum.society','stellarspectrum_society']) h
on conflict (handle) do nothing;
insert into public.ig_accounts (handle, name, kind, region, expected_words, edmtrain_venues)
select h, 'The Grove Soho', 'venue', 'tampa_bay', array['grove'], array['Grove Soho','The Grove Soho']
  from unnest(array['thegrovesoho','grovesoho','thegrovetampa']) h
on conflict (handle) do nothing;
insert into public.ig_accounts (handle, name, kind, region, expected_words, edmtrain_venues)
select h, 'Un_Mute Presents', 'promoter', 'south_fl', array['un_mute','unmute'], array['Fooq''s Miami','Fooqs']
  from unnest(array['unmutepresents','un_mute.presents','unmute.presents','un_mutepresents']) h
on conflict (handle) do nothing;
