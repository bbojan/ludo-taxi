// A hidden golden „МБ“ (the driver's signature) on every sheet. It lies low until the taxi is near; which ones
// you have found is remembered in this browser.
import * as pc from 'playcanvas';
import { texture, coinArt, seeded } from './art';
import { centredQuad } from './shapes';
import { ROAD, WATER } from './surface';
import type { City, CitySheet } from './city';

const KEY = 'ludo-drive-mb', SHOW = 45, HINT = 90;

interface Coin { e: pc.Entity; cs: CitySheet; x: number; z: number; pop: number; got: boolean }

export interface Collect {
  readonly found: number;
  readonly total: number;
  readonly spots: { name: string; x: number; z: number; got: boolean }[];
  update(dt: number, tx: number, tz: number, camYaw: number, t: number): void;
  setDark(d: number): void;
  destroy(): void;
}

export function buildCollect(device: pc.GraphicsDevice, parent: pc.Entity, city: City,
  events: { found(name: string, n: number, total: number, at: pc.Vec3): void; glint(at: pc.Vec3): void }): Collect {
  const root = new pc.Entity('collect'); parent.addChild(root);
  let saved: string[] = [];
  try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); if (Array.isArray(v)) saved = v.map(String); } catch { /* none yet */ }
  const have = new Set(saved);
  const tex = texture(device, coinArt());
  const mat = new pc.StandardMaterial();
  mat.useLighting = false; mat.diffuse = new pc.Color(0, 0, 0); mat.emissiveMap = tex; mat.emissive = new pc.Color(1, 1, 1);
  mat.opacityMap = tex; mat.opacityMapChannel = 'a'; mat.alphaTest = 0.5; mat.cull = pc.CULLFACE_NONE; mat.update();
  const mesh = centredQuad(device, 3, 3);

  const coins: Coin[] = city.sheets.map(cs => {
    // the same spot every time: off the road, out of the river, where this sheet is the one on top
    const rnd = seeded(+cs.s.id * 97 + 11);
    let p = city.toWorld(cs, 0.5, 0.5);
    for (let i = 0; i < 400; i++) {
      const u = 0.08 + rnd() * 0.84, v = 0.08 + rnd() * 0.84, q = city.toWorld(cs, u, v), k = cs.surf.at(u, v);
      if (city.at(q.x, q.z) === cs && k !== ROAD && k !== WATER) { p = q; break; }
    }
    const e = new pc.Entity('mb');
    e.addComponent('render', { meshInstances: [new pc.MeshInstance(mesh, mat)], castShadows: true, receiveShadows: false });
    e.enabled = false; root.addChild(e);
    return { e, cs, x: p.x, z: p.z, pop: 0, got: have.has(cs.s.id) };
  });
  const top = (c: Coin) => city.at(c.x, c.z)?.y ?? c.cs.y;      // whichever sheet is on top there now
  const count = () => coins.filter(c => c.got).length;
  let found = count(), glintT = 0;

  return {
    get found() { return found; },
    total: coins.length,
    get spots() { return coins.map(c => ({ name: c.cs.s.name, x: c.x, z: c.z, got: c.got })); },
    update(dt, tx, tz, camYaw, t) {
      glintT -= dt;
      for (const c of coins) {
        const d = Math.hypot(c.x - tx, c.z - tz);
        if (!c.got && d < 3.6) {
          c.got = true; have.add(c.cs.s.id); found = count();
          try { localStorage.setItem(KEY, JSON.stringify([...have])); } catch { /* private mode */ }
          events.found(c.cs.s.name, found, coins.length, new pc.Vec3(c.x, top(c) + 2.4, c.z));
        }
        const show = !c.got && d < SHOW;
        if (!c.got && !show && d < HINT && glintT <= 0) { glintT = 1.1; events.glint(new pc.Vec3(c.x, top(c) + 1, c.z)); }   // a faint glint from afar
        c.pop = Math.max(0, Math.min(1, c.pop + (show ? dt * 2.5 : -dt * 5)));
        c.e.enabled = c.pop > 0;
        if (!c.e.enabled) continue;
        const s = Math.sin(c.pop * Math.PI * 0.5) * (1 + 0.25 * Math.sin(c.pop * Math.PI));
        c.e.setLocalScale(s, s, s);
        c.e.setLocalPosition(c.x, top(c) + 2.3 + Math.sin(t * 2.4) * 0.35, c.z);
        c.e.setLocalEulerAngles(0, -camYaw * 180 / Math.PI + Math.sin(t * 2) * 55, 0);       // swings, so „МБ“ always reads the right way round
      }
    },
    setDark(d) { mat.emissiveIntensity = 1 - 0.15 * d; mat.update(); },
    destroy() { root.destroy(); tex.destroy(); mat.destroy(); },
  };
}
