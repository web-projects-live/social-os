// Gemini openers for "Who to @" (chat_who, migrations 049 and 050).
//
// One Gemini call per chat that has open people without an AI opener. It sees that chat's recent
// messages (the 48-hour buffer), what John already said there (his own messages plus the openers and
// posts he copied in the last 14 days) and the open people. It returns:
//   - a short opener per person, written from what that person said, each worded differently
//   - one post for the whole chat that covers everyone open there, so John says it once
//   - an @handle only when the chat makes it plain whose handle it is (otherwise null)
// Nothing is sent. If Gemini is down, the templated opener from notif-ingest stays.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.49.4";
import { geminiKey, pickGeminiModel } from "../everydrop-app/dms.ts";

const clip = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
// No dashes in John's voice; keep hyphens inside words.
const tidy = (s: unknown, n: number) => clip(s, n).replace(/\s*[—–]\s*/g, ", ").replace(/\s+-\s+/g, ", ").trim();
const RETRY_MS = 30 * 60_000;

const SYSTEM = `You write short messages for John Carraway to post in Radiate group chats (event chats for raves and shows in Florida). John runs "everydrop" (always lowercase), a new Florida rave crew: good people who meet up at shows, party together and look out for each other. The crew page is everydroplive.com/crew.
You are John: first person, a real raver texting in a group chat, not a brand or an assistant. Warm, casual, PLUR, never salesy or desperate. Short. At most one emoji per message. No hashtags. No dashes.
You get the chat's recent messages, what John already said in this chat, and the people John wants to reach, each with what they said and why.
Write:
1. For each person, an opener John can send them on its own (a DM or a single @). 1 or 2 sentences. Start by reacting to what THEY said, specifically, so it reads like John was actually in the chat. Then a light everydrop mention. Every opener must be worded differently: different first words, different structure, no shared phrases. Use the crew link in at most half of them.
2. One group_post: a single message that covers everyone at once, so John says it one time in the chat. Address each person by the name given, react briefly to each, mention everydrop once and the crew link once. Keep it under 300 characters when there are 4 people or fewer.
Never repeat or closely echo anything in ALREADY SAID. Don't reuse its opening words or its sentences.
Facts: never invent dates, prices, lineups, venues, codes or discounts. Never say or hint that John, everydrop or anyone in the crew is going to, getting ready for or will be at any show (no "see you there", no "we'll be there", no "a bunch of us are going"), unless ALREADY SAID shows John said it. Don't call anyone man, bro, dude, girl, sis, king, queen or any other word that guesses their gender; use their name or nothing. For people selling tickets, don't offer to buy and don't promise to share their listing; just be friendly and point them to the crew. For people looking for tickets, don't promise one. Never mention drugs or substances.
Handles: you also get the @handles people used in this chat, with the message each appeared in. Give a person's handle only when it is plainly theirs (the handle clearly spells their name, or a message obviously answers them by that handle). Otherwise null. A wrong handle tags a stranger, so when unsure, null.
Write in the language the chat uses.`;

const SCHEMA = {
  type: "OBJECT",
  properties: {
    people: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          id: { type: "INTEGER" },
          opener: { type: "STRING" },
          handle: { type: "STRING", nullable: true, description: "Exactly as it appears in HANDLES, without @, or null" },
        },
        required: ["id", "opener"],
      },
    },
    group_post: { type: "STRING" },
  },
  required: ["people", "group_post"],
};

type WhoRow = { id: number; chat_name: string; sender: string; kind: string; why: string; snippet: string; handle: string | null; handle_from: string | null; ai_opener: string | null; ai_at: string | null };

async function callGemini(user: string): Promise<{ data: any; model: string }> {
  const model = await pickGeminiModel();
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": geminiKey(), "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { temperature: 0.9, maxOutputTokens: 4096, responseMimeType: "application/json", responseSchema: SCHEMA },
    }),
  });
  if (!r.ok) throw new Error(`Gemini ${r.status}`);
  const c = (await r.json()).candidates?.[0];
  const text = (c?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? "").join("").trim();
  return { data: JSON.parse(text), model };
}

