#!/usr/bin/env node
/**
 * RobinReach MCP driver: a zero-dependency MCP client for the RobinReach
 * Streamable-HTTP endpoint (POST /mcp/v1/messages, JSON-RPC 2.0).
 *
 * It is two things at once:
 *   1. A connection doctor a user (or support) runs to prove their API key,
 *      plan and endpoint actually work before blaming Claude.
 *   2. A tool-call harness for driving RobinReach without an MCP client.
 *
 * Usage (D=~/.claude/skills/robinreach/driver.mjs after installing):
 *
 *   export ROBINREACH_API_KEY=...        # from the Integrations page in RobinReach
 *   export ROBINREACH_URL=https://host   # only for self-hosted or staging
 *
 *   node $D doctor                       # end-to-end health check
 *   node $D tools [substring]            # list the available tools
 *   node $D schema <tool>                # one tool's input schema
 *   node $D call <tool> '<json>'         # call a tool, print the result
 *   node $D instructions                 # server instructions from initialize
 */

const BASE = (process.env.ROBINREACH_URL || "https://robinreach.com").replace(/\/$/, "");
const KEY = process.env.ROBINREACH_API_KEY || "";
const ENDPOINT = `${BASE}/mcp/v1/messages`;

const C = { r: "\x1b[31m", g: "\x1b[32m", y: "\x1b[33m", d: "\x1b[2m", b: "\x1b[1m", x: "\x1b[0m" };
const ok = (m) => console.log(`${C.g}PASS${C.x} ${m}`);
const bad = (m) => console.log(`${C.r}FAIL${C.x} ${m}`);
const warn = (m) => console.log(`${C.y}WARN${C.x} ${m}`);

let _id = 0;

/** One JSON-RPC round trip. Returns {result} or {error} or throws on transport. */
async function rpc(method, params = {}) {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      // The server also accepts ?api_key=... but some clients strip query
      // strings from the configured URL: the Bearer header always survives.
      Authorization: `Bearer ${KEY}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++_id, method, params }),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`HTTP ${res.status}: non-JSON body: ${text.slice(0, 300)}`);
  }
  return { status: res.status, json };
}

/** Calls a tool and unwraps MCP content blocks back into plain data. */
async function callTool(name, args = {}) {
  const { json } = await rpc("tools/call", { name, arguments: args });
  if (json.error) return { error: json.error };
  const blocks = json.result?.content || [];
  const isError = json.result?.isError === true;
  // Image blocks come back as base64; summarise rather than dumping megabytes.
  const out = blocks.map((b) =>
    b.type === "image"
      ? { image: `<${b.mimeType}, ${Math.round((b.data?.length || 0) * 0.75 / 1024)}KB base64>` }
      : safeParse(b.text)
  );
  return { isError, data: out.length === 1 ? out[0] : out };
}

function safeParse(t) {
  try { return JSON.parse(t); } catch { return t; }
}

function requireKey() {
  if (!KEY) {
    bad("ROBINREACH_API_KEY is not set.");
    console.log(`${C.d}  Get one from the Integrations page in RobinReach (sidebar > Integrations).${C.x}`);
    process.exit(1);
  }
}

// ── doctor ────────────────────────────────────────────────────────────────
async function doctor() {
  console.log(`${C.b}RobinReach MCP doctor${C.x} ${C.d}${ENDPOINT}${C.x}\n`);
  requireKey();
  let failed = 0;

  // 1. Reachability + auth + plan gate, all reported distinctly. The server
  //    returns 401 for a bad key and 403 for a plan that lacks MCP access:
  //    two very different fixes, so never collapse them into "cannot connect".
  let init;
  try {
    init = await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "robinreach-doctor", version: "1.0" },
    });
  } catch (e) {
    bad(`Cannot reach ${ENDPOINT}: ${e.message}`);
    process.exit(1);
  }

  if (init.status === 401) {
    bad("401 Unauthorized: the API key is wrong, revoked, or from another account.");
    console.log(`${C.d}  Regenerate it on the Integrations page in RobinReach (sidebar > Integrations).${C.x}`);
    process.exit(1);
  }
  if (init.status === 403) {
    bad("403 Forbidden: this plan does not include MCP access.");
    console.log(`${C.d}  ${init.json?.error?.message || ""}${C.x}`);
    process.exit(1);
  }
  const r = init.json.result;
  if (!r) { bad(`initialize returned no result: ${JSON.stringify(init.json).slice(0, 300)}`); process.exit(1); }
  ok(`initialize: ${r.serverInfo?.name} v${r.serverInfo?.version}, protocol ${r.protocolVersion}`);
  ok(`instructions: ${r.instructions?.length || 0} chars of server guidance`);

  // 2. ping: clients send this as a keepalive; a 404/500 here makes some
  //    clients drop the connection mid-session.
  const p = await rpc("ping");
  p.json.result !== undefined ? ok("ping") : (bad(`ping: ${JSON.stringify(p.json)}`), failed++);

  // 3. tools/list
  const tl = await rpc("tools/list");
  const tools = tl.json.result?.tools || [];
  tools.length ? ok(`tools/list: ${tools.length} tools`) : (bad("tools/list returned nothing"), failed++);

  // 4. A real read call. account_status is the session-opening tool and proves
  //    the key maps to a company with brands attached.
  const st = await callTool("account_status");
  if (st.error || st.isError) {
    bad(`account_status: ${JSON.stringify(st.error || st.data).slice(0, 300)}`);
    failed++;
  } else {
    const d = st.data || {};
    const brands = d.brands || d.account?.brands || [];
    ok(`account_status: plan "${d.plan?.name || d.plan || "?"}", ${brands.length} brand(s)`);
    for (const b of brands.slice(0, 10)) {
      console.log(`${C.d}     brand ${b.id}  ${b.name}${C.x}`);
    }
    if (brands.length > 1) warn("Multiple brands: always pass brand_id on every call.");
  }

  // 5. Profiles: an account with zero connected profiles can authenticate
  //    perfectly and still fail every posts_* call, which reads as "the
  //    connector is broken". Call it out here instead.
  const pr = await callTool("account_profiles");
  const profiles = Array.isArray(pr.data) ? pr.data : (pr.data?.profiles || pr.data?.social_profiles || []);
  if (pr.error || pr.isError) {
    warn(`account_profiles: ${JSON.stringify(pr.error || pr.data).slice(0, 200)}`);
  } else if (!profiles.length) {
    warn("No connected social profiles: posts_create will fail until one is connected.");
  } else {
    ok(`account_profiles: ${profiles.length} connected profile(s)`);
    for (const s of profiles.slice(0, 12)) {
      console.log(`${C.d}     #${s.id} ${s.platform || s.provider}: ${s.name || s.username}${C.x}`);
    }
  }

  // 6. The GET on the same URL must be a clean 405. Returning a stream that
  //    closes immediately makes ChatGPT Connectors reconnect in a tight loop.
  const g = await fetch(ENDPOINT, { method: "GET", headers: { Authorization: `Bearer ${KEY}` } });
  g.status === 405
    ? ok("GET /mcp/v1/messages: 405 (correct: no server-initiated stream)")
    : warn(`GET returned ${g.status}, expected 405: clients may reconnect in a loop`);

  console.log(`\n${failed ? C.r + "doctor: " + failed + " check(s) failed" : C.g + "doctor: all checks passed"}${C.x}`);
  process.exit(failed ? 1 : 0);
}

