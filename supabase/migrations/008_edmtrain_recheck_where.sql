-- pg_safeupdate refuses an UPDATE with no WHERE clause, so the recheck names every row explicitly.
create or replace function public.edmtrain_recheck()
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  delete from edmtrain_events
  where event_date < (now() at time zone 'America/New_York')::date
     or fetched_at < now() - interval '24 hours';
  update edmtrain_events e set in_drops = drops_find_match(jsonb_build_object(
    'event_date', e.event_date, 'title', e.title, 'artists', to_jsonb(e.artists),
    'venue', e.venue, 'city', e.city, 'region', e.region, 'kind', e.kind)) is not null
  where e.edmtrain_id is not null;
end;
$$;

revoke all on function public.edmtrain_recheck() from public, anon, authenticated;
