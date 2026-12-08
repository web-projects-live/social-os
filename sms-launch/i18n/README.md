# Multi-Language (`i18n`) Single-Source Architecture

All 8 language versions of `everydroplive.com` (`en`, `es`, `pt`, `fr`, `de`, `nl`, `ko`, `ja`) build from **one master HTML template per page** so nothing ever drifts out of sync:

1. **Change a price, cabin tier, or sale date once:** Edit `sms-launch/i18n/gc28-data.json` → `node build.mjs` updates all 8 languages automatically.
2. **Change the promo code or booking link once:** Edit `GC28_PROMO_CODE` or `GC28_BOOKING_URL` in `sms-launch/site.config.json` → updates all 8 languages, JSON-LD blocks, `llms.txt`, and `sitemap.xml`.
3. **Daily verification recency:** `.github/workflows/verify-gc28-code.yml` updates `gc28-verification.json` every morning at 6:15 AM ET, automatically formatting the date natively across all 8 languages (`December 8, 2026`, `8 de diciembre de 2026`, `8 de dezembro de 2026`, `8 décembre 2026`, `8. Dezember 2026`, `8 december 2026`, `2026년 12월 8일`, `2026年12월8日`) and pinging IndexNow for all localized URLs.
4. **Adding or editing copy:**
   - Update `sms-launch/i18n/locales/en.json` (and `src/groovecruise.html` or `src/index.html` if adding a new `{{T_KEY}}` / `{{H_KEY}}` / `{{J_KEY}}`).
   - Run `node sync-i18n.mjs --check` to check key parity, or `GEMINI_API_KEY=... node sync-i18n.mjs --translate` to auto-translate any newly added keys across all 7 non-English locales in one step.
   - Even before `--translate` is run, `build.mjs` safely falls back to `en.json` for any brand-new key so deployments never break.
