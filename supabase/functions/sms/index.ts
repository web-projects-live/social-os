// everydrop Texts API: text signup, picks, journeys and approved alerts (see supabase/migrations/034_sms_program.sql).
//
//   GET  ?action=topics                       -> what fans can pick (for everydroplive.com/text.html)
//   POST ?action=optin   {phone, topics, genres, regions, first_name, is_18_plus, consent_text, page_url, website}
//                                             -> web signup: saves a pending number and texts "reply YES" once
//   GET  ?action=prefs&t=TOKEN                -> a subscriber's current picks (private link from their welcome text)
//   POST ?action=prefs   {t, topics, genres, regions}  -> change picks
//   POST ?action=inbound                      -> provider webhook for incoming texts (JOIN, YES, STOP, HELP, START, PICKS)
//   POST ?action=status                       -> provider delivery receipts
//   POST ?action=send    {campaign_id, dry_run}  header x-everydrop-token -> audience count, or send an APPROVED campaign
//   POST ?action=crew_status {pid, t}            -> the crew app's "Your alerts": is a phone linked, and its state
//   POST ?action=crew_send   {kind, ...}  header x-everydrop-token -> crew app texts (called by the crew function):
//        kind "deal"    {deal: {title, label, code, url, region}} -> linked phones whose crew prefs want deals by text
//        kind "roundup" {people: [{prefs_id, count, where, top}]}  -> the Thursday roundup by text
//   POST ?action=release_held  header x-everydrop-token -> at launch, send the "reply YES" texts held while texts were off
//   GET  ?action=texts       header x-everydrop-token -> the everydrop app's Texts tab: conversations with anyone who
//                                                       texted the number in the last 90 days
//   POST ?action=text_reply {phone, text}  header x-everydrop-token -> John's one-to-one reply (customer care).
//        Only while texts are switched on, only to a number that texted in within 30 days and hasn't texted STOP since.
//
// Crew link: optin also takes {pid, t, crew_want} (the crew app's preferences id, its HMAC, and which alerts it
// wants by text). The number waits in pending_prefs_id until that phone replies YES; it is then linked to that
// crew_prefs row and "sms" is added to the alerts in crew_want. STOP takes "sms" out of the linked crew preferences.
// Real replies (anything that isn't a keyword) push John's everydrop app via rr-alerts ?action=notify,
// at most once per number per sms_config.reply_alert_gap_min.
//
// Works with Telnyx (chosen Dec 5, 2026) or Twilio (secret SMS_PROVIDER = telnyx | twilio). Secrets:
//   twilio: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_MESSAGING_SERVICE_SID
//   telnyx: TELNYX_API_KEY, TELNYX_MESSAGING_PROFILE_ID, TELNYX_FROM_NUMBER, TELNYX_PUBLIC_KEY
//   both:   SMS_PUBLIC_URL (this function's public URL, used to check Twilio signatures and for receipts)
// Nothing is sent while sms_config.enabled is false, while a journey text isn't approved, or without the secrets.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const env = (k: string) => Deno.env.get(k) ?? "";
const PROVIDER = env("SMS_PROVIDER").toLowerCase();
const PUBLIC_URL = env("SMS_PUBLIC_URL");
const SITE = "https://everydroplive.com";

const ORIGINS = new Set([SITE, "https://www.everydroplive.com"]);
function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ORIGINS.has(o) ? o : SITE,
    "Access-Control-Allow-Headers": "content-type, x-everydrop-token",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}
const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "content-type": "application/json" } });

