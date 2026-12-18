// kandi journeys API (pages: everydroplive.com/k/#<tag_key> and everydroplive.com/k/studio/).
//
// Holder side (no account; the tag key is the proof of holding the bracelet):
//   POST ?action=open      {key, pass?, tap?}                   -> bracelet, journey, and "me" if the pass is theirs
//                          (tap: true on a fresh page load logs a tap; the page leaves it off for John's own opens)
//   POST ?action=join      {key, pass?, name?, place?}          -> becomes the next stop (the page makes the 28-char pass
//                          itself so a retry can't make a second stop); paused after 8 new stops in 30 minutes
//   POST ?action=me        {key, pass, name?, place?, contact?} -> updates their stop; contact goes to John only
//                          also {lat, lng} (phone location, rounded to 0.1 degree), {city_text} (typed city) or {loc_skip: true}
//   POST ?action=watch     {key, pass, endpoint, p256dh, auth}  -> tell this browser when the bracelet moves on (web push)
//   POST ?action=unwatch   {key, pass, endpoint}
//   POST ?action=post      {key, pass, body, name?, song?, place?, photo?} -> adds a memory
//   POST ?action=edit      {key, pass, id, body?, song?, place?, name?}    -> edits their own memory
//   POST ?action=remove    {key, pass, id}                      -> removes their own memory
//
// John (header x-everydrop-token, the same private key as the everydrop app):
//   GET  ?action=admin_list
//   GET/POST ?action=admin_get  id (query or body)
//   POST ?action=admin_create  {name, colors?, welcome?, song_title?, song_url?}
//   POST ?action=admin_update  {id, name?, colors?, welcome?, song_title?, song_url?, status?, photo?|photo_clear?}
//   POST ?action=admin_tag     {id, locked}                    -> records that the tag was written (and locked)
//   POST ?action=admin_rekey   {id}                            -> new tag key (only while the tag isn't locked)
//   POST ?action=admin_post    {id, body, song?, place?, photo?} -> John's own memory on the journey
//   POST ?action=admin_post_edit {id, post_id, body?, song?, place?}
//   POST ?action=admin_hide    {id, post_id? | holder_id?, hidden}
//   POST ?action=admin_reissue {id, holder_id}             -> new private link for that stop (old pass stops working)
//   GET/POST ?action=admin_config {default_welcome?, later_line?}
//
// Nothing is public: tables have RLS on with no policies; photos sit in a private bucket and go out
// as signed URLs that expire in an hour. No cookies; the holder pass lives in their browser storage.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import webpush from "npm:web-push@3.6.7";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const SITE = "https://everydroplive.com";
const ORIGINS = new Set([SITE, "https://www.everydroplive.com"]);
function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ORIGINS.has(o) ? o : SITE,
    "Access-Control-Allow-Headers": "x-everydrop-token, content-type, apikey, authorization",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

const B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford base32
function randomCode(n: number): string {
  const b = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(b, (x) => B32[x & 31]).join("");
}
async function sha256(s: string): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(h), (x) => x.toString(16).padStart(2, "0")).join("");
}
function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
const clip = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, n);
const normKey = (v: unknown) => String(v ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1").slice(0, 32);
function httpsUrl(v: unknown): string {
  const s = clip(v, 500);
  if (!s) return "";
  try { const u = new URL(s); return u.protocol === "https:" ? u.toString() : ""; } catch { return ""; }
}
function hexColors(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((c) => String(c).trim()).filter((c) => /^#[0-9a-fA-F]{6}$/.test(c)).slice(0, 12);
}

class HttpError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

// ---------- John's key and push ----------
async function isJohn(req: Request): Promise<boolean> {
  const got = req.headers.get("x-everydrop-token") ?? "";
  if (!got) return false;
  const { data } = await db.from("notif_config").select("token").eq("id", 1).maybeSingle();
  return Boolean(data?.token) && sameString(got, data!.token);
}

// Pushes run after the response goes out; waitUntil keeps the worker alive until they finish.
function pushJohn(title: string, body: string, url: string, tag = "kandi") {
  const p = sendPush(title, body, url, tag);
  try { (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(p); } catch (_) { /* best-effort */ }
}
let vapidPublic = "";
async function vapid(): Promise<boolean> {
  if (vapidPublic) return true;
  const { data } = await db.from("app_push_config").select("vapid_public, vapid_private, subject").eq("id", 1).single();
  if (!data) return false;
  webpush.setVapidDetails(data.subject, data.vapid_public, data.vapid_private);
  vapidPublic = data.vapid_public;
  return true;
}
function later(p: Promise<unknown>) {
  try { (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(p); } catch (_) { /* best-effort */ }
}
async function sendPush(title: string, body: string, url: string, tag: string) {
  try {
    if (!(await vapid())) return;
    const { data: subs } = await db.from("app_push_subs").select("id, endpoint, p256dh, auth");
    for (const s of subs ?? []) {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ title, body, url, tag }),
          { TTL: 6 * 3600, urgency: "normal" },
        );
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await db.from("app_push_subs").delete().eq("id", s.id);
      }
    }
  } catch (_) { /* alerts are best-effort */ }
}


