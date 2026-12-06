-- Funk / soul as a crew genre (Dec 6, 2026), for live funk, soul and R&B bands like United Groove.
-- "funk" alone stays mapped to house (funky house and disco DJs use that tag); "funk band" and "soul" go to
-- Funk / soul. R&B stays under Hip-hop.
insert into public.crew_genres (slug, label, sort) values ('funk', 'Funk / soul', 10)
  on conflict (slug) do update set label = excluded.label, sort = excluded.sort;
update public.crew_genres set sort = 11 where slug = 'any';

insert into public.genre_tag_map (tag, genres) values
  ('soul', array['funk']), ('funk band', array['funk']), ('live band', array[]::text[])
  on conflict (tag) do update set genres = excluded.genres;

-- United Groove (Lil' Indies, Orlando, Dec 19): a live funk, soul and R&B band.
update public.drops set tags = array['funk band', 'soul', 'live band']
  where id = '7a0f2abd-1cdf-4e4f-9bcd-7c232231613e';
