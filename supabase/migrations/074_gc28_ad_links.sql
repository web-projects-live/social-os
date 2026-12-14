-- Dec 13, 2026: Groove Cruise 2028 presale ad tracking links.
-- 054/055 were written Dec 7-8 but never applied to the live project; this applies only their go_links rows
-- (bio-gc28 / crew-gc28 rows already exist from 063/064). International rows start inactive until Whet
-- approves non-English promotion in writing (ambassador terms: English-only sites, approved ad text only).
insert into public.go_links (code, label, channel, event_key, target_url, notes, active) values
  ('gads-gc28', 'Google Search Ads: GC 2028 Promo Code', 'google_ads', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=google_ads&utm_medium=cpc&utm_campaign=gc28_promo_code',
   'Exact/phrase match Groove Cruise 2028 promo code searches', true),
  ('gads-intl-gc28', 'Google Search Ads (English, Canada/UK/AU): GC 2028 Promo Code', 'google_ads', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=google_ads&utm_medium=cpc&utm_campaign=gc28_intl_en',
   'English-language international search: Canada, UK, Ireland, Australia, NZ', true),
  ('gads-ai-gc28', 'Google AI Overviews / AI Max Ads: GC 2028', 'google_ai_ads', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=google_ai_ads&utm_medium=cpc&utm_campaign=gc28_ai_search',
   'AI Max / Broad conversational promo code ad group for Google AI Overviews & AI Mode', true),
  ('copilot-gc28', 'Microsoft Copilot / Bing AI Ads: GC 2028', 'copilot_ads', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=bing_copilot&utm_medium=cpc&utm_campaign=gc28_copilot',
   'Microsoft Advertising Copilot chat & Bing search ads', true),
  ('meta-gc28', 'Meta Ads: GC 2028 Crew & Promo Code', 'meta_ads', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=meta_ads&utm_medium=paid_social&utm_campaign=gc28_launch',
   'Paid IG/FB ad clicks & Click-to-DM auto-reply link', true),
  ('ai-gc28', 'AI Search / llms.txt Referral: GC 2028', 'ai_search', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=ai_assistant&utm_medium=organic_ai&utm_campaign=gc28_geo',
   'Tracked link for AI citations and summaries', true),
  ('ig-gc28', 'Instagram Reels/Bio/Stories: GC 2028', 'instagram', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=instagram&utm_medium=social&utm_campaign=gc28_organic',
   'Organic Instagram posts & stories', true),
  ('dm-gc28', 'IG / FB Direct Message & Auto-DM: GC 2028', 'dm', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=dm&utm_medium=messaging&utm_campaign=gc28_concierge',
   'Comment-to-DM keyword CRUISE and 1-on-1 DM replies', true),
  ('tt-gc28', 'TikTok Bio & Pricing Videos: GC 2028', 'tiktok', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=tiktok&utm_medium=social&utm_campaign=gc28_organic',
   'TikTok Wonder of the Seas pricing math videos', true),
  ('fb-gc28', 'Facebook Page & FL Rave Groups: GC 2028', 'facebook', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=facebook&utm_medium=social&utm_campaign=gc28_fl_groups',
   'Every Drop FB Page and manual FL EDM group posts', true),
  ('yt-gc28', 'YouTube Shorts & Description: GC 2028', 'youtube', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=youtube&utm_medium=video&utm_campaign=gc28_shorts',
   'YouTube description link (indexed fast by Google & Perplexity)', true),
  ('reddit-gc28', 'Reddit Pricing Breakdown & Threads: GC 2028', 'reddit', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=reddit&utm_medium=community&utm_campaign=gc28_reddit',
   'r/GrooveCruise, r/aves, FL festival threads', true),
  ('radiate-gc28', 'Radiate GC28 & FL Festival Chats', 'radiate', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=radiate&utm_medium=community&utm_campaign=gc28_radiate',
   'Radiate event chat & DM replies', true),
  ('qr-gc28', 'IRL Flyer / Pocket QR Card: GC 2028', 'qr', 'groove-cruise-2028',
   'https://everydroplive.com/groovecruise?utm_source=qr_card&utm_medium=irl&utm_campaign=gc28_wonderland_irl',
   'IRL QR handbills at Project Wonderland & Florida shows', true),
  ('es-wa-gc28', 'LATAM & Miami Spanish: Click-to-WhatsApp / IG DM', 'whatsapp_latam', 'groove-cruise-2028',
   'https://everydroplive.com/es/groovecruise?utm_source=meta_whatsapp&utm_medium=paid_chat&utm_campaign=gc28_es_latam',
   'Colombia, Mexico, Argentina, Spain & Miami Spanish Click-to-Chat', false),
  ('es-tt-gc28', 'LATAM & Spain TikTok Search/Spark Ads: GC 2028', 'tiktok_es', 'groove-cruise-2028',
   'https://everydroplive.com/es/groovecruise?utm_source=tiktok_es&utm_medium=paid_social&utm_campaign=gc28_es_tiktok',
   'Spanish TikTok Search & pricing videos', false),
  ('pt-wa-gc28', 'Brazil Portuguese: Click-to-WhatsApp / IG Reels', 'whatsapp_br', 'groove-cruise-2028',
   'https://everydroplive.com/pt/groovecruise?utm_source=meta_whatsapp_br&utm_medium=paid_chat&utm_campaign=gc28_pt_brasil',
   'Brazil (Sao Paulo, Rio, Sul) Click-to-WhatsApp & IG Reels', false),
  ('pt-tt-gc28', 'Brazil TikTok Search & Reels: GC 2028 Cupom', 'tiktok_br', 'groove-cruise-2028',
   'https://everydroplive.com/pt/groovecruise?utm_source=tiktok_br&utm_medium=paid_social&utm_campaign=gc28_pt_tiktok',
   'Portuguese TikTok & parcelamento $99/mes angle', false),
  ('fr-qc-gc28', 'Quebec / Montreal & France French: Meta / Bing / Shotgun', 'french_edm', 'groove-cruise-2028',
   'https://everydroplive.com/fr/groovecruise?utm_source=fr_edm&utm_medium=paid_local&utm_campaign=gc28_fr_quebec_france',
   'Montreal winter-escape YUL->MIA + France/Belgium Qwant/Ecosia/Bing & IG', false),
  ('de-dach-gc28', 'Germany / Switzerland / Austria: Ecosia / Bing / Copilot / IG', 'dach_edm', 'groove-cruise-2028',
   'https://everydroplive.com/de/groovecruise?utm_source=dach_search_social&utm_medium=paid_local&utm_campaign=gc28_de_dach',
   'DACH Microsoft/Ecosia/DuckDuckGo Search + IG techno/trance', false),
  ('nl-be-gc28', 'Netherlands & Belgium (Flanders): Partyflock / IG / TikTok', 'nl_edm', 'groove-cruise-2028',
   'https://everydroplive.com/nl/groovecruise?utm_source=nl_edm&utm_medium=paid_local&utm_campaign=gc28_nl_benelux',
   'Dutch & Flemish ADE / Tomorrowland / Awakenings audience', false),
  ('ko-naver-gc28', 'South Korea: Naver Search / Blog / Cafe / Kakao', 'naver_kr', 'groove-cruise-2028',
   'https://everydroplive.com/ko/groovecruise?utm_source=naver_kakao&utm_medium=local_search&utm_campaign=gc28_ko_korea',
   'Korean Naver PowerLink, Naver Cafe EDM communities & IG Korea', false),
  ('ja-line-gc28', 'Japan: Yahoo! JAPAN / LINE / X (Twitter) EDM', 'japan_local', 'groove-cruise-2028',
   'https://everydroplive.com/ja/groovecruise?utm_source=yahoo_line_x&utm_medium=local_social&utm_campaign=gc28_ja_japan',
   'Japanese X (Twitter) Ads, Yahoo! JAPAN Search & LINE', false)
on conflict (code) do nothing;

-- Dec 14, 2026: early-access carousel links for Threads and Bluesky (applied live the same day).
insert into public.go_links (code, label, channel, event_key, target_url, active) values
('threads-gc28','Threads: GC 2028 early access','threads','groove-cruise-2028','https://everydroplive.com/groovecruise?utm_source=threads&utm_medium=social&utm_campaign=gc28_early_access',true),
('bsky-gc28','Bluesky: GC 2028 early access','bluesky','groove-cruise-2028','https://everydroplive.com/groovecruise?utm_source=bluesky&utm_medium=social&utm_campaign=gc28_early_access',true)
on conflict (code) do nothing;

-- Dec 14: ChatGPT ads link
insert into public.go_links (code,label,channel,event_key,target_url,active) values
  ('chatgpt-gc28','GC28 ChatGPT ads','chatgpt_ads','groovecruise-2028','https://everydroplive.com/groovecruise?utm_source=chatgpt_ads&utm_medium=cpc&utm_campaign=gc28_early_access',true)
on conflict (code) do nothing;
