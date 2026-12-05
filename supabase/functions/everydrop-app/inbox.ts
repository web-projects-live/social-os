// Comments and DM alerts for the everydrop app (read-only: nothing here replies, likes or sends).
//
// commentPosts(): post comments from RobinReach's inbox, grouped by post, read live (never stored).
// checkInbox():   every few minutes, one push per conversation or post that got something new from
//                 someone else. inbox_seen keeps only a hash of each comment/message id, never text.
// RobinReach shape (seen Dec 5): comments_list threads {thread_id, kind: "comments" | "message",
// platform, profile_name, post_external_id, post_preview, recent_comments[] | recent_messages[]};
// a comment {external_id, author, content, incoming, posted_at}; a DM also has from "person" | "account".
// The account's own comments can come back with incoming: true, so the author is checked too.
// TikTok comments and DMs don't come through RobinReach's inbox.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.49.4";
import { hashText, rrBrandArgs, rrTool } from "./dms.ts";

type Note = { title: string; body: string; url: string; tag: string };
export type Comment = { id: string; author: string; text: string; at: string | null; mine: boolean };
export type PostComments = { key: string; platform: string; preview: string; comments: Comment[]; last_in_at: string | null; new_count: number };

const clip = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const OWN = new Set(["everydroplive", "every drop", "everydrop"]);
const NEW_MS = 24 * 3600_000;
const PUSH_MAX_AGE_MS = 6 * 3600_000;

const isMine = (c: any, t: any) => {
  const a = String(c?.author ?? "").replace(/^@/, "").toLowerCase();
  return c?.incoming === false || String(c?.from ?? "").toLowerCase() === "account" ||
    a === String(t?.profile_name ?? "").toLowerCase() || OWN.has(a);
};
const network = (p: string) => /insta/.test(p) ? "Instagram" : /face/.test(p) ? "Facebook" : /tiktok/.test(p) ? "TikTok" : (p || "Social");

export async function inboxRaw() {
  return await rrTool("comments_list", { limit: 50, ...(await rrBrandArgs()) });
}
const threadsOf = (raw: any): any[] => Array.isArray(raw?.threads) ? raw.threads : [];

export function commentPosts(raw: any): PostComments[] {
  const by = new Map<string, PostComments>();
  for (const t of threadsOf(raw)) {
    if (t.kind !== "comments") continue;
    const key = String(t.post_external_id ?? `t${t.thread_id}`);
    const p = by.get(key) ?? { key, platform: network(String(t.platform ?? "")), preview: "", comments: [], last_in_at: null, new_count: 0 };
    if (!p.preview && t.post_preview) p.preview = clip(t.post_preview, 140);
    const list: any[] = [...(t.recent_comments ?? [])];
    if (t.last_comment && !list.some((c) => c.external_id === t.last_comment.external_id)) list.push(t.last_comment);
    for (const c of list) {
      if (p.comments.some((x) => x.id === String(c.external_id))) continue;
      p.comments.push({ id: String(c.external_id ?? ""), author: clip(c.author, 60) || "Someone", text: clip(c.content, 600), at: c.posted_at ?? null, mine: isMine(c, t) });
    }
    by.set(key, p);
  }
  const out = [...by.values()];
  for (const p of out) {
    p.comments.sort((a, b) => Date.parse(a.at ?? "0") - Date.parse(b.at ?? "0"));
    const theirs = p.comments.filter((c) => !c.mine);
    p.last_in_at = theirs.length ? theirs[theirs.length - 1].at : null;
    p.new_count = theirs.filter((c) => c.at && Date.now() - Date.parse(c.at) < NEW_MS).length;
  }
  return out.sort((a, b) => Date.parse(b.last_in_at ?? b.comments.at(-1)?.at ?? "0") - Date.parse(a.last_in_at ?? a.comments.at(-1)?.at ?? "0"));
}

type Item = { hid: string; thread: string; kind: "comment" | "dm"; who: string; text: string; at: string | null; post: string; pkey: string };

async function incoming(raw: any): Promise<Item[]> {
  const out: Item[] = [];
  for (const t of threadsOf(raw)) {
    const dm = t.kind === "message";
    const list: any[] = [...(dm ? t.recent_messages ?? [] : t.recent_comments ?? [])];
    if (t.last_comment && !list.some((c) => c.external_id === t.last_comment.external_id)) list.push(t.last_comment);
    for (const c of list) {
      if (!c?.external_id || isMine(c, t)) continue;
      out.push({ hid: await hashText(String(c.external_id)), thread: String(t.thread_id), kind: dm ? "dm" : "comment",
        who: clip(c.author || t.commenter_name, 40) || "Someone",
        text: clip(c.content, 140) || ((c.attachments ?? []).length ? "sent an attachment" : ""),
        at: c.posted_at ?? null, post: dm ? "" : clip(t.post_preview, 50), pkey: String(t.post_external_id ?? t.thread_id) });
    }
  }
  return out;
}

// One push per conversation (DM) or post (comments) with something new since the last check.
export async function checkInbox(db: SupabaseClient, pushAll: (n: Note) => Promise<unknown>) {
  const items = await incoming(await inboxRaw());
  const { count } = await db.from("inbox_seen").select("id", { count: "exact", head: true });
  const { data: seenRows } = items.length
    ? await db.from("inbox_seen").select("id").in("id", items.map((i) => i.hid))
    : { data: [] as { id: string }[] };
  const seen = new Set((seenRows ?? []).map((r) => r.id));
  const fresh = items.filter((i) => !seen.has(i.hid));
  const first = !count; // first run: remember what's already there, push nothing
  if (fresh.length) {
    const { error } = await db.from("inbox_seen").upsert(fresh.map((i) => ({ id: i.hid, thread_id: i.thread, kind: i.kind, posted_at: i.at })), { onConflict: "id", ignoreDuplicates: true });
    if (error) throw new Error(error.message);
  }
  const out = { items: items.length, new: fresh.length, pushed: 0, seeded: first };
  if (!first) {
    const groups = new Map<string, Item[]>();
    for (const i of fresh) {
      if (!i.at || Date.now() - Date.parse(i.at) > PUSH_MAX_AGE_MS) continue;
      const k = i.kind === "dm" ? `dm-${i.thread}` : `cm-${i.pkey}`;
      groups.set(k, [...(groups.get(k) ?? []), i]);
    }
    for (const [k, g] of groups) {
      g.sort((a, b) => Date.parse(b.at ?? "0") - Date.parse(a.at ?? "0"));
      const top = g[0];
      const more = g.length > 1 ? ` (+${g.length - 1} more)` : "";
      const note: Note = top.kind === "dm"
        ? { title: `New DM from ${top.who}`, body: `${top.text}${more}`, url: "/app/?tab=dms", tag: `inbox-${k}` }
        : { title: g.length > 1 ? `${g.length} new comments` : `${top.who} commented`,
            body: `${g.length > 1 ? `${top.who}: ` : ""}${top.text}${top.post ? `\nOn: ${top.post}` : ""}`.slice(0, 280),
            url: "/app/?tab=comments", tag: `inbox-${k}` };
      await pushAll(note);
      out.pushed++;
    }
  }
  await db.from("inbox_seen").delete().lt("seen_at", new Date(Date.now() - 30 * 86400_000).toISOString());
  return out;
}
