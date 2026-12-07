// everydrop free-finds: $0 ways into Florida shows.
//
//   POST ?action=scan   x-everydrop-token  -> hourly (pg_cron). Collects, updates free_finds, pushes new Orlando-area ones.
//   GET  ?action=list   x-everydrop-token  -> open and recent finds as JSON (for the app / crew feed later).
//   POST ?action=scan&dry=1                 -> same scan, no push.
//
// Sources (public pages and listings only, no sign-ins):
//   eventbrite  watched organizers (free_watch) -> Eventbrite's public event data: a $0 ticket tier, and whether
//               it is still available ("open") or already claimed ("gone").
//   drops       price notes already collected by drops-collect (19hz, technoairlines, whatsonorlando, titles).
//   instagram   venue / promoter captions and flyer text already in ig_posts (free entry, RSVP, no cover, giveaways).
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import webpush from "npm:web-push@3.6.7";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36";

type Kind = "free_tier" | "free_rsvp" | "free_entry" | "no_cover" | "giveaway";
type Find = {
  key: string; source: string; kind: Kind; title: string; venue?: string | null; city?: string | null;
  region?: string | null; event_date?: string | null; start_label?: string | null; cutoff?: string | null;
  restrictions: string[]; status: "open" | "gone" | "unknown"; price_note?: string | null; url?: string | null;
  drop_id?: string | null;
};

// ---------- helpers ----------
function todayET(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);
}
function hourET(): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(new Date()));
}
function clip(s: string, n: number) { return s.length > n ? s.slice(0, n - 1) + "…" : s; }
function oneLine(s: string) { return s.replace(/\s+/g, " ").trim(); }
async function get(url: string, accept = "text/html"): Promise<string> {
  const r = await fetch(url, { headers: { "User-Agent": UA, Accept: accept }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return await r.text();
}
const NOT_A_PARTY = /\b(yoga|brunch|run club|market|workshop|networking|mixer|comedy|trivia|bingo|game night|class)\b/i;

// "free w/rsvp b4 11pm" / "free entry until 11:30 PM" / "free before midnight" -> "before 11 PM"
function cutoffOf(t: string): string | null {
  const m = t.match(/\b(?:before|b4|until|til+|till|thru|through)\s+(midnight|noon|\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?)/i);
  if (!m) return null;
  let v = m[1].toLowerCase().replace(/\./g, "").replace(/\s+/g, "");
  if (v === "midnight") return "before midnight";
  if (v === "noon") return "before noon";
  const ap = v.match(/(am|pm)$/)?.[1];
  v = v.replace(/(am|pm)$/, "");
  // A bare hour at a club night means PM.
  return `before ${v} ${(ap ?? "pm").toUpperCase()}`;
}
function restrictionsOf(t: string, age?: string | null): string[] {
  const r = new Set<string>();
  if (/\brsvp\b/i.test(t)) r.add("RSVP");
  if (/guest ?list/i.test(t)) r.add("guest list");
  if (/\bladies\b|\bwomen\b|\bgirls\b/i.test(t) && /free/i.test(t)) r.add("ladies only");
  if (/week pass|pass holders?/i.test(t)) r.add("pass holders");
  const a = (age ?? "").match(/\d{2}\+/)?.[0] ?? t.match(/\b(18|21|25)\s?\+/)?.[0]?.replace(/\s/g, "");
  if (a) r.add(a);
  return [...r];
}

// ---------- Eventbrite ----------
async function srcEventbrite(): Promise<{ finds: Find[]; checked: number; errors: string[] }> {
  const { data: watch } = await db.from("free_watch").select("id, organizer_id, label, region").eq("enabled", true).eq("platform", "eventbrite");
  const finds: Find[] = [];
  const errors: string[] = [];
  let checked = 0;
  for (const w of watch ?? []) {
    try {
      const html = await get(`https://www.eventbrite.com/o/${encodeURIComponent(w.organizer_id)}`);
      const ids = [...new Set([...html.matchAll(/eventbrite\.com\/e\/[a-z0-9-]*?tickets-(\d{6,16})/g)].map((m) => m[1]))].slice(0, 50);
      if (!ids.length) { await db.from("free_watch").update({ last_checked_at: new Date().toISOString(), last_error: "no events found" }).eq("id", w.id); continue; }
      const api = JSON.parse(await get(
        `https://www.eventbrite.com/api/v3/destination/events/?event_ids=${ids.join(",")}&expand=ticket_availability,primary_venue&page_size=50`,
        "application/json",
      ));
      for (const e of api.events ?? []) {
        checked++;
        const ta = e.ticket_availability ?? {};
        const minP = Number(ta.minimum_ticket_price?.value ?? NaN);
        if (minP !== 0) continue;                                 // no $0 tier at all
        if (!e.start_date || e.start_date < todayET()) continue;
        const title = oneLine(String(e.name ?? ""));
        if (!title || NOT_A_PARTY.test(title)) continue;
        const availMin = Number(ta.available_minimum_ticket_price?.value ?? NaN);
        const soldOut = ta.is_sold_out === true;
        const open = !soldOut && availMin === 0;
        const fromPrice = ta.available_minimum_ticket_price?.major_value;
        let cutoff: string | null = null;
        let age: string | null = null;
        try {
          // The event page carries the age rule and the description, where a "free before 11" note would be.
          const page = await get(String(e.url));
          age = page.match(/"ageRestriction":"([^"]+)"/)?.[1] ?? null;
          const text = oneLine(page.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " "));
          const freeBit = text.match(/free[^.!|]{0,60}/i)?.[0] ?? "";
          cutoff = cutoffOf(freeBit);
        } catch (_) { /* page detail is optional */ }
        finds.push({
          key: `eventbrite:${e.id}`, source: "eventbrite",
          kind: ta.is_free ? "free_entry" : "free_tier",
          title, venue: e.primary_venue?.name ?? w.label, city: e.primary_venue?.address?.city ?? "Orlando",
          region: w.region, event_date: e.start_date, start_label: e.start_time ?? null, cutoff,
          restrictions: restrictionsOf(ta.is_free ? "" : "RSVP", age), status: open ? "open" : "gone",
          price_note: open ? (ta.is_free ? "free" : "$0 tier open") : `$0 tier gone${fromPrice ? `, from $${fromPrice}` : ""}`,
          url: String(e.url),
        });
      }
      await db.from("free_watch").update({ last_checked_at: new Date().toISOString(), last_error: null }).eq("id", w.id);
    } catch (err) {
      const msg = String((err as Error).message).slice(0, 200);
      errors.push(`${w.label}: ${msg}`);
      await db.from("free_watch").update({ last_checked_at: new Date().toISOString(), last_error: msg }).eq("id", w.id);
    }
  }
  return { finds, checked, errors };
}

