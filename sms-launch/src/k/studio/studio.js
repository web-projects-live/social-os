// John's kandi studio: make bracelets, write their NFC tags (Web NFC, Chrome on Android), edit notes,
// add memories and look after each journey. Unlocks with the same private key as the everydrop app.
(() => {
  const K = window.KANDI;
  const $ = (id) => document.getElementById(id);
  let key = K.store.get('ed_key');
  let list = [], cur = null, picked = [], editingMem = null, photoFile = null, photoUrl = null;
  // "5 min ago", "3 hr ago", then a date.
  function ago(iso) {
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return m + ' min ago';
    if (m < 24 * 60) return Math.round(m / 60) + ' hr ago';
    return K.when(iso);
  }
  const auth = () => ({ 'x-everydrop-token': key });
  const api = (action, body) => K.call(action, body, auth());

  function show(view) {
    $('locked').hidden = view !== 'locked';
    $('listView').hidden = view !== 'list';
    $('oneView').hidden = view !== 'one';
    $('newBtn').hidden = view !== 'list';
    $('backBtn').hidden = view !== 'one';
    $('appLink').hidden = view === 'one';
    window.scrollTo(0, 0);
  }

  // ---------- unlock ----------
  $('keyForm').onsubmit = async (e) => {
    e.preventDefault();
    key = $('keyIn').value.trim();
    try { await api('admin_list'); K.store.set('ed_key', key); $('keyIn').value = ''; route(); }
    catch (err) { $('keyErr').textContent = err.status === 401 ? 'That key didn\'t work.' : 'Couldn\'t reach the server.'; $('keyErr').hidden = false; }
  };

  // ---------- list ----------
  async function loadList() {
    const j = await api('admin_list');
    list = j.bracelets;
    $('cfgWelcome').value = j.config.default_welcome; $('cfgLater').value = j.config.later_line;
    $('blist').innerHTML = list.map((b) => {
      const tag = b.tag_locked ? '<span class="tag good">tag locked</span>' : b.tag_written_at ? '<span class="tag good">tag written</span>' : '<span class="tag warn">tag not written</span>';
      const rest = b.status === 'retired' ? ' <span class="tag">resting</span>' : '';
      const bits = [`${b.taps ?? 0} ${b.taps === 1 ? 'tap' : 'taps'}`, `${b.stops} ${b.stops === 1 ? 'stop' : 'stops'}`, `${b.posts} ${b.posts === 1 ? 'memory' : 'memories'}`];
      if (b.last_tap_at) bits.push(`last tap ${ago(b.last_tap_at)}`);
      if (b.contacts) bits.push(`${b.contacts} @${b.contacts === 1 ? '' : 's'} for you`);
      return `<button class="bitem" data-code="${K.esc(b.code)}">${K.ringSvg(K.colorsOf(b), { n: 12, charm: false })}` +
        `<span><span class="t">${K.esc(b.name || 'Untitled')}</span> <span class="muted small">${K.esc(b.code)}</span><br>` +
        `<span class="small muted">${bits.join(' · ')}</span><br>${tag}${rest}</span></button>`;
    }).join('');
    $('empty').hidden = list.length > 0;
    $('qrSheetCard').hidden = !list.length;
    $('qrPick').innerHTML = list.map((b) => `<label><input type="checkbox" value="${K.esc(b.code)}"${b.status === 'active' ? ' checked' : ''}> ${K.esc(b.name || 'Untitled')} <span class="muted small">${K.esc(b.code)}</span></label>`).join('');
  }
  $('blist').onclick = (e) => { const b = e.target.closest('[data-code]'); if (b) location.hash = b.dataset.code; };
  $('cfgSave').onclick = async () => {
    try { await api('admin_config', { default_welcome: $('cfgWelcome').value, later_line: $('cfgLater').value }); K.toast('Wording saved'); }
    catch (err) { K.toast(err.message); }
  };
  $('newBtn').onclick = () => { location.hash = 'new'; };
  $('backBtn').onclick = () => { location.hash = ''; };

  // ---------- one bracelet ----------
  function swatches() {
    $('swatches').innerHTML = K.PALETTE.map((c) => {
      const i = picked.indexOf(c);
      return `<button type="button" class="sw${i >= 0 ? ' on' : ''}" data-c="${c}" style="background:${c};color:${c}" aria-label="${c}${i >= 0 ? ', picked ' + (i + 1) : ''}"></button>`;
    }).join('');
    $('oRing').innerHTML = K.ringSvg(picked.length ? picked : K.colorsOf(null));
  }
  $('swatches').onclick = (e) => {
    const s = e.target.closest('[data-c]'); if (!s) return;
    const c = s.dataset.c, i = picked.indexOf(c);
    if (i >= 0) picked.splice(i, 1); else if (picked.length < 12) picked.push(c);
    swatches();
  };

  function fillForm(j) {
    const b = j ? j.bracelet : null;
    $('fName').value = b ? b.name : '';
    $('fWelcome').value = b ? b.own_welcome : '';
    $('fWelcome').placeholder = $('cfgWelcome').value || '';
    $('fSongTitle').value = b ? b.song_title : '';
    $('fSongUrl').value = b ? b.song_url : '';
    $('fStatus').value = b ? b.status : 'active';
    $('fPhoto').value = ''; $('fCam').value = '';
    setPhoto(null);
    $('colorNote').hidden = true;
    $('fPhotoNow').innerHTML = b && b.photo ? `Current photo: <a href="${K.esc(b.photo)}" target="_blank" rel="noopener">view</a> · <button type="button" class="linkbtn" id="photoClear">remove</button>` : '';
    picked = b ? [...b.colors] : [];
    swatches();
  }

  function renderOne(j) {
    cur = j;
    const b = j.bracelet;
    $('oTitle').textContent = b.name || 'Untitled';
    $('oCode').textContent = b.code;
    const contacts = j.stops.filter((s) => s.contact).length;
    $('oChips').innerHTML = `<span class="chip"><b>${b.taps ?? 0}</b> taps</span>` + (b.last_tap_at ? `<span class="chip">last tap <b>${ago(b.last_tap_at)}</b></span>` : '') + `<span class="chip"><b>${j.stops.length}</b> stops</span><span class="chip"><b>${j.posts.length}</b> memories</span>` +
      (contacts ? `<span class="chip"><b>${contacts}</b> left you their @</span>` : '');
    $('tagCard').hidden = false; $('memCard').hidden = false;
    $('oUrl').textContent = b.url;
    $('oQr').innerHTML = qrSvg(b.tag_key);
    $('previewBtn').href = '/k/#' + b.tag_key;
    $('tagStatus').innerHTML = b.tag_locked ? '<span class="tag good">written and locked</span>' :
      b.tag_written_at ? `<span class="tag good">written ${K.when(b.tag_written_at)}</span>` : '<span class="tag warn">not written yet</span>';
    $('writeBtn').hidden = b.tag_locked; $('lockChk').parentElement.hidden = b.tag_locked; $('rekeyBtn').hidden = b.tag_locked;
    $('noNfc').hidden = 'NDEFReader' in window;
    fillForm(j);
    renderTimeline();
  }

  function renderTimeline() {
    const j = cur;
    const byStop = new Map();
    for (const p of j.posts) { const k = p.stop ?? -1; if (!byStop.has(k)) byStop.set(k, []); byStop.get(k).push(p); }
    const post = (p) => `<div class="post${p.hidden ? ' hidden-item' : ''}">` +
      (p.body ? `<div class="body">${K.esc(p.body)}</div>` : '') +
      (p.song ? `<div class="small">&#9835; ${K.esc(p.song)}</div>` : '') +
      (p.photo ? `<img src="${K.esc(p.photo)}" alt="" loading="lazy">` : '') +
      `<div class="by"><span>${K.esc(p.name || 'Anonymous')} · ${K.when(p.at)}${p.place ? ' · ' + K.esc(p.place) : ''}</span>` +
      (p.stop === 0 ? `<button class="linkbtn" data-medit="${p.id}">Edit</button>` : '') +
      `<button class="linkbtn" data-hidepost="${p.id}" data-h="${p.hidden ? 0 : 1}">${p.hidden ? 'Unhide' : 'Hide'}</button></div></div>`;
    let h = `<div class="stop john"><div class="head">You made it</div><div class="meta">${K.when(j.bracelet.made_at)}</div>${(byStop.get(0) || []).map(post).join('')}</div>`;
    for (const s of j.stops) {
      h += `<div class="stop${s.hidden ? ' hidden-item' : ''}"><div class="head">Stop #${s.stop}${s.name ? ' · ' + K.esc(s.name) : ''}</div>` +
        `<div class="meta">${K.when(s.at)}${s.place ? ' · ' + K.esc(s.place) : ''} · ${s.taps ?? 0} ${s.taps === 1 ? 'tap' : 'taps'} · last seen ${ago(s.last_seen_at)}</div>` +
        (s.contact ? `<div class="post" style="border-color:var(--pink)"><b>Their @ for you:</b> ${K.esc(s.contact)}</div>` : '') +
        (byStop.get(s.stop) || []).map(post).join('') +
        `<div class="by small" style="margin-top:6px"><button class="linkbtn" data-reissue="${s.id}">New link for them</button> · ` +
        `<button class="linkbtn" data-hidestop="${s.id}" data-h="${s.hidden ? 0 : 1}">${s.hidden ? 'Unhide stop' : 'Hide stop'}</button></div></div>`;
    }
    if (!j.stops.length) h += '<div class="stop"><div class="head">Stop #1</div><div class="meta">Waiting for the first tap.</div></div>';
    $('oTimeline').innerHTML = h;
  }

  $('oTimeline').onclick = async (e) => {
    const t = e.target;
    try {
      if (t.dataset.hidepost) renderOne(await api('admin_hide', { id: cur.bracelet.id, post_id: t.dataset.hidepost, hidden: t.dataset.h === '1' }));
      else if (t.dataset.hidestop) renderOne(await api('admin_hide', { id: cur.bracelet.id, holder_id: t.dataset.hidestop, hidden: t.dataset.h === '1' }));
      else if (t.dataset.reissue) {
        if (!confirm('Make a new link for this person? Their old saved link stops working for editing.')) return;
        const r = await api('admin_reissue', { id: cur.bracelet.id, holder_id: t.dataset.reissue });
        await shareOrCopy(r.url, 'Their new link is copied. Send it to them privately.');
      } else if (t.dataset.medit) {
        const p = cur.posts.find((x) => x.id === t.dataset.medit); if (!p) return;
        editingMem = p.id; $('mBody').value = p.body; $('mSong').value = p.song; $('mPlace').value = p.place;
        $('mPhoto').hidden = true; $('mSend').textContent = 'Save memory'; $('mCancel').hidden = false;
        $('memCard').scrollIntoView({ behavior: 'smooth' });
      }
    } catch (err) { K.toast(err.message); }
  };

  async function shareOrCopy(url, copied) {
    try { if (navigator.share) { await navigator.share({ url }); return; } } catch (_) { return; }
    try { await navigator.clipboard.writeText(url); K.toast(copied); } catch (_) { prompt('Copy this link:', url); }
  }

  // ---------- bracelet photo + bead colors ----------
  function setPhoto(f) {
    photoFile = f;
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = f ? URL.createObjectURL(f) : null;
    $('fPhotoPrev').hidden = !f;
    if (f) $('fPhotoPrev').src = photoUrl; else $('fPhotoPrev').removeAttribute('src');
  }
  // Each palette color's hue (white has none, so the photo never picks it).
  const HUES = K.PALETTE.map((hex) => {
    const [h, s] = hsv(parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16));
    return s < 0.2 ? null : h;
  });
  function hsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [(h * 60 + 360) % 360, mx ? d / mx : 0, mx];
  }
  // Pony beads are bright and saturated; skin, tables and shadows mostly aren't. So keep only vivid
  // pixels, give each one to the nearest palette hue, and keep the colors that cover a real share.
  async function beadColors(f) {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = photoUrl; });
    const sc = Math.min(1, 160 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * sc)), h = Math.max(1, Math.round(img.naturalHeight * sc));
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0, w, h);
    const px = cx.getImageData(0, 0, w, h).data;
    const counts = new Array(K.PALETTE.length).fill(0);
    let kept = 0;
    for (let i = 0; i < px.length; i += 4) {
      const [hu, sa, va] = hsv(px[i], px[i + 1], px[i + 2]);
      if (sa < 0.5 || va < 0.4) continue;
      let best = -1, bd = 999;
      HUES.forEach((ph, j) => { if (ph === null) return; const d = Math.min(Math.abs(hu - ph), 360 - Math.abs(hu - ph)); if (d < bd) { bd = d; best = j; } });
      if (best >= 0 && bd <= 30) { counts[best]++; kept++; }
    }
    if (kept < (w * h) * 0.005) return [];
    return counts.map((n, j) => [n, K.PALETTE[j]]).filter(([n]) => n / kept >= 0.05).sort((a, b) => b[0] - a[0]).slice(0, 8).map(([, c]) => c);
  }
  async function onPhoto(input) {
    const f = input.files[0]; if (!f) return;
    setPhoto(f);
    const note = $('colorNote');
    try {
      const found = await beadColors(f);
      if (found.length) {
        picked = found; swatches();
        note.textContent = `I picked ${found.length} ${found.length === 1 ? 'color' : 'colors'} from your photo. Tap a swatch to add or remove one. White beads you add by hand.`;
      } else note.textContent = "I couldn't spot the bead colors in that photo, so tap them in yourself.";
    } catch (err) { note.textContent = "I couldn't read that photo's colors, so tap them in yourself."; }
    note.hidden = false;
  }
  $('fCam').onchange = () => onPhoto($('fCam'));
  $('fPhoto').onchange = () => onPhoto($('fPhoto'));

  $('fPhotoNow').onclick = async (e) => {
    if (e.target.id !== 'photoClear' || !cur) return;
    try { renderOne(await api('admin_update', { id: cur.bracelet.id, photo_clear: true })); K.toast('Photo removed'); } catch (err) { K.toast(err.message); }
  };

  $('editForm').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('saveBtn'); btn.disabled = true; $('saveMsg').hidden = true;
    try {
      const f = photoFile;
      const body = {
        name: $('fName').value, colors: picked, welcome: $('fWelcome').value,
        song_title: $('fSongTitle').value, song_url: $('fSongUrl').value, status: $('fStatus').value,
        photo: f ? await K.shrink(f) : undefined,
      };
      if (cur) renderOne(await api('admin_update', { id: cur.bracelet.id, ...body }));
      else { const j = await api('admin_create', body); renderOne(j); history.replaceState(null, '', '#' + j.bracelet.code); }
      K.toast('Saved');
    } catch (err) { $('saveMsg').textContent = err.message; $('saveMsg').className = 'small err'; $('saveMsg').hidden = false; }
    btn.disabled = false;
  };

  $('memForm').onsubmit = async (e) => {
    e.preventDefault();
    if (!cur) return;
    const btn = $('mSend'); btn.disabled = true;
    try {
      if (editingMem) renderOne(await api('admin_post_edit', { id: cur.bracelet.id, post_id: editingMem, body: $('mBody').value, song: $('mSong').value, place: $('mPlace').value }));
      else {
        const f = $('mPhoto').files[0];
        renderOne(await api('admin_post', { id: cur.bracelet.id, body: $('mBody').value, song: $('mSong').value, place: $('mPlace').value, photo: f ? await K.shrink(f) : undefined }));
      }
      resetMem(); K.toast('Memory saved');
    } catch (err) { K.toast(err.message); }
    btn.disabled = false;
  };
  function resetMem() { editingMem = null; ['mBody', 'mSong', 'mPlace'].forEach((id) => { $(id).value = ''; }); $('mPhoto').value = ''; $('mPhoto').hidden = false; $('mSend').textContent = 'Add memory'; $('mCancel').hidden = true; }
  $('mCancel').onclick = resetMem;

  $('copyBtn').onclick = () => cur && shareOrCopy(cur.bracelet.url, 'Link copied');
  $('rekeyBtn').onclick = async () => {
    if (!cur || !confirm('Give this bracelet a new link? The old tag link and any printed QR code stop working until you write the tag or print the QR again.')) return;
    try { renderOne(await api('admin_rekey', { id: cur.bracelet.id })); K.toast('New link ready. Write the tag again.'); } catch (err) { K.toast(err.message); }
  };

  // ---------- QR codes ----------
  // A short all-caps link (everydroplive.com/K/<key>, sent on to /k/#<key> by the 404 page) fits the
  // compact alphanumeric QR mode. Tiny prints use the 25x25 code so each square is as big as possible;
  // bigger prints use the sturdier 29x29 code that still reads when the sticker gets scuffed.
  const QR_SIZES = [8, 10, 12, 15, 20, 25, 30];
  const qrText = (tagKey) => 'HTTPS://EVERYDROPLIVE.COM/K/' + tagKey;
  function qrMatrix(tagKey, mm) {
    const q = window.qrcode(0, mm && mm <= 12 ? 'L' : 'Q');
    q.addData(qrText(tagKey), 'Alphanumeric'); q.make();
    return q;
  }
  function qrSvg(tagKey, mm) {
    const q = qrMatrix(tagKey, mm), n = q.getModuleCount(), m = 2, t = n + 2 * m;
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`;
    const size = mm ? ` width="${mm}mm" height="${mm}mm"` : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${t} ${t}"${size} shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width="${t}" height="${t}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  }
  const qrMm = () => Number(K.store.get('kandi_qr_mm')) || 12;
  function syncSize(v) { K.store.set('kandi_qr_mm', String(v)); document.querySelectorAll('.qrsize').forEach((s) => { s.value = String(v); }); }
  document.querySelectorAll('.qrsize').forEach((s) => { s.onchange = () => syncSize(s.value); });
  syncSize(qrMm());
  const withLabel = (box) => Boolean($(box).querySelector('.qrLabel').checked);
  function printQr(cells) {
    $('printSheet').innerHTML = cells.map((c) =>
      `<div class="qrcell">${qrSvg(c.key, c.mm)}${c.label ? `<div>${K.esc(c.label)}</div>` : ''}</div>`).join('');
    setTimeout(() => window.print(), 60);
  }
  $('qrPrint').onclick = () => {
    if (!cur) return;
    const b = cur.bracelet;
    printQr([{ key: b.tag_key, mm: qrMm(), label: withLabel('tagCard') ? b.code : '' }]);
  };
  $('qrTest').onclick = () => {
    if (!cur) return;
    const b = cur.bracelet;
    printQr(QR_SIZES.map((mm) => ({ key: b.tag_key, mm, label: `${(mm / 10).toFixed(1)} cm` })));
  };
  $('qrSheetBtn').onclick = async () => {
    const codes = [...$('qrPick').querySelectorAll('input:checked')].map((i) => i.value);
    const pick = list.filter((b) => codes.includes(b.code));
    if (!pick.length) { K.toast('Tick at least one bracelet'); return; }
    const lab = withLabel('qrSheetCard'), btn = $('qrSheetBtn');
    btn.disabled = true;
    try {
      // The list doesn't carry each bracelet's link, so read each ticked one first.
      for (const b of pick) if (!b.tag_key) b.tag_key = (await api('admin_get', { id: b.id })).bracelet.tag_key;
      printQr(pick.map((b) => ({ key: b.tag_key, mm: qrMm(), label: lab ? b.code : '' })));
    } catch (err) { K.toast(err.message || 'Couldn\'t load the codes. Try again.'); }
    btn.disabled = false;
  };
  $('qrSave').onclick = () => {
    if (!cur) return;
    const b = cur.bracelet, q = qrMatrix(b.tag_key), n = q.getModuleCount(), m = 2, px = 24;
    const cv = document.createElement('canvas'); cv.width = cv.height = (n + 2 * m) * px;
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.fillStyle = '#000';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) g.fillRect((c + m) * px, (r + m) * px, px, px);
    cv.toBlob(async (blob) => {
      const file = new File([blob], `${b.code}-qr.png`, { type: 'image/png' });
      try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: b.code + ' QR' }); return; } } catch (_) { return; }
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }, 'image/png');
  };

  // ---------- NFC ----------
  let nfcAbort = null;
  function nfcState(html, busy) {
    $('nfcState').hidden = !html;
    $('nfcState').innerHTML = (busy ? '<span class="pulse"></span>' : '') + html + (busy ? '<div class="row" style="justify-content:center"><button class="btn btn-ghost btn-small" type="button" id="nfcCancel">Cancel</button></div>' : '');
    const c = $('nfcCancel'); if (c) c.onclick = () => { if (nfcAbort) nfcAbort.abort(); nfcState(''); };
  }
  // Waits for the tag to be tapped again and says whether it reads back the expected link.
  function readBack(nd, url, signal) {
    return new Promise((resolve, reject) => {
      const scan = new AbortController();
      signal.addEventListener('abort', () => { scan.abort(); reject(new DOMException('Stopped', 'AbortError')); }, { once: true });
      nd.onreadingerror = () => {}; // keep waiting for a clean read
      nd.onreading = (ev) => {
        scan.abort();
        const dec = new TextDecoder();
        const urls = ev.message.records.filter((r) => r.recordType === 'url' || r.recordType === 'absolute-url').map((r) => dec.decode(r.data));
        resolve(urls.includes(url));
      };
      nd.scan({ signal: scan.signal }).catch((e) => { if (e.name !== 'AbortError') reject(e); });
    });
  }
  $('writeBtn').onclick = async () => {
    if (!cur) return;
    if (!('NDEFReader' in window)) { $('noNfc').hidden = false; return; }
    const url = cur.bracelet.url;
    const lock = $('lockChk').checked;
    if (lock && !confirm('Lock this tag for good? I\'ll write it, check that it reads back right, and only then lock it. It can never be changed after.')) return;
    const nd = new NDEFReader();
    nfcAbort = new AbortController();
    const timer = setTimeout(() => nfcAbort && nfcAbort.abort(), 90000);
    try {
      nfcState('Hold the tag flat against the back of your phone, near the camera.', true);
      await nd.write({ records: [{ recordType: 'url', data: url }] }, { signal: nfcAbort.signal });
      try { navigator.vibrate && navigator.vibrate([40, 50, 40]); } catch (_) {}
      await api('admin_tag', { id: cur.bracelet.id, locked: false });
      let locked = false;
      if (lock && 'makeReadOnly' in nd) {
        nfcState('Written. Lift the tag away, then tap it again so I can check it before locking.', true);
        const ok = await readBack(nd, url, nfcAbort.signal);
        if (!ok) throw Object.assign(new Error('mismatch'), { name: 'Mismatch' });
        nfcState('It reads back right. Keep holding it there to lock it…', true);
        await nd.makeReadOnly({ signal: nfcAbort.signal });
        locked = true;
        try { navigator.vibrate && navigator.vibrate([60, 40, 60]); } catch (_) {}
        await api('admin_tag', { id: cur.bracelet.id, locked: true });
      }
      nfcState(locked ? '<b class="ok">Checked and locked.</b> Tap it with your phone to try it.' :
        (lock ? '<b class="ok">Written.</b> This phone can\'t lock tags, so it stays unlocked.' : '<b class="ok">Written.</b> Tap it with your phone to try it.'));
      renderOne(await api('admin_get', { id: cur.bracelet.id }));
    } catch (err) {
      if (err.name === 'AbortError') nfcState('Stopped. Tap Write tag to try again.');
      else if (err.name === 'Mismatch') nfcState('<span class="err">That tag didn\'t read back this bracelet\'s link, so I didn\'t lock it. Tap Write tag to try again.</span>');
      else if (err.name === 'NotAllowedError') nfcState('<span class="err">Chrome needs permission to use NFC. Allow it and try again.</span>');
      else if (err.name === 'NotSupportedError') nfcState('<span class="err">NFC is off or this phone can\'t write tags. Turn NFC on in settings.</span>');
      else nfcState(`<span class="err">That didn't work (${K.esc(err.message || err.name)}). Hold the tag still and try again. Tags on metal often won't read.</span>`);
    } finally { clearTimeout(timer); nfcAbort = null; }
  };

  // ---------- routing ----------
  async function route() {
    if (!key) { show('locked'); return; }
    const h = decodeURIComponent(location.hash.slice(1));
    try {
      if (h === 'new') {
        cur = null; await loadList().catch(() => {}); fillForm(null);
        $('oTitle').textContent = 'New bracelet'; $('oCode').textContent = ''; $('oChips').innerHTML = '';
        $('tagCard').hidden = true; $('memCard').hidden = true; $('oTimeline').innerHTML = '<div class="muted small">Save it first, then write the tag.</div>';
        show('one'); $('fName').focus(); return;
      }
      await loadList();
      if (h) {
        const b = list.find((x) => x.code.toUpperCase() === h.toUpperCase());
        if (b) { renderOne(await api('admin_get', { id: b.id })); show('one'); resetMem(); nfcState(''); return; }
      }
      show('list');
    } catch (err) {
      if (err.status === 401) { K.store.del('ed_key'); key = null; $('keyErr').textContent = 'Your saved key stopped working. Paste it again.'; $('keyErr').hidden = false; show('locked'); }
      else K.toast(err.message);
    }
  }
  window.addEventListener('hashchange', route);
  route();
})();
