// „Вози“: drive the cartoon taxi over the driver's own drawing. Isometric camera behind the car whose yaw follows
// the heading, so the sheet turns under a taxi that always points up the screen. Tank controls.
import * as pc from 'playcanvas';
import type { StartOptions } from './types';
import { buildHud } from './hud';
import { buildInput } from './input';
import { buildTaxi, WHEEL_R } from './taxi';
import { buildCity } from './city';
import { buildProps } from './props';
import { buildFx } from './fx';
import { buildFares, comboMul } from './fares';
import { buildTraffic } from './traffic';
import { buildCollect } from './collect';
import { buildLamps, darkness, clock, DAY } from './daynight';
import { buildMushrooms } from './mushroom';
import { buildTrip } from './trip';
import { buildTalk } from './talk';
import { buildRadio } from './radio';
import { SPEED_MUL, SURFACE_NAMES, ROAD, WATER, PARK, BLOCK, type Surface } from './surface';
import { resetInk } from './toon';

const SPEED = 26, REVERSE = 11, TURN = 2.5;        // world units / s (1 unit = 10 m of Skopje; the toy taxi is drawn big), rad / s
const PITCH = 42 * Math.PI / 180;                    // camera pitch: iso-ish
const TURBO_MUL = 1.7, TURBO_BURN = 2.6, TURBO_FILL = 9;   // turbo: speed factor, seconds of fire, seconds to refill by itself
const GRAVITY = 30;
const BIG_TIME = 12, BIG_SIZE = 2, BIG_PACE = 1.5, TRIP_TIME = 3;             // a mushroom: seconds, scale, speed factor (turbo multiplies on top)

