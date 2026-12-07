# free-finds ($0 ways into Florida shows)

Deployed on Supabase zskqjwwcyczezouglzmi as edge function `free-finds` (inline deploy, NOT from the social-os repo:
this session could not push to GitHub). Source of truth for now: index.ts in this folder. Copy into
social-os/supabase/functions/free-finds/ + a migration when someone can push.

Tables (migrations `free_finds`, `free_finds_config`, applied Dec 4 2026):
- free_finds: one row per find (key = source:id). kind free_tier|free_rsvp|free_entry|no_cover|giveaway; status open|gone|unknown.
- free_watch: Eventbrite organizers to check (seed: Celine Orlando 84855780433).
- free_config: push on/off, push_regions {central_fl}, push_days_ahead 21, quiet hours 22-9 ET.
- free_runs: per-run results, 14 days.
Cron `everydrop-free-finds` 47 * * * * -> POST ?action=scan (token from notif_config).
Push goes to the everydrop app subscribers (app_push_subs), once per find.
