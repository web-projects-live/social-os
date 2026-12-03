-- Skip the same Ticketmaster genres and add-ons the tracker's own Ticketmaster check skipped
-- (classical, country, jazz, comedy, sports and other non-music listings, parking passes and the like), and drop the ones the first
-- Whats-On-Orlando hand-off added.
create or replace function public.drops_from_whatson() returns integer
language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare
  v_tm jsonb; v_other jsonb; v_new int := 0;
begin
  with ev0 as (
    select e.*,
      (select es.raw_data from event_sources es join sources s on s.id = es.source_id
        where es.event_id = e.id and s.slug like 'ticketmaster%' order by es.scraped_at desc limit 1) as tm
    from events e
    where e.category in ('music', 'nightlife_edm', 'festival')
      and e.status = 'active'
      and e.start_datetime >= now() - interval '6 hours'
      and e.last_seen_at >= now() - interval '3 days'
      -- only events some non-Facebook source still lists
      and exists (select 1 from event_sources es join sources s on s.id = es.source_id
                  where es.event_id = e.id and s.source_type <> 'social')
  ), ev as (
    -- same genres and add-ons the tracker's own Ticketmaster check skipped
    select * from ev0
    where coalesce(tm->'classifications'->0->'genre'->>'name', '') !~* 'classical|country|religious|children|jazz|blues|folk|new age|opera|comedy'
      and title !~* 'parking|upgrade|shuttle|suite|locker'
      and coalesce(tm->'classifications'->0->'segment'->>'name', 'Music') = 'Music'
  ), items as (
    select (ev.tm is not null) as is_tm,
      jsonb_strip_nulls(jsonb_build_object(
        'dedup_key', to_char(ev.start_datetime at time zone 'America/New_York', 'YYYY-MM-DD') || '|' ||
                     left(whatson_slug(coalesce(ev.venue_name_raw, ev.city)), 40) || '|' || left(whatson_slug(ev.title), 60),
        'title', ev.title,
        'artists', coalesce((select jsonb_agg(a->>'name') from jsonb_array_elements(ev.tm->'_embedded'->'attractions') a), '[]'::jsonb),
        'venue', ev.venue_name_raw,
        'city', ev.city,
        'region', whatson_region(ev.city),
        'event_date', to_char(ev.start_datetime at time zone 'America/New_York', 'YYYY-MM-DD'),
        'end_date', case when ev.category = 'festival' and ev.end_datetime is not null
                          and (ev.end_datetime at time zone 'America/New_York')::date > (ev.start_datetime at time zone 'America/New_York')::date
                         then to_char(ev.end_datetime at time zone 'America/New_York', 'YYYY-MM-DD') end,
        'start_label', case when not ev.is_all_day then
            to_char(ev.start_datetime at time zone 'America/New_York', 'FMHH12') ||
            case when extract(minute from ev.start_datetime) <> 0 then to_char(ev.start_datetime at time zone 'America/New_York', ':MI') else '' end ||
            lower(to_char(ev.start_datetime at time zone 'America/New_York', 'am')) end,
        'kind', case when ev.title ~* 'after ?(hours|party|parties)|\mafters\M|afterparty' then 'afters'
                     when ev.category = 'festival' or ev.title ~* 'festival' then 'festival' else 'show' end,
        'onsale_at', case when coalesce((ev.tm->'sales'->'public'->>'startTBD')::boolean, false) then null
                          when (ev.tm->'sales'->'public'->>'startDateTime')::timestamptz > now() then ev.tm->'sales'->'public'->>'startDateTime' end,
        'presale_at', (select p->>'startDateTime' from jsonb_array_elements(ev.tm->'sales'->'presales') p
                        where (p->>'startDateTime')::timestamptz > now() order by p->>'startDateTime' limit 1),
        'presale_note', (select p->>'name' from jsonb_array_elements(ev.tm->'sales'->'presales') p
                          where (p->>'startDateTime')::timestamptz > now() order by p->>'startDateTime' limit 1),
        'ticket_url', ev.ticket_url,
        'event_url', ev.event_url,
        'image_url', ev.image_url,
        'price_text', ev.price_text,
        'age', ev.age_restriction,
        'tags', coalesce((select jsonb_agg(lower(g)) from (
                   select ev.tm->'classifications'->0->'genre'->>'name' g
                   union all select ev.tm->'classifications'->0->'subGenre'->>'name') x
                 where g is not null and g <> 'Undefined'), to_jsonb(coalesce(ev.tags, '{}'::text[]))),
        'raw', jsonb_build_object('whatson_id', ev.id)
      )) as item
    from ev
  )
  select coalesce(jsonb_agg(item) filter (where is_tm), '[]'), coalesce(jsonb_agg(item) filter (where not is_tm), '[]')
    into v_tm, v_other from items;

  v_new := drops_upsert('ticketmaster', v_tm) + drops_upsert('whatsonorlando', v_other);
  insert into drop_runs (source, ms, status, found, new)
    values ('whatsonorlando', 0, 'ok', jsonb_array_length(v_tm) + jsonb_array_length(v_other), v_new);
  return v_new;
end $$;

delete from public.drops d
using public.event_sources es
where d.first_source = 'ticketmaster' and cardinality(d.sources) = 1
  and es.event_id = (d.raw->'ticketmaster'->>'whatson_id')::uuid
  and (coalesce(es.raw_data->'classifications'->0->'genre'->>'name', '') ~* 'classical|country|religious|children|jazz|blues|folk|new age|opera|comedy'
       or coalesce(es.raw_data->'classifications'->0->'segment'->>'name', 'Music') <> 'Music'
       or d.title ~* 'parking|upgrade|shuttle|suite|locker');