type Tier = 'high' | 'low';
function pickTier(): Tier {
  const small = Math.min(window.innerWidth, window.innerHeight) < 600;
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  return coarse && small ? 'low' : 'high';
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

export async function startGame(opts: StartOptions): Promise<{ stop(): void }> {
  const { sheet, T } = opts;
  const t0 = performance.now();
  let tier = pickTier();
  let phase = T.night ? 0.6 : 0.06, dark = darkness(phase), shownDark = -1;    // the time of day: starts as the app is set
  const night = () => dark > 0.5;

  // ---------- DOM, input ----------
  const input = buildInput(name => { if (name) T.toast(`🎮 ${name} · RT гас · LT назад · A турбо · B рачна · RB скок · X сирена · Y радио`); });
  const radio = buildRadio();
  let stopped = false;
  const hud = buildHud(sheet.id, sheet.name, input.touch, {
    close: () => stop(true), honk: () => honk(), jump: () => jump(), radio: () => tuneRadio(),
    newShift: () => { fares.newShift(); hud.summary(null); }, freeRide: () => { fares.freeRide(); hud.summary(null); },
  });
  const tuneRadio = () => { const name = radio.next(); T.toast(name ? `📻 ${name}` : '📻 Радиото е исклучено'); };
  hud.loading('Палиме мотор…');
  document.body.classList.add('drive-on');

  const canvas = document.createElement('canvas');
  canvas.className = 'drive-gl';
  hud.canvasHost.appendChild(canvas);

  let device: pc.GraphicsDevice;
  try {
    device = await pc.createGraphicsDevice(canvas, {
      deviceTypes: [pc.DEVICETYPE_WEBGL2], antialias: tier === 'low', alpha: false, powerPreference: 'high-performance',
    } as any);
  } catch (err) {
    input.destroy(); radio.destroy(); hud.destroy(); document.body.classList.remove('drive-on');
    throw err;
  }
  device.maxPixelRatio = Math.min(window.devicePixelRatio || 1, tier === 'high' ? 2 : 1.5);

  const options = new pc.AppOptions();
  options.graphicsDevice = device;
  options.componentSystems = [pc.RenderComponentSystem, pc.CameraComponentSystem, pc.LightComponentSystem];
  options.resourceHandlers = [pc.TextureHandler];
  const app = new pc.AppBase(canvas);
  app.init(options);
  app.setCanvasFillMode(pc.FILLMODE_FILL_WINDOW);
  app.setCanvasResolution(pc.RESOLUTION_AUTO);
  const onResize = () => app.resizeCanvas();
  window.addEventListener('resize', onResize);

  // ---------- scene ----------
  const scene = new pc.Entity('scene');
  app.root.addChild(scene);

  const sun = new pc.Entity('sun');
  sun.addComponent('light', {
    type: 'directional', color: new pc.Color(1, 0.97, 0.9), intensity: 1.15,
    castShadows: true, shadowResolution: tier === 'high' ? 2048 : 1024, shadowDistance: 150,
    shadowType: pc.SHADOW_PCF5_32F, shadowBias: 0.25, normalOffsetBias: 0.06, shadowIntensity: 0.6,
  });
  sun.setEulerAngles(52, 35, 0);
  app.root.addChild(sun);

  const cam = new pc.Entity('camera');
  cam.addComponent('camera', { fov: 25, nearClip: 2, farClip: 2400, clearColor: new pc.Color(0.66, 0.53, 0.36) });
  app.root.addChild(cam);

  let frame: pc.CameraFrame | null = null;
  const setupFrame = () => {
    if (tier === 'low') {
      cam.camera!.toneMapping = pc.TONEMAP_LINEAR;
      cam.camera!.gammaCorrection = pc.GAMMA_SRGB;
      return;
    }
    frame = new pc.CameraFrame(app, cam.camera!);
    frame.rendering.samples = 4;
    frame.rendering.toneMapping = pc.TONEMAP_LINEAR;
    frame.rendering.sharpness = 0.25;
    frame.grading.enabled = true;
    frame.vignette.inner = 0.55; frame.vignette.outer = 1.25; frame.vignette.curvature = 0.6;
    frame.bloom.blurLevel = 14;
    frame.update();
  };
  setupFrame();

  // ---------- content: the whole city, starting on the chosen sheet ----------
  hud.loading('Ги редиме мапите на масата…');
  const city = await buildCity(device, scene, T, sheet);
  const here = city.sheets.find(c => c.s === sheet)!;
  const taxi = buildTaxi(device, scene);
  const props = buildProps(device, scene, city, tier === 'high' ? 30 : 12);
  const fx = buildFx(device, scene, tier === 'high' ? 110 : 50);
  const traffic = buildTraffic(device, scene, city, tier, T.sfx);
  const lamps = buildLamps(device, scene, city, tier === 'high' ? 16 : 8);
  const mushrooms = buildMushrooms(device, scene, city);
  const trip = buildTrip(canvas);
  app.on('frameend', () => trip.draw());
  const talk = buildTalk(hud.el);
  const burst = (n: number, up = 7) => { for (let i = 0; i < n; i++) fx.puff('spark', new pc.Vec3(pos.x, posY + 1.5, pos.z), new pc.Vec3((Math.random() - 0.5) * 10, up + Math.random() * 6, (Math.random() - 0.5) * 10), 0.9, 0.9); };
  const [su, sv] = here.surf.random(ROAD, (u, v) => {
    const p = city.toWorld(here, u, v);
    return Math.hypot(u - 0.5, v - 0.5) < 0.3 && city.at(p.x, p.z) === here;
  });
  const start = city.toWorld(here, su, sv);
  const fares = buildFares(device, scene, city, night, start.x, start.z, {
    pickup(line) { T.sfx.honk(); T.toast(`🧍 „${line}“`); },
    dropoff(line, p) {
      T.sfx.backfire(); burst(8 + p.combo * 4); turbo = Math.min(1, turbo + 0.5); input.rumble(0.4, 160);
      const extra = [p.tip ? `бакшиш ${p.tip}` : '', p.combo > 1 ? `комбо ×${comboMul(p.combo)}` : ''].filter(Boolean).join(' · ');
      T.toast(`💰 ${p.sum} ден${extra ? ` (${extra})` : ''} · „${line}“`);
    },
    shiftOver(total, n, record) {
      if (record) burst(30, 10);
      T.track('game_shift_end', { fares: n, denari: total, record });
      hud.summary({ total, fares: n, best: fares.state.best, record });
    },
  });
  const collect = buildCollect(device, scene, city, {
    found(name, n, total) {
      T.sfx.honk(); burst(16, 9); turbo = 1; input.rumble(0.5, 200); talk.say('coin');
      T.track('game_mark_found', { sheet: name, found: n });
      T.toast(n === total ? `🏆 Ги најде сите ${total} потписи „МБ“! Ти си вистински таксист.` : `✍️ Најде потпис „МБ“ на ${name}! (${n}/${total})`);
    },
    glint(at) { fx.puff('spark', at, new pc.Vec3(0, 3, 0), 0.8, 0.8); },
  });

  // the light of the hour: every colour slides between its day and night value, with a warm glow at dusk and dawn
  const mix = (a: number[], b: number[], k: number) => new pc.Color(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k);
  const applyLight = (d: number) => {
    const n = (a: number, b: number) => a + (b - a) * d, dusk = 4 * d * (1 - d);
    app.scene.ambientLight = mix([0.64, 0.62, 0.6], [0.3, 0.34, 0.52], d);
    sun.light!.intensity = n(1, 0.2);
    const c = mix([1, 0.97, 0.9], [0.6, 0.7, 1], d);
    sun.light!.color = new pc.Color(c.r + (1 - c.r) * dusk, c.g * (1 - 0.22 * dusk), c.b * (1 - 0.5 * dusk));
    sun.setEulerAngles(52 - 20 * dusk, 35 + 50 * d, 0);
    cam.camera!.clearColor = mix([0.66, 0.53, 0.36], [0.2, 0.18, 0.2], d);
    taxi.setDark(d); city.setDark(d); props.setDark(d); fx.setDark(d); traffic.setDark(d); collect.setDark(d);
    if (frame) {
      frame.bloom.intensity = tier === 'high' ? n(0.008, 0.04) : 0;
      frame.grading.saturation = n(1.1, 0.85) + 0.12 * dusk;
      frame.grading.contrast = n(1.05, 1.1);
      frame.grading.brightness = n(1.02, 0.95);
      const t = mix([1, 0.98, 0.94], [0.8, 0.86, 1], d);
      frame.grading.tint = new pc.Color(t.r + (1 - t.r) * dusk, t.g * (1 - 0.06 * dusk), t.b * (1 - 0.16 * dusk));
      frame.vignette.intensity = n(0.32, 0.55);
      frame.update();
    }
  };

  // ---------- state ----------
  const pos = new pc.Vec3(start.x, 0, start.z);
  let posY = here.y, posYV = 0;
  let h = 0, v = 0, sm = 1, camYaw = 0, camYawV = 0, dist = window.innerHeight > window.innerWidth * 1.2 ? 74 : 54, wheelA = 0;
  let roll = 0, pitch = 0, lift = 0, liftV = 0, steerA = 0, turnS = 0;
  let puffT = 0, honkT = 0, bumpT = 0, time = 0, surface: Surface = ROAD;
  let frames = 0, slowFrames = 0;
  let turbo = 1, burning = false, empty = false, flameT = 0;      // the turbo tank 0..1; an empty one must refill a bit before it lights again
  let bigSaid = true;                                       // the passenger's remark comes after the driver's shout
  let bigT = 0, size = 1, sizeV = 0;                        // seconds left as a giant, and the taxi's (springy) scale
  let course = 0, drift = 0;                                // the way the taxi slides (its heading chases it), seconds of drifting
  let air = 0, airV = 0, jumpT = 0, lastUnder = city.at(start.x, start.z);
  let shake = 0, awayT = 0, lastKm = 0, hitT = -9;

  const fwd = (a: number) => new pc.Vec3(Math.sin(a), 0, -Math.cos(a));
  const tmpQ = new pc.Quat();

  function honk() { if (time - honkT > 0.35) { honkT = time; T.sfx.honk(); traffic.honk(pos.x, pos.z); } }
  // a hop from the ground at any speed: high enough to clear a car, and with the turbo burning, a bus
  function jump() {
    if (air > 0 || airV || hud.summaryOpen) return;
    jumpT = time; airV = burning ? 15.5 : 12; liftV += 3;
    T.sfx.backfire(); input.rumble(0.3, 90); talk.say('jump');
    for (let i = 0; i < 5; i++) fx.puff('dust', new pc.Vec3(pos.x, posY + 0.3, pos.z), new pc.Vec3((Math.random() - 0.5) * 9, 2, (Math.random() - 0.5) * 9));
  }
  const bump = (k: number, ms = 180) => { shake = Math.max(shake, k); input.rumble(Math.min(1, k), ms); };

  // ---------- zoom: wheel, pinch (keys and gamepad come through input.ts) ----------
  const onBlur = () => input.clear();
  window.addEventListener('blur', onBlur);
  const onWheel = (e: WheelEvent) => { e.preventDefault(); dist = clamp(dist * Math.exp(clamp(e.deltaY, -200, 200) * 0.0015), 34, 150); };
  canvas.addEventListener('wheel', onWheel, { passive: false });
  const touches = new Map<number, [number, number]>();
  let pinch0 = 0, dist0 = dist;
  canvas.addEventListener('pointerdown', e => { touches.set(e.pointerId, [e.clientX, e.clientY]); if (touches.size === 2) { const [a, b] = [...touches.values()]; pinch0 = Math.hypot(a[0] - b[0], a[1] - b[1]); dist0 = dist; } });
  canvas.addEventListener('pointermove', e => {
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (touches.size === 2 && pinch0) { const [a, b] = [...touches.values()]; dist = clamp(dist0 * pinch0 / Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1])), 34, 150); }
  });
  const endTouch = (e: PointerEvent) => { touches.delete(e.pointerId); if (touches.size < 2) pinch0 = 0; };
  canvas.addEventListener('pointerup', endTouch); canvas.addEventListener('pointercancel', endTouch);

  // browser Back leaves the game
  history.pushState({ ludoDrive: true }, '');
  const onPop = () => stop(false);
  window.addEventListener('popstate', onPop);

  // ---------- loop ----------
  const camPos = new pc.Vec3(), look = new pc.Vec3(), screen = new pc.Vec3();
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;      // no camera shake
  const touchPads = window.matchMedia('(pointer: coarse)').matches;
  app.on('update', (rawDt: number) => {
    const dt = Math.min(0.05, rawDt);
    time += dt;

    // quality probe: if the first seconds are slow, drop the expensive bits
    if (tier === 'high' && time > 1.5 && time < 5) {
      frames++; if (rawDt > 0.028) slowFrames++;
      if (frames > 60 && slowFrames / frames > 0.5) {
        tier = 'low';
        device.maxPixelRatio = Math.min(device.maxPixelRatio, 1.25);
        if (frame) { frame.rendering.samples = 1; frame.bloom.intensity = 0; frame.update(); }
        sun.light!.shadowResolution = 1024;
        app.resizeCanvas();
      }
    }

    // driving
    for (const e of input.edges()) {
      if (e === 'exit') { setTimeout(() => stop(true)); return; }   // not in the middle of a frame
      else if (e === 'honk') honk();
      else if (e === 'jump') jump();
      else if (e === 'radio') tuneRadio();
      else if (e === 'zoomIn') dist = clamp(dist / 1.2, 34, 150);
      else if (e === 'zoomOut') dist = clamp(dist * 1.2, 34, 150);
      else if (e === 'confirm' && hud.summaryOpen) { fares.newShift(); hud.summary(null); }
    }
    const inp = input.read(), parked = hud.summaryOpen;
    if (parked) { inp.throttle = inp.reverse = inp.steer = 0; inp.turbo = inp.handbrake = false; }
    // steering: keys are full lock, sticks and the touch wheel are analog (a gentle curve so small moves stay precise);
    // either way the turn eases in and out over a moment instead of snapping
    const turnWant = inp.analogSteer ? Math.sign(inp.steer) * Math.abs(inp.steer) ** 1.4 : inp.steer;
    turnS += (turnWant - turnS) * Math.min(1, dt * (turnWant ? 9 : 12));
    if (Math.abs(turnS) < 0.01 && !turnWant) turnS = 0;
    const turn = turnS;
    surface = city.surface(pos.x, pos.z);
    sm += (SPEED_MUL[surface] - sm) * Math.min(1, dt * 5);
    // turbo: a burst of fire from a tank that refills by itself, faster while drifting, and with every fare
    const wasBurning = burning;
    if (turbo <= 0) empty = true; else if (turbo > 0.2) empty = false;
    burning = inp.turbo && !empty && turbo > 0;
    turbo = clamp(turbo + dt * (burning ? -1 / TURBO_BURN : drift > 0.2 ? 0.45 : 1 / TURBO_FILL), 0, 1);
    if (burning && !wasBurning) { T.sfx.backfire(); bump(0.35, 250); talk.say('turbo'); }
    const inAir = air > 0.05, hand = inp.handbrake && !inAir;
    const push = burning ? Math.max(inp.throttle, 1) : inp.throttle;
    // a mushroom makes everything faster; the turbo multiplies on top of that
    const pace = bigT > 0 ? BIG_PACE : 1;
    const want = pace * (push ? push * SPEED * (burning ? TURBO_MUL * Math.max(0.6, sm) : sm) * (hand ? 0.8 : 1) : inp.reverse ? -inp.reverse * REVERSE * sm : 0);
    const vPrev = v;
    if (!inAir) v += (want - v) * Math.min(1, dt * (burning ? 4.5 : hand && !push ? 1.6 : want ? 2.2 : 3.4));
    if (Math.abs(v) < 0.05 && !want) v = 0;
    h = wrap(h + turn * TURN * (hand && Math.abs(v) > 5 ? 1.3 : 1) * (0.7 + 0.3 * Math.min(1, Math.abs(v) / 6)) * dt * (v < -0.5 ? -1 : 1));   // a bit slower turning on the spot
    const f = fwd(h);
    // handbrake: the tyres let go, so the taxi keeps sliding the way it was going while its nose swings round
    const grip = inAir ? 0.4 : hand ? 1.3 : drift > 0 ? 5 : 16;
    course = Math.abs(v) < 3 ? h : wrap(course + wrap(h - course) * Math.min(1, dt * grip));
    const slip = wrap(h - course), sliding = !inAir && Math.abs(slip) > 0.22 && Math.abs(v) > 8;
    if (sliding) { drift += dt; v *= 1 - Math.min(0.5, Math.abs(Math.sin(slip)) * dt * 0.5); if (drift > 0.7) talk.say('drift'); } else if (Math.abs(slip) < 0.1) drift = 0;
    radio.squeal(sliding ? clamp(Math.abs(slip) * 1.2, 0.2, 1) * clamp(Math.abs(v) / SPEED, 0, 1) : 0);
    const mv = fwd(course);
    let nx = pos.x + mv.x * v * dt, nz = pos.z + mv.z * v * dt;
    const B = city.bounds;
    const hitX = nx < B.x0 || nx > B.x1, hitZ = nz < B.z0 || nz > B.z1;   // the edge of the desk
    nx = clamp(nx, B.x0, B.x1); nz = clamp(nz, B.z0, B.z1);
    if ((hitX || hitZ) && Math.abs(v) > 6) {            // the paper's edge: a soft bonk, slide along it
      v *= 0.45; liftV += 3; bump(0.6);
      if (time - bumpT > 0.4) { bumpT = time; T.sfx.backfire(); for (let i = 0; i < 4; i++) fx.puff('dust', new pc.Vec3(nx + f.x * 2, posY + 0.6, nz + f.z * 2), new pc.Vec3((Math.random() - 0.5) * 6, 3, (Math.random() - 0.5) * 6)); }
    }
    const moved = Math.hypot(nx - pos.x, nz - pos.z);
    pos.set(nx, 0, nz);
    const goal = fares.state;
    city.restack(dt, pos.x, pos.z, v < -1 ? h + Math.PI : h, goal.target && goal.km < 0.4 ? goal.sheet : null);
    // ride up onto a sheet, or drop off its edge onto the desk with a little bounce
    const under = city.at(pos.x, pos.z);
    const groundY = under ? under.y : -0.6;
    if (groundY < posY - 0.2) liftV += 2.5;
    posYV += ((groundY - posY) * 260 - posYV * 22) * dt; posY += posYV * dt;
    if (posY < groundY - 0.02) { posY = groundY; posYV = Math.max(0, posYV); }
    // a fast run over the edge of a sheet is a ramp: the taxi takes off, and the turbo makes it fly
    const speed01 = Math.min(1, Math.abs(v) / SPEED);
    if (under !== lastUnder) {
      if (air <= 0 && Math.abs(v) > SPEED * 0.48 && time - jumpT > 1.4) { jumpT = time; airV = 5 + Math.abs(v) * 0.17; liftV += 2; talk.say('jump'); }
      lastUnder = under;
    }
    if (airV || air > 0) {
      airV -= GRAVITY * dt; air += airV * dt;
      if (air <= 0) {                                      // touchdown: squash, dust all round, a thump
        const hard = clamp(-airV / 14, 0.3, 1);
        air = airV = 0; liftV -= 7 * hard; bump(0.9 * hard, 220); T.sfx.backfire();
        for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2; fx.puff('dust', new pc.Vec3(pos.x + Math.cos(a) * 1.6, posY + 0.3, pos.z + Math.sin(a) * 1.6), new pc.Vec3(Math.cos(a) * 7, 2.5, Math.sin(a) * 7), 1.2); }
      }
    }
    trip.update(dt);
    if (bigT > 0) { bigT = Math.max(0, bigT - dt); if (!bigT) radio.power(false); }
    // springs up to double size; for the last two seconds it flickers as a warning
    const sizeWant = bigT <= 0 ? 1 : bigT < 2 && Math.floor(bigT * 6) % 2 ? BIG_SIZE * 0.82 : BIG_SIZE;
    sizeV += ((sizeWant - size) * 130 - sizeV * 13) * dt; size += sizeV * dt;
    const accel = (v - vPrev) / Math.max(dt, 1e-3);

    // springs: lean into turns, nose up when accelerating, bounce on rough ground
    const rough = !inAir && (surface === BLOCK || surface === PARK) && speed01 > 0.1;
    if (rough && Math.random() < dt * 9 * speed01) liftV += 1.2 + Math.random() * 1.5;
    liftV += (-lift * 160 - liftV * 12) * dt; lift += liftV * dt;
    roll += (turn * speed01 * Math.sign(v || 1) * 7 - roll) * Math.min(1, dt * 8);
    pitch += (clamp(accel * 0.35, -7, 7) - pitch) * Math.min(1, dt * 6);
    steerA += (-turn * 24 - steerA) * Math.min(1, dt * 12);
    wheelA -= v * dt / (WHEEL_R * size);

    taxi.root.setLocalPosition(pos.x, posY + air, pos.z);
    taxi.root.setLocalScale(size, size, size);
    taxi.root.setLocalEulerAngles(0, -h * 180 / Math.PI, 0);
    taxi.body.setLocalPosition(0, Math.max(-0.12, lift * 0.25), 0);
    taxi.body.setLocalEulerAngles(pitch + clamp(airV * 0.9, -12, 12), 0, roll + (rough ? (Math.random() - 0.5) * 1.6 * speed01 : 0));
    const squash = 1 - clamp(lift * 0.05, -0.06, 0.06);
    taxi.body.setLocalScale(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash));
    taxi.wheels.forEach(w => w.setLocalEulerAngles(wheelA * 180 / Math.PI, 0, 0));
    taxi.steer.forEach(s => s.setLocalEulerAngles(0, steerA, 0));

    // engine: putt-putt and exhaust puffs, faster with speed; the odd backfire
    const busy = Math.abs(v) > 0.6 || Math.abs(turn) > 0.05 || inp.throttle > 0 || inp.reverse > 0;
    puffT -= dt;
    if (puffT <= 0) {
      const lvl = speed01;
      puffT = (busy ? 0.26 - 0.17 * lvl : 0.7) + Math.random() * 0.04;
      if (busy) T.sfx.putt(lvl);
      const ex = taxi.root.getWorldTransform().transformPoint(taxi.exhaust, new pc.Vec3());
      fx.puff('exhaust', ex, new pc.Vec3(-f.x * (2 + v * 0.2) + (Math.random() - 0.5), 1.4, -f.z * (2 + v * 0.2) + (Math.random() - 0.5)), busy ? 0.9 + lvl * 0.5 : 0.6, 0.8);
      if (busy && Math.random() < 0.02) T.sfx.backfire();
    }
    flameT -= dt;
    if (burning && flameT <= 0) {
      flameT = 0.03;
      const ex = taxi.root.getWorldTransform().transformPoint(taxi.exhaust, new pc.Vec3());
      fx.puff(Math.random() < 0.35 ? 'spark' : 'flame', ex, new pc.Vec3(f.x * v * 0.45 + (Math.random() - 0.5) * 3, 0.8 + Math.random(), f.z * v * 0.45 + (Math.random() - 0.5) * 3), 1.3, 0.32);
      shake = Math.max(shake, 0.12);
    }
    if (sliding && Math.random() < dt * 26) fx.puff('exhaust', new pc.Vec3(pos.x - f.x * 1.6, posY + 0.3, pos.z - f.z * 1.6), new pc.Vec3((Math.random() - 0.5) * 3, 1.5, (Math.random() - 0.5) * 3), 1.3, 0.7);   // tyre smoke
    // the ground answers: dust on the blocks and parks, splashes in the river, ink skids on hard turns
    if (speed01 > 0.25 && !inAir) {
      const back = new pc.Vec3(pos.x - f.x * 1.6, posY + 0.4, pos.z - f.z * 1.6);
      if (rough && Math.random() < dt * 14 * speed01) fx.puff('dust', back, new pc.Vec3(-f.x * 3 + (Math.random() - 0.5) * 3, 2.5, -f.z * 3 + (Math.random() - 0.5) * 3), 1.1);
      if (surface === WATER && Math.random() < dt * 30 * speed01) {
        const side = Math.random() < 0.5 ? -1 : 1;
        fx.puff('splash', new pc.Vec3(pos.x + Math.cos(h) * side * 1.2, posY + 0.3, pos.z + Math.sin(h) * side * 1.2), new pc.Vec3(Math.cos(h) * side * 5 + (Math.random() - 0.5) * 2, 8 + Math.random() * 4, Math.sin(h) * side * 5 + (Math.random() - 0.5) * 2), 0.9, 0.6);
      }
    }
    if (!inAir && (sliding || (Math.abs(turn) > 0.6 && speed01 > 0.6) || (accel < -40 && speed01 > 0.4))) city.skid(pos.x - f.x * 1.3, pos.z - f.z * 1.3, h, clamp(speed01, 0.4, 1));

    // camera: its yaw chases the heading (critically damped), so the map turns under the taxi
    const om = 4.2;
    camYawV += (om * om * wrap(h - camYaw) - 2 * om * camYawV) * dt;
    camYaw = wrap(camYaw + camYawV * dt);
    const lead = clamp(v, -REVERSE, SPEED * 1.4) * 0.32;
    cam.camera!.fov += ((burning ? 31 : 25) - cam.camera!.fov) * Math.min(1, dt * (burning ? 5 : 3));     // turbo widens the view
    look.set(pos.x + f.x * lead, posY + 1.2 + air * 0.35, pos.z + f.z * lead);
    const far = dist * (1 + (size - 1) * 0.3);                // step back a little for the giant
    camPos.set(look.x - Math.sin(camYaw) * far * Math.cos(PITCH), look.y + far * Math.sin(PITCH), look.z + Math.cos(camYaw) * far * Math.cos(PITCH));
    cam.setPosition(camPos);
    cam.lookAt(look);
    shake *= Math.exp(-dt * 6);
    if (shake > 0.01 && !calm) cam.translateLocal(Math.sin(time * 71) * shake * 0.9, Math.sin(time * 93 + 1) * shake * 0.9, 0);
    tmpQ.copy(cam.getRotation());

    city.update(dt, pos.x, pos.z);
    props.update(dt, pos.x, pos.z, camYaw, time);
    fares.update(dt, pos.x, pos.z, moved, camYaw, time);
    const hit = traffic.update(dt, pos.x, pos.z, v, air, size, camYaw, tmpQ, time);
    if (hit) {
      hitT = time;
      if (size > 1.4) v *= 0.9;                              // the giant ploughs on
      else { pos.x += hit.nx * 1.2; pos.z += hit.nz * 1.2; v *= -0.35; liftV += 4; }
      bump(hit.bus ? 1 : 0.8, 260); T.sfx.backfire(); talk.say(hit.bus ? 'bus' : 'crash');
      for (let i = 0; i < 8; i++) fx.puff(i % 2 ? 'spark' : 'dust', new pc.Vec3(hit.x, posY + 1, hit.z), new pc.Vec3((Math.random() - 0.5) * 12, 4 + Math.random() * 5, (Math.random() - 0.5) * 12), 1);
    }
    if (mushrooms.update(dt, pos.x, pos.z, 2.6 + size, time)) {
      bigT = BIG_TIME; if (T.prefs.trip) trip.start(TRIP_TIME); radio.power(true); bump(0.5, 300); burst(18, 8); talk.shout('It’s-a me, Mario!'); bigSaid = false;
      T.track('game_mushroom', { sheet: under ? under.s.name : '' });
      T.toast(`🍄 Џиновско такси! ${BIG_TIME} секунди`);
    }
    collect.update(dt, pos.x, pos.z, camYaw, time);
    lamps.update(dt, pos.x, pos.z, dark, tmpQ);
    fx.update(dt, tmpQ);
    phase = (phase + dt / DAY) % 1; dark = darkness(phase);
    if (Math.abs(dark - shownDark) > 0.015 || (dark !== shownDark && (dark === 0 || dark === 1))) { shownDark = dark; applyLight(dark); }

    // HUD
    const st = fares.state, riding = st.phase === 'ride';
    hud.setMeter(st.meter, st.fares, st.total, riding);
    hud.setStatus(st.phase === 'pickup' ? '📍 Земи го патникот кај црвената игла' : riding ? `🏁 До ${st.dest} · ${st.km.toFixed(1)} km · ${st.left > 0 ? `😊 ${Math.ceil(st.left)} с` : '😠 доцниме'}` : '✓ Платено!');
    hud.setPlace(under ? under.s.id : null, under ? under.s.name : 'Меѓу мапите');
    hud.speed(burning ? 1 : speed01 * sm);
    hud.turbo(turbo, burning);
    const secs = Math.ceil(st.shiftLeft);
    hud.chips({
      shift: st.shift === 'on' ? `⏱ ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : '', urgent: st.shift === 'on' && secs <= 20,
      combo: st.combo && st.shift !== 'over' ? `⚡ ×${comboMul(st.combo + 1)}${st.phase === 'pickup' ? ` · ${Math.ceil(st.comboLeft)} с` : ''}` : '', big: bigT > 0 ? `🍄 ${Math.ceil(bigT)} с` : '', marks: `✍️ ${collect.found}/${collect.total}`,
      clock: `${dark > 0.5 ? '🌙' : '☀️'} ${clock(phase)}`, radio: radio.on,
    });
    // what the passenger makes of all this
    if (riding && !parked) {
      if (!bigSaid && bigT < BIG_TIME - 3) { bigSaid = true; talk.say('big'); }
      awayT = st.km > lastKm + 1e-4 && speed01 > 0.3 ? awayT + dt : 0;
      if (awayT > 4) { if (talk.say('wrong')) awayT = 0; }
      else if (st.left <= 0) talk.say('late');
      else if (!under) talk.say('desk');
      else if (surface === WATER && speed01 > 0.1) talk.say('water');
      else if (surface === BLOCK && speed01 > 0.3 && Math.random() < dt * 0.3) talk.say('block');
    }
    lastKm = st.km;
    cam.camera!.worldToScreen(new pc.Vec3(pos.x, posY + air + 4.2 * size, pos.z), screen);
    talk.update(dt, screen.x, screen.y, riding);
    if (st.target) {
      cam.camera!.worldToScreen(new pc.Vec3(st.target.x, 3, st.target.z), screen);
      const W = window.innerWidth, H = window.innerHeight, m = 56, bottom = touchPads ? 150 : 0;
      const inView = screen.z > 0 && screen.x > m && screen.x < W - m && screen.y > m + 90 && screen.y < H - m - 60 - bottom;
      if (inView) hud.arrow(0, 0, 0, false, riding);
      else {
        const cx = W / 2, cy = H / 2;
        let dx = screen.x - cx, dy = screen.y - cy;
        if (screen.z < 0) { dx = -dx; dy = -dy; }
        const a = Math.atan2(dy, dx);
        const k = Math.min((W / 2 - m) / Math.max(1e-3, Math.abs(dx)), (dy < 0 ? H / 2 - m - 90 : H / 2 - m - 70 - bottom) / Math.max(1e-3, Math.abs(dy)));
        hud.arrow(cx + dx * k - 22, cy + dy * k - 22, a, true, riding);
      }
    } else hud.arrow(0, 0, 0, false, false);
  });

  // debugging hook for the browser console and tests
  (window as any).__ludoDrive = {
    get state() { return { x: pos.x, z: pos.z, y: posY, h, v, camYaw, surface: SURFACE_NAMES[surface], trip: trip.level, size, bigT, mushrooms: mushrooms.spots, turbo, burning, air, drift, dark, hitT, time, lamps: lamps.lit, traffic: { ...traffic.counts }, talk: talk.text, marks: collect.found, sheet: city.at(pos.x, pos.z)?.s.name ?? null, tier, props: props.count, fullScans: city.sheets.filter(c => c.full).map(c => c.s.name), fares: { ...fares.state, sheet: fares.state.sheet?.s.name, target: fares.state.target && [fares.state.target.x, fares.state.target.z] } }; },
    teleport(x: number, z: number, heading = h) { pos.set(x, 0, z); h = course = camYaw = heading; lastUnder = city.at(x, z); },
    /** Run the game forward without drawing (background tabs draw too few frames to test with). */
    tick(seconds: number) { for (let i = 0; i < seconds * 60 && !stopped; i++) app.fire('update', 1 / 60); },
    setPhase(p: number) { phase = p; },
    endShift() { fares.state.shiftLeft = 0.01; fares.state.left = Math.min(fares.state.left, 0.01); },
    input, collect, city,
  };

  app.start();
  hud.loading(null);
  T.track('game_drive_start', { sheet: sheet.name, quality: tier });
  T.toast(touchPads ? '🔥 турбо · ⤴ скок · Р рачна за дрифт · волан лево/десно' : '↑ ↓ ← → вози · Shift турбо · Space рачна (дрифт) · J скок · H сирена · R радио · Esc излез');
  canvas.focus?.();

  function stop(viaUi: boolean) {
    if (stopped) return;
    stopped = true;
    const st = fares.state;
    T.track('game_drive_end', { sheet: sheet.name, fares: st.fares, denari: st.total, seconds: Math.round((performance.now() - t0) / 1000) });
    if (st.fares) T.toast(`🚕 Смената заврши: ${st.fares} ${st.fares === 1 ? 'возење' : 'возења'}, ${st.total} ден`);
    input.destroy(); radio.destroy(); talk.destroy(); trip.destroy();
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('popstate', onPop);
    if (viaUi && history.state?.ludoDrive) history.back();
    fares.destroy(); collect.destroy(); mushrooms.destroy(); lamps.destroy(); traffic.destroy(); fx.destroy(); props.destroy(); taxi.destroy(); city.destroy();
    frame?.destroy();
    app.destroy();
    resetInk();
    hud.destroy();
    document.body.classList.remove('drive-on');
    delete (window as any).__ludoDrive;
    opts.onExit?.();
  }

  return { stop: () => stop(true) };
}
