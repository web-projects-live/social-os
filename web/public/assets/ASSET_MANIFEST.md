# FL Raves Visual Asset Manifest (`web/public/assets/`)

Use these static brand assets across the GitHub Pages Public Media Kit (`/`), Link-in-Bio Hub (`/#/links/fl-raves`), and social/OG templates.

## Brand Color Tokens (Matched to Visual Kit)
- **Obsidian Base:** `#07090F` (page background)
- **Card Surface:** `#0F1420` (glass/dark panels with subtle `1px solid rgba(0, 240, 255, 0.15)`)
- **Electric Cyan:** `#00F0FF` (primary accent, active pills, CTA glow)
- **Hot Magenta:** `#FF1E8E` (secondary highlight, promo code badges)
- **Acid Green:** `#39FF14` (live status dots, verified metrics accent)

## File Placement Guide
| Filename | Aspect Ratio | Intended Usage |
| :--- | :--- | :--- |
| `hero-banner.jpg` | 16:9 | Full-bleed Hero background on `/` (`object-cover object-right`). Place headline, regional tagline, and CTA buttons in the left 55% dark negative space with a subtle left-to-right gradient scrim on mobile. |
| `logo-mark.jpg` | 1:1 | Top navbar emblem (rounded-xl), browser favicon / Apple touch icon (generate resized icons if needed), and fallback event placeholder artwork. |
| `profile-avatar.jpg` | 1:1 | Circular avatar for `/#/links/fl-raves`, mobile nav drawer, and Media Kit intro badge. |
| `partner-portrait.jpg` | 4:5 | Two-column "Partner With Me / Promoter Credentials" section on `/` (paired with verified stats from `v_public_fl_portfolio_stats` and print Media Kit button). |
| `fl-regions-banner.jpg` | 16:9 | Atmospheric header strip above the Orlando / Tampa / Miami regional event filter tabs. |
| `kandi-culture-accent.jpg` | 4:3 | Visual card for the "Community, Kandi Trades & Road-Trip Crew" highlight block. |
| `og-background.jpg` | 16:9 | Default `og:image` / `twitter:image` meta tag and dark section texture backdrop. |
| `story-template-bg.jpg` | 9:16 | Background canvas for any downloadable/generated weekly FL lineup graphic or Story card preview. |

## Implementation Notes for Claude Code
1. Reference assets using Vite's `import.meta.env.BASE_URL` (e.g., `` `${import.meta.env.BASE_URL}assets/hero-banner.jpg` ``) so all image paths resolve cleanly on GitHub Pages subpaths.
2. Add `loading="lazy"` to below-the-fold images (`fl-regions-banner.jpg`, `kandi-culture-accent.jpg`, `partner-portrait.jpg`), and `fetchPriority="high"` to `hero-banner.jpg`.
