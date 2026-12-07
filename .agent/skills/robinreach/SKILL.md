---
name: robinreach
description: Run social media through a connected RobinReach account, in the brand's own voice. Use when drafting, scheduling, editing or publishing posts to Instagram, Facebook, LinkedIn, X/Twitter, TikTok, YouTube, Pinterest, Threads, Bluesky, Telegram, Google Business or WordPress; writing in a brand tone or matching how a brand already sounds; managing several client brands as an agency or freelancer; planning a content calendar or filling empty days; keeping a board of post ideas or coming up with content ideas; making carousels (swipeable slides for Instagram, LinkedIn or TikTok); running a campaign; checking performance, best posting times or top posts; working with the media library; replying to or liking comments, answering Bluesky replies and mentions, Facebook or Instagram DMs or Google reviews; setting up RSS, repurposing or Comment to DM automation; keeping the best posts on repeat with Evergreen folders (recycling evergreen content); creating client connect and approval links, or approving and rejecting posts waiting for review; building or editing the brand's Bio Page (link in bio page); or fixing a RobinReach connection that stopped working.
---

# RobinReach

The RobinReach connector is attached, so a real social media account is now
reachable: its brands, connected profiles, calendar, ideas board, carousel studio,
Evergreen folders, media library, analytics and inbox of comments, direct messages and reviews. This file is about using it well.

Everything here was checked against a live RobinReach account. Where a tool
behaves differently from how it reads, this file says so.

## How to work

Call `account_status` once before the first real piece of work. It returns the
plan and usage counters, the brand's settings (timezone, language, tone,
preferred posting times) and the list of brands. That one call prevents most
mistakes further down.

Do not fire a battery of calls just because someone said hello. Answer the
greeting, and load what the actual request needs.

Then settle **which brand** you are in:

- One brand: work in it.
- More than one: ask, then pass that `brand_id` on **every** following call.
  Brand ids are opaque strings like `a3f9c1d0e7b24856`, not numbers, and brands
  are often given the same name, so never match on name alone. Tell them apart by
  profile count, or ask.

Leaving `brand_id` off silently targets the account's current brand, which is
frequently not the one the user means. It is the most common reason for "you said
you scheduled it and it is not there".

## Brand voice comes first

Nobody connects a social tool to get generic copy. Everything the account knows
about how a brand sounds arrives in one `account_status` call, and every field is
**per brand**:

| Field | What it holds |
|---|---|
| `brand_tone` | The tone the owner set, for example "Casual" |
| `brand_mission` | What the brand exists to do |
| `language` | The language content should be written in |
| `writing_style` | Measured habits learned from real past posts, keyed per platform |
| `voice_preferences` | Corrections saved in earlier sessions, keyed per platform |

### Teach it once per brand

`writing_style` starts empty. Run `style_learn` once for a brand and it fills in
and stays. On a real account it came back with tone "conversational", an average
post length of 17 words, 0.6 emoji per post, hashtag use "light", a question rate
of 0.1, and the opening and closing lines the brand actually uses. From then on
every later session gets that free inside `account_status`, with no extra call.

Run it again with `platform` set to learn one platform's own voice. The styles sit
side by side, so a brand can hold a `general` style and a `twitter` style at once.

### Correct it as you go

When the user edits or rejects a draft, save what changed with
`style_save_feedback`, for example "prefers shorter captions on instagram". It is
stored against that platform and comes back in `voice_preferences` next time. This
is what stops the same correction being given every week. The same corrections
also shape the AI caption chat in RobinReach's own composer, so saving them helps
the user in the app too.

### When the tone is blank

Plenty of brands have `brand_tone` set to an empty string. Do not invent one and
do not fall back to your own default voice. Run `style_learn` to see how they
already write. If there are no posts to learn from, ask, and offer to save the
answer so it holds: `brands_update_settings` writes `brand_tone` (up to 60
characters) and `brand_mission` (up to 500) to the brand's settings, the same
fields as its Brand Settings page. It overwrites what is there, so show the
current value from `account_status` next to the new one and get a clear yes.

### The multi-brand trap

Voice changes when the brand changes. On one live account, one brand had tone
"Casual" and no language set, another had no tone and language German, and a
third had both. Anyone who reads the voice once at the start of a session and then
switches client will write the second client's posts in the first client's voice.

Re-read `account_status` for the new `brand_id` every single time you switch.
Brand voice is something you load per client, not per session.

In Claude and ChatGPT, call `brands_use` once the brand is chosen and again every
time you move to another one. The chat then shows a card with that brand's name,
logo and connected profiles, so the user always sees which client you are in, and
can switch or pin a brand from the card. It saves nothing; keep passing `brand_id`.

## Handling what people actually ask for

### "Write a post about X"

