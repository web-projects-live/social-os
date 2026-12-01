# social-os Design v3 (group-first)

Status: approved direction, 2026-11-30. John accepted all 12 changes from the "social-os design review" Claude Doc. This file replaces DESIGN.md (v2) as the spec for Phases 2 onward. Phase 1 (schema, seed, operator layer) is built and stays authoritative where this file doesn't change it; see `PHASE1_REVIEW.md` for what Phase 1 changed from v2.

Repo: `web-projects-live/social-os`. Suggested placement: commit this file as `DESIGN.md` and move v2 to `docs/DESIGN-v2.md` for history.

---

## 0. Why v3 exists

John's goal, in his words: "ultimately I want to meet new friends and have fun partying together and build a group of great folks who mutually benefit." Earning comps and commission as a promoter is how the group pays for itself, not the other way round.

v2 was built to produce posts. v3 is built to grow a crew and to prove the tickets that crew moves. Posting stays, but it serves the crew.

Starting point (Nov 30): no brand social accounts yet, no promoter links or codes yet, no audience yet. The design has to be useful at zero and grow with him.

### The 12 accepted changes and where they land

| # | Change | Where in v3 |
| --- | --- | --- |
| 1 | Owned fan list (the crew) | §3 crew tables, §6 join form, §7 functions |
| 2 | Own click tracking + organizer sales reports | §3 `go_links`, `link_clicks`, `sales_reports`; §6 `/go` |
| 3 | "Reported", not "verified"; gate stats until real | §3 public views, §6 `/kit` |
| 4 | Fix event data plan (EDMTrain, TM, 19hz terms) | §8 |
| 5 | Cut v1: Telegram only, ~5 functions, author brand as its own track | §2, §7, §10, §13 |
| 6 | Voice learning: rules in prompt, calibration first, skip factual edits | §9 |
| 7 | Thin publisher interface over RobinReach; slot split | §10 |
| 8 | Failures visible, data safe | §12 |
| 9 | Shrink the Radiate bridge | §8, §3 |
| 10 | Gemini billing before manuscript text | §13, §14 |
| 11 | Link hub is the front door; real paths; image work | §6 |
| 12 | Automation serves what only John has (recaps) | §5, §11 |
| 13 | Text the crew (John's request, Nov 30): opt-in SMS by interest on his Twilio account, replies into his daily digest, urgent ones forwarded, and he texts people back one-to-one from the same number | §4A (primary channel), Phase 2a |

**Channel decision:** texting is the primary way to reach the crew, because shows and afters are time-sensitive and John asked for it. Email stays in the data model as an optional field and a later weekly-roundup channel, but nothing in v1 depends on it (email also needs a domain). Instagram group chats and a broadcast channel are planned separately; v3 only keeps a hook for them (`crew_chats`, §4A.6).

---

## 1. Principles (replaces v2's "non-negotiable rules")

1. **Crew first.** Every feature answers: does this help someone join, show up, or come back? Fans who joined the list are the core asset; social reach is a funnel into it.
2. **Own the proof.** Count only what can be backed: clicks through John's own links, organizer reports with evidence. Public numbers say "reported" and show their source.
3. **RobinReach-first publishing, behind an interface.** RobinReach owns the calendar, media library, previews and publishing. This repo never builds a composer. All calls go through `_shared/publisher.ts` (§10).
4. **Drafts only.** Nothing publishes, sends to the list, or replies to a DM without John's approval in that moment. (Unchanged from `CLAUDE.md`.)
5. **Respect sources' terms.** No storing or merging data a source's terms forbid. John's own intake (flyers, promoter pages, his notes) is the primary event source.
6. **Collect the minimum about people.** Fans give consent and can leave in one click. Other people's chat messages are not stored.
7. **No secrets in the browser, repo or ntfy.** Secret calls go through Edge Functions. The repo may be public.
8. **RLS everywhere.** Unchanged from Phase 1: members read their brand, `owner`/`editor` write it, public data only through `v_public_*` views with SELECT-only grants.
9. **One alert channel in v1: Telegram.** (Alerts to John. Texts to the crew are §4A.)
9a. **Texting is consent-first.** No text goes to a number without a recorded opt-in and a confirming "YES"; every campaign is approved by John; send windows and frequency caps are enforced in code, not by habit.
10. **Schedules run in Supabase Cron**, not GitHub Actions cron (§12). Actions is for deploys only.

---

## 2. Architecture v3

```text
 Fans (IG bio, QR at shows, word of mouth)
        |
        v
+------------------------------------------------------------+
| GITHUB PAGES  (Vite + React + TS + Tailwind, BrowserRouter |
|               with 404.html fallback)                      |
|  /               Link hub: upcoming shows, join the crew   |
|  /e/:slug        Event page: details, RSVP, ticket button  |
|  /go/:code       Click logger -> redirect to ticket link   |
|  /join, /confirm, /unsubscribe                             |
|  /kit            Media kit for promoters (gated stats)     |
|  /admin/*        John's mobile ops (auth)                  |
|  /settings, /author  (auth; author track, Phase 5)         |
+-----------------------------+------------------------------+
                              |
                              v
+------------------------------------------------------------+
| SUPABASE (Postgres + pgvector + Auth + Edge + Cron)        |
|  Edge Functions v1:                                         |
|   1. public-api   (no JWT; rate-limited) join, confirm,     |
|                   unsubscribe, rsvp, go                     |
|   2. telegram     (secret header) flyer/report intake,      |
|                   /status, /roundup, /recap, heartbeat      |
|   3. ai-engine    (JWT or service) Gemini OCR, drafting,    |
|                   voice learner, calibration                |
|   4. robinreach-webhook (HMAC) record final captions,       |
|                   post status, inbox events                 |
|   5. jobs         (service; called by Supabase Cron)        |
|                   nightly, weekly-roundup, purge, heartbeat |
+-----------------------------+------------------------------+
            |                                   |
            v                                   v
  RobinReach (drafts, publishing,      Resend (crew email:
  Comment-to-DM) via publisher.ts      confirm, weekly roundup)
            ^
            |
 John's Claude Code (slash commands via Supabase + RobinReach MCP)
 Telegram (alerts, flyer forwarding, approvals)
```

GitHub Actions: `deploy-pages.yml` only. `nightly-sync.yml` and `alert-tick.yml` are deleted. The Python `pipeline/` is deferred to Phase 6 (§8) and is not built in v1.

---

## 3. Data model

`001_initial_schema.sql` (Phase 1) stays as built. All changes go in `002_group_first.sql` (and later numbered migrations). The SQL below is the spec; the build thread finalizes syntax, grants and policies using Phase 1's helpers `is_brand_member()` and `can_edit_brand()` and the `set_updated_at()` trigger.

### 3.1 The crew

```sql
create type fan_status as enum ('pending', 'confirmed', 'unsubscribed', 'bounced');

create table fans (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  email citext,                         -- optional since v3 SMS change; phone lives in sms_subscribers
  first_name text,
  ig_handle text,                       -- optional, as typed
  regions fl_region[] not null default '{}',
  genres text[] not null default '{}',
  is_18_plus boolean not null,          -- must be true to insert (check)
  status fan_status not null default 'pending',
  consent_text text not null,           -- exact wording shown at signup
  consent_at timestamptz not null default now(),
  confirmed_at timestamptz,
  unsubscribed_at timestamptz,
  source text,                          -- 'link_hub' | 'event_page' | 'qr' | 'comment_dm' | 'import'
  source_go_code text,                  -- which /go or QR code brought them
  confirm_token_hash text,              -- sha256 of token; token only in the email
  unsub_token_hash text not null,
  notes text,                           -- John's own notes ("met at EDC, kandi trader")
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, email),
  check (is_18_plus)
);

create table rsvps (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  event_id uuid not null references events(id) on delete cascade,
  fan_id uuid not null references fans(id) on delete cascade,
  status text not null default 'going' check (status in ('going', 'interested', 'not_going')),
  wants_meetup boolean not null default false,  -- "I want to meet the crew there"
  needs_ride boolean not null default false,
  offers_ride_seats int check (offers_ride_seats between 0 and 8),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, fan_id)
);

create table crew_meetups (                     -- pregame / meet spot per event
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  event_id uuid not null references events(id) on delete cascade,
  title text not null,                         -- "Meet at the totem by the ferris wheel"
  meet_at timestamptz,
  public_location_hint text,                   -- public place only; exact spot goes in group chat
  chat_url text,                               -- group chat link for this event, if any
  created_at timestamptz not null default now()
);
```

Brand-level settings (add to `brands`): `crew_chat_url text` (the main group chat or Discord invite), `postal_address text` (required in every marketing email), `autodm_slot_quota int not null default 4`, `public_stats_min_campaigns int not null default 3`, `public_crew_min_size int not null default 25`.

Ride sharing is coordination only: the site shows counts ("3 people need a ride from Tampa"), and John connects people in the group chat. The site never shows a fan's name or contact to another fan.

### 3.2 Proof: links, clicks, sales

```sql
create table go_links (
  code text primary key check (code ~ '^[a-z0-9-]{3,32}$'),
  brand_id uuid not null references brands(id) on delete cascade,
  event_id uuid references events(id) on delete set null,
  lineage_id uuid references draft_lineage(id) on delete set null,
  channel text not null,                -- 'ig_bio' | 'ig_post' | 'ig_story' | 'fb_group' | 'email' | 'qr' | 'telegram' | 'other'
  target_url text not null,             -- ticket page / promoter tracking link (https only)
  label text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table link_clicks (
  id bigint generated always as identity primary key,
  code text not null references go_links(code) on delete cascade,
  clicked_at timestamptz not null default now(),
  visitor_hash text,                    -- sha256(ip || ua || daily_salt); raw IP never stored
  referrer_host text,
  is_bot boolean not null default false
);
create index on link_clicks (code, clicked_at);

create type sales_source as enum ('organizer_screenshot', 'organizer_csv', 'posh_kickback', 'organizer_message', 'manual');

create table sales_reports (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  event_id uuid not null references events(id) on delete cascade,
  source sales_source not null,
  reported_at timestamptz not null default now(),
  tickets int not null check (tickets >= 0),
  revenue_usd numeric(10,2),
  commission_usd numeric(10,2),
  comps int,
  evidence_path text,                   -- Supabase Storage path, private bucket
  extracted_by text,                    -- 'gemini_ocr' | 'john'
  notes text,
  created_at timestamptz not null default now()
);
```

`events.tickets_sold` and `events.commission_usd` become derived: a trigger (or a view `v_event_sales`) sets them from the latest `sales_reports` row per event. Nobody types them directly anymore.

`total_views` and `total_engagements`: v1 leaves them null and hides them. If RobinReach analytics prove usable in Phase 3, fill them from there with `source='robinreach'`; otherwise drop the columns in a later migration.

`draft_lineage`: add `go_code text references go_links(code)` so every post that carries a link ties to its clicks.

### 3.3 Event changes

```sql
alter table events add column starts_at timestamptz;     -- doors / start, local time stored as timestamptz
alter table events add column ends_at timestamptz;       -- afters often end next morning
alter table events add column slug text unique;          -- for /e/:slug
alter table events add column show_on_hub boolean not null default false;
alter table events add column crew_going boolean not null default false;  -- "the crew is going to this one"
alter table events add column source_kind text not null default 'john'
  check (source_kind in ('john', 'flyer', 'promoter_page', 'edmtrain', 'ticketmaster', 'nineteen_hz', 'radiate'));
alter table events add column source_url text;           -- where John found it (promoter page etc.)
```

Backfill `starts_at` from `event_date` at 20:00 America/New_York. Anything that used `event_date < today` for "over" (the T+1 recycler, milestones) uses `coalesce(ends_at, starts_at + interval '8 hours') + interval '1 day' < now()` instead.

### 3.4 Radiate (minimized; built only in Phase 6)

```sql
alter table radiate_feed drop column sender_name;
create table radiate_signals (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  digest_date date not null,
  signal_type text not null check (signal_type in ('afters', 'ticket_demand', 'meetup')),
  summary text not null,                -- no names, no quotes of individuals
  mention_count int not null default 1,
  event_id uuid references events(id) on delete set null,
  created_at timestamptz not null default now()
);
```

The digest job writes `radiate_signals`, then deletes the `radiate_feed` rows it read. No raw message survives more than 48 hours.

### 3.5 Voice memory

```sql
alter table voice_memory alter column embedding drop not null;
drop index if exists idx_voice_memory_hnsw;
alter table voice_memory add column merged_into uuid references voice_memory(id);
```

Keep `match_voice_memory()` in place but unused; drop it in a later cleanup. `knowledge_chunks` keeps its embeddings and HNSW index (author track needs retrieval).

### 3.6 Ops

```sql
create table job_runs (
  id bigint generated always as identity primary key,
  job text not null,                    -- 'nightly' | 'weekly_roundup' | 'purge' | ...
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running', 'ok', 'error')),
  counts jsonb not null default '{}'::jsonb,
  error_text text
);

create table webhook_inbox (               -- every webhook lands here first
  id bigint generated always as identity primary key,
  provider text not null,                -- 'robinreach' | 'telegram' | 'resend'
  external_id text,                      -- provider event id if any
  received_at timestamptz not null default now(),
  payload jsonb not null,
  processed_at timestamptz,
  attempts int not null default 0,
  last_error text,
  unique (provider, external_id)
);
```

All service-role only; no anon or authenticated access.

### 3.7 Public views (replace / add)

All SELECT-only to `anon, authenticated`, same revoke-then-grant pattern as Phase 1.

- `v_public_hub_events`: upcoming events with `show_on_hub`, fields needed for cards and `/e/:slug`, plus `going_count` and `meetup` (title, meet_at, public_location_hint). Never fan names.
- `v_public_fl_portfolio_events`: as Phase 1, but drop `total_views`/`total_engagements`, add `reported_tickets`, `report_source` (latest `sales_reports.source`), and `click_count`.
- `v_public_fl_portfolio_stats`: returns **zero rows** unless the number of completed campaigns with at least one `sales_reports` row is `>= brands.public_stats_min_campaigns`. Columns renamed: `reported_tickets`, `campaigns_with_reports`, `regions`, `partner_orgs`, `tracked_clicks`.
- `v_public_crew_stats`: confirmed fan count total and by region; returns zero rows until total `>= brands.public_crew_min_size`.
- `v_public_brand_links`: unchanged.

### 3.8 RLS for new tables

- `fans`, `rsvps`, `link_clicks`, `sales_reports`, `crew_meetups`, `go_links`, `radiate_signals`: members read, `owner`/`editor` write (Phase 1 pattern).
- Anonymous writes happen only through the `public-api` Edge Function with the service role. No anon INSERT policy on any table.
- `job_runs`, `webhook_inbox`: service role only.

---

## 4. Brand setup (Phase 0, John's part)

John has no brand accounts yet. These come before the MVP build can go live; the build can start in parallel.

1. **Handle and Instagram account.** Pick a short, memorable handle that can double as a promo code (promoters often issue codes; asking for the code to match the handle keeps everything consistent). Create the Instagram as a professional (creator) account. Facebook Page optional; Comment-to-DM on Instagram requires the account to be connected to RobinReach.
2. **Connect the new account to RobinReach** under the `fl-raves` brand.
3. **Telegram bot**: create via BotFather; token goes into Supabase secrets.
4. **Supabase project** for production; apply 001 and 002; disable public sign-ups.
5. **Domain (decision, costs money):** a domain matching the handle gives clean `/go` links, a site URL for the bio, and a sending domain for crew email. Resend needs a verified domain to email people other than the account owner. Without a domain, v1 still works but crew email waits.
6. **Gemini API billing** turned on before any unpublished manuscript text is sent (author track) and preferred for fl-raves too.
7. **Group chat**: one crew chat (Discord server, WhatsApp/GroupMe community, or IG broadcast channel; John's pick) and its invite link in `brands.crew_chat_url`.
8. **Postal address** for email footers (CAN-SPAM requires a valid physical postal address; a PO box or mailbox service works).

Handle ideas, account launch plan and content from John's existing show photos/videos are separate tasks, not part of this build.

---

## 4A. Texting the crew (SMS on John's Twilio account)

One-to-many texts by interest ("never miss a show or a cool afters"), not a group chat. Fans can reply; replies go to John's daily digest and he can answer one-to-one.

### 4A.1 Compliance requirements (checked Nov 30 to Dec 1, 2026; not legal advice)

| Rule | What it requires | How v3 meets it |
| --- | --- | --- |
| **Carrier A2P 10DLC registration (via Twilio)** | Texts from a normal 10-digit number to US phones must come from a registered brand and an approved campaign. Unregistered traffic gets extra carrier fees and filtering, and only approved campaigns may send. Campaign vetting is manual, up to 5 business days for standard use cases (contact support after 10). | Phase 2a gets the public opt-in page, privacy and terms live first, then John registers. Copy for the registration is in `sms-launch/twilio-registration-pack.md`. |
| **Brand type** | Sole Proprietor: for people without an EIN; one campaign, one number, about 3,000 segments/day across US carriers (1,000/day to T-Mobile). Low-Volume Standard / Standard: need an EIN; Low-Volume allows up to 5 campaigns, about 6,000/day. Twilio's docs list a $4.50 one-time brand fee, $41.50 Standard vetting, $15 campaign vetting; an older Twilio page lists monthly campaign fees of $2 (Sole Prop), $1.50 (Low Volume Mixed), $10 (Standard). Confirm in the Twilio console. | Sole Proprietor is enough for launch volume if John has no EIN. If he forms an LLC later, re-register as Low-Volume Standard. |
| **Toll-free alternative** | Toll-free verification requires a 9-digit EIN and a live website with Terms and Privacy; from Sept 15, 2026 separate Privacy and Terms URLs are mandatory. | Only an option if John has an EIN. |
| **TCPA consent (federal)** | Marketing texts need prior express written consent. | Unticked, separate consent checkbox with full disclosure; double opt-in by replying YES; full consent record stored (§4A.3). |
| **TCPA opt-out (federal, in effect Nov 25, 2026)** | Honor opt-outs within 10 business days at most. Any of these words is an opt-out: STOP, QUIT, END, REVOKE, OPT-OUT, CANCEL, UNSUBSCRIBE. One confirmation text is allowed if it only confirms and has no marketing. | Webhook treats all seven (plus STOPALL, OPT OUT, OPTOUT) as opt-out instantly; send path re-checks status on every send; one confirmation text. |
| **Florida Telephone Solicitation Act, s. 501.059** | Prior express written consent = signed written agreement naming the number, disclosing automated texts, and stating consent is not a condition of purchase; ticking a box or replying affirmatively counts as signing. A STOP reply must be honored within 15 days (one confirmation text allowed). Damages: actual or $500 per violation, up to triple if willful, plus attorney fees. | Disclosure includes "consent is not a condition of purchase"; STOP honored immediately. |
| **Send hours** | Federal telephone-solicitation rules allow 8 a.m. to 9 p.m. recipient local time. Florida's Telemarketing Act (s. 501.616) uses 8 a.m. to 8 p.m. and limits attempts on the same subject to 3 per 24 hours; I did not re-read that section today, so the design stays inside it regardless. | Hard send window **10:00 to 19:30 recipient local time** (Panhandle region = America/Chicago, rest = America/New_York); max 1 marketing text per subscriber per day; max 8 per month (matches the frequency disclosure). |
| **Content** | Carrier vetting rejects prohibited content (vendor list names alcohol, gambling, loans, crypto among common rejection reasons). | Texts are about shows, lineups, tickets, meetups. No drug or alcohol references; 18+ confirmation at signup. |

Tradeoff to accept: an afters announced at 11 p.m. **can't** be texted that night. Late-night drops go to the Instagram group chat or broadcast channel; texts go out by 19:30.

Given $500-per-text statutory damages in Florida, a one-hour review of the consent wording by a TCPA lawyer before the first marketing send is cheap insurance. That's John's call.

### 4A.2 Interests (what people subscribe to)

- **Regions:** Orlando / Central FL, Tampa Bay, South FL, North FL / Jacksonville, Panhandle.
- **Show types:** festivals, club shows, afters, crew meetups.
- **Sounds (optional):** bass/dubstep, house/techno, trance, drum & bass, melodic.

A campaign targets a set of tags (e.g. "Tampa Bay + afters"); a subscriber gets it if they match at least one region tag and one show-type tag.

### 4A.3 Data model (add to `002_group_first.sql`)

```sql
create type sms_status as enum ('pending', 'active', 'opted_out', 'blocked');

create table sms_subscribers (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  fan_id uuid references fans(id) on delete set null,
  phone_e164 text not null check (phone_e164 ~ '^\+1[2-9][0-9]{9}$'),
  first_name text,
  regions fl_region[] not null default '{}',
  show_types text[] not null default '{}',
  sounds text[] not null default '{}',
  is_18_plus boolean not null check (is_18_plus),
  status sms_status not null default 'pending',
  source text,                                -- 'web_form' | 'keyword' | 'qr' | 'event_page'
  source_go_code text,
  confirmed_at timestamptz,
  opted_out_at timestamptz,
  opt_out_keyword text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, phone_e164)
);

create table sms_consent_events (               -- append-only legal record; never updated or deleted by app code
  id bigint generated always as identity primary key,
  subscriber_id uuid not null references sms_subscribers(id) on delete restrict,
  event text not null check (event in ('web_optin', 'confirm_yes', 'keyword_optin', 'opt_out', 'opt_back_in', 'help')),
  consent_version text,                       -- e.g. 'sms-consent-2026-12-01'
  consent_text text,                          -- exact disclosure shown
  page_url text,
  ip inet,                                    -- kept only here, as proof of consent
  user_agent text,
  twilio_message_sid text,
  keyword text,
  occurred_at timestamptz not null default now()
);

create table sms_campaigns (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  title text not null,
  body text not null check (char_length(body) <= 320),
  target_regions fl_region[] not null default '{}',
  target_show_types text[] not null default '{}',
  target_sounds text[] not null default '{}',
  event_id uuid references events(id) on delete set null,
  go_code text references go_links(code),
  status text not null default 'draft' check (status in ('draft', 'approved', 'sending', 'sent', 'cancelled')),
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  send_after timestamptz,
  audience_count int,
  created_at timestamptz not null default now()
);

create table sms_messages (
  id bigint generated always as identity primary key,
  brand_id uuid not null references brands(id) on delete cascade,
  subscriber_id uuid references sms_subscribers(id) on delete set null,
  campaign_id uuid references sms_campaigns(id) on delete set null,
  direction text not null check (direction in ('in', 'out')),
  kind text not null check (kind in ('marketing', 'confirmation', 'help', 'opt_out_confirm', 'reply', 'inbound')),
  body text not null,
  twilio_sid text unique,
  status text,                                -- Twilio delivery status
  error_code text,
  digested boolean not null default false,
  urgent boolean not null default false,      -- inbound: forwarded to John right away (§4A.8)
  handled_at timestamptz,                     -- inbound: John replied or marked done
  reply_to_id bigint references sms_messages(id),  -- out 'reply': the inbound it answers
  sent_via text check (sent_via in ('admin', 'telegram', 'sms_relay', 'job')),
  scheduled_for timestamptz,                  -- out 'reply' held for the send window
  created_at timestamptz not null default now()
);
create index on sms_messages (brand_id, direction, digested, created_at);
create index on sms_messages (subscriber_id, created_at desc);

-- brands gains (owner-only settings, never in a public view):
--   owner_phones text[]            E.164 numbers that get urgent forwards and may relay replies
--   forward_urgent boolean default true
--   reply_signature text           e.g. 'John @ Every Drop', prefixed to every one-to-one reply
```

Retention: keep `sms_consent_events` for at least 5 years after a subscriber opts out (TCPA claims can be brought years later). Delete inbound message bodies 90 days after they're digested. RLS: members read; writes through Edge Functions only (service role).

### 4A.4 Flows

1. **Web opt-in** at `/text` (also linked from `/`, `/e/:slug`, QR codes): phone, first name (optional), interest checkboxes, 18+ checkbox, and a separate **unticked** consent checkbox with the full disclosure (§4A.5) and links to `/terms` and `/privacy`. Submitting creates a `pending` subscriber and a `web_optin` consent event, then sends the confirmation text.
2. **Double opt-in:** "Every Drop: Reply YES to confirm texts about FL shows & afters. Up to 8 msgs/mo. Msg & data rates may apply. Reply HELP for help, STOP to opt out." Reply YES (or START, Y, JOIN) → `active`, `confirm_yes` event, welcome text with the crew chat hook. No reply within 7 days → pending row deleted (consent event kept).
3. **Keyword opt-in (later):** texting JOIN to the number starts the same confirm flow; shown on flyers/QR.
4. **Opt-out:** STOP, STOPALL, QUIT, END, REVOKE, OPT-OUT, OPT OUT, OPTOUT, CANCEL, UNSUBSCRIBE (case-insensitive, whole message) → `opted_out` immediately, `opt_out` event, one confirmation with no marketing. Twilio Advanced Opt-Out should be enabled on the Messaging Service with the same keywords so Twilio also blocks sends; our send path checks status regardless.
5. **HELP / INFO:** "Every Drop texts: FL shows & afters. Support: {contact}. Up to 8 msgs/mo. Msg & data rates may apply. Reply STOP to opt out."
6. **Campaigns:** John (or `/sms-draft` in Claude Code) drafts in `/admin`; the page shows the exact text, segment count and audience size; John taps Approve; the `jobs` function sends inside the window, throttled to the registered rate, skipping anyone not `active`, anyone already texted today, and anyone at the monthly cap. Each send links through `/go` for click counts.
7. **Replies:** anything that isn't a keyword is stored as `inbound` and listed in John's **daily digest at 10:00** in Telegram (name or last 4 digits, interests, message, linked event if obvious). Urgent ones are also forwarded to him right away, and he can text people back one-to-one from the same Twilio number. See §4A.8.

### 4A.5 Consent disclosure (version `sms-consent-2026-12-01`)

> ☐ Yes, text me about Florida shows, festivals, afters and crew meetups from Every Drop. I agree to receive recurring automated marketing texts at the number above. Consent is not a condition of any purchase. Msg frequency varies, up to 8 msgs/month. Msg & data rates may apply. Reply HELP for help, STOP to opt out. See Terms and Privacy.

The brand is **Every Drop** (handle @everydroplive on Instagram and TikTok, domain everydroplive.com, set Dec 1, 2026; "FL Raves" and the cassette/tape theme are retired). The name lives in one place, `sms-launch/site.config.json` → `BRAND_NAME`, and `node build.mjs` fills it into every page and the consent text. Scope is broader than EDM: anything with a beat and a crowd (EDM, rock festivals like Rockville, hip-hop). Publicly the operator is John Carraway (his stage name); his legal name appears only where the law or Twilio requires it. Bump the consent version whenever the consent wording changes.

### 4A.6 Instagram hook

```sql
create table crew_chats (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  platform text not null check (platform in ('instagram_group', 'instagram_broadcast', 'discord', 'whatsapp', 'other')),
  name text not null,
  region fl_region,                     -- null = statewide
  invite_url text,
  is_public boolean not null default false,  -- shown on site vs only in welcome texts
  sort int not null default 0
);
```

The welcome text, `/confirm` page and event pages read from `crew_chats`. The Instagram task fills it.

### 4A.7 Functions and pages

- `public-api` gains `sms_optin` (rate-limited per phone and per IP hash; validates US mobile format).
- New Edge Function **`twilio-webhook`**: verifies `X-Twilio-Signature`, writes to `webhook_inbox`, handles keywords, inbound replies and delivery status callbacks.
- `jobs` gains `sms_send` (campaign sender) and `sms_digest` (10:00 daily).
- `telegram` gains `/inbox`, `/reply` and swipe-reply on forwarded texts; `twilio-webhook` also does the urgent forward and the `#ref` relay from `owner_phones` (§4A.8).
- Pages: `/text` (opt-in), `/terms`, `/privacy`, `/contact`. Static templates ready now in `/mnt/project-files/sms-launch/src/`; fill `site.config.json` and run `node build.mjs` to produce `dist/`. Do not publish until the brand name is picked.
- Secrets: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` (or an API key pair), `TWILIO_MESSAGING_SERVICE_SID`.

### 4A.8 Two-way texting: replies in, John's personal replies out

John's ask (Dec 1): subscribers text the Twilio number, it rolls up into his digest, and he can text them back personally. Everything goes through the one Twilio number, so each subscriber sees a single thread and John's own number stays private.

**Inbound.**
- Every non-keyword text is stored (`direction='in'`, `kind='inbound'`) and goes in the 10:00 digest, grouped by person, each with a one-tap reply.
- **Urgent forward:** an inbound is marked `urgent` and forwarded at once (Telegram message, plus an SMS from the Twilio number to each `owner_phones` number if he wants it on his texts) when any of these hold: it arrives within 3 hours of a text we sent that person; it's the day of an event they RSVP'd to; or it reads as time-sensitive (an LLM or keyword check for "tonight", "now", "where", "ride", "lost", "help me", a question about a show today). Forwards carry the person's first name or last 4 digits, the message and a short ref like `#41`. A forward never goes back to the subscriber.
- A real emergency text ("I need help", someone hurt) still only forwards to John; the welcome text and `/terms` say the line isn't monitored for emergencies and to call 911.

**John's replies, three ways in (all send from the Twilio number as `kind='reply'`, prefixed with `reply_signature`):**
1. **Telegram:** swipe-reply to the forwarded or digest message and type. The bot maps the Telegram message to the inbound and sends. `/reply 41 <text>` also works. Already in Phase 2a.
2. **Dashboard inbox** `/admin/inbox`: one thread per subscriber (their texts, campaigns they got, his replies), a compose box that shows whether a send is allowed right now and why not, and "mark done".
3. **Text relay:** John texts the Twilio number from an `owner_phones` number as `#41 your message`. The webhook relays it to subscriber 41 and confirms back ("Sent to Maya ...4321" or the reason it didn't send). Without a valid `#ref` it replies with how to use it and sends nothing. Limits because caller ID can be spoofed and a typo hits the wrong person: only to someone who texted in within the last 7 days, max 10 relays an hour, and every relayed send is echoed to Telegram.

**Rules a personal reply still follows (checked in one `canSendReply()` used by all three):**
- Never to anyone `opted_out` or not `active`; Twilio Advanced Opt-Out blocks it too.
- Only inside **8:00 to 20:00 the subscriber's local time** (federal 8am to 9pm, Florida's 8am to 8pm). Outside it, the reply is held (`scheduled_for` = next 8:00) and John is told it's queued. Late-night questions about afters are what the Instagram crew chat is for; the welcome text says so.
- At most 3 replies per person per 24 hours unless they've texted again since, matching Florida's 3-attempts rule.
- A reply answers what they asked. Adding a ticket link or promo code for something they didn't ask about makes it a marketing text: it then counts toward the 1 a day and 8 a month caps and needs `/go` tracking. The compose box warns when a reply contains a link they didn't ask about.
- Replies don't count toward the marketing caps; they're logged with `reply_to_id` so each is tied to the person's own message.
- Whether an answer to a question they just texted is a "solicitation" under Florida's law is a question for the lawyer review; until then the design stays inside the window.

**Build order:** Telegram swipe-reply first (it's already in Phase 2a and is where the forwards land), then the dashboard inbox in Phase 2, then the text relay last, because it is the only one that can be spoofed or misdirected.

---

## 5. How the crew grows (the loops the system supports)

1. **Find:** John posts recaps and "who's going" posts; every post carries one `/go` or `/e/:slug` link. QR codes on kandi cards or stickers point to `/join?src=qr-<event>`.
2. **Join:** link hub and event pages offer "Join the crew" (email, first name, regions, genres, 18+ confirmation, optional IG handle). Double opt-in via a confirm email. After confirming: the crew chat invite.
3. **Show up:** event page RSVP ("going", "want to meet up", ride needed/offered). Before each show, John gets a Telegram summary (going count, meetup interest, rides by region) and posts the meetup in the chat.
4. **Come back:** T+1 recap milestone asks John for 3 clips and 1 photo, drafts the recap post and a thank-you note to that event's RSVPs (draft, John approves).
5. **Prove it:** clicks counted per link; organizer reports logged with evidence; the media kit shows crew size by region and reported tickets once the gates open.

Safety framing (all copy): meet in public, buddy system, PLUR, hydrate, never glamorize drugs (as in `CLAUDE.md`). Exact meet spots go in the group chat, not on the public site.

---

## 6. Web app (Phase 2 for public pages, Phase 3 for `/kit`)

Router: `BrowserRouter` with Vite `base` set for Pages, plus `404.html` that loads the SPA (the standard GitHub Pages SPA fallback). Prerender `/`, `/kit` and each `/e/:slug` at build time so link previews get their own title, description and `og:image` (a small script in `deploy-pages.yml` that queries `v_public_hub_events` and writes static HTML stubs with meta tags). If a custom domain is added, set `CNAME`.

Pages:

- **`/` Link hub (front door).** Logo, one-line tagline, "Join the crew" button, next 3 to 6 hub events as cards (each linking to `/e/:slug`), crew chat button (shown only to confirmed fans via the confirm page, not publicly), socials row. Fast on bad venue signal: under 200 KB of images on first load.
- **`/e/:slug` Event page.** Lineup, venue, city, date and time, ticket button (a `/go` link), promo code with copy button if John has one, going count, meetup block, RSVP form (asks for email if not known; creates a pending fan).
- **`/go/:code`.** Calls `public-api` `go` action, which logs the click and returns the target URL; page then does `location.replace(target)`. Unknown or inactive code goes to `/`. Target URLs must be `https:`.
- **`/text`, `/terms`, `/privacy`, `/contact`.** SMS opt-in and the legal pages carriers check (§4A). These ship first, as static HTML.
- **`/join`, `/confirm`, `/unsubscribe`.** Email path (optional, later). Unsubscribe is one click from the email, no login.
- **`/kit` Media kit.** For promoters: who John is, regions covered, crew size by region (from `v_public_crew_stats`, hidden until gate), reported tickets with sources (from the stats view, hidden until gate), past campaigns, recaps, "Work with me" contact. Before the gates open it leads with upcoming shows John is pushing, tracked clicks and the crew pitch. Printable.
- **`/admin` (auth).** Mobile ops: events (add/edit, hub toggle, crew going), RSVPs and meetups per event, `go` link builder (pick event + channel, get code and QR), sales report entry with evidence upload, fans list (search, notes, export CSV), job health (last `job_runs`).
- **`/settings`, `/author` (auth):** author track, Phase 5. `/settings` alert configuration is reduced to Telegram chat ID and quiet hours for v1.

Assets (from `web/public/assets/`, see `ASSET_MANIFEST.md`):

- Convert JPEGs to AVIF/WebP with JPEG fallback and `srcset` (e.g. 640, 1024, 1600 wide). Hero `fetchpriority="high"`, others `loading="lazy"`.
- Make a dedicated `og-default.jpg` at 1200 × 630 with the logo and tagline; per-event OG images use the event flyer when available.
- Uploads 11008 and 11009 are the same image, so `fl-regions-banner.jpg` and `og-background.jpg` are currently identical. Ask John for the intended second image; until then the regions banner keeps the topo graphic.
- Brand tokens from the manifest stay: obsidian `#07090F`, card `#0F1420`, cyan `#00F0FF`, magenta `#FF1E8E`, acid green `#39FF14`.

---

## 7. Edge Functions v1

All functions write incoming webhook payloads to `webhook_inbox` before processing, and record failures there.

1. **`public-api`** (`verify_jwt = false`). Actions: `join`, `confirm`, `unsubscribe`, `rsvp`, `go`. Defences: honeypot field, per-IP-hash rate limit (stored in a small table or KV with TTL), email format check, `is_18_plus` required, CORS limited to the site origin. Sends confirm email via Resend. Returns no information about whether an email already exists.
2. **`telegram`** (`X-Telegram-Bot-Api-Secret-Token` check; only John's chat ID is accepted).
   - Photo or text forwarded: Gemini OCR into a draft `events` row (`source_kind='flyer'`), reply with extracted fields and buttons `[Save]` `[Save + show on hub]` `[Discard]`.
   - `/report` with a screenshot: OCR into a draft `sales_reports` row for a chosen event; John confirms.
   - `/status`: next shows, RSVP counts, pending drafts, last job runs.
   - `/roundup`: triggers weekly roundup draft now.
   - `/recap <event>`: prompts for clips; files go to Storage; drafts recap.
   - Alerts sent here: drafts ready, post failed, pre-show crew summary, nightly heartbeat, errors.
3. **`ai-engine`**: Gemini calls (OCR, drafting, voice learner, calibration, roundup copy). Model IDs from `gemini_models`.
4. **`robinreach-webhook`** (HMAC as Phase 1 verified: `X-RobinReach-Signature: t=…,v1=…`, 5-minute window). Registered on the master-key endpoint (there is no `all_brands` flag). Records `post.published` final captions into `draft_lineage`, post status, `post.failed`, and inbox events. Voice learning runs from here once Phase 3 turns it on.
5. **`jobs`** (service role only; called by Supabase Cron via `pg_net`). Jobs: `nightly` (milestones, T+1 handling, purge, gates), `weekly_roundup`, `pre_show` (day-before crew summary), `heartbeat`. Each writes a `job_runs` row.

6. **`twilio-webhook`** (Twilio signature check): SMS keywords, inbound replies, delivery status. See §4A.7.

Deferred to later phases: `sync-robinreach` as a separate function (folded into `jobs` + `publisher.ts`), `chatops` for Discord/Slack/ntfy, `alert-dispatcher`, `radiate-ingest`.

---

## 8. Event intake and data sources

Primary sources (v1, no terms risk):

1. **Flyers** forwarded to the Telegram bot or added in `/admin` (Gemini OCR).
2. **Promoter pages and announcements** that John reads and adds (with `source_url`). Claude Code can help John by reading those pages on request and drafting `events` rows for his approval.
3. **John's own plans** (shows he's going to).

External APIs (Phase 6, only after the checks below):

- **EDMTrain:** terms (read Nov 30) require a company/entity key granted at their discretion; every displayed event must carry EDMTrain's own event link unmodified; cached data at most 24 hours old; past events must not be stored; and they bar use in "an event discovery service that combines our events with other event sources". So: no storage in `events`, no merging. If used at all, call live inside `/weekly-roundup` research only, after asking EDMTrain in writing whether a promoter's roundup is allowed.
- **Ticketmaster Discovery:** 5,000 calls/day and 5/second; caching only for "reasonable periods"; terms bar deriving revenue from the API except listed exceptions (not visible on the page read). Read the full terms and branding guide before use. Low priority.
- **19hz.info:** no terms or scraping policy found. Ask the site owner before any scraping. Low priority.
- **Radiate:** minimized bridge only (§3.4); never call Radiate directly.

`events.dedup_key` stays; compute it from normalized title + venue + date.

---

## 9. Voice learning v3 (Phase 3)

- **Prompt assembly:** base `voice_system_prompt` + all active `voice_memory` rules for the brand (ordered by reinforcement, then recency) + the 5 most recent before/after pairs + any `knowledge_chunks` retrieved for the topic. No vector search over voice rules.
- **Cold start:** calibration from 15 to 20 samples: John's own past captions or messages he pastes in, plus drafts he rewrites. Each produces rules directly.
- **Learning from edits:** on `post.published`, compute `diff_ratio`. If `>= 0.12`, first strip factual tokens (dates, times, prices, promo codes, URLs, @handles, artist and venue names from the event row) from both versions and recompute. Learn only if the remaining diff is still `>= 0.12`.
- **Rule upkeep:** a weekly pass asks Gemini to merge near-duplicate rules (sets `merged_into`) and to flag contradictions for John in Telegram. `reinforcement_count` increments on merge.
- **RobinReach style sync:** rules with `reinforcement_count >= 2` can be pushed to `style_save_feedback` by `/batch-draft`, as in v2.
- Revisit vector retrieval only if active rules exceed about 300.

---

## 10. Publishing (`_shared/publisher.ts`)

```ts
interface Publisher {
  createDraft(input: DraftInput): Promise<{ postId: string }>;
  getPost(postId: string): Promise<PostState>;
  listAutomations(): Promise<Automation[]>;        // may be unsupported -> throws NotSupported
  createAutomation(input: AutomationInput): Promise<{ id: string }>;
  pauseAutomation(id: string): Promise<void>;
  resumeAutomation(id: string): Promise<void>;
}
```

Implementations: `RobinReachPublisher` (REST; `POST /posts/validate` then `POST /posts`; draft status to verify in Phase 2, falling back to the MCP `posts_create` path from Claude Code) and `ManualCopyPublisher` (marks `draft_lineage.channel_mode='manual_copy'` and sends the caption to Telegram with a copy-ready message).

Comment-to-DM slots: RobinReach's founder says Tier 2 includes 10 automations pooled across the account (another founder answer says 5 for "Bloom"; confirm in the account). Split: `fl-raves` `autodm_slot_quota = 4`, `author-brand` 6. The T+1 recycler **pauses** expired event automations (delete isn't documented). Confirm with RobinReach whether a paused automation frees a slot; if not, reuse a paused automation for the next event by updating its keyword and message instead of creating a new one (verify that update is supported).

---

## 11. Claude Code operator layer (updates)

| Command | v3 behaviour | Phase |
| --- | --- | --- |
| `/batch-draft` | Rules-in-prompt voice; every post with a link gets a `go_links` code (channel set); records lineage + `go_code`. | 2 (without learning), 3 (with) |
| `/weekly-roundup` | Builds from John's own `events` (hub and crew-going first), by region. Outputs a RobinReach draft, a manual-copy group-chat version and a crew email draft. Email sends only after John approves. | 2 |
| `/recap` (new) | After a show: takes John's clips/notes, drafts recap post + thank-you to that event's RSVPs (draft). | 2 |
| `/add-events` (new) | John names promoter pages or announcements; Claude reads them and drafts `events` rows for approval, with `source_url`. | 2 |
| `/setup-autodm` | Checks quota for the brand, uses `publisher.ts`. | 4 |
| `/triage-dms` | As v2, through `publisher.ts`; Telegram reply path. | 4 |
| `/radiate-digest` | Reads `radiate_signals` only. | 6 |

`CLAUDE.md` rules stay. Add: "Never send to the crew list without John's approval of the exact email", and "Never show one fan's details to another fan."

`docs/LIVE_ARTIFACT_PROMPT.md` (Mission Control) is deferred to Phase 6.

---

## 12. Ops

- **Scheduling:** Supabase Cron (`pg_cron` + `pg_net`) calls `jobs` with the service key from Vault. Nightly 03:00 America/New_York; pre-show 12:00 the day before each event; weekly roundup Thursday 10:00; heartbeat after nightly. No GitHub Actions cron (in a public repo, scheduled workflows switch off after 60 days without repo activity; Pages on a free personal account needs a public repo).
- **Heartbeat:** one Telegram line after each nightly run: "Nightly ran: 4 events updated, 2 drafts, 0 errors." Missing heartbeat by 09:00 = something broke (the `jobs` function also checks the last run at heartbeat time and says so).
- **Webhook safety:** store first, process second, retry up to 5 times with backoff from the nightly job; failures beyond that alert in Telegram.
- **Backups:** Supabase Free has no automatic backups and keeps logs for 1 day. Weekly `pg_dump` from a GitHub Actions workflow triggered manually or by `repository_dispatch` from `jobs`, encrypted with `age` to John's public key, stored as a private artifact or in a private bucket. The dump holds fan emails, so it is never committed and never stored unencrypted.
- **Free-tier pause:** projects pause after 7 days of low activity; the cron jobs and site traffic keep it active, and the heartbeat makes a pause visible.
- **Secrets:** Telegram token, RobinReach key and webhook secret, Gemini key, Resend key, signing secret, daily click salt in Edge Function secrets. Discord/Slack webhook URLs (if ever used) move out of `brand_alert_settings` into secrets.
- **Auth:** disable public sign-ups; John and the author are invited users.

---

## 13. Author brand track (Phase 5, may run in parallel)

Unchanged from v2 §1A and §8.4 except:

- **Precondition:** Gemini API billing active before any manuscript text, chapters or blurbs are sent. On the free tier Google may use inputs to improve products and human reviewers may read them (archived Gemini API terms; recheck current terms).
- Uses `knowledge_chunks` vector retrieval as designed.
- Voice learning follows §9.
- Comment-to-DM quota 6 (§10).
- Alerts via Telegram or email to the author; their choice in `/settings`.

---

## 14. Phases and acceptance criteria

Phase 1 is done. Numbering continues from there.

### Phase 2a: SMS fast track (start now; carrier review is the long pole)

Twilio won't approve the campaign without a live public opt-in page, Terms and Privacy, so these go first.

1. **John decides (blocking):** brand name/handle (options coming from the Instagram task; support email is johncarrawaymusic@gmail.com), whether he has an EIN (Sole Proprietor vs Low-Volume Standard), and the repo's Pages visibility (public repo, per the review).
2. **Build:** static `/text`, `/terms`, `/privacy`, `/contact` pages built from `/mnt/project-files/sms-launch/` (`node build.mjs` → `dist/`) into `web/public/` (plain HTML so they ship before the React app), deploy Pages. The `/text` form posts to `public-api` `sms_optin`.
3. **Build:** migration with `sms_*`, `crew_chats`, `webhook_inbox`, `job_runs` tables; `public-api` (`sms_optin` only); `twilio-webhook` (keywords, inbound, status). Twilio Messaging Service with Advanced Opt-Out keywords; number attached.
4. **John registers** brand + campaign in Twilio using `sms-launch/twilio-registration-pack.md`. While in review, test with his own number only.
5. **After approval:** `jobs` `sms_send` + `sms_digest`, urgent forwards, Telegram `/inbox` `/reply` and swipe-reply, `/admin` campaign approve screen. The `/admin/inbox` thread view follows in Phase 2; the `#ref` text relay comes last (§4A.8).

Done when: a stranger can opt in on `/text`, gets the confirm text, replies YES and becomes active; STOP (and each of the other opt-out words) flips them to opted out within a second and sends one confirmation; HELP returns the help text; a campaign can't send outside 10:00 to 19:30 local or twice in a day to the same person; replies appear in the 10:00 Telegram digest; an urgent reply reaches John within a minute; John's swipe-reply arrives on the subscriber's phone from the Twilio number, and a reply to an opted-out number or outside 8:00 to 20:00 their time is refused or queued with the reason shown.

### Phase 2: Crew MVP (target about one week)

Build:
- `002_group_first.sql` (§3), applied cleanly on a fresh DB after 001; seed updated (brand settings, slot quota, gates).
- Edge Functions `public-api`, `telegram`, `ai-engine` (OCR + drafting), `robinreach-webhook` (record only, learning off), `jobs` (nightly, pre_show, weekly_roundup, heartbeat).
- `_shared/publisher.ts` with both implementations.
- Web: `/`, `/e/:slug`, `/go/:code`, `/join`, `/confirm`, `/unsubscribe`, `/admin` (events, go links + QR, RSVPs, fans, sales report entry, job health, `/admin/inbox` text threads per §4A.8). Prerender + OG.
- Crew emails through Resend (confirm; weekly roundup as an approved draft) with unsubscribe link and postal address.
- Slash commands `/batch-draft` (no learning), `/weekly-roundup`, `/recap`, `/add-events`.
- `deploy-pages.yml`; delete `nightly-sync.yml` and `alert-tick.yml`.

Done when:
- A stranger can open `/`, join, get the confirm email, confirm, and land on the crew chat invite; unsubscribe works in one click.
- A `/go` code logs a click and redirects in under a second on mobile; no raw IP is stored.
- Forwarding a flyer to the bot creates an event John can save to the hub from Telegram.
- RSVP counts show on the event page and in Telegram's pre-show summary, with no fan names public.
- Nightly heartbeat arrives in Telegram; a forced error shows up in `job_runs` and Telegram.
- RLS tests: anon can read only `v_public_*`; anon cannot insert into any table directly; a non-member user sees nothing.

### Phase 3: Voice and proof

- Voice learning v3 on (§9), calibration flow in `/admin`.
- Sales report OCR from Telegram `/report`; derived `tickets_sold`.
- `/kit` with gated stats and crew size.
- Done when: a published edit that only changes a date or promo code teaches nothing; a real voice edit creates or reinforces a rule; stats views return zero rows below the gates.

### Phase 4: Funnels and inbox

- Comment-to-DM through `publisher.ts` with quota and pause-based T+1 handling; `/setup-autodm`, `/triage-dms`; Telegram DM reply path.
- Done when: quota is enforced per brand and an expired event's automation is paused the day after `ends_at`.

### Phase 5: Author track

- As §13. Precondition: Gemini billing active.

### Phase 6: Later

- External ingest per §8 (after EDMTrain's written answer; TM after full terms read; 19hz with permission). Python `pipeline/` only if needed; otherwise Deno in `jobs`.
- Radiate bridge, minimized (§3.4).
- Extra alert channels (ntfy with auth or reserved topic only; Discord; email digests).
- Mission Control Live Artifact.

---

## 15. Open questions

1. Handle and domain (John; separate task). The handle sets the site name, email sending domain and, ideally, promo codes.
2. Crew chat platform (Discord vs WhatsApp/GroupMe vs IG channel).
3. Does a paused RobinReach Comment-to-DM automation free a slot? Is the limit 10 or 5 on John's plan? Is `status: "draft"` supported on REST `POST /posts`?
4. Which image was meant for `fl-regions-banner.jpg` vs `og-background.jpg`?
5. Postal address for email footers.
6. EDMTrain's written answer, if John wants their data at all.
7. EIN or not (decides Twilio brand type), and the public support email for texts.
8. Whether to have a TCPA lawyer review the consent wording before the first marketing send.

---

## 16. Kickoff prompt for Phase 2

```text
Read DESIGN.md (v3) completely, then PHASE1_REVIEW.md. Phase 1 is built; build Phase 2 only.

Rules:
- 001_initial_schema.sql is authoritative; put all schema changes in 002_group_first.sql following §3, reusing is_brand_member(), can_edit_brand() and set_updated_at(). Public views: revoke all, grant SELECT only.
- Gemini model IDs come from gemini_models rows; embeddings stay 768-dim.
- All publishing goes through _shared/publisher.ts. Drafts only; nothing is published, emailed to the crew or replied to without John's approval.
- Anonymous writes only through the public-api Edge Function. No anon insert policies.
- Schedules in Supabase Cron calling the jobs function. GitHub Actions only deploys Pages.
- No raw IPs, no fan details on public pages, no secrets in the repo or bundle.

Build §14 Phase 2a first (texting compliance pages and webhook), then Phase 2. Never send a marketing text without an approved sms_campaigns row, and enforce the send window and caps in code. Verify every "Done when" item (including RLS tests against a local Postgres with Supabase roles, as Phase 1 did), and summarize what you built and what you couldn't verify before starting Phase 3.
```
