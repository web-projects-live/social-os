// DMs for the everydrop app: read Instagram/Facebook conversations through RobinReach,
// draft replies with Gemini (or a plain template), and send only when John taps Send.
// Keys are Edge Function secrets: ROBINREACH_API_KEY, GEMINI_API_KEY (optional GEMINI_MODEL).
// Message text is read live from RobinReach and never stored; dm_drafts keeps only drafts
// and a hash of the message each draft answers.

const RR_MCP = "https://robinreach.com/mcp/v1/messages";
export const rrKey = () => Deno.env.get("ROBINREACH_API_KEY") ?? "";
export const geminiKey = () => Deno.env.get("GEMINI_API_KEY") ?? "";

// ---------- RobinReach over MCP (Streamable HTTP, JSON-RPC) ----------
let rrSession: string | null = null;
let rpcId = 1;

async function rrPost(body: unknown): Promise<{ json: any; session: string | null }> {
  const r = await fetch(RR_MCP, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${rrKey()}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(rrSession ? { "Mcp-Session-Id": rrSession } : {}),
    },
    body: JSON.stringify(body),
  });
  const session = r.headers.get("mcp-session-id");
  const raw = await r.text();
  if (r.status === 401 || r.status === 403) throw new Error("RobinReach refused the API key");
  if (r.status === 429) throw new Error("RobinReach rate limit, try again in a minute");
  if (!r.ok && r.status !== 202) throw new Error(`RobinReach ${r.status}: ${raw.slice(0, 120)}`);
  let json: any = null;
  if (raw.trim().startsWith("{")) json = JSON.parse(raw);
  else {
    // SSE: take the last "data:" line that parses as a JSON-RPC response
    for (const line of raw.split("\n")) {
      if (!line.startsWith("data:")) continue;
      try { const j = JSON.parse(line.slice(5)); if (j.result || j.error) json = j; } catch (_) { /* skip */ }
    }
  }
  return { json, session };
}

async function rrInit() {
  rrSession = null;
  const { session } = await rrPost({
    jsonrpc: "2.0", id: rpcId++, method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "everydrop-app", version: "1.0" } },
  });
  rrSession = session;
  await rrPost({ jsonrpc: "2.0", method: "notifications/initialized" });
}

export async function rrTool(name: string, args: Record<string, unknown>): Promise<any> {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!rrSession || attempt === 1) await rrInit();
    const { json } = await rrPost({ jsonrpc: "2.0", id: rpcId++, method: "tools/call", params: { name, arguments: args } });
    if (json?.error) {
      if (attempt === 0 && /session/i.test(String(json.error.message))) continue;
      throw new Error(`RobinReach: ${String(json.error.message).slice(0, 150)}`);
    }
    const res = json?.result;
    if (res?.isError) throw new Error(`RobinReach: ${String(res.content?.[0]?.text ?? "error").slice(0, 150)}`);
    if (res?.structuredContent) return res.structuredContent;
    const text = res?.content?.find((c: any) => c.type === "text")?.text ?? "";
    try { return JSON.parse(text); } catch (_) { return { text }; }
  }
}

// The account has more than one RobinReach brand; use the one with connected profiles.
let rrBrand: string | null = null;
export async function rrBrandArgs(): Promise<Record<string, string>> {
  if (!rrBrand) {
    const env = Deno.env.get("ROBINREACH_BRAND_ID");
    if (env) rrBrand = env;
    else {
      const r = await rrTool("account_brands", {});
      const list: any[] = r?.brands ?? [];
      list.sort((a, b) => (b.social_profiles_count ?? 0) - (a.social_profiles_count ?? 0));
      rrBrand = list[0]?.id ? String(list[0].id) : "";
    }
  }
  return rrBrand ? { brand_id: rrBrand } : {};
}

// ---------- normalizing (field names are read defensively) ----------
const pick = (o: any, ...ks: string[]) => { for (const k of ks) { const v = k.split(".").reduce((a, p) => a?.[p], o); if (v !== undefined && v !== null && v !== "") return v; } return undefined; };
const nameOf = (f: any): string => typeof f === "string" ? f : String(pick(f, "name", "username", "display_name", "handle") ?? "");

export type Msg = { from: string; text: string; at: string | null; mine: boolean };
export type Thread = { id: string; platform: string; name: string; messages: Msg[]; last_at: string | null; needs_reply: boolean; window_ends: string | null; url?: string };

// RobinReach DM shape (seen Dec 2): thread {thread_id, platform, commenter_name, last_commented_at,
// reply_window_open, recent_messages[]}; message {from: "person" | "account", author, content,
// incoming, posted_at}. "account" is the brand's own side. Don't guess by name: John's personal
// Instagram is also called John Carraway.
function normMsg(m: any): Msg {
  const side = String(m?.from ?? "").toLowerCase();
  const mine = m?.incoming === false || side === "account" ||
    Boolean(pick(m, "from_me", "is_from_page", "is_own", "outgoing", "from_brand"));
  const author = String(pick(m, "author", "author_name", "sender", "from_name") ?? (/^(person|account)$/.test(side) ? "" : side));
  return {
    from: mine ? "You" : (author || "Them"),
    text: String(pick(m, "content", "message", "text", "body", "comment") ?? ""),
    at: (pick(m, "posted_at", "created_at", "timestamp", "sent_at", "created_time") as string) ?? null,
    mine,
  };
}

