-- everydrop: notifications forwarded from John's phone by MacroDroid.
--   phone_alerts   one row per EDMTrain / Radiate notification, matched to a drops row when possible
--   chat_activity  per-hour message counts for his own group chats: chat name and count only,
--                  never message text
--   chat_leads     short-lived "say hey to" lines (chat, display name, a templated reason).
--                  Message text is read in memory and never stored; rows are deleted once a
--                  saved digest has carried them, and after 48 hours at the latest. No
--                  per-person history or scores are kept.
--   notif_config   the shared token MacroDroid sends; John copies it from the Table Editor
-- Service role only (RLS on, no policies).

create table if not exists public.notif_config (
  id int primary key default 1 check (id = 1),
  token text not null default encode(extensions.gen_random_bytes(24), 'hex'),
  created_at timestamptz not null default now()
);
insert into public.notif_config default values on conflict (id) do nothing;

create table if not exists public.phone_alerts (
  id bigint generated always as identity primary key,
  received_at timestamptz not null default now(),
  app text not null,
  title text,
  body text,
  status text not null default 'new' check (status in ('new','matched','unmatched')),
  drop_id uuid references public.drops(id) on delete set null,
  match_score real,
  checked_at timestamptz
);
create index if not exists phone_alerts_received_idx on public.phone_alerts (received_at desc);

create table if not exists public.chat_activity (
  app text not null,
  chat_name text not null,
  hour timestamptz not null,
  messages int not null default 0,
  primary key (app, chat_name, hour)
);

create table if not exists public.chat_leads (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  day date not null default (now() at time zone 'America/New_York')::date,
  app text not null,
  chat_name text not null,
  sender text not null,
  reason text not null,
  about text
);
create unique index if not exists chat_leads_once_a_day on public.chat_leads (chat_name, sender, reason, day);

alter table public.notif_config enable row level security;
alter table public.chat_leads enable row level security;
alter table public.phone_alerts enable row level security;
alter table public.chat_activity enable row level security;

alter table public.drop_digests add column if not exists alerts_count int not null default 0;
alter table public.drop_digests add column if not exists chats_text text;
alter table public.drop_digests add column if not exists people_text text; -- cleared when the next digest is saved

-- Match one alert to an upcoming drop: the drop's title or one of its artists has to appear
-- in the notification's text (trigram word similarity), with a small bonus when the city does too.
create or replace function public.phone_alert_match(p_id bigint)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_txt text;
  v_drop uuid;
  v_score real;
begin
  select lower(coalesce(title, '') || ' ' || coalesce(body, '')) into v_txt from phone_alerts where id = p_id;
  if v_txt is null then return null; end if;

  select d.id, s.score into v_drop, v_score
  from drops d
  cross join lateral (
    select greatest(
      word_similarity(lower(d.title), v_txt),
      coalesce((select max(word_similarity(lower(a), v_txt)) from unnest(d.artists) a where length(a) >= 4), 0)
    ) + case when d.city is not null and strpos(v_txt, lower(d.city)) > 0 then 0.1 else 0 end as score
  ) s
  where coalesce(d.end_date, d.event_date) >= (now() at time zone 'America/New_York')::date
  order by s.score desc, d.event_date
  limit 1;

  if v_score is not null and v_score >= 0.75 then
    update phone_alerts set status = 'matched', drop_id = v_drop, match_score = v_score, checked_at = now() where id = p_id;
    return v_drop;
  end if;
  update phone_alerts set status = 'unmatched', match_score = v_score, checked_at = now() where id = p_id;
  return null;
end;
$$;

-- Retry alerts from the last 14 days that didn't match yet (called after each hourly collect).
create or replace function public.phone_alerts_rematch()
returns int
language plpgsql
security definer
set search_path = public, extensions
as $$
declare r record; n int := 0;
begin
  for r in select id from phone_alerts where status <> 'matched' and received_at > now() - interval '14 days' loop
    if phone_alert_match(r.id) is not null then n := n + 1; end if;
  end loop;
  return n;
end;
$$;

create or replace function public.chat_bump(p_app text, p_chat text)
returns void
language sql
security definer
set search_path = public
as $$
  insert into chat_activity (app, chat_name, hour, messages)
  values (p_app, p_chat, date_trunc('hour', now()), 1)
  on conflict (app, chat_name, hour) do update set messages = chat_activity.messages + 1;
$$;

-- Which upcoming show a chat message mentions, if any (text is a parameter only, never stored).
create or replace function public.drop_mention(p_text text)
returns text
language sql
stable
security definer
set search_path = public, extensions
as $$
  select coalesce(nullif(d.artists[1], ''), d.title)
  from drops d
  cross join lateral (
    select greatest(
      word_similarity(lower(d.title), lower(p_text)),
      coalesce((select max(word_similarity(lower(a), lower(p_text))) from unnest(d.artists) a where length(a) >= 4), 0)
    ) as score
  ) s
  where coalesce(d.end_date, d.event_date) >= (now() at time zone 'America/New_York')::date
    and s.score >= 0.8
  order by s.score desc, d.event_date
  limit 1
$$;

revoke all on function public.drop_mention(text) from public, anon, authenticated;
grant execute on function public.drop_mention(text) to service_role;
revoke all on function public.phone_alert_match(bigint) from public, anon, authenticated;
revoke all on function public.phone_alerts_rematch() from public, anon, authenticated;
revoke all on function public.chat_bump(text, text) from public, anon, authenticated;
grant execute on function public.phone_alert_match(bigint) to service_role;
grant execute on function public.phone_alerts_rematch() to service_role;
grant execute on function public.chat_bump(text, text) to service_role;
