---
description: Draft queued FL Raves posts with Voice RAG and push them to RobinReach as drafts
argument-hint: "[max-drafts, default 10]"
---

Draft the queued `fl-raves` posts and push them to RobinReach as **drafts**. Limit: $ARGUMENTS (default 10 if blank).

1. **Load the brand.** Via the `supabase` MCP, read `brands` where `slug = 'fl-raves'`: `id`, `voice_system_prompt`, `default_hashtags`, `robinreach_brand_id`, `robinreach_push_status`. Read enabled `robinreach_profiles` for that brand. If `robinreach_brand_id` is null or there are no enabled profiles, stop and tell John to run "Sync From RobinReach" first.
2. **Load the queue.** `draft_lineage` rows for that brand with `status = 'needs_claude_draft'`, oldest first, up to the limit. Join any linked `events`, `journey_milestones` or `evergreen_library` row for facts.
3. **Retrieve voice.** For each row, read the top active `voice_memory` rules for the brand (platform match or platform null), highest `reinforcement_count` first, and any relevant `knowledge_chunks` (venue guides, bio). If an embedding RPC is available (`match_voice_memory`, `match_knowledge_chunks`), prefer it. Learned rules beat the base prompt when they conflict; honor every `anti_patterns` phrase.
4. **Draft.** Write one caption per row in John's voice using only facts present in the data. Never invent lineups, set times, prices, promo codes or scarcity. Add hashtags from `default_hashtags` at the end.
5. **Show John the batch** as a numbered list (event, target profiles, caption) and wait for his go-ahead. He may edit or drop items.
6. **Push approved drafts.** For each approved item, validate first (RobinReach validate tool or `POST /api/v1/posts/validate`), then create the post with the brand's `robinreach_push_status` (normally `draft`) on the row's `target_profile_ids` (or all enabled profiles if empty). Never publish immediately.
7. **Record lineage.** Update the row: `original_ai_caption` = the exact caption you pushed, `robinreach_post_id`, `hashtags`, `drafted_by = 'claude'`, `status = 'pushed_to_rr_draft'` (or `scheduled_in_rr`). On failure set `status = 'failed'` and `last_error`.
8. **Sync reinforced rules.** Find `voice_memory` rows for the brand with `reinforcement_count >= 2`, `is_active`, and `synced_to_robinreach = false`. Show them to John; for each he approves, call RobinReach `style_save_feedback` with the rule (and before/after example if present), then set `synced_to_robinreach = true`.
9. **Report**: drafts pushed, failures with reasons, rules synced.
