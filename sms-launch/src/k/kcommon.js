// Shared bits for the kandi pages. No cookies, no trackers.
window.KANDI = (() => {
  const API = 'https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/kandi';
  const PALETTE = ['#FF3B8D', '#FF8A00', '#FFE600', '#3BFF6E', '#3BE8FF', '#5B6CFF', '#B44BFF', '#FFFFFF', '#FF4D6D', '#B8FF3B', '#00E5C0', '#F042D6'];
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
    del(k) { try { localStorage.removeItem(k); } catch (_) {} },
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const colorsOf = (b) => (b && b.colors && b.colors.length ? b.colors : ['#FF3B8D', '#FFE600', '#3BE8FF', '#B44BFF', '#3BFF6E']);

  // A ring of beads as SVG. size = viewBox size; n beads around a circle; charm hangs at the bottom.
  function ringSvg(colors, { n = 18, cls = 'ring', withString = false, charm = true } = {}) {
    const S = 200, cx = 100, cy = 96, r = 70, br = 11.5;
    let beads = '';
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
      const c = colors[i % colors.length];
      beads += `<g class="bead" style="animation-delay:${(0.25 + i * 0.09).toFixed(2)}s"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${br}" fill="${c}"/>` +
        `<circle cx="${(x - 3.5).toFixed(1)}" cy="${(y - 3.8).toFixed(1)}" r="3.4" fill="rgba(255,255,255,.55)"/></g>`;
    }
    const str = withString ? `<circle class="string" cx="${cx}" cy="${cy}" r="${r}" pathLength="1000" transform="rotate(-90 ${cx} ${cy})"/>` : '';
    const ch = charm ? `<g class="charm"><line x1="${cx}" y1="${cy + r + br - 2}" x2="${cx}" y2="${cy + r + br + 8}" stroke="rgba(255,255,255,.6)" stroke-width="2"/>` +
      `<path d="M${cx} ${cy + r + br + 26} l-11 -10 a6.5 6.5 0 0 1 11 -7 a6.5 6.5 0 0 1 11 7 z" fill="url(#kg)" stroke="#fff" stroke-width="1.2"/></g>` : '';
    return `<svg class="${cls}" viewBox="0 0 ${S} ${S + 20}" aria-hidden="true"><defs><radialGradient id="kgl"><stop offset="0" stop-color="#F042D6" stop-opacity=".55"/><stop offset="1" stop-color="#F042D6" stop-opacity="0"/></radialGradient>` +
      `<linearGradient id="kg" x1="0" x2="1"><stop offset="0" stop-color="#3BE8FF"/><stop offset="1" stop-color="#F042D6"/></linearGradient></defs>` +
      `<circle class="glow" cx="${cx}" cy="${cy}" r="98" fill="url(#kgl)"/>${str}${beads}${ch}</svg>`;
  }

  // Shrink a photo on the phone before upload (keeps the free tier small).
  async function shrink(file, max = 1280, q = 0.82) {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
    let w, h, src;
    if (bmp) { w = bmp.width; h = bmp.height; src = bmp; }
    else {
      src = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
      w = src.naturalWidth; h = src.naturalHeight;
    }
    const s = Math.min(1, max / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * s); c.height = Math.round(h * s);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', q);
  }

  async function call(action, body, headers = {}) {
    const opts = body === undefined ? { method: 'GET', headers } : { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) };
    const r = await fetch(`${API}?action=${action}`, opts);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || 'Something went wrong.'); e.status = r.status; throw e; }
    return j;
  }

  function songLink(text) {
    const t = String(text || '').trim();
    if (!t) return null;
    if (/^https:\/\//i.test(t)) { try { const u = new URL(t); return { href: u.href, label: u.hostname.replace(/^www\.|^open\./, '') }; } catch (_) { return null; } }
    return { href: 'https://open.spotify.com/search/' + encodeURIComponent(t), label: t };
  }

  function when(iso) {
    const d = new Date(iso);
    return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  }

  function toast(msg) {
    const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
    document.body.appendChild(t); setTimeout(() => t.remove(), 2600);
  }

  return { API, PALETTE, store, esc, colorsOf, ringSvg, shrink, call, songLink, when, toast };
})();
