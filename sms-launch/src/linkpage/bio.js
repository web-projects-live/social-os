/* everydrop link-in-bio. Reads the page from the `bio` edge function (sections from Supabase bio_sections,
   shows from crew_promoted), keeps a copy in sessionStorage-free memory only, and draws it. Every button is an
   everydroplive.com/go/<code> link, so taps are counted cookie-free. No cookies, nothing stored on the device. */
(function () {
  'use strict';
  var API = 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/bio?action=page';
  var root = document.getElementById('sections');
  var sideEl = document.getElementById('side-sections');
  var SIDE = { socials: 1, crew: 1, guestlist: 1 };
  var TZ = 'America/New_York';

  var I = {
    instagram: '<path d="M12 2.2c3.2 0 3.6 0 4.8.1 1.2.1 1.8.2 2.2.4.6.2 1 .5 1.4.9.4.4.7.8.9 1.4.2.4.4 1 .4 2.2.1 1.3.1 1.6.1 4.8s0 3.6-.1 4.8c-.1 1.2-.2 1.8-.4 2.2-.2.6-.5 1-.9 1.4-.4.4-.8.7-1.4.9-.4.2-1 .4-2.2.4-1.3.1-1.6.1-4.8.1s-3.6 0-4.8-.1c-1.2-.1-1.8-.2-2.2-.4-.6-.2-1-.5-1.4-.9-.4-.4-.7-.8-.9-1.4-.2-.4-.4-1-.4-2.2C2.2 15.6 2.2 15.2 2.2 12s0-3.6.1-4.8c.1-1.2.2-1.8.4-2.2.2-.6.5-1 .9-1.4.4-.4.8-.7 1.4-.9.4-.2 1-.4 2.2-.4C8.4 2.2 8.8 2.2 12 2.2Zm0 4.8a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm0 1.8a3.2 3.2 0 1 1 0 6.4 3.2 3.2 0 0 1 0-6.4Zm5.2-3.2a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4Z"/>',
    tiktok: '<path d="M16.6 2h-3.3v13.3a2.9 2.9 0 1 1-2.9-2.9c.3 0 .6 0 .9.1V9.1a6.3 6.3 0 1 0 5.3 6.2V8.6a7.9 7.9 0 0 0 4.6 1.5V6.8a4.6 4.6 0 0 1-4.6-4.6Z"/>',
    x: '<path d="M17.8 3h3.1l-6.8 7.7L22 21h-6.2l-4.9-6.4L5.3 21H2.2l7.2-8.3L1.8 3h6.4l4.4 5.8L17.8 3Zm-1.1 16.2h1.7L7.4 4.7H5.6l11.1 14.5Z"/>',
    facebook: '<path d="M22 12a10 10 0 1 0-11.6 9.9v-7H7.9V12h2.5V9.8c0-2.5 1.5-3.9 3.8-3.9 1.1 0 2.2.2 2.2.2v2.5h-1.3c-1.2 0-1.6.8-1.6 1.6V12h2.8l-.4 2.9h-2.3v7A10 10 0 0 0 22 12Z"/>',
    threads: '<path d="M16.7 11.1c-.1 0-.2-.1-.3-.1-.2-3-1.8-4.7-4.6-4.7-1.7 0-3.1.7-4 2l1.6 1.1c.6-1 1.6-1.2 2.4-1.2 1 0 1.7.3 2.2.9.3.4.6 1 .7 1.7-.8-.1-1.6-.2-2.5-.1-2.5.1-4.1 1.6-4 3.6.1 1 .6 1.9 1.4 2.4.7.5 1.6.7 2.6.6 1.3-.1 2.2-.5 2.9-1.4.5-.7.8-1.5 1-2.6.6.4 1.1.8 1.3 1.4.5 1 .5 2.7-.9 4-1.2 1.2-2.6 1.7-4.8 1.7-2.4 0-4.2-.8-5.4-2.3-1.1-1.4-1.7-3.4-1.7-6s.6-4.6 1.7-6C7.6 3.6 9.4 2.8 11.8 2.8s4.3.8 5.5 2.3c.6.7 1.1 1.7 1.4 2.8l1.9-.5c-.4-1.4-1-2.6-1.8-3.6C17.3 1.9 15 .9 11.8.9 8.8.9 6.4 1.9 4.8 3.8 3.4 5.6 2.7 8 2.7 11.1s.7 5.5 2.1 7.3c1.6 1.9 4 2.9 7 2.9 2.7 0 4.5-.7 6-2.2 2-2 1.9-4.4 1.3-5.9-.5-1-1.3-1.8-2.4-2.3v.2Zm-4.3 4c-1.1.1-2.2-.4-2.3-1.4 0-.8.6-1.6 2.3-1.7h.7c.6 0 1.2.1 1.7.2-.2 2.4-1.3 2.8-2.4 2.9Z"/>',
    bluesky: '<path d="M6.3 3.8C8.6 5.5 11 9 12 10.9c1-1.9 3.4-5.4 5.7-7.1 1.7-1.2 4.3-2.2 4.3.8 0 .6-.3 5-.5 5.7-.7 2.5-3.2 3.1-5.5 2.7 4 .7 5 2.9 2.8 5.2-4.2 4.3-6-1.1-6.5-2.4L12 15l-.3.8c-.5 1.3-2.3 6.7-6.5 2.4-2.2-2.3-1.2-4.5 2.8-5.2-2.3.4-4.8-.2-5.5-2.7C2.3 9.6 2 5.2 2 4.6c0-3 2.6-2 4.3-.8Z"/>',
    youtube: '<path d="M23 7.2a3 3 0 0 0-2.1-2.1C19 4.6 12 4.6 12 4.6s-7 0-8.9.5A3 3 0 0 0 1 7.2C.5 9.1.5 12 .5 12s0 2.9.5 4.8a3 3 0 0 0 2.1 2.1c1.9.5 8.9.5 8.9.5s7 0 8.9-.5a3 3 0 0 0 2.1-2.1c.5-1.9.5-4.8.5-4.8s0-2.9-.5-4.8ZM9.7 15.5v-7l6 3.5-6 3.5Z"/>',
    soundcloud: '<path d="M1 14.5c0 1 .3 1.8.6 1.8s.6-.8.6-1.8-.3-1.8-.6-1.8-.6.8-.6 1.8Zm2.1-2.4v4.9c0 .2.2.3.4.3s.3-.1.3-.3v-4.9c0-.2-.1-.3-.3-.3s-.4.1-.4.3Zm2-.8v5.6c0 .2.2.4.4.4s.4-.2.4-.4v-5.6c0-.2-.2-.4-.4-.4s-.4.2-.4.4Zm2-1.2v6.9c0 .2.2.4.4.4s.4-.2.4-.4v-6.9c0-.2-.2-.4-.4-.4s-.4.2-.4.4Zm2-.9v7.8c0 .2.2.4.4.4s.4-.2.4-.4V9.2c0-.2-.2-.4-.4-.4s-.4.2-.4.4Zm2-.7v8.5c0 .3.2.5.5.5h8.2a3.2 3.2 0 0 0 0-6.4c-.4 0-.8.1-1.2.2a5 5 0 0 0-5-4.5c-.9 0-1.7.2-2.3.6-.2.1-.2.2-.2.4v.7Z"/>',
    spotify: '<path d="M12 1.5a10.5 10.5 0 1 0 0 21 10.5 10.5 0 0 0 0-21Zm4.8 15.2a.7.7 0 0 1-.9.2c-2.6-1.6-5.8-1.9-9.6-1.1a.7.7 0 1 1-.3-1.3c4.2-.9 7.7-.5 10.6 1.2.3.2.4.6.2 1Zm1.3-2.9a.8.8 0 0 1-1.1.3c-2.9-1.8-7.4-2.3-10.9-1.3a.8.8 0 0 1-.5-1.6c4-1.2 8.9-.6 12.2 1.5.4.2.5.7.3 1.1Zm.1-3c-3.5-2.1-9.2-2.3-12.6-1.3a1 1 0 0 1-.6-1.8c3.9-1.2 10.2-.9 14.2 1.4a1 1 0 0 1-1 1.7Z"/>',
    radiate: '<path d="M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm-6.4-3.4 1.4 1.4a7 7 0 0 0 0 10l-1.4 1.4a9 9 0 0 1 0-12.8Zm12.8 0a9 9 0 0 1 0 12.8L17 17a7 7 0 0 0 0-10l1.4-1.4Z"/>'
  };
  var NAMES = { instagram: 'Instagram', tiktok: 'TikTok', x: 'X', facebook: 'Facebook', threads: 'Threads', bluesky: 'Bluesky', youtube: 'YouTube', soundcloud: 'SoundCloud', spotify: 'Spotify', radiate: 'Radiate' };
  var UI = {
    arrow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    ticket: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4V8Z"/><path d="M14 6v12" stroke-dasharray="2 2.5"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.5"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
    tag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9-9-9Z"/><circle cx="7.5" cy="7.5" r="1.5"/></svg>',
    ship: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17c1.5 1.3 3 1.3 4.5 0s3-1.3 4.5 0 3 1.3 4.5 0 3-1.3 4.5 0"/><path d="M5 14 4 10h16l-1 4M7 10V6h10v4M10 6V3h4v3"/></svg>',
    link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7L11.5 6.8"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.5-1.5"/></svg>',
    music: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>',
    star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z"/></svg>',
    reel: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5-11-6.5Z"/></svg>',
    stack: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 3h11a3 3 0 0 1 3 3v11h-2V6a1 1 0 0 0-1-1H7V3Zm-1 4h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z"/></svg>'
  };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function safeUrl(u) { return /^https:\/\/[^\s"<>]+$/.test(u || '') ? u : ''; }
  function social(net) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + (I[net] || '') + '</svg>'; }

  // ---- Instagram posts: tiles open a viewer right here (no trip to Instagram, nothing loaded from Instagram) ----
  var POSTS = {}, IG_URL = '';
  function tile(p) {
    var src = safeUrl(p.thumb || p.src); if (!src) return '';
    POSTS[p.id] = p;
    var media = (p.type === 'video' && !p.thumb)
      ? '<video src="' + esc(src) + '#t=0.5" muted playsinline preload="metadata" aria-hidden="true"></video>'
      : '<img src="' + esc(src) + '" alt="" loading="lazy" decoding="async">';
    var badge = p.type === 'video' ? UI.reel : (p.slides > 1 ? UI.stack : '');
    return '<button type="button" class="igt" data-post="' + esc(p.id) + '" aria-label="' + esc(p.caption || 'Instagram post') + '">' + media +
      (badge ? '<span class="badge">' + badge + '</span>' : '') + '</button>';
  }

  // ---- dates (shows are calendar dates in Florida time) ----
  function d(s) { var p = String(s).split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2], 12)); }
  function todayET() { return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date()); }
  var fmtMon = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });
  var fmtDay = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' });
  var fmtLong = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  function daysUntil(s) { return Math.round((d(s) - d(todayET())) / 86400000); }
  function range(a, b) {
    if (!b) return fmtLong.format(d(a));
    var A = d(a), B = d(b);
    var same = A.getUTCMonth() === B.getUTCMonth();
    return fmtMon.format(A) + ' ' + A.getUTCDate() + '–' + (same ? '' : fmtMon.format(B) + ' ') + B.getUTCDate() + ', ' + B.getUTCFullYear();
  }
  function soonLabel(s) {
    var n = daysUntil(s.date), last = s.end ? daysUntil(s.end) : n;
    if (n <= 0 && last >= 0) return { t: n === last ? 'Tonight' : 'Happening now', hot: true };
    if (n === 1) return { t: 'Tomorrow', hot: true };
    if (n <= 7) return { t: 'In ' + n + ' days', hot: true };
    if (n <= 30) return { t: 'In ' + n + ' days', hot: false };
    return null;
  }

  // ---- section renderers ----
  function h2(t) { return t ? '<h2 class="f">' + esc(t) + '</h2>' : ''; }

  function codeBox(code, note) {
    return '<div class="codebox"><div class="lab">' + esc(note || 'Code') + '<b>' + esc(code) + '</b></div>' +
      '<button class="copy" type="button" data-code="' + esc(code) + '">' + UI.copy + '<span>Copy</span></button></div>';
  }

  var R = {
    socials: function (s) {
      return '<nav class="socials" aria-label="everydrop on social">' + s.items.map(function (it) {
        var u = safeUrl(it.url); if (!u) return '';
        return '<a href="' + esc(u) + '" aria-label="' + esc(NAMES[it.net] || it.net) + '" rel="noopener">' + social(it.net) + '</a>';
      }).join('') + '</nav>';
    },
    crew: function (s) {
      return h2(null) + '<a class="crew" href="' + esc(safeUrl(s.url)) + '"><div class="row"><div><div class="t f">' + esc(s.label || s.title) +
        '</div>' + (s.sub ? '<div class="s">' + esc(s.sub) + '</div>' : '') + '</div><span class="go">' + UI.arrow + '</span></div></a>';
    },
    guestlist: function (s) { return R.crew(s); },
    shows: function (s) {
      return h2(s.title) + '<div class="shows">' + s.items.map(show).join('') + '</div>';
    },
    links: function (s) { return h2(s.title) + '<div class="links">' + s.items.map(linkRow).join('') + '</div>'; },
    codes: function (s) { return R.links(s); },
    products: function (s) {
      return h2(s.title) + '<div class="products">' + s.items.map(function (it) {
        var u = safeUrl(it.url), img = safeUrl(it.image);
        var inner = (img ? '<img src="' + esc(img) + '" alt="" loading="lazy">' : '') + '<div><b>' + esc(it.label) + '</b>' +
          (it.sub ? '<small>' + esc(it.sub) + '</small>' : '') + (it.code ? '<small> · Code ' + esc(it.code) + '</small>' : '') + '</div>';
        return u ? '<a class="product" href="' + esc(u) + '" rel="noopener">' + inner + '</a>' : '<div class="product">' + inner + '</div>';
      }).join('') + '</div>';
    },
    instagram: function (s) {
      var u = safeUrl(s.url); if (u) IG_URL = u;
      return h2(s.title) + '<div class="ig">' + s.items.map(tile).join('') + '</div>' + (u ? '<div class="more"><a href="' + esc(u) + '" rel="noopener">' + '<svg viewBox="0 0 24 24" fill="currentColor">' + I.instagram + '</svg>Follow @everydroplive</a></div>' : '');
    },
    embed: function (s) {
      var u = safeUrl(s.url); if (!u) return '';
      var src = s.provider === 'soundcloud'
        ? 'https://w.soundcloud.com/player/?url=' + encodeURIComponent(u) + '&color=%23f042d6&auto_play=false&visual=true'
        : 'https://www.youtube-nocookie.com/embed/' + esc((u.match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([\w-]{6,})/) || [])[1] || '');
      return h2(s.title) + '<div class="embed"><iframe src="' + esc(src) + '" height="' + (s.provider === 'soundcloud' ? 300 : 315) +
        '" loading="lazy" allow="encrypted-media; picture-in-picture" title="' + esc(s.title || s.provider) + '"></iframe></div>';
    },
    text: function (s) { return h2(s.title) + '<div class="note">' + esc(s.body) + '</div>'; }
  };

  function linkRow(it) {
    var u = safeUrl(it.url), img = safeUrl(it.image);
    var ic = img ? '<img src="' + esc(img) + '" alt="" loading="lazy">' : (UI[it.icon] || I[it.icon] && social(it.icon) || UI.link);
    var body = '<span class="ic">' + ic + '</span><span class="tx"><b>' + esc(it.label) + '</b>' + (it.sub ? '<small>' + esc(it.sub) + '</small>' : '') + '</span>';
    if (u) return '<a class="link" href="' + esc(u) + '" rel="noopener">' + body + '<span class="arr">' + UI.arrow + '</span></a>';
    return '<div class="link">' + body + (it.code ? '<button class="copy" type="button" data-code="' + esc(it.code) + '">' + UI.copy + '<span>' + esc(it.code) + '</span></button>' : '') + '</div>';
  }

  // On-sale countdown for shows that aren't on sale yet (time from the server, shown in Florida time).
  var fmtSale = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: TZ });
  function saleLabel(iso) {
    var t = Date.parse(iso); if (!t || t <= Date.now()) return null;
    var hrs = (t - Date.now()) / 3600000;
    var top = hrs < 1 ? 'On sale in ' + Math.max(1, Math.round(hrs * 60)) + ' min' : hrs < 24 ? 'On sale in ' + Math.round(hrs) + ' hr' : 'On sale in ' + Math.ceil(hrs / 24) + ' days';
    return { top: top, full: 'Booking opens ' + fmtSale.format(new Date(t)).replace(':00', '') + ' ET' };
  }

  function show(s) {
    var A = d(s.date), soon = soonLabel(s), img = safeUrl(s.image), sale = s.onsale ? saleLabel(s.onsale) : null;
    if (sale && !soon) soon = { t: sale.top, hot: true };
    var place = [s.venue, s.city].filter(Boolean).join(', ');
    var art = img
      ? '<div class="art"><img src="' + esc(img) + '" alt="' + esc(s.title) + ' poster" loading="lazy" decoding="async"><span class="glow"></span></div>'
      : '<div class="art" style="aspect-ratio:16/9;background:linear-gradient(135deg,#123,#3a1b5c)"></div>';
    var whenBadge = '<div class="when f"><span class="m">' + esc(fmtMon.format(A)) + '</span><span class="d">' + A.getUTCDate() + '</span><span class="r">' +
      esc(s.end ? 'to ' + fmtMon.format(d(s.end)) + ' ' + d(s.end).getUTCDate() : fmtDay.format(A)) + '</span></div>';
    // Tapping the poster opens the event's own page (Learn more), or tickets when there is no page.
    var artHref = safeUrl(s.info) || safeUrl(s.tickets) || '';
    var btns = [];
    if (s.info) btns.push('<a class="btn sec2" href="' + esc(safeUrl(s.info)) + '" rel="noopener">' + UI.info + 'Learn more</a>');
    if (s.tickets) btns.push('<a class="btn pri" href="' + esc(safeUrl(s.tickets)) + '" rel="noopener">' + UI.ticket + (s.discount ? 'Get crew discount' : 'Get tickets') + '</a>');
    return '<article class="show" data-event="' + esc(s.id) + '" data-event-name="' + esc(s.title) + '">' +
      (artHref ? '<a class="art-wrap" href="' + esc(artHref) + '" rel="noopener" aria-label="' + esc((s.info ? 'Learn more about ' : 'Tickets for ') + s.title) + '" style="position:relative;display:block">'
        : '<div class="art-wrap" style="position:relative">') +
      art + whenBadge + (soon ? '<span class="soon' + (soon.hot ? ' pulse' : '') + '">' + esc(soon.t) + '</span>' : '') + (artHref ? '</a>' : '</div>') +
      '<div class="body"><h3 class="f">' + esc(s.title) + '</h3><div class="meta">' +
      '<span>' + UI.clock + esc(range(s.date, s.end) + (s.time && !s.end ? ' · ' + s.time : '')) + '</span>' +
      (place ? '<span>' + UI.pin + esc(place) + '</span>' : '') + (s.age ? '<span>' + esc(s.age) + '</span>' : '') + '</div>' +
      (s.blurb ? '<p class="blurb">' + esc(s.blurb) + '</p>' : '') +
      (s.price ? '<div class="meta">' + esc(s.price) + '</div>' : '') +
      (sale ? '<div class="onsale">' + UI.clock + esc(sale.full) + '</div>' : '') +
      (s.discount ? '<span class="disc">' + UI.tag + 'everydrop crew discount</span>' : '') +
      (s.code ? codeBox(s.code, s.code_note) : '') +
      (btns.length ? '<div class="btns' + (btns.length === 1 ? ' one' : '') + '">' + btns.join('') + '</div>' : '') +
      '</div>' + (s.ig && s.ig.length ? '<div class="evig"><div class="evig-h">' + social('instagram') + 'On Instagram</div><div class="evig-row">' +
      s.ig.map(tile).join('') + '</div></div>' : '') + '</article>';
  }

  // ---- draw ----
  function draw(data) {
    (data.sections || []).forEach(function (s) {
      if (s.kind === 'socials') (s.items || []).forEach(function (it) { if (it.net === 'instagram' && safeUrl(it.url)) IG_URL = it.url; });
    });
    // Profile bits (socials, crew call) sit in the left column on desktop and right under the header on phones.
    var side = '', main = '';
    (data.sections || []).forEach(function (s) {
      var f = R[s.kind]; if (!f) return;
      var inner = ''; try { inner = f(s); } catch (e) { return; }
      if (!inner) return;
      var html = s.kind === 'socials' ? inner : '<section class="sec reveal" id="' + esc(s.key) + '">' + inner + '</section>';
      if (SIDE[s.kind] && sideEl) side += html; else main += html;
    });
    if (sideEl) sideEl.innerHTML = side;
    root.innerHTML = main || fallback();
    reveal();
  }
  function fallback() {
    return '<p class="err">Shows are loading slowly. Try again in a moment, or find everything on <a href="https://www.instagram.com/everydroplive/">Instagram</a>.</p>';
  }

  // Scroll-in motion (skipped when the visitor prefers less motion).
  function reveal() {
    var els = document.querySelectorAll('.reveal');
    if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      els.forEach(function (e) { e.classList.add('in'); }); return;
    }
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -8% 0px' });
    els.forEach(function (e) { io.observe(e); });
  }

  // ---- copy code + share ----
  var toastEl = document.getElementById('toast'), tt;
  function toast(t) { toastEl.textContent = t; toastEl.classList.add('on'); clearTimeout(tt); tt = setTimeout(function () { toastEl.classList.remove('on'); }, 1800); }
  function copyText(t) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(t);
    return new Promise(function (ok, no) {
      var ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy') ? ok() : no(); } catch (e) { no(e); } document.body.removeChild(ta);
    });
  }
  // ---- post viewer ----
  var lb = document.createElement('div');
  lb.className = 'lb'; lb.hidden = true; lb.setAttribute('role', 'dialog'); lb.setAttribute('aria-modal', 'true'); lb.setAttribute('aria-label', 'Instagram post');
  document.body.appendChild(lb);
  var lastFocus = null;
  function openPost(id) {
    var p = POSTS[id]; if (!p) return;
    var list = (p.media && p.media.length ? p.media : [{ type: p.type, src: p.src }]).filter(function (m) { return safeUrl(m.src); });
    var slides = list.map(function (m, i) {
      return '<div class="lb-s">' + (m.type === 'video'
        ? '<video src="' + esc(m.src) + '" controls playsinline preload="metadata"' + (i === 0 ? ' autoplay muted' : '') + '></video>'
        : '<img src="' + esc(m.src) + '" alt="" decoding="async">') + '</div>';
    }).join('');
    var follow = safeUrl(IG_URL);
    lb.innerHTML = '<div class="lb-in"><button type="button" class="lb-x" aria-label="Close">&times;</button>' +
      '<div class="lb-m">' + slides + '</div>' + (list.length > 1 ? '<div class="lb-dots">' + list.map(function (_, i) { return '<i' + (i ? '' : ' class="on"') + '></i>'; }).join('') + '</div>' : '') +
      (p.caption ? '<p class="lb-c">' + esc(p.caption) + '</p>' : '') +
      (follow ? '<a class="lb-f" href="' + esc(follow) + '" rel="noopener">' + social('instagram') + 'Follow @everydroplive</a>' : '') + '</div>';
    lastFocus = document.activeElement; lb.hidden = false; document.documentElement.classList.add('lb-open');
    var m = lb.querySelector('.lb-m'), dots = lb.querySelectorAll('.lb-dots i');
    if (dots.length) m.addEventListener('scroll', function () {
      var i = Math.round(m.scrollLeft / m.clientWidth);
      dots.forEach(function (d0, k) { d0.classList.toggle('on', k === i); });
      m.querySelectorAll('video').forEach(function (v, k) { if (k !== i) v.pause(); });
    }, { passive: true });
    lb.querySelector('.lb-x').focus();
  }
  function closePost() {
    if (lb.hidden) return;
    lb.querySelectorAll('video').forEach(function (v) { v.pause(); });
    lb.hidden = true; lb.innerHTML = ''; document.documentElement.classList.remove('lb-open');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  lb.addEventListener('click', function (ev) { if (ev.target === lb || (ev.target.closest && ev.target.closest('.lb-x'))) closePost(); });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') closePost(); });

  document.addEventListener('click', function (ev) {
    var t = ev.target.closest && ev.target.closest('[data-post]');
    if (t) { openPost(t.getAttribute('data-post')); return; }
    var b = ev.target.closest && ev.target.closest('.copy');
    if (b) {
      var code = b.getAttribute('data-code');
      copyText(code).then(function () {
        b.classList.add('ok'); var sp = b.querySelector('span'), old = sp.textContent; sp.textContent = 'Copied';
        toast('Code ' + code + ' copied');
        setTimeout(function () { b.classList.remove('ok'); sp.textContent = old; }, 1600);
      }, function () { toast('Code: ' + code); });
      return;
    }
    if (ev.target.closest && ev.target.closest('#share')) {
      var data = { title: 'everydrop', text: 'Shows, crew discounts and the everydrop crew', url: 'https://everydroplive.com/bio' };
      if (navigator.share) navigator.share(data).catch(function () {});
      else copyText(data.url).then(function () { toast('Link copied'); });
    }
  });

  // ---- load ----
  fetch(API, { cache: 'no-cache' }).then(function (r) { return r.json(); }).then(function (j) {
    if (!j || !j.ok) throw new Error('bad');
    draw(j);
  }).catch(function () { if (sideEl) sideEl.innerHTML = ''; root.innerHTML = fallback(); });
})();
