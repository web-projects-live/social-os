// Radiate chats inside the everydrop app (everydroplive.com/app, Radiate tab).
//
//   GET  ?action=chats         token -> Radiate group chats from the last 48 hours (what MacroDroid caught)
//   POST ?action=draft         token, {chat} -> an AI reply draft in John's voice (same brain as DM drafts)
//   POST ?action=send          token, {chat, message} -> hands the reply to MacroDroid on John's phone
//   POST ?action=webhook_save  token, {url} -> John's MacroDroid webhook URL (trigger.macrodroid.com), or "" to clear
//
// Message text lives only in chat_buffer, which keeps 48 hours. Sending never happens on its own:
// only John's tap calls ?action=send, and MacroDroid then replies to the Radiate notification.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { draftFor } from "../everydrop-app/brain.ts";
import type { Thread } from "../everydrop-app/dms.ts";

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

Deno.serve(async (req) => {
  const o = req.headers.get("origin") ?? "";
  const h = {
    "Access-Control-Allow-Origin": ORIGINS.has(o) ? o : "https://everydroplive.com",
    "Access-Control-Allow-Headers": "x-everydrop-token, content-type",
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
      return json({ ok: true, chats, webhook: Boolean(rc?.webhook_url) });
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

    return json({ ok: false, error: "unknown action" }, 400);
  } catch (e) {
    return json({ ok: false, error: (e as Error).message }, 500);
  }
});
