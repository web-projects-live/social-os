-- everydrop crew welcome email (applied Dec 2, 2026 as migrations "crew_welcome_email" and "crew_welcome_cron").
-- Sending stays OFF until the copy is approved, a Resend key is set (RESEND_API_KEY secret)
-- and a mailing address for the email footer is filled in (CAN-SPAM).

alter table public.crew_app_config
  add column if not exists welcome_enabled boolean not null default false,
  add column if not exists mail_from text not null default 'John Carraway <john@everydroplive.com>',
  add column if not exists mail_reply_to text not null default 'john@everydroplive.com',
  add column if not exists mail_postal text,
  add column if not exists mail_secret text not null default encode(gen_random_bytes(32), 'hex'),
  add column if not exists mail_daily_cap int not null default 90,
  add column if not exists last_welcome_at timestamptz,
  add column if not exists last_welcome_result jsonb;

-- One row per email per kind, so nobody gets the same email twice. Service role only.
create table if not exists public.crew_mail_log (
  id bigint generated always as identity primary key,
  email text not null,
  kind text not null,
  signup_id uuid references public.crew_signups(id) on delete set null,
  sent_at timestamptz not null default now(),
  provider_id text,
  error text,
  unique (email, kind)
);
alter table public.crew_mail_log enable row level security;
revoke all on public.crew_mail_log from anon, authenticated;
comment on table public.crew_mail_log is 'Crew emails sent (welcome etc.). Service role only.';

-- Every 15 minutes: welcome anyone new. A no-op while welcome_enabled is false.
select cron.schedule('everydrop-crew-welcome', '*/15 * * * *', $$
  select net.http_post(
    url := 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/crew-mail?action=welcome',
    headers := jsonb_build_object('content-type', 'application/json',
      'x-everydrop-token', (select token from public.notif_config where id = 1)),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000)
  where (select welcome_enabled from public.crew_app_config where id = 1)
$$);
