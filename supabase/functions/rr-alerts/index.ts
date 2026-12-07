// rr-alerts: phone pushes when RobinReach can't post or a social profile needs reconnecting.
// No Claude involved: RobinReach calls this directly, and pg_cron runs the hourly check.
//
//   POST (no action)          RobinReach webhook. Verified with X-RobinReach-Signature
//                             (t=<unix>,v1=<hex HMAC-SHA256 of "t.rawBody">) and secret RR_WEBHOOK_SECRET.
//                             Pushes post.failed and post.partially_published; test pings get a short push.
//   POST ?action=check        x-everydrop-token. Reads RobinReach profiles (ROBINREACH_API_KEY) and
//                             pushes once when a profile starts needing a reconnect, and once when recent
//                             posts fail on a profile with a token/reconnect error (until a newer post publishes there).
//   POST ?action=test         x-everydrop-token. Sends a sample alert.
//   POST ?action=notify       x-everydrop-token. Generic push {title, body, url?, tag?} (crew signups use this).
// Pushes go to the everydrop phone app (app_push_subs), same keys as the morning push.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import webpush from "npm:web-push@3.6.7";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const RR_HOME = "https://robinreach.com/";
const enc = new TextEncoder();

const PLATFORM: Record<string, string> = {
  instagram_direct: "Instagram", instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok",
  twitter: "X", x: "X", threads: "Threads", youtube: "YouTube", linkedin: "LinkedIn", pinterest: "Pinterest",
  bluesky: "Bluesky", google_profile: "Google Business", telegram: "Telegram", wordpress: "WordPress", mastodon: "Mastodon",
};
const nice = (p: unknown) => PLATFORM[String(p ?? "").toLowerCase()] ?? (String(p ?? "") || "A profile");
const clip = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const pick = (o: any, ...ks: string[]) => { for (const k of ks) { const v = k.split(".").reduce((a, p) => a?.[p], o); if (v !== undefined && v !== null && v !== "") return v; } return undefined; };

function sameString(a: string, b: string) {
  if (a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
async function hmacHex(secret: string, msg: string) {
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const s = new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
  return Array.from(s).map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function verify(header: string, raw: string, secret: string): Promise<string | null> {
  let t = ""; const v1: string[] = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("="); if (i < 0) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === "t") t = v; else if (k === "v1") v1.push(v.toLowerCase());
  }
  if (!/^\d+$/.test(t) || !v1.length) return "malformed signature";
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return "stale timestamp";
  const want = await hmacHex(secret, `${t}.${raw}`);
  return v1.some((s) => sameString(s, want)) ? null : "bad signature";
}

let vapidReady = false;
type Note = { title: string; body: string; url: string; tag: string };
async function pushAll(note: Note) {
  if (!vapidReady) {
    const { data, error } = await db.from("app_push_config").select("vapid_public, vapid_private, subject").eq("id", 1).single();
    if (error || !data) throw new Error("push keys missing");
    webpush.setVapidDetails(data.subject, data.vapid_public, data.vapid_private);
    vapidReady = true;
  }
  const { data: subs } = await db.from("app_push_subs").select("id, endpoint, p256dh, auth");
  let sent = 0, failed = 0;
  for (const s of subs ?? []) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(note), { TTL: 24 * 3600, urgency: "high" });
      sent++;
      await db.from("app_push_subs").update({ last_ok_at: new Date().toISOString(), last_error: null }).eq("id", s.id);
    } catch (e) {
      failed++;
      const code = (e as { statusCode?: number }).statusCode ?? 0;
      if (code === 404 || code === 410) await db.from("app_push_subs").delete().eq("id", s.id);
      else await db.from("app_push_subs").update({ last_error: `${code} ${clip((e as Error).message, 150)}` }).eq("id", s.id);
    }
  }
  return { devices: subs?.length ?? 0, sent, failed };
}

const looksLikeAuth = (r: string) => /token|reconnect|re-connect|expired|unauthori[sz]ed|permission|session|log ?in|sign ?in|access/i.test(r);
function fixFor(platform: string, reason: string) {
  return looksLikeAuth(reason) ? `Reconnect ${platform} in RobinReach, then retry the post.` : "Open the post in RobinReach and retry it.";
}

