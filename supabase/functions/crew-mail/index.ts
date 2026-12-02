// everydrop crew email: the welcome email for new crew signups, and one-click unsubscribe.
//
//   POST ?action=welcome   header x-everydrop-token -> welcome anyone new (cron, every 15 min)
//   POST ?action=preview   header x-everydrop-token -> {subject, html, text} for a sample name, sends nothing
//   POST ?action=unsub&s=<signup id>&t=<token>       -> unsubscribe (everydroplive.com/unsubscribe.html
//                                                       and the List-Unsubscribe one-click header)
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
  welcome_enabled: boolean; mail_from: string; mail_reply_to: string; mail_postal: string | null;
  mail_secret: string; mail_daily_cap: number;
};
async function config(): Promise<Cfg> {
  const { data, error } = await db.from("crew_app_config")
    .select("welcome_enabled, mail_from, mail_reply_to, mail_postal, mail_secret, mail_daily_cap").eq("id", 1).single();
  if (error || !data) throw new Error("config missing");
  return data as Cfg;
}

async function tokenFor(secret: string, id: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("unsub:" + id)));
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
export function welcome(name: string, unsubUrl: string, postal: string) {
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
    "- Our curated Florida show list: raves, club nights and festivals from Miami to Orlando, Tampa and Jacksonville, all in one place. Search by artist, venue or sound.",
    "- Weekend alerts: tap the bell in the app, pick your area, and every Thursday you'll get that weekend's shows. One alert a week, nothing else.",
    "- The crew: meetups, nights out together, and a crew chat in the app that's coming soon. No Instagram needed.", "",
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
  ${li("Our curated Florida show list:", "raves, club nights and festivals from Miami to Orlando, Tampa and Jacksonville, all in one place. Search by artist, venue or sound.")}
  ${li("Weekend alerts:", "tap the bell in the app, pick your area, and every Thursday you'll get that weekend's shows. One alert a week, nothing else.")}
  ${li("The crew:", "meetups, nights out together, and a crew chat in the app that's coming soon. No Instagram needed.")}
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
  <a href="${esc(unsubUrl)}" style="color:#7a8099">Unsubscribe</a>.<br>everydrop · ${esc(postal)}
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
    const m = welcome(firstName(r.name), u.page, cfg.mail_postal);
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

async function unsubscribe(id: string, t: string) {
  if (!/^[0-9a-f-]{36}$/.test(id) || !t) return { status: 400, body: { ok: false, error: "bad link" } };
  const cfg = await config();
  if (!same(await tokenFor(cfg.mail_secret, id), t)) return { status: 400, body: { ok: false, error: "bad link" } };
  const { data: row } = await db.from("crew_signups").select("email").eq("id", id).maybeSingle();
  if (!row) return { status: 200, body: { ok: true } }; // already gone
  const { error } = await db.from("crew_signups").update({ status: "unsubscribed" }).eq("email", row.email).eq("status", "active");
  if (error) throw new Error(error.message);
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
    if (action === "welcome" || action === "preview") {
      if (!(await tokenOk(req))) return out({ ok: false, error: "unauthorized" }, 401);
      if (action === "welcome") return out(await runWelcome());
      const cfg = await config();
      return out({ ok: true, ...welcome("Alex", `${SITE}/unsubscribe.html?s=sample&t=sample`, cfg.mail_postal ?? "[mailing address]") });
    }
    return out({ ok: false, error: "unknown action" }, 404);
  } catch (e) {
    console.error(e);
    return out({ ok: false, error: "server error" }, 500);
  }
});
