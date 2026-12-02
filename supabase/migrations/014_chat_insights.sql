-- everydrop: insights from group chat notifications (Radiate event chats first).
-- Each notification is read in full by notif-ingest. Its text is kept only in chat_buffer, for
-- 48 hours, so a later read can catch what the first pass missed; then it is deleted. These
-- insights are kept:
--   chat_buffer    chat, display name and message text; deleted after 48 hours
--   chat_mentions  per day and chat: which upcoming show or artist was mentioned, and how often
--   chat_signals   per day and chat: how often people asked who's going, looked for tickets,
--                  rides or a crew, said they're new, promoted something, etc.
--   chat_finds     afters, house parties, pop-ups and underground shows people brought up:
--                  chat, display name, kind, a day hint, a city hint and whether the tracker
--                  already has it. No addresses, no message text. Deleted after 14 days.
--   link_finds     other links people shared (tickets, flyers, link pages) for review
--   ig_finds       Instagram profiles and posts people shared, for John to review and follow by
--                  hand. status: new / followed / skipped.
-- Messages about drugs or substances produce nothing here. Service role only (RLS on, no policies).

create table if not exists public.chat_mentions (
  day date not null default (now() at time zone 'America/New_York')::date,
  app text not null,
  chat_name text not null,
  about text not null,
  n int not null default 0,
  primary key (day, app, chat_name, about)
);

create table if not exists public.chat_signals (
  day date not null default (now() at time zone 'America/New_York')::date,
  app text not null,
  chat_name text not null,
  reason text not null,
  n int not null default 0,
  primary key (day, app, chat_name, reason)
);

create table if not exists public.chat_finds (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  day date not null default (now() at time zone 'America/New_York')::date,
  app text not null,
  chat_name text not null,
  sender text not null,
  kind text not null,
  when_hint text,
  city_hint text,
  about text  -- the tracker show it matches, null when the tracker doesn't have it
);
create unique index if not exists chat_finds_once_a_day on public.chat_finds (chat_name, sender, kind, day);

create table if not exists public.ig_finds (
  key text primary key,          -- lower-case handle, or the post URL for a post link
  kind text not null check (kind in ('profile','post')),
  url text not null,
  app text not null,
  chat_name text not null,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  times int not null default 1,
  status text not null default 'new' check (status in ('new','followed','skipped'))
);

create table if not exists public.chat_buffer (
  id bigint generated always as identity primary key,
  received_at timestamptz not null default now(),
  app text not null,
  chat_name text not null,
  sender text not null,
  body text not null
);
create index if not exists chat_buffer_received_idx on public.chat_buffer (received_at);

create table if not exists public.link_finds (
  url text primary key,
  host text not null,
  app text not null,
  chat_name text not null,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  times int not null default 1,
  status text not null default 'new' check (status in ('new','checked','skipped'))
);

alter table public.chat_buffer enable row level security;
alter table public.link_finds enable row level security;
alter table public.chat_mentions enable row level security;
alter table public.chat_signals enable row level security;
alter table public.chat_finds enable row level security;
alter table public.ig_finds enable row level security;