// ---------- places and miles ----------
// Coordinates are rounded to 0.1 degree (about 11 km) before they're stored or sent anywhere.
const round1 = (n: number) => Math.round(n * 10) / 10;
const UA = { "User-Agent": "everydrop-kandi/1.0 (+https://everydroplive.com/k/)", "Accept-Language": "en" };
function placeName(a: Record<string, string> | undefined): string {
  if (!a) return "";
  const town = a.city || a.town || a.village || a.municipality || a.hamlet || a.suburb || a.county || "";
  const iso = a["ISO3166-2-lvl4"] || "";
  const region = a.country_code === "us" && iso.startsWith("US-") ? iso.slice(3) : (a.state || a.country || "");
  return clip([town, region].filter(Boolean).join(", "), 60);
}
// Photon (komoot, OpenStreetMap data) first; Nominatim as a fallback. Nominatim turns away many cloud IPs.
const US: Record<string, string> = { Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA", Colorado: "CO", Connecticut: "CT", Delaware: "DE", "District of Columbia": "DC", Florida: "FL", Georgia: "GA", Hawaii: "HI", Idaho: "ID", Illinois: "IL", Indiana: "IN", Iowa: "IA", Kansas: "KS", Kentucky: "KY", Louisiana: "LA", Maine: "ME", Maryland: "MD", Massachusetts: "MA", Michigan: "MI", Minnesota: "MN", Mississippi: "MS", Missouri: "MO", Montana: "MT", Nebraska: "NE", Nevada: "NV", "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM", "New York": "NY", "North Carolina": "NC", "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK", Oregon: "OR", Pennsylvania: "PA", "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT", Vermont: "VT", Virginia: "VA", Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY", "Puerto Rico": "PR" };
function photonName(p: Record<string, string> | undefined): string {
  if (!p) return "";
  const isTown = ["city", "town", "village", "locality"].includes(p.type) || ["city", "town", "village", "hamlet"].includes(p.osm_value);
  const town = (isTown ? p.name : p.city) || p.city || p.county || p.name || "";
  const region = p.countrycode === "US" ? (US[p.state] ?? p.state ?? "") : (p.state || p.country || "");
  return clip([town, region].filter(Boolean).join(", "), 60);
}
async function getJson(url: string): Promise<any> {
  try {
    const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(6000) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
async function reverseCity(lat: number, lng: number): Promise<string> {
  const ph = await getJson(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}&lang=en&limit=1`);
  const a = photonName(ph?.features?.[0]?.properties);
  if (a) return a;
  const nm = await getJson(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&addressdetails=1&lat=${lat}&lon=${lng}`);
  return placeName(nm?.address);
}
async function findCity(q: string): Promise<{ lat: number; lng: number; city: string } | null> {
  const ph = await getJson(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&lang=en&limit=1`);
  const f = ph?.features?.[0];
  if (f?.geometry?.coordinates) {
    const [lon, lat] = f.geometry.coordinates;
    return { lat: round1(Number(lat)), lng: round1(Number(lon)), city: photonName(f.properties) || clip(q, 60) };
  }
  const hit = (await getJson(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&addressdetails=1&q=${encodeURIComponent(q)}`))?.[0];
  if (!hit) return null;
  return { lat: round1(Number(hit.lat)), lng: round1(Number(hit.lon)), city: placeName(hit.address) || clip(q, 60) };
}
type Spot = { lat: number | null; lng: number | null };
function miles(a: Spot, b: Spot): number | null {
  if (a.lat == null || a.lng == null || b.lat == null || b.lng == null) return null;
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// ---------- move alerts to past holders ----------
// A new stop is announced once its location is settled (shared, typed or skipped), or after 20 minutes
// if they never answer. alerted_at is claimed first so an alert can't go out twice.
async function announceStop(holderId: string) {
  const { data: claimed } = await db.from("kandi_holders").update({ alerted_at: new Date().toISOString() })
    .eq("id", holderId).is("alerted_at", null).select("id, bracelet_id, stop_no, city, lat, lng, hidden");
  const h = claimed?.[0];
  if (!h || h.hidden) return;
  // Older stops still waiting are covered by this newer one.
  await db.from("kandi_holders").update({ alerted_at: new Date().toISOString() }).eq("bracelet_id", h.bracelet_id).lt("stop_no", h.stop_no).is("alerted_at", null);
  const [{ data: b }, { data: watches }] = await Promise.all([
    db.from("kandi_bracelets").select("tag_key, code").eq("id", h.bracelet_id).single(),
    db.from("kandi_watch").select("id, holder_id, endpoint, p256dh, auth").eq("bracelet_id", h.bracelet_id),
  ]);
  if (!b || !watches?.length || !(await vapid())) return;
  const { data: past } = await db.from("kandi_holders").select("id, stop_no, lat, lng").eq("bracelet_id", h.bracelet_id).lt("stop_no", h.stop_no);
  const byId = new Map((past ?? []).map((x) => [x.id, x]));
  for (const w of watches) {
    const mine = byId.get(w.holder_id);
    if (!mine) continue; // only people who held it before this stop
    const m = miles(mine, h);
    let body = `It's with stop #${h.stop_no}${h.city ? ` in ${h.city.split(",")[0]}` : ""} now`;
    if (m != null && m >= 1) body += `, ${Math.round(m).toLocaleString("en-US")} ${Math.round(m) === 1 ? "mile" : "miles"} from where you met`;
    body += ".";
    try {
      await webpush.sendNotification(
        { endpoint: w.endpoint, keys: { p256dh: w.p256dh, auth: w.auth } },
        JSON.stringify({ title: "Your bracelet found someone new", body, url: `${SITE}/k/#${b.tag_key}`, tag: `kandi-${b.code}` }),
        { TTL: 24 * 3600, urgency: "normal" },
      );
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db.from("kandi_watch").delete().eq("id", w.id);
    }
  }
}
async function sweepPending() {
  const old = new Date(Date.now() - 20 * 60 * 1000).toISOString();
  const { data } = await db.from("kandi_holders").select("id").is("alerted_at", null).lt("created_at", old).order("created_at").limit(5);
  for (const r of data ?? []) await announceStop(r.id).catch(() => {});
}

// ---------- photos ----------
async function savePhoto(braceletId: string, dataUrl: unknown): Promise<string | null> {
  const s = String(dataUrl ?? "");
  const m = s.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return null;
  const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
  if (bytes.length > 1024 * 1024) throw new HttpError(413, "That photo is too big.");
  const ext = m[1] === "image/png" ? "png" : m[1] === "image/webp" ? "webp" : "jpg";
  const path = `${braceletId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await db.storage.from("kandi").upload(path, bytes, { contentType: m[1], upsert: false });
  if (error) throw new HttpError(500, "Couldn't save the photo.");
  return path;
}
async function signPaths(paths: (string | null | undefined)[]): Promise<Map<string, string>> {
  const list = [...new Set(paths.filter((p): p is string => Boolean(p)))];
  const out = new Map<string, string>();
  if (!list.length) return out;
  const { data } = await db.storage.from("kandi").createSignedUrls(list, 3600);
  for (const d of data ?? []) if (d.path && d.signedUrl) out.set(d.path, d.signedUrl);
  return out;
}

async function dropPhoto(path: string | null | undefined) {
  if (path) await db.storage.from("kandi").remove([path]).catch(() => {});
}

// ---------- reading a bracelet ----------
type Bracelet = {
  id: string; code: string; tag_key: string; name: string; colors: string[]; welcome: string;
  song_title: string; song_url: string; photo_path: string | null; status: string;
  tag_written_at: string | null; tag_locked: boolean; created_at: string; updated_at: string;
};

async function byKey(key: unknown): Promise<Bracelet> {
  const k = normKey(key);
  if (k.length < 10) throw new HttpError(404, "not_found");
  const { data } = await db.from("kandi_bracelets").select("*").eq("tag_key", k).maybeSingle();
  if (!data) throw new HttpError(404, "not_found");
  return data as Bracelet;
}
async function holderByPass(braceletId: string, pass: unknown) {
  const p = String(pass ?? "");
  if (p.length < 16) return null;
  const { data } = await db.from("kandi_holders").select("*").eq("pass_hash", await sha256(p)).eq("bracelet_id", braceletId).maybeSingle();
  return data;
}
async function config() {
  const { data } = await db.from("kandi_config").select("default_welcome, later_line").eq("id", 1).maybeSingle();
  return { default_welcome: data?.default_welcome ?? "", later_line: data?.later_line ?? "" };
}

async function journey(b: Bracelet, opts: { admin: boolean; myHolderId?: string | null }) {
  const [{ data: holders }, { data: posts }] = await Promise.all([
    db.from("kandi_holders").select("id, stop_no, display_name, place, city, lat, lng, created_at, hidden, contact_private, last_seen_at").eq("bracelet_id", b.id).order("stop_no"),
    db.from("kandi_posts").select("id, holder_id, author_name, body, song, photo_path, place, hidden, created_at, edited_at").eq("bracelet_id", b.id).order("created_at"),
  ]);
  const hs = (holders ?? []).filter((h) => opts.admin || !h.hidden);
  const ps = (posts ?? []).filter((p) => opts.admin || !p.hidden);
  const signed = await signPaths([b.photo_path, ...ps.map((p) => p.photo_path)]);
  const stopOf = new Map((holders ?? []).map((h) => [h.id, h.stop_no]));
  const cfg = await config();
  let tapsBy = new Map<string, number>(), tapCount = 0, lastTap: string | null = null;
  if (opts.admin) {
    const { data: taps } = await db.from("kandi_taps").select("holder_id, created_at").eq("bracelet_id", b.id).order("created_at", { ascending: false }).limit(5000);
    tapCount = taps?.length ?? 0; lastTap = taps?.[0]?.created_at ?? null;
    for (const t of taps ?? []) if (t.holder_id) tapsBy.set(t.holder_id, (tapsBy.get(t.holder_id) ?? 0) + 1);
  }
  return {
    bracelet: {
      code: b.code, name: b.name, colors: b.colors, status: b.status,
      welcome: b.welcome || cfg.default_welcome, later_line: cfg.later_line,
      song_title: b.song_title, song_url: b.song_url,
      photo: b.photo_path ? signed.get(b.photo_path) ?? null : null,
      made_at: b.created_at,
      ...(opts.admin ? { id: b.id, tag_key: b.tag_key, url: `${SITE}/k/#${b.tag_key}`, tag_written_at: b.tag_written_at, tag_locked: b.tag_locked, photo_path: b.photo_path, own_welcome: b.welcome, taps: tapCount, last_tap_at: lastTap } : {}),
    },
    trip: (() => {
      const located = hs.filter((h) => h.lat != null && h.lng != null);
      let total = 0;
      for (let i = 1; i < located.length; i++) total += miles(located[i - 1], located[i]) ?? 0;
      return { miles: Math.round(total), located: located.length };
    })(),
    stops: hs.map((h) => ({
      stop: h.stop_no, name: h.display_name, place: h.place, at: h.created_at,
      city: h.city, lat: h.lat, lng: h.lng,
      ...(opts.admin ? { id: h.id, hidden: h.hidden, contact: h.contact_private, last_seen_at: h.last_seen_at, taps: tapsBy.get(h.id) ?? 0 } : {}),
    })),
    posts: ps.map((p) => ({
      id: p.id,
      stop: p.holder_id ? stopOf.get(p.holder_id) ?? null : 0, // 0 = John
      mine: Boolean(opts.myHolderId && p.holder_id === opts.myHolderId),
      name: p.holder_id ? p.author_name : (p.author_name || "John"),
      body: p.body, song: p.song, place: p.place,
      photo: p.photo_path ? signed.get(p.photo_path) ?? null : null,
      at: p.created_at, edited: Boolean(p.edited_at),
      ...(opts.admin ? { hidden: p.hidden } : {}),
    })),
  };
}

