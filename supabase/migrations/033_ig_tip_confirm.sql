-- A show EDMTrain or SeatGeek flags as missing is confirmed by the venue's own Instagram post
-- (read through the Graph API, see ig_posts) when that post names the artist and the night.
-- drops-collect then adds it with the post's own words and link (source 'instagram');
-- nothing from EDMTrain or SeatGeek is copied into drops.

-- Venue names as EDMTrain and SeatGeek write them, for more of the watched venue accounts.
update public.ig_accounts a set edmtrain_venues = (select array_agg(distinct x) from unnest(a.edmtrain_venues || v.names) x)
from (values
  ('elixirorlando',  array['Elixir Kitchen and Bar','Elixir Orlando','Elixir']),
  ('spaziowpb',      array['Spazio Lounge','Spazio']),
  ('vividmusichall', array['Vivid Music Hall']),
  ('floydmiami',     array['Floyd','Floyd Miami']),
  ('m2_miami',       array['M2 Miami']),
  ('daersouthfl',    array['DAER Dayclub South Florida','DAER South Florida']),
  ('celine_orlando', array['Celine Orlando'])
) as v(handle, names)
where a.handle = v.handle;

-- Flagged shows (not in drops yet) next to recent posts from the venue's own account that name
-- the artist. drops-collect checks that the post also names the date before adding anything.
create or replace function public.ig_tip_candidates()
returns table (tip_source text, event_date date, artist text, handle text, venue text, region text,
               media_id text, permalink text, posted_at timestamptz, post_text text)
language sql stable security definer set search_path to public, extensions as $$
  with tips as (
    select 'edmtrain'::text as s, e.event_date as d, art as a, e.venue as v
      from edmtrain_events e, unnest(e.artists) art
     where e.event_date >= (now() at time zone 'America/New_York')::date
    union all
    select 'seatgeek', g.event_date, g.title, g.venue
      from seatgeek_gaps g
     where g.event_date >= (now() at time zone 'America/New_York')::date
  )
  select distinct on (t.d, lower(t.a), a.handle)
         t.s, t.d, t.a, a.handle, regexp_replace(a.name, '\s*\([^)]*\)\s*$', ''), a.region,
         p.media_id, p.permalink, p.posted_at,
         left(coalesce(p.caption, '') || E'\n' || coalesce(p.ocr_text, ''), 3000)
    from tips t
    join ig_accounts a on a.enabled and a.kind is distinct from 'promoter'
     and (t.v = any(a.edmtrain_venues) or lower(a.name) = lower(t.v))
    join ig_posts p on p.handle = a.handle
     and p.posted_at >= now() - interval '60 days'
     and p.posted_at <= (t.d + 1)::timestamptz
   where length(regexp_replace(lower(t.a), '[^a-z0-9]', '', 'g')) >= 4
     and position(regexp_replace(lower(t.a), '[^a-z0-9]', '', 'g')
          in regexp_replace(lower(coalesce(p.caption, '') || ' ' || coalesce(p.ocr_text, '')), '[^a-z0-9]', '', 'g')) > 0
     and drops_find_match(jsonb_build_object('event_date', t.d, 'title', t.a, 'artists', jsonb_build_array(t.a),
                                             'venue', t.v, 'region', a.region)) is null
   order by t.d, lower(t.a), a.handle, p.posted_at desc;
$$;
revoke all on function public.ig_tip_candidates() from public, anon, authenticated;
grant execute on function public.ig_tip_candidates() to service_role;

insert into public.drop_source_state (source, enabled, min_interval_minutes, needs)
values ('ig_confirm', true, 60, null) on conflict (source) do nothing;

-- Confirmed shows show in the crew feed, with the venue's post as the link.
update public.crew_app_config set public_sources = array_append(public_sources, 'instagram')
 where not ('instagram' = any(public_sources));
update public.drop_source_state
   set needs = 'IG_ACCESS_TOKEN secret (60-day token, renew before Jan 31 2027); posts go to a private digest section; flagged shows a venue post confirms are added via ig_confirm'
 where source = 'instagram';