// ---------- helpers ----------
function toE164(v: unknown): string | null {
  const d = String(v ?? "").replace(/\D/g, "");
  const n = d.length === 11 && d[0] === "1" ? d.slice(1) : d;
  return /^[2-9]\d{9}$/.test(n) ? "+1" + n : null;
}
const clip = (s: unknown, n: number) => (s == null ? null : String(s).replace(/\s+/g, " ").trim().slice(0, n) || null);
async function sha256(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
function newToken() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function safeEq(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

type Topic = { slug: string; kind: "topic" | "genre" | "region"; label: string; words: string[]; sort: number };
let topicCache: Topic[] | null = null;
async function topics(): Promise<Topic[]> {
  if (topicCache) return topicCache;
  const { data, error } = await db.from("sms_topics").select("slug,kind,label,words,sort").eq("active", true).order("sort");
  if (error) throw error;
  return (topicCache = data as Topic[]);
}
async function cleanPicks(raw: Record<string, unknown>) {
  const all = await topics();
  const pick = (kind: string, v: unknown) => {
    const ok = new Set(all.filter((t) => t.kind === kind).map((t) => t.slug));
    return Array.isArray(v) ? [...new Set(v.map(String).filter((s) => ok.has(s)))] : [];
  };
  return { topics: pick("topic", raw.topics), genres: pick("genre", raw.genres), regions: pick("region", raw.regions) };
}
// "JOIN: ticket drops, free tickets, house, bass" -> picks. Whole words only.
async function picksFromText(text: string) {
  const t = " " + text.toLowerCase().replace(/[^a-z0-9&\- ]+/g, " ").replace(/\s+/g, " ") + " ";
  const out = { topics: [] as string[], genres: [] as string[], regions: [] as string[] };
  for (const tp of await topics()) {
    if (tp.words.some((w) => t.includes(" " + w + " "))) {
      (tp.kind === "topic" ? out.topics : tp.kind === "genre" ? out.genres : out.regions).push(tp.slug);
    }
  }
  return out;
}
async function picksText(s: { topics: string[]; genres: string[]; regions: string[] }) {
  const all = await topics();
  const lab = (slugs: string[]) => slugs.map((x) => all.find((t) => t.slug === x)?.label ?? x);
  const list = (a: string[]) => (a.length <= 1 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);
  const what = s.topics.length ? list(lab(s.topics).map((x) => x.toLowerCase())) : "every kind of alert";
  const sound = s.genres.length && !s.genres.includes("any") ? " for " + list(lab(s.genres)) : "";
  const where = s.regions.length ? " in " + list(lab(s.regions)) : "";
  return what + sound + where;
}

async function config() {
  const { data } = await db.from("sms_config").select("*").eq("id", 1).single();
  return (data ?? { enabled: false, provider_handles_keywords: true, monthly_cap: 8, web_confirms_per_day: 100 }) as {
    enabled: boolean; provider_handles_keywords: boolean; monthly_cap: number; quiet_start: string; quiet_end: string;
    web_confirms_per_day: number; reply_alerts?: boolean; reply_alert_gap_min?: number;
  };
}

function quiet(cfg: { quiet_start: string; quiet_end: string }) {
  const hm = new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
  return hm >= cfg.quiet_start.slice(0, 5) || hm < cfg.quiet_end.slice(0, 5);
}
async function everydropToken() {
  const { data } = await db.from("notif_config").select("token").eq("id", 1).maybeSingle();
  return (data?.token as string | undefined) ?? "";
}

// ---------- crew app link (crew_prefs) ----------
// Same HMAC the crew function hands out ({pid, t}), so only the crew member's own app can link a phone.
let crewSecret: string | null = null;
async function crewPrefsId(pid: unknown, t: unknown): Promise<string | null> {
  if (typeof pid !== "string" || !/^[0-9a-f-]{36}$/.test(pid) || typeof t !== "string" || t.length > 64) return null;
  if (!crewSecret) {
    const { data } = await db.from("crew_app_config").select("mail_secret").eq("id", 1).single();
    if (!data?.mail_secret) return null;
    crewSecret = data.mail_secret as string;
  }
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(crewSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode("prefs:" + pid)));
  const want = btoa(String.fromCharCode(...sig.slice(0, 18))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return safeEq(t, want) ? pid : null;
}
// YES from a number typed in the crew app: link it to that crew member and turn on texts for the alerts they ticked.
async function crewLink(sub: { id: string; pending_prefs_id: string | null; crew_want: string[] | null }) {
  const pid = sub.pending_prefs_id;
  if (!pid) return;
  await db.from("sms_subscribers").update({ prefs_id: null }).eq("prefs_id", pid).neq("id", sub.id); // one phone per crew member
  await db.from("sms_subscribers").update({ prefs_id: pid, pending_prefs_id: null, crew_want: [], updated_at: new Date().toISOString() }).eq("id", sub.id);
  const { data: p } = await db.from("crew_prefs").select("roundup, deals").eq("id", pid).maybeSingle();
  if (!p) return;
  const want = new Set(sub.crew_want ?? []);
  const add = (a: string[], k: string) => (want.has(k) && !(a ?? []).includes("sms") ? [...(a ?? []), "sms"] : a ?? []);
  await db.from("crew_prefs").update({ roundup: add(p.roundup, "roundup"), deals: add(p.deals, "deals"), updated_at: new Date().toISOString() }).eq("id", pid);
}
// STOP on the phone: take texts out of the linked crew preferences, so the app shows it off too.
async function crewSmsOff(prefsId: string | null | undefined) {
  if (!prefsId) return;
  const { data: p } = await db.from("crew_prefs").select("roundup, deals").eq("id", prefsId).maybeSingle();
  if (!p) return;
  const drop = (a: string[]) => (a ?? []).filter((c) => c !== "sms");
  await db.from("crew_prefs").update({ roundup: drop(p.roundup), deals: drop(p.deals), updated_at: new Date().toISOString() }).eq("id", prefsId);
}

// ---------- reply alert to John's everydrop app ----------
async function replyAlert(phone: string, text: string, firstName: string | null) {
  const cfg = await config();
  if (cfg.reply_alerts === false) return;
  const since = new Date(Date.now() - (cfg.reply_alert_gap_min ?? 15) * 60_000).toISOString();
  const { count } = await db.from("sms_messages").select("id", { count: "exact", head: true })
    .eq("phone", phone).eq("direction", "in").eq("kind", "reply").gte("created_at", since);
  if ((count ?? 0) > 1) return; // the reply just logged is one; anything more means we already pushed
  const tok = await everydropToken();
  if (!tok) return;
  const who = firstName ? `${firstName} (…${phone.slice(-4)})` : `…${phone.slice(-4)}`;
  await fetch(`${env("SUPABASE_URL")}/functions/v1/rr-alerts?action=notify`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-everydrop-token": tok },
    body: JSON.stringify({ title: `Text from ${who}`, body: clip(text, 160) ?? "(no text)", url: "/app/?tab=texts", tag: `sms-${phone.slice(-4)}` }),
  }).catch((e) => console.error("reply alert", String(e).slice(0, 120)));
}

// ---------- sending (Twilio or Telnyx) ----------
async function providerSend(to: string, body: string, media?: string | null): Promise<{ id?: string; error?: string }> {
  if (PROVIDER === "twilio") {
    const sid = env("TWILIO_ACCOUNT_SID"), tok = env("TWILIO_AUTH_TOKEN"), svc = env("TWILIO_MESSAGING_SERVICE_SID");
    if (!sid || !tok || !svc) return { error: "twilio secrets missing" };
    const f = new URLSearchParams({ To: to, MessagingServiceSid: svc, Body: body });
    if (media) f.set("MediaUrl", media);
    if (PUBLIC_URL) f.set("StatusCallback", PUBLIC_URL + "?action=status");
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST", body: f,
      headers: { authorization: "Basic " + btoa(sid + ":" + tok), "content-type": "application/x-www-form-urlencoded" },
    });
    const j = await r.json().catch(() => ({}));
    return r.ok ? { id: j.sid } : { error: `twilio ${r.status} ${j.code ?? ""} ${j.message ?? ""}`.trim() };
  }
  if (PROVIDER === "telnyx") {
    const key = env("TELNYX_API_KEY"), prof = env("TELNYX_MESSAGING_PROFILE_ID"), from = env("TELNYX_FROM_NUMBER");
    if (!key || !prof || !from) return { error: "telnyx secrets missing" };
    const payload: Record<string, unknown> = { from, to, text: body, messaging_profile_id: prof };
    if (media) payload.media_urls = [media];
    if (PUBLIC_URL) payload.webhook_url = PUBLIC_URL + "?action=status";
    const r = await fetch("https://api.telnyx.com/v2/messages", {
      method: "POST", body: JSON.stringify(payload),
      headers: { authorization: "Bearer " + key, "content-type": "application/json" },
    });
    const j = await r.json().catch(() => ({}));
    return r.ok ? { id: j?.data?.id } : { error: `telnyx ${r.status} ${JSON.stringify(j?.errors?.[0] ?? {})}` };
  }
  return { error: "SMS_PROVIDER not set" };
}

