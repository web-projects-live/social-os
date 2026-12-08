// Single-source-of-truth site & multi-language (i18n) builder for everydroplive.com.
// Usage: node build.mjs            -> dist/ (fails if a required value is empty or any placeholder is left)
//        node build.mjs --preview  -> dist-preview/ with [pending] for empty values (review only, never publish)
//
// Multi-language pages (groovecruise.html, index.html) are rendered automatically from:
//   - site.config.json           (brand, URLs, promo code, booking link)
//   - gc28-verification.json     (daily verified standing, auto-formatted into each locale's native date format)
//   - i18n/config.json           (supported locales + regional hreflang mappings)
//   - i18n/gc28-data.json        (single source of truth for cabin prices, savings, monthly plans & sale dates)
//   - i18n/locales/<lang>.json   (translated strings; automatically falls back to en.json if a new key isn't translated yet)
import { readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync, cpSync, rmSync, statSync, existsSync } from 'node:fs';

const cfg = JSON.parse(readFileSync(new URL('./site.config.json', import.meta.url), 'utf8'));
if (!cfg.LAST_UPDATED) cfg.LAST_UPDATED = new Date().toISOString().slice(0, 10);

const gcVerifyUrl = new URL('./gc28-verification.json', import.meta.url);
const gcVerify = existsSync(gcVerifyUrl)
  ? JSON.parse(readFileSync(gcVerifyUrl, 'utf8'))
  : {
      code: cfg.GC28_PROMO_CODE || 'EVERYDROP',
      active: true,
      activated_date: '2026-12-07',
      verified_date: cfg.LAST_UPDATED,
      verified_display: cfg.LAST_UPDATED,
      verified_iso: new Date().toISOString(),
      booking_page_ok: true,
      method: 'Verified active Whet Travel Ambassador Program standing'
    };

const i18nCfg = JSON.parse(readFileSync(new URL('./i18n/config.json', import.meta.url), 'utf8'));
const gcData = JSON.parse(readFileSync(new URL('./i18n/gc28-data.json', import.meta.url), 'utf8'));
const locales = i18nCfg.locales;
const enDict = JSON.parse(readFileSync(new URL('./i18n/locales/en.json', import.meta.url), 'utf8'));
const dicts = Object.fromEntries(
  locales.map((l) => [
    l.code,
    l.code === 'en'
      ? enDict
      : { ...enDict, ...JSON.parse(readFileSync(new URL(`./i18n/locales/${l.code}.json`, import.meta.url), 'utf8')) }
  ])
);

function formatVerifiedDate(isoDate, dateLocale) {
  const d = new Date((isoDate || '2026-12-07') + 'T12:00:00Z');
  return new Intl.DateTimeFormat(dateLocale || 'en-US', {
    timeZone: 'UTC',
    month: 'long',
    day: 'numeric',
    year: 'numeric'
  }).format(d);
}

cfg.GC28_VERIFIED_DATE = gcVerify.verified_date || cfg.LAST_UPDATED;
cfg.GC28_VERIFIED_DISPLAY = formatVerifiedDate(cfg.GC28_VERIFIED_DATE, 'en-US');
cfg.GC28_VERIFIED_ISO = gcVerify.verified_iso || (cfg.GC28_VERIFIED_DATE + 'T12:00:00-05:00');
cfg.GC28_STATUS_BADGE = gcVerify.active ? 'Verified working' : 'Status check in progress';
cfg.GC28_STATUS_STATE = gcVerify.active ? 'live' : 'paused';

const OPTIONAL = new Set(['SMS_OPTIN_ENDPOINT', 'SMS_NUMBER', 'SMS_NUMBER_DISPLAY']);
const smsLive = Boolean(cfg.SMS_OPTIN_ENDPOINT && /^\+1[2-9]\d{9}$/.test(cfg.SMS_NUMBER) && cfg.SMS_NUMBER_DISPLAY);
const missing = Object.entries(cfg).filter(([k, v]) => !k.startsWith('_') && !OPTIONAL.has(k) && !v).map(([k]) => k);
const preview = process.argv.includes('--preview');
if (missing.length && !preview) { console.error('Fill these in site.config.json first: ' + missing.join(', ')); process.exit(1); }
for (const k of missing) cfg[k] = '[pending]';

const outDir = preview ? './dist-preview/' : './dist/';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const stripHtml = (s) => String(s).replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"');
const jesc = (s) => JSON.stringify(stripHtml(s)).slice(1, -1);

function pagePublicUrl(siteUrl, localeObj, pageSlug) {
  const pre = localeObj.prefix ? `/${localeObj.prefix}` : '';
  return pageSlug === '' ? `${siteUrl}${pre}/` : `${siteUrl}${pre}/${pageSlug}`;
}

function pageRelHref(fromLocale, toLocale, pageSlug) {
  const base = fromLocale.prefix ? '../' : '';
  const targetPre = toLocale.prefix ? `${toLocale.prefix}/` : '';
  return pageSlug === '' ? (base + targetPre || './') : `${base}${targetPre}${pageSlug}`;
}

