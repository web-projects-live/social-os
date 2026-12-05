# everydrop Texts: Telnyx 10DLC registration pack

Paste-ready answers for Telnyx's brand and campaign forms (Messaging > 10DLC in the Telnyx portal). Prepared Dec 5, 2026, for a **standard brand with an EIN**. Replaces `twilio-registration-pack.md`.

## Where it stands (Dec 5, 2026)

- Brand (DBA everydroplive) submitted by John about 1:30 AM ET Dec 5; review takes up to 48 hours.
- Number: **+1 321-878-2739** (321-TRU-CREW, Cocoa Beach rate center), on messaging profile **"everydrop crew"** (id 4001a244-fa38-4441-a42e-834e556157eb), API V2.
- Inbound webhook saved on that profile: `https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/sms?action=inbound`.
- The `sms` function and tables are live with texts off (`sms_config.enabled = false`), and every journey text is unapproved.
- The profile's Keywords tab (STOP/START/HELP replies) is still empty: fill it with the approved wording below once John OKs it.
- Site changes to publish before the campaign submit: `site.config.json` now has the number and endpoint, so `/text` builds as the live signup page; the crew app's "Your alerts" has the phone box and consent wording.

## Order of steps

1. **John:** EIN from the IRS (free, online). Keep the confirmation letter (CP575); the brand must match it exactly.
2. **John:** open the Telnyx account and add funds. Telnyx may ask to verify identity before numbers can be bought.
3. Done: number +1 321-878-2739.
4. Done: messaging profile "everydrop crew" with the inbound webhook and API V2.
5. Fill `SMS_NUMBER`, `SMS_NUMBER_DISPLAY`, `SMS_OPTIN_ENDPOINT` in `sms-launch/site.config.json` and publish, so `/text`, `/terms` and `/privacy` are live. **Reviewers open these pages; submit the campaign only after they're up.** Texts stay off until `sms_config.enabled` is true.
6. Brand form below. Fee: $4.50 one time.
7. Campaign form below. Fee: $15 per review (each resubmission is another $15), then the monthly campaign fee.
8. After approval (usually a few business days): assign the number to the campaign, set the Supabase secrets, John approves the journey texts, turn texts on, test with John's phone.

**Stop before every fee, terms box and final submit for John's yes.**

## New-EIN warning

The brand check matches the EIN and legal name against IRS-based records. A brand-new EIN can come back "Unverified" for the first few weeks. If that happens: wait and resubmit, or appeal ($11) with the CP575 letter. Use exactly the name and address from the EIN application.

## Brand form (standard brand)

