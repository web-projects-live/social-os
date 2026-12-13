// everydroplive.com traffic, cookie-free (migration 019).
//
// Public (no key; the site calls these):
//   POST ?action=hit    text/plain JSON beacon from /t.js: page view, ticket click, outbound click, signup
//   POST ?action=go     {c} -> {url}; logs one tap on a tracked link everydroplive.com/go/<code>
//                       (taps from John's own phone, nt=true, go to site_test_hits instead; migration 051)
// App (x-everydrop-token = notif_config.token, same key as the rest of the everydrop app):
//   GET  ?action=stats&days=7|30|90   totals, sources, pages, ticket clicks per show and placement, links, takeaways
//   GET  ?action=links                tracked links
//   POST ?action=link_save            {code?, label, channel, event_key, target_url, cost_cents, notes, active}
//   POST ?action=weekly               (pg_cron, Mondays) writes traffic_insights and pushes a one-line summary
//
// Privacy: no cookies, nothing stored on the visitor's device, no raw IPs. visitor = sha256(day salt + IP + UA),
// truncated; the salt is random per ET day and deleted once the day is over. Referrers keep the host only.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import webpush from "npm:web-push@3.6.7";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const ORIGINS = new Set(["https://everydroplive.com", "https://www.everydroplive.com"]);
const SITE = "everydroplive.com";
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|meta-externalagent|headless|lighthouse|pagespeed|curl|wget|python|httpclient|okhttp|go-http|axios|node-fetch|scrapy|monitor|uptime|pingdom|semrush|ahrefs|bytespider|gptbot|claude|perplexity/i;
const KEEP_DAYS = 400;
const clip = (s: unknown, n: number) => String(s ?? "").trim().slice(0, n);
const host = (s: unknown) => clip(s, 120).toLowerCase().replace(/^www\./, "").replace(/[^a-z0-9.-]/g, "");

function sameString(a: string, b: string) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

const etDay = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const etHour = (d: Date) => Number(d.toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", hour12: false })) % 24;
const etWeekday = (d: Date) => d.toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "long" });
const money = (c: number) => `$${(c / 100).toFixed(2)}`;

let saltCache: { day: string; salt: string } | null = null;
async function saltFor(day: string) {
  if (saltCache?.day === day) return saltCache.salt;
  const fresh = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
  await db.from("traffic_salts").upsert({ day, salt: fresh }, { onConflict: "day", ignoreDuplicates: true });
  const { data } = await db.from("traffic_salts").select("salt").eq("day", day).single();
  await db.from("traffic_salts").delete().lt("day", day);
  saltCache = { day, salt: data!.salt };
  return saltCache.salt;
}

