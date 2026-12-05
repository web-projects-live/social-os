// everydrop crew app: low-friction join. Email first (one box), then install, then an optional profile
// that anyone can skip to just browse. The crew Edge Function stores the email (?action=join) and hands
// this browser a one-time key; the optional profile step (?action=join_more) needs that key.
// The site's join form can pass the key in as ?j=<id>.<key> (and alert settings as ?p=, see crew-prefs.js);
// they are moved into this browser's storage and taken out of the address bar straight away.
(() => {
  const API = 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/crew';
  const $ = (id) => document.getElementById(id);
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
  };
  const card = $('joincard'), dlg = $('welcome');
  if (!card || !dlg) return;

  // A key handed over from the site's join form.
  const q = new URLSearchParams(location.search);
  const j = q.get('j');
  if (j) {
    const m = /^([0-9a-f-]{36})\.([0-9a-f]{48})$/.exec(j);
    if (m) store.set('crew_join', JSON.stringify({ id: m[1], key: m[2], done: false }));
    store.set('crew_joined', '1');
    q.delete('j');
    history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash);
  }
  const pending = () => { try { const p = JSON.parse(store.get('crew_join') || 'null'); return p && p.id && p.key && !p.done ? p : null; } catch (_) { return null; } };

  let member = false;
  function paintCards() {
    const joined = member || store.get('crew_joined') === '1';
    card.hidden = joined || Number(store.get('crew_join_x') || 0) > Date.now();
    const crew = $('crewcard');
    if (crew) crew.hidden = !joined || Boolean(store.get('crew_card_x'));
  }
  document.addEventListener('crew:member', (e) => { member = Boolean(e.detail); paintCards(); });
  paintCards();
  $('joinx').addEventListener('click', () => { store.set('crew_join_x', String(Date.now() + 7 * 86400000)); card.hidden = true; });

  const msg = (el, t, bad) => { el.textContent = t || ''; el.hidden = !t; el.classList.toggle('bad', Boolean(bad)); };
  async function post(action, body) {
    const r = await fetch(`${API}?action=${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok || !out.ok) throw new Error(out.error === 'expired' ? 'expired' : (out.error || 'Something went wrong. Try again.'));
    return out;
  }

  // ---------- step 1: email ----------
  $('joinform').addEventListener('submit', async (e) => {
    e.preventDefault();
    const m = $('jmsg'), email = $('jemail').value.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return msg(m, 'Check your email address.', true);
    if (!$('jok').checked) return msg(m, 'Tick the box to confirm you\'re 18+ and OK with crew emails.', true);
    $('jsend').disabled = true; msg(m, '');
    try {
      let dev = null; try { dev = JSON.parse(store.get('crew_prefs') || 'null'); } catch (_) {}
      const r = await post('join', { email, consent: true, from: '/crew/', website: $('jweb').value, pid: dev && dev.id, t: dev && dev.t });
      if (r.id && r.key) store.set('crew_join', JSON.stringify({ id: r.id, key: r.key, done: false }));
      if (r.p && r.p.id && r.p.t) store.set('crew_prefs', JSON.stringify(r.p));
      store.set('crew_joined', '1');
      if (window.edt) window.edt('signup');
      paintCards();
      store.set('crew_welcome_seen', '1');
      openWelcome(Boolean(r.id && r.key));
    } catch (err) {
      msg(m, err.message === 'expired' ? 'Something went wrong. Try again.' : err.message, true);
    } finally { $('jsend').disabled = false; }
  });

  // ---------- step 2: install, step 3: optional profile ----------
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function paintInstall() {
    const can = typeof window.crewInstall === 'function' && window.crewInstall.ready();
    $('wapp').hidden = standalone;
    $('winstall').hidden = !can;
    $('wapptext').textContent = can
      ? 'One tap and everydrop sits on your home screen like any other app.'
      : ios ? 'Tap Share, then Add to Home Screen. Then open everydrop from your home screen.'
        : 'Open everydroplive.com/crew on your phone and tap Install.';
  }
  $('winstall').addEventListener('click', async () => { if (window.crewInstall) await window.crewInstall.prompt(); paintInstall(); });
  addEventListener('beforeinstallprompt', () => { if (dlg.open) paintInstall(); });

  function openWelcome(canProfile) {
    msg($('wmsg'), '');
    paintInstall();
    $('wprofile').hidden = !canProfile;
    $('wnoprof').hidden = canProfile;
    $('wsave').hidden = !canProfile;
    $('wskip').textContent = canProfile ? 'Skip, just browse' : 'Start browsing';
    if (!dlg.open) dlg.showModal();
  }
  const picked = (id) => [...document.querySelectorAll(`#${id} input:checked`)].map((i) => i.value);
  $('wsave').addEventListener('click', async () => {
    const p = pending(); if (!p) return dlg.close();
    const ig = $('wig').value.trim().replace(/^@/, '');
    if (ig && !/^[A-Za-z0-9._]{1,30}$/.test(ig)) return msg($('wmsg'), 'Instagram handles use letters, numbers, dots and underscores.', true);
    $('wsave').disabled = true; msg($('wmsg'), '');
    try {
      await post('join_more', { id: p.id, key: p.key, name: $('wname').value, instagram: ig, genres: picked('wgenres'),
        regions: picked('wregions'), wants: picked('wwants'), events: $('wevents').value });
      store.set('crew_join', JSON.stringify({ ...p, done: true }));
      msg($('wmsg'), 'Saved. Welcome to the crew.');
      setTimeout(() => dlg.close(), 1200);
    } catch (err) {
      if (err.message === 'expired') { store.set('crew_join', JSON.stringify({ ...p, done: true })); msg($('wmsg'), 'That link expired. You\'re still on the crew list.', true); }
      else msg($('wmsg'), err.message, true);
    } finally { $('wsave').disabled = false; }
  });
  $('walerts').addEventListener('click', () => {
    const p = pending(); if (p) store.set('crew_join', JSON.stringify({ ...p, done: true }));
    dlg.close();
    if (window.crewPrefs) window.crewPrefs.open();
  });
  $('wskip').addEventListener('click', () => {
    const p = pending(); if (p) store.set('crew_join', JSON.stringify({ ...p, done: true }));
    dlg.close();
  });

  // Came from the site's form, or joined here and never finished or skipped the profile step.
  // Once in the browser, and once more the first time the installed app opens.
  const seenKey = standalone ? 'crew_welcome_app' : 'crew_welcome_seen';
  if (pending() && (j || !store.get(seenKey))) { store.set(seenKey, '1'); openWelcome(true); }
})();
