// everydrop app: shows John's daily digest and manages morning push alerts.
// The digest is fetched at runtime with his private key; nothing private is in this file.
(() => {
  const API = 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/everydrop-app';
  const VAPID = 'BMdsb9Hrjgv2WZ3uGubZtGBwKbxsYlhHaN1XwCsgTWxJ3Ke01Hq_bkZbyVsI1vqfapF1jPbqzXI882Y91Xiehv8';
  const $ = (id) => document.getElementById(id);
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
    del(k) { try { localStorage.removeItem(k); } catch (_) {} },
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const URL_RE = /https?:\/\/[^\s<>"']+/g;
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (_) { return 'link'; } };
  // Tracked link row: what people did after landing on the site, with rates per tap.
  const linkRates = (l) => {
    if (host(l.target_url) !== 'everydroplive.com') return '';
    const pct = (n) => (l.taps ? ` (${Math.min(100, Math.round((n / l.taps) * 100))}%)` : '');
    return ` · ${l.ticket_clicks} to tickets${pct(l.ticket_clicks)} · ${l.signups} joined${pct(l.signups)}`;
  };
  const linkify = (s) => esc(s).replace(/https?:\/\/[^\s<>"']+/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${esc(host(u.replace(/&amp;/g, '&')))}</a>`);

  let key = store.get('ed_key');
  let digests = [];
  let shown = 0;
  let swReg = null;
  let installEvt = null;

  async function api(action, method = 'GET', body) {
    const r = await fetch(`${API}?action=${action}`, {
      method,
      headers: {
        'x-everydrop-token': key || '',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) throw Object.assign(new Error('unauthorized'), { auth: true });
    if (!r.ok || !j.ok) throw new Error(j.error || `error ${r.status}`);
    return j;
  }

  // ---------- digest rendering ----------
  function renderDigest(d) {
    const lines = String(d.digest_text || '').split('\n');
    const head = lines.shift() || 'everydrop drops';
    const m = head.match(/^everydrop drops,\s*([^:]+):\s*(.*)$/i);
    let html = `<div class="hero"><div class="date">${esc(m ? m[1] : new Date(d.created_at).toDateString())}</div>` +
      `<div class="big">${esc(m ? m[2].replace(/\s+since .*/i, '') : head)}</div></div>`;
    let open = false;
    const close = () => { if (open) { html += '</div>'; open = false; } };
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith('- ') || line.startsWith('• ')) {
        if (!open) { html += '<div class="sec">'; open = true; }
        const t = line.slice(2);
        const urls = t.match(URL_RE) || [];
        let text = t.replace(URL_RE, '').replace(/\s{2,}/g, ' ').trim();
        let when = '';
        const w = text.match(/^((?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,?\s+[A-Z][a-z]{2}\s+\d{1,2}(?:\s*[-–]\s*\d{1,2})?(?:,?\s*\d{1,2}(?::\d{2})?\s*(?:AM|PM))?):\s*/i);
        if (w) { when = w[1]; text = text.slice(w[0].length); }
        html += `<div class="item">${when ? `<div class="when">${esc(when)}</div>` : ''}<div class="what">${esc(text)}</div>` +
          (urls.length ? `<div class="links">${urls.map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(host(u))}</a>`).join('')}</div>` : '') + '</div>';
      } else {
        close();
        const s = line.match(/^(.*?)\s*\((\d+)\)\s*:?\s*$/);
        html += '<div class="sec">'; open = true;
        html += s ? `<h3>${esc(s[1])}<span>${s[2]}</span></h3>` : (line.length < 70 && !/[.!?]$/.test(line) ? `<h3>${esc(line.replace(/:$/, ''))}</h3>` : `<p class="muted">${linkify(line)}</p>`);
      }
    }
    close();
    const extra = (title, text) => text ? `<div class="sec"><h3>${esc(title)}</h3><div class="plain">${linkify(text)}</div></div>` : '';
    const who = d.chats_text && d.chats_text.startsWith('Who to @');
    html += extra(who ? 'Who to @' : 'Busy group chats', who ? d.chats_text.split('\n').slice(1).join('\n') : d.chats_text);
    html += extra('People to say hey to', d.people_text);
    if (d.broadcast_text) {
      html += `<details class="sec"><summary><h3>Ready-to-share text <span>tap</span></h3></summary>` +
        `<div class="plain" id="bc">${esc(d.broadcast_text)}</div><button class="btn btn-ghost copy" id="copybc">Copy</button></details>`;
    }
    $('digest').innerHTML = html;
    $('digest').hidden = false;
    const cb = $('copybc');
    if (cb) cb.onclick = async () => { try { await navigator.clipboard.writeText(d.broadcast_text); cb.textContent = 'Copied'; } catch (_) { cb.textContent = 'Copy failed'; } };
  }

  function renderDays() {
    const nav = $('days');
    nav.innerHTML = digests.map((d, i) => {
      const dt = new Date(d.created_at);
      const label = i === 0 ? 'Latest' : dt.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
      return `<button data-i="${i}" class="${i === shown ? 'on' : ''}">${esc(label)}</button>`;
    }).join('');
    nav.hidden = digests.length < 2;
    nav.querySelectorAll('button').forEach((b) => b.onclick = () => { shown = +b.dataset.i; renderDays(); renderDigest(digests[shown]); scrollTo(0, 0); });
  }

  async function load() {
    $('status').textContent = digests.length ? '' : 'Loading…';
    try {
      const j = await api('digest');
      digests = j.digests || [];
      store.set('ed_cache', JSON.stringify(digests));
      shown = 0;
      $('status').textContent = digests.length ? `Updated ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'No digest yet. The first one lands around 7 AM.';
    } catch (e) {
      if (e.auth) { lock('That key didn\'t work. Paste it again.'); return; }
      const c = store.get('ed_cache');
      if (c) digests = JSON.parse(c);
      $('status').textContent = 'Offline. Showing your last saved digest.';
    }
    if (digests.length) { renderDays(); renderDigest(digests[shown]); }
  }

  // ---------- key ----------
  function lock(msg) {
    store.del('ed_key'); key = null;
    ['setup', 'days', 'digest', 'settings', 'refresh', 'menu', 'tabs', 'view-tasks', 'view-dms', 'view-texts', 'view-comments', 'view-radiate', 'view-traffic'].forEach((id) => $(id).hidden = true);
    $('locked').hidden = false;
    $('keyerr').hidden = !msg; $('keyerr').textContent = msg || '';
    $('status').textContent = '';
  }
  $('keyform').onsubmit = async (e) => {
    e.preventDefault();
    key = $('key').value.trim();
    try { await api('digest'); } catch (err) { lock(err.auth ? 'That key didn\'t work. Check it and try again.' : 'Couldn\'t reach the server. Try again.'); return; }
    store.set('ed_key', key); $('key').value = '';
    unlocked();
  };

  // ---------- push ----------
  const b64ToBytes = (b) => { const p = '='.repeat((4 - b.length % 4) % 4); const s = atob((b + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  async function currentSub() { return swReg ? swReg.pushManager.getSubscription() : null; }

  async function refreshPushUI() {
    const sub = await currentSub();
    const on = Boolean(sub) && Notification.permission === 'granted';
    $('pushrow').hidden = on;
    $('setup').hidden = on && $('installrow').hidden;
    $('pushstate').textContent = !pushSupported() ? 'This browser can\'t do push alerts. Open this page in Chrome.'
      : on ? 'Morning alerts are on for this phone.'
      : Notification.permission === 'denied' ? 'Alerts are blocked. In Chrome: tap the lock icon or app info > Notifications > Allow.'
      : 'Morning alerts are off.';
    $('pushtest').disabled = !on; $('pushoff').disabled = !on;
    if (on) api('subscribe', 'POST', sub.toJSON()).catch(() => {}); // keep the server copy fresh
  }

  $('pushon').onclick = async () => {
    $('pusherr').hidden = true;
    try {
      if (!pushSupported()) throw new Error('This browser can\'t do push alerts. Open everydroplive.com/app in Chrome.');
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') throw new Error('Alerts weren\'t allowed. Tap the button again and choose Allow.');
      let sub = await currentSub();
      if (!sub) sub = await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID) });
      await api('subscribe', 'POST', sub.toJSON());
      await refreshPushUI();
    } catch (e) { $('pusherr').textContent = e.message; $('pusherr').hidden = false; $('setup').hidden = false; }
  };
  $('pushtest').onclick = async () => {
    const b = $('pushtest'); b.textContent = 'Sending…';
    try { const r = await api('test', 'POST', {}); b.textContent = r.sent ? 'Sent. Check your notifications' : 'No phone got it. Turn alerts off and on.'; }
    catch (e) { b.textContent = 'Failed: ' + e.message; }
    setTimeout(() => b.textContent = 'Send a test alert', 5000);
  };
  $('pushoff').onclick = async () => {
    const sub = await currentSub();
    if (sub) { await api('unsubscribe', 'POST', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
    refreshPushUI();
  };
  $('forget').onclick = () => { if (confirm('Forget the key on this phone?')) lock(); };

  // ---------- install ----------
  const standalone = () => matchMedia('(display-mode: standalone)').matches;
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; if (key && !standalone()) { $('installrow').hidden = false; $('setup').hidden = false; } });
  $('install').onclick = async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('installrow').hidden = true; refreshPushUI(); };
  addEventListener('appinstalled', () => { $('installrow').hidden = true; });


  // ---------- DMs ----------
  let threads = [];
  let followups = [];
  let events = [];
  let editEv = null;
  let openId = null;
  const ago = (iso) => {
    if (!iso) return '';
    const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (m < 1) return 'now'; if (m < 60) return m + 'm'; if (m < 1440) return Math.round(m / 60) + 'h';
    return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
  };
  const left = (iso) => {
    if (!iso) return null;
    const ms = Date.parse(iso) - Date.now();
    return ms > 0 ? ms : 0;
  };
  const plat = (p) => /insta|ig/.test(p) ? 'Instagram' : /face|fb|messenger/.test(p) ? 'Facebook' : (p || 'DM');

  function showTab(t) {
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    $('view-digest').hidden = t !== 'digest';
    $('view-tasks').hidden = t !== 'tasks'; if (t === 'tasks') loadTasks();
    $('view-dms').hidden = t !== 'dms';
    $('view-texts').hidden = t !== 'texts';
    $('view-comments').hidden = t !== 'comments';
    $('view-radiate').hidden = t !== 'radiate';
    $('view-traffic').hidden = t !== 'traffic';
    $('view-leads').hidden = t !== 'leads';
    store.set('ed_tab', t);
    if (t === 'dms') loadDms();
    if (t === 'texts') loadTexts();
    if (t === 'comments') loadComments();
    if (t === 'radiate') loadRadiate();
    if (t === 'traffic') loadTraffic();
    if (t === 'leads') loadLeads();
  }
  document.querySelectorAll('#tabs button').forEach((b) => b.onclick = () => showTab(b.dataset.tab));

  function renderList() {
    const need = threads.filter((t) => t.needs_reply).length;
    $('dmcount').textContent = need; $('dmcount').hidden = !need;
    $('dmlist').innerHTML = threads.map((t) => {
      const last = t.messages[t.messages.length - 1];
      const w = left(t.window_ends);
      const tag = t.needs_reply ? (w === 0 ? '<span class="tag">window closed</span>' : '<span class="tag need">needs reply</span>')
        : t.sent_at ? '<span class="tag ok">replied</span>' : '';
      return `<button class="dm" data-id="${esc(t.id)}"><div class="top2"><span class="who">${esc(t.name)}</span><span class="when">${esc(ago(t.last_at))}</span></div>` +
        `<div class="prev"><span class="tag">${esc(plat(t.platform))}</span>${tag}${esc(last ? (last.mine ? 'You: ' : '') + last.text : '')}</div></button>`;
    }).join('');
    $('dmlist').querySelectorAll('.dm').forEach((b) => b.onclick = () => openThread(b.dataset.id));
    renderFollowups();
  }

  const day = (d) => d ? new Date(d + 'T12:00:00').toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) : 'date TBA';
  function renderFollowups() {
    $('fuwrap').hidden = !followups.length || Boolean(openId);
    $('fulist').innerHTML = followups.map((f) => `<div class="fu"><button class="link" data-t="${esc(f.thread_id)}"><b>${esc(f.name || 'Someone')}</b> said maybe to ${esc(f.event_title)} (${esc(day(f.event_date))})</button>` +
      `<div class="muted small">${f.status === 'reminded' ? (f.window_open ? 'Check-in draft is in their thread.' : 'Reply window closed, so message them yourself in Instagram.') : 'I\'ll remind you before it.'}</div>` +
      `<button class="btn btn-ghost btn-sm" data-done="${f.id}">Done</button></div>`).join('');
    $('fulist').querySelectorAll('[data-t]').forEach((b) => b.onclick = () => openThread(b.dataset.t));
    $('fulist').querySelectorAll('[data-done]').forEach((b) => b.onclick = async () => {
      b.disabled = true;
      try { await api('followup_done', 'POST', { id: +b.dataset.done }); followups = followups.filter((f) => f.id !== +b.dataset.done); renderFollowups(); }
      catch (e) { b.disabled = false; b.textContent = 'Try again'; }
    });
  }

  function renderEvents() {
    $('evcount').textContent = events.length ? `(${events.length})` : '';
    $('evlist').innerHTML = events.map((e) => `<div class="fu"><b>${esc(e.title)}</b><div class="muted small">${esc([day(e.event_date), e.venue, e.city, e.promo_code ? 'code ' + e.promo_code.toUpperCase() : ''].filter(Boolean).join(' · '))}</div>` +
      `<div class="row"><button class="btn btn-ghost btn-sm" data-ed="${e.id}">Edit</button><button class="btn btn-ghost btn-sm" data-rm="${e.id}">Remove</button></div></div>`).join('') ||
      '<p class="muted small">No events yet.</p>';
    $('evlist').querySelectorAll('[data-ed]').forEach((b) => b.onclick = () => {
      const e = events.find((x) => x.id === +b.dataset.ed); if (!e) return;
      editEv = e.id;
      $('ev_title').value = e.title || ''; $('ev_date').value = e.event_date || ''; $('ev_city').value = e.city || '';
      $('ev_venue').value = e.venue || ''; $('ev_url').value = e.ticket_url || ''; $('ev_code').value = e.promo_code || ''; $('ev_notes').value = e.notes || '';
      $('ev_save').textContent = 'Save changes'; $('ev_cancel').hidden = false; $('ev_title').focus();
    });
    $('evlist').querySelectorAll('[data-rm]').forEach((b) => b.onclick = async () => {
      const e = events.find((x) => x.id === +b.dataset.rm);
      if (!e || !confirm(`Remove ${e.title}? Drafts will stop mentioning it.`)) return;
      try { events = (await api('event_delete', 'POST', { id: e.id })).events || []; renderEvents(); } catch (err) { alert('Couldn\'t remove: ' + err.message); }
    });
  }
  function resetEvForm() { editEv = null; $('evform').reset(); $('ev_save').textContent = 'Add event'; $('ev_cancel').hidden = true; $('everr').hidden = true; }
  $('ev_cancel').onclick = resetEvForm;
  $('evform').onsubmit = async (e) => {
    e.preventDefault();
    const body = { id: editEv, title: $('ev_title').value, event_date: $('ev_date').value, city: $('ev_city').value, venue: $('ev_venue').value,
      ticket_url: $('ev_url').value, promo_code: $('ev_code').value, notes: $('ev_notes').value };
    try { events = (await api('event_save', 'POST', body)).events || []; resetEvForm(); renderEvents(); }
    catch (err) { $('everr').textContent = err.message; $('everr').hidden = false; }
  };

  function openThread(id) {
    const t = threads.find((x) => x.id === id);
    if (!t) return;
    openId = id;
    $('dmlist').hidden = true; $('dmthread').hidden = false;
    $('dmhead').innerHTML = `${esc(t.name)} <span class="tag">${esc(plat(t.platform))}</span>`;
    $('dmabout').textContent = t.about ? 'What I know: ' + t.about : '';
    $('dmabout').hidden = !t.about;
    $('fuwrap').hidden = true; $('evwrap').hidden = true;
    $('dmmsgs').innerHTML = t.messages.map((m) => `<div class="msg${m.mine ? ' mine' : ''}">${esc(m.text)}<span class="t">${esc(m.mine ? 'You' : m.from)} · ${esc(ago(m.at))}</span></div>`).join('');
    const w = left(t.window_ends);
    $('dmwindow').textContent = w === null ? '' : w === 0 ? 'Their last message is over 24 hours old, so Instagram and Facebook won\'t accept a reply from here. Reply in the app itself.'
      : `You can reply for ${Math.floor(w / 3600000)}h ${Math.floor(w / 60000) % 60}m more.`;
    $('dmdraft').value = t.draft || store.get('ed_dm_' + id) || '';
    $('dmai').textContent = t.draft ? 'Redraft with AI' : 'Draft with AI';
    $('dmsend').disabled = w === 0;
    $('dmnote').textContent = t.send_error ? 'Last send failed: ' + t.send_error : t.draft_model && t.draft ? `Draft by ${t.draft_model}. Edit it before you send.` : '';
    scrollTo(0, 0);
    if (!t.draft && t.needs_reply && w !== 0) aiDraft();
  }
  $('dmdraft').oninput = () => { if (openId) store.set('ed_dm_' + openId, $('dmdraft').value); };
  $('dmback').onclick = () => { openId = null; $('dmthread').hidden = true; $('dmlist').hidden = false; $('evwrap').hidden = false; renderFollowups(); };

  async function aiDraft() {
    const id = openId, b = $('dmai');
    b.disabled = true; b.textContent = 'Drafting…';
    try {
      const r = await api('draft', 'POST', { thread_id: id });
      if (openId === id) {
        $('dmdraft').value = r.draft; store.del('ed_dm_' + id);
        $('dmnote').textContent = `Draft by ${r.model}. Edit it before you send.` + (r.maybe ? ` They sound like a maybe for ${r.maybe}, so I'll remind you before it.` : '');
      }
      const t = threads.find((x) => x.id === id); if (t) { t.draft = r.draft; t.draft_model = r.model; }
    } catch (e) { $('dmnote').textContent = 'Couldn\'t draft: ' + e.message; }
    b.disabled = false; b.textContent = 'Redraft with AI';
  }
  $('dmai').onclick = aiDraft;

  $('dmsend').onclick = async () => {
    const t = threads.find((x) => x.id === openId);
    const text = $('dmdraft').value.trim();
    if (!t || !text) return;
    if (!confirm(`Send this to ${t.name} on ${plat(t.platform)}?\n\n${text}`)) return;
    const b = $('dmsend'); b.disabled = true; b.textContent = 'Sending…';
    try {
      await api('send', 'POST', { thread_id: t.id, message: text });
      store.del('ed_dm_' + t.id);
      $('dmnote').textContent = 'Sent.';
      t.messages.push({ from: 'You', text, at: new Date().toISOString(), mine: true });
      t.needs_reply = false; t.sent_at = new Date().toISOString(); t.draft = null;
      openThread(t.id); $('dmdraft').value = ''; $('dmnote').textContent = 'Sent.';
      renderList();
    } catch (e) { $('dmnote').textContent = 'Not sent: ' + e.message; }
    b.disabled = false; b.textContent = 'Send';
  };

  async function loadDms() {
    $('dmstatus').textContent = threads.length ? '' : 'Loading DMs…';
    try {
      const j = await api('dms');
      const s = j.setup || {};
      $('dmsetup').hidden = s.robinreach && s.gemini;
      $('dmsetupstate').textContent = `RobinReach key: ${s.robinreach ? 'added' : 'missing'} · Gemini key: ${s.gemini ? 'added' : 'missing'}`;
      threads = j.threads || [];
      followups = j.followups || [];
      events = j.events || []; renderEvents();
      if (!openId) renderList(); else { renderList(); $('dmlist').hidden = true; }
      $('dmstatus').textContent = !s.robinreach ? '' : threads.length ? '' : 'No DMs right now.';
    } catch (e) {
      if (e.auth) { lock('That key didn\'t work. Paste it again.'); return; }
      $('dmstatus').textContent = 'Couldn\'t load DMs: ' + e.message;
    }
  }

  // ---------- Radiate (group chats MacroDroid caught, last 48 hours) ----------
  const RAD = API.replace(/everydrop-app$/, 'radiate');
  let rdChats = [], rdOpen = null, rdHook = false, rdDms = [], rdWho = [], rdPosts = [], rdCopied = new Set();
  async function rapi(action, method = 'GET', body) {
    const r = await fetch(`${RAD}?action=${action}`, {
      method,
      headers: {
        'x-everydrop-token': key || '',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) throw Object.assign(new Error('unauthorized'), { auth: true });
    if (!r.ok || !j.ok) throw new Error(j.error || `error ${r.status}`);
    return j;
  }
  function renderDms() {
    $('rdcount').textContent = rdDms.length; $('rdcount').hidden = !rdDms.length;
    $('rddmwrap').hidden = !rdDms.length || Boolean(rdOpen);
    $('rddms').innerHTML = rdDms.map((d) => `<div class="fu"><b>${esc(d.sender)}</b> <span class="muted small">${esc(ago(d.last_at))}${d.n > 1 ? ` · ${d.n} messages` : ''}</span>` +
      `<div class="row"><button class="btn btn-ghost btn-sm" data-dmd="${d.id}">Draft opener</button></div><div class="muted small" id="dmd${d.id}"></div></div>`).join('');
    $('rddms').querySelectorAll('[data-dmd]').forEach((b) => b.onclick = async () => {
      const box = $('dmd' + b.dataset.dmd); b.disabled = true; b.textContent = 'Drafting…';
      try {
        const r = await rapi('dm_draft', 'POST', { id: +b.dataset.dmd });
        box.innerHTML = `<div class="plain">${esc(r.draft)}</div><button class="btn btn-ghost btn-sm" data-cp>Copy</button>`;
        box.querySelector('[data-cp]').onclick = async (ev) => { try { await navigator.clipboard.writeText(r.draft); ev.target.textContent = 'Copied'; } catch (_) { ev.target.textContent = 'Copy failed'; } };
      } catch (e) { box.textContent = 'Couldn\'t draft: ' + e.message; }
      b.disabled = false; b.textContent = 'Redraft';
    });
  }
  const WHO_TAG = { solo: 'solo', new: 'new here', going: "who's going", hosting: 'hosting', afters: 'afters', buying: 'needs a ticket', selling: 'selling tix' };
  const copyBtn = (b, text, after) => async () => {
    try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; if (after) after(); } catch (_) { b.textContent = 'Copy failed'; }
  };
  function renderWho() {
    $('rdwhowrap').hidden = (!rdWho.length && !rdPosts.length) || Boolean(rdOpen);
    const byId = new Map(rdWho.map((w) => [w.id, w]));
    // One post per chat first: it covers everyone open there, so nothing gets said twice in a group.
    const posts = rdPosts.map((p) => {
      const names = (p.who_ids || []).map((id) => byId.get(id)).filter(Boolean).map((w) => w.sender);
      return `<div class="fu" id="post${p.id}"><span class="tag ok">one post</span><b>${esc(p.chat_name)}</b> <span class="muted small">covers ${esc(names.join(', '))}</span>` +
        `<div class="plain">${esc(p.text)}</div>` +
        `<div class="row"><button class="btn btn-ghost btn-sm" data-pcp="${p.id}">Copy post</button><button class="btn btn-ghost btn-sm" data-pdone="${p.id}">Posted</button><button class="btn btn-ghost btn-sm" data-pskip="${p.id}">Skip</button></div></div>`;
    }).join('');
    const people = rdWho.map((w) => `<div class="fu" id="who${w.id}"><span class="tag${w.kind === 'selling' || w.kind === 'buying' ? '' : ' need'}">${esc(WHO_TAG[w.kind] || w.kind)}</span>` +
      `<b>${esc(w.sender)}</b>${w.handle ? ` <span class="muted small">likely @${esc(w.handle)}</span>` : ''} <span class="muted small">in ${esc(w.chat_name)} · ${esc(ago(w.created_at))}</span>` +
      `<div class="muted small">${esc(w.why)}: \u201c${esc(w.snippet)}\u201d</div>` +
      `<div class="plain">${esc(w.opener)}</div>` +
      `<div class="row"><button class="btn btn-ghost btn-sm" data-wcp="${w.id}">Copy opener</button><button class="btn btn-ghost btn-sm" data-wdone="${w.id}">Done</button><button class="btn btn-ghost btn-sm" data-wskip="${w.id}">Skip</button></div></div>`).join('');
    $('rdwho').innerHTML = posts + people;
    $('rdwho').querySelectorAll('[data-pcp]').forEach((b) => { const p = rdPosts.find((x) => x.id === +b.dataset.pcp); if (p) b.onclick = copyBtn(b, p.text); });
    $('rdwho').querySelectorAll('[data-wcp]').forEach((b) => { const w = rdWho.find((x) => x.id === +b.dataset.wcp); if (w) b.onclick = copyBtn(b, w.opener, () => rdCopied.add(w.id)); });
    const fail = (el, e) => { if (el) el.querySelector('.row').insertAdjacentHTML('afterend', `<div class="muted small">Couldn't save: ${esc(e.message)}</div>`); };
    const mark = (id, status) => async () => {
      const w = rdWho.find((x) => x.id === id);
      // What he copied is kept so the next openers in that chat don't reuse his words.
      const text = status === 'done' && w && rdCopied.has(id) ? w.opener : undefined;
      try { await rapi('who_set', 'POST', { id, status, text }); rdWho = rdWho.filter((x) => x.id !== id); renderWho(); }
      catch (e) { fail($('who' + id), e); }
    };
    const markPost = (id, status) => async () => {
      const p = rdPosts.find((x) => x.id === id);
      try {
        await rapi('post_set', 'POST', { id, status });
        rdPosts = rdPosts.filter((x) => x.id !== id);
        if (status === 'used' && p) { const gone = new Set(p.who_ids || []); rdWho = rdWho.filter((x) => !gone.has(x.id)); }
        renderWho();
      } catch (e) { fail($('post' + id), e); }
    };
    $('rdwho').querySelectorAll('[data-wdone]').forEach((b) => b.onclick = mark(+b.dataset.wdone, 'done'));
    $('rdwho').querySelectorAll('[data-wskip]').forEach((b) => b.onclick = mark(+b.dataset.wskip, 'skipped'));
    $('rdwho').querySelectorAll('[data-pdone]').forEach((b) => b.onclick = markPost(+b.dataset.pdone, 'used'));
    $('rdwho').querySelectorAll('[data-pskip]').forEach((b) => b.onclick = markPost(+b.dataset.pskip, 'skipped'));
  }
  function renderRadiate() {
    renderDms();
    renderWho();
    $('rdlist').innerHTML = rdChats.map((c, i) => {
      const last = c.messages[c.messages.length - 1];
      return `<button class="dm" data-i="${i}"><div class="top2"><span class="who">${esc(c.chat)}</span><span class="when">${esc(ago(c.last_at))}</span></div>` +
        `<div class="prev"><span class="tag">${c.n} new</span>${esc(last ? (last.mine ? 'You: ' : last.from + ': ') + last.text : '')}</div></button>`;
    }).join('');
    $('rdlist').querySelectorAll('.dm').forEach((b) => b.onclick = () => openChat(rdChats[+b.dataset.i].chat));
    $('rdstatus').textContent = rdChats.length ? '' : 'No Radiate group chat messages in the last 48 hours.';
    $('rdsend').hidden = !rdHook;
  }
  function openChat(chat) {
    const c = rdChats.find((x) => x.chat === chat); if (!c) return;
    rdOpen = chat;
    $('rdlist').hidden = true; $('rdhook').hidden = true; $('rddmwrap').hidden = true; $('rdwhowrap').hidden = true; $('rdthread').hidden = false;
    $('rdhead').textContent = chat;
    $('rdmsgs').innerHTML = c.messages.map((m) => `<div class="msg${m.mine ? ' mine' : ''}">${linkify(m.text)}<span class="t">${esc(m.mine ? 'You' : m.from)} · ${esc(ago(m.at))}</span></div>`).join('');
    $('rddraft').value = store.get('ed_rd_' + chat) || '';
    $('rdnote').textContent = rdHook ? '' : 'Copy your reply and paste it in Radiate, or add your MacroDroid link below to send from here.';
    scrollTo(0, 0);
  }
  $('rddraft').oninput = () => { if (rdOpen) store.set('ed_rd_' + rdOpen, $('rddraft').value); };
  $('rdback').onclick = () => { rdOpen = null; $('rdthread').hidden = true; $('rdlist').hidden = false; $('rdhook').hidden = false; renderDms(); renderWho(); };
  $('rdai').onclick = async () => {
    const chat = rdOpen, b = $('rdai');
    b.disabled = true; b.textContent = 'Drafting…';
    try {
      const r = await rapi('draft', 'POST', { chat });
      if (rdOpen === chat) { $('rddraft').value = r.draft; store.set('ed_rd_' + chat, r.draft); $('rdnote').textContent = 'Edit it before you send.'; }
    } catch (e) { $('rdnote').textContent = 'Couldn\'t draft: ' + e.message; }
    b.disabled = false; b.textContent = 'Redraft with AI';
  };
  $('rdcopy').onclick = async () => {
    try { await navigator.clipboard.writeText($('rddraft').value); $('rdnote').textContent = 'Copied. Paste it in Radiate.'; } catch (_) { $('rdnote').textContent = 'Copy failed.'; }
  };
  $('rdsend').onclick = async () => {
    const chat = rdOpen, text = $('rddraft').value.trim();
    if (!chat || !text) return;
    if (!confirm(`Send this to ${chat} on Radiate?\n\n${text}`)) return;
    const b = $('rdsend'); b.disabled = true; b.textContent = 'Sending…';
    try {
      await rapi('send', 'POST', { chat, message: text });
      store.del('ed_rd_' + chat); $('rddraft').value = '';
      const c = rdChats.find((x) => x.chat === chat);
      if (c) { c.messages.push({ from: 'You', text, at: new Date().toISOString(), mine: true }); c.needs_reply = false; openChat(chat); }
      $('rdnote').textContent = 'Handed to your phone. Check Radiate that it went through.';
    } catch (e) { $('rdnote').textContent = 'Not sent: ' + e.message; }
    b.disabled = false; b.textContent = 'Send via phone';
  };
  $('rdhookform').onsubmit = async (e) => {
    e.preventDefault();
    try { rdHook = (await rapi('webhook_save', 'POST', { url: $('rdhookurl').value.trim() })).webhook; $('rdhookurl').value = ''; $('rdhooknote').textContent = rdHook ? 'Saved. Send via phone is on.' : 'Removed.'; renderRadiate(); }
    catch (err) { $('rdhooknote').textContent = err.message; }
  };
  async function loadRadiate() {
    $('rdstatus').textContent = rdChats.length ? '' : 'Loading Radiate…';
    try {
      const j = await rapi('chats');
      rdChats = j.chats || []; rdHook = Boolean(j.webhook); rdDms = j.dms || []; rdWho = j.who || []; rdPosts = j.who_posts || [];
      $('rdhooknote').textContent = rdHook ? 'Your MacroDroid link is saved.' : '';
      renderRadiate();
      if (rdOpen) openChat(rdOpen);
    } catch (e) {
      if (e.auth) { lock('That key didn\'t work. Paste it again.'); return; }
      $('rdstatus').textContent = 'Couldn\'t load Radiate: ' + e.message;
    }
  }


  // ---------- traffic (cookie-free site stats) ----------
  const TRF = 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/traffic';
  let tdays = Number(store.get('ed_tdays')) || 7;
  let tdata = null;
  async function tapi(action, method = 'GET', body, qs = '') {
    const r = await fetch(`${TRF}?action=${action}${qs}`, {
      method,
      headers: {
        'x-everydrop-token': key || '',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) throw Object.assign(new Error('unauthorized'), { auth: true });
    if (!r.ok || !j.ok) throw new Error(j.error || `error ${r.status}`);
    return j;
  }
  const money = (c) => '$' + (c / 100).toFixed(2);
  const tbl = (head, rows) => `<table class="tbl"><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${rows.join('')}</table>`;
  const tr = (cells, cls = '') => `<tr>${cells.map((c, i) => `<td${i === 0 && cls ? ` class="${cls}"` : ''}>${esc(c)}</td>`).join('')}</tr>`;

  function renderTraffic() {
    const d = tdata; if (!d) return;
    document.querySelectorAll('#trange button').forEach((b) => b.classList.toggle('on', Number(b.dataset.d) === tdays));
    const tk = d.takeaways || [];
    const groups = [['working', "What's working", 'ok'], ['not', "What isn't", 'bad'], ['try', 'What to try', 'try']];
    $('ttakes').innerHTML = `<h2>Takeaways</h2>` + (tk.length ? groups.filter(([k]) => tk.some((x) => x.kind === k)).map(([k, h, c]) =>
      `<h3 class="tk-${c}">${h}</h3><ul class="tk">${tk.filter((x) => x.kind === k).map((x) => `<li>${esc(x.text)}</li>`).join('')}</ul>`).join('')
      : '<p class="muted">Nothing to say yet. Takeaways show up as visits come in.</p>');
    const ins = $('tinsight');
    if (d.insight) { ins.hidden = false; ins.innerHTML = `<h2>Last weekly summary</h2><p>${esc(d.insight.summary)}</p>`; } else ins.hidden = true;
    const t = d.totals, pt = d.prev_totals || {};
    const chg = (a, b) => (b == null ? '' : a === b ? '<em>same as before</em>' : `<em class="${a > b ? 'up' : 'down'}">${a > b ? '+' : ''}${a - b} vs prior ${tdays}d</em>`);
    $('ttotals').innerHTML = [
      [t.views, 'page views', pt.views], [t.visitors, 'people (per day)', pt.visitors], [t.ticket_clicks, 'ticket clicks', pt.ticket_clicks], [t.signups, 'crew signups', pt.signups],
    ].map(([n, l, b]) => `<div class="kpi"><b>${n}</b><span>${l}</span>${chg(n, b)}</div>`).join('');
    const maxV = Math.max(1, ...d.daily.map((x) => x.views));
    const parts = [];
    if (d.daily.length > 1) parts.push(`<section class="card"><h2>Views by day</h2><div class="bars">${d.daily.map((x) => `<i title="${esc(x.day)}: ${x.views}" style="height:${Math.round((x.views / maxV) * 100)}%"></i>`).join('')}</div></section>`);
    parts.push(`<section class="card"><h2>Ticket clicks by show</h2>${d.events.length ? tbl(['Show / from', 'Clicks'], d.events.flatMap((e) => [
      `<tr><td><b>${esc(e.label)}</b></td><td><b>${e.clicks}</b></td></tr>`, ...e.by.map((b) => tr([b.placement, b.clicks], 'sub'))])) : '<p class="muted">No ticket clicks yet.</p>'}</section>`);
    parts.push(`<section class="card"><h2>Where people come from</h2>${d.sources.length ? tbl(['Source', 'Views', 'People', 'Tix', 'Joins'], d.sources.map((s) => tr([s.source, s.views, s.visitors, s.ticket_clicks, s.signups]))) : '<p class="muted">No visits yet.</p>'}</section>`);
    if (d.pages.length) parts.push(`<section class="card"><h2>Top pages</h2>${tbl(['Page', 'Views'], d.pages.map((p) => tr([p.path, p.views])))}</section>`);
    if (d.outbound.length) parts.push(`<section class="card"><h2>Other links clicked</h2>${tbl(['Link', 'Clicks'], d.outbound.map((o) => tr([o.link, o.clicks])))}</section>`);
    if (d.tests && d.tests.length) {
      const when = (iso) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      parts.push(`<section class="card"><h2>Your test taps</h2><p class="muted small">Taps and QR scans from this phone. They work, but they aren't counted above.</p>${tbl(['Link', 'When'], d.tests.map((x) => tr([x.label || x.go_code, when(x.at)])))}</section>`);
    }
    if (d.devices.length) parts.push(`<p class="muted small center">${d.devices.map((x) => `${esc(x.device)}: ${x.views}`).join(' · ')}</p>`);
    $('tbody').innerHTML = parts.join('');
    $('tlinks').innerHTML = d.links.length ? d.links.map((l) => `<div class="lk" data-code="${esc(l.code)}">
      <div><b>${esc(l.label)}</b>${l.active ? '' : ' <span class="tag">off</span>'}</div>
      <div class="u">${esc(l.url)}</div>
      <div class="st">${l.taps} tap${l.taps === 1 ? '' : 's'}${linkRates(l)}${l.cost_cents ? ` · cost ${money(l.cost_cents)}${l.cost_per_tap_cents != null ? `, ${money(l.cost_per_tap_cents)} a tap` : ''}` : ''} · goes to ${esc(host(l.target_url))}</div>
      <div class="row"><button class="btn btn-ghost btn-sm" data-act="copy">Copy</button><button class="btn btn-ghost btn-sm" data-act="qr">QR</button><button class="btn btn-ghost btn-sm" data-act="toggle">${l.active ? 'Turn off' : 'Turn on'}</button></div>
    </div>`).join('') : '<p class="muted">No tracked links yet.</p>';
    // Targets for new links: shows on the site, plus anything already used.
    const seen = new Map();
    for (const l of d.links) if (!seen.has(l.target_url)) seen.set(l.target_url, l.event_key ? l.event_key.replace(/-/g, ' ') : host(l.target_url));
    const sel = $('tl_target'), cur = sel.value;
    sel.innerHTML = `<option value="https://everydroplive.com/">everydroplive.com home page</option>` +
      [...seen.entries()].filter(([u]) => u !== 'https://everydroplive.com/').map(([u, n]) => `<option value="${esc(u)}">${esc(n)} tickets (${esc(host(u))})</option>`).join('') +
      `<option value="">Another link...</option>`;
    if (cur) sel.value = cur;
    $('tl_url').hidden = sel.value !== '';
  }

  async function loadTraffic() {
    $('tstatus').textContent = tdata ? '' : 'Loading...';
    try {
      tdata = await tapi('stats', 'GET', null, `&days=${tdays}`);
      $('tstatus').textContent = '';
      renderTraffic();
    } catch (e) {
      if (e.auth) { lock('That key didn\'t work. Paste it again.'); return; }
      $('tstatus').textContent = 'Couldn\'t load traffic: ' + e.message;
    }
  }
  document.querySelectorAll('#trange button').forEach((b) => b.onclick = () => { tdays = Number(b.dataset.d); store.set('ed_tdays', String(tdays)); loadTraffic(); });
  $('tl_target').onchange = () => { $('tl_url').hidden = $('tl_target').value !== ''; };
  $('tform').onsubmit = async (e) => {
    e.preventDefault();
    const target = $('tl_target').value || $('tl_url').value.trim();
    const cost = $('tl_cost').value.trim();
    const ev = (tdata && tdata.links.find((l) => l.target_url === target)) || null;
    $('tlerr').hidden = true; $('tl_save').disabled = true;
    try {
      const r = await tapi('link_save', 'POST', { label: $('tl_label').value.trim(), target_url: target, channel: $('tl_channel').value,
        event_key: ev ? ev.event_key : null, cost_cents: cost ? Math.round(Number(cost) * 100) : null });
      $('tform').reset(); $('tnew').open = false;
      try { await navigator.clipboard.writeText(r.link.url); $('tstatus').textContent = 'Link made and copied: ' + r.link.url; } catch (_) { $('tstatus').textContent = 'Link made: ' + r.link.url; }
      await loadTraffic();
    } catch (err) {
      if (err.auth) { lock('That key didn\'t work. Paste it again.'); return; }
      $('tlerr').textContent = err.message; $('tlerr').hidden = false;
    } finally { $('tl_save').disabled = false; }
  };
  function loadQr() {
    if (window.qrcode) return Promise.resolve();
    return new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js';
      s.onload = ok; s.onerror = () => no(new Error('QR maker didn\'t load'));
      document.head.appendChild(s);
    });
  }
  $('tlinks').onclick = async (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const row = b.closest('.lk'), l = tdata.links.find((x) => x.code === row.dataset.code); if (!l) return;
    if (b.dataset.act === 'copy') {
      try { await navigator.clipboard.writeText(l.url); b.textContent = 'Copied'; } catch (_) { prompt('Copy this link', l.url); }
      setTimeout(() => { b.textContent = 'Copy'; }, 1500);
    } else if (b.dataset.act === 'qr') {
      const old = row.querySelector('img'); if (old) { old.remove(); return; }
      try {
        await loadQr();
        const q = window.qrcode(0, 'M'); q.addData(l.url); q.make();
        const img = document.createElement('img'); img.src = q.createDataURL(8, 2); img.alt = 'QR code for ' + l.label;
        row.appendChild(img);
        const p = document.createElement('p'); p.className = 'muted small'; p.textContent = 'Press and hold the code to save it.'; row.appendChild(p);
      } catch (err) { $('tstatus').textContent = err.message; }
    } else if (b.dataset.act === 'toggle') {
      b.disabled = true;
      try { await tapi('link_save', 'POST', { code: l.code, label: l.label, channel: l.channel, event_key: l.event_key, target_url: l.target_url, cost_cents: l.cost_cents, notes: l.notes, active: !l.active }); await loadTraffic(); }
      catch (err) { $('tstatus').textContent = err.message; b.disabled = false; }
    }
  };

  // ---------- comments (read-only) ----------
  let cmBusy = false;
  async function loadComments() {
    if (cmBusy) return; cmBusy = true;
    if (!$('cmlist').innerHTML) $('cmstatus').textContent = 'Loading comments...';
    try {
      const j = await api('comments');
      const posts = j.posts || [];
      const fresh = posts.reduce((n, p) => n + (p.new_count || 0), 0);
      $('cmcount').textContent = fresh; $('cmcount').hidden = !fresh;
      if (!j.setup?.robinreach) { $('cmlist').innerHTML = ''; $('cmstatus').textContent = 'Comments need the RobinReach connection.'; return; }
      $('cmstatus').textContent = posts.length ? '' : 'No comments yet.';
      $('cmlist').innerHTML = posts.map((p) => `<section class="post">
        <div><span class="tag">${esc(p.platform)}</span>${p.new_count ? `<span class="tag need">${p.new_count} new</span>` : ''}</div>
        <div class="on">On: ${esc(p.preview || 'a post')}</div>
        ${p.comments.slice().reverse().map((c) => `<div class="cm${c.mine ? ' mine' : ''}">
          <div class="top2"><span class="who">${c.mine ? 'You' : esc(c.author)}${!c.mine && c.at && Date.now() - Date.parse(c.at) < 864e5 ? ' <span class="tag need">new</span>' : ''}</span><span class="when">${c.at ? esc(ago(c.at)) : ''}</span></div>
          <div class="txt">${linkify(c.text)}</div></div>`).join('')}
      </section>`).join('');
    } catch (e) {
      if (e.auth) return lock();
      $('cmstatus').textContent = `Couldn't load comments: ${e.message}`;
    } finally { cmBusy = false; }
  }

  // ---------- texts (people who texted the everydrop number; one-to-one replies) ----------
  const SMS = API.replace(/everydrop-app$/, 'sms');
  async function smsApi(action, method = 'GET', body) {
    const r = await fetch(`${SMS}?action=${action}`, {
      method, headers: { 'x-everydrop-token': key || '', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) throw Object.assign(new Error('unauthorized'), { auth: true });
    if (!r.ok || !j.ok) throw new Error(j.error || `error ${r.status}`);
    return j;
  }
  const fmtPhone = (p) => { const d = String(p).replace(/\D/g, '').slice(-10); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p; };
  const txName = (c) => c.name ? `${c.name} · ${fmtPhone(c.phone)}` : fmtPhone(c.phone);
  const WHY = { off: 'Replies turn on once the text campaign is approved and texts are switched on.',
    stopped: 'They texted STOP, so nothing can be sent to them.', old: 'Their last text is over 30 days old, so replies are off for this number.' };
  let convos = [], txOpen = null, txBusy = false;
  function renderTexts() {
    const need = convos.filter((c) => c.needs_reply).length;
    $('txcount').textContent = need; $('txcount').hidden = !need;
    $('txlist').innerHTML = convos.map((c) => {
      const last = c.messages[c.messages.length - 1];
      const tag = c.why_not === 'stopped' ? '<span class="tag">stopped</span>' : c.needs_reply ? '<span class="tag need">needs reply</span>' : '';
      return `<button class="dm" data-p="${esc(c.phone)}"><div class="top2"><span class="who">${esc(txName(c))}</span><span class="when">${esc(ago(c.last_at))}</span></div>` +
        `<div class="prev">${tag}${esc(last ? (last.mine ? 'You: ' : '') + last.text : '')}</div></button>`;
    }).join('');
    $('txlist').querySelectorAll('.dm').forEach((b) => b.onclick = () => openText(b.dataset.p));
  }
  function openText(phone) {
    const c = convos.find((x) => x.phone === phone);
    if (!c) return;
    txOpen = phone;
    $('txlist').hidden = true; $('txoff').hidden = true; $('txthread').hidden = false;
    $('txhead').textContent = txName(c);
    $('txmsgs').innerHTML = c.messages.map((m) => `<div class="msg${m.mine ? ' mine' : ''}">${esc(m.text)}<span class="t">` +
      `${esc([m.mine ? 'You' : 'Them', m.label, ago(m.at), m.status && !['sent', 'delivered'].includes(m.status) ? m.status : ''].filter(Boolean).join(' · '))}</span></div>`).join('');
    $('txwhy').textContent = c.can_reply ? '' : WHY[c.why_not] || '';
    $('txwhy').hidden = c.can_reply;
    $('txdraft').hidden = !c.can_reply; $('txsend').hidden = !c.can_reply;
    $('txdraft').value = store.get('ed_tx_' + phone) || '';
    $('txnote').textContent = '';
    scrollTo(0, 0);
  }
  $('txdraft').oninput = () => { if (txOpen) store.set('ed_tx_' + txOpen, $('txdraft').value); };
  $('txback').onclick = () => { txOpen = null; $('txthread').hidden = true; $('txlist').hidden = false; loadTexts(); };
  $('txsend').onclick = async () => {
    const c = convos.find((x) => x.phone === txOpen);
    let text = $('txdraft').value.trim();
    if (!c || !text) return;
    if (!/everydrop/i.test(text)) text = 'everydrop: ' + text; // every text names the brand
    if (!confirm(`Text this to ${txName(c)}?\n\n${text}`)) return;
    const b = $('txsend'); b.disabled = true; b.textContent = 'Sending…';
    try {
      await smsApi('text_reply', 'POST', { phone: c.phone, text });
      store.del('ed_tx_' + c.phone);
      c.messages.push({ mine: true, text, at: new Date().toISOString(), label: null, status: 'sent' });
      c.needs_reply = false; c.last_at = new Date().toISOString();
      openText(c.phone); $('txnote').textContent = 'Sent.';
      renderTexts();
    } catch (e) { $('txnote').textContent = e.auth ? 'That key didn\'t work.' : e.message; }
    b.disabled = false; b.textContent = 'Send';
  };
  async function loadTexts() {
    if (txBusy) return; txBusy = true;
    if (!convos.length) $('txstatus').textContent = 'Loading texts…';
    try {
      const j = await smsApi('texts');
      convos = j.conversations || [];
      $('txoff').hidden = j.live || Boolean(txOpen);
      renderTexts();
      if (txOpen) openText(txOpen);
      $('txstatus').textContent = convos.length ? '' : 'No texts yet.';
    } catch (e) {
      if (e.auth) return lock('That key didn\'t work. Paste it again.');
      $('txstatus').textContent = 'Couldn\'t load texts: ' + e.message;
    } finally { txBusy = false; }
  }

  // ---------- start ----------
  function unlocked() {
    $('locked').hidden = true;
    $('refresh').hidden = false; $('menu').hidden = false; $('tabs').hidden = false;
    store.set('ed_notrack', '1'); // don't count John's own visits on this phone
    showTab(new URLSearchParams(location.search).get('tab') || store.get('ed_tab') || 'digest');
    const c = store.get('ed_cache');
    if (c) { try { digests = JSON.parse(c); if (digests.length) { renderDays(); renderDigest(digests[0]); } } catch (_) {} }
    load();
    refreshPushUI();
    if ($('view-comments').hidden) loadComments(); // fills the tab's count
    if ($('view-texts').hidden) loadTexts();
    if ($('view-leads').hidden) loadLeads(); // fills the tab's count
    if ($('view-tasks').hidden) loadTasks(); // fills the tab's count
  }
  // ---------- leads (Groove Cruise early-access cabin requests) ----------
  const LEADS = 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/leads';
  let leads = [];
  async function lapi(action, method = 'GET', body) {
    const r = await fetch(`${LEADS}?action=${action}`, {
      method, headers: { 'x-everydrop-token': key || '', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) throw Object.assign(new Error('unauthorized'), { auth: true });
    if (!r.ok || !j.ok) throw new Error(j.error || `error ${r.status}`);
    return j;
  }
  const LD_STATUS = { new: 'New', contacted: 'Contacted', booked: 'Booked', closed: 'Closed' };
  const ldAgo = (iso) => {
    const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60); if (h < 24) return `${h} hr ago`;
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  };
  function renderLeads() {
    const fresh = leads.filter((l) => l.status === 'new').length;
    $('ldcount').textContent = fresh; $('ldcount').hidden = !fresh;
    if (!leads.length) { $('ldlist').innerHTML = ''; $('ldstatus').textContent = 'No requests yet. They show here the moment someone fills in the form.'; return; }
    $('ldstatus').textContent = '';
    $('ldlist').innerHTML = leads.map((l) => {
      const digits = String(l.phone || '').replace(/[^\d]/g, '');
      const cabin = !l.cabin_size ? '' : l.cabin_size === 'unsure' ? 'cabin size not sure' : `${l.cabin_size} in cabin`;
      const acts = [];
      if (digits.length >= 7) acts.push(`<a class="btn btn-sm" href="https://wa.me/${digits}" target="_blank" rel="noopener">WhatsApp</a>`, `<a class="btn btn-sm btn-ghost" href="tel:+${digits}">Call</a>`, `<a class="btn btn-sm btn-ghost" href="sms:+${digits}">Text</a>`);
      acts.push(`<a class="btn btn-sm ${digits.length >= 7 ? 'btn-ghost' : ''}" href="mailto:${esc(l.email)}?subject=${encodeURIComponent('Groove Cruise 2028 early access')}">Email</a>`);
      if (l.instagram) acts.push(`<a class="btn btn-sm btn-ghost" href="https://ig.me/m/${esc(l.instagram)}" target="_blank" rel="noopener">IG DM</a>`);
      const opts = Object.entries(LD_STATUS).map(([v, t]) => `<option value="${v}"${v === l.status ? ' selected' : ''}>${t}</option>`).join('');
      return `<section class="card lead${l.status === 'new' ? ' new' : ''}">
        <div class="lead-top"><b>${esc(l.name)}</b><span class="muted small">${esc(ldAgo(l.created_at))}</span></div>
        <div class="muted small">${[esc(l.email), l.phone ? esc(l.phone) : '', l.instagram ? '@' + esc(l.instagram) : ''].filter(Boolean).join(' · ')}</div>
        <div class="small">${[cabin, l.locale && l.locale !== 'en' ? 'Language: ' + esc(l.locale.toUpperCase()) : '', l.via ? 'via ' + esc(l.via) : ''].filter(Boolean).join(' · ')}</div>
        ${l.notes ? `<p class="lead-notes">${esc(l.notes)}</p>` : ''}
        <div class="lead-acts">${acts.join('')}</div>
        <label class="small muted lead-st">Status <select data-lead="${esc(l.id)}">${opts}</select></label>
      </section>`;
    }).join('');
    $('ldlist').querySelectorAll('select[data-lead]').forEach((sel) => sel.onchange = async () => {
      const id = sel.dataset.lead, status = sel.value;
      sel.disabled = true;
      try { await lapi('update', 'POST', { id, status }); const l = leads.find((x) => x.id === id); if (l) l.status = status; renderLeads(); }
      catch (e) { $('ldstatus').textContent = 'Couldn\'t save that: ' + e.message; sel.disabled = false; }
    });
  }
  async function loadLeads() {
    try { const j = await lapi('list'); leads = j.leads || []; renderLeads(); }
    catch (e) {
      if (e.auth) { lock('That key didn\'t work. Paste it again.'); return; }
      $('ldstatus').textContent = 'Couldn\'t load requests: ' + e.message;
    }
  }

  $('refresh').onclick = () => { load(); if (!$('view-leads').hidden) loadLeads(); if (!$('view-tasks').hidden) loadTasks(); if (!$('view-dms').hidden) loadDms(); if (!$('view-texts').hidden) loadTexts(); if (!$('view-comments').hidden) loadComments(); if (!$('view-radiate').hidden) loadRadiate(); if (!$('view-traffic').hidden) loadTraffic(); };
  $('menu').onclick = () => { $('settings').hidden = !$('settings').hidden; if (!$('settings').hidden) $('settings').scrollIntoView({ behavior: 'smooth' }); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && key) { load(); if (!$('view-tasks').hidden) loadTasks(); if (!$('view-dms').hidden) loadDms(); if (!$('view-texts').hidden) loadTexts(); if (!$('view-comments').hidden) loadComments(); if (!$('view-radiate').hidden) loadRadiate(); } });

  // ---------- tasks tab (public.user_tasks via everydrop-app) ----------
  let tasks = [];
  function renderTasks() {
    const pending = tasks.filter((t) => t.status === 'pending').length;
    $('tskcount').textContent = pending || '';
    $('tskcount').hidden = !pending;
    if (!tasks.length) { $('tasklist').innerHTML = '<p class="muted center">No tasks right now. Add one above.</p>'; return; }
    const order = (t) => (t.status === 'pending' ? 0 : 1);
    $('tasklist').innerHTML = [...tasks].sort((a, b) => order(a) - order(b)).map((t) => {
      const done = t.status !== 'pending';
      const comments = (t.metadata?.comments || []).map((c) => `<div class="tsk-cm">&bull; ${linkify(c.text)}</div>`).join('');
      const due = t.due_at ? `<span class="muted small"> · due ${esc(new Date(t.due_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))}</span>` : '';
      return `<div class="card tsk${done ? ' done' : ''}">
        <div class="tsk-row">
          <div class="tsk-body">
            ${t.category ? `<span class="tag">${esc(t.category)}</span>` : ''}${due}
            <h3 class="tsk-title">${esc(t.title)}</h3>
            ${t.description ? `<p class="muted small tsk-desc">${linkify(t.description)}</p>` : ''}
            ${comments}
          </div>
          <button class="btn btn-ghost btn-sm" data-tsk="${t.id}" data-st="${done ? 'pending' : 'done'}">${done ? 'Reopen' : 'Done'}</button>
        </div>
        <div class="tsk-add">
          <input type="text" placeholder="Add a comment or update" id="tcm-${t.id}" maxlength="1000">
          <button class="btn btn-sm" data-tcm="${t.id}">Comment</button>
        </div>
      </div>`;
    }).join('');
  }
  async function loadTasks() {
    $('tskstatus').textContent = tasks.length ? '' : 'Loading tasks…';
    try {
      const j = await api('tasks');
      tasks = j.tasks || [];
      $('tskstatus').textContent = '';
      renderTasks();
    } catch (e) {
      if (e.auth) return lock('That key didn\'t work. Paste it again.');
      $('tskstatus').textContent = 'Couldn\'t load tasks: ' + e.message;
    }
  }
  $('tasklist').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-tsk]');
    const cbtn = e.target.closest('button[data-tcm]');
    if (!btn && !cbtn) return;
    const b = btn || cbtn;
    const id = btn ? btn.dataset.tsk : cbtn.dataset.tcm;
    const body = { id };
    if (btn) body.status = btn.dataset.st;
    else {
      const input = $('tcm-' + id);
      body.comment = input ? input.value.trim() : '';
      if (!body.comment) return;
    }
    b.disabled = true;
    try {
      const j = await api('task_update', 'POST', body);
      tasks = j.tasks || tasks;
      $('tskstatus').textContent = '';
      renderTasks();
    } catch (err) {
      b.disabled = false;
      if (err.auth) return lock('That key didn\'t work. Paste it again.');
      $('tskstatus').textContent = 'Couldn\'t save: ' + err.message;
    }
  });
  $('tasklist').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.id || !e.target.id.startsWith('tcm-')) return;
    e.preventDefault();
    const b = document.querySelector(`button[data-tcm="${e.target.id.slice(4)}"]`);
    if (b) b.click();
  });
  $('tskform').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = $('tsktitle').value.trim();
    if (!title) return;
    const sub = $('tskform').querySelector('button');
    sub.disabled = true;
    try {
      const j = await api('task_create', 'POST', { title, description: $('tskdesc').value.trim() || undefined });
      tasks = j.tasks || tasks;
      $('tsktitle').value = ''; $('tskdesc').value = '';
      $('tskstatus').textContent = '';
      renderTasks();
    } catch (err) {
      if (err.auth) return lock('That key didn\'t work. Paste it again.');
      $('tskstatus').textContent = 'Couldn\'t add the task: ' + err.message;
    } finally { sub.disabled = false; }
  });

  (async () => {
    if ('serviceWorker' in navigator) {
      try { swReg = await navigator.serviceWorker.register('sw.js', { scope: './' }); await navigator.serviceWorker.ready; } catch (_) {}
      navigator.serviceWorker.addEventListener('message', (e) => {
        if (!key) return;
        if (e.data === 'refresh') return load();
        if (e.data && e.data.type === 'refresh') {
          load();
          let t = null; try { t = new URL(e.data.url, location.origin).searchParams.get('tab'); } catch (_) {}
          if (t && document.querySelector(`#tabs button[data-tab="${t}"]`)) showTab(t);
          else if (!$('view-comments').hidden) loadComments();
        }
      });
    }
    if (key) unlocked(); else lock();
  })();
})();
