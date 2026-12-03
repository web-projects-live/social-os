-- New source: Ticket Fairy's public event listing API (no key; robots.txt allows /api/v1/events/listing).
-- Picks up Iron Cow and other Florida club nights sold there. One call a check, every 6 hours.
insert into public.drop_source_state (source, enabled, min_interval_minutes, needs)
values ('ticketfairy', true, 360, null)
on conflict (source) do nothing;
