-- 067: subgenres on every show, and alerts per subgenre (Dec 13, 2026).
--
-- Until now a show's subgenres came only from the tags its listing site put on it (migration 030), so
-- most EDM shows had none. Now a show's subgenres (drops.subgenres, crew_subgenres slugs) come from:
--   1. its source tags (crew_subgenres.tags, exact, lower case, "_" read as a space)
--   2. words in its title (crew_subgenres.title_terms, whole words only, EDM terms that don't misfire)
--   3. the artists on the bill (artist_genres.subs), keeping only subgenres whose parent genre the show
--      already carries, so one artist's side style doesn't relabel a whole night.
-- A show with none of these keeps an empty list and is still found by its main genre.
--
-- Crew alerts can now name subgenres too: crew_prefs.subs / crew_push_subs.subs. A show matches a
-- person when it carries one of their genres OR one of their subgenres; nothing picked = everything.
-- That lets someone follow only "riddim" without getting every bass show.

-- More EDM subgenres (Genre Police teaches these too).
insert into public.crew_subgenres (slug, label, parent, tags, sort) values
  ('future-house',  'Future & slap house',       'house', '{future house,slap house}', 13),
  ('melodic-bass',  'Melodic bass',              'bass',  '{melodic bass,melodic dubstep}', 9),
  ('tearout',       'Tearout & heavy dubstep',   'bass',  '{tearout,deathstep,heavy dubstep}', 10),
  ('wave',          'Wave',                      'bass',  '{wave,wave music}', 11),
  ('midtempo',      'Midtempo',                  'bass',  '{midtempo,midtempo bass}', 12),
  ('experimental-bass', 'Experimental & wonky bass', 'bass', '{experimental bass,wonky,psybass,psydub}', 13),
  ('dancefloor-dnb','Dancefloor & jump up',      'dnb',   '{jump up,dancefloor dnb,dancefloor drum and bass}', 4)
on conflict (slug) do update set label = excluded.label, parent = excluded.parent, tags = excluded.tags, sort = excluded.sort;

-- Spellings seen on live listings that weren't matched yet.
update public.crew_subgenres set tags = array(select distinct unnest(tags || x.add)) from (values
  ('afro-house',  '{afrohouse}'::text[]),
  ('disco',       '{nu-disco,italo disco}'),
  ('breaks',      '{funky breaks}'),
  ('hard-techno', '{big room techno}'),
  ('pop',         '{electro pop,electronic pop,indie pop}')
) x(slug, add) where crew_subgenres.slug = x.slug;

insert into public.genre_tag_map (tag, genres) values
  ('afrohouse','{house}'), ('nu-disco','{house}'), ('italo disco','{house}'), ('future house','{house}'), ('slap house','{house}'),
  ('big room techno','{techno}'), ('funky breaks','{bass}'), ('melodic bass','{bass}'), ('melodic dubstep','{bass}'),
  ('tearout','{bass}'), ('deathstep','{bass}'), ('wave','{bass}'), ('midtempo','{bass}'), ('experimental bass','{bass}'),
  ('jump up','{dnb}'), ('liquid','{dnb}'), ('neurofunk','{dnb}'),
  ('hip-hop/rap','{hiphop}'), ('electro pop','{indiepop}'), ('electronic pop','{indiepop}'), ('indie pop','{indiepop}'),
  ('alternative','{rock}'), ('alternative rock','{rock}'), ('classic rock','{rock}'), ('heavy metal','{rock}'),
  ('hard rock','{rock}'), ('indie rock','{rock}'), ('alternative metal','{rock}'), ('death metal/black metal','{rock}'),
  ('nu-metal','{rock}'), ('pop punk','{rock}'), ('hardcore punk','{rock}'), ('emo','{rock}')
on conflict (tag) do nothing;

-- Whole-word title terms that reliably name a subgenre (short or ambiguous words like "trap" stay out).
alter table public.crew_subgenres add column if not exists title_terms text[] not null default '{}';
update public.crew_subgenres s set title_terms = x.t from (values
  ('tech-house', '{tech house}'::text[]), ('afro-house', '{afro house,amapiano}'), ('deep-house', '{deep house}'),
  ('melodic-techno', '{melodic techno}'), ('hard-techno', '{hard techno}'), ('dubstep', '{dubstep}'),
  ('riddim', '{riddim}'), ('psytrance', '{psytrance,psy trance}'), ('hardstyle', '{hardstyle,hard dance}'),
  ('jungle', '{jungle}'), ('disco', '{disco}'), ('ukg', '{uk garage}'), ('reggaeton', '{reggaeton,perreo}'),
  ('goth', '{goth night,darkwave}'), ('liquid', '{liquid dnb,liquid drum}'), ('melodic-bass', '{melodic bass}'),
  ('wave', '{wave music}')
) x(slug, t) where s.slug = x.slug;

-- What each artist plays, at subgenre level. Filled from research; source says where each row came from.
alter table public.artist_genres add column if not exists subs text[] not null default '{}';

alter table public.drops add column if not exists subgenres text[] not null default '{}';
create index if not exists drops_subgenres_idx on public.drops using gin (subgenres);

create or replace function public.drops_subgenres(p_tags text[], p_artists text[], p_title text, p_genres text[])
returns text[] language sql stable set search_path = public as $$
  with t as (select replace(lower(trim(x)), '_', ' ') tag from unnest(coalesce(p_tags, '{}')) x),
  hits as (
    select s.slug from crew_subgenres s where s.tags && (select coalesce(array_agg(tag), '{}') from t)
    union
    select s.slug from crew_subgenres s, unnest(s.title_terms) term
      where coalesce(p_title, '') ~* ('\m' || regexp_replace(term, '([.^$*+?()\[\]{}|\\])', '\\\1', 'g') || '\M')
    union
    select x from artist_genres ag, unnest(ag.subs) x
      where ag.artist_key = any (select lower(trim(a)) from unnest(coalesce(p_artists, '{}')) a)
        and (cardinality(coalesce(p_genres, '{}')) = 0
             or exists (select 1 from crew_subgenres s where s.slug = x and s.parent = any (p_genres)))
  )
  select coalesce(array_agg(distinct slug order by slug), '{}') from hits where slug in (select slug from crew_subgenres)
$$;
revoke all on function public.drops_subgenres(text[], text[], text, text[]) from public, anon, authenticated;

create or replace function public.drops_set_genres()
returns trigger language plpgsql set search_path = public as $$
declare r record;
begin
  select * into r from drops_genres(new.tags, new.artists, new.title, new.venue);
  new.genres := r.genres; new.genre_basis := r.basis;
  new.subgenres := drops_subgenres(new.tags, new.artists, new.title, r.genres);
  return new;
end $$;

create or replace function public.drops_retag()
returns jsonb language plpgsql set search_path = public as $$
declare n int;
begin
  update drops d set genres = r.genres, genre_basis = r.basis, subgenres = r.subs
  from (select id, g.genres, g.basis, drops_subgenres(tags, artists, title, g.genres) subs
        from drops, lateral drops_genres(tags, artists, title, venue) g) r
  where r.id = d.id and (d.genres is distinct from r.genres or d.genre_basis is distinct from r.basis
                         or d.subgenres is distinct from r.subs);
  get diagnostics n = row_count;
  return jsonb_build_object('changed', n,
    'upcoming', (select count(*) from drops where event_date >= current_date),
    'upcoming_unsure', (select count(*) from drops where event_date >= current_date and genre_basis = 'unsure'),
    'upcoming_with_subgenre', (select count(*) from drops where event_date >= current_date and cardinality(subgenres) > 0));
end $$;
revoke all on function public.drops_retag() from public, anon, authenticated;

-- Alerts per subgenre.
alter table public.crew_prefs add column if not exists subs text[] not null default '{}';
alter table public.crew_push_subs add column if not exists subs text[] not null default '{}';
comment on column public.crew_prefs.subs is 'crew_subgenres slugs. A show matches if it has one of genres OR one of subs; both empty = everything.';

-- Genre Police: sample tracks and teaching notes per subgenre. Service role only; the crew Edge Function
-- serves it (?action=genre_police), like every other crew read.
-- Audio is never stored or rehosted: the game looks up each track's official 30-second preview in the
-- player's browser at play time (Apple's iTunes Search API) and links out to Apple Music and Spotify.
create table if not exists public.genre_police (
  slug text primary key references public.crew_subgenres(slug) on delete cascade,
  bpm text,
  vibe text not null,                 -- one line: what it feels like
  listen_for text[] not null default '{}', -- 2-3 sound cues
  tracks jsonb not null default '[]', -- [{artist, title}] well-known examples
  spotify_playlist text,              -- everydrop playlist for this subgenre, once Joel makes it public
  active boolean not null default true
);
alter table public.genre_police enable row level security;
revoke all on public.genre_police from anon, authenticated;

-- Added after the first live run (Dec 13): more title terms seen on unlabeled shows.
update public.crew_subgenres set title_terms = title_terms || x.t from (values
  ('ukg','{ukg}'::text[]), ('breaks','{breakbeat,breaks night}'), ('hard-techno','{hardgroove}')
) x(slug, t) where crew_subgenres.slug = x.slug and not (crew_subgenres.title_terms @> x.t);
