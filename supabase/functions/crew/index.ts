// everydrop crew app API (the public PWA lives at everydroplive.com/crew/).
//
//   GET  ?action=shows                       -> upcoming Florida shows (public listing fields only), genre/subgenre list
//                                               and everydrop crew deals (public.crew_deals: confirmed discounts only)
//   POST ?action=subscribe   {subscription, regions, genres}  -> turn on weekend alerts for this device
//   POST ?action=prefs       {endpoint, regions, genres}      -> change the regions/genres for this device
//   POST ?action=unsubscribe {endpoint}               -> turn alerts off for this device
//   POST ?action=test        {endpoint}               -> one test alert to this device (1 per 10 min)
//   POST ?action=weekly      header x-everydrop-token -> the Thursday "this weekend" alert (cron)
//   POST ?action=join        {email, consent, from, website} -> quick crew join (email first); returns {id, key}
//   POST ?action=join_more   {id, key, name, instagram, regions, genres, wants, events} -> optional profile step
//
// Public on purpose (no sign-in). It only reads drops whose every source is a public listing
// site (crew_app_config.public_sources), and only returns listing fields. Nothing about fans is
// stored except a device's push subscription and the regions and genres it picked: no names, emails,
// IP addresses or user agents. The join actions write public.crew_signups (the crew email list) with no IP;
// the optional profile step needs the one-time key the joining browser got back (only its hash is stored).
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import webpush from "npm:web-push@3.6.7";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const ORIGINS = new Set(["https://everydroplive.com", "https://www.everydroplive.com"]);
function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ORIGINS.has(o) ? o : "https://everydroplive.com",
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

const REGIONS = ["central_fl", "tampa_bay", "south_fl", "north_fl", "other_fl"];
// Crew genre slugs (public.crew_genres). No genres picked, or "any", means every show.
const GENRES = ["house", "techno", "bass", "trance", "dnb", "bigroom", "hiphop", "rock", "indiepop", "any"];
const REGION_NAME: Record<string, string> = {
  central_fl: "Orlando", tampa_bay: "Tampa Bay", south_fl: "Miami", north_fl: "North FL", other_fl: "Florida",
};
// Browser push services only, so the table can't be used to make us call arbitrary URLs.
const PUSH_HOSTS = [/\.googleapis\.com$/, /\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/, /^web\.push\.apple\.com$/];
const MAX_SUBS = 20000;

