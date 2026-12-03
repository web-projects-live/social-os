-- 023: genre tags on drops, so crew alerts only carry the sounds each member picked.
-- Genres are the ones the crew signup form offers (sms-launch/src/index.html), as slugs.
-- Every drop gets one or more genres from, in order: its source tags, its artists
-- (public.artist_genres, a research cache), its title words, then its venue's usual sound.
-- A drop with none of those stays genre-less and genre_basis = 'unsure'.

create table if not exists public.crew_genres (
  slug text primary key,
  label text not null unique,           -- exactly as the signup form sends it
  sort int not null
);
alter table public.crew_genres enable row level security;
insert into public.crew_genres (slug, label, sort) values
  ('house','House',1), ('techno','Techno',2), ('bass','Dubstep / bass',3), ('trance','Trance',4),
  ('dnb','Drum & bass',5), ('bigroom','Big room EDM',6), ('hiphop','Hip-hop',7),
  ('rock','Rock / metal',8), ('indiepop','Indie / pop',9), ('any','Anything with a beat',10)
on conflict (slug) do update set label = excluded.label, sort = excluded.sort;
comment on table public.crew_genres is 'Crew genre picks. any = everything. Service role only.';

-- Source tag -> genres (exact, lower case). Unlisted tags fall back to the patterns in drops_genres().
create table if not exists public.genre_tag_map (
  tag text primary key,
  genres text[] not null default '{}'   -- empty = tag says nothing about sound (e.g. 'concerts')
);
alter table public.genre_tag_map enable row level security;
insert into public.genre_tag_map (tag, genres) values
  ('tech house','{house}'), ('house','{house}'), ('progressive house','{house}'), ('deep house','{house}'),
  ('afro house','{house}'), ('latin house','{house}'), ('organic house','{house}'), ('funky house','{house}'),
  ('french house','{house}'), ('acid house','{house}'), ('chicago house','{house}'), ('tropical house','{house}'),
  ('uk garage','{house}'), ('uk funky','{house}'), ('disco','{house}'), ('nu disco','{house}'), ('funk','{house}'),
  ('electrofunk','{house}'), ('playa tech','{house}'), ('amapiano','{house}'), ('world club','{house}'),
  ('indie dance','{house,indiepop}'), ('bass house','{house,bass}'), ('hard house','{house,techno}'),
  ('latin club','{house,hiphop}'), ('minimal','{house,techno}'),
  ('techno','{techno}'), ('hard techno','{techno}'), ('melodic techno','{techno}'), ('schranz','{techno}'),
  ('big room hard techno','{techno}'), ('idm','{techno}'), ('electro','{techno}'), ('dark electro','{techno}'),
  ('new beat','{techno}'), ('ghettotech','{techno,bass}'), ('ebm','{techno,rock}'), ('industrial','{techno,rock}'),
  ('dubstep','{bass}'), ('bass music','{bass}'), ('trap','{bass}'), ('riddim','{bass}'), ('glitch-hop','{bass}'),
  ('glitch','{bass}'), ('future beats','{bass}'), ('beats','{bass}'), ('future bass','{bass}'), ('breaks','{bass}'),
  ('footwork','{bass}'), ('juke','{bass}'), ('latin bass','{bass}'), ('miami bass','{bass,hiphop}'),
  ('trance','{trance}'), ('hard trance','{trance}'), ('psytrance','{trance}'),
  ('hard dance','{trance,bigroom}'), ('hardstyle','{trance,bigroom}'),
  ('drum and bass','{dnb}'), ('drum & bass','{dnb}'), ('dnb','{dnb}'), ('jungle','{dnb}'),
  ('edm','{bigroom}'), ('big room','{bigroom}'), ('big room house','{bigroom}'), ('electro house','{bigroom}'),
  ('multigenre edm','{bigroom}'), ('eurodance','{bigroom}'), ('pop edm','{bigroom,indiepop}'),
  ('hip-hop','{hiphop}'), ('hip hop','{hiphop}'), ('rap','{hiphop}'), ('r&b','{hiphop}'), ('dancehall','{hiphop}'),
  ('perreo','{hiphop}'), ('reggaeton','{hiphop}'), ('afrobeats','{hiphop}'), ('baile funk','{hiphop}'),
  ('darkwave','{rock}'), ('goth','{rock}'), ('post-punk','{rock}'), ('rock','{rock}'), ('metal','{rock}'), ('punk','{rock}'),
  ('synthpop','{indiepop}'), ('pop','{indiepop}'), ('chillwave','{indiepop}'), ('indie','{indiepop}'),
  ('concerts','{}'), ('clubs','{}'), ('club','{}'), ('club music','{}'), ('festivals','{}'),
  ('ambient','{}'), ('electronica','{}'), ('live electronic','{}'), ('downtempo','{}')
on conflict (tag) do update set genres = excluded.genres;

-- Research cache: what each artist plays. Filled by hand/research; source says where it came from.
create table if not exists public.artist_genres (
  artist_key text primary key,          -- lower(trim(name))
  artist text not null,
  genres text[] not null default '{}',
  source text not null default 'research',
  checked_at timestamptz not null default now()
);
alter table public.artist_genres enable row level security;

-- A venue's usual sound, used only when nothing else says.
create table if not exists public.venue_genres (
  venue_key text primary key,           -- lower(trim(venue))
  venue text not null,
  genres text[] not null default '{}'
);
alter table public.venue_genres enable row level security;

alter table public.drops add column if not exists genres text[] not null default '{}';
alter table public.drops add column if not exists genre_basis text;   -- tags | artists | title | venue | unsure (comma list)
create index if not exists drops_genres_idx on public.drops using gin (genres);

alter table public.crew_push_subs add column if not exists genres text[] not null default '{}';  -- empty = everything

