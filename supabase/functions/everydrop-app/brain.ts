// The thinking behind DM drafts: what the draft knows, how it sounds, and what it remembers.
//
// Each draft gets a small context pack:
//   - this contact's memory (dm_contacts: a short summary, never the transcript)
//   - John's own events (promo_events), the only events a draft may plug
//   - the Florida shows coming up (drops), as scene knowledge, never as "his"
//   - what the group chats are buzzing about (dm_scene_pulse, rebuilt from the 48-hour buffer)
//     plus afters and pop-ups people mentioned (chat_finds) and shows they keep naming (chat_mentions)
//   - how John actually writes: his sent DMs and the edits he made to AI drafts (dm_drafts)
// One Gemini call returns the reply and the updated contact memory, and flags a "maybe".
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.49.4";
import { geminiKey, hashText, pickGeminiModel, template, type Thread } from "./dms.ts";

const PLUG_GAP_H = 72;

export const todayET = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const prettyDate = (d: string | null) => d ? new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }) : "date TBA";
const clip = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

const VOICE = `You write Instagram/Facebook DM replies as John Carraway, who runs "everydrop" (always lowercase), a Florida rave and EDM crew that's just getting started. The goal is a crew of good people who meet, party together and look out for each other.
You ARE John: first person, a real person texting, not a brand or an assistant.
Voice: warm, upbeat, casual, short like a real text (1-3 sentences), at most one emoji, no hashtags, no dashes. Match how John writes in the examples. Ask a real question back when it keeps the conversation going. Remember what they told you before and use it naturally.
Facts: never invent dates, prices, lineups, venues, guest lists, codes or discounts. Event facts come only from the lists given, exactly as written. If you don't know, say you'll check and get back to them. Don't promise anything.
Plugging: mention one of HIS EVENTS only when PLUG says allowed, and then lightly, like a friend mentioning plans ("we've got X coming up if you're around"), one event at most, never pushy. If PLUG says not yet, don't bring up his events unless they ask. Events in SCENE are other people's shows: talk about them as a fellow raver, never as his (say \"there's X\" or \"X is playing\", never \"we've got X\" or \"got X coming up\"). When they ask what's going on, name one or two real shows from SCENE that fit them (as listed: who, where, when), from their own city first when they named one or memory has one, plus his event if PLUG allows.
Group chat context is background so you know what's going on. Never say you read the chats, never quote them and never name anyone from them.
Never mention drugs or substances. If they want to join the crew, point them to @everydroplive and everydroplive.com. Reply in the language they wrote in.`;

const SCHEMA = {
  type: "OBJECT",
  properties: {
    reply: { type: "STRING", description: "John's next message, plain text" },
    summary: { type: "STRING", description: "Updated memory of this person, max 280 chars: who they are, what they're into, where things stand with John. No health, money, drug, sex or legal details, no phone numbers or addresses." },
    relationship: { type: "STRING", enum: ["new", "chatting", "friendly", "crew", "promoter", "venue", "artist", "business", "other"] },
    interests: { type: "ARRAY", items: { type: "STRING" }, description: "Up to 5 artists, genres or event types they like" },
    cities: { type: "ARRAY", items: { type: "STRING" }, description: "Up to 3 Florida cities they're in or go to" },
    maybe: {
      type: "OBJECT", nullable: true,
      description: "Only when THEY said maybe, might come, will try or not sure about one of HIS EVENTS (or a scene event John invited them to). Otherwise null.",
      properties: { event_title: { type: "STRING", description: "Copied exactly from the lists" }, said: { type: "STRING", description: "A few words, paraphrased" } },
      required: ["event_title"],
    },
    plugged: { type: "BOOLEAN", description: "True if the reply mentions one of HIS EVENTS" },
  },
  required: ["reply", "summary", "relationship", "interests", "cities", "plugged"],
};

type Promo = { id: number; title: string; event_date: string | null; city: string | null; venue: string | null; ticket_url: string | null; promo_code: string | null; notes: string | null };
type Drop = { title: string; event_date: string; city: string | null; venue: string | null; artists: string[] | null };

async function gemini(system: string, user: string, schema?: unknown): Promise<{ text: string; model: string; cut: boolean } | null> {
  if (!geminiKey()) return null;
  const model = await pickGeminiModel();
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": geminiKey(), "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { temperature: 0.7, maxOutputTokens: 3072, ...(schema ? { responseMimeType: "application/json", responseSchema: schema } : {}) },
    }),
  });
  if (!r.ok) throw new Error(`Gemini ${r.status}`);
  const c = (await r.json()).candidates?.[0];
  const text = (c?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? "").join("").trim();
  return { text, model, cut: c?.finishReason === "MAX_TOKENS" };
}

