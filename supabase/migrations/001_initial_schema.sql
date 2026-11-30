-- =============================================================================
-- social-os · 001_initial_schema.sql
-- Household Social OS v2 (fl-raves + author-brand). Source of truth: DESIGN.md §4.
--
-- Deviations from DESIGN.md §4 (all deliberate, see PHASE1_REVIEW.md):
--   * Gemini model IDs live in a `gemini_models` lookup table instead of a
--     hardcoded enum, so a model can be added/retired without a migration.
--   * UUIDs use built-in gen_random_uuid() (no uuid-ossp needed).
--   * pgvector is installed in the `extensions` schema (Supabase convention);
--     functions pin search_path.
--   * Public views: SELECT-only grants (anon/authenticated otherwise inherit
--     Supabase default INSERT/UPDATE privileges, and v_public_brand_links is an
--     auto-updatable view that runs with owner rights).
--   * inbox_events: unassigned rows (brand_id IS NULL) are service-role only.
--   * RLS policies split into read vs. write with explicit WITH CHECK.
--   * updated_at maintained by trigger.
-- =============================================================================

create extension if not exists vector with schema extensions;

-- -----------------------------------------------------------------------------
-- Enums
-- -----------------------------------------------------------------------------
create type brand_type as enum ('edm_promoter', 'author');
create type draft_mode as enum ('claude_queue', 'gemini_auto');
create type alert_channel as enum ('none', 'ntfy', 'telegram', 'discord', 'slack', 'email');
create type alert_cadence as enum ('instant', 'daily_digest', 'weekly_digest');
create type fl_region as enum ('central_fl', 'tampa_bay', 'south_fl', 'north_fl', 'panhandle', 'other');
create type event_tier as enum ('festival', 'major_tour', 'headline_club', 'local_club', 'afters');
create type promo_status as enum (
  'radar', 'shortlisted', 'pitch_drafted', 'pitched', 'approved', 'active_promo', 'completed', 'passed'
);
create type lineage_status as enum (
  'needs_claude_draft', 'pushed_to_rr_draft', 'scheduled_in_rr', 'published', 'manual_copy_ready', 'failed', 'archived'
);

-- -----------------------------------------------------------------------------
-- 0. Configurable Gemini model registry (replaces the gemini_model_choice enum)
-- -----------------------------------------------------------------------------
create table gemini_models (
  id text primary key,                                 -- exact API model ID, e.g. 'gemini-3.5-flash-lite'
  label text not null,
  kind text not null check (kind in ('generation', 'embedding')),
  embedding_dims int,                                  -- required for kind = 'embedding'
  is_enabled boolean not null default true,
  verified_note text,                                  -- where/when the ID was confirmed
  created_at timestamptz not null default now(),
  check (kind <> 'embedding' or embedding_dims is not null)
);

