-- Short notes about emails (first use: Disco Presents ambassador mail) for the 7 AM drops digest.
-- A scheduled Claude run reads the promoter Gmail and adds one note per email, in its own words,
-- through mail_notes_add(). Only the database owner and service role can call it: the public anon
-- key can't write here. Notes older than 30 days are dropped.
create table if not exists public.mail_notes (
  id bigserial primary key,
  source text not null,                 -- e.g. 'disco'
  msg_id text not null unique,          -- the email's message id, so a rerun adds nothing twice
  received_at timestamptz not null,
  kind text not null check (kind in ('sale', 'xp', 'festival', 'code', 'other')),
  summary text not null check (char_length(summary) <= 300),
  created_at timestamptz not null default now()
);
alter table public.mail_notes enable row level security;

create or replace function public.mail_notes_add(p_items jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare n integer;
begin
  with ins as (
    insert into public.mail_notes (source, msg_id, received_at, kind, summary)
    select left(coalesce(i->>'source', 'disco'), 40),
           left(i->>'msg_id', 200),
           (i->>'received_at')::timestamptz,
           case when i->>'kind' in ('sale', 'xp', 'festival', 'code', 'other') then i->>'kind' else 'other' end,
           left(i->>'summary', 300)
    from jsonb_array_elements(p_items) i
    where coalesce(i->>'msg_id', '') <> '' and coalesce(i->>'summary', '') <> '' and i->>'received_at' is not null
    on conflict (msg_id) do nothing
    returning 1
  )
  select count(*) into n from ins;
  delete from public.mail_notes where received_at < now() - interval '30 days';
  return n;
end $$;

revoke all on function public.mail_notes_add(jsonb) from public, anon, authenticated;
