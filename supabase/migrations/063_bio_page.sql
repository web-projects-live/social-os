-- 063: everydrop's own link-in-bio page (everydroplive.com/bio-preview, later /bio), replacing RobinReach's bio page.
--
-- How it fits together
--   * public.bio_sections   : the page's sections, top to bottom. Reorder with `position`, hide with `active`,
--                             retitle with `title`, and tune each one with `settings` (jsonb). No code change needed.
--   * public.crew_promoted  : already the list of shows John promotes. The "shows" section lists every active row
--                             that hasn't ended, soonest first, unless bio_hide is true. New bio_* columns hold the
--                             card's short copy, an optional code chip and a poster that keeps its own shape.
--   * public.go_links       : every button goes through everydroplive.com/go/<code> so taps show in the Traffic tab
--                             (cookie-free). For a show, the page uses bio-<x> / bio-<x>-info when that row exists,
--                             and falls back to the crew app's crew-<x> / crew-<x>-info codes.
--   * public.bio_cache      : the edge function `bio` caches the latest Instagram posts here (from RobinReach), so
--                             visitors never trigger more than one RobinReach call per half hour.
-- Reads go only through the `bio` edge function (service role). No anon policies on these tables.
--
-- Section kinds the page knows how to draw (settings in brackets):
--   crew       big "Join the crew" call to action                       {code, sub}
--   socials    icon row                                                 {items:[{net, code}]}  net: instagram|tiktok|x|facebook|threads|bluesky|youtube|soundcloud|radiate
--   shows      upcoming promoted shows from crew_promoted               {limit}
--   links      list of buttons                                          {items:[{label, sub, code, code_chip, icon}]}
--   codes      discount codes to copy, e.g. festivals with crew codes   {items:[{label, code_chip, sub, code}]}
--   products   merch / affiliate tiles with an image                    {items:[{label, sub, image, code, code_chip}]}
--   guestlist  one highlighted signup / guest list button               {label, sub, code}
--   instagram  latest Instagram posts (RobinReach)                      {count, profile_id, code}
--   embed      SoundCloud or YouTube player                             {provider: soundcloud|youtube, url}
--   text       a short note                                             {body}
-- Empty item lists are skipped, so a section can sit inactive until there's something real to put in it.

create table if not exists public.bio_sections (
  key        text primary key check (key ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  position   integer not null default 100,
  kind       text not null check (kind in ('crew','socials','shows','links','codes','products','guestlist','instagram','embed','text')),
  title      text,
  settings   jsonb not null default '{}'::jsonb,
  active     boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.bio_sections enable row level security;
comment on table public.bio_sections is 'Sections of everydroplive.com/bio, top to bottom by position. Read by the bio edge function only.';

create table if not exists public.bio_cache (
  key        text primary key,
  data       jsonb not null default '{}'::jsonb,
  fetched_at timestamptz not null default 'epoch'
);
alter table public.bio_cache enable row level security;

alter table public.crew_promoted
  add column if not exists bio_blurb     text,
  add column if not exists bio_code      text,
  add column if not exists bio_code_note text,
  add column if not exists bio_discount  boolean not null default false,
  add column if not exists bio_image     text,
  add column if not exists bio_position  integer,
  add column if not exists bio_hide      boolean not null default false;
comment on column public.crew_promoted.bio_discount is 'True only when the code or link is a confirmed lower price; the card then says "everydrop crew discount".';
comment on column public.crew_promoted.bio_image is 'Poster for the bio card, shown at its own shape (never cropped). Falls back to drops.image_url.';

-- Seed: the sections that were on bio.robinreach.com/everydroplive on Dec 13, 2026, in the same order.
insert into public.bio_sections (key, position, kind, title, settings) values
  ('socials',   5,  'socials',   null, '{"items":[{"net":"instagram","code":"bio-instagram"},{"net":"tiktok","code":"bio-tiktok"},{"net":"x","code":"bio-x"},{"net":"facebook","code":"bio-facebook"},{"net":"threads","code":"bio-threads"},{"net":"bluesky","code":"bio-bluesky"}]}'),
  ('crew',      10, 'crew',      'Join the everydrop crew', '{"code":"bio-crew","sub":"Every rave, club night and festival in Florida in one place."}'),
  ('shows',     20, 'shows',     'everydrop upcoming events', '{"limit":12}'),
  ('more',      30, 'links',     'More from everydrop', '{"items":[{"label":"Groove Cruise 2028","sub":"Code EVERYDROP: $50 off per person, up to $200 off your cabin","code":"bio-gc28","code_chip":"EVERYDROP","icon":"ship"}]}'),
  ('instagram', 40, 'instagram', 'Latest on Instagram', '{"count":3,"profile_id":30385,"code":"bio-instagram"}')
on conflict (key) do nothing;

-- Card copy carried over from the RobinReach bio cards (his published wording).
update public.crew_promoted cp set
  bio_blurb = 'Christmas rave, 2 stages, 18+',
  bio_code = 'EVERYDROP', bio_code_note = 'Use code EVERYDROP at checkout for a discount',
  bio_image = 'https://everydroplive.com/img/bio/wonderland-2026.webp'
where cp.tickets_code = 'crew-wonderland' and cp.bio_blurb is null;

update public.crew_promoted cp set
  bio_blurb = 'Insomniac hard dance. I''m going, come party with us.',
  bio_image = 'https://everydroplive.com/img/bio/wasteland-orlando-2027.webp'
where cp.tickets_code = 'crew-wasteland' and cp.bio_blurb is null;

update public.crew_promoted cp set
  bio_blurb = 'Disco Presents. Crew discount applied automatically through this link.',
  bio_discount = true,
  bio_image = 'https://everydroplive.com/img/bio/zoolu-2027.webp'
where cp.tickets_code = 'crew-zoolu' and cp.bio_blurb is null;

update public.crew_promoted cp set
  bio_blurb = '4-day resort party weekend',
  bio_code = 'EVERYDROP', bio_code_note = 'Enter code EVERYDROP at Posh checkout',
  bio_image = 'https://everydroplive.com/img/bio/season6-2027.webp'
where cp.tickets_code = 'crew-season6' and cp.bio_blurb is null;

-- Shipwrecked is in the crew app but wasn't on his bio page; keep it off until he wants it there.
update public.crew_promoted set bio_hide = true where tickets_code = 'crew-shipwrecked';

-- Tracked links the new page needs (targets copied from the matching crew-* rows or his profiles).
insert into public.go_links (code, label, channel, event_key, target_url, active) values
  ('bio-threads',          'Bio page: Threads button',              'bio', null, 'https://www.threads.com/@everydroplive', true),
  ('bio-bluesky',          'Bio page: Bluesky button',              'bio', null, 'https://bsky.app/profile/did:plc:fcmk32iukravvpihm7qshc5d', true),
  ('bio-gc28',             'Bio page: Groove Cruise 2028',          'bio', 'groove-cruise-2028', 'https://everydroplive.com/groovecruise?via=bio-gc28', true),
  ('bio-wasteland-info',   'Bio page: Wasteland Orlando Learn more', 'bio', 'wasteland-orlando-2027', 'https://orlando.wastelandfest.com/', true),
  ('bio-zoolu-info',       'Bio page: Zoolu 2027 Learn more',       'bio', 'zoolu-2027', 'https://zoolufest.com/', true),
  ('bio-season6-info',     'Bio page: Season 6 Learn more',         'bio', 'season6-2027', 'https://essentialfreaks.com/season6', true)
on conflict (code) do nothing;