Do not draft cold. Load the brand's voice first (see above), then
`account_profiles` for the character limit on each profile. A brand that averages
17 words and 0.6 emoji per post does not want three paragraphs.

Then write per platform rather than one body reused everywhere. `posts_validate`
returns `character_analysis` with a `style_hint` for each platform, for example
"Punchy, under 280 chars, 1 to 2 hashtags max, hook in the first line" for
X/Twitter and "Long-form description: hook, summary, timestamps if relevant,
links, hashtags at the bottom" for YouTube. Use those hints.

Generated content follows the brand's saved `language`, not the language of the
conversation. A brand set to German returns German copy from an English article
even when the whole chat is in English. Check `language` in `account_status`, and
if it does not match what the user is asking for, say so rather than quietly
handing them the wrong language.

Show the draft before creating it. Once the user edits or rejects something, save
what you learned with `style_save_feedback` (for example "prefers shorter
captions on instagram") so the next draft starts closer.

If the brand has saved hashtag groups, `account_hashtag_groups` returns them to
append rather than inventing new tags.

### "When should this go out?"

Prefer the account's own answer over your judgement:

- `account_audience_best_times` gives, for each connected platform, when the brand's
  own posts got the most engagement over the last 90 days (the same rule as the
  Best time to post card in Reports). Schedule each network from its own
  `platforms[]` entry: `suggested_time` is its weekly slot, one post per date, and
  `best_time` and `next_best` (at their `post_at`) take any extra posts that week.
  Each entry's `basis` says where its times come from: `your_engagement` (with a
  `confidence` of high, medium or low), `your_preferences` (the brand's saved
  posting times) or `best_practices` (typical hours for the network). Say so when
  a time is not from the brand's own data, and use the entry's `note` when you
  explain a time. When the basis is `your_engagement` and `confidence` is low,
  spread posts over `best_time` and `next_best` rather than stacking one slot.
  `start_date` and `end_date` pick the past posts to read, not the dates you are
  scheduling.
- `account_best_time` returns the next free slot inside the brand's own preferred
  times and days, already formatted in the brand's timezone.
- To change those slots, `brands_update_settings` takes `preferred_posting_days`
  (weekday names) and `preferred_posting_times` (up to 24, in the brand's
  timezone). Each list replaces what is there and only the fields you pass
  change, so show the current ones next to the new ones and get a yes first.

### "Plan my week" or "fill my calendar"

1. `ideas_list` first. The brand's ideas board is its own backlog: ideas the
   team saved with notes, links, labels and photos. Draft from those before
   inventing topics.
2. `pillars_list` for the content mix, for example 40% educational, 30%
   promotional, 30% behind the scenes. If nothing is saved, ask what the mix
   should be and save it with `pillars_save` so it holds next time.
3. `analytics_calendar` returns the next 14 days and flags the empty ones.
4. `templates_list` for anything reusable. `templates_use` fills `{placeholder}`
   values.
5. Draft against the gaps, respecting the pillar ratios.
6. `posts_bulk_create` takes up to 20 posts in one call and reports each one
   separately, so a single bad post does not sink the batch. Its `results` are
   numbered from 1, not 0, so quote index 2 when the second post fails. When a
   post comes from an idea, give it that idea's `idea_id` (on `posts_create` too):
   the idea then moves with the post on the board, Draft to Scheduled to
   Published. If it can't be linked, the post is still created and
   `idea_warning` says why.

### "Give me ideas" or "save this for later"

The ideas board holds what isn't ready to schedule yet: no profile, no date.

- "Remember this idea": `ideas_create` adds up to 20 at the top of the Ideas
  column, each with a title and optional notes, links, labels and `media_urls`
  (media library urls only). Confirm before adding more than a few.
- "Give me ideas about X": `ideas_generate` writes 5, 10 or 20 from the brand's
  voice, mission, website, platforms and best posts, skipping ideas already on
  the board. It costs one AI post per call and can take up to a minute. It saves
  nothing by default: show the list, then save the ones the user picks with
  `ideas_create`, passing title, notes and labels as given. Use `save_ideas:
  true` only when the user asked to add them all.
- "What's on the board?": `ideas_list`, filtered by `idea_column`, `idea_query`
  or `idea_labels`, 20 a page with per-column counts.
- Setting one aside: `ideas_update` with `idea_archived: true` (false brings it
  back). `ideas_delete` removes it for good; confirm first, and suggest archiving
  instead. Deleting never touches its files or the post made from it.

### "Make a carousel" or "turn this into slides"

The carousel studio writes and designs swipeable slides, makes the images and
keeps them in the brand's library, in a Carousels folder. Each AI carousel uses
one of the account's monthly AI carousels; `carousels_designs` reports how many
are left (`ai_carousels`).

1. `carousels_designs` once: the designs, the brand's saved styles with its
   `default_style`, the slide layouts and their fields.
