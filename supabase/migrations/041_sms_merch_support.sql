-- 041: everydrop merch as a pickable text topic, and a HELP reply that covers alerts, merch and one-to-one support.
-- The campaign is Low Volume Mixed: Marketing (shows, ticket deals, merch), Customer Care (John replies one-to-one
-- when people text the number), Account Notification (crew alerts picked in the app).
insert into public.sms_topics (slug, kind, label, words, sort) values
  ('merch', 'topic', 'everydrop merch', '{merch,everydrop merch,shirts,gear}', 5)
on conflict (slug) do update set kind = excluded.kind, label = excluded.label, words = excluded.words, sort = excluded.sort;

-- New HELP wording waits for John's OK (approved stays false until he says yes).
update public.sms_journey_texts
   set body = 'everydrop Texts: show alerts, deals and merch you picked, up to 8 msgs/mo. Need help? Reply here and a person will answer, or email john@everydroplive.com. Msg & data rates may apply. Reply STOP to cancel.', approved = false
 where key = 'help';
