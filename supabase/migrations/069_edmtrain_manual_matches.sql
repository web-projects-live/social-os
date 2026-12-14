-- Dec 13, 2026: John's own call that an EDMTrain listing and a tracked show are the same night,
-- for names the gap check can't match. edmtrain_recheck honors these so the show stays off the gap list.
create table if not exists public.edmtrain_manual_matches (
  edmtrain_id bigint primary key,
  drop_id uuid not null references public.drops(id) on delete cascade,
  note text,
  added_at timestamptz not null default now()
);
alter table public.edmtrain_manual_matches enable row level security;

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

  update edmtrain_events e set in_drops = e.on_instagram
    or exists (select 1 from edmtrain_manual_matches m where m.edmtrain_id = e.edmtrain_id)
    or drops_find_gap_match(jsonb_build_object(
      'event_date', e.event_date, 'title', e.title, 'artists', to_jsonb(e.artists),
      'venue', e.venue, 'city', e.city, 'region', e.region, 'kind', e.kind)) is not null
  where e.edmtrain_id is not null;
end;
$function$;

-- John, Dec 13: "Same party" (Neon New Year's Eve = NYE Masquerade Ball at Grove, Grove Soho, Dec 31).
insert into public.edmtrain_manual_matches (edmtrain_id, drop_id, note)
select 560309, d.id, 'John confirmed same party, Dec 13'
from public.drops d where d.dedup_key = '2026-12-31|grove-soho|nye-masquerade-ball-at-grove'
on conflict (edmtrain_id) do nothing;

select public.edmtrain_recheck();
