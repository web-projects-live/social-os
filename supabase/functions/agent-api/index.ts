// agent-api: narrow, token-gated read/note endpoint for automated agent tasks.
//
// Authenticates header `x-agent-api-token` against Deno.env.get("AGENT_API_TOKEN")
// using constant-time comparison. Never exposes raw visitor hashes, salts,
// secret config tables, or private care/personal tables.
//
//   POST ?action=mail_notes_add   -> validates JSON object/array and calls rpc("mail_notes_add")
//   GET  ?action=upcoming_drops   -> future drops (limit 100) + active promo_events
//   GET  ?action=go_link_stats    -> go_links tap counts + traffic_insights summaries
//   GET  ?action=zoolu_pace       -> crew_deals + go_links matching zoolu with tap counts
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

const enc = new TextEncoder();
const ALLOWED_NOTE_KINDS = new Set(["sale", "xp", "festival", "code", "other"]);

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

function todayET(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);
}

async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  if (!a || !b) return false;
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const ba = new Uint8Array(da);
  const bb = new Uint8Array(db);
  let diff = a.length ^ b.length;
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

type MailNoteInput = {
  source: string;
  msg_id: string;
  received_at: string;
  kind: string;
  summary: string;
};

function parseMailNotesPayload(body: unknown): { items?: MailNoteInput[]; error?: string } {
  let rawItems: unknown[];
  if (Array.isArray(body)) {
    rawItems = body;
  } else if (isPlainObject(body)) {
    if ("items" in body) {
      if (!Array.isArray(body.items)) return { error: "`items` must be an array" };
      rawItems = body.items;
    } else {
      rawItems = [body];
    }
  } else {
    return { error: "JSON body must be an object or array" };
  }

  if (rawItems.length === 0) return { error: "at least one note item is required" };
  if (rawItems.length > 100) return { error: "maximum 100 items per request" };

  const items: MailNoteInput[] = [];
  for (let i = 0; i < rawItems.length; i++) {
    const item = rawItems[i];
    if (!isPlainObject(item)) return { error: `item[${i}] must be a JSON object` };

    const msgId = typeof item.msg_id === "string" ? item.msg_id.trim() : "";
    const summary = typeof item.summary === "string" ? item.summary.trim() : "";
    const receivedAt = typeof item.received_at === "string" ? item.received_at.trim() : "";
    if (!msgId) return { error: `item[${i}].msg_id must be a non-empty string` };
    if (!summary) return { error: `item[${i}].summary must be a non-empty string` };
    if (!receivedAt || !Number.isFinite(Date.parse(receivedAt))) {
      return { error: `item[${i}].received_at must be a valid ISO timestamp` };
    }

    const source = typeof item.source === "string" && item.source.trim()
      ? item.source.trim().slice(0, 40)
      : "disco";
    const kindRaw = typeof item.kind === "string" ? item.kind.trim().toLowerCase() : "other";
    const kind = ALLOWED_NOTE_KINDS.has(kindRaw) ? kindRaw : "other";

    items.push({
      source,
      msg_id: msgId.slice(0, 200),
      received_at: receivedAt,
      kind,
      summary: summary.slice(0, 300),
    });
  }
  return { items };
}

type TapAgg = {
  taps_total: number;
  taps_7d: number;
  taps_30d: number;
  last_tap_at: string | null;
};

async function aggregateGoTaps(codes?: string[]): Promise<Map<string, TapAgg>> {
  const map = new Map<string, TapAgg>();
  if (codes && codes.length === 0) return map;

  let query = supabase
    .from("site_hits")
    .select("go_code, at")
    .eq("kind", "go")
    .not("go_code", "is", null);

  if (codes) query = query.in("go_code", codes);

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  const now = Date.now();
  const cutoff7d = now - 7 * 86400_000;
  const cutoff30d = now - 30 * 86400_000;

  for (const row of data ?? []) {
    const code = String(row.go_code ?? "");
    if (!code) continue;
    const at = String(row.at ?? "");
    const ms = Date.parse(at);
    let agg = map.get(code);
    if (!agg) {
      agg = { taps_total: 0, taps_7d: 0, taps_30d: 0, last_tap_at: null };
      map.set(code, agg);
    }
    agg.taps_total++;
    if (Number.isFinite(ms)) {
      if (ms >= cutoff7d) agg.taps_7d++;
      if (ms >= cutoff30d) agg.taps_30d++;
      if (!agg.last_tap_at || at > agg.last_tap_at) agg.last_tap_at = at;
    }
  }
  return map;
}

