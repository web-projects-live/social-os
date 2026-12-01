# social-os design review

Nov 30, 2026. Accepted in full Dec 1, 2026; folded into DESIGN.md (v3).

The engineering is solid, and Phase 1 already closed the schema's security holes (see PHASE1\_REVIEW.md). The weak spot is strategy. The design is built to produce posts, but the goal is to grow a group and prove ticket sales to promoters, and it does neither yet. Two data sources also have terms that clash with how the design plans to use them.

**Before you push the repo:** on GitHub Free, a personal account can serve Pages only from a public repo. A private repo needs GitHub Pro. In a public repo, scheduled workflows switch off by themselves after 60 days without repo activity, which would silently stop the nightly sync. So pick private plus Pro, or public plus moving the schedules to Supabase Cron.

## Top recommendations, ranked

### 1. Build an owned fan list. This is the group.

- **Change:** add a `fans` table (name, email, region, genres, optional IG handle, an 18+ confirmation, consent timestamp, source) and a join form on the link hub. After joining, show the group chat or Discord invite. Add a simple "I'm going" RSVP per event. Send the weekly roundup to the list by region through Resend, which is already in the stack.
- **Why:** Instagram and Facebook reach is rented, and it drops whenever the algorithm changes. A regional list is the asset promoters pay for: "I can put this in front of 400 Tampa bass fans" is a pitch; a follower count isn't.
- **If you skip it:** in a year you'll have a stack of drafts and a portfolio, but no group you can message directly, and nothing to show promoters except reach you don't control.
- **Notes:** start with email plus a group chat link. SMS brings TCPA consent rules and per-message cost. Marketing email needs an unsubscribe link and a postal address under CAN-SPAM, so plan a PO box or similar. Keep the list 18+, since you're promoting nightlife.

### 2. Track what you can actually prove: your own clicks, plus organizer sales reports

- **What the platforms show a promoter who doesn't own the event:** Posh Kickback is the only one I found with a promoter-facing dashboard, and it shows balance and payouts (less a 20% Kickback fee), not per-link sales. Eventbrite tracking-link reports are organizer-only, exported as CSV or Excel. Shotgun gives promoters a portal and a tracking link, but pays all online revenue to the organizer. See Tickets tracks sub-promoter sales and pays nothing through the platform. None documents an API for promoters.
- **Change:**
  - A `go` redirect: short links like `/go/<code>` that log the click (event, channel, post, time) and then send the person to the ticket or tracking link. That gives you click counts per post and per channel that are yours.
  - A `sales_reports` table: one row per report per event (source such as organizer screenshot, CSV or Posh payout; tickets; revenue; commission; the evidence file). Reuse the flyer OCR path to read a screenshot.
  - Derive `events.tickets_sold` from the latest report instead of typing it in.
- **Why:** promoters judge you by tickets. Today `tickets_sold` is a hand-typed number with nothing behind it.
- **If you skip it:** you can't tell which posts sell, and your numbers can't survive a promoter checking their own dashboard.

### 3. Stop calling hand-entered stats "verified", and hide them until they're real

- **Change:** label them "reported" and show the source per campaign. Hide the stats bar until there are, say, three completed campaigns with sales reports. Until then, the media kit leads with upcoming events, the fan list size by region and click counts from `/go`.
- **Why:** at launch the bar shows zeros, which reads as "new and unproven". Later, a "verified" figure that differs from the organizer's own report costs you that relationship.
- **Also:** `total_views` and `total_engagements` have no defined source in the design. Name one (RobinReach analytics or manual) or drop them.

### 4. Fix the event data plan before Phase 3

- **EDMTrain:** API keys go to a company or entity, at their discretion. Every event you display must carry EDMTrain's own event link, unmodified. Cached data can be at most 24 hours old, and past events must not be stored. The terms also bar use in "an event discovery service that combines our events with other event sources". The plan to store 365 days, keep past events for the portfolio and merge with Ticketmaster and 19hz clashes with all of that.
  - **Options:** ask EDMTrain in writing whether your use is OK; or call it live for the roundup only, store nothing, and keep their links; or drop it.
