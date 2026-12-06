-- everydrop: "Who to @" from group chats (Radiate event chats first).
-- notif-ingest flags messages where someone is solo or looking for people to go with, new to the
-- scene, asking who's going, talking afters / house parties / pregames, or selling or hunting
-- cheap tickets. John @'s them himself in the chat; nothing here ever messages anyone.
-- Kept light on purpose: display name, a likely @handle when someone else @'d them in the same
-- chat, the chat, a short snippet (140 chars), the time, why it was flagged and a templated opener.
-- No profiles. Rows expire after 14 days. Service role only (RLS on, no policies).
-- Replaces chat_leads (left in place, no longer written).

create table if not exists public.chat_who (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  day date not null,
  app text not null,
  chat_name text not null,
  sender text not null,
  handle text,                    -- likely Radiate @handle, from someone else @'ing them; null if unknown
  kind text not null check (kind in ('solo','new','going','afters','hosting','selling','buying')),
  why text not null,
  snippet text not null,
  opener text not null,
  about text,                     -- tracker show the message names, if any
  digested_at timestamptz,        -- set when the 7 AM digest carried it
  status text not null default 'new' check (status in ('new','done','skipped'))
);
create unique index if not exists chat_who_once_a_day on public.chat_who (chat_name, sender, kind, day);
create index if not exists chat_who_created_idx on public.chat_who (created_at desc);
alter table public.chat_who enable row level security;

create or replace function public.chat_who_add(
  p_app text, p_chat text, p_sender text, p_kind text, p_why text, p_snippet text, p_opener text,
  p_about text default null, p_at timestamptz default now()
)
returns void
language sql
security definer
set search_path = public
as $$
  delete from chat_who where created_at < now() - interval '14 days';
  insert into chat_who (created_at, day, app, chat_name, sender, kind, why, snippet, opener, about)
  values (p_at, (p_at at time zone 'America/New_York')::date, p_app, left(p_chat, 80), left(p_sender, 40),
          p_kind, left(p_why, 160), left(p_snippet, 140), left(p_opener, 400), p_about)
  on conflict (chat_name, sender, kind, day) do nothing;
$$;
revoke all on function public.chat_who_add(text, text, text, text, text, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.chat_who_add(text, text, text, text, text, text, text, text, timestamptz) to service_role;

-- Radiate shows display names, but @mentions use handles. When someone @'s a handle that starts
-- with a flagged sender's first name (3-5 letters), and no other recent sender in that chat shares
-- that start, note it as their likely handle.
create or replace function public.chat_who_link(p_chat text)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare r record; pre text; h text; cnt int; n int := 0;
begin
  for r in select id, sender from chat_who
           where chat_name = p_chat and handle is null and created_at > now() - interval '14 days' loop
    pre := left(lower(regexp_replace(split_part(r.sender, ' ', 1), '[^A-Za-z0-9]', '', 'g')), 5);
    continue when length(pre) < 3;
    select count(distinct sender) into cnt from chat_buffer
     where chat_name = p_chat and coalesce(mine, false) = false
       and left(lower(regexp_replace(split_part(sender, ' ', 1), '[^A-Za-z0-9]', '', 'g')), 5) = pre;
    continue when cnt > 1;
    select x.m[1] into h
      from (select regexp_matches(lower(body), '@([a-z0-9._]{3,30})', 'g') m from chat_buffer where chat_name = p_chat) x
     where x.m[1] like pre || '%'
     group by x.m[1] order by count(*) desc limit 1;
    if h is not null then
      update chat_who set handle = h where id = r.id;
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;
revoke all on function public.chat_who_link(text) from public, anon, authenticated;
grant execute on function public.chat_who_link(text) to service_role;
