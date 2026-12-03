-- A dance venue's usual sound, used only when a show's tags, artists and title say nothing.
-- Only clubs whose programming is clearly one or two genres; mixed rooms stay unsure.
insert into public.venue_genres (venue_key, venue, genres) values
  ('club space','Club Space','{house,techno}'),
  ('the ground at space','The Ground at Space','{house,techno}'),
  ('floyd','Floyd','{house,techno}'),
  ('floyd miami','Floyd Miami','{house,techno}'),
  ('the lab miami','The Lab Miami','{house,techno}'),
  ('flow wynwood','Flow Wynwood','{house,techno}'),
  ('domicile miami','Domicile Miami','{house,techno}'),
  ('do not sit on the furniture','Do Not Sit On The Furniture','{house}'),
  ('treehouse miami beach','Treehouse Miami Beach','{house}'),
  ('selva miami','Selva Miami','{house}'),
  ('zeyzey miami','ZeyZey Miami','{house}'),
  ('lunasol','Lunasol','{house}'),
  ('dante''s hifi','Dante''s HiFi','{house}'),
  ('elixir kitchen and bar','Elixir Kitchen and Bar','{house}'),
  ('celine','Celine','{house,bass}'),
  ('celine orlando','Celine Orlando','{house,bass}'),
  ('kemistry','Kemistry','{bass}'),
  ('daer dayclub','Daer Dayclub','{bigroom,bass}'),
  ('e11even','E11EVEN','{hiphop,bigroom}'),
  ('liv nightclub','LIV Nightclub','{hiphop,house}'),
  ('liv','LIV','{hiphop,house}')
on conflict (venue_key) do update set venue = excluded.venue, genres = excluded.genres;
