// everydrop crew app sign-in (Phase 2).
//
//   POST ?action=send     {email}                              -> emails a 6-digit code + one-tap link (Resend)
//   POST ?action=me       Authorization: Bearer <user jwt>     -> {email, profile|null}
//   POST ?action=profile  Authorization: Bearer <user jwt>
//                         {display_name, home_region, age_ok, news} -> create or update the crew profile
//
// The page verifies the code or link itself with supabase.auth.verifyOtp, so no redirect URLs are needed.
// Profiles key on auth.users.id, so phone sign-in (after Twilio) only adds a second way in.
// Sign-in emails count toward crew_app_config.mail_daily_cap together with the welcome emails.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const SITE = "https://everydroplive.com";
const ORIGINS = new Set([SITE, "https://www.everydroplive.com"]);
const REGIONS = new Set(["central_fl", "tampa_bay", "south_fl", "north_fl"]);
const RESERVED = /^(everydrop|everydroplive|admin|mod|moderator|official|john ?carraway|support)$/i;
const NEWS_CONSENT = "Email me crew news from everydrop (a welcome email and occasional updates). Unsubscribe anytime.";

function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ORIGINS.has(o) ? o : SITE,
    "Access-Control-Allow-Headers": "content-type, authorization",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}

type Cfg = { mail_from: string; mail_reply_to: string; mail_postal: string | null; mail_secret: string; mail_daily_cap: number };
async function config(): Promise<Cfg> {
  const { data, error } = await db.from("crew_app_config")
    .select("mail_from, mail_reply_to, mail_postal, mail_secret, mail_daily_cap").eq("id", 1).single();
  if (error || !data) throw new Error("config missing");
  return data as Cfg;
}

async function sha(s: string): Promise<string> {
  const b = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

function signinEmail(code: string, link: string, postal: string) {
  const subject = `${code} is your everydrop sign-in code`;
  const text = [
    "Hey,", "",
    `Your code to sign in to the everydrop crew app is: ${code}`, "",
    "Type it in the app, or tap this link on the phone you're signing in on:",
    link, "",
    "It works once and runs out in an hour. If you didn't ask for this, you can ignore it.", "",
    "John Carraway",
    "everydrop", "",
    "--",
    `everydrop · ${postal}`,
  ].join("\n");
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#eef0f7">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef0f7"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td style="background:#05071C;padding:18px 24px">
  <img src="${SITE}/crew/icon-192.png" width="34" height="34" alt="" style="vertical-align:middle;border-radius:8px">
  <span style="font:bold 20px Arial,Helvetica,sans-serif;color:#3BE8FF;vertical-align:middle;padding-left:10px">everydrop</span>
</td></tr>
<tr><td style="padding:24px;font:15px/1.55 Arial,Helvetica,sans-serif;color:#1d2040">
  <p style="margin:0 0 10px 0">Your code to sign in to the everydrop crew app:</p>
  <p style="margin:0 0 18px 0;font:bold 32px/1.2 'Courier New',monospace;letter-spacing:6px;color:#05071C">${esc(code)}</p>
  <p style="margin:0 0 14px 0">Type it in the app, or tap the button on the phone you're signing in on.</p>
  <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="border-radius:24px;background:#7AA2FF;background-image:linear-gradient(100deg,#3BE8FF,#7AA2FF 50%,#F042D6)">
    <a href="${esc(link)}" style="display:inline-block;padding:12px 24px;font:bold 15px Arial,Helvetica,sans-serif;color:#05071C;text-decoration:none">Sign in to everydrop</a>
  </td></tr></table>
  <p style="margin:16px 0 0 0;font-size:13px;color:#5b6185">It works once and runs out in an hour. If you didn't ask for this, you can ignore it.</p>
  <p style="margin:16px 0 0 0">John Carraway<br>everydrop</p>
</td></tr>
<tr><td style="padding:14px 24px 18px 24px;border-top:1px solid #e3e6f2;font:12px/1.5 Arial,Helvetica,sans-serif;color:#7a8099">everydrop · ${esc(postal)}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, html, text };
}

