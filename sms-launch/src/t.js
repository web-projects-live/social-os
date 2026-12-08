/* everydrop site stats. No cookies, no local IDs, nothing stored on the visitor's device.
   Sends one small beacon per page view, ticket or outbound click, and crew signup.
   The server keeps the referrer's host (never the full URL), UTM tags, device type and a
   one-way visitor code that changes every day; it never stores IP addresses. */
(function () {
  var EP = 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/traffic?action=hit';
  try { if (localStorage.getItem('ed_notrack') === '1') { window.edt = function () {}; return; } } catch (e) {}
  if (navigator.webdriver) { window.edt = function () {}; return; }
  var q = new URLSearchParams(location.search), here = location.hostname.replace(/^www\./, '');
  var ref = '';
  try { ref = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, '') : ''; } catch (e) {}
  var base = {
    p: location.pathname.replace(/index\.html$/, '') || '/',
    r: ref,
    us: q.get('utm_source') || '', um: q.get('utm_medium') || '', uc: q.get('utm_campaign') || '', ut: q.get('utm_content') || '',
    via: q.get('via') || '', w: screen && screen.width || 0
  };
  function send(o) {
    var b = {}, k;
    for (k in base) b[k] = base[k];
    for (k in o) b[k] = o[k];
    var s = JSON.stringify(b);
    try { if (navigator.sendBeacon && navigator.sendBeacon(EP, new Blob([s], { type: 'text/plain' }))) return; } catch (e) {}
    try { fetch(EP, { method: 'POST', body: s, keepalive: true, mode: 'no-cors', headers: { 'content-type': 'text/plain' } }); } catch (e) {}
  }
  var TICKET = /(^|\.)(groovecruise\.com|whettravel\.com|posh\.vip|eventim\.us|eventim\.com|ticketmaster\.com|livenation\.com|eventbrite\.com|dice\.fm|seetickets\.us|axs\.com|tixr\.com|etix\.com|shotgun\.live|ra\.co|universe\.com|frontgatetickets\.com|showclix\.com|ticketweb\.com|tickets\.com|tixfly\.com|ticketfairy\.com)$/;
  function eventOf(a) {
    var d = a.closest('[data-event]');
    if (d) return { e: d.getAttribute('data-event'), n: d.getAttribute('data-event-name') || '' };
    var art = a.closest('article.event[id]');
    if (art) { var h = art.querySelector('h2'); return { e: art.id, n: h ? h.textContent.replace(/\s+/g, ' ').trim() : '' }; }
    return { e: '', n: '' };
  }
  document.addEventListener('click', function (ev) {
    var a = ev.target.closest && ev.target.closest('a[href]');
    if (!a) return;
    var u;
    try { u = new URL(a.href, location.href); } catch (e) { return; }
    if (!/^https?:$/.test(u.protocol)) return;
    var host = u.hostname.replace(/^www\./, '');
    if (host === here) return;
    var e = eventOf(a), ticket = TICKET.test(host) || (!!a.closest('article.event') && /\bbtn\b|event-flyer/.test(a.className));
    send({ k: ticket ? 'ticket' : 'out', th: host, tp: u.pathname.slice(0, 160), ev: ticket ? e.e : '',
      l: ticket ? e.n : (a.textContent || a.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 80) });
  }, true);
  window.edt = function (k) { send({ k: k }); };
  if (document.visibilityState === 'prerender') {
    document.addEventListener('visibilitychange', function once() {
      if (document.visibilityState === 'visible') { document.removeEventListener('visibilitychange', once); send({ k: 'view' }); }
    });
  } else send({ k: 'view' });
})();