2. `carousels_create` with `carousel_source` "topic", "url" or "text" and the
   material in `carousel_input`, plus `carousel_slides_count` (5 to 10, 7 by
   default). `carousel_design: "auto"` uses the brand's default style, or lets
   the AI pick a design that fits. With `carousel_source: "blank"` it uses the
   slides you write yourself in `carousel_slides`, with no AI and nothing used
   from the allowance. One generation per account runs at a time.
3. Poll `carousels_status` with the `job_id` about every 10 seconds. When it is
   done, look at every slide with `media_view` (its `attachment_ids`) before you
   show or schedule anything: a cover with a specific hook, one idea per slide,
   short text that never looks crowded, readable contrast and a clear last slide.
4. To change it: `carousels_preview` shows one slide in up to 4 designs without
   saving anything; `carousels_update` changes the title, the design or style,
   colors, fonts, the background image, the brand character, whole slides or
   small `carousel_slide_patches`; then `carousels_render` and look again.
5. To post: `posts_validate`, then `posts_create` with the `media_urls` from
   `carousels_status` or `carousels_get`, in slide order. LinkedIn needs
   `platform_options.linkedin.carousal: "1"` and a `document_title`; Instagram
   takes `alt_text` with one description per slide, separated by semicolons. Both
   come ready under `posting` (`linkedin_document_title`, `instagram_alt_text`).
   Only those media_urls are valid for a carousel.

