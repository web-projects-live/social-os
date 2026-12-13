// Radiate chats inside the everydrop app (everydroplive.com/app, Radiate tab).
//
//   GET  ?action=chats         token -> Radiate group chats from the last 48 hours (what MacroDroid caught)
//   POST ?action=draft         token, {chat} -> an AI reply draft in John's voice (same brain as DM drafts)
//   POST ?action=send          token, {chat, message} -> hands the reply to MacroDroid on John's phone
//   POST ?action=webhook_save  token, {url} -> John's MacroDroid webhook URL (trigger.macrodroid.com), or "" to clear
//   POST ?action=dm_draft      token, {id} -> an AI opener for a Radiate DM (the notification has no message text)
//   POST ?action=who_set       token, {id, status: "done" | "skipped", text?} -> clears a Who to @ row (text = what John copied)
//   POST ?action=post_set      token, {id, status: "used" | "skipped"} -> one post for a chat; "used" clears everyone in it
//   POST ?action=morning       token (pg_cron, 7:30 AM ET) -> one push naming who messaged since the last one
//
// Radiate DMs (radiate_dms) are filled by notif-ingest from "<name> sent you a new message" notifications.
// John asked for no replied/dismissed marking: each DM is in the 7 AM digest and the morning push once,
// then marked alerted and deleted two days later.
// "Who to @" (chat_who, migration 049) rides along with ?action=chats: people notif-ingest flagged in
// the last 14 days, with a likely @handle, a short snippet, why and an opener John can paste himself.
// Message text lives only in chat_buffer, which keeps 48 hours. Sending never happens on its own:
// only John's tap calls ?action=send, and MacroDroid then replies to the Radiate notification.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import webpush from "npm:web-push@3.6.7";
import { draftFor } from "../everydrop-app/brain.ts";
import type { Thread } from "../everydrop-app/dms.ts";
import { fillWhoAI } from "./who_ai.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const ORIGINS = new Set(["https://everydroplive.com", "https://www.everydroplive.com"]);
const KEEP_MS = 48 * 3600_000;
const clip = (s: unknown, n: number) => String(s ?? "").trim().slice(0, n);

function sameString(a: string, b: string) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

function webhookOk(u: string) {
  try {
    const x = new URL(u);
    return x.protocol === "https:" && x.hostname === "trigger.macrodroid.com" && !x.search && !x.hash && x.pathname.split("/").filter(Boolean).length === 2;
  } catch (_) { return false; }
}

async function threadFor(chat: string): Promise<Thread | null> {
  const since = new Date(Date.now() - KEEP_MS).toISOString();
  const { data } = await db.from("chat_buffer").select("sender, body, received_at, mine")
    .eq("app", "Radiate").eq("chat_name", chat).gte("received_at", since).order("received_at", { ascending: true }).limit(60);
  if (!data?.length) return null;
  const messages = data.map((m) => ({ from: m.mine ? "John" : m.sender, text: m.body, at: m.received_at, mine: m.mine }));
  const last = messages[messages.length - 1];
  return { id: `radiate:${chat}`, platform: "radiate", name: `${chat} (Radiate group chat)`, messages, last_at: last.at, needs_reply: !last.mine, window_ends: null };
}

async function pushAll(note: { title: string; body: string; url: string; tag: string }) {
  const { data: k } = await db.from("app_push_config").select("vapid_public, vapid_private, subject").eq("id", 1).single();
  if (!k) throw new Error("push keys missing");
  webpush.setVapidDetails(k.subject, k.vapid_public, k.vapid_private);
  const { data: subs } = await db.from("app_push_subs").select("id, endpoint, p256dh, auth");
  let sent = 0;
  for (const s of subs ?? []) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(note), { TTL: 6 * 3600, urgency: "normal" });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode ?? 0;
      if (code === 404 || code === 410) await db.from("app_push_subs").delete().eq("id", s.id);
    }
  }
  return { subs: subs?.length ?? 0, sent };
}

