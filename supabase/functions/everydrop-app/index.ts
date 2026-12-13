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
//   POST ?action=tick              token (hourly cron) -> pre-drafts new DMs, refreshes the chat pulse,
//                                  pushes "maybe" follow-up reminders
//   GET  ?action=events            token -> John's own events (promo_events)
//   POST ?action=event_save        token, {id?, title, event_date, city, venue, ticket_url, promo_code, notes}
//   POST ?action=event_delete      token, {id}
//   POST ?action=followup_done     token, {id} -> a "maybe" reminder is handled
//   POST ?action=preview           token, {name, messages:[{mine,text}], promos?} -> a dry-run draft, nothing saved
//   GET  ?action=comments          token -> post comments via RobinReach, grouped by post, read live (read-only)
//   POST ?action=inbox_check       token (pg_cron, every 5 min) -> one push per post or DM conversation with
//                                  something new from someone else; stores only hashed ids (inbox_seen)
//
// The token is the same private key the phone alert inbox uses (notif_config id 1).
// Digest text never leaves Supabase except to a caller holding that key.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import webpush from "npm:web-push@3.6.7";
import { geminiKey, normThreads, rrKey, rrBrandArgs, rrTool, type Thread } from "./dms.ts";
import { activePromos, draftFor, ensurePulse, lastInHash, markSent, todayET } from "./brain.ts";
import { checkInbox, commentPosts, inboxRaw } from "./inbox.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const ORIGINS = new Set(["https://everydroplive.com", "https://www.everydroplive.com"]);
function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ORIGINS.has(o) ? o : "https://everydroplive.com",
    "Access-Control-Allow-Headers": "x-everydrop-token, content-type, apikey, authorization",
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

async function findThread(id: string): Promise<Thread> {
  const t = normThreads(await rrTool("comments_list", { kind: "message", ...(await rrBrandArgs()) })).find((x) => x.id === id);
  if (!t) throw new Error("conversation not found");
  return t;
}
async function withDrafts(threads: Thread[]) {
  if (!threads.length) return [];
  const ids = threads.map((t) => t.id);
  const [{ data }, { data: people }] = await Promise.all([
    db.from("dm_drafts").select("thread_id, draft, draft_model, for_message, sent_text, sent_at, send_error").in("thread_id", ids),
    db.from("dm_contacts").select("thread_id, summary, relationship").in("thread_id", ids),
  ]);
  const by = new Map((data ?? []).map((d) => [d.thread_id, d]));
  const who = new Map((people ?? []).map((p) => [p.thread_id, p]));
  const out = [];
  for (const t of threads) {
    const d = by.get(t.id);
    const h = await lastInHash(t);
    out.push({ ...t, draft: d && d.draft && d.for_message === h ? d.draft : null, draft_model: d?.draft_model ?? null,
      sent_at: d?.sent_at ?? null, send_error: d?.send_error ?? null,
      about: who.get(t.id)?.summary ?? null, relationship: who.get(t.id)?.relationship ?? null });
  }
  return out.sort((a, b) => Number(b.needs_reply) - Number(a.needs_reply) || Date.parse(b.last_at ?? "0") - Date.parse(a.last_at ?? "0"));
}

async function followups() {
  const { data } = await db.from("dm_maybes").select("id, thread_id, name, event_title, event_date, said, remind_at, status")
    .in("status", ["open", "reminded"]).or(`event_date.is.null,event_date.gte.${todayET()}`).order("remind_at").limit(20);
  return data ?? [];
}
const windowOpen = (t: Thread) => !t.window_ends || Date.parse(t.window_ends) > Date.now();

