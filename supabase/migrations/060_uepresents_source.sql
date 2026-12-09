-- New source: Underground Events Presents (uepresents.com). One request every 6 hours.
insert into public.drop_source_state (source, enabled, min_interval_minutes, needs)
values ('uepresents', true, 360, null)
on conflict (source) do nothing;