const WHO_ORDER = ["solo", "new", "going", "hosting", "afters", "buying", "selling"];
async function listWho() {
  await db.from("chat_who").delete().lt("created_at", new Date(Date.now() - 14 * 86400_000).toISOString());
  // Gemini openers for anyone new (one call per chat, a few chats per open); failures keep the template.
  // Wait up to 8 seconds; anything slower finishes in the background and shows on the next open.
  const fill = fillWhoAI(db, 3).catch(() => null);
  (globalThis as any).EdgeRuntime?.waitUntil?.(fill);
  await Promise.race([fill, new Promise((r) => setTimeout(r, 8_000))]);
  const [{ data }, { data: posts }] = await Promise.all([
    db.from("chat_who").select("id, created_at, chat_name, sender, handle, handle_from, kind, why, snippet, opener, ai_opener")
      .eq("status", "new").order("created_at", { ascending: false }).limit(80),
    db.from("chat_who_post").select("id, created_at, chat_name, text, who_ids").eq("status", "new")
      .gte("created_at", new Date(Date.now() - 14 * 86400_000).toISOString()).order("created_at", { ascending: false }),
  ]);
  const open = new Set((data ?? []).map((w) => w.id));
  const people = (data ?? []).map((w) => ({ ...w, opener: w.ai_opener || w.opener, ai: Boolean(w.ai_opener) }))
    .sort((a, b) => WHO_ORDER.indexOf(a.kind) - WHO_ORDER.indexOf(b.kind) || Date.parse(b.created_at) - Date.parse(a.created_at));
  // A chat post is shown while at least two of the people it covers are still open.
  const chatPosts = (posts ?? []).filter((p) => (p.who_ids ?? []).filter((id: number) => open.has(id)).length >= 2);
  return { people, posts: chatPosts };
}

