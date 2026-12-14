-- Dec 13, 2026 (his ask): Groove Cruise Miami 2028 as its own show on the bio page, right under Project Wonderland,
-- and each show's own Instagram posts shown under that show.
-- Facts checked Dec 13 against groovecruise.com/groove-cruise-2028 and Whet Travel's mail to the promoter Gmail:
-- Jan 20-24, 2028, Wonder of the Seas, Miami -> Taino Bay, 21+, public on-sale Tue Dec 15, 2026 3 PM ET,
-- interior cabins from $999/pp, $99/pp deposit. Code EVERYDROP: "$50 off per person on cruise reservations
-- (up to $200 off the stateroom)" (Whet Travel ambassador approval, Dec 7). Migration 054 was never applied live,
-- so this adds the show to the crew app too (his rule: every event he promotes is in the crew app).
-- No crew_deals row here: a deals row pushes an alert to the crew.

-- 1) Per-show Instagram matching and an on-sale time for a countdown pill.
alter table public.crew_promoted
  add column if not exists bio_ig_match text[] not null default '{}',
  add column if not exists bio_onsale_at timestamptz;
comment on column public.crew_promoted.bio_ig_match is
  'Bio page: an Instagram post (RobinReach profile 30385) shows under this show when one of its RobinReach labels equals, or its caption contains, one of these phrases (case-insensitive).';
comment on column public.crew_promoted.bio_onsale_at is
  'Bio page: when tickets go on sale; before it the card shows an "On sale ..." pill instead of the date countdown.';

-- 2) The show itself (manual row, protected from scrape overwrite by its dedup key and manual source).
insert into public.drops (
  dedup_key, title, artists, venue, city, region, event_date, end_date, start_label, kind,
  ticket_url, event_url, image_url, price_text, age, tags, sources, first_source, genres, genre_basis, raw
) values (
  '2028-01-20|portmiami-wonder-of-the-seas|groove-cruise-miami-2028',
  'Groove Cruise Miami 2028', '{}',
  'Wonder of the Seas, Miami to Taino Bay', 'Miami', 'south_fl',
  '2028-01-20', '2028-01-24', '96 hours nonstop', 'festival',
  'https://www.groovecruise.com/groove-cruise-2028', 'https://everydroplive.com/groovecruise',
  'https://everydroplive.com/img/gc28/banner-900.webp',
  'Interior cabins from $999/pp, $99/pp deposit', '21+',
  '{house,"tech house",techno,trance,"cruise festival"}', '{manual}', 'manual',
  '{house,techno,trance}', 'manual',
  jsonb_build_object('source', 'https://www.groovecruise.com/groove-cruise-2028', 'checked', '2026-12-13',
    'on_sale', '2026-12-15T15:00:00-05:00', 'promo_code', 'EVERYDROP')
) on conflict (dedup_key) do nothing;

-- 3) Buttons. Learn more -> his Groove Cruise guide (code, cabin math, FAQ); Book -> official booking page.
insert into public.go_links (code, label, channel, event_key, target_url, notes) values
  ('crew-gc28', 'Crew app: Groove Cruise 2028 book', 'crew', 'groove-cruise-2028',
   'https://www.groovecruise.com/groove-cruise-2028', 'Official booking page; code EVERYDROP at checkout'),
  ('crew-gc28-info', 'Crew app: Groove Cruise 2028 guide', 'crew', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise', 'everydrop Groove Cruise guide'),
  ('bio-gc28-info', 'Bio page: Groove Cruise 2028 guide', 'bio', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?via=bio', 'everydrop Groove Cruise guide')
on conflict (code) do nothing;
update public.go_links set target_url = 'https://www.groovecruise.com/groove-cruise-2028',
  label = 'Bio page: Groove Cruise 2028 book', notes = 'Official booking page; code EVERYDROP at checkout'
where code = 'bio-gc28';

insert into public.crew_promoted (drop_id, info_code, tickets_code, note, bio_blurb, bio_code, bio_code_note,
  bio_image, bio_position, bio_onsale_at, bio_ig_match)
select d.id, 'crew-gc28-info', 'crew-gc28', 'Whet Travel ambassador, code EVERYDROP',
  '4 nights at sea on Wonder of the Seas, 96 hours nonstop, 21+',
  'EVERYDROP', '$50 off per person, up to $200 off your cabin',
  'https://everydroplive.com/img/gc28/banner-900.webp', 20,
  '2026-12-15T15:00:00-05:00', '{"Groove Cruise 2028","groovecruise2028"}'
from public.drops d where d.dedup_key = '2028-01-20|portmiami-wonder-of-the-seas|groove-cruise-miami-2028'
on conflict (drop_id) do nothing;

-- 4) Order: Wonderland first, Groove Cruise second, the rest by date after them.
update public.crew_promoted set bio_position = 10 where info_code = 'crew-wonderland-info';

-- 5) Instagram matching for the other shows.
update public.crew_promoted set bio_ig_match = '{"Project Wonderland","projectwonderland","Casa de Navidad"}' where info_code = 'crew-wonderland-info';
update public.crew_promoted set bio_ig_match = '{"Zoolu"}' where info_code = 'crew-zoolu-info';
update public.crew_promoted set bio_ig_match = '{"Wasteland"}' where info_code = 'crew-wasteland-info';
update public.crew_promoted set bio_ig_match = '{"Season 6","season6"}' where info_code = 'crew-season6-info';

-- 6) The Groove Cruise link under "More from everydrop" is now its own show card; retire that section.
update public.bio_sections set active = false, updated_at = now() where key = 'more';
