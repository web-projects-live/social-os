// Fills {{KEY}} placeholders in src/ from site.config.json and writes dist/.
// Usage: node build.mjs            -> dist/ (fails if a required value is empty or any placeholder is left)
//        node build.mjs --preview  -> dist-preview/ with [pending] for empty values (review only, never publish)
// SMS_OPTIN_ENDPOINT is optional: while it's empty, src/_text-soon.html is published as text.html
// (a "text alerts coming soon" page with no form), so no signup is ever silently dropped.
// Files in src/ starting with "_" are never published under their own name.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync, cpSync, rmSync, statSync } from 'node:fs';
const cfg = JSON.parse(readFileSync(new URL('./site.config.json', import.meta.url)));
if (!cfg.LAST_UPDATED) cfg.LAST_UPDATED = new Date().toISOString().slice(0, 10);
const OPTIONAL = new Set(['SMS_OPTIN_ENDPOINT']);
const smsLive = Boolean(cfg.SMS_OPTIN_ENDPOINT);
const missing = Object.entries(cfg).filter(([k, v]) => !k.startsWith('_') && !OPTIONAL.has(k) && !v).map(([k]) => k);
const preview = process.argv.includes('--preview');
if (missing.length && !preview) { console.error('Fill these in site.config.json first: ' + missing.join(', ')); process.exit(1); }
for (const k of missing) cfg[k] = '[pending]';
const outDir = preview ? './dist-preview/' : './dist/';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
rmSync(new URL(outDir, import.meta.url), { recursive: true, force: true });
mkdirSync(new URL(outDir, import.meta.url), { recursive: true });
for (const f of readdirSync(new URL('./src/', import.meta.url))) {
  let name = f;
  if (f === '_text-soon.html') { if (smsLive) continue; name = 'text.html'; }
  else if (f.startsWith('_')) continue;
  else if (f === 'text.html' && !smsLive) continue;
  const src = new URL('./src/' + f, import.meta.url), out = new URL(outDir + name, import.meta.url);
  if (statSync(src).isDirectory()) { cpSync(src, out, { recursive: true }); continue; }
  if (!f.endsWith('.html')) { copyFileSync(src, out); continue; }
  const html = readFileSync(src, 'utf8').replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in cfg ? esc(cfg[k]) : m));
  const left = html.match(/\{\{[A-Z_]+\}\}/g);
  if (left) { console.error(f + ' still has ' + left.join(', ')); process.exit(1); }
  writeFileSync(out, html);
}
console.log('Built ' + outDir + ' for ' + cfg.BRAND_NAME + (smsLive ? ' (text signup live)' : ' (text signup: coming soon)') + (missing.length ? ' (pending: ' + missing.join(', ') + ')' : ''));
