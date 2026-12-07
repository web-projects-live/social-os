# everydrop (`@everydroplive`) — Antigravity Workspace Rules

## 1. Brand Identity & Zero-PII Rule
- **Brand casing:** Always write `everydrop` in **lowercase**. Handle is `@everydroplive`. Domain is `everydroplive.com`.
- **Public persona:** Use stage name **John Carraway** (`johncarrawaymusic@gmail.com`, `john@everydroplive.com`).
- **ZERO legal PII:** Never write John's legal name, date of birth, street address, phone number, SSN, or any API tokens/secrets into `.agent/`, `USER.md`, `MEMORY.md`, commits, or public files.
- **Voice (`fl-raves`):** Friend-in-the-crowd, hyped without desperation, PLUR, statewide Florida focus (Orlando/Central FL, Tampa Bay/St. Pete, Miami/South FL, Jacksonville), all EDM genres. Lead with artist, city, date; one clear CTA; promo codes in ALL CAPS exactly as stored; safety-positive, never glamorize drugs.

## 2. RobinReach Posting & Profile Rules
- **Active Brand:** `0cb991f9c6b5a9a5` (primary `everydrop` brand). Never touch `5996160b8f090a64` (empty secondary brand).
- **7 Active Social Profiles:**
  - **Facebook Page ("Every Drop"):** `29435`
  - **TikTok:** `29448`
  - **X (Twitter):** `29992`
  - **Instagram:** `30385` *(CRITICAL: Locked Dec 6 for human check, appeal under review. Always verify with John that `30385` is unlocked before scheduling or re-adding it to any post!)*
  - **Threads:** `30651`
  - **YouTube:** `30652`
  - **Bluesky:** `30654`
- **Legacy IG `29470`:** Dead for posting (`instagram_direct`). Use only for reading existing IG DM inbox threads until removed; never target `29470` for posts or bio grids.
- **Draft-First + `posts_validate` First (Non-Negotiable):**
  1. Always run `posts_validate` first and fix any validation errors before creating/updating.
  2. Always create posts with `post_status: "draft"` (`posts_create`).
  3. Show John the exact per-platform copy and target profile IDs and wait for his explicit approval before scheduling. Never call `posts_publish_now` or delete posts without explicit confirmation.
- **Platform Rules:**
  - **No X links:** Never include URLs in X (`29992`) copy (RobinReach/X constraint). Keep X punchy and under 280 chars.
  - **Instagram:** Skip IG location tags unless explicitly tested (Celine location ID `1512866658566202` caused `30385` rejections). IG mentions go as `@handle` in caption.
  - **Facebook:** Cannot link IG `@handles` cleanly; tailor FB copy separately.
  - **Link-in-Bio (`bio.robinreach.com/everydroplive`):** Any post mentioning "link in bio" gets a bio card the same day; order upcoming cards soonest-first; remove cards after the event passes; show 3 recent IG posts max. *(Pending fix: bio grid block `1753` still points at `29470` and must be updated to `30385`.)*
  - **Meta safety:** All Meta posting goes through RobinReach only. Never automate browser likes, follows, group joins, or group posts.

## 3. Links, Events & Promo Rules
- **`/go/` Link Tracking Rule:** Every new public link (post, bio card, flyer QR, DM, crew app button) MUST get its own `go_links` row (`https://everydroplive.com/go/<code>`) so taps are counted. On-site targets append `?via=<code>`.
- **Crew App Inclusion Rule:** Every event John promotes must exist in the crew app (`drops` + `crew_promoted` row with `crew-<event>` and `crew-<event>-info` go links so scrapers cannot hide or overwrite it). Use region `road_trip` for out-of-state events (e.g. Zoolu).
- **Never Invent Event Facts:** Never fabricate lineups, set times, prices, promo codes, or "sold out" claims. Omit missing fields.
- **Discounts:** Only label a link/code `"everydrop crew discount"` where an actual price discount is confirmed (e.g., `crew_deals`). Never post promo codes in comments on official Disco/festival posts.
- **Zoolu vs. Wasteland Clash:** John is attending **Wasteland Orlando** (Feb 2027), NOT Zoolu (Feb 2027). Zoolu promo copy must never claim or imply John is attending Zoolu.
- **CFM Content Guide Check:** Always read `cfm-content-guide.md` (in Hermes memories / project docs) before drafting, cutting, or submitting any **CFM (Collective Festival Management)** promo content.

## 4. Reels & Media Rules
- **Propose Text First:** Before running any `ffmpeg` or `build.py` reel cut, propose the overlay text lines and caption to John and wait for his OK.
- **No Commercial Audio Baked In:** Never bake commercial copyrighted tracks into video files. Use original synth audio (`synth.py`), royalty-free audio, TikTok `add_music`, or IG `instagram_search_audio` on profile `30385`.
- **Windows ffmpeg:** Use `C:\ffmpeg\bin\ffmpeg.exe`.

## 5. Supabase & GitHub Engineering Rules
- **Shared Supabase Isolation (`zskqjwwcyczezouglzmi`):** This project also hosts other personal apps. The following tables and functions are **strictly off-limits** — never read, query, migrate, or modify them:
  - Tables: `care_*`, `jo_*`, `esd_*`, `allowance_*`, `maintenance_*`, `checkin_scores`, `dream_kb`
  - Edge Functions: `explore-refresh`, `jo-partner-ai`, `journal-guide`, `jo-companion`
  - Whats-On-Orlando tables (`events`, `sources`, `venues`, `event_sources`, `scrape_runs`) are read-only via `drops_from_whatson()`.
- **Access Separation:** `main` and `cron` Hermes profiles must NOT have Supabase MCP; they use the narrow token-gated `agent-api` Edge Function (`AGENT_API_TOKEN`). Only `build` (keyboard-only) uses Supabase CLI/MCP for migrations and deploys.
- **Schema Changes:** All schema changes go in numbered `supabase/migrations/*.sql` files — never ad-hoc live SQL edits.
- **`drops-collect` Raw GitHub Commit-Pin Rule:** `drops-collect` is deployed as a 3-line entrypoint importing from `raw.githubusercontent.com` **pinned to commit `fcc40ed`** (as of Dec 2026). Always `git pull`, verify, commit/push cleanly, and re-pin the commit SHA in the entrypoint before every `drops-collect` deploy.
- **Site Build Check:** Run `node build.mjs --preview` in `sms-launch/` before pushing site changes; never commit `.env` or secret values to the public `social-os` repo.
