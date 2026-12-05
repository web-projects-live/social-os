-- 034: everydrop Texts, our own text signup and journeys (modeled on Laylo, with topic picks).
--
-- How fans join (both paths end in an active subscriber with a consent record):
--   1. One tap on everydroplive.com/text.html opens their messaging app with "JOIN" plus the topics they
--      tapped, e.g. "JOIN: ticket drops, free tickets, house, bass". Their own text is the opt-in.
--   2. On a computer: they type their number on the page, we text them once, and they reply YES.
-- Every subscriber only gets texts that match the topics, sounds and regions they picked.
--
-- Nothing is sent while sms_config.enabled is false (the default) or the provider secrets are missing.
-- All tables are service role only (RLS on, no policies). The public page talks to the `sms` Edge Function.
-- Provider-neutral: the function supports Twilio or Telnyx (SMS_PROVIDER secret).

-- What fans can pick. kind: topic (what kind of text), genre (crew_genres slug), region.
create table if not exists public.sms_topics (
  slug text primary key,
  kind text not null check (kind in ('topic','genre','region')),
  label text not null,                   -- shown on the page and in texts
  words text[] not null default '{}',    -- lower-case words that pick it in a JOIN text
  sort int not null default 0,
  active boolean not null default true
);
alter table public.sms_topics enable row level security;
revoke all on public.sms_topics from anon, authenticated;
comment on table public.sms_topics is 'everydrop Texts: things a fan can pick (topics, sounds, regions). Service role only.';

insert into public.sms_topics (slug, kind, label, words, sort) values
  ('drops',      'topic',  'Ticket drops',         '{ticket drops,drops,onsale,on sale,presale}', 1),
  ('free',       'topic',  'Free tickets',          '{free tickets,free ticket,free,giveaway,giveaways}', 2),
  ('meetups',    'topic',  'Crew meetups',          '{crew meetups,meetups,meetup,crew}', 3),
  ('weekend',    'topic',  'This weekend roundup',  '{weekend,roundup,this weekend}', 4),
  ('house',      'genre',  'House',                 '{house,tech house}', 11),
  ('techno',     'genre',  'Techno',                '{techno}', 12),
  ('bass',       'genre',  'Dubstep / bass',        '{dubstep,bass music,riddim}', 13),
  ('trance',     'genre',  'Trance',                '{trance,psytrance,psy}', 14),
  ('dnb',        'genre',  'Drum & bass',           '{drum & bass,drum and bass,dnb}', 15),
  ('bigroom',    'genre',  'Big room EDM',          '{big room,edm}', 16),
  ('hiphop',     'genre',  'Hip-hop',               '{hip-hop,hip hop,rap}', 17),
  ('rock',       'genre',  'Rock / metal',          '{rock,metal}', 18),
  ('indiepop',   'genre',  'Indie / pop',           '{indie,pop}', 19),
  ('central_fl', 'region', 'Orlando',               '{orlando,central}', 21),
  ('tampa_bay',  'region', 'Tampa Bay',             '{tampa,st pete}', 22),
  ('south_fl',   'region', 'Miami / South FL',      '{miami,south florida,fort lauderdale}', 23),
  ('north_fl',   'region', 'North FL / Jax',        '{jacksonville,jax,gainesville,north florida}', 24)
on conflict (slug) do update set kind = excluded.kind, label = excluded.label, words = excluded.words, sort = excluded.sort;

