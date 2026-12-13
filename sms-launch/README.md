# everydroplive.com

Static site for everydrop. Edit `site.config.json` and `src/`, then push to main: `.github/workflows/deploy-site.yml` runs `node build.mjs` and deploys `dist/` to GitHub Pages (custom domain everydroplive.com, set in repo Settings > Pages).

While `SMS_OPTIN_ENDPOINT` is empty, `text.html` is the "coming soon" page (`src/_text-soon.html`) with no form. Fill it in once Twilio and the Supabase opt-in function are live to publish the real signup form.

DNS steps: `docs/everydroplive-dns.md`.

## Link-in-bio page (`/bio-preview`, later `/bio`)

`src/bio-preview/index.html` + `src/linkpage/bio.{css,js}`. The page reads the `bio` Supabase Edge Function (`supabase/functions/bio`), which builds it from:

- `public.bio_sections`: sections top to bottom (`position`, `active`, `title`, `settings`). Kinds: crew, socials, shows, links, codes, products, guestlist, instagram, embed, text. See `supabase/migrations/063_bio_page.sql` for each kind's settings.
- `public.crew_promoted` (+ `drops`): the shows. `bio_blurb`, `bio_code`, `bio_code_note`, `bio_discount` (confirmed discounts only), `bio_image` (poster at its own shape), `bio_position`, `bio_hide`. Past shows drop off by themselves.
- `public.go_links`: every button. A show uses `bio-<x>` / `bio-<x>-info` when the row exists, else the crew app's `crew-<x>` codes. Inactive codes hide their button.
- Instagram: latest posts on RobinReach profile 30385, cached 30 min in `public.bio_cache`.

To go live at `/bio`: copy `src/bio-preview/index.html` over `src/bio/index.html`, and point go_links row `bio` at `https://everydroplive.com/bio`.
