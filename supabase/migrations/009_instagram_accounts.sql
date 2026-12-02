-- Instagram source: public posts of Florida promoter, venue and festival accounts, read through
-- the official Instagram Graph API (Business Discovery) with everydrop's own token. No scraping.
-- Posts never become drops (captions are not structured facts); relevant ones go to a private
-- digest section with their permalink.

create table if not exists public.ig_accounts (
  handle         text primary key,              -- lowercase, no @
  name           text,                          -- name as listed where the handle was found
  kind           text,                          -- venue | promoter | festival | collective
  region         text,                          -- south_fl | central_fl | tampa_bay | north_fl | other_fl | national
  expected_words text[] not null default '{}',  -- at least one must appear in the IG name/bio/username
  evidence_url   text,                          -- page where the handle was written
  enabled        boolean not null default true,
  status         text not null default 'pending', -- pending | ok | mismatch | not_found | error
  ig_name        text,
  followers      int,
  checked_at     timestamptz,
  last_error     text,
  added_at       timestamptz not null default now()
);

create table if not exists public.ig_posts (
  media_id      text primary key,
  handle        text not null references public.ig_accounts(handle) on delete cascade,
  posted_at     timestamptz not null,
  permalink     text not null,
  caption       text,                            -- trimmed to 1000 chars
  signals       text[] not null default '{}',    -- tickets | lineup | afters | date | florida
  relevant      boolean not null default false,
  first_seen_at timestamptz not null default now()
);
create index if not exists ig_posts_relevant_seen on public.ig_posts (relevant, first_seen_at);

alter table public.ig_accounts enable row level security;
alter table public.ig_posts enable row level security;
-- No policies on purpose: only the service role reads or writes.

insert into public.drop_source_state (source, enabled, min_interval_minutes, needs)
values ('instagram', true, 55, 'IG_ACCESS_TOKEN secret (60-day token, renew before Jan 31 2027); posts go to a private digest section, never into drops')
on conflict (source) do nothing;
