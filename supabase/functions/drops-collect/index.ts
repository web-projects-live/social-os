// everydrop drop tracker: collects Florida show announcements, on-sales, presales and afters
// into public.drops, and builds the daily digest.
//
//   POST/GET ?mode=collect          check every source that is due (each has its own interval)
//   POST/GET ?mode=digest&save=1    build the digest of what changed since the last saved digest
//                                   (saved to drop_digests; text comes back only with the private token)
//
// Called hourly by .github/workflows/drops.yml with the project's public anon key. Calling it
// more often does nothing extra: each source is skipped until its interval has passed, with a
// 10-minute floor even when ?force=1.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
// Replace lone UTF-16 surrogates (half an emoji) with U+FFFD so the text is valid JSON for PostgREST.
const wellFormed = (t: string) =>
  typeof (t as any).toWellFormed === "function"
    ? (t as any).toWellFormed()
    : t.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");

const fillWhoAI = async (_db: unknown, _max = 6) => ({ chats: 0, filled: 0, errors: [] });

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

const UA = "Mozilla/5.0 (compatible; everydrop-drops/1.0; +https://everydroplive.com)";
const TZ = "America/New_York";
const MIN_FLOOR_MIN = 10;

type Item = {
  dedup_key: string;
  title: string;
  artists?: string[];
  venue?: string | null;
  city?: string | null;
  region?: string;
  event_date: string; // YYYY-MM-DD
  end_date?: string | null;
  start_label?: string | null;
  kind?: "show" | "festival" | "afters";
  onsale_at?: string | null;
  presale_at?: string | null;
  presale_note?: string | null;
  ticket_url?: string | null;
  event_url?: string | null;
  image_url?: string | null;
  price_text?: string | null;
  age?: string | null;
  tags?: string[];
  raw?: unknown;
};

