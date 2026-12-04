-- 031: everydrop crew deals in the crew app.
--
-- A deal is a show where John's own link or code gets people a lower price than the public one.
-- Add a row only once the discount is confirmed (on the ticket page, or by John himself). A link
-- that only tracks sales is not a deal. verified_by says how it was confirmed.
--
-- The button goes through a go_links row (go_code), so taps are counted and the target lives in one
-- place. The code shown in the app is read from that row's ?eventpass= when it has one, so swapping
-- the code in go_links updates the app too; otherwise crew_deals.code is shown.

create table if not exists public.crew_deals (
  id bigint generated always as identity primary key,
  title text not null,
  place text,
  starts date not null,
  ends date,
  drop_id uuid references public.drops(id) on delete set null,
  go_code text not null references public.go_links(code),
  code text,
  label text not null default 'everydrop crew discount',
  detail text,
  verified_by text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.crew_deals enable row level security;
revoke all on public.crew_deals from anon, authenticated;
comment on table public.crew_deals is 'Crew app deals: shows where everydrop''s link or code is cheaper than the public price. Service role only.';

insert into public.go_links (code, label, channel, event_key, target_url, notes, active)
select 'crew-zoolu', 'Zoolu 2027 crew app deal card', 'crew-app', 'zoolu-2027', target_url,
       'Crew app deal button; swap code when EVERYDROP approved', true
from public.go_links where code = 'zoolu'
on conflict (code) do nothing;

insert into public.crew_deals (title, place, starts, ends, go_code, code, detail, verified_by)
select 'Zoolu Mardi Gras 2027', 'New Orleans', '2027-02-04', '2027-02-08', 'crew-zoolu', 'AURORAMETAL',
       'Cloonee, Subtronics, Ian Asher and Levity. The code fills in by itself on the ticket page.',
       'John, Dec 4 2026: his Disco Presents (Juice) ambassador code is a discount'
where not exists (select 1 from public.crew_deals where go_code = 'crew-zoolu');
