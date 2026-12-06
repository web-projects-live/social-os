// everydrop: receives notifications that MacroDroid forwards from John's phone.
//
//   POST /functions/v1/notif-ingest   header x-everydrop-token: <token from notif_config>
//   body: JSON {"app": "...", "title": "...", "text": "..."} (text last), or form fields, or query params
//
// EDMTrain / Radiate alerts are stored in phone_alerts and matched to a drops row; Radiate's
// event group chat messages are handled like any other group chat.
// Group chat notifications are read in memory only:
//   - chat_activity gets +1 for that chat this hour (chat name and count, nothing else)
//   - "Who to @" (who.ts, migration 049): people solo or looking for a crew, new to the scene,
//     asking who's going, talking afters / house parties, selling or hunting tickets. chat_who keeps
//     the display name, a likely @handle, a 140-character snippet, why and an opener, for 14 days.
//   - chat_insights() keeps what the message points to: the show or artist mentioned, which
//     signals it carried, afters / house parties / pop-ups people brought up (kind, day and city
//     hints, never an address), Instagram links and other links shared (see migration 014).
//   - chat_buffer keeps the message itself for 48 hours only, for a later read; then it's deleted.
// Anything about drugs or substances is never a signal. Direct messages are ignored, except Radiate
// DMs: their notification ("<name>" / "sent you a new message") goes to radiate_dms (name and time
// only; the notification has no message text). Each one is alerted once, then drops off.
// Any other app is ignored.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { GOT_TICKET, whoFor } from "./who.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const LEAD_APPS = /edm ?train|radiate/i;
// Words that mark a Radiate notification as an event alert, not a chat message.
const RADIATE_ALERT = /\b(lineup|line-up|tickets?|presale|pre-sale|on ?sale|announc\w*|new event|reminder|starts|tonight|tomorrow|radiate|set times?|going|interested)\b/i;
// Radiate's DM notification text, e.g. "sent you a new message".
const RADIATE_DM = /^(sent you (a |an )?(new )?(message|messages|photo|picture|pic|video|voice (message|note)|gif|sticker|link|post|reel)|messaged you)\b/i;
const CHAT_APPS = /whatsapp|telegram|discord|groupme|signal|messenger|instagram|messages|messaging|snapchat/i;

// Never a signal, and the whole message is skipped.
const SUBSTANCES =
  /\b(molly|mdma|md|rolls?|rolling|acid|lsd|tabs?|shrooms?|mushrooms?|ket|ketamine|k[ -]?holes?|whip ?-?its?|coke|cocaine|blow|xans?|xanax|pills?|plug|percs?|addy|adderall|dmt|2cb|2c-b|tusi|edibles?|weed|thc|carts?|dab|dabs|420|substances?|party favou?rs|candy ?flip|nitrous|whippets?|balloons|lean|high af|geeked|sober)\b/i;

