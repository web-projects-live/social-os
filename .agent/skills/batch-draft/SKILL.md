---
name: batch-draft
description: Draft queued fl-raves posts with Voice RAG and push them to RobinReach as drafts (never publish immediately).
---

# Batch Draft (`fl-raves`)

Draft queued `fl-raves` posts and push them to RobinReach as **drafts** (`post_status: "draft"`). Default limit: **10** if not specified.

> [!IMPORTANT]
> - **Profile scope:** Reading `draft_lineage` / `voice_memory` directly requires `build` profile (`supabase` MCP). In `main`, use `everydrop-agent-api` for upcoming drops / stats and draft from confirmed event data.
> - **Instagram `30385` Lock Check:** IG `30385` was locked Dec 6 for a human check. Do **not** target `30385` unless John confirms it is unlocked; never target dead IG `29470`.

## Workflow
1. **Load the brand (`0cb991f9c6b5a9a5`):**
   - Call RobinReach `account_status` and `account_profiles` (active profiles: FB `29435`, TT `29448`, X `29992`, IG `30385` [verify unlocked], Threads `30651`, YT `30652`, Bluesky `30654`).
   - If in `build` (with `supabase` MCP), read `brands` where `slug = 'fl-raves'` (`id`, `voice_system_prompt`, `default_hashtags`, `robinreach_brand_id`, `robinreach_push_status`) and enabled `robinreach_profiles`.
2. **Load the queue:**
   - Read `draft_lineage` rows for `fl-raves` with `status = 'needs_claude_draft'`, oldest first, up to the limit. Join any linked `events`, `journey_milestones`, or `evergreen_library` row for facts.
3. **Retrieve voice:**
   - Read active `voice_memory` rules (platform match or null, highest `reinforcement_count` first) and relevant `knowledge_chunks` (prefer `match_voice_memory` / `match_knowledge_chunks` RPCs if available).
   - Learned rules beat the base prompt when they conflict; honor every `anti_patterns` phrase.
   - Check `cfm-content-guide.md` before drafting any CFM event.
4. **Draft per platform:**
   - Write one caption per row in John Carraway's voice (`everydrop` lowercase) using **only** facts present in the data. Never invent lineups, set times, prices, promo codes, or scarcity.
   - **No X links** on `29992` (under 280 chars).
   - **Zoolu rule:** Never claim John is attending Zoolu (he is going to Wasteland).
   - Add `/go/` tracking links where applicable and `default_hashtags` at the end.
5. **Show John the batch:**
   - Present a numbered list (event, target profile IDs, exact per-platform caption) and wait for his go-ahead. He may edit or drop items.
6. **Validate and push approved drafts:**
   - For each approved item, call `posts_validate` **first**, fix any errors, then call `posts_create` with `post_status: "draft"` (never publish immediately or schedule without explicit approval).
7. **Record lineage (in `build`):**
   - Update `draft_lineage`: `original_ai_caption` = exact pushed caption, `robinreach_post_id`, `hashtags`, `drafted_by = 'claude'`, `status = 'pushed_to_rr_draft'` (or `failed` with `last_error`).
8. **Sync reinforced rules (in `build` only, since `style_save_feedback` is excluded from `main`):**
   - Find `voice_memory` rows with `reinforcement_count >= 2`, `is_active`, `synced_to_robinreach = false`. Show them to John; for approved ones, call `style_save_feedback` and set `synced_to_robinreach = true`.
9. **Report:** Drafts pushed, failures with reasons, and rules synced.
