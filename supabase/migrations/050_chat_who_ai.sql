-- everydrop: Gemini-written openers for "Who to @" (chat_who), and one post per chat.
-- John's ask (Dec 6): custom openers from Gemini, and since they go into group chats he can't
-- repeat himself. So each open person gets their own opener written from what they said, and each
-- chat gets one post that covers everyone open there at once. Whatever he copies is kept (14 days,
-- like the rest of chat_who) so the next openers in that chat don't reuse his wording.
-- The likely @handle stays a guess from someone else @'ing them in the chat (notifications show
-- display names only); Gemini may add one only when the chat makes clear whose handle it is.

alter table public.chat_who add column if not exists ai_opener text;
alter table public.chat_who add column if not exists ai_model text;
alter table public.chat_who add column if not exists ai_at timestamptz;
alter table public.chat_who add column if not exists handle_from text;   -- 'tag' (prefix match) or 'ai'
alter table public.chat_who add column if not exists used_text text;     -- what John copied

create table if not exists public.chat_who_post (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  chat_name text not null,
  text text not null,
  who_ids bigint[] not null default '{}',
  model text,
  status text not null default 'new' check (status in ('new','used','skipped'))
);
create index if not exists chat_who_post_chat_idx on public.chat_who_post (chat_name, created_at desc);
alter table public.chat_who_post enable row level security;

-- Prefix-match handles count as 'tag'.
update public.chat_who set handle_from = 'tag' where handle is not null and handle_from is null;