- **Ticketmaster Discovery:** 5,000 calls a day and 5 per second is plenty. Caching is allowed only for "reasonable periods", and the terms bar deriving revenue from the API except for listed exceptions I couldn't see. Since you earn commission, read the full terms before relying on it. My guess, unverified, is that few of the shows you'd earn on sell through Ticketmaster.
- **19hz.info:** I couldn't find its terms or a scraping policy. It's a small community site, so ask its owner before scraping it.
- **Better primary source:** the Quick-Add flyer intake and the promoters' own event pages. They cover the shows you can actually earn on, and carry no terms risk. Make them the main intake and the APIs a supplement.

### 5. Cut v1 to one brand path and one alert channel

- **Alerts:** pick Telegram for v1. It's free, two-way, takes forwarded flyers and can reply to DMs. Drop Slack, Discord-as-alerts, email digests and ntfy until later. That removes about a third of Phase 2.
- **ntfy, if you keep it:** on ntfy.sh, topic names are public, so the topic name is the only password. Your signed action tokens would sit in that topic for 48 hours where anyone who guesses it can replay them. Self-host with auth, or use a paid reserved topic.
- **Edge Functions:** go from 6 to about 4 for v1: `robinreach-webhook`, `ai-engine`, a Telegram-only `chatops`, and the new `go` redirect plus join form.
- **Author brand:** keep the shared schema, but run it as its own track so it doesn't hold up fl-raves (or the other way round).

### 6. Simplify Voice RAG and lean on calibration

- **The math:** at a handful of posts a week, with only some edited past `diff_ratio 0.12`, and a rule needing `reinforcement_count >= 2`, it takes months to learn a useful set of rules.
- **Change:**
  - Put every active rule plus the 5 latest before/after pairs straight into the prompt. Under a few hundred rules, pgvector retrieval adds little over that. Drop the embedding and HNSW index on `voice_memory`.
  - Keep pgvector for `knowledge_chunks`, where the author's lore and chapters actually need retrieval.
  - Make Day-1 calibration the main lever: 15 to 20 of your own past captions or messages, not 5 swipes.
  - Don't learn from edits that only change facts (dates, promo codes, names, numbers). Those aren't voice.
  - Merge near-duplicate rules with one LLM pass instead of embedding similarity.
- **If you skip it:** a more complex system that learns little for months.

### 7. Put a thin publisher interface in front of RobinReach

- **Facts:** "Tier 2" is an AppSumo license tier, listed at $179. The founder says it includes 10 Comment-to-DM automations, pooled across the account. Another founder answer used "Bloom" with 5, so the limit isn't settled. Phase 1 also found no `all_brands` webhook flag, no documented way to list or delete automations, and draft status documented only in MCP.
- **Change:** one `publisher` module (create draft, get post, list and pause automations) with a RobinReach implementation and the existing `manual_copy` fallback. Design the T+1 recycler around pause, and confirm with RobinReach whether a paused automation frees a slot.
- **Also:** you and the author share those 10 slots. Decide the split up front, for example 4 for fl-raves events and 6 for her permanent book keywords.
- **If you skip it:** a pricing or API change at a small vendor stalls the whole system.

### 8. Make failures visible and keep the data safe

- **Supabase Free:** no automatic backups, logs kept for 1 day, and projects pause after 7 days of low activity.
- **Change:**
  - A `job_runs` table (job, start, end, status, counts, error) written by every nightly job.
  - Every webhook stores its raw payload first, then processes, with a retry flag. `inbox_events` already does this; extend it to all webhooks.
  - A one-line daily heartbeat in Telegram: "Nightly ran: 42 events, 3 drafts, 0 errors." No heartbeat means something broke.
  - A weekly encrypted database export. Once the fan list exists, it holds personal data, so it never goes in a public repo or an unencrypted artifact.

### 9. Shrink the Radiate bridge

- **Change:** store no sender names. Keep message text only until the digest runs, then delete it, keeping only the extracted signal (afters found, ticket demand count). Forwarded flyers are fine as they are.
- **Why:** it captures other attendees' group-chat messages, which they never agreed to put in a promoter's database. Keeping less also keeps you out of trouble if Radiate or a group admin objects.

### 10. Turn on billing for Gemini before uploading unpublished chapters

- **Fact:** in the Gemini API terms I read (an archived version), free-tier inputs and outputs can be used to improve Google's products and read by human reviewers, and the terms say not to send confidential information. Paid status starts once a Cloud Billing account is activated.
- **Change:** activate billing on the Gemini project before the author's manuscript text goes into `knowledge_chunks`. Check the current terms first, since the page I read was archived.