async function sendCode(emailIn: unknown) {
  const email = String(emailIn ?? "").trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { status: 400, body: { ok: false, error: "bad_email" } };
  const key = Deno.env.get("RESEND_API_KEY") ?? "";
  const cfg = await config();
  if (!key || !cfg.mail_postal) return { status: 503, body: { ok: false, error: "unavailable" } };

  const h = await sha(cfg.mail_secret + ":" + email);
  const count = async (since: number, hash?: string) => {
    let q = db.from("crew_login_requests").select("id", { count: "exact", head: true }).gte("created_at", ago(since));
    if (hash) q = q.eq("email_hash", hash);
    const { count: c } = await q;
    return c ?? 0;
  };
  if ((await count(15 * 60_000, h)) >= 3 || (await count(86400_000, h)) >= 8) return { status: 429, body: { ok: false, error: "slow_down" } };
  if ((await count(10 * 60_000)) >= 30) return { status: 429, body: { ok: false, error: "busy" } };
  const { count: welcomes } = await db.from("crew_mail_log").select("id", { count: "exact", head: true }).gte("sent_at", ago(86400_000));
  if ((welcomes ?? 0) + (await count(86400_000)) >= cfg.mail_daily_cap) return { status: 429, body: { ok: false, error: "busy" } };
  await db.from("crew_login_requests").insert({ email_hash: h });

  let { data, error } = await db.auth.admin.generateLink({ type: "magiclink", email });
  if (error) {
    // New to the crew: make the account, then ask again.
    const made = await db.auth.admin.createUser({ email, email_confirm: false, user_metadata: { source: "crew-app" } });
    if (made.error && !/already/i.test(made.error.message)) throw new Error(made.error.message);
    ({ data, error } = await db.auth.admin.generateLink({ type: "magiclink", email }));
    if (error) throw new Error(error.message);
  }
  const code = data?.properties?.email_otp ?? "";
  const th = data?.properties?.hashed_token ?? "";
  if (!code || !th) throw new Error("no code from auth");
  const link = `${SITE}/crew/?signin=${encodeURIComponent(th)}`;
  const m = signinEmail(code, link, cfg.mail_postal);
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: cfg.mail_from, to: [email], reply_to: cfg.mail_reply_to,
      subject: m.subject, html: m.html, text: m.text, tags: [{ name: "kind", value: "signin" }],
    }),
  });
  if (!res.ok) {
    const b = await res.json().catch(() => ({}));
    console.error("resend", res.status, String(b.message ?? "").slice(0, 200));
    return { status: 502, body: { ok: false, error: res.status === 422 ? "bad_email" : "send_failed" } };
  }
  return { status: 200, body: { ok: true } };
}

async function userFrom(req: Request) {
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  const { data, error } = await db.auth.getUser(jwt);
  return error ? null : data.user;
}

async function profileOf(id: string) {
  const { data } = await db.from("crew_profiles").select("display_name, home_region, role, banned, created_at").eq("user_id", id).maybeSingle();
  return data;
}

async function saveProfile(user: { id: string; email?: string }, b: Record<string, unknown>) {
  const name = String(b.display_name ?? "").trim().replace(/\s+/g, " ");
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{1,23}$/u.test(name) || RESERVED.test(name)) return { status: 400, body: { ok: false, error: "bad_name" } };
  const region = b.home_region ? String(b.home_region) : null;
  if (region && !REGIONS.has(region)) return { status: 400, body: { ok: false, error: "bad_region" } };
  const existing = await profileOf(user.id);
  if (existing?.banned) return { status: 403, body: { ok: false, error: "banned" } };
  if (!existing && b.age_ok !== true) return { status: 400, body: { ok: false, error: "age" } };

  const row = { user_id: user.id, display_name: name, home_region: region, updated_at: new Date().toISOString() };
  const { error } = existing
    ? await db.from("crew_profiles").update(row).eq("user_id", user.id)
    : await db.from("crew_profiles").insert(row);
  if (error) {
    if (error.code === "23505") return { status: 409, body: { ok: false, error: "name_taken" } };
    throw new Error(error.message);
  }

  // Crew news opt-in: joins the crew email list (and so gets the welcome email) with their verified email.
  const email = (user.email ?? "").toLowerCase();
  if (b.news === true && email) {
    const { data: rows } = await db.from("crew_signups").select("id").eq("email", email).limit(1);
    if (!rows?.length) {
      await db.from("crew_signups").insert({
        name, email, email_consent: true, email_consent_text: NEWS_CONSENT, age_confirmed: true,
        regions: region ? [region] : [], source_page: "crew-app", status: "active",
      });
    }
  }
  return { status: 200, body: { ok: true, profile: await profileOf(user.id) } };
}

Deno.serve(async (req) => {
  const h = { ...cors(req), "Content-Type": "application/json", "Cache-Control": "no-store" };
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  const out = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: h });
  const action = new URL(req.url).searchParams.get("action") ?? "";
  try {
    if (req.method !== "POST") return out({ ok: false, error: "POST only" }, 405);
    const b = await req.json().catch(() => ({})) as Record<string, unknown>;
    if (action === "send") { const r = await sendCode(b.email); return out(r.body, r.status); }
    if (action === "me" || action === "profile") {
      const user = await userFrom(req);
      if (!user) return out({ ok: false, error: "signed_out" }, 401);
      if (action === "me") return out({ ok: true, email: user.email ?? null, profile: await profileOf(user.id) });
      const r = await saveProfile(user, b);
      return out(r.body, r.status);
    }
    return out({ ok: false, error: "unknown action" }, 404);
  } catch (e) {
    console.error(e);
    return out({ ok: false, error: "server error" }, 500);
  }
});
