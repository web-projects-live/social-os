-- Two venues John asked not to miss (Dec 6, 2026).
--
-- The BayCare Sound (Clearwater): new source baycare_sound, read from the venue's own listing on
-- rutheckerdhall.com/baycare-sound (Ruth Eckerd Hall runs it; robots.txt allows all). One listing
-- page plus each show's page, every 6 hours. A venue's public listing, so the crew app may show it.
insert into public.drop_source_state (source, enabled, min_interval_minutes, needs)
values ('baycare_sound', true, 360, null)
on conflict (source) do nothing;

update public.crew_app_config
set public_sources = array_append(public_sources, 'baycare_sound')
where not ('baycare_sound' = any(public_sources));

-- McQueen's Social Lounge (33 E Pine St, Orlando): no website of its own (its Facebook page is
-- listed as the site), so there is no listing page to read. Its Instagram goes into the hourly
-- Business Discovery read instead, and ig_confirm adds the shows the private lists flag at
-- "McQueens Social Lounge" once one of its posts names the artist and the date.
insert into public.ig_accounts (handle, name, kind, region, expected_words, edmtrain_venues, evidence_url)
values ('mcqueenssociallounge', 'McQueens Social Lounge', 'venue', 'central_fl',
        array['mcqueen'], array['McQueens Social Lounge', 'McQueens', 'McQueen''s Social Lounge'],
        'https://www.orlandoweekly.com/food-drink/mcqueens-social-lounge-will-open-this-spring-in-downtown-orlando-24746965/')
on conflict (handle) do update set edmtrain_venues = excluded.edmtrain_venues, enabled = true;

