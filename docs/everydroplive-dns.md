# everydroplive.com on GitHub Pages

Repo: web-projects-live/social-os (a personal-account project site). Checked against GitHub Docs "Managing a custom domain" and "Verifying your custom domain", Dec 1, 2026.

## Step 1, safe now (publishes nothing): verify the domain
1. GitHub, your profile Settings > Pages > Add a domain > everydroplive.com.
2. GitHub shows a TXT record. Add it at your registrar:
   - Type TXT, Host `_github-pages-challenge-web-projects-live`, Value: the code GitHub shows.
3. Back on GitHub, click Verify. Keep this record forever; it stops anyone else using the domain on GitHub Pages.

## Step 2, only when you say go live
1. Repo Settings > Pages: Source = GitHub Actions; Custom domain = everydroplive.com, Save. (Add the domain here before the records below.)
2. At the registrar, delete any default "parking" A/CNAME records for @ and www, then add:

| Type | Host | Value |
|---|---|---|
| A | @ | 185.199.108.153 |
| A | @ | 185.199.109.153 |
| A | @ | 185.199.110.153 |
| A | @ | 185.199.111.153 |
| AAAA | @ | 2606:50c0:8000::153 |
| AAAA | @ | 2606:50c0:8001::153 |
| AAAA | @ | 2606:50c0:8002::153 |
| AAAA | @ | 2606:50c0:8003::153 |
| CNAME | www | web-projects-live.github.io |

   (Some registrars want the full name, e.g. `www.everydroplive.com`, or a trailing dot on the CNAME value.)
3. Wait up to 24h, then tick Enforce HTTPS in repo Settings > Pages.

## Notes for the build
- The repo deploys with a custom Actions workflow, so GitHub ignores a CNAME file; the domain lives in repo Settings > Pages. `src/CNAME` is kept only for a branch-based deploy.
- Pages on GitHub Free needs the repo public (it is today).
- Vite `base` must be `/` once the custom domain is live (not `/social-os/`).