// ── main ──────────────────────────────────────────────────────────────────
const [cmd, ...rest] = process.argv.slice(2);

if (cmd === "doctor" || !cmd) {
  await doctor();
} else if (cmd === "tools") {
  requireKey();
  const { json } = await rpc("tools/list");
  const filter = rest[0];
  const tools = (json.result?.tools || []).filter((t) => !filter || t.name.includes(filter));
  for (const t of tools) console.log(`${C.b}${t.name}${C.x}\n${C.d}  ${t.description}${C.x}`);
  console.log(`\n${tools.length} tool(s)`);
} else if (cmd === "schema") {
  requireKey();
  const { json } = await rpc("tools/list");
  const t = (json.result?.tools || []).find((x) => x.name === rest[0]);
  if (!t) { bad(`No such tool: ${rest[0]}`); process.exit(1); }
  console.log(JSON.stringify(t, null, 2));
} else if (cmd === "instructions") {
  requireKey();
  const { json } = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "d", version: "1" } });
  console.log(json.result?.instructions || JSON.stringify(json));
} else if (cmd === "call") {
  requireKey();
  const [name, argsJson] = rest;
  if (!name) { bad("usage: node driver.mjs call <tool> '<json args>'"); process.exit(1); }
  let args = {};
  if (argsJson) {
    try { args = JSON.parse(argsJson); }
    catch (e) { bad(`args must be valid JSON: ${e.message}`); process.exit(1); }
  }
  const out = await callTool(name, args);
  console.log(JSON.stringify(out.data ?? out.error, null, 2));
  if (out.isError || out.error) process.exit(1);
} else {
  console.log("usage: node driver.mjs [doctor|tools [filter]|schema <tool>|call <tool> '<json>'|instructions]");
  process.exit(1);
}
