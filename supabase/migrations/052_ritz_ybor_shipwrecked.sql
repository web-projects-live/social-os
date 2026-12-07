-- Dec 7, 2026: Shipwrecked Music Festival (Tampa, Jan 30 2027) never reached drops. EDMTrain flagged it
-- Dec 2 (private), but it sells on Eventbrite, which no source we may use reads. John is promoting it
-- with CFM, so it goes in by hand and into the crew app's promoted list.
--
-- Also new: the Ritz Ybor's own site as a source (ritz_ybor, every 6 hours; see srcRitzYbor), and
-- TechnoAirlines' Florida festival pages read inside the technoairlines source.

insert into public.drop_source_state (source, enabled, min_interval_minutes, needs)
values ('ritz_ybor', true, 360, null)
on conflict (source) do nothing;

update public.crew_app_config
set public_sources = array_append(public_sources, 'ritz_ybor')
where not ('ritz_ybor' = any(public_sources));

insert into public.go_links (code, label, channel, event_key, target_url, notes) values
  ('crew-shipwrecked', 'Crew app: Shipwrecked 2027 tickets', 'crew', 'shipwrecked-2027',
   'https://www.eventbrite.com/e/shipwrecked-music-festival-2027-tampa-fl-tickets-1994750932737', 'Eventbrite (Alliance Events); CFM code CFM per CFM'),
  ('crew-shipwrecked-info', 'Crew app: Shipwrecked 2027 Learn more', 'crew', 'shipwrecked-2027',
   'https://edmidentity.com/2026/12/02/shipwrecked-music-festival-2027-lineup/', 'EDM Identity lineup article')
on conflict (code) do nothing;

-- Facts from its Eventbrite page (date, start, venue, address, 18+, organizer) and EDM Identity's
-- Dec 2 lineup article (the acts it names, of 37), checked Dec 7, 2026.
insert into public.drops (dedup_key, title, artists, venue, city, region, event_date, start_label, kind,
  ticket_url, event_url, age, tags, sources, first_source, genre_basis, raw)
values ('2027-01-30|the-cuban-club|shipwrecked-music-festival-2027',
  'Shipwrecked Music Festival 2027',
  '{Gramatik,"Roddy Lima","Distinct Motive",WonkyWilla,"Harvy Valencia","Dr. Ushūu","Floret Loret","Ferra Black",Cappo,"DJ Felony",lesbreehonest,Paperkut,Metamorphosis,"Sook G"}',
  'The Cuban Club', 'Tampa', 'tampa_bay', '2027-01-30', '4pm', 'festival',
  'https://www.eventbrite.com/e/shipwrecked-music-festival-2027-tampa-fl-tickets-1994750932737',
  'https://edmidentity.com/2026/12/02/shipwrecked-music-festival-2027-lineup/', '18+',
  '{}', '{eventbrite}', 'eventbrite', 'manual',
  jsonb_build_object('eventbrite', jsonb_build_object('id', '1994750932737', 'organizer', 'Alliance Events',
    'address', '2010 N Avenida Republica de Cuba, Tampa, FL 33605', 'checked', '2026-12-07'),
    'lineup_source', 'https://edmidentity.com/2026/12/02/shipwrecked-music-festival-2027-lineup/'))
on conflict (dedup_key) do nothing;

insert into public.crew_promoted (drop_id, info_code, tickets_code, note)
select d.id, 'crew-shipwrecked-info', 'crew-shipwrecked', 'CFM event he is promoting'
from public.drops d where d.dedup_key = '2027-01-30|the-cuban-club|shipwrecked-music-festival-2027'
on conflict (drop_id) do nothing;
