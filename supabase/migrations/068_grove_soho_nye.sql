-- Dec 13, 2026: Grove Soho's NYE party, from the event page John sent as a screenshot
-- (organizer Grove Soho; one ticket covers Grove Soho and MacDinton's; online sales ended when he looked).
insert into public.drops (dedup_key, title, artists, venue, city, region, event_date, start_label, kind,
  price_text, tags, sources, first_source, genre_basis, raw)
values
('2026-12-31|grove-soho|nye-masquerade-ball-at-grove', 'NYE Masquerade Ball at Grove', '{}',
  'Grove Soho', 'Tampa', 'tampa_bay', '2026-12-31', '8pm', 'show',
  'From $24.92 (online sales ended)', '{}', '{manual}', 'manual', 'manual',
  jsonb_build_object('source', 'screenshot from John of the Grove Soho event page', 'checked', '2026-12-13',
    'note', 'Dual party with MacDintons; may be the same night EDMTrain calls Neon New Year''s Eve'))
on conflict (dedup_key) do nothing;