const todayET = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const addDays = (d: string, n: number) => new Date(Date.parse(d + "T12:00:00Z") + n * 86400_000).toISOString().slice(0, 10);
const https = (u: unknown) => (typeof u === "string" && /^https:\/\/[^\s"<>]+$/.test(u) ? u : null);
const clip = (s: unknown, n: number) => (s == null ? null : String(s).replace(/\s+/g, " ").trim().slice(0, n) || null);

async function config() {
  const { data, error } = await db.from("crew_app_config").select("*").eq("id", 1).single();
  if (error || !data) throw new Error("config missing");
  return data as { alerts_enabled: boolean; public_sources: string[]; last_weekly_at: string | null };
}

type Show = {
  id: string; title: string; artists: string[]; venue: string | null; city: string | null; region: string | null;
  date: string; end: string | null; time: string | null; kind: string; onsale: string | null; presale: string | null;
  tickets: string | null; link: string | null; image: string | null; price: string | null; age: string | null; tags: string[];
  genres: string[]; subs: string[];
};

// Subgenres (public.crew_subgenres): listing-site tags grouped under a crew genre. Cached per instance.
type Sub_ = { slug: string; label: string; parent: string; tags: string[]; sort: number };
let subCache: { at: number; rows: Sub_[] } | null = null;
async function subgenres(): Promise<Sub_[]> {
  if (subCache && Date.now() - subCache.at < 10 * 60_000) return subCache.rows;
  const { data, error } = await db.from("crew_subgenres").select("slug, label, parent, tags, sort").order("parent").order("sort");
  if (error) throw new Error(error.message);
  subCache = { at: Date.now(), rows: (data ?? []) as Sub_[] };
  return subCache.rows;
}
async function genreMeta() {
  const [{ data }, subs] = await Promise.all([db.from("crew_genres").select("slug, label, sort").order("sort"), subgenres()]);
  return (data ?? []).filter((g) => g.slug !== "any").map((g) => ({
    slug: g.slug, label: g.label,
    subs: subs.filter((x) => x.parent === g.slug).map((x) => ({ slug: x.slug, label: x.label })),
  }));
}

async function shows(from: string, to: string, limit = 900): Promise<Show[]> {
  const [cfg, subRows] = await Promise.all([config(), subgenres()]);
  const byTag = new Map<string, Sub_[]>();
  for (const x of subRows) for (const t of x.tags) byTag.set(t, [...(byTag.get(t) ?? []), x]);
  const { data, error } = await db.from("drops")
    .select("id, title, artists, venue, city, region, event_date, end_date, start_label, kind, onsale_at, presale_at, ticket_url, event_url, image_url, price_text, age, tags, genres, sources")
    .or(`event_date.gte.${from},end_date.gte.${from}`)
    .lte("event_date", to)
    .containedBy("sources", cfg.public_sources)
    .order("event_date").order("title")
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []).filter((d) => d.title && d.event_date).map((d) => {
    const matched = (d.tags ?? []).flatMap((t: string) => byTag.get(String(t).toLowerCase().replace(/_/g, " ").trim()) ?? []) as Sub_[];
    const genres = [...new Set([...(d.genres ?? []), ...matched.map((x) => x.parent)])].filter((g: string) => GENRES.includes(g));
    return {
    id: String(d.id),
    title: clip(d.title, 140)!,
    artists: (d.artists ?? []).map((a: string) => clip(a, 60)).filter(Boolean).slice(0, 12) as string[],
    venue: clip(d.venue, 80), city: clip(d.city, 40), region: REGIONS.includes(d.region) ? d.region : "other_fl",
    date: d.event_date, end: d.end_date && d.end_date !== d.event_date ? d.end_date : null,
    time: clip(d.start_label, 40), kind: ["show", "festival", "afters"].includes(d.kind) ? d.kind : "show",
    onsale: d.onsale_at, presale: d.presale_at,
    tickets: https(d.ticket_url), link: https(d.event_url), image: https(d.image_url),
    price: clip(d.price_text, 40), age: clip(d.age, 10),
    tags: (d.tags ?? []).map((t: string) => clip(t, 30)).filter(Boolean).slice(0, 4) as string[],
    genres, subs: [...new Set(matched.map((x) => x.slug))],
  };
  });
}

// everydrop crew deals: shows where John's link or code is cheaper than the public price (public.crew_deals).
// The button is the tracked everydroplive.com/go/<code> link; the code shown comes from that go link's
// ?eventpass= when it has one, so a code swap in go_links reaches the app too.
type Deal = { title: string; place: string | null; start: string; end: string | null; url: string; code: string | null;
  label: string; detail: string | null; drop: string | null };
async function deals(today: string): Promise<Deal[]> {
  const { data, error } = await db.from("crew_deals")
    .select("title, place, starts, ends, drop_id, go_code, code, label, detail")
    .eq("active", true).order("starts").limit(20);
  if (error) throw new Error(error.message);
  const live = (data ?? []).filter((d) => (d.ends ?? d.starts) >= today);
  if (!live.length) return [];
  const { data: links } = await db.from("go_links").select("code, target_url, active").in("code", live.map((d) => d.go_code));
  const target = new Map((links ?? []).filter((l) => l.active).map((l) => [l.code, l.target_url as string]));
  return live.filter((d) => target.has(d.go_code)).map((d) => {
    let code = d.code as string | null;
    try { code = new URL(target.get(d.go_code)!).searchParams.get("eventpass") || code; } catch (_) { /* keep stored code */ }
    return {
      title: clip(d.title, 80)!, place: clip(d.place, 40), start: d.starts, end: d.ends && d.ends !== d.starts ? d.ends : null,
      url: `https://everydroplive.com/go/${d.go_code}`, code: code ? clip(code.toUpperCase(), 30) : null,
      label: clip(d.label, 40)!, detail: clip(d.detail, 160), drop: d.drop_id ? String(d.drop_id) : null,
    };
  });
}

let vapidReady = false;
async function setupVapid() {
  if (vapidReady) return;
  const { data, error } = await db.from("app_push_config").select("vapid_public, vapid_private, subject").eq("id", 1).single();
  if (error || !data) throw new Error("push keys missing");
  webpush.setVapidDetails(data.subject, data.vapid_public, data.vapid_private);
  vapidReady = true;
}

type Sub = { id: number; endpoint: string; p256dh: string; auth: string; regions: string[]; genres?: string[] };
type Note = { title: string; body: string; url: string; tag: string };

async function sendTo(s: Sub, note: Note): Promise<"sent" | "gone" | "failed"> {
  await setupVapid();
  try {
    await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(note),
      { TTL: 12 * 3600, urgency: "normal" });
    await db.from("crew_push_subs").update({ last_ok_at: new Date().toISOString(), last_error: null }).eq("id", s.id);
    return "sent";
  } catch (e) {
    const code = (e as { statusCode?: number }).statusCode ?? 0;
    if (code === 404 || code === 410) { await db.from("crew_push_subs").delete().eq("id", s.id); return "gone"; }
    await db.from("crew_push_subs").update({ last_error: `${code} ${String((e as Error).message).slice(0, 120)}` }).eq("id", s.id);
    return "failed";
  }
}

