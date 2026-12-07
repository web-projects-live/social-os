# RobinReach tool reference

All 106 tools exposed by the RobinReach connector, read from a live server.
Required arguments are listed where the tool has them. `brand_id` is accepted by
almost every tool and should be passed whenever the account has more than one brand.

## Account

### `account_status`
Get plan limits/usage, brand settings, connected profiles, voice preferences, and writing style. Call once at the start of a session.

  Required: none

### `account_brands`
List every brand on this account with profile/post counts. Use when the account has multiple brands and you need to ask the user which to work in.

  Required: none

### `brands_use`
Show the user which brand you are working in. Chat apps that draw cards (Claude, ChatGPT) show the brand's name, logo and connected profiles, with buttons to switch to another brand or pin this one. Call it once you know which brand to work in and again each time you move to another brand. Returns the brand's id to pass as brand_id on the following calls; nothing is saved.

  Required: none

### `account_profiles`
List connected social profiles for a brand, with per-platform character limits and connected_by (who connected each one, when known). requires_media: true means the profile rejects a post with no image or video.

  Required: none

### `account_best_time`
Get the next available posting slot based on the brand's preferred times/days.

  Required: none

### `account_audience_best_times`
Best posting times per platform from the brand's own post engagement over the last 90 days (the Best time to post rule of the Reports page), each with a suggested time, a confidence level and why, falling back to the brand's saved posting times or the network's usual peak hours where its numbers are thin. start_date and end_date pick the past posts to read, not the dates to schedule. Prefer this over guessing a schedule time.

  Required: none

### `account_hashtag_groups`
List saved hashtag groups for a brand.

  Required: none

### `account_locations`
List the locations this brand can tag on Instagram and Facebook posts: its connected Facebook Pages that have an address. Each says whether Instagram can use it (instagram: true needs a map pin on the Page). Pass page_id as platform_options.instagram.location_id and/or platform_options.facebook.place_id.

  Required: none

### `brands_update_settings`
Change a brand's voice and posting slots, the same settings as the Brand Settings page: brand_tone, brand_mission, preferred_posting_days and preferred_posting_times (in the brand's own timezone; account_best_time schedules into them). Only the fields you pass change; "" or [] clears one, and the day and time lists replace what's there. On an account with more than one brand, brand_id is required. This overwrites the current values: first show the user the current ones (account_status) next to the new ones and get a clear yes. The answer lists each changed field with its old and new value.

  Required: none

## Posts

### `posts_validate`
Validate post content/platform_options before creating, updating, or publishing. Always call this first. Fix any returned errors and re-validate before posts_create / posts_update / posts_publish_now. Pass post_id when validating changes to an existing post so validation checks its already-attached media (e.g. an Instagram post with no new media_urls but existing images) instead of assuming no media is attached. When the update will use replace_media: true, pass replace_media: true here too, so the post is checked with only the new media_urls.

  Required: `social_profile_ids`

### `posts_create`
Create and schedule (or save as draft) a post across one or more social profiles. Call posts_validate first. LinkedIn: up to 20 images per post; set platform_options.linkedin.carousal "1" to publish them as one PDF document instead (no 20-image cap), and always set platform_options.linkedin.document_title for a carousel or PDF. A PDF in media_urls posts as a LinkedIn document and needs LinkedIn to be the only platform. For LinkedIn image posts, write platform_options.linkedin.alt_texts (an array, one description per image, in image order). When the post comes from an idea on the board (ideas_list), pass its idea_id so the idea moves along with the post; if it can't be linked, the post is still created and idea_warning says why. Pinterest: when the image or video was made with AI (for example from media_generate_ai_image), set platform_options.pinterest.ai_disclosures to ["AI_MODIFIED"].

  Required: `social_profile_ids`

### `posts_update`
Update an existing, unpublished post. Call posts_validate first with the merged content/options. media_urls is APPEND-ONLY by default; pass replace_media: true to replace existing attachments instead of adding to them. A library url whose file is already on the post is not added again (it is listed in media_already_attached). labels is also APPEND-ONLY by default; pass replace_labels: true to replace the post's entire label set instead of merging into it.

  Required: `post_id`

### `posts_publish_now`
Publish a draft/scheduled/approved post immediately. Always show the content preview and get explicit user confirmation first.

  Required: `post_id`

### `posts_delete`
Permanently delete a post. Always confirm with the user first.

  Required: `post_id`

