-- everydrop drop tracker: Florida show announcements, on-sales, presales and afters.
-- Filled by the drops-collect Edge Function (service role). No anon/authenticated access;
-- John reads it in the Supabase Table Editor or through the digest.

create table if not exists public.drops (
  id uuid primary key default gen_random_uuid(),
  dedup_key text unique not null,              -- date|venue|title, normalized
  title text not null,
  artists text[] not null default '{}',
  venue text,
  city text,
  region text not null default 'other_fl',     -- central_fl | tampa_bay | south_fl | north_fl | other_fl
  event_date date not null,
  end_date date,
  start_label text,                            -- local time as the source printed it, e.g. "10pm-4am"
  kind text not null default 'show'
    check (kind in ('show','festival','afters')),
  onsale_at timestamptz,                       -- public on-sale, when a source gives it
  presale_at timestamptz,
  presale_note text,
  ticket_url text,
  event_url text,
  image_url text,
  price_text text,
  age text,
  tags text[] not null default '{}',
  sources text[] not null default '{}',
  first_source text not null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  onsale_changed_at timestamptz,               -- set when on-sale/presale info first appears or moves
  broadcast_at timestamptz,                    -- set by hand when it went out on the channel
  raw jsonb not null default '{}'::jsonb
);

create index if not exists drops_event_date_idx on public.drops (event_date);
create index if not exists drops_first_seen_idx on public.drops (first_seen_at desc);
create index if not exists drops_onsale_idx on public.drops (onsale_at) where onsale_at is not null;
create index if not exists drops_title_trgm_idx on public.drops using gin (title gin_trgm_ops);

comment on table public.drops is
  'everydrop drop tracker: one row per Florida event, merged across sources. Service role only.';

create table if not exists public.drop_source_state (
  source text primary key,
  enabled boolean not null default true,
  min_interval_minutes int not null default 60,
  needs text,                                  -- e.g. 'TICKETMASTER_API_KEY secret'
  last_checked_at timestamptz,
  last_hash text,
  last_status text,
  last_found int,
  last_new int,
  last_error text
);

create table if not exists public.drop_runs (
  id bigint generated always as identity primary key,
  source text not null,
  started_at timestamptz not null default now(),
  ms int,
  status text not null,
  found int,
  new int,
  error text
);
create index if not exists drop_runs_started_idx on public.drop_runs (started_at desc);

create table if not exists public.drop_digests (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  since timestamptz not null,
  item_count int not null,
  digest_text text not null,
  broadcast_text text not null
);

alter table public.drops enable row level security;
alter table public.drop_source_state enable row level security;
alter table public.drop_runs enable row level security;
alter table public.drop_digests enable row level security;
-- No policies on purpose: only the service role (Edge Function, dashboard) reads or writes.

insert into public.drop_source_state (source, enabled, min_interval_minutes, needs) values
  ('insomniac',    true,  60,  null),
  ('19hz_miami',   true,  60,  null),
  ('ticketmaster', true,  60,  'TICKETMASTER_API_KEY Edge Function secret'),
  ('edmtrain',     true,  120, 'EDMTRAIN_API_KEY Edge Function secret')
on conflict (source) do nothing;

-- Merge a batch of normalized items from one source. Matches an existing row by exact
-- dedup_key, else by same date + same city/region + similar title or venue+artist.
-- Returns the number of rows that were new.
create or replace function public.drops_upsert(p_source text, p_items jsonb)
returns int
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  it jsonb;
  v_id uuid;
  v_new int := 0;
  v_title text;
  v_date date;
  v_onsale timestamptz;
  v_presale timestamptz;
