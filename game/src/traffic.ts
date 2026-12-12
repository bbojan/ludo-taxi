// Life on the drawing: toy cars and red double-decker buses that follow the yellow felt-tip roads, walkers on
// the pavements who hop out of the taxi's way, and felt-tip birds circling overhead that scatter at the horn.
// Everything spawns around the taxi and pops out again when far away, so the city always feels busy.
import * as pc from 'playcanvas';
import { addPart, toonMaterial } from './toon';
import { roundedBoxPair, cylinder, standingQuad, centredQuad } from './shapes';
import { texture, walkerArt, birdArt } from './art';
import { ROAD, PAPER } from './surface';
import type { City } from './city';

const CAR_COLOURS = ['#e0443a', '#3d7cc9', '#2f9a7a', '#f2f0ea', '#8d5bc7', '#e2884a', '#5b6470'];
const SPAWN_MIN = 45, SPAWN_MAX = 120, DESPAWN = 160;

interface Vehicle { e: pc.Entity; body: pc.Entity; wheels: pc.Entity[]; bus: boolean; x: number; z: number; h: number; v: number; vmax: number;
  y: number; life: number; pop: number; spin: number; hop: number; hopV: number; hitT: number; lost: number; wheelA: number; turnBias: number; honkT: number }
interface Walker { e: pc.Entity; mi: pc.MeshInstance; mats: pc.Material[]; x: number; z: number; h: number; y: number; hop: number; hopV: number; pop: number; t: number; dodge: number }
interface Bird { e: pc.Entity; mi: pc.MeshInstance; flock: Flock; off: number; r: number }
interface Flock { cx: number; cz: number; y: number; a: number; speed: number; scatter: number; dir: number }

export interface Collision { x: number; z: number; nx: number; nz: number; bus: boolean }

export interface Traffic {
  /** `size` is the taxi's scale: a giant one sends cars flying instead of bouncing off. */
  update(dt: number, tx: number, tz: number, tv: number, air: number, size: number, camYaw: number, camRot: pc.Quat, t: number): Collision | null;
  honk(x: number, z: number): void;
  setDark(d: number): void;
  readonly counts: { cars: number; walkers: number; birds: number };
  destroy(): void;
}