async function fillChat(db: SupabaseClient, chat: string, open: WhoRow[]): Promise<number> {
  const since14 = new Date(Date.now() - 14 * 86400_000).toISOString();
  const [{ data: msgs }, { data: usedWho }, { data: usedPosts }] = await Promise.all([
    db.from("chat_buffer").select("sender, body, mine, received_at").eq("chat_name", chat)
      .order("received_at", { ascending: false }).limit(60),
    db.from("chat_who").select("used_text").eq("chat_name", chat).not("used_text", "is", null).gte("created_at", since14).limit(20),
    db.from("chat_who_post").select("text").eq("chat_name", chat).eq("status", "used").gte("created_at", since14).limit(10),
  ]);
  const recent = (msgs ?? []).reverse();
  const said = [
    ...recent.filter((m) => m.mine).map((m) => m.body),
    ...(usedWho ?? []).map((r) => r.used_text),
    ...(usedPosts ?? []).map((r) => r.text),
  ].map((s) => clip(s, 300)).filter(Boolean);
  const handles = new Map<string, string>();
  for (const m of recent) for (const h of String(m.body).matchAll(/@([A-Za-z0-9._]{2,30})/g)) {
    if (!handles.has(h[1])) handles.set(h[1], `${m.mine ? "John" : m.sender}: ${clip(m.body, 120)}`);
  }

  const user = [
    `CHAT: ${chat}`,
    `RECENT MESSAGES (oldest first):`,
    ...recent.map((m) => `- ${m.mine ? "John" : m.sender}: ${clip(m.body, 200)}`),
    ``,
    `ALREADY SAID BY JOHN IN THIS CHAT:`,
    ...(said.length ? said.map((s) => `- ${s}`) : ["- (nothing yet)"]),
    ``,
    `HANDLES SEEN IN THIS CHAT:`,
    ...(handles.size ? [...handles].map(([h, where]) => `- @${h} (in "${where}")`) : ["- (none)"]),
    ``,
    `PEOPLE TO REACH:`,
    ...open.map((w) => `- id ${w.id}: ${w.sender}. Why: ${w.why}. They said: "${w.snippet}"`),
  ].join("\n");

  const now = new Date().toISOString();
  let out: { data: any; model: string };
  try {
    out = await callGemini(user);
  } catch (e) {
    await db.from("chat_who").update({ ai_at: now }).in("id", open.map((w) => w.id));
    throw e;
  }
  const byId = new Map(open.map((w) => [w.id, w]));
  let n = 0;
  for (const p of (out.data?.people ?? []) as { id: number; opener: string; handle?: string | null }[]) {
    const w = byId.get(Number(p.id));
    const opener = tidy(p.opener, 400);
    if (!w || !opener) continue;
    const upd: Record<string, unknown> = { ai_opener: opener, ai_model: out.model, ai_at: now };
    const h = clip(p.handle, 40).replace(/^@/, "");
    if (!w.handle && h && handles.has(h)) { upd.handle = h; upd.handle_from = "ai"; }
    await db.from("chat_who").update(upd).eq("id", w.id);
    n++;
  }
  const post = tidy(out.data?.group_post, 700);
  if (post) {
    await db.from("chat_who_post").update({ status: "skipped" }).eq("chat_name", chat).eq("status", "new");
    await db.from("chat_who_post").insert({ chat_name: chat, text: post, who_ids: open.map((w) => w.id), model: out.model });
  }
  return n;
}

// Fill openers for chats with open people that have none yet. maxChats keeps the app snappy.
export async function fillWhoAI(db: SupabaseClient, maxChats = 3): Promise<{ chats: number; filled: number; errors: string[] }> {
  const res = { chats: 0, filled: 0, errors: [] as string[] };
  if (!geminiKey()) return res;
  const { data } = await db.from("chat_who").select("id, chat_name, sender, kind, why, snippet, handle, handle_from, ai_opener, ai_at")
    .eq("status", "new").gte("created_at", new Date(Date.now() - 14 * 86400_000).toISOString()).limit(200);
  const rows = (data ?? []) as WhoRow[];
  const needs = new Set(rows.filter((w) => !w.ai_opener && (!w.ai_at || Date.now() - Date.parse(w.ai_at) > RETRY_MS)).map((w) => w.chat_name));
  for (const chat of [...needs].slice(0, maxChats)) {
    // Everyone open in the chat goes in, so the one post covers them all; only new rows need openers,
    // but rewriting the rest keeps every opener in the chat different from each other.
    const open = rows.filter((w) => w.chat_name === chat).slice(0, 12);
    try {
      res.filled += await fillChat(db, chat, open);
      res.chats++;
    } catch (e) {
      res.errors.push(`${chat}: ${(e as Error).message}`);
    }
  }
  return res;
}
