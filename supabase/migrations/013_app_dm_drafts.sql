-- everydrop app: DM reply drafts. Message text is read live from RobinReach and never stored here;
-- for_message is a short hash of the message a draft answers. Service role only.
create table if not exists dm_drafts (
  thread_id text primary key,
  draft text,
  draft_model text,
  for_message text,
  drafted_at timestamptz,
  sent_text text,
  sent_at timestamptz,
  send_error text
);
alter table dm_drafts enable row level security;
revoke all on dm_drafts from anon, authenticated;
