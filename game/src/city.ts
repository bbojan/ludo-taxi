// The whole city on a desk: all 26 sheets laid out at their real positions, sizes and rotations (layout.js, the
// same placement as the main map), overlapping in the same order
// to begin with; while you drive, the sheet that shows the roads around the taxi best comes to the top. 1 world unit = 10 m on the ground.
// Every sheet shows its small preview; the nearest few swap in their full scans, and give them back when far.
import * as pc from 'playcanvas';
import { texture, deskArt, sheetShadowArt, rippleArt, PAL } from './art';
import { groundQuad, roundedBox } from './shapes';
import { toonMaterial } from './toon';
import { SurfaceMap, PAPER, ROAD, WATER, type Surface } from './surface';
import type { LudoTaxi, Sheet } from './types';

export const METRES_PER_UNIT = 10;
const FULL_SCANS = 4;                      // full-resolution scans kept on the GPU at once

export interface CitySheet {
  s: Sheet;
  cx: number; cz: number; w: number; h: number; r: number; cos: number; sin: number; y: number;
  surf: SurfaceMap;
  mat: pc.StandardMaterial;
  small: pc.Texture;
  full: pc.Texture | null;
  loading: boolean;
  rank: number;                            // stacking order, higher is on top; changes as you drive (see restack)
  layers: { e: pc.Entity; dy: number }[];  // the parts that move with the sheet's height
  yaw: number;
}

export interface City {
  sheets: CitySheet[];
  bounds: { x0: number; x1: number; z0: number; z1: number };
  at(x: number, z: number): CitySheet | null;
  surface(x: number, z: number): Surface;
  toWorld(cs: CitySheet, u: number, v: number): pc.Vec3;
  toUV(cs: CitySheet, x: number, z: number): [number, number];
  skid(x: number, z: number, h: number, strength: number): void;
  /** The sheet that shows the roads around here best goes on top. `want` (the fare's sheet, when near) has priority. */
  restack(dt: number, x: number, z: number, h: number, want: CitySheet | null): void;
  update(dt: number, tx: number, tz: number): void;
  setDark(d: number): void;
  destroy(): void;
}

