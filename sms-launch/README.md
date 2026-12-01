# everydroplive.com

Static site for Every Drop. Edit `site.config.json` and `src/`, then push to main: `.github/workflows/deploy-site.yml` runs `node build.mjs` and deploys `dist/` to GitHub Pages (custom domain everydroplive.com, set in repo Settings > Pages).

While `SMS_OPTIN_ENDPOINT` is empty, `text.html` is the "coming soon" page (`src/_text-soon.html`) with no form. Fill it in once Twilio and the Supabase opt-in function are live to publish the real signup form.

DNS steps: `docs/everydroplive-dns.md`.
