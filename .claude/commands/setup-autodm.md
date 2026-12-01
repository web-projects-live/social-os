---
description: Set up a RobinReach Comment-to-DM funnel for an FL Raves event (or a book)
argument-hint: "<event title, dedup_key, or book title>"
---

Set up a Comment-to-DM automation for: $ARGUMENTS

1. **Find the target.** Via `supabase` MCP, look up the event in `events` (fl-raves) by title or `dedup_key`, or the book in `books` (author-brand). If several match, ask John which one. If it already has a `robinreach_autodm_id`, say so and stop unless John wants to replace it.
2. **Check slots.** Via the `robinreach` MCP, list the account's current Comment-to-DM automations and show John usage as `X / 10` (Bloom plan limit), split by brand. If the cap is reached, list the fl-raves automations for past events (`event_date < current_date`) as candidates to pause or remove, and ask John; never remove one on your own. Note: RobinReach's public API docs show create/pause/resume for automations; confirm whether a paused automation frees a slot before relying on that.
3. **Draft the funnel.** Propose:
   - the comment keyword (default: stored `comment_dm_keyword`, else a short caps word from the artist or show, e.g. `TICKETS`),
   - the DM text in the brand's voice with the exact stored promo code / tracking link / ticket URL (or reader magnet / buy link for a book),
   - which enabled `robinreach_profiles` it should watch.
4. **Wait for John's yes** on keyword, DM text and profiles.
5. **Create** the automation with the RobinReach MCP tool. Save its id to `robinreach_autodm_id` and the keyword to `comment_dm_keyword` on the event or book row.
6. **Report** the keyword, the profiles it watches, and new slot usage. Expired show automations are recycled by the nightly T+1 job (Phase 3).