create or replace function public.genres_from_text(p text)
returns text[] language sql immutable as $$
  select coalesce(array_agg(g order by g), '{}') from (
    select 'dnb' g where p ~* 'drum ?(and|&|n) ?bass|\mdnb\M|\mjungle\M|neurofunk'
    union select 'bass' where p ~* 'dubstep|riddim|\mbass( music)?\M|\mtrap\M|wub|breaks\M' and p !~* 'drum ?(and|&|n) ?bass'
    union select 'trance' where p ~* 'trance|\mpsy|hardstyle|hard ?dance'
    union select 'bigroom' where p ~* '\medm\M|big ?room|hardstyle|hard ?dance'
    union select 'techno' where p ~* 'techno|\mminimal\M|\macid\M|industrial|warehouse'
    union select 'house' where p ~* '\mhouse|disco|garage|amapiano'
    union select 'hiphop' where p ~* 'hip.?hop|\mrap\M|r&b|reggaeton|dancehall|afrobeat|perreo'
    union select 'rock' where p ~* '\mrock\M|metal|\mpunk|\memo\M|\mgoth'
    union select 'indiepop' where p ~* '\mindie\M|\mpop\M|synth ?pop'
  ) x
$$;

create or replace function public.drops_genres(p_tags text[], p_artists text[], p_title text, p_venue text, out genres text[], out basis text)
language plpgsql stable set search_path = public as $$
declare g text[] := '{}'; b text[] := '{}'; t text; m text[];
begin
  foreach t in array coalesce(p_tags, '{}') loop
    select gm.genres into m from genre_tag_map gm where gm.tag = lower(trim(t));
    if not found then m := genres_from_text(t); end if;
    g := g || m;
  end loop;
  if cardinality(g) > 0 then b := b || 'tags'::text; end if;
  -- Artists only when the source's own tags said nothing (event tags are the better signal).
  if cardinality(g) = 0 then
    select coalesce(array_agg(x), '{}') into m from (
      select unnest(ag.genres) x from artist_genres ag where ag.artist_key = any (select lower(trim(a)) from unnest(coalesce(p_artists,'{}')) a)) s;
    if cardinality(m) > 0 then g := m; b := b || 'artists'::text; end if;
  end if;
  if cardinality(g) = 0 then
    g := genres_from_text(coalesce(p_title, ''));
    if cardinality(g) > 0 then b := b || 'title'::text; end if;
  end if;
  if cardinality(g) = 0 then
    select vg.genres into m from venue_genres vg where vg.venue_key = lower(trim(coalesce(p_venue, '')));
    if found and cardinality(m) > 0 then g := m; b := b || 'venue'::text; end if;
  end if;
  select coalesce(array_agg(distinct x order by x), '{}') into genres from unnest(g) x where x <> 'any';
  basis := case when cardinality(genres) = 0 then 'unsure' else array_to_string(b, ',') end;
end $$;

create or replace function public.drops_set_genres()
returns trigger language plpgsql set search_path = public as $$
declare r record;
begin
  select * into r from drops_genres(new.tags, new.artists, new.title, new.venue);
  new.genres := r.genres; new.genre_basis := r.basis;
  return new;
end $$;

drop trigger if exists drops_genres_trg on public.drops;
create trigger drops_genres_trg before insert or update of tags, artists, title, venue on public.drops
  for each row execute function public.drops_set_genres();

-- Re-tag every drop (after new research rows or map changes). Returns counts only.
create or replace function public.drops_retag()
returns jsonb language plpgsql set search_path = public as $$
declare n int;
begin
  update drops d set genres = r.genres, genre_basis = r.basis
  from (select id, (drops_genres(tags, artists, title, venue)).* from drops) r
  where r.id = d.id and (d.genres is distinct from r.genres or d.genre_basis is distinct from r.basis);
  get diagnostics n = row_count;
  return jsonb_build_object('changed', n,
    'upcoming', (select count(*) from drops where event_date >= current_date),
    'upcoming_unsure', (select count(*) from drops where event_date >= current_date and genre_basis = 'unsure'));
end $$;

revoke all on function public.drops_retag() from public, anon, authenticated;
revoke all on function public.drops_genres(text[], text[], text, text) from public, anon, authenticated;

-- EDMTrain-only list (private digest) gets the same genres from artists, title and venue.
alter table public.edmtrain_events add column if not exists genres text[] not null default '{}';
alter table public.edmtrain_events add column if not exists genre_basis text;

create or replace function public.edmtrain_set_genres()
returns trigger language plpgsql set search_path = public as $$
declare r record;
begin
  select * into r from drops_genres('{}', new.artists, new.title, new.venue);
  new.genres := r.genres; new.genre_basis := r.basis;
  return new;
end $$;

drop trigger if exists edmtrain_genres_trg on public.edmtrain_events;
create trigger edmtrain_genres_trg before insert or update of artists, title, venue on public.edmtrain_events
  for each row execute function public.edmtrain_set_genres();

create or replace function public.edmtrain_retag()
returns jsonb language plpgsql set search_path = public as $$
declare n int;
begin
  update edmtrain_events e set genres = r.genres, genre_basis = r.basis
  from (select edmtrain_id, (drops_genres('{}', artists, title, venue)).* from edmtrain_events) r
  where r.edmtrain_id = e.edmtrain_id and (e.genres is distinct from r.genres or e.genre_basis is distinct from r.basis);
  get diagnostics n = row_count;
  return jsonb_build_object('changed', n,
    'upcoming', (select count(*) from edmtrain_events where event_date >= current_date),
    'upcoming_unsure', (select count(*) from edmtrain_events where event_date >= current_date and genre_basis = 'unsure'));
end $$;
revoke all on function public.edmtrain_retag() from public, anon, authenticated;
