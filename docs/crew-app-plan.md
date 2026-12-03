# everydrop crew app (everydroplive.com/crew)

A public PWA the crew installs to follow Florida shows and, later, talk with the crew without an Instagram account. Separate from John's private app at /app.

## Phase 1: Florida show feed and weekend alerts (built Dec 2, 2026)
- Page: `sms-launch/src/crew/` (static, deployed with the site). Filters: tonight, this weekend, next 7 days, all; Orlando, Tampa Bay, Miami, North FL; search.
- Data: Edge Function `crew` (`?action=shows`) reads `drops` with the service role and returns listing fields only, and only rows whose every source is in `crew_app_config.public_sources` (19hz, Techno Airlines, Insomniac, Ticketmaster). Instagram, Radiate and EDMTrain data never reach it.
- Install: Android install button; iPhone tip (Share, Add to Home Screen).
- Alerts: opt-in web push, one a week (Thursday 5 PM ET, cron `everydrop-crew-weekly`), filtered by the regions picked. Stores only the push subscription and regions (`crew_push_subs`). Off switch deletes the row. `crew_app_config.alerts_enabled` pauses all sends.

## Phase 2: crew sign-in
- Supabase Auth email magic link (free tier sends a few emails an hour on the built-in mailer; switch to a custom SMTP such as Resend's free tier before launch).
- Crew profile: display name, home region, sounds. 18+ confirmation and Terms acceptance at sign-up (the person ticks it).
- Saves "going" on shows; RSVP counts shown as totals only.
- Phone sign-in by text code (Supabase Auth phone OTP through Twilio), turned on once the Twilio texting registration is approved. Build the profile keyed on the auth user, not on email, so a phone login slots in without rework.

## Phase 3: crew chat
- Supabase Realtime on a `crew_messages` table, RLS: signed-in, non-banned members read and post; one room per region plus a main room.
- Moderation: report a message, John (and later mods) remove messages and ban members; rate limit posts; no images at first; links only from members older than a week.
- Free tier fits early numbers (200 concurrent Realtime connections, 500 MB database).

## Public data rule
Only public listing info is shown. Fan data stays private; no raw IPs.

## Welcome email (built Dec 2, off until approved)

- New crew signups get one welcome email from John Carraway <john@everydroplive.com>, replies go to that address. Function `crew-mail` (cron every 15 min), log in `crew_mail_log` (one welcome per email, ever).
- Unsubscribe: footer link to everydroplive.com/unsubscribe.html plus a one-click List-Unsubscribe header. It sets every crew_signups row for that email to unsubscribed.
- Goes live when all are true: Joel approves the copy, a Resend account with everydroplive.com verified (DNS at Porkbun), `RESEND_API_KEY` secret set, `crew_app_config.mail_postal` filled (CAN-SPAM mailing address), `welcome_enabled` = true.
- Resend free tier: 3,000/month, 100/day; `mail_daily_cap` is 90. Crew app sign-ins (phase 2) will reuse the same welcome.

**Live Dec 3, 2026:** copy approved, footer address set, `welcome_enabled = true`, sender `John Carraway <john@mail.everydroplive.com>` (verified Resend domain), reply-to john@everydroplive.com, `RESEND_API_KEY` set in Supabase. First welcome sent to the one existing signup.