Show the slides, or the `edit_url` where the user can change anything on the
canvas, and get a yes before scheduling. Slides are 1080 by 1350, up to 10 per
carousel (Instagram's limit). In the dashboard, the same studio opens from Media
in the composer, and AI Carousel next to it turns the post itself into slides.

### "Keep my best posts going" or "set up evergreen"

An Evergreen folder reposts a set of posts on its own weekly schedule, one post
per slot: the top post of the queue goes out as a fresh copy, then moves to the
bottom. It suits timeless posts (tips, guides, testimonials, standing offers),
not news or a sale with an end date. For one post that repeats on a pattern until
an end date, a recurring post is the better fit.

1. `evergreen_list` first: the brand may already have a folder for this.
2. Agree the name, the posts and the times before `evergreen_create`. Reposts
   publish at their time without further review (unless the brand requires
   approval), so this is a yes-first step. Times are weekly slots in the brand's
   own timezone; Tuesday and Thursday at 10:00 is the default. Twice a week is a
   good start: a folder of 10 posts on two slots brings each post back about
   every five weeks.
3. Fill it with `evergreen_add_posts` (ids from `posts_list`), or
   `evergreen_add_winners` for the best posts of the last 90 days by engagement.
   Winners can include dated posts, so read them back to the user and take out
   anything with a date, a price that changed or an offer that ended
   (`evergreen_remove_post`).
4. Show `next_two_weeks` from `evergreen_get`: which post goes out in each slot.
   Reposts land on the calendar about 2 days ahead, where they can still be
   edited or deleted to skip a slot. To send one post next, `evergreen_reorder`
   with just its id.

For "how is our evergreen doing?", read `evergreen_get`: `health` lists problems
in plain words and is empty when all is well. A `needs_attention` post had its
last 2 reposts fail; its failure reasons are listed per network. Fix the post
with `posts_update` (which also puts it back in the rotation), or use
`evergreen_retry_post` when the cause is gone, such as a reconnected profile.

X refuses a repost whose text hasn't changed. When a folder's posts go to X,
suggest their own X wording in `platform_options.twitter.content`. Deleting a
folder can only be done in the dashboard (`folder_url`).

### "How are we doing?"

- `analytics_performance_summary` compares this week to last (posts published,
  likes, comments, shares, reach, impressions) with a plain recommendation.
- `analytics_top_posts` for the best performers over a range.
- `analytics_post` for one published post across every profile it went to.
- `analytics_get` for raw metrics on a single profile.

Report what changed and what to do about it, not just the numbers. If both weeks
are empty, say so plainly instead of presenting zeroes as a trend. When an answer
carries a `period_note`, the plan shortened the dates asked for: say so. Add up
canonical metric keys only, since each is also repeated under an older name for
now (reference.md, Analytics).

### "Deal with my comments" (and DMs, and reviews)

`comments_list` returns threads sorted by most recent with unread counts, a
`by_platform` breakdown and an `inbox_summary` that counts unread comments,
messages and reviews separately ("Inbox is clear: no unread comments, messages
or reviews." when there is nothing). Pass `kind` ("message", "comments" or
"review") to look at one kind only. A thread is one post's whole comment section, one person's direct
message conversation (`kind` "message") or one Google review. In a comment
thread, `recent_comments` holds up to 5 of the newest comments from other people
(`incoming_count` is the full total), while `last_comment` is only the newest
message and may be the brand's own reply.

`comments_reply` sends a reply. Draft replies and show them before sending;
replies to comments and reviews go out publicly under the brand's name. Rate
limited to 10 a minute.
YouTube threads appear only on Thrive and Scale, are checked once a day (plus a
refresh when the channel is opened in Engage) and allow 30 replies a day per
brand, so prioritize which to answer: questions and customers first, thanks
last. Never describe them as real time, and they can't be liked.

`comments_like` likes a comment as the brand, the right answer to thanks, hearts
and congratulations where a reply would be too much. It works only where the
thread's `likeable` is true (Facebook Pages and LinkedIn today) and takes an
`external_id` from the thread's `recent_comments`. A like can't be undone here,
so group the goodwill comments and confirm before liking more than a few. Never
like complaints, criticism or spam.

Direct messages to a Facebook Page or to an Instagram account connected with
Instagram login arrive in `comments_list` as threads with `kind` "message", one
per person and with no post. Read `recent_messages` first: both sides of the
conversation, newest first, where `from` "account" is what the brand already
sent, so never repeat it. A reply through `comments_reply` (no
`reply_to_comment_id` needed) is a private message, up to 2000 characters on
Facebook and 1000 on Instagram. Meta allows it only within 24 hours of the
person's last message: when `reply_window_open` is false, don't draft one, and
say it can only be answered in Meta Business Suite or the Instagram app now. If
a message carries an image or video you can't see, ask what it shows instead of
guessing. Messages can't be liked, and what people say in private never goes
into a public post or comment.

Bluesky replies to the brand's posts, mentions of its handle and quotes of its
posts arrive as threads with `platform` "bluesky", one per post. They are
checked every 15 minutes, and listing threads starts a fresh check, so if the
user expects something newer, list again after a minute. Replies are public and
up to 300 characters; pass `reply_to_comment_id` to answer a specific one,
otherwise the reply goes under the newest reply from someone else. Bluesky
comments can't be liked.

Google Business reviews arrive in `comments_list` too, as threads with `kind`
"review", a `rating` from 1 to 5 and `has_reply`. A review with `has_reply`
false is waiting on the brand: put 1 and 2 star reviews first. A reply goes
through `comments_reply`, is public on Google, and replaces any earlier reply
to that review, so say so when `has_reply` is already true. Reviews can't be
liked. Always show the draft and wait for a clear yes before replying to a 1, 2
or 3 star review. Keep replies short and specific to what the reviewer said; for
a complaint, apologize and invite them to get in touch privately. Never put an
email address, phone number or link in a reply unless the user gave it to you:
ask for the right contact details instead of inventing them.

### "I have an article / a store / a feed"

- `content_article_to_posts` turns an article URL into draft posts. It targets
  every connected profile and does not validate what it creates, so the drafts can
  include platforms that will reject them. Run `posts_validate` over each one and
  fix it before scheduling.
- `store_sync_products` pulls products from a connected Shopify, Etsy or
  WooCommerce store into drafts. Pass `store_type: "auto"` to detect.
- `rss_list`, `rss_validate`, `rss_create` set up a feed that posts new items on a
  schedule. Validate first. `rss_publish_immediately` and `rss_auto_schedule` are
  mutually exclusive. Feeds are checked every 1 to 12 hours (`rss_check_interval`
  from `1_hours` to `12_hours`, default `6_hours`). `rss_url_in_first_comment`
  posts the article link as the first comment, with optional lead-in text in
  `rss_first_comment_text` (up to 200 characters). X skips it and Instagram shows
  links in comments as plain text.
- `repurposing_list` then `repurposing_create` pushes content from one profile to
  others automatically. Only profiles in `available_source_profiles` can be a
  source; any connected profile can be a destination.
- `comment_automations_list` then `comment_automations_create` sends an automatic
  private message to anyone who comments a trigger keyword (or any comment) on a
  Facebook Page or Instagram professional account post, right away or after a
  delay, as plain text or with the link as a button. Button style `tap` adds a
  follower check (Instagram only) and one reminder for people who don't open the
  link; a `link` automation that asks for either becomes `tap` automatically. Paid plans only, with a per-account limit; the list call reports both,
  and only its `available_social_profiles` are valid. When one shows
  `triggers_on_all_posts: false`, it fires only on posts published through
  RobinReach until the account is reconnected; say so. Each person is messaged
  once per automation by design.

These are the features people most often do not know they have. Offer them when
the request implies one, rather than doing the same job by hand every week.

### "Build my link in bio" or "update my Bio Page"

Every brand has one Bio Page, a free link in bio page at
`bio.robinreach.com/<slug>`. The first `bio_page_get` creates it, unpublished, so
nothing is public until the user says so.

1. `bio_page_get` returns the settings, the blocks top to bottom, and
   `post_grid_profiles`, the only profiles a post grid can show.
2. `bio_page_update` sets the look: `bio_title`, `bio_text`, `bio_theme_color` (a
   hex code), `bio_appearance` (light or dark), `bio_avatar_url` and
   `bio_background_image_url`. Images come from the media library, the same way
   post media does: `media_upload` a public link and read the url from
   `media_upload_status`, use `media_upload_from_chat`, or reuse a url from
   `media_search` or `media_generate_ai_image`. Any other url is refused with
   those same instructions.
3. `bio_blocks_create` once per block, in the order the page should read:
   `link` (label, url, color), `card` (title, description, price, button_label,
   url, plus `bio_block_image_url` for its picture), `post_grid`
   (social_profile_id, post_count from 1 to 24) or `embed` (just the url; the
   service is worked out from it).
4. `bio_blocks_reorder` moves blocks. List ids top to bottom; blocks you leave out
   keep their order underneath, so a single id moves that block to the top.
5. Show the user what the page will say, then `bio_page_update` with
   `bio_published: true`. The reply gives the live address.
6. Later, `bio_page_analytics` answers "how is my link in bio doing": views,
   clicks, click-through rate and, on paid plans, the most clicked blocks,
   sources, countries and a 30 day trend. Bots are already filtered out.

Things that catch people out:

- A post grid only shows posts published through RobinReach. On a brand that has
  not published yet, the block's `posts_showing` is 0 and the grid is hidden on
  the public page until it does. Say so up front rather than letting them look
  for a grid that is not there.
- If a grid's profile is later disconnected, `bio_page_get` gives that block a
  `warning` and the grid disappears from the public page. Offer to point it at
  another profile or delete it.
- Links added in the dashboard store their own button color, so a new
  `bio_theme_color` does not recolor them. Clear a link's color with
  `bio_blocks_update` and `color: ""` to make it follow the theme.
- `bio_blocks_update` changes only the settings you pass. A block's type is fixed;
  to turn a link into a card, add the card and delete the link.
- Embeds are checked live with the video or music service before they save, so a
  private or deleted video is refused with a clear message.
- Changing `bio_slug` breaks the old address at once, including every profile bio
  that links to it. Confirm first. A taken or reserved slug comes back in
  `errors`, worded exactly as the dashboard would show it.
- The Bio Page is free on every plan and uses no plan limits. Only the connector
  itself needs Bloom or up.

## Different jobs, different rhythms

The same tools serve very different work. Notice which one you are in and lead
with what matters there.

### Agencies and freelancers running client accounts

One brand per client. `account_brands` lists them with profile counts, which is
also how you tell apart two clients who named their brand the same thing.

- Confirm the brand before every action, and re-read the voice on each switch.
- `connect_links_create` gives a client a link to connect their own social
  profiles, so you never handle their passwords.
- `approval_links_create` lets a client approve or reject pending posts without an
  account. Thrive and Scale plans.
- Both links are shown once and capped by the plan, so confirm before spending one.
- Report per client with `analytics_performance_summary` against that `brand_id`.

The failure that costs an agency a client is posting to the wrong account. Say
which brand you are working in when you confirm anything.

### In-house social media managers

Usually one brand, several profiles, and someone to answer to.

- `analytics_calendar` shows the next 14 days and flags the empty ones.
- `pillars_list` keeps the mix honest rather than posting whatever came to mind.
- If the brand has `require_post_approval` on, create posts with
  `post_status: "pending_approval"` so they go through review. A plain
  `scheduled` post skips it.
- `comments_list` keeps comments, DMs and reviews from piling up.
- For the weekly update upwards: `analytics_performance_summary` plus
  `analytics_top_posts`, framed as what changed and what to do next.

### Content creators

One voice, many platforms, and consistency is the whole job.

- `style_learn` matters more here than anywhere else. The voice is the product.
- `repurposing_create` pushes content from one profile out to others
  automatically. `repurposing_list` first, since only the profiles in
  `available_source_profiles` can be a source.
- Write per platform rather than cross-posting one body. The `style_hint` in
  `posts_validate` says what each platform rewards.
- `media_view` before captioning anything from the library.

### Marketers running campaigns

Work in batches, and keep the batch findable afterwards.

- Put a label on every post in a campaign. `posts_create` and `posts_update` take
  `labels`, and `posts_list` filters by them, so a campaign stays retrievable as a
  set. Labels merge on update unless you pass `replace_labels: true`.
- `posts_bulk_create` builds up to 20 at once.
- `templates_save` and `templates_use` with `{placeholder}` syntax for repeatable
  formats.
- Source material: `content_article_to_posts` for an article, `rss_create` for a
  feed, `store_sync_products` for a connected store.
- Measure per post with `analytics_post`, which aggregates across every profile the
  post went to.

## Empty accounts and plan limits

Not every account is a busy one. A fresh signup, a brand created five minutes
ago, and a long-running agency account all reach these same tools, so check
before you promise.

### Nothing connected yet

`account_profiles` returns an empty `social_profiles` list for a brand with no
connected accounts, but it still returns the full `character_limits` table for
every platform RobinReach supports. That table is reference data, not a list of
what this brand can post to. Read `social_profiles`.

With nothing connected, `posts_validate` refuses with

```json
{ "error_type": "missing_profiles",
  "message": "social_profile_ids is required and cannot be empty. ..." }
```

That is the expected answer, not a fault. Say plainly that the brand has no
connected social accounts yet and that they are connected inside RobinReach, then
stop. Do not draft posts that have nowhere to go.

### Nothing posted yet

`style_learn` answers even when there is no history, but it changes mode. On an
account with posts it reports a `sample_size` drawn from real posts. On a brand
with none it returns `fresh_account: true` and `source: "brand_settings"`, and
the numbers it gives back are derived from the tone setting rather than measured
from anything the brand wrote.

Check `fresh_account` before describing the result. Presenting a derived default
as "how you write" to someone who has never posted is a bad first impression.
Call it a starting point, write a draft, and let their reaction refine it.

### Plans differ

`account_status` returns `plan.limits` and `usage`. Read them rather than
assuming:

- Connector access itself needs Bloom, Thrive or Scale.
- Approval links are Thrive and Scale only.
- Replying to comments, DMs and reviews needs Bloom, Thrive or Scale and is
  capped at 10 replies a minute. A DM can only be answered within 24 hours of
  the person's last message.
  YouTube comments need Thrive or Scale and allow 30 replies a day per brand.
- AI images, brands, profiles, RSS feeds and storage all carry monthly or total
  caps that vary by plan, with the remaining amounts in `usage`.
- The Bio Page is free on every plan and counts against none of these. So is
  the ideas board, though `ideas_generate` uses one of the month's AI posts.
- AI carousels have their own monthly allowance per account, shared by all its
  brands (`carousels_designs` reports it). Blank carousels and edits are free.
- `posts_approve` and `posts_reject` are Thrive and Scale only, like approval links.
- Evergreen folders, like recurring posts, need Bloom, Thrive or Scale.

Check the relevant limit before offering something that consumes one, and when
the answer is that the plan does not cover it, say so once and offer the nearest
thing that works. Generating an image when the allowance is nearly gone, or
promising approval links on a plan without them, wastes the user's time.

## Getting posts accepted first time

The loop never changes:

1. `account_profiles` for profile ids, character limits and `requires_media`
   (true means that profile rejects a post with no image or video).
2. `posts_validate` with the exact payload you intend to send.
3. If it returns errors, fix them and validate again. Do not skip ahead.
4. `posts_create`.

Success looks like:

```json
{ "status": "success", "message": "All validation checks passed. Ready to create." }
```

Otherwise you get `status: "error"` and an `errors` array naming each problem.

### What each platform demands

| Platform | Requires |
|---|---|
| Instagram, TikTok, Pinterest | an image or video |
| YouTube | a video, plus `platform_options.youtube.title` (max 100 chars) |
| Pinterest | a board id unless the profile has a default board; `platform_options.pinterest.title` is optional (max 100 chars, the start of the text is used without one) |
| WordPress | `platform_options.wordpress.title`, plus a body |
| X/Twitter | 280 chars, and no links unless the profile removes them automatically |
| LinkedIn (documents) | `platform_options.linkedin.document_title` (max 100 chars) for a PDF or carousel |

WordPress posts always need a title. The body can be the main `content` or
`platform_options.wordpress.content`, which wins when both are set, so put
long-form copy written for the blog there.

X counts characters the way X does: emoji and CJK characters count as 2, so aim
under 280 when a post has them. RobinReach checks that weighted count before
publishing and after auto-shorten.

LinkedIn takes up to 20 images per post, and alt text goes in
`platform_options.linkedin.alt_texts`, an array with one description per image in
image order (descriptions may contain semicolons; not used for carousels, PDFs or
video). The older `alt_text` string, split on semicolons, still works. Set
`platform_options.linkedin.carousal` to "1" to turn 2 or more images into one
swipeable PDF instead.

Character limits as the server reports them: X/Twitter 280, Bluesky 300, Threads
500, Pinterest 800, Google Business 1500, Instagram and TikTok 2200, LinkedIn
3000, Telegram 4096 (1024 once an image or video is attached), Facebook and
YouTube 5000, WordPress 50000. Read them from
`account_profiles` rather than trusting this table, since a profile can carry its
own limit.

Facebook colored-background posts cannot be set through the connector. Write them
as plain text with no media and say the background has to be applied in Facebook's
own composer.

Images made with AI carry a label on two networks: set
`platform_options.pinterest.ai_disclosures` to `["AI_MODIFIED"]` and
`platform_options.threads.is_made_with_ai` to true, and tell the user the post
will show it. Add `"SYNTHETIC_PERFORMER"` on Pinterest only when the user
confirms the image shows an AI-generated person.

Photos don't need resizing first: on Instagram, Facebook, X, Threads, Pinterest,
Telegram, Mastodon and Google Business Profile, a JPG, PNG or WebP photo up to
20 MB that is over the network's size limit, or in a format it refuses (WebP on
Instagram, Facebook, Threads and Google Business), is converted to JPEG when the
post publishes, and Instagram photos outside 3:4 to 1.91:1 are padded to fit.
GIFs keep their own limits.