export async function lastInHash(t: Thread) {
  const m = [...t.messages].reverse().find((x) => !x.mine);
  return m ? await hashText(m.text + "|" + (m.at ?? "")) : null;
}

export async function activePromos(db: SupabaseClient): Promise<Promo[]> {
  const { data } = await db.from("promo_events").select("id, title, event_date, city, venue, ticket_url, promo_code, notes")
    .eq("active", true).or(`event_date.is.null,event_date.gte.${todayET()}`).order("event_date", { ascending: true, nullsFirst: false }).limit(6);
  return (data ?? []) as Promo[];
}

// ---------- the scene pulse (rebuilt at most every 3 hours, from tick) ----------
export async function ensurePulse(db: SupabaseClient): Promise<boolean> {
  const { data: p } = await db.from("dm_scene_pulse").select("built_at").eq("id", 1).maybeSingle();
  if (p?.built_at && Date.now() - Date.parse(p.built_at) < 3 * 3600_000) return false;
  const { data: msgs } = await db.from("chat_buffer").select("chat_name, body").order("received_at", { ascending: false }).limit(200);
  if (!msgs?.length) return false;
  const lines = msgs.map((m) => `[${clip(m.chat_name, 50)}] ${clip(m.body, 220)}`).join("\n");
  const g = await gemini(
    "You summarize Florida rave group chats for a promoter. Write up to 5 short lines on what people are talking about: shows and artists, plans, meetups, afters, the vibe. Only say what the messages actually show; with only a few messages, write one or two lines. No names, no handles, no quotes, no addresses, nothing about drugs. Plain lines, no bullets symbols.",
    `Messages from the last 48 hours (newest first):\n${lines}`,
  );
  if (!g?.text || g.cut) return false;
  await db.from("dm_scene_pulse").upsert({ id: 1, pulse: g.text.slice(0, 900), built_at: new Date().toISOString(), from_msgs: msgs.length });
  return true;
}

// ---------- context pack ----------
async function contextFor(db: SupabaseClient, t: Thread, promoOverride?: Promo[]) {
  const today = todayET();
  const in21 = new Date(Date.parse(today + "T12:00:00Z") + 21 * 86400_000).toISOString().slice(0, 10);
  const week = new Date(Date.now() - 7 * 86400_000).toISOString();
  const [contact, promos, drops, pulse, finds, mentions, voice, maybes] = await Promise.all([
    db.from("dm_contacts").select("*").eq("thread_id", t.id).maybeSingle().then((r) => r.data),
    promoOverride ? Promise.resolve(promoOverride) : activePromos(db),
    db.from("drops").select("title, event_date, city, venue, artists").gte("event_date", today).lte("event_date", in21).order("event_date").limit(400).then((r) => (r.data ?? []) as Drop[]),
    db.from("dm_scene_pulse").select("pulse").eq("id", 1).maybeSingle().then((r) => r.data?.pulse ?? ""),
    db.from("chat_finds").select("kind, when_hint, city_hint, about").gte("created_at", week).order("created_at", { ascending: false }).limit(6).then((r) => r.data ?? []),
    db.from("chat_mentions").select("about, n").gte("day", week.slice(0, 10)).limit(300).then((r) => r.data ?? []),
    db.from("dm_drafts").select("sent_text, sent_from_draft").not("sent_text", "is", null).order("sent_at", { ascending: false }).limit(10).then((r) => r.data ?? []),
    db.from("dm_maybes").select("event_title, event_date, status").eq("thread_id", t.id).neq("status", "done").then((r) => r.data ?? []),
  ]);

  // Shows near them first, then whatever's soonest.
  const convo = t.messages.map((m) => m.text).join(" ").toLowerCase();
  const near = (d: Drop) => [...(contact?.cities ?? []), ...(contact?.interests ?? [])].some((c: string) =>
    c && (`${d.city} ${d.venue} ${d.title} ${(d.artists ?? []).join(" ")}`.toLowerCase().includes(c.toLowerCase()))) ||
    (d.city ? convo.includes(d.city.toLowerCase()) : false) || (d.artists ?? []).some((a) => a && convo.includes(a.toLowerCase()));
  const nearby = drops.filter(near).slice(0, 8);
  const scene = [...nearby, ...drops.filter((d) => !near(d))].slice(0, 12);
  const nearCount = nearby.length;

  const talked = new Map<string, number>();
  for (const m of mentions) talked.set(m.about, (talked.get(m.about) ?? 0) + (m.n ?? 1));
  const hot = [...talked.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([a]) => a);

  const mineHere = t.messages.filter((m) => m.mine).length;
  const theirsHere = t.messages.filter((m) => !m.mine).length;
  const msgsIn = Math.max(contact?.msgs_in ?? 0, theirsHere);
  const msgsOut = Math.max(contact?.msgs_out ?? 0, mineHere);
  const lastIn = [...t.messages].reverse().find((m) => !m.mine)?.text ?? "";
  const asked = /\b(event|events|party|parties|show|rave|going on|next one|anything (coming|this|going)|tickets?|lineup|when'?s|what'?s (up|good|next))\b/i.test(lastIn);
  const plugGap = !contact?.last_plug_at || Date.now() - Date.parse(contact.last_plug_at) > PLUG_GAP_H * 3600_000;
  const plug = !promos.length ? "not yet (no events of his are listed)"
    : asked ? "allowed (they asked about events)"
    : msgsIn >= 2 && msgsOut >= 1 && plugGap ? "allowed, lightly, only if it fits the conversation"
    : msgsIn < 2 || msgsOut < 1 ? "not yet (still getting to know them)" : "not yet (mentioned recently)";

  return { contact, promos, scene, nearCount, pulse, finds, hot, voice, maybes, msgsIn, msgsOut, plug };
}

