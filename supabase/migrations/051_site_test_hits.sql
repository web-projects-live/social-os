-- Owner test taps on tracked links (Dec 7, 2026).
-- The everydrop app marks John's phone "don't count" (localStorage ed_notrack), so his own taps
-- and QR scans never reach site_hits. That kept stats clean but made it impossible to test a
-- flyer QR. Those taps now land here instead: kept apart from the real numbers, shown in the
-- app's Traffic tab as "Your test taps", and deleted after 30 days.
create table if not exists public.site_test_hits (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  go_code text not null,
  label text,
  device text,
  app text
);
create index if not exists site_test_hits_at on public.site_test_hits (at);
alter table public.site_test_hits enable row level security;
revoke all on public.site_test_hits from anon, authenticated;
comment on table public.site_test_hits is 'Tracked-link taps from the owner''s own phone (not counted in stats). Service role only, 30-day retention.';
