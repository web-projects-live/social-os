-- 030: crew app subgenre filters and profile sounds.
--
-- Subgenres come only from the tags the listing sites themselves put on a show (drops.tags), matched
-- exactly (lower case, "_" read as a space). Nothing is guessed: a show with no matching tag has no
-- subgenre and is found through its main genre only.
--

create table if not exists public.crew_subgenres (
  slug text primary key,
  label text not null,
  parent text not null references public.crew_genres(slug),
  tags text[] not null,
  sort int not null
);
alter table public.crew_subgenres enable row level security;
revoke all on public.crew_subgenres from anon, authenticated;
comment on table public.crew_subgenres is 'Crew app subgenres: listing-site tags (exact, lower case) grouped under a crew_genres parent. Service role only.';

insert into public.crew_subgenres (slug, label, parent, tags, sort) values
  ('tech-house',    'Tech house',             'house',    '{tech house,playa tech}', 1),
  ('prog-house',    'Progressive house',      'house',    '{progressive house}', 2),
  ('deep-house',    'Deep house',             'house',    '{deep house}', 3),
  ('melodic-house', 'Melodic & organic house','house',    '{melodic house,organic house,melodic house & techno}', 4),
  ('afro-house',    'Afro house',             'house',    '{afro house,amapiano}', 5),
  ('latin-house',   'Latin house',            'house',    '{latin house,latin club}', 6),
  ('disco',         'Disco & nu disco',       'house',    '{disco,nu disco,funky house,french house,funk,electrofunk}', 7),
  ('bass-house',    'Bass house',             'house',    '{bass house}', 8),
  ('ukg',           'UK garage',              'house',    '{uk garage,uk funky,garage,speed garage}', 9),
  ('indie-dance',   'Indie dance',            'house',    '{indie dance}', 10),
  ('hard-house',    'Hard house',             'house',    '{hard house}', 11),
  ('acid-house',    'Acid & Chicago house',   'house',    '{acid house,chicago house}', 12),
  ('melodic-techno','Melodic techno',         'techno',   '{melodic techno,melodic house & techno}', 1),
  ('hard-techno',   'Hard techno',            'techno',   '{hard techno,schranz,big room hard techno}', 2),
  ('minimal',       'Minimal & deep tech',    'techno',   '{minimal,deep tech}', 3),
  ('electro',       'Electro',                'techno',   '{electro,dark electro,ghettotech}', 4),
  ('industrial',    'Industrial & EBM',       'techno',   '{industrial,ebm,new beat}', 5),
  ('idm',           'IDM & experimental',     'techno',   '{idm,experimental}', 6),
  ('dubstep',       'Dubstep',                'bass',     '{dubstep,brostep}', 1),
  ('riddim',        'Riddim',                 'bass',     '{riddim}', 2),
  ('trap',          'Trap',                   'bass',     '{trap}', 3),
  ('future-bass',   'Future bass',            'bass',     '{future bass}', 4),
  ('breaks',        'Breaks',                 'bass',     '{breaks,breakbeat}', 5),
  ('glitch',        'Glitch hop & beats',     'bass',     '{glitch-hop,glitch hop,glitch,beats,future beats}', 6),
  ('footwork',      'Footwork & juke',        'bass',     '{footwork,juke}', 7),
  ('miami-bass',    'Miami bass',             'bass',     '{miami bass,latin bass}', 8),
  ('psytrance',     'Psytrance',              'trance',   '{psytrance,psy trance,goa,goa trance}', 1),
  ('hard-trance',   'Hard trance',            'trance',   '{hard trance}', 2),
  ('uplifting',     'Uplifting & progressive trance', 'trance', '{uplifting trance,progressive trance,vocal trance}', 3),
  ('jungle',        'Jungle',                 'dnb',      '{jungle}', 1),
  ('liquid',        'Liquid',                 'dnb',      '{liquid,liquid funk,liquid dnb}', 2),
  ('neurofunk',     'Neurofunk',              'dnb',      '{neurofunk}', 3),
  ('hardstyle',     'Hardstyle & hard dance', 'bigroom',  '{hardstyle,hard dance,rawstyle,hardcore}', 1),
  ('electro-house', 'Electro & big room house','bigroom', '{electro house,big room,big room house}', 2),
  ('pop-edm',       'Pop EDM',                'bigroom',  '{pop edm,dance pop,eurodance}', 3),
  ('rnb',           'R&B',                    'hiphop',   '{r&b}', 1),
  ('reggaeton',     'Reggaeton & Latin',      'hiphop',   '{reggaeton,perreo,baile funk}', 2),
  ('dancehall',     'Dancehall & reggae',     'hiphop',   '{dancehall,reggae}', 3),
  ('afrobeats',     'Afrobeats',              'hiphop',   '{afrobeats}', 4),
  ('metal',         'Metal',                  'rock',     '{metal,heavy metal,metalcore}', 1),
  ('goth',          'Goth & darkwave',        'rock',     '{goth,darkwave,post-punk}', 2),
  ('punk',          'Punk',                   'rock',     '{punk,pop punk}', 3),
  ('alt-rock',      'Alternative',            'rock',     '{alternative,alternative rock}', 4),
  ('synthpop',      'Synthpop',               'indiepop', '{synthpop}', 1),
  ('pop',           'Pop',                    'indiepop', '{pop}', 2),
  ('indie',         'Indie',                  'indiepop', '{indie}', 3)
on conflict (slug) do update set label = excluded.label, parent = excluded.parent, tags = excluded.tags, sort = excluded.sort;

-- Profile: favourite sounds (crew_genres or crew_subgenres slugs), set in the app's profile editor.
alter table public.crew_profiles add column if not exists sounds text[] not null default '{}';
