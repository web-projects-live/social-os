// Keeps all 8 language files (i18n/locales/*.json) synchronized with en.json.
// Usage:
//   node sync-i18n.mjs --check         -> Verifies 100% key parity across all locales
//   node sync-i18n.mjs --fill-missing  -> Copies any newly added en.json keys as fallback entries
//   node sync-i18n.mjs --translate     -> Uses GEMINI_API_KEY (from env) to auto-translate any new/missing keys from en.json
import { readFileSync, writeFileSync } from 'node:fs';

const cfg = JSON.parse(readFileSync(new URL('./i18n/config.json', import.meta.url), 'utf8'));
const enPath = new URL('./i18n/locales/en.json', import.meta.url);
const en = JSON.parse(readFileSync(enPath, 'utf8'));
const enKeys = Object.keys(en);

const mode = process.argv.includes('--translate')
  ? 'translate'
  : process.argv.includes('--fill-missing')
    ? 'fill'
    : 'check';

async function translateMissingWithGemini(targetLocale, missingObj) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error('Set GEMINI_API_KEY in your environment to use --translate (or run --fill-missing).');
    process.exit(1);
  }
  const prompt = [
    `Translate the following JSON values from English into native, idiomatic ${targetLocale.label} (${targetLocale.htmlLang}) for an electronic dance music (EDM) festival cruise & live music crew page (everydrop / Groove Cruise Miami 2028).`,
    `Rules:`,
    `1. Keep JSON keys identical.`,
    `2. Preserve promo code EVERYDROP, brand name everydrop (lowercase), John Carraway, Wonder of the Seas, PortMiami, Taino Bay, HTML tags (<strong>, <em>, <code>, <a>), and placeholders like {{VERIFIED_DISPLAY}} or {{VERIFIED_TIME_SUB}} untouched.`,
    `3. Return ONLY valid JSON object with the translated key-value pairs.`,
    JSON.stringify(missingObj, null, 2)
  ].join('\n');

  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.2 }
    })
  });
  if (!res.ok) throw new Error(`Gemini API HTTP ${res.status}`);
  const data = await res.json();
  const txt = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  return JSON.parse(txt);
}

let totalMissing = 0;
for (const loc of cfg.locales) {
  if (loc.code === 'en') continue;
  const locUrl = new URL(`./i18n/locales/${loc.code}.json`, import.meta.url);
  const cur = JSON.parse(readFileSync(locUrl, 'utf8'));
  const missingKeys = enKeys.filter((k) => !(k in cur));
  const extraKeys = Object.keys(cur).filter((k) => !(k in en));

  if (missingKeys.length === 0 && extraKeys.length === 0) {
    console.log(`[OK] ${loc.code} (${loc.label}): ${enKeys.length}/${enKeys.length} keys in sync.`);
    continue;
  }

  totalMissing += missingKeys.length;
  console.log(`[DIFF] ${loc.code} (${loc.label}): missing=${missingKeys.length}, extra=${extraKeys.length}`);

  if (mode === 'fill' || mode === 'translate') {
    let additions = Object.fromEntries(missingKeys.map((k) => [k, en[k]]));
    if (mode === 'translate' && missingKeys.length > 0) {
      console.log(`  -> Auto-translating ${missingKeys.length} keys into ${loc.label}...`);
      additions = await translateMissingWithGemini(loc, additions);
    }
    const ordered = {};
    for (const k of enKeys) {
      ordered[k] = k in cur ? cur[k] : (additions[k] ?? en[k]);
    }
    writeFileSync(locUrl, JSON.stringify(ordered, null, 2) + '\n');
    console.log(`  -> Updated i18n/locales/${loc.code}.json (${enKeys.length} keys).`);
  }
}

if (mode === 'check' && totalMissing > 0) {
  console.error(`Found ${totalMissing} missing translation entries. Run 'node sync-i18n.mjs --translate' or '--fill-missing'.`);
  process.exit(1);
}