// Sends one journey text (only if texts are switched on and this wording is approved), and logs it.
async function journey(key: string, sub: { id: string | null; phone: string }, vars: Record<string, string> = {}) {
  const cfg = await config();
  const { data: jt } = await db.from("sms_journey_texts").select("*").eq("key", key).single();
  if (!jt) return { skipped: "no text " + key };
  const body = String(jt.body).replace(/\{(\w+)\}/g, (m: string, k: string) => vars[k] ?? m);
  const media = jt.media_path ? SITE + jt.media_path : null;
  if (!cfg.enabled || !jt.approved) {
    await db.from("sms_messages").insert({ subscriber_id: sub.id, phone: sub.phone, direction: "out", kind: key, body, media_url: media, status: "held", error: !cfg.enabled ? "texts switched off" : "wording not approved" });
    return { skipped: "held" };
  }
  const res = await providerSend(sub.phone, body, media);
  await db.from("sms_messages").insert({ subscriber_id: sub.id, phone: sub.phone, direction: "out", kind: key, body, media_url: media, provider_id: res.id ?? null, status: res.error ? "failed" : "sent", error: res.error ?? null });
  return res;
}

async function prefsLink(subId: string) {
  const t = newToken();
  await db.from("sms_subscribers").update({ prefs_token_hash: await sha256(t), updated_at: new Date().toISOString() }).eq("id", subId);
  return `${SITE}/text?t=${t}`;
}

async function welcome(sub: { id: string; phone: string; topics: string[]; genres: string[]; regions: string[] }) {
  const r = await journey("welcome", sub, { picks: await picksText(sub), prefs: await prefsLink(sub.id) });
  await db.from("sms_subscribers").update({ welcomed_at: new Date().toISOString() }).eq("id", sub.id);
  return r;
}

// ---------- inbound ----------
const STOP_WORDS = new Set(["stop", "stopall", "unsubscribe", "cancel", "end", "quit", "optout", "opt-out", "revoke"]);
const START_WORDS = new Set(["start", "unstop"]);
const HELP_WORDS = new Set(["help", "info"]);

