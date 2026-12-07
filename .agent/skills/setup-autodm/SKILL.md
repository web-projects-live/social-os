---
name: setup-autodm
description: Set up a RobinReach Comment-to-DM funnel for an fl-raves event after checking Bloom slot usage (build profile only).
---

# Setup Comment-to-DM Automation

Set up a RobinReach Comment-to-DM funnel for a target event (by title or `dedup_key`).

> [!IMPORTANT]
> `comment_automations_*` tools are excluded from the `main` profile allowlist. Run this skill in the **`build` profile** (keyboard-only) where full RobinReach + Supabase tools are available.

## Workflow
1. **Find the target:**
   - Look up the event in `events` (`fl-raves`) by title or `dedup_key` (or `drops` / `crew_promoted` / `go_links`).
   - If multiple match, ask John which one.
   - If it already has a `robinreach_autodm_id`, report it and stop unless John wants to replace it.
2. **Check slots & eligible profiles:**
   - Call RobinReach `comment_automations_list` (`brand_id: "0cb991f9c6b5a9a5"`).
   - Show current Bloom plan usage as `X / 10` (`comment_automations_remaining`), split by brand.
   - Note which IG profile is offered in `available_social_profiles` (`30385` vs legacy `29470`) and check `triggers_on_all_posts`. Remember IG `30385` had a Dec 6 human-check lock — verify it is active before attaching automations.
   - If at the 10-slot cap, list automations for past events (`event_date < current_date`) as candidates to pause or delete — never remove one without John's explicit approval.
3. **Draft the funnel:**
   - Propose:
     - **Trigger keyword:** stored `comment_dm_keyword`, or a short ALL-CAPS word (e.g. `WONDERLAND`, `ZOOLU`, `TICKETS`).
     - **DM text:** in John's `everydrop` voice with the exact stored promo code and `/go/` tracking link (never invent codes or discounts).
     - **Target profiles:** specific `social_profile_id`(s) from `available_social_profiles`.
4. **Wait for John's explicit YES** on keyword, DM text, button URL, and profiles.
5. **Create & record:**
   - Call `comment_automations_create`.
   - Save the returned automation ID to `robinreach_autodm_id` and keyword to `comment_dm_keyword`.
6. **Report:** Keyword, watched profiles, `/go/` target, and updated slot usage.
