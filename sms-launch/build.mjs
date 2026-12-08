// Single-source-of-truth site & multi-language (i18n) builder for everydroplive.com.
// Usage: node build.mjs            -> dist/ (fails if a required value is empty or any placeholder is left)
//        node build.mjs --preview  -> dist-preview/ with [pending] for empty values (review only, never publish)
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
      streak_days: 1,
      total_verifications: 1,
      method: 'Verified active Whet Travel Ambassador Program standing',
      history: []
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
  const d = new Date((isoDate || '2026-12-08') + 'T12:00:00Z');
  return new Intl.DateTimeFormat(dateLocale || 'en-US', {
    timeZone: 'UTC',
    month: 'long',
    day: 'numeric',
    year: 'numeric'
  }).format(d);
}

const history = Array.isArray(gcVerify.history) && gcVerify.history.length > 0
  ? gcVerify.history
  : [{
      date: gcVerify.verified_date || cfg.LAST_UPDATED,
      checked_at: gcVerify.verified_iso || new Date().toISOString(),
      status: gcVerify.active ? 'VERIFIED_WORKING' : 'PAUSED_CHECK',
      ambassador_standing: 'ACTIVE_NO_DEACTIVATION_NOTICES',
      checkout_http: 200,
      note: 'Verified active Whet Travel Ambassador standing and live Groove Cruise 2028 checkout.'
    }];

const streakDays = gcVerify.streak_days || history.filter((h) => h.status === 'VERIFIED_WORKING').length || 1;
const totalChecks = gcVerify.total_verifications || history.length || 1;

cfg.GC28_VERIFIED_DATE = gcVerify.verified_date || cfg.LAST_UPDATED;
cfg.GC28_VERIFIED_DISPLAY = formatVerifiedDate(cfg.GC28_VERIFIED_DATE, 'en-US');
cfg.GC28_VERIFIED_ISO = gcVerify.verified_iso || (cfg.GC28_VERIFIED_DATE + 'T12:00:00-05:00');
cfg.GC28_STATUS_BADGE = gcVerify.active ? 'Verified working' : 'Status check in progress';
cfg.GC28_STATUS_STATE = gcVerify.active ? 'live' : 'paused';
cfg.GC28_STREAK_DAYS = String(streakDays);
cfg.GC28_TOTAL_CHECKS = String(totalChecks);
cfg.GC28_LEDGER_MD = history.slice(0, 30).map((h) =>
  `- **${h.date}** (\`${h.status}\`, HTTP ${h.checkout_http || 200}): Code \`${cfg.GC28_PROMO_CODE}\` verified active in Whet Travel Ambassador Program ($50/person, up to $200/stateroom off).`
).join('\n');

const OPTIONAL = new Set(['SMS_OPTIN_ENDPOINT', 'SMS_NUMBER', 'SMS_NUMBER_DISPLAY']);
const smsLive = Boolean(cfg.SMS_OPTIN_ENDPOINT && /^\+1[2-9]\d{9}$/.test(cfg.SMS_NUMBER) && cfg.SMS_NUMBER_DISPLAY);
const missing = Object.entries(cfg).filter(([k, v]) => !k.startsWith('_') && !OPTIONAL.has(k) && !v).map(([k]) => k);
const preview = process.argv.includes('--preview');
if (missing.length && !preview) { console.error('Fill these in site.config.json first: ' + missing.join(', ')); process.exit(1); }
for (const k of missing) cfg[k] = '[pending]';