function buildPrompt(t: Thread, c: Awaited<ReturnType<typeof contextFor>>, followup?: { event_title: string; event_date: string | null }) {
  const L: string[] = [];
  L.push(`Today: ${prettyDate(todayET())}, ${todayET().slice(0, 4)} (Florida time). Platform: ${t.platform || "instagram"}. Their name: ${t.name}.`);
  L.push(`\nWHAT YOU REMEMBER ABOUT THEM: ${c.contact?.summary ? `${c.contact.summary} (relationship: ${c.contact.relationship ?? "?"}${c.contact.interests?.length ? `; into ${c.contact.interests.join(", ")}` : ""}${c.contact.cities?.length ? `; around ${c.contact.cities.join(", ")}` : ""})` : "New contact, nothing known yet."}`);
  if (c.maybes.length) L.push(`They said maybe to: ${c.maybes.map((m: any) => `${m.event_title} (${prettyDate(m.event_date)})`).join("; ")}`);
  L.push(`\nHIS EVENTS (the only events John is promoting):`);
  L.push(c.promos.length ? c.promos.map((p) => `- ${p.title}, ${prettyDate(p.event_date)}${p.venue ? ` at ${p.venue}` : ""}${p.city ? `, ${p.city}` : ""}${p.ticket_url ? `, tickets ${p.ticket_url}` : ""}${p.promo_code ? `, code ${p.promo_code.toUpperCase()}` : ""}${p.notes ? `. ${clip(p.notes, 200)}` : ""}`).join("\n") : "- none yet");
  L.push(`PLUG: ${followup ? "allowed (this is the follow-up)" : c.plug}`);
  const showLine = (d: Drop) => `- ${prettyDate(d.event_date)}: ${clip(d.title, 90)}${d.venue ? ` at ${clip(d.venue, 40)}` : ""}${d.city ? `, ${d.city}` : ""}`;
  if (c.scene.length) {
    L.push(`\nSCENE, Florida shows coming up (not his):`);
    if (c.nearCount) L.push(`Near them or their taste (prefer these):\n${c.scene.slice(0, c.nearCount).map(showLine).join("\n")}`);
    if (c.scene.length > c.nearCount) L.push(`${c.nearCount ? "Elsewhere in Florida" : "Around Florida"}:\n${c.scene.slice(c.nearCount).map(showLine).join("\n")}`);
  }
  if (c.pulse) L.push(`\nWHAT THE GROUP CHATS ARE BUZZING ABOUT:\n${c.pulse}`);
  if (c.hot.length) L.push(`Shows people keep bringing up: ${c.hot.join("; ")}`);
  if (c.finds.length) L.push(`Afters and pop-ups people mentioned: ${c.finds.map((f: any) => [f.kind, f.when_hint, f.city_hint, f.about].filter(Boolean).join(" ")).join("; ")}`);
  const sent = c.voice.filter((v: any) => v.sent_text);
  if (sent.length) L.push(`\nHOW JOHN WRITES (his real sent DMs):\n${sent.slice(0, 8).map((v: any) => `- ${clip(v.sent_text, 200)}`).join("\n")}`);
  const edits = sent.filter((v: any) => v.sent_from_draft && v.sent_from_draft.trim() !== v.sent_text.trim()).slice(0, 4);
  if (edits.length) L.push(`HOW JOHN EDITS AI DRAFTS (write like his version):\n${edits.map((v: any) => `- AI: ${clip(v.sent_from_draft, 160)}\n  John sent: ${clip(v.sent_text, 160)}`).join("\n")}`);
  L.push(`\nCONVERSATION (oldest first):\n${t.messages.slice(-14).map((m) => `${m.mine ? "John" : (m.from || "Them")}: ${clip(m.text, 400)}`).join("\n")}`);
  L.push(followup
    ? `\nThey said maybe to ${followup.event_title} (${prettyDate(followup.event_date)}). Write a short, low-pressure check-in from John about it. Fill the memory fields too.`
    : `\nWrite John's next reply and update the memory fields.`);
  return L.join("\n");
}