Never guess ids. `pinterest_list_boards`, `youtube_list_playlists`,
`wordpress_list_categories` and `wordpress_list_tags` return the real ones.

Instagram Reels can carry music. `instagram_search_audio` searches Instagram's
music the way the composer's picker does (trending tracks when there is no
query), for Instagram profiles connected through Facebook (platform
`instagram`). Offer a few tracks with their title and artist, then pass the
chosen `audio_id` and `audio_download_url` as `platform_options.instagram.audio_id`
and `audio_download_url`.

A YouTube cover image (the post's thumbnail) works for Shorts as well as long
videos: RobinReach sets it once YouTube has finished processing the video, so
it can appear a few minutes after the upload.

### Times

`publish_time` is read in the **brand's** timezone, not yours and not UTC.
Sending `"2026-09-01 12:00"` for a brand set to Cairo stores 09:00 UTC and the
reply says "scheduled for September 1 at 9:00 AM UTC". Same moment, echoed back in
UTC. Confirm times to the user in the brand's timezone so they match the calendar
the user is looking at.

## Editing a post

`posts_update` **adds to** what is there. It does not replace.

- `media_urls` appends. Pass `replace_media: true` to swap media out.
  Pass `replace_media: true` to `posts_validate` as well, so the post is checked
  with only the new media.
- `labels` merges. Pass `replace_labels: true` to set the list exactly.

Sending `["alpha","beta"]` then `["gamma"]` leaves all three on the post. The same
call with `replace_labels: true` and `["delta"]` leaves only `delta`.

When validating a change to an existing post, pass `post_id` to `posts_validate`
so it accounts for media already attached. Without it, an Instagram post that
already has an image looks empty and fails for the wrong reason.

## Media

`media_search` returns names and URLs. It does **not** show you the picture.

`media_view` is the only way to see image content. Call it before writing a
caption for, or describing, any specific image. A file called `beach.jpg` is not
reliably a beach. It accepts up to 10 attachment ids at once; a single image came
back in about a second, and images run to several hundred kilobytes each, so ask
for the ones you need rather than the whole folder.

`media_folders` lists folders, and `media_search` can be scoped to one by name.

Bringing in new media:

- Public URL: `media_upload`, then poll `media_upload_status` for the final URL
  before using it in `media_urls`.
- Local file with no URL: `media_direct_upload_create`, PUT the raw bytes to the
  signed URL it returns (it expires within minutes), then
  `media_direct_upload_finalize`.
- Nothing to hand: `media_search_unsplash` for stock, crediting the photographer,
  or `media_generate_ai_image` to generate one. Check the AI image allowance in
  `account_status` first, since it is monthly and it does run out. There is a
  daily limit too: an answer with `error_type` "daily_limit_reached" means
  today's images are used up (RobinReach is working normally), so offer an
  Unsplash photo or to make the image tomorrow.
- PDFs: `media_upload` and `media_upload_from_chat` accept PDFs. A PDF in a
  LinkedIn post publishes as a document (LinkedIn must be the only network). Only
  PDF does; PowerPoint and Word files don't. Always set
  `platform_options.linkedin.document_title` (up to 100 characters) for a
  document or carousel, otherwise the PDF file name or first line is used.

`media_rename` renames a file; the new name follows it into posts, and for a PDF
it becomes the fallback document title. `media_delete` removes files for good:
confirm with the user first, naming the files. If a file is still used by a post
that hasn't gone out, nothing is deleted and the reply lists those posts; call
again with `force_delete: true` only after the user agrees.

`media_generate_ai_image` saves every image to the brand's RobinPixel folder,
and it shows in Recent images on the RobinPixel page, the same as an image made
there. Match the shape to where it will post with `image_format`: "1:1" for a
feed, "4:3" or "16:9" for landscape, "3:4" for portrait, "9:16" for Stories,
Reels and TikTok. Pass either `image_format` or the older `size`, never both.
`image_style` is realistic (the default), cartoon, anime, abstract, vintage or
futuristic, and `image_guidelines` (up to 1,000 characters) carries brand
colors, mood or things to avoid. Images come at standard resolution; for 2K or
4K, point the user to the RobinPixel page. Pass `post_id` to attach the image to
a post in the same call.

## Before anything irreversible

`posts_publish_now` sends the post to the live social accounts straight away.
There is no recall.

`posts_approve` can publish straight away too, when the post's time has just
passed.

`posts_delete`, `rss_delete`, `repurposing_delete`, `comment_automations_delete`
and `bio_blocks_delete` cannot be undone through the connector. A deleted post leaves the calendar and will not publish, and no tool
here brings it back. A deleted Bio Page block takes its click stats with it.

`connect_links_create` and `approval_links_create` return their URL **once**, at
creation. It cannot be retrieved again afterwards, by you or by the user, so hand
it straight over and say it will not be shown twice.

Show what is about to happen, in full, and get an explicit yes first. For a
publish that means showing the actual copy and the target profiles.

## Approvals

A post created with `post_status: "scheduled"` publishes at its time without
review, even when the brand has `require_post_approval` on. The API key acts with
an account admin's rights, and admins can schedule without approval in the
dashboard too.

To send a post to review instead, pass `post_status: "pending_approval"`. That
only works when `account_status` shows both `require_post_approval` and
`any_approver`. `any_approver` is also true when the brand only has an approval
link rather than a person who can approve. A pending post is waiting for review,
not scheduled, so say that rather than promising a publish time.

On Thrive and Scale, `posts_approve` and `posts_reject` decide a pending post the
way a reviewer would in the dashboard: `note` and `approver_name` are saved with
the decision and shown to the post's creator. Approving schedules the post for
its time, or publishes it at once if that time passed up to 15 minutes ago. When
it passed longer ago the call is refused: ask the user for a new time and pass it
as `new_publish_time`. Both are decisions on someone's review, so confirm first.

## When something is not working

Run the doctor. It separates failures that look identical from a chat window:

```bash
export ROBINREACH_API_KEY=your_key_here
node ~/.claude/skills/robinreach/driver.mjs doctor
```

Real output from a healthy account:

```
PASS initialize: robinreach v1.1.0, protocol 2025-06-18
PASS ping
PASS tools/list: 75 tools
PASS account_status: plan "<your plan>", N brand(s)
PASS account_profiles: N connected profile(s)
PASS GET /mcp/v1/messages: 405 (correct: no server-initiated stream)
```

It also does:

```bash
node ~/.claude/skills/robinreach/driver.mjs tools posts
node ~/.claude/skills/robinreach/driver.mjs schema posts_create
node ~/.claude/skills/robinreach/driver.mjs call account_status '{}'
```

Set `ROBINREACH_URL` when pointing anywhere other than `https://robinreach.com`.

| What you see | What it is |
|---|---|
| `401 Unauthorized: invalid or missing API key` | Key is wrong, revoked, or from another account. Generate a fresh one on the Integrations page in RobinReach. |
| `403 MCP access requires a Bloom or Thrive plan` | The plan has no connector access. Bloom, Thrive and Scale all do. The message omits Scale, but Scale works. |
| Connector attaches, every post fails | The account may have no connected social profiles. `account_profiles` confirms it. |
| A social profile stopped working | Reconnecting refreshes the same profile, so its posts and settings stay, and it works even at the profile limit. The user must sign in with the original account; a different one is refused. `account_profiles` shows `connected_by`, the person who connected it, so you can say who should reconnect. |
| Post "scheduled" but missing from the calendar | Almost always the wrong brand. Retry with an explicit `brand_id`. |
| ChatGPT truncates results or drops the connection | ChatGPT applies a tighter response size limit to custom connectors than Claude does. Accounts with many profiles hit it. Claude Web or Claude Desktop is the fuller experience. |

A GET on the connector URL returns 405 by design, because there are no server
initiated messages. A client retrying that GET in a loop is misconfigured, not
broken.

## Installing this skill

Put the `robinreach` folder, with `SKILL.md`, `driver.mjs` and `reference.md`
kept together, in one of these places:

- `~/.claude/skills/robinreach/` to have it everywhere.
- `<your project>/.claude/skills/robinreach/` to have it in one project only.

From wherever you unpacked it:

```bash
mkdir -p ~/.claude/skills && cp -r robinreach ~/.claude/skills/
```

Claude Code picks it up from either location with no further setup.

Claude Web and Claude Desktop take skills through their own Skills settings
rather than a folder. ChatGPT does not support Claude Skills at all; paste the
contents of this file into the project instructions or a custom GPT instead.

`reference.md` lists every tool by name, with its required arguments.

## Handling the key

The API key grants full control of the connected social accounts, including
publishing. Do not print it back into a chat, write it into a file the user did
not ask for, or send it anywhere other than the RobinReach endpoint.
