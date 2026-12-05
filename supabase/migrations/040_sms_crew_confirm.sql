-- 040: a phone typed in the crew app's "Your alerts" is linked only after that phone replies YES.
-- Until then the crew member is in pending_prefs_id, with the alert types they ticked for text in crew_want.
alter table public.sms_subscribers
  add column if not exists pending_prefs_id uuid references public.crew_prefs(id) on delete set null,
  add column if not exists crew_want text[] not null default '{}';

-- Sent to a number that's already on everydrop Texts when someone links it from the crew app. Not approved yet.
insert into public.sms_journey_texts (key, body, media_path, approved) values
  ('crew_confirm',
   'everydrop: reply YES to get your crew app alerts by text at this number. Up to 8 msgs/mo. Msg & data rates may apply. Reply HELP for help, STOP to cancel.',
   null, false),
  ('crew_linked',
   'everydrop: done. Your crew alerts will come here by text. Change them in the crew app anytime. Reply STOP to cancel.',
   null, false)
on conflict (key) do nothing;
