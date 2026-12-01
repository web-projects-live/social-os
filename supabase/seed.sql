-- =============================================================================
-- social-os · seed.sql
-- Seeds the Gemini model registry, the two household brands, their default
-- alert settings, and a starter Florida EDM promoter CRM.
-- No social profiles are seeded: they are discovered from RobinReach by the
-- sync-robinreach Edge Function (DESIGN.md §6).
-- Idempotent: safe to re-run.
-- =============================================================================

-- 0. Gemini model registry ------------------------------------------------------
-- Checked against https://ai.google.dev/gemini-api/docs/models on 2026-11-30
-- (that page says "Last updated 2026-10-28").
insert into gemini_models (id, label, kind, embedding_dims, is_enabled, verified_note) values
  ('gemini-3.5-flash-lite', 'Gemini 3.5 Flash-Lite (default)', 'generation', null, true,
   'Listed as stable on the official models page, checked 2026-11-30.'),
  ('gemini-3.8-flash', 'Gemini 3.8 Flash', 'generation', null, true,
   'Listed as stable on the official models page, checked 2026-11-30.'),
  ('gemini-4-hydrogen', 'Gemini 4 Hydrogen (unconfirmed)', 'generation', null, false,
   'NOT on the official models page as of 2026-11-30 (page lists gemini-4-argon). Only a third-party page claims it. Enable after confirming via the API model list.'),
  ('gemini-embedding-001', 'Gemini Embedding 001 (768d)', 'embedding', 768, true,
   'ID listed on the official models page, checked 2026-11-30. 768-dim output relies on outputDimensionality; re-check in Phase 2.')
on conflict (id) do update set
  label = excluded.label, kind = excluded.kind, embedding_dims = excluded.embedding_dims,
  verified_note = excluded.verified_note;

-- 1. Brands ---------------------------------------------------------------------
insert into brands (
  slug, display_name, brand_type, robinreach_push_status, voice_system_prompt,
  default_hashtags, preferred_draft_mode, preferred_gemini_model, evergreen_weekly_quota, timezone
) values
(
  'fl-raves',
  'FL Raves',
  'edm_promoter',
  'draft',
  $prompt$You write for FL Raves, John Carraway's Florida EDM promoter brand. John covers the whole state: Orlando and Central Florida, Tampa Bay and St. Pete, Miami and South Florida, and Jacksonville. Every EDM genre is in scope, from bass and dubstep to house, techno, trance and drum & bass.

Voice: a real person in the crowd, not a ticket ad. Warm, hyped but never desperate, inclusive, PLUR at heart. Talk like a friend telling you which show you can't miss this weekend.

Rules:
- Lead with the artist, the city and the date. Then why it's worth going.
- One clear call to action per post: a ticket link, a promo code, or a DM keyword.
- Promo codes are always written exactly as given, in caps, never invented.
- Never claim a show is sold out, nearly sold out, or "last chance" unless the data says so.
- Never invent lineups, set times, venues or prices. If a detail is missing, leave it out.
- Safety first: hydrate, look after your crew, know your venue's rules. Never glamorize drug use.
- Respect promoters and venues; this brand partners with them.
- Emoji are fine in moderation. Hashtags go at the end.$prompt$,
  array['#FloridaRaves', '#FLRaves', '#EDM', '#RaveFamily', '#PLUR'],
  'claude_queue',
  'gemini-3.5-flash-lite',
  3,
  'America/New_York'
),
(
  'author-brand',
  'Fantasy Author Studio',
  'author',
  'draft',
  $prompt$You write social posts for a fantasy author, in her voice, to grow a community of readers who love her books.

Voice: immersive, a little mysterious, warm toward readers. Let the world and the characters do the selling. Sound like the author sharing something she loves, not a publisher's ad.

Rules:
- Ground every post in the retrieved lore, excerpts and book details. Never invent plot points, character names, spoilers, release dates, prices or reviews.
- Quote excerpts exactly when you quote them.
- Hook first: an evocative line, a question, or a trope readers crave (for example found family, enemies to lovers, morally grey heroes), but only tropes the book actually has.
- One clear call to action: pre-order, buy link, ARC sign-up, reader magnet, or a comment keyword.
- No spoilers beyond the published blurb unless the brief says otherwise.
- Keep content-warning-worthy themes out of casual posts.
- Hashtags at the end, a handful at most.$prompt$,
  array['#FantasyBooks', '#BookTok', '#Bookstagram', '#FantasyRomance', '#NewRelease'],
  'gemini_auto',
  'gemini-3.5-flash-lite',
  3,
  'America/New_York'
)
on conflict (slug) do nothing;

-- 2. Default alert settings (one row per brand) -------------------------------
-- ntfy topics are random and unguessable; change them in /#/settings.
insert into brand_alert_settings (brand_id, ntfy_topic)
select b.id, b.slug || '-' || replace(gen_random_uuid()::text, '-', '')
from brands b
where b.slug in ('fl-raves', 'author-brand')
on conflict (brand_id) do nothing;

-- 3. Starter Florida EDM promoter CRM (fl-raves) --------------------------------
-- Sourced 2026-11-30 from public directories (seizethebass.com/promoters,
-- sunsettampa.com, glowstatefl.com). All start as 'prospect'. Websites are only
-- filled where a source page gave one; contacts are left for John to add.
-- Gaps: no Jacksonville/North FL promoter turned up in those sources.
insert into promoter_orgs (brand_id, name, regions, website_url, relationship_status, notes)
select b.id, v.name, v.regions::fl_region[], v.website_url, 'prospect', v.notes
from brands b
cross join (values
  ('Insomniac',                '{central_fl}', null::text,                 'Runs EDC Orlando.'),
  ('Bassrush',                 '{central_fl}', null,                       'Insomniac''s bass-music brand.'),
  ('Sunset Events',            '{tampa_bay}',  'https://www.sunsettampa.com/', 'Sunset Music Festival, Sunset On The River, Holiday RiverFest, club nights at The RITZ Ybor.'),
  ('Primal Productions',       '{central_fl}', null,                       'Orlando events and festivals (ETERNAL NYE).'),
  ('Sacred Hive',              '{central_fl}', null,                       'Southeast bass-music producer (Sound Haven, ETERNAL NYE).'),
  ('20Hz Productions',         '{central_fl}', null,                       'Orlando dubstep/riddim/underground bass events and artist development.'),
  ('UE Presents',              '{central_fl}', null,                       'Orlando afters and warehouse events (Bunker Afters).'),
  ('Shadow Sector',            '{central_fl}', null,                       'Orlando underground techno (Berlin Techno Night).'),
  ('Torque',                   '{central_fl}', null,                       'Orlando drum & bass collective since 1999.'),
  ('Florida Groves',           '{central_fl}', null,                       'Annual Orlando music and arts festival.'),
  ('No Sleep',                 '{central_fl}', null,                       'Co-promotes Orlando shows with 20Hz Productions.'),
  ('Kill Your Idol',           '{south_fl}',   'https://killyouridol.com', 'Miami events.'),
  ('III Points',               '{south_fl}',   null,                       'Wynwood, Miami festival. Listed as an event; confirm the organizing entity.'),
  ('Ultra Music Festival',     '{south_fl}',   null,                       'Miami festival. Listed as an event; confirm the organizing entity and ambassador program.')
) as v(name, regions, website_url, notes)
where b.slug = 'fl-raves'
on conflict (brand_id, name) do nothing;