const SIGNALS: { reason: string; re: RegExp }[] = [
  { reason: "asked who's going", re: /\b(who'?s|who is|anyone|any1|anybody|y'?all)\b[^.?!]{0,40}\b(going|pulling up|headed|hitting|coming|attending|rolling through)\b/i },
  { reason: "is looking for tickets", re: /\b(looking for|need|iso|anyone (got|have|has)|buying|want)\b[^.?!]{0,30}\b(tix|tickets?|ga|vip|passes|a pass)\b/i },
  { reason: "is looking for a ride or carpool", re: /\b(need|looking for|anyone (got|have|has|giving))\b[^.?!]{0,20}\b(ride|carpool|lift)\b|\bcarpool\b/i },
  { reason: "is looking for people to go with", re: /\b(looking for|need) (people|friends|a group|a squad|someone|somebody) to (go|roll|link|pull up)\b|\bdon'?t know anyone\b|\bgoing solo\b/i },
  { reason: "is new to the scene", re: /\b(new (here|to (the scene|raving|edm|this|florida|orlando|tampa|miami))|(my )?first (rave|festival|fest|show|event))\b/i },
  { reason: "mentioned a DJ set or gig", re: /\b(i'?m|we'?re|i'?ll be|i am|we are)\b[^.?!]{0,20}\b(playing|spinning|djing|on the decks|opening for|b2b|on the lineup|performing)\b|\b(my|our) (set|gig|residency)\b/i },
  { reason: "is promoting an event", re: /\b(promo code|discount code|i'?m (throwing|hosting)|we'?re (throwing|hosting)|come through to)\b/i },
];

// Afters, house parties and other off-calendar events people bring up in a chat.
const FINDS: { kind: string; re: RegExp }[] = [
  { kind: "afters", re: /\b(afters|after ?party|afterparty|after-?hours)\b/i },
  { kind: "house party", re: /\b(house ?part(y|ies)|kickback|at my (place|crib|spot|house))\b/i },
  { kind: "underground", re: /\b(warehouse|renegade|underground|secret (show|location|set)|loc(ation)? (drop|tba|dropping)|addy (drop|tba|in (the )?dms?))\b/i },
  { kind: "pop-up", re: /\b(pop-?up|rooftop party|beach party|boat party|yacht party)\b/i },
];
const WHEN = /\b(tonight|tomorrow|this weekend|(this |next )?(mon|tues?|wed(nes)?|thu(rs)?|fri|sat(ur)?|sun)day|fri|sat|\d{1,2}\/\d{1,2})\b/i;
const CITIES = /\b(orlando|tampa|st\.? ?pete|ybor|miami|wynwood|brickell|south beach|fort lauderdale|ft\.? ?laud\w*|west palm|boca|jacksonville|jax|gainesville|daytona|deltona|sanford|kissimmee|sarasota|clearwater|tallahassee|melbourne|cocoa)\b/i;
const IG_PATHS = new Set(["p", "reel", "reels", "tv"]);
const IG_SKIP = new Set(["stories", "explore", "accounts", "share", "direct", "s", "about", "legal", "developer"]);

// Other links people share (tickets, flyers, link pages). Instagram is handled by igLinks.
function otherLinks(t: string): string[] {
  const out = new Set<string>();
  for (const m of t.matchAll(/https?:\/\/[^\s<>"')\]]+/gi)) {
    const url = m[0].replace(/[.,!?;:]+$/, "");
    if (/^https?:\/\/([^/]*\.)?(instagram\.com|instagr\.am)\b/i.test(url)) continue;
    if (url.length <= 300) out.add(url);
  }
  return [...out].slice(0, 5);
}

// Instagram profiles and posts in a message: instagram.com links, plus @handles when the
// message is plainly about Instagram. At most 5.
function igLinks(t: string): { key: string; kind: "profile" | "post"; url: string }[] {
  const out = new Map<string, { key: string; kind: "profile" | "post"; url: string }>();
  const profile = (h: string) => {
    const handle = h.toLowerCase().replace(/\.+$/, "");
    if (handle.length >= 2 && !IG_SKIP.has(handle) && !IG_PATHS.has(handle)) {
      out.set(handle, { key: handle, kind: "profile", url: `https://www.instagram.com/${handle}/` });
    }
  };
  for (const m of t.matchAll(/(?:https?:\/\/)?(?:www\.)?instagram\.com\/([A-Za-z0-9._]{1,30})(?:\/([A-Za-z0-9_-]{4,40}))?/gi)) {
    const a = m[1].toLowerCase();
    if (IG_PATHS.has(a)) {
      if (m[2]) { const url = `https://www.instagram.com/${a}/${m[2]}/`; out.set(url, { key: url, kind: "post", url }); }
    } else profile(a);
  }
  if (/\b(ig|insta|instagram|follow)\b/i.test(t)) {
    for (const m of t.matchAll(/(?:^|[\s(])@([A-Za-z0-9._]{2,30})/g)) profile(m[1]);
  }
  return [...out.values()].slice(0, 5);
}

const clip = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// "Who to @" (migration 049): one row per person, kind and day, with a short snippet and an opener.
async function addWho(app: string, chat: string, sender: string, msg: string, about: string | null, at?: string): Promise<number> {
  if (/^(john|you)$/i.test(sender.trim())) return 0;
  if (GOT_TICKET.test(msg)) {
    await db.from("chat_who").update({ status: "done" }).eq("chat_name", chat).eq("sender", sender).eq("kind", "buying").eq("status", "new");
  }
  let n = 0;
  for (const h of whoFor(msg, sender, chat, about)) {
    const { error } = await db.rpc("chat_who_add", {
      p_app: app, p_chat: chat, p_sender: sender, p_kind: h.kind, p_why: h.why,
      p_snippet: clip(msg, 140), p_opener: h.opener, p_about: about, ...(at ? { p_at: at } : {}),
    });
    if (!error) n++;
  }
  return n;
}

// Re-reads the message buffer (?backfill=1): fills chat_who from messages already caught.
async function backfill() {
  const { data } = await db.from("chat_buffer").select("app, chat_name, sender, body, received_at, mine")
    .order("received_at").limit(3000);
  let flagged = 0;
  const chats = new Set<string>();
  for (const m of data ?? []) {
    if (m.mine || SUBSTANCES.test(m.body) || SUBSTANCES.test(m.chat_name)) continue;
    const hits = whoFor(m.body, m.sender, m.chat_name, null);
    if (!hits.length) { if (GOT_TICKET.test(m.body)) await addWho(m.app, m.chat_name, m.sender, m.body, null, m.received_at); continue; }
    const about = ((await db.rpc("drop_mention", { p_text: String(m.body).slice(0, 500) })).data as string | null) ?? null;
    flagged += await addWho(m.app, m.chat_name, m.sender, m.body, about, m.received_at);
    chats.add(m.chat_name);
  }
  let linked = 0;
  for (const c of chats) linked += ((await db.rpc("chat_who_link", { p_chat: c })).data as number) ?? 0;
  return { read: data?.length ?? 0, flagged, linked };
}

let tokenCache: { t: string; at: number } | null = null;
async function expectedToken(): Promise<string | null> {
  if (tokenCache && Date.now() - tokenCache.at < 300_000) return tokenCache.t;
  const { data } = await db.from("notif_config").select("token").eq("id", 1).maybeSingle();
  if (!data?.token) return null;
  tokenCache = { t: data.token, at: Date.now() };
  return data.token;
}
function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

// MacroDroid fills magic text in raw, so quotes inside a notification can break JSON.
// Fall back to reading the fields by position (text is expected last).
function lenientJson(raw: string): Record<string, string> {
  try { return JSON.parse(raw); } catch (_) { /* fall through */ }
  const out: Record<string, string> = {};
  const grab = (k: string, last: boolean) => {
    const i = raw.indexOf(`"${k}"`);
    if (i < 0) return;
    const start = raw.indexOf('"', raw.indexOf(":", i) + 1) + 1;
    const end = last ? raw.lastIndexOf('"') : raw.indexOf('",', start);
    if (start > 0 && end > start) out[k] = raw.slice(start, end);
  };
  grab("app", false); grab("title", false); grab("kind", false); grab("text", true);
  return out;
}

async function readFields(req: Request, url: URL): Promise<Record<string, string>> {
  const f: Record<string, string> = Object.fromEntries(url.searchParams);
  if (req.method === "POST") {
    const raw = (await req.text()).slice(0, 8000);
    const ct = req.headers.get("content-type") ?? "";
    if (ct.includes("application/x-www-form-urlencoded")) Object.assign(f, Object.fromEntries(new URLSearchParams(raw)));
    else if (raw.trim()) Object.assign(f, lenientJson(raw));
  }
  return f;
}

// "Group (3 messages)" | "Sender @ Group" | "Group: Sender" with text "Sender: message"
function parseChat(title: string, text: string): { chat: string; sender: string; message: string } | null {
  let chat = title.replace(/\s*\(\d+\s+(new\s+)?messages?\)\s*$/i, "").trim();
  let sender = "";
  let message = text;
  const at = chat.lastIndexOf(" @ ");
  if (at > 0) { sender = chat.slice(0, at).trim(); chat = chat.slice(at + 3).trim(); }
  else if (/^[^:]{1,60}: [^:]{1,40}$/.test(chat)) { const i = chat.indexOf(": "); sender = chat.slice(i + 2).trim(); chat = chat.slice(0, i).trim(); }
  const m = text.match(/^([^:\n]{1,40}):\s+([\s\S]*)$/);
  // "Jayden sent a photo." / "Ana reacted to your message": an event chat message with no text.
  const act = text.match(/^([^:\n]{1,40}?) (sent an? (photo|video|gif|sticker|voice|audio|image|attachment|link)|reacted to|replied to|liked a message)\b/i);
  if (m && !sender) { sender = m[1].trim(); message = m[2]; }
  else if (act && !sender) { sender = act[1].trim(); message = ""; }
  else if (m && sender && m[1].trim() === sender) message = m[2];
  // No sender in the title or text means a direct message: not a group chat, ignore it.
  if (!sender || !chat || sender === chat) return null;
  return { chat: clip(chat, 80), sender: clip(sender, 40), message };
}

Deno.serve(async (req) => {
  if (req.method !== "POST" && req.method !== "GET") return new Response("method", { status: 405 });
  const url = new URL(req.url);
  const want = await expectedToken();
  const got = req.headers.get("x-everydrop-token") ?? "";
  if (!want || !sameString(got, want)) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });

  if (url.searchParams.get("backfill") === "1") return Response.json({ ok: true, ...(await backfill()) });

  const f = await readFields(req, url);
  const app = clip(f.app ?? f.app_name, 60);
  const title = clip(f.title, 200);
  const text = String(f.text ?? f.notification ?? "").slice(0, 2000);
  if (!app) return Response.json({ ok: false, error: "missing app" }, { status: 400 });

  try {
    // Radiate's event group chats arrive as "Sender: message" under the event's chat name. Those go
    // through the group chat path (counts and say-hey lines); everything else from Radiate or
    // EDMTrain is an event alert.
    const radiateChat = /radiate/i.test(app) ? parseChat(title, text) : null;
    const isRadiateChat = radiateChat !== null &&
      !RADIATE_ALERT.test(radiateChat.sender) && !RADIATE_ALERT.test(radiateChat.chat);

    // A Radiate DM: remember who messaged, for the follow-up list.
    if (/radiate/i.test(app) && !radiateChat && title && RADIATE_DM.test(text.trim())) {
      const { error } = await db.rpc("radiate_dm_add", { p_sender: clip(title, 60) });
      if (error) throw new Error(error.message);
      return Response.json({ ok: true, kind: "dm" });
    }

    if (LEAD_APPS.test(app) && !isRadiateChat) {
      const { data, error } = await db.from("phone_alerts").insert({ app, title, body: clip(text, 1000) }).select("id").single();
      if (error) throw new Error(error.message);
      const { data: dropId } = await db.rpc("phone_alert_match", { p_id: data.id });
      return Response.json({ ok: true, kind: "alert", matched: Boolean(dropId) });
    }

    if (CHAT_APPS.test(app) || isRadiateChat) {
      const c = isRadiateChat ? radiateChat : parseChat(title, text);
      if (!c) return Response.json({ ok: true, kind: "ignored" });
      await db.rpc("chat_bump", { p_app: app, p_chat: c.chat });
      let lead = false;
      let insight = false;
      if (!SUBSTANCES.test(c.message) && !SUBSTANCES.test(c.chat)) {
        // Only chat_buffer keeps the message itself, and only for 48 hours.
        const msg = c.message.slice(0, 1000);
        const hits = SIGNALS.filter((s) => s.re.test(msg));
        const about = msg.trim().length >= 6
          ? ((await db.rpc("drop_mention", { p_text: msg.slice(0, 500) })).data as string | null) : null;
        const find = FINDS.find((x) => x.re.test(msg));
        const ig = igLinks(msg);
        const links = otherLinks(msg);
        if (msg.trim()) await db.rpc("chat_buffer_add", { p_app: app, p_chat: c.chat, p_sender: c.sender, p_body: msg });
        if (about || hits.length || find || ig.length || links.length) {
          const { error } = await db.rpc("chat_insights", {
            p_app: app, p_chat: c.chat, p_sender: c.sender, p_about: about ?? null,
            p_reasons: hits.map((h) => h.reason), p_kind: find?.kind ?? null,
            p_when: find ? (msg.match(WHEN)?.[0].toLowerCase() ?? null) : null,
            p_city: find ? ((msg.match(CITIES) ?? c.chat.match(CITIES))?.[0] ?? null) : null,
            p_ig: ig, p_links: links,
          });
          insight = !error;
        }
        lead = (await addWho(app, c.chat, c.sender, msg, about)) > 0;
        if (lead || /@[A-Za-z0-9._]{3}/.test(msg)) await db.rpc("chat_who_link", { p_chat: c.chat });
      }
      if (Math.random() < 0.02) {
        await db.from("chat_activity").delete().lt("hour", new Date(Date.now() - 90 * 86400_000).toISOString());
      }
      return Response.json({ ok: true, kind: "chat", lead, insight });
    }

    return Response.json({ ok: true, kind: "ignored" });
  } catch (e) {
    return Response.json({ ok: false, error: String((e as Error).message ?? e).slice(0, 200) }, { status: 500 });
  }
});
