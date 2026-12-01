# Every Drop texts: Twilio A2P 10DLC registration pack

Paste-ready copy for Twilio's brand and campaign forms. Brand: Every Drop (@everydroplive, everydroplive.com, set Dec 1, 2026); it must match `BRAND_NAME` in `site.config.json` so the pages and texts agree. Fill the other `{{…}}` fields too. Submit only after `/text`, `/terms` and `/privacy` are live at public URLs, because reviewers open them.

## Before you start

- **Brand type:** no EIN → Sole Proprietor (one campaign, one number, about 3,000 texts/day across carriers). Have an EIN (e.g. an LLC) → Low-Volume Standard. Twilio verifies a Sole Proprietor brand by texting a code to your own mobile.
- **Name on the registration:** a Sole Proprietor brand registers with your legal first and last name; Twilio uses that name as the brand name by default and also accepts a DBA. Texts and the website must "clearly relate to" the brand name. So either register the brand name as a Florida fictitious name (DBA) first, or expect the registration to show your legal name while the public pages use the brand name and John Carraway. Source: Twilio Direct Sole Proprietor Registration Overview and "Gather the Required Business Information", read Dec 1, 2026.
- **Fees (Twilio docs, Dec 1, 2026; confirm in console):** $4.50 one-time brand fee; $15 campaign vetting; monthly campaign fee per an older Twilio page: $2 Sole Prop, $1.50 Low Volume Mixed, $10 Standard. Plus per-message and carrier fees.
- **Timeline:** campaign vetting is manual, up to 5 business days for standard use cases; contact Twilio Support if still in progress after 10.
- **Number:** a local Florida 10-digit number on a Messaging Service, with Advanced Opt-Out turned on and these opt-out keywords added: STOP, STOPALL, QUIT, END, REVOKE, OPTOUT, CANCEL, UNSUBSCRIBE. Opt-in keywords: START, YES, UNSTOP, JOIN. Help: HELP, INFO.

## Website fields

- **Website:** https://everydroplive.com
- **Opt-in page (public, no login):** https://everydroplive.com/text.html
- **Privacy Policy:** https://everydroplive.com/privacy.html
- **Terms:** https://everydroplive.com/terms.html

## Campaign use case

Marketing (Sole Proprietor brands get Twilio's single Sole Proprietor use case; use the same description).

## Campaign description

> Every Drop is a Florida live music community and event promotion brand run by John Carraway, covering EDM, rock, hip-hop and other shows. Subscribers opt in on our website to receive recurring marketing texts about concerts, festivals, club nights, afters and community meetups in the Florida regions and genres they choose, with ticket links and promo codes. Subscribers can reply to messages and a person reads replies daily. Messages are sent only between 10 a.m. and 7:30 p.m. recipient local time, up to 8 per month. Subscribers must be 18 or older.

## Message flow / opt-in description

> Users opt in on our public web form at https://everydroplive.com/text.html. They enter their mobile number, choose regions and interests, confirm they are 18 or older, and tick a separate, unchecked consent checkbox that reads: "Yes, text me about Florida shows, festivals, afters and crew meetups from Every Drop. I agree to receive recurring automated marketing texts at the number above. Consent is not a condition of any purchase. Msg frequency varies, up to 8 msgs/month. Msg & data rates may apply. Reply HELP for help, STOP to opt out. See Terms and Privacy." with links to our Terms and Privacy Policy. After submitting, they receive a confirmation text and must reply YES before any marketing message is sent. Opt-in is never required to use the website or buy tickets. We store the consent wording, timestamp, page URL, IP address and the YES reply as proof of consent.

## Sample messages

1. `Every Drop: Reply YES to confirm texts about FL shows & afters. Up to 8 msgs/mo. Msg & data rates may apply. Reply HELP for help, STOP to opt out.`
2. `Every Drop: Tampa crew! {{ARTIST}} hits {{VENUE}} Sat 3/14. Tix + my code {{CODE}}: https://everydroplive.com/go/{{CODE}} Reply STOP to opt out`
3. `Every Drop: Orlando afters confirmed for Fri after the show. Details + RSVP: https://everydroplive.com/e/{{SLUG}} Reply STOP to opt out`
4. `Every Drop: Crew meetup before {{EVENT}} Sat at 7pm, public spot near the main gate. Reply if you're in. STOP to opt out`
5. `Every Drop: You're unsubscribed and won't get more texts. Reply START to rejoin.`

(Before submitting, replace the `{{…}}` placeholders in samples 2 to 4 with a realistic example show. Reviewers prefer concrete samples.)

## Fixed replies

- **Help:** `Every Drop texts: FL shows, afters & crew meetups. Help: johncarrawaymusic@gmail.com. Up to 8 msgs/mo. Msg & data rates may apply. Reply STOP to opt out.`
- **Opt-out confirmation:** sample 5 above (no marketing).
- **Welcome after YES:** `Every Drop: You're in! Texts come by 7:30pm, max 8/mo. Join the crew chat: {{CREW_CHAT_URL}} Reply STOP to opt out`

## Campaign checkboxes

- Embedded links: **yes** (ticket and event links).
- Embedded phone numbers: **no**.
- Age-gated content: **no** (subscribers confirm 18+; texts don't promote alcohol, tobacco or drugs).
- Direct lending / affiliate marketing: **no**. (Promo codes are for event tickets, not lead selling.)

## Things that commonly cause rejection here

- Opt-in page not public, or consent box pre-ticked.
- Brand name in the samples doesn't match the brand on the website.
- Privacy policy missing the no-sharing statement for mobile opt-in data.
- Samples mentioning alcohol, drugs or gambling.

Not legal advice. Florida allows $500 per violating text, so a short review of the consent wording by a TCPA lawyer before the first marketing send is worth considering.
