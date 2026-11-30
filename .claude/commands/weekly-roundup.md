---
description: Build the statewide FL EDM roundup for the next 10 days as a RobinReach draft plus FB Group copy
argument-hint: "[regions, default central_fl,tampa_bay,south_fl]"
---

Build this week's FL Raves roundup. Regions: $ARGUMENTS (default `central_fl, tampa_bay, south_fl`).

1. **Pull shows.** Via `supabase` MCP: fl-raves `events` with `event_date` from today through today + 10 days, `promo_status <> 'passed'`, in the chosen regions. Order by date, then tier (`festival`, `major_tour`, `headline_club`, `local_club`, `afters`).
2. **Pick.** Up to ~3 highlights per region, preferring shows Joel is actively promoting (`active_promo`, `approved`). Note his promo codes for those.
3. **Draft two versions** using the brand voice and top `voice_memory` rules:
   - **Carousel / Reel caption** for RobinReach: hook line, then shows grouped by region (artist — venue, city — day), Joel's codes where he has them, one CTA, hashtags last.
   - **Facebook Group text** (manual copy): plain text, one line per show with ticket link if stored, no hashtags.
   Use only stored facts. If a show lacks a field, leave it out rather than guessing.
4. **Show Joel both drafts** and wait for his OK or edits.
5. **On OK:**
   - Insert a `draft_lineage` row (`channel_mode = 'robinreach'`, `category = 'weekly_roundup'`, `drafted_by = 'claude'`), validate and push the carousel caption to RobinReach as a **draft**, then save `original_ai_caption` and `robinreach_post_id`. Media is added by Joel in RobinReach.
   - Insert a second `draft_lineage` row with `channel_mode = 'manual_copy'`, `manual_channel_label = 'Facebook Group'`, `status = 'manual_copy_ready'`, `original_ai_caption` = the FB text, so the alert dispatcher can deliver it with a copy button.
6. **Report** the shows included and both row ids.