async function verifyTwilio(req: Request, params: URLSearchParams, action = "inbound") {
  const tok = env("TWILIO_AUTH_TOKEN"), sig = req.headers.get("x-twilio-signature") ?? "";
  if (!tok || !PUBLIC_URL || !sig) return false;
  const url = PUBLIC_URL + "?action=" + action;
  const data = url + [...params.keys()].sort().map((k) => k + params.getAll(k).join("")).join("");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(tok), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
  return safeEq(btoa(String.fromCharCode(...mac)), sig);
}
async function verifyTelnyx(req: Request, raw: string) {
  const pk = env("TELNYX_PUBLIC_KEY"), sig = req.headers.get("telnyx-signature-ed25519") ?? "", ts = req.headers.get("telnyx-timestamp") ?? "";
  if (!pk || !sig || !ts || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", b64(pk), { name: "Ed25519" }, false, ["verify"]);
  return crypto.subtle.verify("Ed25519", key, b64(sig), new TextEncoder().encode(ts + "|" + raw));
}

async function inbound(req: Request) {
  let from = "", text = "";
  if (PROVIDER === "twilio") {
    const params = new URLSearchParams(await req.text());
    if (!(await verifyTwilio(req, params))) return new Response("forbidden", { status: 403 });
    from = params.get("From") ?? ""; text = params.get("Body") ?? "";
  } else if (PROVIDER === "telnyx") {
    const raw = await req.text();
    if (!(await verifyTelnyx(req, raw))) return new Response("forbidden", { status: 403 });
    const ev = JSON.parse(raw)?.data;
    if (ev?.event_type !== "message.received") return new Response("ok");
    from = ev.payload?.from?.phone_number ?? ""; text = ev.payload?.text ?? "";
  } else return new Response("not configured", { status: 503 });

  const phone = toE164(from);
  const ok = () => (PROVIDER === "twilio" ? new Response("<Response/>", { headers: { "content-type": "text/xml" } }) : new Response("ok"));
  if (!phone) return ok();
  const cfg = await config();
  const word = text.trim().toLowerCase().split(/[\s:,.!]+/)[0] ?? "";
  const { data: existing } = await db.from("sms_subscribers").select("*").eq("phone", phone).maybeSingle();
  const now = new Date().toISOString();
  const kind = STOP_WORDS.has(word) ? "stop" : START_WORDS.has(word) ? "start" : HELP_WORDS.has(word) ? "help"
    : word === "join" ? "join" : word === "yes" ? "yes" : word === "picks" ? "prefs" : "reply";
  await db.from("sms_messages").insert({ subscriber_id: existing?.id ?? null, phone, direction: "in", kind, body: clip(text, 500) });

  if (kind === "stop") {
    if (existing) await db.from("sms_subscribers").update({ status: "stopped", stopped_at: now, pending_prefs_id: null, crew_want: [], updated_at: now }).eq("id", existing.id);
    await crewSmsOff(existing?.prefs_id);
    if (!cfg.provider_handles_keywords && existing) await journey("stopped", existing);
    return ok();
  }
  if (kind === "help") {
    if (!cfg.provider_handles_keywords) await journey("help", existing ?? { id: null, phone });
    return ok();
  }
  if (kind === "yes" && existing?.pending_prefs_id) {
    // A crew member typed this number in "Your alerts"; this YES is the phone owner's confirmation.
    const wasActive = existing.status === "active";
    await crewLink(existing);
    if (wasActive) { await journey("crew_linked", existing); return ok(); }
  }
  if (kind === "join" || kind === "start" || (kind === "yes" && existing)) {
    // Their own text is the consent for JOIN/START; YES completes a web signup.
    const picks = kind === "join" ? await picksFromText(text.slice(4)) : null;
    const consent = kind === "join"
      ? `Texted "${clip(text, 160)}" to join everydrop Texts after seeing the disclosure on everydroplive.com/text.`
      : kind === "start" ? `Texted "${clip(text, 40)}" to rejoin everydrop Texts.` : existing?.consent_text;
    if (existing?.status === "active" && kind !== "start") {
      if (picks && (picks.topics.length || picks.genres.length || picks.regions.length)) {
        await db.from("sms_subscribers").update({ ...picks, updated_at: now }).eq("id", existing.id);
        await journey("prefs_saved", existing, { picks: await picksText(picks) });
      } else await journey("already", existing, { prefs: await prefsLink(existing.id) });
      return ok();
    }
    const row = {
      phone, status: "active", source: existing?.source ?? "keyword", consent_text: consent, consent_at: now,
      stopped_at: null, updated_at: now, ...(picks ?? {}),
    };
    const { data: sub } = await db.from("sms_subscribers").upsert(row, { onConflict: "phone" }).select().single();
    if (sub) await welcome(sub);
    return ok();
  }
  if (kind === "prefs" && existing?.status === "active") {
    await journey("already", existing, { prefs: await prefsLink(existing.id) });
  }
  // Anything else is a reply John reads in the app (sms_messages kind=reply). No auto-answer; his app gets a push.
  if (kind === "reply") await replyAlert(phone, text, existing?.first_name ?? null);
  return ok();
}

// ---------- web signup ----------
async function optin(req: Request, b: Record<string, unknown>) {
  if (b.website) return json(req, { ok: true }); // honeypot
  const phone = toE164(b.phone);
  if (!phone) return json(req, { error: "phone" }, 400);
  if (b.is_18_plus !== true) return json(req, { error: "age" }, 400);
  const cfg = await config();
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim().slice(0, 64);
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  const dayStart = new Date(Date.now() - 86400_000).toISOString();
  const { count: ipCount } = await db.from("sms_subscribers").select("id", { count: "exact", head: true }).eq("consent_ip", ip).gte("updated_at", hourAgo);
  if ((ipCount ?? 0) >= 5) return json(req, { error: "slow down" }, 429);
  const { count: dayCount } = await db.from("sms_messages").select("id", { count: "exact", head: true }).in("kind", ["confirm", "crew_confirm"]).gte("created_at", dayStart);
  if ((dayCount ?? 0) >= cfg.web_confirms_per_day) return json(req, { error: "busy" }, 429);

  const picks = await cleanPicks(b);
  // From the crew app's "Your alerts": the link waits for this phone's YES (pending_prefs_id), so nobody can
  // point crew alerts at a number that isn't theirs.
  const prefsId = await crewPrefsId(b.pid, b.t);
  const want = Array.isArray(b.crew_want) ? (b.crew_want as unknown[]).filter((w) => w === "roundup" || w === "deals") as string[] : [];
  const link = prefsId ? { pending_prefs_id: prefsId, crew_want: want.length ? want : ["roundup", "deals"] } : {};
  const { data: existing } = await db.from("sms_subscribers").select("*").eq("phone", phone).maybeSingle();
  const now = new Date().toISOString();
  const held = !cfg.enabled;
  if (existing?.status === "active") {
    if (prefsId) {
      if (existing.prefs_id === prefsId) return json(req, { ok: true, already: true, linked: true });
      if (existing.confirm_sent_at && Date.parse(existing.confirm_sent_at) > Date.now() - 86400_000 && existing.pending_prefs_id === prefsId)
        return json(req, { ok: true, pending: true, held });
      await db.from("sms_subscribers").update({ ...link, confirm_sent_at: now, updated_at: now }).eq("id", existing.id);
      await journey("crew_confirm", existing);
      return json(req, { ok: true, pending: true, held });
    }
    await db.from("sms_subscribers").update({ ...picks, updated_at: now }).eq("id", existing.id);
    await journey("prefs_saved", existing, { picks: await picksText(picks) });
    return json(req, { ok: true, already: true });
  }
  if (existing?.confirm_sent_at && Date.parse(existing.confirm_sent_at) > Date.now() - 86400_000) {
    if (prefsId) await db.from("sms_subscribers").update({ ...link, updated_at: now }).eq("id", existing.id);
    return json(req, { ok: true, pending: true, held }); // one "reply YES" text per number per day
  }
  const { data: sub } = await db.from("sms_subscribers").upsert({
    phone, status: "pending", source: "web", first_name: clip(b.first_name, 40), ...picks, ...link,
    consent_text: clip(b.consent_text, 1000), consent_ip: ip, consent_user_agent: clip(req.headers.get("user-agent"), 300),
    consent_page: clip(b.page_url, 200), confirm_sent_at: now, updated_at: now,
  }, { onConflict: "phone" }).select().single();
  if (sub) await journey("confirm", sub);
  return json(req, { ok: true, pending: true, held }); // held: texts aren't on yet; the YES text goes out at launch (release_held)
}

// At launch (token): send the "reply YES" texts that were held while texts were off, newest first, within the daily limit.
async function releaseHeld(req: Request) {
  const tok = await everydropToken();
  if (!tok || !safeEq(req.headers.get("x-everydrop-token") ?? "", tok)) return json(req, { error: "forbidden" }, 403);
  const cfg = await config();
  if (!cfg.enabled) return json(req, { error: "texts are switched off" }, 409);
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const { data: subs } = await db.from("sms_subscribers").select("*").eq("status", "pending").eq("source", "web").gte("confirm_sent_at", since)
    .order("confirm_sent_at", { ascending: false }).limit(cfg.web_confirms_per_day);
  let sent = 0;
  for (const s of subs ?? []) {
    const { count } = await db.from("sms_messages").select("id", { count: "exact", head: true }).eq("subscriber_id", s.id).eq("kind", "confirm").eq("status", "sent");
    if (count) continue;
    const r = await journey("confirm", s) as { error?: string; skipped?: string };
    if (!r.error && !r.skipped) sent++;
  }
  const { data: active } = await db.from("sms_subscribers").select("*").eq("status", "active").not("pending_prefs_id", "is", null).gte("confirm_sent_at", since).limit(cfg.web_confirms_per_day);
  for (const s of active ?? []) {
    const { count } = await db.from("sms_messages").select("id", { count: "exact", head: true }).eq("subscriber_id", s.id).eq("kind", "crew_confirm").eq("status", "sent");
    if (count) continue;
    const r = await journey("crew_confirm", s) as { error?: string; skipped?: string };
    if (!r.error && !r.skipped) sent++;
  }
  return json(req, { ok: true, sent });
}

// ---------- prefs page ----------
async function subByToken(t: unknown) {
  if (typeof t !== "string" || t.length < 16 || t.length > 64) return null;
  const { data } = await db.from("sms_subscribers").select("*").eq("prefs_token_hash", await sha256(t)).maybeSingle();
  return data && data.status === "active" ? data : null;
}

// ---------- approved alerts ----------
async function sendCampaign(req: Request, b: Record<string, unknown>) {
  const { data: nc } = await db.from("notif_config").select("token").eq("id", 1).single();
  if (!nc?.token || !safeEq(req.headers.get("x-everydrop-token") ?? "", nc.token)) return json(req, { error: "forbidden" }, 403);
  const id = Number(b.campaign_id);
  const { data: c } = await db.from("sms_campaigns").select("*").eq("id", id).single();
  if (!c) return json(req, { error: "no campaign" }, 404);
  const { data: aud, error } = await db.rpc("sms_audience", { p_campaign: id });
  if (error) return json(req, { error: error.message }, 500);
  const people = (aud ?? []) as { subscriber_id: string; phone: string }[];
  await db.from("sms_campaigns").update({ audience_count: people.length }).eq("id", id);
  // Every link in a text goes through a tracked go_links row (everydroplive.com/go/sms-<id>), so the
  // Traffic tab shows which texts sell tickets. The row is made once; edit its target_url to change where it goes.
  let link = "";
  if (c.link) {
    const code = `sms-${id}`;
    const { error: gl } = await db.from("go_links").upsert(
      { code, label: `Text alert ${id}`, channel: "sms", target_url: c.link, notes: `sms_campaigns.id=${id}` },
      { onConflict: "code", ignoreDuplicates: true });
    if (gl) return json(req, { error: "go link: " + gl.message }, 500);
    link = `${SITE}/go/${code}`;
  }
  const body = `everydrop: ${c.body}${link ? " " + link : ""} Reply STOP to cancel.`;
  if (b.dry_run !== false) return json(req, { dry_run: true, audience: people.length, body, segments: body.length <= 160 ? 1 : Math.ceil(body.length / 153) });

  const cfg = await config();
  if (!cfg.enabled) return json(req, { error: "texts are switched off" }, 409);
  if (!c.approved_at) return json(req, { error: "not approved" }, 409);
  if (c.sent_at) return json(req, { error: "already sent" }, 409);
  if (quiet(cfg)) return json(req, { error: "quiet hours (ET)" }, 409);

  await db.from("sms_campaigns").update({ sent_at: new Date().toISOString() }).eq("id", id); // claim it first
  let sent = 0;
  for (const p of people) {
    const res = await providerSend(p.phone, body);
    await db.from("sms_messages").insert({ subscriber_id: p.subscriber_id, phone: p.phone, direction: "out", kind: "alert", campaign_id: id, body, provider_id: res.id ?? null, status: res.error ? "failed" : "sent", error: res.error ?? null });
    if (!res.error) sent++;
    await new Promise((r) => setTimeout(r, 120)); // stay under provider rate limits
  }
  await db.from("sms_campaigns").update({ sent_count: sent }).eq("id", id);
  return json(req, { sent, audience: people.length });
}

// ---------- crew app texts ----------
// Fills a journey text's {words}; null when texts are off, the wording isn't approved, or it's quiet hours.
async function crewText(key: string) {
  const cfg = await config();
  if (!cfg.enabled) return { error: "texts are switched off" };
  if (quiet(cfg)) return { error: "quiet hours (ET)" };
  const { data: jt } = await db.from("sms_journey_texts").select("body, approved").eq("key", key).single();
  if (!jt?.approved) return { error: "wording not approved" };
  return { body: String(jt.body), cap: cfg.monthly_cap };
}
const fill = (body: string, v: Record<string, string>) => body.replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m).replace(/\s+/g, " ").trim();
async function underCap(subId: string, cap: number) {
  const { count } = await db.from("sms_messages").select("id", { count: "exact", head: true }).eq("subscriber_id", subId)
    .eq("direction", "out").eq("kind", "alert").gte("created_at", new Date(Date.now() - 30 * 86400_000).toISOString());
  return (count ?? 0) < cap;
}
async function sendAlert(s: { id: string; phone: string }, body: string, kind: string) {
  const res = await providerSend(s.phone, body);
  await db.from("sms_messages").insert({ subscriber_id: s.id, phone: s.phone, direction: "out", kind: "alert", body,
    provider_id: res.id ?? null, status: res.error ? "failed" : "sent", error: res.error ? `${kind}: ${res.error}` : null });
  if (!res.error) await db.from("sms_subscribers").update({ last_sent_at: new Date().toISOString() }).eq("id", s.id);
  await new Promise((r) => setTimeout(r, 120));
  return !res.error;
}
// Only everydroplive.com/go/<code> links, so every text link is a tracked go_links row.
const goLink = (u: unknown) => (typeof u === "string" && /^https:\/\/everydroplive\.com\/go\/[a-z0-9-]{1,60}$/.test(u) ? u : null);
async function crewSend(req: Request, b: Record<string, unknown>) {
  const tok = await everydropToken();
  if (!tok || !safeEq(req.headers.get("x-everydrop-token") ?? "", tok)) return json(req, { error: "forbidden" }, 403);
  const kind = b.kind === "deal" ? "deal" : b.kind === "roundup" ? "roundup" : "";
  if (!kind) return json(req, { error: "kind" }, 400);
  const t = await crewText(kind === "deal" ? "crew_deal" : "crew_roundup");
  if (!t.body) return json(req, { error: t.error }, 409);
  const { data: subs } = await db.from("sms_subscribers").select("id, phone, prefs_id").eq("status", "active").not("prefs_id", "is", null).limit(20000);
  const byPrefs = new Map((subs ?? []).map((s) => [s.prefs_id as string, s as { id: string; phone: string }]));
  const out = { linked: byPrefs.size, sent: 0, capped: 0, failed: 0 };
  if (kind === "deal") {
    const d = (b.deal ?? {}) as Record<string, unknown>;
    const link = goLink(d.url);
    if (!link || !d.title) return json(req, { error: "deal" }, 400);
    const body = fill(t.body, { title: clip(d.title, 60) ?? "", label: clip(d.label, 40) ?? "",
      code: d.code ? `. Code ${clip(d.code, 30)}` : "", link });
    const region = typeof d.region === "string" ? d.region : null;
    const { data: want } = await db.from("crew_prefs").select("id, regions").contains("deals", ["sms"]).in("id", [...byPrefs.keys()]);
    for (const p of want ?? []) {
      const s = byPrefs.get(p.id as string);
      if (!s) continue;
      if (region && (p.regions as string[]).length && !(p.regions as string[]).includes(region)) continue;
      if (!(await underCap(s.id, t.cap!))) { out.capped++; continue; }
      (await sendAlert(s, body, "crew_deal")) ? out.sent++ : out.failed++;
    }
    return json(req, { ok: true, ...out });
  }
  const people = Array.isArray(b.people) ? (b.people as Record<string, unknown>[]).slice(0, 20000) : [];
  const link = "https://everydroplive.com/go/sms-crew-weekend";
  for (const p of people) {
    const s = byPrefs.get(String(p.prefs_id));
    if (!s || !Number(p.count)) continue;
    if (!(await underCap(s.id, t.cap!))) { out.capped++; continue; }
    const body = fill(t.body, { count: String(Number(p.count)), where: clip(p.where, 40) ?? "", top: clip(p.top, 90) ?? "", link });
    (await sendAlert(s, body, "crew_roundup")) ? out.sent++ : out.failed++;
  }
  return json(req, { ok: true, ...out });
}

