-- Dec 13, 2026: fewer false gaps in the private EDMTrain gap list.
-- drops_find_match (used when sources merge) stays as it is. The gap check gets a looser second try,
-- for shows the tracker has under another title, city or region:
--   * same date, and the same venue (or the same region or city), and
--   * a close title, or the same venue with a shared artist ("Liquid Earth (Urulu)" = "Liquid Earth").
-- It skips the afters check when the venue matches, so "After Service: Morabito..." matches EDMTrain's
-- "Morabito, Miguel Clark, Naim Zarzour" at the same address.
create or replace function public.drops_find_gap_match(it jsonb)
returns uuid
language sql stable security definer
set search_path to 'public', 'extensions'
as $$
  select coalesce(public.drops_find_match(it), (
    select d.id
    from drops d
    cross join lateral (
      select
        array(select lower(trim(regexp_replace(x, '\s*\([^)]*\)', '', 'g')))
                from jsonb_array_elements_text(coalesce(it->'artists', '[]'::jsonb)) x
               where length(trim(x)) >= 4) as ia,
        array(select lower(trim(regexp_replace(a, '\s*\([^)]*\)', '', 'g')))
                from unnest(d.artists) a
               where length(trim(a)) >= 4 and lower(a) <> 'tbd') as da,
        (d.venue is not null and it->>'venue' is not null
          and similarity(lower(d.venue), lower(it->>'venue')) > 0.6) as same_venue
    ) s
    where d.event_date = (it->>'event_date')::date
      and (s.same_venue or d.region = coalesce(it->>'region', 'other_fl') or lower(d.city) = lower(it->>'city'))
      and (
        similarity(lower(d.title), lower(it->>'title')) > 0.6
        or (s.same_venue and (s.ia && s.da or similarity(lower(d.title), lower(it->>'title')) > 0.45))
      )
    order by s.same_venue desc, similarity(lower(d.title), lower(it->>'title')) desc
    limit 1));
$$;

create or replace function public.edmtrain_recheck()
returns void
language plpgsql security definer
set search_path to 'public'
as $function$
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

  update edmtrain_events e set in_drops = e.on_instagram or drops_find_gap_match(jsonb_build_object(
    'event_date', e.event_date, 'title', e.title, 'artists', to_jsonb(e.artists),
    'venue', e.venue, 'city', e.city, 'region', e.region, 'kind', e.kind)) is not null
  where e.edmtrain_id is not null;
end;
$function$;

select public.edmtrain_recheck();
