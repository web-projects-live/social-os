# everydrop Texts: signup, journeys and launch

Our own version of the Laylo-style text signup (Celine Orlando uses Laylo), with one thing Laylo doesn't give fans: they pick what they get.

## What a fan sees

1. On everydroplive.com/text they tap what they're into: topics (ticket drops, free tickets, crew meetups, this weekend roundup), sounds and regions. Picking nothing in a group means all of it.
2. One big button, **Text JOIN to (407) …**, opens their messaging app with the text already written, e.g. `JOIN: ticket drops, house, orlando`. They hit send. That text is their opt-in.
3. Seconds later they get the welcome text with the everydrop contact card (logo, name, number) and a private link to change their picks.
4. On a computer, they type their number instead, get one "reply YES" text, and the welcome follows their YES.
5. They only ever get alerts that match their picks, as often as their alert picks call for, never before 10 AM or after 7:30 PM Eastern.

## Journeys (all wording lives in `sms_journey_texts`; nothing sends until John approves each one)

| When | Text |
| --- | --- |
| They text JOIN or START | `welcome` (MMS with the contact card and their picks link) |
| Web signup | `confirm` ("reply YES"), then `welcome` after YES |
| Already in and texts JOIN with new picks | `prefs_saved` |
| Already in and texts JOIN/PICKS | `already` (new picks link) |
| HELP / STOP | answered by the provider's own keyword handling (`sms_config.provider_handles_keywords`); we record them. Set it false to use our `help` / `stopped` texts instead. |
| Anything else they text | saved as a reply for John; no auto-answer |
| Alerts | a row in `sms_campaigns` (topic, sounds, regions, words, link; the link is sent as a tracked everydroplive.com/go/sms-<id> short link). John approves it (`approved_at`), then `?action=send` with `dry_run:false`. A dry run first shows how many people match. |

## Switches (all off until launch)

- Site: `text.html` stays "coming soon" until `SMS_OPTIN_ENDPOINT`, `SMS_NUMBER` and `SMS_NUMBER_DISPLAY` are all set in `sms-launch/site.config.json`. The contact card (`everydrop.vcf`) is published at the same time.
- Database: `sms_config.enabled = false` holds every text; each journey text needs `approved = true`.
- Function: no provider secrets, no sending.

## Launch checklist

1. Telnyx (chosen Dec 5, 2026): account, number and messaging profile, standard 10DLC brand with the EIN, Low Volume Mixed campaign approved. Every answer and the full order of steps: `docs/telnyx-registration-pack.md`.
2. Number: try a spelled local number first, e.g. 407-EVR-DROP (407-387-3767).
3. Apply migration `034_sms_program.sql`; deploy function `sms` (no JWT check: it's called by the public page and the provider).
4. Secrets: `SMS_PROVIDER`, the provider's keys, `SMS_PUBLIC_URL` = `https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/sms`.
5. Point the number's incoming-message webhook to `SMS_PUBLIC_URL?action=inbound`.
6. John approves each journey text; set `sms_config.enabled = true`.
7. Fill the three site config values and push; apply the terms/privacy launch patch at the same time.
8. Test with John's phone: JOIN with picks, welcome + card arrives, picks link works, STOP, START.

## Cost check (official pricing pages, read Dec 4, 2026; carrier fees add about $0.003-0.005 per text)

- Telnyx: $0.004/SMS, $0.015/MMS, $1/mo number.
- SignalWire: $0.00415/SMS, $0.02/MMS, $0.50/mo number.
- Twilio: $0.0083/SMS, $0.022/MMS, $1.15/mo number.
- Welcome texts are MMS (they carry the contact card); alerts are plain SMS.
