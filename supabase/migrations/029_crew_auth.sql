-- everydrop crew app sign-in (Phase 2). Crew members sign in with an emailed 6-digit code or link
-- (Supabase Auth, sent by the crew-auth Edge Function through Resend). Profiles key on auth.users.id,
-- so phone sign-in can be added later without changing anything here.

create table if not exists public.crew_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 2 and 24),
  home_region text check (home_region in ('central_fl', 'tampa_bay', 'south_fl', 'north_fl')),
  role text not null default 'member' check (role in ('member', 'mod', 'admin')),
  banned boolean not null default false,
  age_confirmed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists crew_profiles_name_key on public.crew_profiles (lower(display_name));
alter table public.crew_profiles enable row level security;
revoke all on public.crew_profiles from anon, authenticated;
grant select on public.crew_profiles to authenticated;
-- Members read their own profile. All writes go through the crew-auth function (service role).
drop policy if exists crew_profiles_own on public.crew_profiles;
create policy crew_profiles_own on public.crew_profiles for select to authenticated using (user_id = auth.uid());
comment on table public.crew_profiles is 'everydrop crew app members. Read own row; writes via crew-auth only.';

-- Sign-in code requests, for rate limits. Email is stored only as a salted hash. Service role only.
create table if not exists public.crew_login_requests (
  id bigint generated always as identity primary key,
  email_hash text not null,
  created_at timestamptz not null default now()
);
create index if not exists crew_login_requests_hash_idx on public.crew_login_requests (email_hash, created_at);
alter table public.crew_login_requests enable row level security;
revoke all on public.crew_login_requests from anon, authenticated;
comment on table public.crew_login_requests is 'Crew sign-in code requests (hashed email) for rate limits. Service role only. Pruned after 2 days.';

select cron.schedule('everydrop-crew-login-prune', '17 4 * * *',
  $$ delete from public.crew_login_requests where created_at < now() - interval '2 days' $$);