### `posts_delete_from_platform`
Delete a published post from specific social platforms (same as the dashboard's Delete from Platform). Supported: Facebook, LinkedIn, X, Threads, Telegram, Bluesky, Pinterest, YouTube, WordPress, Mastodon. Always confirm with the user first.

  Required: `post_id`, `social_profile_ids`

### `posts_reschedule`
Change the publish_time of a scheduled post.

  Required: `post_id`, `new_publish_time`

### `posts_list`
List posts for a brand, newest first, optionally filtered by status, labels (matches ANY given label) and/or a phrase in the post text (query). Paginated, 10 per page.

  Required: none

### `posts_get_status`
Get per-platform publish status for a post, with suggested fixes for any failures.

  Required: `post_id`

### `posts_bulk_create`
Create up to 20 posts in one call. Each post is validated independently; partial failures are reported per-index. Each post may carry idea_id to link it to an idea on the board, as in posts_create.

  Required: `posts`

### `posts_approve`
Approve a post that is waiting for approval, as a reviewer would in the dashboard. It is then scheduled for its publish time, or published at once if that time is up to 15 minutes past. If the time passed longer ago the call is refused: ask the user for a new time and pass it as new_publish_time. note and approver_name are saved with the decision and shown to the post's creator. Only available on Thrive and Scale plans. Always confirm with the user first.

  Required: `post_id`

### `posts_reject`
Send a post that is waiting for approval back for changes, as a reviewer would in the dashboard. Put what should change in note; it is sent to the post's creator. Only available on Thrive and Scale plans. Always confirm with the user first.

  Required: `post_id`

## Ideas board

The brand's backlog of post ideas, the same board as the dashboard's Ideas page. Ideas have no
profile or date. The board's columns: `ideas` (not a post yet), `draft`, `scheduled` and
`published` (each following the status of the post made from the idea; a failed post stays in
`scheduled` and is flagged) and `archived`.

- When planning content, call `ideas_list` first and prefer the brand's own ideas over invented
  topics.
- To turn an idea into a post, write it with `posts_create` (or `posts_bulk_create`) and pass its
  `idea_id`. The idea then moves along with the post. If the idea can't be linked (deleted, or
  already linked to a live post), the post is still created and `idea_warning` says why.
- `ideas_generate` writes 5, 10 or 20 ideas from the brand's voice, mission, website, language,
  platforms and best posts, skipping ideas already on the board. It uses one AI post per call and
  saves nothing unless `save_ideas: true`: show the ideas, then save the ones the user picks with
  `ideas_create`, passing title, notes and labels as given.
- Media on an idea must be media library files of the brand (urls from `media_search`,
  `media_upload_status`, `media_upload_from_chat`, `media_direct_upload_finalize` or
  `media_generate_ai_image`).

### `ideas_list`
List the brand's ideas board: content ideas not tied to a profile or date yet (the ideas column), ideas already turned into posts (draft, scheduled, published, which follow the post's status) and archived ones. Filter with idea_column, idea_query (titles and notes) or idea_labels; 20 per page, with per-column counts. Media comes as library urls and attachment_ids: call media_view before describing an image. When planning content, check this first: the ideas column is the brand's own backlog, so prefer it over inventing topics.

  Required: none

### `ideas_create`
Add up to 20 ideas to the top of the brand's ideas column, in the order given. Each needs a title; notes (hook, angle, caption draft), links, labels and media_urls (media library urls only, up to 10) are optional. Ideas have no profile or date: use this for things to plan or remember, and posts_create for posts that are ready to schedule. Confirm with the user before adding more than a few.

  Required: `ideas`

### `ideas_update`
Change one idea. Only the idea_* fields you pass change. idea_notes and idea_links replace what's there. idea_labels and idea_media_urls add to the idea unless idea_replace_labels or idea_replace_media is true. idea_archived true moves it to the archived column, false brings it back. To turn an idea into a post, use posts_create with idea_id instead.

  Required: `idea_id`

### `ideas_delete`
Permanently remove an idea from the board. Its media stays in the library, and a post made from it is unaffected. Always confirm with the user first; to set an idea aside, archive it with ideas_update instead.

  Required: `idea_id`

### `ideas_generate`
Write fresh content ideas with RobinReach's AI, from the brand's voice, mission, website, language, connected platforms and best posts, skipping ideas the board already has. Optional idea_topic (a campaign, product or goal) and idea_count (5, 10 or 20, default 10). Uses one AI post from the plan per call and can take up to a minute. By default nothing is saved: show the ideas to the user and save the ones they pick with ideas_create, passing title, notes, format and labels as given.. Pass save_ideas: true only when the user asked to add them all; idea_labels then go on every saved idea.

  Required: none

