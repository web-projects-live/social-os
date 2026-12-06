-- Areas and towns for the show feed (Dec 6, 2026).
-- The collector sets drops.region from the city text it finds; some sources give no city (Instagram, Techno
-- Airlines) or an odd one ("Tampa Bay", "Saint Augustine", a wrong "San Francisco"). This keeps one clean town
-- name per show and puts it in the right area, so the crew app can filter by area and then by town:
--   central_fl  Orlando area (Orlando, Winter Park, Sanford, Kissimmee, Daytona, Space Coast...)
--   tampa_bay   Tampa Bay (Tampa, St. Petersburg, Clearwater, Sarasota...)
--   south_fl    Miami and South FL (Miami, Miami Beach, Fort Lauderdale, Palm Beach... and SW FL)
--   north_fl    North FL and Panhandle (Jacksonville, St. Augustine, Gainesville, Tallahassee, Pensacola...)
--   other_fl    anywhere we can't place yet
-- drop_places: kind 'city' maps a city spelling (lowercase) to its clean name and area; kind 'venue' maps a
-- venue name (lowercase) to its town, for rows that arrive with no city. Add rows here to place new venues.

create table if not exists public.drop_places (
  kind text not null check (kind in ('city', 'venue')),
  key text not null,
  city text,
  region text check (region in ('central_fl', 'tampa_bay', 'south_fl', 'north_fl', 'other_fl')),
  primary key (kind, key)
);
alter table public.drop_places enable row level security; -- service role only

