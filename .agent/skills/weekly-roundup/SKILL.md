---
name: weekly-roundup
description: Build the next-10-days Florida EDM roundup as a RobinReach draft plus plain-text Facebook Group copy.
---

# Weekly FL EDM Roundup (`fl-raves`)

Build the next-10-days Florida EDM roundup for chosen regions (default: `central_fl, tampa_bay, south_fl`).

## Workflow
1. **Pull shows (next 10 days):**
   - In `main`: call `everydrop-agent-api` (`upcoming_drops`) to fetch confirmed upcoming drops.
   - In `build` (with `supabase` MCP): query `events` / `drops` / `crew_promoted` for `event_date` from today through `today + 10 days` (`promo_status <> 'passed'`), ordered by date and tier.
2. **Pick highlights:**
   - Select ~3 highlights per region, prioritizing shows John is actively promoting (`crew_promoted`, `active_promo`, `approved`). Note any confirmed `/go/` links and promo codes (never mark as a crew discount unless confirmed in `crew_deals`).
   - Respect Zoolu/Wasteland rule: never say John is attending Zoolu.
   - Check `cfm-content-guide.md` if any CFM show is included.
3. **Draft two versions** in John Carraway's `everydrop` voice:
   - **RobinReach Carousel / Reel Caption:** hook line, shows grouped by region (`Artist — Venue, City — Day`), confirmed codes/`/go/` links, one CTA, hashtags at the bottom. (Provide an X-safe <280-char version with **no links** if targeting `29992`.)
   - **Facebook Group Plain-Text Copy:** manual copy-paste format, one clean line per show with `/go/` or ticket link if stored, **no hashtags** (never auto-post to FB Groups).
   - Use only stored facts; omit missing fields rather than guessing.
4. **Show John both drafts** and target profile IDs (FB `29435`, TT `29448`, X `29992`, Threads `30651`, YT `30652`, Bluesky `30654`, plus IG `30385` ONLY if John confirms it is unlocked). Wait for his OK or edits.
5. **On John's OK:**
   - Call `posts_validate` **first**, then `posts_create` with `post_status: "draft"` in RobinReach (`brand_id: "0cb991f9c6b5a9a5"`).
   - In `build`, also record `draft_lineage` rows (`channel_mode = 'robinreach'` and `channel_mode = 'manual_copy'` for `Facebook Group`).
6. **Report:** Shows included, RobinReach draft post ID, and manual-copy FB Group text ready for John.
