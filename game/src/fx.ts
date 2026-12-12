// Puffs that look drawn: ink-rimmed circles that pop up, drift and shrink away (no alpha fading needed).
import * as pc from 'playcanvas';
import { texture, puffArt } from './art';
import { centredQuad } from './shapes';

export type PuffKind = 'exhaust' | 'dust' | 'splash' | 'spark' | 'flame';
interface P { e: pc.Entity; mi: pc.MeshInstance; pos: pc.Vec3; vel: pc.Vec3; life: number; max: number; size: number; grav: number; alive: boolean }

export interface Fx {
  puff(kind: PuffKind, at: pc.Vec3, vel: pc.Vec3, size?: number, life?: number): void;
  update(dt: number, camRot: pc.Quat): void;
  setDark(d: number): void;
  destroy(): void;
}

export function buildFx(device: pc.GraphicsDevice, parent: pc.Entity, poolSize: number): Fx {
  const root = new pc.Entity('fx'); parent.addChild(root);
  const textures: pc.Texture[] = [];
  const mats = {} as Record<PuffKind, pc.StandardMaterial>;
  const colours: Record<PuffKind, string> = { exhaust: '#e9e6df', dust: '#d9b98a', splash: '#9fd3f2', spark: '#ffd84a', flame: '#ff7a2e' };
  for (const k of Object.keys(colours) as PuffKind[]) {
    const t = texture(device, puffArt(colours[k])); textures.push(t);
    const m = new pc.StandardMaterial();
    m.useLighting = false; m.diffuse = new pc.Color(0, 0, 0); m.emissiveMap = t; m.emissive = new pc.Color(1, 1, 1);
    m.opacityMap = t; m.opacityMapChannel = 'a'; m.alphaTest = 0.5; m.cull = pc.CULLFACE_NONE; m.update();
    mats[k] = m;
  }
  const mesh = centredQuad(device, 1, 1);
  const pool: P[] = [];
  for (let i = 0; i < poolSize; i++) {
    const e = new pc.Entity('puff');
    const mi = new pc.MeshInstance(mesh, mats.exhaust);
    e.addComponent('render', { meshInstances: [mi], castShadows: false, receiveShadows: false });
    e.enabled = false; root.addChild(e);
    pool.push({ e, mi, pos: new pc.Vec3(), vel: new pc.Vec3(), life: 0, max: 1, size: 1, grav: 0, alive: false });
  }
  let next = 0;
  return {
    puff(kind, at, vel, size = 1, life = 0.7) {
      const p = pool[next]; next = (next + 1) % pool.length;
      p.alive = true; p.e.enabled = true; p.mi.material = mats[kind];
      p.pos.copy(at); p.vel.copy(vel); p.life = 0; p.max = life * (0.8 + Math.random() * 0.4);
      p.size = size * (0.8 + Math.random() * 0.4); p.grav = kind === 'splash' ? -16 : kind === 'exhaust' ? 1.2 : -2;
    },
    update(dt, camRot) {
      for (const p of pool) {
        if (!p.alive) continue;
        p.life += dt;
        if (p.life >= p.max) { p.alive = false; p.e.enabled = false; continue; }
        p.vel.y += p.grav * dt;
        p.pos.add(new pc.Vec3().copy(p.vel).mulScalar(dt));
        if (p.pos.y < 0.1) { p.pos.y = 0.1; p.vel.y = 0; }
        const k = p.life / p.max;
        const s = p.size * (k < 0.18 ? k / 0.18 * 1.15 : 1.15 * (1 - (k - 0.18) / 0.82) ** 0.7);   // pop, then shrink
        p.e.setPosition(p.pos); p.e.setRotation(camRot); p.e.setLocalScale(s, s, s);
      }
    },
    setDark(d) {
      for (const m of Object.values(mats)) { m.emissiveIntensity = 1 - 0.5 * d; m.update(); }
      mats.spark.emissiveIntensity = mats.flame.emissiveIntensity = 1 + d; mats.flame.update(); mats.spark.update();
    },
    destroy() {
      root.destroy();
      textures.forEach(t => t.destroy());
      Object.values(mats).forEach(m => m.destroy());
    },
  };
}
