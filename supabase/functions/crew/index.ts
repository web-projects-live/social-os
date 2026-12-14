// everydrop crew app API (the public PWA lives at everydroplive.com/crew/).
//
//   GET  ?action=shows                       -> upcoming Florida shows (public listing fields only), genre/subgenre list
//                                               and everydrop crew deals (public.crew_deals: confirmed discounts only)
//   GET  ?action=genre_police                -> Genre Police game: subgenres with teaching notes and example tracks
//                                               (public.genre_police); previews are looked up in the player's browser
// Saved picks carry genres and subs (crew_subgenres slugs); a show matches either (migration 070).
//   POST ?action=subscribe   {subscription, regions, genres}  -> turn on weekend alerts for this device
//   POST ?action=prefs       {endpoint, regions, genres}      -> change the regions/genres for this device
//   POST ?action=unsubscribe {endpoint}               -> turn alerts off for this device
//   POST ?action=test        {endpoint}               -> one test alert to this device (1 per 10 min)
//   POST ?action=weekly      header x-everydrop-token -> the Thursday "this weekend" alert (cron)
//   POST ?action=join        {email, consent, from, website} -> quick crew join (email first); returns {id, key}
//   POST ?action=join_more   {id, key, name, instagram, regions, genres, wants, events} -> optional profile step
//   POST ?action=prefs_get     {pid, t}                 -> this person's notification preferences ({} -> which channels are live)
//   POST ?action=prefs_save    {pid, t, prefs, subscription?, endpoint?, email_optin?} -> save them (and link
//                                                          or drop this phone's push alerts)
//   POST ?action=prefs_device  {subscription, prefs?}  -> a phone with no email: its own preferences row
//   POST ?action=prefs_session header Authorization      -> a signed-in crew member's row (by verified email)
//   GET  ?action=gp_board                                 -> Genre Police leaderboard (all-time and this month)
//   POST ?action=gp_board_me | gp_me | gp_score  header Authorization -> the board with me marked;
//        my entry (body {show_as: crew|custom|hidden, board_name} changes how I show); save a game {score, rounds, streak}
//   POST ?action=prefs_stop    {pid, t}                  -> stop everything: no alerts, off the email list
//   POST ?action=deal_alerts   header x-everydrop-token -> push new crew deals to phones that want them (cron)
//
// Preferences (public.crew_prefs): the Thursday roundup and crew deal alerts, each by any mix of push,
// email and text. Text ("sms") can only be picked once this person's phone is linked and confirmed in the
// `sms` function (sms_subscribers.prefs_id, after they reply YES), and only goes out while sms_config.enabled
// is on and the crew_deal / crew_roundup wording is approved. The texts themselves are sent by `sms`.
// {pid, t} is the row id and an HMAC of it; the app keeps it, and every crew email's "Manage what you get" link carries it. The Thursday email itself is sent by crew-mail.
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
    "Access-Control-Allow-Headers": "content-type, authorization",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

// road_trip: out-of-state shows John promotes (public.crew_promoted). Never in the Thursday roundups.
const REGIONS = ["central_fl", "tampa_bay", "south_fl", "north_fl", "other_fl", "road_trip"];
// Crew genre slugs (public.crew_genres). No genres picked, or "any", means every show.
const GENRES = ["house", "techno", "bass", "trance", "dnb", "bigroom", "hiphop", "rock", "indiepop", "funk", "any"];
// Show genres that fold into a crew genre (soul and R&B bands sit under Funk / soul).
const GENRE_FOLD: Record<string, string> = { soul: "funk", rnb: "funk" };
const REGION_NAME: Record<string, string> = {
  central_fl: "Orlando", tampa_bay: "Tampa Bay", south_fl: "Miami", north_fl: "North FL", other_fl: "Florida", road_trip: "road trips",
};
// Browser push services only, so the table can't be used to make us call arbitrary URLs.
const PUSH_HOSTS = [/\.googleapis\.com$/, /\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/, /^web\.push\.apple\.com$/];
const MAX_SUBS = 20000;

const todayET = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());

// ---------- Genre Police leaderboard ----------
// Scores come from the player's browser, so they're bounded and rate limited, and only full
// 10-round games count. Names: crew name, a separate leaderboard name, or hidden.
const GP_HIDDEN = "Anonymous raver";
const GP_RESERVED = /^(everydrop|everydroplive|admin|mod|moderator|official|john ?carraway|support|anonymous raver)$/i;
type GpRow = { user_id: string; show_as: string; board_name: string | null; best_score: number; best_streak: number;
  best_at: string | null; month: string | null; month_score: number; month_streak: number; month_at: string | null; plays: number; last_play_at: string | null };
