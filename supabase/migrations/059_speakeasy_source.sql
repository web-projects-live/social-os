-- New source: speakeasy.com organizer pages (e.g. TK Lounge / Tampa Karaoke VIP). One request every 6 hours.
insert into public.drop_source_state (source, enabled, min_interval_minutes, needs)
values ('speakeasy', true, 360, null)
on conflict (source) do nothing;
