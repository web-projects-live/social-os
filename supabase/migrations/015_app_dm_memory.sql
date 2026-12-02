-- everydrop app: memory behind DM drafts (service role only, read by the everydrop-app function).
--   dm_contacts     one row per DM thread: a short summary of the person and the relationship,
--                   never the transcript (message text stays in RobinReach).
--   promo_events    events John is promoting, entered in the app. The only events a draft may plug.
--   dm_maybes       someone said "maybe" to one of his events: a reminder for John before it.
--   dm_scene_pulse  a few lines on what the group chats are talking about, rebuilt from the
--                   48-hour chat_buffer; names and message text are not kept.
create table if not exists public.dm_contacts (
  thread_id     text primary key,
  platform      text,
  name          text,
  summary       text,          -- 1-3 sentences: who they are, what they're into, where things stand
  relationship  text,          -- new / chatting / friendly / crew / promoter / venue / artist / other
  interests     text[] not null default '{}',
  cities        text[] not null default '{}',
  msgs_in       int not null default 0,
  msgs_out      int not null default 0,
  last_msg_hash text,          -- the incoming message the summary is up to date with
  last_plug_at  timestamptz,   -- last time a sent reply mentioned one of his events
  first_seen_at timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists public.promo_events (
  id          bigint generated always as identity primary key,
  title       text not null,
  event_date  date,
  city        text,
  venue       text,
  ticket_url  text,
  promo_code  text,
  notes       text,            -- what John wants people to know, in his words
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists public.dm_maybes (
  id            bigint generated always as identity primary key,
  thread_id     text not null,
  name          text,
  event_title   text not null,
  event_date    date,
  promo_event_id bigint references public.promo_events(id) on delete set null,
  said          text,          -- a few words, paraphrased
  remind_at     timestamptz not null,
  reminded_at   timestamptz,
  status        text not null default 'open' check (status in ('open','reminded','done')),
  created_at    timestamptz not null default now(),
  unique (thread_id, event_title)
);

create table if not exists public.dm_scene_pulse (
  id         int primary key default 1 check (id = 1),
  pulse      text,
  built_at   timestamptz,
  from_msgs  int
);

-- keep the AI draft John started from, so his edits teach the voice
alter table public.dm_drafts add column if not exists sent_from_draft text;

alter table public.dm_contacts   enable row level security;
alter table public.promo_events  enable row level security;
alter table public.dm_maybes     enable row level security;
alter table public.dm_scene_pulse enable row level security;

-- hourly: pre-draft new DMs, update contact memory, send due follow-up reminders.
-- The token is read from notif_config at run time, so it never appears in this file.
do $$ begin
  perform cron.unschedule('everydrop-app-dm-tick') where exists (select 1 from cron.job where jobname = 'everydrop-app-dm-tick');
  perform cron.schedule('everydrop-app-dm-tick', '50 * * * *', $c$
    select net.http_post(
      url := 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/everydrop-app?action=tick',
      headers := jsonb_build_object('content-type','application/json','x-everydrop-token',(select token from public.notif_config where id = 1)),
      body := '{}'::jsonb, timeout_milliseconds := 120000)
  $c$);
end $$;
