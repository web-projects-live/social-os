-- More likely spellings for Iron Cow Cafe (044's three weren't business accounts). The hourly read
-- keeps the one whose name or bio says Iron Cow and skips the rest.
insert into public.ig_accounts (handle, name, kind, region, expected_words, edmtrain_venues)
select h, 'Iron Cow Cafe', 'venue', 'central_fl', array['iron cow','ironcow'], array['Iron Cow Cafe','Iron Cow']
  from unnest(array['ironcow_orlando','ironcowcafeorlando','ironcow.cafe','ironcowcafe_','ironcoworl','ironcow']) h
on conflict (handle) do nothing;