### 11. Make the link hub the front door

- **Change:** fans arrive from the IG bio; promoters are a small audience. Put the link hub, upcoming events and the join form at `/`, and move the media kit to `/kit`.
- **Routing:** with `HashRouter`, every page shares one title and `og:image`, and the hash URL looks odd in a bio. Use real paths with a `404.html` fallback, or prerender the few public pages, so each has its own preview.
- **Images:** the hero is 2752 px wide. Serve WebP or AVIF with `srcset`, since people open this at venues on bad signal. Make `og:image` 1200 × 630 with the logo and tagline; a texture alone makes a weak link preview.
- **Missing asset:** uploads 11008 and 11009 are the same picture, so `fl-regions-banner` and `og-background` share one image. One intended image is probably missing.

### 12. Spend automation on what only you have

- **My opinion:** every FL rave account posts the same weekend lists, so roundups and evergreen posts are commodity content. What's yours is being there: recaps, crowd clips, kandi trades, the ride-share crew.
- **Change:** add an "after the show" milestone at T+1 that asks for 3 clips and 1 photo and drafts the recap. Case studies in the media kit pull from it.

## MVP cut: something useful in about a week

1. **Days 1 to 2:** Supabase live with the Phase 1 schema. Telegram bot with flyer forwarding into `events`. The `/go` redirect with click logging.
2. **Days 3 to 4:** link hub at `/` with upcoming events, join form into `fans`, group chat invite. Deploy Pages.
3. **Day 5:** `/batch-draft` plus `robinreach-webhook` recording final captions. Learning stays off; just collect the before/after pairs. Manual sales report entry.
4. **Days 6 to 7:** weekly roundup built from your own `events` table, emailed to the list by region and pushed to RobinReach as a draft. `job_runs` plus the daily heartbeat.

## Phase order after the MVP

1. **Voice and proof:** rules-in-prompt voice learning, calibration, sales report OCR, gated media kit at `/kit`.
2. **Funnels:** Comment-to-DM with the slot split and pause-based recycler, `/triage-dms`.
3. **Data ingest:** EDMTrain only after their answer, Ticketmaster if worth it, 19hz only with permission.
4. **Author brand track:** Gemini auto mode, lore RAG, book journeys. It can run in parallel if the author's waiting.
5. **Later or maybe:** minimized Radiate bridge, extra alert channels, the Mission Control artifact.

## Smaller fixes

- **Event times:** `event_date` is a date, but afters start after midnight. Use a start `timestamptz` so the T+1 recycler doesn't kill an afters keyword the night of the show.
- **Quiet hours:** the default 22:00 to 08:00 covers the hours rave fans DM most. Let instant DM alerts override quiet hours for fl-raves.
- **Lineage:** add the `/go` code to `draft_lineage` so clicks tie back to a post.
- **Regions:** the voice mentions Jacksonville, but the admin filter tabs don't. Add North FL or drop it from the voice.
- **Already raised in PHASE1\_REVIEW.md, still open:** move Discord and Slack webhook URLs into secrets, disable Supabase sign-ups, `gemini-4-hydrogen` unconfirmed, `google-genai` version pin, global `dedup_key`.

## Sources checked (Nov 30)

- EDMTrain API terms: https://edmtrain.com/api-terms-of-use
- Ticketmaster developer terms: https://developer.ticketmaster.com/support/terms-of-use/
- Posh Kickback: https://support.posh.vip/en/articles/10723760-start-earning-with-posh-kickback-program
- Eventbrite tracking links report: https://www.eventbrite.dk/help/da/articles/591670/download-a-tracking-links-report/
- Shotgun promoters: https://support-pro.shotgun.live/hc/en-us/articles/13970546627858
- See Tickets link tracking: https://manage.seetickets.us/docs/link-tracking
- ntfy terms: https://docs.ntfy.sh/terms/
- Supabase pricing: https://supabase.com/pricing
- RobinReach on AppSumo: https://appsumo.com/products/robinreach/questions/tier-2-dms-question-1548792/
- Gemini API terms (archived): https://ai.google.dev/gemini-api/terms-archive/terms\_10\_07\_25
- GitHub plans: https://docs.github.com/en/get-started/learning-about-github/githubs-plans
- GitHub scheduled workflows: https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows
