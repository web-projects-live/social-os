-- Radiate tab in the everydrop app (applied live Dec 2 as radiate_tab).
-- chat_buffer.mine marks replies John sent from the app; they are deleted after 48 hours like the rest.
-- radiate_config holds John's MacroDroid webhook link, entered in the app. Service role only.
alter table public.chat_buffer add column if not exists mine boolean not null default false;
create table if not exists public.radiate_config (
  id int primary key default 1 check (id = 1),
  webhook_url text,
  updated_at timestamptz not null default now()
);
alter table public.radiate_config enable row level security;
insert into public.radiate_config (id) values (1) on conflict do nothing;