export function normThreads(res: any): Thread[] {
  const list: any[] = Array.isArray(res) ? res : (pick(res, "threads", "comment_threads", "data", "items", "results", "conversations") ?? []);
  return list.map((t: any) => {
    let msgs: any[] = pick(t, "recent_messages", "messages", "recent_comments", "comments") ?? [];
    if (!msgs.length && t.last_comment) msgs = [t.last_comment];
    const messages = msgs.map(normMsg).sort((a, b) => Date.parse(a.at ?? "0") - Date.parse(b.at ?? "0"));
    const last = messages[messages.length - 1];
    const lastIn = [...messages].reverse().find((m) => !m.mine);
    const name = String(pick(t, "commenter_name", "participant_name", "contact_name", "author_name") ?? "") ||
      nameOf(pick(t, "participant", "contact", "customer")) || lastIn?.from || "Someone";
    const lastInAt = lastIn?.at ? Date.parse(lastIn.at) : NaN;
    return {
      id: String(pick(t, "thread_id", "id", "uuid")),
      platform: String(pick(t, "platform", "provider", "network", "source") ?? "").toLowerCase(),
      name,
      messages,
      last_at: last?.at ?? (pick(t, "last_commented_at", "updated_at", "last_message_at") as string) ?? null,
      needs_reply: Boolean(last && !last.mine),
      // RobinReach says directly whether Meta still allows a reply (24h after their last message)
      window_ends: t.reply_window_open === false ? new Date(0).toISOString()
        : Number.isFinite(lastInAt) ? new Date(lastInAt + 24 * 3600_000).toISOString() : null,
      url: pick(t, "url", "permalink") as string | undefined,
    };
  }).filter((t) => t.id && t.id !== "undefined");
}

export async function hashText(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d)).slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- drafting ----------
const VOICE = `You write Instagram/Facebook DM replies for John Carraway, who runs "everydrop" (always lowercase), a Florida rave and EDM event crew that's just getting started. Goal: build a crew of good people who meet, party together and look out for each other.
Voice: warm, upbeat, short like a real text (1-3 sentences), casual but not cringe, at most one emoji, no hashtags, no dashes.
Rules: never mention drugs or substances; never invent dates, prices, lineups, venues, guest lists or discounts; you ARE John, so write in first person; if asked something you don't know, say you'll check and get back to them. Don't promise anything. If they want to join the crew, invite them to follow @everydroplive and sign up at everydroplive.com. Reply in the language they wrote in. Output only the reply text.`;

let geminiModel: string | null = null;
async function pickGeminiModel(): Promise<string> {
  const want = Deno.env.get("GEMINI_MODEL");
  if (want) return want;
  if (geminiModel) return geminiModel;
  const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { headers: { "x-goog-api-key": geminiKey() } });
  if (!r.ok) throw new Error(`Gemini key check failed (${r.status})`);
  const names: string[] = ((await r.json()).models ?? [])
    .filter((m: any) => (m.supportedGenerationMethods ?? []).includes("generateContent"))
    .map((m: any) => String(m.name).replace(/^models\//, ""))
    .filter((n: string) => /^gemini-[\d.]+-flash(-lite)?$/.test(n));
  const ver = (n: string) => parseFloat(n.split("-")[1]) || 0;
  names.sort((a, b) => ver(b) - ver(a) || (a.includes("lite") ? 1 : 0) - (b.includes("lite") ? 1 : 0));
  geminiModel = names[0] ?? "gemini-2.5-flash";
  return geminiModel;
}

function template(t: Thread): string {
  const first = t.name.split(/\s+/)[0];
  const hi = first && first !== "Someone" ? `hey ${first}! ` : "hey! ";
  return `${hi}thanks for reaching out to everydrop 🙌 I'll get back to you on this shortly.`;
}

export async function draftFor(t: Thread): Promise<{ draft: string; model: string }> {
  if (!geminiKey()) return { draft: template(t), model: "template" };
  const convo = t.messages.slice(-12).map((m) => `${m.mine ? "John" : (m.from || "Them")}: ${m.text}`).join("\n");
  const model = await pickGeminiModel();
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": geminiKey(), "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: VOICE }] },
      contents: [{ role: "user", parts: [{ text: `Platform: ${t.platform || "instagram"}\nConversation so far:\n${convo}\n\nWrite John's next reply.` }] }],
      generationConfig: { temperature: 0.7, maxOutputTokens: 2048 }, // newer models spend part of this on thinking
    }),
  });
  if (!r.ok) return { draft: template(t), model: `template (Gemini ${r.status})` };
  const j = await r.json();
  const c = j.candidates?.[0];
  const text = (c?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? "").join("").trim();
  if (c?.finishReason === "MAX_TOKENS") return { draft: template(t), model: "template (Gemini cut off)" };
  return text ? { draft: text.replace(/^["']|["']$/g, ""), model } : { draft: template(t), model: "template (empty)" };
}