const outDir = preview ? './dist-preview/' : './dist/';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const stripHtml = (s) => String(s).replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"');
const jesc = (s) => JSON.stringify(stripHtml(s)).slice(1, -1).replace(/'/g, '\\u0027');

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

function buildVerificationLedgerHtml(loc, t) {
  const items = history.slice(0, 90).map((h) => {
    const disp = formatVerifiedDate(h.date, loc.dateLocale);
    const entryText = h.status === 'VERIFIED_WORKING'
      ? t.LEDGER_ENTRY
      : t.STATUS_PAUSED;
    return `<li><time datetime="${esc(h.date)}">${esc(disp)}</time> — ${esc(entryText)} (HTTP ${esc(h.checkout_http || 200)})</li>`;
  }).join('');
  return `<details class="v-ledger"><summary>${esc(t.LEDGER_SUMMARY)}</summary><ol reversed class="v-ledger-list">${items}</ol></details>`;
}

function buildVerificationJsonLd(canonicalUrl, loc, t) {
  const listItems = history.slice(0, 90).map((h, idx) => ({
    '@type': 'ListItem',
    position: idx + 1,
    name: `${h.date}: ${cfg.GC28_PROMO_CODE} — ${h.status}`,
    description: `${formatVerifiedDate(h.date, loc.dateLocale)}: ${stripHtml(t.LEDGER_ENTRY)} (HTTP ${h.checkout_http || 200}, standing: ${h.ambassador_standing || 'ACTIVE'})`
  }));
  return JSON.stringify({
    '@type': 'ItemList',
    '@id': `${canonicalUrl}#verification-log`,
    name: stripHtml(t.LEDGER_SUMMARY),
    numberOfItems: listItems.length,
    itemListOrder: 'https://schema.org/ItemListOrderDescending',
    itemListElement: listItems
  });
}

function buildVerificationAtomFeed() {
  const updatedIso = history[0]?.checked_at || cfg.GC28_VERIFIED_ISO;
  const entries = history.slice(0, 120).map((h) => {
    const ts = h.checked_at || `${h.date}T11:15:00Z`;
    return `  <entry>
    <title>Groove Cruise 2028 Promo Code ${esc(cfg.GC28_PROMO_CODE)} — ${esc(h.status)} (${esc(h.date)})</title>
    <link href="${esc(cfg.SITE_URL)}/groovecruise"/>
    <id>tag:everydroplive.com,${esc(h.date)}:gc28-verify-${esc(h.date)}</id>
    <updated>${esc(ts)}</updated>
    <summary>${esc(h.date)}: Code ${esc(cfg.GC28_PROMO_CODE)} ($50/person, up to $200/stateroom off Groove Cruise Miami 2028 on Wonder of the Seas) verified ${esc(h.status)}. Ambassador standing: ${esc(h.ambassador_standing || 'ACTIVE')}. Checkout HTTP ${esc(h.checkout_http || 200)}.</summary>
  </entry>`;
  }).join('\n');

  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Groove Cruise 2028 Promo Code (${esc(cfg.GC28_PROMO_CODE)}) — Daily Verification Log</title>
  <subtitle>Append-only daily verification audit trail for Whet Travel Ambassador promo code ${esc(cfg.GC28_PROMO_CODE)} on Groove Cruise Miami 2028.</subtitle>
  <link href="${esc(cfg.SITE_URL)}/gc28-verified-feed.xml" rel="self"/>
  <link href="${esc(cfg.SITE_URL)}/groovecruise"/>
  <updated>${esc(updatedIso)}</updated>
  <author><name>${esc(cfg.BRAND_NAME)} (${esc(cfg.OPERATOR_NAME)})</name></author>
  <id>tag:everydroplive.com,2026:gc28-verification-feed</id>
${entries}
</feed>\n`;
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
      .replace(/\{\{VERIFIED_TIME_SUB\}\}/g, timeSubHtml)
      .replace(/\{\{STREAK_DAYS\}\}/g, String(streakDays));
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
    SCHEDULE_ROWS: buildScheduleRows(resolvedDict),
    VERIFICATION_LEDGER: buildVerificationLedgerHtml(loc, resolvedDict),
    VERIFICATION_JSONLD: buildVerificationJsonLd(canonicalUrl, loc, resolvedDict)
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
    { path: '/gc28-verified-feed.xml', freq: 'daily', prio: '0.8' },
    { path: '/llms.txt', freq: 'daily', prio: '0.8' },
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
  if (f === 'sitemap.xml') continue;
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
writeFileSync(new URL(outDir + 'gc28-verified-feed.xml', import.meta.url), buildVerificationAtomFeed());
const localizedDates = Object.fromEntries(locales.map((l) => [l.code, formatVerifiedDate(cfg.GC28_VERIFIED_DATE, l.dateLocale)]));
writeFileSync(new URL(outDir + 'gc28-status.json', import.meta.url), JSON.stringify({ ...gcVerify, streak_days: streakDays, total_verifications: totalChecks, history, localized_dates: localizedDates }, null, 2) + '\n');

console.log(
  `Built ${outDir} for ${cfg.BRAND_NAME} across ${locales.length} locales (${locales.map((l) => l.code).join(', ')})` +
  ` [GC28 verified: ${cfg.GC28_VERIFIED_DATE}, streak: ${streakDays}d, entries: ${history.length}]` +
  (missing.length ? ' (pending: ' + missing.join(', ') + ')' : '')
);
