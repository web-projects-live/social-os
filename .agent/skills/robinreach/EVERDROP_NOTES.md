# everydrop (`@everydroplive`) — RobinReach Operational Notes

> **Read this alongside `SKILL.md` before calling any RobinReach tool.**

## 1. Brand & Profile IDs (Current as of Dec 7, 2026)
- **Active Brand:** `0cb991f9c6b5a9a5` (primary `everydrop` brand)
  - Always pass `brand_id: "0cb991f9c6b5a9a5"` on calls.
  - **NEVER touch** `5996160b8f090a64` (empty secondary brand, 0 profiles).
- **7 Active Social Profiles:**
  1. **Facebook Page ("Every Drop"):** `29435`
  2. **TikTok:** `29448`
  3. **X (Twitter):** `29992`
  4. **Instagram:** `30385` *(CRITICAL: Locked Dec 6 at 12:44 AM for human check, appeal under review. Always verify with John that `30385` is unlocked before scheduling or re-adding it to any post!)*
  5. **Threads:** `30651`
  6. **YouTube:** `30652`
  7. **Bluesky:** `30654`
- **Legacy Profile (DO NOT POST HERE):**
  - **Instagram `29470`** (`instagram_direct`): Dead for posting. Still delivers IG DMs in `comments_list` until removed in RobinReach dashboard. Never target `29470` in `posts_create`, `posts_update`, or bio page blocks.

## 2. Non-Negotiable Safety & Draft Rules
1. **`posts_validate` FIRST:** Always call `posts_validate` and fix all errors before calling `posts_create` or `posts_update`.
2. **Draft-Only (`post_status: "draft"`):** Always create posts with `post_status: "draft"`. Show John the exact per-platform copy and target `social_profile_ids` and wait for his explicit approval before scheduling.
3. **Never Publish Now or Delete:** `posts_publish_now`, `posts_delete`, `posts_delete_from_platform`, `comments_reply`, `comments_like`, and `comment_automations_*` are intentionally excluded from the `main` profile allowlist.
4. **No X Links:** Never include URLs in copy targeting X (`29992`) — RobinReach rejects/disallows links on X, and posts must stay under 280 characters.
5. **Skip Untested IG Location Tags:** Celine location ID `1512866658566202` caused IG `30385` rejections twice; skip `platform_options.instagram.location_id` unless specifically tested.
6. **Per-Platform Copy:**
   - Facebook (`29435`) cannot link IG `@handles`.
   - Instagram (`30385`) uses `@handle` mentions in caption.
   - YouTube (`30652`) Shorts are video-only (scheduled 3 PM ET).
7. **Every Public Link Uses `/go/`:** Use `https://everydroplive.com/go/<code>` (with a matching `go_links` row) for tracked links in captions, bios, and DMs.
8. **Bio Page (`bio.robinreach.com/everydroplive`):**
   - Dark theme (`#2bd1ff`).
   - Pending fix: Grid block `1753` still points to dead IG `29470`; update to `30385` once unlocked/verified.
   - Same-day bio card for any post saying "link in bio"; order soonest event first; remove past shows; max 3 IG posts in grid.
9. **Show-Specific Rules:**
   - **Zoolu / Wasteland Clash:** John is going to **Wasteland Orlando** (Feb 2027), NOT Zoolu (Feb 2027). Zoolu copy must never claim John is going.
   - **CFM Events:** Read `cfm-content-guide.md` before drafting any Collective Festival Management promo.
   - **Discounts:** Only say `"everydrop crew discount"` where confirmed (`crew_deals`). Never drop promo codes in comments on official Disco/festival posts.