function validRegions(x: unknown): string[] {
  return Array.isArray(x) ? [...new Set(x.map(String).filter((r) => REGIONS.includes(r)))] : [];
}
function validGenres(x: unknown): string[] {
  const g = Array.isArray(x) ? [...new Set(x.map(String).filter((v) => GENRES.includes(v)))] : [];
  return g.includes("any") ? [] : g; // "any" = everything, stored as no filter
}
// A member who picked genres only hears about shows tagged with one of them; shows we
// couldn't tag go only to members with no genre filter, so picks stay low-noise.
const genreMatch = (picks: string[] | undefined, show: Show) =>
  !picks?.length || show.genres.some((g) => picks.includes(g));
function validEndpoint(x: unknown): string | null {
  const s = typeof x === "string" ? x : "";
  if (s.length > 800) return null;
  try {
    const u = new URL(s);
    return u.protocol === "https:" && PUSH_HOSTS.some((re) => re.test(u.hostname)) ? s : null;
  } catch (_) { return null; }
}

const DOW = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });

// Friday to Sunday of this week (run on Thursday).
async function weekly() {
  const cfg = await config();
  if (!cfg.alerts_enabled) return { skipped: "alerts off" };
  if (cfg.last_weekly_at && Date.now() - Date.parse(cfg.last_weekly_at) < 5 * 86400_000) return { skipped: "already sent this week" };
  const today = todayET();
  const dow = new Date(today + "T12:00:00Z").getUTCDay(); // 4 = Thursday
  const fri = addDays(today, (5 - dow + 7) % 7), sun = addDays(fri, 2);
  const list = (await shows(fri, sun)).filter((s) => s.date >= fri);
  const { data: subs } = await db.from("crew_push_subs").select("id, endpoint, p256dh, auth, regions, genres").limit(MAX_SUBS);
  const out = { subs: subs?.length ?? 0, sent: 0, gone: 0, failed: 0, empty: 0, shows: list.length };
  const rank = (s: Show) => (s.kind === "festival" ? 0 : 1) + (s.artists.length ? 0 : 1) + (s.image ? 0 : 0.5);
  for (const s of (subs ?? []) as Sub[]) {
    const mine = (s.regions.length ? list.filter((x) => s.regions.includes(x.region ?? "")) : list)
      .filter((x) => genreMatch(s.genres, x));
    if (!mine.length) { out.empty++; continue; }
    const top = [...mine].sort((a, b) => rank(a) - rank(b) || a.date.localeCompare(b.date)).slice(0, 3);
    const where = s.regions.length === 1 ? ` around ${REGION_NAME[s.regions[0]]}` : " in Florida";
    const body = top.map((x) => `${x.artists[0] ?? x.title}${x.venue ? ` at ${x.venue}` : ""} (${DOW(x.date)})`).join(", ") +
      (mine.length > 3 ? ` and ${mine.length - 3} more` : "");
    const r = await sendTo(s, { title: `${mine.length} show${mine.length === 1 ? "" : "s"} this weekend${where}`, body, url: "/crew/?when=weekend", tag: "crew-weekend" });
    out[r]++;
  }
  await db.from("crew_app_config").update({ last_weekly_at: new Date().toISOString(), last_weekly_result: out }).eq("id", 1);
  return out;
}

