// everydrop crew app: the public Florida show feed and install. Alerts: crew-prefs.js.
// Shows come from the crew Edge Function, which only returns public listing fields.
(() => {
  const API = 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/crew';
  const PAGE = 60;
  const $ = (id) => document.getElementById(id);
  const RADII = [25, 50, 100, 150, 250, 0]; // "Near me" distances in miles; 0 = any distance (all of Florida)
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
    del(k) { try { localStorage.removeItem(k); } catch (_) {} },
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : '');
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (_) { return 'tickets'; } };

  // Filters come from the link first (so a shared link opens the same view), then from this phone.
  //   ?when=tonight|weekend|nextweekend|week|month|all   ?from=YYYY-MM-DD&to=YYYY-MM-DD   ?area=central_fl,tampa_bay
  //   ?town=Orlando,Sanford   ?genre=house,bass
  const params = new URLSearchParams(location.search);
  const listParam = (k) => (params.get(k) || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 20);
  const saved = (k) => { try { return JSON.parse(store.get(k) || '[]'); } catch (_) { return []; } };
  const linked = ['when', 'from', 'area', 'town', 'genre'].some((k) => params.has(k));
  const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
  const state = {
    when: params.get('when') || (isDay(params.get('from')) ? 'dates' : '') || store.get('crew_when') || 'month',
    from: isDay(params.get('from')) ? params.get('from') : '',
    to: isDay(params.get('to')) ? params.get('to') : '',
    // First visit: Orlando area until "Near me" has a location.
    regions: new Set(linked ? listParam('area') : store.get('crew_regions') === null ? ['central_fl'] : saved('crew_regions')),
    towns: new Set(linked ? listParam('town') : saved('crew_towns')),
    genres: new Set(linked ? listParam('genre') : saved('crew_genres')),
    subs: new Set(linked ? listParam('sub') : saved('crew_subs')),
    meta: [],
    deals: [],
    shows: [],
    today: '',
    limit: PAGE,
    near: null, // {lat, lng} rounded to about 1 km; kept on this phone only, never sent anywhere
    radius: 50, // miles; 0 = any distance
  };
  if (!['tonight', 'weekend', 'nextweekend', 'week', 'month', 'all', 'dates'].includes(state.when)) state.when = 'month';
  if (state.when === 'dates' && !state.from) state.when = 'month';
  try {
    const n = JSON.parse(store.get('crew_near') || 'null');
    if (!linked && n && Number.isFinite(n.lat) && Number.isFinite(n.lng)) { state.near = { lat: n.lat, lng: n.lng }; state.radius = RADII.includes(n.r) ? n.r : 50; }
  } catch (_) {}
  if (state.to && state.to < state.from) state.to = state.from;

  // Areas, biggest first. Towns come from the shows themselves.
  const AREAS = [
    ['central_fl', 'Orlando area'], ['tampa_bay', 'Tampa Bay'], ['south_fl', 'Miami & South FL'],
    ['north_fl', 'North FL & Panhandle'], ['other_fl', 'Elsewhere in FL'], ['road_trip', 'Road trips'],
  ];

  // Rough town centers for "Near me" (miles from the person to the show's town). A town not listed here uses
  // its area's center. Keep in step with public.drop_places.
  const TOWN_AT = {
    'Orlando': [28.538, -81.379], 'Winter Park': [28.600, -81.339], 'Sanford': [28.800, -81.273], 'Kissimmee': [28.292, -81.408],
    'Lake Buena Vista': [28.393, -81.539], 'Altamonte Springs': [28.661, -81.366], 'Oviedo': [28.670, -81.208],
    'Winter Garden': [28.565, -81.586], 'Winter Springs': [28.699, -81.308], 'Longwood': [28.703, -81.338], 'Lake Mary': [28.759, -81.318],
    'Apopka': [28.676, -81.512], 'Daytona Beach': [29.211, -81.023], 'Ormond Beach': [29.286, -81.056], 'New Smyrna Beach': [29.026, -80.927],
    'DeLand': [29.028, -81.303], 'Deltona': [28.900, -81.264], 'Melbourne': [28.084, -80.608], 'Cocoa': [28.386, -80.742],
    'Cocoa Beach': [28.320, -80.608], 'Rockledge': [28.351, -80.725], 'Titusville': [28.612, -80.808], 'Palm Bay': [28.034, -80.589],
    'Ocala': [29.187, -82.140], 'Lakeland': [28.040, -81.950],
    'Tampa': [27.951, -82.457], 'Tampa Bay': [27.951, -82.457], 'St. Petersburg': [27.768, -82.640], 'St. Pete Beach': [27.725, -82.741],
    'Clearwater': [27.966, -82.800], 'Largo': [27.910, -82.787], 'Dunedin': [28.020, -82.772], 'Brandon': [27.938, -82.286],
    'Sarasota': [27.336, -82.531], 'Bradenton': [27.499, -82.575],
    'Miami': [25.762, -80.192], 'Miami Beach': [25.790, -80.130], 'North Miami': [25.890, -80.187], 'Doral': [25.819, -80.355],
    'Hialeah': [25.858, -80.278], 'Coral Gables': [25.721, -80.268], 'Homestead': [25.468, -80.477], 'Key West': [24.555, -81.780],
    'Fort Lauderdale': [26.122, -80.137], 'Hollywood': [26.011, -80.149], 'Wilton Manors': [26.160, -80.139], 'Oakland Park': [26.172, -80.132],
    'Pompano Beach': [26.238, -80.125], 'Dania Beach': [26.052, -80.144], 'Sunrise': [26.157, -80.286], 'Boca Raton': [26.368, -80.128],
    'Delray Beach': [26.461, -80.073], 'West Palm Beach': [26.715, -80.053], 'Lake Worth Beach': [26.616, -80.057], 'Jupiter': [26.934, -80.094],
    'Fort Myers': [26.640, -81.872], 'Naples': [26.142, -81.795],
    'Jacksonville': [30.332, -81.656], 'Jacksonville Beach': [30.288, -81.393], 'St. Augustine': [29.901, -81.313],
    'Gainesville': [29.652, -82.325], 'Tallahassee': [30.438, -84.281], 'Pensacola': [30.421, -87.217], 'Panama City': [30.159, -85.660],
    'Panama City Beach': [30.177, -85.806], 'Destin': [30.394, -86.496],
  };
  const AREA_AT = { central_fl: [28.538, -81.379], tampa_bay: [27.951, -82.457], south_fl: [25.762, -80.192], north_fl: [30.332, -81.656] };
  function miles(s) {
    const at = (s.city && TOWN_AT[s.city]) || AREA_AT[s.region];
    if (!at || !state.near) return Infinity;
    const r = Math.PI / 180, dLat = (at[0] - state.near.lat) * r, dLng = (at[1] - state.near.lng) * r;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(state.near.lat * r) * Math.cos(at[0] * r) * Math.sin(dLng / 2) ** 2;
    return 3959 * 2 * Math.asin(Math.sqrt(a));
  }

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
    if (state.when === 'month') { const [y, m] = t.split('-').map(Number); return [t, new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)]; }
    if (state.when === 'dates') return [state.from < t ? t : state.from, state.to || state.from];
    const dow = new Date(t + 'T12:00:00Z').getUTCDay();
    if (state.when === 'weekend') {
      if (dow === 0) return [t, t];
      if (dow === 6) return [t, addDays(t, 1)];
      const fri = addDays(t, 5 - dow);
      return [fri, addDays(fri, 2)];
    }
    if (state.when === 'nextweekend') {
      const fri = addDays(addDays(t, dow === 0 ? -2 : 5 - dow), 7);
      return [fri, addDays(fri, 2)];
    }
    return [t, '9999-12-31'];
  }

  // ---------- filtering and rendering ----------
  // Shows in the picked dates; then in the picked areas and towns; then the sound filter.
  function inDates() {
    const [from, to] = range();
    return state.shows.filter((s) => !((s.end || s.date) < from || s.date > to));
  }
  const areaMatch = (s) => (state.near ? !state.radius || miles(s) <= state.radius : !state.regions.size || state.regions.has(s.region));
  // Towns narrow only the areas they belong to: picking Sanford keeps Tampa Bay whole if Tampa Bay is also on.
  function townMatch(s) {
    if (!state.towns.size || state.near) return true;
    const picked = state.shows.filter((x) => x.city && state.towns.has(x.city)).map((x) => x.region);
    if (!picked.includes(s.region)) return true;
    return Boolean(s.city && state.towns.has(s.city));
  }
  const inRange = () => inDates().filter((s) => areaMatch(s) && townMatch(s));
  const subParent = (slug) => { for (const g of state.meta) if (g.subs.some((x) => x.slug === slug)) return g.slug; return ''; };
  // A show matches a picked genre if it carries it and, when subgenres of that genre are picked, one of them.
  function soundMatch(s) {
    if (!state.genres.size) return true;
    const subs = s.subs || [];
    for (const g of state.genres) {
      if (!(s.genres || []).includes(g)) continue;
      const picked = [...state.subs].filter((x) => subParent(x) === g);
      if (!picked.length || picked.some((x) => subs.includes(x))) return true;
    }
    return false;
  }
  const filtered = () => inRange().filter(soundMatch);

  // Template tile for shows with no picture (and the fallback when a picture fails to load): the date, the
  // headliner and the town on an everydrop background picked by the show's genre.
  const TILE_BG = ['house', 'techno', 'bass', 'bigroom', 'trance', 'dnb'];
  function tileFor(s, artists) {
    const bg = (s.genres || []).find((g) => TILE_BG.includes(g)) || 'other';
    const name = String(artists.length && String(s.title).length > 28 ? artists[0] : s.title || '').trim();
    const d = new Date(s.date + 'T12:00:00Z');
    const date = d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }) + ' ' + shortDate(s.date);
    const n = name.length, long = Math.max(...name.split(/\s+/).map((w) => w.length));
    const size = n <= 14 && long <= 7 ? 's1' : n <= 22 && long <= 8 ? 's2' : n <= 28 && long <= 10 ? 's3' : 's4';
    return { bg, name, date, size, where: s.city || s.venue || '' };
  }

  function card(s) {
    const tix = safeUrl(s.tickets), info = safeUrl(s.link);
    const artists = (s.artists || []).filter((a) => a && a.toLowerCase() !== String(s.title).toLowerCase());
    const where = [s.venue, s.city].filter(Boolean).join(', ');
    const meta = [...new Set([s.time, s.price, s.age].filter(Boolean))].join(' · ');
    const badge = s.kind === 'festival' ? '<span class="badge fest">Festival</span>' : s.kind === 'afters' ? '<span class="badge aft">Afters</span>' : '';
    const multi = s.end && s.end !== s.date ? `<span class="badge">${esc(shortDate(s.date))} to ${esc(shortDate(s.end))}</span>` : '';
    const img = safeUrl(s.image);
    const tile = tileFor(s, artists);
    const deal = state.deals.find((x) => x.drop && x.drop === s.id);
    const dealLine = deal ? `<p class="dealline"><span class="badge deal">${esc(deal.label)}</span>${deal.code ? ` Code <b>${esc(deal.code)}</b>` : ''}</p>` : '';
    return `<article class="show${img ? ' has-img' : ''}${deal ? ' is-deal' : ''}">` +
      `<div class="thumb tile g-${tile.bg}" aria-hidden="true">` +
      `<span class="t-date">${esc(tile.date)}</span><b class="t-name ${tile.size}">${esc(tile.name)}</b><span class="t-where">${esc(tile.where)}</span>` +
      (img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : '') + `</div>` +
      `<div class="body"><div class="badges">${badge}${multi}</div>` +
      `<h3>${esc(s.title)}</h3>` + dealLine +
      (artists.length ? `<p class="artists">${esc(artists.slice(0, 6).join(', '))}${artists.length > 6 ? ' +' + (artists.length - 6) : ''}</p>` : '') +
      (where ? `<p class="where">${esc(where)}</p>` : '') +
      (meta ? `<p class="meta">${esc(meta)}</p>` : '') +
      ((s.tags || []).length ? `<p class="tags">${s.tags.map((t) => `<span>${esc(t)}</span>`).join('')}</p>` : '') +
      `<div class="links">` +
      // Shows John promotes: "Learn more" first, then his ticket link (both tracked go links).
      (s.promo && info ? `<a class="btn btn-sm btn-ghost" href="${esc(info)}" target="_blank" rel="noopener">Learn more</a>` : '') +
      (deal ? `<a class="btn btn-sm" href="${esc(safeUrl(deal.url))}" target="_blank" rel="noopener">Crew discount tickets</a>` : tix ? `<a class="btn btn-sm" href="${esc(tix)}" target="_blank" rel="noopener">${s.promo ? 'Get tickets' : 'Tickets'}</a>` : '') +
      (!s.promo && info && info !== tix ? `<a class="btn btn-sm btn-ghost" href="${esc(info)}" target="_blank" rel="noopener">${esc(host(info))}</a>` : '') +
      `</div></div></article>`;
  }

  // everydrop crew deals: confirmed discounts through John's link or code, shown above the feed.
  function renderDeals() {
    const box = $('deals');
    const list = state.deals.filter((d) => safeUrl(d.url) && (d.end || d.start) >= state.today);
    box.hidden = !list.length;
    if (!list.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<h2>Crew deals</h2>` + list.map((d, i) =>
      `<article class="deal"><span class="badge deal">${esc(d.label)}</span>` +
      `<h3>${esc(d.title)}</h3>` +
      `<p class="where">${esc([d.place, d.end ? `${shortDate(d.start)} to ${shortDate(d.end)}` : shortDate(d.start)].filter(Boolean).join(' · '))}</p>` +
      (d.detail ? `<p class="muted small">${esc(d.detail)}</p>` : '') +
      `<div class="links">` +
      (d.code ? `<button type="button" class="code" data-code="${esc(d.code)}" aria-label="Copy code ${esc(d.code)}">${esc(d.code)} <i>Copy</i></button>` : '') +
      `<a class="btn btn-sm" href="${esc(d.url)}" target="_blank" rel="noopener">Get tickets</a></div></article>`).join('');
  }

  function render() {
    for (const b of document.querySelectorAll('#when button')) b.classList.toggle('on', b.dataset.when === state.when);
    $('dates').hidden = state.when !== 'dates';
    $('dfrom').min = state.today; $('dto').min = state.from || state.today;
    if (state.when === 'dates') { $('dfrom').value = state.from; $('dto').value = state.to || state.from; }
    saveLink();
    renderDeals();
    if (!state.shows.length) return;
    renderPlaces();
    renderSounds();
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
    const filters = state.near || state.regions.size || state.towns.size || state.genres.size;
    $('status').innerHTML = esc(n ? `${n} show${n === 1 ? '' : 's'}${summary()}` : nothingText()) +
      (filters ? ' <button type="button" id="clear" class="linkbtn">Clear filters</button>' : '');
    $('status').classList.toggle('empty', !n);
  }
  // "· Dec 19 to Dec 20 · Orlando area" for picked dates and places.
  function summary() {
    const bits = [];
    if (state.when === 'dates') { const [f, t] = range(); bits.push(f === t ? shortDate(f) : `${shortDate(f)} to ${shortDate(t)}`); }
    const towns = [...state.towns], areas = AREAS.filter(([k]) => state.regions.has(k)).map(([, l]) => l);
    if (state.near) bits.push(state.radius ? `near you (${state.radius} mi)` : 'any distance');
    else if (towns.length && towns.length <= 2 && areas.length <= 1) bits.push(towns.join(' and '));
    else if (areas.length === 1) bits.push(areas[0]);
    return bits.length ? ' · ' + bits.join(' · ') : '';
  }
  // Area chips (with show counts for these dates), then town chips for the picked areas.
  function renderPlaces() {
    const base = inDates();
    const n = (fn) => base.filter(fn).length;
    const near = state.near ? `<button data-r="near" class="on">Near me <i>${n(areaMatch)}</i></button>`
      : `<button data-r="near">${state.locating ? 'Finding you…' : 'Near me'}</button>`;
    $('regions').innerHTML = near + AREAS.map(([k, label]) => {
      const c = n((s) => s.region === k);
      if (!c && !state.regions.has(k) && (k === 'other_fl' || k === 'road_trip')) return '';
      return `<button data-r="${k}" class="${!state.near && state.regions.has(k) ? 'on' : ''}">${esc(label)} <i>${c}</i></button>`;
    }).join('');
    $('radius').innerHTML = state.near ? RADII.map((r) => `<button data-mi="${r}" class="${state.radius === r ? 'on' : ''}">${r ? r + ' mi' : 'Any'}</button>`).join('') : '';
    $('radius').hidden = !state.near;
    if (state.near) { $('towns').innerHTML = ''; $('towns').hidden = true; return; }
    const towns = new Map();
    for (const s of base) if (s.city && state.regions.has(s.region)) towns.set(s.city, (towns.get(s.city) || 0) + 1);
    for (const t of state.towns) if (!towns.has(t)) towns.set(t, 0);
    const order = [...towns].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    $('towns').innerHTML = order.length > 1 || state.towns.size
      ? order.map(([t, c]) => `<button data-t="${esc(t)}" class="${state.towns.has(t) ? 'on' : ''}">${esc(t)} <i>${c}</i></button>`).join('') : '';
    $('towns').hidden = !$('towns').innerHTML;
  }
  // Keep the address bar in step with the filters, so the link can be shared or saved.
  function saveLink() {
    const q = new URLSearchParams();
    if (state.when !== 'month') q.set('when', state.when);
    if (state.when === 'dates') { q.set('from', state.from); if (state.to && state.to !== state.from) q.set('to', state.to); q.delete('when'); }
    if (!state.near && state.regions.size) q.set('area', [...state.regions].join(','));
    if (!state.near && state.towns.size) q.set('town', [...state.towns].join(','));
    if (state.genres.size) q.set('genre', [...state.genres].join(','));
    if (state.subs.size) q.set('sub', [...state.subs].join(','));
    const url = location.pathname + (q.toString() ? '?' + q.toString().replace(/%2C/g, ',') : '') + location.hash;
    try { history.replaceState(null, '', url); } catch (_) {}
  }
  // Genre chips, then subgenre chips for the picked genres (only ones with shows in these dates and cities).
  function renderSounds() {
    const base = inRange();
    const count = (fn) => base.filter(fn).length;
    const gs = state.meta.filter((g) => state.genres.has(g.slug) || state.shows.some((s) => (s.genres || []).includes(g.slug)));
    $('genres').innerHTML = gs.map((g) => {
      const c = count((s) => (s.genres || []).includes(g.slug));
      return `<button data-g="${esc(g.slug)}" class="${state.genres.has(g.slug) ? 'on' : ''}">${esc(g.label)} <i>${c}</i></button>`;
    }).join('');
    let subs = '';
    for (const g of state.meta) {
      if (!state.genres.has(g.slug)) continue;
      for (const x of g.subs) {
        const n = count((s) => (s.subs || []).includes(x.slug));
        if (n || state.subs.has(x.slug)) subs += `<button data-s="${esc(x.slug)}" class="${state.subs.has(x.slug) ? 'on' : ''}">${esc(x.label)} <i>${n}</i></button>`;
      }
    }
    $('subs').innerHTML = subs;
    $('subs').hidden = !subs;
  }
  function nothingText() {
    if (state.genres.size) return 'Nothing in those sounds for these dates. Try another sound or widen the dates.';
    if (state.regions.size || state.towns.size) return 'Nothing listed here yet for those dates. Try other dates or another area.';
    return 'Nothing listed for those dates yet.';
  }

  async function load() {
    state.today = etToday();
    try {
      const r = await fetch(`${API}?action=shows`, { cache: 'no-cache' });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'error');
      state.shows = j.shows || [];
      state.meta = j.genres || [];
      state.deals = j.deals || [];
      state.today = j.today || state.today;
      store.set('crew_cache', JSON.stringify({ at: Date.now(), today: j.today, shows: state.shows, meta: state.meta, deals: state.deals }));
      $('updated').textContent = 'Updated ' + new Date(j.updated).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    } catch (_) {
      const c = JSON.parse(store.get('crew_cache') || 'null');
      if (c && c.shows) {
        state.shows = c.shows;
        state.meta = c.meta || [];
        state.deals = c.deals || [];
        $('updated').textContent = "Offline. Showing what was saved " + new Date(c.at).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }) + '.';
      } else {
        $('status').textContent = "Couldn't load shows. Check your connection and pull to refresh.";
        return;
      }
    }
    render();
  }

  // ---------- controls ----------
  $('deals').addEventListener('click', async (e) => {
    const b = e.target.closest('button.code'); if (!b) return;
    try { await navigator.clipboard.writeText(b.dataset.code); b.querySelector('i').textContent = 'Copied'; }
    catch (_) { b.querySelector('i').textContent = 'Hold to copy'; }
    setTimeout(() => { const i = b.querySelector('i'); if (i) i.textContent = 'Copy'; }, 2500);
  });
  $('when').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.when = b.dataset.when; state.limit = PAGE;
    if (state.when === 'dates') {
      if (!state.from) { state.from = state.today; state.to = addDays(state.today, 1); }
      render();
      try { $('dfrom').showPicker(); } catch (_) { $('dfrom').focus(); }
      return;
    }
    store.set('crew_when', state.when); render(); scrollTo(0, 0);
  });
  const pickDates = () => {
    const f = $('dfrom').value, t = $('dto').value;
    if (!isDay(f)) return;
    state.from = f; state.to = isDay(t) && t >= f ? t : f; state.limit = PAGE; render();
  };
  $('dfrom').addEventListener('change', () => { if (!$('dto').value || $('dto').value < $('dfrom').value) $('dto').value = $('dfrom').value; pickDates(); });
  $('dto').addEventListener('change', pickDates);
  const savePlaces = () => { store.set('crew_regions', JSON.stringify([...state.regions])); store.set('crew_towns', JSON.stringify([...state.towns])); };
  // "Near me": the browser asks for location only when this chip is tapped. The spot is rounded to about 1 km
  // and kept on this phone; it never goes into the link or to our server.
  const saveNear = () => (state.near ? store.set('crew_near', JSON.stringify({ ...state.near, r: state.radius })) : store.del('crew_near'));
  const round = (x) => Math.round(x * 100) / 100;
  function locate(quiet) {
    if (!navigator.geolocation) { if (!quiet) note('Location isn’t available on this browser. Pick an area instead.'); return; }
    state.locating = true; renderPlaces();
    navigator.geolocation.getCurrentPosition((p) => {
      state.locating = false;
      state.near = { lat: round(p.coords.latitude), lng: round(p.coords.longitude) };
      state.regions.clear(); state.towns.clear();
      state.limit = PAGE; saveNear(); savePlaces(); render();
    }, () => {
      state.locating = false; renderPlaces();
      if (!quiet) note('Couldn’t get your location, so you’re still seeing the area you picked.');
    }, { maximumAge: 600000, timeout: 15000 });
  }
  function note(t) { $('status').textContent = t; }
  $('radius').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.radius = RADII.includes(Number(b.dataset.mi)) ? Number(b.dataset.mi) : 50; state.limit = PAGE; saveNear(); render();
  });
  // Someone who already allowed location and never picked a place gets "near me" without being asked again.
  if (!linked && !state.near && store.get('crew_regions') === null && navigator.permissions && navigator.geolocation) {
    navigator.permissions.query({ name: 'geolocation' }).then((p) => { if (p.state === 'granted') locate(true); }).catch(() => {});
  }
  $('regions').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const r = b.dataset.r;
    if (r === 'near') {
      if (state.near) { state.near = null; state.regions.clear(); state.towns.clear(); saveNear(); state.limit = PAGE; savePlaces(); render(); }
      else if (!state.locating) locate(false);
      return;
    }
    if (state.near) { state.near = null; saveNear(); state.regions.clear(); state.towns.clear(); }
    if (state.regions.has(r)) {
      state.regions.delete(r);
      for (const s of state.shows) if (s.region === r && s.city) state.towns.delete(s.city);
    } else state.regions.add(r);
    state.limit = PAGE; savePlaces(); render();
  });
  $('towns').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const t = b.dataset.t;
    state.towns.has(t) ? state.towns.delete(t) : state.towns.add(t);
    state.limit = PAGE; savePlaces(); render();
  });
  $('status').addEventListener('click', (e) => {
    if (!e.target.closest('#clear')) return;
    state.regions.clear(); state.towns.clear(); state.genres.clear(); state.subs.clear(); state.near = null;
    state.limit = PAGE; saveNear(); savePlaces(); saveSounds(); render();
  });
  const saveSounds = () => { store.set('crew_genres', JSON.stringify([...state.genres])); store.set('crew_subs', JSON.stringify([...state.subs])); };
  $('genres').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const g = b.dataset.g;
    if (state.genres.has(g)) { state.genres.delete(g); for (const x of [...state.subs]) if (subParent(x) === g) state.subs.delete(x); }
    else state.genres.add(g);
    state.limit = PAGE; saveSounds(); render();
  });
  $('subs').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const x = b.dataset.s;
    state.subs.has(x) ? state.subs.delete(x) : state.subs.add(x);
    state.limit = PAGE; saveSounds(); render();
  });
  $('more').addEventListener('click', () => { state.limit += PAGE; render(); });

  // crew-join.js decides whether the join card or the crew card shows.
  $('crewx').addEventListener('click', () => { $('crewcard').hidden = true; store.set('crew_card_x', '1'); });

  // ---------- install ----------
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let installEvt = null;
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; $('install').hidden = false; });
  addEventListener('appinstalled', () => { $('install').hidden = true; });
  window.crewInstall = {
    ready: () => Boolean(installEvt),
    prompt: async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice.catch(() => {}); installEvt = null; $('install').hidden = true; },
  };
  $('install').addEventListener('click', async () => {
    if (!installEvt) return;
    installEvt.prompt();
    await installEvt.userChoice.catch(() => {});
    installEvt = null; $('install').hidden = true;
  });
  if (ios && !standalone && !store.get('crew_ios_tip')) $('iostip').hidden = false;
  $('iostip').addEventListener('click', () => { $('iostip').hidden = true; store.set('crew_ios_tip', '1'); });

  // Alerts and their settings live in crew-prefs.js (the bell).

  // ---------- start ----------
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data === 'refresh') load(); });
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && etToday() !== state.today) load(); });
  render();
  load();
})();
