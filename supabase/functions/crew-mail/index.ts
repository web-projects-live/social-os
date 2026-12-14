// everydrop crew email: the welcome email for new crew signups, and one-click unsubscribe.
//
//   POST ?action=welcome   header x-everydrop-token -> welcome anyone new (cron, every 15 min)
//   POST ?action=preview   header x-everydrop-token -> {subject, html, text} for a sample name, sends nothing
//   POST ?action=unsub&s=<signup id>&t=<token>       -> unsubscribe (everydroplive.com/unsubscribe.html
//                                                       and the List-Unsubscribe one-click header)
//   POST ?action=digest    header x-everydrop-token -> the Thursday email (cron), for people whose
//                                                       preferences (public.crew_prefs) include email
//   POST ?action=digest_preview header x-everydrop-token -> a sample Thursday email from this week's shows, sends nothing
//
// Every email carries a "Manage what you get" link: everydroplive.com/crew/?p=<prefs id>.<HMAC>, which opens
// the app's alert settings for that person (the crew function checks the same HMAC).
// The Thursday email is off until crew_app_config.digest_enabled is true (John OKs its copy first).
//
// Sending is off until crew_app_config.welcome_enabled is true, a RESEND_API_KEY secret is set and
// crew_app_config.mail_postal holds the mailing address for the footer. Each email gets one welcome,
// ever (crew_mail_log is unique on email + kind). Later, crew app sign-ins can call welcome() too.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const FN_URL = "https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/crew-mail";
const SITE = "https://everydroplive.com";
const ORIGINS = new Set([SITE, "https://www.everydroplive.com"]);

function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ORIGINS.has(o) ? o : SITE,
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}

type Cfg = {
  digest_enabled: boolean;
  welcome_enabled: boolean; mail_from: string; mail_reply_to: string; mail_postal: string | null;
  mail_secret: string; mail_daily_cap: number;
};
async function config(): Promise<Cfg> {
  const { data, error } = await db.from("crew_app_config")
    .select("digest_enabled, welcome_enabled, mail_from, mail_reply_to, mail_postal, mail_secret, mail_daily_cap").eq("id", 1).single();
  if (error || !data) throw new Error("config missing");
  return data as Cfg;
}