-- -----------------------------------------------------------------------------
-- updated_at helper
-- -----------------------------------------------------------------------------
create or replace function set_updated_at() returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- 1. Household Brands ----------------------------------------------------------
create table brands (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,                           -- 'fl-raves' | 'author-brand'
  display_name text not null,
  brand_type brand_type not null,
  robinreach_brand_id text,
  robinreach_brand_name text,
  robinreach_push_status text not null default 'draft'
    check (robinreach_push_status in ('draft', 'scheduled')),
  voice_system_prompt text not null,
  default_hashtags text[] default '{}',
  preferred_draft_mode draft_mode not null default 'gemini_auto',
  preferred_gemini_model text not null default 'gemini-3.5-flash-lite'
    references gemini_models(id) on update cascade,
  evergreen_weekly_quota int not null default 3,
  timezone text not null default 'America/New_York',
  bio_links jsonb default '[]'::jsonb,
  last_robinreach_sync_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- 2. Household User Memberships -----------------------------------------------
create table user_brand_memberships (
  user_id uuid not null references auth.users(id) on delete cascade,
  brand_id uuid not null references brands(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner', 'editor', 'viewer')),
  is_default boolean default false,
  primary key (user_id, brand_id)
);

-- 3. Dynamically Synced RobinReach Profiles (zero hardcoded platforms) --------
create table robinreach_profiles (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  robinreach_profile_id bigint not null,
  platform text not null,
  account_name text not null,
  account_handle text,
  avatar_url text,
  capabilities jsonb default '{}'::jsonb,              -- e.g. {"pinterest_boards": [...]}
  is_enabled_for_posting boolean not null default true,
  is_connected boolean not null default true,
  synced_at timestamptz default now(),
  unique (brand_id, robinreach_profile_id)
);

-- 4. Self-Service Alert & Bot Preferences -------------------------------------
create table brand_alert_settings (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid unique not null references brands(id) on delete cascade,
  primary_channel alert_channel not null default 'ntfy',
  secondary_channel alert_channel not null default 'none',
  -- Channel targets. Bot tokens/signing secrets live in Edge Function secrets.
  -- NOTE: Discord/Slack *webhook URLs* are bearer-equivalent secrets; they are
  -- member-readable only (RLS) but consider moving them to secrets too.
  ntfy_server_url text default 'https://ntfy.sh',
  ntfy_topic text,
  ntfy_priority int not null default 3 check (ntfy_priority between 1 and 5),
  telegram_chat_id text,
  discord_channel_id text,
  discord_webhook_url text,
  slack_channel_id text,
  slack_webhook_url text,
  fallback_email text,
  -- Schedule & quiet hours (local to brands.timezone)
  cadence alert_cadence not null default 'daily_digest',
  digest_hour_local int not null default 9 check (digest_hour_local between 0 and 23),
  digest_weekday int not null default 0 check (digest_weekday between 0 and 6),
  quiet_hours_enabled boolean not null default true,
  quiet_start_hour int not null default 22 check (quiet_start_hour between 0 and 23),
  quiet_end_hour int not null default 8 check (quiet_end_hour between 0 and 23),
  -- Per-event toggles
  notify_new_drafts_in_rr boolean not null default true,
  notify_incoming_dms_instant boolean not null default true,
  notify_incoming_comments boolean not null default true,
  notify_post_published boolean not null default false,
  notify_post_failed_instant boolean not null default true,
  notify_milestones boolean not null default true,
  notify_radiate_digest boolean not null default true,
  notify_voice_rule_learned boolean not null default false,
  last_digest_sent_at timestamptz,
  updated_at timestamptz default now()
);

-- 5. Dual-Brand Self-Learning Voice RAG (768-dim embeddings) ------------------
create table voice_memory (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  source_type text not null
    check (source_type in ('webhook_edit_diff', 'calibration_swipe', 'manual_rule')),
  platform text,                                       -- null = all platforms
  category text,                                       -- e.g. 'book_quote', 'event_hype', 'kandi'
  style_rule text not null,
  anti_patterns text[] default '{}',
  original_example text,
  edited_example text,
  edit_distance_ratio numeric(4,3),
  reinforcement_count int not null default 1,
  synced_to_robinreach boolean not null default false,
  is_active boolean not null default true,
  embedding extensions.vector(768) not null,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index idx_voice_memory_hnsw on voice_memory using hnsw (embedding extensions.vector_cosine_ops);
create index idx_voice_memory_brand on voice_memory (brand_id, is_active);

-- 6. Brand Knowledge / Lore Chunks --------------------------------------------
create table knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  book_id uuid,                                        -- FK added after books
  source_title text not null,
  chunk_type text not null default 'lore',             -- 'lore','excerpt','trope_sheet','venue_guide','bio'
  content text not null,
  metadata jsonb default '{}'::jsonb,
  embedding extensions.vector(768) not null,
  created_at timestamptz default now()
);

create index idx_knowledge_hnsw on knowledge_chunks using hnsw (embedding extensions.vector_cosine_ops);
create index idx_knowledge_brand on knowledge_chunks (brand_id);

-- 7. FL Raves: Promoter Organizations CRM -------------------------------------
create table promoter_orgs (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  name text not null,
  regions fl_region[] default '{}',
  website_url text,
  ambassador_portal_url text,
  ticketing_platform text,
  contact_name text,
  contact_handle_or_email text,
  relationship_status text default 'prospect',
  typical_comp_threshold text,
  notes text,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (brand_id, name)
);

-- 8. FL Raves: 365-Day Master Events & Portfolio Proof ------------------------
create table events (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  dedup_key text unique not null,
  title text not null,
  artists text[] default '{}',
  venue_name text not null,
  city text not null,
  region fl_region not null default 'central_fl',
  genres text[] default '{}',
  event_date date not null,
  end_date date,
  event_tier event_tier not null default 'headline_club',
  ticket_url text,
  image_url text,
  source_refs jsonb default '{}'::jsonb,               -- {"radiate": true} for Radiate afters
  promoter_org_id uuid references promoter_orgs(id) on delete set null,
  promo_status promo_status not null default 'radar',
  my_promo_code text,                                  -- PUBLIC via v_public_fl_portfolio_events
  my_tracking_link text,                               -- PUBLIC via v_public_fl_portfolio_events
  comment_dm_keyword text,
  robinreach_autodm_id text,                           -- recycled on T+1
  comp_goal_tickets int default 5,
  tickets_sold int default 0,
  commission_usd numeric(10,2) default 0,
  comp_value_usd numeric(10,2) default 0,
  total_views int default 0,
  total_engagements int default 0,
  attended boolean default false,
  featured_in_portfolio boolean default false,
  recap_video_url text,
  portfolio_blurb text,
  notes text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index idx_events_date on events (event_date);
create index idx_events_region on events (region);
create index idx_events_status on events (promo_status);
create index idx_events_brand on events (brand_id);

-- 9. Author Brand: Fantasy Books ----------------------------------------------
create table books (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  title text not null,
  series_name text,
  subgenre text,
  tropes text[] default '{}',
  blurb text,
  release_date date,
  campaign_status text default 'drafting'
    check (campaign_status in ('drafting', 'arc_open', 'pre_order', 'launch_week', 'backlist')),
  cover_image_url text,
  buy_links jsonb default '{}'::jsonb,
  reader_magnet_url text,
  comment_dm_keyword text,
  robinreach_autodm_id text,
  notes text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

alter table knowledge_chunks
  add constraint fk_knowledge_book foreign key (book_id) references books(id) on delete set null;

-- 10. Unified Campaign Milestones (Events & Book Launches) --------------------
create table journey_milestones (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  event_id uuid references events(id) on delete cascade,
  book_id uuid references books(id) on delete cascade,
  phase text not null,
  due_date date not null,
  action_summary text not null,
  completed boolean default false,
  completed_at timestamptz,
  notified_at timestamptz,
  created_at timestamptz default now(),
  check ((event_id is not null)::int + (book_id is not null)::int = 1)
);

create unique index idx_ms_event_phase on journey_milestones (event_id, phase) where event_id is not null;
create unique index idx_ms_book_phase on journey_milestones (book_id, phase) where book_id is not null;
create index idx_ms_brand_due on journey_milestones (brand_id, due_date) where completed = false;

-- 11. Multi-Brand Evergreen Recycling Library ---------------------------------
create table evergreen_library (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  book_id uuid references books(id) on delete set null,
  category text not null,
  seed_text text not null,
  cta_text text,
  cta_url text,
  comment_dm_keyword text,
  media_urls text[] default '{}',
  target_profile_ids bigint[] default '{}',
  platform_options jsonb default '{}'::jsonb,
  cooldown_days int not null default 45,
  seasonal_months int[] default '{}',
  last_posted_at timestamptz,
  times_posted int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- 12. Draft Lineage (AI originals vs. RobinReach published edits) -------------
create table draft_lineage (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  event_id uuid references events(id) on delete cascade,
  book_id uuid references books(id) on delete cascade,
  evergreen_id uuid references evergreen_library(id) on delete set null,
  milestone_id uuid references journey_milestones(id) on delete set null,
  channel_mode text not null default 'robinreach' check (channel_mode in ('robinreach', 'manual_copy')),
  manual_channel_label text,
  target_profile_ids bigint[] default '{}',
  platform_label text,
  category text,
  drafted_by text not null default 'gemini' check (drafted_by in ('claude', 'gemini', 'human')),
  prompt_brief text,
  original_ai_caption text not null default '',        -- immutable baseline for edit-diff RAG
  final_published_caption text,
  hashtags text[] default '{}',
  media_urls text[] default '{}',
  robinreach_post_id text,
  status lineage_status not null default 'pushed_to_rr_draft',
  voice_diff_processed boolean not null default false,
  last_error text,
  notified_at timestamptz,
  published_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index idx_lineage_rr_post on draft_lineage (robinreach_post_id);
create index idx_lineage_brand_status on draft_lineage (brand_id, status);

-- Keep original_ai_caption immutable once it has been written.
create or replace function protect_original_ai_caption() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.original_ai_caption <> '' and new.original_ai_caption is distinct from old.original_ai_caption then
    raise exception 'draft_lineage.original_ai_caption is immutable once set';
  end if;
  return new;
end;
$$;

create trigger trg_lineage_caption_immutable
  before update on draft_lineage
  for each row execute function protect_original_ai_caption();

-- 13. Safe Radiate Notification Feed ------------------------------------------
create table radiate_feed (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  group_or_event_name text,
  sender_name text,
  message_text text not null,
  received_at timestamptz not null default now(),
  digested boolean not null default false,
  signal_type text check (signal_type in ('afters', 'ticket_demand', 'meetup', 'noise')),
  created_at timestamptz default now()
);

create index idx_radiate_undigested on radiate_feed (brand_id, digested, received_at desc);

-- 14. RobinReach Inbox Events & ChatOps Correlation ---------------------------
create table inbox_events (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid references brands(id) on delete set null,
  robinreach_event_id text unique not null,
  event_type text not null,
  platform text,
  sender_name text,
  thread_id text,
  body_text text,
  raw_payload jsonb not null,
  handled boolean default false,
  replied_via text,
  notified_at timestamptz,
  created_at timestamptz default now()
);

create index idx_inbox_brand_unhandled on inbox_events (brand_id, handled, created_at desc);

create table alert_delivery_log (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  channel alert_channel not null,
  external_message_id text,
  entity_type text not null,                           -- 'draft_lineage' | 'inbox_events' | 'radiate_digest' | 'digest'
  entity_id uuid,
  status text not null default 'sent',
  error_text text,
  created_at timestamptz default now()
);

create index idx_alert_ext_msg on alert_delivery_log (channel, external_message_id);

-- updated_at triggers ----------------------------------------------------------
create trigger trg_brands_updated            before update on brands               for each row execute function set_updated_at();
create trigger trg_alert_settings_updated    before update on brand_alert_settings for each row execute function set_updated_at();
create trigger trg_voice_memory_updated      before update on voice_memory         for each row execute function set_updated_at();
create trigger trg_promoter_orgs_updated     before update on promoter_orgs        for each row execute function set_updated_at();
create trigger trg_events_updated            before update on events               for each row execute function set_updated_at();
create trigger trg_books_updated             before update on books                for each row execute function set_updated_at();
create trigger trg_evergreen_updated         before update on evergreen_library    for each row execute function set_updated_at();
create trigger trg_draft_lineage_updated     before update on draft_lineage        for each row execute function set_updated_at();

-- -----------------------------------------------------------------------------
-- 15. Vector similarity RPCs (SECURITY INVOKER: callers stay under RLS)
-- -----------------------------------------------------------------------------
create or replace function match_voice_memory(
  p_brand_id uuid,
  p_query_embedding extensions.vector(768),
  p_platform text default null,
  p_match_count int default 5
) returns table (
  id uuid, style_rule text, anti_patterns text[], original_example text,
  edited_example text, reinforcement_count int, similarity float
)
language sql stable
set search_path = public, extensions
as $$
  select
    vm.id, vm.style_rule, vm.anti_patterns, vm.original_example,
    vm.edited_example, vm.reinforcement_count,
    1 - (vm.embedding <=> p_query_embedding) as similarity
  from voice_memory vm
  where vm.brand_id = p_brand_id
    and vm.is_active = true
    and (p_platform is null or vm.platform is null or vm.platform = p_platform)
  order by vm.embedding <=> p_query_embedding
  limit p_match_count;
$$;

create or replace function match_knowledge_chunks(
  p_brand_id uuid,
  p_query_embedding extensions.vector(768),
  p_book_id uuid default null,
  p_match_count int default 3
) returns table (
  id uuid, source_title text, chunk_type text, content text, similarity float
)
language sql stable
set search_path = public, extensions
as $$
  select
    kc.id, kc.source_title, kc.chunk_type, kc.content,
    1 - (kc.embedding <=> p_query_embedding) as similarity
  from knowledge_chunks kc
  where kc.brand_id = p_brand_id
    and (p_book_id is null or kc.book_id is null or kc.book_id = p_book_id)
  order by kc.embedding <=> p_query_embedding
  limit p_match_count;
$$;

revoke execute on function match_voice_memory(uuid, extensions.vector, text, int) from public, anon;
revoke execute on function match_knowledge_chunks(uuid, extensions.vector, uuid, int) from public, anon;
grant execute on function match_voice_memory(uuid, extensions.vector, text, int) to authenticated, service_role;
grant execute on function match_knowledge_chunks(uuid, extensions.vector, uuid, int) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 16. Public views for GitHub Pages (run as owner; curated columns only)
-- -----------------------------------------------------------------------------
-- my_promo_code / my_tracking_link are intentionally public (1-click promo copy
-- on the Media Kit). Everything else private stays out.
create or replace view v_public_fl_portfolio_events
with (security_invoker = false) as
select
  e.id, e.title, e.artists, e.venue_name, e.city, e.region, e.genres,
  e.event_date, e.end_date, e.event_tier, e.image_url, e.promo_status,
  e.my_promo_code, e.my_tracking_link, e.tickets_sold, e.total_views,
  e.total_engagements, e.recap_video_url, e.portfolio_blurb,
  o.name as promoter_org_name
from events e
join brands b on b.id = e.brand_id and b.slug = 'fl-raves'
left join promoter_orgs o on e.promoter_org_id = o.id
where e.featured_in_portfolio = true
   or (e.promo_status = 'active_promo' and e.event_date >= current_date);

-- All sums are restricted to real campaigns, so radar/pitched rows never
-- inflate the public "verified" numbers.
create or replace view v_public_fl_portfolio_stats
with (security_invoker = false) as
select
  count(*) as total_campaigns,
  coalesce(sum(e.tickets_sold), 0) as total_tickets_attributed,
  coalesce(sum(e.total_views), 0) as total_reach_views,
  coalesce(sum(e.total_engagements), 0) as total_engagements,
  count(distinct e.region) as active_fl_regions,
  count(distinct e.promoter_org_id) as partner_orgs_count
from events e
join brands b on b.id = e.brand_id and b.slug = 'fl-raves'
where e.promo_status in ('active_promo', 'completed');

create or replace view v_public_brand_links
with (security_invoker = false) as
select slug, display_name, brand_type, bio_links from brands;

-- Supabase default privileges grant ALL on new public relations to anon and
-- authenticated. v_public_brand_links is auto-updatable and runs with owner
-- rights, so strip everything and grant SELECT only.
revoke all on v_public_fl_portfolio_events, v_public_fl_portfolio_stats, v_public_brand_links from anon, authenticated;
grant select on v_public_fl_portfolio_events, v_public_fl_portfolio_stats, v_public_brand_links to anon, authenticated;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table gemini_models enable row level security;
alter table brands enable row level security;
alter table user_brand_memberships enable row level security;
alter table robinreach_profiles enable row level security;
alter table brand_alert_settings enable row level security;
alter table voice_memory enable row level security;
alter table knowledge_chunks enable row level security;
alter table promoter_orgs enable row level security;
alter table events enable row level security;
alter table books enable row level security;
alter table journey_milestones enable row level security;
alter table evergreen_library enable row level security;
alter table draft_lineage enable row level security;
alter table radiate_feed enable row level security;
alter table inbox_events enable row level security;
alter table alert_delivery_log enable row level security;

-- Membership helpers (SECURITY DEFINER avoids recursive RLS on memberships).
create or replace function is_brand_member(p_brand_id uuid) returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from user_brand_memberships m
    where m.brand_id = p_brand_id and m.user_id = auth.uid()
  );
$$;

create or replace function can_edit_brand(p_brand_id uuid) returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from user_brand_memberships m
    where m.brand_id = p_brand_id and m.user_id = auth.uid()
      and m.role in ('owner', 'editor')
  );
$$;

revoke execute on function is_brand_member(uuid), can_edit_brand(uuid) from public, anon;
grant execute on function is_brand_member(uuid), can_edit_brand(uuid) to authenticated;

-- Model registry: readable by signed-in users; writes via service role / SQL.
create policy "Read models" on gemini_models for select to authenticated using (true);

-- Memberships: read own; grants are made by service role / SQL (SETUP.md).
create policy "Users view own memberships" on user_brand_memberships
  for select to authenticated using (auth.uid() = user_id);

-- Brands: members read; owners/editors update. Create/delete via service role.
create policy "Members read brands" on brands for select to authenticated
  using (is_brand_member(id));
create policy "Editors update brands" on brands for update to authenticated
  using (can_edit_brand(id)) with check (can_edit_brand(id));

-- Every other brand-scoped table: members read, owners/editors write.
-- WITH CHECK stops a row being moved/inserted into a brand you don't edit.
do $$
declare
  t text;
begin
  foreach t in array array[
    'robinreach_profiles', 'brand_alert_settings', 'voice_memory', 'knowledge_chunks',
    'promoter_orgs', 'events', 'books', 'journey_milestones', 'evergreen_library',
    'draft_lineage', 'radiate_feed', 'alert_delivery_log', 'inbox_events'
  ] loop
    execute format(
      'create policy "Members read %1$s" on %1$I for select to authenticated using (is_brand_member(brand_id))', t);
    execute format(
      'create policy "Editors insert %1$s" on %1$I for insert to authenticated with check (can_edit_brand(brand_id))', t);
    execute format(
      'create policy "Editors update %1$s" on %1$I for update to authenticated using (can_edit_brand(brand_id)) with check (can_edit_brand(brand_id))', t);
    execute format(
      'create policy "Editors delete %1$s" on %1$I for delete to authenticated using (can_edit_brand(brand_id))', t);
  end loop;
end;
$$;
-- inbox_events rows with brand_id IS NULL (unrouted webhooks) match none of the
-- policies above, so only the service role (Edge Functions) can see them.
