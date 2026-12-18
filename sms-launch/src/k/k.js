// Kandi journey page. URL: /k/#<tag key>   (or /k/#<tag key>.<pass> from a saved link)
// The tag key opens the bracelet. The pass (kept in this browser's storage, never a cookie) says which stop you are.
(() => {
  const K = window.KANDI;
  const $ = (id) => document.getElementById(id);
  const raw = decodeURIComponent(location.hash.slice(1) || '').trim();
  const [rawKey, rawPass] = raw.split('.');
  const key = (rawKey || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  const passKey = 'kandi_pass_' + key;
  const seenKey = 'kandi_seen_' + key;
  const claimKey = 'kandi_claim_' + key; // the pass this phone made for a claim that hasn't come back yet
  const draftKey = 'kandi_draft_' + key; // a memory being written, kept if the signal drops
  const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const newPass = () => Array.from(crypto.getRandomValues(new Uint8Array(28)), (x) => B32[x & 31]).join('');
  let justClaimed = false;
  const owner = Boolean(K.store.get('ed_key'));
  let pass = null, data = null, editingId = null;

  if (rawPass && /^[0-9A-Z]{16,40}$/i.test(rawPass)) {
    K.store.set(passKey, rawPass.toUpperCase());
    history.replaceState(null, '', location.pathname + '#' + key); // keep the pass out of screenshots
  }
  pass = K.store.get(passKey);

  function bad() { $('loading').hidden = true; $('bad').hidden = false; }

  async function load() {
    try { data = await K.call('open', { key, pass, tap: !owner }); }
    catch (e) { if (e.status === 404) return bad(); $('loading').textContent = 'Couldn\'t reach the journey. Check your signal and refresh.'; return; }
    if (!data.me && pass) { K.store.del(passKey); pass = null; }
    // A claim that never heard back: try it again with the same pass, so it can't make a second stop.
    if (!data.me && !owner && K.store.get(claimKey) && !data.resting) await claim(true).catch(() => {});
    return true;
  }

  // ---------- claiming a stop (an explicit tap, so showing a friend never adds them) ----------
  async function claim(quiet) {
    const p = K.store.get(claimKey) || newPass();
    K.store.set(claimKey, p);
    const j = await K.call('join', { key, pass: p });
    pass = j.pass; K.store.set(passKey, pass); K.store.del(claimKey);
    data = await K.call('open', { key, pass });
    justClaimed = !quiet;
  }
  $('claimBtn').onclick = async () => {
    const btn = $('claimBtn'), msg = $('claimMsg');
    btn.disabled = true; msg.hidden = true;
    try {
      await claim(false);
      render();
      try { navigator.vibrate && navigator.vibrate([35, 60, 35]); } catch (_) {}
      K.toast(`You're stop #${data.me ? data.me.stop : ''}`);
      $('save').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (err) {
      msg.textContent = err.status ? err.message : 'No signal? Tap again. You won\'t be added twice.';
      msg.className = 'small err'; msg.hidden = false;
    }
    btn.disabled = false;
  };
  $('haveLink').onclick = () => { $('linkForm').hidden = false; $('savedLink').focus(); };
  $('linkForm').onsubmit = async (e) => {
    e.preventDefault();
    const m = $('savedLink').value.trim().match(/#([0-9A-Za-z]+)\.([0-9A-Za-z]{16,40})/);
    const msg = $('claimMsg');
    if (!m || m[1].toUpperCase() !== key) { msg.textContent = 'That link is for a different bracelet, or it got cut off. Paste the whole link.'; msg.className = 'small err'; msg.hidden = false; return; }
    pass = m[2].toUpperCase(); K.store.set(passKey, pass);
    try {
      data = await K.call('open', { key, pass });
      if (!data.me) { K.store.del(passKey); pass = null; msg.textContent = 'That link didn\'t match a stop. Ask John and he can send you a new one.'; msg.className = 'small err'; msg.hidden = false; return; }
      K.store.del(claimKey); $('linkForm').hidden = true; render(); K.toast('Welcome back');
    } catch (err) { K.toast(err.message); }
  };

  // ---------- reveal ----------
  function sparkles(colors) {
    const svg = document.querySelector('#revealRing svg');
    if (!svg || !Element.prototype.animate) return;
    const r = svg.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height * 0.44;
    for (let i = 0; i < 46; i++) {
      const s = document.createElement('span');
      s.className = 'spark';
      const c = colors[i % colors.length];
      s.style.background = c; s.style.boxShadow = `0 0 10px ${c}`;
      s.style.left = cx + 'px'; s.style.top = cy + 'px';
      const sz = 3 + Math.random() * 6; s.style.width = s.style.height = sz + 'px';
      document.body.appendChild(s);
      const a = Math.random() * Math.PI * 2, d = 90 + Math.random() * 190;
      s.animate([
        { transform: 'translate(-50%,-50%) scale(1)', opacity: 1 },
        { transform: `translate(calc(-50% + ${Math.cos(a) * d}px), calc(-50% + ${Math.sin(a) * d + 40}px)) scale(.3)`, opacity: 0 },
      ], { duration: 1100 + Math.random() * 900, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'forwards' }).onfinish = () => s.remove();
    }
  }

  function reveal(line2, done) {
    const r = $('reveal');
    const colors = K.colorsOf(data.bracelet);
    $('revealRing').innerHTML = K.ringSvg(colors, { cls: '', withString: true });
    $('line2').textContent = line2;
    r.hidden = false;
    const timers = [];
    const at = (ms, fn) => timers.push(setTimeout(fn, ms));
    requestAnimationFrame(() => requestAnimationFrame(() => r.classList.add('go')));
    at(2400, () => { try { navigator.vibrate && navigator.vibrate([35, 70, 55]); } catch (_) {} sparkles(colors); });
    at(3000, () => $('line1').classList.add('show'));
    at(3900, () => $('line2').classList.add('show'));
    at(4800, () => $('cta').classList.add('show'));
    let closed = false;
    const close = () => {
      if (closed) return; closed = true;
      timers.forEach(clearTimeout);
      r.classList.add('out');
      done();
      setTimeout(() => { r.hidden = true; }, 750);
    };
    $('openBtn').onclick = close;
    $('skip').onclick = close;
  }

  // ---------- render ----------
  function render() {
    const b = data.bracelet, me = data.me;
    const colors = K.colorsOf(b);
    document.title = (b.name || 'everydrop kandi') + ' · everydrop';
    $('heroRing').innerHTML = K.ringSvg(colors);
    // The bracelet's own photo leads the page when John added one; the color ring stands in otherwise.
    const ph = $('bphoto');
    if (b.photo) { if (ph.getAttribute('src') !== b.photo) ph.src = b.photo; ph.hidden = false; $('heroRing').hidden = true; ph.onerror = () => { ph.hidden = true; $('heroRing').hidden = false; }; }
    else { ph.hidden = true; $('heroRing').hidden = false; }
    $('bname').textContent = b.name || 'everydrop kandi';
    $('bcode').textContent = b.code;
    const stops = data.stops.length;
    const resting = Boolean(data.resting);
    const days = Math.max(1, Math.round((Date.now() - new Date(b.made_at)) / 86400000));
    const places = new Set([...data.stops.map((s) => s.place), ...data.posts.map((p) => p.place)].filter(Boolean).map((x) => x.toLowerCase())).size;
    $('chips').innerHTML = resting ? '' : [
      `<span class="chip"><b>${stops}</b> ${stops === 1 ? 'stop' : 'stops'}</span>`,
      `<span class="chip"><b>${days}</b> ${days === 1 ? 'day' : 'days'} on the road</span>`,
      places ? `<span class="chip"><b>${places}</b> ${places === 1 ? 'place' : 'places'}</span>` : '',
      me ? `<span class="chip" style="border-color:var(--pink)">you're stop <b>#${me.stop}</b></span>` : '',
    ].join('');
    $('ownerBar').hidden = !owner;
    if (owner) $('studioLink').href = '/k/studio/#' + encodeURIComponent(b.code);

    const first = !resting && (owner || (me && me.stop === 1) || (!me && stops === 0));
    const canClaim = !me && !owner && !resting && b.status === 'active';
    $('claim').hidden = !(canClaim || resting);
    $('claimBtn').hidden = !canClaim;
    $('claimSub').textContent = canClaim ? `Add me as stop #${data.next_stop || stops + 1} on its journey.` :
      'This bracelet is resting for now, so its journey is private. If you held it before, open your saved link.';
    $('journeyCard').hidden = resting;
    $('letter').hidden = !first || !b.welcome;
    $('welcome').textContent = b.welcome;
    const sl = K.songLink(b.song_url || b.song_title);
    $('johnSong').innerHTML = sl ? songHtml(b.song_title || sl.label, sl.href) : '';

    if (!first && me && b.later_line) {
      const n = me.stop - 1;
      $('laterText').textContent = b.later_line.replace(/\{n\} friends?/, n === 1 ? '1 friend' : `${n} friends`).replace('{n}', String(n));
      $('later').hidden = false;
    } else $('later').hidden = true;

    $('touch').hidden = !(me && me.stop === 1);
    $('touchDone').hidden = !(me && me.has_contact);
    $('add').hidden = !me;
    $('save').hidden = !me;
    $('save').classList.toggle('fresh', justClaimed);
    if (justClaimed) { $('page').insertBefore($('save'), $('letter')); $('saveTitle').textContent = 'Save your link'; $('saveText').textContent = 'Text it to yourself or put it in your notes. It brings you back to your stop on any phone, even a new one. Keep it private.'; }
    if (me && !editingId && !$('pBody').value && K.store.get(draftKey)) $('pBody').value = K.store.get(draftKey);
    if (me && !$('pName').value) $('pName').value = me.name || '';
    $('addTitle').textContent = data.posts.some((p) => p.mine) ? 'Add another memory' : 'Add your memory';
    renderTimeline(first);
  }

  function songHtml(title, href) {
    return `<a class="song" href="${K.esc(href)}" target="_blank" rel="noopener noreferrer"><span class="note">&#9835;</span><span>${K.esc(title)}<small>the song</small></span></a>`;
  }

  function postHtml(p) {
    const sl = K.songLink(p.song);
    return `<div class="post" data-id="${K.esc(p.id)}">` +
      (p.body ? `<div class="body">${K.esc(p.body)}</div>` : '') +
      (sl ? songHtml(p.song.startsWith('https://') ? sl.label : p.song, sl.href) : '') +
      (p.photo ? `<img src="${K.esc(p.photo)}" alt="" loading="lazy">` : '') +
      `<div class="by"><span>${K.esc(p.name || (p.stop === 0 ? 'John' : 'Anonymous'))} · ${K.when(p.at)}${p.place ? ' · ' + K.esc(p.place) : ''}${p.edited ? ' · edited' : ''}</span>` +
      (p.mine ? `<button class="linkbtn" data-edit="${K.esc(p.id)}">Edit</button><button class="linkbtn" data-del="${K.esc(p.id)}">Delete</button>` : '') +
      `</div></div>`;
  }

  function renderTimeline(first) {
    const b = data.bracelet, me = data.me;
    const byStop = new Map();
    for (const p of data.posts) { const k = p.stop ?? -1; if (!byStop.has(k)) byStop.set(k, []); byStop.get(k).push(p); }
    let h = `<div class="stop john"><div class="head">Made by John</div><div class="meta">${K.when(b.made_at)}</div>`;
    if (!first && b.welcome) h += `<div class="post"><div class="body">${K.esc(b.welcome)}</div><div class="by"><span>John's note to the first friend</span></div></div>`;
    h += (byStop.get(0) || []).map(postHtml).join('') + '</div>';
    for (const s of data.stops) {
      const mine = me && me.stop === s.stop;
      h += `<div class="stop${mine ? ' me' : ''}"><div class="head">Stop #${s.stop}${s.name ? ' · ' + K.esc(s.name) : ''}${mine ? ' (you)' : ''}</div>` +
        `<div class="meta">${K.when(s.at)}${s.place ? ' · ' + K.esc(s.place) : ''}</div>` +
        ((byStop.get(s.stop) || []).map(postHtml).join('') || (mine ? '<div class="meta">Your memory goes here.</div>' : '')) + '</div>';
    }
    if (data.resting) { $('timeline').innerHTML = ''; return; }
    if (!data.stops.length) h += `<div class="stop"><div class="head">Stop #1</div><div class="meta">Waiting for the first friend.</div></div>`;
    $('timeline').innerHTML = h;
  }

  // ---------- actions ----------
  $('timeline').addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-edit]'), del = e.target.closest('[data-del]');
    if (ed) {
      const p = data.posts.find((x) => x.id === ed.dataset.edit); if (!p) return;
      editingId = p.id;
      $('pBody').value = p.body; $('pName').value = p.name; $('pSong').value = p.song; $('pPlace').value = p.place;
      $('pPhoto').hidden = true; $('pSend').textContent = 'Save changes'; $('pCancel').hidden = false; $('addTitle').textContent = 'Edit your memory';
      $('add').scrollIntoView({ behavior: 'smooth' });
    }
    if (del) {
      if (!confirm('Delete this memory?')) return;
      try { await K.call('remove', { key, pass, id: del.dataset.del }); await refresh(); K.toast('Deleted'); } catch (err) { K.toast(err.message); }
    }
  });

  function resetForm() {
    editingId = null;
    ['pBody', 'pSong', 'pPlace'].forEach((id) => { $(id).value = ''; });
    $('pPhoto').value = ''; $('pPhoto').hidden = false; $('pSend').textContent = 'Add to the journey'; $('pCancel').hidden = true;
  }
  $('pCancel').onclick = () => { resetForm(); render(); };
  $('pBody').addEventListener('input', () => { if (!editingId) K.store.set(draftKey, $('pBody').value); });

  $('postForm').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('pSend'), msg = $('pMsg');
    btn.disabled = true; msg.hidden = true;
    try {
      const fields = { body: $('pBody').value, name: $('pName').value, song: $('pSong').value, place: $('pPlace').value };
      if (editingId) await K.call('edit', { key, pass, id: editingId, ...fields });
      else {
        const f = $('pPhoto').files[0];
        const photo = f ? await K.shrink(f) : undefined;
        await K.call('post', { key, pass, ...fields, photo });
        if (fields.name.trim() || fields.place.trim()) {
          const patch = {};
          if (fields.name.trim() && !data.me.name) patch.name = fields.name;
          if (fields.place.trim() && !data.me.place) patch.place = fields.place;
          if (Object.keys(patch).length) await K.call('me', { key, pass, ...patch }).catch(() => {});
        }
      }
      if (!editingId) K.store.del(draftKey);
      K.toast(editingId ? 'Saved' : 'Added to the journey');
      resetForm(); await refresh();
    } catch (err) { msg.textContent = err.message; msg.className = 'small err'; msg.hidden = false; }
    btn.disabled = false;
  };

  $('touchForm').onsubmit = async (e) => {
    e.preventDefault();
    const v = $('contact').value.trim(); if (!v) return;
    try { await K.call('me', { key, pass, contact: v }); $('touchDone').hidden = false; $('contact').value = ''; } catch (err) { K.toast(err.message); }
  };

  $('saveBtn').onclick = async () => {
    const url = `${location.origin}/k/#${key}.${pass}`;
    try {
      if (navigator.share) { await navigator.share({ title: 'My kandi journey', text: 'My stop on this kandi\'s journey', url }); $('save').classList.remove('fresh'); return; }
    } catch (_) { return; }
    try { await navigator.clipboard.writeText(url); K.toast('Link copied. Keep it somewhere safe.'); }
    catch (_) { prompt('Copy your link:', url); }
  };

  async function refresh() { data = await K.call('open', { key, pass }); render(); }

  // ---------- start ----------
  (async () => {
    if (key.length < 10) return bad();
    const ok = await load();
    if (!ok || !data) return;
    $('loading').hidden = true;
    render();
    const n = data.me ? data.me.stop : (data.next_stop || data.stops.length + 1);
    const showPage = () => { $('page').hidden = false; };
    if (owner || !K.store.get(seenKey)) {
      K.store.set(seenKey, '1');
      reveal(data.resting ? 'This kandi is resting for now.' : `This kandi is on a journey, and you're stop #${n}.`, showPage);
    } else showPage();
    if (location.search.includes('add')) $('add').scrollIntoView();
  })();
})();