async function visitorCode(req: Request, ua: string) {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("cf-connecting-ip") || "";
  const salt = await saltFor(etDay());
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}|${ip}|${ua}`));
  return Array.from(new Uint8Array(buf).slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}

function device(ua: string, w: number) {
  if (/ipad|tablet|kindle|silk|playbook/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua))) return "tablet";
  if (/mobi|iphone|ipod|android/i.test(ua) || (w > 0 && w < 700)) return "mobile";
  return "desktop";
}

function inApp(ua: string) {
  if (/instagram/i.test(ua)) return "instagram";
  if (/FBAN|FBAV|FB_IAB|FBIOS|Messenger/i.test(ua)) return "facebook";
  if (/musical_ly|BytedanceWebview|TikTok|trill/i.test(ua)) return "tiktok";
  if (/snapchat/i.test(ua)) return "snapchat";
  if (/Twitter/i.test(ua)) return "x";
  if (/LinkedInApp/i.test(ua)) return "linkedin";
  if (/Line\//.test(ua)) return "line";
  if (/GSA\//.test(ua)) return "google app";
  return null;
}

// Where a visit came from, in plain words.
const REF_NAMES: [RegExp, string][] = [
  [/(^|\.)instagram\.com$|^ig\.me$/, "instagram"], [/(^|\.)facebook\.com$|^fb\.me$|(^|\.)messenger\.com$/, "facebook"],
  [/(^|\.)tiktok\.com$/, "tiktok"], [/(^|\.)snapchat\.com$/, "snapchat"], [/^t\.co$|(^|\.)x\.com$|(^|\.)twitter\.com$/, "x"],
  [/(^|\.)google\./, "google"], [/(^|\.)bing\.com$/, "bing"], [/duckduckgo\.com$/, "duckduckgo"], [/(^|\.)reddit\.com$/, "reddit"],
  [/(^|\.)patch\.com$/, "patch"], [/(^|\.)posh\.vip$/, "posh"], [/(^|\.)edmtrain\.com$/, "edmtrain"], [/(^|\.)linktr\.ee$/, "linktree"],
  [/(^|\.)youtube\.com$/, "youtube"], [/(^|\.)discord\.com$/, "discord"],
  [/(^|\.)chatgpt\.com$|(^|\.)openai\.com$/, "chatgpt"], [/(^|\.)perplexity\.ai$/, "perplexity"],
  [/(^|\.)claude\.ai$/, "claude"], [/(^|\.)copilot\.microsoft\.com$/, "copilot"], [/(^|\.)gemini\.google\.com$/, "gemini"],
];
function sourceOf(r: { go_code?: string | null; utm_source?: string | null; ref_host?: string | null; app?: string | null }, labels: Map<string, string>) {
  if (r.go_code) return `link:${r.go_code}`;
  if (r.utm_source) return r.utm_source.toLowerCase();
  if (r.ref_host) {
    if (r.ref_host === SITE) return "(internal)";
    for (const [re, n] of REF_NAMES) if (re.test(r.ref_host)) return n;
    return r.ref_host;
  }
  if (r.app) return r.app;
  return "direct";
}
const sourceLabel = (s: string, labels: Map<string, string>) =>
  s.startsWith("link:") ? `${labels.get(s.slice(5)) ?? s.slice(5)} (tracked link)` : s === "direct" ? "Direct or unknown" : s;

const TICKET_HOST = /(^|\.)(groovecruise\.com|whettravel\.com|posh\.vip|eventim\.us|eventim\.com|ticketmaster\.com|livenation\.com|eventbrite\.com|dice\.fm|seetickets\.us|axs\.com|tixr\.com|etix\.com|shotgun\.live|ra\.co|universe\.com|frontgatetickets\.com|showclix\.com|ticketweb\.com|tickets\.com|tixfly\.com|ticketfairy\.com)$/;

async function push(note: { title: string; body: string; url: string; tag: string }) {
  const { data: k } = await db.from("app_push_config").select("vapid_public, vapid_private, subject").eq("id", 1).maybeSingle();
  if (!k) return { sent: 0 };
  webpush.setVapidDetails(k.subject, k.vapid_public, k.vapid_private);
  const { data: subs } = await db.from("app_push_subs").select("id, endpoint, p256dh, auth");
  let sent = 0;
  for (const s of subs ?? []) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(note), { TTL: 12 * 3600, urgency: "normal" });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode ?? 0;
      if (code === 404 || code === 410) await db.from("app_push_subs").delete().eq("id", s.id);
    }
  }
  return { sent };
}

type Hit = {
  at: string; kind: string; path: string | null; ref_host: string | null; app: string | null; utm_source: string | null;
  utm_campaign: string | null; go_code: string | null; event_key: string | null; label: string | null;
  target_host: string | null; device: string | null; visitor: string | null;
};

async function loadHits(fromIso: string, toIso: string) {
  const out: Hit[] = [];
  for (let page = 0; page < 50; page++) {
    const { data, error } = await db.from("site_hits")
      .select("at, kind, path, ref_host, app, utm_source, utm_campaign, go_code, event_key, label, target_host, device, visitor")
      .gte("at", fromIso).lt("at", toIso).order("id", { ascending: true }).range(page * 1000, page * 1000 + 999);
    if (error) throw error;
    out.push(...(data as Hit[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

function bump<T>(m: Map<string, T>, k: string, init: () => T) {
  let v = m.get(k);
  if (!v) { v = init(); m.set(k, v); }
  return v;
}

async function buildStats(days: number, endMs = Date.now()) {
  const from = new Date(endMs - days * 86400_000).toISOString(), to = new Date(endMs).toISOString();
  const [hits, { data: links }] = await Promise.all([loadHits(from, to), db.from("go_links").select("*").order("created_at")]);
  const labels = new Map<string, string>((links ?? []).map((l) => [l.code, l.label]));
  const linkBy = new Map<string, any>((links ?? []).map((l) => [l.code, l]));

  const visitorDays = new Set<string>();
  const totals = { views: 0, visitors: 0, ticket_clicks: 0, signups: 0, link_taps: 0, out_clicks: 0 };
  type Src = { views: number; visitors: Set<string>; ticket_clicks: number; signups: number };
  const src = new Map<string, Src>();
  const pages = new Map<string, number>();
  type Ev = { label: string; clicks: number; by: Map<string, number> };
  const events = new Map<string, Ev>();
  const out = new Map<string, number>();
  const dev = new Map<string, number>();
  const daily = new Map<string, { views: number; ticket_clicks: number }>();
  const hours = new Array(24).fill(0);
  const weekdays = new Map<string, number>();
  type Lk = { taps: number; visitors: Set<string>; ticket_clicks: number; views: number; signups: number };
  const lk = new Map<string, Lk>();
  const newLk = (): Lk => ({ taps: 0, visitors: new Set(), ticket_clicks: 0, views: 0, signups: 0 });
  const newSrc = (): Src => ({ views: 0, visitors: new Set(), ticket_clicks: 0, signups: 0 });

  for (const h of hits) {
    const day = etDay(new Date(h.at));
    const d = bump(daily, day, () => ({ views: 0, ticket_clicks: 0 }));
    const s = sourceOf(h, labels);
    if (h.visitor) visitorDays.add(`${day}|${h.visitor}`);
    const goTicket = h.kind === "go" && !!h.target_host && TICKET_HOST.test(h.target_host);
    if (h.kind === "view") {
      totals.views++; d.views++;
      { const at = new Date(h.at), wd = etWeekday(at); hours[etHour(at)]++; weekdays.set(wd, (weekdays.get(wd) ?? 0) + 1); }
      pages.set(h.path ?? "/", (pages.get(h.path ?? "/") ?? 0) + 1);
      if (h.device) dev.set(h.device, (dev.get(h.device) ?? 0) + 1);
      if (s !== "(internal)") { const x = bump(src, s, newSrc); x.views++; if (h.visitor) x.visitors.add(`${day}|${h.visitor}`); }
      if (h.go_code) bump(lk, h.go_code, newLk).views++;
    } else if (h.kind === "ticket" || goTicket) {
      totals.ticket_clicks++; d.ticket_clicks++;
      if (s !== "(internal)") bump(src, s, newSrc).ticket_clicks++;
      const key = h.event_key || (h.target_host ? `other:${h.target_host}` : "other");
      const e = bump(events, key, () => ({ label: "", clicks: 0, by: new Map() }));
      if (!e.label && h.label) e.label = h.label;
      e.clicks++;
      const placement = h.kind === "go" ? `link:${h.go_code}` : s;
      e.by.set(placement, (e.by.get(placement) ?? 0) + 1);
      if (h.go_code) bump(lk, h.go_code, newLk).ticket_clicks++;
    } else if (h.kind === "signup") {
      totals.signups++;
      if (s !== "(internal)") bump(src, s, newSrc).signups++;
      if (h.go_code) bump(lk, h.go_code, newLk).signups++;
    } else if (h.kind === "out") {
      totals.out_clicks++;
      const k = h.label ? `${h.label} (${h.target_host})` : (h.target_host ?? "?");
      out.set(k, (out.get(k) ?? 0) + 1);
    }
    if (h.kind === "go") {
      totals.link_taps++;
      const x = bump(lk, h.go_code ?? "?", newLk);
      x.taps++;
      if (h.visitor) x.visitors.add(`${day}|${h.visitor}`);
    }
  }
  totals.visitors = visitorDays.size;

  const top = <T>(m: Map<string, T>, n: number, f: (v: T) => number) => [...m.entries()].sort((a, b) => f(b[1]) - f(a[1])).slice(0, n);
  const eventLabel = (k: string, e: Ev) => e.label || (k.startsWith("other:") ? k.slice(6) : k.replace(/-/g, " "));
  return {
    days, from, to, totals,
    sources: top(src, 15, (v) => v.views + v.ticket_clicks * 3).map(([k, v]) => ({ source: sourceLabel(k, labels), views: v.views, visitors: v.visitors.size, ticket_clicks: v.ticket_clicks, signups: v.signups })),
    pages: top(pages, 10, (v) => v).map(([path, views]) => ({ path, views })),
    events: top(events, 20, (v) => v.clicks).map(([k, v]) => ({
      event_key: k, label: eventLabel(k, v), clicks: v.clicks,
      by: [...v.by.entries()].sort((a, b) => b[1] - a[1]).map(([p, n]) => ({ placement: sourceLabel(p, labels), clicks: n })),
    })),
    outbound: top(out, 10, (v) => v).map(([k, n]) => ({ link: k, clicks: n })),
    devices: [...dev.entries()].map(([device, views]) => ({ device, views })),
    daily: [...daily.entries()].sort().map(([day, v]) => ({ day, ...v })),
    hours, weekdays: [...weekdays.entries()].map(([day, views]) => ({ day, views })),
    links: (links ?? []).map((l) => {
      const v = lk.get(l.code) ?? newLk();
      const clicks = v.taps;
      return {
        code: l.code, label: l.label, channel: l.channel, event_key: l.event_key, target_url: l.target_url, active: l.active,
        cost_cents: l.cost_cents, notes: l.notes, url: `https://${SITE}/go/${l.code}`,
        taps: clicks, people: v.visitors.size, ticket_clicks: v.ticket_clicks, signups: v.signups,
        cost_per_tap_cents: l.cost_cents && clicks ? Math.round(l.cost_cents / clicks) : null,
        created_at: l.created_at as string,
      };
    }),
    _linkBy: linkBy,
  };
}

