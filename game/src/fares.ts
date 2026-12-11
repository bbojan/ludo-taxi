// Fares: a waving passenger by a red pin, then a chequered flag by a green pin. The meter runs while they ride.
import * as pc from 'playcanvas';
import { addPart, toonMaterial } from './toon';
import { sphere, cone, standingQuad, groundQuad } from './shapes';
import { texture, personArt, flagArt, ringArt, PAL } from './art';
import type { City, CitySheet } from './city';
import { METRES_PER_UNIT } from './city';
import { ROAD } from './surface';

export const TARIFF = { start: 40, perKm: 35, night: 0.2 };   // the same as the taximeter in fun.js

// {} is the neighbourhood they want to go to
const HELLO = ['До {}, шефе!', 'За {}, ве молам.', 'Брзо до {}, доцнам!', '{}, па ќе ви кажам каде.',
  'До {}, и пуштете малку радио, ај!', 'За {}. Имате ли кусур од илјадарка?', 'До {}, по најкраткиот пат.', 'Шефе, слободен? До {}!'];
const BYE = ['Фала, шефе! Задржи го кусурот.', 'Најдобар таксист во Скопје!', 'Ајде, со среќа!', 'Еве, и бакшиш!', 'Бев тука побрзо отколку со автобус!'];
const pick = <X>(a: X[]) => a[Math.floor(Math.random() * a.length)];

export interface FareState { phase: 'pickup' | 'ride' | 'pause'; fares: number; total: number; meter: number; target: pc.Vec3 | null; dest: string; km: number }

export interface Fares {
  state: FareState;
  update(dt: number, tx: number, tz: number, moved: number, camYaw: number, t: number): void;
  destroy(): void;
}