// ---------- drops price notes ----------
async function srcDrops(): Promise<Find[]> {
  const { data } = await db.from("drops")
    .select("id, title, venue, city, region, event_date, start_label, price_text, age, ticket_url, event_url")
    .gte("event_date", todayET()).lte("event_date", todayET(45))
    .or("price_text.ilike.%free%,price_text.ilike.%no cover%,title.ilike.%free%");
  const out: Find[] = [];
  for (const d of data ?? []) {
    const p = String(d.price_text ?? "");
    const t = String(d.title ?? "");
    const hay = `${p} ${t}`;
    if (!/\bfree\b|no cover/i.test(hay)) continue;
    if (/\bfree\b/i.test(t) && !/\bfree\b|no cover/i.test(p) && !/\bfree (night|show|party|entry|event|admission|rave)\b|\ba free\b/i.test(t)) continue;
    const freePart = p.split("/")[0];
    const kind: Kind = /no cover/i.test(hay) ? "no_cover" : /rsvp/i.test(freePart) ? "free_rsvp" : "free_entry";
    out.push({
      key: `drops:${d.id}`, source: "drops", kind, title: t, venue: d.venue, city: d.city, region: d.region,
      event_date: d.event_date, start_label: d.start_label, cutoff: cutoffOf(freePart || t),
      restrictions: restrictionsOf(freePart || t, d.age), status: "unknown",
      price_note: p ? clip(p, 80) : null, url: d.ticket_url ?? d.event_url ?? null, drop_id: d.id,
    });
  }
  return out;
}

