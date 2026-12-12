// Day turns to night and back while you drive (one day ≈ 4 minutes). When it gets dark, street lamps pop up along
// the drawn roads around the taxi, and bend out of its way.
import * as pc from 'playcanvas';
import { addPart, toonMaterial } from './toon';
import { cylinder, sphere, centredQuad, groundQuad } from './shapes';
import { texture, glowArt } from './art';
import { ROAD, WATER } from './surface';
import type { City } from './city';

export const DAY = 240;                                  // seconds for a whole day
const step = (a: number, b: number, x: number) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
/** Darkness 0..1 at a phase of the day (0 = morning, 0.25 = noon, 0.5 = dusk, 0.75 = midnight). */
export const darkness = (p: number) => step(0.42, 0.55, p) * (1 - step(0.9, 1, p));
/** The clock on the dashboard for a phase: 0 → 06:00. */
export const clock = (p: number) => {
  const m = Math.floor(((p * 24 + 6) % 24) * 6) * 10;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

interface Lamp { e: pc.Entity; hinge: pc.Entity; halo: pc.Entity; pool: pc.Entity; x: number; z: number; placed: boolean; pop: number; tilt: number; tiltV: number; ax: number; az: number }

export interface Lamps {
  update(dt: number, tx: number, tz: number, dark: number, camRot: pc.Quat): void;
  readonly lit: number;
  destroy(): void;
}

export function buildLamps(device: pc.GraphicsDevice, parent: pc.Entity, city: City, count: number): Lamps {
  const root = new pc.Entity('lamps'); parent.addChild(root);
  const post = toonMaterial('#4a5a52', { gloss: 0.3 });
  const bulb = toonMaterial('#fff0b8', { emissive: new pc.Color(1, 0.82, 0.45), emissiveIntensity: 2.4 });
  const tex = texture(device, glowArt());
  const glow = (k: number) => {
    const m = new pc.StandardMaterial();
    m.useLighting = false; m.diffuse = new pc.Color(0, 0, 0); m.emissiveMap = tex; m.emissive = new pc.Color(1, 1, 1); m.emissiveIntensity = k;
    m.opacityMap = tex; m.opacityMapChannel = 'a'; m.blendType = pc.BLEND_ADDITIVEALPHA; m.depthWrite = false; m.cull = pc.CULLFACE_NONE; m.update();
    return m;
  };
  const haloMat = glow(0.55), poolMat = glow(0.42);
  const pole = cylinder(device, 0.13, 5, 10), poleHull = cylinder(device, 0.2, 5.1, 10), foot = cylinder(device, 0.32, 0.5, 12), footHull = cylinder(device, 0.4, 0.6, 12);
  const ball = sphere(device, 0.48), ballHull = sphere(device, 0.56), haloMesh = centredQuad(device, 4.4, 4.4), poolMesh = groundQuad(device, 15, 15);

  const lamps: Lamp[] = [];
  for (let i = 0; i < count; i++) {
    const e = new pc.Entity('lamp'), hinge = new pc.Entity('hinge'), halo = new pc.Entity('halo'), pool = new pc.Entity('pool');
    addPart(hinge, 'pole', pole, post, poleHull).setLocalPosition(0, 2.5, 0);
    addPart(hinge, 'foot', foot, post, footHull).setLocalPosition(0, 0.25, 0);
    addPart(hinge, 'bulb', ball, bulb, ballHull, false).setLocalPosition(0, 5.3, 0);
    halo.addComponent('render', { meshInstances: [new pc.MeshInstance(haloMesh, haloMat)], castShadows: false });
    halo.setLocalPosition(0, 5.3, 0); hinge.addChild(halo);
    pool.addComponent('render', { meshInstances: [new pc.MeshInstance(poolMesh, poolMat)], castShadows: false });
    e.addChild(hinge); e.addChild(pool); e.enabled = false; root.addChild(e);
    lamps.push({ e, hinge, halo, pool, x: 0, z: 0, placed: false, pop: 0, tilt: 0, tiltV: 0, ax: 0, az: 1 });
  }
  // the kerb: just off a road, with no other lamp close by
  function kerb(tx: number, tz: number, near: number): [number, number] | null {
    for (let i = 0; i < 30; i++) {
      const a = Math.random() * Math.PI * 2, d = near + Math.random() * (70 - near), x = tx + Math.cos(a) * d, z = tz + Math.sin(a) * d;
      const k = city.surface(x, z);
      if (!city.at(x, z) || k === ROAD || k === WATER || lamps.some(l => l.placed && Math.hypot(l.x - x, l.z - z) < 14)) continue;
      for (let q = 0; q < 8; q++) if (city.surface(x + Math.cos(q * Math.PI / 4) * 2, z + Math.sin(q * Math.PI / 4) * 2) === ROAD) return [x, z];
    }
    return null;
  }
  let lit = 0, findT = 0;
  return {
    get lit() { return lit; },
    update(dt, tx, tz, dark, camRot) {
      const on = dark > 0.35;
      findT -= dt; lit = 0;
      for (const l of lamps) {
        const d = Math.hypot(l.x - tx, l.z - tz), keep = on && d < 80;
        if (!l.placed) {
          if (!on || findT > 0) continue;
          findT = 0.04;
          const p = kerb(tx, tz, 8);
          if (!p) continue;
          l.x = p[0]; l.z = p[1]; l.placed = true; l.pop = 0; l.tilt = l.tiltV = 0;
          const y = city.at(l.x, l.z)?.y ?? -0.6;
          l.pool.setLocalPosition(0, 1 - y, 0);          // just above every sheet's edge, so nothing cuts into the light
          l.e.setLocalPosition(l.x, y, l.z); l.e.enabled = true;
          continue;
        }
        l.pop = Math.max(0, Math.min(1, l.pop + (keep ? dt * 2.2 : -dt * 4)));
        if (!keep && l.pop <= 0) { l.placed = false; l.e.enabled = false; continue; }
        lit++;
        l.e.setLocalPosition(l.x, city.at(l.x, l.z)?.y ?? -0.6, l.z);       // sheets change places as you drive
        const s = Math.max(0.01, Math.sin(l.pop * Math.PI * 0.5) * (1 + 0.2 * Math.sin(l.pop * Math.PI)));
        l.e.setLocalScale(s, s, s);
        if (d < 2.6) { l.ax = (l.z - tz) / (d || 1); l.az = -(l.x - tx) / (d || 1); l.tiltV += (2.6 - d) * 900 * dt; }   // brushed: bends away, swings back
        l.tiltV += (-l.tilt * 70 - l.tiltV * 5) * dt; l.tilt = Math.max(-80, Math.min(80, l.tilt + l.tiltV * dt));
        l.hinge.setLocalEulerAngles(l.ax * l.tilt, 0, l.az * l.tilt);
        l.halo.setRotation(camRot);
      }
    },
    destroy() { root.destroy(); tex.destroy(); [post, bulb, haloMat, poolMat].forEach(m => m.destroy()); },
  };
}
