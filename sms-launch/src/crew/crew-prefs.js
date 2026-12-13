// everydrop crew app: alert settings (the bell). Easy presets on top, Advanced underneath, and the
// channels for each: push on this phone, email, and text. A phone typed here is linked only after it replies YES
// to the confirm text (the sms function's optin with pid/t); the consent wording sits right above the box.
// The crew Edge Function stores the choices in public.crew_prefs. This browser keeps {id, t} for its row
// ('crew_prefs'): from the join form, from a signed-in crew account, from this phone's push alerts, or
// from the "Manage what you get" link in any crew email (?p=<id>.<t>, taken out of the address bar).
(() => {
  const API = 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/crew';
  const SMS_API = 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/sms';
  const VAPID = 'BMdsb9Hrjgv2WZ3uGubZtGBwKbxsYlhHaN1XwCsgTWxJ3Ke01Hq_bkZbyVsI1vqfapF1jPbqzXI882Y91Xiehv8';
  const $ = (id) => document.getElementById(id);
  const all = (sel) => [...document.querySelectorAll(sel)];
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
    del(k) { try { localStorage.removeItem(k); } catch (_) {} },
  };
  const dlg = $('alerts');
  if (!dlg) return;

  const pushable = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const b64 = (s) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, (c) => c.charCodeAt(0)); };
  async function post(action, body, headers) {
    const r = await fetch(`${API}?action=${action}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(headers || {}) }, body: JSON.stringify(body || {}) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) { const e = new Error(j.error && j.error !== 'expired' ? j.error : 'Something went wrong. Try again.'); e.code = j.error; throw e; }
    return j;
  }
  async function smsPost(action, body) {
    const r = await fetch(`${SMS_API}?action=${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) {
      const m = { phone: 'Enter a 10-digit US mobile number.', 'slow down': 'Too many tries. Give it an hour.', busy: 'Texts are busy right now. Try again tomorrow.', expired: 'expired' }[j.error];
      const e = new Error(m || "That didn't go through. Try again in a minute."); e.code = j.error; throw e;
    }
    return j;
  }
  let smsState = null; // {live, phone, status} from the sms function, for this crew member
  async function loadSms() {
    smsState = null;
    if (creds) { try { smsState = await smsPost('crew_status', creds); } catch (_) { smsState = null; } }
  }
  const say = (t, bad) => { const m = $('pmsg'); m.textContent = t || ''; m.hidden = !t; m.classList.toggle('bad', Boolean(bad)); };

  // ---------- who this browser is ----------
  const readCreds = () => { try { const c = JSON.parse(store.get('crew_prefs') || 'null'); return c && c.id && c.t ? c : null; } catch (_) { return null; } };
  const setCreds = (c) => { creds = { id: c.id, t: c.t }; store.set('crew_prefs', JSON.stringify(creds)); };
  let creds = readCreds();
  const q = new URLSearchParams(location.search);
  const hp = q.get('p');
  let openNow = false;
  if (hp) {
    const m = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{16,64})$/.exec(hp);
    if (m) { setCreds({ id: m[1], t: m[2] }); openNow = true; }
    q.delete('p');
    history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash);
  }

  async function currentSub() {
    if (!pushable) return null;
    const reg = await navigator.serviceWorker.getRegistration('./');
    return reg ? reg.pushManager.getSubscription() : null;
  }
  async function ensureSub() {
    if (!pushable) throw new Error(ios && !standalone
      ? 'On iPhone, add the app to your Home Screen first (Share, then Add to Home Screen), then turn on push from there.'
      : "This browser can't do push alerts. Try Chrome on Android, or pick email.");
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Push needs notification permission. You can allow it in your phone or browser settings anytime.');
    const reg = await navigator.serviceWorker.ready;
    return (await reg.pushManager.getSubscription()) || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(VAPID) });
  }
  async function sessionCreds() {
    const tok = window.crewSession ? await window.crewSession().catch(() => null) : null;
    if (!tok) return null;
    try { return (await post('prefs_session', {}, { authorization: 'Bearer ' + tok })).p; } catch (_) { return null; }
  }
  async function findCreds() {
    if (creds) return creds;
    const s = await sessionCreds();
    if (s) { setCreds(s); return creds; }
    const sub = await currentSub().catch(() => null);
    if (sub && Notification.permission === 'granted') {
      try { setCreds((await post('prefs_device', { subscription: sub.toJSON() })).p); return creds; } catch (_) { /* fall through */ }
    }
    return null;
  }

  // ---------- state ----------
  const PRESETS = {
    everything: { roundup: true, deals: true, kinds: [] },
    weekend: { roundup: true, deals: false, kinds: [] },
    big: { roundup: true, deals: true, kinds: ['festival'] },
    deals: { roundup: false, deals: true, kinds: [] },
    off: { roundup: false, deals: false, kinds: [] },
  };
  let st = null, chans = new Set();
  const presetOf = () => {
    const r = st.roundup.size > 0, d = st.deals.size > 0, k = st.kinds;
    if (!r && !d) return 'off';
    if (!r) return 'deals';
    if (!k.length) return d ? 'everything' : 'weekend';
    if (d && k.length === 1 && k[0] === 'festival') return 'big';
    return 'custom';
  };
  const emailUsable = () => Boolean(st.email && st.email_ok);
  function fromServer(p, live) {
    st = p
      ? { email: p.email, email_ok: p.email_ok, sms_ok: p.sms_ok, roundup: new Set(p.roundup), deals: new Set(p.deals), regions: p.regions, genres: p.genres, subs: p.subs || [], kinds: p.kinds, live: p.live, saved: true }
      : { email: null, email_ok: false, sms_ok: false, roundup: new Set(), deals: new Set(), regions: JSON.parse(store.get('crew_regions') || '[]'), genres: [], subs: [], kinds: [], live: live || { push: true, email: false, sms: false }, saved: false };
    if (!p) { // nothing saved yet: suggest everything, by push where this phone can do it
      const c = pushable ? ['push'] : [];
      st.roundup = new Set(c); st.deals = new Set(c);
    }
    chans = new Set([...st.roundup, ...st.deals]);
    // Niches that Genre Police suggested and the player chose to follow: tick them, then Save keeps them.
    const gp = JSON.parse(store.get('crew_gp_subs') || 'null');
    if (gp && Array.isArray(gp.subs) && gp.subs.length) {
      st.subs = [...new Set([...st.subs, ...gp.subs])];
      store.del('crew_gp_subs');
      gpNote = true;
    }
  }
  let gpNote = false;

  // The niche list comes from the show list the app already loaded (or Genre Police's lesson file).
  async function subMeta() {
    try { const c = JSON.parse(store.get('crew_cache') || 'null'); if (c && c.meta && c.meta.length) return c.meta; } catch (_) { /* fall through */ }
    try { const r = await fetch('genre-police.json', { cache: 'no-cache' }); return (await r.json()).genres || []; } catch (_) { return []; }
  }
  const escH = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  async function paintSubs() {
    const meta = await subMeta();
    let h = '';
    for (const g of meta) {
      if (!g.subs || !g.subs.length) continue;
      h += `<h4>${escH(g.label)}</h4><div class="row">` + g.subs.map((x) =>
        `<label><input type="checkbox" value="${escH(x.slug)}"${st.subs.includes(x.slug) ? ' checked' : ''}>${escH(x.label)}</label>`).join('') + '</div>';
    }
    $('psublist').innerHTML = h || '<p class="muted small">Niches load with the show list.</p>';
    if (st.subs.length) $('psubs').closest('details').open = true;
  }

  async function paint() {
    const preset = presetOf();
    for (const i of all('#ppreset input')) i.checked = i.value === preset;
    $('pcustom').hidden = preset !== 'custom';
    const union = new Set([...st.roundup, ...st.deals]);
    const shown = union.size ? union : chans;
    for (const i of all('#pchan input')) i.checked = shown.has(i.value);
    for (const i of all('#padv input[data-t]')) i.checked = st[i.dataset.t].has(i.value);
    for (const [id, key] of [['pregions', 'regions'], ['pgenres', 'genres'], ['pkinds', 'kinds']]) {
      for (const i of all(`#${id} input`)) i.checked = st[key].includes(i.value);
    }
    await paintSubs();
    // Push on this phone
    const pushBox = $('pchan').querySelector('input[value="push"]');
    let pn = '';
    if (!pushable) pn = ios && !standalone ? '(add the app to your Home Screen first)' : "(this browser can't)";
    else if (Notification.permission === 'denied') pn = '(blocked in your settings)';
    pushBox.disabled = !pushable;
    $('pushnote').textContent = pn;
    // Email
    const wantEmail = union.has('email') || (!union.size && chans.has('email'));
    let en = '';
    if (st.email) en = `(${st.email}${st.email_ok ? '' : ', unsubscribed'})`;
    if (st.live && !st.live.email && (st.email_ok || wantEmail)) en += (en ? ' ' : '') + '(first Thursday email coming soon)';
    $('emailnote').textContent = en;
    $('pemailadd').hidden = !(wantEmail && !emailUsable());
    $('pemail').closest('label').hidden = Boolean(st.email);
    // Text
    const wantSms = union.has('sms') || (!union.size && chans.has('sms'));
    let sn = '';
    if (smsState && smsState.phone) sn = `(${smsState.phone}${smsState.status === 'active' ? '' : smsState.status === 'stopped' ? ', stopped' : ', waiting for your YES'})`;
    if (st.live && !st.live.sms) sn += (sn ? ' ' : '') + '(starts soon)';
    $('smsnote').textContent = sn;
    $('psmsadd').hidden = !(wantSms && !st.sms_ok);
    $('pstop').hidden = !creds;
    const sub = await currentSub().catch(() => null);
    const pushOnHere = Boolean(sub) && pushable && Notification.permission === 'granted';
    $('ptest').hidden = !(pushOnHere && union.has('push') && st.saved);
    $('belldot').hidden = !(pushOnHere && union.has('push'));
  }

  // ---------- edits ----------
  const defaultChans = () => (chans.size ? [...chans] : pushable ? ['push'] : ['email']);
  $('ppreset').addEventListener('change', (e) => {
    const p = PRESETS[e.target.value];
    if (!p) return;
    const c = defaultChans();
    st.roundup = new Set(p.roundup ? c : []);
    st.deals = new Set(p.deals ? c : []);
    st.kinds = [...p.kinds];
    say(''); paint();
  });
  $('pchan').addEventListener('change', (e) => {
    const v = e.target.value, on = e.target.checked;
    if (on) chans.add(v); else chans.delete(v);
    if (!st.roundup.size && !st.deals.size) {
      if (on) { st.roundup = new Set(chans); st.deals = new Set(chans); st.kinds = []; }
    } else {
      for (const t of ['roundup', 'deals']) if (st[t].size) { if (on) st[t].add(v); else st[t].delete(v); }
    }
    say(''); paint();
  });
  $('padv').addEventListener('change', (e) => {
    const i = e.target;
    if (i.dataset.t) {
      if (i.checked) st[i.dataset.t].add(i.value); else st[i.dataset.t].delete(i.value);
      chans = new Set([...st.roundup, ...st.deals]);
    } else {
      const key = { pregions: 'regions', pgenres: 'genres', psubs: 'subs', pkinds: 'kinds' }[i.closest('fieldset').id];
      if (key) st[key] = all(`#${i.closest('fieldset').id} input:checked`).map((x) => x.value);
    }
    say(''); paint();
  });

  const body = () => ({ roundup: [...st.roundup], deals: [...st.deals], regions: st.regions, genres: st.genres, subs: st.subs, kinds: st.kinds });
  $('psave').addEventListener('click', async () => {
    $('psave').disabled = true; say('');
    try {
      const wantPush = st.roundup.has('push') || st.deals.has('push');
      const wantEmail = st.roundup.has('email') || st.deals.has('email');
      let sub = null;
      if (wantPush) sub = await ensureSub();
      let note = '';
      if (wantEmail && !st.email) {
        const email = $('pemail').value.trim();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Add your email, or untick email.');
        if (!$('pemailok').checked) throw new Error("Tick the box to confirm you're 18+ and OK with everydrop emails.");
        const r = await post('join', { email, consent: true, from: '/crew/', website: '', pid: creds && creds.id, t: creds && creds.t });
        store.set('crew_joined', '1');
        if (r.p && r.p.id) setCreds(r.p);
        else {
          for (const t of ['roundup', 'deals']) st[t].delete('email');
          note = " That email is already on the list, so its settings stay as they are. Change them with the \"Manage what you get\" link in any everydrop email.";
        }
      }
      const wantSms = st.roundup.has('sms') || st.deals.has('sms');
      let phone = null;
      if (wantSms && !st.sms_ok) {
        phone = $('pphone').value.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
        if (!/^[2-9]\d{9}$/.test(phone)) throw new Error('Add your 10-digit mobile number, or untick text.');
        if (!$('psmsok').checked) throw new Error("Tick the box to confirm you're 18+ and OK with everydrop texts.");
        if (!creds && !sub && !wantEmail) throw new Error('Texts link to your crew alerts, so turn on push or add your email too. For texts only, sign up at everydroplive.com/text.');
      }
      const smsWant = ['roundup', 'deals'].filter((t) => st[t].has('sms'));
      if (!creds) {
        if (!sub) throw new Error('Turn on push or add your email to save your alerts.');
        setCreds((await post('prefs_device', { subscription: sub.toJSON(), prefs: body() })).p);
      }
      const here = sub || (await currentSub().catch(() => null));
      const optin = wantEmail && Boolean(st.email) && !st.email_ok && $('pemailok').checked;
      if (wantEmail && st.email && !st.email_ok && !optin) throw new Error("Tick the box to get emails again, or untick email.");
      const r = await post('prefs_save', { pid: creds.id, t: creds.t, prefs: body(), subscription: wantPush && sub ? sub.toJSON() : null,
        endpoint: here ? here.endpoint : null, email_optin: optin });
      if (!wantPush && here) await here.unsubscribe().catch(() => {});
      if (phone) {
        const sr = await smsPost('optin', { phone, is_18_plus: true, consent_text: $('psmsconsent').innerText, page_url: location.origin + location.pathname,
          pid: creds.id, t: creds.t, crew_want: smsWant, website: '' });
        note += sr.linked ? '' : sr.held ? " Texts start soon. We'll text you then to confirm, and you reply YES." : ' Check your phone and reply YES to turn on texts.';
      }
      fromServer(r.prefs);
      await loadSms();
      await paint();
      const live = st.live || {};
      const emailOn = st.roundup.has('email') || st.deals.has('email');
      say('Saved.' + (emailOn && !live.email ? ' Your Thursday email starts soon.' : '') + note);
    } catch (e) {
      if (e.code === 'expired') { store.del('crew_prefs'); creds = null; }
      say(e.message, true);
    }
    $('psave').disabled = false;
  });

  $('ptest').addEventListener('click', async () => {
    try { const s = await currentSub(); if (s) { await post('test', { endpoint: s.endpoint }); say('Test sent. It should pop up in a few seconds.'); } }
    catch (e) { say(e.message, true); }
  });

  let stopArmed = false;
  $('pstop').addEventListener('click', async () => {
    if (!stopArmed) { stopArmed = true; $('pstop').textContent = 'Tap again to stop all alerts and emails'; return; }
    stopArmed = false; $('pstop').textContent = 'Stop everything and take me off the email list';
    try {
      const s = await currentSub().catch(() => null);
      if (creds) await post('prefs_stop', { pid: creds.id, t: creds.t, endpoint: s ? s.endpoint : null });
      if (s) await s.unsubscribe().catch(() => {});
      st.roundup = new Set(); st.deals = new Set(); st.email_ok = false;
      await paint();
      say("Done. No alerts and no emails. The show list is still here anytime, and you can turn things back on here.");
    } catch (e) { say(e.message, true); }
  });

  async function open() {
    say('');
    if (!dlg.open) dlg.showModal();
    try {
      const c = await findCreds();
      if (c) {
        try {
          const r = await post('prefs_get', c);
          fromServer(r.prefs);
          // A phone-only row, and this person is signed in: use their account's settings instead.
          if (!r.prefs.email) { const s = await sessionCreds(); if (s && s.id !== c.id) { setCreds(s); fromServer((await post('prefs_get', s)).prefs); } }
        } catch (e) {
          if (e.code !== 'expired') throw e;
          store.del('crew_prefs'); creds = null;
          fromServer(null, (await post('prefs_get', {})).live);
          say('That settings link has expired. Your choices below are a fresh start.', true);
        }
      } else {
        fromServer(null, (await post('prefs_get', {})).live);
      }
      await loadSms();
    } catch (e) {
      if (!st) fromServer(null);
      say(e.message, true);
    }
    await paint();
    if (gpNote) { gpNote = false; say('Your Genre Police niches are ticked below. Tap Save to keep them.'); }
  }
  window.crewPrefs = { open };
  $('bell').addEventListener('click', open);

  // The bell's dot: this phone gets push alerts.
  if (pushable) currentSub().then((s) => { $('belldot').hidden = !(s && Notification.permission === 'granted'); }).catch(() => {});
  if (q.has('alerts')) { // from Genre Police: open the alert settings with its niches ticked
    openNow = true; q.delete('alerts');
    history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash);
  }
  if (openNow) open();
})();