// Plain-words takeaways: what's working, what isn't, what to try. Rules, not a model, so they're free and steady.
type Stats = Awaited<ReturnType<typeof buildStats>>;
type Take = { kind: "working" | "not" | "try"; text: string };
function takeaways(cur: Stats, prev: Stats): Take[] {
  const out: Take[] = [];
  const t = cur.totals, p = prev.totals, span = `in the last ${cur.days} day${cur.days === 1 ? "" : "s"}`;
  const pct = (a: number, b: number) => Math.round((a / b) * 100);
  const plural = (x: number, one: string, many = one + "s") => `${x} ${x === 1 ? one : many}`;
  const ageDays = (iso?: string) => (iso ? (Date.now() - Date.parse(iso)) / 86400_000 : 0);
  const realSources = cur.sources.filter((s) => s.source !== "Direct or unknown");

  // Working
  const bestTix = [...cur.sources].filter((s) => s.ticket_clicks > 0).sort((a, b) => b.ticket_clicks - a.ticket_clicks)[0];
  if (bestTix) out.push({ kind: "working", text: `${bestTix.source} sent the most people to tickets: ${plural(bestTix.ticket_clicks, "click")} ${span}.` });
  const rate = cur.sources.filter((s) => s.views >= 5 && s.ticket_clicks > 0).sort((a, b) => b.ticket_clicks / b.views - a.ticket_clicks / a.views)[0];
  if (rate && rate !== bestTix) out.push({ kind: "working", text: `Visitors from ${rate.source} are the most likely to click tickets (${rate.ticket_clicks} of ${rate.views} visits).` });
  if (p.views >= 5 && t.views >= p.views * 1.2) out.push({ kind: "working", text: `Visits are up to ${t.views} from ${p.views} in the ${cur.days} days before.` });
  for (const l of cur.links.filter((x) => x.active && x.taps > 0).sort((a, b) => b.taps - a.taps).slice(0, 2))
    out.push({ kind: "working", text: `${l.label} got ${plural(l.taps, "tap")}${l.cost_cents ? `, ${money(l.cost_cents / l.taps)} each` : ""}${l.ticket_clicks ? `, and ${l.ticket_clicks} went on to tickets` : ""}.` });
  const bestEv = cur.events[0];
  if (bestEv) out.push({ kind: "working", text: `${bestEv.label} is your most clicked show: ${plural(bestEv.clicks, "ticket click")}.` });

  // Not working
  for (const l of cur.links.filter((x) => x.active && x.cost_cents && x.taps === 0 && ageDays(x.created_at) >= 2))
    out.push({ kind: "not", text: `${l.label} cost ${money(l.cost_cents!)} and has no taps yet.` });
  for (const s of realSources.filter((s) => s.views >= 10 && s.ticket_clicks === 0).slice(0, 2))
    out.push({ kind: "not", text: `${s.source} brings visits (${s.views}) but no ticket clicks. Point that link straight at the show you're pushing.` });
  if (t.views >= 20 && t.signups === 0) out.push({ kind: "not", text: `${t.views} visits and no crew signups. Give people a reason to join near the top of the page.` });
  if (p.views >= 10 && t.views <= p.views * 0.7) out.push({ kind: "not", text: `Visits dropped to ${t.views} from ${p.views}. Posting slowed down, or a link stopped working.` });
  const quiet = cur.links.filter((x) => x.active && !x.cost_cents && x.taps === 0 && ageDays(x.created_at) >= 7).map((x) => x.label);
  if (quiet.length) out.push({ kind: "not", text: `No taps in over a week on: ${quiet.slice(0, 4).join(", ")}.` });

  // Try
  const ig = cur.links.find((x) => x.code === "ig-bio");
  if (ig && ig.active && ig.taps === 0) out.push({ kind: "try", text: "Put everydroplive.com/go/ig-bio in your Instagram bio (Instagram only lets you change links in the phone app). Then bio taps show up apart from stories and DMs." });
  const direct = cur.sources.find((s) => s.source === "Direct or unknown");
  if (direct && t.views >= 20 && direct.views / t.views >= 0.4) out.push({ kind: "try", text: `${pct(direct.views, t.views)}% of visits have no source. That's usually a link typed in or pasted into texts and DMs, so use a tracked link there too.` });
  if (t.views >= 30) {
    const peak = cur.hours.indexOf(Math.max(...cur.hours));
    const fmt = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
    const wd = [...cur.weekdays].sort((a, b) => b.views - a.views)[0];
    out.push({ kind: "try", text: `Most visits come around ${fmt(peak)}${wd ? `, and ${wd.day} is your busiest day` : ""}. Schedule posts about an hour before.` });
  }
  if (bestTix && t.ticket_clicks >= 5 && pct(bestTix.ticket_clicks, t.ticket_clicks) >= 60)
    out.push({ kind: "try", text: `${pct(bestTix.ticket_clicks, t.ticket_clicks)}% of ticket clicks come from ${bestTix.source}. Do more there before paying for other spots.` });
  if (t.views < 20) out.push({ kind: "try", text: `${t.views ? `Only ${plural(t.views, "visit")}` : "No visits"} ${span}, too few to judge. Use a tracked link in every new post, listing and DM; after about 50 visits the patterns get clear.` });
  return out;
}