// ---------- the everydrop app's Texts tab (customer care, one-to-one) ----------
async function appAuthed(req: Request) {
  const tok = await everydropToken();
  return Boolean(tok) && safeEq((req.headers.get("x-everydrop-token") ?? "").trim(), tok);
}
const REPLY_WINDOW_DAYS = 30;
const AUTO_LABEL: Record<string, string> = {
  confirm: "auto: reply YES", crew_confirm: "auto: crew YES", welcome: "auto: welcome", already: "auto: already in",
  prefs_saved: "auto: picks saved", help: "auto: help", stopped: "auto: unsubscribed", crew_linked: "auto: crew linked", alert: "alert",
};
async function textsList(req: Request) {
  if (!(await appAuthed(req))) return json(req, { ok: false, error: "unauthorized" }, 401);
  const cfg = await config();
  const since = new Date(Date.now() - 90 * 864e5).toISOString();
  const { data, error } = await db.from("sms_messages").select("id, subscriber_id, phone, direction, kind, body, status, error, created_at")
    .gte("created_at", since).order("created_at", { ascending: false }).limit(1500);
  if (error) throw error;
  const by = new Map<string, any[]>();
  for (const m of data ?? []) { const a = by.get(m.phone) ?? []; a.push(m); by.set(m.phone, a); }
  const phones = [...by.keys()].filter((ph) => by.get(ph)!.some((m) => m.direction === "in"));
  const { data: subs } = phones.length
    ? await db.from("sms_subscribers").select("phone, first_name, status").in("phone", phones) : { data: [] };
  const who = new Map((subs ?? []).map((x) => [x.phone, x]));
  const convos = phones.slice(0, 60).map((ph) => {
    const msgs = by.get(ph)!.slice(0, 40).reverse();
    const ins = msgs.filter((m) => m.direction === "in");
    const lastIn = ins[ins.length - 1];
    const lastStop = [...ins].reverse().find((m) => ["stop", "start", "join", "yes"].includes(m.kind));
    const stopped = who.get(ph)?.status === "stopped" || lastStop?.kind === "stop";
    const open = Boolean(lastIn) && Date.now() - Date.parse(lastIn.created_at) < REPLY_WINDOW_DAYS * 864e5;
    const lastHuman = [...msgs].reverse().find((m) => m.direction === "in" || m.kind === "reply");
    return {
      phone: ph, name: who.get(ph)?.first_name ?? null, subscribed: who.get(ph)?.status ?? null,
      can_reply: cfg.enabled && open && !stopped,
      why_not: !cfg.enabled ? "off" : stopped ? "stopped" : !open ? "old" : null,
      needs_reply: Boolean(lastHuman && lastHuman.direction === "in" && ["reply", "help"].includes(lastHuman.kind)),
      last_at: msgs[msgs.length - 1]?.created_at ?? null,
      messages: msgs.map((m) => ({
        mine: m.direction === "out", text: m.body ?? "", at: m.created_at,
        label: m.direction === "in" ? (m.kind === "reply" ? null : m.kind.toUpperCase()) : (m.kind === "reply" ? null : AUTO_LABEL[m.kind] ?? "auto"),
        status: m.direction === "out" ? m.status : null,
      })),
    };
  });
  return json(req, { ok: true, live: cfg.enabled, conversations: convos });
}
async function textReply(req: Request, b: Record<string, unknown>) {
  if (!(await appAuthed(req))) return json(req, { ok: false, error: "unauthorized" }, 401);
  const phone = toE164(b.phone);
  const text = String(b.text ?? "").trim();
  if (!phone || !text) return json(req, { ok: false, error: "missing number or message" }, 400);
  if (text.length > 600) return json(req, { ok: false, error: "keep it under 600 characters" }, 400);
  const cfg = await config();
  if (!cfg.enabled) return json(req, { ok: false, error: "Replies turn on once the text campaign is approved and texts are switched on." }, 409);
  const { data: sub } = await db.from("sms_subscribers").select("id, status").eq("phone", phone).maybeSingle();
  const { data: ins } = await db.from("sms_messages").select("kind, created_at").eq("phone", phone).eq("direction", "in")
    .order("created_at", { ascending: false }).limit(50);
  const lastIn = ins?.[0];
  if (!lastIn || Date.now() - Date.parse(lastIn.created_at) > REPLY_WINDOW_DAYS * 864e5) {
    return json(req, { ok: false, error: `They haven't texted in the last ${REPLY_WINDOW_DAYS} days, so a reply isn't allowed from here.` }, 409);
  }
  const lastKey = (ins ?? []).find((m) => ["stop", "start", "join", "yes"].includes(m.kind));
  if (sub?.status === "stopped" || lastKey?.kind === "stop") return json(req, { ok: false, error: "They texted STOP, so nothing can be sent to them." }, 409);
  const res = await providerSend(phone, text);
  await db.from("sms_messages").insert({ subscriber_id: sub?.id ?? null, phone, direction: "out", kind: "reply", body: text,
    provider_id: res.id ?? null, status: res.error ? "failed" : "sent", error: res.error ?? null });
  if (res.error) return json(req, { ok: false, error: "Not sent: " + res.error.slice(0, 160) }, 502);
  return json(req, { ok: true });
}