// ---------- holder actions ----------
async function recentPosts(holderId: string): Promise<number> {
  const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { count } = await db.from("kandi_posts").select("id", { count: "exact", head: true }).eq("holder_id", holderId).gte("created_at", since);
  return count ?? 0;
}

async function handleHolder(action: string, body: Record<string, unknown>) {
  const b = await byKey(body.key);
  if (action === "open") {
    const me = await holderByPass(b.id, body.pass);
    if (me) await db.from("kandi_holders").update({ last_seen_at: new Date().toISOString() }).eq("id", me.id);
    // Every tap is logged here, holder or not; claiming a stop is a separate tap on the page.
    if (body.tap === true) await db.from("kandi_taps").insert({ bracelet_id: b.id, holder_id: me?.id ?? null });
    later(sweepPending().catch(() => {}));
    // A resting (retired) bracelet shows its journey only to people who held it.
    if (!me && b.status !== "active") {
      return { bracelet: { code: b.code, name: b.name, colors: b.colors, status: b.status, made_at: b.created_at }, resting: true, trip: { miles: 0, located: 0 }, stops: [], posts: [], me: null, next_stop: null };
    }
    const j = await journey(b, { admin: false, myHolderId: me?.id ?? null });
    const { data: top } = await db.from("kandi_holders").select("stop_no").eq("bracelet_id", b.id).order("stop_no", { ascending: false }).limit(1).maybeSingle();
    if (me) await vapid().catch(() => false);
    return { ...j, next_stop: (top?.stop_no ?? 0) + 1, me: me ? { stop: me.stop_no, name: me.display_name, place: me.place, has_contact: Boolean(me.contact_private), city: me.city, loc: me.loc_state, push_key: vapidPublic || null } : null };
  }
  if (b.status !== "active" && action === "join") throw new HttpError(409, "This bracelet is resting for now.");

  if (action === "join") {
    const existing = await holderByPass(b.id, body.pass);
    if (existing) return { pass: String(body.pass), stop: existing.stop_no };
    const { data: last } = await db.from("kandi_holders").select("stop_no, created_at").eq("bracelet_id", b.id).order("stop_no", { ascending: false }).limit(1).maybeSingle();
    if ((last?.stop_no ?? 0) >= 500) throw new HttpError(409, "This bracelet's journey is full.");
    // A burst of new stops usually means the link is being passed around: pause joining for a while.
    const burstSince = new Date(Date.now() - 30 * 60 * 1000).toISOString();
    const { count: burst } = await db.from("kandi_holders").select("id", { count: "exact", head: true }).eq("bracelet_id", b.id).gte("created_at", burstSince);
    if ((burst ?? 0) >= 8) throw new HttpError(429, "Lots of new people on this bracelet right now. Try again in a little while.");
    // The phone makes its own pass before asking, so a retry after a dropped reply finds the same stop.
    const given = String(body.pass ?? "").toUpperCase();
    const pass = /^[0-9A-Z]{28}$/.test(given) ? given : randomCode(28);
    for (let attempt = 0; attempt < 3; attempt++) {
      const stop = (last?.stop_no ?? 0) + 1 + attempt;
      const { data, error } = await db.from("kandi_holders").insert({
        bracelet_id: b.id, stop_no: stop, pass_hash: await sha256(pass),
        display_name: clip(body.name, 40), place: clip(body.place, 60),
      }).select("id, stop_no").single();
      if (!error && data) {
        // An older stop that never settled its location is covered by this newer one.
        await db.from("kandi_holders").update({ alerted_at: new Date().toISOString() }).eq("bracelet_id", b.id).lt("stop_no", data.stop_no).is("alerted_at", null);
        pushJohn(`Kandi ${b.code} found stop #${data.stop_no}`, `${b.name || "A bracelet"} just reached a new person.`, `${SITE}/k/studio/#${b.code}`);
        // Unusual: several new people in a short time usually means the link is being passed around.
        const since = new Date(Date.now() - 30 * 60 * 1000).toISOString();
        const { count } = await db.from("kandi_holders").select("id", { count: "exact", head: true }).eq("bracelet_id", b.id).gte("created_at", since);
        if ((count ?? 0) === 3) {
          pushJohn(`Unusual activity on kandi ${b.code}`, `${count} new people joined in the last 30 minutes. The link may be getting shared. You can hide stops in the studio.`, `${SITE}/k/studio/#${b.code}`, "kandi-alert");
        } else if ((count ?? 0) === 8) {
          pushJohn(`Kandi ${b.code} paused new stops`, `8 new people joined in 30 minutes, so joining is paused until that slows down. You can hide stops or retire it in the studio.`, `${SITE}/k/studio/#${b.code}`, "kandi-alert");
        }
        return { pass, stop: data.stop_no };
      }
    }
    throw new HttpError(500, "Couldn't add you just now. Try again.");
  }

  const me = await holderByPass(b.id, body.pass);
  if (!me) throw new HttpError(403, "no_pass");

  if (action === "me") {
    const patch: Record<string, unknown> = { last_seen_at: new Date().toISOString() };
    if ("name" in body) patch.display_name = clip(body.name, 40);
    if ("place" in body) patch.place = clip(body.place, 60);
    const newContact = "contact" in body ? clip(body.contact, 120) : null;
    if (newContact !== null) patch.contact_private = newContact;
    let settled = false;
    const lat = Number(body.lat), lng = Number(body.lng);
    if ("lat" in body && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      patch.lat = round1(lat); patch.lng = round1(lng); patch.loc_state = "shared";
      patch.city = await reverseCity(round1(lat), round1(lng));
      settled = true;
    } else if ("city_text" in body && clip(body.city_text, 80)) {
      const hit = await findCity(clip(body.city_text, 80));
      if (!hit) throw new HttpError(404, "Couldn't find that place. Try a nearby city.");
      Object.assign(patch, { lat: hit.lat, lng: hit.lng, city: hit.city, loc_state: "shared" });
      settled = true;
    } else if (body.loc_skip === true) {
      patch.loc_state = "skipped"; settled = true;
    }
    if (settled && !me.place && patch.city && !("place" in body)) patch.place = patch.city;
    await db.from("kandi_holders").update(patch).eq("id", me.id);
    if (settled) later(announceStop(me.id).catch(() => {}));
    if (newContact && newContact !== me.contact_private) {
      pushJohn(`Kandi ${b.code}: stop #${me.stop_no} wants to keep in touch`, newContact, `${SITE}/k/studio/#${b.code}`);
    }
    return { ok: true, ...(settled ? { city: patch.city ?? "" } : {}) };
  }

  if (action === "watch") {
    const endpoint = httpsUrl(body.endpoint), p256dh = clip(body.p256dh, 200), auth = clip(body.auth, 100);
    if (!endpoint || !p256dh || !auth) throw new HttpError(400, "That browser can't take alerts.");
    await db.from("kandi_watch").upsert({ bracelet_id: b.id, holder_id: me.id, endpoint, p256dh, auth }, { onConflict: "endpoint" });
    const { data: mine } = await db.from("kandi_watch").select("id").eq("holder_id", me.id).order("created_at", { ascending: false });
    const extra = (mine ?? []).slice(5).map((x) => x.id);
    if (extra.length) await db.from("kandi_watch").delete().in("id", extra);
    return { ok: true };
  }
  if (action === "unwatch") {
    await db.from("kandi_watch").delete().eq("holder_id", me.id).eq("endpoint", String(body.endpoint ?? ""));
    return { ok: true };
  }

  if (action === "post") {
    const text = clip(body.body, 1000);
    if (!text && !body.photo) throw new HttpError(400, "Write a few words first.");
    if (await recentPosts(me.id) >= 5) {
      pushJohn(`Unusual activity on kandi ${b.code}`, `Stop #${me.stop_no} hit the memory limit (5 in 10 minutes). Check the journey in the studio.`, `${SITE}/k/studio/#${b.code}`, "kandi-alert");
      throw new HttpError(429, "That's a lot of memories at once. Try again in a few minutes.");
    }
    const photo = body.photo ? await savePhoto(b.id, body.photo) : null;
    const { data, error } = await db.from("kandi_posts").insert({
      bracelet_id: b.id, holder_id: me.id, author_name: clip(body.name, 40), body: text,
      song: clip(body.song, 200), place: clip(body.place, 60), photo_path: photo,
    }).select("id").single();
    if (error) throw new HttpError(500, "Couldn't save that. Try again.");
    pushJohn(`New memory on kandi ${b.code} (stop #${me.stop_no})`, text.slice(0, 140) || "A photo", `${SITE}/k/studio/#${b.code}`);
    return { ok: true, id: data.id };
  }

  if (action === "edit" || action === "remove") {
    const id = String(body.id ?? "");
    const { data: p } = await db.from("kandi_posts").select("id, holder_id, photo_path").eq("id", id).eq("bracelet_id", b.id).maybeSingle();
    if (!p || p.holder_id !== me.id) throw new HttpError(403, "That memory isn't yours to change.");
    if (action === "remove") { await db.from("kandi_posts").delete().eq("id", id); await dropPhoto(p.photo_path); return { ok: true }; }
    const patch: Record<string, unknown> = { edited_at: new Date().toISOString() };
    if ("body" in body) patch.body = clip(body.body, 1000);
    if ("song" in body) patch.song = clip(body.song, 200);
    if ("place" in body) patch.place = clip(body.place, 60);
    if ("name" in body) patch.author_name = clip(body.name, 40);
    await db.from("kandi_posts").update(patch).eq("id", id);
    return { ok: true };
  }
  throw new HttpError(400, "unknown action");
}

