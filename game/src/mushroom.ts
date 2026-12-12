// Toadstools on the road: drive into one and the taxi grows to double size for a while (game.ts does the growing).
// Two stand somewhere around the taxi; an eaten one takes a moment to grow back elsewhere.
import * as pc from 'playcanvas';
import { addPart, hex, toonMaterial } from './toon';
import { cylinder, sphere } from './shapes';
import { ROAD } from './surface';
import type { City } from './city';

const COUNT = 2, NEAR = 45, FAR = 130, GONE = 200, REGROW = 14;

interface Shroom { e: pc.Entity; x: number; z: number; pop: number; wait: number; placed: boolean }

export interface Mushrooms {
  readonly spots: [number, number][];
  /** Returns true when the taxi ate one just now; `reach` grows with the taxi. */
  update(dt: number, tx: number, tz: number, reach: number, t: number): boolean;
  destroy(): void;
}

export function buildMushrooms(device: pc.GraphicsDevice, parent: pc.Entity, city: City): Mushrooms {
  const root = new pc.Entity('mushrooms'); parent.addChild(root);
  const glow = (c: string, k: number) => toonMaterial(c, { gloss: 0.5, emissive: hex(c), emissiveIntensity: k });     // still easy to spot at night
  const red = glow('#e0443a', 0.3), white = glow('#fffdf6', 0.25), cream = glow('#f4e3c1', 0.2), ink = toonMaterial('#1d1b18');
  const cap = sphere(device, 1.35, 20), capHull = sphere(device, 1.45, 20), dot = sphere(device, 0.36), eye = sphere(device, 0.12);
  const stem = cylinder(device, 0.7, 1.3, 16), stemHull = cylinder(device, 0.79, 1.4, 16);
  const list: Shroom[] = [];
  for (let i = 0; i < COUNT; i++) {
    const e = new pc.Entity('mushroom');
    addPart(e, 'stem', stem, cream, stemHull).setLocalPosition(0, 0.65, 0);
    const top = addPart(e, 'cap', cap, red, capHull); top.setLocalPosition(0, 1.75, 0); top.setLocalScale(1, 0.74, 1);
    addPart(e, 'dot', dot, white, null, false).setLocalPosition(0, 2.58, 0);
    for (let k = 0; k < 5; k++) {
      const a = k / 5 * Math.PI * 2;
      addPart(e, 'dot', dot, white, null, false).setLocalPosition(Math.sin(a) * 1.08, 2.15, Math.cos(a) * 1.08);
    }
    for (const s of [-1, 1]) for (const f of [-1, 1]) addPart(e, 'eye', eye, ink, null, false).setLocalPosition(0.24 * s, 0.65, 0.68 * f);
    e.enabled = false; root.addChild(e);
    list.push({ e, x: 0, z: 0, pop: 0, wait: i * 3, placed: false });
  }
  function roadSpot(tx: number, tz: number): [number, number] | null {
    for (let i = 0; i < 25; i++) {
      const a = Math.random() * Math.PI * 2, d = NEAR + Math.random() * (FAR - NEAR), x = tx + Math.cos(a) * d, z = tz + Math.sin(a) * d;
      if (city.at(x, z) && city.surface(x, z) === ROAD && !list.some(m => m.placed && Math.hypot(m.x - x, m.z - z) < 50)) return [x, z];
    }
    return null;
  }
  return {
    get spots() { return list.filter(m => m.placed).map(m => [m.x, m.z] as [number, number]); },
    update(dt, tx, tz, reach, t) {
      let eaten = false;
      for (const m of list) {
        if (!m.placed) {
          m.wait -= dt;
          if (m.wait > 0) continue;
          const p = roadSpot(tx, tz);
          if (!p) { m.wait = 0.5; continue; }
          [m.x, m.z] = p; m.placed = m.e.enabled = true; m.pop = 0;
        }
        const d = Math.hypot(m.x - tx, m.z - tz);
        if (d < reach || d > GONE) {
          if (d < reach) { eaten = true; m.wait = REGROW; } else m.wait = 0;
          m.placed = m.e.enabled = false;
          continue;
        }
        m.pop = Math.min(1, m.pop + dt * 2);
        const s = Math.max(0.01, Math.sin(m.pop * Math.PI * 0.5) * (1 + 0.25 * Math.sin(m.pop * Math.PI))), b = Math.sin(t * 5) * 0.07;
        m.e.setLocalPosition(m.x, city.at(m.x, m.z)?.y ?? -0.6, m.z);
        m.e.setLocalScale(s * (1 - b), s * (1 + b), s * (1 - b));          // a wobbly jelly bounce
        m.e.setLocalEulerAngles(0, t * 40, 0);
      }
      return eaten;
    },
    destroy() { root.destroy(); [red, white, cream, ink].forEach(m => m.destroy()); },
  };
}
