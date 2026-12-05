-- 039: everydrop Texts <-> crew app. A crew member can add their phone from "Your alerts"; the phone
-- joins through the same double opt-in (reply YES) and is linked to their crew_prefs row. Texts for the
-- Thursday roundup and crew deals then go to linked, active numbers whose preferences include 'sms'.
-- STOP on the phone takes 'sms' out of their crew preferences too. Nothing is sent while
-- sms_config.enabled is false or the crew_* journey texts aren't approved.

alter table public.sms_subscribers add column if not exists prefs_id uuid unique references public.crew_prefs(id) on delete set null;

alter table public.sms_config add column if not exists reply_alerts boolean not null default true; -- push John for real replies
alter table public.sms_config add column if not exists reply_alert_gap_min int not null default 15; -- one push per number per gap

insert into public.sms_journey_texts (key, body, media_path) values
  ('crew_deal',
   'everydrop crew deal: {title}. {label}{code} {link} Reply STOP to cancel.',
   null),
  ('crew_roundup',
   'everydrop: {count} shows this weekend{where} for you, like {top}. See them: {link} Reply STOP to cancel.',
   null)
on conflict (key) do nothing;

-- Tracked link for the Thursday roundup text (Traffic tab). Deal texts use the deal's own go link.
insert into public.go_links (code, label, channel, target_url, notes, active)
values ('sms-crew-weekend', 'Crew roundup text', 'sms', 'https://everydroplive.com/crew/?when=weekend', 'sms crew_roundup', true)
on conflict (code) do nothing;

-- When a crew deal's text went out (null = not yet; retried each deal_alerts run outside quiet hours).
alter table public.crew_deals add column if not exists sms_at timestamptz;
-- Deals that existed before texts were wired count as already announced (Dec 5 2026), so switching texts on
-- doesn't send a burst of old deals. Applied by hand: update crew_deals set sms_at = now() where sms_at is null;
