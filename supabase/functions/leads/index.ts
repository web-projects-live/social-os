// leads: Groove Cruise 2028 early-access cabin requests (form on everydroplive.com/groovecruise).
//
//   POST ?action=gc28     public, {name, email, phone?, instagram?, cabin?, notes?, consent, locale?, via?, page?, website}
//                         -> saves a public.gc_leads row, pushes John's phone app right away (rr-alerts ?action=notify)
//                            and emails john@everydroplive.com with the person's contact (reply goes to them).
//   GET  ?action=list     header x-everydrop-token -> newest requests (for the Leads tab in the phone app)
//   POST ?action=update   header x-everydrop-token, {id, status: new|contacted|booked|closed}
//
// No IP address, user agent or cookie is stored. "website" is a honeypot: bots that fill it get a fake success.
// The same email within 30 minutes updates the earlier row instead of alerting again.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const ORIGINS = new Set(["https://everydroplive.com", "https://www.everydroplive.com"]);
function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ORIGINS.has(o) ? o : "https://everydroplive.com",
    "Access-Control-Allow-Headers": "content-type, x-everydrop-token",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

const NOTIFY_TO = "john@everydroplive.com";
const clip = (s: unknown, n: number) => {
  const v = s == null ? "" : String(s).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/[ \t]+/g, " ").trim();
  return v ? v.slice(0, n) : null;
};
const one = (s: unknown, n: number) => clip(String(s ?? "").replace(/\s+/g, " "), n);
const EMAIL = /^[^@\s<>"]{1,64}@[^@\s<>"]+\.[^@\s<>"]{2,}$/;
const CABIN = new Set(["1", "2", "3", "4", "5", "6", "unsure"]);
const STATUS = new Set(["new", "contacted", "booked", "closed"]);
const escH = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

function sameString(a: string, b: string) {
  if (a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
async function appToken(): Promise<string | null> {
  const { data } = await db.from("notif_config").select("token").eq("id", 1).maybeSingle();
  return data?.token ?? null;
}
// Digits and + only, for wa.me / tel: links.
const dial = (p: string) => p.replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "");
const cabinText = (c: string | null) => (!c ? null : c === "unsure" ? "not sure yet" : c === "1" ? "1 person" : `${c} people`);

async function push(lead: any) {
  const tok = await appToken();
  if (!tok) return false;
  const bits = [lead.name, cabinText(lead.cabin_size), lead.locale && lead.locale !== "en" ? lead.locale.toUpperCase() : null,
    lead.phone ? "has WhatsApp/phone" : "email only"].filter(Boolean);
  const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/rr-alerts?action=notify`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-everydrop-token": tok },
    body: JSON.stringify({ title: "Groove Cruise cabin request", body: bits.join(" · ").slice(0, 280), url: "/app/?tab=leads", tag: `gc28-lead-${lead.id}` }),
    signal: AbortSignal.timeout(10000),
  }).catch(() => null);
  return !!r?.ok;
}

async function email(lead: any) {
  const key = Deno.env.get("RESEND_API_KEY") ?? "";
  if (!key) return false;
  const { data: cfg } = await db.from("crew_app_config").select("mail_from").eq("id", 1).maybeSingle();
  const from = cfg?.mail_from || "everydrop crew <drops@everydroplive.com>";
  const rows: [string, string | null][] = [
    ["Name", lead.name], ["Email", lead.email], ["WhatsApp / phone", lead.phone],
    ["Instagram", lead.instagram ? "@" + lead.instagram : null], ["Cabin", cabinText(lead.cabin_size)],
    ["Notes", lead.notes], ["Language", lead.locale], ["Came from", lead.via ? `${lead.page ?? ""} (via ${lead.via})` : lead.page],
  ];
  const links: string[] = [`<a href="mailto:${escH(lead.email)}">Email ${escH(lead.name)}</a>`];
  if (lead.phone) {
    const d = dial(lead.phone).replace(/^\+/, "");
    if (d.length >= 7) links.push(`<a href="https://wa.me/${escH(d)}">WhatsApp</a>`, `<a href="tel:+${escH(d)}">Call</a>`);
  }
  if (lead.instagram) links.push(`<a href="https://ig.me/m/${escH(lead.instagram)}">Instagram DM</a>`);
  const html = `<div style="font:15px/1.5 -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#111">
<p style="margin:0 0 12px"><strong>New Groove Cruise 2028 early-access cabin request.</strong> Reply to this email to answer them directly.</p>
<table style="border-collapse:collapse">${rows.filter(([, v]) => v).map(([k, v]) =>
    `<tr><td style="padding:4px 12px 4px 0;color:#666;vertical-align:top">${escH(k)}</td><td style="padding:4px 0;white-space:pre-wrap">${escH(v)}</td></tr>`).join("")}</table>
<p style="margin:16px 0 0">${links.join(" &nbsp;·&nbsp; ")}</p>
<p style="margin:16px 0 0;color:#666;font-size:13px">Also in your everydrop app, Leads tab.</p></div>`;
  const text = rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join("\n");
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [NOTIFY_TO], reply_to: lead.email, subject: `Groove Cruise cabin request: ${lead.name}`.slice(0, 120), html, text }),
    signal: AbortSignal.timeout(10000),
  }).catch(() => null);
  return !!r?.ok;
}

async function submit(b: any) {
  if (typeof b?.website === "string" && b.website.trim()) return { ok: true };
  const name = one(b?.name, 80), mail = one(b?.email, 254)?.toLowerCase() ?? null;
  if (!name) return { ok: false, error: "name" };
  if (!mail || !EMAIL.test(mail)) return { ok: false, error: "email" };
  if (b?.consent !== true) return { ok: false, error: "consent" };
  let phone = one(b?.phone, 40);
  if (phone && !/^[+()\d\s.-]{6,40}$/.test(phone)) phone = null;
  let ig = one(b?.instagram, 40)?.replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/\/.*$/, "") ?? null;
  if (ig && !/^[A-Za-z0-9._]{1,30}$/.test(ig)) ig = null;
  const cabin = CABIN.has(String(b?.cabin)) ? String(b.cabin) : null;
  const notes = clip(b?.notes, 600);
  const locale = /^[a-z]{2}(-[A-Za-z]{2})?$/.test(String(b?.locale ?? "")) ? String(b.locale) : null;
  const via = /^[a-z0-9-]{1,60}$/i.test(String(b?.via ?? "")) ? String(b.via) : null;
  const page = /^\/[\w\-./]{0,119}$/.test(String(b?.page ?? "")) ? String(b.page) : null;

  // Simple flood guard (no IPs kept): at most 60 requests an hour site-wide.
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await db.from("gc_leads").select("id", { count: "exact", head: true }).gte("created_at", hourAgo);
  if ((count ?? 0) >= 60) return { ok: false, error: "busy" };

  const fields = { name, email: mail, phone, instagram: ig, cabin_size: cabin, notes, locale, via, page, contact_consent: true, updated_at: new Date().toISOString() };
  const since = new Date(Date.now() - 30 * 60_000).toISOString();
  const { data: dup } = await db.from("gc_leads").select("id").ilike("email", mail).gte("created_at", since).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (dup) {
    await db.from("gc_leads").update(fields).eq("id", dup.id);
    return { ok: true };
  }
  const { data: row, error } = await db.from("gc_leads").insert(fields).select("*").single();
  if (error || !row) throw new Error(error?.message ?? "insert failed");
  const [pushed, mailed] = await Promise.all([push(row).catch(() => false), email(row).catch(() => false)]);
  const now = new Date().toISOString();
  await db.from("gc_leads").update({ alerted_at: pushed ? now : null, emailed_at: mailed ? now : null }).eq("id", row.id);
  return { ok: true };
}

Deno.serve(async (req) => {
  const h = cors(req);
  const json = (b: unknown, status = 200) => Response.json(b, { status, headers: h });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  const action = new URL(req.url).searchParams.get("action") ?? "";
  try {
    if (action === "gc28" && req.method === "POST") {
      const b = await req.json().catch(() => null);
      const r = await submit(b);
      return json(r, r.ok ? 200 : r.error === "busy" ? 429 : 400);
    }
    if (action === "list" || action === "update") {
      const tok = await appToken();
      const got = (req.headers.get("x-everydrop-token") ?? "").trim();
      if (!tok || !sameString(got, tok)) return json({ ok: false, error: "unauthorized" }, 401);
      if (action === "list" && req.method === "GET") {
        const { data, error } = await db.from("gc_leads")
          .select("id, created_at, event_key, name, email, phone, instagram, cabin_size, notes, locale, via, page, status, alerted_at, emailed_at")
          .order("created_at", { ascending: false }).limit(300);
        if (error) throw new Error(error.message);
        return json({ ok: true, leads: data ?? [] });
      }
      if (action === "update" && req.method === "POST") {
        const b = await req.json().catch(() => ({}));
        if (typeof b?.id !== "string" || !STATUS.has(b?.status)) return json({ ok: false, error: "bad request" }, 400);
        const { error } = await db.from("gc_leads").update({ status: b.status, updated_at: new Date().toISOString() }).eq("id", b.id);
        if (error) throw new Error(error.message);
        return json({ ok: true });
      }
    }
    return json({ ok: false, error: "unknown action" }, 404);
  } catch (e) {
    console.error("leads", (e as Error).message);
    return json({ ok: false, error: "unavailable" }, 500);
  }
});
