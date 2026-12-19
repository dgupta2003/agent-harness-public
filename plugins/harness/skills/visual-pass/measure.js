// Paste into the browser pane's javascript tool (top-level await) after the page settles at one width. Returns numbers,
// not opinions. Thresholds: tap targets 44 CSS px, text 12 px, contrast 4.5:1 (3:1 for large text).
await (async () => {
  const de = document.documentElement, W = de.clientWidth;
  const name = (e) => (e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') +
    (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '') +
    ' "' + (e.innerText || e.getAttribute('aria-label') || '').trim().slice(0, 30) + '"');
  const shown = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0; };
  const all = [...document.querySelectorAll('body *')].filter(shown);
  const ownText = (e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
    .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const bg = (e) => { for (; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor);
    if (c.length >= 3 && (c[3] === undefined || c[3] > 0.9)) return c; } return [255, 255, 255]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const taps = [...document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,summary,' +
    '[role=button],[role=link],[role=tab],[role=checkbox],[role=switch],[role=menuitem],[tabindex]:not([tabindex="-1"])')].filter(shown);
  const inline = (e) => e.tagName === 'A' && getComputedStyle(e).display === 'inline' && e.parentElement && ownText(e.parentElement);
  const text = all.filter(ownText);
  let cls = 0; // layout-shift entries are only readable through a buffered observer
  await new Promise((done) => { new PerformanceObserver((l) => { for (const s of l.getEntries()) if (!s.hadRecentInput) cls += s.value; })
    .observe({ type: 'layout-shift', buffered: true }); setTimeout(done, 300); });
  return {
    width: W, innerWidth, // check width against the target; on a phone width innerWidth grows when content overflows
    overflow: { scrollWidth: de.scrollWidth, clientWidth: W, pass: de.scrollWidth <= W },
    offscreen: all.filter((e) => { const r = e.getBoundingClientRect(); return r.right > W + 1 || r.left < -1; })
      .slice(0, 10).map((e) => name(e) + ' left=' + Math.round(e.getBoundingClientRect().left) + ' right=' + Math.round(e.getBoundingClientRect().right)),
    smallTaps: taps.filter((e) => !inline(e)).filter((e) => { const r = e.getBoundingClientRect(); return r.width < 44 || r.height < 44; })
      .map((e) => { const r = e.getBoundingClientRect(); return name(e) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height); }),
    smallText: text.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 12).slice(0, 20)
      .map((e) => name(e) + ' ' + getComputedStyle(e).fontSize),
    lowContrast: text.slice(0, 400).map((e) => { const s = getComputedStyle(e), px = parseFloat(s.fontSize);
      const large = px >= 24 || (px >= 18.66 && +s.fontWeight >= 700);
      return { e, r: ratio(rgb(s.color), bg(e)), min: large ? 3 : 4.5 }; })
      .filter((x) => x.r < x.min).slice(0, 20).map((x) => name(x.e) + ' ' + x.r.toFixed(2) + ':1 (needs ' + x.min + ')'),
    covered: taps.filter((e) => { const r = e.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      if (cy < 0 || cy > innerHeight || cx < 0 || cx > W) return false;
      const hit = document.elementFromPoint(cx, cy); return hit && !e.contains(hit) && !hit.contains(e); })
      .slice(0, 10).map((e) => name(e) + ' under ' + name(document.elementFromPoint(
        e.getBoundingClientRect().left + e.getBoundingClientRect().width / 2, e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2))),
    clipped: text.filter((e) => { const s = getComputedStyle(e);
      return /hidden|clip/.test(s.overflowX + s.overflowY) && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1); })
      .slice(0, 10).map((e) => name(e) + ' ' + e.scrollWidth + '>' + e.clientWidth),
    layoutShift: +cls.toFixed(3),
    h1: document.querySelectorAll('h1').length,
  };
})()
