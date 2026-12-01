# Phase 1 review notes (2026-11-30)

What Phase 1 built, what was checked against public sources, and what still needs a decision before Phase 2.

## Built

- Full directory tree from DESIGN.md §3. Later-phase files hold a one-line `Phase N placeholder` comment. `web/package.json` and `web/vite.config.ts` are created in Phase 4.
- `supabase/migrations/001_initial_schema.sql`, `supabase/seed.sql`. Both applied cleanly to a local Postgres 16 + pgvector with Supabase-style roles; the seed was run twice to confirm it's idempotent. RLS was exercised with three test users (John, the author, a stranger) and the anon role.
- `.mcp.json`, `.env.example`, `.gitignore`, `CLAUDE.md`, five `.claude/commands/*.md`, `docs/LIVE_ARTIFACT_PROMPT.md`.
- Brand assets in `web/public/assets/` plus favicons/touch icons in `web/public/`.

## Image mapping

| File | Source upload | Notes |
| --- | --- | --- |
| `profile-avatar.jpg` | 11006 | Bucket hat under neon arches, 2048×2048 |
| `logo-mark.jpg` | 11007 | Neon cassette mark, 2048×2048 |
| `hero-banner.jpg` | 11012 | Crowd/lasers left, John right, 2752×1536 (~16:9) |
| `partner-portrait.jpg` | 11013 | Collared shirt, 1856×2304 (4:5) |
| `kandi-culture-accent.jpg` | 11011 | Kandi under stage lights, 2400×1792 (4:3) |
| `story-template-bg.jpg` | 11010 | Laser/topo, 1536×2752 (9:16) |
| `fl-regions-banner.jpg` | 11008 | Green-to-magenta topo |
| `og-background.jpg` | 11008 | Same image: uploads 11008 and 11009 are pixel-identical |

Icons generated from the logo: `favicon.ico`, `favicon-16x16.png`, `favicon-32x32.png`, `apple-touch-icon.png` (180), `icon-192.png`, `icon-512.png`.

## Names checked against public sources

| Item | Result |
| --- | --- |
| `gemini-3.5-flash-lite` | Confirmed, stable (ai.google.dev models page, last updated 2026-10-28) |
| `gemini-3.8-flash` | Confirmed, stable |
| `gemini-4-hydrogen` | **Not on the official page**, which lists `gemini-4-argon` as the Gemini 4 model. Only a third-party page claims Hydrogen launched 2026-11-12. Seeded **disabled**. |
| `gemini-embedding-001` | Confirmed. The pages read didn't restate the 768 `outputDimensionality` option; re-check in Phase 2. Google also lists a newer `gemini-embedding-2`. |
| "Never use gemini-2.5-*" | Google does **not** list 2.5 as deprecated; it's limited to existing users and Google recommends 3.5 Flash-Lite or 3.8 Flash for new projects. The rule is fine, the stated reason isn't. |
| `google-genai>=2.33.0` | Latest on PyPI is **3.6.1**. Major version 3 changed defaults (API v1, httpx2 client) and the PyPI page advises pinning `<3.0.0` to avoid surprises. Decide the pin in Phase 3. |
| RobinReach MCP `https://robinreach.com/mcp/v1/messages` | Confirmed; Streamable HTTP; Bearer API key works for non-Claude.ai clients. 106 tools confirmed, `style_save_feedback` exists. |
| RobinReach REST base `/api/v1`, `GET /social_profiles`, `POST /posts/validate`, `POST /posts`, `POST /comment_threads/{id}/reply` | Confirmed. |
| `status: "draft"` on `POST /posts` | Not shown on the REST page (examples use `scheduled`); the MCP `posts_create` tool says it can "save as draft". Verify in Phase 2. |
| `GET /brands`, `GET /social_profiles/{id}/pinterest_boards` | Mentioned on the page but the exact verb/path isn't spelled out. |
| `GET`/`DELETE /comment_automations` | **Not documented.** Only create, pause and resume are shown. The nightly T+1 slot recycler (DESIGN §6) may have to pause instead of delete; unknown whether a paused automation frees a slot. |
| Webhooks | Header `X-RobinReach-Signature: t=…,v1=…`, HMAC-SHA256 over `t.<raw body>`, 5-minute window: matches DESIGN. There are 8 events (adds `post.approved`, `post.rejected`, `review.received`). There's **no `all_brands` flag**; instead, a master-key endpoint on the default brand hears every brand. |
| "Tier 2 (Bloom)" with 10 Comment-to-DM slots | Plan is called Bloom ($24/mo) and does cap Comment-to-DM automations at 10. "Tier 2" isn't RobinReach's wording. |

## Schema changes from DESIGN §4, and why

1. **Model IDs moved to a `gemini_models` table** (FK from `brands.preferred_gemini_model`) instead of an enum, so an unconfirmed or retired ID doesn't need a migration.
2. **Public view write hole fixed.** Supabase's default privileges give `anon` INSERT/UPDATE on new views. `v_public_brand_links` is a simple, auto-updatable view running with owner rights, so with the doc's grants an anonymous visitor could rewrite brand names and bio links. Confirmed locally. Fix: revoke all, grant SELECT only.
3. **Unassigned inbox rows** (`brand_id is null`) were readable and writable by *any* signed-in user, including a stranger who signs up. Now service-role only.
4. **Portfolio stats** summed tickets/views across every fl-raves event, including radar rows, while the counts were filtered. All figures now only count `active_promo` and `completed`.
5. **Write policies split by role.** The doc's `for all ... using (...)` policies do apply USING as the write check too, so cross-brand inserts were already blocked. The real gap was that any member, whatever their role, could delete the whole brand row. Now: members read, `owner`/`editor` write, brand creation/deletion via service role.
6. Smaller: `gen_random_uuid()` instead of uuid-ossp; pgvector in the `extensions` schema; pinned `search_path` on functions; RPCs not executable by anon; `updated_at` triggers; `original_ai_caption` immutable once set; a few CHECK constraints and indexes.

## Still open (not changed)

- `my_promo_code` and `my_tracking_link` are public through `v_public_fl_portfolio_events` by design (1-click promo copy). Fine as long as that's intended.
- `brand_alert_settings.discord_webhook_url` / `slack_webhook_url` are secrets stored in the DB (member-readable only). Consider moving them to Edge Function secrets.
- `events.dedup_key` is unique across all brands, not per brand. Fine while only fl-raves has events.
- Supabase Auth sign-ups should be disabled (or restricted) since this is a two-person household app; SETUP.md (Phase 5) should say so.
- Promoter seed covers Central FL, Tampa Bay and South FL from public directories; no Jacksonville/North FL promoter turned up. III Points and Ultra were listed as events, so their organizing entity needs confirming.