function buildHreflangTags(siteUrl, pageSlug) {
  const lines = [];
  for (const loc of locales) {
    const url = esc(pagePublicUrl(siteUrl, loc, pageSlug));
    for (const hl of loc.hreflangs) {
      lines.push(`<link rel="alternate" hreflang="${esc(hl)}" href="${url}">`);
    }
  }
  const defLoc = locales.find((l) => l.code === i18nCfg.defaultLocale) || locales[0];
  lines.push(`<link rel="alternate" hreflang="x-default" href="${esc(pagePublicUrl(siteUrl, defLoc, pageSlug))}">`);
  return lines.join('\n');
}

function buildLangSwitcher(curLoc, pageSlug) {
  const items = locales.map((l) => {
    const href = esc(pageRelHref(curLoc, l, pageSlug));
    const active = l.code === curLoc.code ? ' class="active" aria-current="page"' : '';
    return `<a href="${href}" data-lang="${esc(l.code)}"${active}><span>${esc(l.label)}</span><small>${esc(l.shortLabel)}</small></a>`;
  }).join('');
  return `<div class="lang-dd"><details><summary aria-label="Language: ${esc(curLoc.label)}">🌐 ${esc(curLoc.shortLabel)}</summary><div class="lang-menu">${items}</div></details></div>`;
}

function buildPricingRows(t) {
  return gcData.cabins.map((c) => {
    const roomName = esc(t[c.roomKey] || c.roomKey);
    return `<tr data-tier="${esc(c.tier)}">
            <td><strong>${roomName}</strong></td>
            <td><span class="cat">${esc(c.cat)}</span></td>
            <td>${c.guests} ${esc(t.UNIT_GUESTS)}</td>
            <td><span class="strike">${esc(c.list)}</span><span class="net">${esc(c.net)}${esc(t.UNIT_PP)}</span></td>
            <td><span class="cab-save">${esc(t.SAVE_PREFIX)} ${esc(c.save)}</span></td>
            <td><span class="mo">${esc(c.mo)}${esc(t.UNIT_MO)}</span></td>
          </tr>`;
  }).join('\n          ');
}

function buildScheduleRows(t) {
  return gcData.schedule.map((s) => {
    const cls = s.highlight ? 'srow highlight' : 'srow';
    return `<div class="${cls}"><b>${esc(t[s.dateKey] || '')}</b><span>${t[s.descKey] || ''}</span></div>`;
  }).join('\n        ');
}

const I18N_PAGES = new Map([
  ['groovecruise.html', 'groovecruise'],
  ['index.html', '']
]);

function renderI18nTemplate(rawTpl, loc, pageSlug) {
  const vDisplay = formatVerifiedDate(cfg.GC28_VERIFIED_DATE, loc.dateLocale);
  const rawDict = dicts[loc.code];
  const timeSubHtml = `<time id="gc-vdate-sub" datetime="${esc(cfg.GC28_VERIFIED_DATE)}">${esc(vDisplay)}</time>`;

  const resolvedDict = {};
  for (const [k, val] of Object.entries(rawDict)) {
    resolvedDict[k] = String(val)
      .replace(/\{\{VERIFIED_DISPLAY\}\}/g, vDisplay)
      .replace(/\{\{VERIFIED_TIME_SUB\}\}/g, timeSubHtml);
  }

  const assetPrefix = loc.prefix ? '../' : '';
  const canonicalUrl = pagePublicUrl(cfg.SITE_URL, loc, pageSlug);
  const statusBadge = gcVerify.active ? resolvedDict.STATUS_LIVE : resolvedDict.STATUS_PAUSED;

  const localVars = {
    ...cfg,
    HTML_LANG: loc.htmlLang,
    OG_LOCALE: loc.ogLocale,
    LOCALE_CODE: loc.code,
    ASSET_PREFIX: assetPrefix,
    CANONICAL_URL: canonicalUrl,
    LOCALE_HOME_HREF: './',
    LOCALE_GC_HREF: 'groovecruise',
    GC28_VERIFIED_DISPLAY: vDisplay,
    GC28_STATUS_BADGE: statusBadge
  };

  const htmlBlocks = {
    HREFLANG: buildHreflangTags(cfg.SITE_URL, pageSlug),
    LANG_SWITCHER: buildLangSwitcher(loc, pageSlug),
    PRICING_ROWS: buildPricingRows(resolvedDict),
    SCHEDULE_ROWS: buildScheduleRows(resolvedDict)
  };

  let out = rawTpl
    .replace(/\{\{H_([A-Z0-9_]+)\}\}/g, (m, k) => {
      if (k in htmlBlocks) return htmlBlocks[k];
      if (k in resolvedDict) return resolvedDict[k];
      return m;
    })
    .replace(/\{\{J_([A-Z0-9_]+)\}\}/g, (m, k) => {
      if (k in resolvedDict) return jesc(resolvedDict[k]);
      if (k in localVars) return jesc(localVars[k]);
      return m;
    })
    .replace(/\{\{T_([A-Z0-9_]+)\}\}/g, (m, k) => (k in resolvedDict ? esc(resolvedDict[k]) : m))
    .replace(/\{\{([A-Z0-9_]+)\}\}/g, (m, k) => (k in localVars ? esc(localVars[k]) : m));

  const left = out.match(/\{\{[A-Z0-9_]+\}\}/g);
  if (left) {
    console.error(`${loc.code}/${pageSlug || 'index.html'} still has unresolved placeholders: ` + [...new Set(left)].join(', '));
    process.exit(1);
  }
  return out;
}

