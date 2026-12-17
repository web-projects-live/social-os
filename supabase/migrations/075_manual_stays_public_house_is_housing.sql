-- Dec 17, 2026 (John's ask): House is Housing Radio #101 (McQueens Social Lounge, Orlando) added to the
-- crew app from the public allevents.in listing he sent.
--
-- The show was already in drops, but only from flraves, which is a private source (its links are EDMTrain's),
-- so the crew app hid it. The row now holds the allevents listing's facts with source 'manual'.
--
-- drops_upsert: once a row carries 'manual', a later private source (one not in crew_app_config.public_sources)
-- that matches it only records the sighting in raw. It no longer joins sources or fills fields, so a show added
-- by hand can't be hidden again by the next private scrape. Public sources merge as before.
--
-- allevents.in as an automatic source: not built. Its robots.txt says bulk collection of its content is not
-- permitted and points to its official API, which needs an access request (pricing on request).
create or replace function public.drops_upsert(p_source text, p_items jsonb)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public', 'extensions'
as $function$
declare
  it jsonb;
  v_id uuid;
  v_new int := 0;
  v_title text;
  v_date date;
  v_onsale timestamptz;
  v_presale timestamptz;
  v_img text;
  v_public text[];
begin
  select coalesce((select public_sources from crew_app_config limit 1), array[]::text[]) into v_public;
  for it in select * from jsonb_array_elements(p_items) loop
    v_title := it->>'title';
    v_date := (it->>'event_date')::date;
    v_onsale := nullif(it->>'onsale_at','')::timestamptz;
    v_presale := nullif(it->>'presale_at','')::timestamptz;
    v_img := nullif(btrim(it->>'image_url'), '');
    v_id := null;

    select id into v_id from drops where dedup_key = it->>'dedup_key';

    if v_id is null then
      select d.id into v_id
      from drops d
      where d.event_date = v_date
        and (d.region = coalesce(it->>'region','other_fl') or lower(d.city) = lower(it->>'city'))
        -- an afterparty or pre-party is never the same listing as the main event it's named after
        -- ("Cyclops Cove 4" vs "Crankdat (Cyclops Cove 4 Afterparty)")
        and ((d.title ~* '(after|pre)[ -]?part(y|ies)|\mafters\M') = (v_title ~* '(after|pre)[ -]?part(y|ies)|\mafters\M'))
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
        v_img, it->>'price_text', it->>'age',
        array(select jsonb_array_elements_text(coalesce(it->'tags','[]'::jsonb))),
        array[p_source], p_source,
        case when v_onsale is not null or v_presale is not null then now() end,
        jsonb_build_object(p_source, it->'raw'))
      on conflict (dedup_key) do nothing;
      if found then v_new := v_new + 1; end if;
    elsif exists (select 1 from drops d where d.id = v_id and 'manual' = any(d.sources))
          and not (p_source = any(v_public)) then
      -- A show John added by hand from a public listing stays public: a private source (flraves,
      -- edmtrain-derived links) that sees it later only notes the sighting. It never joins
      -- sources (that would hide the show from the crew app) and never fills its fields.
      update drops d set
        last_seen_at = now(),
        raw = d.raw || jsonb_build_object(p_source, it->'raw')
      where d.id = v_id;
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
        image_url = case
          when d.image_url ~ '^https://' then d.image_url
          when v_img ~ '^https://' then v_img
          else coalesce(nullif(d.image_url, ''), v_img) end,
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
$function$;


update public.drops set
  title = 'HOUSE IS HOUSING RADIO #101: Terry G b2b Geedooks, BÜRNBIRD, P Noi b2b DAN HERRAH',
  artists = array['Terry G','Geedooks','BÜRNBIRD','P Noi','DAN HERRAH'],
  venue = 'McQueens Social Lounge',
  city = 'Orlando',
  region = 'central_fl',
  event_date = '2026-12-17',
  end_date = null,
  start_label = '10pm-2am',
  kind = 'show',
  ticket_url = null,
  event_url = 'https://allevents.in/orlando/house-is-housing-radio-101/4600031300049414',
  image_url = 'https://cdn-az.allevents.in/events5/banners/0ad52930-f939-11f1-9647-0fa87a1e5484-rimg-w1080-h1350-dc282828-gmir.jpg?v=1797415881',
  price_text = 'Free RSVP',
  tags = array['house'],
  sources = array['manual'],
  raw = raw || jsonb_build_object('manual', jsonb_build_object(
    'source', 'https://allevents.in/orlando/house-is-housing-radio-101/4600031300049414',
    'checked', '2026-12-17',
    'note', 'Added at John''s ask. Set times 10-11:30 Terry G b2b Geedooks, 11:30-12:30 BÜRNBIRD (birthday set), 12:30-2 P Noi b2b Dan Herrah. Free RSVP. Was flraves-only (private), titled Bürnit there.'))
where dedup_key = '2026-12-17|mcqueens-social-lounge|house-is-housing-radio-101-p-noi-b2b-dan-herrah-bu-rnit-terr';
