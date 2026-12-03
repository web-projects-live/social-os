// everydrop crew app: the public Florida show feed, install, and opt-in weekend alerts.
// Shows come from the crew Edge Function, which only returns public listing fields.
(() => {
  const API = 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/crew';
  const VAPID = 'BMdsb9Hrjgv2WZ3uGubZtGBwKbxsYlhHaN1XwCsgTWxJ3Ke01Hq_bkZbyVsI1vqfapF1jPbqzXI882Y91Xiehv8';
  const PAGE = 60;
  const $ = (id) => document.getElementById(id);
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : '');
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (_) { return 'tickets'; } };

  const params = new URLSearchParams(location.search);
  const state = {
    when: params.get('when') || store.get('crew_when') || 'week',
    regions: new Set(JSON.parse(store.get('crew_regions') || '[]')),
    q: '',
    shows: [],
    today: '',
    limit: PAGE,
  };
  if (!['tonight', 'weekend', 'week', 'all'].includes(state.when)) state.when = 'week';

  // ---------- dates (Florida time) ----------
  const etToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  const addDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const dayLabel = (d) => {
    if (d === state.today) return 'Today';
    if (d === addDays(state.today, 1)) return 'Tomorrow';
    return new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
  };
  const shortDate = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  function range() {
    const t = state.today;
    if (state.when === 'tonight') return [t, t];
    if (state.when === 'week') return [t, addDays(t, 6)];
    if (state.when === 'weekend') {
      const dow = new Date(t + 'T12:00:00Z').getUTCDay();
      if (dow === 0) return [t, t];
      if (dow === 6) return [t, addDays(t, 1)];
      const fri = addDays(t, 5 - dow);
      return [fri, addDays(fri, 2)];
    }
    return [t, '9999-12-31'];
  }

  // ---------- filtering and rendering ----------
  function filtered() {
    const [from, to] = range();
    const q = state.q.trim().toLowerCase();
    return state.shows.filter((s) => {
      const end = s.end || s.date;
      if (end < from || s.date > to) return false;
      if (state.regions.size && !state.regions.has(s.region)) return false;
      if (q) {
        const hay = [s.title, s.venue, s.city, ...(s.artists || []), ...(s.tags || [])].join(' ').toLowerCase();
        if (!q.split(/\s+/).every((w) => hay.includes(w))) return false;
      }
      return true;
    });
  }

  function card(s) {
    const tix = safeUrl(s.tickets), info = safeUrl(s.link);
    const artists = (s.artists || []).filter((a) => a && a.toLowerCase() !== String(s.title).toLowerCase());
    const where = [s.venue, s.city].filter(Boolean).join(', ');
    const meta = [...new Set([s.time, s.price, s.age].filter(Boolean))].join(' · ');
    const badge = s.kind === 'festival' ? '<span class="badge fest">Festival</span>' : s.kind === 'afters' ? '<span class="badge aft">Afters</span>' : '';
    const multi = s.end && s.end !== s.date ? `<span class="badge">${esc(shortDate(s.date))} to ${esc(shortDate(s.end))}</span>` : '';
    const img = safeUrl(s.image);
    return `<article class="show${img ? ' has-img' : ''}">` +
      (img ? `<img class="thumb" src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : '') +
      `<div class="body"><div class="badges">${badge}${multi}</div>` +
      `<h3>${esc(s.title)}</h3>` +
      (artists.length ? `<p class="artists">${esc(artists.slice(0, 6).join(', '))}${artists.length > 6 ? ' +' + (artists.length - 6) : ''}</p>` : '') +
      (where ? `<p class="where">${esc(where)}</p>` : '') +
      (meta ? `<p class="meta">${esc(meta)}</p>` : '') +
      ((s.tags || []).length ? `<p class="tags">${s.tags.map((t) => `<span>${esc(t)}</span>`).join('')}</p>` : '') +
      `<div class="links">` +
      (tix ? `<a class="btn btn-sm" href="${esc(tix)}" target="_blank" rel="noopener">Tickets</a>` : '') +
      (info && info !== tix ? `<a class="btn btn-sm btn-ghost" href="${esc(info)}" target="_blank" rel="noopener">${esc(host(info))}</a>` : '') +
      `</div></div></article>`;
  }

  function render() {
    for (const b of document.querySelectorAll('#when button')) b.classList.toggle('on', b.dataset.when === state.when);
    for (const b of document.querySelectorAll('#regions button')) b.classList.toggle('on', state.regions.has(b.dataset.r));
    if (!state.shows.length) return;
    const list = filtered();
    const [from] = range();
    const shown = list.slice(0, state.limit);
    let html = '', day = '';
    for (const s of shown) {
      const d = s.date < from ? from : s.date; // multi-day shows already running sit under today
      if (d !== day) { if (day) html += '</section>'; day = d; html += `<section class="day"><h2>${esc(dayLabel(d))}</h2>`; }
      html += card(s);
    }
    if (day) html += '</section>';
    $('list').innerHTML = html;
    $('more').hidden = list.length <= state.limit;
    const n = list.length;
    $('status').textContent = n ? `${n} show${n === 1 ? '' : 's'}` : nothingText();
    $('status').classList.toggle('empty', !n);
  }
  function nothingText() {
    if (state.q) return `Nothing matches "${state.q}". Try another word or widen the dates.`;
    if (state.regions.size) return 'Nothing listed here yet for those dates. Try All or another city.';
    return 'Nothing listed for those dates yet.';
  }

  async function load() {
    state.today = etToday();
    try {
      const r = await fetch(`${API}?action=shows`, { cache: 'no-cache' });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'error');
      state.shows = j.shows || [];
      state.today = j.today || state.today;
      store.set('crew_cache', JSON.stringify({ at: Date.now(), today: j.today, shows: state.shows }));
      $('updated').textContent = 'Updated ' + new Date(j.updated).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    } catch (_) {
      const c = JSON.parse(store.get('crew_cache') || 'null');
      if (c && c.shows) {
        state.shows = c.shows;
        $('updated').textContent = "Offline. Showing what was saved " + new Date(c.at).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }) + '.';
      } else {
        $('status').textContent = "Couldn't load shows. Check your connection and pull to refresh.";
        return;
      }
    }
    render();
  }

  // ---------- controls ----------
  $('when').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.when = b.dataset.when; state.limit = PAGE; store.set('crew_when', state.when); render(); scrollTo(0, 0);
  });
  $('regions').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const r = b.dataset.r;
    state.regions.has(r) ? state.regions.delete(r) : state.regions.add(r);
    state.limit = PAGE; store.set('crew_regions', JSON.stringify([...state.regions])); render();
  });
  let qt;
  $('q').addEventListener('input', (e) => { clearTimeout(qt); qt = setTimeout(() => { state.q = e.target.value; state.limit = PAGE; render(); }, 150); });
  $('more').addEventListener('click', () => { state.limit += PAGE; render(); });

  if (!store.get('crew_card_x')) $('crewcard').hidden = false;
  $('crewx').addEventListener('click', () => { $('crewcard').hidden = true; store.set('crew_card_x', '1'); });

  // ---------- install ----------
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let installEvt = null;
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; $('install').hidden = false; });
  addEventListener('appinstalled', () => { $('install').hidden = true; });
  $('install').addEventListener('click', async () => {
    if (!installEvt) return;
    installEvt.prompt();
    await installEvt.userChoice.catch(() => {});
    installEvt = null; $('install').hidden = true;
  });
  if (ios && !standalone && !store.get('crew_ios_tip')) $('iostip').hidden = false;
  $('iostip').addEventListener('click', () => { $('iostip').hidden = true; store.set('crew_ios_tip', '1'); });

  // ---------- alerts ----------
  let swReg = null;
  const pushable = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const b64 = (s) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, (c) => c.charCodeAt(0)); };
  async function post(action, body) {
    const r = await fetch(`${API}?action=${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || 'Something went wrong. Try again.');
    return j;
  }
  const say = (t, bad) => { const m = $('amsg'); m.textContent = t; m.hidden = !t; m.classList.toggle('bad', Boolean(bad)); };
  const pickedRegions = () => [...document.querySelectorAll('#aregions input:checked')].map((i) => i.value);
  const pickedGenres = () => [...document.querySelectorAll('#agenres input:checked')].map((i) => i.value);
  async function currentSub() { return swReg ? swReg.pushManager.getSubscription() : null; }
  async function syncAlertUI() {
    const sub = await currentSub();
    const on = Boolean(sub) && Notification.permission === 'granted';
    $('aon').hidden = on; $('asave').hidden = !on; $('atest').hidden = !on; $('aoff').hidden = !on;
    $('belldot').hidden = !on;
    const saved = JSON.parse(store.get('crew_alert_regions') || 'null');
    const pre = saved || [...state.regions];
    for (const i of document.querySelectorAll('#aregions input')) i.checked = pre.includes(i.value);
    const g = JSON.parse(store.get('crew_alert_genres') || '[]');
    for (const i of document.querySelectorAll('#agenres input')) i.checked = g.includes(i.value);
  }
  $('bell').addEventListener('click', async () => {
    say('');
    if (!pushable) {
      say(ios && !standalone ? 'On iPhone, add the app to your Home Screen first (Share, then Add to Home Screen), then open it from there to turn on alerts.' : "This browser can't do alerts. Try Chrome on Android, or the installed app on iPhone.", true);
    } else if (Notification.permission === 'denied') {
      say('Notifications are blocked for this site. Allow them in your browser or phone settings, then try again.', true);
    }
    await syncAlertUI().catch(() => {});
    $('alerts').showModal();
  });
  $('aon').addEventListener('click', async () => {
    if (!pushable) return;
    $('aon').disabled = true; say('');
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') throw new Error('Alerts need notification permission. You can allow it in your settings anytime.');
      swReg = swReg || (await navigator.serviceWorker.ready);
      const sub = (await swReg.pushManager.getSubscription()) || (await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(VAPID) }));
      const regions = pickedRegions(), genres = pickedGenres();
      await post('subscribe', { subscription: sub.toJSON(), regions, genres });
      store.set('crew_alert_regions', JSON.stringify(regions));
      store.set('crew_alert_genres', JSON.stringify(genres));
      say("You're set. Your first alert comes Thursday evening.");
    } catch (e) { say(e.message, true); }
    $('aon').disabled = false;
    syncAlertUI();
  });
  $('asave').addEventListener('click', async () => {
    try {
      const sub = await currentSub(); if (!sub) return;
      const regions = pickedRegions(), genres = pickedGenres();
      await post('prefs', { endpoint: sub.endpoint, regions, genres });
      store.set('crew_alert_regions', JSON.stringify(regions));
      store.set('crew_alert_genres', JSON.stringify(genres));
      say('Saved.');
    } catch (e) { say(e.message, true); }
  });
  $('atest').addEventListener('click', async () => {
    try { const sub = await currentSub(); if (sub) { await post('test', { endpoint: sub.endpoint }); say('Test sent. It should pop up in a few seconds.'); } }
    catch (e) { say(e.message, true); }
  });
  $('aoff').addEventListener('click', async () => {
    try {
      const sub = await currentSub();
      if (sub) { await post('unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
      say('Alerts are off. Your alert details are deleted.');
    } catch (e) { say(e.message, true); }
    syncAlertUI();
  });

  // ---------- start ----------
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js', { scope: './' }).then((r) => { swReg = r; syncAlertUI().catch(() => {}); }).catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data === 'refresh') load(); });
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && etToday() !== state.today) load(); });
  render();
  load();
})();
