-- 078: kandi move alerts and miles (Dec 18, 2026).
-- Each stop can share a rough location (rounded to 0.1 degree, about 11 km) so the journey page can draw
-- the bracelet's route and count miles. Past holders can ask to be told when it moves on: their browser's
-- web-push subscription is kept in kandi_watch. No account, no email. Only the kandi edge function
-- (service role) reads or writes these; RLS is on with no policies.

alter table public.kandi_holders
  add column if not exists lat        double precision,
  add column if not exists lng        double precision,
  add column if not exists city       text not null default '',
  add column if not exists loc_state  text not null default '' check (loc_state in ('', 'shared', 'skipped')),
  add column if not exists alerted_at timestamptz;  -- when past holders were told about this stop (or it was superseded)

-- Stops that existed before this migration never alert anyone.
update public.kandi_holders set alerted_at = now() where alerted_at is null;

create index if not exists kandi_holders_pending_alert on public.kandi_holders (created_at) where alerted_at is null;

create table if not exists public.kandi_watch (
  id          bigserial primary key,
  bracelet_id uuid not null references public.kandi_bracelets(id) on delete cascade,
  holder_id   uuid not null references public.kandi_holders(id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  created_at  timestamptz not null default now()
);
create index if not exists kandi_watch_bracelet on public.kandi_watch (bracelet_id);
alter table public.kandi_watch enable row level security;