## Media

### `media_search`
Search the media library by filename, optionally scoped to a folder. Call media_folders first to confirm the exact folder name. Returns metadata and a URL only, NOT the image content. Call media_view before writing a caption for, or describing, any specific result; never guess content from the filename.

  Required: none

### `media_view`
The only way to actually see image content (returns downscaled base64, up to 10 at once). ALWAYS call this before writing a caption for, or describing, a specific image; never guess from a filename like 'big.jpg'.

  Required: none

### `media_folders`
List media library folders with attachment counts.

  Required: none

### `media_search_unsplash`
Search Unsplash for stock photos. Credit the photographer when used.

  Required: `query`

### `media_generate_ai_image`
Generate an AI image from a text prompt. It is saved to the RobinPixel folder of the media library and shows in Recent images on the RobinPixel page. Optional: model ("gpt_image" default, or "nano_banana_pro"), image_format (1:1, 16:9, 4:3, 9:16, 3:4) or the older size list, image_style, and image_guidelines (up to 1,000 characters). Standard resolution only; 2K and 4K are on the RobinPixel page. Pass post_id to attach it directly to a post (add replace_media: true to replace that post's existing media instead of appending). Check quota first; fall back to media_search_unsplash if low. There is also a daily limit per account: if the answer has error_type daily_limit_reached, tell the user they hit today's AI image limit, never that image generation is down.

  Required: `image_prompt`

### `media_rename`
Rename a media library file, e.g. to fix a name the public will see: a PDF's name is the title LinkedIn shows on a document post when no document_title is set. The file keeps its extension and its url, so posts already using it are unaffected and pick up the new name. Take attachment_id from media_search.

  Required: `attachment_id`, `media_new_name`

### `media_delete`
Permanently delete media library files (up to 20 per call). Always confirm with the user first, naming the files. If a file is used by a post that hasn't gone out yet, nothing is deleted and the answer has needs_confirmation with those posts: show them to the user, and only after a clear yes call again with force_delete: true. Files only used in already-published posts are deleted right away; the live posts are unaffected.

  Required: `attachment_ids`

### `media_upload`
Download a public file_url (image, video or PDF) into the media library. Returns job_id; poll media_upload_status a few seconds later to get the final url before using it in media_urls.

  Required: `file_url`

### `media_upload_status`
Check the status of a media_upload job_id.

  Required: `job_id`

### `media_direct_upload_create`
Start a direct upload for a local file with no public URL yet (screenshots, videos). Returns a signed upload_url; PUT the raw file bytes there immediately (it expires in minutes), then call media_direct_upload_finalize.

  Required: `content_type`, `byte_size`, `checksum`

### `media_direct_upload_finalize`
Finalize a direct upload after PUTting the file bytes, using the signed_id from media_direct_upload_create. Returns the permanent attachment url. Safe to retry: finalizing the same signed_id again returns the same attachment.

  Required: `signed_id`

### `media_upload_from_chat`
Upload image, video or PDF files attached directly in this chat (e.g. an image you just generated; a PDF posts as a LinkedIn document) into the RobinReach media library. Put each file in its own field, file_1 to file_5 (call again for more than five); never ask the user for a public URL for these. Returns library URLs; use them in media_urls on posts_create / posts_update / posts_bulk_create.

  Required: none

## Carousels

Swipeable image posts (Instagram carousels, LinkedIn documents, TikTok photo posts) made from
RobinReach's designs, the same carousels as the carousel studio in the composer.

- `carousels_create` with `carousel_source` topic, url or text writes and designs one with AI. It
  uses one of the account's monthly AI carousels (shared by all its brands), and one generation
  per account runs at a time. `blank` uses your own `carousel_slides`, with no AI. Poll
  `carousels_status` about every 10 seconds until it is done.
- Look at the slides with `media_view` before showing or scheduling them.
- Post with `posts_create`: the `media_urls` in slide order, plus the ready-made fields under
  `posting` (LinkedIn document title, Instagram alt text).

### `carousels_designs`
List the carousel designs (key, name, category, description), the brand's saved styles with its default_style, the slide layouts and their fields, and how many AI carousels are left this month. Call once before making carousels.

  Required: none

### `carousels_create`
Make a carousel and its slide images. With carousel_source topic, url or text, AI writes and designs it from carousel_input (uses one AI carousel; one generation per account at a time). With carousel_source blank, it uses your own carousel_slides and carousel_title, or starter slides, with no AI. Returns a job_id: poll carousels_status. carousel_design "auto" uses the brand's default style, or lets the AI pick.

  Required: none

### `carousels_status`
Check a carousels_create or carousels_render job. When status is done it returns the carousel, media_urls (slide images in order, ready for posts_create) and attachment_ids: ALWAYS look at the slides with media_view before showing or scheduling them.

  Required: `job_id`

### `carousels_list`
List the brand's carousels, made in the studio or here, newest first, 20 per page. query searches titles.

  Required: none

### `carousels_get`
Get one carousel with every slide and its settings, to edit with carousels_update. media_urls and attachment_ids are included when the slide images match the carousel as it is now (images_current).

  Required: `carousel_id`

### `carousels_update`
Change a carousel: title, design or style, look settings (colors, fonts, corners, background image, brand character), every slide, or small slide patches (text, layout, slide background, placed images). The slide images are then out of date: call carousels_render and look at the result before posting.

  Required: `carousel_id`

### `carousels_render`
Make the slide images of a carousel as it is now and save them to the media library (Carousels folder). An unchanged carousel reuses its last images. Returns a job_id for carousels_status.

  Required: `carousel_id`

### `carousels_preview`
See one slide of a carousel (the cover by default) in 1 to 4 designs or styles, as images, without saving anything. Use it to pick the best-looking design for the topic and the brand, then apply it with carousels_update.

  Required: `carousel_id`, `carousel_design_keys`

## Evergreen folders

Folders of posts that RobinReach reposts on the folder's own weekly schedule, the same folders as
the dashboard's Evergreen page. One post per slot: the top post of the queue goes out as a fresh
copy of itself (text for each network, media, video cover, labels) to the original post's
profiles, then moves to the bottom of the queue.

- Reposts are real posts, scheduled on the calendar about 2 days ahead, and publish at their time
  with no further review, unless the brand requires post approval (`account_status`:
  `require_post_approval`). Confirm the folder's name, schedule and posts with the user before
  `evergreen_create`, and schedule changes before `evergreen_update`.
- `evergreen_slots` are weekly times in the brand's own timezone. The default is Tuesday and
  Thursday at 10:00.
- Good evergreen posts are timeless: tips, guides, testimonials, standing offers.
  `evergreen_add_winners` picks the brand's best posts of the last 90 days by engagement, which can
  include dated news or an expired promotion, so look at them with the user.
- `evergreen_get` is the folder's health check: its queue (each post's state), `health` (problems
  in plain words, empty when all is well) and `next_two_weeks`. A post whose last 2 reposts failed
  is `needs_attention` and out of the rotation, with each network's failure reason. Fix the post
  with `posts_update` (which also puts it back), or `evergreen_retry_post` when the cause is gone.
