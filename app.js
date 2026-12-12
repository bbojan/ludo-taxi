(() => {
  'use strict';

  // ---------- World coordinates: Web Mercator pixels at zoom 16 ----------
  const WZ = 16;
  const WORLD = 256 * Math.pow(2, WZ);
  const lonToX = lon => (lon + 180) / 360 * WORLD;
  const latToY = lat => {
    const s = Math.sin(lat * Math.PI / 180);
    return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WORLD;
  };
  const xToLon = x => x / WORLD * 360 - 180;
  const yToLat = y => {
    const n = Math.PI - 2 * Math.PI * y / WORLD;
    return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  };
  const metersPerUnit = lat => 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, WZ);

  const STORE_KEY = 'taxi-maps-layout-v1';
  const PREFS_KEY = 'taxi-maps-prefs-v1';

  // ---------- State ----------
  const canvas = document.getElementById('map');
  const ctx = canvas.getContext('2d');
  let dpr = 1, vw = 0, vh = 0;
  const view = { cx: 0, cy: 0, scale: 1, rot: 0 };      // scale = css px per world unit, rot in radians
  const DEFAULT_BASE_STRENGTH = 0.45, DEFAULT_SHEET_ALPHA = 0.4;
  const EDIT_OTHERS_ALPHA = 0.05;
  let tempSelectedAlpha = 1;    // edit mode only, for checking alignment; back to 100% on every selection change
  const prefs = Object.assign({ base: true, baseStrength: DEFAULT_BASE_STRENGTH, sheetAlpha: DEFAULT_SHEET_ALPHA, labels: true, numbers: false, night: 'auto', taxi: true, trip: !matchMedia('(prefers-reduced-motion: reduce)').matches }, JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'));
  let editMode = false;
  // Creator tools (Edit layout, restore/export, size/rotation/opacity sliders) only with ?edit in the URL.
  // Editing is switched OFF for now (the owner will say when to bring it back).
  // To re-enable the ?edit address, set EDITING_ENABLED = true.
  const EDITING_ENABLED = false;
  const CREATOR = EDITING_ENABLED && [...new URLSearchParams(location.search).keys()].some(k => k.toLowerCase() === 'edit');   // ?edit, ?Edit, …
  let selected = null;
  let anim = null;
  let nightOn = false;          // „Ноќна смена“: dark street map, glowing sheets, dark interface (see applyNight)
  // Analytics: custom GA4 events. gtag only exists on the live site (index.html), so this is a no-op
  // locally. Set window.LUDO_DEBUG_EVENTS = true in the console to log events while testing.
  function track(name, params = {}) {
    if (window.LUDO_DEBUG_EVENTS) console.log('[event]', name, params);
    if (typeof window.gtag === 'function') window.gtag('event', name, params);
  }
  // Hooks for the playful extras in fun.js (guessing game, taximeter, secret code)
  const fun = { hideSheets: false, onTap: null, afterRender: [], actions: {} };

  // ---------- Sheets ----------
  function loadLayout() {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    const byId = saved ? Object.fromEntries(saved.map(s => [s.id, s])) : {};
    return window.DEFAULT_LAYOUT.map((d, i) => {
      const s = Object.assign({}, d, byId[d.id] ? pick(byId[d.id], ['lat', 'lon', 'width', 'rot', 'z']) : {});
      if (s.z == null) s.z = i;
      return s;
    });
  }
  const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] != null).map(k => [k, o[k]]));

  const sheets = loadLayout().map(s => {
    const small = new Image();
    small.onload = requestRender;
    small.src = `sheets/${s.id}-s.jpg`;
    return Object.assign(s, { small, full: null, aspect: 1744 / 1233 });
  });
  sheets.forEach(s => { s.small.addEventListener('load', () => { s.aspect = s.small.naturalHeight / s.small.naturalWidth; }); });

  const sheetGeom = s => {
    const w = s.width / metersPerUnit(s.lat);
    return { x: lonToX(s.lon), y: latToY(s.lat), w, h: w * s.aspect, r: s.rot * Math.PI / 180 };
  };

  // Every change is kept in the browser at once, then written to the project's layout.js
  // through server.py. On a plain static server the POST fails and the browser copy remains.
  let saveTimer = 0, saveSeq = 0;
  function saveLayout() {
    localStorage.setItem(STORE_KEY, JSON.stringify(sheets.map(s => pick(s, ['id', 'lat', 'lon', 'width', 'rot', 'z']))));
    setSaveStatus('Се зачувува…', '');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const seq = ++saveSeq;
      const body = JSON.stringify(sheets.map(s => pick(s, ['id', 'name', 'file', 'lat', 'lon', 'width', 'rot', 'z'])));
      try {
        const r = await fetch('api/layout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
        if (!r.ok) throw new Error(r.status);
        if (seq === saveSeq) { localStorage.removeItem(STORE_KEY); setSaveStatus('Зачувано во layout.js ✓', 'ok'); }
      } catch {
        if (seq === saveSeq) setSaveStatus('Зачувано само во овој прелистувач (стартувај server.py за да се зачува во проектот)', 'warn');
      }
    }, 600);
  }
  function setSaveStatus(text, cls) {
    const el = document.getElementById('saveStatus');
    if (!el) return;
    el.textContent = text;
    el.className = 'save-status ' + cls;
  }
  const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));

  // ---------- Transforms ----------
  function worldToScreen(x, y) {
    const dx = (x - view.cx) * view.scale, dy = (y - view.cy) * view.scale;
    const c = Math.cos(view.rot), s = Math.sin(view.rot);
    return [vw / 2 + dx * c - dy * s, vh / 2 + dx * s + dy * c];
  }
  function screenToWorld(sx, sy) {
    const dx = sx - vw / 2, dy = sy - vh / 2;
    const c = Math.cos(-view.rot), s = Math.sin(-view.rot);
    return [view.cx + (dx * c - dy * s) / view.scale, view.cy + (dx * s + dy * c) / view.scale];
  }
  // Keep world point (wx,wy) under screen point (sx,sy) after scale/rot changed
  function anchor(wx, wy, sx, sy) {
    const dx = sx - vw / 2, dy = sy - vh / 2;
    const c = Math.cos(-view.rot), s = Math.sin(-view.rot);
    view.cx = wx - (dx * c - dy * s) / view.scale;
    view.cy = wy - (dx * s + dy * c) / view.scale;
  }
  const MIN_SCALE = 1 / 64, MAX_SCALE = 16;
  // Zooming out stops at the "whole city" view (set by fitAll for the current window size)
  let minScale = MIN_SCALE;
  const clampScale = s => Math.min(MAX_SCALE, Math.max(minScale, s));

  // ---------- Base map tiles (OSM) ----------
  const tiles = new Map();
  const TILE_MAX = 600;
  function getTile(z, x, y) {
    const key = z + '/' + x + '/' + y;
    let t = tiles.get(key);
    if (!t) {
      const img = new Image();
      t = { img, ok: false, used: 0 };
      img.onload = () => { t.ok = true; requestRender(); if (compare) drawCompare(); };
      img.onerror = () => { t.failed = true; };
      const sub = 'abc'[(x + y) % 3];
      img.src = `https://${sub}.tile.openstreetmap.org/${z}/${x}/${y}.png`;
      tiles.set(key, t);
      if (tiles.size > TILE_MAX) {
        const old = [...tiles.entries()].sort((a, b) => a[1].used - b[1].used).slice(0, 100);
        old.forEach(([k]) => tiles.delete(k));
      }
    }
    t.used = performance.now();
    return t;
  }

  function visibleBounds() {
    const pts = [[0, 0], [vw, 0], [0, vh], [vw, vh]].map(p => screenToWorld(p[0], p[1]));
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  }

  // c: the canvas context to draw into (already transformed to world units); scale: css px per world unit, pr: device pixel ratio
  function drawBase(b, c = ctx, scale = view.scale, pr = dpr) {
    const z = Math.max(3, Math.min(19, Math.round(WZ + Math.log2(scale * pr))));
    const ts = 256 * Math.pow(2, WZ - z);           // tile size in world units
    const n = Math.pow(2, z);
    const tx0 = Math.max(0, Math.floor(b.x0 / ts)), tx1 = Math.min(n - 1, Math.floor(b.x1 / ts));
    const ty0 = Math.max(0, Math.floor(b.y0 / ts)), ty1 = Math.min(n - 1, Math.floor(b.y1 / ts));
    if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) > 400) return;
    const pad = 0.6 / scale;                         // hide seams
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      const t = getTile(z, tx, ty);
      if (t.ok) { c.drawImage(t.img, tx * ts, ty * ts, ts + pad, ts + pad); continue; }
      // fallback: a loaded ancestor tile, cropped
      for (let up = 1; up <= 4 && z - up >= 0; up++) {
        const pz = z - up, f = Math.pow(2, up);
        const p = tiles.get(pz + '/' + Math.floor(tx / f) + '/' + Math.floor(ty / f));
        if (p && p.ok) {
          const sz = 256 / f, sx = (tx % f) * sz, sy = (ty % f) * sz;
          c.drawImage(p.img, sx, sy, sz, sz, tx * ts, ty * ts, ts + pad, ts + pad);
          break;
        }
      }
    }
  }

  // ---------- Rendering ----------
  let pending = false;
  function requestRender() { if (!pending) { pending = true; requestAnimationFrame(render); } }

  function render(now) {
    pending = false;
    if (anim) stepAnim(now);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#efe8da';
    ctx.fillRect(0, 0, vw, vh);

    ctx.save();
    ctx.translate(vw / 2, vh / 2);
    ctx.rotate(view.rot);
    ctx.scale(view.scale, view.scale);
    ctx.translate(-view.cx, -view.cy);
    const b = visibleBounds();

    if (prefs.base) {
      ctx.save();
      ctx.globalAlpha = prefs.baseStrength;
      ctx.imageSmoothingQuality = 'high';
      drawBase(b);
      ctx.restore();
      // Subdue: pull the street map most of the way to grey (cheap, single fill in screen space)
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = 'saturation';
      ctx.globalAlpha = 0.7;
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, vw, vh);
      ctx.restore();
    }

    if (nightOn) {                                        // night shift: invert the street map, then tint it blue-grey
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = 'difference';
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, vw, vh);
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = '#8d9bc2';
      ctx.fillRect(0, 0, vw, vh);
      ctx.restore();
    }

    const order = [...sheets].sort((a, c) => a.z - c.z);
    if (selected) { order.splice(order.indexOf(selected), 1); order.push(selected); }   // selected always on top
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    for (const s of fun.hideSheets ? [] : order) {
      const g = sheetGeom(s);
      const rad = Math.hypot(g.w, g.h) / 2;
      if (g.x + rad < b.x0 || g.x - rad > b.x1 || g.y + rad < b.y0 || g.y - rad > b.y1) continue;
      const pxW = g.w * view.scale * dpr;
      let img = s.small;
      if (pxW > 560) {
        if (!s.full) { s.full = new Image(); s.full.onload = requestRender; s.full.src = `sheets/${s.id}.jpg`; }
        if (s.full.complete && s.full.naturalWidth) img = s.full;
      }
      // The selected sheet is solid; the others follow "Sheet opacity".
      // Edit mode with a selection: the others nearly vanish so they don't get in the way.
      let alpha = s === selected ? (editMode ? tempSelectedAlpha : 1) : (editMode && selected) ? EDIT_OTHERS_ALPHA : prefs.sheetAlpha;
      if (nightOn && alpha > EDIT_OTHERS_ALPHA && alpha < 1) alpha = Math.min(1, alpha * 1.5);   // a bit brighter on the dark map
      const seeThrough = alpha < 0.999;
      ctx.save();
      ctx.translate(g.x, g.y);
      ctx.rotate(g.r);
      ctx.globalAlpha = alpha;
      if (!seeThrough) {                                        // solid: paper backing + shadow
        ctx.shadowColor = nightOn ? 'rgba(255,196,96,.6)' : 'rgba(40,25,10,.25)';   // night: lit like under a dashboard lamp
        ctx.shadowBlur = (nightOn ? 30 : 12) * dpr;
        ctx.fillStyle = '#fffdf6';
        ctx.fillRect(-g.w / 2, -g.h / 2, g.w, g.h);
        ctx.shadowColor = 'transparent';
      }
      if (img.complete && img.naturalWidth) ctx.drawImage(img, -g.w / 2, -g.h / 2, g.w, g.h);
      if (seeThrough && s !== selected && alpha > EDIT_OTHERS_ALPHA) {  // thin outline so overlapping edges stay visible
        ctx.globalAlpha = 0.6;
        ctx.lineWidth = 1.5 / view.scale;
        ctx.strokeStyle = nightOn ? '#f2c66d' : '#2a2622';
        ctx.strokeRect(-g.w / 2, -g.h / 2, g.w, g.h);
      }
      if (s === selected) {
        ctx.globalAlpha = 1;
        ctx.lineWidth = 3 / view.scale;
        ctx.strokeStyle = editMode ? '#c8372d' : 'rgba(200,55,45,.8)';
        if (editMode) ctx.setLineDash([10 / view.scale, 6 / view.scale]);
        ctx.strokeRect(-g.w / 2, -g.h / 2, g.w, g.h);
      }
      ctx.restore();
    }
    ctx.restore();

    // labels in screen space (always upright)
    labelHits = [];
    if (prefs.labels && !fun.hideSheets) {
      ctx.font = '600 13px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const s of order) {
        const g = sheetGeom(s);
        const pxW = g.w * view.scale;
        if (pxW > 420 || s === selected) continue;    // readable already, or named on the open card
        const [sx, sy] = worldToScreen(g.x, g.y);
        if (sx < -100 || sx > vw + 100 || sy < -40 || sy > vh + 40) continue;
        const num = s.id.replace(/^0/, '');
        const label = !prefs.numbers ? s.name : pxW < 70 ? num : `${num} · ${s.name}`;
        const w = ctx.measureText(label).width + 16;
        ctx.fillStyle = nightOn ? 'rgba(247,198,0,.92)' : 'rgba(42,38,34,.82)';    // night: taxi-sign yellow
        roundRect(sx - w / 2, sy - 12, w, 24, 12);
        ctx.fill();
        labelHits.push({ s, x: sx - w / 2, y: sy - 12, w, h: 24 });
        ctx.fillStyle = nightOn ? '#1d1b18' : '#fff';
        ctx.fillText(label, sx, sy + 0.5);
      }
    }

    for (const f of fun.afterRender) f(ctx, now);        // screen-space overlays from fun.js
    document.getElementById('needle').setAttribute('transform', `rotate(${view.rot * 180 / Math.PI} 12 12)`);
    if (anim) requestRender();
  }
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  // Until the visitor moves the map, a window size change (phone rotation, a pane still opening)
  // re-fits the whole city instead of keeping a view computed for the old size.
  let viewTouched = false;
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    vw = window.innerWidth; vh = window.innerHeight;
    canvas.width = Math.round(vw * dpr); canvas.height = Math.round(vh * dpr);
    if (vw > 0 && vh > 0) {
      const fit = fitAll();                              // also updates the zoom-out limit
      if (!viewTouched && !selected) Object.assign(view, fit);
      else if (view.scale < minScale) view.scale = minScale;
    }
    requestRender();
  }

  // ---------- Animation ----------
  function animateTo(target, ms = 450) {
    let dr = (target.rot ?? view.rot) - view.rot;
    dr = Math.atan2(Math.sin(dr), Math.cos(dr));     // shortest way round
    anim = { from: { ...view }, to: { cx: target.cx ?? view.cx, cy: target.cy ?? view.cy, scale: target.scale ?? view.scale, rot: view.rot + dr }, t0: performance.now(), ms };
    requestRender();
  }
  function stepAnim(now) {
    const t = Math.min(1, (now - anim.t0) / anim.ms);
    const e = t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    const { from: f, to } = anim;
    const ls = Math.log(f.scale) + (Math.log(to.scale) - Math.log(f.scale)) * e;
    view.scale = Math.exp(ls);
    view.cx = f.cx + (to.cx - f.cx) * e;
    view.cy = f.cy + (to.cy - f.cy) * e;
    view.rot = f.rot + (to.rot - f.rot) * e;
    if (t >= 1) { anim = null; view.rot = Math.atan2(Math.sin(view.rot), Math.cos(view.rot)); }
  }
  const stopAnim = () => { anim = null; };
  // A flight to or from a sheet (Show on map / Back, next / previous, rides, links). With the little taxi
  // switched on it takes a bit longer so the ride can be seen; fun.js draws the taxi.
  function flyTo(target, ms = 450) {
    animateTo(target, prefs.taxi ? Math.max(ms, 750) : ms);
    fun.onFlight?.(anim);
  }

  function fitAll() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of sheets) {
      const g = sheetGeom(s), r = Math.hypot(g.w, g.h) / 2;
      x0 = Math.min(x0, g.x - r); x1 = Math.max(x1, g.x + r); y0 = Math.min(y0, g.y - r); y1 = Math.max(y1, g.y + r);
    }
    const scale = Math.max(MIN_SCALE, Math.min((vw - 40) / (x1 - x0), (vh - 40) / (y1 - y0)));
    minScale = scale;                                    // furthest zoom-out = the whole city
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, scale: clampScale(scale), rot: 0 };
  }
  function focusSheet(s) {
    const g = sheetGeom(s);
    const scale = clampScale(Math.min((vw - 30) / g.w, (vh - 150) / g.h));
    flyTo({ cx: g.x, cy: g.y, scale, rot: -g.r });
  }
  function zoomBy(f, sx = vw / 2, sy = vh / 2) {
    stopAnim();
    const [wx, wy] = screenToWorld(sx, sy);
    view.scale = clampScale(view.scale * f);
    anchor(wx, wy, sx, sy);
    requestRender();
  }
  function rotateBy(da, sx = vw / 2, sy = vh / 2) {
    stopAnim();
    const [wx, wy] = screenToWorld(sx, sy);
    view.rot += da;
    anchor(wx, wy, sx, sy);
    requestRender();
  }

  // ---------- Hit testing ----------
  // Labels are clickable: a click on a sheet's label picks that sheet, even over another sheet.
  let labelHits = [];
  function labelAt(sx, sy) {
    for (let i = labelHits.length - 1; i >= 0; i--) {        // last drawn = on top
      const l = labelHits[i];
      if (sx >= l.x - 4 && sx <= l.x + l.w + 4 && sy >= l.y - 4 && sy <= l.y + l.h + 4) return l.s;
    }
    return null;
  }
  function sheetAt(sx, sy) {
    const viaLabel = labelAt(sx, sy);
    if (viaLabel) return viaLabel;
    const [wx, wy] = screenToWorld(sx, sy);
    const order = [...sheets].sort((a, c) => c.z - a.z);
    if (selected) { order.splice(order.indexOf(selected), 1); order.unshift(selected); }  // drawn on top, so hit first
    for (const s of order) {
      const g = sheetGeom(s);
      const dx = wx - g.x, dy = wy - g.y;
      const c = Math.cos(-g.r), sn = Math.sin(-g.r);
      const lx = dx * c - dy * sn, ly = dx * sn + dy * c;
      if (Math.abs(lx) <= g.w / 2 && Math.abs(ly) <= g.h / 2) return s;
    }
    return null;
  }

  // ---------- Input: pointer (mouse + touch + pen) ----------
  const pointers = new Map();
  let gesture = null;     // state of current drag/pinch
  let tapInfo = null;
  let lastTap = { t: 0, x: 0, y: 0 };

  function pointerPos(e) { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }

  // Three-finger swipe on touch screens: left = next sheet, right = previous (map and full-screen viewer).
  // While three fingers are down nothing pans or zooms; the step happens when the last finger lifts.
  const swipe3 = { map: null, viewer: null };
  const centroid = pts => { const q = pts.slice(0, 3); return [q.reduce((a, p) => a + p[0], 0) / q.length, q.reduce((a, p) => a + p[1], 0) / q.length]; };
  function swipe3Done(sw, step) {
    const dx = sw.last[0] - sw.start[0], dy = sw.last[1] - sw.start[1];
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
  }

  function beginGesture() {
    if (swipe3.map) { gesture = null; return; }      // a three-finger swipe is in progress
    const pts = [...pointers.values()];
    if (pts.length === 1) {
      const p = pts[0];
      // Edit mode: grab any sheet and drag it straight away; empty map still pans.
      let moveSheet = false;
      if (editMode && !p.rotateMode) {
        const hit = sheetAt(p.x, p.y);
        if (hit) { if (hit !== selected) select(hit); moveSheet = true; }
      }
      gesture = { type: p.rotateMode ? 'rotate' : 'pan', last: [p.x, p.y], moveSheet };
    } else if (pts.length >= 2) {
      const [a, b] = pts;
      const mid = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      gesture = {
        type: 'pinch', mid, dist: Math.hypot(b.x - a.x, b.y - a.y), ang: Math.atan2(b.y - a.y, b.x - a.x),
        view0: { ...view }, world0: screenToWorld(mid[0], mid[1]),
        sheet0: editMode && selected ? { lat: selected.lat, lon: selected.lon, width: selected.width, rot: selected.rot } : null
      };
    } else gesture = null;
  }

  canvas.addEventListener('pointerdown', e => {
    viewTouched = true;
    canvas.setPointerCapture(e.pointerId);
    const [x, y] = pointerPos(e);
    pointers.set(e.pointerId, { x, y, rotateMode: e.button === 2 || (e.pointerType === 'mouse' && e.shiftKey) });
    if (pointers.size === 3 && e.pointerType === 'touch' && !swipe3.map) {
      if (gesture?.type === 'pinch' && !gesture.sheet0) Object.assign(view, gesture.view0);   // undo the brief pinch
      const c = centroid([...pointers.values()].map(p => [p.x, p.y]));
      swipe3.map = { start: c, last: c };
    }
    stopAnim();
    tapInfo = pointers.size === 1 ? { x, y, t: performance.now(), moved: false } : null;
    beginGesture();
    canvas.classList.add('dragging');
  });

  canvas.addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse' && !pointers.size) {
      const [hx, hy] = pointerPos(e);
      canvas.style.cursor = labelAt(hx, hy) ? 'pointer' : '';
    }
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const [x, y] = pointerPos(e);
    p.x = x; p.y = y;
    if (swipe3.map && pointers.size >= 3) swipe3.map.last = centroid([...pointers.values()].map(q => [q.x, q.y]));
    if (tapInfo && Math.hypot(x - tapInfo.x, y - tapInfo.y) > 6) tapInfo.moved = true;
    if (!gesture) return;

    if (gesture.type === 'pan') {
      const [lx, ly] = gesture.last;
      if (gesture.moveSheet) {
        const [ax, ay] = screenToWorld(lx, ly), [bx, by] = screenToWorld(x, y);
        const gx = lonToX(selected.lon) + bx - ax, gy = latToY(selected.lat) + by - ay;
        selected.lon = xToLon(gx); selected.lat = yToLat(gy);
        saveLayout(); syncCard();
      } else {
        const [ax, ay] = screenToWorld(lx, ly), [bx, by] = screenToWorld(x, y);
        view.cx -= bx - ax; view.cy -= by - ay;
      }
      gesture.last = [x, y];
    } else if (gesture.type === 'rotate') {
      const [lx, ly] = gesture.last;
      const a0 = Math.atan2(ly - vh / 2, lx - vw / 2), a1 = Math.atan2(y - vh / 2, x - vw / 2);
      view.rot += a1 - a0;
      gesture.last = [x, y];
    } else if (gesture.type === 'pinch') {
      const [a, b] = [...pointers.values()];
      const mid = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      const ratio = Math.hypot(b.x - a.x, b.y - a.y) / gesture.dist;
      const da = Math.atan2(b.y - a.y, b.x - a.x) - gesture.ang;
      if (gesture.sheet0) {
        // Edit: transform the selected sheet; the view stays put.
        const s0 = gesture.sheet0;
        selected.width = Math.max(100, s0.width * ratio);
        selected.rot = normDeg(s0.rot + da * 180 / Math.PI);
        const [mx0, my0] = screenToWorld(gesture.mid[0], gesture.mid[1]);
        const [mx1, my1] = screenToWorld(mid[0], mid[1]);
        selected.lon = xToLon(lonToX(s0.lon) + mx1 - mx0);
        selected.lat = yToLat(latToY(s0.lat) + my1 - my0);
        saveLayout(); syncCard();
      } else {
        view.scale = clampScale(gesture.view0.scale * ratio);
        view.rot = gesture.view0.rot + da;
        anchor(gesture.world0[0], gesture.world0[1], mid[0], mid[1]);
      }
    }
    requestRender();
  });

  function endPointer(e) {
    if (!pointers.has(e.pointerId)) return;
    const [x, y] = pointerPos(e);
    pointers.delete(e.pointerId);
    if (swipe3.map && pointers.size === 0) {
      const sw = swipe3.map; swipe3.map = null;
      if (e.type === 'pointerup') swipe3Done(sw, stepSelection);
    }
    if (tapInfo && !tapInfo.moved && pointers.size === 0 && e.type === 'pointerup' && performance.now() - tapInfo.t < 400) {
      const now = performance.now();
      if (now - lastTap.t < 320 && Math.hypot(x - lastTap.x, y - lastTap.y) < 30) {
        // mouse double click on a sheet does what the card's "На карта" / "Назад" button does;
        // a double tap on touch, on the empty map, or while editing the layout zooms in
        const s = editMode || e.pointerType === 'touch' ? null : sheetAt(x, y);
        if (s) { select(s); $('cardFocus').click(); }
        else zoomBy(2, x, y);
        lastTap.t = 0;
      } else {
        lastTap = { t: now, x, y };
        handleTap(x, y);
      }
    }
    tapInfo = null;
    beginGesture();                            // continue smoothly with remaining finger
    if (pointers.size === 0) canvas.classList.remove('dragging');
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('contextmenu', e => e.preventDefault());

  function handleTap(x, y) {
    if (fun.onTap && fun.onTap(x, y)) return;          // the guessing game takes the tap
    const s = sheetAt(x, y);
    select(s);
  }

  // ---------- Input: wheel / trackpad ----------
  // Sideways scroll (a mouse's side wheel, or a sideways trackpad swipe) steps one sheet per flick:
  // scroll right = next, left = previous. After a step it waits until the scrolling stops,
  // so the momentum of a trackpad swipe does not skip through several sheets.
  const hWheel = { acc: 0, locked: false, timer: 0 };
  function horizontalWheelStep(dx, dy, step) {
    if (!dx || Math.abs(dx) <= Math.abs(dy) * 2) return false;
    clearTimeout(hWheel.timer);
    hWheel.timer = setTimeout(() => { hWheel.locked = false; hWheel.acc = 0; }, 200);
    if (hWheel.locked) return true;
    hWheel.acc += dx;
    if (Math.abs(hWheel.acc) >= 8) { hWheel.locked = true; step(Math.sign(hWheel.acc)); }
    return true;
  }

  canvas.addEventListener('wheel', e => {
    viewTouched = true;
    e.preventDefault();
    const [x, y] = pointerPos(e);
    let dy = e.deltaY, dx = e.deltaX;
    if (e.deltaMode === 1) { dy *= 16; dx *= 16; }
    else if (e.deltaMode === 2) { dy *= vh; dx *= vw; }
    if (editMode && selected && (e.altKey || e.shiftKey) ) {
      if (e.shiftKey) selected.rot = normDeg(selected.rot + (dy || dx) * 0.1);
      else selected.width = Math.max(100, selected.width * Math.exp(-dy * 0.002));
      saveLayout(); syncCard(); requestRender();
    } else if (e.shiftKey || e.altKey) {
      rotateBy((dy || dx) * 0.003, x, y);
    } else if (!e.ctrlKey && horizontalWheelStep(dx, dy, stepSelection)) {
      // sideways scroll: next / previous sheet, like Page Down / Page Up
    } else {
      // Scroll always zooms, keeping the point under the mouse fixed.
      // ctrlKey = trackpad pinch (small deltas), so it gets a stronger factor.
      const d = Math.max(-300, Math.min(300, dy));
      zoomBy(Math.exp(-d * (e.ctrlKey ? 0.012 : 0.0025)), x, y);
    }
  }, { passive: false });

  // Safari trackpad pinch/rotate (gesture events), only when no pointers are active (iOS uses pointers)
  let g0 = null;
  window.addEventListener('gesturestart', e => {
    e.preventDefault();
    if (pointers.size) return;
    const [x, y] = pointerPos(e);
    g0 = { scale: view.scale, rot: view.rot, x, y, w: screenToWorld(x, y) };
  });
  window.addEventListener('gesturechange', e => {
    e.preventDefault();
    if (!g0 || pointers.size) return;
    view.scale = clampScale(g0.scale * e.scale);
    view.rot = g0.rot + e.rotation * Math.PI / 180;
    anchor(g0.w[0], g0.w[1], g0.x, g0.y);
    requestRender();
  });
  window.addEventListener('gestureend', e => { e.preventDefault(); g0 = null; });

  // Keyboard
  window.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (document.querySelector('dialog[open]')) return;   // an open dialog (About, receipt) handles its own keys; Esc closes it
    if (viewerSheet) {                                   // keys go to the full-screen viewer while it is open
      const cx = viewer.clientWidth / 2, cy = viewer.clientHeight / 2;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape' || e.code === 'KeyF') closeViewer();
      else if (e.key === '+' || e.key === '=') zoomViewer(1.5, cx, cy);
      else if (e.key === '-' || e.key === '_') zoomViewer(1 / 1.5, cx, cy);
      else if (e.key === '0' || e.code === 'KeyR') fitViewer();
      else if (e.code === 'KeyD') $('viewerDownload').click();
      else if (e.code === 'KeyN') setCompare(!compare);
      else if (e.code === 'KeyS') { if (selected !== viewerSheet) select(viewerSheet); $('cardShare').click(); }
      else if (e.key.startsWith('Arrow')) {              // move the scan, like the arrow keys move the map
        e.preventDefault();
        if (drive || (!viewerMoved() && !compare)) { startDrive(); driveKeys.add(e.key); return; }   // fitted, untouched: drive the taxi
        const d = 80;
        const [ox, oy] = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key];
        vt.x -= ox; vt.y -= oy;
        applyViewer();
      }
      else if (['.', '>', 'PageDown', ',', '<', 'PageUp'].includes(e.key)) {   // next / previous sheet, full screen
        e.preventDefault();
        viewerStep(['.', '>', 'PageDown'].includes(e.key) ? 1 : -1);
      }
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;      // leave browser shortcuts (Cmd +/−, Cmd V, …) alone
    // Letter keys go by physical key (e.code), so they also work with a Macedonian keyboard layout.
    // The toolbar keys press their buttons, so a key does exactly what its button does.
    const k = e.key, c = e.code;
    if (k === '+' || k === '=') $('zoomIn').click();
    else if (k === '-' || k === '_') $('zoomOut').click();
    else if (c === 'KeyN') $('compass').click();
    else if (c === 'KeyR' || k === '0') $('reset').click();
    else if (c === 'KeyL') $('listBtn').click();
    else if (c === 'KeyV') $('layersBtn').click();
    else if (c === 'KeyQ' || c === 'BracketLeft') rotateBy(-Math.PI / 24);
    else if (c === 'KeyE' || c === 'BracketRight') rotateBy(Math.PI / 24);
    else if (k === '.' || k === '>' || k === 'PageDown') { e.preventDefault(); stepSelection(1); }
    else if (k === ',' || k === '<' || k === 'PageUp') { e.preventDefault(); stepSelection(-1); }
    else if (k === 'Enter' && !e.target.closest?.('button, a, [tabindex]') && fun.actions.enter?.()) { /* game: Погоди! / Следна */ }
    else if ((k === 'Enter' || k === ' ') && !e.target.closest?.('button, a, [tabindex]')) {
      // Enter / Space: with nothing selected, select sheet 1; otherwise "На карта", and again "Назад"
      e.preventDefault();
      if (!selected) stepSelection(1); else $('cardFocus').click();
    }
    else if (c === 'KeyF') { if (!selected) stepSelection(1); $('cardFull').click(); }   // full screen
    else if (c === 'KeyG') { if (!selected) stepSelection(1); $('cardDrive').click(); }  // „Вози“: the 3D game
    else if (c === 'KeyD') { if (selected) $('cardDownload').click(); }                     // download the selected sheet
    else if (c === 'KeyS') { if (selected) $('cardShare').click(); }                        // share / copy its link
    else if (k === '?' || (c === 'Slash' && e.shiftKey)) openAbout(true);                   // help: About with Контроли open
    else if (c === 'KeyZ') toggleNight();                 // „Ноќна смена“ on / off (zzz)
    else if (c === 'KeyK') fun.actions.ride?.();          // „Каде, шефе?“ random ride
    else if (c === 'KeyM') fun.actions.receipt?.();       // taximeter receipt
    else if (c === 'KeyP') fun.actions.game?.();          // „Погоди ја населбата“
    else if (k === 'Escape' && fun.actions.escape?.()) { /* the guessing game ended */ }
    else if (k === 'Escape' && selected && viewBeforeFocus) $('cardFocus').click();   // "Назад": fly back first
    else if (k === 'Escape') { select(null); closePanels(); }
    else if (k.startsWith('Arrow')) {
      const d = 80;
      const [ox, oy] = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[k];
      const [ax, ay] = screenToWorld(vw / 2, vh / 2), [bx, by] = screenToWorld(vw / 2 + ox, vh / 2 + oy);
      animateTo({ cx: view.cx + bx - ax, cy: view.cy + by - ay }, 180);
    }
  });

  // ---------- UI ----------
  const $ = id => document.getElementById(id);
  const normDeg = d => ((d + 180) % 360 + 360) % 360 - 180;

  $('zoomIn').onclick = () => animateTo({ scale: clampScale(view.scale * 2) }, 250);
  $('zoomOut').onclick = () => animateTo({ scale: clampScale(view.scale / 2) }, 250);
  $('compass').onclick = () => animateTo({ rot: 0 });
  $('reset').onclick = () => animateTo(fitAll());

  function closePanels() { $('listPanel').classList.add('hidden'); $('layersPanel').classList.add('hidden'); syncButtons(); }
  function togglePanel(id) {
    const el = $(id), open = el.classList.contains('hidden');
    closePanels();
    if (open) el.classList.remove('hidden');
    syncButtons();
  }
  function syncButtons() {
    $('listBtn').classList.toggle('on', !$('listPanel').classList.contains('hidden'));
    $('layersBtn').classList.toggle('on', !$('layersPanel').classList.contains('hidden'));
  }
  $('listBtn').onclick = () => {
    const opening = $('listPanel').classList.contains('hidden');
    togglePanel('listPanel');
    if (opening && selected && innerWidth <= 640) select(null);   // phones only: no room for both the list and the card
  };
  $('layersBtn').onclick = () => togglePanel('layersPanel');
  document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => { $(b.dataset.close).classList.add('hidden'); syncButtons(); });

  // Sheet list
  const list = $('sheetList');
  // Sheet list in Macedonian Cyrillic alphabetical order (explicit, so every browser sorts the same)
  const MK_ALPHABET = 'абвгдѓежзѕијклљмнњопрстќуфхцчџш';
  const mkKey = name => [...name.toLowerCase().normalize('NFC')].map(ch => {
    const i = MK_ALPHABET.indexOf(ch);
    return i >= 0 ? String.fromCharCode(0x100 + i) : ch === ' ' || ch === ',' ? ' ' : ch;   // letters before anything else
  }).join('');
  const byName = [...sheets].sort((a, b) => mkKey(a.name) < mkKey(b.name) ? -1 : mkKey(a.name) > mkKey(b.name) ? 1 : 0);
  for (const s of byName) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="num">${+s.id}</span><img alt="" loading="lazy" src="sheets/${s.id}-s.jpg"><span></span>`;
    li.lastChild.textContent = s.name;
    const dl = Object.assign(document.createElement('a'), { className: 'row-dl', href: `sheets/${s.id}.jpg`, title: `Преземи: ${s.name}` });
    dl.setAttribute('download', s.file);
    dl.setAttribute('aria-label', `Преземи: ${s.name}`);
    dl.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>';
    dl.addEventListener('click', e => { e.stopPropagation(); downloadOriginal(e, s); });
    li.appendChild(dl);
    li.onclick = () => { select(s); focusSheet(s); if (vw < 700) closePanels(); };
    li.tabIndex = 0;                                       // Tab reaches each row; Enter / Space picks it
    li.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); li.onclick(); } });
    list.appendChild(li);
  }

  // Display prefs
  $('baseToggle').checked = prefs.base;
  $('opacity').value = prefs.sheetAlpha;
  $('baseStrength').value = prefs.baseStrength;
  // Magnetic default: within ±0.04 of the default the slider snaps onto it (tick mark via <datalist>)
  function magnetic(el, def) {
    let v = +el.value;
    if (Math.abs(v - def) <= 0.04) { v = def; el.value = def; }
    return v;
  }
  $('baseStrength').oninput = e => { prefs.baseStrength = magnetic(e.target, DEFAULT_BASE_STRENGTH); savePrefs(); requestRender(); };
  $('labelsToggle').checked = prefs.labels;
  $('baseToggle').onchange = e => { prefs.base = e.target.checked; savePrefs(); requestRender(); };
  $('opacity').oninput = e => { prefs.sheetAlpha = magnetic(e.target, DEFAULT_SHEET_ALPHA); savePrefs(); requestRender(); };
  $('labelsToggle').onchange = e => { prefs.labels = e.target.checked; savePrefs(); requestRender(); };
  // sheet numbers (map labels, list, card, viewer): hidden unless the visitor turns them on
  const applyNumbers = () => document.body.classList.toggle('hide-nums', !prefs.numbers);
  $('taxiToggle').checked = prefs.taxi;
  $('taxiToggle').onchange = e => { prefs.taxi = e.target.checked; savePrefs(); };
  $('tripToggle').checked = prefs.trip;
  $('tripToggle').onchange = e => { prefs.trip = e.target.checked; savePrefs(); };   // the 3D game reads it when a mushroom is taken
  $('numbersToggle').checked = prefs.numbers;
  applyNumbers();
  $('numbersToggle').onchange = e => { prefs.numbers = e.target.checked; savePrefs(); applyNumbers(); requestRender(); };

  // „Ноќна смена“ (night shift): 'auto' = from sunset to sunrise in Skopje, or always 'on' / 'off'.
  // Chosen in the About dialog; Z switches it on / off.
  function sunTimes(date, lat = 41.9981, lon = 21.4254) {   // sunrise equation (≈1 min accuracy)
    const rad = Math.PI / 180, J = date.getTime() / 86400000 + 2440587.5;
    const n = Math.round(J - 2451545 + 0.0008);        // this UTC calendar day (Skopje's late evening / early morning is night either way)
    const Js = n - lon / 360;
    const M = (357.5291 + 0.98560028 * Js) % 360;
    const C = 1.9148 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 0.0003 * Math.sin(3 * M * rad);
    const L = (M + C + 180 + 102.9372) % 360;
    const Jt = 2451545 + Js + 0.0053 * Math.sin(M * rad) - 0.0069 * Math.sin(2 * L * rad);
    const dec = Math.asin(Math.sin(L * rad) * Math.sin(23.4397 * rad));
    const w0 = Math.acos((Math.sin(-0.833 * rad) - Math.sin(lat * rad) * Math.sin(dec)) / (Math.cos(lat * rad) * Math.cos(dec))) / rad;
    const toDate = j => new Date((j - 2440587.5) * 86400000);
    return { rise: toDate(Jt - w0 / 360), set: toDate(Jt + w0 / 360) };
  }
  const darkOutside = (now = new Date()) => { const { rise, set } = sunTimes(now); return now < rise || now > set; };
  function applyNight() {
    const on = prefs.night === 'on' || (prefs.night === 'auto' && darkOutside());
    document.querySelectorAll('input[name="night"]').forEach(r => { r.checked = r.value === prefs.night; });
    if (on === nightOn && document.body.classList.contains('night') === on) return;
    nightOn = on;
    document.body.classList.toggle('night', on);
    requestRender();
  }
  document.querySelectorAll('input[name="night"]').forEach(r => r.addEventListener('change', () => {
    prefs.night = r.value; savePrefs(); applyNight();
    track('night_shift', { mode: r.value, via: 'about' });
  }));
  function toggleNight() {
    prefs.night = nightOn ? 'off' : 'on'; savePrefs(); applyNight();
    track('night_shift', { mode: prefs.night, via: 'key' });
    toast(nightOn ? '🌙 Ноќна смена' : '☀️ Дневна смена');
  }
  applyNight();
  setInterval(applyNight, 60000);                      // 'auto' follows sunset / sunrise while the page is open
  $('creatorTools').hidden = !CREATOR;
  $('editToggle').onchange = e => { editMode = CREATOR && e.target.checked; tempSelectedAlpha = 1; syncCard(); requestRender(); };

  // Selected sheet card
  function select(s) {
    if (s !== selected) { tempSelectedAlpha = 1; viewBeforeFocus = null; }   // per-selection state never carries over
    if (s && s !== selected && !fun.hideSheets) track('select_sheet', { sheet: s.name });
    selected = s;
    syncCard();
    syncFocusBtn();
    syncHash();
    requestRender();
  }
  function syncCard() {
    $('checkBar').classList.toggle('hidden', !(editMode && selected));
    const card = $('sheetCard');
    document.body.classList.toggle('card-open', !!selected);
    if (!selected) { card.classList.add('hidden'); return; }
    card.classList.remove('hidden');
    $('cardNum').textContent = +selected.id;
    $('cardName').textContent = selected.name;
    const dl = $('cardDownload');
    dl.href = `sheets/${selected.id}.jpg`;
    dl.setAttribute('download', selected.file);
    $('editControls').classList.toggle('hidden', !editMode);
    $('widthRange').value = selected.width;
    $('rotRange').value = selected.rot;
    $('tempAlphaRange').value = tempSelectedAlpha;
    $('tempAlphaVal').textContent = Math.round(tempSelectedAlpha * 100) + '%';
    $('widthVal').textContent = `широчина ${(selected.width / 1000).toFixed(2)} km`;
    $('rotVal').textContent = `${selected.rot.toFixed(1)}°`;
  }
  $('cardClose').onclick = () => select(null);
  // "Show on map" toggles: first click flies to the sheet (upright) and remembers the view,
  // the second click ("Back") flies back to exactly where the map was.
  let viewBeforeFocus = null;
  function syncFocusBtn() {
    $('cardFocus').textContent = viewBeforeFocus ? 'Назад' : 'На карта';
    $('cardFocus').title = viewBeforeFocus ? 'Врати ја картата каде што беше (Enter или Esc)' : 'Прикажи ја мапата исправена на картата (Enter)';
  }
  $('cardFocus').onclick = () => {
    if (!selected) return;
    if (viewBeforeFocus) { flyTo(viewBeforeFocus); viewBeforeFocus = null; }
    else { viewBeforeFocus = { cx: view.cx, cy: view.cy, scale: view.scale, rot: view.rot }; focusSheet(selected); track('show_on_map', { sheet: selected.name }); }
    syncFocusBtn();
  };
  // Keyboard: select the next / previous sheet by number, wrapping round. While a sheet is shown
  // with "На карта", the next one is shown the same way and "Назад" still returns to the original view;
  // otherwise the map only pans when the newly selected sheet is off screen.
  const byId = [...sheets].sort((a, b) => a.id < b.id ? -1 : 1);
  function stepSelection(dir) {
    const i = byId.indexOf(selected), n = byId.length;
    const next = byId[i < 0 ? (dir > 0 ? 0 : n - 1) : (i + dir + n) % n];
    const back = viewBeforeFocus;
    select(next);
    if (back) { viewBeforeFocus = back; syncFocusBtn(); focusSheet(next); return; }
    const g = sheetGeom(next), [sx, sy] = worldToScreen(g.x, g.y);
    if (sx < 60 || sx > vw - 60 || sy < 60 || sy > vh - 160) flyTo({ cx: g.x, cy: g.y });
  }
  $('widthRange').oninput = e => { selected.width = +e.target.value; saveLayout(); syncCard(); requestRender(); };
  $('tempAlphaRange').oninput = e => { tempSelectedAlpha = +e.target.value; $('tempAlphaVal').textContent = Math.round(tempSelectedAlpha * 100) + '%'; requestRender(); };
  $('rotRange').oninput = e => { selected.rot = +e.target.value; saveLayout(); syncCard(); requestRender(); };
  document.querySelectorAll('[data-rot]').forEach(b => b.onclick = () => {
    selected.rot = normDeg(selected.rot + +b.dataset.rot); saveLayout(); syncCard(); requestRender();
  });
  $('bringFront').onclick = () => { selected.z = Math.max(...sheets.map(s => s.z)) + 1; saveLayout(); requestRender(); };

  // Download originals (works also when a browser ignores the download attribute)
  $('cardDownload').addEventListener('click', e => { if (selected) downloadOriginal(e, selected); });
  document.querySelector('.download-all').addEventListener('click', () => track('download_all'));
  async function downloadOriginal(e, s) {
    track('download_sheet', { sheet: s.name });
    if (location.protocol === 'file:') return;
    e.preventDefault();
    const blob = await (await fetch(`sheets/${s.id}.jpg`)).blob();
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: s.file });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  // Restore the automatic alignment saved in layout.claude.js (window.CLAUDE_LAYOUT)
  const claudeById = Object.fromEntries((window.CLAUDE_LAYOUT || []).map(c => [c.id, c]));
  function restoreClaude(list) {
    let n = 0;
    for (const s of list) {
      const c = claudeById[s.id];
      if (c) { Object.assign(s, { lat: c.lat, lon: c.lon, width: c.width, rot: c.rot }); n++; }
    }
    if (n) { saveLayout(); syncCard(); requestRender(); }
    return n;
  }
  if (!window.CLAUDE_LAYOUT) { $('restoreAllBtn').hidden = true; $('restoreOneBtn').hidden = true; }
  $('restoreAllBtn').onclick = () => {
    if (confirm('Да ги вратам сите 26 мапи на позициите од Claude? Твоите рачни поместувања ќе бидат заменети.')) restoreClaude(sheets);
  };
  $('restoreOneBtn').onclick = () => { if (selected) restoreClaude([selected]); };

  // Export / restore layout
  $('exportBtn').onclick = () => {
    const r = n => Math.round(n * 1e6) / 1e6;
    const rows = sheets.map(s => `  { id: ${JSON.stringify(s.id)}, name: ${JSON.stringify(s.name)}, file: ${JSON.stringify(s.file)}, lat: ${r(s.lat)}, lon: ${r(s.lon)}, width: ${Math.round(s.width)}, rot: ${Math.round(s.rot * 10) / 10}, z: ${s.z} }`);
    const text = `// Placement of each hand-drawn sheet on the Skopje map.\n// lat/lon = centre of the sheet, width = sheet width in metres on the ground,\n// rot = clockwise rotation in degrees (0 = sheet drawn with north up).\nwindow.DEFAULT_LAYOUT = [\n${rows.join(',\n')}\n];\n`;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'layout.js' });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  $('resetLayoutBtn').onclick = () => {
    if (!confirm('Да ги отфрлам промените зачувани само во овој прелистувач и повторно да вчитам од layout.js?')) return;
    localStorage.removeItem(STORE_KEY);
    location.reload();
  };

  // ---------- Full-screen viewer: the original scan, flat and unrotated ----------
  const viewer = $('viewer'), vImg = $('viewerImg');
  const vt = { x: 0, y: 0, s: 1, w: 1, h: 1 };       // translate, scale, natural image size
  let viewerSheet = null;
  const vPointers = new Map();
  let vGesture = null, vLastTap = 0;
  // One-finger flick in full screen: a quick sideways swipe steps to the next / previous sheet, a slower drag pans.
  // A flick counts only when the picture has nothing more to show that way (fitted, or its edge already on screen);
  // zoomed in, a fast swipe still just pans. Two fingers at any point cancel it.
  let vFlick = null;
  function flickStep(f, x, y, t) {
    const dx = x - f.x, dy = y - f.y, dt = t - f.t;
    if (dt > 350 || Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 2 || Math.abs(dx) / dt < 0.3) return 0;
    const W = viewer.clientWidth, left = f.vt0.x, right = f.vt0.x + vt.w * f.vt0.s;
    if (dx < 0 && right > W + 2) return 0;      // more of the picture to the right: keep panning
    if (dx > 0 && left < -2) return 0;           // more to the left
    return dx < 0 ? 1 : -1;
  }

  let drive = null;                                    // { x, y (0..1 of the scan), h (radians, 0 = up), v, last }
  let vFit = null;                       // the fitted transform; Fit is enabled only when we differ from it
  const viewerMoved = () => !!vFit && (Math.abs(vt.s * vt.w - vFit.sw) > 1 || Math.abs(vt.x - vFit.x) > 2 || Math.abs(vt.y - vFit.y) > 2);
  function applyViewer() {
    vImg.style.transform = `translate(${vt.x}px, ${vt.y}px) scale(${vt.s})`;
    $('viewerFit').disabled = !viewerMoved();
    if (drive) placeTaxi();
    if (compare) drawCompare();
  }

  // ---------- Then and now: today's street map wiped across the scan, lined up by the sheet's placement ----------
  // Left of the divider is the driver's drawing, right of it today's OpenStreetMap, turned and scaled to match.
  const nowEl = $('viewerNow'), nctx = nowEl.getContext('2d'), splitEl = $('viewerSplit');
  let compare = false, split = 0.5;                   // split: divider position as a fraction of the screen width
  function setCompare(on) {
    compare = on;
    nowEl.hidden = splitEl.hidden = !on;
    $('viewerCompare').classList.toggle('on', on);
    $('viewerCompare').setAttribute('aria-pressed', on);
    if (on) { stopDrive(); sizeNow(); drawCompare(); track('viewer_compare', { sheet: viewerSheet?.name }); }
  }
  function sizeNow() {
    const pr = Math.min(window.devicePixelRatio || 1, 3);
    nowEl.width = Math.round(viewer.clientWidth * pr); nowEl.height = Math.round(viewer.clientHeight * pr);
  }
  function drawCompare() {
    if (!compare || !viewerSheet) return;
    const W = viewer.clientWidth, H = viewer.clientHeight, pr = nowEl.width / Math.max(1, W);
    const sx = Math.round(split * W);
    splitEl.style.transform = `translateX(${sx}px)`;
    nctx.setTransform(pr, 0, 0, pr, 0, 0);
    nctx.clearRect(0, 0, W, H);
    const g = sheetGeom(viewerSheet), sw = vt.w * vt.s, sh = vt.h * vt.s, k = sw / g.w;
    // clip: right of the divider, inside the scan
    const x0 = Math.max(sx, vt.x), x1 = Math.min(W, vt.x + sw), y0 = Math.max(0, vt.y), y1 = Math.min(H, vt.y + sh);
    if (x1 <= x0 || y1 <= y0) return;
    nctx.save();
    nctx.beginPath(); nctx.rect(x0, y0, x1 - x0, y1 - y0); nctx.clip();
    nctx.fillStyle = '#f2efe9'; nctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    // world bounds of the clipped screen area (screen → scan → world)
    const cs = Math.cos(g.r), sn = Math.sin(g.r);
    const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([px, py]) => {
      const lx = (px - vt.x) / k - g.w / 2, ly = (py - vt.y) / k - g.h / 2;
      return [g.x + lx * cs - ly * sn, g.y + lx * sn + ly * cs];
    });
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    nctx.translate(vt.x, vt.y); nctx.scale(k, k); nctx.translate(g.w / 2, g.h / 2); nctx.rotate(-g.r); nctx.translate(-g.x, -g.y);
    nctx.imageSmoothingQuality = 'high';
    drawBase({ x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }, nctx, k, pr);
    nctx.restore();
  }
  splitEl.addEventListener('pointerdown', e => {
    e.stopPropagation();
    splitEl.setPointerCapture(e.pointerId);
    const move = ev => { split = Math.min(1, Math.max(0, ev.clientX / viewer.clientWidth)); drawCompare(); };
    const up = () => { splitEl.removeEventListener('pointermove', move); splitEl.removeEventListener('pointerup', up); splitEl.removeEventListener('pointercancel', up); };
    splitEl.addEventListener('pointermove', move);
    splitEl.addEventListener('pointerup', up);
    splitEl.addEventListener('pointercancel', up);
    move(e);
  });
  splitEl.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault(); e.stopPropagation();
    split = Math.min(1, Math.max(0, split + (e.key === 'ArrowRight' ? 0.05 : -0.05)));
    drawCompare();
  });
  function fitViewer() {
    const W = viewer.clientWidth, H = viewer.clientHeight, top = 64;          // leave room for the bar
    vt.s = Math.min((W - 24) / vt.w, (H - top - 16) / vt.h);
    vt.x = (W - vt.w * vt.s) / 2;
    vt.y = top + (H - top - 16 - vt.h * vt.s) / 2;
    vFit = { sw: vt.s * vt.w, x: vt.x, y: vt.y };      // on-screen width, so swapping in the full scan keeps it
    applyViewer();
  }
  function zoomViewer(f, px, py) {
    stopDrive();
    const s = Math.min(8, Math.max(fitScale() * 0.5, vt.s * f));
    vt.x = px - (px - vt.x) * (s / vt.s);
    vt.y = py - (py - vt.y) * (s / vt.s);
    vt.s = s;
    applyViewer();
  }
  const fitScale = () => Math.min((viewer.clientWidth - 24) / vt.w, (viewer.clientHeight - 80) / vt.h);

  function openViewer(s) {
    stopDrive();
    if (!viewerSheet) track('fullscreen', { sheet: s.name });
    viewerSheet = s;
    $('viewerNum').textContent = +s.id;
    $('viewerTitle').textContent = s.name;
    $('viewerDownload').href = `sheets/${s.id}.jpg`;
    $('viewerDownload').setAttribute('download', s.file);
    viewer.classList.remove('hidden');
    // show the small preview at once, swap in the full scan when it arrives (same layout size)
    vt.w = 1000; vt.h = 1000 * s.aspect;               // placeholder size until the full scan loads
    vImg.style.width = vt.w + 'px'; vImg.style.height = vt.h + 'px';
    vImg.src = s.small.src;
    fitViewer();
    const full = new Image();
    full.onload = () => {
      if (viewerSheet !== s) return;
      const keepS = vt.s * vt.w / full.naturalWidth;     // keep what is on screen exactly where it is
      vt.w = full.naturalWidth; vt.h = full.naturalHeight; vt.s = keepS;
      vImg.style.width = vt.w + 'px'; vImg.style.height = vt.h + 'px';
      vImg.src = full.src;
      applyViewer();
    };
    full.src = `sheets/${s.id}.jpg`;
  }
  function closeViewer() { stopDrive(); setCompare(false); viewer.classList.add('hidden'); viewerSheet = null; vImg.removeAttribute('src'); vPointers.clear(); }


  // ---------- Driving the little taxi over a scan (full screen, fitted view, arrow keys) ----------
  // Tank controls: ↑ forward, ↓ back, ← → turn on the spot. It putters, backfires and honks now and then.
  // Zooming, panning, another sheet or leaving full screen parks it for good.
  const driveKeys = new Set();
  const taxiEl = $('viewerTaxi'), trailEl = $('viewerTrail'), tctx = trailEl.getContext('2d');
  // Mud trail: the scan behind the taxi is smeared, washed with muddy water and rutted for about four car lengths,
  // and heals itself: each bit fades away within two seconds.
  const TRAIL_LEN = 4 * 42, TRAIL_MS = 2000;
  const patch = document.createElement('canvas'), pc = patch.getContext('2d');   // one smear spot, built off screen
  const mudPattern = (() => {                          // pale muddy-water texture, tiled (multiplied, so light = see-through)
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const m = c.getContext('2d'), img = m.createImageData(64, 64);
    for (let i = 0; i < img.data.length; i += 4) {
      const n = Math.random(), blob = Math.random() < 0.06 ? 0.92 : 1;   // fine grain, the odd darker fleck
      img.data[i] = (218 + n * 32) * blob; img.data[i + 1] = (200 + n * 34) * blob; img.data[i + 2] = (168 + n * 36) * blob; img.data[i + 3] = 255;
    }
    m.putImageData(img, 0, 0);
    return pc.createPattern(c, 'repeat');
  })();
  let trail = [];                                      // { x, y (0..1 of the scan), h, t }, oldest first
  function startDrive() {
    if (drive) return;
    const r = vImg.getBoundingClientRect();
    const cx = viewer.clientWidth / 2, cy = viewer.clientHeight / 2;   // start in the middle of the screen, on the scan
    drive = { x: Math.min(1, Math.max(0, (cx - r.left) / r.width)), y: Math.min(1, Math.max(0, (cy - r.top) / r.height)),
      h: 0, v: 0, last: performance.now(), puff: 0, honkAt: performance.now() + 2500 + Math.random() * 5000 };
    taxiEl.hidden = false; trailEl.hidden = false; trail = [];
    sizeTrail();
    placeTaxi();
    sfx.backfire();
    track('viewer_drive', { sheet: viewerSheet?.name });
    toast('Вози: ↑ напред, ↓ назад, ← → свртување');
    requestAnimationFrame(driveTick);
  }
  function stopDrive() {
    if (!drive) return;
    if (Math.abs(drive.v) > 20) sfx.backfire();
    drive = null; driveKeys.clear(); taxiEl.hidden = true; trailEl.hidden = true; trail = [];
  }
  function placeTaxi() {
    const sw = vt.w * vt.s, sh = vt.h * vt.s;
    taxiEl.style.transform = `translate(${vt.x + drive.x * sw}px, ${vt.y + drive.y * sh}px) rotate(${drive.h}rad)`;
  }
  const SPEED = 190, REVERSE = 110, TURN = 3.2;        // screen px / s, rad / s
  function driveTick(now) {
    if (!drive) return;
    const dt = Math.max(0, Math.min(0.05, (now - drive.last) / 1000)); drive.last = Math.max(now, drive.last);
    const k = driveKeys, turn = (k.has('ArrowRight') ? 1 : 0) - (k.has('ArrowLeft') ? 1 : 0);
    const want = k.has('ArrowUp') ? SPEED : k.has('ArrowDown') ? -REVERSE : 0;
    drive.v += (want - drive.v) * Math.min(1, dt * (want ? 5 : 8));   // a little inertia
    if (Math.abs(drive.v) < 1 && !want) drive.v = 0;
    drive.h += turn * TURN * dt * (drive.v < -1 ? -1 : 1);             // backing up steers like a car
    const sw = vt.w * vt.s, sh = vt.h * vt.s, d = drive.v * dt;
    drive.x = Math.min(1, Math.max(0, drive.x + Math.sin(drive.h) * d / sw));
    drive.y = Math.min(1, Math.max(0, drive.y - Math.cos(drive.h) * d / sh));
    placeTaxi();
    const last = trail[trail.length - 1];
    if (!last || Math.hypot((drive.x - last.x) * sw, (drive.y - last.y) * sh) > 3) trail.push({ x: drive.x, y: drive.y, h: drive.h, t: now });
    drawTrail(now);
    // exhaust: putt-putt faster with speed (and idling slowly while turning on the spot)
    const busy = Math.abs(drive.v) > 5 || turn;
    taxiEl.classList.toggle('moving', !!busy);
    if (busy && now > drive.puff) {
      sfx.putt(Math.abs(drive.v) / SPEED);
      drive.puff = now + 260 - 170 * Math.min(1, Math.abs(drive.v) / SPEED) + Math.random() * 30;
      if (Math.random() < 0.03) sfx.backfire();                       // the odd bang
    }
    if (now > drive.honkAt) { sfx.honk(); drive.honkAt = now + 4000 + Math.random() * 8000; }
    requestAnimationFrame(driveTick);
  }
  function sizeTrail() {
    const dpr = window.devicePixelRatio || 1;
    trailEl.width = Math.round(viewer.clientWidth * dpr); trailEl.height = Math.round(viewer.clientHeight * dpr);
    tctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function drawTrail(now) {
    tctx.clearRect(0, 0, viewer.clientWidth, viewer.clientHeight);
    const sw = vt.w * vt.s, sh = vt.h * vt.s;
    const pos = p => [vt.x + p.x * sw, vt.y + p.y * sh];
    // forget what has healed or is more than four car lengths back
    let along = 0, keep = trail.length;
    for (let i = trail.length - 1; i > 0; i--) {
      const [ax, ay] = pos(trail[i]), [bx, by] = pos(trail[i - 1]);
      along += Math.hypot(ax - bx, ay - by);
      if (along > TRAIL_LEN) { keep = trail.length - i; break; }
    }
    trail = trail.slice(trail.length - keep).filter(p => now - p.t < TRAIL_MS);
    if (!trail.length || !vImg.naturalWidth) return;
    const k = vImg.naturalWidth / vt.w;               // screen px → pixels of the image currently shown (preview or full scan)
    const R = 14, S = 2 * R + 8;                       // smear radius; patch size in CSS px
    const dpr = window.devicePixelRatio || 1, PS = Math.ceil(S * dpr);
    if (patch.width !== PS) { patch.width = patch.height = PS; }
    const pts = trail.map(p => pos(p));
    // alpha of each point: fades with age (two seconds) and with distance behind the taxi (four car lengths)
    const alpha = new Array(trail.length);
    along = 0;
    for (let i = trail.length - 1; i >= 0; i--) {
      if (i < trail.length - 1) along += Math.hypot(pts[i][0] - pts[i + 1][0], pts[i][1] - pts[i + 1][1]);
      alpha[i] = (1 - (now - trail[i].t) / TRAIL_MS) * Math.sqrt(Math.max(0, 1 - along / TRAIL_LEN));
    }
    // 1. the churned ground: the scan smudged forward (a short motion blur), browned with grainy mud, soft edged
    for (let i = 0; i < trail.length; i++) {
      const a = alpha[i]; if (a <= 0.01) continue;
      const p = trail[i], [x, y] = pts[i], fx = Math.sin(p.h), fy = -Math.cos(p.h);
      const ss = S / vt.s * k;                        // patch size in image pixels
      pc.setTransform(1, 0, 0, 1, 0, 0);
      pc.globalCompositeOperation = 'source-over'; pc.globalAlpha = 1;
      pc.clearRect(0, 0, PS, PS);
      for (let j = 0; j < 4; j++) {                   // the same spot, dragged from a little further back each time
        const back = 3 + j * 3.5;
        const sx = ((x - fx * back) - vt.x) / vt.s * k, sy = ((y - fy * back) - vt.y) / vt.s * k;
        pc.globalAlpha = j ? 0.38 : 1;
        pc.drawImage(vImg, sx - ss / 2, sy - ss / 2, ss, ss, 0, 0, PS, PS);
      }
      pc.globalAlpha = 1;
      pc.globalCompositeOperation = 'multiply';        // a light wash of muddy water over what is under it
      pc.fillStyle = mudPattern; pc.setTransform(dpr, 0, 0, dpr, -((x * 7) % 64) * dpr, -((y * 7) % 64) * dpr);
      pc.fillRect(0, 0, S * 2 + 64, S * 2 + 64);
      pc.setTransform(1, 0, 0, 1, 0, 0);
      pc.globalCompositeOperation = 'screen';          // a faint wet sheen
      pc.fillStyle = 'rgba(255, 255, 255, .14)';
      pc.beginPath(); pc.ellipse(PS * 0.42, PS * 0.4, PS * 0.22, PS * 0.1, p.h + 0.6, 0, Math.PI * 2); pc.fill();
      pc.globalCompositeOperation = 'destination-in';  // soft round edge
      const g = pc.createRadialGradient(PS / 2, PS / 2, 0, PS / 2, PS / 2, PS / 2);
      g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.55, 'rgba(0,0,0,.85)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      pc.fillStyle = g; pc.fillRect(0, 0, PS, PS);
      tctx.globalAlpha = a * 0.6;
      tctx.drawImage(patch, x - S / 2, y - S / 2, S, S);
    }
    // 2. two tyre ruts with a tread pattern, as continuous strokes
    tctx.lineCap = 'round'; tctx.lineJoin = 'round';
    for (const side of [-8, 8]) {
      for (let i = 1; i < trail.length; i++) {
        const a = Math.min(alpha[i], alpha[i - 1]); if (a <= 0.01) continue;
        const p0 = trail[i - 1], p1 = trail[i];
        const o0 = [-Math.cos(p0.h) * side, -Math.sin(p0.h) * side], o1 = [-Math.cos(p1.h) * side, -Math.sin(p1.h) * side];
        const x0 = pts[i - 1][0] + o0[0], y0 = pts[i - 1][1] + o0[1], x1 = pts[i][0] + o1[0], y1 = pts[i][1] + o1[1];
        tctx.globalAlpha = a;
        tctx.setLineDash([]);
        tctx.strokeStyle = 'rgba(90, 66, 40, .22)'; tctx.lineWidth = 4.5;
        tctx.beginPath(); tctx.moveTo(x0, y0); tctx.lineTo(x1, y1); tctx.stroke();
        tctx.strokeStyle = 'rgba(120, 92, 60, .2)'; tctx.lineWidth = 2.5; tctx.setLineDash([1.5, 2.5]);   // tread
        tctx.beginPath(); tctx.moveTo(x0, y0); tctx.lineTo(x1, y1); tctx.stroke();
      }
    }
    tctx.setLineDash([]);
    // 3. the odd splash of mud flung off the tyres
    for (let i = 0; i < trail.length; i++) {
      const a = alpha[i], p = trail[i]; if (a <= 0.01) continue;
      const h = Math.sin(p.t * 12.9898) * 43758.5453, r = h - Math.floor(h);   // stable per point
      if (r > 0.3) continue;
      const side = r < 0.15 ? -1 : 1, dist = 12 + r * 30, back = r * 20;
      const fx = Math.sin(p.h), fy = -Math.cos(p.h);
      const x = pts[i][0] - fy * side * dist - fx * back, y = pts[i][1] + fx * side * dist - fy * back;
      tctx.globalAlpha = a * 0.3; tctx.fillStyle = '#7a5c3c';
      tctx.beginPath(); tctx.ellipse(x, y, 1.5 + r * 6, 1 + r * 4, p.h + r * 3, 0, Math.PI * 2); tctx.fill();
      tctx.beginPath(); tctx.arc(x + 3 + r * 4, y - 2, 0.8 + r * 2, 0, Math.PI * 2); tctx.fill();
    }
    tctx.globalAlpha = 1;
  }
  window.addEventListener('resize', () => { if (drive) sizeTrail(); });
  window.addEventListener('keyup', e => driveKeys.delete(e.key));
  window.addEventListener('blur', () => driveKeys.clear());

  // Sounds, made on the spot with Web Audio (no files): exhaust putts, a backfire, a two-tone horn
  const sfx = (() => {
    let ac = null, noise = null;
    const ctx = () => {
      if (!ac) {
        const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
        ac = new AC();
        noise = ac.createBuffer(1, ac.sampleRate * 0.5, ac.sampleRate);
        const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      if (ac.state === 'suspended') ac.resume();
      return ac;
    };
    function pop(freq, dur, vol, q = 1) {               // a short filtered noise burst
      const a = ctx(); if (!a) return;
      const t = a.currentTime, src = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
      src.buffer = noise; f.type = 'lowpass'; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(freq * 0.4, t + dur); f.Q.value = q;
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      src.connect(f).connect(g).connect(a.destination); src.start(t); src.stop(t + dur);
    }
    function tone(type, f0, f1, t0, dur, vol) {
      const a = ac, o = a.createOscillator(), g = a.createGain();
      o.type = type; o.frequency.setValueAtTime(f0, t0); o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g).connect(a.destination); o.start(t0); o.stop(t0 + dur + 0.02);
    }
    return {
      putt(speed) {                                     // a low blubbery putt, a bit higher when going fast
        const a = ctx(); if (!a) return;
        pop(260 + speed * 260 + Math.random() * 80, 0.09, 0.22, 4);
        tone('square', 70 + speed * 40 + Math.random() * 15, 45, a.currentTime, 0.07, 0.035);
      },
      backfire() {                                      // BANG, then a little cough
        const a = ctx(); if (!a) return;
        pop(1600, 0.25, 0.5, 0.7);
        tone('sawtooth', 120, 40, a.currentTime, 0.18, 0.08);
        setTimeout(() => pop(500, 0.12, 0.25, 2), 140);
      },
      honk() {                                          // bip bip
        const a = ctx(); if (!a) return;
        const t = a.currentTime, hi = 520 + Math.random() * 60;
        for (const at of [0, 0.2]) { tone('square', hi, hi, t + at, 0.13, 0.05); tone('square', hi * 1.26, hi * 1.26, t + at, 0.13, 0.035); }
      },
    };
  })();

  function vPos(e) { return [e.clientX, e.clientY]; }
  function vBegin() {
    const pts = [...vPointers.values()];
    if (pts.length === 1) vGesture = { last: pts[0].slice() };
    else if (pts.length >= 2) {
      const [a, b] = pts;
      vGesture = { dist: Math.hypot(b[0] - a[0], b[1] - a[1]), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], t0: { ...vt } };
    } else vGesture = null;
  }
  viewer.addEventListener('pointerdown', e => {
    if (e.target.closest('.viewer-bar, .viewer-nav, .viewer-split')) return;
    viewer.setPointerCapture(e.pointerId);
    vPointers.set(e.pointerId, vPos(e));
    vFlick = vPointers.size === 1 && e.pointerType === 'touch'
      ? { x: e.clientX, y: e.clientY, t: performance.now(), vt0: { x: vt.x, y: vt.y, s: vt.s } } : null;
    if (vPointers.size === 3 && e.pointerType === 'touch' && !swipe3.viewer) {
      if (vGesture?.t0) { const t = vGesture.t0; vt.s = t.s; vt.x = t.x; vt.y = t.y; }   // undo the brief pinch
      applyViewer();
      const c = centroid([...vPointers.values()]);
      swipe3.viewer = { start: c, last: c };
    }
    viewer.classList.add('dragging');
    vBegin();
    if (vPointers.size === 1) {
      const now = performance.now();
      if (now - vLastTap < 300) {               // double tap / click: zoom in, or back to fit
        const [x, y] = vPos(e);
        if (vt.s > fitScale() * 1.5) fitViewer(); else zoomViewer(2.5, x, y);
        vLastTap = 0;
      } else vLastTap = now;
    }
  });
  viewer.addEventListener('pointermove', e => {
    if (!vPointers.has(e.pointerId)) return;
    if (swipe3.viewer) {
      vPointers.set(e.pointerId, vPos(e));
      if (vPointers.size >= 3) swipe3.viewer.last = centroid([...vPointers.values()]);
      return;
    }
    if (!vGesture) return;
    vPointers.set(e.pointerId, vPos(e));
    const pts = [...vPointers.values()];
    if (pts.length === 1) {
      const [x, y] = pts[0];
      if (x !== vGesture.last[0] || y !== vGesture.last[1]) stopDrive();
      vt.x += x - vGesture.last[0]; vt.y += y - vGesture.last[1];
      vGesture.last = [x, y];
      applyViewer();
    } else {
      const [a, b] = pts, g = vGesture;
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const s = Math.min(8, Math.max(fitScale() * 0.5, g.t0.s * Math.hypot(b[0] - a[0], b[1] - a[1]) / g.dist));
      stopDrive();
      vt.s = s;
      vt.x = mid[0] - (g.mid[0] - g.t0.x) * (s / g.t0.s);
      vt.y = mid[1] - (g.mid[1] - g.t0.y) * (s / g.t0.s);
      applyViewer();
    }
  });
  const vEnd = e => {
    const flick = vFlick && vPointers.size === 1 && e.type === 'pointerup' && vPointers.has(e.pointerId)
      ? flickStep(vFlick, e.clientX, e.clientY, performance.now()) : 0;
    vFlick = null;
    vPointers.delete(e.pointerId);
    if (flick) { vLastTap = 0; vGesture = null; viewer.classList.remove('dragging'); viewerStep(flick); return; }
    if (swipe3.viewer && !vPointers.size) {
      const sw = swipe3.viewer; swipe3.viewer = null;
      if (e.type === 'pointerup') swipe3Done(sw, viewerStep);
    }
    vBegin();
    if (!vPointers.size) viewer.classList.remove('dragging');
  };
  viewer.addEventListener('pointerup', vEnd);
  viewer.addEventListener('pointercancel', vEnd);
  function viewerStep(dir) {                    // next / previous sheet in full screen; the map and card follow behind
    if (selected !== viewerSheet) select(viewerSheet);
    stepSelection(dir);
    openViewer(selected);
  }
  viewer.addEventListener('wheel', e => {
    e.preventDefault();
    let dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    const dx = e.deltaMode === 1 ? e.deltaX * 16 : e.deltaX;
    if (!e.ctrlKey && !e.shiftKey && horizontalWheelStep(dx, dy, viewerStep)) return;
    dy = Math.max(-300, Math.min(300, dy));
    zoomViewer(Math.exp(-dy * (e.ctrlKey ? 0.012 : 0.0025)), e.clientX, e.clientY);
  }, { passive: false });

  $('cardFull').onclick = () => selected && openViewer(selected);

  // ---------- „Вози“: the 3D taxi game (game/src, TypeScript + PlayCanvas), loaded only on the first tap ----------
  let driveLoading = false;
  async function startDriveGame(s) {
    if (!s || driveLoading || document.body.classList.contains('drive-on')) return;
    const btn = $('cardDrive');
    driveLoading = true; btn.classList.add('loading'); btn.disabled = true;
    const label = btn.textContent; btn.textContent = 'Палиме мотор…';
    try {
      const game = await import('./game/dist/main.js');
      await game.start({ sheet: s, T: window.LudoTaxi, onExit: () => { requestRender(); $('cardDrive').focus(); } });
    } catch (err) {
      console.error(err);
      toast('Играта не може да се вчита на овој уред 🙁');
    } finally {
      driveLoading = false; btn.classList.remove('loading'); btn.disabled = false; btn.textContent = label;
    }
  }
  $('cardDrive').onclick = () => startDriveGame(selected);
  $('viewerClose').onclick = closeViewer;
  $('viewerFit').onclick = fitViewer;
  $('viewerCompare').onclick = () => setCompare(!compare);
  $('viewerNext').onclick = () => viewerSheet && viewerStep(1);
  $('viewerDownload').addEventListener('click', e => { if (viewerSheet) downloadOriginal(e, viewerSheet); });
  window.addEventListener('resize', () => { if (viewerSheet) { if (compare) sizeNow(); fitViewer(); } });

  // ---------- Links to a sheet: #<name in Latin letters> in the address, e.g. #shuto-orizari ----------
  // Older links with the Cyrillic name (#шуто-оризари) and plain numbers (#23) still open the sheet.
  const LATIN = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', ѓ: 'gj', е: 'e', ж: 'zh', з: 'z', ѕ: 'dz', и: 'i', ј: 'j',
    к: 'k', л: 'l', љ: 'lj', м: 'm', н: 'n', њ: 'nj', о: 'o', п: 'p', р: 'r', с: 's', т: 't', ќ: 'kj', у: 'u',
    ф: 'f', х: 'h', ц: 'c', ч: 'ch', џ: 'dzh', ш: 'sh' };
  const cyrSlug = s => s.name.toLowerCase().normalize('NFC').replace(/,/g, '').trim().replace(/\s+/g, '-');
  const slug = s => [...cyrSlug(s)].map(ch => LATIN[ch] ?? ch).join('');
  const linkFor = s => location.origin + location.pathname + '#' + slug(s);   // never includes ?edit
  function sheetFromHash() {
    let h = location.hash.slice(1);
    try { h = decodeURIComponent(h); } catch { /* malformed escape: use as typed */ }
    h = h.toLowerCase().normalize('NFC');
    if (!h) return null;
    return sheets.find(s => slug(s) === h) || sheets.find(s => cyrSlug(s) === h)
      || sheets.find(s => /^\d+$/.test(h) && +s.id === +h) || null;
  }
  function syncHash() {
    const want = selected ? '#' + slug(selected) : '';
    if (location.hash !== want) history.replaceState(null, '', location.pathname + location.search + want);
  }
  function openFromHash() {
    const s = sheetFromHash();
    if (!s || s === selected) return;
    select(s);
    viewBeforeFocus = fitAll();          // "Back" goes to the whole city
    syncFocusBtn();
    focusSheet(s);
  }
  window.addEventListener('hashchange', openFromHash);

  let toastTimer = 0;
  function toast(text) {
    const t = $('toast'); t.textContent = text; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 1800);
  }
  $('cardShare').onclick = async () => {
    if (!selected) return;
    track('share_sheet', { sheet: selected.name });
    const url = linkFor(selected), title = `${selected.name} · Лудо Такси`;
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title, url }); } catch { /* cancelled */ }
      return;
    }
    try { await navigator.clipboard.writeText(url); toast('Линкот е копиран'); }
    catch { prompt('Копирај го линкот:', url); }
  };

  // ---------- About dialog: opened from the logo badge ----------
  const about = $('aboutDialog');
  function openAbout(withHelp = false) {
    if (!about.open) { about.showModal(); track('open_about', { controls: withHelp === true }); }
    if (withHelp === true) {                             // "?" key: open Контроли and scroll to it
      const help = about.querySelector('.help');
      help.open = true;
      help.scrollIntoView({ block: 'start' });
      help.querySelector('summary').focus({ preventScroll: true });
    }
  }
  $('titleBadge').addEventListener('click', openAbout);
  $('titleBadge').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openAbout(); } });
  $('aboutClose').onclick = () => about.close();
  about.addEventListener('click', e => {                 // click on the dimmed backdrop (outside the box) closes
    if (e.target !== about) return;                      // a click on the content (or a key-activated one, at 0,0) never closes
    const r = about.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) about.close();
  });

  // ---------- Start ----------
  window.addEventListener('resize', resize);
  // ---------- Small API for fun.js ----------
  function spin(ms = 1400) {                           // one full turn of the map, ending where it started
    anim = { from: { ...view }, to: { ...view, rot: view.rot + 2 * Math.PI }, t0: performance.now(), ms };
    requestRender();
  }
  window.LudoTaxi = {
    view, sheets, fun, prefs,
    get selected() { return selected; }, get editMode() { return editMode; }, get viewerOpen() { return !!viewerSheet; },
    select, focusSheet, animateTo, spin, fitAll, toast, requestRender, closePanels,
    worldToScreen, screenToWorld, sheetGeom, metersPerUnit, yToLat, xToLon, $,
    showOnMap(s) { select(s); $('cardFocus').click(); },
    get night() { return nightOn; }, sunTimes,
    get anim() { return anim; }, track, sfx,
  };

  resize();
  Object.assign(view, fitAll());
  requestRender();
  openFromHash();
})();