export async function buildCity(device: pc.GraphicsDevice, parent: pc.Entity, T: LudoTaxi, origin: Sheet): Promise<City> {
  const textures: pc.Texture[] = [], materials: pc.Material[] = [];
  const keepT = <X extends pc.Texture>(t: X) => (textures.push(t), t);
  const keepM = <X extends pc.Material>(m: X) => (materials.push(m), m);
  const root = new pc.Entity('city');
  parent.addChild(root);

  // every preview must be decoded before we can read its colours
  await Promise.all(T.sheets.map(s => s.small.complete && s.small.naturalWidth ? null : s.small.decode().catch(() => null)));

  // placement: the main map's world (Web Mercator pixels at zoom 16) → metres → world units, origin at the chosen sheet
  const g0 = T.sheetGeom(origin);
  const k = T.metersPerUnit(origin.lat) / METRES_PER_UNIT;          // world units per map unit
  const order = [...T.sheets].sort((a, b) => a.z - b.z);
  const plain = (m: pc.StandardMaterial) => { m.useMetalness = true; m.metalness = 0; m.gloss = 0.18; m.specularityFactor = 0.15; return m; };

  const rippleTex = keepT(texture(device, rippleArt(), { repeat: true, srgb: false }));
  const waterMats: pc.StandardMaterial[] = [];
  const unitQuad = groundQuad(device, 1, 1), slabMesh = roundedBox(device, 0.5, 0.5, 0.5, 0.004, 2);
  const slabMat = keepM(toonMaterial(PAL.paper, { gloss: 0.15 }));
  const shadowMats = new Map<number, pc.StandardMaterial>();

  const heightOf = (rank: number) => 0.02 + rank * 0.035;
  const sheets: CitySheet[] = order.map((s, rank) => {
    const g = T.sheetGeom(s);
    const aspect = s.small.naturalHeight / s.small.naturalWidth || s.aspect;
    const w = g.w * k, h = w * aspect;
    const cx = (g.x - g0.x) * k, cz = (g.y - g0.y) * k;
    const y = heightOf(rank);                                    // stacked like on the main map
    const e = new pc.Entity(`sheet-${s.id}`);
    e.setLocalPosition(cx, 0, cz);
    e.setLocalEulerAngles(0, -g.r * 180 / Math.PI, 0);
    root.addChild(e);
    const surf = new SurfaceMap(s.small, aspect);
    const layers: CitySheet['layers'] = [];

    const small = keepT(texture(device, s.small, { name: `scan-${s.id}-s` }));
    const mat = keepM(plain(new pc.StandardMaterial()));
    mat.diffuseMap = small; mat.update();
    const ground = new pc.Entity('scan');
    ground.addComponent('render', { meshInstances: [new pc.MeshInstance(unitQuad, mat)], castShadows: false, receiveShadows: true });
    ground.setLocalPosition(0, y, 0); ground.setLocalScale(w, 1, h);
    e.addChild(ground); layers.push({ e: ground, dy: 0 });

    // the paper's thickness and its soft shadow on the desk
    const slab = new pc.Entity('slab');
    slab.addComponent('render', { meshInstances: [new pc.MeshInstance(slabMesh, slabMat)], castShadows: false, receiveShadows: true });
    slab.setLocalPosition(0, y - 0.2, 0); slab.setLocalScale(w, 0.36, h);    // top just under the scan
    e.addChild(slab); layers.push({ e: slab, dy: -0.2 });
    const ak = Math.round(aspect * 10);
    if (!shadowMats.has(ak)) {
      const st = keepT(texture(device, sheetShadowArt(ak / 10), { mipmaps: false }));
      const sm = keepM(new pc.StandardMaterial());
      sm.useLighting = false; sm.diffuse = new pc.Color(0, 0, 0); sm.opacityMap = st; sm.opacityMapChannel = 'a';
      sm.blendType = pc.BLEND_NORMAL; sm.depthWrite = false; sm.update();
      shadowMats.set(ak, sm);
    }
    const sh = new pc.Entity('shadow');
    sh.addComponent('render', { meshInstances: [new pc.MeshInstance(unitQuad, shadowMats.get(ak)!)], castShadows: false });
    sh.setLocalPosition(w * 0.012, -0.5 + rank * 0.001, h * 0.02); sh.setLocalScale(w * 1.12, 1, h * 1.12);
    e.addChild(sh);

    // rivers: hand-drawn squiggles scroll slowly over the blue parts
    if (surf.counts[WATER] > 20) {
      const wm = keepM(new pc.StandardMaterial());
      wm.useLighting = false; wm.diffuse = new pc.Color(0, 0, 0);
      wm.emissive = new pc.Color(0.85, 0.95, 1); wm.emissiveMap = rippleTex; wm.emissiveMapTiling = new pc.Vec2(w / 16, h / 16);
      wm.opacityMap = keepT(texture(device, surf.mask(WATER), { srgb: false })); wm.opacityMapChannel = 'a';
      wm.blendType = pc.BLEND_ADDITIVEALPHA; wm.depthWrite = false; wm.emissiveIntensity = 0.45; wm.update();
      waterMats.push(wm);
      const water = new pc.Entity('water');
      water.addComponent('render', { meshInstances: [new pc.MeshInstance(unitQuad, wm)], castShadows: false });
      water.setLocalPosition(0, y + 0.012, 0); water.setLocalScale(w, 1, h);
      e.addChild(water); layers.push({ e: water, dy: 0.012 });
    }
    return { s, cx, cz, w, h, r: g.r, cos: Math.cos(g.r), sin: Math.sin(g.r), y, surf, mat, small, full: null, loading: false, rank, layers, yaw: -g.r * 180 / Math.PI };
  });
  const topFirst = [...sheets].reverse();

  // bounds of the whole layout (rotated corners), plus a margin of desk
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const c of sheets) for (const [a, b] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) {
    const lx = a * c.w, lz = b * c.h;
    const x = c.cx + lx * c.cos - lz * c.sin, z = c.cz + lx * c.sin + lz * c.cos;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
  }
  const margin = 60;
  const bounds = { x0: x0 - margin, x1: x1 + margin, z0: z0 - margin, z1: z1 + margin };

  // the desk: kraft paper under everything
  const deskTex = keepT(texture(device, deskArt(false), { repeat: true }));
  const deskMat = keepM(plain(new pc.StandardMaterial()));
  deskMat.diffuseMap = deskTex; deskMat.gloss = 0.1; deskMat.update();
  const span = Math.max(bounds.x1 - bounds.x0, bounds.z1 - bounds.z0) + 1600;
  const desk = new pc.Entity('desk');
  desk.addComponent('render', { meshInstances: [new pc.MeshInstance(groundQuad(device, span, span, span / 14), deskMat)], castShadows: false, receiveShadows: true });
  desk.setLocalPosition((bounds.x0 + bounds.x1) / 2, -0.6, (bounds.z0 + bounds.z1) / 2);
  root.addChild(desk);

  // skid marks: a canvas that follows the taxi around (re-centred when it gets far), drawn into and slowly erased
  const SK = 1024, SPAN = 240, skidCanvas = document.createElement('canvas');
  skidCanvas.width = skidCanvas.height = SK;
  const sx = skidCanvas.getContext('2d')!;
  sx.lineCap = 'round';
  const skidTex = keepT(texture(device, skidCanvas, { mipmaps: false, srgb: false }));
  const skidMat = keepM(new pc.StandardMaterial());
  skidMat.useLighting = false; skidMat.diffuse = new pc.Color(0, 0, 0); skidMat.emissive = new pc.Color(0.16, 0.14, 0.12);
  skidMat.opacityMap = skidTex; skidMat.opacityMapChannel = 'a'; skidMat.blendType = pc.BLEND_NORMAL; skidMat.depthWrite = false; skidMat.update();
  const skidE = new pc.Entity('skids');
  skidE.addComponent('render', { meshInstances: [new pc.MeshInstance(groundQuad(device, SPAN, SPAN), skidMat)], castShadows: false });
  root.addChild(skidE);
  const skidTop = sheets.length * 0.035 + 0.06;
  let skidCx = 0, skidCz = 0, skidDirty = false, skidUpload = 0, healT = 0, skidAny = false;
  const recentre = (x: number, z: number) => {
    const dx = (x - skidCx) * SK / SPAN, dz = (z - skidCz) * SK / SPAN;
    const copy = document.createElement('canvas'); copy.width = copy.height = SK;
    copy.getContext('2d')!.drawImage(skidCanvas, 0, 0);
    sx.clearRect(0, 0, SK, SK); sx.drawImage(copy, -dx, -dz);
    skidCx = x; skidCz = z; skidDirty = true;
    skidE.setLocalPosition(skidCx, skidTop, skidCz);
  };
  skidE.setLocalPosition(0, skidTop, 0);

  const at = (x: number, z: number): CitySheet | null => {
    for (const c of topFirst) {
      const dx = x - c.cx, dz = z - c.cz;
      const lx = dx * c.cos + dz * c.sin, lz = -dx * c.sin + dz * c.cos;
      if (Math.abs(lx) <= c.w / 2 && Math.abs(lz) <= c.h / 2) return c;
    }
    return null;
  };
  const toUV = (c: CitySheet, x: number, z: number): [number, number] => {
    const dx = x - c.cx, dz = z - c.cz;
    return [(dx * c.cos + dz * c.sin) / c.w + 0.5, (-dx * c.sin + dz * c.cos) / c.h + 0.5];
  };
  const toWorld = (c: CitySheet, u: number, v: number) => {
    const lx = (u - 0.5) * c.w, lz = (v - 0.5) * c.h;
    return new pc.Vec3(c.cx + lx * c.cos - lz * c.sin, 0, c.cz + lx * c.sin + lz * c.cos);
  };

  // ---------- live stacking ----------
  // The raised sheet first fades in as an overlay on top (so nothing pops), then the real one takes its place.
  const FADE = 0.4, MARGIN = 0.14, DWELL = 1.2;
  const fadeMat = keepM(plain(new pc.StandardMaterial()));
  fadeMat.blendType = pc.BLEND_NORMAL; fadeMat.depthWrite = false; fadeMat.opacity = 0; fadeMat.update();
  const fadeE = new pc.Entity('raise');
  fadeE.addComponent('render', { meshInstances: [new pc.MeshInstance(unitQuad, fadeMat)], castShadows: false, receiveShadows: true });
  fadeE.enabled = false; root.addChild(fadeE);
  let fading: CitySheet | null = null, fadeT = 0, sinceRaise = DWELL, judgeT = 0;
  const settle = () => {
    for (const c of sheets) for (const l of c.layers) { const p = l.e.getLocalPosition(); l.e.setLocalPosition(p.x, c.y + l.dy, p.z); }
    fadeE.enabled = false; fading = null;
  };
  function raise(c: CitySheet) {
    if (fading) settle();
    topFirst.splice(topFirst.indexOf(c), 1); topFirst.unshift(c);
    topFirst.forEach((s, i) => { s.rank = topFirst.length - 1 - i; s.y = heightOf(s.rank); });    // everything asking at() sees the new order at once
    fading = c; fadeT = 0; sinceRaise = 0;
    fadeMat.diffuseMap = c.full ?? c.small; fadeMat.opacity = 0; fadeMat.update();
    fadeE.setLocalPosition(c.cx, c.y + 0.02, c.cz); fadeE.setLocalEulerAngles(0, c.yaw, 0); fadeE.setLocalScale(c.w, 1, c.h);
    fadeE.enabled = true;
  }
  /** How well a sheet shows this place: how far from its edges we are (0 edge .. 1 centre), and how much drawn road lies around and ahead. */
  function clarity(c: CitySheet, x: number, z: number, h: number): number {
    const [u, v] = toUV(c, x, z);
    const inside = 1 - 2 * Math.max(Math.abs(u - 0.5), Math.abs(v - 0.5));
    if (inside <= 0) return -1;
    let road = 0, n = 0;
    for (const d of [0, 5, 10, 16, 24]) for (const a of d ? [-0.7, -0.35, 0, 0.35, 0.7, Math.PI] : [0]) {
      const [uu, vv] = toUV(c, x + Math.sin(h + a) * d, z - Math.cos(h + a) * d);
      n++; if (uu > 0 && uu < 1 && vv > 0 && vv < 1 && c.surf.at(uu, vv) === ROAD) road++;
    }
    return inside + 0.9 * road / n;
  }

  // full scans for the nearest sheets
  let scanT = 0;
  function manageScans(tx: number, tz: number) {
    const near = [...sheets].sort((a, b) => Math.hypot(a.cx - tx, a.cz - tz) - Math.hypot(b.cx - tx, b.cz - tz)).slice(0, FULL_SCANS);
    for (const c of sheets) {
      const want = near.includes(c) && Math.hypot(c.cx - tx, c.cz - tz) < Math.max(c.w, c.h) * 0.8 + 120;
      if (want && !c.full && !c.loading) {
        c.loading = true;
        const img = new Image();
        img.onload = () => {
          c.loading = false;
          if (destroyed) return;
          c.full = texture(device, img, { name: `scan-${c.s.id}` });
          c.mat.diffuseMap = c.full; c.mat.update();
        };
        img.onerror = () => { c.loading = false; };
        img.src = `sheets/${c.s.id}.jpg`;
      } else if (!want && c.full) {
        c.mat.diffuseMap = c.small; c.mat.update();
        c.full.destroy(); c.full = null;
      }
    }
  }
  let destroyed = false, t = 0;

  return {
    sheets, bounds, at, toUV, toWorld,
    surface(x, z) { const c = at(x, z); return c ? c.surf.at(...toUV(c, x, z)) : PAPER; },
    skid(x, z, h, strength) {
      if (Math.hypot(x - skidCx, z - skidCz) > SPAN * 0.3) recentre(x, z);
      const px = (x - skidCx) / SPAN * SK + SK / 2, py = (z - skidCz) / SPAN * SK + SK / 2;
      const kk = SK / SPAN, c = Math.cos(h), s = Math.sin(h);
      sx.strokeStyle = `rgba(0,0,0,${0.5 * strength})`; sx.lineWidth = 0.42 * kk;
      for (const side of [-0.95, 0.95]) {
        const ox = px + c * side * kk, oy = py + s * side * kk;
        sx.beginPath(); sx.moveTo(ox, oy);
        sx.lineTo(ox - s * 0.7 * kk + (Math.random() - 0.5) * 2, oy + c * 0.7 * kk + (Math.random() - 0.5) * 2);
        sx.stroke();
      }
      skidDirty = skidAny = true;
    },
    restack(dt, x, z, h, want) {
      if (fading) {
        fadeT += dt;
        if (fadeT >= FADE) settle(); else { fadeMat.opacity = fadeT / FADE; fadeMat.update(); }
      }
      sinceRaise += dt; judgeT -= dt;
      if (judgeT > 0 || sinceRaise < DWELL) return;
      judgeT = 0.15;
      const cur = at(x, z);
      if (!cur) return;
      const score = (c: CitySheet) => { const k = clarity(c, x, z, h); return k < 0 ? k : k + (c === want ? 2 : 0); };
      let best = cur, bestS = score(cur) + MARGIN;                     // the challenger must be clearly better, or they would flicker
      for (const c of sheets) if (c !== cur) { const k = score(c); if (k > bestS) { best = c; bestS = k; } }
      // also when the sheet we are on is the best one but a neighbour still covers part of it: lift it clear of all of them
      if (best !== topFirst[0]) raise(best);
    },
    update(dt, tx, tz) {
      t += dt;
      const off = new pc.Vec2(t * 0.012, t * 0.02);
      for (const m of waterMats) { m.emissiveMapOffset = off; m.update(); }
      scanT -= dt;
      if (scanT <= 0) { scanT = 0.5; manageScans(tx, tz); }
      healT += dt;
      if (skidAny && healT > 0.12) {
        healT = 0;
        sx.globalCompositeOperation = 'destination-out';
        sx.fillStyle = 'rgba(0,0,0,.06)'; sx.fillRect(0, 0, SK, SK);
        sx.globalCompositeOperation = 'source-over';
        skidDirty = true;
      }
      skidUpload += dt;
      if (skidDirty && skidUpload > 1 / 20) { skidTex.upload(); skidDirty = false; skidUpload = 0; }
    },
    setDark(d) {
      deskMat.diffuse = new pc.Color(1 - 0.5 * d, 1 - 0.52 * d, 1 - 0.4 * d); deskMat.update();
      for (const m of waterMats) { m.emissive = new pc.Color(0.85 - 0.35 * d, 0.95 - 0.3 * d, 1); m.update(); }
    },
    destroy() {
      destroyed = true;
      root.destroy();
      for (const c of sheets) c.full?.destroy();
      textures.forEach(x => x.destroy());
      materials.forEach(m => m.destroy());
    },
  };
}