-- One row per phone number. Empty topics/genres/regions = everything in that group.
create table if not exists public.sms_subscribers (
  id uuid primary key default gen_random_uuid(),
  phone text not null unique check (phone ~ '^\+1[2-9][0-9]{9}$'),
  status text not null default 'pending' check (status in ('pending','active','stopped')),
  first_name text check (first_name is null or char_length(first_name) <= 40),
  topics text[] not null default '{}',
  genres text[] not null default '{}',
  regions text[] not null default '{}',
  source text not null check (source in ('keyword','web')),   -- how they joined
  prefs_token_hash text unique,          -- sha256 of the private link token in their welcome text
  consent_text text,                     -- the exact disclosure shown or sent when they joined
  consent_at timestamptz,                -- when consent was completed (their JOIN text, or their YES)
  consent_ip text,                       -- web path only
  consent_user_agent text,               -- web path only
  consent_page text,
  confirm_sent_at timestamptz,           -- web path: when we sent "reply YES"
  welcomed_at timestamptz,
  stopped_at timestamptz,
  last_sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.sms_subscribers enable row level security;
revoke all on public.sms_subscribers from anon, authenticated;
create index if not exists sms_subscribers_status_idx on public.sms_subscribers (status);
comment on table public.sms_subscribers is 'everydrop Texts subscribers and their consent record. Service role only. Keep consent and stop records 5 years (privacy.html).';

-- Every text in or out. Reply bodies are cleared 90 days after read (privacy.html).
create table if not exists public.sms_messages (
  id bigint generated always as identity primary key,
  subscriber_id uuid references public.sms_subscribers(id) on delete set null,
  phone text not null,
  direction text not null check (direction in ('in','out')),
  kind text not null,                    -- join, yes, stop, start, help, prefs, confirm, welcome, alert, reply, other
  body text,
  media_url text,
  campaign_id bigint,
  provider_id text,
  status text,
  error text,
  created_at timestamptz not null default now()
);
alter table public.sms_messages enable row level security;
revoke all on public.sms_messages from anon, authenticated;
create index if not exists sms_messages_phone_idx on public.sms_messages (phone, created_at desc);
create index if not exists sms_messages_month_idx on public.sms_messages (subscriber_id, created_at) where direction = 'out';
comment on table public.sms_messages is 'everydrop Texts message log. Service role only.';

-- A text to the crew. John approves every one: the function only sends a campaign whose approved_at is set.
create table if not exists public.sms_campaigns (
  id bigint generated always as identity primary key,
  topic text not null references public.sms_topics(slug),
  genres text[] not null default '{}',   -- empty = every sound
  regions text[] not null default '{}',  -- empty = all of Florida
  body text not null check (char_length(body) between 1 and 300),
  link text check (link is null or link ~ '^https://'),
  approved_at timestamptz,
  audience_count int,
  sent_count int,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.sms_campaigns enable row level security;
revoke all on public.sms_campaigns from anon, authenticated;
comment on table public.sms_campaigns is 'everydrop Texts alerts. Sent only after approved_at is set (John''s yes). Service role only.';

-- Journey texts: the words of each automatic text, so they can be edited without code changes.
create table if not exists public.sms_journey_texts (
  key text primary key,                  -- confirm, welcome, welcome_web, prefs_saved, help, already, stopped
  body text not null,
  media_path text,                       -- path on everydroplive.com sent as MMS media (the contact card)
  approved boolean not null default false  -- John has OK'd this wording; unapproved texts are never sent
);
alter table public.sms_journey_texts enable row level security;
revoke all on public.sms_journey_texts from anon, authenticated;
comment on table public.sms_journey_texts is 'everydrop Texts automatic replies. {prefs} = private link to change picks, {picks} = what they picked. Sent only when approved.';

insert into public.sms_journey_texts (key, body, media_path) values
  ('confirm',
   'everydrop Texts: reply YES to get Florida show alerts you picked. Up to 8 msgs/mo. Msg & data rates may apply. Reply HELP for help, STOP to cancel.',
   null),
  ('welcome',
   'everydrop: you''re in! You''ll get {picks}. Save our card so you know it''s us. Change picks anytime: {prefs} Up to 8 msgs/mo, msg & data rates may apply. Reply HELP for help, STOP to cancel.',
   '/everydrop.vcf'),
  ('prefs_saved',
   'everydrop: saved. You''ll get {picks}. Reply STOP to cancel.',
   null),
  ('already',
   'everydrop: you''re already in. Change what you get here: {prefs} Reply STOP to cancel.',
   null),
  ('help',
   'everydrop Texts: Florida show alerts you picked, up to 8 msgs/mo. Help: john@everydroplive.com. Msg & data rates may apply. Reply STOP to cancel.',
   null),
  ('stopped',
   'everydrop: you''re unsubscribed and won''t get more texts. Reply START to rejoin.',
   null)
on conflict (key) do nothing;

create table if not exists public.sms_config (
  id int primary key default 1 check (id = 1),
  enabled boolean not null default false,       -- master switch: nothing is sent while false
  provider_handles_keywords boolean not null default true,  -- provider answers STOP/HELP itself; we only record them
  monthly_cap int not null default 8,           -- matches terms.html
  quiet_start time not null default '19:30',    -- no alerts after 7:30 PM ET
  quiet_end time not null default '10:00',      -- or before 10 AM ET
  web_confirms_per_day int not null default 100 -- limit on "reply YES" texts from the web form (anti-abuse)
);
alter table public.sms_config enable row level security;
revoke all on public.sms_config from anon, authenticated;
insert into public.sms_config (id) values (1) on conflict (id) do nothing;
comment on table public.sms_config is 'everydrop Texts switches. enabled stays false until the 10DLC campaign is approved and John OKs the texts.';

-- Who a campaign reaches: active, picked this topic (or picked no topics), sound and region match,
-- under the monthly cap. "any" in genres means every sound.
create or replace function public.sms_audience(p_campaign bigint)
returns table (subscriber_id uuid, phone text)
language sql stable security definer set search_path = public as $$
  select s.id, s.phone
  from sms_campaigns c
  join sms_subscribers s on s.status = 'active'
  where c.id = p_campaign
    and (cardinality(s.topics) = 0 or c.topic = any(s.topics))
    and (cardinality(c.genres) = 0 or cardinality(s.genres) = 0 or 'any' = any(s.genres) or s.genres && c.genres)
    and (cardinality(c.regions) = 0 or cardinality(s.regions) = 0 or s.regions && c.regions)
    and (select count(*) from sms_messages m
         where m.subscriber_id = s.id and m.direction = 'out' and m.kind = 'alert'
           and m.created_at > now() - interval '30 days') < (select monthly_cap from sms_config where id = 1)
$$;
revoke all on function public.sms_audience(bigint) from public, anon, authenticated;