| Field | Answer |
| --- | --- |
| Entity type | Private Profit (sole proprietor with an EIN registers here, not as "Sole Proprietor") |
| Legal company name | Exactly as on the EIN letter (for a sole proprietor this is usually John's legal personal name) |
| Brand / display name (DBA) | everydrop |
| EIN | From the EIN letter (John types it) |
| EIN issuing country | United States |
| Address | Exactly the address used on the EIN application |
| Website | https://everydroplive.com |
| Vertical | Entertainment |
| Support email | john@everydroplive.com |
| Support phone | John's mobile (not the Telnyx number) |
| Stock symbol / exchange | None (not public) |
| Optional vetting ($41.50) | Skip. Not needed at this size. |

## Campaign form

**Use case:** Low Volume Mixed, sub-use cases Marketing and Account Notification. $1.50/mo. It suits up to roughly 1,500 fans getting the same alert in one day. Past that, register a Marketing campaign ($10/mo).

**Campaign description**

> everydrop is a Florida live music community and event promotion brand run by John Carraway. Subscribers opt in to receive recurring marketing texts about concerts, festivals, club nights and crew meetups, limited to the topics, music styles and Florida regions they pick, with ticket links and promo codes. Subscribers also get a welcome text with our contact card and a private link to change their picks. Up to 8 messages per month, sent only between 10 a.m. and 7:30 p.m. Eastern. Subscribers must be 18 or older. Replies are read by a person.

**Message flow / call to action**

> Users opt in on our public page https://everydroplive.com/text (no login). They tap the topics, sounds and regions they want, then tap a button that opens their messaging app with a prefilled text such as "JOIN: ticket drops, house, orlando" addressed to our number; sending that text is their opt-in. Next to the button the page shows: "By texting JOIN to [number], you confirm you're 18 or older and agree to get recurring automated marketing texts from everydrop about the things you picked. Consent is not a condition of any purchase. Up to 8 msgs/month. Msg & data rates may apply. Reply HELP for help, STOP to cancel." with links to Terms and Privacy. On a computer, users instead enter their mobile number, tick an unchecked 18+ box and an unchecked consent box with the same disclosure, and must reply YES to a confirmation text before anything else is sent. Members of our free crew app (https://everydroplive.com/crew) can also turn on texts under "Your alerts": they enter their mobile number and tick an unchecked box with the same disclosure, then must reply YES to a confirmation text before any alert is sent. Opt-in is never required to buy tickets or use the site. We store the consent text, time, page and (web only) IP address. Terms: https://everydroplive.com/terms.html Privacy: https://everydroplive.com/privacy.html

**Sample messages** (wording John approves before launch; links are tracked everydrop short links)

1. `everydrop: you're in! You'll get ticket drops and free tickets for house in Orlando. Save our card so you know it's us. Change picks anytime: https://everydroplive.com/text?t=… Up to 8 msgs/mo, msg & data rates may apply. Reply HELP for help, STOP to cancel.`
2. `everydrop: Wasteland Orlando tickets go up Friday at noon. Grab yours before the price jump: https://everydroplive.com/go/sms-12 Reply STOP to cancel.`
3. `everydrop free tickets: Celine Orlando has free GA for Saturday's house night while they last. Claim yours: https://everydroplive.com/go/sms-13 Reply STOP to cancel.`
4. `everydrop: crew meetup before Zoolu on Sat at 6pm by the main gate. Reply IN if you're coming. Reply STOP to cancel.`
5. `everydrop Texts: reply YES to get Florida show alerts you picked. Up to 8 msgs/mo. Msg & data rates may apply. Reply HELP for help, STOP to cancel.`
6. `everydrop crew deal: Zoolu Mardi Gras 2027. everydrop crew discount. Code EVERYDROP https://everydroplive.com/go/crew-zoolu Reply STOP to cancel.`
7. `everydrop: 6 shows this weekend around Orlando for you, like Seth David at Celine. See them: https://everydroplive.com/go/sms-crew-weekend Reply STOP to cancel.`

Samples 6 and 7 are made up to show the format (the code in 6 is only used once Disco approves it). Campaign-form samples must be at most 1,024 characters each; Telnyx asks for at least 2.

**Keywords and replies**

| Field | Answer |
| --- | --- |
| Opt-in keywords | JOIN, START, YES |
| Opt-in message | Sample 1 (welcome) |
| Opt-out keywords | STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT, OPTOUT, REVOKE |
| Opt-out message | `everydrop: you're unsubscribed and won't get more texts. Reply START to rejoin.` |
| Help keywords | HELP, INFO |
| Help message | `everydrop Texts: Florida show alerts you picked, up to 8 msgs/mo. Help: john@everydroplive.com. Msg & data rates may apply. Reply STOP to cancel.` |

**Attributes**

| Question | Answer |
| --- | --- |
| Subscriber opt-in | Yes |
| Subscriber opt-out | Yes |
| Subscriber help | Yes |
| Embedded links | Yes (everydroplive.com short links only, no public URL shorteners) |
| Embedded phone numbers | No |
| Number pooling | No |
| Direct lending | No |
| Affiliate marketing | No (we never share or buy opt-in lists) |
| Age-gated content | No (alerts are event tickets; signup itself requires 18+) |

## Supabase secrets after approval

John adds these himself in Supabase (Edge Functions > Secrets); never paste a key in chat:

- `SMS_PROVIDER=telnyx`
- `TELNYX_API_KEY` (Telnyx portal: API Keys, Create API Key)
- `TELNYX_MESSAGING_PROFILE_ID=4001a244-fa38-4441-a42e-834e556157eb`
- `TELNYX_FROM_NUMBER=+13218782739`
- `TELNYX_PUBLIC_KEY` (Telnyx portal: Keys & Credentials, Public Key; used to check webhook signatures)
- `SMS_PUBLIC_URL=https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/sms`

The profile's Keywords tab has STOP/START/HELP reply boxes. Fill them with the opt-out, opt-in and help messages above once John approves them, and keep `sms_config.provider_handles_keywords = true` so the function doesn't send a second reply.

## Launch switch (after the campaign is approved and the number is assigned to it)

1. John approves the journey and crew texts (`sms_journey_texts.approved`).
2. Text JOIN from John's phone; check the welcome arrives and the crew app shows it.
3. `update sms_config set enabled = true where id = 1;`
4. Send the "reply YES" texts held for anyone who signed up early: POST `sms?action=release_held` with the x-everydrop-token header.

## Costs (Telnyx pages read Dec 4 and 5, 2026)

One time: $4.50 brand + $15 campaign review. Monthly: about $1 number + $1.50 campaign + about $0.0084 per alert text and $0.024 per welcome text with the card, carrier fees included. About $9/mo at 100 fans, $36 at 500. Full comparison: the "everydrop texting providers: cost comparison" doc.
