-- Shows John is promoting always appear in the crew app, with "Learn more" and "Get tickets" going
-- through tracked everydroplive.com/go/<code> links.
--
-- Why: the scrapers only find shows on public listing sources. Project Wonderland is only on Posh (no
-- scraper) and EDMTrain (private tips), so it never reached `drops`. And the crew app hides any show
-- that a non-public source ever touched, so a promoted show could vanish after a later scrape merges
-- into it.
--
-- crew_promoted is written by hand (or by Claude on John's ask) and never by a scraper. The crew
-- function shows every active row here regardless of `sources`, and uses its go links for the
-- buttons, so a scrape can neither hide the show nor swap its links. (drops_upsert already never
-- overwrites a field that is set.)
--
-- region 'road_trip' is new: out-of-state shows John promotes (Zoolu in New Orleans). The crew app
-- lists it as "Road trips"; the Thursday roundups skip it unless someone picks it.

create table if not exists public.crew_promoted (
  drop_id uuid primary key references public.drops(id) on delete cascade,
  info_code text references public.go_links(code),
  tickets_code text references public.go_links(code),
  note text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.crew_promoted enable row level security;
-- no policies: service role only (the crew function); the public sees it only through ?action=shows.

-- Tracked links for the crew app (channel 'crew').
insert into public.go_links (code, label, channel, event_key, target_url, notes) values
  ('crew-wonderland', 'Crew app: Project Wonderland tickets', 'crew', 'project-wonderland',
   'https://posh.vip/e/project-wonderland-2026?t=john', 'Posh promoter link'),
  ('crew-wonderland-info', 'Crew app: Project Wonderland Learn more', 'crew', 'project-wonderland',
   'https://everydroplive.com/wonderland', null),
  ('crew-wasteland', 'Crew app: Wasteland Orlando tickets', 'crew', 'wasteland-orlando-2027',
   'https://wastelandorlando.frontgatetickets.com/', 'Official Front Gate page (no promoter link yet)'),
  ('crew-wasteland-info', 'Crew app: Wasteland Orlando Learn more', 'crew', 'wasteland-orlando-2027',
   'https://orlando.wastelandfest.com/', null),
  ('crew-zoolu', 'Crew app: Zoolu 2027 tickets', 'crew', 'zoolu-2027',
   'https://wl.eventim.us/event/Zoolu-Mardi-Gras-2027/711663?afflky=DiscoDonnieEvents&eventpass=AURORAMETAL',
   'Same as bio-zoolu; swap code when EVERYDROP approved'),
  ('crew-zoolu-info', 'Crew app: Zoolu 2027 Learn more', 'crew', 'zoolu-2027',
   'https://zoolufest.com/', null)
on conflict (code) do nothing;

-- Project Wonderland (facts from its Posh page, checked Dec 6).
insert into public.drops (dedup_key, title, artists, venue, city, region, event_date, start_label, kind,
  ticket_url, event_url, image_url, age, tags, sources, first_source, genres, genre_basis, raw)
values ('2026-12-18|the-ice-factory-casa-de-navidad|project-wonderland-2026-christmas-rave',
  'Project Wonderland 2026: Christmas Rave', '{}', 'The Ice Factory + Casa de Navidad', 'Sanford', 'central_fl',
  '2026-12-18', '9 PM - 3 AM', 'show',
  'https://posh.vip/e/project-wonderland-2026?t=john', 'https://everydroplive.com/wonderland',
  'https://everydroplive.com/crew/posters/project-wonderland-2026.webp', '18+',
  '{house,"tech house","bass house",reggaeton,latin}', '{posh}', 'posh', '{house}', 'manual',
  jsonb_build_object('posh', jsonb_build_object('url', 'https://posh.vip/e/project-wonderland-2026',
    'host', 'All Access Crew', 'address', '2702 S French Ave, Sanford, FL 32773', 'checked', '2026-12-06')))
on conflict (dedup_key) do nothing;

-- Zoolu Mardi Gras 2027 (facts from its See Tickets page and zoolufest.com, checked Dec 6).
insert into public.drops (dedup_key, title, artists, venue, city, region, event_date, end_date, kind,
  ticket_url, event_url, image_url, age, tags, sources, first_source, genres, genre_basis, raw)
values ('2027-02-04|new-orleans|zoolu-mardi-gras-2027',
  'Zoolu Mardi Gras 2027', '{Cloonee,Subtronics,"Ian Asher",Levity}', 'Mardi Gras World + The Metropolitan',
  'New Orleans', 'road_trip', '2027-02-04', '2027-02-08', 'show',
  'https://wl.eventim.us/event/Zoolu-Mardi-Gras-2027/711663?afflky=DiscoDonnieEvents', 'https://zoolufest.com/',
  'https://everydroplive.com/crew/posters/zoolu-mardi-gras-2027.webp', '18+',
  '{house,"tech house",dubstep}', '{eventim}', 'eventim', '{house,bass}', 'manual',
  jsonb_build_object('eventim', jsonb_build_object('url', 'https://wl.eventim.us/event/Zoolu-Mardi-Gras-2027/711663',
    'host', 'Disco Presents', 'checked', '2026-12-06')))
on conflict (dedup_key) do nothing;

insert into public.crew_promoted (drop_id, info_code, tickets_code, note)
select d.id, p.info, p.tix, p.note
from (values
  ('2026-12-18|the-ice-factory-casa-de-navidad|project-wonderland-2026-christmas-rave', 'crew-wonderland-info', 'crew-wonderland', 'All Access Crew x VICE, his Posh promoter link'),
  ('2027-02-05|orlando|wasteland-orlando-2027', 'crew-wasteland-info', 'crew-wasteland', 'On his bio page'),
  ('2027-02-04|new-orleans|zoolu-mardi-gras-2027', 'crew-zoolu-info', 'crew-zoolu', 'Disco Presents ambassador')
) as p(k, info, tix, note)
join public.drops d on d.dedup_key = p.k
on conflict (drop_id) do nothing;
