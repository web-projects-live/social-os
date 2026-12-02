// everydrop phone app API (the PWA lives at everydroplive.com/app/).
//
//   GET  ?action=digest            header x-everydrop-token  -> latest digests (newest first)
//   POST ?action=subscribe         header x-everydrop-token  body: a PushSubscription JSON
//   POST ?action=unsubscribe       header x-everydrop-token  body: {endpoint}
//   POST ?action=test              header x-everydrop-token  -> sends a test push now
//   POST ?action=daily             no token (GitHub Actions)  -> morning push, at most once per 18h
//   GET  ?action=dms               token -> Instagram/Facebook conversations via RobinReach, with saved drafts
//   POST ?action=draft             token, {thread_id} -> new AI draft (Gemini, or a template without a key)
//   POST ?action=send              token, {thread_id, message} -> sends that reply through RobinReach
//
// The token is the same private key the phone alert inbox uses (notif_config id 1).
// Digest text never leaves Supabase except to a caller holding that key.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import webpush from "npm:web-push@3.6.7";
import { draftFor, geminiKey, hashText, normThreads, rrKey, rrBrandArgs, rrTool, type Thread } from "./dms.ts";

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

async function lastInHash(t: Thread) {
  const m = [...t.messages].reverse().find((x) => !x.mine);
  return m ? await hashText(m.text + "|" + (m.at ?? "")) : null;
}
async function findThread(id: string): Promise<Thread> {
  const t = normThreads(await rrTool("comments_list", { kind: "message", ...(await rrBrandArgs()) })).find((x) => x.id === id);
  if (!t) throw new Error("conversation not found");
  return t;
}
async function withDrafts(threads: Thread[]) {
  if (!threads.length) return [];
  const { data } = await db.from("dm_drafts").select("thread_id, draft, draft_model, for_message, sent_text, sent_at, send_error").in("thread_id", threads.map((t) => t.id));
  const by = new Map((data ?? []).map((d) => [d.thread_id, d]));
  const out = [];
  for (const t of threads) {
    const d = by.get(t.id);
    const h = await lastInHash(t);
    out.push({ ...t, draft: d && d.draft && d.for_message === h ? d.draft : null, draft_model: d?.draft_model ?? null,
      sent_at: d?.sent_at ?? null, send_error: d?.send_error ?? null });
  }
  return out.sort((a, b) => Number(b.needs_reply) - Number(a.needs_reply) || Date.parse(b.last_at ?? "0") - Date.parse(a.last_at ?? "0"));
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


    if (action === "dms" && req.method === "GET") {
      const setup = { robinreach: Boolean(rrKey()), gemini: Boolean(geminiKey()) };
      if (!setup.robinreach) return json({ ok: true, setup, threads: [] });
      const raw = await rrTool("comments_list", { kind: "message", ...(await rrBrandArgs()) });
      if (new URL(req.url).searchParams.get("raw") === "1") return json({ ok: true, raw: JSON.stringify(raw).slice(0, 3000) });
      const threads = await withDrafts(normThreads(raw));
      return json({ ok: true, setup, threads });
    }

    if (action === "diag" && req.method === "GET") {
      const brand = await rrBrandArgs().catch((e) => String(e));
      const all = await rrTool("comments_list", { ...(await rrBrandArgs()) }).then((r: any) => ({ summary: r?.inbox_summary, by_platform: r?.by_platform, total: r?.total_count })).catch((e) => String(e));
      const sample = { id: "diag", platform: "instagram", name: "Test Person", messages: [{ from: "Test Person", text: "yo is there an everydrop event coming up in orlando?", at: null, mine: false }], last_at: null, needs_reply: true, window_ends: null };
      const draft = await draftFor(sample as any).catch((e) => ({ draft: "", model: String(e) }));
      return json({ ok: true, brand, all, draft });
    }

    if (action === "draft" && req.method === "POST") {
      const { thread_id } = await req.json();
      const t = await findThread(String(thread_id ?? ""));
      const { draft, model } = await draftFor(t);
      await db.from("dm_drafts").upsert({ thread_id: t.id, draft, draft_model: model, for_message: await lastInHash(t), drafted_at: new Date().toISOString() });
      return json({ ok: true, draft, model });
    }

    if (action === "send" && req.method === "POST") {
      const { thread_id, message } = await req.json();
      const text = String(message ?? "").trim();
      if (!thread_id || !text) return json({ ok: false, error: "missing thread or message" }, 400);
      if (text.length > 1000) return json({ ok: false, error: "message too long" }, 400);
      try {
        await rrTool("comments_reply", { thread_id: String(thread_id), message: text });
      } catch (e) {
        await db.from("dm_drafts").upsert({ thread_id: String(thread_id), send_error: String((e as Error).message).slice(0, 200) });
        throw e;
      }
      await db.from("dm_drafts").upsert({ thread_id: String(thread_id), sent_text: text, sent_at: new Date().toISOString(), send_error: null, draft: null });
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