-- One call per chat message: bump mention and signal counts, record a find and Instagram links.
create or replace function public.chat_insights(
  p_app text, p_chat text, p_sender text,
  p_about text, p_reasons text[],
  p_kind text, p_when text, p_city text,
  p_ig jsonb,  -- [{"key":..., "kind":"profile"|"post", "url":...}]
  p_links text[] default '{}'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare r text; g jsonb; u text;
begin
  if p_about is not null then
    insert into chat_mentions (app, chat_name, about, n) values (p_app, p_chat, p_about, 1)
    on conflict (day, app, chat_name, about) do update set n = chat_mentions.n + 1;
  end if;
  foreach r in array coalesce(p_reasons, '{}') loop
    insert into chat_signals (app, chat_name, reason, n) values (p_app, p_chat, r, 1)
    on conflict (day, app, chat_name, reason) do update set n = chat_signals.n + 1;
  end loop;
  if p_kind is not null then
    insert into chat_finds (app, chat_name, sender, kind, when_hint, city_hint, about)
    values (p_app, p_chat, p_sender, p_kind, p_when, p_city, p_about)
    on conflict (chat_name, sender, kind, day) do nothing;
  end if;
  for g in select * from jsonb_array_elements(coalesce(p_ig, '[]'::jsonb)) loop
    insert into ig_finds (key, kind, url, app, chat_name)
    values (g->>'key', g->>'kind', g->>'url', p_app, p_chat)
    on conflict (key) do update set last_seen = now(), times = ig_finds.times + 1;
  end loop;
  foreach u in array coalesce(p_links, '{}') loop
    insert into link_finds (url, host, app, chat_name)
    values (u, lower(substring(u from '^https?://(?:www\.)?([^/:?#]+)')), p_app, p_chat)
    on conflict (url) do update set last_seen = now(), times = link_finds.times + 1;
  end loop;
  delete from chat_buffer where received_at < now() - interval '48 hours';
  if random() < 0.02 then
    delete from chat_finds where created_at < now() - interval '14 days';
    delete from chat_mentions where day < (now() at time zone 'America/New_York')::date - 90;
    delete from chat_signals where day < (now() at time zone 'America/New_York')::date - 90;
  end if;
end;
$$;

revoke all on function public.chat_insights(text, text, text, text, text[], text, text, text, jsonb, text[]) from public, anon, authenticated;
grant execute on function public.chat_insights(text, text, text, text, text[], text, text, text, jsonb, text[]) to service_role;

-- Keep one chat message for 48 hours, and drop anything older on every call.
create or replace function public.chat_buffer_add(p_app text, p_chat text, p_sender text, p_body text)
returns void
language sql
security definer
set search_path = public
as $$
  delete from chat_buffer where received_at < now() - interval '48 hours';
  insert into chat_buffer (app, chat_name, sender, body) values (p_app, p_chat, p_sender, left(p_body, 2000));
$$;
revoke all on function public.chat_buffer_add(text, text, text, text) from public, anon, authenticated;
grant execute on function public.chat_buffer_add(text, text, text, text) to service_role;

-- drop_mention also matches a show's core name inside a chat message ("going to Wasteland this
-- weekend" -> Wasteland Orlando 2027). Core name = title before any colon, minus years, cities and
-- filler words; at least 6 letters and not a common word. The close match on title or artist wins first.
-- (Applied live as everydrop_drop_mention_core_name.)
create or replace function public.drop_core_name(p_title text) returns text
language sql immutable set search_path = public as $$
  select nullif(trim(regexp_replace(regexp_replace(lower(split_part(p_title, ':', 1)),
    '\(.*?\)|\m(20\d\d|presents?|florida|fl|orlando|tampa( bay)?|miami( beach)?|ybor|st\.? ?pete|jacksonville|fort lauderdale|west palm|the|tour|live|weekend|night|festival|fest|party|edition)\M',
    ' ', 'g'), '\s+', ' ', 'g')), '')
$$;

create or replace function public.drop_mention(p_text text)
returns text language sql stable security definer set search_path to 'public', 'extensions' as $$
  with live as (
    select d.* from drops d where coalesce(d.end_date, d.event_date) >= (now() at time zone 'America/New_York')::date
  ), close as (
    select coalesce(nullif(d.artists[1], ''), d.title) as name, s.score, d.event_date
    from live d
    cross join lateral (
      select greatest(
        word_similarity(lower(d.title), lower(p_text)),
        coalesce((select max(word_similarity(lower(a), lower(p_text))) from unnest(d.artists) a where length(a) >= 4), 0)
      ) as score
    ) s
    where s.score >= 0.8
  ), core as (
    select d.title as name, length(c.core) as len, d.event_date
    from live d cross join lateral (select drop_core_name(d.title) as core) c
    where length(c.core) >= 6
      and c.core !~ '^(paradise|art week|pickle|sunset|sunrise|rooftop|warehouse|halloween|new years?( eve)?|nye|day party|pool party|brunch|block party|underground|afters|after party|open air|session|sessions|takeover|showcase)$'
      and lower(p_text) ~ ('\m' || regexp_replace(c.core, '([.^$*+?()[\]{}|\\-])', '\\\1', 'g') || '\M')
  )
  select name from (
    select name, 1 as rank, -score as k, event_date from close
    union all select name, 2, -len, event_date from core
  ) x order by rank, k, event_date limit 1
$$;