function weeklyText(cur: Awaited<ReturnType<typeof buildStats>>, prev: Awaited<ReturnType<typeof buildStats>>) {
  const t = cur.totals, p = prev.totals;
  const diff = (a: number, b: number) => (b === 0 ? (a ? "new this week" : "same as last week") : a === b ? "same as last week" : `${a > b ? "up" : "down"} from ${b}`);
  const lines: string[] = [];
  const n = (x: number, one: string, many: string) => `${x} ${x === 1 ? one : many}`;
  lines.push(`${n(t.views, "page view", "page views")} from about ${n(t.visitors, "person", "people")} (${diff(t.views, p.views)}), ${n(t.ticket_clicks, "ticket click", "ticket clicks")} (${diff(t.ticket_clicks, p.ticket_clicks)}), ${n(t.signups, "crew signup", "crew signups")}.`);
  const bestTicket = [...cur.sources].filter((s) => s.ticket_clicks > 0).sort((a, b) => b.ticket_clicks - a.ticket_clicks)[0];
  if (bestTicket) lines.push(`Most ticket clicks came from ${bestTicket.source} (${bestTicket.ticket_clicks}).`);
  const bestViews = cur.sources[0];
  if (bestViews && (!bestTicket || bestViews.source !== bestTicket.source)) lines.push(`Most visits came from ${bestViews.source} (${bestViews.views}).`);
  for (const e of cur.events.slice(0, 3)) lines.push(`${e.label}: ${e.clicks} ticket click${e.clicks === 1 ? "" : "s"}.`);
  for (const l of cur.links.filter((x) => x.active)) {
    if (l.cost_cents) lines.push(`${l.label} ($${(l.cost_cents / 100).toFixed(2)}): ${l.taps} tap${l.taps === 1 ? "" : "s"}${l.taps ? `, $${(l.cost_cents / 100 / l.taps).toFixed(2)} each` : ", nothing yet"}.`);
  }
  const quiet = cur.links.filter((x) => x.active && !x.cost_cents && x.taps === 0).map((x) => x.label);
  if (quiet.length) lines.push(`No taps yet on: ${quiet.slice(0, 4).join(", ")}.`);
  if (t.views === 0) lines.push("No visits this week. Make sure your bios and posts point to everydroplive.com or a tracked link.");
  return lines.join(" ");
}

