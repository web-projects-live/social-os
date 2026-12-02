// everydrop phone app API (the PWA lives at everydroplive.com/app/).
//
//   GET  ?action=digest            header x-everydrop-token  -> latest digests (newest first)
//   POST ?action=subscribe         header x-everydrop-token  body: a PushSubscription JSON
//   POST ?action=unsubscribe       header x-everydrop-token  body: {endpoint}
//   POST ?action=test              header x-everydrop-token  -> sends a test push now
//   POST ?action=daily             no token (GitHub Actions)  -> morning push, at most once per 18h
//
// The token is the same private key the phone alert inbox uses (notif_config id 1).
// Digest text never leaves Supabase except to a caller holding that key.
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
    "Access-Control-Allow-Headers": "x-everydrop-token, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

async function expectedToken(): Promise<string | null> {
  const { data } = await db.from("notif_config").select("token").eq("id", 1).maybeSingle();
  return data?.token ?? null;
}
function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

let vapidReady = false;
async function setupVapid() {
  if (vapidReady) return;
  const { data, error } = await db.from("app_push_config").select("vapid_public, vapid_private, subject").eq("id", 1).single();
  if (error || !data) throw new Error("push keys missing");
  webpush.setVapidDetails(data.subject, data.vapid_public, data.vapid_private);
  vapidReady = true;
}

type Note = { title: string; body: string; url: string; tag: string };

async function pushAll(note: Note) {
  await setupVapid();
  const { data: subs } = await db.from("app_push_subs").select("id, endpoint, p256dh, auth");
  let sent = 0, gone = 0, failed = 0;
  for (const s of subs ?? []) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(note),
        { TTL: 6 * 3600, urgency: "normal" },
      );
      sent++;
      await db.from("app_push_subs").update({ last_ok_at: new Date().toISOString(), last_error: null }).eq("id", s.id);
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode ?? 0;
      if (code === 404 || code === 410) { gone++; await db.from("app_push_subs").delete().eq("id", s.id); }
      else { failed++; await db.from("app_push_subs").update({ last_error: `${code} ${String((e as Error).message).slice(0, 150)}` }).eq("id", s.id); }
    }
  }
  return { subs: subs?.length ?? 0, sent, gone, failed };
}

// "everydrop drops, Wednesday, Dec 2: 79 new or changed since ..." -> "79 new or changed"
function summary(d: { item_count: number | null; alerts_count: number | null; digest_text: string | null; people_text: string | null }) {
  const parts: string[] = [];
  const n = d.item_count ?? 0;
  parts.push(n ? `${n} new or changed drops` : "No new drops");
  const afters = d.digest_text?.match(/^Afters \((\d+)\)/m)?.[1];
  if (afters) parts.push(`${afters} afters`);
  if (d.alerts_count) parts.push(`${d.alerts_count} phone alerts`);
  if (d.people_text) parts.push("people to say hey to");
  return parts.join(" · ");
}

Deno.serve(async (req) => {
  const h = cors(req);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: h });
  const action = new URL(req.url).searchParams.get("action") ?? "";

  try {
    if (action === "daily" && req.method === "POST") {
      const { data: cfg } = await db.from("app_push_config").select("last_daily_at").eq("id", 1).single();
      if (cfg?.last_daily_at && Date.now() - Date.parse(cfg.last_daily_at) < 18 * 3600_000) {
        return json({ ok: true, skipped: "already sent today" });
      }
      const { data: d } = await db.from("drop_digests")
        .select("id, created_at, item_count, alerts_count, digest_text, people_text")
        .order("id", { ascending: false }).limit(1).maybeSingle();
      const fresh = d && Date.now() - Date.parse(d.created_at) < 20 * 3600_000;
      const note: Note = {
        title: fresh ? "Your everydrop digest is ready" : "everydrop: no new digest today",
        body: fresh ? summary(d!) : "Tap to see the latest one.",
        url: "/app/",
        tag: "daily-digest",
      };
      const r = await pushAll(note);
      await db.from("app_push_config").update({ last_daily_at: new Date().toISOString(), last_daily_digest_id: d?.id ?? null }).eq("id", 1);
      return json({ ok: true, fresh: Boolean(fresh), ...r });
    }

    const want = await expectedToken();
    const got = req.headers.get("x-everydrop-token") ?? "";
    if (!want || !sameString(got.trim(), want)) return json({ ok: false, error: "unauthorized" }, 401);

    if (action === "digest" && req.method === "GET") {
      const { data, error } = await db.from("drop_digests")
        .select("id, created_at, since, item_count, alerts_count, digest_text, chats_text, people_text, broadcast_text")
        .order("id", { ascending: false }).limit(7);
      if (error) throw new Error(error.message);
      const { count } = await db.from("app_push_subs").select("id", { count: "exact", head: true });
      return json({ ok: true, digests: data ?? [], push_devices: count ?? 0 });
    }

    if (action === "subscribe" && req.method === "POST") {
      const s = await req.json();
      const endpoint = String(s?.endpoint ?? "");
      if (!endpoint.startsWith("https://") || !s?.keys?.p256dh || !s?.keys?.auth) return json({ ok: false, error: "bad subscription" }, 400);
      const { error } = await db.from("app_push_subs").upsert({
        endpoint, p256dh: String(s.keys.p256dh), auth: String(s.keys.auth),
        user_agent: (req.headers.get("user-agent") ?? "").slice(0, 200),
      }, { onConflict: "endpoint" });
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }

    if (action === "unsubscribe" && req.method === "POST") {
      const { endpoint } = await req.json();
      await db.from("app_push_subs").delete().eq("endpoint", String(endpoint ?? ""));
      return json({ ok: true });
    }

    if (action === "test" && req.method === "POST") {
      const r = await pushAll({ title: "everydrop test", body: "Alerts work. Tap to open your digest.", url: "/app/", tag: "test" });
      return json({ ok: true, ...r });
    }

    return json({ ok: false, error: "unknown action" }, 404);
  } catch (e) {
    return json({ ok: false, error: String((e as Error).message ?? e).slice(0, 200) }, 500);
  }
});
