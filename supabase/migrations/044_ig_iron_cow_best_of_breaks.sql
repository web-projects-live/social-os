-- Iron Cow Cafe (Orlando venue) and Best of Breaks (Florida breaks promoter), asked for Dec 6.
-- Their handles weren't written anywhere we could read, so likely spellings are listed; the hourly
-- Instagram read keeps only an account whose name or bio holds the expected words and marks the
-- rest not_found or mismatch, so they're skipped from then on.
insert into public.ig_accounts (handle, name, kind, region, expected_words, edmtrain_venues)
values
  ('ironcowcafe',            'Iron Cow Cafe', 'venue',    'central_fl', array['iron cow','ironcow'], array['Iron Cow Cafe','Iron Cow']),
  ('ironcoworlando',         'Iron Cow Cafe', 'venue',    'central_fl', array['iron cow','ironcow'], array['Iron Cow Cafe','Iron Cow']),
  ('theironcow',             'Iron Cow Cafe', 'venue',    'central_fl', array['iron cow','ironcow'], array['Iron Cow Cafe','Iron Cow']),
  ('bestofbreaks',           'Best of Breaks', 'promoter', 'central_fl', array['best of breaks','bestofbreaks'], '{}'),
  ('bestofbreaksfl',         'Best of Breaks', 'promoter', 'central_fl', array['best of breaks','bestofbreaks'], '{}'),
  ('bestofbreakspromotions', 'Best of Breaks', 'promoter', 'central_fl', array['best of breaks','bestofbreaks'], '{}')
on conflict (handle) do nothing;
