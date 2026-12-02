-- everydrop phone app (PWA at everydroplive.com/app/): web push subscriptions and VAPID keys.
-- Read and written only by the everydrop-app Edge Function (service role). RLS on, no policies.
-- The VAPID key pair is inserted directly in the database, never committed here.
create table if not exists app_push_subs (
  id bigint generated always as identity primary key,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,
  last_error text
);
create table if not exists app_push_config (
  id int primary key default 1 check (id = 1),
  vapid_public text not null,
  vapid_private text not null,
  subject text not null default 'mailto:john@everydroplive.com',
  last_daily_at timestamptz,
  last_daily_digest_id bigint
);
alter table app_push_subs enable row level security;
alter table app_push_config enable row level security;
revoke all on app_push_subs, app_push_config from anon, authenticated;

-- Morning push from inside Supabase (GitHub's scheduled runs can be late or skipped).
-- app-push.yml stays as a backup; the function sends at most one daily push per 18h.
create extension if not exists pg_cron;
select cron.schedule('everydrop-app-daily-push', '25 12 * * *',
  $$select net.http_post(url:='https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/everydrop-app?action=daily', headers:='{"content-type":"application/json"}'::jsonb, body:='{}'::jsonb)$$);
