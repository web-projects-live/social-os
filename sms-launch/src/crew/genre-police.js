// Genre Police: learn EDM subgenres by ear, inside the everydrop crew app.
// - Discovery: a blind "vibe check" (like/skip 12 clips) and a browsable genre map.
// - Challenge: 10 blind clips, pick the subgenre from 4, with score, streak and a rank.
// - Every like feeds suggested niches; "Get alerts for these" hands them to the alert settings
//   (crew-prefs.js ticks them, the person taps Save).
// Audio: 30-second previews from Apple Music, looked up in the player's own browser through the
// iTunes Search API (JSONP) only after they tap. Nothing is downloaded or re-hosted, no cookies.
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* private mode */ } },
  };
  const API = 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/crew';
  // The crew sign-in session (same browser storage as the crew app), only to put scores on the board.
  const sb = window.supabase && window.supabase.createClient
    ? window.supabase.createClient('https://zskqjwwcyczezouglzmi.supabase.co', 'sb_publishable_PHSU2XfYkdnbAR1mZ8IC8A_TWKIXChx',
      { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } })
    : null;
  async function token() { if (!sb) return null; try { const { data } = await sb.auth.getSession(); return data.session ? data.session.access_token : null; } catch (_) { return null; } }
  async function gp(action, body) {
    const t = await token();
    if (!t) return { ok: false, error: 'signed_out' };
    try {
      const r = await fetch(`${API}?action=${action}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` }, body: JSON.stringify(body || {}) });
      return await r.json();
    } catch (_) { return { ok: false, error: 'offline' }; }
  }
  const aud = $('aud');

  let DATA = [];          // [{slug,label,subs:[{slug,label,bpm,vibe,listen_for,tracks,spotify}]}]
  let SUBS = [];          // flat list, each with .parent and .plabel
  const bySlug = {};
  const likes = new Map(JSON.parse(store.get('gp_likes') || '[]')); // slug -> score
  const saveLikes = () => store.set('gp_likes', JSON.stringify([...likes]));
  const like = (slug, n = 1) => { likes.set(slug, (likes.get(slug) || 0) + n); if (likes.get(slug) <= 0) likes.delete(slug); saveLikes(); };

  // ---------- data ----------
  async function loadData() {
    for (const url of [`${API}?action=genre_police`, 'genre-police.json']) {
      try {
        const r = await fetch(url, { cache: 'no-cache' });
        const j = await r.json();
        if (j.ok && j.genres && j.genres.length) return j.genres;
      } catch (_) { /* try the next one */ }
    }
    return [];
  }

  // ---------- previews (Apple Music, via JSONP in the player's browser) ----------
  let prevCache = {};
  try { prevCache = JSON.parse(sessionStorage.getItem('gp_prev') || '{}'); } catch (_) { prevCache = {}; }
  let misses = 0; // clips in a row we couldn't load: tells us when the previews are out of reach
  let cbN = 0;
  function jsonp(url, ms = 8000) {
    return new Promise((resolve, reject) => {
      const name = `gpcb${Date.now()}${cbN++}`;
      const s = document.createElement('script');
      const done = (fn, v) => { clearTimeout(t); delete window[name]; s.remove(); fn(v); };
      const t = setTimeout(() => done(reject, new Error('timeout')), ms);
      window[name] = (j) => done(resolve, j);
      s.onerror = () => done(reject, new Error('load'));
      s.src = `${url}&callback=${name}`;
      document.head.appendChild(s);
    });
  }
  const norm = (t) => String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  async function preview(tr) {
    const key = `${tr.artist}|${tr.title}`;
    if (key in prevCache) return prevCache[key];
    let hit = null;
    try {
      const term = encodeURIComponent(`${tr.artist} ${tr.title}`);
      const j = await jsonp(`https://itunes.apple.com/search?term=${term}&media=music&entity=song&limit=10`);
      const a = norm(tr.artist), t = norm(tr.title);
      const ok = (j.results || []).filter((x) => x.previewUrl);
      hit = ok.find((x) => norm(x.artistName).includes(a) && norm(x.trackName).startsWith(t))
        || ok.find((x) => norm(x.artistName).includes(a) && norm(x.trackName).includes(t))
        || null;
      if (hit) hit = { url: hit.previewUrl, apple: hit.trackViewUrl, art: hit.artworkUrl100 };
    } catch (_) { return null; } // network trouble: don't cache, try again later
    prevCache[key] = hit;
    try { sessionStorage.setItem('gp_prev', JSON.stringify(prevCache)); } catch (_) { /* full */ }
    return hit;
  }
  const spotifyLink = (sub, tr) => (sub && sub.spotify) ? sub.spotify
    : `https://open.spotify.com/search/${encodeURIComponent(tr ? `${tr.artist} ${tr.title}` : `${sub.label}`)}`;

  // One player for the whole page, with a progress bar and a "now playing" button.
  let playing = null; // {btn, bar}
  function stop() {
    aud.pause();
    if (playing) { playing.btn.classList.remove('on'); playing.btn.textContent = '▶'; if (playing.bar) playing.bar.style.width = '0'; }
    playing = null;
  }
  aud.addEventListener('timeupdate', () => { if (playing && playing.bar && aud.duration) playing.bar.style.width = `${(aud.currentTime / aud.duration) * 100}%`; });
  aud.addEventListener('ended', () => stop());
  async function play(url, btn, bar) {
    if (playing && playing.btn === btn) { stop(); return; }
    stop();
    aud.src = url;
    playing = { btn, bar };
    btn.classList.add('on'); btn.textContent = '❚❚';
    try { await aud.play(); } catch (_) { stop(); }
  }

  // ---------- views ----------
  const views = ['vHome', 'vVibe', 'vMap', 'vSub', 'vChal', 'vDone', 'vBoard'];
  let back = 'vHome';
  function show(v) {
    stop();
    for (const x of views) $(x).hidden = x !== v;
    $('gpHome').hidden = v === 'vHome';
    window.scrollTo(0, 0);
  }
  $('gpHome').addEventListener('click', () => home());
  function home() {
    const b = JSON.parse(store.get('gp_best') || 'null');
    $('best').textContent = b ? `Your best challenge score: ${b.score}/10 (${b.rank}).` : '';
    show('vHome');
  }
  document.querySelectorAll('.mode').forEach((m) => m.addEventListener('click', () => {
    const go = m.dataset.go;
    if (go === 'vibe') startVibe();
    else if (go === 'map') showMap();
    else if (go === 'board') showBoard();
    else startChallenge();
  }));

  const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const pickTrack = (sub) => sub.tracks[Math.floor(Math.random() * sub.tracks.length)];

  // A clip for a subgenre: tries its tracks in random order until one has a preview.
  async function clipFor(sub) {
    for (const tr of shuffle(sub.tracks)) {
      const p = await preview(tr);
      if (p) { misses = 0; return { tr, p }; }
    }
    misses++;
    return null;
  }
  const offline = () => misses >= 3;
  const offlineMsg = "Can't reach the music previews right now. Check your connection and try again.";

  // ---------- discovery: vibe check ----------
  let vibe = null;
  function startVibe() {
    // 12 clips that spread across the main sounds: two per family, different niches.
    const picks = [];
    for (const g of shuffle(DATA)) picks.push(...shuffle(g.subs).slice(0, 2));
    vibe = { list: shuffle(picks).slice(0, 12), i: 0, liked: [], cur: null };
    show('vVibe');
    nextVibe();
  }
  async function nextVibe() {
    if (vibe.i >= vibe.list.length) { results('vibe'); return; }
    const sub = vibe.list[vibe.i];
    $('vibeCount').textContent = `Clip ${vibe.i + 1} of ${vibe.list.length}`;
    $('vibeMsg').textContent = 'Finding a clip…';
    $('vibePlay').disabled = true; $('vibeBar').style.width = '0';
    vibe.cur = await clipFor(sub);
    if (!vibe.cur) {
      if (offline()) { $('vibeMsg').textContent = offlineMsg; return; }
      vibe.i++; nextVibe(); return;
    }
    $('vibePlay').disabled = false;
    $('vibeMsg').textContent = 'Tap play, then tell us how it hits.';
  }
  $('vibePlay').addEventListener('click', () => { if (vibe && vibe.cur) play(vibe.cur.p.url, $('vibePlay'), $('vibeBar')); });
  function vibeAnswer(yes) {
    if (!vibe || !vibe.cur) return;
    const sub = vibe.list[vibe.i];
    if (yes) { vibe.liked.push(sub.slug); like(sub.slug, 2); }
    stop(); vibe.i++; nextVibe();
  }
  $('vibeYes').addEventListener('click', () => vibeAnswer(true));
  $('vibeNo').addEventListener('click', () => vibeAnswer(false));
  $('vibeSkip').addEventListener('click', () => { stop(); vibe.i++; nextVibe(); });

  // ---------- discovery: the map ----------
  function showMap() {
    $('mapList').innerHTML = DATA.map((g) => `<h3 class="gp-genre">${esc(g.label)}</h3><div class="tiles">${
      g.subs.map((s) => `<button class="tile${likes.has(s.slug) ? ' liked' : ''}" data-s="${esc(s.slug)}">${esc(s.label)}<small>${esc(s.bpm)} BPM</small></button>`).join('')}</div>`).join('')
      + `<p class="center" style="margin-top:16px"><button class="btn" id="mapDone">See my suggested niches</button></p>`;
    show('vMap');
  }
  $('mapList').addEventListener('click', (e) => {
    const t = e.target.closest('.tile');
    if (t) { back = 'vMap'; showSub(bySlug[t.dataset.s]); return; }
    if (e.target.id === 'mapDone') results('map');
  });

  function subHtml(s, opts = {}) {
    return `<div class="sub">
      ${opts.noTitle ? '' : `<p class="muted small" style="margin:0">${esc(s.plabel)}</p><h2>${esc(s.label)}</h2>`}
      <p class="bpm">${esc(s.bpm)} BPM</p>
      <p style="margin:0 0 6px">${esc(s.vibe)}</p>
      <b class="small">Listen for</b>
      <ul>${s.listen_for.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      <div class="tracks">${s.tracks.map((tr, i) => `<div class="track" data-i="${i}">
        <button class="tp" aria-label="Play ${esc(tr.title)} by ${esc(tr.artist)}">▶</button>
        <div class="tt">${esc(tr.title)}<span>${esc(tr.artist)}</span></div>
        <a class="ln" href="${esc(spotifyLink(s, tr))}" target="_blank" rel="noopener">Spotify</a>
      </div>`).join('')}</div>
      <p class="credit">Previews courtesy of Apple Music.</p>
    </div>`;
  }
  function wireTracks(root, s) {
    root.querySelectorAll('.track').forEach((row) => {
      const btn = row.querySelector('.tp');
      btn.addEventListener('click', async () => {
        const tr = s.tracks[Number(row.dataset.i)];
        btn.textContent = '…';
        const p = await preview(tr);
        if (!p) { btn.textContent = '✕'; btn.title = 'No preview for this one'; return; }
        btn.textContent = '▶';
        if (!row.querySelector('.am')) row.querySelector('.ln').insertAdjacentHTML('beforebegin', `<a class="ln am" href="${esc(p.apple)}" target="_blank" rel="noopener">Apple</a>`);
        play(p.url, btn, null);
      });
    });
  }
  function showSub(s) {
    const liked = likes.has(s.slug);
    $('subCard').innerHTML = subHtml(s) + `<div class="likebar">
      <button class="btn ${liked ? 'liked' : 'btn-ghost'}" id="subLike">${liked ? '♥ You like this' : '♡ I like this'}</button>
      <button class="btn btn-ghost" id="subBack">Back</button></div>`;
    wireTracks($('subCard'), s);
    $('subLike').addEventListener('click', () => { if (likes.has(s.slug)) { likes.delete(s.slug); saveLikes(); } else like(s.slug, 2); showSub(s); });
    $('subBack').addEventListener('click', () => (back === 'vMap' ? showMap() : back === 'vDone' ? results(lastMode) : home()));
    show('vSub');
  }

  // ---------- challenge ----------
  const RANKS = [[10, 'Chief of Genre Police'], [8, 'Detective'], [6, 'Sergeant'], [4, 'Officer'], [2, 'Cadet'], [0, 'Rookie']];
  // Rank by share right, scaled to 10, so a short game (clips that wouldn't load) is still fair.
  const rankOf = (n, of = 10) => RANKS.find(([min]) => Math.round((n / Math.max(of, 1)) * 10) >= min)[1];
  let ch = null;
  function startChallenge() {
    ch = { round: 0, score: 0, streak: 0, best: 0, order: shuffle(SUBS).slice(0, 14), cur: null, missed: [] };
    show('vChal');
    nextRound();
  }
  function hud() {
    $('chRound').innerHTML = `Round <b>${Math.min(ch.round + 1, 10)}</b>/10`;
    $('chScore').innerHTML = `Score <b>${ch.score}</b>`;
    $('chStreak').innerHTML = ch.streak > 1 ? `🔥 <b>${ch.streak}</b> in a row` : '';
  }
  function decoys(sub) {
    // Make it fair but tricky: two from the same family, one from elsewhere.
    const same = shuffle(SUBS.filter((x) => x.parent === sub.parent && x.slug !== sub.slug));
    const other = shuffle(SUBS.filter((x) => x.parent !== sub.parent));
    const d = [...same.slice(0, 2), ...other].slice(0, 3);
    return shuffle([sub, ...d]);
  }
  async function nextRound() {
    if (ch.round >= 10 || !ch.order.length) { finishChallenge(); return; }
    hud();
    $('chReveal').hidden = true; $('chOpts').innerHTML = '';
    $('chPlay').disabled = true; $('chBar').style.width = '0';
    $('chMsg').textContent = 'Finding a clip…';
    const sub = ch.order.shift();
    const clip = await clipFor(sub);
    if (!clip) {
      if (offline()) { $('chMsg').textContent = offlineMsg; return; }
      nextRound(); return;
    }
    ch.cur = { sub, ...clip };
    $('chPlay').disabled = false;
    $('chMsg').textContent = 'Listen, then call it.';
    $('chOpts').innerHTML = decoys(sub).map((x) => `<button class="opt" data-s="${esc(x.slug)}">${esc(x.label)}</button>`).join('');
  }
  $('chPlay').addEventListener('click', () => { if (ch && ch.cur) play(ch.cur.p.url, $('chPlay'), $('chBar')); });
  $('chOpts').addEventListener('click', (e) => {
    const b = e.target.closest('.opt');
    if (!b || !ch.cur || b.disabled) return;
    const { sub, tr, p } = ch.cur;
    const right = b.dataset.s === sub.slug;
    $('chOpts').querySelectorAll('.opt').forEach((o) => { o.disabled = true; if (o.dataset.s === sub.slug) o.classList.add('right'); });
    if (right) { ch.score++; ch.streak++; ch.best = Math.max(ch.best, ch.streak); } else { b.classList.add('wrong'); ch.streak = 0; ch.missed.push(sub.slug); }
    ch.round++;
    hud();
    $('chReveal').innerHTML = `<h3>${right ? '✅ Nailed it.' : `❌ That was ${esc(sub.label)}.`}</h3>
      <p class="small" style="margin:0 0 6px">${esc(tr.title)} by ${esc(tr.artist)} · <a href="${esc(p.apple)}" target="_blank" rel="noopener">Apple Music</a> · <a href="${esc(spotifyLink(sub, tr))}" target="_blank" rel="noopener">Spotify</a></p>
      <b class="small">How to spot ${esc(sub.label)}</b>
      <ul>${sub.listen_for.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      <div class="likebar"><button class="btn btn-ghost" id="chLike">♡ I like this sound</button><button class="btn" id="chNext">${ch.round >= 10 ? 'See my rank' : 'Next clip'}</button></div>`;
    $('chReveal').hidden = false;
    $('chLike').addEventListener('click', (ev) => { like(sub.slug, 2); ev.target.textContent = '♥ Liked'; ev.target.classList.add('liked'); ev.target.disabled = true; });
    $('chNext').addEventListener('click', () => { stop(); nextRound(); });
  });
  function finishChallenge() {
    if (!ch.round) { home(); return; }
    const rank = rankOf(ch.score, ch.round);
    const old = JSON.parse(store.get('gp_best') || 'null');
    if (!old || ch.score > old.score) store.set('gp_best', JSON.stringify({ score: ch.score, rank }));
    ch.posted = null;
    results('challenge');
    gp('gp_score', { score: ch.score, rounds: ch.round, streak: ch.best }).then((r) => {
      ch.posted = r;
      const el = $('boardNote');
      if (el) el.innerHTML = boardNote(r);
    });
  }
  function boardNote(r) {
    if (!r) return 'Saving your score…';
    if (r.ok && !r.counted) return 'Only full 10-round games go on the leaderboard.';
    if (r.ok) return `${r.new_best ? 'New personal best! ' : ''}Saved to the crew leaderboard as ${esc(r.mine.shown_as)}. <button class="linkbtn" data-go="board">See the board</button>`;
    if (r.error === 'signed_out' || r.error === 'no_profile') return '<a href="./?account=1">Sign in with your crew name</a> to put your scores on the crew leaderboard.';
    if (r.error === 'slow_down') return 'That one was too quick to count. Play a full game to get on the board.';
    return "Couldn't save your score to the leaderboard just now.";
  }

  // ---------- results + suggested alerts ----------
  let lastMode = 'map';
  function results(mode) {
    lastMode = mode;
    const top = [...likes].sort((a, b) => b[1] - a[1]).map(([s]) => bySlug[s]).filter(Boolean).slice(0, 6);
    let head = '';
    if (mode === 'challenge') {
      const rank = rankOf(ch.score, ch.round);
      head = `<p class="muted small" style="margin:0">Your rank</p><p class="rank">${esc(rank)}</p>
        <p style="margin:0 0 6px">${ch.score}/${ch.round} right, best streak ${ch.best}.</p>`
        + `<p class="small" id="boardNote">${boardNote(ch.posted)}</p>`
        + (ch.missed.length ? `<p class="small muted">Worth another listen: ${ch.missed.map((s) => `<button class="linkbtn" data-s="${esc(s)}">${esc(bySlug[s].label)}</button>`).join(' ')}</p>` : '');
    } else if (mode === 'vibe') {
      head = `<h2>${vibe && vibe.liked.length ? 'Here’s your sound' : 'Nothing clicked this time'}</h2>`;
    } else {
      head = '<h2>Your niches</h2>';
    }
    const body = top.length
      ? `<p class="small">Want alerts for shows in these? Untick any you don't want, then add them to your alerts.</p>
         <div class="pick">${top.map((s) => `<label><input type="checkbox" value="${esc(s.slug)}" checked>${esc(s.label)}</label>`).join('')}</div>
         <button class="btn" id="toAlerts">Get alerts for these</button>
         <p class="small muted" style="margin-top:12px">Keep listening: ${top.map((s) => `<button class="linkbtn" data-s="${esc(s.slug)}">${esc(s.label)}</button>`).join(' ')}</p>`
      : `<p class="small">Like a few sounds and we'll suggest alerts for just those niches. Try the vibe check, or browse the map.</p>`;
    $('doneCard').innerHTML = head + body + `<div class="likebar">
      <button class="btn btn-ghost" data-go="challenge">${mode === 'challenge' ? 'Play again' : 'Try challenge mode'}</button>
      <button class="btn btn-ghost" data-go="map">Genre map</button></div>`;
    show('vDone');
  }
  $('doneCard').addEventListener('click', (e) => {
    const s = e.target.closest('[data-s]');
    if (s) { back = 'vDone'; showSub(bySlug[s.dataset.s]); return; }
    const g = e.target.closest('[data-go]');
    if (g) { g.dataset.go === 'map' ? showMap() : g.dataset.go === 'board' ? showBoard() : startChallenge(); return; }
    if (e.target.id === 'toAlerts') {
      const subs = [...$('doneCard').querySelectorAll('.pick input:checked')].map((i) => i.value);
      if (!subs.length) return;
      store.set('crew_gp_subs', JSON.stringify({ subs, at: Date.now() }));
      location.href = './?alerts=1';
    }
  });

  // ---------- leaderboard ----------
  let board = null, boardTab = 'this_month';
  async function showBoard() {
    show('vBoard');
    $('boardList').innerHTML = '<li class="muted">Loading…</li>';
    $('boardMe').innerHTML = '';
    let r = await gp('gp_board_me');
    if (!r.ok) {
      try { r = await (await fetch(`${API}?action=gp_board`, { cache: 'no-cache' })).json(); } catch (_) { r = { ok: false }; }
    }
    board = r.ok ? r : { all_time: [], this_month: [] };
    paintBoard();
    paintMe(r.mine || null, r.ok ? '' : "Couldn't load the leaderboard. Check your connection.");
  }
  function paintBoard() {
    for (const b of $('boardTabs').querySelectorAll('button')) b.classList.toggle('on', b.dataset.b === boardTab);
    const rows = board[boardTab] || [];
    $('boardList').innerHTML = rows.map((x) => `<li class="${x.me ? 'me' : ''}"><span class="nm">${esc(x.name)}${x.me ? ' (you)' : ''}</span><span class="sc">${x.score}/10</span><span class="st">🔥${x.streak}</span></li>`).join('');
    $('boardEmpty').hidden = rows.length > 0;
    $('boardEmpty').textContent = boardTab === 'this_month' ? 'No scores yet this month. Play challenge mode and take the top spot.' : 'No scores yet. Be the first.';
  }
  $('boardTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-b]'); if (b && board) { boardTab = b.dataset.b; paintBoard(); } });
  function paintMe(mine, err) {
    if (!mine) {
      $('boardMe').innerHTML = (err ? `<p class="small">${esc(err)}</p>` : '')
        + '<p class="small" style="margin:0"><a href="./?account=1">Sign in with your crew name</a> to put your challenge scores on the board. Playing without signing in works too.</p>';
      return;
    }
    $('boardMe').innerHTML = `<h3 style="margin:0 0 4px;font-size:1rem">How you show on the board</h3>
      <form class="showas" id="showas">
        <label><input type="radio" name="sa" value="crew"${mine.show_as === 'crew' ? ' checked' : ''}> My crew name (${esc(mine.crew_name)})</label>
        <label><input type="radio" name="sa" value="custom"${mine.show_as === 'custom' ? ' checked' : ''}> A different name</label>
        <input type="text" id="saname" maxlength="24" placeholder="Leaderboard name" value="${esc(mine.board_name || '')}"${mine.show_as === 'custom' ? '' : ' hidden'}>
        <label><input type="radio" name="sa" value="hidden"${mine.show_as === 'hidden' ? ' checked' : ''}> Hide my name (shows as Anonymous raver)</label>
        <button class="btn" type="submit">Save</button>
        <p id="samsg" class="msg small" hidden></p>
      </form>
      <p class="muted small" style="margin:8px 0 0">Your best: ${mine.best_score}/10 all time, ${mine.month_score}/10 this month.</p>`;
    const f = $('showas');
    f.addEventListener('change', () => { $('saname').hidden = f.sa.value !== 'custom'; });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const ERR = { bad_name: 'Names are 2 to 24 letters or numbers (spaces, dots, dashes and underscores are fine).', name_taken: 'Someone already uses that name. Try another.' };
      const r = await gp('gp_me', { show_as: f.sa.value, board_name: $('saname').value });
      const m = $('samsg');
      m.hidden = false;
      m.classList.toggle('bad', !r.ok);
      m.textContent = r.ok ? `Saved. You show as ${r.mine.shown_as}.` : (ERR[r.error] || "Couldn't save that. Try again.");
      if (r.ok) { const t = await gp('gp_board_me'); if (t.ok) { board = t; paintBoard(); } }
    });
  }

  // ---------- start ----------
  (async () => {
    DATA = await loadData();
    for (const g of DATA) {
      g.subs = (g.subs || []).filter((s) => s.tracks && s.tracks.length);
      for (const s of g.subs) { s.parent = g.slug; s.plabel = g.label; SUBS.push(s); bySlug[s.slug] = s; }
    }
    DATA = DATA.filter((g) => g.subs.length);
    if (!SUBS.length) { $('vHome').insertAdjacentHTML('beforeend', '<p class="center">Couldn’t load the lessons. Check your connection and refresh.</p>'); }
    const deep = new URLSearchParams(location.search).get('mode');
    if (deep === 'challenge' && SUBS.length) startChallenge();
    else if (deep === 'map' && SUBS.length) showMap();
    else if (deep === 'board') showBoard();
    else home();
  })();
})();