export function buildFares(device: pc.GraphicsDevice, parent: pc.Entity, city: City,
  night: () => boolean, startX: number, startZ: number, events: { pickup(line: string): void; dropoff(line: string, fare: number): void }): Fares {
  const root = new pc.Entity('fares'); parent.addChild(root);
  const textures: pc.Texture[] = [], materials: pc.Material[] = [];
  const unlit = (c: HTMLCanvasElement, additive = false) => {
    const t = texture(device, c); textures.push(t);
    const m = new pc.StandardMaterial();
    m.useLighting = false; m.diffuse = new pc.Color(0, 0, 0); m.emissiveMap = t; m.emissive = new pc.Color(1, 1, 1);
    m.opacityMap = t; m.opacityMapChannel = 'a';
    if (additive) { m.blendType = pc.BLEND_NORMAL; m.depthWrite = false; } else m.alphaTest = 0.5;
    m.cull = pc.CULLFACE_NONE; m.update(); materials.push(m);
    return m;
  };

  // the pin: an inked ball on an upside-down cone, bobbing
  const red = toonMaterial('#e0443a', { gloss: 0.6 }), green = toonMaterial('#3fae57', { gloss: 0.6 });
  materials.push(red, green);
  const pin = new pc.Entity('pin'); root.addChild(pin);
  const bob = new pc.Entity('bob'); pin.addChild(bob);
  const head = addPart(bob, 'head', sphere(device, 0.9), red, sphere(device, 0.98));
  head.setLocalPosition(0, 5.2, 0);
  const tip = addPart(bob, 'tip', cone(device, 0.62, 0.02, 2.6), red, cone(device, 0.7, 0.08, 2.8));
  tip.setLocalPosition(0, 3.4, 0); tip.setLocalEulerAngles(180, 0, 0);
  const ring = new pc.Entity('ring');
  ring.addComponent('render', { meshInstances: [new pc.MeshInstance(groundQuad(device, 6, 6), unlit(ringArt(PAL.taxi), true))], castShadows: false });
  ring.setLocalPosition(0, 0.08, 0); pin.addChild(ring);

  // the passenger (two frames of waving) and the flag, as cut-outs that face the camera
  const seed = Math.floor(Math.random() * 5);
  const wave = [unlit(personArt(seed, true)), unlit(personArt(seed, false))];
  const cut = new pc.Entity('cutout'); pin.addChild(cut);
  const personMi = new pc.MeshInstance(standingQuad(device, 1.9, 3.2), wave[0]);
  const person = new pc.Entity('person'); person.addComponent('render', { meshInstances: [personMi], castShadows: true });
  person.setLocalPosition(1.7, 0, 0); cut.addChild(person);
  const flag = new pc.Entity('flag');
  flag.addComponent('render', { meshInstances: [new pc.MeshInstance(standingQuad(device, 2.4, 3.2), unlit(flagArt()))], castShadows: true });
  flag.setLocalPosition(1.8, 0, 0); cut.addChild(flag);

  const st: FareState = { phase: 'pickup', fares: 0, total: 0, meter: 0, target: null, dest: '', km: 0 };
  let km = 0, pauseT = 0, destSheet: CitySheet | null = null;

  // a road point on a sheet, where that sheet is the one on top
  function roadOn(cs: CitySheet, accept: (p: pc.Vec3) => boolean): pc.Vec3 | null {
    for (let i = 0; i < 6; i++) {
      const [u, v] = cs.surf.random(ROAD, (uu, vv) => { const p = city.toWorld(cs, uu, vv); return city.at(p.x, p.z) === cs && accept(p); }, 1500);
      const p = city.toWorld(cs, u, v);
      if (city.at(p.x, p.z) === cs && accept(p)) return p;
    }
    return null;
  }
  const byDist = (x: number, z: number) => [...city.sheets].map(c => ({ c, d: Math.hypot(c.cx - x, c.cz - z) })).sort((a, b) => a.d - b.d);

  function place(kind: 'pickup' | 'ride', fromX: number, fromZ: number) {
    let p: pc.Vec3 | null = null, cs: CitySheet | null = null;
    const list = byDist(fromX, fromZ);
    if (kind === 'pickup') {                       // someone waving nearby: this sheet or a neighbour
      for (const { c } of list.slice(0, 3).sort(() => Math.random() - 0.5)) {
        p = roadOn(c, q => { const d = Math.hypot(q.x - fromX, q.z - fromZ); return d > 22 && d < 160; });
        if (p) { cs = c; break; }
      }
    } else {                                       // they want to go to another neighbourhood, not too far
      const here = city.at(fromX, fromZ);
      const far = list.filter(({ c, d }) => c !== here && d > 120 && d < 650);
      const pool = far.length ? far : list.filter(({ c }) => c !== here);
      for (const { c } of pool.sort(() => Math.random() - 0.5)) {
        p = roadOn(c, () => true);
        if (p) { cs = c; break; }
      }
    }
    if (!p || !cs) { cs = list[0].c; p = city.toWorld(cs, 0.5, 0.5); }
    pin.setLocalPosition(p.x, cs.y, p.z);
    st.target = p;
    const isRide = kind === 'ride';
    destSheet = isRide ? cs : null; st.dest = isRide ? cs.s.name : '';
    head.render!.meshInstances[0].material = isRide ? green : red;
    tip.render!.meshInstances[0].material = isRide ? green : red;
    person.enabled = !isRide; flag.enabled = isRide;
    pin.enabled = true;
    return cs;
  }
  const fare = () => Math.round((TARIFF.start + km * TARIFF.perKm) * (night() ? 1 + TARIFF.night : 1));
  place('pickup', startX, startZ);

  return {
    state: st,
    update(dt, tx, tz, moved, camYaw, t) {
      if (st.phase === 'pause') {
        pauseT -= dt;
        if (pauseT <= 0) { st.phase = 'pickup'; place('pickup', tx, tz); }
        return;
      }
      if (st.phase === 'ride') { km += moved * METRES_PER_UNIT / 1000; st.meter = fare(); }
      if (st.target) st.km = Math.hypot(st.target.x - tx, st.target.z - tz) * METRES_PER_UNIT / 1000;
      bob.setLocalPosition(0, Math.abs(Math.sin(t * 3)) * 0.8, 0);
      bob.setLocalEulerAngles(0, t * 60, 0);
      const pulse = 1 + Math.sin(t * 5) * 0.08;
      ring.setLocalScale(pulse, 1, pulse);
      cut.setLocalEulerAngles(0, -camYaw * 180 / Math.PI, 0);
      personMi.material = wave[Math.floor(t * 3) % 2];
      if (!st.target || Math.hypot(st.target.x - tx, st.target.z - tz) > 3.6) return;
      if (st.phase === 'pickup') {
        st.phase = 'ride'; km = 0; st.meter = fare();
        const to = place('ride', tx, tz);
        events.pickup(pick(HELLO).replace('{}', to.s.name));
      } else {
        const f = fare();
        st.fares++; st.total += f; st.meter = 0;
        events.dropoff(pick(BYE), f);
        st.phase = 'pause'; pauseT = 1.2; pin.enabled = false; st.target = null; st.dest = ''; destSheet = null;
      }
    },
    destroy() {
      root.destroy();
      textures.forEach(x => x.destroy());
      materials.forEach(m => m.destroy());
    },
  };
}