begin
  for it in select * from jsonb_array_elements(p_items) loop
    v_title := it->>'title';
    v_date := (it->>'event_date')::date;
    v_onsale := nullif(it->>'onsale_at','')::timestamptz;
    v_presale := nullif(it->>'presale_at','')::timestamptz;
    v_id := null;

    select id into v_id from drops where dedup_key = it->>'dedup_key';

    if v_id is null then
      select d.id into v_id
      from drops d
      where d.event_date = v_date
        and (d.region = coalesce(it->>'region','other_fl') or lower(d.city) = lower(it->>'city'))
        and (
          similarity(lower(d.title), lower(v_title)) > 0.45
          or (d.venue is not null and it->>'venue' is not null
              and similarity(lower(d.venue), lower(it->>'venue')) > 0.5
              and d.artists && array(select jsonb_array_elements_text(coalesce(it->'artists','[]'::jsonb))))
        )
      order by similarity(lower(d.title), lower(v_title)) desc
      limit 1;
    end if;

    if v_id is null then
      insert into drops (dedup_key, title, artists, venue, city, region, event_date, end_date,
        start_label, kind, onsale_at, presale_at, presale_note, ticket_url, event_url, image_url,
        price_text, age, tags, sources, first_source, onsale_changed_at, raw)
      values (it->>'dedup_key', v_title,
        array(select jsonb_array_elements_text(coalesce(it->'artists','[]'::jsonb))),
        it->>'venue', it->>'city', coalesce(it->>'region','other_fl'), v_date,
        nullif(it->>'end_date','')::date, it->>'start_label', coalesce(it->>'kind','show'),
        v_onsale, v_presale, it->>'presale_note', it->>'ticket_url', it->>'event_url',
        it->>'image_url', it->>'price_text', it->>'age',
        array(select jsonb_array_elements_text(coalesce(it->'tags','[]'::jsonb))),
        array[p_source], p_source,
        case when v_onsale is not null or v_presale is not null then now() end,
        jsonb_build_object(p_source, it->'raw'))
      on conflict (dedup_key) do nothing;
      if found then v_new := v_new + 1; end if;
    else
      update drops d set
        last_seen_at = now(),
        sources = case when p_source = any(d.sources) then d.sources else d.sources || p_source end,
        artists = case when cardinality(d.artists) = 0 then
                    array(select jsonb_array_elements_text(coalesce(it->'artists','[]'::jsonb))) else d.artists end,
        venue = coalesce(d.venue, it->>'venue'),
        start_label = coalesce(d.start_label, it->>'start_label'),
        kind = case when it->>'kind' = 'afters' then 'afters' else d.kind end,
        ticket_url = coalesce(d.ticket_url, it->>'ticket_url'),
        event_url = coalesce(d.event_url, it->>'event_url'),
        image_url = coalesce(d.image_url, it->>'image_url'),
        price_text = coalesce(d.price_text, it->>'price_text'),
        age = coalesce(d.age, it->>'age'),
        onsale_at = coalesce(v_onsale, d.onsale_at),
        presale_at = coalesce(v_presale, d.presale_at),
        presale_note = coalesce(it->>'presale_note', d.presale_note),
        onsale_changed_at = case
          when (v_onsale is not null and v_onsale is distinct from d.onsale_at)
            or (v_presale is not null and v_presale is distinct from d.presale_at) then now()
          else d.onsale_changed_at end,
        raw = d.raw || jsonb_build_object(p_source, it->'raw')
      where d.id = v_id;
    end if;
  end loop;
  return v_new;
end;
$$;

revoke all on function public.drops_upsert(text, jsonb) from public, anon, authenticated;
grant execute on function public.drops_upsert(text, jsonb) to service_role;

-- What changed since a moment: new events, plus on-sale/presale news, soonest on-sale first.
create or replace function public.drops_since(p_since timestamptz)
returns setof public.drops
language sql
stable
security definer
set search_path = public
as $$
  select * from drops d
  where (d.first_seen_at >= p_since or d.onsale_changed_at >= p_since)
    and coalesce(d.end_date, d.event_date) >= (now() at time zone 'America/New_York')::date
  order by
    case when coalesce(d.presale_at, d.onsale_at) >= now() then 0 else 1 end,
    coalesce(d.presale_at, d.onsale_at) nulls last,
    d.event_date,
    d.title
$$;

revoke all on function public.drops_since(timestamptz) from public, anon, authenticated;
grant execute on function public.drops_since(timestamptz) to service_role;
