// everydrop Crew Ticket Drops API (migration 057_giveaways.sql).
//
// Public endpoints (CORS-protected, no auth):
//   GET  ?action=active                        -> active giveaway metadata (zero PII)
//   POST ?action=enter                         -> submit one entry {slug, contact_method, contact_value, display_name?, is_age_confirmed, via?, website?}
//   POST ?action=wish                          -> optional custom alert/feature suggestion {slug?, request_text, website?}
//
// Operator / pg_cron endpoints (header x-everydrop-token = notif_config.token):
//   POST ?action=tick                          -> auto-draw due giveaways + auto-purge past-show entries
//   GET  ?action=status&slug=...               -> live count, status, and winner (until purged)
//   POST ?action=draw  {slug, force?}          -> manually draw a giveaway
//   POST ?action=purge {slug}                  -> manually purge all entries + winner_info immediately
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const env = (k: string) => Deno.env.get(k) ?? "";
const SITE = "https://everydroplive.com";
const RR_ALERTS_URL = `${env("SUPABASE_URL")}/functions/v1/rr-alerts?action=notify`;
const NOTIFY_EMAIL = "john@everydroplive.com";

const ORIGINS = new Set([SITE, "https://www.everydroplive.com"]);
function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ORIGINS.has(o) ? o : SITE,
    "Access-Control-Allow-Headers": "content-type, x-everydrop-token",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}
const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), "content-type": "application/json", "cache-control": "no-store" },
  });

const clip = (s: unknown, n: number) => (s == null ? "" : String(s).replace(/\s+/g, " ").trim().slice(0, n));
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

function safeEq(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function everydropToken(): Promise<string> {
  const { data } = await db.from("notif_config").select("token").eq("id", 1).maybeSingle();
  return data?.token ?? "";
}

async function tokenOk(req: Request): Promise<boolean> {
  const want = await everydropToken();
  return !!want && safeEq(req.headers.get("x-everydrop-token") ?? "", want);
}

const METHODS = new Set(["phone", "instagram", "radiate", "email", "other"]);

function normalizeContact(method: string, raw: string): { clean: string; norm: string } | { error: string } {
  const v = clip(raw, 120);
  if (!v) return { error: "Drop a way for me to reach you if you win." };

  if (method === "phone") {
    const d = v.replace(/\D/g, "");
    if (d.length < 10) return { error: "Enter a valid phone number (at least 10 digits)." };
    const n = d.length > 10 && d[0] === "1" ? d.slice(1, 11) : d.slice(-10);
    const clean = `(${n.slice(0, 3)}) ${n.slice(3, 6)}-${n.slice(6)}`;
    return { clean, norm: `phone:+1${n}` };
  }

  if (method === "instagram") {
    const h = v.replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/\/.*$/, "").replace(/^@+/, "").trim();
    if (!/^[a-zA-Z0-9._]{1,30}$/.test(h)) return { error: "Enter a valid Instagram handle (like @yourname)." };
    return { clean: `@${h}`, norm: `ig:${h.toLowerCase()}` };
  }

  if (method === "radiate") {
    const h = v.replace(/^@+/, "").trim();
    if (h.length < 2 || h.length > 60) return { error: "Enter your Radiate username." };
    return { clean: h, norm: `radiate:${h.toLowerCase()}` };
  }

  if (method === "email") {
    const e = v.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return { error: "Enter a valid email address." };
    return { clean: e, norm: `email:${e}` };
  }

  // "other" (Snapchat, Discord, TikTok, etc.)
  if (v.length < 3) return { error: "Tell me the app + handle so I can actually reach you." };
  return { clean: v, norm: `other:${v.toLowerCase()}` };
}

function cryptoShuffle<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    const j = buf[0] % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

async function notifyPhone(title: string, body: string, tag: string, url = `${SITE}/giveaway`) {
  try {
    const tok = await everydropToken();
    if (!tok) return;
    await fetch(RR_ALERTS_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-everydrop-token": tok },
      body: JSON.stringify({ title, body, url, tag }),
    });
  } catch (e) {
    console.error("push notify failed:", e);
  }
}

async function sendEmail(subject: string, text: string, html: string) {
  const key = env("RESEND_API_KEY");
  if (!key) {
    console.warn("RESEND_API_KEY not set; skipping giveaway email");
    return false;
  }
  const { data: cfg } = await db.from("crew_app_config").select("mail_from, mail_reply_to").eq("id", 1).maybeSingle();
  const from = cfg?.mail_from || "everydrop <drops@everydroplive.com>";
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [NOTIFY_EMAIL], subject, text, html }),
  });
  if (!res.ok) {
    console.error("resend error:", res.status, await res.text().catch(() => ""));
    return false;
  }
  return true;
}

