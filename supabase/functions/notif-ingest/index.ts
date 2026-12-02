// everydrop: receives notifications that MacroDroid forwards from John's phone.
//
//   POST /functions/v1/notif-ingest   header x-everydrop-token: <token from notif_config>
//   body: JSON {"app": "...", "title": "...", "text": "..."} (text last), or form fields, or query params
//
// EDMTrain / Radiate alerts are stored in phone_alerts and matched to a drops row; Radiate's
// event group chat messages are handled like any other group chat.
// Group chat notifications are read in memory only:
//   - chat_activity gets +1 for that chat this hour (chat name and count, nothing else)
//   - if the message is a clear networking signal, chat_leads gets one templated line
//     (chat, display name, reason, show mentioned). The message text is never stored.
// Anything about drugs or substances is never a signal. Direct messages are ignored.
// Any other app is ignored.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const LEAD_APPS = /edm ?train|radiate/i;
// Words that mark a Radiate notification as an event alert, not a chat message.
const RADIATE_ALERT = /\b(lineup|line-up|tickets?|presale|pre-sale|on ?sale|announc\w*|new event|reminder|starts|tonight|tomorrow|radiate|set times?|going|interested)\b/i;
const CHAT_APPS = /whatsapp|telegram|discord|groupme|signal|messenger|instagram|messages|messaging|snapchat/i;

// Never a signal, and the whole message is skipped.
const SUBSTANCES =
  /\b(molly|mdma|md|rolls?|rolling|acid|lsd|tabs?|shrooms?|mushrooms?|ket|ketamine|k-?hole|coke|cocaine|blow|xans?|xanax|pills?|plug|percs?|addy|adderall|dmt|2cb|2c-b|tusi|edibles?|weed|thc|carts?|dab|dabs|420|substances?|party favou?rs|candy ?flip|nitrous|whippets?|balloons|lean|high af|geeked|sober)\b/i;

const SIGNALS: { reason: string; re: RegExp }[] = [
  { reason: "asked who's going", re: /\b(who'?s|who is|anyone|any1|anybody|y'?all)\b[^.?!]{0,40}\b(going|pulling up|headed|hitting|coming|attending|rolling through)\b/i },
  { reason: "is looking for tickets", re: /\b(looking for|need|iso|anyone (got|have|has)|buying|want)\b[^.?!]{0,30}\b(tix|tickets?|ga|vip|passes|a pass)\b/i },
  { reason: "is looking for a ride or carpool", re: /\b(need|looking for|anyone (got|have|has|giving))\b[^.?!]{0,20}\b(ride|carpool|lift)\b|\bcarpool\b/i },
  { reason: "is looking for people to go with", re: /\b(looking for|need) (people|friends|a group|a squad|someone|somebody) to (go|roll|link|pull up)\b|\bdon'?t know anyone\b|\bgoing solo\b/i },
  { reason: "is new to the scene", re: /\b(new (here|to (the scene|raving|edm|this|florida|orlando|tampa|miami))|(my )?first (rave|festival|fest|show|event))\b/i },
  { reason: "mentioned a DJ set or gig", re: /\b(i'?m|we'?re|i'?ll be|i am|we are)\b[^.?!]{0,20}\b(playing|spinning|djing|on the decks|opening for|b2b|on the lineup|performing)\b|\b(my|our) (set|gig|residency)\b/i },
  { reason: "is promoting an event", re: /\b(promo code|discount code|i'?m (throwing|hosting)|we'?re (throwing|hosting)|come through to)\b/i },
];

const clip = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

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
      if (!SUBSTANCES.test(c.message) && !SUBSTANCES.test(c.chat)) {
        const hit = SIGNALS.find((s) => s.re.test(c.message));
        if (hit) {
          const { data: about } = await db.rpc("drop_mention", { p_text: c.message.slice(0, 500) });
          const { error } = await db.from("chat_leads").insert({ app, chat_name: c.chat, sender: c.sender, reason: hit.reason, about: about ?? null });
          lead = !error; // a duplicate the same day is fine to skip
        }
      }
      if (Math.random() < 0.02) {
        await db.from("chat_leads").delete().lt("created_at", new Date(Date.now() - 48 * 3600_000).toISOString());
        await db.from("chat_activity").delete().lt("hour", new Date(Date.now() - 90 * 86400_000).toISOString());
      }
      return Response.json({ ok: true, kind: "chat", lead });
    }

    return Response.json({ ok: true, kind: "ignored" });
  } catch (e) {
    return Response.json({ ok: false, error: String((e as Error).message ?? e).slice(0, 200) }, { status: 500 });
  }
});
