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
  if (!r.ok) throw new Error(`${r.status} ${url.replace(/(client|apikey)=[^&]+/g, "$1=***")}`);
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
      const genre = e.classifications?.[0]?.genre?.name ?? "";
      if (TM_SKIP_GENRES.test(genre) || /parking|upgrade|shuttle|suite|locker/i.test(e.name)) continue;
      const v = e._embedded?.venues?.[0];
      const date = e.dates?.start?.localDate;
      if (!date) continue;
      const pres = (e.sales?.presales ?? [])
        .filter((p: { startDateTime?: string }) => p.startDateTime && p.startDateTime > now)
        .sort((a: { startDateTime: string }, b: { startDateTime: string }) => a.startDateTime.localeCompare(b.startDateTime));
      const onsale = e.sales?.public?.startDateTime && !e.sales?.public?.startTBD ? e.sales.public.startDateTime : null;
      const pr = e.priceRanges?.[0];
      const t = e.dates?.start?.localTime as string | undefined;
      items.push({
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
      });
    }
  }
  return items;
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
async function srcTechnoAirlines(): Promise<Item[]> {
  const today = todayET();
  const byKey = new Map<string, Item>();
  let pagesOk = 0;
  for (const slug of TA_PAGES) {
    let html: string;
    try { html = await get(`https://www.technoairlines.com/events/${slug}`); pagesOk++; } catch (_) { continue; }
    for (const m of html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
      let ld: unknown;
      try { ld = JSON.parse(m[1]); } catch (_) { continue; }
      const events: Record<string, any>[] = [];
      const walk = (x: unknown) => {
        if (Array.isArray(x)) x.forEach(walk);
        else if (x && typeof x === "object") {
          const o = x as Record<string, any>;
          if (/Event$/.test(String(o["@type"] ?? "")) && o.startDate && o.name) events.push(o);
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
        byKey.set(it.dedup_key, it);
      }
    }
  }
  if (!pagesOk) throw new Error("technoairlines: no page loaded");
  return [...byKey.values()];
}

// ---------- runner ----------
// API keys come from the caller (the GitHub Actions secret of the same name, sent as a header)
// or, if set, from an Edge Function secret. Keys are never stored in the database.
type Keys = Record<string, string | undefined>;
const SOURCES: Record<string, { run: (k: Keys) => Promise<Item[]>; needsKey?: string; gapsOnly?: boolean }> = {
  insomniac: { run: srcInsomniac },
  "19hz_miami": { run: src19hz },
  technoairlines: { run: srcTechnoAirlines },
  ticketmaster: { run: (k) => srcTicketmaster(k.TICKETMASTER_API_KEY!), needsKey: "TICKETMASTER_API_KEY" },
  // Kept apart from drops (see srcEdmtrain); refreshed every check so the cache stays under 24h old.
  edmtrain: { run: (k) => srcEdmtrain(k.EDMTRAIN_API_KEY!) as unknown as Promise<Item[]>, needsKey: "EDMTRAIN_API_KEY", gapsOnly: true },
};

async function collect(force: boolean, only: string | null, keys: Keys) {
  const { data: states } = await db.from("drop_source_state").select("*");
  const results: Record<string, unknown> = {};
  for (const st of states ?? []) {
    const src = SOURCES[st.source];
    if (!src || !st.enabled || (only && only !== st.source)) continue;
    if (src.needsKey && !keys[src.needsKey]) {
      results[st.source] = "waiting for key";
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
      const msg = String((e as Error).message ?? e).replace(/(client|apikey)=[^&\s)]+/g, "$1=***").slice(0, 500);
      await db.from("drop_source_state").update({ last_status: "error", last_error: msg }).eq("source", st.source);
      await db.from("drop_runs").insert({ source: st.source, ms: Date.now() - t0, status: "error", error: msg });
      results[st.source] = { status: "error", error: msg };
    }
  }
  // EDMTrain shows the other sources picked up since stop counting as EDMTrain-only.
  await db.rpc("edmtrain_recheck");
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

  // Busiest group chats over the last 7 days (chat names and message counts only).
  const { data: actRows } = await db.from("chat_activity").select("app, chat_name, messages")
    .gte("hour", new Date(Date.now() - 7 * 86400_000).toISOString()).limit(5000);
  const tally = new Map<string, number>();
  for (const r of (actRows ?? []) as { app: string; chat_name: string; messages: number }[]) {
    const k = `${r.chat_name} (${r.app})`;
    tally.set(k, (tally.get(k) ?? 0) + r.messages);
  }
  const top = [...tally.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const chatsText = top.length ? ["Busiest group chats, last 7 days", ...top.map(([k, n]) => `- ${k}: ${n} messages`)].join("\n") : "";

  // People worth a hey, from networking signals in group chats since the last digest.
  const { data: leadRows } = await db.from("chat_leads").select("id, chat_name, sender, reason, about")
    .order("created_at", { ascending: true }).limit(40);
  const leads = (leadRows ?? []) as { id: number; chat_name: string; sender: string; reason: string; about: string | null }[];
  const peopleText = leads.length
    ? [`People to say hey to (${leads.length})`, ...leads.map((l) => `- ${l.sender} in ${l.chat_name} ${l.reason}${l.about ? ` (${l.about})` : ""}`)].join("\n")
    : "";

  // Private only, never in the broadcast copy: EDMTrain shows none of the other sources have,
  // each with EDMTrain's own link as their terms require.
  const { data: gapRows } = await db.from("edmtrain_events")
    .select("event_date, title, venue, city, region, link, first_seen_at")
    .eq("in_drops", false).order("event_date", { ascending: true }).limit(500);
  const gaps = (gapRows ?? []) as { event_date: string; title: string; venue: string | null; city: string | null; region: string; link: string; first_seen_at: string }[];
  const newGaps = gaps.filter((g) => g.first_seen_at >= since)
    .sort((a, b) => REGION_ORDER.indexOf(a.region) - REGION_ORDER.indexOf(b.region) || a.event_date.localeCompare(b.event_date));
  const gapLine = (g: typeof gaps[number]) =>
    `- ${fmtDay(g.event_date)}: ${g.title}${[g.venue, g.city].filter(Boolean).length ? ` @ ${[g.venue, g.city].filter(Boolean).join(", ")}` : ""} ${g.link}`;
  const gapsText = gaps.length
    ? [`Only on edmtrain, not in your other sources (${newGaps.length} new, ${gaps.length} upcoming in all)`,
       ...(newGaps.length ? newGaps.slice(0, CAP).map(gapLine) : ["- nothing new since the last digest"]),
       ...(newGaps.length > CAP ? [`  +${newGaps.length - CAP} more in edmtrain_events`] : [])].join("\n")
    : "";

  const fullText = [digestText, gapsText, alertText].filter(Boolean).join("\n\n");

  // At most one saved digest per ~20 hours, so an extra call can't move the "since" mark.
  let saved = false;
  if (save && !hours && Date.parse(since) < Date.now() - 20 * 3600_000) {
    // The people lines live for one digest only: clear the previous one and the leads it carried.
    await db.from("drop_digests").update({ people_text: null }).not("people_text", "is", null);
    await db.from("drop_digests").insert({
      since, item_count: rows.length, digest_text: fullText, broadcast_text: broadcastText || "(nothing new)",
      alerts_count: alerts.length, chats_text: chatsText || null, people_text: peopleText || null,
    });
    if (leads.length) await db.from("chat_leads").delete().in("id", leads.map((l) => l.id));
    saved = true;
  }
  return {
    since, saved, count: rows.length, onsale: onsale.length, afters: afters.length, announced: fresh.length,
    alerts: alerts.length, leads: leads.length, edmtrain_only: gaps.length, edmtrain_only_new: newGaps.length,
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
      };
      const res = await collect(url.searchParams.get("force") === "1", url.searchParams.get("source"), keys);
      return Response.json({ ok: true, mode, results: res });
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