// ---------- John's actions ----------
async function nextCode(): Promise<string> {
  const { data } = await db.from("kandi_bracelets").select("code").order("created_at", { ascending: false }).limit(200);
  let max = 0;
  for (const r of data ?? []) { const n = parseInt(String(r.code).replace(/\D/g, ""), 10); if (n > max) max = n; }
  return `ED-${String(max + 1).padStart(3, "0")}`;
}
async function braceletById(id: unknown): Promise<Bracelet> {
  const { data } = await db.from("kandi_bracelets").select("*").eq("id", String(id ?? "")).maybeSingle();
  if (!data) throw new HttpError(404, "not_found");
  return data as Bracelet;
}

async function handleAdmin(action: string, url: URL, body: Record<string, unknown>) {
  if (action === "admin_list") {
    const [{ data: bs }, { data: hs }, { data: ps }, { data: ts }] = await Promise.all([
      db.from("kandi_bracelets").select("id, code, name, colors, status, tag_written_at, tag_locked, created_at, photo_path").order("created_at", { ascending: false }),
      db.from("kandi_holders").select("bracelet_id, stop_no, created_at, contact_private"),
      db.from("kandi_posts").select("bracelet_id, created_at"),
      db.from("kandi_taps").select("bracelet_id, created_at").order("created_at", { ascending: false }).limit(20000),
    ]);
    const signed = await signPaths((bs ?? []).map((b) => b.photo_path));
    return {
      config: await config(),
      bracelets: (bs ?? []).map((b) => {
        const h = (hs ?? []).filter((x) => x.bracelet_id === b.id);
        const p = (ps ?? []).filter((x) => x.bracelet_id === b.id);
        const t = (ts ?? []).filter((x) => x.bracelet_id === b.id);
        const times = [...h.map((x) => x.created_at), ...p.map((x) => x.created_at), ...t.map((x) => x.created_at)].sort();
        return {
          id: b.id, code: b.code, name: b.name, colors: b.colors, status: b.status,
          tag_written_at: b.tag_written_at, tag_locked: b.tag_locked, created_at: b.created_at,
          photo: b.photo_path ? signed.get(b.photo_path) ?? null : null,
          stops: h.length, posts: p.length, contacts: h.filter((x) => x.contact_private).length,
          taps: t.length, last_tap_at: t[0]?.created_at ?? null,
          last_activity: times.at(-1) ?? null,
        };
      }),
    };
  }
  if (action === "admin_get") return journey(await braceletById(url.searchParams.get("id") ?? body.id), { admin: true });

  if (action === "admin_config") {
    if (url.searchParams.has("read") || !Object.keys(body).length) return config();
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if ("default_welcome" in body) patch.default_welcome = clip(body.default_welcome, 1000);
    if ("later_line" in body) patch.later_line = clip(body.later_line, 500);
    await db.from("kandi_config").update(patch).eq("id", 1);
    return config();
  }

  if (action === "admin_create") {
    for (let attempt = 0; attempt < 4; attempt++) {
      const code = await nextCode();
      const { data, error } = await db.from("kandi_bracelets").insert({
        code, tag_key: randomCode(12), name: clip(body.name, 60), colors: hexColors(body.colors),
        welcome: clip(body.welcome, 1000), song_title: clip(body.song_title, 200), song_url: httpsUrl(body.song_url),
      }).select("*").single();
      if (!error && data) {
        if (body.photo) {
          const path = await savePhoto(data.id, body.photo);
          if (path) await db.from("kandi_bracelets").update({ photo_path: path }).eq("id", data.id);
        }
        return journey(await braceletById(data.id), { admin: true });
      }
    }
    throw new HttpError(500, "Couldn't create the bracelet.");
  }

  const b = await braceletById(body.id);
  if (action === "admin_update") {
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if ("name" in body) patch.name = clip(body.name, 60);
    if ("colors" in body) patch.colors = hexColors(body.colors);
    if ("welcome" in body) patch.welcome = clip(body.welcome, 1000);
    if ("song_title" in body) patch.song_title = clip(body.song_title, 200);
    if ("song_url" in body) patch.song_url = httpsUrl(body.song_url);
    if (body.status === "active" || body.status === "retired") patch.status = body.status;
    if (body.photo) patch.photo_path = await savePhoto(b.id, body.photo);
    else if (body.photo_clear) patch.photo_path = null;
    await db.from("kandi_bracelets").update(patch).eq("id", b.id);
    if ("photo_path" in patch && b.photo_path && patch.photo_path !== b.photo_path) await dropPhoto(b.photo_path);
    return journey(await braceletById(b.id), { admin: true });
  }
  if (action === "admin_tag") {
    await db.from("kandi_bracelets").update({ tag_written_at: new Date().toISOString(), tag_locked: Boolean(body.locked) || b.tag_locked }).eq("id", b.id);
    return { ok: true };
  }
  if (action === "admin_rekey") {
    if (b.tag_locked) throw new HttpError(409, "That tag is locked, so its link can't change.");
    await db.from("kandi_bracelets").update({ tag_key: randomCode(12), tag_written_at: null, updated_at: new Date().toISOString() }).eq("id", b.id);
    return journey(await braceletById(b.id), { admin: true });
  }
  if (action === "admin_post") {
    const text = clip(body.body, 2000);
    if (!text && !body.photo) throw new HttpError(400, "Write something first.");
    const photo = body.photo ? await savePhoto(b.id, body.photo) : null;
    await db.from("kandi_posts").insert({ bracelet_id: b.id, holder_id: null, author_name: "John", body: text, song: clip(body.song, 200), place: clip(body.place, 60), photo_path: photo });
    return journey(b, { admin: true });
  }
  if (action === "admin_post_edit") {
    const patch: Record<string, unknown> = { edited_at: new Date().toISOString() };
    if ("body" in body) patch.body = clip(body.body, 2000);
    if ("song" in body) patch.song = clip(body.song, 200);
    if ("place" in body) patch.place = clip(body.place, 60);
    await db.from("kandi_posts").update(patch).eq("id", String(body.post_id ?? "")).eq("bracelet_id", b.id).is("holder_id", null);
    return journey(b, { admin: true });
  }
  if (action === "admin_reissue") {
    const { data: h } = await db.from("kandi_holders").select("id, stop_no").eq("id", String(body.holder_id ?? "")).eq("bracelet_id", b.id).maybeSingle();
    if (!h) throw new HttpError(404, "not_found");
    const pass = randomCode(28);
    await db.from("kandi_holders").update({ pass_hash: await sha256(pass) }).eq("id", h.id);
    return { stop: h.stop_no, url: `${SITE}/k/#${b.tag_key}.${pass}` };
  }
  if (action === "admin_hide") {
    const hidden = Boolean(body.hidden);
    if (body.post_id) await db.from("kandi_posts").update({ hidden }).eq("id", String(body.post_id)).eq("bracelet_id", b.id);
    if (body.holder_id) await db.from("kandi_holders").update({ hidden }).eq("id", String(body.holder_id)).eq("bracelet_id", b.id);
    return journey(b, { admin: true });
  }
  throw new HttpError(400, "unknown action");
}

Deno.serve(async (req) => {
  const headers = { ...cors(req), "Content-Type": "application/json", "Cache-Control": "no-store" };
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "";
  try {
    let body: Record<string, unknown> = {};
    if (req.method === "POST") {
      const len = Number(req.headers.get("content-length") ?? 0);
      if (len > 4_000_000) throw new HttpError(413, "That's too big.");
      try { body = await req.json(); } catch { body = {}; }
    }
    let out: unknown;
    if (action.startsWith("admin_")) {
      if (!(await isJohn(req))) throw new HttpError(401, "unauthorized");
      out = await handleAdmin(action, url, body);
    } else if (req.method === "POST" && ["open", "join", "me", "post", "edit", "remove", "watch", "unwatch"].includes(action)) {
      out = await handleHolder(action, body);
    } else throw new HttpError(400, "unknown action");
    return new Response(JSON.stringify(out), { headers });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    const msg = e instanceof HttpError ? e.message : "Something went wrong.";
    if (!(e instanceof HttpError)) console.error(e);
    return new Response(JSON.stringify({ error: msg }), { status, headers });
  }
});