async function tokenFor(secret: string, id: string, purpose = "unsub"): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(purpose + ":" + id)));
  return btoa(String.fromCharCode(...sig.slice(0, 18))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function tokenOk(req: Request): Promise<boolean> {
  const { data } = await db.from("notif_config").select("token").eq("id", 1).maybeSingle();
  const want = data?.token ?? "";
  return !!want && same(req.headers.get("x-everydrop-token") ?? "", want);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
function firstName(name: string | null): string {
  const f = (name ?? "").trim().split(/\s+/)[0] ?? "";
  return /^[\p{L}][\p{L}'.-]{0,30}$/u.test(f) ? f : "";
}

// The welcome email. Copy approved by: (pending). Keep text and HTML in step.
export function welcome(name: string, unsubUrl: string, postal: string, manageUrl: string) {
  const hi = name ? `Hi ${name},` : "Hi there,";
  const app = `${SITE}/crew/`;
  const subject = "Welcome to the everydrop crew. Never miss a drop!";
  const preheader = "Every Florida show in one app, and how to find the crew.";
  const text = [
    hi, "",
    "Welcome to the everydrop crew! I'm John Carraway, and I started everydrop so nobody in Florida misses a night worth going to.", "",
    "Never miss a drop. Get the everydrop app and see everything going on in your area:",
    app, "",
    "What you get:",
    "- Our curated Florida show list: raves, club nights and festivals from Miami to Orlando, Tampa and Jacksonville, all in one place. Filter by area and sound.",
    "- Alerts your way: a Thursday roundup of the weekend's shows, crew deal alerts, or both, on your phone or by email. Tap the bell in the app to pick, or change it anytime here:",
    manageUrl,
    "- The crew, if you want it: group chats and meetups are coming to the app. Jump in when something catches your eye, or just get the drops and do your own thing. No Instagram needed.", "",
    "To install it, open the link on your phone and tap Install. On iPhone, tap Share, then Add to Home Screen.", "",
    "Connect with us:",
    "- Instagram: @everydroplive (https://www.instagram.com/everydroplive/)",
    "- TikTok: @everydroplive (https://www.tiktok.com/@everydroplive)",
    "- Got a show we're missing, or want to link up? Just reply to this email. It comes straight to me.", "",
    "See you on the dance floor,",
    "John Carraway",
    "everydrop", "",
    "--",
    "You're getting this because you joined the everydrop crew at everydroplive.com.",
    `Manage what you get: ${manageUrl}`,
    `Unsubscribe: ${unsubUrl}`,
    `everydrop · ${postal}`,
  ].join("\n");

  const li = (b: string, t: string) =>
    `<tr><td style="padding:0 0 12px 0;font:15px/1.5 Arial,Helvetica,sans-serif;color:#1d2040"><b>${b}</b> ${t}</td></tr>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#eef0f7">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef0f7"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td style="background:#05071C;padding:22px 28px">
  <img src="${SITE}/crew/icon-192.png" width="40" height="40" alt="" style="vertical-align:middle;border-radius:8px">
  <span style="font:bold 22px Arial,Helvetica,sans-serif;color:#3BE8FF;vertical-align:middle;padding-left:10px">everydrop</span>
</td></tr>
<tr><td style="padding:28px 28px 8px 28px;font:15px/1.55 Arial,Helvetica,sans-serif;color:#1d2040">
  <p style="margin:0 0 14px 0">${esc(hi)}</p>
  <p style="margin:0 0 18px 0">Welcome to the everydrop crew! I'm John Carraway, and I started everydrop so nobody in Florida misses a night worth going to.</p>
  <p style="margin:0 0 6px 0;font:bold 22px/1.3 Arial,Helvetica,sans-serif;color:#05071C">Never miss a drop.</p>
  <p style="margin:0 0 18px 0">Get the everydrop app and see everything going on in your area.</p>
  <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="border-radius:24px;background:#7AA2FF;background-image:linear-gradient(100deg,#3BE8FF,#7AA2FF 50%,#F042D6)">
    <a href="${app}" style="display:inline-block;padding:13px 26px;font:bold 16px Arial,Helvetica,sans-serif;color:#05071C;text-decoration:none">Get the everydrop app</a>
  </td></tr></table>
  <p style="margin:10px 0 22px 0;font-size:13px;color:#5b6185">Open it on your phone and tap Install. On iPhone, tap Share, then Add to Home Screen.</p>
  <p style="margin:0 0 12px 0;font-weight:bold">What you get</p>
</td></tr>
<tr><td style="padding:0 28px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
  ${li("Our curated Florida show list:", "raves, club nights and festivals from Miami to Orlando, Tampa and Jacksonville, all in one place. Filter by area and sound.")}
  ${li("Alerts your way:", `a Thursday roundup of the weekend's shows, crew deal alerts, or both, on your phone or by email. Tap the bell in the app to pick, or <a href="${esc(manageUrl)}" style="color:#3a55d6">change it anytime</a>.`)}
  ${li("The crew, if you want it:", "group chats and meetups are coming to the app. Jump in when something catches your eye, or just get the drops and do your own thing. No Instagram needed.")}
</table></td></tr>
<tr><td style="padding:10px 28px 26px 28px;font:15px/1.55 Arial,Helvetica,sans-serif;color:#1d2040">
  <p style="margin:0 0 8px 0;font-weight:bold">Connect with us</p>
  <p style="margin:0 0 14px 0">Instagram: <a href="https://www.instagram.com/everydroplive/" style="color:#3a55d6">@everydroplive</a><br>
  TikTok: <a href="https://www.tiktok.com/@everydroplive" style="color:#3a55d6">@everydroplive</a><br>
  Got a show we're missing, or want to link up? Just reply to this email. It comes straight to me.</p>
  <p style="margin:0">See you on the dance floor,<br><b>John Carraway</b><br>everydrop</p>
</td></tr>
<tr><td style="padding:16px 28px 22px 28px;border-top:1px solid #e3e6f2;font:12px/1.5 Arial,Helvetica,sans-serif;color:#7a8099">
  You're getting this because you joined the everydrop crew at everydroplive.com.
  <a href="${esc(manageUrl)}" style="color:#7a8099">Manage what you get</a> · <a href="${esc(unsubUrl)}" style="color:#7a8099">Unsubscribe</a>.<br>everydrop · ${esc(postal)}
</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, html, text };
}

async function unsubUrlFor(cfg: Cfg, id: string) {
  const t = await tokenFor(cfg.mail_secret, id);
  return {
    page: `${SITE}/unsubscribe.html?s=${id}&t=${t}`,
    oneClick: `${FN_URL}?action=unsub&s=${id}&t=${t}`,
  };
}

// The "Manage what you get" link. Makes the person's preferences row if they have none yet.
const NEW_EMAIL_PREFS = { preset: "everything", roundup: ["email"], deals: ["email"] };
async function manageUrlFor(cfg: Cfg, email: string): Promise<string> {
  let { data } = await db.from("crew_prefs").select("id").eq("email", email).maybeSingle();
  if (!data) {
    await db.from("crew_prefs").insert({ email, ...NEW_EMAIL_PREFS });
    ({ data } = await db.from("crew_prefs").select("id").eq("email", email).maybeSingle());
  }
  if (!data) throw new Error("no prefs row");
  return `${SITE}/crew/?p=${data.id}.${await tokenFor(cfg.mail_secret, data.id, "prefs")}`;
}

async function runWelcome() {
  const cfg = await config();
  const key = Deno.env.get("RESEND_API_KEY") ?? "";
  if (!cfg.welcome_enabled) return { ok: true, skipped: "welcome_enabled is off" };
  if (!key) return { ok: true, skipped: "no RESEND_API_KEY" };
  if (!cfg.mail_postal) return { ok: true, skipped: "no mailing address" };

  const dayAgo = new Date(Date.now() - 86400_000).toISOString();
  const { count } = await db.from("crew_mail_log").select("id", { count: "exact", head: true }).gte("sent_at", dayAgo);
  const room = Math.max(0, Math.min(25, cfg.mail_daily_cap - (count ?? 0)));
  if (!room) return { ok: true, skipped: "daily cap reached" };

  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const { data: rows, error } = await db.from("crew_signups")
    .select("id, name, email, status, created_at").gte("created_at", since).order("created_at").limit(500);
  if (error) throw new Error(error.message);
  const emails = [...new Set((rows ?? []).map((r) => r.email))];
  if (!emails.length) return { ok: true, sent: 0 };
  // Anyone who unsubscribed on any row stays out; anyone already welcomed stays out.
  const { data: outRows } = await db.from("crew_signups").select("email").in("email", emails).neq("status", "active");
  const { data: done } = await db.from("crew_mail_log").select("email").eq("kind", "welcome").in("email", emails);
  const skip = new Set([...(outRows ?? []), ...(done ?? [])].map((r) => r.email));
  const todo: { id: string; name: string; email: string }[] = [];
  for (const r of rows ?? []) {
    if (r.status !== "active" || skip.has(r.email)) continue;
    skip.add(r.email);
    todo.push(r);
    if (todo.length >= room) break;
  }

  let sent = 0, failed = 0;
  for (const r of todo) {
    // Claim first, so two runs can never send the same person two welcomes.
    const { error: claim } = await db.from("crew_mail_log").insert({ email: r.email, kind: "welcome", signup_id: r.id });
    if (claim) continue;
    const u = await unsubUrlFor(cfg, r.id);
    const m = welcome(firstName(r.name), u.page, cfg.mail_postal, await manageUrlFor(cfg, r.email));
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `welcome-${r.id}` },
      body: JSON.stringify({
        from: cfg.mail_from, to: [r.email], reply_to: cfg.mail_reply_to,
        subject: m.subject, html: m.html, text: m.text,
        headers: { "List-Unsubscribe": `<${u.oneClick}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
        tags: [{ name: "kind", value: "welcome" }],
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      sent++;
      await db.from("crew_mail_log").update({ provider_id: String(body.id ?? "") }).eq("email", r.email).eq("kind", "welcome");
    } else {
      failed++;
      // Free the claim so it's retried next run, unless Resend says the address itself is bad.
      const msg = String(body.message ?? res.status).slice(0, 300);
      if (res.status === 422) await db.from("crew_mail_log").update({ error: msg }).eq("email", r.email).eq("kind", "welcome");
      else await db.from("crew_mail_log").delete().eq("email", r.email).eq("kind", "welcome");
      if (res.status === 401 || res.status === 403 || res.status === 429) break;
    }
  }
  const result = { ok: true, sent, failed, waiting: todo.length - sent - failed };
  await db.from("crew_app_config").update({ last_welcome_at: new Date().toISOString(), last_welcome_result: result }).eq("id", 1);
  return result;
}


// ---------- the Thursday email ----------
const CREW_API = "https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/crew";
type DShow = { title: string; artists: string[]; venue: string | null; city: string | null; region: string | null; date: string;
  time: string | null; kind: string; tickets: string | null; link: string | null; genres: string[]; subs?: string[] };
type DDeal = { title: string; place: string | null; start: string; end: string | null; url: string; code: string | null; label: string };
type DPrefs = { id: string; email: string; roundup: string[]; deals: string[]; regions: string[]; genres: string[]; subs?: string[]; kinds: string[] };
const todayET = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const addDays = (d: string, n: number) => new Date(Date.parse(d + "T12:00:00Z") + n * 86400_000).toISOString().slice(0, 10);
const dayName = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const MAX_LIST = 12;

function forPerson(p: DPrefs, shows: DShow[], deals: DDeal[]) {
  const mine = p.roundup.includes("email")
    ? shows.filter((x) => (!p.regions.length || p.regions.includes(x.region ?? "")) &&
        // A genre OR a subgenre pick matches (migration 070); nothing picked = everything.
        ((!p.genres.length && !(p.subs ?? []).length) || x.genres.some((g) => p.genres.includes(g)) ||
          (x.subs ?? []).some((v) => (p.subs ?? []).includes(v))) && (!p.kinds.length || p.kinds.includes(x.kind)))
    : [];
  return { shows: mine, deals: p.deals.includes("email") ? deals : [] };
}

// Headliner, or the event title when the listing only has a placeholder name.
const who = (x: DShow) => (x.artists[0] && !/^artist\s*\d+$/i.test(x.artists[0]) ? x.artists[0] : x.title);
// Up to MAX_LIST shows spread across Friday, Saturday and Sunday (best first each day), shown in date order.
function spread(shows: DShow[]): DShow[] {
  const days = new Map<string, DShow[]>();
  for (const x of shows) days.set(x.date, [...(days.get(x.date) ?? []), x]);
  const lists = [...days.values()], out: DShow[] = [];
  for (let i = 0; out.length < MAX_LIST && lists.some((l) => l.length > i); i++) {
    for (const l of lists) if (l[i] && out.length < MAX_LIST) out.push(l[i]);
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || shows.indexOf(a) - shows.indexOf(b));
}

const REGION_NAME: Record<string, string> = {
  central_fl: "Orlando", tampa_bay: "Tampa Bay", south_fl: "Miami", north_fl: "North FL", other_fl: "Florida",
};
// "around Orlando" for one picked area, otherwise "in Florida" (the list is statewide).
const whereFor = (regions: string[]) => (regions.length === 1 && REGION_NAME[regions[0]] && regions[0] !== "other_fl"
  ? `around ${REGION_NAME[regions[0]]}` : "in Florida");
const placeholder = (x: DShow) => /^artist\s*\d+$/i.test(who(x).trim());

export function digest(list: { shows: DShow[]; deals: DDeal[] }, manageUrl: string, unsubUrl: string, postal: string, where = "in Florida") {
  const n = list.shows.length;
  const subject = n
    ? `${n} show${n === 1 ? "" : "s"} this weekend ${where}`
    : "This week's everydrop crew deals";
  const top = spread(list.shows);
  const more = n - top.length;
  const line = (x: DShow) => `${dayName(x.date)}: ${who(x)}${x.venue ? ` at ${x.venue}` : ""}${x.city ? `, ${x.city}` : ""}${x.time ? ` (${x.time})` : ""}`;
  const dealLine = (d: DDeal) => `${d.title}${d.place ? `, ${d.place}` : ""}: ${d.label}${d.code ? `, code ${d.code}` : ""}`;
  const app = `${SITE}/crew/?when=weekend`;
  const text = [
    n ? "Here's what's on this weekend, picked for you." : "Here are this week's crew deals.", "",
    ...(n ? ["THIS WEEKEND", ...top.map((x) => `- ${line(x)}${(x.tickets ?? x.link) ? `\n  ${x.tickets ?? x.link}` : ""}`),
      ...(more > 0 ? [`- and ${more} more in the app`] : []), ""] : []),
    ...(list.deals.length ? ["CREW DEALS", ...list.deals.map((d) => `- ${dealLine(d)}\n  ${d.url}`), ""] : []),
    `Every show, filtered your way: ${app}`, "",
    "Listings change, so check the ticket page before you go.", "",
    "See you out there,",
    "John Carraway",
    "everydrop", "",
    "--",
    "You're getting this because you picked the Thursday email in everydrop.",
    `Change what you get, or switch to phone alerts: ${manageUrl}`,
    `Unsubscribe: ${unsubUrl}`,
    `everydrop · ${postal}`,
  ].join("\n");

  const row = (main: string, sub: string, href: string | null) =>
    `<tr><td style="padding:0 0 12px 0;font:15px/1.45 Arial,Helvetica,sans-serif;color:#1d2040">${main}` +
    (sub ? `<br><span style="font-size:13px;color:#5b6185">${sub}</span>` : "") +
    (href ? ` <a href="${esc(href)}" style="color:#3a55d6;font-size:13px">Tickets</a>` : "") + `</td></tr>`;
  const head = (t: string) => `<tr><td style="padding:6px 0 10px 0;font:bold 13px Arial,Helvetica,sans-serif;letter-spacing:.08em;color:#7a8099">${t}</td></tr>`;
  const showRows = top.map((x) => row(`<b>${esc(who(x))}</b>${x.venue ? ` at ${esc(x.venue)}` : ""}`,
    esc([dayName(x.date), x.city, x.time].filter(Boolean).join(" · ")), x.tickets ?? x.link)).join("");
  const dealRows = list.deals.map((d) => row(`<b>${esc(d.title)}</b>${d.place ? `, ${esc(d.place)}` : ""}`,
    esc(`${d.label}${d.code ? `, code ${d.code}` : ""}`), d.url)).join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#eef0f7">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef0f7"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td style="background:#05071C;padding:22px 28px">
  <img src="${SITE}/crew/icon-192.png" width="40" height="40" alt="" style="vertical-align:middle;border-radius:8px">
  <span style="font:bold 22px Arial,Helvetica,sans-serif;color:#3BE8FF;vertical-align:middle;padding-left:10px">everydrop</span>
</td></tr>
<tr><td style="padding:26px 28px 6px 28px;font:15px/1.55 Arial,Helvetica,sans-serif;color:#1d2040">
  <p style="margin:0 0 16px 0">${n ? "Here's what's on this weekend, picked for you." : "Here are this week's crew deals."}</p>
</td></tr>
<tr><td style="padding:0 28px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
  ${n ? head("THIS WEEKEND") + showRows + (more > 0 ? row(`and ${more} more in the app`, "", null) : "") : ""}
  ${list.deals.length ? head("CREW DEALS") + dealRows : ""}
</table></td></tr>
<tr><td style="padding:8px 28px 24px 28px;font:15px/1.55 Arial,Helvetica,sans-serif;color:#1d2040">
  <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="border-radius:24px;background:#7AA2FF;background-image:linear-gradient(100deg,#3BE8FF,#7AA2FF 50%,#F042D6)">
    <a href="${app}" style="display:inline-block;padding:12px 24px;font:bold 15px Arial,Helvetica,sans-serif;color:#05071C;text-decoration:none">Every show, filtered your way</a>
  </td></tr></table>
  <p style="margin:14px 0 14px 0;font-size:13px;color:#5b6185">Listings change, so check the ticket page before you go.</p>
  <p style="margin:0">See you out there,<br><b>John Carraway</b><br>everydrop</p>
</td></tr>
<tr><td style="padding:16px 28px 22px 28px;border-top:1px solid #e3e6f2;font:12px/1.5 Arial,Helvetica,sans-serif;color:#7a8099">
  You're getting this because you picked the Thursday email in everydrop.
  <a href="${esc(manageUrl)}" style="color:#7a8099">Change what you get</a> · <a href="${esc(unsubUrl)}" style="color:#7a8099">Unsubscribe</a>.<br>everydrop · ${esc(postal)}
</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, html, text };
}

async function weekendList() {
  const r = await fetch(`${CREW_API}?action=shows`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) throw new Error("show list unavailable");
  const today = todayET();
  const dow = new Date(today + "T12:00:00Z").getUTCDay();
  const fri = addDays(today, (5 - dow + 7) % 7), sun = addDays(fri, 2);
  // Leave out listings that only carry a placeholder name like "Artist 2".
  const shows = ((j.shows ?? []) as DShow[]).filter((x) => x.date >= fri && x.date <= sun && !placeholder(x) && x.region !== "road_trip"); // road trips stay app-only
  const rank = (s: DShow) => (s.kind === "festival" ? 0 : 1) + (s.artists.length ? 0 : 1);
  shows.sort((a, b) => a.date.localeCompare(b.date) || rank(a) - rank(b));
  return { fri, shows, deals: (j.deals ?? []) as DDeal[] };
}

async function runDigest(preview: boolean, pick: { regions?: unknown } = {}) {
  const cfg = await config();
  const week = await weekendList();
  if (preview) {
    // A sample person who picked everything, or only the areas passed in; sends nothing.
    const regions = Array.isArray(pick.regions) ? pick.regions.map(String).filter((r) => r in REGION_NAME) : [];
    const sample = { id: "", email: "", roundup: ["email"], deals: ["email"], regions, genres: [], subs: [], kinds: [] };
    return { ok: true, weekend: week.fri, ...digest(forPerson(sample, week.shows, week.deals), `${SITE}/crew/?p=sample`,
      `${SITE}/unsubscribe.html?s=sample&t=sample`, cfg.mail_postal ?? "[mailing address]", whereFor(regions)) };
  }
  const key = Deno.env.get("RESEND_API_KEY") ?? "";
  if (!cfg.digest_enabled) return { ok: true, skipped: "digest_enabled is off" };
  if (!key) return { ok: true, skipped: "no RESEND_API_KEY" };
  if (!cfg.mail_postal) return { ok: true, skipped: "no mailing address" };
  const kind = `digest-${week.fri}`;

  const { data: pf } = await db.from("crew_prefs").select("id, email, roundup, deals, regions, genres, subs, kinds")
    .not("email", "is", null).or("roundup.cs.{email},deals.cs.{email}").limit(2000);
  const people = (pf ?? []) as DPrefs[];
  if (!people.length) return { ok: true, sent: 0 };
  const emails = people.map((p) => p.email);
  // Only people still on the list (an active, consented signup), each once a week.
  const { data: on } = await db.from("crew_signups").select("id, email").in("email", emails).eq("status", "active").eq("email_consent", true);
  const signupFor = new Map<string, string>((on ?? []).map((r) => [r.email as string, r.id as string] as [string, string]));
  const { data: done } = await db.from("crew_mail_log").select("email").eq("kind", kind).in("email", emails);
  const sentAlready = new Set((done ?? []).map((r) => r.email));

  const dayAgo = new Date(Date.now() - 86400_000).toISOString();
  const { count } = await db.from("crew_mail_log").select("id", { count: "exact", head: true }).gte("sent_at", dayAgo);
  let room = Math.max(0, cfg.mail_daily_cap - (count ?? 0));
  let sent = 0, failed = 0, empty = 0, waiting = 0;
  for (const p of people) {
    const sid = signupFor.get(p.email);
    if (!sid || sentAlready.has(p.email)) continue;
    const mine = forPerson(p, week.shows, week.deals);
    if (!mine.shows.length && !mine.deals.length) { empty++; continue; }
    if (room <= 0) { waiting++; continue; }
    const { error: claim } = await db.from("crew_mail_log").insert({ email: p.email, kind, signup_id: sid });
    if (claim) continue;
    room--;
    const u = await unsubUrlFor(cfg, sid);
    const manage = `${SITE}/crew/?p=${p.id}.${await tokenFor(cfg.mail_secret, p.id, "prefs")}`;
    const m = digest(mine, manage, u.page, cfg.mail_postal, whereFor(p.regions));
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `${kind}-${p.id}` },
      body: JSON.stringify({
        from: cfg.mail_from, to: [p.email], reply_to: cfg.mail_reply_to,
        subject: m.subject, html: m.html, text: m.text,
        headers: { "List-Unsubscribe": `<${u.oneClick}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
        tags: [{ name: "kind", value: "digest" }],
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      sent++;
      await db.from("crew_mail_log").update({ provider_id: String(body.id ?? "") }).eq("email", p.email).eq("kind", kind);
    } else {
      failed++;
      const msg = String(body.message ?? res.status).slice(0, 300);
      if (res.status === 422) await db.from("crew_mail_log").update({ error: msg }).eq("email", p.email).eq("kind", kind);
      else await db.from("crew_mail_log").delete().eq("email", p.email).eq("kind", kind);
      if (res.status === 401 || res.status === 403 || res.status === 429) break;
    }
  }
  const result = { ok: true, weekend: week.fri, shows: week.shows.length, sent, failed, empty, waiting };
  await db.from("crew_app_config").update({ last_digest_at: new Date().toISOString(), last_digest_result: result }).eq("id", 1);
  return result;
}

async function unsubscribe(id: string, t: string) {
  if (!/^[0-9a-f-]{36}$/.test(id) || !t) return { status: 400, body: { ok: false, error: "bad link" } };
  const cfg = await config();
  if (!same(await tokenFor(cfg.mail_secret, id), t)) return { status: 400, body: { ok: false, error: "bad link" } };
  const { data: row } = await db.from("crew_signups").select("email").eq("id", id).maybeSingle();
  if (!row) return { status: 200, body: { ok: true } }; // already gone
  const { error } = await db.from("crew_signups").update({ status: "unsubscribed" }).eq("email", row.email).eq("status", "active");
  if (error) throw new Error(error.message);
  // No more email of any kind: take email out of their alert choices too (push stays as they set it).
  const { data: pf } = await db.from("crew_prefs").select("id, roundup, deals").eq("email", row.email).maybeSingle();
  if (pf) {
    const drop = (a: string[]) => a.filter((c) => c !== "email");
    await db.from("crew_prefs").update({ roundup: drop(pf.roundup), deals: drop(pf.deals), updated_at: new Date().toISOString() }).eq("id", pf.id);
  }
  return { status: 200, body: { ok: true } };
}

Deno.serve(async (req) => {
  const h = { ...cors(req), "Content-Type": "application/json", "Cache-Control": "no-store" };
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "";
  const out = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: h });
  try {
    if (req.method !== "POST") return out({ ok: false, error: "POST only" }, 405);
    if (action === "unsub") {
      let s = url.searchParams.get("s") ?? "", t = url.searchParams.get("t") ?? "";
      if (!s || !t) {
        const b = await req.json().catch(() => ({}));
        s = String(b.s ?? ""); t = String(b.t ?? "");
      }
      const r = await unsubscribe(s, t);
      return out(r.body, r.status);
    }
    if (action === "digest" || action === "digest_preview") {
      if (!(await tokenOk(req))) return out({ ok: false, error: "unauthorized" }, 401);
      const pick = action === "digest_preview" ? await req.json().catch(() => ({})) : {};
      return out(await runDigest(action === "digest_preview", pick ?? {}));
    }
    if (action === "welcome" || action === "preview") {
      if (!(await tokenOk(req))) return out({ ok: false, error: "unauthorized" }, 401);
      if (action === "welcome") return out(await runWelcome());
      const cfg = await config();
      return out({ ok: true, ...welcome("Alex", `${SITE}/unsubscribe.html?s=sample&t=sample`, cfg.mail_postal ?? "[mailing address]", `${SITE}/crew/?p=sample`) });
    }
    return out({ ok: false, error: "unknown action" }, 404);
  } catch (e) {
    console.error(e);
    return out({ ok: false, error: "server error" }, 500);
  }
});
