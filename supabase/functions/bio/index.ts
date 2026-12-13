// bio: data for everydrop's own link-in-bio page (everydroplive.com/bio-preview, later /bio).
//   GET ?action=page -> { ok, updated, today, sections: [...] }
// Sections come from public.bio_sections (top to bottom). The "shows" section lists the shows John promotes
// (public.crew_promoted + public.drops) that haven't ended. Every button is an everydroplive.com/go/<code> link,
// so taps are counted cookie-free in the Traffic tab. The latest Instagram posts come from RobinReach, cached in
// public.bio_cache for 30 minutes. No secrets or private data leave this function. Public GET, no auth.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const ORIGINS = new Set(["https://everydroplive.com", "https://www.everydroplive.com"]);
function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ORIGINS.has(o) ? o : "https://everydroplive.com",
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

const GO = "https://everydroplive.com/go/";
const CODE = /^[a-z0-9][a-z0-9-]{1,39}$/;
const NETS = ["instagram", "tiktok", "x", "facebook", "threads", "bluesky", "youtube", "soundcloud", "radiate", "spotify"];
const todayET = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const clip = (s: unknown, n: number) => (s == null ? null : String(s).replace(/\s+/g, " ").trim().slice(0, n) || null);
const https = (u: unknown) => (typeof u === "string" && /^https:\/\/[^\s"<>]+$/.test(u) ? u : null);
const codeChip = (s: unknown) => (typeof s === "string" && /^[A-Za-z0-9_-]{2,30}$/.test(s) ? s.toUpperCase() : null);

// Active go_links codes; a button only renders when its code is live, so a dead row never shows a broken button.
async function liveCodes(): Promise<Set<string>> {
  const { data, error } = await db.from("go_links").select("code").eq("active", true);
  if (error) throw new Error(error.message);
  return new Set((data ?? []).map((r) => String(r.code)));
}
const goUrl = (codes: Set<string>, c: unknown) => (typeof c === "string" && CODE.test(c) && codes.has(c) ? GO + c : null);

async function shows(codes: Set<string>, limit: number) {
  const today = todayET();
  const { data: promo, error } = await db.from("crew_promoted")
    .select("drop_id, info_code, tickets_code, bio_blurb, bio_code, bio_code_note, bio_discount, bio_image, bio_position, bio_hide")
    .eq("active", true).eq("bio_hide", false);
  if (error) throw new Error(error.message);
  if (!promo?.length) return [];
  const { data: drops, error: e2 } = await db.from("drops")
    .select("id, title, venue, city, event_date, end_date, start_label, image_url, age, price_text")
    .in("id", promo.map((p) => p.drop_id));
  if (e2) throw new Error(e2.message);
  const byId = new Map((drops ?? []).map((d) => [String(d.id), d]));
  // Prefer the bio-* twin of a crew-* code (bio-wonderland for crew-wonderland) so bio taps are counted apart.
  const pick = (c: unknown) => {
    if (typeof c !== "string") return null;
    const twin = c.replace(/^crew-/, "bio-");
    return goUrl(codes, twin) ?? goUrl(codes, c);
  };
  return promo.map((p) => {
    const d = byId.get(String(p.drop_id));
    if (!d || !d.event_date) return null;
    const last = d.end_date && d.end_date > d.event_date ? d.end_date : d.event_date;
    if (last < today) return null;
    return {
      id: String(d.id),
      title: clip(d.title, 120),
      venue: clip(d.venue, 80), city: clip(d.city, 40),
      date: d.event_date, end: d.end_date && d.end_date !== d.event_date ? d.end_date : null,
      time: clip(d.start_label, 40), age: clip(d.age, 10), price: clip(d.price_text, 60),
      image: https(p.bio_image) ?? https(d.image_url),
      blurb: clip(p.bio_blurb, 200),
      code: codeChip(p.bio_code), code_note: clip(p.bio_code_note, 120),
      discount: p.bio_discount === true,
      info: pick(p.info_code), tickets: pick(p.tickets_code),
      pos: typeof p.bio_position === "number" ? p.bio_position : null,
    };
  }).filter(Boolean)
    .sort((a: any, b: any) => (a.pos ?? 1e6) - (b.pos ?? 1e6) || a.date.localeCompare(b.date) || String(a.title).localeCompare(String(b.title)))
    .slice(0, limit)
    .map(({ pos: _p, ...s }: any) => s);
}

// ---------- Instagram via RobinReach (MCP posts_list), cached ----------
const RR_MCP = "https://robinreach.com/mcp/v1/messages";
let rrSession: string | null = null; let rpcId = 1;
async function rrPost(body: unknown) {
  const r = await fetch(RR_MCP, { method: "POST", headers: {
    Authorization: `Bearer ${Deno.env.get("ROBINREACH_API_KEY") ?? ""}`, "Content-Type": "application/json",
    Accept: "application/json, text/event-stream", ...(rrSession ? { "Mcp-Session-Id": rrSession } : {}) }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000) });
  const session = r.headers.get("mcp-session-id"); const raw = await r.text();
  if (!r.ok && r.status !== 202) throw new Error(`RobinReach ${r.status}`);
  let json: any = null;
  if (raw.trim().startsWith("{")) json = JSON.parse(raw);
  else for (const line of raw.split("\n")) { if (!line.startsWith("data:")) continue; try { const j = JSON.parse(line.slice(5)); if (j.result || j.error) json = j; } catch (_) { /* skip */ } }
  return { json, session };
}
async function rrTool(name: string, args: Record<string, unknown>) {
  rrSession = null;
  const { session } = await rrPost({ jsonrpc: "2.0", id: rpcId++, method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "everydrop-bio", version: "1.0" } } });
  rrSession = session;
  await rrPost({ jsonrpc: "2.0", method: "notifications/initialized" });
  const { json } = await rrPost({ jsonrpc: "2.0", id: rpcId++, method: "tools/call", params: { name, arguments: args } });
  if (json?.error) throw new Error("RobinReach error");
  const res = json?.result;
  if (res?.isError) throw new Error("RobinReach tool error");
  if (res?.structuredContent) return res.structuredContent;
  const text = res?.content?.find((c: any) => c.type === "text")?.text ?? "";
  return JSON.parse(text);
}
const RR_MEDIA = /^https:\/\/[a-z0-9.-]*(amazonaws\.com|cloudfront\.net|robinreach\.com)\/[^\s"<>]+$/;
async function fetchInstagram(profileId: number) {
  const out: any[] = [];
  for (let page = 1; page <= 3 && out.length < 9; page++) {
    const r = await rrTool("posts_list", { status: "published", page });
    for (const p of r?.posts ?? []) {
      if (!(p.social_profiles ?? []).some((s: any) => Number(s.id) === profileId)) continue;
      const m = (p.media ?? []).find((x: any) => typeof x?.url === "string" && RR_MEDIA.test(x.url));
      if (!m) continue;
      const cap = p.platform_options?.instagram?.content ?? p.content ?? "";
      out.push({
        id: String(p.id), at: p.publish_time,
        type: m.is_video ? "video" : "image",
        src: m.url, thumb: https(p.thumbnail_url),
        slides: (p.media ?? []).length,
        caption: clip(String(cap).split("\n")[0].replace(/#\S+/g, ""), 140),
      });
    }
    if ((r?.pagination?.total_pages ?? 1) <= page) break;
  }
  return out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
async function instagram(profileId: number, count: number) {
  const key = `ig-${profileId}`;
  const { data: row } = await db.from("bio_cache").select("data, fetched_at").eq("key", key).maybeSingle();
  const age = row ? Date.now() - Date.parse(row.fetched_at) : Infinity;
  let posts: any[] = (row?.data as any)?.posts ?? [];
  if (age > 30 * 60_000) {
    // Claim the refresh first so a burst of visitors makes one RobinReach call, not many.
    await db.from("bio_cache").upsert({ key, data: row?.data ?? {}, fetched_at: new Date().toISOString() });
    try {
      const fresh = await fetchInstagram(profileId);
      if (fresh.length) { posts = fresh; await db.from("bio_cache").upsert({ key, data: { posts }, fetched_at: new Date().toISOString() }); }
    } catch (e) { console.error("instagram refresh", (e as Error).message); }
  }
  return posts.slice(0, count);
}

// ---------- sections ----------
function items(list: unknown, codes: Set<string>) {
  return (Array.isArray(list) ? list : []).slice(0, 24).map((it: any) => ({
    label: clip(it?.label, 80), sub: clip(it?.sub, 160),
    url: goUrl(codes, it?.code), code: codeChip(it?.code_chip),
    icon: typeof it?.icon === "string" && /^[a-z-]{2,20}$/.test(it.icon) ? it.icon : null,
    image: https(it?.image),
  })).filter((it) => it.label && (it.url || it.code));
}

async function page() {
  const [{ data: rows, error }, codes] = await Promise.all([
    db.from("bio_sections").select("key, kind, title, settings").eq("active", true).order("position").order("key"),
    liveCodes(),
  ]);
  if (error) throw new Error(error.message);
  const out: any[] = [];
  for (const r of rows ?? []) {
    const s: any = r.settings ?? {};
    const base = { key: r.key, kind: r.kind, title: clip(r.title, 80) };
    try {
      switch (r.kind) {
        case "crew": case "guestlist": {
          const url = goUrl(codes, s.code);
          if (url) out.push({ ...base, label: clip(s.label, 80), sub: clip(s.sub, 160), url });
          break;
        }
        case "socials": {
          const list = (Array.isArray(s.items) ? s.items : []).map((it: any) => ({ net: NETS.includes(it?.net) ? it.net : null, url: goUrl(codes, it?.code) }))
            .filter((it: any) => it.net && it.url);
          if (list.length) out.push({ ...base, items: list });
          break;
        }
        case "shows": {
          const list = await shows(codes, Math.min(Number(s.limit) || 12, 30));
          if (list.length) out.push({ ...base, items: list });
          break;
        }
        case "links": case "codes": case "products": {
          const list = items(s.items, codes);
          if (list.length) out.push({ ...base, items: list });
          break;
        }
        case "instagram": {
          const list = await instagram(Number(s.profile_id) || 30385, Math.min(Number(s.count) || 3, 9));
          if (list.length) out.push({ ...base, url: goUrl(codes, s.code), items: list });
          break;
        }
        case "embed": {
          const u = https(s.url);
          const ok = u && ((s.provider === "soundcloud" && /^https:\/\/(on\.)?soundcloud\.com\//.test(u)) ||
            (s.provider === "youtube" && /^https:\/\/(www\.)?(youtube\.com|youtu\.be)\//.test(u)));
          if (ok) out.push({ ...base, provider: s.provider, url: u });
          break;
        }
        case "text": {
          const body = clip(s.body, 400);
          if (body) out.push({ ...base, body });
          break;
        }
      }
    } catch (e) { console.error("section", r.key, (e as Error).message); }
  }
  return out;
}

Deno.serve(async (req) => {
  const h = cors(req);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  const action = new URL(req.url).searchParams.get("action") ?? "page";
  try {
    if (action === "page" && req.method === "GET") {
      const sections = await page();
      return Response.json({ ok: true, today: todayET(), updated: new Date().toISOString(), sections },
        { headers: { ...h, "Cache-Control": "public, max-age=120, stale-while-revalidate=600" } });
    }
    return Response.json({ ok: false, error: "unknown action" }, { status: 404, headers: h });
  } catch (e) {
    console.error("bio", (e as Error).message);
    return Response.json({ ok: false, error: "unavailable" }, { status: 500, headers: h });
  }
});