function remindAt(eventDate: string | null): string | null {
  const now = Date.now();
  if (!eventDate) return new Date(now + 3 * 86400_000).toISOString();
  const ev = Date.parse(eventDate + "T17:00:00Z"); // noon Eastern on the day
  if (ev < now) return null; // already happened
  const twoBefore = ev - 2 * 86400_000;
  return new Date(twoBefore > now ? twoBefore : Math.min(now + 2 * 3600_000, ev)).toISOString();
}

export type DraftResult = { draft: string; model: string; plugged: boolean; maybe: string | null };

export type DraftOpts = { followup?: { event_title: string; event_date: string | null }; dry?: boolean; promos?: Promo[] };

// dry: a preview that reads memory but writes nothing (used to test prompts).
export async function draftFor(db: SupabaseClient, t: Thread, opts: DraftOpts = {}): Promise<DraftResult & { maybe_seen?: string | null }> {
  const { followup, dry } = opts;
  const fallback = (model: string): DraftResult => ({ draft: template(t), model, plugged: false, maybe: null });
  if (!geminiKey()) return fallback("template");
  const c = await contextFor(db, t, opts.promos);
  let g;
  try { g = await gemini(VOICE, buildPrompt(t, c, followup), SCHEMA); } catch (e) { return fallback(`template (${(e as Error).message})`); }
  if (!g || g.cut) return fallback(g?.cut ? "template (Gemini cut off)" : "template (empty)");
  let out: any;
  try { out = JSON.parse(g.text); } catch (_) { return fallback("template (bad answer)"); }
  const reply = clip(out.reply, 1000).replace(/^["']|["']$/g, "");
  if (!reply) return fallback("template (empty)");

  if (dry) return { draft: reply, model: g.model, plugged: Boolean(out.plugged), maybe: null, maybe_seen: out.maybe?.event_title ?? null, summary: clip(out.summary, 300) } as any;

  // Remember the person (a short summary, not the conversation).
  await db.from("dm_contacts").upsert({
    thread_id: t.id, platform: t.platform, name: t.name,
    summary: clip(out.summary, 300) || c.contact?.summary || null,
    relationship: out.relationship || c.contact?.relationship || "new",
    interests: (out.interests ?? []).map((x: string) => clip(x, 40)).filter(Boolean).slice(0, 5),
    cities: (out.cities ?? []).map((x: string) => clip(x, 30)).filter(Boolean).slice(0, 3),
    msgs_in: c.msgsIn, msgs_out: c.msgsOut,
    last_msg_hash: await lastInHash(t), updated_at: new Date().toISOString(),
  });

  // A "maybe" to one of his events (or a listed show) queues a reminder for John.
  let maybe: string | null = null;
  if (!followup && out.maybe?.event_title) {
    const want = clip(out.maybe.event_title, 120).toLowerCase();
    const p = c.promos.find((x) => x.title.toLowerCase() === want || want.includes(x.title.toLowerCase()) || x.title.toLowerCase().includes(want));
    const d = p ? null : c.scene.find((x) => x.title.toLowerCase() === want || x.title.toLowerCase().includes(want));
    const date = p?.event_date ?? d?.event_date ?? null;
    const at = remindAt(date);
    if (at && (p || d)) {
      const title = p?.title ?? d!.title;
      const { error } = await db.from("dm_maybes").upsert({
        thread_id: t.id, name: t.name, event_title: title, event_date: date, promo_event_id: p?.id ?? null,
        said: clip(out.maybe.said, 120), remind_at: at,
      }, { onConflict: "thread_id,event_title", ignoreDuplicates: true });
      if (!error) maybe = title;
    }
  }
  return { draft: reply, model: g.model, plugged: Boolean(out.plugged), maybe };
}

// After John sends: count it, and note a plug so the next one waits a few days.
export async function markSent(db: SupabaseClient, t: Thread | null, threadId: string, text: string) {
  const promos = await activePromos(db);
  const low = text.toLowerCase();
  const plugged = promos.some((p) => (p.title && low.includes(p.title.toLowerCase())) ||
    (p.promo_code && low.includes(p.promo_code.toLowerCase())) || (p.ticket_url && low.includes(p.ticket_url.toLowerCase())));
  const { data: c } = await db.from("dm_contacts").select("msgs_out").eq("thread_id", threadId).maybeSingle();
  await db.from("dm_contacts").upsert({
    thread_id: threadId, ...(t ? { platform: t.platform, name: t.name } : {}),
    msgs_out: (c?.msgs_out ?? 0) + 1, updated_at: new Date().toISOString(),
    ...(plugged ? { last_plug_at: new Date().toISOString() } : {}),
  });
}
