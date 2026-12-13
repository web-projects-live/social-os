-- Dec 13, 2026: John was accepted as an Essential Freaks promoter for Season 6 (his code EVERYDROP,
-- entered at Posh checkout). Every show he promotes goes in the crew app (his rule, Dec 6).
--
-- TechnoAirlines already found it (dedup 2027-07-29|hotel-venezia|season-6) but listed the city as
-- St. Petersburg with an RA ticket link. Facts below come from his Essential Freaks partner page, the
-- Season 6 flyer and essentialfreaks.com/season6, checked Dec 13: Jul 29 - Aug 1, 2027, Hotel Venezia
-- and Hampton Inn, Venice, FL; tickets on Posh. drops_upsert never overwrites a set field, and
-- crew_promoted pins the buttons to his go links, so a later scrape can't undo this.

insert into public.go_links (code, label, channel, event_key, target_url, notes) values
  ('crew-season6', 'Crew app: Season 6 tickets', 'crew', 'season6-2027',
   'https://posh.vip/f/e1af7', 'Posh; buyers enter code EVERYDROP at checkout (Essential Freaks partner)'),
  ('crew-season6-info', 'Crew app: Season 6 Learn more', 'crew', 'season6-2027',
   'https://essentialfreaks.com/season6', null),
  ('bio-season6', 'Bio page: Season 6 card', 'bio', 'season6-2027',
   'https://posh.vip/f/e1af7', 'RobinReach bio page; code EVERYDROP at Posh checkout')
on conflict (code) do nothing;

update public.drops
set city = 'Venice',
    venue = 'Hotel Venezia + Hampton Inn',
    end_date = '2027-08-01',
    kind = 'festival',
    ticket_url = 'https://posh.vip/f/e1af7',
    event_url = 'https://essentialfreaks.com/season6',
    raw = coalesce(raw, '{}'::jsonb) || jsonb_build_object('essentialfreaks', jsonb_build_object(
      'url', 'https://essentialfreaks.com/season6', 'host', 'Essential Freaks', 'checked', '2026-12-13'))
where dedup_key = '2027-07-29|hotel-venezia|season-6';

insert into public.crew_promoted (drop_id, info_code, tickets_code, note)
select d.id, 'crew-season6-info', 'crew-season6', 'Essential Freaks promoter, code EVERYDROP'
from public.drops d where d.dedup_key = '2027-07-29|hotel-venezia|season-6'
on conflict (drop_id) do nothing;