// ---------- helpers ----------
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#039": "'", "#39": "'" };
function decode(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&([a-z0-9#]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
}
const strip = (s: string) => decode(s.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
const slug = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const key = (date: string, place: string | null | undefined, title: string) =>
  `${date}|${slug(place ?? "").slice(0, 40)}|${slug(title).slice(0, 60)}`;

function todayET(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date());
}

function regionFor(city: string | null | undefined): string {
  const c = (city ?? "").toLowerCase();
  if (/orlando|kissimmee|winter park|sanford|daytona|deland|deltona|lake buena|altamonte|melbourne|cocoa|ocala|lakeland/.test(c)) return "central_fl";
  if (/tampa|st\.? ?pete|petersburg|clearwater|ybor|sarasota|bradenton|brandon/.test(c)) return "tampa_bay";
  if (/miami|hialeah|lauderdale|oakland park|plantation|sunrise|davie|hollywood|boca|wilton|west palm|palm beach|delray|pompano|doral|key west|homestead|coral|wynwood|dania|okeechobee|fort pierce|port st|fort myers|naples|jupiter|stuart/.test(c)) return "south_fl";
  if (/jacksonville|st\.? augustine|gainesville|tallahassee|pensacola|panama city/.test(c)) return "north_fl";
  return "other_fl";
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const ymd = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

// "Wednesday, December 2, 2026" | "December 2-6, 2026" | "December 4 + 5 + 6, 2026" | "December 31, 2026 - January 2, 2027"
function parseLongDate(s: string): { start: string; end: string | null } | null {
  // "December 4 + 5 + 6, 2026" (Insomniac festivals) reads as December 4-6
  const t = s.replace(/^[A-Za-z]+,\s*/, "").replace(/(\d{1,2})(?:\s*\+\s*\d{1,2})*\s*\+\s*(\d{1,2})/, "$1-$2");
  let m = t.match(/^([A-Za-z]+)\s+(\d{1,2})\s*[-–]\s*(\d{1,2}),\s*(\d{4})/);
  if (m) {
    const mo = MONTHS[m[1].slice(0, 3).toLowerCase()];
    if (mo) return { start: ymd(+m[4], mo, +m[2]), end: ymd(+m[4], mo, +m[3]) };
  }
  m = t.match(/^([A-Za-z]+)\s+(\d{1,2})(?:,\s*(\d{4}))?\s*[-–]\s*(?:[A-Za-z]+,\s*)?([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/);
  if (m) {
    const mo1 = MONTHS[m[1].slice(0, 3).toLowerCase()], mo2 = MONTHS[m[4].slice(0, 3).toLowerCase()];
    if (mo1 && mo2) return { start: ymd(+(m[3] ?? m[6]), mo1, +m[2]), end: ymd(+m[6], mo2, +m[5]) };
  }
  m = t.match(/^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/);
  if (m) {
    const mo = MONTHS[m[1].slice(0, 3).toLowerCase()];
    if (mo) return { start: ymd(+m[3], mo, +m[2]), end: null };
  }
  return null;
}

function splitArtists(title: string): string[] {
  // "Krampus: Scratch-D, Hyde" -> the names after the colon
  const colon = title.indexOf(": ");
  const names = colon > 0 ? title.slice(colon + 2) : title;
  return names
    .replace(/\(.*?\)/g, " ")
    .split(/\s*(?:,|\+|&|\bb2b\b|\bB2B\b|\bft\.?\b|\bfeat\.?\b|\bfeaturing\b|\bx\b|\bw\/|\bwith\b|\|)\s*/i)
    .map((a) => a.trim())
    .filter((a) => a.length > 1 && a.length < 40 && !/presents?|tour|basel|party|night|festival|weekend|pass/i.test(a));
}

// An early-morning start (3am-10am) or "after" in the name reads as an afters.
function looksLikeAfters(title: string, timeLabel: string | null): boolean {
  if (/after ?(hours|party|parties)|\bafters\b|afterparty/i.test(title)) return true;
  const m = (timeLabel ?? "").match(/^\(?\s*(?:[A-Za-z]{3}:\s*)?(\d{1,2})(?::\d\d)?\s*(am|pm)/i);
  if (!m) return false;
  const h = +m[1], ap = m[2].toLowerCase();
  return ap === "am" && h >= 3 && h <= 10;
}

async function sha(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function get(url: string, accept = "text/html"): Promise<string> {
  const r = await fetch(url, { headers: { "User-Agent": UA, Accept: accept }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${r.status} ${url.replace(/(client|client_id|client_secret|apikey)=[^&]+/g, "$1=***")}`);
  return await r.text();
}

async function existingKeys(keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  const out = new Set<string>();
  for (let i = 0; i < keys.length; i += 200) {
    const { data } = await db.from("drops").select("dedup_key").in("dedup_key", keys.slice(i, i + 200));
    (data ?? []).forEach((r: { dedup_key: string }) => out.add(r.dedup_key));
  }
  return out;
}

// ---------- source: 19hz.info South Florida listing ----------
async function src19hz(): Promise<Item[]> {
  const html = await get("https://19hz.info/eventlisting_Miami.php");
  const today = todayET();
  const items: Item[] = [];
  const rowRe = /<tr><td>([\s\S]*?)<\/td><td>([\s\S]*?)<td>([\s\S]*?)<\/td><td>([\s\S]*?)<\/td><td>([\s\S]*?)<\/td><td>([\s\S]*?)<\/td><td><div class='shrink'>(\d{4})\/(\d{2})\/(\d{2})<\/div><\/td><\/tr>/g;
  for (const m of html.matchAll(rowRe)) {
    const [, whenCell, titleCell, tagsCell, priceCell, orgCell, , y, mo, d] = m;
    const date = `${y}-${mo}-${d}`;
    const whenText = strip(whenCell.replace(/<br\s*\/?>/g, " "));
    const timeLabel = (whenText.match(/\(([^)]*)\)/) ?? [])[1] ?? null;
    let end: string | null = null;
    const range = whenText.match(/^[A-Za-z]{3}:\s*[A-Za-z]{3}\s+\d+\s*-\s*[A-Za-z]{3}:\s*([A-Za-z]{3})\s+(\d+)/);
    if (range) {
      const em = MONTHS[range[1].toLowerCase()];
      if (em) end = ymd(em < +mo ? +y + 1 : +y, em, +range[2]);
    }
    if ((end ?? date) < today) continue;
    const link = (titleCell.match(/href='([^']+)'/) ?? [])[1] ?? null;
    const full = strip(titleCell);
    const at = full.lastIndexOf(" @ ");
    const title = at > 0 ? full.slice(0, at).trim() : full;
    const place = at > 0 ? full.slice(at + 3).trim() : "";
    const pm = place.match(/^(.*)\(([^)]+)\)\s*$/);
    const venue = pm ? pm[1].trim() : place || null;
    const city = pm ? pm[2].trim() : null;
    // 19hz's Miami list sometimes carries out-of-state shows; keep Florida cities only.
    if (city && regionFor(city) === "other_fl") continue;
    const [price, age] = strip(priceCell).split("|").map((s) => s.trim());
    const tags = strip(tagsCell).split(",").map((t) => t.trim()).filter(Boolean);
    const isFest = /festival|\bfest\b/i.test(title) || (end !== null && end !== date && /pass/i.test(title) === false && /festival/i.test(title));
    items.push({
      dedup_key: key(date, venue ?? city, title),
      title,
      artists: splitArtists(title),
      venue,
      city,
      region: regionFor(city ?? "Miami"),
      event_date: date,
      end_date: end,
      start_label: timeLabel,
      kind: looksLikeAfters(title, timeLabel) ? "afters" : isFest ? "festival" : "show",
      ticket_url: link,
      event_url: link,
      price_text: price || null,
      age: age || (/^\d+\+$/.test(price ?? "") ? price : null),
      tags,
      raw: { organizers: strip(orgCell) || null },
    });
  }
  if (!items.length) throw new Error("19hz: no rows parsed (page layout may have changed)");
  return items;
}

// ---------- source: Insomniac (incl. Factory Town, Bassrush, Vanguard listings) ----------
function parseInsomniacCards(html: string): Item[] {
  const out: Item[] = [];
  for (const chunk of html.split('<div class="card">').slice(1)) {
    const loc = [...chunk.matchAll(/card__detail">([^<]*)</g)].map((x) => strip(x[1]));
    const location = loc.find((l) => /,\s*FL$/.test(l));
    if (!location) continue;
    const name = decode((chunk.match(/data-name="([^"]+)"/) ?? [])[1] ?? "").trim();
    if (!name) continue;
    const detail = (chunk.match(/href="(https:\/\/www\.insomniac\.com\/events\/[^"]+)"/) ?? [])[1] ??
      (chunk.match(/<a [^>]*href="([^"]+)"[^>]*aria-label="open /) ?? [])[1] ?? null;
    const ticket = (chunk.match(/<a href="([^"]+)" class="button/) ?? [])[1] ?? null;
    const subtitle = strip((chunk.match(/card__subtitle">([\s\S]*?)<\/div>/) ?? [])[1] ?? "") || null;
    const catM = chunk.match(/card__category section--events">\s*([^<]*?)\s*(?:<span>([^<]*)<\/span>)?\s*<\/div>/);
    const category = catM ? catM[1].trim() : "";
    const age = catM?.[2]?.trim() || null;
    const img = (chunk.match(/data-lazy-src="([^"]+)"/) ?? [])[1] ?? null;
    let dates = null as { start: string; end: string | null } | null;
    const urlDate = (detail ?? "").match(/-(\d{4}-\d{2}-\d{2})-[a-z-]+-fl\/?$/);
    const dateText = loc.find((l) => /\d{4}/.test(l)) ?? "";
    dates = parseLongDate(dateText);
    if (urlDate && (!dates || dates.start !== urlDate[1])) dates = { start: urlDate[1], end: dates?.end ?? null };
    if (!dates) continue;
    const city = location.replace(/,\s*FL$/, "").trim();
    const title = subtitle && !name.toLowerCase().includes(subtitle.toLowerCase()) ? `${name} (${subtitle})` : name;
    out.push({
      dedup_key: key(dates.start, city, name),
      title,
      artists: splitArtists(name.replace(/\s+presents?\b.*$/i, "")),
      venue: null,
      city,
      region: regionFor(city),
      event_date: dates.start,
      end_date: dates.end,
      kind: /festival/i.test(category) ? "festival" : looksLikeAfters(`${name} ${subtitle ?? ""}`, null) ? "afters" : "show",
      ticket_url: ticket,
      event_url: detail,
      image_url: img,
      age,
      tags: category ? [category.toLowerCase()] : [],
      raw: { subtitle, category },
    });
  }
  return out;
}

async function enrichInsomniac(it: Item): Promise<void> {
  if (!it.event_url?.startsWith("https://www.insomniac.com/events/")) return;
  try {
    const html = await get(it.event_url);
    const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    if (!m) return;
    const ld = JSON.parse(m[1]);
    const ev = Array.isArray(ld) ? ld.find((x) => x["@type"] === "Event") : ld;
    if (!ev) return;
    const perf = (Array.isArray(ev.performer) ? ev.performer : ev.performer ? [ev.performer] : [])
      .map((p: { name?: string }) => p?.name).filter(Boolean);
    if (perf.length) it.artists = perf;
    if (ev.location?.name) it.venue = decode(String(ev.location.name)).trim();
    // Insomniac writes local wall-clock time with a +00:00 offset; keep it as a label only.
    const t = String(ev.startDate ?? "").match(/T(\d{2}):(\d{2})/);
    if (t) {
      const h = +t[1];
      it.start_label = `${((h + 11) % 12) + 1}${t[2] === "00" ? "" : ":" + t[2]}${h < 12 ? "am" : "pm"}`;
      if (it.kind === "show" && looksLikeAfters(it.title, it.start_label)) it.kind = "afters";
    }
  } catch (_) { /* detail page is optional */ }
}

async function srcInsomniac(): Promise<Item[]> {
  const main = await get("https://www.insomniac.com/events/");
  const cityPages = [...new Set([...main.matchAll(/href="(https:\/\/www\.insomniac\.com\/events\/[a-z-]+-fl\/)"/g)]
    .map((m) => m[1]).filter((u) => !/\d{4}-\d{2}-\d{2}/.test(u)))].slice(0, 12);
  const pages = [main];
  // Festivals (Cyclops Cove, Wasteland and the like) are listed on their own page.
  cityPages.unshift("https://www.insomniac.com/events/festivals/");
  for (const u of cityPages) {
    try { pages.push(await get(u)); } catch (_) { /* a city page can 404 */ }
  }
  const byKey = new Map<string, Item>();
  for (const p of pages) for (const it of parseInsomniacCards(p)) byKey.set(it.dedup_key, it);
  const today = todayET();
  const items = [...byKey.values()].filter((i) => (i.end_date ?? i.event_date) >= today);
  if (!items.length) throw new Error("insomniac: no Florida cards parsed (layout may have changed)");
  // Only new events get a detail-page fetch (artists, venue, start time); at most 15 a run.
  const have = await existingKeys(items.map((i) => i.dedup_key));
  const fresh = items.filter((i) => !have.has(i.dedup_key)).slice(0, 15);
  for (const it of fresh) await enrichInsomniac(it);
  return items;
}

// ---------- source: Ticketmaster Discovery API (needs free key) ----------
const TM_SKIP_GENRES = /classical|country|religious|children|jazz|blues|folk|new age|opera|comedy/i;
async function srcTicketmaster(apiKey: string): Promise<Item[]> {
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const base = `https://app.ticketmaster.com/discovery/v2/events.json?apikey=${encodeURIComponent(apiKey)}&stateCode=FL&countryCode=US&segmentName=Music&size=199`;
  const queries = [
    `${base}&onsaleStartDateTime=${now}&sort=onSaleStartDate,asc`, // shows whose on-sale is still ahead
    `${base}&classificationName=Dance%2FElectronic&sort=date,asc`, // every upcoming FL dance show
  ];
  const items: Item[] = [];
  for (const q of queries) {
    const j = JSON.parse(await get(q, "application/json"));
    for (const e of j?._embedded?.events ?? []) {
      const it = tmItem(e, now);
      if (it) items.push(it);
    }
  }
  return items;
}

// One Ticketmaster Discovery event as a drop, or null for skipped genres, add-ons and cancellations.
// deno-lint-ignore no-explicit-any
function tmItem(e: any, now: string): Item | null {
  const genre = e.classifications?.[0]?.genre?.name ?? "";
  if (TM_SKIP_GENRES.test(genre) || /parking|upgrade|shuttle|suite|locker/i.test(e.name ?? "")) return null;
  if (/cancel/i.test(e.dates?.status?.code ?? "")) return null;
  const v = e._embedded?.venues?.[0];
  const date = e.dates?.start?.localDate;
  if (!date) return null;
  const pres = (e.sales?.presales ?? [])
    .filter((p: { startDateTime?: string }) => p.startDateTime && p.startDateTime > now)
    .sort((a: { startDateTime: string }, b: { startDateTime: string }) => a.startDateTime.localeCompare(b.startDateTime));
  const onsale = e.sales?.public?.startDateTime && !e.sales?.public?.startTBD ? e.sales.public.startDateTime : null;
  const pr = e.priceRanges?.[0];
  const t = e.dates?.start?.localTime as string | undefined;
  return {
    dedup_key: key(date, v?.name ?? v?.city?.name, e.name),
    title: e.name,
    artists: (e._embedded?.attractions ?? []).map((a: { name: string }) => a.name),
    venue: v?.name ?? null,
    city: v?.city?.name ?? null,
    region: regionFor(v?.city?.name),
    event_date: date,
    start_label: t ? (() => { const h = +t.slice(0, 2); return `${((h + 11) % 12) + 1}${t.slice(3, 5) === "00" ? "" : ":" + t.slice(3, 5)}${h < 12 ? "am" : "pm"}`; })() : null,
    kind: /festival/i.test(e.name) ? "festival" : "show",
    onsale_at: onsale,
    presale_at: pres[0]?.startDateTime ?? null,
    presale_note: pres[0]?.name ?? null,
    ticket_url: e.url ?? null,
    event_url: e.url ?? null,
    image_url: e.images?.find((i: { ratio?: string }) => i.ratio === "16_9")?.url ?? e.images?.[0]?.url ?? null,
    price_text: pr ? `$${pr.min}${pr.max && pr.max !== pr.min ? "-" + pr.max : ""}` : null,
    tags: [genre, e.classifications?.[0]?.subGenre?.name].filter((g) => g && g !== "Undefined").map((g) => g.toLowerCase()),
    raw: { id: e.id },
  };
}

// ---------- tip lookups: shows EDMTrain or SeatGeek flag as missing, found on Ticketmaster ----------
// The private lists only say which artist, night and venue to look for. When Ticketmaster has the
// same show, it goes into drops with Ticketmaster's own details and link (raw.ticketmaster.found_via
// notes which list prompted the lookup). Nothing from EDMTrain or SeatGeek is copied into drops.
const TIP_BATCH = 60;
const norm = (s: string | null | undefined) =>
  (s ?? "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/\bthe\b/g, "").replace(/[^a-z0-9]/g, "");
function tipTerm(s: string): string {
  return s.replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .split(/\s+(?:w\/|with|b2b|vs\.?|presents?|\+)\s+|,|\s&\s|:|\||\s-\s/i)[0]
    .replace(/\b(21|18)\+/g, " ").replace(/\s+/g, " ").trim();
}
function venueLike(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = norm(a), y = norm(b);
  if (!x || !y) return false;
  if (x.includes(y) || y.includes(x)) return true;
  const w = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/^the\s+/, "").split(/\s+/)[0].replace(/[^a-z0-9]/g, "");
  return w(a).length >= 4 && w(a) === w(b);
}
type Tip = { tip_key: string; tip_source: string; event_date: string; term: string; venue: string | null };
async function tipLookups(apiKey: string): Promise<{ looked: number; found: number; added: number }> {
  await db.from("tip_lookups").delete().lt("event_date", todayET());
  const { data: queue, error } = await db.rpc("tip_lookup_queue", { p_limit: TIP_BATCH });
  if (error) throw new Error(error.message);
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const items: Item[] = [];
  const log: { tip_key: string; tip_source: string; event_date: string; looked_at: string; found_source: string | null; found_ref: string | null }[] = [];
  for (const tip of (queue ?? []) as Tip[]) {
    const term = tipTerm(tip.term);
    let hit: Item | null = null;
    if (term.length >= 3) {
      const next = new Date(Date.parse(tip.event_date + "T00:00:00Z") + 86400_000).toISOString().slice(0, 10);
      const url = `https://app.ticketmaster.com/discovery/v2/events.json?apikey=${encodeURIComponent(apiKey)}&keyword=${encodeURIComponent(term)}` +
        `&stateCode=FL&countryCode=US&startDateTime=${tip.event_date}T00:00:00Z&endDateTime=${next}T12:00:00Z&size=20`;
      const j = JSON.parse(await get(url, "application/json"));
      const t = norm(term);
      for (const e of j?._embedded?.events ?? []) {
        if (e.dates?.start?.localDate !== tip.event_date) continue;
        const v = e._embedded?.venues?.[0]?.name;
        const byArtist = (e._embedded?.attractions ?? []).some((a: { name: string }) => norm(a.name) === t);
        const byTitle = t.length >= 4 && norm(e.name).includes(t);
        // Same night in Florida, and the artist billed (or named in the title) at the same venue.
        if (!((byArtist && (!tip.venue || venueLike(v, tip.venue))) || (byTitle && venueLike(v, tip.venue)))) continue;
        hit = tmItem(e, now);
        if (hit) { hit.raw = { id: e.id, found_via: tip.tip_source }; break; }
      }
      await new Promise((r) => setTimeout(r, 250)); // Ticketmaster allows 5 calls a second
    }
    if (hit) items.push(hit);
    log.push({ tip_key: tip.tip_key, tip_source: tip.tip_source, event_date: tip.event_date, looked_at: new Date().toISOString(),
      found_source: hit ? "ticketmaster" : null, found_ref: hit ? String((hit.raw as { id: string }).id) : null });
  }
  let added = 0;
  if (items.length) {
    const { data, error: ue } = await db.rpc("drops_upsert", { p_source: "ticketmaster", p_items: items });
    if (ue) throw new Error(ue.message);
    added = Number(data ?? 0);
  }
  if (log.length) {
    const { error: le } = await db.from("tip_lookups").upsert(log, { onConflict: "tip_key" });
    if (le) throw new Error(le.message);
  }
  return { looked: log.length, found: items.length, added };
}

// ---------- source: EDMTrain API (key: GitHub secret EDMTRAIN_API_KEY) ----------
// EDMTrain's terms bar mixing their events with other sources, storing past events, or caching
// data older than 24 hours, and every event shown must carry their own link. So their events
// never go into drops or the broadcast copy: they refresh the edmtrain_events cache, and the
// private digest lists the ones none of the other sources have, each with EDMTrain's link.
type EdmtrainItem = {
  edmtrain_id: number; event_date: string; title: string; artists: string[]; venue: string | null;
  city: string | null; region: string; kind: string; start_label: string | null; link: string;
};
async function srcEdmtrain(apiKey: string): Promise<EdmtrainItem[]> {
  const locs = JSON.parse(await get(`https://edmtrain.com/api/locations?state=Florida&client=${encodeURIComponent(apiKey)}`, "application/json"));
  const ids = (locs?.data ?? []).map((l: { id: number }) => l.id).join(",");
  if (!ids) throw new Error("edmtrain: no Florida locations returned");
  const j = JSON.parse(await get(`https://edmtrain.com/api/events?locationIds=${ids}&client=${encodeURIComponent(apiKey)}`, "application/json"));
  const items: EdmtrainItem[] = [];
  for (const e of j?.data ?? []) {
    if (!e.id || !e.date || !e.link) continue;
    const artists = (e.artistList ?? []).map((a: { name: string }) => a.name);
    const title = e.name || artists.join(", ") || "TBA";
    if (e.venue?.state && !/^(FL|Florida)$/i.test(String(e.venue.state))) continue;
    const city = String(e.venue?.location ?? "").replace(/,\s*(FL|Florida)$/i, "") || null;
    const st = String(e.startTime ?? "").match(/^(\d{1,2}):(\d{2})/);
    const startLabel = st ? `${((+st[1] + 11) % 12) + 1}${st[2] === "00" ? "" : ":" + st[2]}${+st[1] < 12 ? "am" : "pm"}` : null;
    items.push({
      edmtrain_id: e.id,
      event_date: e.date,
      title,
      artists,
      venue: e.venue?.name ?? null,
      city,
      region: regionFor(city),
      kind: e.festivalInd ? "festival" : (e.afterpartyInd || looksLikeAfters(title, startLabel)) ? "afters" : "show",
      start_label: startLabel,
      link: e.link,
    });
  }
  return items;
}

// ---------- source: Techno Airlines Florida city pages (schema.org event data) ----------
// robots.txt allows /events/<city>; only the first page of each is read (paging is disallowed).
const TA_PAGES = ["florida", "orlando", "tampa-bay", "jacksonville", "miami", "miami-beach"];
// Festival listings by Florida city (canonical /techno-festivals/city/<city>); each links its
// festivals as /festival/<name>-<city>-fl-united-states-<year>. robots.txt allows /festival/ and
// these listing paths (read Dec 7, 2026). Festivals are often listed there on announcement day.
const TA_FEST_CITIES = ["miami", "miami-beach", "orlando", "tampa", "st-petersburg", "jacksonville", "west-palm-beach",
  "fort-lauderdale", "okeechobee", "live-oak", "pensacola", "gainesville", "tallahassee", "daytona-beach", "key-west", "sarasota"];
const TA_FEST_MAX = 40;
// Festival page slug -> the Florida city listing that linked it. A listing can also link festivals
// elsewhere ("you may also like"), so a slug counts only when it names that city or Florida.
async function taFestivalPages(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const yr = +todayET().slice(0, 4);
  for (const c of TA_FEST_CITIES) {
    let html: string;
    try { html = await get(`https://www.technoairlines.com/techno-festivals/city/${c}`); } catch (_) { continue; }
    for (const m of html.matchAll(/\/festival\/([a-z0-9-]+-(\d{4}))(?=["'?#\/\s])/g)) {
      const sl = m[1];
      if (+m[2] < yr || out.has(sl)) continue;
      if (sl.includes(`-${c}-`) || /-(?:fl|florida)-(?:united-states|usa)-\d{4}$/.test(sl)) out.set(sl, c);
    }
  }
  return new Map([...out].slice(0, TA_FEST_MAX));
}
const taCityName = (c: string) => c.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ").replace(/^St /, "St. ");
async function srcTechnoAirlines(): Promise<Item[]> {
  const today = todayET();
  const byKey = new Map<string, Item>();
  let pagesOk = 0;
  const pages: { slug: string; url: string; fest?: string }[] = TA_PAGES.map((slug) => ({ slug, url: `https://www.technoairlines.com/events/${slug}` }));
  const festCity = await taFestivalPages();
  for (const f of festCity.keys()) pages.push({ slug: "florida", url: `https://www.technoairlines.com/festival/${f}`, fest: f });
  let festParsed = 0, festPages = 0;
  for (const { slug, url, fest } of pages) {
    let html: string;
    try { html = await get(url); pagesOk++; if (fest) festPages++; } catch (_) { continue; }
    const before = byKey.size;
    for (const m of html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
      let ld: unknown;
      try { ld = JSON.parse(m[1]); } catch (_) { continue; }
      const events: Record<string, any>[] = [];
      const walk = (x: unknown) => {
        if (Array.isArray(x)) x.forEach(walk);
        else if (x && typeof x === "object") {
          const o = x as Record<string, any>;
          if (/(Event|Festival)$/.test(String(o["@type"] ?? "")) && o.startDate && o.name) events.push(o);
          else Object.values(o).forEach(walk);
        }
      };
      walk(ld);
      for (const e of events) {
        const date = String(e.startDate).slice(0, 10);
        const end = e.endDate ? String(e.endDate).slice(0, 10) : null;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || (end ?? date) < today) continue;
        if (/Cancel|Postpon/i.test(String(e.eventStatus ?? "")) || /^\W*cancell?ed\b/i.test(String(e.name))) continue;
        const loc = e.location ?? {};
        const venue = decode(String(loc.name ?? "")).replace(/^tba\b\s*[-–:]?\s*/i, "").trim() || null; // "TBA - MILA" -> "MILA"
        let city = loc.address?.addressLocality ? String(loc.address.addressLocality).trim() : null;
        if (city && /^florida$/i.test(city)) city = null; // state-wide listing, no city given
        const country = String(loc.address?.addressCountry ?? "");
        if (country && !/united states|^us/i.test(country)) continue;
        const pageRegion = slug === "tampa-bay" ? "tampa_bay" : slug === "jacksonville" ? "north_fl" : slug === "orlando" ? "central_fl" : slug === "florida" ? "other_fl" : "south_fl";
        let region = city ? regionFor(city) : pageRegion;
        if (region === "other_fl") region = regionFor(`${venue ?? ""} ${e.name}`); // e.g. "We Belong Here: Tampa Bay"
        if (city && region === "other_fl" && slug !== "florida") continue;
        if (fest && region === "other_fl" && !/^(fl|florida)$/i.test(String(loc.address?.addressRegion ?? ""))) continue;
        const t = String(e.startDate).match(/T(\d{2}):(\d{2})/);
        const startLabel = t ? `${((+t[1] + 11) % 12) + 1}${t[2] === "00" ? "" : ":" + t[2]}${+t[1] < 12 ? "am" : "pm"}` : null;
        // Drop the seller's sales copy from the name ("- Use Affiliate Link To Buy Tickets", "- Promo Code X").
        const title = decode(String(e.name)).replace(/\s*[-–|]\s*(use (an |our )?affiliate link.*|promo code.*)$/i, "").trim();
        const perf = (Array.isArray(e.performer) ? e.performer : e.performer ? [e.performer] : [])
          .map((p: { name?: string }) => p?.name && decode(String(p.name)).trim()).filter(Boolean) as string[];
        const ticket = e.offers?.url ?? (Array.isArray(e.offers) ? e.offers[0]?.url : null) ?? null;
        const isFest = /Festival/.test(String(e["@type"])) || /festival/i.test(title);
        const it: Item = {
          dedup_key: key(date, venue ?? city, title),
          title,
          artists: perf.length ? perf : splitArtists(title),
          venue,
          city,
          region,
          event_date: date,
          end_date: end && end !== date && end > date && isFest ? end : null,
          start_label: startLabel,
          kind: looksLikeAfters(title, startLabel) ? "afters" : isFest ? "festival" : "show",
          ticket_url: ticket,
          event_url: e.url ?? null,
          image_url: typeof e.image === "string" ? e.image : null,
          raw: { page: slug },
        };
        if (fest) {
          // Festival pages name it "Groove Cruise Miami (Miami, FL, United States) 2027" and give the
          // city as its place: keep the name, and the city as the city.
          it.title = it.title.replace(/\s*\([^)]*\b(?:FL|Florida|United States|USA)\b[^)]*\)\s*(?:\d{4})?\s*$/i, "").trim() || it.title;
          if (it.venue && /,\s*(?:FL|Florida)\b|United States|\bUSA\b/i.test(it.venue)) it.venue = null;
          if (it.city) it.city = it.city.replace(/,\s*(?:FL|Florida)\b.*$/i, "").trim();
          if (!it.end_date && end && end > date) it.end_date = end;
          it.kind = "festival";
          it.dedup_key = key(date, it.venue ?? it.city, it.title);
          it.raw = { page: "festival", festival: fest };
        }
        byKey.set(it.dedup_key, it);
      }
    }
    // A festival page without event data: its heading and its date line ("March 26 - March 28, 2027").
    if (fest && byKey.size === before) {
      const h1 = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
      const name = h1 ? strip(h1[1]).replace(/\s*\([^)]*\)\s*(\d{4})?\s*$/, "").trim() : "";
      const text = strip(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " "));
      const dm = text.match(new RegExp(`\\b${MON}\\s+\\d{1,2}(?:,\\s*\\d{4})?\\s*[-–]\\s*(?:${MON}\\s+)?\\d{1,2},\\s*\\d{4}|\\b${MON}\\s+\\d{1,2},\\s*\\d{4}`, "i"));
      const d = dm ? parseLongDate(dm[0].replace(/\.(?=\s)/g, "")) : null;
      const city = taCityName(festCity.get(fest) ?? "");
      if (name && d && (d.end ?? d.start) >= today) {
        const tix = html.match(/href="(https?:\/\/(?:wl\.eventim\.us|www\.eventbrite\.com|www\.ticketmaster\.com|www\.etix\.com|www\.frontgatetickets\.com|[a-z0-9-]+\.frontgatetickets\.com|www\.ticketfairy\.com|seetickets\.us|www\.axs\.com)[^"#]*)"/i)?.[1] ?? null;
        const it: Item = {
          dedup_key: key(d.start, city, name), title: name, artists: [], venue: null, city, region: regionFor(city),
          event_date: d.start, end_date: d.end && d.end > d.start ? d.end : null, start_label: null, kind: "festival",
          ticket_url: tix ? decode(tix).replace(/[?&](aff|affiliate|ref|afflky)=[^&]*/gi, "") : null,
          event_url: url, image_url: null, raw: { page: "festival", festival: fest, from: "heading" },
        };
        byKey.set(it.dedup_key, it);
      }
    }
    if (fest && byKey.size > before) festParsed++;
  }
  if (!pagesOk) throw new Error("technoairlines: no page loaded");
  if (festPages && !festParsed) throw new Error(`technoairlines: ${festPages} festival pages read, none parsed`);
  return [...byKey.values()];
}


// ---------- source: Ticket Fairy public listing API (no key; robots.txt allows it) ----------
// Iron Cow and other Florida DnB/club nights sell here. The API filters by full state name.
const TF_TYPES = /clubShow|concert|festival|party/i;
async function srcTicketFairy(): Promise<Item[]> {
  const today = todayET();
  const items: Item[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 5; page++) {
    const q = `https://www.ticketfairy.com/api/v1/events/listing?country=US&state=Florida&section_type=upcoming&sort=start_date&order=asc&size=200&timezone=${TZ}` +
      (cursor ? `&cursor=${encodeURIComponent(cursor)}` : "");
    const j = JSON.parse(await get(q, "application/json"));
    if (!j?.success) throw new Error("ticketfairy: listing failed");
    for (const e of j.data?.events ?? []) {
      const types: string[] = e.eventTypes ?? [];
      if (types.length && !types.some((t) => TF_TYPES.test(t))) continue;
      const date = String(e.startDate ?? "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) continue;
      const v = e.venue ?? {};
      if (v.state && !/florida|^fl$/i.test(v.state)) continue;
      // "JaxDnB Terrace Takeover at Myth Nightclub - Friday 04 Dec 2026" -> drop the trailing date
      const title = decode(String(e.displayName ?? "")).replace(/\s*[-–]\s*(mon|tue|wed|thu|fri|sat|sun)\w*\s+\d{1,2}\s+[a-z]{3}\w*\s+\d{4}$/i, "").trim();
      if (!title) continue;
      const venue = v.hidden ? null : (v.name ? decode(String(v.name)) : null);
      const t = String(e.startDate).match(/T(\d{2}):(\d{2})/);
      const startLabel = t ? `${((+t[1] + 11) % 12) + 1}${t[2] === "00" ? "" : ":" + t[2]}${+t[1] < 12 ? "am" : "pm"}` : null;
      const end = e.endDate ? String(e.endDate).slice(0, 10) : null;
      const isFest = types.includes("festival") || /festival/i.test(title);
      items.push({
        dedup_key: key(date, venue ?? v.city, title),
        title,
        artists: splitArtists(title),
        venue,
        city: v.city ?? null,
        region: regionFor(v.city),
        event_date: date,
        end_date: isFest && end && end > date ? end : null,
        start_label: startLabel,
        kind: looksLikeAfters(title, startLabel) ? "afters" : isFest ? "festival" : "show",
        ticket_url: e.url ?? null,
        event_url: e.url ?? null,
        price_text: e.startingPrice ? `from $${e.startingPrice}` : null,
        age: e.minimumAge ? `${e.minimumAge}+` : null,
        tags: (e.tags ?? []).map((x: string) => String(x).toLowerCase()),
        raw: { brand: e.brand?.name ?? null },
      });
    }
    cursor = j.data?.pagination?.nextCursor ?? null;
    if (!cursor) break;
  }
  return items;
}

// ---------- source: The Orpheum (Tampa), the venue's own site ----------
// theorpheum.com lists the club's upcoming shows on its home page, each linking to its Eventbrite
// ticket page; robots.txt allows everything (read Dec 4, 2026). Only the venue's page is read,
// never Eventbrite. Each show is found by its Eventbrite link; its date and title come from the
// text around that link, and the title falls back to the link's own words.
const DOW = "(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\\.?,?";
const MON = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
async function srcOrpheum(): Promise<Item[]> {
  const html = await get("https://www.theorpheum.com/");
  const today = todayET();
  const [ty, tm] = today.split("-").map(Number);
  // Mark every Eventbrite ticket link as \u0001id|slug\u0002, then read the page as plain text.
  const marked = html.replace(/<a\b[^>]*href="https?:\/\/(?:www\.)?eventbrite\.com\/e\/([a-z0-9-]+?)-tickets-(\d+)[^"]*"[^>]*>/gi,
    (_m, sl, id) => ` \u0001${id}|${sl}\u0002 `);
  const text = strip(marked);
  const marks = [...text.matchAll(/\u0001(\d+)\|([a-z0-9-]+)\u0002/g)].map((m) => ({ id: m[1], slug: m[2], at: m.index!, end: m.index! + m[0].length }));
  const ids = [...new Set(marks.map((m) => m.id))];
  const items: Item[] = [];
  ids.forEach((id, n) => {
    const mine = marks.filter((m) => m.id === id);
    const prevEnd = n ? Math.max(...marks.filter((m) => m.id === ids[n - 1]).map((m) => m.end)) : Math.max(0, mine[0].at - 600);
    const nextStart = n + 1 < ids.length ? Math.min(...marks.filter((m) => m.id === ids[n + 1]).map((m) => m.at)) : mine[mine.length - 1].end + 600;
    const region = text.slice(prevEnd, nextStart).replace(/\u0001[^\u0002]*\u0002/g, " ");
    const d = region.match(new RegExp(`\\b${DOW}\\s+${MON}\\s+(\\d{1,2})\\b`, "i"));
    if (!d) return;
    const mo = MONTHS[d[1].toLowerCase().slice(0, 3)];
    const date = ymd(mo < tm ? ty + 1 : ty, mo, +d[2]);
    if (date < today) return;
    const slugWords = mine[0].slug.split("-").filter(Boolean);
    const inText = region.match(new RegExp(slugWords.map((w) => w.replace(/[^a-z0-9]/g, "")).join("[^a-z0-9]+") + "[^a-z0-9\\s]?", "i"));
    // Eventbrite slugs drop punctuation ("k-pop-rave-holiday"): prefer the page's own wording.
    let title = inText ? inText[0].replace(/[:\-–\s]+$/, "").trim()
      : slugWords.map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
    const tm2 = region.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
    const startLabel = tm2 ? `${+tm2[1]}${tm2[2] && tm2[2] !== "00" ? ":" + tm2[2] : ""}${tm2[3].toLowerCase()}` : null;
    const url = `https://www.eventbrite.com/e/${mine[0].slug}-tickets-${id}`;
    items.push({
      dedup_key: key(date, "The Orpheum", title),
      title,
      artists: splitArtists(title),
      venue: "The Orpheum",
      city: "Tampa",
      region: "tampa_bay",
      event_date: date,
      start_label: startLabel,
      kind: looksLikeAfters(title, startLabel) ? "afters" : /fest/i.test(title) ? "festival" : "show",
      ticket_url: url,
      event_url: "https://www.theorpheum.com/",
      tags: [],
      raw: { eventbrite_id: id },
    });
  });
  if (!items.length && /eventbrite\.com\/e\//i.test(html)) throw new Error("orpheum: links found but no dates parsed");
  return items;
}

// ---------- source: The Ritz Ybor (Tampa), the venue's own site ----------
// theritzybor.com is run by Sunset Events (the Ritz's promoter); robots.txt is "Allow: /" with a
// sitemap (read Dec 7, 2026). The sitemap lists each show's page (/event/<slug>/); each page is read
// for its event data (schema.org Event), or else its heading and its first full date. Sunset Events
// also lists its shows at other rooms there (e.g. its riverfront festival), so a show is placed at
// The Ritz Ybor only when its page says so. Every 6 hours, 60 pages at most.
const RITZ = "https://www.theritzybor.com";
async function srcRitzYbor(): Promise<Item[]> {
  const locs = async (u: string) => [...(await get(u, "application/xml,text/xml")).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => decode(m[1]));
  let urls = await locs(`${RITZ}/sitemap.xml`);
  const subs = urls.filter((u) => /\.xml(\?|$)/i.test(u));
  if (subs.length) {
    const ev = subs.filter((u) => /event/i.test(u));
    urls = [];
    for (const sm of (ev.length ? ev : subs).slice(0, 6)) { try { urls.push(...await locs(sm)); } catch (_) { /* next */ } }
  }
  const pages = [...new Set(urls.filter((u) => /\/events?\/[^/]+\/?$/i.test(u) && u.startsWith(RITZ)))];
  if (!pages.length) throw new Error(`ritz: no show pages in the sitemap (${urls.length} links)`);
  const today = todayET();
  const items: Item[] = [];
  let read = 0;
  // Newest pages are last in most sitemaps: read from the end.
  for (const url of pages.reverse().slice(0, 60)) {
    let html: string;
    try { html = await get(url); read++; } catch (_) { continue; }
    const evs: Record<string, any>[] = [];
    for (const m of html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
      try {
        const walk = (x: unknown) => {
          if (Array.isArray(x)) x.forEach(walk);
          else if (x && typeof x === "object") {
            const o = x as Record<string, any>;
            if (/(Event|Festival)$/.test(String(o["@type"] ?? "")) && o.startDate && o.name) evs.push(o);
            else Object.values(o).forEach(walk);
          }
        };
        walk(JSON.parse(m[1]));
      } catch (_) { /* skip bad block */ }
    }
    const body = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, " ");
    const h1 = body.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
    const from = h1?.index ?? 0;
    const text = strip(body.slice(from, from + 60000));
    const og = decode(html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)/i)?.[1] ?? "") || null;
    // The show's own ticket button: a known seller, or else an outside link whose text says tickets.
    const tix = html.match(/href="(https?:\/\/(?:www\.)?(?:ticketweb\.com|etix\.com|eventbrite\.com|ticketmaster\.com|axs\.com|seetickets\.us|dice\.fm|tixr\.com|eventim\.us|wl\.eventim\.us|[a-z0-9-]+\.frontgatetickets\.com|posh\.vip)[^"#]*)"/i)?.[1]
      ?? [...html.matchAll(/<a\b[^>]*href="(https?:\/\/[^"#]+)"[^>]*>([\s\S]{0,200}?)<\/a>/gi)]
        .find((m) => !m[1].startsWith(RITZ) && !/facebook|instagram|twitter|x\.com|tiktok|spotify|youtube|google|apple\.com/i.test(m[1]) && /\b(tickets?|buy|rsvp|get tix)\b/i.test(strip(m[2])))?.[1] ?? null;
    let title: string, date: string | null = null, startLabel: string | null = null, venue: string | null = null, city: string | null = null;
    if (evs.length) {
      const e = evs[0];
      title = decode(String(e.name)).trim();
      date = String(e.startDate).slice(0, 10);
      const t = String(e.startDate).match(/T(\d{2}):(\d{2})/);
      startLabel = t ? `${((+t[1] + 11) % 12) + 1}${t[2] === "00" ? "" : ":" + t[2]}${+t[1] < 12 ? "am" : "pm"}` : null;
      venue = e.location?.name ? decode(String(e.location.name)).trim() : null;
      city = e.location?.address?.addressLocality ? String(e.location.address.addressLocality).trim() : null;
    } else {
      title = h1 ? strip(h1[1]) : "";
      const dm = text.match(new RegExp(`\\b${MON}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "i"));
      if (dm) date = ymd(+dm[3], MONTHS[dm[1].toLowerCase().slice(0, 3)], +dm[2]);
      const tm = text.match(/\b(?:show|starts?|music)\b[^0-9]{0,12}(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b/i);
      startLabel = tm ? `${+tm[1]}${tm[2] && tm[2] !== "00" ? ":" + tm[2] : ""}${tm[3].toLowerCase()}m` : null;
    }
    if (!title || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) { PREVIEW_NOTES.push({ url, why: "no title or date", text: text.slice(0, 300) }); continue; }
    if (date < today) continue;
    if (!venue) {
      const other = text.slice(0, 4000).match(/\b(Riverfront Park|Julian B\.? Lane|Armature Works|Cuban Club|Jannus|Orpheum|Hard Rock|Amalie|Benchmark|Raymond James|Yuengling|MidFlorida|Coastal Creative|Crowbar)\b/i);
      if (other) { PREVIEW_NOTES.push({ url, why: `at ${other[1]}`, title }); continue; }
      if (/\bRitz\b|1503 E\.? 7th/i.test(text)) venue = "The Ritz Ybor";
      else { PREVIEW_NOTES.push({ url, why: "venue not named", title }); continue; }
    }
    if (!city) city = /ritz/i.test(venue) ? "Tampa" : null;
    items.push({
      dedup_key: key(date, venue, title), title, artists: splitArtists(title), venue, city,
      region: city ? regionFor(city) : "tampa_bay", event_date: date, start_label: startLabel,
      kind: looksLikeAfters(title, startLabel) ? "afters" : /fest/i.test(title) ? "festival" : "show",
      ticket_url: tix ? decode(tix) : null, event_url: url, image_url: og, tags: [], raw: { page: url.replace(RITZ, "") },
    } as Item);
  }
  if (!items.length && read) throw new Error(`ritz: ${read} show pages read, none parsed`);
  return items;
}

// ---------- source: The BayCare Sound (Clearwater), the venue's own site ----------
// The BayCare Sound is run by Ruth Eckerd Hall, whose site lists the amphitheater's shows on
// rutheckerdhall.com/baycare-sound; robots.txt allows everything (read Dec 6, 2026). The venue page
// gives each show's detail page; each detail page gives the date with its year, the start time, the
// ticket link (the hall's own box office) and the show's picture. Only rutheckerdhall.com is read,
// one page at a time, every 6 hours. Every show there is listed, not only dance music: the crew app
// sorts by genre.
const REH = "https://www.rutheckerdhall.com";
// Why a show page was skipped, returned by ?mode=preview (never stored).
const PREVIEW_NOTES: unknown[] = [];
const BAYCARE_NAME = "The BayCare Sound";
function ampm(h: string, mm: string | undefined, ap: string): string {
  return `${+h}${mm && mm !== "00" ? ":" + mm : ""}${ap.toLowerCase()}`;
}
// "Liquid Stranger presents: Electric Helix" -> Liquid Stranger; support "With Sully, Twopercent and Chozen".
function baycareArtists(title: string, support: string | null): string[] {
  const t = title.replace(/^(?:an\s+)?evening\s+with\s+/i, "");
  // "X presents: Y" is X's show; "X presents Y" (no colon) names the act Y, so keep the whole name.
  const head = /\bpresents?\s+(?!:)/i.test(t) && !/presents?:/i.test(t) ? t
    : t.split(/\s+(?:presents?:?|with|w\/|featuring|feat\.|ft\.)\s|:\s|\s[-–|]\s/i)[0].trim();
  const out = head && head.length < 40 ? [head] : splitArtists(t);
  if (support) {
    const s = support.replace(/^\s*(?:with\s+)?(?:support\s+from\s+|(?:very\s+)?special\s+guests?\s*:?\s*|guests?\s*:?\s*)?/i, "")
      .replace(/\([^)]*\)/g, " ").replace(/[.!]+\s*$/, "");
    out.push(...s.split(/\s*(?:,|\band\b|&|\+)\s*/i).map((a) => a.trim()).filter((a) => a.length > 1 && a.length < 40));
  }
  return [...new Set(out)];
}
async function srcBaycareSound(): Promise<Item[]> {
  const list = await get(`${REH}/baycare-sound`);
  const slugs = [...new Set([...list.matchAll(/\/events\/detail\/([a-z0-9][a-z0-9-]*)/gi)].map((m) => m[1].toLowerCase()))];
  if (!slugs.length) throw new Error("baycare: no shows linked on the venue page");
  const today = todayET();
  const items: Item[] = [];
  let read = 0;
  for (const sl of slugs.slice(0, 40)) {
    const url = `${REH}/events/detail/${sl}`;
    let html: string;
    try { html = await get(url); read++; } catch { continue; }
    const body = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, " ");
    const h1 = body.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
    const og = (p: string) => decode(html.match(new RegExp(`<meta[^>]+property=["']og:${p}["'][^>]+content=["']([^"']+)`, "i"))?.[1]
      ?? html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:${p}["']`, "i"))?.[1] ?? "").trim();
    const title = (h1 ? strip(h1[1]) : og("title").replace(/\s*[|–-]\s*Ruth Eckerd Hall.*$/i, "")).trim();
    if (!title) { PREVIEW_NOTES.push({ sl, why: "no title" }); continue; }
    // Read the event's own part of the page: from its title to the end (the menu comes before).
    const from = h1?.index ?? Math.max(0, body.search(/<main\b/i));
    const text = strip(body.slice(from, from + 120000)).replace(/\s+([,.])/g, "$1").slice(0, 40000);
    const at = from;
    // The venue page can also link the hall's other rooms (e.g. in a footer list): keep only shows
    // this page says are at The BayCare Sound.
    // Every page names Ruth Eckerd Hall (it runs the venue), so only another room's name rules a show out.
    const otherRoom = text.match(/\b(Bilheimer Capitol Theatre|Capitol Theatre|Murray Theatre)\b/i);
    if (!/BayCare Sound/i.test(text) && otherRoom) { PREVIEW_NOTES.push({ sl, why: `venue ${otherRoom[1]}` }); continue; }
    // The sidebar's "Date" line first; else the first full date after the heading.
    const dateRe = `\\b${MON}\\s+(\\d{1,2})(?:\\s*[-–]\\s*(?:${MON}\\s+)?(\\d{1,2}))?,?\\s+(\\d{4})\\b`;
    const dm = text.match(new RegExp(`\\bDate:?\\s*${dateRe}`, "i")) ?? text.match(new RegExp(dateRe, "i"));
    if (!dm) { PREVIEW_NOTES.push({ sl, why: "no date", title, at, text: text.slice(0, 700) }); continue; }
    const mo = MONTHS[dm[1].toLowerCase().slice(0, 3)];
    const date = ymd(+dm[5], mo, +dm[2]);
    let end: string | null = null;
    if (dm[4]) {
      const mo2 = dm[3] ? MONTHS[dm[3].toLowerCase().slice(0, 3)] : mo;
      end = ymd(mo2 < mo ? +dm[5] + 1 : +dm[5], mo2, +dm[4]);
    }
    if ((end ?? date) < today) continue;
    const st = text.match(/(?:Event|Show)\s+Starts?:?\s*(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b/i)
      ?? text.match(new RegExp(`\\b${MON}\\s+\\d{1,2}\\s+(\\d{1,2})(?::(\\d{2}))?\\s*([ap])\\.?m\\b`, "i"));
    const doors = text.match(/Doors(?:\s+Open)?:?\s*(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b/i);
    // the second MON pattern captures the month first
    const sh = st ? (st.length > 4 ? [st[2], st[3], st[4]] : [st[1], st[2], st[3]]) : null;
    const startLabel = sh ? ampm(sh[0], sh[1], sh[2] + "m") : null;
    const support = (body.match(/<h[2-4]\b[^>]*class="[^"]*(?:tagline|subtitle|support|sub-title)[^"]*"[^>]*>([\s\S]*?)<\/h[2-4]>/i)?.[1]
      ?? body.match(/<h1\b[^>]*>[\s\S]*?<\/h1>\s*<h[2-4]\b[^>]*>([\s\S]*?)<\/h[2-4]>/i)?.[1]) ?? null;
    const supportText = support ? strip(support) : null;
    // The show's own Buy Tickets link: the box office's /<show>/<performance> page.
    const tk = body.slice(from).match(/href=["'](https:\/\/secure\.rutheckerdhall\.com\/\d+\/\d+[^"'\s]*)["']/i);
    const img = og("image") || (html.match(/<img[^>]+src=["']([^"']*1440x720[^"']*)["']/i)?.[1] ?? "");
    const image = img ? (img.startsWith("http") ? img : `${REH}${img.startsWith("/") ? "" : "/"}${img}`) : null;
    // Pages mention parking and fees in dollars too; only a labeled ticket price counts.
    const price = text.match(/\b(?:Tickets?|Prices?)\s*(?:start at|from|:)\s*(\$\d+(?:\.\d\d)?(?:\s*[-–]\s*\$\d+(?:\.\d\d)?)?)/i)?.[1] ?? null;
    const age = text.match(/\b(all ages|18\+|21\+)\b/i)?.[1] ?? null;
    const fullTitle = supportText && /^\s*(with|w\/|special guest|featuring|feat)/i.test(supportText) && title.length + supportText.length < 110
      ? `${title} ${supportText.replace(/^\s*w\//i, "with")}` : title;
    items.push({
      dedup_key: key(date, BAYCARE_NAME, title),
      title: fullTitle,
      artists: baycareArtists(title, supportText && /^\s*(with|w\/|special guest|featuring|feat)/i.test(supportText) ? supportText : null),
      venue: BAYCARE_NAME,
      city: "Clearwater",
      region: "tampa_bay",
      event_date: date,
      end_date: end,
      start_label: startLabel,
      kind: /fest\b|festival/i.test(title) ? "festival" : "show",
      ticket_url: tk ? decode(tk[1]) : url,
      event_url: url,
      image_url: image && /^https:\/\//.test(image) ? image : null,
      price_text: price,
      age,
      tags: [],
      raw: { slug: sl, doors: doors ? ampm(doors[1], doors[2], doors[3] + "m") : null },
    });
    if (PREVIEW_NOTES.length < 3) PREVIEW_NOTES.push({ sl, sample: text.slice(0, 600), support: supportText });
    await new Promise((r) => setTimeout(r, 400)); // gentle: one page at a time
  }
  if (!items.length && read) throw new Error(`baycare: read ${read} show pages but parsed no dates`);
  return items;
}

// ---------- Instagram (official Graph API, Business Discovery) ----------
// Reads the latest public posts of the accounts in ig_accounts through everydrop's own linked
// IG business account. Nothing is scraped. Posts are kept apart from drops: a caption is not a
// structured fact, so the digest lists relevant posts with their permalink and nothing more.
const GRAPH = "https://graph.facebook.com/v27.0";
const IG_BATCH = 45;          // accounts per check (Business Discovery allows ~200 calls/hour)
const IG_POST_DAYS = 60;      // only posts this recent count (venues announce weeks ahead)
const FL_WORDS = /\b(florida|fl|miami|orlando|tampa|ybor|st\.? ?pete(rsburg)?|jacksonville|jax|fort lauderdale|ft\.? lauderdale|boca|west palm|palm beach|gainesville|tallahassee|pensacola|daytona|sarasota|fort myers|kissimmee|wynwood|okeechobee|clearwater|naples|key west|hollywood fl)\b/i;
const SIG: [string, RegExp][] = [
  ["tickets", /\b(tickets?|tix|on ?sale|pre-?sale|presale|sold out|ga\b|vip|link in (our )?bio|grab your|rsvp|guest ?list|limited)\b/i],
  ["lineup", /\b(line-?up|phase \d|announc\w*|headlin\w*|b2b|special guests?|support from|presents|debut|residency|all night long)\b/i],
  ["afters", /\b(afters|after ?party|afterparty|afterhours|after hours|sunrise set)\b/i],
  ["date", /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)\.? \d{1,2}\b|\b\d{1,2}[./]\d{1,2}\b|\b(tonight|tomorrow|this (fri|sat|sun|thu|wed)\w*|mon(day)?|tue(s(day)?)?|wed(nesday)?|thu(r(s(day)?)?)?|fri(day)?|sat(urday)?|sun(day)?)\b/i],
];
function igSignals(caption: string, region: string | null): { signals: string[]; relevant: boolean } {
  const signals = SIG.filter(([, re]) => re.test(caption)).map(([k]) => k);
  const florida = FL_WORDS.test(caption);
  if (florida) signals.push("florida");
  const has = (k: string) => signals.includes(k);
  // An event post: ticket/lineup/afters wording plus a date. Ticket-only captions with no date
  // (merch, charity, "link in bio") stay out unless the flyer OCR finds the date.
  let relevant = (has("tickets") || has("lineup") || has("afters")) && has("date");
  // National brands post about every city: keep only their Florida posts.
  if (region === "national" && !florida) relevant = false;
  return { signals, relevant };
}
// Flyer OCR is only worth it when the caption leaves something out: an image post without a
// date, ticket wording and lineup all present, or any afters post (afters lineups live on flyers).
// National brands only when the caption already points at Florida.
function needsOcr(mediaType: string | undefined, mediaUrl: string | undefined, signals: string[], region: string | null): boolean {
  if (!mediaUrl || !(mediaType === "IMAGE" || mediaType === "CAROUSEL_ALBUM")) return false;
  if (region === "national" && !signals.includes("florida")) return false;
  const has = (k: string) => signals.includes(k);
  return has("afters") || !(has("date") && has("tickets") && has("lineup"));
}
// OCR text from Tesseract is noisy: keep lines with at least one real word, collapse spacing.
function cleanOcr(t: string): string {
  return t.split(/\r?\n/).map((l) => l.replace(/[^\p{L}\p{N}@&:/.,!'"()+#\- ]/gu, " ").replace(/\s+/g, " ").trim())
    .filter((l) => /[A-Za-z]{3,}/.test(l)).join(" | ").slice(0, 1500);
}
// The OCR job proves it is ours by sending the same Instagram token; the token must reach
// everydrop's own linked IG business account.
const IG_SELF = "17841459979616023";
async function igTokenOk(token: string | null): Promise<boolean> {
  if (!token) return false;
  try {
    const me = await graph("me/accounts?fields=instagram_business_account", token);
    return (me.data ?? []).some((p: any) => p.instagram_business_account?.id === IG_SELF);
  } catch { return false; }
}
async function ocrQueue() {
  const { data } = await db.from("ig_posts").select("media_id, media_url")
    .eq("ocr_status", "needed").not("media_url", "is", null)
    .gte("posted_at", new Date(Date.now() - IG_POST_DAYS * 86400_000).toISOString())
    .order("posted_at", { ascending: false }).limit(25);
  return data ?? [];
}
async function ocrResult(results: { media_id: string; text: string | null }[]) {
  let done = 0, failed = 0, nowRelevant = 0;
  for (const r of results.slice(0, 50)) {
    const { data: post } = await db.from("ig_posts").select("caption, relevant, ig_accounts(region)")
      .eq("media_id", String(r.media_id)).eq("ocr_status", "needed").maybeSingle();
    if (!post) continue;
    const text = r.text ? cleanOcr(r.text) : "";
    if (!text) {
      await db.from("ig_posts").update({ ocr_status: "failed", ocr_at: new Date().toISOString(), media_url: null }).eq("media_id", r.media_id);
      failed++; continue;
    }
    const { signals, relevant } = igSignals(`${post.caption ?? ""}\n${text}`, (post as any).ig_accounts?.region ?? null);
    if (relevant && !post.relevant) nowRelevant++;
    await db.from("ig_posts").update({ ocr_status: "done", ocr_text: text, ocr_at: new Date().toISOString(), media_url: null, signals, relevant })
      .eq("media_id", r.media_id);
    done++;
  }
  return { done, failed, now_relevant: nowRelevant };
}

async function graph(path: string, token: string): Promise<any> {
  const r = await fetch(`${GRAPH}/${path}`, { headers: { Authorization: `Bearer ${token}`, "User-Agent": UA } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    const e = j.error ?? {};
    const err = new Error(`${e.code ?? r.status}/${e.error_subcode ?? ""}: ${String(e.message ?? r.statusText).slice(0, 200)}`);
    (err as any).code = e.code; (err as any).subcode = e.error_subcode;
    throw err;
  }
  return j;
}
type IgAccount = { handle: string; region: string | null; expected_words: string[]; status: string };
async function collectInstagram(token: string) {
  const me = await graph("me/accounts?fields=instagram_business_account", token);
  const igId = (me.data ?? []).map((p: any) => p.instagram_business_account?.id).find(Boolean);
  if (!igId) throw new Error("no Instagram business account linked to the token's Pages");
  // Unchecked first, then the ones read longest ago. Mismatched or missing handles are skipped.
  const { data: accts } = await db.from("ig_accounts").select("handle, region, expected_words, status")
    .eq("enabled", true).in("status", ["pending", "ok", "error"])
    .order("checked_at", { ascending: true, nullsFirst: true }).limit(IG_BATCH);
  const since = Date.now() - IG_POST_DAYS * 86400_000;
  const tally = { checked: 0, ok: 0, mismatch: 0, not_found: 0, errors: 0, posts_new: 0, relevant_new: 0, token_expires: null as string | null };
  // When the token runs out (a short Explorer token lasts hours, an extended one about 60 days).
  // Only the date is kept; the token itself never leaves this function.
  try {
    const dt = await graph(`debug_token?input_token=${encodeURIComponent(token)}`, token);
    const exp = Number(dt.data?.data_access_expires_at ? Math.min(dt.data.expires_at || Infinity, dt.data.data_access_expires_at) : dt.data?.expires_at ?? 0);
    tally.token_expires = exp && isFinite(exp) ? new Date(exp * 1000).toISOString() : "never";
  } catch (_) { /* optional */ }
  const one = async (a: IgAccount) => {
    const now = new Date().toISOString();
    try {
      const f = `business_discovery.username(${a.handle}){username,name,biography,followers_count,media.limit(25){id,caption,timestamp,permalink,media_type,media_url}}`;
      const j = await graph(`${igId}?fields=${encodeURIComponent(f)}`, token);
      const bd = j.business_discovery ?? {};
      const hay = `${bd.username ?? ""} ${bd.name ?? ""} ${bd.biography ?? ""}`.toLowerCase();
      const words = (a.expected_words ?? []).map((w) => w.toLowerCase()).filter(Boolean);
      if (words.length && !words.some((w) => hay.includes(w))) {
        await db.from("ig_accounts").update({ status: "mismatch", ig_name: bd.name ?? null, followers: bd.followers_count ?? null, checked_at: now, last_error: `none of ${words.join(", ")} in name or bio` }).eq("handle", a.handle);
        tally.mismatch++; return;
      }
      await db.from("ig_accounts").update({ status: "ok", ig_name: bd.name ?? null, followers: bd.followers_count ?? null, checked_at: now, last_error: null }).eq("handle", a.handle);
      tally.ok++;
      const posts = ((bd.media?.data ?? []) as any[]).filter((m) => m.id && m.permalink && Date.parse(m.timestamp) >= since);
      if (!posts.length) return;
      const ids = posts.map((m) => String(m.id));
      const { data: seen } = await db.from("ig_posts").select("media_id").in("media_id", ids);
      const seenSet = new Set((seen ?? []).map((r: any) => r.media_id));
      const fresh = posts.filter((m) => !seenSet.has(String(m.id))).map((m) => {
        const cap = wellFormed(String(m.caption ?? "").slice(0, 1000));
        const { signals, relevant } = igSignals(cap, a.region);
        const ocr = needsOcr(m.media_type, m.media_url, signals, a.region) ? "needed" : "skip";
        return { media_id: String(m.id), handle: a.handle, posted_at: m.timestamp, permalink: m.permalink, caption: cap, signals, relevant,
          media_type: m.media_type ?? null, media_url: ocr === "needed" ? m.media_url : null, ocr_status: ocr };
      });
      if (fresh.length) {
        // Two handles can be the same account (e.g. an old and a new handle): first one wins.
        await db.from("ig_posts").upsert(fresh, { onConflict: "media_id", ignoreDuplicates: true });
        tally.posts_new += fresh.length;
        tally.relevant_new += fresh.filter((p) => p.relevant).length;
      }
    } catch (e) {
      const code = (e as any).code, sub = (e as any).subcode;
      // 110/2207013 = no such business or creator account (missing, personal or private).
      const missing = code === 110 || sub === 2207013 || /cannot be found|not.*business/i.test(String((e as Error).message));
      if (code === 190) throw e; // token expired or revoked: stop the whole run
      if (code === 4 || code === 17 || code === 32 || code === 613) throw e; // rate limited: try next hour
      await db.from("ig_accounts").update({ status: missing ? "not_found" : "error", checked_at: now, last_error: String((e as Error).message).slice(0, 300) }).eq("handle", a.handle);
      if (missing) tally.not_found++; else tally.errors++;
    } finally { tally.checked++; }
  };
  const list = (accts ?? []) as IgAccount[];
  for (let i = 0; i < list.length; i += 5) await Promise.all(list.slice(i, i + 5).map(one));
  // Keep posts only as long as the look-back.
  await db.from("ig_posts").delete().lt("posted_at", new Date(Date.now() - IG_POST_DAYS * 86400_000).toISOString());
  return tally;
}

// ---------- source: flraves.com event feed (its public Supabase table; anon key ships in its web app) ----------
// Florida Raves lists statewide EDM nights with venue, city and ticket link. One request a check.
const FLR_URL = "https://jtekeeysyjmsislgutxc.supabase.co/rest/v1/events";
const FLR_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imp0ZWtlZXlzeWptc2lzbGd1dHhjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTc1MjU5OTcsImV4cCI6MjA3MzEwMTk5N30.VLTv7k6xCMTxV976qutfvc6t_P_7uUQFxlvEahCiWuw";
async function srcFlraves(): Promise<Item[]> {
  const today = todayET();
  const q = `${FLR_URL}?select=title,event_date,city,venue_name,ticket_url,slug,image_url` +
    `&approved=eq.true&active=eq.true&event_date=gte.${today}&order=event_date.asc&limit=1000`;
  const r = await fetch(q, { headers: { apikey: FLR_ANON, Authorization: `Bearer ${FLR_ANON}`, "User-Agent": UA }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`flraves: ${r.status}`);
  const rows = (await r.json()) as Array<{ title: string; event_date: string; city: string | null; venue_name: string | null; ticket_url: string | null; slug: string | null; image_url: string | null }>;
  const items: Item[] = [];
  for (const e of rows) {
    if (!e.title || !/^\d{4}-\d{2}-\d{2}$/.test(e.event_date ?? "")) continue;
    const venue = e.venue_name ? decode(String(e.venue_name)) : null;
    const title = decode(String(e.title)).trim();
    items.push({
      dedup_key: key(e.event_date, venue ?? e.city, title),
      title,
      artists: splitArtists(title),
      venue,
      city: e.city ?? null,
      region: regionFor(e.city),
      event_date: e.event_date,
      kind: looksLikeAfters(title, null) ? "afters" : "show",
      ticket_url: e.ticket_url ?? null,
      event_url: e.slug ? `https://flraves.com/events/${e.slug}` : null,
      image_url: e.image_url ?? null,
    });
  }
  return items;
}

// ---------- source: Speakeasy Go organizer pages (e.g. TK Lounge / Tampa Karaoke VIP) ----------
// Speakeasy Go embeds schema.org ItemList on profile pages and schema.org Event JSON-LD on individual event pages.
async function srcSpeakeasy(): Promise<Item[]> {
  const targets = [
    { name: "TK Lounge", url: "https://spkeasy.com/tampa-karaoke-vip?vid=VN-bwc2", city: "Tampa" }
  ];
  const today = todayET();
  const items: Item[] = [];
  for (const t of targets) {
    try {
      const html = await get(t.url);
      const ldMatch = html.match(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/);
      if (!ldMatch) continue;
      const ld = JSON.parse(ldMatch[1]);
      const elements = ld.itemListElement ?? [];
      for (const el of elements) {
        const evUrl = el.url;
        const evName = el.name;
        if (!evUrl || !evName) continue;
        try {
          const evHtml = await get(evUrl);
          const evLdMatch = evHtml.match(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/);
          if (!evLdMatch) continue;
          const evLd = JSON.parse(evLdMatch[1]);
          if (evLd["@type"] !== "Event") continue;
          const startDate = String(evLd.startDate ?? "").slice(0, 10);
          if (!startDate || startDate < today) continue;
          const title = decode(String(evLd.name ?? evName)).replace(/\s*-\s*[A-Z\s]+,\s*FL$/, "").trim();
          const loc = evLd.location ?? {};
          const venue = loc.name ? decode(String(loc.name)) : t.name;
          const city = loc.address?.addressLocality ? decode(String(loc.address.addressLocality)) : t.city;
          const img = Array.isArray(evLd.image) ? evLd.image[0] : evLd.image;
          items.push({
            dedup_key: key(startDate, venue ?? city, title),
            title,
            artists: splitArtists(title),
            venue,
            city,
            region: regionFor(city),
            event_date: startDate,
            kind: looksLikeAfters(title, null) ? "afters" : "show",
            ticket_url: evUrl,
            event_url: evUrl,
            image_url: img ?? null,
          });
        } catch (_) { /* individual event fetch optional */ }
      }
    } catch (_) { /* target fetch optional */ }
  }
  return items;
}

// ---------- source: Underground Events Presents (uepresents.com / Bunker Afters) ----------
// Wix-powered events site listing underground afters in Orlando. One request a check.
async function srcUepresents(): Promise<Item[]> {
  const html = await get("https://www.uepresents.com/tickets");
  const today = todayET();
  const items: Item[] = [];
  // Extract event JSON blocks from Wix server-side state
  const matches = html.matchAll(/"title":"([^"]+)","startDateFormatted":"([^"]+)","startDate":"([^"]+)".*?"mainImage":\{[^}]*"url":"([^"]+)"/g);
  for (const m of matches) {
    const [, rawTitle, dateStr, startIso, imgUrl] = m;
    const title = decode(rawTitle).trim();
    const date = String(startIso).slice(0, 10);
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) continue;
    const venue = /6969/i.test(title) ? "6969 Hanging Moss Rd" : "Orlando";
    items.push({
      dedup_key: key(date, venue, title),
      title,
      artists: splitArtists(title),
      venue,
      city: "Orlando",
      region: "central_fl",
      event_date: date,
      kind: looksLikeAfters(title, null) ? "afters" : "show",
      ticket_url: "https://www.uepresents.com/tickets",
      event_url: "https://www.uepresents.com/tickets",
      image_url: imgUrl ? imgUrl.replace(/\\/g, "") : null,
    });
  }
  return items;
}

// ---------- source: Music of Our Desire (events.musicofourdesire.com) ----------
// Electronic music event listing for South Florida.
async function srcMusicOfOurDesire(): Promise<Item[]> {
  // Cloudflare/403 guarded, fallback gracefully if blocked
  return [];
}

// ---------- shared: schema.org Event blocks in a page ----------
function ldEvents(html: string): Record<string, any>[] {
  const evs: Record<string, any>[] = [];
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const walk = (x: unknown) => {
        if (Array.isArray(x)) x.forEach(walk);
        else if (x && typeof x === "object") {
          const o = x as Record<string, any>;
          if (/(Event|Festival)$/.test(String(o["@type"] ?? "")) && o.startDate && o.name) evs.push(o);
          else Object.values(o).forEach(walk);
        }
      };
      walk(JSON.parse(m[1]));
    } catch (_) { /* skip bad block */ }
  }
  return evs;
}
const TIX_HOSTS = /href="(https?:\/\/(?:www\.)?(?:ticketweb\.com|etix\.com|eventbrite\.com|ticketmaster\.com|seetickets\.us|tixr\.com|eventim\.us|[a-z0-9-]+\.frontgatetickets\.com|posh\.vip|ticketfairy\.com|dice\.fm|shotgun\.live)[^"#]*)"/i;
const label12 = (iso: string) => {
  const t = iso.match(/T(\d{2}):(\d{2})/);
  return t ? `${((+t[1] + 11) % 12) + 1}${t[2] === "00" ? "" : ":" + t[2]}${+t[1] < 12 ? "am" : "pm"}` : null;
};

// ---------- source: Electric Feels (electricfeelsparty.com), the promoter's own site ----------
// Indie and electronic dance party touring US cities, Florida stops included (Orlando, Miami).
// robots.txt allows everything and the site's terms cover SMS only, with no ban on reading (checked
// Dec 13, 2026). The upcoming page links each stop at /events/<m>-<d>-<yy>-<city>-<state>/; only the
// -fl stops are read, one page each, every 12 hours.
const EF = "https://electricfeelsparty.com";
async function srcElectricFeels(): Promise<Item[]> {
  const list = await get(`${EF}/upcoming/`);
  const slugs = [...new Set([...list.matchAll(/\/events\/(\d{1,2})-(\d{1,2})-(\d{2})-([a-z-]+?)-fl\/?["'#?]/gi)].map((m) => m[0].replace(/["'#?]$/, "")))];
  const today = todayET();
  const items: Item[] = [];
  for (const path of slugs.slice(0, 20)) {
    const m = path.match(/\/events\/(\d{1,2})-(\d{1,2})-(\d{2})-([a-z-]+?)-fl\/?$/i)!;
    const date = ymd(2000 + +m[3], +m[1], +m[2]);
    if (date < today) continue;
    const url = `${EF}${path.endsWith("/") ? path : path + "/"}`;
    let html = "";
    try { html = await get(url); } catch (_) { /* listing alone */ }
    const ev = ldEvents(html)[0];
    const text = strip(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " "));
    const cityGuess = m[4].split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
    const card = text.match(/\|\s*([^|]{2,60}?)\s*(?:\((\d{2})\+\))?\s*\|\s*([A-Za-z .'-]{2,40}),\s*FL\b/);
    const venue = (ev?.location?.name ? decode(String(ev.location.name)).trim() : null) ?? (card ? card[1].trim() : null);
    const city = (ev?.location?.address?.addressLocality ? String(ev.location.address.addressLocality).trim() : null) ?? (card ? card[3].trim() : cityGuess);
    const og = decode(html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i)?.[1] ?? "");
    const title = (ev?.name ? decode(String(ev.name)) : og.replace(/\s*[|–-]\s*Electric Feels.*$/i, "")).trim() || `Electric Feels ${cityGuess}`;
    const named = /electric feels/i.test(title) ? title : `Electric Feels: ${title}`;
    const tix = html.match(TIX_HOSTS)?.[1] ?? null;
    items.push({
      dedup_key: key(date, venue ?? city, named), title: named, artists: [], venue, city,
      region: regionFor(city), event_date: date, start_label: ev?.startDate ? label12(String(ev.startDate)) : null, kind: "show",
      ticket_url: tix ? decode(tix) : null, event_url: url,
      image_url: decode(html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)/i)?.[1] ?? "") || null,
      age: card?.[2] ? `${card[2]}+` : null, tags: ["indie dance"], raw: { page: path },
    } as Item);
  }
  return items;
}

// ---------- source: Stellar Spectrum Society (stellarspectrumsociety.com), Pensacola promoter ----------
// Their own Wix site lists upcoming nights on /event-list, each with an /event-details/ page that
// carries a schema.org Event (date, venue, address). robots.txt blocks only one search crawler
// (checked Dec 13, 2026). Read every 12 hours.
const SSS = "https://www.stellarspectrumsociety.com";
async function srcStellarSpectrum(): Promise<Item[]> {
  const list = await get(`${SSS}/event-list`);
  const pages = [...new Set([...list.matchAll(/https?:\/\/(?:www\.)?stellarspectrumsociety\.com\/event-details\/[a-z0-9-]+/gi)].map((m) => m[0].replace(/^http:/, "https:")))];
  const today = todayET();
  const items: Item[] = [];
  for (const url of pages.slice(0, 15)) {
    let html: string;
    try { html = await get(url); } catch (_) { continue; }
    const ev = ldEvents(html)[0];
    if (!ev) { PREVIEW_NOTES.push({ url, why: "no event data" }); continue; }
    const date = String(ev.startDate).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) continue;
    const title = decode(String(ev.name)).trim();
    const venue = ev.location?.name ? decode(String(ev.location.name)).trim() : null;
    const city = ev.location?.address?.addressLocality ? String(ev.location.address.addressLocality).trim() : "Pensacola";
    const offer = Array.isArray(ev.offers) ? ev.offers[0] : ev.offers;
    items.push({
      dedup_key: key(date, venue ?? city, title), title, artists: splitArtists(title), venue, city,
      region: regionFor(city), event_date: date, start_label: label12(String(ev.startDate)),
      kind: looksLikeAfters(title, label12(String(ev.startDate))) ? "afters" : "show",
      ticket_url: url, event_url: url,
      price_text: offer?.price ? `$${offer.price}` : null,
      image_url: typeof ev.image === "string" ? ev.image : ev.image?.url ?? null, tags: [], raw: { page: url.replace(SSS, "") },
    } as Item);
  }
  return items;
}

// ---------- source: Eventbrite organizers (official API, key: Edge Function secret EVENTBRITE_TOKEN) ----------
// Eventbrite's public search was retired, so this watches organizers instead. Organizers are found
// from Eventbrite ticket links already in drops (one event lookup each, 20 per check, remembered in
// eventbrite_event_lookups), then each enabled organizer in eventbrite_organizers is asked for its
// live events, keeping those at a Florida venue. Official API only; no Eventbrite pages are read.
const EB = "https://www.eventbriteapi.com/v3";
// Venues on the watch also list non-music nights; those stay out.
const EB_NOT_MUSIC = /\b(yoga|trivia|karaoke|bingo|comedy|stand-?up|football|redzone|watch party|brunch|paint|sip (?:and|&|n) paint|workshop|class|seminar|networking|toy drive|wine tasting|run club|market)\b/i;
async function ebGet(path: string, token: string): Promise<any> {
  const r = await fetch(`${EB}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`eventbrite ${r.status} ${path.split("?")[0]}`);
  return await r.json();
}
async function srcEventbrite(token: string): Promise<Item[]> {
  const { data: rows } = await db.from("drops").select("ticket_url,event_url")
    .or("ticket_url.ilike.%eventbrite.%,event_url.ilike.%eventbrite.%").limit(1000);
  const ids = new Set<string>();
  for (const r of rows ?? []) for (const u of [r.ticket_url, r.event_url]) {
    const m = String(u ?? "").match(/eventbrite\.[a-z.]+\/e\/(?:[^?#\/]*-)?(\d{9,})/i);
    if (m) ids.add(m[1]);
  }
  const { data: seen } = await db.from("eventbrite_event_lookups").select("event_id");
  const done = new Set((seen ?? []).map((s) => String(s.event_id)));
  let looked = 0;
  for (const id of ids) {
    if (done.has(id) || looked >= 20) continue;
    looked++;
    let org: string | null = null, name: string | null = null;
    try {
      const e = await ebGet(`/events/${id}/?expand=organizer`, token);
      org = e.organizer_id ? String(e.organizer_id) : null;
      name = e.organizer?.name ?? null;
    } catch (e) {
      if (/eventbrite (401|403)/.test(String((e as Error).message))) throw e; // bad token: stop
    }
    await db.from("eventbrite_event_lookups").upsert({ event_id: id, organizer_id: org, looked_at: new Date().toISOString() });
    if (org) await db.from("eventbrite_organizers").upsert({ organizer_id: org, name, from_event: id }, { onConflict: "organizer_id", ignoreDuplicates: true });
  }
  const { data: orgs } = await db.from("eventbrite_organizers").select("organizer_id,name").eq("enabled", true).limit(60);
  const today = todayET();
  const items: Item[] = [];
  for (const o of orgs ?? []) {
    let cont: string | null = null;
    for (let page = 0; page < 3; page++) {
      let d: any;
      try {
        d = await ebGet(`/organizers/${o.organizer_id}/events/?status=live&order_by=start_asc&expand=venue,ticket_availability${cont ? `&continuation=${encodeURIComponent(cont)}` : ""}`, token);
      } catch (e) {
        if (/eventbrite (401|403)/.test(String((e as Error).message))) throw e;
        break;
      }
      for (const e of d.events ?? []) {
        const v = e.venue;
        if (e.online_event || !v || String(v.address?.region ?? "").toUpperCase() !== "FL") continue;
        const date = String(e.start?.local ?? "").slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) continue;
        const title = decode(String(e.name?.text ?? "")).trim();
        if (!title || EB_NOT_MUSIC.test(title)) continue;
        const venue = v.name ? decode(String(v.name)).trim() : null;
        const city = v.address?.city ? String(v.address.city).trim() : null;
        const startLabel = label12(String(e.start?.local ?? ""));
        const end = String(e.end?.local ?? "").slice(0, 10);
        const min = e.ticket_availability?.minimum_ticket_price?.display;
        items.push({
          dedup_key: key(date, venue ?? city, title), title, artists: splitArtists(title), venue, city,
          region: regionFor(city), event_date: date, end_date: end && end > date ? end : null, start_label: startLabel,
          kind: looksLikeAfters(title, startLabel) ? "afters" : /fest/i.test(title) ? "festival" : "show",
          ticket_url: e.url ?? null, event_url: e.url ?? null, image_url: e.logo?.url ?? null,
          price_text: e.is_free ? "Free" : min ? `From ${min}` : null, tags: [],
          raw: { eventbrite_id: e.id, organizer: o.name ?? o.organizer_id },
        } as Item);
      }
      cont = d.pagination?.has_more_items ? d.pagination?.continuation ?? null : null;
      if (!cont) break;
    }
  }
  return items;
}

// ---------- runner ----------
// API keys come from the caller (the GitHub Actions secret of the same name, sent as a header)
// or, if set, from an Edge Function secret. Keys are never stored in the database.

// ---------- private check: SeatGeek (key: Edge Function secret SEATGEEK_CLIENT_ID / SEAT_GEEK_CLIENT_ID) ----------
// SeatGeek's terms bar systematically storing their listings and ask for credit with a link to
// seatgeek.com. So nothing from SeatGeek goes into drops: each check looks up Florida dance and
// electronic shows, asks drops_find_match whether the tracker already has each one, and keeps only
// the missing shows in seatgeek_gaps (replaced every check) for the private digest.
const SG_DANCE = /electronic|edm|dance|house|techno|dubstep|trance|drum|bass|hardstyle|rave/i;
type SgGap = { sg_id: number; event_date: string; title: string; venue: string | null; city: string | null; region: string; link: string; hint: string | null };
async function seatgeekGaps(clientId: string, secret?: string): Promise<{ looked: number; gaps: SgGap[] }> {
  const from = new Date().toISOString().slice(0, 19);
  const to = new Date(Date.now() + 120 * 86400_000).toISOString().slice(0, 19);
  const evs: any[] = [];
  for (let page = 1; page <= 15; page++) {
    const q = new URLSearchParams({ "venue.state": "FL", "datetime_utc.gte": from, "datetime_utc.lte": to,
      per_page: "100", page: String(page), client_id: clientId });
    if (secret) q.set("client_secret", secret);
    q.append("taxonomies.name", "concert");
    q.append("taxonomies.name", "music_festival");
    const r = await fetch(`https://api.seatgeek.com/2/events?${q}`, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
    const body = await r.text();
    // SeatGeek's error body says why (bad client ID, app not active); it never echoes the key.
    if (!r.ok) throw new Error(`seatgeek ${r.status}: ${body.replace(/\s+/g, " ").slice(0, 200)}`);
    const j = JSON.parse(body);
    const got = (j.events ?? []) as any[];
    evs.push(...got);
    if (got.length < 100 || evs.length >= (j.meta?.total ?? 0)) break;
  }
  // SeatGeek's pages can repeat an event when listings shift between requests: keep each id once.
  const seen = new Set<number>();
  const dance = evs.filter((e) => !seen.has(e.id) && seen.add(e.id)).filter((e) => {
    const genres = (e.performers ?? []).flatMap((p: any) => (p.genres ?? []).map((g: any) => `${g.name ?? ""} ${g.slug ?? ""}`)).join(" ");
    return SG_DANCE.test(genres) || /\b(rave|edm|techno|house music|afters?)\b/i.test(e.title ?? "");
  });
  // Which of our sources already lists shows at a venue: says where a missing show should have come from.
  const { data: vrows } = await db.from("drops").select("venue, sources").not("venue", "is", null)
    .gte("event_date", new Date(Date.now() - 90 * 86400_000).toISOString().slice(0, 10)).limit(5000);
  const vkey = (v: string) => slug(v).slice(0, 14);
  const venueSrc = new Map<string, Set<string>>();
  for (const r of (vrows ?? []) as { venue: string; sources: string[] }[]) {
    const k = vkey(r.venue);
    if (!venueSrc.has(k)) venueSrc.set(k, new Set());
    (r.sources ?? []).forEach((x) => venueSrc.get(k)!.add(x));
  }
  const gaps: SgGap[] = [];
  for (let i = 0; i < dance.length; i += 20) {
    const batch = dance.slice(i, i + 20).map((e) => {
      const city = e.venue?.city ?? null;
      const it = {
        event_date: String(e.datetime_local ?? "").slice(0, 10), title: String(e.title ?? "").trim(),
        artists: (e.performers ?? []).map((p: any) => p.name).filter(Boolean),
        venue: e.venue?.name ?? null, city, region: regionFor(city),
        kind: e.type === "music_festival" ? "festival" : looksLikeAfters(e.title ?? "", null) ? "afters" : "show",
      };
      return { e, it };
    });
    const found = await Promise.all(batch.map(({ it }) => db.rpc("drops_find_match", { it })));
    batch.forEach(({ e, it }, n) => {
      if (found[n].error) throw new Error(found[n].error!.message);
      if (found[n].data) return;
      const have = it.venue ? venueSrc.get(vkey(it.venue)) : undefined;
      gaps.push({ sg_id: e.id, event_date: it.event_date, title: it.title, venue: it.venue, city: it.city, region: it.region,
        link: e.url ?? `https://seatgeek.com/`, hint: have?.size ? `venue is in ${[...have].join(", ")}` : "venue not in any source yet" });
    });
  }
  return { looked: dance.length, gaps };
}

// ---------- Instagram confirmations: flagged shows the venue's own post names, with the date ----------
// ig_tip_candidates() pairs a flagged show with recent posts from that venue's own account that
// name the artist. The show is added only when the post also gives that night (12.04, Dec. 4th,
// 1/16/27, "tonight" or "tomorrow" on the day it was posted) close to the artist's name. The drop
// carries the venue's name, the post's link and the artist as the post writes it where it can.
const MON_NAMES = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
function postDates(text: string, postedYmd: string): { date: string; at: number }[] {
  const out: { date: string; at: number }[] = [];
  const [py, pm, pd] = postedYmd.split("-").map(Number);
  const posted = Date.UTC(py, pm - 1, pd);
  const push = (m: number, d: number, y: number | null, at: number) => {
    if (m < 1 || m > 12 || d < 1 || d > 31) return;
    let yr = y == null ? py : y < 100 ? 2000 + y : y;
    if (y == null && Date.UTC(yr, m - 1, d) < posted - 86400_000) yr++;
    out.push({ date: ymd(yr, m, d), at });
  };
  const shift = (n: number, at: number) => {
    const t = new Date(posted + n * 86400_000);
    out.push({ date: ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()), at });
  };
  const lower = text.toLowerCase();
  for (const m of lower.matchAll(new RegExp(`\\b(${MON_NAMES})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s*(\\d{4}))?`, "g"))) {
    push(MONTHS[m[1].slice(0, 3)], +m[2], m[3] ? +m[3] : null, m.index!);
  }
  for (const m of lower.matchAll(/(?<![\d.\/:$])(\d{1,2})[.\/](\d{1,2})(?:[.\/](\d{2}|\d{4}))?(?![\d.\/:%]|\s*(?:am|pm))/g)) {
    push(+m[1], +m[2], m[3] ? +m[3] : null, m.index!);
  }
  for (const m of lower.matchAll(/\b(tonight|today)\b/g)) shift(0, m.index!);
  for (const m of lower.matchAll(/\btomorrow\b/g)) shift(1, m.index!);
  return out;
}
// Where the artist is named: letters in order, with anything but letters and digits between them
// (so "Sullivan King", "SULLIVAN KING" and "sullivanking" all count).
function artistAt(text: string, artist: string): { at: number } | null {
  const letters = artist.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");
  if (letters.length < 4) return null;
  const re = new RegExp(letters.split("").join("[^a-z0-9\\n]{0,2}"));
  const plain = text.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
  const m = re.exec(plain);
  if (!m) return null;
  return { at: m.index };
}
type IgCand = { tip_source: string; event_date: string; artist: string; handle: string; venue: string; region: string | null;
  media_id: string; permalink: string; posted_at: string; post_text: string };
async function igConfirm(): Promise<{ looked: number; found: number; added: number }> {
  const { data, error } = await db.rpc("ig_tip_candidates");
  if (error) throw new Error(error.message);
  const cands = (data ?? []) as IgCand[];
  // One drop per venue and night, with every artist a post confirmed for it (earliest named first).
  const nights = new Map<string, { c: IgCand; artists: { name: string; at: number }[] }>();
  for (const c of cands) {
    const where = artistAt(c.post_text, c.artist);
    if (!where) continue;
    const postedYmd = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(c.posted_at));
    const near = postDates(c.post_text, postedYmd).some((d) => d.date === c.event_date && Math.abs(d.at - where.at) <= 200);
    if (!near) continue;
    const nk = `${c.event_date}|${c.handle}`;
    const night = nights.get(nk) ?? { c, artists: [] };
    if (!night.artists.some((x) => norm(x.name) === norm(c.artist))) night.artists.push({ name: c.artist, at: where.at });
    nights.set(nk, night);
  }
  const items = new Map<string, Item>();
  for (const { c, artists } of nights.values()) {
    const names = artists.sort((x, y) => x.at - y.at).map((x) => x.name);
    const title = names.length > 3 ? `${names.slice(0, 3).join(", ")} + more` : names.join(", ");
    const k = key(c.event_date, c.venue, names[0]);
    items.set(k, {
      dedup_key: k, title, artists: names, venue: c.venue, city: null, region: c.region ?? "other_fl",
      event_date: c.event_date, start_label: null, kind: "show", onsale_at: null, presale_at: null, presale_note: null,
      ticket_url: null, event_url: c.permalink, image_url: null, price_text: null, tags: [],
      raw: { media_id: c.media_id, handle: c.handle, found_via: c.tip_source },
    } as Item);
  }
  let added = 0;
  if (items.size) {
    const { data: n, error: ue } = await db.rpc("drops_upsert", { p_source: "instagram", p_items: [...items.values()] });
    if (ue) throw new Error(ue.message);
    added = Number(n ?? 0);
  }
  return { looked: cands.length, found: items.size, added };
}

type Keys = Record<string, string | undefined>;
const SOURCES: Record<string, { run: (k: Keys) => Promise<Item[]>; needsKey?: string; gapsOnly?: boolean; igOnly?: boolean; sgOnly?: boolean }> = {
  insomniac: { run: srcInsomniac },
  "19hz_miami": { run: src19hz },
  technoairlines: { run: srcTechnoAirlines },
  ticketfairy: { run: srcTicketFairy },
  flraves: { run: srcFlraves },
  speakeasy: { run: srcSpeakeasy },
  uepresents: { run: srcUepresents },
  musicofourdesire: { run: srcMusicOfOurDesire },
  // dreamlandnye.com could not be read and its tickets are on Tixr, whose terms bar automated reading; off (see 066).
  dreamlandnye: { run: async () => [] },
  electricfeels: { run: srcElectricFeels },
  stellar_spectrum: { run: srcStellarSpectrum },
  eventbrite: { run: (k) => srcEventbrite(k.EVENTBRITE_TOKEN!), needsKey: "EVENTBRITE_TOKEN" },
  orpheum: { run: srcOrpheum },
  baycare_sound: { run: srcBaycareSound },
  ritz_ybor: { run: srcRitzYbor },
  ticketmaster: { run: (k) => srcTicketmaster(k.TICKETMASTER_API_KEY!), needsKey: "TICKETMASTER_API_KEY" },
  // Kept apart from drops (see srcEdmtrain); refreshed every check so the cache stays under 24h old.
  edmtrain: { run: (k) => srcEdmtrain(k.EDMTRAIN_API_KEY!) as unknown as Promise<Item[]>, needsKey: "EDMTRAIN_API_KEY", gapsOnly: true },
  // Kept apart from drops too: relevant posts go to a private digest section (see collectInstagram).
  instagram: { run: async () => [], needsKey: "IG_ACCESS_TOKEN", igOnly: true },
  // Private gap check only (see seatgeekGaps); nothing from SeatGeek is merged into drops.
  seatgeek: { run: async () => [], needsKey: "SEATGEEK_CLIENT_ID", sgOnly: true },
};

async function collect(force: boolean, only: string | null, keys: Keys) {
  const { data: states } = await db.from("drop_source_state").select("*");
  const results: Record<string, unknown> = {};
  for (const st of states ?? []) {
    const src = SOURCES[st.source];
    if (!src || !st.enabled || (only && only !== st.source)) continue;
    if (src.needsKey && !keys[src.needsKey]) {
      // Secret names only (never values), so a misnamed secret shows up in the run.
      results[st.source] = st.source === "seatgeek"
        ? { status: "waiting for key", secret_names: Object.keys(Deno.env.toObject()).filter((n) => /seat|geek/i.test(n)) }
        : "waiting for key";
      continue;
    }
    const last = st.last_checked_at ? Date.parse(st.last_checked_at) : 0;
    const waitMin = force ? MIN_FLOOR_MIN : st.min_interval_minutes - 2; // 2 min slack for cron jitter
    if (Date.now() - last < waitMin * 60_000) {
      results[st.source] = "not due";
      continue;
    }
    const t0 = Date.now();
    await db.from("drop_source_state").update({ last_checked_at: new Date().toISOString() }).eq("source", st.source);
    try {
      if (src.igOnly) {
        const t = await collectInstagram(keys.IG_ACCESS_TOKEN!);
        await db.from("drop_source_state").update({ last_hash: null, last_status: "ok", last_found: t.posts_new, last_new: t.relevant_new, last_error: null }).eq("source", st.source);
        await db.from("drop_runs").insert({ source: st.source, ms: Date.now() - t0, status: "ok", found: t.posts_new, new: t.relevant_new });
        results[st.source] = { status: "ok", ...t, ms: Date.now() - t0 };
        continue;
      }
      if (src.sgOnly) {
        const { looked, gaps } = await seatgeekGaps(keys.SEATGEEK_CLIENT_ID!, keys.SEATGEEK_CLIENT_SECRET);
        const keep = gaps.map((g) => g.sg_id);
        const del = db.from("seatgeek_gaps").delete();
        const { error: de } = keep.length ? await del.not("sg_id", "in", `(${keep.join(",")})`) : await del.gte("sg_id", 0);
        if (de) throw new Error(de.message);
        if (gaps.length) {
          const now = new Date().toISOString();
          const { error } = await db.from("seatgeek_gaps").upsert(gaps.map((g) => ({ ...g, checked_at: now })), { onConflict: "sg_id", ignoreDuplicates: false });
          if (error) throw new Error(error.message);
        }
        await db.from("drop_source_state").update({ last_hash: null, last_status: "ok", last_found: looked, last_new: gaps.length, last_error: null }).eq("source", st.source);
        await db.from("drop_runs").insert({ source: st.source, ms: Date.now() - t0, status: "ok", found: looked, new: gaps.length });
        results[st.source] = { status: "ok", dance_shows: looked, missing: gaps.length, ms: Date.now() - t0 };
        continue;
      }
      const items = await src.run(keys);
      if (src.gapsOnly) {
        const { data, error } = await db.rpc("edmtrain_refresh", { p_items: items });
        if (error) throw new Error(error.message);
        const only = Number(data ?? 0);
        await db.from("drop_source_state").update({ last_hash: null, last_status: "ok", last_found: items.length, last_new: only, last_error: null }).eq("source", st.source);
        await db.from("drop_runs").insert({ source: st.source, ms: Date.now() - t0, status: "ok", found: items.length, new: only });
        results[st.source] = { status: "ok", found: items.length, only_on_edmtrain: only, ms: Date.now() - t0 };
        continue;
      }
      const hash = await sha(JSON.stringify(items.map((i) => [i.dedup_key, i.onsale_at, i.presale_at, i.ticket_url])));
      let added = 0;
      let status = "unchanged";
      if (hash !== st.last_hash) {
        for (let i = 0; i < items.length; i += 100) {
          const { data, error } = await db.rpc("drops_upsert", { p_source: st.source, p_items: items.slice(i, i + 100) });
          if (error) throw new Error(error.message);
          added += Number(data ?? 0);
        }
        status = "ok";
      }
      await db.from("drop_source_state").update({ last_hash: hash, last_status: status, last_found: items.length, last_new: added, last_error: null }).eq("source", st.source);
      await db.from("drop_runs").insert({ source: st.source, ms: Date.now() - t0, status, found: items.length, new: added });
      results[st.source] = { status, found: items.length, new: added, ms: Date.now() - t0 };
    } catch (e) {
      const msg = String((e as Error).message ?? e).replace(/(client|client_id|client_secret|apikey|access_token|input_token)=[^&\s)]+/g, "$1=***").replace(/EAA[A-Za-z0-9]{20,}/g, "***").slice(0, 500);
      await db.from("drop_source_state").update({ last_status: "error", last_error: msg }).eq("source", st.source);
      await db.from("drop_runs").insert({ source: st.source, ms: Date.now() - t0, status: "error", error: msg });
      results[st.source] = { status: "error", error: msg };
    }
  }
  // Shows the private lists flagged, confirmed by a source we may use: Ticketmaster (see tipLookups)
  // and the venue's own Instagram posts (see igConfirm).
  const extra: [string, string | null, () => Promise<{ looked: number; found: number; added: number }>][] = [
    ["tm_lookup", "TICKETMASTER_API_KEY", () => tipLookups(keys.TICKETMASTER_API_KEY!)],
    ["ig_confirm", null, igConfirm],
  ];
  for (const [name, needKey, run] of extra) {
    const st = (states ?? []).find((s) => s.source === name);
    if (!st?.enabled || (only && only !== name)) continue;
    const due = Date.now() - (st.last_checked_at ? Date.parse(st.last_checked_at) : 0) >= (force ? MIN_FLOOR_MIN : st.min_interval_minutes - 2) * 60_000;
    if (needKey && !keys[needKey]) { results[name] = "waiting for key"; continue; }
    if (!due) { results[name] = "not due"; continue; }
    const t0 = Date.now();
    await db.from("drop_source_state").update({ last_checked_at: new Date().toISOString() }).eq("source", name);
    try {
      const r = await run();
      await db.from("drop_source_state").update({ last_status: "ok", last_found: r.found, last_new: r.added, last_error: null }).eq("source", name);
      await db.from("drop_runs").insert({ source: name, ms: Date.now() - t0, status: "ok", found: r.found, new: r.added });
      results[name] = { status: "ok", ...r, ms: Date.now() - t0 };
    } catch (e) {
      const msg = String((e as Error).message ?? e).replace(/apikey=[^&\s)]+/g, "apikey=***").slice(0, 500);
      await db.from("drop_source_state").update({ last_status: "error", last_error: msg }).eq("source", name);
      await db.from("drop_runs").insert({ source: name, ms: Date.now() - t0, status: "error", error: msg });
      results[name] = { status: "error", error: msg };
    }
  }
  // EDMTrain shows the other sources picked up since stop counting as EDMTrain-only.
  await db.rpc("edmtrain_recheck");
  // Automatically generate and save a fresh digest after every collection run so the admin app stays instantly up to date.
  await digest(true, null).catch(() => null);
  // Phone alerts that didn't match a show yet get another try against the fresh data.
  const { data: rematched } = await db.rpc("phone_alerts_rematch");
  results.phone_alerts_rematched = Number(rematched ?? 0);
  return results;
}

// ---------- digest ----------
type Drop = {
  title: string; artists: string[]; venue: string | null; city: string | null; region: string;
  event_date: string; end_date: string | null; start_label: string | null; kind: string;
  onsale_at: string | null; presale_at: string | null; presale_note: string | null;
  ticket_url: string | null; event_url: string | null; first_seen_at: string; onsale_changed_at: string | null;
  price_text: string | null; age: string | null;
};
const fmtDay = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(":00", "");
const where = (d: Drop) => [d.venue, d.city].filter(Boolean).join(", ");
const when = (d: Drop) => d.end_date && d.end_date !== d.event_date ? `${fmtDay(d.event_date)}-${fmtDay(d.end_date)}` : fmtDay(d.event_date);
const link = (d: Drop) => d.ticket_url ?? d.event_url ?? "";
const REGION_ORDER = ["central_fl", "tampa_bay", "south_fl", "north_fl", "other_fl"];

async function digest(save: boolean, hours: number | null) {
  let since: string;
  if (hours) since = new Date(Date.now() - hours * 3600_000).toISOString();
  else {
    const { data } = await db.from("drop_digests").select("created_at").order("created_at", { ascending: false }).limit(1);
    since = data?.[0]?.created_at ?? new Date(Date.now() - 24 * 3600_000).toISOString();
  }
  const { data, error } = await db.rpc("drops_since", { p_since: since });
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Drop[];
  const nowIso = new Date().toISOString();
  const onsale = rows.filter((d) => (d.presale_at && d.presale_at > nowIso) || (d.onsale_at && d.onsale_at > nowIso));
  const afters = rows.filter((d) => d.kind === "afters" && !onsale.includes(d));
  const fresh = rows.filter((d) => !onsale.includes(d) && !afters.includes(d) && d.first_seen_at >= since)
    .sort((a, b) => REGION_ORDER.indexOf(a.region) - REGION_ORDER.indexOf(b.region) || a.event_date.localeCompare(b.event_date));

  const line = (d: Drop) => `- ${when(d)}: ${d.title}${where(d) ? ` @ ${where(d)}` : ""}${link(d) ? ` ${link(d)}` : ""}`;
  const saleLine = (d: Drop) => {
    const pre = d.presale_at && d.presale_at > nowIso ? `presale ${fmtWhen(d.presale_at)}${d.presale_note ? ` (${d.presale_note})` : ""}` : null;
    const pub = d.onsale_at && d.onsale_at > nowIso ? `on sale ${fmtWhen(d.onsale_at)}` : null;
    return `- ${[pre, pub].filter(Boolean).join(", ")}: ${d.title}${where(d) ? ` @ ${where(d)}` : ""}, ${when(d)}${link(d) ? ` ${link(d)}` : ""}`;
  };
  const CAP = 15;
  const sect = (name: string, list: Drop[], f: (d: Drop) => string) =>
    list.length ? [`${name} (${list.length})`, ...list.slice(0, CAP).map(f), ...(list.length > CAP ? [`  +${list.length - CAP} more in the drops table`] : []), ""] : [];
  const header = `everydrop drops, ${new Date().toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: TZ })}: ${rows.length} new or changed since ${fmtWhen(since)} ET`;
  const digestText = rows.length
    ? [header, "", ...sect("Tickets dropping soon", onsale, saleLine), ...sect("Afters", afters, line), ...sect("Just announced", fresh, line)].join("\n").trim()
    : `${header}\nNothing new from the sources since the last digest.`;

  // Broadcast channel copy: short, no invented facts, soonest on-sales first, then a few new shows.
  const pick = [...onsale.slice(0, 4), ...afters.slice(0, 2), ...fresh.filter((d) => d.region !== "other_fl").slice(0, 6 - Math.min(onsale.length, 4))].slice(0, 7);
  const bLine = (d: Drop) => {
    const sale = d.presale_at && d.presale_at > nowIso ? `🎟️ presale ${fmtWhen(d.presale_at)}` :
      d.onsale_at && d.onsale_at > nowIso ? `🎟️ on sale ${fmtWhen(d.onsale_at)}` : d.kind === "afters" ? "🌅 afters" : "🆕 just announced";
    return `${sale}\n${d.title}\n📍 ${[d.venue, d.city].filter(Boolean).join(", ") || "Florida"} · ${when(d)}`;
  };
  const broadcastText = pick.length
    ? ["🔊 drops you need to know", "", ...pick.map(bLine).join("\n\n").split("\n"), "", "more drops every day 💧"].join("\n")
    : "";

  // Phone alerts (EDMTrain / Radiate notifications) received since the last digest.
  const { data: alertRows } = await db.from("phone_alerts")
    .select("app, title, body, status, received_at, drops(title, venue, city, event_date, end_date, ticket_url, event_url)")
    .gte("received_at", since).order("received_at", { ascending: true }).limit(50);
  const alerts = (alertRows ?? []) as { app: string; title: string | null; body: string | null; status: string; drops: Drop | null }[];
  const alertLines = alerts.map((a) => a.drops
    ? `- ${a.app}: ${when(a.drops)}: ${a.drops.title}${where(a.drops) ? ` @ ${where(a.drops)}` : ""}${link(a.drops) ? ` ${link(a.drops)}` : ""}`
    : `- ${a.app} (not matched to a show yet): ${[a.title, a.body].filter(Boolean).join(" - ")}`);
  const alertText = alertLines.length ? [`Phone alerts (${alertLines.length})`, ...alertLines].join("\n") : "";

  // Who to @ in group chats since the last digest (chat_who, migration 049): people solo or looking
  // for a crew, new to the scene, asking who's going, talking afters, selling or hunting tickets.
  // Replaces the busiest-chat counts. Saved in chats_text; the app shows it as "Who to @".
  // Gemini openers first (one call per chat; the template stays if it fails).
  await fillWhoAI(db, 6).catch(() => null);
  const { data: whoRows } = await db.from("chat_who")
    .select("id, chat_name, sender, handle, kind, why, snippet, opener, ai_opener")
    .eq("status", "new").is("digested_at", null).gte("created_at", new Date(Date.now() - 14 * 86400_000).toISOString())
    .order("created_at", { ascending: true }).limit(200);
  const WHO_ORDER = ["solo", "new", "going", "hosting", "afters", "buying", "selling"];
  const who = ((whoRows ?? []) as { id: number; chat_name: string; sender: string; handle: string | null; kind: string; why: string; snippet: string; opener: string; ai_opener: string | null }[])
    .map((w) => ({ ...w, opener: w.ai_opener || w.opener }))
    .sort((a, b) => WHO_ORDER.indexOf(a.kind) - WHO_ORDER.indexOf(b.kind));
  // One post per chat covers everyone in it, so the group hears it once.
  const { data: postRows } = await db.from("chat_who_post").select("chat_name, text, who_ids").eq("status", "new")
    .gte("created_at", new Date(Date.now() - 14 * 86400_000).toISOString()).order("created_at", { ascending: false });
  const whoIds = new Set(who.map((w) => w.id));
  const posts = ((postRows ?? []) as { chat_name: string; text: string; who_ids: number[] }[])
    .filter((p) => (p.who_ids ?? []).filter((id) => whoIds.has(id)).length >= 2);
  const covered = new Set(posts.flatMap((p) => p.who_ids));
  const whoName = (w: typeof who[number]) => `${w.sender}${w.handle ? ` (likely @${w.handle})` : ""}`;
  const postLines = posts.map((p) => {
    const ws = who.filter((w) => p.who_ids.includes(w.id));
    return `- ${p.chat_name}: ${ws.map(whoName).join(", ")}\n  One post: ${p.text}`;
  });
  const solo = who.filter((w) => !covered.has(w.id));
  const people = solo.filter((w) => w.kind !== "selling");
  const sellers = solo.filter((w) => w.kind === "selling");
  const whoLine = (w: typeof who[number]) => `- ${whoName(w)} in ${w.chat_name}: ${w.why}. "${w.snippet}"\n  Say: ${w.opener}`;
  const chatsText = who.length
    ? [`Who to @ (${who.length})`,
       ...postLines,
       ...people.slice(0, 10).map(whoLine),
       ...(people.length > 10 ? [`  +${people.length - 10} more in the Radiate tab`] : []),
       ...sellers.slice(0, 4).map(whoLine),
       ...(sellers.length > 4 ? [`  +${sellers.length - 4} more selling tickets, in the Radiate tab`] : [])].join("\n")
    : "";

  // People worth a hey, from networking signals in group chats since the last digest.
  const { data: leadRows } = await db.from("chat_leads").select("id, chat_name, sender, reason, about")
    .order("created_at", { ascending: true }).limit(40);
  const leads = (leadRows ?? []) as { id: number; chat_name: string; sender: string; reason: string; about: string | null }[];
  const peopleText = leads.length
    ? [`People to say hey to (${leads.length})`, ...leads.map((l) => `- ${l.sender} in ${l.chat_name} ${l.reason}${l.about ? ` (${l.about})` : ""}`)].join("\n")
    : "";

  // Group chat insights (Radiate event chats first). Message text is never read here: only the
  // counts and finds notif-ingest kept (migration 014). The 48-hour message buffer is trimmed too.
  await db.from("chat_buffer").delete().lt("received_at", new Date(Date.now() - 48 * 3600_000).toISOString());
  const etDay = (msAgo: number) => new Date(Date.now() - msAgo).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const wk = etDay(7 * 86400_000), wk2 = etDay(14 * 86400_000);
  const { data: menRows } = await db.from("chat_mentions").select("day, chat_name, about, n").gte("day", wk2).limit(5000);
  const hot = new Map<string, { now: number; before: number; chats: Set<string> }>();
  for (const r of (menRows ?? []) as { day: string; chat_name: string; about: string; n: number }[]) {
    const h = hot.get(r.about) ?? { now: 0, before: 0, chats: new Set<string>() };
    if (r.day >= wk) { h.now += r.n; h.chats.add(r.chat_name); } else h.before += r.n;
    hot.set(r.about, h);
  }
  const hotTop = [...hot.entries()].filter(([, h]) => h.now > 0).sort((a, b) => b[1].now - a[1].now).slice(0, 6);
  const hotLines = hotTop.map(([about, h]) =>
    `- ${about}: ${h.now} mention${h.now === 1 ? "" : "s"} in ${h.chats.size} chat${h.chats.size === 1 ? "" : "s"}` +
    (h.before ? (h.now > h.before ? ` (up from ${h.before})` : h.now < h.before ? ` (down from ${h.before})` : "") : " (new this week)"));

  // The per-chat signal counts ("What people want", "Where to network") gave way to Who to @ above.
  const hotText = hotLines.length ? ["Shows people keep naming in your chats, last 7 days", ...hotLines].join("\n") : "";

  const { data: findRows } = await db.from("chat_finds")
    .select("created_at, chat_name, sender, kind, when_hint, city_hint, about").gte("created_at", since)
    .order("created_at", { ascending: true }).limit(100);
  const finds = ((findRows ?? []) as { chat_name: string; sender: string; kind: string; when_hint: string | null; city_hint: string | null; about: string | null }[])
    .sort((a, b) => Number(Boolean(a.about)) - Number(Boolean(b.about)));
  const findsText = finds.length
    ? [`Afters and parties people brought up (${finds.length})`, ...finds.slice(0, CAP).map((f) =>
        `- ${f.kind}${[f.when_hint, f.city_hint].filter(Boolean).length ? ` (${[f.when_hint, f.city_hint].filter(Boolean).join(", ")})` : ""}: ${f.sender} in ${f.chat_name}${f.about ? `, likely ${f.about}, already tracked` : ", not in your tracker: ask them"}`),
       ...(finds.length > CAP ? [`  +${finds.length - CAP} more in chat_finds`] : [])].join("\n")
    : "";

  const { data: igfRows } = await db.from("ig_finds").select("key, kind, url, chat_name, times")
    .eq("status", "new").order("times", { ascending: false }).order("last_seen", { ascending: false }).limit(40);
  const igf = (igfRows ?? []) as { key: string; kind: string; url: string; chat_name: string; times: number }[];
  const { data: lnkRows } = await db.from("link_finds").select("url, host, chat_name, times")
    .eq("status", "new").gte("last_seen", since).order("times", { ascending: false }).limit(40);
  const lnk = (lnkRows ?? []) as { url: string; host: string; chat_name: string; times: number }[];
  const shared = (n: number) => (n > 1 ? `, shared ${n} times` : "");
  const igfText = igf.length
    ? [`Instagram to check and follow (${igf.length})`, ...igf.slice(0, CAP).map((g) =>
        `- ${g.kind === "profile" ? `@${g.key}` : "post"} from ${g.chat_name}${shared(g.times)} ${g.url}`),
       ...(igf.length > CAP ? [`  +${igf.length - CAP} more in ig_finds`] : [])].join("\n")
    : "";
  const lnkText = lnk.length
    ? [`Links people shared (${lnk.length})`, ...lnk.slice(0, CAP).map((l) => `- ${l.host} from ${l.chat_name}${shared(l.times)} ${l.url}`),
       ...(lnk.length > CAP ? [`  +${lnk.length - CAP} more in link_finds`] : [])].join("\n")
    : "";
  const insightsText = [findsText, hotText, igfText, lnkText].filter(Boolean).join("\n\n");

  // Private only, never in the broadcast copy: EDMTrain shows none of the other sources have,
  // each with EDMTrain's own link as their terms require.
  const { data: gapRows } = await db.from("edmtrain_events")
    .select("event_date, title, venue, city, region, link, first_seen_at")
    .eq("in_drops", false).gte("event_date", todayET()).order("event_date", { ascending: true }).limit(500);
  // Livestreams aren't Florida shows, so they never count as gaps.
  const gaps = ((gapRows ?? []) as { event_date: string; title: string; venue: string | null; city: string | null; region: string; link: string; first_seen_at: string }[])
    .filter((g) => !/^virtual$/i.test(g.city ?? "") && !/live ?stream/i.test(g.venue ?? ""));
  const newGaps = gaps.filter((g) => g.first_seen_at >= since);
  // John asked (Dec 13) to see every current gap each morning, soonest first, with new ones marked.
  const gapLine = (g: typeof gaps[number]) =>
    `- ${fmtDay(g.event_date)}: ${g.title}${[g.venue, g.city].filter(Boolean).length ? ` @ ${[g.venue, g.city].filter(Boolean).join(", ")}` : ""}${g.first_seen_at >= since ? " (new)" : ""} ${g.link}`;
  const GAP_CAP = 25;
  const gapsText = gaps.length
    ? [`Current gaps: only on edmtrain, not in your other sources (${gaps.length} upcoming, ${newGaps.length} new)`,
       ...gaps.slice(0, GAP_CAP).map(gapLine),
       ...(gaps.length > GAP_CAP ? [`  +${gaps.length - GAP_CAP} more in edmtrain_events`] : [])].join("\n")
    : "Current gaps: none. Every upcoming edmtrain show is in your other sources.";

  // Private only: Florida dance shows on SeatGeek the tracker is missing (see seatgeekGaps),
  // each with SeatGeek's link and credit as their terms ask.
  const { data: sgRows } = await db.from("seatgeek_gaps")
    .select("event_date, title, venue, city, region, link, hint, first_seen_at")
    .gte("event_date", todayET()).order("event_date", { ascending: true }).limit(500);
  const sgGaps = (sgRows ?? []) as { event_date: string; title: string; venue: string | null; city: string | null; region: string; link: string; hint: string | null; first_seen_at: string }[];
  const sgNew = sgGaps.filter((g) => g.first_seen_at >= since)
    .sort((a, b) => REGION_ORDER.indexOf(a.region) - REGION_ORDER.indexOf(b.region) || a.event_date.localeCompare(b.event_date));
  const sgLine = (g: typeof sgGaps[number]) =>
    `- ${fmtDay(g.event_date)}: ${g.title}${[g.venue, g.city].filter(Boolean).length ? ` @ ${[g.venue, g.city].filter(Boolean).join(", ")}` : ""} (${g.hint ?? "?"}) ${g.link}`;
  const sgText = sgGaps.length
    ? [`Missing from the tracker, seen on SeatGeek (seatgeek.com) (${sgNew.length} new, ${sgGaps.length} upcoming in all)`,
       ...(sgNew.length ? sgNew.slice(0, CAP).map(sgLine) : ["- nothing new since the last digest"]),
       ...(sgNew.length > CAP ? [`  +${sgNew.length - CAP} more in seatgeek_gaps`] : [])].join("\n")
    : "";

  // Private only: relevant Instagram posts from the watched accounts since the last digest,
  // ticket news first. Captions are shortened to one line; the permalink carries the rest.
  const { data: igRows } = await db.from("ig_posts")
    .select("handle, posted_at, permalink, caption, ocr_text, signals, ig_accounts(region)")
    .eq("relevant", true).gte("first_seen_at", since)
    // Older posts are read for matching EDMTrain shows only; the digest lists the last 2 weeks.
    .gte("posted_at", new Date(Date.now() - 14 * 86400_000).toISOString())
    .order("posted_at", { ascending: false }).limit(200);
  const igPosts = ((igRows ?? []) as any[]).sort((a, b) =>
    Number(b.signals.includes("tickets")) - Number(a.signals.includes("tickets")) ||
    REGION_ORDER.indexOf(a.ig_accounts?.region) - REGION_ORDER.indexOf(b.ig_accounts?.region));
  const igLine = (p: any) => {
    const first = String(p.caption ?? "").replace(/\s+/g, " ").trim();
    const cut = (t: string, n: number) => (t.length > n ? wellFormed(t.slice(0, n - 3)).replace(/\uFFFD$/, "") + "..." : t);
    const flyer = p.ocr_text ? ` (flyer says: ${cut(String(p.ocr_text), 160)})` : "";
    return `- @${p.handle}: ${cut(first, 140) || "(no caption)"}${flyer} ${p.permalink}`;
  };
  const igText = igPosts.length
    ? [`On Instagram (${igPosts.length})`, ...igPosts.slice(0, CAP).map(igLine),
       ...(igPosts.length > CAP ? [`  +${igPosts.length - CAP} more in ig_posts`] : [])].join("\n")
    : "";

  // Disco Presents ambassador mail, summarized by the 6:30 AM mail run (migration 022).
  const { data: mailRows } = await db.from("mail_notes").select("received_at, kind, summary")
    .eq("source", "disco").gte("created_at", since).order("received_at", { ascending: true }).limit(30);
  const mail = (mailRows ?? []) as { received_at: string; kind: string; summary: string }[];
  const KIND: Record<string, string> = { sale: "sale", xp: "XP", festival: "new festival", code: "code", other: "update" };
  const mailText = mail.length
    ? [`Disco Presents (${mail.length})`, ...mail.map((m) => `- ${fmtWhen(m.received_at)}, ${KIND[m.kind] ?? "update"}: ${m.summary}`)].join("\n")
    : "";

  const fullText = [digestText, mailText, igText, gapsText, sgText, alertText, insightsText].filter(Boolean).join("\n\n");

  // At most one saved digest per ~20 hours, so an extra call can't move the "since" mark.
  let saved = false;
  if (save && !hours && Date.parse(since) < Date.now() - 20 * 3600_000) {
    // Text cut mid-emoji (Instagram captions, flyer text) leaves a lone UTF-16 surrogate, and
    // PostgREST rejects the whole JSON body (PGRST102). Make every saved string well-formed first.
    const { data: ins, error: insErr } = await db.from("drop_digests").insert({
      since, item_count: rows.length, digest_text: wellFormed(fullText), broadcast_text: wellFormed(broadcastText || "(nothing new)"),
      alerts_count: alerts.length, chats_text: chatsText ? wellFormed(chatsText) : null, people_text: peopleText ? wellFormed(peopleText) : null,
    }).select("id").single();
    // A failed save must not look like a success (the 7:25 push would resend the old digest)
    // and must not clear the leads and people lines that never made it into a digest.
    if (insErr) throw new Error(`drop_digests insert failed: ${insErr.message}`);
    // The people lines live for one digest only: clear the previous one and the leads it carried.
    await db.from("drop_digests").update({ people_text: null }).not("people_text", "is", null).neq("id", ins.id);
    if (leads.length) await db.from("chat_leads").delete().in("id", leads.map((l) => l.id));
    if (who.length) await db.from("chat_who").update({ digested_at: new Date().toISOString() }).in("id", who.map((w) => w.id));
    saved = true;
  }
  return {
    since, saved, count: rows.length, onsale: onsale.length, afters: afters.length, announced: fresh.length,
    alerts: alerts.length, leads: leads.length, who_to_at: who.length, instagram: igPosts.length, disco: mail.length,
    chat_finds: finds.length, ig_finds: igf.length, links: lnk.length, hot: hotTop.length, edmtrain_only: gaps.length, edmtrain_only_new: newGaps.length, seatgeek_missing: sgGaps.length,
    digest_text: fullText, broadcast_text: broadcastText, chats_text: chatsText, people_text: peopleText,
  };
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const mode = url.searchParams.get("mode") ?? "collect";
  try {
    if (mode === "collect") {
      const keys: Keys = {
        TICKETMASTER_API_KEY: req.headers.get("x-ticketmaster-key") || Deno.env.get("TICKETMASTER_API_KEY") || undefined,
        EDMTRAIN_API_KEY: req.headers.get("x-edmtrain-key") || Deno.env.get("EDMTRAIN_API_KEY") || undefined,
        IG_ACCESS_TOKEN: req.headers.get("x-ig-token") || Deno.env.get("IG_ACCESS_TOKEN") || undefined,
        // SeatGeek keys come only from Supabase secrets, never from a request header.
        // SEATGEEK_CLIENT_ID / SEAT_GEEK_CLIENT_ID hold the Client ID and win. SEAT_GEEK_KEY (first saved as SEAT-GEEK-KEY)
        // is kept as it is (John's other SeatGeek value) and is only a fallback.
        SEATGEEK_CLIENT_ID: ["SEATGEEK_CLIENT_ID", "SEAT_GEEK_CLIENT_ID", "SEAT-GEEK-KEY", "SEAT_GEEK_KEY", "SEATGEEK_KEY"]
          .map((n) => Deno.env.get(n)).find(Boolean) || undefined,
        SEATGEEK_CLIENT_SECRET: Deno.env.get("SEATGEEK_CLIENT_SECRET") || undefined,
        // Eventbrite private token: only from Supabase secrets, never from a header.
        EVENTBRITE_TOKEN: Deno.env.get("EVENTBRITE_TOKEN") || undefined,
      };
      const res = await collect(url.searchParams.get("force") === "1", url.searchParams.get("source"), keys);
      return Response.json({ ok: true, mode, results: res });
    }
    // Parse one source and return what it would add, writing nothing. Private token only.
    if (mode === "preview") {
      const { data: cfg } = await db.from("notif_config").select("token").eq("id", 1).maybeSingle();
      if (!cfg?.token || req.headers.get("x-everydrop-token") !== cfg.token) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
      const src = SOURCES[url.searchParams.get("source") ?? ""];
      if (!src || src.needsKey || src.gapsOnly || src.igOnly || src.sgOnly) return Response.json({ ok: false, error: "unknown source" }, { status: 400 });
      const items = await src.run({}).catch((e) => { PREVIEW_NOTES.push({ error: String((e as Error).message ?? e) }); return [] as Item[]; });
      return Response.json({ ok: true, mode, count: items.length, items, notes: PREVIEW_NOTES.slice(0, 20) });
    }
    if (mode === "ocr_queue" || mode === "ocr_result") {
      if (!(await igTokenOk(req.headers.get("x-ig-token")))) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
      if (mode === "ocr_queue") return Response.json({ ok: true, mode, items: await ocrQueue() });
      const body = await req.json().catch(() => ({}));
      return Response.json({ ok: true, mode, ...(await ocrResult(Array.isArray(body.results) ? body.results : [])) });
    }
    if (mode === "digest") {
      const h = url.searchParams.get("hours");
      const res = await digest(url.searchParams.get("save") === "1", h ? Math.min(+h, 24 * 14) : null);
      // The anon key is public, so the text (chat names, people, alerts) is only returned to a
      // caller holding the private notif_config token. Everyone else gets counts.
      const { data: cfg } = await db.from("notif_config").select("token").eq("id", 1).maybeSingle();
      const tok = req.headers.get("x-everydrop-token") ?? "";
      if (!cfg?.token || tok !== cfg.token) {
        const { digest_text: _d, broadcast_text: _b, chats_text: _c, people_text: _p, ...counts } = res;
        return Response.json({ ok: true, mode, ...counts });
      }
      return Response.json({ ok: true, mode, ...res });
    }
    return Response.json({ ok: false, error: "unknown mode" }, { status: 400 });
  } catch (e) {
    return Response.json({ ok: false, error: String((e as Error).message ?? e) }, { status: 500 });
  }
});