// Hourly: memory and drafts for new DMs, the chat pulse, and due "maybe" reminders.
async function tick() {
  const out = { pulse: false, drafted: 0, maybes: 0, reminded: 0, errors: [] as string[] };
  out.pulse = await ensurePulse(db).catch((e) => { out.errors.push("pulse: " + String(e.message ?? e)); return false; });
  if (!rrKey()) return out;
  const threads = normThreads(await rrTool("comments_list", { kind: "message", ...(await rrBrandArgs()) }));
  const { data: known } = await db.from("dm_contacts").select("thread_id, last_msg_hash").in("thread_id", threads.map((t) => t.id));
  const { data: drafts } = await db.from("dm_drafts").select("thread_id, for_message, draft").in("thread_id", threads.map((t) => t.id));
  const seen = new Map((known ?? []).map((k) => [k.thread_id, k.last_msg_hash]));
  const drafted = new Map((drafts ?? []).map((d) => [d.thread_id, d]));
  for (const t of threads) {
    if (out.drafted >= 4) break;
    const h = await lastInHash(t);
    if (!h || seen.get(t.id) === h) continue;
    try {
      const r = await draftFor(db, t);
      if (r.maybe) out.maybes++;
      const had = drafted.get(t.id);
      if (t.needs_reply && windowOpen(t) && !(had?.draft && had.for_message === h)) {
        await db.from("dm_drafts").upsert({ thread_id: t.id, draft: r.draft, draft_model: r.model, for_message: h, drafted_at: new Date().toISOString() });
      }
      out.drafted++;
    } catch (e) { out.errors.push(`draft: ${String((e as Error).message).slice(0, 80)}`); }
  }
  const { data: due } = await db.from("dm_maybes").select("id, thread_id, name, event_title, event_date")
    .eq("status", "open").lte("remind_at", new Date().toISOString()).limit(5);
  for (const m of due ?? []) {
    const t = threads.find((x) => x.id === m.thread_id);
    const when = m.event_date ? ` (${new Date(m.event_date + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })})` : "";
    let body = `They said maybe to ${m.event_title}${when}.`;
    if (t && windowOpen(t)) {
      try {
        const r = await draftFor(db, t, { followup: { event_title: m.event_title, event_date: m.event_date } });
        await db.from("dm_drafts").upsert({ thread_id: t.id, draft: r.draft, draft_model: r.model, for_message: await lastInHash(t), drafted_at: new Date().toISOString() });
        body += " A check-in draft is ready in DMs.";
      } catch (_) { body += " Open DMs to check in."; }
    } else {
      body += " Instagram won't take a reply from the app this long after their last message, so message them yourself.";
    }
    await pushAll({ title: `Follow up with ${m.name ?? "them"}`, body, url: "/app/?tab=dms", tag: `maybe-${m.id}` });
    await db.from("dm_maybes").update({ status: "reminded", reminded_at: new Date().toISOString() }).eq("id", m.id);
    out.reminded++;
  }
  return out;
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

    // Tasks tab (public.user_tasks): list, check off / comment, add.
    const listTasks = async () => {
      const { data, error } = await db.from("user_tasks").select("*")
        .order("due_at", { ascending: true, nullsFirst: false }).order("created_at", { ascending: false });
      if (error) throw new Error(error.message);
      return data ?? [];
    };
    if (action === "tasks") return json({ ok: true, tasks: await listTasks() });
    if (action === "task_update" && req.method === "POST") {
      const b = await req.json();
      const id = Number(b?.id);
      if (!id) return json({ ok: false, error: "missing task id" }, 400);
      const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (b?.status && ["pending", "done", "skipped"].includes(b.status)) updates.status = b.status;
      if (b?.comment !== undefined) {
        const { data: cur } = await db.from("user_tasks").select("metadata").eq("id", id).maybeSingle();
        const meta = (cur?.metadata ?? {}) as Record<string, any>;
        const comments = Array.isArray(meta.comments) ? meta.comments : [];
        const text = String(b.comment ?? "").trim();
        if (text) comments.push({ text: text.slice(0, 1000), at: new Date().toISOString() });
        meta.comments = comments;
        updates.metadata = meta;
      }
      const { error } = await db.from("user_tasks").update(updates).eq("id", id);
      if (error) throw new Error(error.message);
      return json({ ok: true, tasks: await listTasks() });
    }
    if (action === "task_create" && req.method === "POST") {
      const b = await req.json();
      const title = String(b?.title ?? "").trim().slice(0, 120);
      if (!title) return json({ ok: false, error: "task title is required" }, 400);
      const { error } = await db.from("user_tasks").insert({
        title,
        description: String(b?.description ?? "").trim().slice(0, 400) || null,
        category: String(b?.category ?? "general").trim().slice(0, 30),
        due_at: b?.due_at ? String(b.due_at) : null,
      });
      if (error) throw new Error(error.message);
      return json({ ok: true, tasks: await listTasks() });
    }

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
      const [threads, fu, events] = await Promise.all([withDrafts(normThreads(raw)), followups(), activePromos(db)]);
      return json({ ok: true, setup, threads, followups: fu.map((f) => {
        const t = normThreads(raw).find((x) => x.id === f.thread_id);
        return { ...f, window_open: t ? windowOpen(t) : false };
      }), events });
    }

    if (action === "draft" && req.method === "POST") {
      const { thread_id } = await req.json();
      const t = await findThread(String(thread_id ?? ""));
      const { draft, model, maybe } = await draftFor(db, t);
      await db.from("dm_drafts").upsert({ thread_id: t.id, draft, draft_model: model, for_message: await lastInHash(t), drafted_at: new Date().toISOString() });
      return json({ ok: true, draft, model, maybe });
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
      const { data: prev } = await db.from("dm_drafts").select("draft").eq("thread_id", String(thread_id)).maybeSingle();
      await db.from("dm_drafts").upsert({ thread_id: String(thread_id), sent_text: text, sent_at: new Date().toISOString(), send_error: null, draft: null, sent_from_draft: prev?.draft ?? null });
      await markSent(db, null, String(thread_id), text).catch(() => {});
      return json({ ok: true });
    }

    // Test a made-up conversation against the real context. Writes nothing.
    if (action === "preview" && req.method === "POST") {
      const b = await req.json();
      const msgs = (Array.isArray(b?.messages) ? b.messages : []).slice(-14).map((m: any, i: number) => ({
        from: m.mine ? "You" : String(b?.name ?? "Them"), text: String(m.text ?? "").slice(0, 500), mine: Boolean(m.mine),
        at: new Date(Date.now() - (20 - i) * 60_000).toISOString() }));
      const t: Thread = { id: "preview-" + String(b?.id ?? "x"), platform: "instagram_direct", name: String(b?.name ?? "Test"), messages: msgs,
        last_at: null, needs_reply: true, window_ends: null };
      return json({ ok: true, ...(await draftFor(db, t, { dry: true, promos: Array.isArray(b?.promos) ? b.promos : undefined })) });
    }

    if (action === "tick" && req.method === "POST") return json({ ok: true, ...(await tick()) });

    if (action === "comments" && req.method === "GET") {
      if (!rrKey()) return json({ ok: true, setup: { robinreach: false }, posts: [] });
      return json({ ok: true, setup: { robinreach: true }, posts: commentPosts(await inboxRaw()) });
    }

    if (action === "inbox_check" && req.method === "POST") {
      if (!rrKey()) return json({ ok: true, skipped: "no RobinReach key" });
      return json({ ok: true, ...(await checkInbox(db, pushAll)) });
    }

    if (action === "events" && req.method === "GET") return json({ ok: true, events: await activePromos(db) });

    if (action === "event_save" && req.method === "POST") {
      const b = await req.json();
      const s = (k: string, n: number) => { const v = String(b?.[k] ?? "").trim().slice(0, n); return v || null; };
      const row = { title: s("title", 120), event_date: /^\d{4}-\d{2}-\d{2}$/.test(String(b?.event_date ?? "")) ? b.event_date : null,
        city: s("city", 40), venue: s("venue", 80), ticket_url: s("ticket_url", 300), promo_code: s("promo_code", 40), notes: s("notes", 400) };
      if (!row.title) return json({ ok: false, error: "the event needs a name" }, 400);
      if (row.ticket_url && !/^https:\/\//.test(row.ticket_url)) return json({ ok: false, error: "the ticket link must start with https://" }, 400);
      const q = b?.id ? db.from("promo_events").update(row).eq("id", Number(b.id)) : db.from("promo_events").insert(row);
      const { error } = await q;
      if (error) throw new Error(error.message);
      return json({ ok: true, events: await activePromos(db) });
    }

    if (action === "event_delete" && req.method === "POST") {
      const { id } = await req.json();
      await db.from("promo_events").update({ active: false }).eq("id", Number(id));
      return json({ ok: true, events: await activePromos(db) });
    }

    if (action === "followup_done" && req.method === "POST") {
      const { id } = await req.json();
      await db.from("dm_maybes").update({ status: "done" }).eq("id", Number(id));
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
