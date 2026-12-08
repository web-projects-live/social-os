-- Dec 8, 2026: Per-market international tracked /go/ links for Groove Cruise Miami 2028 localized pages
-- (/es, /pt, /fr, /de, /nl, /ko, /ja) across high-converting non-Google regional ad & community channels.

insert into public.go_links (code, label, channel, event_key, target_url, notes) values
  ('es-wa-gc28', 'LATAM & Miami Spanish: Click-to-WhatsApp / IG DM', 'whatsapp_latam', 'groove-cruise-2028',
   'https://everydroplive.com/es/groovecruise?utm_source=meta_whatsapp&utm_medium=paid_chat&utm_campaign=gc28_es_latam',
   'Colombia, Mexico, Argentina, Spain & Miami Spanish Click-to-Chat'),
  ('es-tt-gc28', 'LATAM & Spain TikTok Search/Spark Ads: GC 2028', 'tiktok_es', 'groove-cruise-2028',
   'https://everydroplive.com/es/groovecruise?utm_source=tiktok_es&utm_medium=paid_social&utm_campaign=gc28_es_tiktok',
   'Spanish TikTok Search & pricing videos'),
  ('pt-wa-gc28', 'Brazil Portuguese: Click-to-WhatsApp / IG Reels', 'whatsapp_br', 'groove-cruise-2028',
   'https://everydroplive.com/pt/groovecruise?utm_source=meta_whatsapp_br&utm_medium=paid_chat&utm_campaign=gc28_pt_brasil',
   'Brazil (Sao Paulo, Rio, Sul) Click-to-WhatsApp & IG Reels'),
  ('pt-tt-gc28', 'Brazil TikTok Search & Reels: GC 2028 Cupom', 'tiktok_br', 'groove-cruise-2028',
   'https://everydroplive.com/pt/groovecruise?utm_source=tiktok_br&utm_medium=paid_social&utm_campaign=gc28_pt_tiktok',
   'Portuguese TikTok & parcelamento $99/mes angle'),
  ('fr-qc-gc28', 'Quebec / Montreal & France French: Meta / Bing / Shotgun', 'french_edm', 'groove-cruise-2028',
   'https://everydroplive.com/fr/groovecruise?utm_source=fr_edm&utm_medium=paid_local&utm_campaign=gc28_fr_quebec_france',
   'Montreal winter-escape YUL->MIA + France/Belgium Qwant/Ecosia/Bing & IG'),
  ('de-dach-gc28', 'Germany / Switzerland / Austria: Ecosia / Bing / Copilot / IG', 'dach_edm', 'groove-cruise-2028',
   'https://everydroplive.com/de/groovecruise?utm_source=dach_search_social&utm_medium=paid_local&utm_campaign=gc28_de_dach',
   'DACH Microsoft/Ecosia/DuckDuckGo Search + IG techno/trance'),
  ('nl-be-gc28', 'Netherlands & Belgium (Flanders): Partyflock / IG / TikTok', 'nl_edm', 'groove-cruise-2028',
   'https://everydroplive.com/nl/groovecruise?utm_source=nl_edm&utm_medium=paid_local&utm_campaign=gc28_nl_benelux',
   'Dutch & Flemish ADE / Tomorrowland / Awakenings audience'),
  ('ko-naver-gc28', 'South Korea: Naver Search / Blog / Cafe / Kakao', 'naver_kr', 'groove-cruise-2028',
   'https://everydroplive.com/ko/groovecruise?utm_source=naver_kakao&utm_medium=local_search&utm_campaign=gc28_ko_korea',
   'Korean Naver PowerLink, Naver Cafe EDM communities & IG Korea'),
  ('ja-line-gc28', 'Japan: Yahoo! JAPAN / LINE / X (Twitter) EDM', 'japan_local', 'groove-cruise-2028',
   'https://everydroplive.com/ja/groovecruise?utm_source=yahoo_line_x&utm_medium=local_social&utm_campaign=gc28_ja_japan',
   'Japanese X (Twitter) Ads, Yahoo! JAPAN Search & LINE')
on conflict (code) do nothing;
