# social-os — Claude Code guide

Household Social OS v2. Full spec: `DESIGN.md`. Phase 1 review notes: `PHASE1_REVIEW.md`.

Two brands share one Supabase backend, strictly isolated by `brand_id`:

- **`fl-raves`** — John Carraway's Florida EDM promoter brand. Drafted mostly by Claude (`claude_queue`) through the slash commands below.
- **`author-brand`** — The fantasy author studio. Fully autonomous via Gemini (`gemini_auto`); Claude Code normally does not touch it.

## Architecture rules (non-negotiable)

1. **RobinReach-First.** RobinReach owns the calendar, media library, previews and publishing. This repo never builds a post composer or calendar UI. Posts go to RobinReach as **drafts** (`brands.robinreach_push_status`, default `draft`); people edit and publish there.
2. **Voice RAG loop.** Every AI caption is stored in `draft_lineage.original_ai_caption` (immutable once set, enforced by trigger) with its `robinreach_post_id`. The `post.published` webhook diffs it against the final caption and teaches `voice_memory`.
3. **No hardcoded platforms.** Social profiles and Pinterest boards come only from RobinReach sync into `robinreach_profiles`.
4. **No secrets in the browser or in ntfy buttons.** Secret API calls go through Supabase Edge Functions. ntfy HTTP actions carry short-lived HMAC-signed action tokens only.
5. **RLS everywhere.** Members read their brand; `owner`/`editor` write it. Unrouted inbox rows (`brand_id is null`) are service-role only. Public data goes out only through the three `v_public_*` views.
6. **Radiate is never called directly.** Only the Android notification bridge and screenshot/flyer intake feed `radiate_feed` / `events`.

## Models

Gemini model IDs are rows in `gemini_models`, not code constants. Read the enabled rows; never hardcode a model string in new code. Embeddings are 768-dim (`gemini-embedding-001`, `outputDimensionality: 768`) to match `vector(768)`. `gemini-4-hydrogen` is seeded **disabled** until its ID is confirmed.

## MCP servers (`.mcp.json`)

- `supabase` — hosted Supabase MCP for project `${SUPABASE_PROJECT_REF}` (OAuth on first use).
- `robinreach` — `https://robinreach.com/mcp/v1/messages`, Bearer `${ROBINREACH_API_KEY}`. 106 tools; list them before assuming a tool name. Known: `posts_create` (create/schedule/save as draft), `style_save_feedback`.

Put both variables in `.env` (gitignored). Never print or commit the key.

## Working with John's accounts — always

- **Drafts only.** Never publish, schedule, or delete a RobinReach post without John saying so in this session.
- **DM and comment replies go out only after John approves the exact text.** Meta's 24-hour reply window applies.
- **Creating or deleting a Comment-to-DM automation needs John's yes.** Bloom allows 10; show current usage first.
- **Schema changes go through new migration files**, never ad-hoc SQL against the live project. Reading via Supabase MCP is fine; writes are limited to the rows a command describes.
- **Never invent event facts** (lineups, dates, venues, prices, promo codes, "sold out"). If a field is empty, leave it out of the copy.
- **Promoter relationships are John's.** Draft pitches; never send them.
- **Every event John promotes must be in the crew app** (his words, Dec 6). Add a `drops` row if the scrapers lack it, plus a `crew_promoted` row with `crew-<event>` / `crew-<event>-info` go links (see migration 047). Out-of-state shows use region `road_trip`.

## FL Raves voice (summary)

Friend-in-the-crowd, hyped but never desperate, PLUR, statewide (Orlando, Tampa Bay/St. Pete, Miami/South FL, Jacksonville), all EDM genres. Lead with artist, city, date; one CTA; promo codes exactly as stored, in caps; safety-positive, never glamorize drugs. The full base prompt is `brands.voice_system_prompt`; learned rules in `voice_memory` take precedence when they conflict with the base prompt.

## Slash commands

| Command | Does |
| --- | --- |
| `/batch-draft` | Drafts queued fl-raves posts with Voice RAG, pushes them to RobinReach as drafts, syncs reinforced rules to `style_save_feedback`. |
| `/triage-dms` | Lists unhandled DMs/comments, proposes replies with matching promo codes, sends only what John approves. |
| `/setup-autodm` | Sets up a Comment-to-DM funnel for an event or book after checking slot usage. |
| `/weekly-roundup` | Next-10-days FL EDM roundup → RobinReach draft + manual-copy FB Group text. |
| `/radiate-digest` | Summarizes recent Radiate chatter; offers to turn detected afters into events. |

## Repo layout

See `DESIGN.md` §3. Files still holding a one-line `Phase N placeholder` comment are not built yet.