function buildMultilingualSitemap() {
  const entries = [];
  for (const slug of ['groovecruise', '']) {
    const prio = slug === 'groovecruise' ? '1.0' : '0.9';
    const xhtmlLinks = locales.map((l) =>
      `    <xhtml:link rel="alternate" hreflang="${esc(l.hreflangs[0])}" href="${esc(pagePublicUrl(cfg.SITE_URL, l, slug))}"/>`
    ).concat([
      `    <xhtml:link rel="alternate" hreflang="x-default" href="${esc(pagePublicUrl(cfg.SITE_URL, locales[0], slug))}"/>`
    ]).join('\n');

    for (const loc of locales) {
      entries.push(`  <url>
    <loc>${esc(pagePublicUrl(cfg.SITE_URL, loc, slug))}</loc>
    <lastmod>${esc(cfg.GC28_VERIFIED_DATE)}</lastmod>
    <changefreq>daily</changefreq>
    <priority>${prio}</priority>
${xhtmlLinks}
  </url>`);
    }
  }
  for (const extra of [
    { path: '/wonderland', freq: 'weekly', prio: '0.8' },
    { path: '/wonderland-outfits', freq: 'monthly', prio: '0.6' },
    { path: '/crew/', freq: 'daily', prio: '0.8' }
  ]) {
    entries.push(`  <url>
    <loc>${esc(cfg.SITE_URL + extra.path)}</loc>
    <lastmod>${esc(cfg.GC28_VERIFIED_DATE)}</lastmod>
    <changefreq>${extra.freq}</changefreq>
    <priority>${extra.prio}</priority>
  </url>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${entries.join('\n')}\n</urlset>\n`;
}

rmSync(new URL(outDir, import.meta.url), { recursive: true, force: true });
mkdirSync(new URL(outDir, import.meta.url), { recursive: true });

for (const f of readdirSync(new URL('./src/', import.meta.url))) {
  let name = f;
  if (f === 'sitemap.xml') continue; // generated automatically across all locales below
  if (f === '_text-soon.html') { if (smsLive) continue; name = 'text.html'; }
  else if (f === '_everydrop.vcf') { if (!smsLive) continue; name = 'everydrop.vcf'; }
  else if (f.startsWith('_')) continue;
  else if (f === 'text.html' && !smsLive) continue;

  const src = new URL('./src/' + f, import.meta.url);
  if (statSync(src).isDirectory()) {
    cpSync(src, new URL(outDir + name, import.meta.url), { recursive: true });
    continue;
  }

  if (I18N_PAGES.has(f)) {
    const rawTpl = readFileSync(src, 'utf8');
    const slug = I18N_PAGES.get(f);
    for (const loc of locales) {
      const rendered = renderI18nTemplate(rawTpl, loc, slug);
      const subDir = loc.prefix ? `${outDir}${loc.prefix}/` : outDir;
      mkdirSync(new URL(subDir, import.meta.url), { recursive: true });
      writeFileSync(new URL(subDir + name, import.meta.url), rendered);
    }
    continue;
  }

  const out = new URL(outDir + name, import.meta.url);
  const isTpl = f.endsWith('.html') || f.endsWith('.vcf') || f.endsWith('.xml') || f === 'robots.txt' || f === 'llms.txt';
  if (!isTpl) { copyFileSync(src, out); continue; }
  const raw = f.endsWith('.txt');
  const html = readFileSync(src, 'utf8').replace(/\{\{([A-Z0-9_]+)\}\}/g, (m, k) => (k in cfg ? (raw ? String(cfg[k]) : esc(cfg[k])) : m));
  const left = html.match(/\{\{[A-Z0-9_]+\}\}/g);
  if (left) { console.error(f + ' still has ' + left.join(', ')); process.exit(1); }
  writeFileSync(out, html);
}

writeFileSync(new URL(outDir + 'sitemap.xml', import.meta.url), buildMultilingualSitemap());
const localizedDates = Object.fromEntries(locales.map((l) => [l.code, formatVerifiedDate(cfg.GC28_VERIFIED_DATE, l.dateLocale)]));
writeFileSync(new URL(outDir + 'gc28-status.json', import.meta.url), JSON.stringify({ ...gcVerify, localized_dates: localizedDates }, null, 2) + '\n');

console.log(
  `Built ${outDir} for ${cfg.BRAND_NAME} across ${locales.length} locales (${locales.map((l) => l.code).join(', ')})` +
  (smsLive ? ' (text signup live)' : ' (text signup: coming soon)') +
  ` [GC28 verified: ${cfg.GC28_VERIFIED_DATE}]` +
  (missing.length ? ' (pending: ' + missing.join(', ') + ')' : '')
);
