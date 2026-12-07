---
name: official-forms
description: Local-only form-filling template for promoter applications, tax/onboarding forms, and registrations. Zero hardcoded PII; requires ZDR endpoints and stops before final submit.
---

# Official Forms & Applications (Local-Only Template)

Use this skill **only** when John explicitly asks to prepare or fill an official form (promoter rep application, onboarding form, W-9/tax portal, SMS registration, etc.).

> [!CAUTION]
> **STRICT SECURITY & PRIVACY RULES:**
> 1. **Zero Data Retention (`zdr: true`) ONLY:** Run form-filling sessions ONLY on models with `provider: {zdr: true}` (never free endpoints, never logged endpoints).
> 2. **ZERO Hardcoded Legal PII:** Do NOT store John's legal name, DOB, street address, phone number, SSN, or EIN in this file, `USER.md`, `MEMORY.md`, or repo files. Ask John in-session or read from a strictly local untracked file outside the repo when needed, and never repeat sensitive IDs back verbatim in summaries.
> 3. **Dedicated Local Browser Only:** Use a dedicated Chrome profile on `localhost` CDP (`127.0.0.1`) with **no saved credit cards** and only the needed sign-ins.
> 4. **Always Stop Before Final Submit:** Fill fields and pause **before** clicking Submit, Sign, Pay, or Confirm so John reviews and clicks the final button himself. Never type passwords or SSNs on his behalf.

## Placeholder Profile Template
Fill only the fields the specific form actually asks for, asking John in-session for any bracketed legal fields:

- **Stage / Promoter Name:** `John Carraway`
- **Brand:** `everydrop` (`@everydroplive`)
- **Website:** `https://everydroplive.com`
- **Promoter Email:** `johncarrawaymusic@gmail.com` / `john@everydroplive.com`
- **Legal Name:** `[ASK_JOHN_IN_SESSION — NEVER_SAVE_TO_MEMORY]`
- **Date of Birth:** `[ASK_JOHN_IN_SESSION — NEVER_SAVE_TO_MEMORY]`
- **Mailing Address:** `[ASK_JOHN_IN_SESSION — NEVER_SAVE_TO_MEMORY]`
- **Phone Number:** `[ASK_JOHN_IN_SESSION — NEVER_SAVE_TO_MEMORY]`
- **Tax ID / SSN / EIN:** `[JOHN_ENTERS_DIRECTLY_IN_BROWSER]`

## Pre-Submit Checklist
1. Verify current session uses `zdr: true` (no logging, no training).
2. Confirm every entered field matches John's exact provided values (never guess).
3. Take/describe a screenshot or summary of filled fields (redacting sensitive IDs) and **stop before the final submit/payment button** for John to complete manually.
4. Keep `private-archive/promoter-application/` private and never commit it to `social-os`.