insert into public.drop_places (kind, key, city, region) values
  -- Orlando area
  ('city','orlando','Orlando','central_fl'), ('city','winter park','Winter Park','central_fl'),
  ('city','sanford','Sanford','central_fl'), ('city','kissimmee','Kissimmee','central_fl'),
  ('city','lake buena vista','Lake Buena Vista','central_fl'), ('city','altamonte springs','Altamonte Springs','central_fl'),
  ('city','oviedo','Oviedo','central_fl'), ('city','winter garden','Winter Garden','central_fl'),
  ('city','winter springs','Winter Springs','central_fl'), ('city','longwood','Longwood','central_fl'),
  ('city','lake mary','Lake Mary','central_fl'), ('city','apopka','Apopka','central_fl'),
  ('city','daytona beach','Daytona Beach','central_fl'), ('city','daytona','Daytona Beach','central_fl'),
  ('city','ormond beach','Ormond Beach','central_fl'), ('city','new smyrna beach','New Smyrna Beach','central_fl'),
  ('city','deland','DeLand','central_fl'), ('city','deltona','Deltona','central_fl'),
  ('city','melbourne','Melbourne','central_fl'), ('city','cocoa','Cocoa','central_fl'),
  ('city','cocoa beach','Cocoa Beach','central_fl'), ('city','rockledge','Rockledge','central_fl'),
  ('city','titusville','Titusville','central_fl'), ('city','palm bay','Palm Bay','central_fl'),
  ('city','ocala','Ocala','central_fl'), ('city','lakeland','Lakeland','central_fl'),
  -- Tampa Bay
  ('city','tampa','Tampa','tampa_bay'), ('city','ybor city','Tampa','tampa_bay'),
  ('city','st. petersburg','St. Petersburg','tampa_bay'), ('city','st petersburg','St. Petersburg','tampa_bay'),
  ('city','saint petersburg','St. Petersburg','tampa_bay'), ('city','st. pete','St. Petersburg','tampa_bay'),
  ('city','st pete','St. Petersburg','tampa_bay'), ('city','st. pete beach','St. Pete Beach','tampa_bay'),
  ('city','clearwater','Clearwater','tampa_bay'), ('city','clearwater beach','Clearwater','tampa_bay'),
  ('city','largo','Largo','tampa_bay'), ('city','dunedin','Dunedin','tampa_bay'),
  ('city','brandon','Brandon','tampa_bay'), ('city','sarasota','Sarasota','tampa_bay'),
  ('city','bradenton','Bradenton','tampa_bay'), ('city','tampa bay','Tampa Bay','tampa_bay'),
  -- Miami and South FL
  ('city','miami','Miami','south_fl'), ('city','miami beach','Miami Beach','south_fl'),
  ('city','north miami','North Miami','south_fl'), ('city','doral','Doral','south_fl'),
  ('city','hialeah','Hialeah','south_fl'), ('city','coral gables','Coral Gables','south_fl'),
  ('city','homestead','Homestead','south_fl'), ('city','key west','Key West','south_fl'),
  ('city','fort lauderdale','Fort Lauderdale','south_fl'), ('city','ft. lauderdale','Fort Lauderdale','south_fl'),
  ('city','ft lauderdale','Fort Lauderdale','south_fl'), ('city','hollywood','Hollywood','south_fl'),
  ('city','wilton manors','Wilton Manors','south_fl'), ('city','oakland park','Oakland Park','south_fl'),
  ('city','pompano beach','Pompano Beach','south_fl'), ('city','dania beach','Dania Beach','south_fl'),
  ('city','sunrise','Sunrise','south_fl'), ('city','boca raton','Boca Raton','south_fl'),
  ('city','delray beach','Delray Beach','south_fl'), ('city','west palm beach','West Palm Beach','south_fl'),
  ('city','lake worth','Lake Worth Beach','south_fl'), ('city','lake worth beach','Lake Worth Beach','south_fl'),
  ('city','jupiter','Jupiter','south_fl'), ('city','fort myers','Fort Myers','south_fl'),
  ('city','naples','Naples','south_fl'),
  -- North FL and Panhandle
  ('city','jacksonville','Jacksonville','north_fl'), ('city','jacksonville beach','Jacksonville Beach','north_fl'),
  ('city','st. augustine','St. Augustine','north_fl'), ('city','st augustine','St. Augustine','north_fl'),
  ('city','saint augustine','St. Augustine','north_fl'), ('city','gainesville','Gainesville','north_fl'),
  ('city','tallahassee','Tallahassee','north_fl'), ('city','pensacola','Pensacola','north_fl'),
  ('city','panama city','Panama City','north_fl'), ('city','panama city beach','Panama City Beach','north_fl'),
  ('city','destin','Destin','north_fl'),
  -- Venues that arrive with no city (or a wrong one)
  ('venue','celine orlando','Orlando',null), ('venue','elixir orlando','Orlando',null),
  ('venue','sapphire lounge','Orlando',null), ('venue','decca live','Jacksonville',null),
  ('venue','vivid music hall','Jacksonville',null), ('venue','frank brown park','Panama City Beach',null),
  ('venue','kemistry','Fort Lauderdale',null), ('venue','propaganda','Lake Worth Beach',null),
  ('venue','daer south florida','Hollywood',null), ('venue','do not sit on the furniture','Miami Beach',null),
  ('venue','edge miami','Miami',null), ('venue','factory town','Miami',null), ('venue','floyd miami','Miami',null),
  ('venue','armature works riverfront','Tampa',null), ('venue','the ritz ybor','Tampa',null),
  ('venue','jannus live','St. Petersburg',null), ('venue','egypt shrine center','Tampa',null),
  ('venue','the castle','Tampa',null), ('venue','hotel venezia','St. Petersburg',null),
  ('venue','the nest at st. pete brewing co.','St. Petersburg',null)
on conflict (kind, key) do update set city = excluded.city, region = excluded.region;

-- Before a show is saved: a known venue sets its town, a known city spelling is cleaned up, and a known town
-- sets the area. Unknown places keep what the collector found.
create or replace function public.drops_place_fix() returns trigger
language plpgsql security definer set search_path = public as $$
declare v text; c record;
begin
  select city into v from drop_places where kind = 'venue' and key = lower(btrim(new.venue));
  if v is not null then new.city := v; end if;
  select city, region into c from drop_places where kind = 'city' and key = lower(btrim(new.city));
  if found then new.city := c.city; new.region := c.region; end if;
  return new;
end $$;
revoke all on function public.drops_place_fix() from public, anon, authenticated;

drop trigger if exists drops_place_fix on public.drops;
create trigger drops_place_fix before insert or update of venue, city, region on public.drops
  for each row execute function public.drops_place_fix();

-- Clean up the shows already saved.
update public.drops set city = city;
