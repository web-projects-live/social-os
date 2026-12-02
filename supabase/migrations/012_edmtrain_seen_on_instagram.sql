-- An EDMTrain show also counts as covered when the venue's own Instagram (read through the
-- Graph API, see ig_posts) has a post naming one of the show's artists, in the caption or on
-- the flyer. Nothing from EDMTrain is copied anywhere: this only sets flags on edmtrain_events,
-- so the private "only on EDMTrain" digest list stops listing shows the venue already posted.
alter table public.ig_accounts add column if not exists edmtrain_venues text[] not null default '{}';
alter table public.edmtrain_events add column if not exists on_instagram boolean not null default false;

-- Venue names as EDMTrain writes them, for the venues that put the most shows on that list.
update public.ig_accounts a set edmtrain_venues = v.names
from (values
  ('theritzybor',       array['The Ritz Ybor']),
  ('celine_orlando',    array['Celine']),
  ('deccalive',         array['Decca Live']),
  ('treehousemiami',    array['Treehouse Miami Beach']),
  ('tampak_vip',        array['TK Lounge']),
  ('zeyzeymiami',       array['ZeyZey Miami']),
  ('upsidewynwood',     array['Upside']),
  ('jannuslive',        array['Jannus Live']),
  ('palmtreeclubmiami', array['Palm Tree Club Miami']),
  ('clubspace',         array['Club Space','The Ground at Space']),
  ('donotsit',          array['Do Not Sit On The Furniture']),
  ('selva_miami',       array['Selva Miami'])
) as v(handle, names)
where a.handle = v.handle;

create or replace function public.edmtrain_recheck()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update edmtrain_events e set on_instagram = exists (
    select 1
    from ig_accounts a join ig_posts p on p.handle = a.handle
    where (e.venue = any(a.edmtrain_venues) or lower(a.name) = lower(e.venue))
      and exists (
        select 1 from unnest(e.artists) art
        where length(regexp_replace(lower(art), '[^a-z0-9]', '', 'g')) >= 4
          and position(regexp_replace(lower(art), '[^a-z0-9]', '', 'g')
                in regexp_replace(lower(coalesce(p.caption, '') || ' ' || coalesce(p.ocr_text, '')), '[^a-z0-9]', '', 'g')) > 0))
  where e.edmtrain_id is not null;

  update edmtrain_events e set in_drops = e.on_instagram or drops_find_match(jsonb_build_object(
    'event_date', e.event_date, 'title', e.title, 'artists', to_jsonb(e.artists),
    'venue', e.venue, 'city', e.city, 'region', e.region, 'kind', e.kind)) is not null
  where e.edmtrain_id is not null;
end;
$$;
revoke all on function public.edmtrain_recheck() from public, anon, authenticated;

select public.edmtrain_recheck();

-- @treehousemiami turned out to be a recording studio, not the Miami Beach club: stop reading it.
update public.ig_accounts set enabled = false, status = 'mismatch', last_error = 'TREEHOUSE STUDIOS, not the Miami Beach club'
 where handle = 'treehousemiami';
delete from public.ig_posts where handle = 'treehousemiami';
