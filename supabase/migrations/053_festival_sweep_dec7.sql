-- Dec 7, 2026: one-time sweep for Florida festivals on sale that no source had caught.
-- Each fact below was read on the page named in raw.source and checked Dec 7, 2026.
-- Hand-checked rows use source 'manual', which the crew feed now shows.

update public.crew_app_config
set public_sources = array_append(public_sources, 'manual')
where not ('manual' = any(public_sources));

insert into public.drops (dedup_key, title, artists, venue, city, region, event_date, end_date, kind,
  ticket_url, event_url, age, tags, sources, first_source, genre_basis, raw)
values
-- Ultra's own tickets and lineup pages (Phase 1 lineup; GA 18+, VIP 21+).
('2027-03-26|bayfront-park|ultra-music-festival-2027', 'Ultra Music Festival 2027',
  '{"Armin van Buuren","Calvin Harris","Martin Garrix","Dom Dolla",Afrojack,"Steve Aoki","Adam Beyer","Boys Noize"}',
  'Bayfront Park', 'Miami', 'south_fl', '2027-03-26', '2027-03-28', 'festival',
  'https://ultramusicfestival.frontgatetickets.com/event/54xl4njpboe307h9', 'https://ultramusicfestival.com/lineup', '18+',
  '{}', '{manual}', 'manual', 'manual',
  jsonb_build_object('source', 'https://ultramusicfestival.com/tickets', 'checked', '2026-12-07')),
-- EDM House Network, Oct 29 2026 lineup article.
('2027-02-06|west-palm-beach-waterfront-landing|palm-tree-music-festival-2027', 'Palm Tree Music Festival 2027',
  '{"The Chainsmokers",FISHER,Zedd,Gryffin,Cloonee,Dombresky,"Bob Moses",TWINSICK}',
  'West Palm Beach Waterfront Landing', 'West Palm Beach', 'south_fl', '2027-02-06', '2027-02-07', 'festival',
  null, 'https://edmhousenetwork.com/palm-tree-music-festival-reveals-huge-west-palm-beach-lineup/', null,
  '{}', '{manual}', 'manual', 'manual',
  jsonb_build_object('source', 'https://edmhousenetwork.com/palm-tree-music-festival-reveals-huge-west-palm-beach-lineup/', 'checked', '2026-12-07')),
-- EDMTunes (Apr 20 2026) and The Miami Hurricane (May 13 2026); 2027 lineup not out yet.
('2027-02-26|historic-virginia-key-beach-park|we-belong-here-miami-2027', 'We Belong Here Miami 2027',
  '{}', 'Historic Virginia Key Beach Park', 'Miami', 'south_fl', '2027-02-26', '2027-02-28', 'festival',
  null, 'https://www.webelonghere.world/miami/', null,
  '{}', '{manual}', 'manual', 'manual',
  jsonb_build_object('source', 'https://www.edmtunes.com/2026/04/we-belong-here-miami-2027-um-partnership/', 'checked', '2026-12-07'))
on conflict (dedup_key) do nothing;