const gpMonth = () => todayET().slice(0, 7);
async function gpUser(req: Request): Promise<{ id: string; name: string } | { error: string; status: number }> {
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return { error: "signed_out", status: 401 };
  const { data: u, error } = await db.auth.getUser(jwt);
  if (error || !u?.user) return { error: "signed_out", status: 401 };
  const { data: pr } = await db.from("crew_profiles").select("display_name, banned").eq("user_id", u.user.id).maybeSingle();
  if (!pr) return { error: "no_profile", status: 403 };
  if (pr.banned) return { error: "banned", status: 403 };
  return { id: u.user.id, name: pr.display_name };
}
const gpName = (r: GpRow, crewName: string) => r.show_as === "hidden" ? GP_HIDDEN : r.show_as === "custom" && r.board_name ? r.board_name : crewName;
async function gpBoard(me?: string) {
  const month = gpMonth();
  const [all, mon] = await Promise.all([
    db.from("genre_police_scores").select("user_id, show_as, board_name, best_score, best_streak, best_at, crew_profiles!inner(display_name, banned)")
      .gt("best_score", 0).eq("crew_profiles.banned", false)
      .order("best_score", { ascending: false }).order("best_streak", { ascending: false }).order("best_at", { ascending: true }).limit(20),
    db.from("genre_police_scores").select("user_id, show_as, board_name, month_score, month_streak, month_at, crew_profiles!inner(display_name, banned)")
      .eq("month", month).gt("month_score", 0).eq("crew_profiles.banned", false)
      .order("month_score", { ascending: false }).order("month_streak", { ascending: false }).order("month_at", { ascending: true }).limit(20),
  ]);
  if (all.error) throw new Error(all.error.message);
  if (mon.error) throw new Error(mon.error.message);
  // deno-lint-ignore no-explicit-any
  const row = (r: any, score: number, streak: number) => ({ name: gpName(r, r.crew_profiles?.display_name ?? GP_HIDDEN), score, streak, me: Boolean(me && r.user_id === me) });
  return {
    month,
    // deno-lint-ignore no-explicit-any
    all_time: (all.data ?? []).map((r: any) => row(r, r.best_score, r.best_streak)),
    // deno-lint-ignore no-explicit-any
    this_month: (mon.data ?? []).map((r: any) => row(r, r.month_score, r.month_streak)),
  };
}
async function gpMe(u: { id: string; name: string }) {
  const { data } = await db.from("genre_police_scores").select("*").eq("user_id", u.id).maybeSingle();
  const r = data as GpRow | null;
  const month = gpMonth();
  return {
    crew_name: u.name,
    show_as: r?.show_as ?? "crew",
    board_name: r?.board_name ?? null,
    shown_as: r ? gpName(r, u.name) : u.name,
    best_score: r?.best_score ?? 0, best_streak: r?.best_streak ?? 0,
    month_score: r && r.month === month ? r.month_score : 0, plays: r?.plays ?? 0,
  };
}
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
  genres: string[]; subs: string[]; promo?: boolean;
};

// Shows John is promoting (public.crew_promoted): always listed, whatever their sources, with "Learn more"
// and "Get tickets" through his tracked everydroplive.com/go/<code> links. Scrapers never write this table.
const GO = "https://everydroplive.com/go/";
async function promoted(): Promise<Map<string, { info: string | null; tix: string | null }>> {
  const { data, error } = await db.from("crew_promoted").select("drop_id, info_code, tickets_code").eq("active", true);
  if (error) { console.error("crew_promoted", error.message); return new Map(); }
  const code = (c: unknown) => (typeof c === "string" && /^[a-z0-9][a-z0-9-]{1,39}$/.test(c) ? GO + c : null);
  return new Map((data ?? []).map((r) => [String(r.drop_id), { info: code(r.info_code), tix: code(r.tickets_code) }]));
}

// Subgenres (public.crew_subgenres): listing-site tags grouped under a crew genre. Cached per instance.
type Sub_ = { slug: string; label: string; parent: string; tags: string[]; sort: number };
let subCache: { at: number; rows: Sub_[] } | null = null;
async function subgenres(): Promise<Sub_[]> {
  if (subCache && Date.now() - subCache.at < 10 * 60_000) return subCache.rows;
  const { data, error } = await db.from("crew_subgenres").select("slug, label, parent, tags, sort").order("parent").order("sort");
  if (error) throw new Error(error.message);
  subCache = { at: Date.now(), rows: (data ?? []) as Sub_[] };
  subSlugs = new Set(subCache.rows.map((x) => x.slug));
  return subCache.rows;
}
// Known subgenre slugs, filled by subgenres(). Requests that save picks load it first.
let subSlugs = new Set<string>();
function validSubs(x: unknown): string[] {
  return Array.isArray(x) ? [...new Set(x.map(String).filter((v) => subSlugs.has(v)))].slice(0, 60) : [];
}
async function genreMeta() {
  const [{ data }, subs] = await Promise.all([db.from("crew_genres").select("slug, label, sort").order("sort"), subgenres()]);
  return (data ?? []).filter((g) => g.slug !== "any").map((g) => ({
    slug: g.slug, label: g.label,
    subs: subs.filter((x) => x.parent === g.slug).map((x) => ({ slug: x.slug, label: x.label })),
  }));
}

