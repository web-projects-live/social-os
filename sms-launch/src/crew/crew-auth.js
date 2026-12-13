// everydrop crew app sign-in (Phase 2): email code or one-tap link, then a crew name.
// Supabase Auth keeps the session in this browser. The crew-auth Edge Function sends the email and
// writes the profile; the page only reads the signed-in member's own profile.
(() => {
  const URL_ = 'https://zskqjwwcyczezouglzmi.supabase.co';
  const KEY = 'sb_publishable_PHSU2XfYkdnbAR1mZ8IC8A_TWKIXChx'; // public publishable key
  const FN = URL_ + '/functions/v1/crew-auth';
  const $ = (id) => document.getElementById(id);
  const dlg = $('account');
  if (!dlg) return;
  const sb = window.supabase && window.supabase.createClient
    ? window.supabase.createClient(URL_, KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } })
    : null;
  // For the alert settings (crew-prefs.js): the signed-in member's access token, or null.
  window.crewSession = async () => { if (!sb) return null; const { data } = await sb.auth.getSession(); return data.session ? data.session.access_token : null; };
  const ERR = {
    bad_email: "That email doesn't look right.",
    slow_down: 'Too many codes for that email. Wait 15 minutes and try again.',
    busy: "Sign-in is busy right now. Try again in a little while.",
    unavailable: "Sign-in isn't open yet. Try again soon.",
    send_failed: "The email didn't go out. Try again.",
    bad_name: 'Crew names are 2 to 24 letters or numbers (spaces, dots, dashes and underscores are fine).',
    name_taken: 'Someone already has that crew name. Try another.',
    age: 'The crew is 18+. Tick the box to confirm.',
    banned: "This account can't join the crew.",
    signed_out: 'You got signed out. Sign in again.',
  };
  const REGION = { central_fl: 'Orlando and Central FL', tampa_bay: 'Tampa Bay', south_fl: 'Miami and South FL', north_fl: 'Jacksonville and North FL' };
  let email = '', me = null;

  const say = (t, bad) => { const m = $('acmsg'); m.textContent = t || ''; m.hidden = !t; m.classList.toggle('bad', Boolean(bad)); };
  const show = (step) => { for (const s of ['acmail', 'accode', 'acprofile', 'acme']) $(s).hidden = s !== step; };
  async function call(action, body) {
    const h = { 'content-type': 'application/json' };
    if (sb) { const { data } = await sb.auth.getSession(); if (data.session) h.authorization = 'Bearer ' + data.session.access_token; }
    const r = await fetch(`${FN}?action=${action}`, { method: 'POST', headers: h, body: JSON.stringify(body || {}) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(ERR[j.error] || 'Something went wrong. Try again.');
    return j;
  }
  function paint() {
    const p = me && me.profile;
    $('acct').classList.toggle('on', Boolean(p));
    document.dispatchEvent(new CustomEvent('crew:member', { detail: Boolean(p) }));
    $('acct').setAttribute('aria-label', p ? 'Your crew account' : 'Sign in');
    const cardTitle = $('crewtitle'), cardText = $('crewtext'), cardBtn = $('crewbtn');
    if (cardTitle) {
      cardTitle.textContent = p ? `You're in the crew, ${p.display_name}` : 'Crew chat is coming';
      cardText.textContent = p
        ? "Crew chat opens here soon, and you're already in. No Instagram needed."
        : 'A group chat for the everydrop crew, right in this app. No Instagram needed. Sign in now and you\'ll be in the day it opens.';
      cardBtn.textContent = p ? 'Your account' : 'Sign in';
    }
    if (!me) { show(email ? 'accode' : 'acmail'); return; }
    if (!p) {
      $('pname').value = $('pname').value || '';
      $('page').closest('label').hidden = false;
      $('pnews').closest('label').hidden = false;
      $('pagetitle').textContent = 'Pick your crew name';
      show('acprofile');
      return;
    }
    $('mename').textContent = p.display_name;
    $('meinfo').textContent = [me.email, p.home_region ? REGION[p.home_region] : ''].filter(Boolean).join(' · ');
    show('acme');
  }
  async function refresh() {
    if (!sb) { me = null; return paint(); }
    const { data } = await sb.auth.getSession();
    if (!data.session) { me = null; return paint(); }
    try { me = await call('me'); } catch (_) { me = null; }
    paint();
  }
  const open = () => { say(''); paint(); if (!dlg.open) dlg.showModal(); };
  $('acct').addEventListener('click', open);
  const cb = $('crewbtn'); if (cb) cb.addEventListener('click', (e) => { e.preventDefault(); open(); });

  $('acsend').addEventListener('click', async () => {
    if (!sb) return say("Sign-in couldn't load. Check your connection and reopen the app.", true);
    const v = $('acemail').value.trim();
    if (!v) return say(ERR.bad_email, true);
    $('acsend').disabled = true; say('');
    try {
      await call('send', { email: v });
      email = v.toLowerCase();
      $('acsent').textContent = email;
      $('accodein').value = '';
      show('accode');
      say('Code sent. Check your email (and spam, just in case).');
      $('accodein').focus();
    } catch (e) { say(e.message, true); }
    $('acsend').disabled = false;
  });
  $('acverify').addEventListener('click', async () => {
    const code = $('accodein').value.replace(/\D/g, '');
    if (code.length < 6 || code.length > 10) return say('Type the whole code from the email.', true);
    $('acverify').disabled = true; say('');
    const { error } = await sb.auth.verifyOtp({ email, token: code, type: 'email' });
    $('acverify').disabled = false;
    if (error) return say("That code didn't work. It may have run out; send a new one.", true);
    email = ''; await refresh();
  });
  $('acback').addEventListener('click', () => { email = ''; say(''); show('acmail'); });
  $('acresend').addEventListener('click', () => { $('acemail').value = email; email = ''; show('acmail'); $('acsend').click(); });

  $('psave').addEventListener('click', async () => {
    const first = !(me && me.profile);
    const body = {
      display_name: $('pname').value, home_region: $('pregion').value || null,
      age_ok: $('page').checked, news: $('pnews').checked,
    };
    if (first && !body.age_ok) return say(ERR.age, true);
    $('psave').disabled = true; say('');
    try { const r = await call('profile', body); me.profile = r.profile; paint(); say(first ? "You're in the crew." : 'Saved.'); }
    catch (e) { say(e.message, true); }
    $('psave').disabled = false;
  });
  $('meedit').addEventListener('click', () => {
    $('pname').value = me.profile.display_name;
    $('pregion').value = me.profile.home_region || '';
    $('page').closest('label').hidden = true;
    $('pnews').closest('label').hidden = true;
    $('pagetitle').textContent = 'Edit your crew profile';
    say(''); show('acprofile');
  });
  $('meout').addEventListener('click', async () => { if (sb) await sb.auth.signOut().catch(() => {}); me = null; email = ''; say('Signed out.'); paint(); });

  // One-tap link from the email: /crew/?signin=<token hash>
  (async () => {
    const p = new URLSearchParams(location.search);
    if (p.has('account')) { // from Genre Police: "Sign in with your crew name"
      p.delete('account');
      history.replaceState(null, '', location.pathname + (p.toString() ? '?' + p : '') + location.hash);
      await refresh().catch(() => {});
      open();
      return;
    }
    const th = p.get('signin');
    if (th) {
      p.delete('signin');
      history.replaceState(null, '', location.pathname + (p.toString() ? '?' + p : '') + location.hash);
      if (sb) {
        const { error } = await sb.auth.verifyOtp({ token_hash: th, type: 'email' });
        await refresh();
        open();
        if (error) say("That sign-in link didn't work. It may have been used or run out. Send yourself a new code.", true);
        return;
      }
    }
    await refresh();
  })();
})();