// ---------- Instagram captions and flyer text ----------
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function dateFromPost(text: string, postedET: string): string | null {
  const y = Number(postedET.slice(0, 4));
  const fix = (m: number, d: number) => {
    let yy = y;
    const cand = `${yy}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    if (cand < postedET && Number(postedET.slice(5, 7)) - m > 6) yy++;
    return `${yy}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  };
  if (/\btonight\b/i.test(text)) return postedET;
  if (/\btomorrow\b/i.test(text)) {
    const d = new Date(postedET + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10);
  }
  const md = text.match(/\b(1[0-2]|0?[1-9])[./](3[01]|[12]\d|0?[1-9])(?:[./]\d{2,4})?\b/);
  if (md) return fix(Number(md[1]), Number(md[2]));
  const mon = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(3[01]|[12]\d|0?[1-9])\b/i);
  if (mon) return fix(MONTHS.indexOf(mon[1].toLowerCase()) + 1, Number(mon[2]));
  return null;
}
async function srcInstagram(): Promise<Find[]> {
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const { data: accts } = await db.from("ig_accounts").select("handle, name, region");
  const acct = new Map((accts ?? []).map((a) => [String(a.handle).toLowerCase(), a]));
  const { data } = await db.from("ig_posts").select("media_id, handle, posted_at, permalink, caption, ocr_text").gte("posted_at", since);
  const out: Find[] = [];
  const FREE = /\bfree\s+(?:entry|admission|guest ?list|rsvp|tix|tickets?|show|party|cover)\b|\bfree\s+(?:w\/?|with)\s*rsvp\b|\bfree\s+(?:before|b4|until|til+)\b|\bcomplimentary entry\b|\bno cover\b/i;
  const GIVE = /\bwin\s*\(?\d*\)?\s*free tick|\bgiveaway\b|\bwin (?:a pair of |two |2 )?tickets?\b/i;
  for (const p of data ?? []) {
    const a = acct.get(String(p.handle).toLowerCase());
    const region = a?.region ?? null;
    if (!region || region === "national") continue;
    const text = oneLine(`${p.caption ?? ""} ${p.ocr_text ?? ""}`);
    const give = GIVE.test(text);
    const free = FREE.test(text.replace(/\bwin\s*\(?\d*\)?\s*free tickets?/gi, ""));
    if (!give && !free) continue;
    if (/drinks? free|free drinks?|open bar/i.test(text) && !/free (entry|admission|rsvp|show|party)|no cover/i.test(text)) continue;
    if (NOT_A_PARTY.test(text.slice(0, 120))) continue;
    const postedET = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(p.posted_at));
    const date = dateFromPost(text, postedET);
    if (date && date < todayET()) continue;
    if (!date && Date.parse(p.posted_at) < Date.now() - 3 * 86400_000) continue;
    const freeBit = text.match(/free[^.!|🎟️]{0,70}|no cover[^.!|]{0,40}|complimentary entry[^.!|]{0,60}/i)?.[0] ?? "";
    const kind: Kind = free ? (/no cover/i.test(freeBit) ? "no_cover" : /rsvp/i.test(freeBit) ? "free_rsvp" : "free_entry") : "giveaway";
    out.push({
      key: `instagram:${p.media_id}`, source: "instagram", kind,
      title: clip(oneLine(String(p.caption ?? p.ocr_text ?? "")), 140) || `@${p.handle} post`,
      venue: a?.name ?? `@${p.handle}`, city: null, region, event_date: date, start_label: null,
      cutoff: kind === "giveaway" ? null : cutoffOf(freeBit),
      restrictions: kind === "giveaway" ? ["enter on the post"] : restrictionsOf(freeBit + " " + text.slice(0, 300)),
      status: "unknown", price_note: kind === "giveaway" ? "ticket giveaway" : clip(freeBit, 80), url: p.permalink,
    });
  }
  return out;
}

// ---------- save + push ----------
async function save(finds: Find[]) {
  const keys = finds.map((f) => f.key);
  const { data: prev } = keys.length
    ? await db.from("free_finds").select("key, status").in("key", keys)
    : { data: [] as { key: string; status: string }[] };
  const before = new Map((prev ?? []).map((r) => [r.key, r.status]));
  const now = new Date().toISOString();
  let added = 0, changed = 0;
  for (const f of finds) {
    if (f.kind === "free_entry" && f.restrictions.includes("RSVP")) f.kind = "free_rsvp";
    const was = before.get(f.key);
    const row: Record<string, unknown> = { ...f, drop_id: f.drop_id ?? null, last_seen_at: now };
    if (was === undefined) { added++; row.first_seen_at = now; row.status_changed_at = now; }
    else if (was !== f.status) { changed++; row.status_changed_at = now; }
    const { error } = await db.from("free_finds").upsert(row, { onConflict: "key" });
    if (error) throw new Error(error.message);
  }
  // Old rows go after the show has passed.
  await db.from("free_finds").delete().lt("event_date", todayET(-2));
  await db.from("free_finds").delete().is("event_date", null).lt("last_seen_at", new Date(Date.now() - 4 * 86400_000).toISOString());
  return { added, changed };
}

