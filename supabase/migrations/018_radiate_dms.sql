-- Radiate DMs (applied live Dec 2 as radiate_dms). Radiate's DM notifications read "<name>" /
-- "sent you a new message", so only the name and time are known. John asked for no marking:
-- each sender is listed once in the 7 AM digest (trigger below) and the morning push
-- (radiate?action=morning sets alerted_at), then deleted two days later.
create table if not exists public.radiate_dms (
  id bigint generated always as identity primary key,
  sender text not null,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  n int not null default 1,
  alerted_at timestamptz
);
create unique index if not exists radiate_dms_new_sender on public.radiate_dms (lower(sender)) where alerted_at is null;
alter table public.radiate_dms enable row level security;

create or replace function public.radiate_dm_add(p_sender text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update radiate_dms set last_at = now(), n = n + 1
   where alerted_at is null and lower(sender) = lower(p_sender);
  if not found then
    insert into radiate_dms (sender) values (p_sender);
  end if;
end $$;
revoke all on function public.radiate_dm_add(text) from public, anon, authenticated;

create or replace function public.radiate_dms_digest() returns trigger
language plpgsql security definer set search_path = public as $$
declare total int; lines text;
begin
  select count(*) into total from radiate_dms where alerted_at is null;
  if total > 0 then
    select string_agg('- ' || to_char(last_at at time zone 'America/New_York', 'Dy Mon FMDD, FMHH12:MI AM') || ': ' || sender ||
             case when n > 1 then ' (' || n || ' messages)' else '' end, E'\n' order by last_at desc)
      into lines
      from (select sender, n, last_at from radiate_dms where alerted_at is null order by last_at desc limit 20) x;
    new.digest_text := coalesce(new.digest_text, '') || E'\n\nMessaged you on Radiate (' || total || E')\n' || lines;
  end if;
  return new;
end $$;
create or replace trigger radiate_dms_in_digest before insert on public.drop_digests
  for each row execute function public.radiate_dms_digest();

-- The first two DM notifications had been filed as event alerts; moved here.
insert into public.radiate_dms (sender, first_at, last_at)
  select title, received_at, received_at from public.phone_alerts
   where app ilike '%radiate%' and body ilike 'sent you%' and drop_id is null;
delete from public.phone_alerts where app ilike '%radiate%' and body ilike 'sent you%' and drop_id is null;