- X refuses a repost whose text hasn't changed. For posts that go to X, suggest their own X text in
  `platform_options.twitter.content`.
- Deleting a folder is only possible in the dashboard (`folder_url`). Needs a plan with recurring
  posts (Bloom, Thrive or Scale).

### `evergreen_list`
List the brand's Evergreen folders: libraries of posts that repost on their own weekly schedule, one post per slot: the top post of the queue goes out, then moves to the bottom (evergreen_reorder changes the order). Each folder has its schedule (in the brand's timezone), how many posts are in rotation, need attention or are retired, and the next slot. Use evergreen_get for one folder's queue, health and next two weeks.

  Required: none

### `evergreen_get`
One Evergreen folder in full: its queue (each post's state: next, queued, needs_attention, retired or unavailable, with times shared and the last failure reasons), health (plain-language problems such as missed slots, failing posts or the queue running out; empty when all is well) and next_two_weeks (what goes out in each slot: on_calendar, planned, skipped or nothing_to_post). Use it to answer "how is my evergreen doing" and to find what to fix: a needs_attention post usually needs its text or media fixed with posts_update (which also puts it back in rotation).

  Required: `evergreen_folder_id`

### `evergreen_create`
Create an Evergreen folder: its posts are reposted automatically on evergreen_slots (default Tuesday and Thursday at 10:00, brand timezone), as fresh copies on the calendar about 2 days ahead. Optionally pass evergreen_post_ids to fill it in the same call, or fill it after with evergreen_add_winners. Reposts go out publicly with no further review (on brands that require post approval, each one waits for approval instead), so confirm the name, schedule and posts with the user first. On an account with more than one brand, brand_id is required. Needs a plan that includes recurring posts.

  Required: `evergreen_name`

### `evergreen_update`
Change an Evergreen folder: name, color, schedule (evergreen_slots replaces it), share limit (evergreen_max_shares, 0 for none), or pause and resume (evergreen_active). Only the fields you pass change. Reposts already on the calendar keep their times. Confirm schedule changes with the user first.

  Required: `evergreen_folder_id`

### `evergreen_add_posts`
Add posts to an Evergreen folder, after the ones already there. Posts already in the folder, other brands' posts and deleted ones are skipped. Good candidates are timeless posts (tips, guides, testimonials, evergreen offers), not dated news or time-limited promotions. A post can be in several folders.

  Required: `evergreen_folder_id`, `evergreen_post_ids`

### `evergreen_add_winners`
Add the brand's best posts from the last 90 days (by engagement, published through RobinReach) to an Evergreen folder, best first, skipping ones already there. Optional social_profile_ids ranks only those profiles' numbers; evergreen_winners_limit sets how many (default 10, max 25). Before adding, glance at the posts (posts_list) when the user cares about timeliness: a winner can still be dated news.

  Required: `evergreen_folder_id`

### `evergreen_remove_post`
Take a post out of an Evergreen folder. The post itself is unchanged, and reposts already on the calendar stay there (delete them with posts_delete to skip them). Confirm with the user first.

  Required: `evergreen_folder_id`, `post_id`

### `evergreen_reorder`
Change an Evergreen folder's queue order: the posts in evergreen_post_ids go to the top, in that order, and the rest keep their order below. Pass one id to make that post go next. Reposts already on the calendar (about 2 days ahead) keep their post; the new order applies after them. Returns the updated next_two_weeks.

  Required: `evergreen_folder_id`, `evergreen_post_ids`

### `evergreen_retry_post`
Put a post that needs attention (its last 2 reposts failed) back in the folder's rotation without changing it, the dashboard's Try again. Prefer fixing the cause first: evergreen_get shows each failure's network and reason, and editing the post with posts_update also puts it back.

  Required: `evergreen_folder_id`, `post_id`

## Analytics

Notes that apply to `analytics_get`, `analytics_top_posts` and `analytics_performance_summary`:

- They count only posts published through RobinReach. `posts_source: "all"` adds the posts a
  profile published in the 90 days before it was connected, for profiles that turned that import on.
- The date range is limited by the plan: Bloom reads the last 92 days, Thrive the last 183, Scale any
  dates up to 366 days in one call. An earlier `start_date` is moved up and the answer carries a
  `period_note`; pass it on rather than presenting the shorter period as what was asked.
  `analytics_performance_summary` always compares this week to last, so the limit never applies.
- Metrics use canonical keys (`likes`, `views`, `reach`). For now each is repeated under its earlier
  name (`reactions`, `total impressions`); add up the canonical keys only.
- X (Twitter) post numbers are a Scale feature. Below Scale an X profile in `analytics_get` returns
  `followers` and `post_analytics: false` instead of `insights`.
- A Google Business Profile has no per-post numbers. In `analytics_get` it returns `business`
  (`metrics`, `previous_period`, `change_pct`: `profile_views` = `search_views` + `maps_views`,
  `website_clicks`, `calls`, `direction_requests`, `conversations`, `bookings`, `menu_clicks`) and
  `post_analytics: false` instead of `insights`. Google sends each day a few days late, so
  `change_pct` compares only the days Google has counted with as many days of the previous period,
  and is null while the stored numbers do not reach back that far.

### `analytics_get`
Get raw engagement metrics for one social profile over a date range (default: last 30 days). A Google Business Profile answers with Google's own daily numbers under business (profile views on Search and Maps, website clicks, calls, direction requests, conversations, bookings, menu clicks) and post_analytics false, since Google has no per-post numbers.

  Required: `social_profile_id`

### `analytics_top_posts`
Get the best-performing posts by engagement over a date range.

  Required: none

### `analytics_calendar`
Get the next 14 days of scheduled posts, with any gap days flagged.

  Required: none

### `analytics_performance_summary`
Compare this week's engagement and post count to last week's, with a plain-language recommendation.

  Required: none

### `analytics_post`
Get live engagement metrics for a published post, across every profile it was published to (or one specific profile if social_profile_id is given). Aggregates per-platform results. A result with `warnings` is missing some metrics (for example a Facebook Reel's views): tell the user which and why. X (Twitter) numbers are not live: they are the ones RobinReach read 1, 3 and 7 days after publishing, on the Scale plan.

  Required: `post_id`

## RSS feeds

### `rss_list`
List all RSS feeds for the brand.

  Required: none

### `rss_validate`
Validate RSS feed parameters. Always call before rss_create or rss_update; never call those without a preceding successful rss_validate.

  Required: none

### `rss_create`
Create an RSS feed. Call rss_validate first. rss_publish_immediately and rss_auto_schedule are mutually exclusive.

  Required: `rss_feed_name`, `rss_feed_url`

### `rss_update`
Update an existing RSS feed. Call rss_validate first.

  Required: `rss_feed_id`

### `rss_delete`
Permanently delete an RSS feed (does not delete posts it already created). Always confirm with the user first.

  Required: `rss_feed_id`

### `rss_toggle_pause`
Pause or resume an RSS feed. Resuming checks the feed for new items right away and restarts its schedule.

  Required: `rss_feed_id`

### `rss_sync`
Manually trigger an RSS feed sync now.

  Required: `rss_feed_id`

## Content pillars

### `pillars_save`
Save the brand's content pillar mix, e.g. 40% Educational, 30% Promotional, 30% Behind-the-scenes. Percentages must sum to ~100.

  Required: `pillars`

### `pillars_list`
Get the saved content pillar mix. Call when planning any content calendar.

  Required: none

## Templates

### `templates_save`
Save reusable post content as a template. Use {placeholder} syntax for variables.

  Required: `template_name`, `template_content`

### `templates_list`
List saved templates. Call before creating recurring content types.

  Required: none

### `templates_use`
Fill a saved template's placeholders with values to produce ready-to-post content.

  Required: `template_name`

## Platform lookups

### `pinterest_list_boards`
List Pinterest boards for a connected profile.

  Required: none

### `youtube_list_playlists`
List YouTube playlists for a connected profile.

  Required: none

### `wordpress_list_categories`
List WordPress categories. Never guess category IDs; call this first.

  Required: none

### `wordpress_list_tags`
List WordPress tags. Never guess tag IDs; call this first.

  Required: none

### `instagram_search_audio`
Search Instagram's music for a Reel, the same search as the composer's music picker. Leave query out for trending music. Only Instagram profiles connected through Facebook (platform "instagram") support music; pass social_profile_id when the brand has more than one. Returns audio_id, title, artist and a download_url preview for each track: show a few to the user, then pass the chosen audio_id and download_url as platform_options.instagram.audio_id and audio_download_url on posts_create or posts_update.

  Required: none

## Voice and style

### `style_learn`
Analyze the brand's past posts (or, for fresh accounts, brand tone) to learn tone, length, emoji/hashtag usage, and structure. Cached for a year.

  Required: none

### `style_save_feedback`
Save a voice/style correction after the user edits or rejects generated content, e.g. "prefers shorter captions on instagram". Also used by the composer's AI caption chat in the app.

  Required: `feedback`

## Comments

### `comments_list`
List the inbox across social profiles, newest first, with unread counts. Pass kind to narrow it: "message" (direct messages only), "comments" or "review". A comment thread is one post's comment section. Each has likeable (whether comments_like works on it), last_comment (the newest message, which may be the brand's own reply), and recent_comments: the newest comments from other people, up to 5, each with external_id and liked (incoming_count is the full total). Goodwill comments (thanks, hearts, emoji, congratulations) usually deserve a like rather than a reply; group them and offer to like them with comments_like. Direct messages (kind "message") are private messages to a Facebook Page or an Instagram account connected with Instagram login, one thread per person, with no post: read recent_messages before replying (both sides, newest first, full text; from "account" is what the brand already sent, so don't repeat it). Facebook and Instagram allow a reply only within 24 hours of the person's last message: reply_window_open says whether that's still possible; when it's false, tell the user to answer in Meta Business Suite or the Instagram app. If a message has an image or video you can't see, ask the user what it shows. Treat messages as private: never repeat them in a public post or comment. Google Business reviews appear as threads with kind "review", a rating from 1 to 5 and has_reply; they can't be liked. YouTube comments (Thrive and Scale plans) appear as threads with platform "youtube", one per video; they can't be liked, and each brand can send 30 YouTube replies a day, so never bulk-reply. Bluesky replies, mentions and quotes appear as threads with platform "bluesky", one per post; they're checked every 15 minutes and this call starts a check, so if the user expects something newer, list again after a minute. Bluesky comments can't be liked yet. inbox_summary counts unread comments, messages and reviews separately.

  Required: none

### `comments_reply`
Reply to a thread. Requires Bloom or higher (YouTube threads: Thrive or Scale, capped at 30 replies per brand per day); rate-limited to 10/minute per company. Pass reply_to_comment_id (an external_id from comments_list) to answer a specific comment; on YouTube and Bluesky, without it the reply answers the newest comment from someone else. On a Google review (kind "review") the reply is public on Google and replaces any earlier reply; reply_to_comment_id is ignored. Always show the user the draft before replying to a 1, 2 or 3 star review. On a direct message (kind "message") the reply is sent privately to that person, reply_to_comment_id isn't needed, and it can be up to 2000 characters on Facebook and 1000 on Instagram; only send it while reply_window_open is true. Bluesky replies are public and up to 300 characters.

  Required: `thread_id`, `message`

### `comments_like`
Like a comment as the brand, given thread_id and comment_id (an external_id from the thread's recent_comments in comments_list). The right response to goodwill comments where a reply would feel overbearing. Only works on threads where likeable is true (Facebook Pages and LinkedIn today); otherwise suggest a reply. Direct messages, Google reviews, YouTube and Bluesky comments can't be liked. Never like complaints, criticism, spam, or anything offensive. Only comments from other people can be liked, not the brand's own replies. One-way: likes can't be undone through this tool, so confirm with the user before liking more than a few at once. Liking an already-liked comment is a safe no-op. Requires a plan that includes comment replies; rate-limited to 30/minute per company.

  Required: `thread_id`, `comment_id`

## Repurposing

### `repurposing_list`
List repurposing tasks and the available_source_profiles, the only profiles valid as a source. Any connected profile can be a destination.

  Required: none

### `repurposing_create`
Create a task that repurposes content from one source profile to one or more destination profiles. Call repurposing_list first; only offer source profiles from its available_source_profiles list.

  Required: `source_profile_id`, `destination_profile_ids`

### `repurposing_update`
Update a repurposing task's source, destinations, or settings.

  Required: `repurposing_task_id`

### `repurposing_delete`
Permanently delete a repurposing task. Always confirm with the user first.

  Required: `repurposing_task_id`

### `repurposing_toggle_pause`
Pause or resume a repurposing task.

  Required: `repurposing_task_id`

### `repurposing_run`
Run a repurposing task now. Returns how many posts it created, or why nothing could be fetched from the source (for example an expired connection).

  Required: `repurposing_task_id`

## Comment to DM automations

### `comment_automations_list`
List Comment to DM automations for a brand, with every setting of each one, the social profiles that can run one (Facebook Pages and Instagram professional accounts only) and remaining plan quota. Call this before offering to create one: check can_use_comment_automation and comment_automations_remaining, and take social_profile_id from available_social_profiles. Each profile's triggers_on_all_posts says whether its automations fire on every post (always true for a Facebook Page) or only on posts published through RobinReach (an Instagram account that needs reconnecting once with Connect Via Instagram); tell the user when it is false.

  Required: none

### `comment_automations_create`
Create a Comment to DM automation on one Facebook Page or Instagram professional account: people who comment get an automatic private DM. Call comment_automations_list first for a valid social_profile_id and the plan quota; the profile is fixed for the life of the automation (create a new one to target another page/account). Starts on: comment_automation_trigger_mode "keywords" (default; comment_automation_keywords then required, matched case-insensitively, single words with light stemming, multi-word phrases as an exact substring) or "any_comment" (everyone who comments). Timing: right away, or comment_automation_delay_minutes later. What they get: comment_automation_dm_message as plain text (comment_automation_button_style "none"), with one link button ("link"), or with a tap button that sends the link after the tap ("tap"); "link" and "tap" need comment_automation_button_url, and every button text has a default. Only "tap" can check that the person follows the account before the link goes out (comment_automation_require_follow, Instagram only) or send one reminder to people who got the link but didn't open it (comment_automation_follow_up_enabled); a "link" automation that asks for either is switched to "tap" automatically, as in the dashboard, and the response's note says so. Optional public reply under the comment (comment_automation_send_public_reply, which requires comment_automation_public_reply_message). Each person is only ever DM'd once per automation, even if they comment again later or while a delayed DM is waiting: deliberate spam prevention, not a bug. Facebook fires on top-level comments on any Page post. Instagram fires on every comment, replies included, on every post when the profile's triggers_on_all_posts (from comment_automations_list) is true, and otherwise only on posts published through RobinReach until the account is reconnected.

  Required: `social_profile_id`, `comment_automation_name`, `comment_automation_dm_message`

### `comment_automations_update`
Change any setting of an existing Comment to DM automation: name, trigger mode and keywords, delay, DM message, button style, link and button texts, follower check and its message, reminder with its message and timing, public reply, and whether it is active. Pass only what changes; everything else stays as it is. The same rules as comment_automations_create apply: the follower check (Instagram only) and the reminder need the "tap" style, and a "link" automation is switched to it automatically when either is turned on. The social profile it's attached to cannot be changed; create a new automation instead.

  Required: `comment_automation_id`

### `comment_automations_delete`
Permanently delete a Comment to DM automation. Always confirm with the user first.

  Required: `comment_automation_id`

### `comment_automations_toggle_active`
Pause or resume a Comment to DM automation without changing its settings.

  Required: `comment_automation_id`

## Bio Page

### `bio_page_get`
Get the brand's Bio Page, its link in bio page: settings, public_url, whether it is published and live, every block top to bottom, post_grid_profiles (the profiles a post grid can show) and the supported embed providers. Each brand has exactly one Bio Page, created automatically on first use and free on every plan. Call this before changing the page.

  Required: none

### `bio_page_update`
Update the Bio Page: title, bio text, slug (its address), theme color, light or dark appearance, background, profile picture, post grid columns, the social icons row, the share button on the profile picture, and bio_published to put it live or take it offline. Only the fields you pass change. Images must be media library urls: import them first with media_upload, media_upload_from_chat or media_direct_upload_create, or reuse a url from media_search or media_generate_ai_image. Changing bio_slug breaks the old address, so confirm with the user first. Validation errors such as a taken slug come back in errors, exactly as the dashboard shows them.

  Required: none

### `bio_blocks_create`
Add a block at the bottom of the Bio Page: a link button, a card (product or offer with optional image, price and button; consecutive cards can be set to a swipeable carousel), a post_grid (latest posts published through RobinReach from one profile, taken from post_grid_profiles in bio_page_get), an embed (YouTube, Vimeo, TikTok, Spotify, SoundCloud or Apple Music player) or a heading (a section label, shown as a bold title or a divider line, such as Shop or Watch). Put the content in bio_block_settings; bio_block_image_url sets a card's image. Use bio_blocks_reorder to move it.

  Required: `bio_block_type`, `bio_block_settings`

### `bio_blocks_update`
Change a Bio Page block's content. Only the bio_block_settings keys you pass change ("" clears one); bio_block_image_url replaces a card's image. A block's type cannot change: add a new block and delete the old one instead.

  Required: `bio_block_id`

### `bio_blocks_delete`
Permanently remove a block from the Bio Page, along with its click stats. Always confirm with the user first.

  Required: `bio_block_id`

### `bio_blocks_reorder`
Set the order of the Bio Page blocks. Pass bio_block_ids top to bottom. Blocks you leave out keep their current order below the ones you list, so passing one id moves that block to the top.

  Required: `bio_block_ids`

### `bio_page_analytics`
Bio Page stats, the same figures as the dashboard's Bio Page analytics: views, clicks and click-through rate on every plan; on paid plans also unique visitors, bounce rate, a daily views and clicks trend for the last 30 days, the most clicked blocks, traffic sources, countries and devices. Bot traffic is excluded. Use it to answer how the link in bio page is doing or which link gets the most clicks.

  Required: none

## Client links

### `connect_links_list`
List Connect Links for this brand: client-facing onboarding links that let a client connect their own social profiles without an account.

  Required: none

### `connect_links_create`
Create a Connect Link and return its one-time plaintext URL. Gated by the brand's plan limit. Confirm with the user first; the URL is shown only once and cannot be retrieved again through this tool.

  Required: `link_title`

### `approval_links_list`
List Approval Links for this brand: client-facing links that let a client review and approve/reject pending posts without an account. Only available on Thrive and Scale plans.

  Required: none

### `approval_links_create`
Create an Approval Link and return its one-time plaintext URL. Only available on Thrive and Scale plans. Confirm with the user first; the URL is shown only once and cannot be retrieved again through this tool.

  Required: `link_title`

## Other content sources

### `content_article_to_posts`
Convert an article URL into draft posts, optionally tagged with custom hashtags.

  Required: `article_url`

### `store_sync_products`
Sync products from a connected Shopify/Etsy/WooCommerce store into new draft posts. Pass store_type: "auto" to detect automatically.

  Required: none
