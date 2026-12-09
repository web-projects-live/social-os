-- New source: Music of Our Desire (events.musicofourdesire.com). One request every 6 hours.
insert into public.drop_source_state (source, enabled, min_interval_minutes, needs)
values ('musicofourdesire', true, 360, null)
on conflict (source) do nothing;