// post.failed / post.partially_published -> one push
function failureNote(ev: any): Note | null {
  const post = pick(ev, "data.post") ?? {};
  const profiles: any[] = Array.isArray(post.social_profiles) ? post.social_profiles : [];
  const bad = profiles.filter((p) => !/^(published|success|succeeded|sent|scheduled|pending|queued)$/i.test(String(p?.status ?? "")));
  const list = (bad.length ? bad : profiles).map((p) => ({
    platform: nice(pick(p, "platform", "provider", "network")),
    reason: clip((() => { const v = pick(p, "error.message", "error", "error_message", "failure_reason", "reason", "message", "last_error", "status_message", "details");
      return typeof v === "object" ? JSON.stringify(v) : v; })(), 140),
  }));
  const platforms = [...new Set(list.map((x) => x.platform))];
  const first = list.find((x) => x.reason) ?? list[0];
  const what = clip(post.content, 50);
  const partial = ev.type === "post.partially_published";
  const title = platforms.length
    ? `${platforms.join(", ")} post failed${partial ? " (others went out)" : ""}`
    : `A RobinReach post failed${partial ? " on some profiles" : ""}`;
  const lines: string[] = [];
  if (what) lines.push(`"${what}${String(post.content ?? "").length > 50 ? "…" : ""}"`);
  for (const x of list.slice(0, 3)) if (x.reason) lines.push(`${x.platform}: ${x.reason}`);
  const anyAuth = list.filter((x) => looksLikeAuth(x.reason)).map((x) => x.platform);
  lines.push(anyAuth.length ? `Fix: reconnect ${[...new Set(anyAuth)].join(" and ")} in RobinReach, then retry the post.`
    : fixFor(first?.platform ?? "", first?.reason ?? ""));
  return { title: clip(title, 80), body: lines.join("\n").slice(0, 300), url: RR_HOME, tag: `rr-post-${post.id ?? ev.id}` };
}

// ---------- RobinReach MCP (for the hourly profile check) ----------
const RR_MCP = "https://robinreach.com/mcp/v1/messages";
let rrSession: string | null = null; let rpcId = 1;
async function rrPost(body: unknown) {
  const r = await fetch(RR_MCP, { method: "POST", headers: {
    Authorization: `Bearer ${Deno.env.get("ROBINREACH_API_KEY") ?? ""}`, "Content-Type": "application/json",
    Accept: "application/json, text/event-stream", ...(rrSession ? { "Mcp-Session-Id": rrSession } : {}) }, body: JSON.stringify(body) });
  const session = r.headers.get("mcp-session-id"); const raw = await r.text();
  if (!r.ok && r.status !== 202) throw new Error(`RobinReach ${r.status}: ${raw.slice(0, 120)}`);
  let json: any = null;
  if (raw.trim().startsWith("{")) json = JSON.parse(raw);
  else for (const line of raw.split("\n")) { if (!line.startsWith("data:")) continue; try { const j = JSON.parse(line.slice(5)); if (j.result || j.error) json = j; } catch (_) { /* skip */ } }
  return { json, session };
}
async function rrTool(name: string, args: Record<string, unknown>) {
  rrSession = null;
  const { session } = await rrPost({ jsonrpc: "2.0", id: rpcId++, method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "rr-alerts", version: "1.0" } } });
  rrSession = session;
  await rrPost({ jsonrpc: "2.0", method: "notifications/initialized" });
  const { json } = await rrPost({ jsonrpc: "2.0", id: rpcId++, method: "tools/call", params: { name, arguments: args } });
  if (json?.error) throw new Error(`RobinReach: ${clip(json.error.message, 150)}`);
  const res = json?.result;
  if (res?.isError) throw new Error(`RobinReach: ${clip(res.content?.[0]?.text, 150)}`);
  if (res?.structuredContent) return res.structuredContent;
  const text = res?.content?.find((c: any) => c.type === "text")?.text ?? "";
  try { return JSON.parse(text); } catch (_) { return { text }; }
}


