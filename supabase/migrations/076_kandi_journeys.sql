-- 076: kandi journeys (Dec 18, 2026).
-- NFC-tagged kandi bracelets. Each tag holds https://everydroplive.com/k/#<tag_key>.
-- Holding the bracelet (tapping the tag) is the proof of access: whoever has the tag key,
-- or a holder pass issued from it, can read that bracelet's journey. Nothing here is public:
-- RLS is on with no policies, so only the `kandi` Edge Function (service role) reads or writes.

create table if not exists public.kandi_bracelets (
  id            uuid primary key default gen_random_uuid(),
  code          text not null unique,               -- display id, e.g. ED-001
  tag_key       text not null unique,               -- secret in the tag URL (Crockford base32, 12 chars)
  name          text not null default '',           -- John's name for it, e.g. "Naughty List"
  colors        text[] not null default '{}',       -- bead colors for the reveal animation (hex)
  welcome       text not null default '',           -- John's note to the first holder
  song_title    text not null default '',
  song_url      text not null default '',
  photo_path    text,                               -- storage path in bucket kandi
  status        text not null default 'active' check (status in ('active','retired')),
  tag_written_at timestamptz,
  tag_locked    boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists public.kandi_holders (
  id            uuid primary key default gen_random_uuid(),
  bracelet_id   uuid not null references public.kandi_bracelets(id) on delete cascade,
  stop_no       int not null,                       -- 1 = first person John gave it to
  pass_hash     text not null unique,               -- sha256 of the holder pass kept on their phone
  display_name  text not null default '',           -- optional, shown to other holders
  contact_private text not null default '',         -- optional @/contact, shown to John only
  place         text not null default '',           -- optional city or show, typed by them
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  hidden        boolean not null default false,
  unique (bracelet_id, stop_no)
);

create table if not exists public.kandi_posts (
  id            uuid primary key default gen_random_uuid(),
  bracelet_id   uuid not null references public.kandi_bracelets(id) on delete cascade,
  holder_id     uuid references public.kandi_holders(id) on delete set null,  -- null = John
  author_name   text not null default '',           -- empty = anonymous
  body          text not null default '',
  song          text not null default '',
  photo_path    text,
  place         text not null default '',
  hidden        boolean not null default false,
  created_at    timestamptz not null default now(),
  edited_at     timestamptz
);

create index if not exists kandi_holders_bracelet on public.kandi_holders (bracelet_id, stop_no);
create index if not exists kandi_posts_bracelet on public.kandi_posts (bracelet_id, created_at);

alter table public.kandi_bracelets enable row level security;
alter table public.kandi_holders  enable row level security;
alter table public.kandi_posts    enable row level security;

-- Default wording, editable without a deploy. Set once John OKs it.
create table if not exists public.kandi_config (
  id              int primary key default 1 check (id = 1),
  default_welcome text not null default '',
  later_line      text not null default '',
  updated_at      timestamptz not null default now()
);
alter table public.kandi_config enable row level security;
insert into public.kandi_config (id) values (1) on conflict (id) do nothing;

-- Private photo bucket; the function hands out short-lived signed URLs to holders only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('kandi', 'kandi', false, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
