-- everydrop: EDMTrain kept apart from the drops feed.
--
-- EDMTrain's API terms (read Dec 2, 2026) bar combining their events with other event sources,
-- require their own event link on every event shown, cap cached data at 24 hours old, and bar
-- storing past events. So EDMTrain never goes into public.drops or the broadcast copy. It lives
-- here as a short-lived cache of upcoming Florida events, refreshed on every check, used only to
-- show John, in his private digest, which EDMTrain shows none of his other sources have.

create table if not exists public.edmtrain_events (
  edmtrain_id   bigint primary key,
  event_date    date not null,
  title         text not null,
  artists       text[] not null default '{}',
  venue         text,
  city          text,
  region        text not null default 'other_fl',
  kind          text not null default 'show',
  start_label   text,
  link          text not null,          -- EDMTrain's own event link, unmodified
  first_seen_at timestamptz not null default now(),
  fetched_at    timestamptz not null default now(),
  in_drops      boolean not null default false  -- true when one of the other sources has this show
);
alter table public.edmtrain_events enable row level security;  -- no policies: service role only

-- Read-only twin of the matching in drops_upsert: the drops row this listing would merge with, if any.
create or replace function public.drops_find_match(it jsonb)
returns uuid
language sql
stable
security definer
set search_path = public, extensions
as $$
  select d.id
  from drops d
  where d.event_date = (it->>'event_date')::date
    and (d.region = coalesce(it->>'region','other_fl') or lower(d.city) = lower(it->>'city'))
    -- afters stay apart from the main event; EDMTrain flags afters by kind, not always by title
    and ((d.kind = 'afters' or d.title ~* '(after|pre)[ -]?part(y|ies)|\mafters\M')
         = (coalesce(it->>'kind','') = 'afters' or (it->>'title') ~* '(after|pre)[ -]?part(y|ies)|\mafters\M'))
    and (
      similarity(lower(d.title), lower(it->>'title')) > 0.45
      -- looser than drops_upsert, since this only decides what to flag: one title inside the
      -- other ("Cyclops Cove 4" / "Cyclops Cove 4 (presented by Bassrush)")
      or (length(it->>'title') >= 6 and word_similarity(lower(it->>'title'), lower(d.title)) >= 0.85)
      or (length(d.title) >= 6 and word_similarity(lower(d.title), lower(it->>'title')) >= 0.85)
      or (d.venue is not null and it->>'venue' is not null
          and similarity(lower(d.venue), lower(it->>'venue')) > 0.5
          and d.artists && array(select jsonb_array_elements_text(coalesce(it->'artists','[]'::jsonb))))
      or (select count(*) from unnest(d.artists) a
          where lower(a) in (select lower(x) from jsonb_array_elements_text(coalesce(it->'artists','[]'::jsonb)) x)) >= 2
      or (d.venue is not null and it->>'venue' is not null
          and (similarity(lower(d.venue), lower(it->>'venue')) > 0.3
               or (length(split_part(d.venue, ' ', 1)) >= 4
                   and lower(split_part(d.venue, ' ', 1)) = lower(split_part(it->>'venue', ' ', 1))))
          and (exists (select 1 from unnest(d.artists) a
                       where length(a) >= 4 and word_similarity(lower(a), lower(it->>'title')) >= 0.8)
               or exists (select 1 from jsonb_array_elements_text(coalesce(it->'artists','[]'::jsonb)) x
                          where length(x) >= 4 and word_similarity(lower(x), lower(d.title)) >= 0.8)))
    )
  order by similarity(lower(d.title), lower(it->>'title')) desc
  limit 1;
$$;

-- Replace the cache with this fetch: upsert what came back, drop what didn't and anything past,
-- and recheck which shows the other sources now have. Returns how many are EDMTrain-only.
create or replace function public.edmtrain_refresh(p_items jsonb)
returns int
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  it jsonb;
  v_ids bigint[] := '{}';
begin
  for it in select * from jsonb_array_elements(p_items) loop
    if (it->>'event_date')::date < (now() at time zone 'America/New_York')::date then continue; end if;
    v_ids := v_ids || (it->>'edmtrain_id')::bigint;
    insert into edmtrain_events (edmtrain_id, event_date, title, artists, venue, city, region, kind, start_label, link, fetched_at)
    values ((it->>'edmtrain_id')::bigint, (it->>'event_date')::date, it->>'title',
      array(select jsonb_array_elements_text(coalesce(it->'artists','[]'::jsonb))),
      it->>'venue', it->>'city', coalesce(it->>'region','other_fl'), coalesce(it->>'kind','show'),
      it->>'start_label', it->>'link', now())
    on conflict (edmtrain_id) do update set
      event_date = excluded.event_date, title = excluded.title, artists = excluded.artists,
      venue = excluded.venue, city = excluded.city, region = excluded.region, kind = excluded.kind,
      start_label = excluded.start_label, link = excluded.link, fetched_at = now();
  end loop;
  delete from edmtrain_events where not (edmtrain_id = any(v_ids));
  perform edmtrain_recheck();
  return (select count(*) from edmtrain_events where not in_drops);
end;
$$;

-- Recheck the cache against drops (also run after the other sources update) and clear stale rows.
create or replace function public.edmtrain_recheck()
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  delete from edmtrain_events
  where event_date < (now() at time zone 'America/New_York')::date
     or fetched_at < now() - interval '24 hours';
  update edmtrain_events e set in_drops = drops_find_match(jsonb_build_object(
    'event_date', e.event_date, 'title', e.title, 'artists', to_jsonb(e.artists),
    'venue', e.venue, 'city', e.city, 'region', e.region, 'kind', e.kind)) is not null;
end;
$$;

revoke all on function public.drops_find_match(jsonb), public.edmtrain_refresh(jsonb), public.edmtrain_recheck() from public, anon, authenticated;

update drop_source_state set needs = 'EDMTRAIN_API_KEY secret; private gap list only (edmtrain_events), never merged into drops'
where source = 'edmtrain';