async function pushNew(dry: boolean) {
  const { data: cfg } = await db.from("free_config").select("*").eq("id", 1).single();
  if (!cfg?.push_enabled) return { pushed: 0, why: "off" };
  const h = hourET();
  if (h < cfg.push_from_hour || h >= cfg.push_until_hour) return { pushed: 0, why: "quiet hours" };
  const { data: rows } = await db.from("free_finds").select("id, source, kind, title, venue, event_date, cutoff, restrictions, region, status")
    .is("pushed_at", null).in("region", cfg.push_regions).in("kind", ["free_tier", "free_rsvp", "free_entry", "no_cover"])
    .neq("status", "gone").gte("event_date", todayET()).lte("event_date", todayET(cfg.push_days_ahead))
    .order("event_date").limit(5);
  if (!rows?.length) return { pushed: 0 };
  const day = (d: string) => d === todayET() ? "tonight" : d === todayET(1) ? "tomorrow" :
    new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  const line = (r: any) => {
    const name = clip(r.source === "instagram" ? String(r.venue) : String(r.title), 44);
    const rs: string[] = (r.restrictions ?? []).filter((x: string) => x !== "RSVP");
    const what = (r.kind === "free_tier" ? "$0 tickets open" : r.kind === "no_cover" ? "no cover" : "free") +
      (r.cutoff ? ` ${r.cutoff}` : "") + ((r.restrictions ?? []).includes("RSVP") ? " w/ RSVP" : "") + (rs.length ? ` (${rs.join(", ")})` : "");
    return `${name}, ${day(r.event_date)}: ${what}`;
  };
  const note = {
    title: rows.length === 1 ? `$0 way in: ${clip(rows[0].venue ?? rows[0].title, 40)}` : `${rows.length} $0 ways in near you`,
    body: rows.map(line).join("\n"),
    url: "/app/",
    tag: "free-finds",
  };
  if (dry) return { pushed: 0, would_push: note };
  const { data: keys } = await db.from("app_push_config").select("vapid_public, vapid_private, subject").eq("id", 1).single();
  if (!keys) return { pushed: 0, why: "no push keys" };
  webpush.setVapidDetails(keys.subject, keys.vapid_public, keys.vapid_private);
  const { data: subs } = await db.from("app_push_subs").select("id, endpoint, p256dh, auth");
  let sent = 0;
  for (const s of subs ?? []) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(note), { TTL: 6 * 3600 });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode ?? 0;
      if (code === 404 || code === 410) await db.from("app_push_subs").delete().eq("id", s.id);
    }
  }
  if (sent) await db.from("free_finds").update({ pushed_at: new Date().toISOString() }).in("id", rows.map((r) => r.id));
  return { pushed: sent, items: rows.length };
}

async function scan(dry: boolean) {
  const eb = await srcEventbrite();
  const [drops, ig] = await Promise.all([srcDrops(), srcInstagram()]);
  const all = [...eb.finds, ...drops, ...ig];
  const saved = await save(all);
  const push = await pushNew(dry);
  const result = {
    eventbrite_checked: eb.checked, eventbrite: eb.finds.length, drops: drops.length, instagram: ig.length,
    ...saved, push, errors: eb.errors,
  };
  await db.from("free_runs").insert({ result });
  await db.from("free_runs").delete().lt("ran_at", new Date(Date.now() - 14 * 86400_000).toISOString());
  return result;
}

async function expectedToken(): Promise<string | null> {
  const { data } = await db.from("notif_config").select("token").eq("id", 1).maybeSingle();
  return data?.token ?? null;
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "";
  const want = await expectedToken();
  const got = (req.headers.get("x-everydrop-token") ?? "").trim();
  if (!want || got !== want) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  try {
    if (action === "scan" && req.method === "POST") return Response.json({ ok: true, ...(await scan(url.searchParams.get("dry") === "1")) });
    if (action === "list" && req.method === "GET") {
      const { data } = await db.from("free_finds").select("*").neq("status", "gone")
        .or(`event_date.gte.${todayET()},event_date.is.null`).order("event_date", { ascending: true, nullsFirst: false }).limit(200);
      return Response.json({ ok: true, finds: data ?? [] });
    }
    return Response.json({ ok: false, error: "unknown action" }, { status: 400 });
  } catch (e) {
    return Response.json({ ok: false, error: String((e as Error).message) }, { status: 500 });
  }
});
