# FL Raves Mission Control — Claude.ai Live Artifact prompt

Paste the prompt below into a new Claude.ai chat that has both the **Supabase** and **RobinReach** connectors enabled. Claude builds a private, live artifact you can bookmark. It runs on your Claude subscription; no Anthropic API key is involved.

Before you paste: connect Supabase to the `social-os` project and RobinReach to your account (OAuth in Claude.ai's connector settings).

---

```text
Build me a private live artifact called "FL Raves Mission Control" that reads live data through my Supabase and RobinReach connectors every time it opens, with a Refresh button. It is a dashboard only: it never publishes, schedules, deletes or sends anything.

Look & feel: dark neon. Background #07090F, cards #0F1420 with a 1px border rgba(0,240,255,0.15), primary accent electric cyan #00F0FF, highlights hot magenta #FF1E8E, live/OK dots acid green #39FF14. Mobile-first, one column on a phone, two on desktop.

Data (Supabase, brand slug 'fl-raves' only; resolve its brands.id first):
1. Radar highlights: events in the next 365 days with promo_status in ('shortlisted','pitch_drafted','pitched','approved','active_promo'), grouped by region (central_fl, tampa_bay, south_fl, north_fl), soonest first, max 5 per region. Show title, artists, venue, city, date, tier, status pill, and my promo code if set.
2. This week's Event Journey: journey_milestones for fl-raves with completed = false and due_date within the next 7 days, ordered by due_date, showing phase, action_summary and the event title. Overdue items in magenta.
3. Radiate pulse: count of radiate_feed rows with digested = false in the last 24h, split by signal_type when set, plus the 5 newest messages (sender name hidden, text truncated to 120 chars).
4. Voice RAG: count of active voice_memory rules for fl-raves, how many have reinforcement_count >= 2, and how many of those are not yet synced_to_robinreach.
5. Draft pipeline: draft_lineage counts for fl-raves by status, plus the 5 most recent with category, status and created_at.
6. Inbox: count of unhandled inbox_events for fl-raves.

Data (RobinReach):
7. Comment-to-DM slots: number of comment automations in use out of 10 (Bloom plan), with a meter that turns magenta at 9 and 10.
8. Upcoming RobinReach drafts and scheduled posts for my FL Raves brand (next 7 days), showing date, profiles and the first line of the caption.

If a query fails or a connector is unavailable, show that card in an error state with the reason instead of breaking the whole artifact. Never display API keys, tokens or ntfy topics.
```

---

Tips:
- Bookmark the artifact. Reopening it re-runs the queries.
- Card 7 needs the RobinReach tool that lists comment automations; if Claude can't find one, it should say so on the card.
