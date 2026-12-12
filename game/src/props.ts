// Pop-up book: paper cut-outs (trees over the parks, little houses over the hatched blocks) that fold up with a
// spring when the taxi comes near and lie down flat again behind it, so the drawing stays readable.
import * as pc from 'playcanvas';
import { texture, treeArt, houseArt } from './art';
import { standingQuad } from './shapes';
import { PARK, BLOCK } from './surface';
import type { City, CitySheet } from './city';

interface Prop { cs: CitySheet; hinge: pc.Entity; fold: pc.Entity; x: number; z: number; a: number; v: number; seed: number; tree: boolean }

export interface Props {
  update(dt: number, tx: number, tz: number, camYaw: number, t: number): void;
  setDark(d: number): void;
  readonly count: number;
  destroy(): void;
}

const SHOW_R = 38, CELL = 7.5;

export function buildProps(device: pc.GraphicsDevice, parent: pc.Entity, city: City, perSheet: number): Props {
  const root = new pc.Entity('props');
  parent.addChild(root);
  const textures: pc.Texture[] = [], materials: pc.StandardMaterial[] = [];
  const mat = (c: HTMLCanvasElement) => {
    const t = texture(device, c); textures.push(t);
    const m = new pc.StandardMaterial();
    m.useLighting = false; m.diffuse = new pc.Color(0, 0, 0);
    m.emissiveMap = t; m.emissive = new pc.Color(1, 1, 1);
    m.opacityMap = t; m.opacityMapChannel = 'a'; m.alphaTest = 0.5; m.cull = pc.CULLFACE_NONE;
    m.update(); materials.push(m);
    return m;
  };
  const treeMats = [0, 1, 2, 3].map(i => mat(treeArt(i + 1)));
  const houseMats = [0, 1, 2, 3, 5, 6].map(i => mat(houseArt(i)));
  const treeMesh = standingQuad(device, 4.4, 5.5), houseMesh = standingQuad(device, 5.2, 5.2);

  const props: Prop[] = [];
  for (const cs of city.sheets) {
    // candidates on a jittered grid, by what the driver drew there
    const cand: { x: number; z: number; y: number; tree: boolean }[] = [];
    for (let v = CELL / cs.h / 2; v < 1; v += CELL / cs.h) for (let u = CELL / cs.w / 2; u < 1; u += CELL / cs.w) {
      const uu = u + (Math.random() - 0.5) * 0.7 * CELL / cs.w, vv = v + (Math.random() - 0.5) * 0.7 * CELL / cs.h;
      if (uu < 0.03 || uu > 0.97 || vv < 0.03 || vv > 0.97) continue;
      const k = cs.surf.at(uu, vv);
      const tree = k === PARK && Math.random() < 0.5, house = k === BLOCK && Math.random() < 0.28;
      if (!tree && !house) continue;
      const p = city.toWorld(cs, uu, vv);
      cand.push({ x: p.x, z: p.z, y: cs.y, tree });
    }
    for (let i = cand.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [cand[i], cand[j]] = [cand[j], cand[i]]; }
    for (const c of cand.slice(0, perSheet)) {
      const i = props.length;
      const hinge = new pc.Entity('prop'); hinge.setLocalPosition(c.x, c.y + 0.03, c.z);
      const fold = new pc.Entity('fold'); hinge.addChild(fold);
      const q = new pc.Entity('card');
      const m = c.tree ? treeMats[i % treeMats.length] : houseMats[i % houseMats.length];
      q.addComponent('render', { meshInstances: [new pc.MeshInstance(c.tree ? treeMesh : houseMesh, m)], castShadows: true, receiveShadows: false });
      const s = 0.85 + Math.random() * 0.35; q.setLocalScale(s, s, s);
      fold.addChild(q);
      hinge.enabled = false;
      root.addChild(hinge);
      props.push({ cs, hinge, fold, x: c.x, z: c.z, a: -90, v: 0, seed: Math.random() * 10, tree: c.tree });
    }
  }

  return {
    get count() { return props.length; },
    update(dt, tx, tz, camYaw, t) {
      const yaw = -camYaw * 180 / Math.PI;
      for (const p of props) {
        const dx = p.x - tx, dz = p.z - tz;
        if (!p.hinge.enabled && (Math.abs(dx) > SHOW_R || Math.abs(dz) > SHOW_R)) continue;   // far and flat: nothing to do
        const target = dx * dx + dz * dz < SHOW_R * SHOW_R && city.at(p.x, p.z) === p.cs ? 0 : -90;     // covered by another sheet: lie flat
        p.v += ((target - p.a) * 120 - p.v * 14) * dt;           // springy, overshoots a touch
        p.a += p.v * dt;
        if (p.a < -90) { p.a = -90; p.v = 0; }
        p.hinge.enabled = p.a > -89.5;
        if (!p.hinge.enabled) continue;
        p.hinge.setLocalPosition(p.x, p.cs.y + 0.03, p.z);
        p.hinge.setLocalEulerAngles(0, yaw, 0);
        p.fold.setLocalEulerAngles(p.a, 0, p.tree ? Math.sin(t * 1.3 + p.seed) * 2.5 : 0);
      }
    },
    setDark(d) {
      for (const m of materials) { m.emissiveIntensity = 1 - 0.58 * d; m.update(); }
    },
    destroy() {
      root.destroy();
      textures.forEach(t => t.destroy());
      materials.forEach(m => m.destroy());
    },
  };
}