// ---------- RobinReach REST (webhook endpoint setup; the signing secret stays in the database) ----------
const RR_REST = "https://robinreach.com/api/v1";
const SELF_URL = "https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/rr-alerts";
const EVENTS = ["post.failed", "post.partially_published"];
let cachedSecret: string | null = null;
async function webhookSecret(): Promise<string> {
  const env = Deno.env.get("RR_WEBHOOK_SECRET") ?? "";
  if (env) return env;
  if (cachedSecret) return cachedSecret;
  const { data } = await db.from("rr_webhook_config").select("signing_secret").eq("id", 1).maybeSingle();
  cachedSecret = data?.signing_secret ?? "";
  return cachedSecret;
}
function redact(v: any): any {
  if (Array.isArray(v)) return v.map(redact);
  if (v && typeof v === "object") {
    const o: any = {};
    for (const [k, x] of Object.entries(v)) o[k] = /secret|signing|token|api_?key|password/i.test(k) ? "[redacted]" : redact(x);
    return o;
  }
  return v;
}
function findSecret(v: any): string | null {
  if (Array.isArray(v)) { for (const x of v) { const f = findSecret(x); if (f) return f; } return null; }
  if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) if (/secret/i.test(k) && typeof x === "string" && x.length >= 16) return x;
    for (const x of Object.values(v)) { const f = findSecret(x); if (f) return f; }
  }
  return null;
}
async function rrRest(method: string, path: string, body?: unknown) {
  const r = await fetch(RR_REST + path, { method, headers: {
    Authorization: `Bearer ${Deno.env.get("ROBINREACH_API_KEY") ?? ""}`, "Content-Type": "application/json", Accept: "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}) });
  const raw = await r.text();
  let j: any = null; try { j = JSON.parse(raw); } catch (_) { j = { text: raw.slice(0, 300) }; }
  return { status: r.status, body: j };
}
const endpointList = (b: any): any[] => Array.isArray(b) ? b : (b?.webhook_endpoints ?? b?.data ?? b?.endpoints ?? b?.items ?? []);
async function brandId(): Promise<string> {
  const brands: any[] = (await rrTool("account_brands", {}))?.brands ?? [];
  brands.sort((a, b) => (b.social_profiles_count ?? 0) - (a.social_profiles_count ?? 0));
  return brands[0]?.id ? String(brands[0].id) : "";
}
async function register() {
  const bid = await brandId();
  const q = bid ? `?brand_id=${encodeURIComponent(bid)}` : "";
  const steps: any[] = [];
  const list = await rrRest("GET", "/webhook_endpoints" + q);
  steps.push({ step: "list", status: list.status, body: redact(list.body) });
  let ep = endpointList(list.body).find((e: any) => String(e?.url ?? "") === SELF_URL);
  if (!ep) {
    const shapes = [
      { url: SELF_URL, events: EVENTS, description: "everydrop phone alerts", ...(bid ? { brand_id: bid } : {}) },
      { webhook_endpoint: { url: SELF_URL, events: EVENTS, description: "everydrop phone alerts" }, ...(bid ? { brand_id: bid } : {}) },
    ];
    for (const body of shapes) {
      const c = await rrRest("POST", "/webhook_endpoints" + q, body);
      steps.push({ step: "create", status: c.status, body: redact(c.body) });
      if (c.status >= 200 && c.status < 300) {
        const sec = findSecret(c.body);
        ep = c.body?.webhook_endpoint ?? c.body?.data ?? c.body;
        if (sec) {
          await db.from("rr_webhook_config").upsert({ id: 1, endpoint_id: String(ep?.id ?? ""), signing_secret: sec, updated_at: new Date().toISOString() });
          cachedSecret = sec;
          steps.push({ step: "secret", stored: true });
        } else steps.push({ step: "secret", stored: false });
        break;
      }
    }
  } else {
    await db.from("rr_webhook_config").upsert({ id: 1, endpoint_id: String(ep.id ?? ""), updated_at: new Date().toISOString() });
    steps.push({ step: "exists", id: ep.id });
  }
  return { brand: bid ? "found" : "none", endpoint_id: ep?.id ?? null, have_secret: Boolean(await webhookSecret()), steps };
}
async function rotateSecret() {
  const { data } = await db.from("rr_webhook_config").select("endpoint_id").eq("id", 1).maybeSingle();
  if (!data?.endpoint_id) return { error: "no endpoint" };
  const bid = await brandId(); const q = bid ? `?brand_id=${encodeURIComponent(bid)}` : "";
  const r = await rrRest("POST", `/webhook_endpoints/${data.endpoint_id}/rotate_secret` + q);
  const sec = r.status < 300 ? findSecret(r.body) : null;
  if (sec) { await db.from("rr_webhook_config").update({ signing_secret: sec, updated_at: new Date().toISOString() }).eq("id", 1); cachedSecret = sec; }
  return { status: r.status, stored: Boolean(sec), body: redact(r.body) };
}
async function rrTest() {
  const { data } = await db.from("rr_webhook_config").select("endpoint_id").eq("id", 1).maybeSingle();
  if (!data?.endpoint_id) return { error: "no endpoint" };
  const bid = await brandId(); const q = bid ? `?brand_id=${encodeURIComponent(bid)}` : "";
  const r = await rrRest("POST", `/webhook_endpoints/${data.endpoint_id}/test` + q, { event: "post.failed", type: "post.failed" });
  return { status: r.status, body: redact(r.body) };
}
async function deliveries() {
  const { data } = await db.from("rr_webhook_config").select("endpoint_id").eq("id", 1).maybeSingle();
  if (!data?.endpoint_id) return { error: "no endpoint" };
  const bid = await brandId(); const q = bid ? `?brand_id=${encodeURIComponent(bid)}` : "";
  const r = await rrRest("GET", `/webhook_endpoints/${data.endpoint_id}/deliveries` + q);
  return { status: r.status, body: redact(r.body) };
}

async function checkProfiles() {
  const brands: any[] = (await rrTool("account_brands", {}))?.brands ?? [];
  const ids = brands.length ? brands.map((b) => String(b.id)) : [""];
  const out = { profiles: 0, needs_reconnect: [] as string[], pushed: 0 };
  for (const bid of ids) {
    const r = await rrTool("account_profiles", bid ? { brand_id: bid } : {});
    for (const p of (r?.social_profiles ?? []) as any[]) {
      out.profiles++;
      const need = p.needs_reconnect === true;
      const { data: prev } = await db.from("rr_profile_state").select("needs_reconnect").eq("profile_id", p.id).maybeSingle();
      if (need) out.needs_reconnect.push(nice(p.platform));
      let alerted_at: string | undefined;
      if (need && !prev?.needs_reconnect) {
        await pushAll({ title: `${nice(p.platform)} disconnected from RobinReach`,
          body: `${clip(p.name, 40) || "Your account"} needs a reconnect. Posts to it will fail until you do.\nFix: RobinReach, Social profiles, Reconnect ${nice(p.platform)}.`,
          url: RR_HOME, tag: `rr-profile-${p.id}` });
        out.pushed++; alerted_at = new Date().toISOString();
      }
      await db.from("rr_profile_state").upsert({ profile_id: p.id, platform: p.platform, name: clip(p.name, 60), needs_reconnect: need,
        checked_at: new Date().toISOString(), ...(alerted_at ? { alerted_at } : {}) });
    }
    if (bid) {
      try { Object.assign(out, await checkTokens(bid)); }
      catch (e) { (out as any).token_check_error = clip((e as Error).message ?? e, 150); }
    }
  }
  return out;
}

// Dead tokens: RobinReach's needs_reconnect can stay false while posts fail with "token is invalid".
// So read recent failed posts; a profile whose latest auth-style failure is newer than its latest
// confirmed success gets one push, and stays flagged (no repeat) until a newer post publishes on it.
const LOOKBACK_MS = 48 * 3600 * 1000;
const tms = (v: unknown) => { const t = Date.parse(String(v ?? "")); return Number.isFinite(t) ? t : 0; };
const postsOf = (r: any): any[] => Array.isArray(r) ? r : (r?.posts ?? r?.data ?? []);
async function checkTokens(bid: string) {
  const now = Date.now();
  const fails = new Map<number, { at: number; post: number; reason: string; platform: string; name: string }>();
  const failed = postsOf(await rrTool("posts_list", { brand_id: bid, status: "failed" }));
  for (const post of failed) {
    if (now - tms(post.publish_time) > LOOKBACK_MS) continue;
    const st = await rrTool("posts_get_status", { brand_id: bid, post_id: post.id });
    for (const x of (st?.per_platform ?? []) as any[]) {
      const reason = String(pick(x, "failure_reason", "error.message", "error") ?? "");
      if (x.status !== "failed" || !looksLikeAuth(reason)) continue;
      const pid = Number(x.profile_id); const at = tms(st.publish_time ?? post.publish_time);
      if (!pid) continue;
      if (!fails.has(pid) || fails.get(pid)!.at < at)
        fails.set(pid, { at, post: Number(post.id), reason: clip(reason, 140), platform: String(x.platform ?? ""), name: clip(x.profile_name, 40) });
    }
  }
  const { data: rows } = await db.from("rr_profile_state").select("profile_id, token_issue, token_issue_at, token_ok_at, token_issue_post");
  const state = new Map<number, any>((rows ?? []).map((r: any) => [Number(r.profile_id), r]));
  const watch = new Set<number>([...fails.keys(), ...(rows ?? []).filter((r: any) => r.token_issue).map((r: any) => Number(r.profile_id))]);
  // Latest confirmed success per watched profile, from the newest published posts.
  const okAt = new Map<number, number>();
  if (watch.size) {
    const pub = postsOf(await rrTool("posts_list", { brand_id: bid, status: "published" }));
    for (const post of pub.slice(0, 10)) {
      const ids = ((post.social_profiles ?? []) as any[]).map((sp) => Number(sp.id)).filter((id) => watch.has(id));
      if (!ids.length) continue;
      const at = tms(post.publish_time);
      const issueAt = Math.max(...ids.map((id) => fails.get(id)?.at ?? tms(state.get(id)?.token_issue_at)));
      const retried = ids.some((id) => Number(state.get(id)?.token_issue_post) === Number(post.id) || fails.get(id)?.post === Number(post.id));
      if (at <= issueAt && !retried) continue;
      const st = await rrTool("posts_get_status", { brand_id: bid, post_id: post.id });
      for (const x of (st?.per_platform ?? []) as any[]) {
        const pid = Number(x.profile_id);
        if (watch.has(pid) && x.status === "published") okAt.set(pid, Math.max(okAt.get(pid) ?? 0, at + 1));
      }
    }
  }
  const res = { token_issues: [] as string[], token_pushed: 0, token_cleared: [] as string[] };
  for (const pid of watch) {
    const f = fails.get(pid); const prev = state.get(pid);
    const ok = Math.max(okAt.get(pid) ?? 0, tms(prev?.token_ok_at));
    const failAt = f?.at ?? tms(prev?.token_issue_at);
    const issue = failAt > ok;
    const iso = (t: number) => t ? new Date(t).toISOString() : null;
    if (issue) {
      const plat = nice(f?.platform ?? "");
      res.token_issues.push(plat);
      if (!prev?.token_issue && f) {
        await pushAll({ title: `${plat} needs reconnecting in RobinReach`,
          body: `Posts to ${f.name || "this account"} are failing: ${f.reason}\nFix: RobinReach, Settings, Social Profiles, Reconnect ${plat}. Then retry the failed post.`,
          url: RR_HOME, tag: `rr-token-${pid}` });
        res.token_pushed++;
      }
      await db.from("rr_profile_state").upsert({ profile_id: pid, ...(f ? { platform: f.platform } : {}), token_issue: true,
        token_issue_reason: f?.reason ?? prev?.token_issue_reason, token_issue_post: f?.post ?? prev?.token_issue_post,
        token_issue_at: iso(failAt), token_ok_at: iso(ok), checked_at: new Date().toISOString(),
        ...(!prev?.token_issue && f ? { token_alerted_at: new Date().toISOString() } : {}) });
    } else if (prev?.token_issue) {
      res.token_cleared.push(String(pid));
      await db.from("rr_profile_state").update({ token_issue: false, token_ok_at: iso(ok), checked_at: new Date().toISOString() }).eq("profile_id", pid);
    } else if (ok) {
      await db.from("rr_profile_state").update({ token_ok_at: iso(ok) }).eq("profile_id", pid);
    }
  }
  return res;
}

Deno.serve(async (req) => {
  const json = (b: unknown, status = 200) => Response.json(b, { status });
  if (req.method !== "POST") return json({ ok: true, service: "rr-alerts" });
  const action = new URL(req.url).searchParams.get("action") ?? "";
  try {
    if (action) {
      const { data } = await db.from("notif_config").select("token").eq("id", 1).maybeSingle();
      const got = (req.headers.get("x-everydrop-token") ?? "").trim();
      if (!data?.token || !sameString(got, data.token)) return json({ ok: false, error: "unauthorized" }, 401);
      if (action === "check") return json({ ok: true, ...(await checkProfiles()) });
      if (action === "register") return json({ ok: true, ...(await register()) });
      if (action === "rotate") return json({ ok: true, ...(await rotateSecret()) });
      if (action === "rrtest") return json({ ok: true, ...(await rrTest()) });
      if (action === "deliveries") return json({ ok: true, ...(await deliveries()) });
      if (action === "notify") {
        // Generic phone push for other everydrop alerts (e.g. new crew signups). Body: {title, body, url?, tag?}
        const b = await req.json().catch(() => ({}));
        if (!b?.title) return json({ ok: false, error: "title required" }, 400);
        return json({ ok: true, ...(await pushAll({ title: clip(b.title, 80), body: clip(b.body ?? "", 300),
          url: typeof b.url === "string" && b.url.startsWith("/") ? b.url : "/app/", tag: clip(b.tag ?? "everydrop", 60) })) });
      }
      if (action === "test") return json({ ok: true, ...(await pushAll({ title: "Instagram post failed (test)",
        body: "This is a test of your RobinReach alerts.\nInstagram: Your Instagram token is invalid.\nFix: reconnect Instagram in RobinReach, then retry the post.",
        url: RR_HOME, tag: "rr-test" })) });
      return json({ ok: false, error: "unknown action" }, 404);
    }

    // RobinReach webhook: verify against the raw body before parsing.
    const secret = await webhookSecret();
    if (!secret) return json({ ok: false, error: "not configured" }, 503);
    const raw = await req.text();
    const bad = await verify(req.headers.get("x-robinreach-signature") ?? "", raw, secret);
    if (bad) return json({ ok: false, error: bad }, 401);
    const ev = JSON.parse(raw);
    const id = String(ev?.id ?? "");
    const type = String(ev?.type ?? "");
    if (id) {
      const { error } = await db.from("rr_alert_events").insert({ event_id: id, event_type: type,
        payload: { ...ev, data: { ...ev.data, post: ev.data?.post ? { ...ev.data.post, content: clip(ev.data.post.content, 120) } : undefined } } });
      if (error && /duplicate/i.test(error.message)) return json({ ok: true, duplicate: true });
    }
    let note: Note | null = null;
    if (type === "post.failed" || type === "post.partially_published") note = failureNote(ev);
    else if (/test|ping/i.test(type) || ev?.test === true || ev?.livemode === false)
      note = { title: "RobinReach alerts are connected", body: `Test event received (${clip(type, 40) || "test"}). You'll get a push here when a post fails.`, url: "/app/", tag: "rr-test" };
    if (!note) return json({ ok: true, ignored: type });
    const r = await pushAll(note);
    if (id) await db.from("rr_alert_events").update({ pushed: r.sent > 0, summary: note.title }).eq("event_id", id);
    return json({ ok: true, ...r });
  } catch (e) {
    return json({ ok: false, error: clip((e as Error).message ?? e, 200) }, 500);
  }
});