// Quick join (crew_signups). Labels match the site's original join form.
const JOIN_REGIONS = ["Orlando", "Tampa Bay", "Miami / South FL", "Jacksonville", "Daytona / Volusia", "Gainesville", "Anywhere I can travel", "Outside Florida"];
const JOIN_GENRES = ["House", "Techno", "Dubstep / bass", "Trance", "Drum & bass", "Big room EDM", "Hip-hop", "Rock / metal", "Indie / pop", "Anything with a beat"];
const JOIN_WANTS = ["New shows near me", "Crew discounts and ticket deals", "Free and budget raves", "Crew meetups", "Afters", "Festival trips"];
const JOIN_CONSENT = "email-consent-2026-12-05: I'm 18 or older. Email me everydrop show news, meetups and crew updates. Unsubscribe anytime.";
const pick = (v: unknown, allowed: string[]) =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && allowed.includes(x)))] : [];
async function sha256hex(s: string) {
  const b = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  const h = cors(req);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
    Response.json(body, { status, headers: { ...h, ...extra } });
  const action = new URL(req.url).searchParams.get("action") ?? "";

  try {
    if (action === "shows" && req.method === "GET") {
      const today = todayET();
      const [list, genres, crewDeals] = await Promise.all([shows(today, addDays(today, 180)), genreMeta(), deals(today)]);
      return json({ ok: true, today, updated: new Date().toISOString(), genres, deals: crewDeals, shows: list }, 200,
        { "Cache-Control": "public, max-age=600, stale-while-revalidate=3600" });
    }

    if (req.method !== "POST") return json({ ok: false, error: "unknown action" }, 404);
    const body = await req.json().catch(() => ({}));

    if (action === "subscribe") {
      const s = body?.subscription;
      const endpoint = validEndpoint(s?.endpoint);
      const p256dh = typeof s?.keys?.p256dh === "string" ? s.keys.p256dh.slice(0, 200) : "";
      const auth = typeof s?.keys?.auth === "string" ? s.keys.auth.slice(0, 100) : "";
      if (!endpoint || !p256dh || !auth) return json({ ok: false, error: "This browser's alert setup wasn't recognized." }, 400);
      const { count } = await db.from("crew_push_subs").select("id", { count: "exact", head: true });
      if ((count ?? 0) >= MAX_SUBS) return json({ ok: false, error: "Alerts are full right now. Try again later." }, 503);
      const { error } = await db.from("crew_push_subs").upsert({ endpoint, p256dh, auth, regions: validRegions(body?.regions), genres: validGenres(body?.genres) }, { onConflict: "endpoint" });
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }

    if (action === "prefs") {
      const endpoint = validEndpoint(body?.endpoint);
      if (!endpoint) return json({ ok: false, error: "bad endpoint" }, 400);
      const upd: Record<string, string[]> = { regions: validRegions(body?.regions) };
      if (Array.isArray(body?.genres)) upd.genres = validGenres(body.genres); // older app versions send no genres
      await db.from("crew_push_subs").update(upd).eq("endpoint", endpoint);
      return json({ ok: true });
    }

    if (action === "unsubscribe") {
      const endpoint = validEndpoint(body?.endpoint);
      if (endpoint) await db.from("crew_push_subs").delete().eq("endpoint", endpoint);
      return json({ ok: true });
    }

    if (action === "test") {
      const endpoint = validEndpoint(body?.endpoint);
      if (!endpoint) return json({ ok: false, error: "bad endpoint" }, 400);
      const { data: s } = await db.from("crew_push_subs").select("id, endpoint, p256dh, auth, regions, last_test_at").eq("endpoint", endpoint).maybeSingle();
      if (!s) return json({ ok: false, error: "Alerts aren't on for this phone yet." }, 404);
      if (s.last_test_at && Date.now() - Date.parse(s.last_test_at) < 10 * 60_000) return json({ ok: false, error: "One test every 10 minutes." }, 429);
      await db.from("crew_push_subs").update({ last_test_at: new Date().toISOString() }).eq("id", s.id);
      const r = await sendTo(s as Sub, { title: "everydrop alerts are on", body: "You'll get the weekend's Florida shows every Thursday evening.", url: "/crew/", tag: "crew-test" });
      return json({ ok: r === "sent", result: r });
    }

    if (action === "weekly") {
      const { data } = await db.from("notif_config").select("token").eq("id", 1).maybeSingle();
      const got = req.headers.get("x-everydrop-token") ?? "";
      if (!data?.token || got.length !== data.token.length || got !== data.token) return json({ ok: false, error: "unauthorized" }, 401);
      return json({ ok: true, ...(await weekly()) });
    }

    if (action === "join") {
      const email = typeof body?.email === "string" ? body.email.trim().toLowerCase().slice(0, 254) : "";
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ ok: false, error: "Check your email address." }, 400);
      if (body?.consent !== true) return json({ ok: false, error: "Tick the box to confirm you're 18+ and OK with crew emails." }, 400);
      if (body?.website) return json({ ok: true, id: null, key: null }); // honeypot: look fine, save nothing
      const dayAgo = new Date(Date.now() - 86400_000).toISOString();
      const { count } = await db.from("crew_signups").select("id", { count: "exact", head: true }).eq("email", email).gte("created_at", dayAgo);
      if ((count ?? 0) >= 3) return json({ ok: true, id: null, key: null });
      const key = [...crypto.getRandomValues(new Uint8Array(24))].map((x) => x.toString(16).padStart(2, "0")).join("");
      const from = typeof body?.from === "string" && /^\/[A-Za-z0-9/_.-]{0,60}$/.test(body.from) ? body.from : "/crew/";
      const { data, error } = await db.from("crew_signups").insert({
        email, email_consent: true, age_confirmed: true, email_consent_text: JOIN_CONSENT, sms_consent: false,
        source_page: from + "#quick", user_agent: clip(req.headers.get("user-agent"), 300), profile_key_hash: await sha256hex(key),
      }).select("id").single();
      if (error || !data) throw new Error(error?.message ?? "join failed");
      return json({ ok: true, id: data.id, key });
    }

    if (action === "join_more") {
      const id = typeof body?.id === "string" && /^[0-9a-f-]{36}$/.test(body.id) ? body.id : "";
      const key = typeof body?.key === "string" && /^[0-9a-f]{48}$/.test(body.key) ? body.key : "";
      if (!id || !key) return json({ ok: false, error: "expired" }, 400);
      const { data: row } = await db.from("crew_signups").select("id, profile_key_hash, created_at, status").eq("id", id).maybeSingle();
      const fresh = row && Date.now() - Date.parse(row.created_at) < 30 * 86400_000;
      if (!row || !fresh || row.status !== "active" || !row.profile_key_hash || row.profile_key_hash !== await sha256hex(key)) {
        return json({ ok: false, error: "expired" }, 403);
      }
      const name = clip(body?.name, 80);
      const ig = clip(body?.instagram, 31)?.replace(/^@/, "") ?? null;
      if (ig && !/^[A-Za-z0-9._]{1,30}$/.test(ig)) return json({ ok: false, error: "Instagram handles use letters, numbers, dots and underscores." }, 400);
      const { error } = await db.from("crew_signups").update({
        name, instagram: ig, regions: pick(body?.regions, JOIN_REGIONS), genres: pick(body?.genres, JOIN_GENRES),
        wants: pick(body?.wants, JOIN_WANTS), events: clip(body?.events, 500), profile_done_at: new Date().toISOString(),
      }).eq("id", id);
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }

    return json({ ok: false, error: "unknown action" }, 404);
  } catch (e) {
    console.error(String((e as Error).message ?? e).slice(0, 200));
    return json({ ok: false, error: "Something went wrong. Try again in a minute." }, 500);
  }
});
