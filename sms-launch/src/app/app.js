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
    ['setup', 'days', 'digest', 'settings', 'refresh', 'menu'].forEach((id) => $(id).hidden = true);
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

  // ---------- start ----------
  function unlocked() {
    $('locked').hidden = true;
    $('refresh').hidden = false; $('menu').hidden = false;
    const c = store.get('ed_cache');
    if (c) { try { digests = JSON.parse(c); if (digests.length) { renderDays(); renderDigest(digests[0]); } } catch (_) {} }
    load();
    refreshPushUI();
  }
  $('refresh').onclick = load;
  $('menu').onclick = () => { $('settings').hidden = !$('settings').hidden; if (!$('settings').hidden) $('settings').scrollIntoView({ behavior: 'smooth' }); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && key) load(); });

  (async () => {
    if ('serviceWorker' in navigator) {
      try { swReg = await navigator.serviceWorker.register('sw.js', { scope: './' }); await navigator.serviceWorker.ready; } catch (_) {}
      navigator.serviceWorker.addEventListener('message', (e) => { if (e.data === 'refresh' && key) load(); });
    }
    if (key) unlocked(); else lock();
  })();
})();