async function listDms() {
  const since = new Date(Date.now() - KEEP_MS).toISOString();
  const { data } = await db.from("radiate_dms").select("id, sender, last_at, n").gte("last_at", since)
    .order("last_at", { ascending: false }).limit(60);
  return data ?? [];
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

  const { data: cfg } = await db.from("notif_config").select("token").eq("id", 1).maybeSingle();
  const tok = req.headers.get("x-everydrop-token") ?? "";
  if (!cfg?.token || !sameString(tok, cfg.token)) return json({ ok: false, error: "unauthorized" }, 401);

  const action = new URL(req.url).searchParams.get("action") ?? "";
  const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  try {
    // Keep the 48-hour promise every time the tab is used.
    await db.from("chat_buffer").delete().lt("received_at", new Date(Date.now() - KEEP_MS).toISOString());

    if (action === "chats") {
      const since = new Date(Date.now() - KEEP_MS).toISOString();
      const [{ data: rows }, { data: rc }] = await Promise.all([
        db.from("chat_buffer").select("chat_name, sender, body, received_at, mine").eq("app", "Radiate").gte("received_at", since)
          .order("received_at", { ascending: true }).limit(2000),
        db.from("radiate_config").select("webhook_url").eq("id", 1).maybeSingle(),
      ]);
      const by = new Map<string, any>();
      for (const m of rows ?? []) {
        const c = by.get(m.chat_name) ?? { chat: m.chat_name, messages: [] as any[] };
        c.messages.push({ from: m.mine ? "You" : m.sender, text: m.body, at: m.received_at, mine: m.mine });
        by.set(m.chat_name, c);
      }
      const chats = [...by.values()].map((c) => {
        const last = c.messages[c.messages.length - 1];
        return { ...c, messages: c.messages.slice(-60), n: c.messages.length, last_at: last.at, needs_reply: !last.mine };
      }).sort((a, b) => Date.parse(b.last_at) - Date.parse(a.last_at));
      return json({ ok: true, chats, dms: await listDms(), ...(await listWho().then((w) => ({ who: w.people, who_posts: w.posts }))), webhook: Boolean(rc?.webhook_url) });
    }

    if (action === "draft") {
      const t = await threadFor(clip(body.chat, 200));
      if (!t) return json({ ok: false, error: "No messages from that chat in the last 48 hours" }, 404);
      const r = await draftFor(db, t);
      if (r.model.startsWith("template")) return json({ ok: false, error: "The AI draft didn't work just now, try again in a minute" }, 502);
      return json({ ok: true, draft: r.draft, model: r.model, maybe: r.maybe });
    }

    if (action === "send") {
      const chat = clip(body.chat, 200), text = clip(body.message, 1000);
      if (!chat || !text) return json({ ok: false, error: "Missing chat or message" }, 400);
      const { data: rc } = await db.from("radiate_config").select("webhook_url").eq("id", 1).maybeSingle();
      if (!rc?.webhook_url || !webhookOk(rc.webhook_url)) return json({ ok: false, error: "Add your MacroDroid webhook link first" }, 400);
      const u = `${rc.webhook_url}?ed_chat=${encodeURIComponent(chat)}&ed_text=${encodeURIComponent(text)}`;
      const r = await fetch(u);
      if (!r.ok) return json({ ok: false, error: `MacroDroid didn't take it (${r.status})` }, 502);
      await db.from("chat_buffer").insert({ app: "Radiate", chat_name: chat, sender: "John", body: text, mine: true });
      return json({ ok: true });
    }

    if (action === "webhook_save") {
      const url = clip(body.url, 300).replace(/\/+$/, "");
      if (url && !webhookOk(url)) return json({ ok: false, error: "That doesn't look like a MacroDroid webhook link (https://trigger.macrodroid.com/...)" }, 400);
      await db.from("radiate_config").upsert({ id: 1, webhook_url: url || null, updated_at: new Date().toISOString() });
      return json({ ok: true, webhook: Boolean(url) });
    }

    if (action === "dm_draft") {
      const { data: d } = await db.from("radiate_dms").select("sender, last_at").eq("id", +body.id).maybeSingle();
      if (!d) return json({ ok: false, error: "Not found" }, 404);
      const t: Thread = {
        id: `radiate-dm:${d.sender.toLowerCase()}`, platform: "radiate", name: d.sender,
        messages: [{ from: d.sender, text: "(sent John a DM on Radiate; the message itself isn't shown, so write a short friendly opener that works whatever they said)", at: d.last_at, mine: false }],
        last_at: d.last_at, needs_reply: true, window_ends: null,
      };
      const r = await draftFor(db, t);
      if (r.model.startsWith("template")) return json({ ok: false, error: "The AI draft didn't work just now, try again in a minute" }, 502);
      return json({ ok: true, draft: r.draft, model: r.model });
    }

    if (action === "who_set") {
      const status = body.status === "skipped" ? "skipped" : "done";
      const upd: Record<string, unknown> = { status };
      // "Copied" keeps the words, so the next openers in that chat don't repeat them.
      if (status === "done" && body.text) upd.used_text = clip(body.text, 700);
      const { error } = await db.from("chat_who").update(upd).eq("id", +body.id);
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }

    if (action === "post_set") {
      const status = body.status === "skipped" ? "skipped" : "used";
      const { data: p, error } = await db.from("chat_who_post").update({ status }).eq("id", +body.id).select("who_ids").maybeSingle();
      if (error) throw new Error(error.message);
      // Posting it covers everyone in it.
      if (status === "used" && p?.who_ids?.length) await db.from("chat_who").update({ status: "done" }).in("id", p.who_ids).eq("status", "new");
      return json({ ok: true });
    }

    if (action === "morning") {
      await db.from("radiate_dms").delete().lt("alerted_at", new Date(Date.now() - KEEP_MS).toISOString());
      const { data: open } = await db.from("radiate_dms").select("id, sender").is("alerted_at", null).order("last_at", { ascending: false });
      if (!open?.length) return json({ ok: true, skipped: "no new DMs" });
      const names = open.slice(0, 3).map((d) => d.sender).join(", ") + (open.length > 3 ? ` and ${open.length - 3} more` : "");
      const r = await pushAll({
        title: open.length === 1 ? "1 person messaged you on Radiate" : `${open.length} people messaged you on Radiate`,
        body: `${names}.`, url: "/app/?tab=radiate", tag: "radiate-dms",
      });
      await db.from("radiate_dms").update({ alerted_at: new Date().toISOString() }).in("id", open.map((d) => d.id));
      return json({ ok: true, open: open.length, ...r });
    }

    return json({ ok: false, error: "unknown action" }, 400);
  } catch (e) {
    return json({ ok: false, error: (e as Error).message }, 500);
  }
});
