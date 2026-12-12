// The cartoon taxi, built from rounded primitives with ink hulls. It faces -Z; about 4.4 units long.
import * as pc from 'playcanvas';
import { addPart, toonMaterial, hex } from './toon';
import { roundedBoxPair, cylinder, centredQuad } from './shapes';
import { PAL, texture, checkerArt, signArt } from './art';

export const WHEEL_R = 0.55;
const T = 0.06;   // ink hull thickness

export interface Taxi {
  root: pc.Entity;        // moves and turns with the car (yaw only)
  body: pc.Entity;        // leans, pitches and bounces on its springs
  wheels: pc.Entity[];    // [front left, front right, rear left, rear right]; spin about X
  steer: pc.Entity[];     // front wheel pivots
  exhaust: pc.Vec3;       // local position of the exhaust pipe
  setDark(d: number): void;
  destroy(): void;
}

export function buildTaxi(device: pc.GraphicsDevice, parent: pc.Entity): Taxi {
  const root = new pc.Entity('taxi');
  const body = new pc.Entity('body');
  root.addChild(body);
  parent.addChild(root);
  const textures: pc.Texture[] = [];

  const yellow = toonMaterial(PAL.taxi, { gloss: 0.55 });
  const glass = toonMaterial('#6fa9c9', { gloss: 0.85 });
  const dark = toonMaterial('#3a3632', { gloss: 0.2 });
  const grey = toonMaterial('#c9c4ba', { gloss: 0.5 });
  const tyre = toonMaterial('#24211e', { gloss: 0.1 });
  const head = toonMaterial('#fff6c8', { gloss: 0.8, emissive: hex('#ffe9a0'), emissiveIntensity: 0.15 });
  const tail = toonMaterial('#d8382d', { gloss: 0.6, emissive: hex('#ff3020'), emissiveIntensity: 0.1 });
  const signTex = texture(device, signArt()); textures.push(signTex);
  const signMat = new pc.StandardMaterial();
  signMat.diffuseMap = signTex; signMat.emissiveMap = signTex; signMat.emissive = new pc.Color(1, 1, 1); signMat.emissiveIntensity = 0.25; signMat.update();
  const checkTex = texture(device, checkerArt(), { repeat: true }); textures.push(checkTex);
  const checkMat = new pc.StandardMaterial();
  checkMat.diffuseMap = checkTex; checkMat.diffuseMapTiling = new pc.Vec2(3, 1); checkMat.update();
  const mats = [yellow, glass, dark, grey, tyre, head, tail, signMat, checkMat];

  const box = (name: string, hx: number, hy: number, hz: number, r: number, mat: pc.Material, pos: [number, number, number], ink = true) => {
    const [m, h] = roundedBoxPair(device, hx, hy, hz, r, T);
    const e = addPart(body, name, m, mat, ink ? h : null);
    e.setLocalPosition(...pos);
    return e;
  };

  // body, cabin and its glass band, roof sign
  box('chassis', 1.0, 0.42, 2.1, 0.36, yellow, [0, 0.86, 0]);
  box('cabin', 0.84, 0.42, 1.12, 0.3, yellow, [0, 1.62, 0.18]);
  box('glass', 0.855, 0.24, 1.14, 0.2, glass, [0, 1.66, 0.18], false);
  box('sign', 0.44, 0.17, 0.2, 0.08, yellow, [0, 2.2, 0.15]);
  for (const z of [-0.211, 0.211]) {
    const q = new pc.Entity('signFace');
    q.addComponent('render', { meshInstances: [new pc.MeshInstance(centredQuad(device, 0.74, 0.3), signMat)], castShadows: false });
    q.setLocalPosition(0, 2.2, 0.15 + z);
    q.setLocalEulerAngles(0, z < 0 ? 180 : 0, 0);
    body.addChild(q);
  }
  // checker band down both sides
  for (const sx of [-1, 1]) {
    const q = new pc.Entity('checker');
    q.addComponent('render', { meshInstances: [new pc.MeshInstance(centredQuad(device, 3.1, 0.2), checkMat)], castShadows: false });
    q.setLocalPosition(sx * 1.004, 0.9, 0);
    q.setLocalEulerAngles(0, sx * 90, 0);
    body.addChild(q);
  }
  // bumpers, lamps
  box('bumperF', 0.95, 0.13, 0.14, 0.1, dark, [0, 0.5, -2.12]);
  box('bumperR', 0.95, 0.13, 0.14, 0.1, dark, [0, 0.5, 2.12]);
  for (const sx of [-0.62, 0.62]) {
    box('head', 0.2, 0.12, 0.08, 0.07, head, [sx, 0.92, -2.08]);
    box('tail', 0.18, 0.1, 0.07, 0.06, tail, [sx, 0.92, 2.08]);
  }
  box('pipe', 0.08, 0.08, 0.16, 0.06, grey, [0.6, 0.42, 2.16], false);

  // wheels: a pivot for steering, a spinner, a tyre and a hub
  const wheels: pc.Entity[] = [], steer: pc.Entity[] = [];
  const tyreMesh = cylinder(device, WHEEL_R, 0.46), tyreHull = cylinder(device, WHEEL_R + T, 0.46 + T * 2), hubMesh = cylinder(device, 0.26, 0.5, 12);
  for (const [x, z, front] of [[-0.98, -1.32, true], [0.98, -1.32, true], [-0.98, 1.32, false], [0.98, 1.32, false]] as const) {
    const pivot = new pc.Entity('wheelPivot');
    pivot.setLocalPosition(x, WHEEL_R, z);
    root.addChild(pivot);
    const spin = new pc.Entity('wheel');
    pivot.addChild(spin);
    const t = addPart(spin, 'tyre', tyreMesh, tyre, tyreHull);
    t.setLocalEulerAngles(0, 0, 90);
    const h = addPart(spin, 'hub', hubMesh, grey, null, false);
    h.setLocalEulerAngles(0, 0, 90);
    wheels.push(spin);
    if (front) steer.push(pivot);
  }

  // night: headlights as two spot lights reaching forward, lamps and the roof sign glowing
  const lights: pc.Entity[] = [];
  for (const sx of [-0.62, 0.62]) {
    const l = new pc.Entity('headlight');
    l.addComponent('light', {
      type: 'spot', color: new pc.Color(1, 0.93, 0.72), intensity: 4, range: 34,
      innerConeAngle: 16, outerConeAngle: 34, castShadows: false, falloffMode: pc.LIGHTFALLOFF_INVERSESQUARED,
    });
    l.setLocalPosition(sx, 0.95, -2.2);
    l.setLocalEulerAngles(78, 0, 0);      // spot lights shine down -Y: tip them forward (-Z) and a little down
    l.enabled = false;
    body.addChild(l);
    lights.push(l);
  }

  return {
    root, body, wheels, steer,
    exhaust: new pc.Vec3(0.6, 0.42, 2.3),
    setDark(d: number) {
      const on = d > 0.4;                                // the driver switches the lights on at dusk
      lights.forEach(l => { l.enabled = on; });
      yellow.emissive = hex('#f7c600'); yellow.emissiveIntensity = 0.22 * d; yellow.update();   // paint still reads as taxi-yellow after dark
      head.emissiveIntensity = on ? 3 : 0.15; head.update();
      tail.emissiveIntensity = on ? 2 : 0.1; tail.update();
      signMat.emissiveIntensity = on ? 2.2 : 0.25; signMat.update();
    },
    destroy() {
      root.destroy();
      textures.forEach(t => t.destroy());
      mats.forEach(m => m.destroy());
    },
  };
}
