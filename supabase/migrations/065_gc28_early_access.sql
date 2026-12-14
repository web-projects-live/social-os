-- 065: Groove Cruise 2028 early-access cabin requests (everydroplive.com/groovecruise form) and the
-- verified EVERYDROP crew discount on the bio card.
-- Requests are written only by the `leads` edge function (service role) and read only through it with the
-- private app key. No IP address or user agent is stored. RLS on with no policies: nothing is public.

create table if not exists public.gc_leads (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  event_key text not null default 'gc28',
  name text not null check (char_length(name) between 1 and 80),
  email text not null check (char_length(email) between 3 and 254),
  phone text check (phone is null or char_length(phone) <= 40),
  instagram text check (instagram is null or char_length(instagram) <= 31),
  cabin_size text check (cabin_size is null or cabin_size in ('1','2','3','4','5','6','unsure')),
  notes text check (notes is null or char_length(notes) <= 600),
  locale text check (locale is null or char_length(locale) <= 8),
  via text check (via is null or char_length(via) <= 60),
  page text check (page is null or char_length(page) <= 120),
  contact_consent boolean not null default false,
  status text not null default 'new' check (status in ('new', 'contacted', 'booked', 'closed')),
  alerted_at timestamptz,
  emailed_at timestamptz
);
create index if not exists gc_leads_created_idx on public.gc_leads (created_at desc);
create index if not exists gc_leads_email_idx on public.gc_leads (lower(email), created_at desc);
alter table public.gc_leads enable row level security;
revoke all on public.gc_leads from anon, authenticated;
comment on table public.gc_leads is 'Groove Cruise 2028 early-access cabin requests from everydroplive.com/groovecruise. Written and read only by the leads edge function.';

-- John confirmed by phone (Dec 13) that EVERYDROP works at checkout; Whet's Dec 7 activation mail gives the amount.
update public.crew_promoted cp
   set bio_discount = true,
       bio_code_note = '$50 off per person, up to $200 off your cabin'
  from public.drops d
 where d.id = cp.drop_id
   and d.dedup_key = '2028-01-20|portmiami-wonder-of-the-seas|groove-cruise-miami-2028';
