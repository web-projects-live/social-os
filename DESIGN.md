# Technical Design Document: Household Social OS v2 (`social-os`)

> **Target Builder:** Claude Code (CLI / Web)  
> **Architecture Style:** **RobinReach-First Hybrid** — RobinReach Tier 2 (Bloom) owns the visual calendar, media library, live post previews, and native publishing UI for both household members, while `social-os` acts as the intelligent backend brain, Dual-Brand Voice RAG, Florida EDM radar/portfolio, Radiate digest bridge, and configurable ChatOps/Alert layer.  
> **Household Brands:**  
> 1. **`fl-raves` (John Carraway — Florida EDM Promoter OS):** Statewide (Orlando, Tampa/St. Pete, Miami/South FL, Jacksonville; all EDM genres), driven primarily by John's **personal Claude subscription** (Claude Code + Bookmarked Live MCP Artifact, $0 Anthropic API cost) with a lightweight mobile admin fallback on GitHub Pages.  
> 2. **`author-brand` (Fantasy Author Studio):** 100% autonomous via **Gemini API** (`gemini-3.5-flash-lite` default / `gemini-3.8-flash` optional) + Supabase Edge Functions + RobinReach native UI + a simple bookmarkable Settings/Inputs page on GitHub Pages—zero dependency on waiting for Claude.

---

## 1. Core Architectural Loops

### A. Transparent RobinReach-First Publishing + Dual-Brand Self-Learning Voice RAG
Both brands share the exact same closed-loop learning pipeline (strictly isolated by `brand_id`):

1. **Draft & Push to RobinReach (`status: "draft"`):**
   * For `fl-raves`, Claude Code (via MCP) drafts strategic posts, event roundups, and promoter pitches using top retrieved `voice_memory` rules + `knowledge_chunks` and pushes social posts to RobinReach as **Drafts** (`POST /api/v1/posts`).
   * For `author-brand`, the nightly pipeline or web trigger retrieves the author's top matching fantasy lore/chapter excerpts (`knowledge_chunks`) + past edit rules (`voice_memory`), calls Gemini to write a fresh variation, and pushes it straight to RobinReach as a **Draft** (or **Scheduled** if she enables auto-schedule).
   * In both cases, Supabase stores `original_ai_caption` alongside `robinreach_post_id` in `draft_lineage`.
2. **Native Editing & Publishing in RobinReach:**
   * Both John and the author use RobinReach's polished web/mobile app to preview media, tweak captions in their own words, and schedule/publish.
3. **Automatic Webhook Edit-Diff Learning (`post.published`):**
   * When RobinReach publishes a post, it sends a signed `post.published` webhook to Supabase (`robinreach-webhook`).
   * The Edge Function fetches the final published text, looks up `original_ai_caption` by `robinreach_post_id`, and computes a normalized edit-distance ratio (`diff_ratio`).
   * If `diff_ratio >= 0.12` (meaningful voice edits, not a typo fix), it triggers `voice-learner`:
     * Calls `gemini-3.5-flash-lite` with structured JSON output to extract: `style_rule`, `anti_patterns[]` (phrases deleted), `tone_tags[]`, and the `before_after_pair`.
     * Embeds the summary (`platform + category + style_rule`) using **`gemini-embedding-001`** (`outputDimensionality: 768`) and inserts it into `voice_memory` (`vector(768)`).
     * When a style pattern reaches `reinforcement_count >= 2`, flags it `ready_for_robinreach_sync = true` so Claude MCP (or an automated job) can push it into RobinReach's native `style_save_feedback`—teaching RobinReach's built-in composer too!
4. **Cold-Start Calibration (Zero Prior Social Posts Required):**
   * Inside `/#/settings`, the author (or John) can upload 2–3 book chapters/blurbs/notes into `knowledge_chunks` **and** run a 5-card **Voice Swipe Calibration** (approve, tweak, or reject 5 tone samples) to seed initial `voice_memory` vectors on Day 1.