type GiveawayRow = {
  id: number;
  slug: string;
  title: string;
  event_name: string;
  venue: string;
  city: string;
  event_date: string;
  ticket_count: number;
  winner_count: number;
  min_age: number;
  cutoff_at: string;
  draws_at: string;
  purge_after: string;
  status: string;
  entry_count: number;
};

type EntryRow = {
  id: number;
  contact_method: string;
  contact_value: string;
  display_name: string | null;
  created_at: string;
};

async function drawGiveaway(g: GiveawayRow, force = false) {
  const now = new Date();
  if (!force && new Date(g.draws_at) > now) {
    return { slug: g.slug, skipped: "not_due_yet" };
  }

  // Atomically claim the draw so concurrent ticks can never double-draw.
  const { data: locked, error: lockErr } = await db
    .from("giveaways")
    .update({ status: "drawn", drawn_at: now.toISOString() })
    .eq("id", g.id)
    .in("status", ["open", "closed"])
    .select("*")
    .maybeSingle();

  if (lockErr || !locked) {
    return { slug: g.slug, skipped: "already_drawn" };
  }

  const { data: entries, error: entErr } = await db
    .from("giveaway_entries")
    .select("id, contact_method, contact_value, display_name, created_at")
    .eq("giveaway_id", g.id);

  if (entErr) throw entErr;
  const list = (entries ?? []) as EntryRow[];
  const shuffled = cryptoShuffle(list);
  const winners = shuffled.slice(0, Math.max(1, g.winner_count));
  const backups = shuffled.slice(Math.max(1, g.winner_count), Math.max(1, g.winner_count) + 2);

  const fmt = (e: EntryRow) => ({
    name: e.display_name || "No name given",
    method: e.contact_method,
    contact: e.contact_value,
    entered_at: e.created_at,
  });

  const winnerInfo = {
    drawn_at: now.toISOString(),
    total_entries: list.length,
    winners: winners.map(fmt),
    backups: backups.map(fmt),
  };

  await db
    .from("giveaways")
    .update({ entry_count: list.length, winner_info: winnerInfo })
    .eq("id", g.id);

  if (winners.length === 0) {
    await notifyPhone(
      `${g.event_name} giveaway closed`,
      `Midnight drawing ran for ${g.event_name} (${g.venue}), but there were 0 entries.`,
      `giveaway-draw-${g.slug}`,
    );
    await sendEmail(
      `[Crew Ticket Drops] ${g.event_name} drawing complete (0 entries)`,
      `The midnight drawing for ${g.event_name} at ${g.venue} ran, but there were 0 entries.`,
      `<p>The midnight drawing for <b>${esc(g.event_name)}</b> at ${esc(g.venue)} ran, but there were 0 entries.</p>`,
    );
    return { slug: g.slug, drawn: true, total_entries: 0, winners: [] };
  }

  const w = fmt(winners[0]);
  const pushBody = `Winner (${list.length} entries): ${w.name} — ${w.method}: ${w.contact}. Backups emailed to john@everydroplive.com.`;
  await notifyPhone(`🎟️ ${g.event_name} winner picked!`, pushBody, `giveaway-draw-${g.slug}`);

  const lines = [
    `Crew Ticket Drops — Midnight Drawing Result`,
    `Event: ${g.event_name} at ${g.venue} (${g.event_date})`,
    `Prize: ${g.ticket_count} tickets to ${g.winner_count} winner`,
    `Total entries: ${list.length}`,
    ``,
    `WINNER:`,
    `  Name: ${w.name}`,
    `  Reach via: ${w.method.toUpperCase()} -> ${w.contact}`,
    ``,
    backups.length ? `BACKUP RUNNERS-UP (if winner doesn't reply in time):` : `No backup entries.`,
    ...backups.map((b, i) => {
      const fb = fmt(b);
      return `  #${i + 1}: ${fb.name} — ${fb.method.toUpperCase()}: ${fb.contact}`;
    }),
    ``,
    `Privacy reminder: All ${list.length} entrant records + winner info will be automatically deleted after the show (${g.purge_after}).`,
  ];

  const html = `
    <div style="font:15px/1.6 system-ui,-apple-system,sans-serif;color:#111;max-width:560px">
      <h2 style="margin:0 0 8px">🎟️ ${esc(g.event_name)} — Winner Picked!</h2>
      <p style="margin:0 0 16px;color:#555">${esc(g.venue)} · ${esc(g.event_date)} · ${g.ticket_count} tickets · <b>${list.length} total entries</b></p>
      <div style="background:#f4f8ff;border:1px solid #cfe0ff;border-radius:10px;padding:16px;margin-bottom:16px">
        <div style="font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#4a6fa5;font-weight:700">Winner</div>
        <div style="font-size:18px;font-weight:700;margin-top:4px">${esc(w.name)}</div>
        <div style="font-size:16px;margin-top:4px"><b>${esc(w.method.toUpperCase())}:</b> ${esc(w.contact)}</div>
      </div>
      ${backups.length ? `
        <h3 style="margin:16px 0 6px;font-size:14px">Backup runners-up (if winner doesn't respond):</h3>
        <ol style="margin:0;padding-left:20px">
          ${backups.map((b) => { const fb = fmt(b); return `<li>${esc(fb.name)} — <b>${esc(fb.method.toUpperCase())}:</b> ${esc(fb.contact)}</li>`; }).join("")}
        </ol>
      ` : ""}
      <p style="margin-top:20px;font-size:13px;color:#666">All entrant contact records will be automatically deleted after the show (${esc(g.purge_after)}).</p>
    </div>
  `;

  await sendEmail(`[Crew Ticket Drops] Winner picked: ${g.event_name} (${list.length} entries)`, lines.join("\n"), html);
  return { slug: g.slug, drawn: true, total_entries: list.length, winner: w, backup_count: backups.length };
}

async function purgeGiveaway(g: GiveawayRow) {
  const { count } = await db
    .from("giveaway_entries")
    .delete({ count: "exact" })
    .eq("giveaway_id", g.id);

  await db
    .from("giveaways")
    .update({ status: "purged", winner_info: null, purged_at: new Date().toISOString() })
    .eq("id", g.id);

  const n = count ?? 0;
  await notifyPhone(
    `${g.event_name} entrant data deleted`,
    `Auto-purge complete: ${n} contact record${n === 1 ? "" : "s"} permanently wiped from Supabase.`,
    `giveaway-purge-${g.slug}`,
  );
  return { slug: g.slug, purged: true, deleted_entries: n };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "active";

  try {
    // Public: active giveaway details
    if (req.method === "GET" && action === "active") {
      const slug = clip(url.searchParams.get("slug"), 80);
      let q = db
        .from("giveaways")
        .select("slug, title, event_name, venue, city, event_date, ticket_count, winner_count, min_age, cutoff_at, draws_at, status, entry_count")
        .eq("active", true);
      q = slug ? q.eq("slug", slug) : q.order("created_at", { ascending: false }).limit(1);
      const { data, error } = await q.maybeSingle();
      if (error) throw error;
      if (!data) return json(req, { ok: true, giveaway: null });

      const now = Date.now();
      const isClosed = data.status !== "open" || now > Date.parse(data.cutoff_at);
      return json(req, { ok: true, giveaway: { ...data, is_closed: isClosed } });
    }

    // Public: enter giveaway
    if (req.method === "POST" && action === "enter") {
      const body = await req.json().catch(() => ({}));
      if (clip(body.website, 10)) return json(req, { ok: true, already_entered: false }); // honeypot

      const slug = clip(body.slug, 80);
      const method = clip(body.contact_method, 20).toLowerCase();
      const displayName = clip(body.display_name, 60) || null;
      const via = clip(body.via, 40) || null;

      if (!METHODS.has(method)) return json(req, { ok: false, error: "Pick how you want me to reach you." }, 400);
      if (body.is_age_confirmed !== true) return json(req, { ok: false, error: "Please confirm you meet the age requirement for this show." }, 400);

      const normRes = normalizeContact(method, body.contact_value);
      if ("error" in normRes) return json(req, { ok: false, error: normRes.error }, 400);

      let q = db.from("giveaways").select("*").eq("active", true);
      q = slug ? q.eq("slug", slug) : q.order("created_at", { ascending: false }).limit(1);
      const { data: g, error: gErr } = await q.maybeSingle();
      if (gErr) throw gErr;
      if (!g) return json(req, { ok: false, error: "No active giveaway right now." }, 404);

      if (g.status !== "open" || Date.now() > Date.parse(g.cutoff_at)) {
        return json(req, { ok: false, closed: true, error: "Entries for this drop have closed — drawing is underway!" }, 409);
      }

      const { error: insErr } = await db.from("giveaway_entries").insert({
        giveaway_id: g.id,
        contact_method: method,
        contact_value: normRes.clean,
        contact_norm: normRes.norm,
        display_name: displayName,
        is_age_confirmed: true,
        via,
      });

      if (insErr) {
        if (insErr.code === "23505") {
          return json(req, {
            ok: true,
            already_entered: true,
            draws_at: g.draws_at,
            event_name: g.event_name,
            message: "You're already in the drawing! Good luck.",
          });
        }
        throw insErr;
      }

      // Refresh count
      const { count } = await db
        .from("giveaway_entries")
        .select("id", { count: "exact", head: true })
        .eq("giveaway_id", g.id);

      const newCount = count ?? (g.entry_count + 1);
      await db.from("giveaways").update({ entry_count: newCount }).eq("id", g.id);

      return json(req, {
        ok: true,
        already_entered: false,
        entry_count: newCount,
        draws_at: g.draws_at,
        event_name: g.event_name,
      });
    }

    // Public: custom feature/alert request ("what should I add to the plan?")
    if (req.method === "POST" && action === "wish") {
      const body = await req.json().catch(() => ({}));
      if (clip(body.website, 10)) return json(req, { ok: true });
      const text = clip(body.request_text, 400);
      if (text.length < 3) return json(req, { ok: false, error: "Type a quick note first!" }, 400);

      const slug = clip(body.slug, 80) || null;
      const { error } = await db.from("crew_feature_requests").insert({
        source: "giveaway",
        giveaway_slug: slug,
        request_text: text,
      });
      if (error) throw error;

      await notifyPhone("💡 New crew alert idea", text.slice(0, 140), "crew-wish");
      return json(req, { ok: true });
    }

    // Operator / cron routes below require x-everydrop-token
    if (!(await tokenOk(req))) return json(req, { ok: false, error: "unauthorized" }, 401);

    if (req.method === "POST" && action === "tick") {
      const nowIso = new Date().toISOString();
      const { data: dueDraw } = await db
        .from("giveaways")
        .select("*")
        .in("status", ["open", "closed"])
        .lte("draws_at", nowIso);

      const drawn = [];
      for (const g of (dueDraw ?? []) as GiveawayRow[]) {
        drawn.push(await drawGiveaway(g, false));
      }

      const { data: duePurge } = await db
        .from("giveaways")
        .select("*")
        .is("purged_at", null)
        .lte("purge_after", nowIso);

      const purged = [];
      for (const g of (duePurge ?? []) as GiveawayRow[]) {
        purged.push(await purgeGiveaway(g));
      }

      return json(req, { ok: true, drawn, purged });
    }

    if (req.method === "GET" && action === "status") {
      const slug = clip(url.searchParams.get("slug"), 80);
      let q = db.from("giveaways").select("*");
      q = slug ? q.eq("slug", slug) : q.order("created_at", { ascending: false }).limit(5);
      const { data, error } = await q;
      if (error) throw error;
      return json(req, { ok: true, giveaways: data });
    }

    if (req.method === "POST" && action === "draw") {
      const body = await req.json().catch(() => ({}));
      const slug = clip(body.slug, 80);
      let q = db.from("giveaways").select("*");
      q = slug ? q.eq("slug", slug) : q.eq("active", true).order("created_at", { ascending: false }).limit(1);
      const { data: g, error } = await q.maybeSingle();
      if (error || !g) return json(req, { ok: false, error: "not_found" }, 404);
      const res = await drawGiveaway(g as GiveawayRow, Boolean(body.force));
      return json(req, { ok: true, result: res });
    }

    if (req.method === "POST" && action === "purge") {
      const body = await req.json().catch(() => ({}));
      const slug = clip(body.slug, 80);
      let q = db.from("giveaways").select("*");
      q = slug ? q.eq("slug", slug) : q.eq("active", true).order("created_at", { ascending: false }).limit(1);
      const { data: g, error } = await q.maybeSingle();
      if (error || !g) return json(req, { ok: false, error: "not_found" }, 404);
      const res = await purgeGiveaway(g as GiveawayRow);
      return json(req, { ok: true, result: res });
    }

    return json(req, { ok: false, error: "unknown_action" }, 404);
  } catch (e) {
    console.error("giveaway error:", e);
    return json(req, { ok: false, error: "Something went wrong — please try again." }, 500);
  }
});
