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
  const linkify = (s) => esc(s).replace(/https?:\/\/[^\s<>"']+/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${esc(host(u.replace(/&amp;/g, '&')))}</a>`);

  let key = store.get('ed_key');
  let digests = [];
  let shown = 0;
  let swReg = null;
  let installEvt = null;

  async function api(action, method = 'GET', body) {
    const r = await fetch(`${API}?action=${action}`, {
      method,
      headers: { 'x-everydrop-token': key || '', ...(body ? { 'content-type': 'application/json' } : {}) },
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
    html += extra('Busy group chats', d.chats_text);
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
    ['setup', 'days', 'digest', 'settings', 'refresh', 'menu', 'tabs', 'view-dms', 'view-radiate'].forEach((id) => $(id).hidden = true);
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
    $('view-dms').hidden = t !== 'dms';
    $('view-radiate').hidden = t !== 'radiate';
    store.set('ed_tab', t);
    if (t === 'dms') loadDms();
    if (t === 'radiate') loadRadiate();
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
  let rdChats = [], rdOpen = null, rdHook = false, rdDms = [];
  async function rapi(action, method = 'GET', body) {
    const r = await fetch(`${RAD}?action=${action}`, {
      method,
      headers: { 'x-everydrop-token': key || '', ...(body ? { 'content-type': 'application/json' } : {}) },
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
  function renderRadiate() {
    renderDms();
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
    $('rdlist').hidden = true; $('rdhook').hidden = true; $('rddmwrap').hidden = true; $('rdthread').hidden = false;
    $('rdhead').textContent = chat;
    $('rdmsgs').innerHTML = c.messages.map((m) => `<div class="msg${m.mine ? ' mine' : ''}">${linkify(m.text)}<span class="t">${esc(m.mine ? 'You' : m.from)} · ${esc(ago(m.at))}</span></div>`).join('');
    $('rddraft').value = store.get('ed_rd_' + chat) || '';
    $('rdnote').textContent = rdHook ? '' : 'Copy your reply and paste it in Radiate, or add your MacroDroid link below to send from here.';
    scrollTo(0, 0);
  }
  $('rddraft').oninput = () => { if (rdOpen) store.set('ed_rd_' + rdOpen, $('rddraft').value); };
  $('rdback').onclick = () => { rdOpen = null; $('rdthread').hidden = true; $('rdlist').hidden = false; $('rdhook').hidden = false; renderDms(); };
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
      rdChats = j.chats || []; rdHook = Boolean(j.webhook); rdDms = j.dms || [];
      $('rdhooknote').textContent = rdHook ? 'Your MacroDroid link is saved.' : '';
      renderRadiate();
      if (rdOpen) openChat(rdOpen);
    } catch (e) {
      if (e.auth) { lock('That key didn\'t work. Paste it again.'); return; }
      $('rdstatus').textContent = 'Couldn\'t load Radiate: ' + e.message;
    }
  }

  // ---------- start ----------
  function unlocked() {
    $('locked').hidden = true;
    $('refresh').hidden = false; $('menu').hidden = false; $('tabs').hidden = false;
    showTab(new URLSearchParams(location.search).get('tab') || store.get('ed_tab') || 'digest');
    const c = store.get('ed_cache');
    if (c) { try { digests = JSON.parse(c); if (digests.length) { renderDays(); renderDigest(digests[0]); } } catch (_) {} }
    load();
    refreshPushUI();
  }
  $('refresh').onclick = () => { load(); if (!$('view-dms').hidden) loadDms(); if (!$('view-radiate').hidden) loadRadiate(); };
  $('menu').onclick = () => { $('settings').hidden = !$('settings').hidden; if (!$('settings').hidden) $('settings').scrollIntoView({ behavior: 'smooth' }); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && key) { load(); if (!$('view-dms').hidden) loadDms(); if (!$('view-radiate').hidden) loadRadiate(); } });

  (async () => {
    if ('serviceWorker' in navigator) {
      try { swReg = await navigator.serviceWorker.register('sw.js', { scope: './' }); await navigator.serviceWorker.ready; } catch (_) {}
      navigator.serviceWorker.addEventListener('message', (e) => { if (e.data === 'refresh' && key) load(); });
    }
    if (key) unlocked(); else lock();
  })();
})();
