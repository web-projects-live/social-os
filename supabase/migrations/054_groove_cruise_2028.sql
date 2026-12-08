-- Dec 7, 2026: Groove Cruise Miami 2028 (Jan 20-24, 2028, Wonder of the Seas, PortMiami -> Taino Bay).
-- Approved Whet Travel Ambassador code EVERYDROP ($50 off per person, up to $200 off per stateroom).
-- Registers all per-source tracked /go/ links, adds Groove Cruise Miami 2028 to drops + crew_promoted,
-- and publishes the confirmed everydrop crew discount in crew_deals.

insert into public.go_links (code, label, channel, event_key, target_url, notes) values
  ('gads-gc28', 'Google Search Ads: GC 2028 Promo Code', 'google_ads', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=google_ads&utm_medium=cpc&utm_campaign=gc28_promo_code',
   'Exact/phrase match Groove Cruise 2028 promo code searches'),
  ('gads-ai-gc28', 'Google AI Overviews / AI Max Ads: GC 2028', 'google_ai_ads', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=google_ai_ads&utm_medium=cpc&utm_campaign=gc28_ai_search',
   'AI Max / Broad conversational promo code ad group for Google AI Overviews & AI Mode'),
  ('copilot-gc28', 'Microsoft Copilot / Bing AI Ads: GC 2028', 'copilot_ads', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=bing_copilot&utm_medium=cpc&utm_campaign=gc28_copilot',
   'Microsoft Advertising Copilot chat & Bing search ads'),
  ('meta-gc28', 'Meta Ads: GC 2028 Crew & Promo Code', 'meta_ads', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=meta_ads&utm_medium=paid_social&utm_campaign=gc28_launch',
   'Paid IG/FB ad clicks & Click-to-DM auto-reply link'),
  ('ai-gc28', 'AI Search / llms.txt Referral: GC 2028', 'ai_search', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=ai_assistant&utm_medium=organic_ai&utm_campaign=gc28_geo',
   'Tracked link for AI citations and summaries'),
  ('bio-gc28', 'Link in Bio: Groove Cruise 2028 ($50-$200 Off)', 'bio', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise',
   'RobinReach bio.robinreach.com/everydroplive card'),
  ('crew-gc28', 'Crew app: Groove Cruise 2028 Book w/ EVERYDROP', 'crew', 'groove-cruise-2028',
   'https://www.groovecruise.com/groove-cruise-2028',
   'Swap to exact Whet Ambassador Sales Report unique booking link once copied'),
  ('crew-gc28-info', 'Crew app: Groove Cruise 2028 Code & Pre-Party', 'crew', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise',
   'SEO promo code, price grid & Florida pre-party page'),
  ('ig-gc28', 'Instagram Reels/Bio/Stories: GC 2028', 'instagram', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=instagram&utm_medium=social&utm_campaign=gc28_organic',
   'Organic Instagram posts & stories'),
  ('dm-gc28', 'IG / FB Direct Message & Auto-DM: GC 2028', 'dm', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=dm&utm_medium=messaging&utm_campaign=gc28_concierge',
   'Comment-to-DM keyword CRUISE and 1-on-1 DM replies'),
  ('tt-gc28', 'TikTok Bio & Pricing Videos: GC 2028', 'tiktok', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=tiktok&utm_medium=social&utm_campaign=gc28_organic',
   'TikTok Wonder of the Seas pricing math videos'),
  ('fb-gc28', 'Facebook Page & FL Rave Groups: GC 2028', 'facebook', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=facebook&utm_medium=social&utm_campaign=gc28_fl_groups',
   'Every Drop FB Page and manual FL EDM group posts'),
  ('yt-gc28', 'YouTube Shorts & Description: GC 2028', 'youtube', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=youtube&utm_medium=video&utm_campaign=gc28_shorts',
   'YouTube description link (indexed fast by Google & Perplexity)'),
  ('reddit-gc28', 'Reddit Pricing Breakdown & Threads: GC 2028', 'reddit', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=reddit&utm_medium=community&utm_campaign=gc28_reddit',
   'r/GrooveCruise, r/aves, FL festival threads'),
  ('radiate-gc28', 'Radiate GC28 & FL Festival Chats', 'radiate', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=radiate&utm_medium=community&utm_campaign=gc28_radiate',
   'Radiate event chat & DM replies'),
  ('qr-gc28', 'IRL Flyer / Pocket QR Card: GC 2028', 'qr', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=qr_card&utm_medium=irl&utm_campaign=gc28_wonderland_irl',
   'IRL QR handbills at Project Wonderland & Florida shows')
on conflict (code) do nothing;

insert into public.drops (
  dedup_key, title, artists, venue, city, region, event_date, end_date, start_label, kind,
  ticket_url, event_url, image_url, price_text, age, tags, sources, first_source, genres, genre_basis, raw
)
values (
  '2028-01-20|portmiami-wonder-of-the-seas|groove-cruise-miami-2028',
  'Groove Cruise Miami 2028 (Wonder of the Seas)',
  '{}',
  'Royal Caribbean Wonder of the Seas (PortMiami -> Taino Bay)',
  'Miami',
  'south_fl',
  '2028-01-20',
  '2028-01-24',
  '96 hrs nonstop',
  'festival',
  'https://www.groovecruise.com/groove-cruise-2028',
  'https://everydroplive.com/groovecruise',
  'https://everydroplive.com/img/gc28/pricing-600.webp',
  'From $799/pp w/ EVERYDROP ($99/mo)',
  '21+',
  '{house,"tech house",techno,trance,"cruise festival"}',
  '{manual}',
  'manual',
  '{house,techno,trance}',
  'manual',
  jsonb_build_object(
    'source', 'https://www.groovecruise.com/groove-cruise-2028',
    'promo_code', 'EVERYDROP',
    'discount', '$50 off per person (up to $200 off per stateroom)',
    'checked', '2026-12-07'
  )
)
on conflict (dedup_key) do nothing;

insert into public.crew_promoted (drop_id, info_code, tickets_code, note)
select d.id, 'crew-gc28-info', 'crew-gc28', 'Whet Travel Ambassador code EVERYDROP ($50/pp, up to $200/cabin off)'
from public.drops d
where d.dedup_key = '2028-01-20|portmiami-wonder-of-the-seas|groove-cruise-miami-2028'
on conflict (drop_id) do nothing;

insert into public.crew_deals (title, place, starts, ends, drop_id, go_code, code, label, detail, verified_by, active)
select
  'Groove Cruise Miami 2028 (Wonder of the Seas)',
  'Miami -> Taino Bay',
  '2028-01-20',
  '2028-01-24',
  d.id,
  'crew-gc28-info',
  'EVERYDROP',
  'everydrop crew discount',
  '$50 off per person (up to $200 off your stateroom) + Florida pre-party list',
  'Whet Travel Ambassador approval email Dec 7, 2026',
  true
from public.drops d
where d.dedup_key = '2028-01-20|portmiami-wonder-of-the-seas|groove-cruise-miami-2028'
  and not exists (select 1 from public.crew_deals cd where cd.go_code = 'crew-gc28-info');