const DROP_COLS = "id, title, artists, venue, city, region, event_date, end_date, start_label, kind, onsale_at, presale_at, ticket_url, event_url, image_url, price_text, age, tags, genres, subgenres, sources";
async function shows(from: string, to: string, limit = 900): Promise<Show[]> {
  const [cfg, subRows, promo] = await Promise.all([config(), subgenres(), promoted()]);
  const byTag = new Map<string, Sub_[]>();
  for (const x of subRows) for (const t of x.tags) byTag.set(t, [...(byTag.get(t) ?? []), x]);
  const [pub, own] = await Promise.all([
    db.from("drops").select(DROP_COLS)
      .or(`event_date.gte.${from},end_date.gte.${from}`)
      .lte("event_date", to)
      .containedBy("sources", cfg.public_sources)
      .order("event_date").order("title")
      .limit(limit),
    promo.size
      ? db.from("drops").select(DROP_COLS).in("id", [...promo.keys()])
        .or(`event_date.gte.${from},end_date.gte.${from}`).lte("event_date", to)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (pub.error) throw new Error(pub.error.message);
  if (own.error) throw new Error(own.error.message);
  const seen = new Set((pub.data ?? []).map((d) => String(d.id)));
  const data = [...(pub.data ?? []), ...(own.data ?? []).filter((d) => !seen.has(String(d.id)))]
    .sort((a, b) => String(a.event_date).localeCompare(String(b.event_date)) || String(a.title).localeCompare(String(b.title)));
  return data.filter((d) => d.title && d.event_date).map((d) => {
    const p = promo.get(String(d.id));
    // Subgenres: the show's own tags here, plus drops.subgenres (tags, title words and artists; migration 070).
    const bySlug = new Map(subRows.map((x) => [x.slug, x]));
    const matched = [
      ...(d.tags ?? []).flatMap((t: string) => byTag.get(String(t).toLowerCase().replace(/_/g, " ").trim()) ?? []),
      ...(d.subgenres ?? []).map((x: string) => bySlug.get(x)).filter(Boolean),
    ] as Sub_[];
    const genres = [...new Set([...(d.genres ?? []).map((g: string) => GENRE_FOLD[g] ?? g), ...matched.map((x) => x.parent)])].filter((g: string) => GENRES.includes(g));
    return {
    id: String(d.id),
    title: clip(d.title, 140)!,
    artists: (d.artists ?? []).map((a: string) => clip(a, 60)).filter(Boolean).slice(0, 12) as string[],
    venue: clip(d.venue, 80), city: clip(d.city, 40), region: REGIONS.includes(d.region) ? d.region : "other_fl",
    date: d.event_date, end: d.end_date && d.end_date !== d.event_date ? d.end_date : null,
    time: clip(d.start_label, 40), kind: ["show", "festival", "afters"].includes(d.kind) ? d.kind : "show",
    onsale: d.onsale_at, presale: d.presale_at,
    tickets: p?.tix ?? https(d.ticket_url), link: p?.info ?? https(d.event_url), image: https(d.image_url),
    price: clip(d.price_text, 40), age: clip(d.age, 10),
    tags: (d.tags ?? []).map((t: string) => clip(t, 30)).filter(Boolean).slice(0, 4) as string[],
    genres, subs: [...new Set(matched.map((x) => x.slug))],
    ...(p ? { promo: true } : {}),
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

type Sub = { id: number; endpoint: string; p256dh: string; auth: string; regions: string[]; genres?: string[]; subs?: string[] };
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
// A member who picked genres or subgenres only hears about shows carrying one of them (a genre OR a
// subgenre, so someone can follow just "riddim"); shows we couldn't tag go only to members with no
// filter at all, so picks stay low-noise.
const genreMatch = (picks: string[] | undefined, show: Show, subPicks: string[] = []) =>
  (!picks?.length && !subPicks.length) || show.genres.some((g) => picks?.includes(g)) || show.subs.some((x) => subPicks.includes(x));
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
  const list = (await shows(fri, sun)).filter((s) => s.date >= fri && s.region !== "road_trip");
  const { data: subs } = await db.from("crew_push_subs").select("id, endpoint, p256dh, auth, regions, genres, subs, prefs_id").limit(MAX_SUBS);
  // Phones linked to preferences follow them; phones with no link keep their own areas and sounds.
  const { data: pfRows } = await db.from("crew_prefs").select(PREFS_COLS).contains("roundup", ["push"]).limit(MAX_SUBS);
  const pfs = new Map(((pfRows ?? []) as Prefs[]).map((p) => [p.id, p]));
  const out = { subs: subs?.length ?? 0, sent: 0, gone: 0, failed: 0, empty: 0, off: 0, shows: list.length };
  const rank = (s: Show) => (s.kind === "festival" ? 0 : 1) + (s.artists.length ? 0 : 1) + (s.image ? 0 : 0.5);
  for (const s of (subs ?? []) as (Sub & { prefs_id: string | null })[]) {
    const pf = s.prefs_id ? pfs.get(s.prefs_id) : null;
    if (s.prefs_id && !pf) { out.off++; continue; } // linked, and the roundup isn't on for push
    const regions = pf ? pf.regions : s.regions, kinds = pf ? pf.kinds : [];
    const mine = (regions.length ? list.filter((x) => regions.includes(x.region ?? "")) : list)
      .filter((x) => genreMatch(pf ? pf.genres : s.genres, x, (pf ? pf.subs : s.subs) ?? []))
      .filter((x) => !kinds.length || kinds.includes(x.kind));
    if (!mine.length) { out.empty++; continue; }
    const top = [...mine].sort((a, b) => rank(a) - rank(b) || a.date.localeCompare(b.date)).slice(0, 3);
    const where = regions.length === 1 ? ` around ${REGION_NAME[regions[0]]}` : " in Florida";
    const body = top.map((x) => `${x.artists[0] ?? x.title}${x.venue ? ` at ${x.venue}` : ""} (${DOW(x.date)})`).join(", ") +
      (mine.length > 3 ? ` and ${mine.length - 3} more` : "");
    const r = await sendTo(s, { title: `${mine.length} show${mine.length === 1 ? "" : "s"} this weekend${where}`, body, url: "/crew/?when=weekend", tag: "crew-weekend" });
    out[r]++;
  }
  const sms = await smsRoundup(list, rank);
  await db.from("crew_app_config").update({ last_weekly_at: new Date().toISOString(), last_weekly_result: { ...out, sms } }).eq("id", 1);
  return out;
}

// Quick join (crew_signups). Labels match the site's original join form.
const JOIN_REGIONS = ["Orlando", "Tampa Bay", "Miami / South FL", "Jacksonville", "Daytona / Volusia", "Gainesville", "Anywhere I can travel", "Outside Florida"];
const JOIN_GENRES = ["House", "Techno", "Dubstep / bass", "Trance", "Drum & bass", "Big room EDM", "Hip-hop", "Rock / metal", "Indie / pop", "Funk / soul", "Anything with a beat"];
const JOIN_WANTS = ["New shows near me", "Crew discounts and ticket deals", "Free and budget raves", "Crew meetups", "Afters", "Festival trips"];
const JOIN_CONSENT = "email-consent-2026-12-05: I'm 18 or older. Email me everydrop show news, meetups and crew updates. Unsubscribe anytime.";
// Quick-join consent shown by the site's crew forms (home, crew app join card, giveaway page), Dec 12.
// The page sends consent_v; the stored text must match the checkbox the person saw.
const QUICK_CONSENT: Record<string, string> = {
  std: "email-consent-2026-12-12: I'm 18 or older. Email me everydrop deals and show updates. Unsubscribe anytime.",
  giveaway: "email-consent-2026-12-12g: I'm 18 or older. Email me everydrop deals, show updates and giveaways. Unsubscribe anytime.",
};
const pick = (v: unknown, allowed: string[]) =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && allowed.includes(x)))] : [];
async function sha256hex(s: string) {
  const b = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

// ---------- notification preferences (public.crew_prefs) ----------
const CHANNELS = ["push", "email", "sms"];
const KINDS = ["show", "festival", "afters"];
type Prefs = { id: string; email: string | null; preset: string; roundup: string[]; deals: string[]; regions: string[]; genres: string[]; subs: string[]; kinds: string[] };
const PREFS_COLS = "id, email, preset, roundup, deals, regions, genres, subs, kinds";
// A new email: the Thursday email and crew deals in it (the email only goes out once John switches it on).
const NEW_EMAIL_PREFS = { preset: "everything", roundup: ["email"], deals: ["email"] };

let secretCache: string | null = null;
async function prefsToken(id: string): Promise<string> {
  if (!secretCache) {
    const { data } = await db.from("crew_app_config").select("mail_secret").eq("id", 1).single();
    if (!data?.mail_secret) throw new Error("no mail secret");
    secretCache = data.mail_secret as string;
  }
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secretCache), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode("prefs:" + id)));
  return btoa(String.fromCharCode(...sig.slice(0, 18))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const creds = async (id: string) => ({ id, t: await prefsToken(id) });
function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
// The row this request may edit, or null.
async function prefsFrom(body: { pid?: unknown; t?: unknown } | null): Promise<Prefs | null> {
  const id = typeof body?.pid === "string" && /^[0-9a-f-]{36}$/.test(body.pid) ? body.pid : "";
  const t = typeof body?.t === "string" ? body.t.slice(0, 64) : "";
  if (!id || !t || !same(t, await prefsToken(id))) return null;
  const { data } = await db.from("crew_prefs").select(PREFS_COLS).eq("id", id).maybeSingle();
  return (data as Prefs | null) ?? null;
}
async function emailOk(email: string | null): Promise<boolean> {
  if (!email) return false;
  const { count } = await db.from("crew_signups").select("id", { count: "exact", head: true })
    .eq("email", email).eq("status", "active").eq("email_consent", true);
  return (count ?? 0) > 0;
}
async function prefsForEmail(email: string, defaults: Record<string, unknown>): Promise<{ row: Prefs; created: boolean }> {
  const { data } = await db.from("crew_prefs").select(PREFS_COLS).eq("email", email).maybeSingle();
  if (data) return { row: data as Prefs, created: false };
  const { data: made, error } = await db.from("crew_prefs").insert({ email, ...defaults }).select(PREFS_COLS).single();
  if (error || !made) {
    const { data: again } = await db.from("crew_prefs").select(PREFS_COLS).eq("email", email).maybeSingle();
    if (again) return { row: again as Prefs, created: false };
    throw new Error(error?.message ?? "prefs insert failed");
  }
  return { row: made as Prefs, created: true };
}
async function smsLive(): Promise<boolean> {
  const { data } = await db.from("sms_config").select("enabled").eq("id", 1).maybeSingle();
  return Boolean(data?.enabled);
}
async function liveChannels() {
  const { data } = await db.from("crew_app_config").select("digest_enabled").eq("id", 1).single();
  return { push: true, email: Boolean(data?.digest_enabled), sms: await smsLive() };
}
// This person's phone is linked and confirmed (replied YES, hasn't texted STOP).
async function smsOk(id: string): Promise<boolean> {
  const { count } = await db.from("sms_subscribers").select("id", { count: "exact", head: true }).eq("prefs_id", id).eq("status", "active");
  return (count ?? 0) > 0;
}
// Hand crew texts to the `sms` function (it checks the switch, wording approval, quiet hours and monthly cap).
async function smsCall(payload: Record<string, unknown>): Promise<{ ok: boolean; [k: string]: unknown }> {
  const { data } = await db.from("notif_config").select("token").eq("id", 1).maybeSingle();
  if (!data?.token) return { ok: false, error: "no token" };
  const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/sms?action=crew_send`, {
    method: "POST", headers: { "content-type": "application/json", "x-everydrop-token": data.token }, body: JSON.stringify(payload),
  });
  const j = await r.json().catch(() => ({}));
  return { ...j, ok: r.ok && j?.ok === true };
}
// Thursday roundup by text: same picks as the push roundup, for people who chose text and have a linked phone.
async function smsRoundup(list: Show[], rank: (s: Show) => number) {
  if (!(await smsLive())) return { skipped: "texts off" };
  const { data: subs } = await db.from("sms_subscribers").select("prefs_id").eq("status", "active").not("prefs_id", "is", null).limit(MAX_SUBS);
  const ids = (subs ?? []).map((s) => s.prefs_id as string);
  if (!ids.length) return { people: 0 };
  const { data: rows } = await db.from("crew_prefs").select(PREFS_COLS).contains("roundup", ["sms"]).in("id", ids);
  const people = ((rows ?? []) as Prefs[]).map((pf) => {
    const mine = (pf.regions.length ? list.filter((x) => pf.regions.includes(x.region ?? "")) : list)
      .filter((x) => genreMatch(pf.genres, x, pf.subs)).filter((x) => !pf.kinds.length || pf.kinds.includes(x.kind));
    const top = [...mine].sort((a, b) => rank(a) - rank(b) || a.date.localeCompare(b.date)).slice(0, 2)
      .map((x) => `${x.artists[0] ?? x.title} (${DOW(x.date)})`).join(" and ");
    const where = pf.regions.length === 1 ? ` around ${REGION_NAME[pf.regions[0]]}` : "";
    return { prefs_id: pf.id, count: mine.length, where, top };
  }).filter((x) => x.count > 0);
  if (!people.length) return { people: 0 };
  return await smsCall({ kind: "roundup", people });
}
function presetOf(roundup: string[], deals: string[], kinds: string[]): string {
  const r = roundup.length > 0, d = deals.length > 0;
  if (!r && !d) return "off";
  if (!r) return "deals";
  if (!kinds.length) return d ? "everything" : "weekend";
  if (d && kinds.length === 1 && kinds[0] === "festival") return "big";
  return "custom";
}
function cleanPrefs(b: Record<string, unknown> | null, emailAllowed: boolean, smsAllowed = false) {
  const ch = (v: unknown) => pick(v, CHANNELS).filter((c) => (c !== "sms" || smsAllowed) && (c !== "email" || emailAllowed));
  const roundup = ch(b?.roundup), deals = ch(b?.deals);
  let kinds = pick(b?.kinds, KINDS);
  if (kinds.length === KINDS.length) kinds = [];
  return { roundup, deals, kinds, regions: validRegions(b?.regions), genres: validGenres(b?.genres), subs: validSubs(b?.subs),
    preset: presetOf(roundup, deals, kinds), updated_at: new Date().toISOString() };
}
// Turn email on for whatever this person already gets; with nothing on yet, the new-email default.
function withEmail(p: Prefs) {
  const add = (a: string[]) => [...new Set([...a, "email"])];
  if (!p.roundup.length && !p.deals.length) return { ...NEW_EMAIL_PREFS };
  return { roundup: p.roundup.length ? add(p.roundup) : [], deals: p.deals.length ? add(p.deals) : [] };
}
const maskEmail = (e: string | null) => {
  if (!e) return null;
  const [u, d] = e.split("@");
  return `${u.slice(0, 2)}${u.length > 2 ? "***" : ""}@${d}`;
};
async function prefsView(p: Prefs) {
  return { email: maskEmail(p.email), email_ok: await emailOk(p.email), sms_ok: await smsOk(p.id), preset: p.preset, roundup: p.roundup,
    deals: p.deals, regions: p.regions, genres: p.genres, subs: p.subs ?? [], kinds: p.kinds, live: await liveChannels() };
}
function parseSub(s: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null | undefined) {
  const endpoint = validEndpoint(s?.endpoint);
  const p256dh = typeof s?.keys?.p256dh === "string" ? s.keys.p256dh.slice(0, 200) : "";
  const auth = typeof s?.keys?.auth === "string" ? s.keys.auth.slice(0, 100) : "";
  return endpoint && p256dh && auth ? { endpoint, p256dh, auth } : null;
}
async function linkSub(sub: { endpoint: string; p256dh: string; auth: string }, p: { id: string; regions: string[]; genres: string[]; subs?: string[] }) {
  const { data: had } = await db.from("crew_push_subs").select("id").eq("endpoint", sub.endpoint).maybeSingle();
  if (!had) {
    const { count } = await db.from("crew_push_subs").select("id", { count: "exact", head: true });
    if ((count ?? 0) >= MAX_SUBS) return "Alerts are full right now. Try again later.";
  }
  const { error } = await db.from("crew_push_subs").upsert({ ...sub, regions: p.regions, genres: p.genres, subs: p.subs ?? [], prefs_id: p.id }, { onConflict: "endpoint" });
  if (error) throw new Error(error.message);
  return null;
}

// Crew deals by text (crew_deals.sms_at is null): only while texts are on. A deal stays pending through quiet
// hours or unapproved wording, and goes out on a later run.
async function smsDeals(today: string) {
  if (!(await smsLive())) return null;
  const { data: rows } = await db.from("crew_deals").select("id, go_code, drop_id, starts, ends")
    .eq("active", true).is("sms_at", null).limit(5);
  const pending = (rows ?? []).filter((d) => (d.ends ?? d.starts) >= today);
  if (!pending.length) return { deals: 0 };
  const pub = await deals(today);
  const out = { deals: 0, sent: 0, held: null as unknown };
  for (const d of pending) {
    const shown = pub.find((x) => x.url === `https://everydroplive.com/go/${d.go_code}`);
    if (!shown) continue;
    let region: string | null = null;
    if (d.drop_id) {
      const { data: dr } = await db.from("drops").select("region").eq("id", d.drop_id).maybeSingle();
      region = dr?.region && REGIONS.includes(dr.region) ? dr.region : null;
    }
    const { data: claimed } = await db.from("crew_deals").update({ sms_at: new Date().toISOString() })
      .eq("id", d.id).is("sms_at", null).select("id");
    if (!claimed?.length) continue;
    const r = await smsCall({ kind: "deal", deal: { title: shown.title, label: shown.label, code: shown.code, url: shown.url, region } });
    if (!r.ok) { // off, quiet hours or wording not approved: put it back for a later run
      await db.from("crew_deals").update({ sms_at: null }).eq("id", d.id);
      out.held = r.error ?? "not sent";
      break;
    }
    out.deals++; out.sent += Number(r.sent ?? 0);
  }
  return out;
}

// New crew deals (crew_deals.alerted_at is null) to phones whose preferences want deals by push.
async function dealAlerts() {
  const today = todayET();
  const { data: rows } = await db.from("crew_deals").select("id, go_code, drop_id, starts, ends")
    .eq("active", true).is("alerted_at", null).limit(10);
  const fresh = (rows ?? []).filter((d) => (d.ends ?? d.starts) >= today);
  const sms = await smsDeals(today);
  if (!fresh.length) return { deals: 0, sms };
  const pub = await deals(today);
  const { data: pfRows } = await db.from("crew_prefs").select("id, regions").contains("deals", ["push"]).limit(MAX_SUBS);
  const want = new Map<string, string[]>((pfRows ?? []).map((p) => [p.id as string, p.regions as string[]] as [string, string[]]));
  const { data: subs } = await db.from("crew_push_subs").select("id, endpoint, p256dh, auth, regions, prefs_id")
    .not("prefs_id", "is", null).limit(MAX_SUBS);
  const out = { deals: 0, sent: 0, gone: 0, failed: 0 };
  for (const d of fresh) {
    const shown = pub.find((x) => x.url === `https://everydroplive.com/go/${d.go_code}`);
    if (!shown) continue; // go link off: try again later
    // Claim it first, so two runs never announce the same deal twice.
    const { data: claimed } = await db.from("crew_deals").update({ alerted_at: new Date().toISOString() })
      .eq("id", d.id).is("alerted_at", null).select("id");
    if (!claimed?.length) continue;
    out.deals++;
    let region: string | null = null;
    if (d.drop_id) {
      const { data: dr } = await db.from("drops").select("region").eq("id", d.drop_id).maybeSingle();
      region = dr?.region && REGIONS.includes(dr.region) ? dr.region : null;
    }
    const note = { title: `Crew deal: ${shown.title}`, body: `${shown.label}${shown.code ? `. Code ${shown.code}` : ""}`,
      url: "/crew/", tag: `crew-deal-${d.id}` };
    for (const s of (subs ?? []) as (Sub & { prefs_id: string })[]) {
      const regions = want.get(s.prefs_id);
      if (!regions) continue;
      if (region && regions.length && !regions.includes(region)) continue;
      out[await sendTo(s, note)]++;
    }
  }
  await db.from("crew_app_config").update({ last_deal_alert_result: { at: new Date().toISOString(), ...out, sms } }).eq("id", 1);
  return { ...out, sms };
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

    // Genre Police (crew app game): subgenres to learn, with teaching notes and example tracks. The game
    // finds each track's official preview in the player's own browser; no audio passes through here.
    if (action === "genre_police" && req.method === "GET") {
      const [meta, gp] = await Promise.all([genreMeta(), db.from("genre_police").select("slug, bpm, vibe, listen_for, tracks, spotify_playlist").eq("active", true)]);
      if (gp.error) throw new Error(gp.error.message);
      const notes = new Map((gp.data ?? []).map((r) => [r.slug, r]));
      const genres = meta.map((g) => ({ ...g, subs: g.subs.filter((x) => notes.has(x.slug)).map((x) => {
        const n = notes.get(x.slug)!;
        return { ...x, bpm: n.bpm, vibe: n.vibe, listen_for: n.listen_for, spotify: https(n.spotify_playlist),
          tracks: (Array.isArray(n.tracks) ? n.tracks : []).slice(0, 6).map((t: { artist?: unknown; title?: unknown }) => ({ artist: clip(t.artist, 60), title: clip(t.title, 80) })).filter((t: { artist: string | null; title: string | null }) => t.artist && t.title) };
      }) })).filter((g) => g.subs.length);
      return json({ ok: true, genres }, 200, { "Cache-Control": "public, max-age=600, stale-while-revalidate=3600" });
    }

    if (action === "gp_board" && req.method === "GET") {
      return json({ ok: true, ...(await gpBoard()) }, 200, { "Cache-Control": "public, max-age=30" });
    }

    if (req.method !== "POST") return json({ ok: false, error: "unknown action" }, 404);
    const body = await req.json().catch(() => ({}));
    await subgenres(); // fills the known subgenre slugs used to check saved picks

    // Genre Police: my leaderboard entry (and how I show), my score after a game, the board with me marked.
    if (action === "gp_me" || action === "gp_score" || action === "gp_board_me") {
      const u = await gpUser(req);
      if ("error" in u) return json({ ok: false, error: u.error }, u.status);
      if (action === "gp_board_me") return json({ ok: true, ...(await gpBoard(u.id)), mine: await gpMe(u) });
      if (action === "gp_me") {
        const show = String(body?.show_as ?? "");
        if (show) {
          if (!["crew", "custom", "hidden"].includes(show)) return json({ ok: false, error: "bad_show" }, 400);
          let name: string | null = null;
          if (show === "custom") {
            name = String(body?.board_name ?? "").trim().replace(/\s+/g, " ");
            if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{1,23}$/u.test(name) || GP_RESERVED.test(name)) return json({ ok: false, error: "bad_name" }, 400);
            const { data: clash } = await db.from("crew_profiles").select("user_id").ilike("display_name", name.replace(/[%_\\]/g, "\\$&")).neq("user_id", u.id).limit(1);
            if (clash?.length) return json({ ok: false, error: "name_taken" }, 409);
          }
          const { error } = await db.from("genre_police_scores").upsert({ user_id: u.id, show_as: show, board_name: name }, { onConflict: "user_id" });
          if (error) return json({ ok: false, error: error.code === "23505" ? "name_taken" : "save_failed" }, error.code === "23505" ? 409 : 500);
        }
        return json({ ok: true, mine: await gpMe(u) });
      }
      // gp_score
      const int = (x: unknown) => (Number.isInteger(x) ? x as number : -1);
      const score = int(body?.score), rounds = int(body?.rounds), streak = int(body?.streak);
      if (rounds < 1 || rounds > 10 || score < 0 || score > rounds || streak < 0 || streak > score) return json({ ok: false, error: "bad_score" }, 400);
      const { data: old } = await db.from("genre_police_scores").select("*").eq("user_id", u.id).maybeSingle();
      const r = old as GpRow | null;
      if (r?.last_play_at && Date.now() - Date.parse(r.last_play_at) < 60_000) return json({ ok: false, error: "slow_down" }, 429);
      const now = new Date().toISOString(), month = gpMonth();
      const full = rounds === 10; // only full games go on the board
      const up: Record<string, unknown> = { user_id: u.id, plays: (r?.plays ?? 0) + 1, last_play_at: now };
      let newBest = false;
      if (full && (!r || score > r.best_score || (score === r.best_score && streak > r.best_streak))) {
        Object.assign(up, { best_score: score, best_streak: streak, best_at: now }); newBest = true;
      }
      const sameMonth = r?.month === month;
      if (full && (!sameMonth || score > (r?.month_score ?? 0) || (score === r?.month_score && streak > (r?.month_streak ?? 0)))) {
        Object.assign(up, { month, month_score: score, month_streak: streak, month_at: now });
      }
      const { error } = await db.from("genre_police_scores").upsert(up, { onConflict: "user_id" });
      if (error) return json({ ok: false, error: "save_failed" }, 500);
      return json({ ok: true, counted: full, new_best: newBest, mine: await gpMe(u) });
    }

    if (action === "subscribe") {
      const s = body?.subscription;
      const endpoint = validEndpoint(s?.endpoint);
      const p256dh = typeof s?.keys?.p256dh === "string" ? s.keys.p256dh.slice(0, 200) : "";
      const auth = typeof s?.keys?.auth === "string" ? s.keys.auth.slice(0, 100) : "";
      if (!endpoint || !p256dh || !auth) return json({ ok: false, error: "This browser's alert setup wasn't recognized." }, 400);
      const { count } = await db.from("crew_push_subs").select("id", { count: "exact", head: true });
      if ((count ?? 0) >= MAX_SUBS) return json({ ok: false, error: "Alerts are full right now. Try again later." }, 503);
      const { error } = await db.from("crew_push_subs").upsert({ endpoint, p256dh, auth, regions: validRegions(body?.regions), genres: validGenres(body?.genres), subs: validSubs(body?.subs) }, { onConflict: "endpoint" });
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }

    if (action === "prefs") {
      const endpoint = validEndpoint(body?.endpoint);
      if (!endpoint) return json({ ok: false, error: "bad endpoint" }, 400);
      const upd: Record<string, string[]> = { regions: validRegions(body?.regions) };
      if (Array.isArray(body?.genres)) upd.genres = validGenres(body.genres); // older app versions send no genres
      if (Array.isArray(body?.subs)) upd.subs = validSubs(body.subs);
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
      if (body?.website) return json({ ok: true, id: null, key: null, p: null }); // honeypot: look fine, save nothing
      const dayAgo = new Date(Date.now() - 86400_000).toISOString();
      const { count } = await db.from("crew_signups").select("id", { count: "exact", head: true }).eq("email", email).gte("created_at", dayAgo);
      if ((count ?? 0) >= 3) return json({ ok: true, id: null, key: null, p: null });
      const key = [...crypto.getRandomValues(new Uint8Array(24))].map((x) => x.toString(16).padStart(2, "0")).join("");
      const from = typeof body?.from === "string" && /^\/[A-Za-z0-9/_.-]{0,60}$/.test(body.from) ? body.from : "/crew/";
      const { data, error } = await db.from("crew_signups").insert({
        email, email_consent: true, age_confirmed: true, email_consent_text: QUICK_CONSENT[body?.consent_v === "giveaway" ? "giveaway" : "std"], sms_consent: false,
        source_page: from + "#quick", user_agent: clip(req.headers.get("user-agent"), 300), profile_key_hash: await sha256hex(key),
      }).select("id").single();
      if (error || !data) throw new Error(error?.message ?? "join failed");
      // Notification preferences: only for an email that has none yet, so typing someone else's email
      // never hands over theirs. A phone with push-only preferences gets the email added to them.
      let p: { id: string; t: string } | null = null;
      const { data: had } = await db.from("crew_prefs").select("id").eq("email", email).maybeSingle();
      if (!had) {
        const dev = await prefsFrom(body);
        if (dev && !dev.email) {
          const add = withEmail(dev);
          const r = add.roundup ?? dev.roundup, d = add.deals ?? dev.deals;
          await db.from("crew_prefs").update({ email, roundup: r, deals: d, preset: presetOf(r, d, dev.kinds), updated_at: new Date().toISOString() }).eq("id", dev.id);
          p = await creds(dev.id);
        } else {
          const { row } = await prefsForEmail(email, NEW_EMAIL_PREFS);
          p = await creds(row.id);
        }
      }
      return json({ ok: true, id: data.id, key, p });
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

    if (action === "prefs_get") {
      if (!body?.pid) return json({ ok: true, prefs: null, live: await liveChannels() }); // nothing saved yet
      const p = await prefsFrom(body);
      if (!p) return json({ ok: false, error: "expired" }, 403);
      return json({ ok: true, prefs: await prefsView(p) });
    }

    if (action === "prefs_device") {
      const sub = parseSub(body?.subscription);
      if (!sub) return json({ ok: false, error: "This browser's alert setup wasn't recognized." }, 400);
      const { data: had } = await db.from("crew_push_subs").select("id, prefs_id, regions, genres, subs").eq("endpoint", sub.endpoint).maybeSingle();
      if (had?.prefs_id) return json({ ok: true, p: await creds(had.prefs_id) });
      // Older phones keep what they had (the Thursday roundup with their areas and sounds).
      const next = body?.prefs ? cleanPrefs(body.prefs, false)
        : { preset: "weekend", roundup: ["push"], deals: [], kinds: [], regions: had?.regions ?? [], genres: had?.genres ?? [], subs: had?.subs ?? [] };
      const { data: row, error } = await db.from("crew_prefs").insert(next).select(PREFS_COLS).single();
      if (error || !row) throw new Error(error?.message ?? "prefs insert failed");
      const pushOn = next.roundup.includes("push") || next.deals.includes("push");
      if (pushOn || had) {
        const full = await linkSub(sub, row as Prefs);
        if (full) { await db.from("crew_prefs").delete().eq("id", (row as Prefs).id); return json({ ok: false, error: full }, 503); }
      }
      return json({ ok: true, p: await creds((row as Prefs).id) });
    }

    if (action === "prefs_session") {
      const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
      if (!jwt) return json({ ok: false, error: "signed_out" }, 401);
      const { data: u, error } = await db.auth.getUser(jwt);
      const email = u?.user?.email?.toLowerCase().trim() ?? "";
      if (error || !email || !u.user.email_confirmed_at) return json({ ok: false, error: "signed_out" }, 401);
      const ok = await emailOk(email);
      const { row } = await prefsForEmail(email, ok ? NEW_EMAIL_PREFS : { preset: "off", roundup: [], deals: [] });
      return json({ ok: true, p: await creds(row.id) });
    }

    if (action === "prefs_save") {
      const p = await prefsFrom(body);
      if (!p) return json({ ok: false, error: "expired" }, 403);
      let ok = await emailOk(p.email);
      if (p.email && !ok && body?.email_optin === true) {
        const { error } = await db.from("crew_signups").insert({
          email: p.email, email_consent: true, age_confirmed: true, email_consent_text: JOIN_CONSENT, sms_consent: false,
          source_page: "/crew/#prefs", user_agent: clip(req.headers.get("user-agent"), 300),
        });
        if (error) throw new Error(error.message);
        ok = true;
      }
      const next = cleanPrefs(body?.prefs ?? null, ok, await smsOk(p.id));
      const { error } = await db.from("crew_prefs").update(next).eq("id", p.id);
      if (error) throw new Error(error.message);
      const pushOn = next.roundup.includes("push") || next.deals.includes("push");
      const sub = parseSub(body?.subscription);
      if (pushOn) {
        if (sub) { const full = await linkSub(sub, { id: p.id, regions: next.regions, genres: next.genres, subs: next.subs }); if (full) return json({ ok: false, error: full }, 503); }
        await db.from("crew_push_subs").update({ regions: next.regions, genres: next.genres, subs: next.subs }).eq("prefs_id", p.id);
      } else {
        // Push is off for this person: drop every phone linked to them, and this one.
        await db.from("crew_push_subs").delete().eq("prefs_id", p.id);
        const ep = sub?.endpoint ?? validEndpoint(body?.endpoint);
        if (ep) await db.from("crew_push_subs").delete().eq("endpoint", ep);
      }
      return json({ ok: true, prefs: await prefsView({ ...p, ...next }) });
    }

    if (action === "prefs_stop") {
      const p = await prefsFrom(body);
      if (!p) return json({ ok: false, error: "expired" }, 403);
      await db.from("crew_prefs").update({ roundup: [], deals: [], preset: "off", updated_at: new Date().toISOString() }).eq("id", p.id);
      await db.from("crew_push_subs").delete().eq("prefs_id", p.id);
      const ep = validEndpoint(body?.endpoint);
      if (ep) await db.from("crew_push_subs").delete().eq("endpoint", ep);
      if (p.email) await db.from("crew_signups").update({ status: "unsubscribed" }).eq("email", p.email).eq("status", "active");
      return json({ ok: true });
    }

    if (action === "deal_alerts") {
      const { data } = await db.from("notif_config").select("token").eq("id", 1).maybeSingle();
      const got = req.headers.get("x-everydrop-token") ?? "";
      if (!data?.token || !same(got, data.token)) return json({ ok: false, error: "unauthorized" }, 401);
      return json({ ok: true, ...(await dealAlerts()) });
    }

    return json({ ok: false, error: "unknown action" }, 404);
  } catch (e) {
    console.error(String((e as Error).message ?? e).slice(0, 200));
    return json({ ok: false, error: "Something went wrong. Try again in a minute." }, 500);
  }
});
