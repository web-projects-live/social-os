-- New source: flraves.com's public event feed (Florida Raves). One request every 6 hours.
insert into public.drop_source_state (source, enabled, min_interval_minutes, needs)
values ('flraves', true, 360, null)
on conflict (source) do nothing;