Deno.serve(async (req) => {
  const o = req.headers.get("origin") ?? "";
  const h = {
    "Access-Control-Allow-Origin": ORIGINS.has(o) ? o : "https://everydroplive.com",
    "Access-Control-Allow-Headers": "x-everydrop-token, content-type, apikey, authorization",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: h });
  if (req.method === "OPTIONS") return new Response(null, { headers: h });
  const action = new URL(req.url).searchParams.get("action") ?? "";

  // ---------- public ----------
  if (action === "hit" || action === "go") {
    if (req.method !== "POST") return json({ ok: false }, 405);
    const raw = await req.text().catch(() => "");
    if (raw.length > 4000) return json({ ok: false }, 413);
    let b: Record<string, unknown> = {};
    try { b = JSON.parse(raw || "{}"); } catch (_) { return json({ ok: false }, 400); }
    const ua = req.headers.get("user-agent") ?? "";
    const bot = BOT.test(ua) || !ua;

    if (action === "go") {
      const code = clip(b.c, 40).toLowerCase();
      if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(code)) return json({ url: `https://${SITE}/` });
      const { data: link } = await db.from("go_links").select("code, target_url, event_key, label, active").eq("code", code).maybeSingle();
      if (!link || !link.active) return json({ url: `https://${SITE}/` });
      let target: URL;
      try { target = new URL(link.target_url); } catch (_) { return json({ url: `https://${SITE}/` }); }
      if (target.protocol !== "https:") return json({ url: `https://${SITE}/` });
      const th = target.hostname.replace(/^www\./, "");
      if (th === SITE) target.searchParams.set("via", code);
      if (!bot && !b.nt && (!o || ORIGINS.has(o))) {
        await db.from("site_hits").insert({
          kind: "go", path: "/go/" + code, ref_host: host(b.r) || null, app: inApp(ua),
          utm_source: clip(b.us, 60) || null, utm_medium: clip(b.um, 60) || null, utm_campaign: clip(b.uc, 80) || null,
          go_code: code, event_key: link.event_key, label: link.label, target_host: th, target_path: target.pathname.slice(0, 160),
          device: device(ua, 0), visitor: await visitorCode(req, ua),
        });
      } else if (!bot && b.nt && (!o || ORIGINS.has(o))) {
        // John's own phone (marked by the app): keep the tap apart so tests show without skewing stats.
        await db.from("site_test_hits").insert({ go_code: code, label: link.label, device: device(ua, 0), app: inApp(ua) });
      }
      return json({ url: target.toString() });
    }

    // hit
    if (bot || (o && !ORIGINS.has(o))) return json({ ok: true });
    const kind = clip(b.k, 10);
    if (!["view", "ticket", "out", "signup"].includes(kind)) return json({ ok: false }, 400);
    let via = clip(b.via, 40).toLowerCase();
    if (via && !/^[a-z0-9][a-z0-9-]{1,39}$/.test(via)) via = "";
    const w = Number(b.w) || 0;
    await db.from("site_hits").insert({
      kind, path: clip(b.p, 160) || "/", ref_host: host(b.r) || null, app: inApp(ua),
      utm_source: clip(b.us, 60) || null, utm_medium: clip(b.um, 60) || null, utm_campaign: clip(b.uc, 80) || null, utm_content: clip(b.ut, 80) || null,
      go_code: via || null, event_key: clip(b.ev, 60) || null, label: clip(b.l, 80) || null,
      target_host: host(b.th) || null, target_path: clip(b.tp, 160) || null,
      device: device(ua, w), visitor: await visitorCode(req, ua),
    });
    return json({ ok: true });
  }

  // ---------- app (key) ----------
  const { data: cfg } = await db.from("notif_config").select("token").eq("id", 1).maybeSingle();
  const tok = req.headers.get("x-everydrop-token") ?? "";
  if (!cfg?.token || !sameString(tok, cfg.token)) return json({ ok: false, error: "unauthorized" }, 401);
  const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};

  try {
    if (action === "stats") {
      const days = Math.min(365, Math.max(1, Number(new URL(req.url).searchParams.get("days")) || 7));
      const now = Date.now();
      const [s, prev] = await Promise.all([buildStats(days, now), buildStats(days, now - days * 86400_000)]);
      delete (s as { _linkBy?: unknown })._linkBy;
      (s as Record<string, unknown>).takeaways = takeaways(s, prev);
      (s as Record<string, unknown>).prev_totals = prev.totals;
      const { data: ins } = await db.from("traffic_insights").select("week_start, summary").order("week_start", { ascending: false }).limit(1).maybeSingle();
      const { data: tests } = await db.from("site_test_hits").select("at, go_code, label, device, app")
        .gte("at", new Date(now - Math.min(days, 30) * 86400_000).toISOString()).order("at", { ascending: false }).limit(10);
      return json({ ok: true, ...s, insight: ins ?? null, tests: tests ?? [] });
    }

    if (action === "links") {
      const { data } = await db.from("go_links").select("*").order("created_at");
      return json({ ok: true, links: data ?? [] });
    }

    if (action === "link_save") {
      const label = clip(body.label, 80);
      if (!label) return json({ ok: false, error: "Give the link a name, like 'TikTok bio' or 'Patch listing'." }, 400);
      let target: URL;
      try { target = new URL(clip(body.target_url, 500)); } catch (_) { return json({ ok: false, error: "Where it goes must be a full https:// link." }, 400); }
      if (target.protocol !== "https:") return json({ ok: false, error: "Where it goes must start with https://" }, 400);
      let code = clip(body.code, 40).toLowerCase();
      const isNew = !body.code;
      if (isNew) {
        const base = label.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "link";
        code = base.length < 2 ? `${base}-1` : base;
        for (let i = 2; i < 50; i++) {
          const { data: ex } = await db.from("go_links").select("code").eq("code", code).maybeSingle();
          if (!ex) break;
          code = `${base}-${i}`;
        }
      }
      if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(code)) return json({ ok: false, error: "That short name won't work." }, 400);
      const cost = body.cost_cents === null || body.cost_cents === "" || body.cost_cents === undefined ? null : Math.max(0, Math.round(Number(body.cost_cents)));
      const row = {
        code, label, channel: clip(body.channel, 30) || null, event_key: clip(body.event_key, 60) || null,
        target_url: target.toString(), cost_cents: Number.isFinite(cost as number) ? cost : null, notes: clip(body.notes, 300) || null,
        active: body.active === undefined ? true : !!body.active,
      };
      const { data, error } = isNew
        ? await db.from("go_links").insert(row).select().single()
        : await db.from("go_links").update(row).eq("code", code).select().single();
      if (error) throw error;
      return json({ ok: true, link: { ...data, url: `https://${SITE}/go/${data.code}` } });
    }

    if (action === "weekly") {
      const now = Date.now();
      const [cur, prev] = await Promise.all([buildStats(7, now), buildStats(7, now - 7 * 86400_000)]);
      const tk = takeaways(cur, prev);
      const tip = tk.find((x) => x.kind === "not") ?? tk.find((x) => x.kind === "try");
      const summary = weeklyText(cur, prev) + (tip ? ` ${tip.kind === "not" ? "Not working" : "Try"}: ${tip.text}` : "");
      const weekStart = etDay(new Date(now - 7 * 86400_000));
      await db.from("traffic_insights").upsert({ week_start: weekStart, summary, stats: { totals: cur.totals, sources: cur.sources.slice(0, 8), events: cur.events.slice(0, 8) } });
      await db.from("site_hits").delete().lt("at", new Date(now - KEEP_DAYS * 86400_000).toISOString());
      await db.from("site_test_hits").delete().lt("at", new Date(now - 30 * 86400_000).toISOString());
      let pushed = { sent: 0 };
      if (!body.no_push) pushed = await push({ title: "everydrop: your week on the site", body: summary.slice(0, 220), url: "/app/?tab=traffic", tag: "traffic-weekly" });
      return json({ ok: true, summary, ...pushed });
    }

    return json({ ok: false, error: "unknown action" }, 400);
  } catch (e) {
    return json({ ok: false, error: String((e as Error).message ?? e) }, 500);
  }
});
