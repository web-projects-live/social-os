-- Kandi tap log: one row each time someone opens a bracelet's page from the tag or their saved link.
-- John's own opens (owner mode) aren't logged. Only the kandi edge function (service role) reads or writes it.
create table if not exists public.kandi_taps (
  id bigserial primary key,
  bracelet_id uuid not null references public.kandi_bracelets(id) on delete cascade,
  holder_id uuid references public.kandi_holders(id) on delete set null,
  new_stop boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists kandi_taps_bracelet_idx on public.kandi_taps (bracelet_id, created_at desc);
alter table public.kandi_taps enable row level security;