### B. Safe Radiate Integration (Zero Private API / Zero Ban Risk)
Radiate (`com.radiateandroid`) has no public API and protects its escrow ticket marketplace aggressively. Do **not** reverse-engineer or call undocumented private Radiate endpoints. Instead, use two safe, ban-free bridges:
1. **Android Notification Bridge (`radiate-ingest` Edge Function):** Tasker + AutoNotification (or MacroDroid) on Android intercepts incoming notifications from `com.radiateandroid` (silently muted in OS notifications so they don't buzz) and sends `{ app_title, sender, group_name, body, received_at }` via HTTPS POST with a shared bearer token to Supabase `radiate_feed`.
2. **One-Tap Radiate Flyer / Screenshot Bot Intake:** Forward any afters flyer screenshot or copied blurb from Radiate to your private **Telegram Bot**, **Discord `/add-flyer` command**, or `/#/admin` Quick-Add modal. Multimodal Gemini extracts `{ title, artists, venue_name, city, region, event_date, ticket_url, event_tier: 'afters' }` and inserts directly into `events` (`source = 'radiate'`).

---

## 2. System Architecture Diagram

```text
+------------------------------------------------------------------------------+
|  JOHN CARRAWAY'S PERSONAL CLAUDE WORKSPACE ($0 Anthropic API Cost)                    |
|  - Claude Code CLI: /batch-draft, /triage-dms, /setup-autodm, /radiate-digest|
|  - Claude.ai Private Live MCP Artifact ("FL Raves Mission Control")          |
|  Direct Streamable HTTP MCP -> Supabase MCP  +  RobinReach MCP (106 tools)   |
+-------------------------------------+----------------------------------------+
                                      |
                                      v
+------------------------------------------------------------------------------+
|                   SUPABASE (Postgres + pgvector + Auth + Edge)               |
|  Tables: brands | user_brand_memberships | robinreach_profiles               |
|          brand_alert_settings | voice_memory (vec768) | knowledge_chunks     |
|          draft_lineage | promoter_orgs | events | books | journey_milestones |
|          evergreen_library | radiate_feed | inbox_events | alert_delivery_log|
|  Edge Functions (Deno):                                                      |
|    1. sync-robinreach      (JWT)  -> Dynamic brands/profiles/boards/auto-DMs |
|    2. ai-engine            (JWT)  -> Gemini draft, rewrite, flyer OCR, RAG   |
|    3. robinreach-webhook   (HMAC) -> post.published Voice-RAG diff + DMs     |
|    4. chatops-webhook      (Sig)  -> Telegram, Discord, Slack, ntfy actions  |
|    5. alert-dispatcher     (Cron) -> Quiet hours, cadences, ntfy/TG/DC/Email |
|    6. radiate-ingest       (Key)  -> Android Tasker/MacroDroid intake        |
+------------------+----------------------------------------+------------------+
                   |                                        |
                   v                                        v
+------------------------------------------+  +--------------------------------+
|  LEAN GITHUB PAGES APP (Vite + React)    |  |  GITHUB ACTIONS CRONS          |
|  /            -> Public FL Rave Media Kit|  |  nightly-sync.yml (08:00 UTC): |
|                  & Verified Promo Stats  |  |   - 365d FL EDM ingest         |
|  /#/links/:s  -> Brand Link-in-Bio Hub   |  |   - Event & Book journeys      |
|  /#/settings  -> Self-Service Portal     |  |   - T+1 Auto-DM slot recycler  |
|                  (author & John):        |  |   - Evergreen picker -> RR     |
|                  - Sync RobinReach       |  |   - Radiate 24h digest         |
|                  - Alert / ntfy / Bot UI |  |  alert-tick.yml (hourly):      |
|                  - Books, Lore & Seeds   |  |   - Calls alert-dispatcher EF  |
|                  - Voice RAG Calibration |  |  deploy-pages.yml (on push):   |
|  /#/admin     -> Lightweight Mobile Ops  |  |   - Builds & publishes web/    |
|                  (Radar, CRM, Portfolio) |  +--------------------------------+
+------------------------------------------+
```

---

## 3. Repository Directory Structure

```text
social-os/
├── .mcp.json                               # Supabase + RobinReach HTTP MCP servers
├── CLAUDE.md                               # Voice guidelines, MCP usage & architecture rules
├── DESIGN.md                               # This technical design document
├── SETUP.md                                # Complete deployment, secrets & Tasker/ntfy guide
├── .claude/
│   └── commands/
│       ├── batch-draft.md                  # /batch-draft -> RAG-grounded FL Raves drafts -> RR
│       ├── triage-dms.md                   # /triage-dms -> Inspect & reply IG/FB DMs via MCP
│       ├── setup-autodm.md                 # /setup-autodm -> Create RR Comment-to-DM funnel
│       ├── weekly-roundup.md               # /weekly-roundup -> Statewide FL EDM roundup
│       └── radiate-digest.md               # /radiate-digest -> Summarize 24h Radiate chatter
├── docs/
│   └── LIVE_ARTIFACT_PROMPT.md             # Prompt for John's private Claude.ai Mission Control
├── .github/
│   └── workflows/
│       ├── nightly-sync.yml                # 365d ingest, journeys, evergreen, T+1 cleanup, Radiate
│       ├── alert-tick.yml                  # Hourly trigger for Supabase alert-dispatcher
│       └── deploy-pages.yml                # Build & deploy lean web/ app to GitHub Pages
├── supabase/
│   ├── migrations/
│   │   └── 001_initial_schema.sql          # Full schema, pgvector indexes, RPC search & RLS
│   ├── seed.sql                            # Seeds fl-raves, author-brand & FL promoter orgs
│   └── functions/
│       ├── _shared/
│       │   ├── cors.ts
│       │   ├── auth.ts                     # JWT check + brand membership & signed action tokens
│       │   ├── robinreach.ts               # RobinReach REST v1 client (validate -> draft/post)
│       │   ├── gemini.ts                   # Gemini generation + gemini-embedding-001 (768d)
│       │   ├── rag.ts                      # pgvector retrieval + edit-diff Voice Learner
│       │   └── notifiers.ts                # ntfy (w/ action buttons), Telegram, Discord, Slack, Resend
│       ├── sync-robinreach/index.ts        # Dynamic brand/profile/Pinterest board/Auto-DM sync
│       ├── ai-engine/index.ts              # Calibration, flyer OCR, lore chunking, evergreen spin
│       ├── robinreach-webhook/index.ts     # HMAC-SHA256 verification + post.published RAG diff
│       ├── chatops-webhook/index.ts        # Telegram, Discord, Slack & signed ntfy HTTP actions
│       ├── alert-dispatcher/index.ts       # Per-brand cadence, quiet hours & instant alerts
│       └── radiate-ingest/index.ts         # Tasker/MacroDroid notification receiver
├── pipeline/                               # Python 3.11+ nightly engine
│   ├── requirements.txt
│   ├── config.py
│   ├── db.py
│   ├── ingest/
│   │   ├── edmtrain.py                     # All FL locations, today -> +365d
│   │   ├── ticketmaster.py                 # Discovery API v2 FL Electronic, +365d
│   │   ├── nineteen_hz.py                  # 19hz.info South FL & MMW scraper
│   │   └── deduplicator.py
│   ├── engine/
│   │   ├── event_journey.py                # T-180 -> T+4 milestones + T+1 Auto-DM recycler
│   │   ├── book_journey.py                 # Fantasy book launch countdown milestones
│   │   ├── evergreen_picker.py             # Cooldown-aware RAG evergreen -> RobinReach Drafts
│   │   └── radiate_digest.py               # Summarizes last 24h radiate_feed -> afters/demand
│   ├── ai/
│   │   └── gemini_client.py                # google-genai>=2.33.0 (3.5-flash-lite + embedding-001)
│   ├── publish/
│   │   └── robinreach_client.py            # Two-step validate -> create draft/scheduled post
│   ├── tests/                              # pytest unit tests w/ mocked fixtures
│   └── main.py                             # CLI: --sync | --journeys | --evergreen | --radiate
└── web/                                    # Lean Vite + React + TypeScript + Tailwind CSS
    ├── package.json
    ├── vite.config.ts                      # GitHub Pages base path
    └── src/
        ├── lib/supabase.ts
        ├── context/BrandContext.tsx
        ├── components/
        │   ├── Layout.tsx
        │   ├── ProfilePicker.tsx           # Dynamic picker from synced robinreach_profiles
        │   ├── VoiceCalibrationModal.tsx   # 5-card swipe calibration for Day-1 cold start
        │   └── QuickAddFlyerModal.tsx      # Multimodal image/text flyer -> Gemini -> events
        ├── pages/
        │   ├── PublicPortfolio.tsx         # / -> FL Raves Media Kit & Verified Portfolio
        │   ├── BrandLinksPage.tsx          # /#/links/:slug -> Brand Link-in-Bio
        │   ├── AdminLogin.tsx              # /#/admin/login
        │   ├── SettingsPortal.tsx          # /#/settings -> RR Sync, Alerts/ntfy, Voice RAG, AI
        │   ├── AuthorWorkspace.tsx         # /#/author -> Books, Lore Upload & Evergreen Seeds
        │   └── RaveAdminOps.tsx            # /#/admin -> Lean mobile Radar, Journey, CRM & Radiate
        └── App.tsx
```

---

## 4. Supabase Database Schema (`supabase/migrations/001_initial_schema.sql`)

```sql
create extension if not exists "uuid-ossp";
create extension if not exists "vector";

-- Enums
create type brand_type as enum ('edm_promoter', 'author');
create type draft_mode as enum ('claude_queue', 'gemini_auto');
create type gemini_model_choice as enum ('gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen');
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

-- 1. Household Brands
create table brands (
  id uuid primary key default uuid_generate_v4(),
  slug text unique not null,                           -- 'fl-raves' | 'author-brand'
  display_name text not null,
  brand_type brand_type not null,
  robinreach_brand_id text,
  robinreach_brand_name text,
  robinreach_push_status text not null default 'draft',-- 'draft' (RobinReach-First default) | 'scheduled'
  voice_system_prompt text not null,
  default_hashtags text[] default '{}',
  preferred_draft_mode draft_mode not null default 'gemini_auto',
  preferred_gemini_model gemini_model_choice not null default 'gemini-3.5-flash-lite',
  evergreen_weekly_quota int not null default 3,
  timezone text not null default 'America/New_York',
  bio_links jsonb default '[]'::jsonb,
  last_robinreach_sync_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- 2. Household User Memberships
create table user_brand_memberships (
  user_id uuid not null references auth.users(id) on delete cascade,
  brand_id uuid not null references brands(id) on delete cascade,
  role text not null default 'owner',
  is_default boolean default false,
  primary key (user_id, brand_id)
);

-- 3. Dynamically Synced RobinReach Profiles (Zero Hardcoded Platforms)
create table robinreach_profiles (
  id uuid primary key default uuid_generate_v4(),
  brand_id uuid not null references brands(id) on delete cascade,
  robinreach_profile_id bigint not null,
  platform text not null,
  account_name text not null,
  account_handle text,
  avatar_url text,
  capabilities jsonb default '{}'::jsonb,              -- e.g., {"pinterest_boards": [...]}
  is_enabled_for_posting boolean not null default true,
  is_connected boolean not null default true,
  synced_at timestamptz default now(),
  unique(brand_id, robinreach_profile_id)
);

-- 4. Self-Service Alert & Bot Preferences (Directly Read by Supabase Edge Functions)
create table brand_alert_settings (
  id uuid primary key default uuid_generate_v4(),
  brand_id uuid unique not null references brands(id) on delete cascade,
  primary_channel alert_channel not null default 'ntfy',
  secondary_channel alert_channel not null default 'none',
  -- Channel targets (Bot tokens/secrets live in Supabase Edge Function Secrets, not DB)
  ntfy_server_url text default 'https://ntfy.sh',      -- Supports ntfy.sh OR self-hosted Ubuntu ntfy URL
  ntfy_topic text,                                     -- Random unguessable topic or auth-protected topic
  ntfy_priority int not null default 3 check (ntfy_priority between 1 and 5),
  telegram_chat_id text,
  discord_channel_id text,
  discord_webhook_url text,
  slack_channel_id text,
  slack_webhook_url text,
  fallback_email text,
  -- Schedule & Quiet Hours
  cadence alert_cadence not null default 'daily_digest',
  digest_hour_local int not null default 9 check (digest_hour_local between 0 and 23),
  digest_weekday int not null default 0 check (digest_weekday between 0 and 6),
  quiet_hours_enabled boolean not null default true,
  quiet_start_hour int not null default 22 check (quiet_start_hour between 0 and 23),
  quiet_end_hour int not null default 8 check (quiet_end_hour between 0 and 23),
  -- Per-Event Toggles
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

-- 5. Dual-Brand Self-Learning Voice RAG (`gemini-embedding-001`, 768 dims)
create table voice_memory (
  id uuid primary key default uuid_generate_v4(),
  brand_id uuid not null references brands(id) on delete cascade,
  source_type text not null,                           -- 'webhook_edit_diff' | 'calibration_swipe' | 'manual_rule'
  platform text,                                       -- Nullable = applies to all platforms
  category text,                                       -- e.g., 'book_quote', 'event_hype', 'kandi'
  style_rule text not null,                            -- Concise extracted takeaway
  anti_patterns text[] default '{}',                   -- Phrases removed by user
  original_example text,                               -- Before
  edited_example text,                                 -- After (gold standard few-shot)
  edit_distance_ratio numeric(4,3),
  reinforcement_count int not null default 1,
  synced_to_robinreach boolean not null default false, -- True once pushed to RR style_save_feedback
  is_active boolean not null default true,
  embedding vector(768) not null,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index idx_voice_memory_hnsw on voice_memory using hnsw (embedding vector_cosine_ops);
create index idx_voice_memory_brand on voice_memory(brand_id, is_active);

-- 6. Brand Knowledge / Lore Chunks (the author's Chapters/Blurbs + John's Venue/Show Notes)
create table knowledge_chunks (
  id uuid primary key default uuid_generate_v4(),
  brand_id uuid not null references brands(id) on delete cascade,
  book_id uuid,                                        -- FK added below after books table
  source_title text not null,                          -- e.g., 'Book 1 Ch 3 Excerpt' or 'Factory Town Logistics'
  chunk_type text not null default 'lore',             -- 'lore','excerpt','trope_sheet','venue_guide','bio'
  content text not null,
  metadata jsonb default '{}'::jsonb,
  embedding vector(768) not null,
  created_at timestamptz default now()
);

create index idx_knowledge_hnsw on knowledge_chunks using hnsw (embedding vector_cosine_ops);

-- 7. FL Raves: Promoter Organizations CRM
create table promoter_orgs (
  id uuid primary key default uuid_generate_v4(),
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
  unique(brand_id, name)
);

-- 8. FL Raves: 365-Day Master Events & Portfolio Proof
create table events (
  id uuid primary key default uuid_generate_v4(),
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
  source_refs jsonb default '{}'::jsonb,               -- Includes {"radiate": true} for Radiate afters
  promoter_org_id uuid references promoter_orgs(id) on delete set null,
  promo_status promo_status not null default 'radar',
  my_promo_code text,
  my_tracking_link text,
  comment_dm_keyword text,
  robinreach_autodm_id text,                           -- Auto-recycled on T+1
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

create index idx_events_date on events(event_date);
create index idx_events_region on events(region);
create index idx_events_status on events(promo_status);

-- 9. Author Brand: Fantasy Books
create table books (
  id uuid primary key default uuid_generate_v4(),
  brand_id uuid not null references brands(id) on delete cascade,
  title text not null,
  series_name text,
  subgenre text,
  tropes text[] default '{}',
  blurb text,
  release_date date,
  campaign_status text default 'drafting',             -- 'drafting','arc_open','pre_order','launch_week','backlist'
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

-- 10. Unified Campaign Milestones (Events & Book Launches)
create table journey_milestones (
  id uuid primary key default uuid_generate_v4(),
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

create unique index idx_ms_event_phase on journey_milestones(event_id, phase) where event_id is not null;
create unique index idx_ms_book_phase on journey_milestones(book_id, phase) where book_id is not null;

-- 11. Multi-Brand Evergreen Recycling Library
create table evergreen_library (
  id uuid primary key default uuid_generate_v4(),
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

-- 12. Draft Lineage (Tracks AI Originals vs. RobinReach Published Edits for Voice RAG)
create table draft_lineage (
  id uuid primary key default uuid_generate_v4(),
  brand_id uuid not null references brands(id) on delete cascade,
  event_id uuid references events(id) on delete cascade,
  book_id uuid references books(id) on delete cascade,
  evergreen_id uuid references evergreen_library(id) on delete set null,
  milestone_id uuid references journey_milestones(id) on delete set null,
  channel_mode text not null default 'robinreach',     -- 'robinreach' | 'manual_copy'
  manual_channel_label text,                           -- 'Facebook Group' | 'Promoter Pitch DM' | 'IG Story'
  target_profile_ids bigint[] default '{}',
  platform_label text,                                 -- Primary platform for RAG lookup
  category text,
  drafted_by text not null default 'gemini',           -- 'claude' | 'gemini' | 'human'
  prompt_brief text,
  original_ai_caption text not null default '',        -- Immutable baseline for edit-diff RAG
  final_published_caption text,                        -- Populated by post.published webhook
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

create index idx_lineage_rr_post on draft_lineage(robinreach_post_id);
create index idx_lineage_brand_status on draft_lineage(brand_id, status);

-- 13. Safe Radiate Notification Feed (Populated by Android Tasker/MacroDroid)
create table radiate_feed (
  id uuid primary key default uuid_generate_v4(),
  brand_id uuid not null references brands(id) on delete cascade,
  group_or_event_name text,
  sender_name text,
  message_text text not null,
  received_at timestamptz not null default now(),
  digested boolean not null default false,
  signal_type text,                                    -- 'afters' | 'ticket_demand' | 'meetup' | 'noise'
  created_at timestamptz default now()
);

create index idx_radiate_undigested on radiate_feed(digested, received_at desc);

-- 14. RobinReach Inbox Events & ChatOps Correlation
create table inbox_events (
  id uuid primary key default uuid_generate_v4(),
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

create table alert_delivery_log (
  id uuid primary key default uuid_generate_v4(),
  brand_id uuid not null references brands(id) on delete cascade,
  channel alert_channel not null,
  external_message_id text,
  entity_type text not null,                           -- 'draft_lineage' | 'inbox_events' | 'radiate_digest' | 'digest'
  entity_id uuid,
  status text not null default 'sent',
  error_text text,
  created_at timestamptz default now()
);

create index idx_alert_ext_msg on alert_delivery_log(channel, external_message_id);

-- 15. Vector Similarity RPCs (Used by Edge Functions & Python Pipeline)
create or replace function match_voice_memory(
  p_brand_id uuid,
  p_query_embedding vector(768),
  p_platform text default null,
  p_match_count int default 5
) returns table (
  id uuid, style_rule text, anti_patterns text[], original_example text,
  edited_example text, reinforcement_count int, similarity float
) language sql stable as $$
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
  p_query_embedding vector(768),
  p_book_id uuid default null,
  p_match_count int default 3
) returns table (
  id uuid, source_title text, chunk_type text, content text, similarity float
) language sql stable as $$
  select
    kc.id, kc.source_title, kc.chunk_type, kc.content,
    1 - (kc.embedding <=> p_query_embedding) as similarity
  from knowledge_chunks kc
  where kc.brand_id = p_brand_id
    and (p_book_id is null or kc.book_id is null or kc.book_id = p_book_id)
  order by kc.embedding <=> p_query_embedding
  limit p_match_count;
$$;

-- 16. Public Security-Definer Views (Zero Private Data Exposure on GitHub Pages)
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

create or replace view v_public_fl_portfolio_stats
with (security_invoker = false) as
select
  count(*) filter (where e.promo_status in ('active_promo', 'completed')) as total_campaigns,
  coalesce(sum(e.tickets_sold), 0) as total_tickets_attributed,
  coalesce(sum(e.total_views), 0) as total_reach_views,
  coalesce(sum(e.total_engagements), 0) as total_engagements,
  count(distinct e.region) filter (where e.promo_status in ('active_promo', 'completed')) as active_fl_regions,
  count(distinct e.promoter_org_id) filter (where e.promo_status in ('active_promo', 'completed')) as partner_orgs_count
from events e
join brands b on b.id = e.brand_id and b.slug = 'fl-raves';

create or replace view v_public_brand_links
with (security_invoker = false) as
select slug, display_name, brand_type, bio_links from brands;

grant select on v_public_fl_portfolio_events, v_public_fl_portfolio_stats, v_public_brand_links to anon;

-- Row Level Security across all household tables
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

create policy "Users view own memberships" on user_brand_memberships
  for select to authenticated using (auth.uid() = user_id);

-- Brand-membership isolation policy applied to every brand-scoped table:
create policy "Members access brands" on brands for all to authenticated
  using (exists (select 1 from user_brand_memberships m where m.brand_id = brands.id and m.user_id = auth.uid()));
create policy "Members access profiles" on robinreach_profiles for all to authenticated
  using (exists (select 1 from user_brand_memberships m where m.brand_id = robinreach_profiles.brand_id and m.user_id = auth.uid()));
create policy "Members access alerts" on brand_alert_settings for all to authenticated
  using (exists (select 1 from user_brand_memberships m where m.brand_id = brand_alert_settings.brand_id and m.user_id = auth.uid()));
create policy "Members access voice_memory" on voice_memory for all to authenticated
  using (exists (select 1 from user_brand_memberships m where m.brand_id = voice_memory.brand_id and m.user_id = auth.uid()));
create policy "Members access knowledge" on knowledge_chunks for all to authenticated
  using (exists (select 1 from user_brand_memberships m where m.brand_id = knowledge_chunks.brand_id and m.user_id = auth.uid()));
create policy "Members access orgs" on promoter_orgs for all to authenticated
  using (exists (select 1 from user_brand_memberships m where m.brand_id = promoter_orgs.brand_id and m.user_id = auth.uid()));
create policy "Members access events" on events for all to authenticated
  using (exists (select 1 from user_brand_memberships m where m.brand_id = events.brand_id and m.user_id = auth.uid()));
create policy "Members access books" on books for all to authenticated
  using (exists (select 1 from user_brand_memberships m where m.brand_id = books.brand_id and m.user_id = auth.uid()));
create policy "Members access milestones" on journey_milestones for all to authenticated
  using (exists (select 1 from user_brand_memberships m where m.brand_id = journey_milestones.brand_id and m.user_id = auth.uid()));
create policy "Members access evergreen" on evergreen_library for all to authenticated
  using (exists (select 1 from user_brand_memberships m where m.brand_id = evergreen_library.brand_id and m.user_id = auth.uid()));
create policy "Members access lineage" on draft_lineage for all to authenticated
  using (exists (select 1 from user_brand_memberships m where m.brand_id = draft_lineage.brand_id and m.user_id = auth.uid()));
create policy "Members access radiate" on radiate_feed for all to authenticated
  using (exists (select 1 from user_brand_memberships m where m.brand_id = radiate_feed.brand_id and m.user_id = auth.uid()));
create policy "Members access inbox" on inbox_events for all to authenticated
  using (brand_id is null or exists (select 1 from user_brand_memberships m where m.brand_id = inbox_events.brand_id and m.user_id = auth.uid()));
create policy "Members access alert_log" on alert_delivery_log for all to authenticated
  using (exists (select 1 from user_brand_memberships m where m.brand_id = alert_delivery_log.brand_id and m.user_id = auth.uid()));
```

---

## 5. Interactive Bot & Notification Functions (`notifiers.ts` + `chatops-webhook`)

Every brand chooses its own channel (`ntfy`, `telegram`, `discord`, `slack`, `email`, or `none`) plus optional secondary channel, cadence, quiet hours, and toggles in `/#/settings`.

### A. `ntfy` (Works With `ntfy.sh` OR Self-Hosted Ubuntu `ntfy`)
* **Delivery:** `POST {ntfy_server_url}/{ntfy_topic}` with optional `Authorization: Bearer ${NTFY_ACCESS_TOKEN}` (for self-hosted / reserved topics), `Markdown: yes`, `Priority: {ntfy_priority}`, `Title`, `Tags`, and JSON `Actions` array.
* **Interactive Notification-Shade Buttons (Zero Extra App Needed):**
  * **Draft Ready in RobinReach:**
    * `view` button: `"Open in RobinReach"` → opens RobinReach drafts directly on phone/desktop.
    * `http` POST button: `"🔄 Fresh Rewrite"` → calls `chatops-webhook?provider=ntfy&token=<HMAC_SIGNED_TOKEN>` to generate a new RAG-grounded draft in RobinReach.
    * `copy` button (for manual FB Group / Story posts): `"📋 Copy Caption"` → copies post text straight to phone clipboard.
  * **Incoming DM Alert:**
    * `view` button: `"Reply in RobinReach"` → opens RobinReach Community Inbox within Meta's 24-hour window.
  * **Security Rule for `ntfy` HTTP Actions:** Never embed service keys inside `ntfy` button headers. Mint a short-lived (48h) HMAC-SHA256 signed action token (`exp.action.entityId.sig`) using `CHATOPS_SIGNING_SECRET`, verified server-side by `chatops-webhook`.

### B. Telegram Bot (Full Two-Way ChatOps + Radiate Flyer Forwarding)
* **Pure HTTPS Webhook** registered via `setWebhook` to `chatops-webhook?provider=telegram` verified with `X-Telegram-Bot-Api-Secret-Token`.
* **Built-In Bot Functions:**
  1. **Inline Draft Buttons:** `[Open in RobinReach]` `[🔄 Rewrite Draft]` `[🗑️ Archive Draft]` on new draft alerts.
  2. **Swipe-Reply DM Forwarding:** Replying directly to an incoming IG/FB DM notification in Telegram looks up `inbox_events.thread_id` via `alert_delivery_log` and sends the reply straight through RobinReach `POST /api/v1/comment_threads/{thread_id}/reply`.
  3. **One-Tap Radiate Flyer / Screenshot Intake:** Forwarding any flyer image or pasting afters text directly into the Telegram bot triggers multimodal `gemini-3.5-flash-lite` OCR → inserts into `events` (`event_tier='afters'`, `source_refs={"radiate": true}`) → replies with extracted details + inline `[Shortlist]` `[Discard]` buttons.
  4. **Quick Commands:** `/status` (active Auto-DM slot count + pending drafts), `/radiate` (on-demand 24h Radiate summary), `/seed <text>` (adds a quick evergreen idea to the active brand's `evergreen_library`).

### C. Discord Bot (Serverless HTTP Interactions — Zero Gateway Needed)
* Verifies `X-Signature-Ed25519` + `X-Signature-Timestamp`.
* **Built-In Bot Functions:** Rich embeds with `[🔄 Rewrite]` and `[💬 Reply to DM]` buttons (clicking Reply opens a native **Discord Modal popup** that pushes straight to RobinReach), plus slash commands `/add-flyer` (accepts image attachment or text) and `/status`.

### D. Slack (Free Tier Block Kit) & Email (Resend Free Tier)
* **Slack:** Verifies `X-Slack-Signature`, immediately returns HTTP 200 within 3s while executing Gemini/RobinReach calls inside `EdgeRuntime.waitUntil()`, supporting Block Kit buttons + DM reply modals.
* **Email (Resend):** Clean HTML daily/weekly digest with direct links to RobinReach Drafts and `/#/settings`.

---

## 6. RobinReach API & Webhook Integration (`robinreach.ts` + `robinreach-webhook`)

* **Dynamic Discovery (`sync-robinreach`):**
  * Uses `ROBINREACH_API_KEY` (Master Key, stored only in Supabase/GitHub secrets).
  * Calls `GET /api/v1/brands`, `GET /api/v1/social_profiles`, `GET /api/v1/social_profiles/{id}/pinterest_boards` (for any Pinterest profile), and `GET /api/v1/comment_automations` (to show live `X / 10` Tier 2 slot usage).
* **Safe Two-Step Draft Creation:**
  * Always calls `POST /api/v1/posts/validate` before `POST /api/v1/posts`.
  * Defaults to creating posts with `status: "draft"` (`brands.robinreach_push_status`) so both John and the author review/schedule inside RobinReach's native UI.
* **Signed Multi-Brand Webhook (`robinreach-webhook`):**
  * Single endpoint registered with `all_brands: true` for `post.published`, `post.partially_published`, `post.failed`, `comment.received`, `message.received`.
  * Strict HMAC-SHA256 verification on `t.<rawBody>` with 300-second replay window.
  * On `post.published`: updates `draft_lineage.final_published_caption` and immediately runs the **Edit-Diff Voice Learner** (`_shared/rag.ts`) when `diff_ratio >= 0.12`.
* **Automatic Tier 2 Slot Recycling (`event_journey.py`):**
  * Every night, deletes expired `fl-raves` Comment-to-DM automations where `event_date < today` (`T+1`) via `DELETE /api/v1/comment_automations/{id}` so John's expired show keywords never crowd out the author's permanent book reader-magnet keywords within Tier 2's 10-slot cap.

---

## 7. Personal Claude Operator Layer (`fl-raves` Primary)

### A. `.mcp.json`
```json
{
  "mcpServers": {
    "supabase": {
      "type": "http",
      "url": "https://mcp.supabase.com/mcp?project_ref=${SUPABASE_PROJECT_REF}"
    },
    "robinreach": {
      "type": "http",
      "url": "https://robinreach.com/mcp/v1/messages",
      "headers": {
        "Authorization": "Bearer ${ROBINREACH_API_KEY}"
      }
    }
  }
}
```

### B. Claude Code Slash Commands (`.claude/commands/`)
1. **`/batch-draft`:** Fetches `fl-raves` rows in `draft_lineage` where `status = 'needs_claude_draft'`, retrieves top `voice_memory` rules + `knowledge_chunks` via Supabase MCP, drafts posts in John's evolving voice, pushes them to RobinReach as **Drafts** via RobinReach MCP, and records `original_ai_caption` + `robinreach_post_id` so John's final edits in RobinReach feed back into his Voice RAG. Also syncs any `voice_memory` rules with `reinforcement_count >= 2` and `synced_to_robinreach = false` into RobinReach's `style_save_feedback`.
2. **`/triage-dms`:** Pulls unhandled `inbox_events` + RobinReach MCP `/comment_threads`, matches active Florida show promo codes from `events`, confirms replies with John, sends via MCP (within Meta's 24h window), and marks handled.
3. **`/setup-autodm [event-or-book]`:** Checks Tier 2 `X/10` usage, creates Comment-to-DM funnel via RobinReach MCP, saves `robinreach_autodm_id` to Supabase.
4. **`/weekly-roundup`:** Compiles next 10 days of FL EDM shows across `central_fl`, `tampa_bay`, `south_fl`, pushes carousel/Reel draft to RobinReach + creates a `manual_copy` FB Group roundup ready for 1-tap clipboard copy in `ntfy`/Telegram.
5. **`/radiate-digest`:** Summarizes recent `radiate_feed` entries into afters/pop-ups, ticket demand leads, and meetups, and offers to convert detected afters into `events` rows.

### C. Claude.ai Private Live MCP Artifact (`docs/LIVE_ARTIFACT_PROMPT.md`)
Copy-paste prompt to generate and bookmark John's private **Mission Control Live Artifact** inside Claude.ai (running live on his personal Claude subscription via Supabase + RobinReach MCP connectors): shows 365-day FL radar highlights, upcoming 7-day Event Journey tasks, Radiate digest alerts, `X/10` Auto-DM slot usage, Voice RAG learned rules count, and upcoming RobinReach drafts.

---

## 8. Lean GitHub Pages App (`web/`)

Built with **Vite + React + TypeScript + Tailwind CSS + Lucide + `HashRouter`** (zero calendar/post-composer bloat—RobinReach owns that):

1. **Public FL Raves Media Kit (`/`):** Dark-neon portfolio powered strictly by `v_public_fl_portfolio_events` & `v_public_fl_portfolio_stats`. Regional filters (`All FL`, `Orlando`, `Tampa/St. Pete`, `Miami/South FL`), 1-click promo code copy, verified ticket/reach impact bar, completed case studies (linking to Taja clips), and printable Media Kit view.
2. **Public Link Hub (`/#/links/:slug`):** Lightweight mobile Link-in-Bio page for either brand.
3. **Self-Service Settings & Voice Portal (`/#/settings` — Author's & John's Bookmark):**
   * **RobinReach Sync:** Select brand, click **"Sync From RobinReach"**, toggle discovered platforms on/off, select Pinterest boards if connected, view live `X/10` Auto-DM meter.
   * **Alert & ChatOps Configurator:** Choose primary/secondary channel (`ntfy`, `Telegram`, `Discord`, `Slack`, `Email`, `None`), configure `ntfy` server URL/topic/priority or chat ID/email, cadence, local digest hour, Quiet Hours, per-event toggles, and **"Send Test Alert"** button.
   * **Voice RAG & Calibration:** Launch the **5-Card Swipe Calibration** (for zero-sample Day-1 start), inspect every style rule and anti-pattern learned from RobinReach edits, and toggle off/delete any rule that feels off.
   * **AI Mode:** Toggle `claude_queue` vs. `gemini_auto`, pick Gemini model (`gemini-3.5-flash-lite` / `gemini-3.8-flash` / `gemini-4-hydrogen`), and edit base brand prompt.
4. **Author Studio (`/#/author` — Author's Workspace):**
   * **Books & Launches:** Add fantasy books (title, series, tropes, release date, buy links, reader magnet URL, DM keyword) to drive automatic launch milestones.
   * **Lore & Manuscript Uploader:** Paste/upload chapter excerpts, character sheets, or blurbs → automatically chunked & embedded via `gemini-embedding-001` into `knowledge_chunks`.
   * **Evergreen Seed Library:** Add quotes, tropes, reviews, and media URLs with cooldown days, pick dynamic RobinReach profiles, and click **"Send Fresh Draft to RobinReach Now"** anytime.
5. **Lean FL Raves Mobile Admin (`/#/admin` — John's On-the-Go Fallback):**
   * 365-Day FL Event Radar + **"Quick Add Flyer"** multimodal modal (upload Radiate screenshot or paste text), Event Journey promo-code/portfolio toggles, Promoter CRM, and 24-hour Radiate Digest viewer.

---

## 9. Claude Code Phased Kickoff Prompt

Save this file as `DESIGN.md` in your repo root, then paste this prompt into **Claude Code**:

```text
Read DESIGN.md completely. We are building `social-os` (Household v2: RobinReach-First FL Raves Promoter OS + Autonomous Fantasy Author Studio + Dual-Brand Webhook Voice RAG + Interactive Bot/ntfy Alerts + Safe Radiate Bridge) in 5 clean, verified phases.

Non-negotiable technical rules:
- Use `gemini-3.5-flash-lite` as default generation model (with `gemini-3.8-flash` and `gemini-4-hydrogen` options), `gemini-embedding-001` with `outputDimensionality: 768` for all pgvector embeddings, and `google-genai>=2.33.0` in Python. Never use deprecated `gemini-2.5-*` or `text-embedding-004` models.
- Follow RobinReach-First: do NOT build a heavy social calendar/composer UI in React. Drafts push to RobinReach (`status: "draft"`) and final edits come back via `post.published` webhook to train `voice_memory`.
- Never hardcode social platforms; discover all profiles and Pinterest boards dynamically from RobinReach `/api/v1/brands` and `/api/v1/social_profiles`.
- Never embed raw secrets in `ntfy` action buttons or frontend bundles; use HMAC-signed expiring action tokens for `ntfy` HTTP buttons and route all secret API calls through Supabase Edge Functions.
- Enforce multi-brand RLS isolation (`brand_id`) everywhere.

Phase 1 (Schema, Seed & Claude Operator Layer):
- Scaffold the repository directory structure from DESIGN.md.
- Write `supabase/migrations/001_initial_schema.sql` (including `pgvector`, HNSW indexes, `match_voice_memory`, `match_knowledge_chunks`, public views, and RLS) and `supabase/seed.sql` (seed `fl-raves` in `claude_queue` mode, `author-brand` in `gemini_auto` mode with fantasy author starter prompt, default `brand_alert_settings`, and major FL EDM promoter orgs—do NOT hardcode any social profiles).
- Create `.mcp.json`, `CLAUDE.md`, all 5 `.claude/commands/*.md` files, and `docs/LIVE_ARTIFACT_PROMPT.md`.

Phase 2 (Supabase Edge Functions — Voice RAG, RobinReach, Radiate & Interactive Bots):
- Implement `_shared/` (`cors.ts`, `auth.ts` with HMAC action token mint/verify, `robinreach.ts`, `gemini.ts` with `gemini-embedding-001` 768d, `rag.ts` with edit-distance + diff extraction + rule reinforcement, and `notifiers.ts` supporting `ntfy` with view/http/copy action buttons, Telegram, Discord, Slack, and Resend).
- Implement all 6 Edge Functions: `sync-robinreach`, `ai-engine` (calibration swipe, lore chunking, flyer OCR, RAG evergreen draft -> RR), `robinreach-webhook` (HMAC verification + `post.published` Voice RAG diff learner), `chatops-webhook` (Telegram inline buttons + swipe-reply DM forwarding + photo flyer OCR + `/status`/`/radiate`/`/seed`; Discord Ed25519 + DM modal + `/add-flyer`; Slack Block Kit w/ `waitUntil`; signed `ntfy` HTTP actions), `alert-dispatcher` (timezone quiet hours + digest cadence + instant DM/fail overrides + test alert), and `radiate-ingest`.

Phase 3 (Python Nightly Pipeline & GitHub Actions):
- Implement `pipeline/` (EDMTrain, Ticketmaster Discovery, 19hz.info scrapers, deduplicator, Event Journey + T+1 Auto-DM recycler, Book Journey, RAG-grounded Evergreen Picker pushing drafts to RobinReach, and 24h Radiate Digest).
- Add `pytest` unit tests with mocked HTTP/HTML fixtures and verify `pytest` passes.
- Write `.github/workflows/nightly-sync.yml`, `alert-tick.yml`, and `deploy-pages.yml`.

Phase 4 (Lean GitHub Pages Frontend):
- Scaffold `web/` (Vite + React + TypeScript + Tailwind + Lucide + HashRouter).
- Build `PublicPortfolio.tsx` (`/`), `BrandLinksPage.tsx` (`/#/links/:slug`), `AdminLogin.tsx`, `SettingsPortal.tsx` (`/#/settings` — RobinReach Sync, Alert/ntfy/Bot Config + Test Alert, 5-Card Voice Swipe Calibration, Learned Voice Rules Inspector), `AuthorWorkspace.tsx` (`/#/author` — Books, Lore Uploader, Evergreen Seeds), and `RaveAdminOps.tsx` (`/#/admin` — 365d Radar + QuickAddFlyerModal, Journey, Promoter CRM, Radiate Digest).
- Verify `npm run build` passes with zero TypeScript errors.

Phase 5 (Setup & Android Bridge Documentation):
- Write `SETUP.md` covering: Supabase Auth + `user_brand_memberships` SQL, Edge Function secrets, RobinReach Master API Key + `all_brands: true` webhook, `ntfy` (both `ntfy.sh` and self-hosted Ubuntu Docker), Telegram/Discord/Slack/Resend setup, Tasker/MacroDroid Radiate notification filter recipe for `com.radiateandroid`, GitHub Secrets, and GitHub Pages activation.

Start with Phase 1 now and summarize what you created before proceeding to Phase 2.
```