-- everydrop: a second matching rule for merging listings of the same show from different
-- sources (Techno Airlines overlaps 19hz in Miami): same date and area, and either two or more
-- shared artists, or a loosely matching venue with one listing's artist named in the other's title.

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
          -- two or more of the same artists on the same night in the same area is the same show,
          -- however differently two listings word the title or venue
          or (select count(*) from unnest(d.artists) a
              where lower(a) in (select lower(x) from jsonb_array_elements_text(coalesce(it->'artists','[]'::jsonb)) x)) >= 2
          -- the same venue (loosely: "Jolene Downtown" / "Jolene Sound Room Miami") and one listing's
          -- artist named in the other's title ("Paco Osuna" / "Basel: Paco Osuna, Priku ...")
          or (d.venue is not null and it->>'venue' is not null
              and (similarity(lower(d.venue), lower(it->>'venue')) > 0.3
                   or (length(split_part(d.venue, ' ', 1)) >= 4
                       and lower(split_part(d.venue, ' ', 1)) = lower(split_part(it->>'venue', ' ', 1))))
              and (exists (select 1 from unnest(d.artists) a
                           where length(a) >= 4 and word_similarity(lower(a), lower(v_title)) >= 0.8)
                   or exists (select 1 from jsonb_array_elements_text(coalesce(it->'artists','[]'::jsonb)) x
                              where length(x) >= 4 and word_similarity(lower(x), lower(d.title)) >= 0.8)))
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

-- New source: Techno Airlines' Florida city pages (schema.org event data; robots.txt allows them).
-- Six pages a check, every 3 hours.
insert into public.drop_source_state (source, enabled, min_interval_minutes, needs)
values ('technoairlines', true, 180, null)
on conflict (source) do nothing;