async function status(req: Request) {
  let id = "", st = "", err: string | null = null;
  if (PROVIDER === "twilio") {
    const p = new URLSearchParams(await req.text());
    if (!(await verifyTwilio(req, p, "status"))) return new Response("forbidden", { status: 403 });
    id = p.get("MessageSid") ?? ""; st = p.get("MessageStatus") ?? ""; err = p.get("ErrorCode");
  } else if (PROVIDER === "telnyx") {
    const raw = await req.text();
    if (!(await verifyTelnyx(req, raw))) return new Response("forbidden", { status: 403 });
    const pl = JSON.parse(raw)?.data?.payload;
    id = pl?.id ?? ""; st = pl?.to?.[0]?.status ?? ""; err = pl?.errors?.[0]?.code ?? null;
  }
  if (id && st) await db.from("sms_messages").update({ status: st, error: err }).eq("provider_id", id);
  return new Response("ok");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
  const action = new URL(req.url).searchParams.get("action") ?? "";
  try {
    if (action === "inbound" && req.method === "POST") return await inbound(req);
    if (action === "status" && req.method === "POST") return await status(req);
    if (action === "topics" && req.method === "GET") {
      return json(req, { topics: (await topics()).map(({ slug, kind, label }) => ({ slug, kind, label })) });
    }
    if (action === "prefs" && req.method === "GET") {
      const s = await subByToken(new URL(req.url).searchParams.get("t"));
      return s ? json(req, { topics: s.topics, genres: s.genres, regions: s.regions }) : json(req, { error: "link expired" }, 404);
    }
    const b = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    if (action === "optin" && req.method === "POST") return await optin(req, b);
    if (action === "prefs" && req.method === "POST") {
      const s = await subByToken(b.t);
      if (!s) return json(req, { error: "link expired" }, 404);
      const picks = await cleanPicks(b);
      await db.from("sms_subscribers").update({ ...picks, updated_at: new Date().toISOString() }).eq("id", s.id);
      await db.from("sms_messages").insert({ subscriber_id: s.id, phone: s.phone, direction: "in", kind: "prefs", body: "changed picks on the web" });
      return json(req, { ok: true, picks: await picksText(picks) });
    }
    if (action === "send" && req.method === "POST") return await sendCampaign(req, b);
    if (action === "crew_send" && req.method === "POST") return await crewSend(req, b);
    if (action === "release_held" && req.method === "POST") return await releaseHeld(req);
    if (action === "texts" && req.method === "GET") return await textsList(req);
    if (action === "text_reply" && req.method === "POST") return await textReply(req, b);
    if (action === "crew_status" && req.method === "POST") {
      const pid = await crewPrefsId(b.pid, b.t);
      if (!pid) return json(req, { error: "expired" }, 403);
      const { data: linked } = await db.from("sms_subscribers").select("phone, status").eq("prefs_id", pid).maybeSingle();
      const { data: waiting } = linked ? { data: null } : await db.from("sms_subscribers").select("phone").eq("pending_prefs_id", pid).order("updated_at", { ascending: false }).limit(1).maybeSingle();
      const s = linked ?? (waiting ? { phone: waiting.phone, status: "waiting for YES" } : null);
      const cfg = await config();
      return json(req, { ok: true, live: cfg.enabled, phone: s ? `…${String(s.phone).slice(-4)}` : null, status: s?.status ?? null });
    }
    return json(req, { error: "unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json(req, { error: "server" }, 500);
  }
});