export function buildTraffic(device: pc.GraphicsDevice, parent: pc.Entity, city: City, tier: 'high' | 'low', sfx: { honk(): void }): Traffic {
  const root = new pc.Entity('traffic'); parent.addChild(root);
  const textures: pc.Texture[] = [], materials: pc.Material[] = [];
  const MAX_CARS = tier === 'high' ? 14 : 7, MAX_WALKERS = tier === 'high' ? 14 : 6;

  // ---------- vehicles ----------
  const T = 0.05;
  const carBody = roundedBoxPair(device, 0.8, 0.32, 1.55, 0.26, T), carCabin = roundedBoxPair(device, 0.66, 0.3, 0.78, 0.22, T);
  const busBody = roundedBoxPair(device, 1.05, 1.05, 3.5, 0.3, T);
  const wheelMesh = cylinder(device, 0.36, 0.3, 14), wheelHull = cylinder(device, 0.41, 0.4, 14), busWheel = cylinder(device, 0.5, 0.36, 14);
  const cutouts: pc.StandardMaterial[] = [];
  const lampF = toonMaterial('#fff3c4', { emissive: new pc.Color(1, 0.9, 0.6), emissiveIntensity: 0.1 }), lampR = toonMaterial('#e0443a', { emissive: new pc.Color(1, 0.2, 0.15), emissiveIntensity: 0.1 });
  const lampMesh = roundedBoxPair(device, 0.17, 0.11, 0.08, 0.05, 0)[0];
  const lamps = (body: pc.Entity, x: number, y: number, z: number) => {
    for (const s of [-1, 1]) {
      addPart(body, 'front', lampMesh, lampF, null, false).setLocalPosition(x * s, y, -z);
      addPart(body, 'rear', lampMesh, lampR, null, false).setLocalPosition(x * s, y, z);
    }
  };
  const glass = toonMaterial('#6fa9c9', { gloss: 0.85, emissive: new pc.Color(1, 0.8, 0.45), emissiveIntensity: 0 }), tyre = toonMaterial('#24211e', { gloss: 0.1 });
  const busRed = toonMaterial('#d8382d', { gloss: 0.5 }), busCream = toonMaterial('#f4e3c1', { gloss: 0.3 });
  const bodyMats = CAR_COLOURS.map(c => toonMaterial(c, { gloss: 0.55 }));
  materials.push(lampF, lampR, glass, tyre, busRed, busCream, ...bodyMats);
  const glassStrip = roundedBoxPair(device, 1.07, 0.24, 3.2, 0.1, 0);

  function makeVehicle(bus: boolean): Vehicle {
    const e = new pc.Entity(bus ? 'bus' : 'car'), body = new pc.Entity('body');
    e.addChild(body); root.addChild(e);
    const wheels: pc.Entity[] = [];
    if (bus) {
      addPart(body, 'shell', busBody[0], busRed, busBody[1]).setLocalPosition(0, 1.55, 0);
      addPart(body, 'win1', glassStrip[0], glass, null, false).setLocalPosition(0, 1.25, 0);
      addPart(body, 'win2', glassStrip[0], glass, null, false).setLocalPosition(0, 2.05, 0);
      addPart(body, 'stripe', roundedBoxPair(device, 1.08, 0.08, 3.4, 0.04, 0)[0], busCream, null, false).setLocalPosition(0, 1.65, 0);
      lamps(body, 0.7, 0.8, 3.52);
      for (const [x, z] of [[-1, -2.3], [1, -2.3], [-1, 2.3], [1, 2.3]]) {
        const w = new pc.Entity('w'); w.setLocalPosition(x, 0.5, z); e.addChild(w);
        addPart(w, 't', busWheel, tyre, null).setLocalEulerAngles(0, 0, 90);
        wheels.push(w);
      }
    } else {
      const mat = bodyMats[Math.floor(Math.random() * bodyMats.length)];
      addPart(body, 'shell', carBody[0], mat, carBody[1]).setLocalPosition(0, 0.62, 0);
      addPart(body, 'cabin', carCabin[0], mat, carCabin[1]).setLocalPosition(0, 1.18, 0.15);
      addPart(body, 'glass', roundedBoxPair(device, 0.68, 0.18, 0.8, 0.14, 0)[0], glass, null, false).setLocalPosition(0, 1.2, 0.15);
      lamps(body, 0.52, 0.66, 1.57);
      for (const [x, z] of [[-0.78, -1.0], [0.78, -1.0], [-0.78, 1.0], [0.78, 1.0]]) {
        const w = new pc.Entity('w'); w.setLocalPosition(x, 0.36, z); e.addChild(w);
        addPart(w, 't', wheelMesh, tyre, wheelHull).setLocalEulerAngles(0, 0, 90);
        wheels.push(w);
      }
    }
    e.enabled = false;
    return { e, body, wheels, bus, x: 0, z: 0, h: 0, v: 0, vmax: bus ? 11 : 13 + Math.random() * 5, y: 0, life: 0, pop: 0, spin: 0, hop: 0, hopV: 0, hitT: 0, lost: 0, wheelA: 0, turnBias: Math.random() < 0.5 ? -1 : 1, honkT: 0 };
  }
  const vehicles: Vehicle[] = [];
  for (let i = 0; i < MAX_CARS; i++) vehicles.push(makeVehicle(i % 5 === 0));

  const groundAt = (x: number, z: number) => { const c = city.at(x, z); return c ? c.y : -0.6; };
  const isRoad = (x: number, z: number) => city.surface(x, z) === ROAD;
  const fwd = (h: number): [number, number] => [Math.sin(h), -Math.cos(h)];

  // a random road point at a comfortable distance from the taxi, on one of the nearest sheets
  function roadNear(tx: number, tz: number): [number, number] | null {
    const near = [...city.sheets].sort((a, b) => Math.hypot(a.cx - tx, a.cz - tz) - Math.hypot(b.cx - tx, b.cz - tz)).slice(0, 3);
    for (let i = 0; i < 30; i++) {
      const c = near[Math.floor(Math.random() * near.length)];
      const a = Math.random() * Math.PI * 2, d = SPAWN_MIN + Math.random() * (SPAWN_MAX - SPAWN_MIN);
      const x = tx + Math.cos(a) * d, z = tz + Math.sin(a) * d;
      if (city.at(x, z) === c && isRoad(x, z)) return [x, z];
    }
    return null;
  }
  // which way does the road go from here? the direction with the longest run of road
  function roadHeading(x: number, z: number): number {
    let best = 0, bestLen = -1;
    for (let k = 0; k < 16; k++) {
      const h = (k / 16) * Math.PI * 2, [fx, fz] = fwd(h);
      let len = 0;
      for (let s = 1; s <= 8 && isRoad(x + fx * s * 1.5, z + fz * s * 1.5); s++) len++;
      if (len > bestLen) { bestLen = len; best = h; }
    }
    return best;
  }

  // ---------- walkers ----------
  const walkerMesh = standingQuad(device, 1.6, 2.7);
  const walkerMats: pc.Material[][] = [];
  const unlit = (c: HTMLCanvasElement) => {
    const t = texture(device, c); textures.push(t);
    const m = new pc.StandardMaterial();
    m.useLighting = false; m.diffuse = new pc.Color(0, 0, 0); m.emissiveMap = t; m.emissive = new pc.Color(1, 1, 1);
    m.opacityMap = t; m.opacityMapChannel = 'a'; m.alphaTest = 0.5; m.cull = pc.CULLFACE_NONE; m.update();
    materials.push(m); cutouts.push(m); return m;
  };
  for (let s = 0; s < 6; s++) walkerMats.push([unlit(walkerArt(s, false)), unlit(walkerArt(s, true))]);
  const walkers: Walker[] = [];
  for (let i = 0; i < MAX_WALKERS; i++) {
    const mats = walkerMats[i % walkerMats.length];
    const e = new pc.Entity('walker'), mi = new pc.MeshInstance(walkerMesh, mats[0]);
    const card = new pc.Entity('card'); card.addComponent('render', { meshInstances: [mi], castShadows: true });
    e.addChild(card); e.enabled = false; root.addChild(e);
    walkers.push({ e, mi, mats, x: 0, z: 0, h: 0, y: 0, hop: 0, hopV: 0, pop: 0, t: Math.random() * 10, dodge: 0 });
  }
  // pavement: paper right next to a road
  function pavementNear(tx: number, tz: number): [number, number] | null {
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2, d = 25 + Math.random() * 70;
      const x = tx + Math.cos(a) * d, z = tz + Math.sin(a) * d;
      if (!city.at(x, z) || city.surface(x, z) !== PAPER) continue;
      for (let k = 0; k < 8; k++) { const [fx, fz] = fwd(k * Math.PI / 4); if (isRoad(x + fx * 3, z + fz * 3)) return [x, z]; }
    }
    return null;
  }

  // ---------- birds ----------
  const birdMats = [unlit(birdArt(true)), unlit(birdArt(false))];
  const birdMesh = centredQuad(device, 2.2, 1.45);
  const flocks: Flock[] = [], birds: Bird[] = [];
  const FLOCKS = tier === 'high' ? 3 : 1;
  for (let f = 0; f < FLOCKS; f++) {
    const flock: Flock = { cx: 0, cz: 0, y: 14 + Math.random() * 6, a: Math.random() * 6, speed: 0.35 + Math.random() * 0.2, scatter: 0, dir: Math.random() < 0.5 ? -1 : 1 };
    flocks.push(flock);
    for (let b = 0; b < 4; b++) {
      const e = new pc.Entity('bird'), mi = new pc.MeshInstance(birdMesh, birdMats[0]);
      e.addComponent('render', { meshInstances: [mi], castShadows: true });
      root.addChild(e);
      birds.push({ e, mi, flock, off: b * 0.35 + Math.random() * 0.2, r: 3 + b * 1.6 });
    }
  }
  let flocksPlaced = false;

  let spawnT = 0, dead = false;
  const counts = { cars: 0, walkers: 0, birds: birds.length };
  const tmp = new pc.Vec3();

  return {
    counts,
    honk(x, z) {
      for (const w of walkers) if (w.e.enabled && Math.hypot(w.x - x, w.z - z) < 22) { w.hopV = 9 + Math.random() * 4; w.dodge = 1.2; }
      for (const f of flocks) if (Math.hypot(f.cx - x, f.cz - z) < 60) f.scatter = 2.5;
      for (const v of vehicles) if (v.e.enabled && Math.hypot(v.x - x, v.z - z) < 25 && Math.random() < 0.5 && v.honkT <= 0) { v.honkT = 2; setTimeout(() => { if (!dead) sfx.honk(); }, 300 + Math.random() * 400); }
    },
    setDark(d) {
      for (const m of cutouts) { m.emissiveIntensity = 1 - 0.55 * d; m.update(); }
      const on = d > 0.4;
      lampF.emissiveIntensity = on ? 2.5 : 0.1; lampF.update();
      lampR.emissiveIntensity = on ? 1.6 : 0.1; lampR.update();
      glass.emissiveIntensity = on ? 0.9 : 0; glass.update();       // lit windows
    },
    update(dt, tx, tz, tv, air, size, camYaw, camRot, t) {
      let hit: Collision | null = null;
      spawnT -= dt;
      const doSpawn = spawnT <= 0;
      if (doSpawn) spawnT = 0.35;

      // vehicles
      counts.cars = 0;
      for (const c of vehicles) {
        if (!c.e.enabled) {
          if (doSpawn && !c.pop) {
            const p = roadNear(tx, tz);
            if (p) {
              c.x = p[0]; c.z = p[1]; c.h = roadHeading(c.x, c.z); c.v = c.vmax * 0.6; c.pop = 0.001; c.life = 0; c.lost = 0; c.spin = 0;
              c.e.enabled = true;
            }
          }
          continue;
        }
        counts.cars++;
        c.life += dt; c.hitT -= dt; c.honkT -= dt;
        // steer along the road: look ahead; if the road bends, find the closest heading that stays on it
        const look = 4 + c.v * 0.25, [fx, fz] = fwd(c.h);
        if (!isRoad(c.x + fx * look, c.z + fz * look)) {
          let turned = false;
          for (const d of [0.3, 0.6, 0.95, 1.35, 1.8]) for (const s of [c.turnBias, -c.turnBias]) {
            const [gx, gz] = fwd(c.h + d * s);
            if (!turned && isRoad(c.x + gx * look, c.z + gz * look)) { c.h += Math.sign(d * s) * Math.min(Math.abs(d), 2.2 * dt * 2); turned = true; }
          }
          if (!turned) { c.h += Math.PI * dt * 1.5 * c.turnBias; c.v *= 0.96; }
        } else if (Math.random() < dt * 0.15) c.turnBias = -c.turnBias;       // pick the other branch next time
        c.lost = isRoad(c.x, c.z) ? 0 : c.lost + dt;
        // keep a little distance from the taxi in front of them
        const dTaxi = Math.hypot(c.x - tx, c.z - tz);
        const ahead = ((tx - c.x) * fx + (tz - c.z) * fz) > 0 && dTaxi < 9;
        const vWant = (c.spin > 0 ? 0 : ahead ? 2 : c.vmax);
        c.v += (vWant - c.v) * Math.min(1, dt * 2);
        const [mx, mz] = fwd(c.h);
        c.x += mx * c.v * dt; c.z += mz * c.v * dt;
        c.y += (groundAt(c.x, c.z) - c.y) * Math.min(1, dt * 10);
        // bump with the taxi
        const rad = (c.bus ? 4.2 : 3.1) + (size - 1) * 1.6;
        if (dTaxi < rad && c.hitT <= 0 && air < (c.bus ? 3.4 : 1.6)) {
          c.hitT = 1; c.spin = 0.7;
          const nx = (tx - c.x) / (dTaxi || 1), nz = (tz - c.z) / (dTaxi || 1);
          hit = { x: (tx + c.x) / 2, z: (tz + c.z) / 2, nx, nz, bus: c.bus };
          const fling = size > 1.4 ? 4 : 1.5;
          c.x -= nx * fling; c.z -= nz * fling;
          if (size > 1.4) { c.hopV = c.bus ? 9 : 15; c.spin = 1.1; }
          if (Math.random() < 0.7) setTimeout(() => { if (!dead) sfx.honk(); }, 150);
        }
        if (c.spin > 0) { c.spin -= dt; c.h += dt * 9 * c.turnBias; }
        if (c.hopV || c.hop) { c.hopV -= 30 * dt; c.hop += c.hopV * dt; if (c.hop <= 0) c.hop = c.hopV = 0; }
        // pop in and out like a cut-out stood up
        const far = dTaxi > DESPAWN || c.lost > 2.5;
        c.pop = Math.max(0, Math.min(1, c.pop + (far ? -dt * 3 : dt * 3)));
        if (far && c.pop <= 0) { c.e.enabled = false; continue; }
        const s = c.pop < 1 ? Math.sin(c.pop * Math.PI * 0.5) * (1 + 0.15 * Math.sin(c.pop * Math.PI)) : 1;
        c.e.setLocalPosition(c.x, c.y + c.hop, c.z);
        c.e.setLocalEulerAngles(0, -c.h * 180 / Math.PI, 0);
        c.e.setLocalScale(s, s, s);
        c.body.setLocalPosition(0, Math.abs(Math.sin(t * 9 + c.vmax)) * 0.06 * (c.v / c.vmax), 0);
        c.wheelA -= c.v * dt / (c.bus ? 0.5 : 0.36);
        for (const w of c.wheels) w.setLocalEulerAngles(c.wheelA * 180 / Math.PI, 0, 0);
      }

      // walkers: amble along the pavement, hop away from a fast taxi
      counts.walkers = 0;
      const yaw = -camYaw * 180 / Math.PI;
      for (const w of walkers) {
        if (!w.e.enabled) {
          if (doSpawn && Math.random() < 0.5) {
            const p = pavementNear(tx, tz);
            if (p) { w.x = p[0]; w.z = p[1]; w.h = Math.random() * Math.PI * 2; w.pop = 0; w.e.enabled = true; w.y = groundAt(w.x, w.z); }
          }
          continue;
        }
        counts.walkers++;
        w.t += dt; w.dodge -= dt;
        const d = Math.hypot(w.x - tx, w.z - tz);
        let speed = 1.6;
        if (d < 9 && Math.abs(tv) > 4) {                  // taxi coming: jump aside, run away a bit
          if (w.hop <= 0.01 && w.hopV <= 0) w.hopV = 7 + Math.random() * 3;
          w.h = Math.atan2(w.x - tx, -(w.z - tz)); speed = 7;
        } else if (w.dodge > 0) speed = 5;
        else if (Math.random() < dt * 0.4) w.h += (Math.random() - 0.5) * 2;
        const [fx, fz] = fwd(w.h);
        const nx = w.x + fx * speed * dt, nz = w.z + fz * speed * dt;
        if (city.surface(nx, nz) === ROAD && speed < 3) w.h += Math.PI * 0.6; else { w.x = nx; w.z = nz; }
        w.hopV -= 30 * dt; w.hop = Math.max(0, w.hop + w.hopV * dt); if (w.hop === 0 && w.hopV < 0) w.hopV = 0;
        const far = d > DESPAWN * 0.7;
        w.pop = Math.max(0, Math.min(1, w.pop + (far ? -dt * 3 : dt * 3)));
        if (far && w.pop <= 0) { w.e.enabled = false; continue; }
        w.y += (groundAt(w.x, w.z) - w.y) * Math.min(1, dt * 10);
        const bob = Math.abs(Math.sin(w.t * speed * 2.2)) * 0.25;
        w.e.setLocalPosition(w.x, w.y + w.hop + bob, w.z);
        w.e.setLocalEulerAngles(0, yaw, w.hop > 0.2 ? Math.sin(w.t * 20) * 12 : 0);
        w.e.setLocalScale(w.pop, w.pop, w.pop);
        w.mi.material = w.mats[Math.floor(w.t * speed * 1.4) % 2];
      }

      // birds: lazy circles around a point near the taxi; the horn scatters them
      if (!flocksPlaced) { flocksPlaced = true; for (const f of flocks) { f.cx = tx + (Math.random() - 0.5) * 80; f.cz = tz + (Math.random() - 0.5) * 80; } }
      for (const f of flocks) {
        f.scatter = Math.max(0, f.scatter - dt);
        f.a += dt * f.speed * f.dir * (f.scatter > 0 ? 3 : 1);
        const dx = tx - f.cx, dz = tz - f.cz, d = Math.hypot(dx, dz);
        if (d > 90) { f.cx += dx / d * dt * 14; f.cz += dz / d * dt * 14; }  // drift along with the taxi
        f.y += ((f.scatter > 0 ? 34 : 16) - f.y) * Math.min(1, dt * 1.5);
      }
      for (const b of birds) {
        const f = b.flock, a = f.a + b.off, r = 18 + b.r + (f.scatter > 0 ? 25 : 0);
        tmp.set(f.cx + Math.cos(a) * r, f.y + Math.sin(t * 2 + b.off * 5) * 1.2, f.cz + Math.sin(a) * r);
        b.e.setPosition(tmp); b.e.setRotation(camRot);
        b.mi.material = birdMats[Math.floor(t * (f.scatter > 0 ? 12 : 5) + b.off * 7) % 2];
      }
      return hit;
    },
    destroy() {
      dead = true;
      root.destroy();
      textures.forEach(x => x.destroy());
      materials.forEach(m => m.destroy());
    },
  };
}