Deno.serve(async (req) => {
  const expectedToken = (Deno.env.get("AGENT_API_TOKEN") ?? "").trim();
  const providedToken = (req.headers.get("x-agent-api-token") ?? "").trim();
  if (!(await constantTimeEqual(providedToken, expectedToken))) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }

  const action = new URL(req.url).searchParams.get("action") ?? "";

  try {
    if (action === "mail_notes_add") {
      if (req.method !== "POST") return json({ ok: false, error: "method not allowed" }, 405);
      let body: unknown;
      try {
        body = await req.json();
      } catch (_) {
        return json({ ok: false, error: "invalid JSON body" }, 400);
      }
      const parsed = parseMailNotesPayload(body);
      if (!parsed.items) return json({ ok: false, error: parsed.error ?? "invalid payload" }, 400);

      const { data, error } = await supabase.rpc("mail_notes_add", { p_items: parsed.items });
      if (error) throw new Error(error.message);
      return json({ ok: true, added: data ?? 0 });
    }

    if (action === "upcoming_drops") {
      if (req.method !== "GET") return json({ ok: false, error: "method not allowed" }, 405);
      const today = todayET();

      const [{ data: drops, error: dropsErr }, { data: promoEvents, error: promosErr }] = await Promise.all([
        supabase
          .from("drops")
          .select("id, title, artists, venue, city, region, event_date, end_date, start_label, kind, onsale_at, presale_at, presale_note, ticket_url, event_url, image_url, price_text, age, tags, sources, first_source")
          .or(`event_date.gte.${today},end_date.gte.${today}`)
          .order("event_date", { ascending: true })
          .limit(100),
        supabase
          .from("promo_events")
          .select("id, title, event_date, city, venue, ticket_url, promo_code, notes, active, created_at")
          .eq("active", true)
          .or(`event_date.is.null,event_date.gte.${today}`)
          .order("event_date", { ascending: true, nullsFirst: false })
          .limit(100),
      ]);

      if (dropsErr) throw new Error(dropsErr.message);
      if (promosErr) throw new Error(promosErr.message);
      return json({
        ok: true,
        as_of: today,
        drops: drops ?? [],
        promo_events: promoEvents ?? [],
      });
    }

    if (action === "go_link_stats") {
      if (req.method !== "GET") return json({ ok: false, error: "method not allowed" }, 405);

      const [{ data: goLinks, error: linksErr }, tapMap, { data: insights, error: insightsErr }] = await Promise.all([
        supabase
          .from("go_links")
          .select("code, label, channel, event_key, target_url, cost_cents, notes, active, created_at")
          .order("created_at", { ascending: true }),
        aggregateGoTaps(),
        supabase
          .from("traffic_insights")
          .select("week_start, summary, stats, created_at")
          .order("week_start", { ascending: false })
          .limit(8),
      ]);

      if (linksErr) throw new Error(linksErr.message);
      if (insightsErr) throw new Error(insightsErr.message);

      const links = (goLinks ?? []).map((l) => {
        const stats = tapMap.get(l.code) ?? { taps_total: 0, taps_7d: 0, taps_30d: 0, last_tap_at: null };
        return { ...l, ...stats };
      });

      return json({ ok: true, links, insights: insights ?? [] });
    }

    if (action === "zoolu_pace") {
      if (req.method !== "GET") return json({ ok: false, error: "method not allowed" }, 405);

      const [{ data: deals, error: dealsErr }, { data: goLinks, error: linksErr }] = await Promise.all([
        supabase
          .from("crew_deals")
          .select("id, title, place, starts, ends, drop_id, go_code, code, label, detail, verified_by, active, created_at")
          .or("go_code.ilike.zoolu%,go_code.in.(bio-zoolu,crew-zoolu,qr-zoolu),title.ilike.%zoolu%")
          .order("starts", { ascending: true }),
        supabase
          .from("go_links")
          .select("code, label, channel, event_key, target_url, cost_cents, notes, active, created_at")
          .or("code.ilike.zoolu%,code.in.(bio-zoolu,crew-zoolu,qr-zoolu)")
          .order("code", { ascending: true }),
      ]);

      if (dealsErr) throw new Error(dealsErr.message);
      if (linksErr) throw new Error(linksErr.message);

      const codes = [...new Set([
        ...(goLinks ?? []).map((l) => String(l.code)),
        ...(deals ?? []).map((d) => String(d.go_code)),
      ].filter(Boolean))];

      const tapMap = await aggregateGoTaps(codes);
      const links = (goLinks ?? []).map((l) => {
        const stats = tapMap.get(l.code) ?? { taps_total: 0, taps_7d: 0, taps_30d: 0, last_tap_at: null };
        return { ...l, ...stats };
      });
      const dealsWithTaps = (deals ?? []).map((d) => {
        const stats = tapMap.get(d.go_code) ?? { taps_total: 0, taps_7d: 0, taps_30d: 0, last_tap_at: null };
        return { ...d, ...stats };
      });

      let totalTaps = 0;
      let totalTaps7d = 0;
      let totalTaps30d = 0;
      for (const agg of tapMap.values()) {
        totalTaps += agg.taps_total;
        totalTaps7d += agg.taps_7d;
        totalTaps30d += agg.taps_30d;
      }

      return json({
        ok: true,
        summary: {
          total_taps: totalTaps,
          taps_7d: totalTaps7d,
          taps_30d: totalTaps30d,
        },
        deals: dealsWithTaps,
        links,
      });
    }

    return json({ ok: false, error: "unknown action" }, 404);
  } catch (e) {
    return json({ ok: false, error: String((e as Error).message ?? e).slice(0, 200) }, 500);
  }
});
