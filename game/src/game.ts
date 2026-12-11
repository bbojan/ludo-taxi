// „Вози“: drive the cartoon taxi over the driver's own drawing. Isometric camera behind the car whose yaw follows
// the heading, so the sheet turns under a taxi that always points up the screen. Tank controls.
import * as pc from 'playcanvas';
import type { StartOptions } from './types';
import { buildHud, type Control, type Analog } from './hud';
import { buildTaxi, WHEEL_R } from './taxi';
import { buildCity } from './city';
import { buildProps } from './props';
import { buildFx } from './fx';
import { buildFares } from './fares';
import { SPEED_MUL, SURFACE_NAMES, ROAD, WATER, PARK, BLOCK, type Surface } from './surface';
import { resetInk } from './toon';

const SPEED = 26, REVERSE = 11, TURN = 2.5;        // world units / s (1 unit = 10 m of Skopje; the toy taxi is drawn big), rad / s
const PITCH = 42 * Math.PI / 180;                    // camera pitch: iso-ish
const KEYS: Record<string, Control> = {
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
};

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
  const night = () => T.night;

  // ---------- DOM, input ----------
  const controls = new Set<Control>();
  let stopped = false;
  const analog: Analog = { steer: 0, active: false };
  const hud = buildHud(sheet.id, sheet.name, controls, analog, () => stop(true), () => honk());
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
    hud.destroy(); document.body.classList.remove('drive-on');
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
  const city = await buildCity(device, scene, T, sheet, night());
  const here = city.sheets.find(c => c.s === sheet)!;
  const taxi = buildTaxi(device, scene);
  const props = buildProps(device, scene, city, tier === 'high' ? 30 : 12);
  const fx = buildFx(device, scene, tier === 'high' ? 70 : 36);
  const [su, sv] = here.surf.random(ROAD, (u, v) => {
    const p = city.toWorld(here, u, v);
    return Math.hypot(u - 0.5, v - 0.5) < 0.3 && city.at(p.x, p.z) === here;
  });
  const start = city.toWorld(here, su, sv);
  const fares = buildFares(device, scene, city, night, start.x, start.z, {
    pickup(line) { T.sfx.honk(); T.toast(`🧍 „${line}“`); },
    dropoff(line, f) { T.sfx.backfire(); T.toast(`💰 ${f} ден · „${line}“`); for (let i = 0; i < 12; i++) fx.puff('spark', new pc.Vec3(pos.x, posY + 1.5, pos.z), new pc.Vec3((Math.random() - 0.5) * 10, 7 + Math.random() * 6, (Math.random() - 0.5) * 10), 0.9, 0.9); },
  });

  const applyNight = (on: boolean) => {
    app.scene.ambientLight = on ? new pc.Color(0.3, 0.34, 0.52) : new pc.Color(0.64, 0.62, 0.6);
    sun.light!.intensity = on ? 0.2 : 1.0;
    sun.light!.color = on ? new pc.Color(0.6, 0.7, 1) : new pc.Color(1, 0.97, 0.9);
    taxi.setNight(on); city.setNight(on); props.setNight(on); fx.setNight(on);
    if (frame) {
      frame.bloom.intensity = on ? 0.04 : 0.008;
      frame.grading.saturation = on ? 0.85 : 1.1;
      frame.grading.contrast = on ? 1.1 : 1.05;
      frame.grading.brightness = on ? 0.95 : 1.02;
      frame.grading.tint = on ? new pc.Color(0.8, 0.86, 1) : new pc.Color(1, 0.98, 0.94);
      frame.vignette.intensity = on ? 0.55 : 0.32;
      frame.update();
    }
  };
  applyNight(night());

  // ---------- state ----------
  const pos = new pc.Vec3(start.x, 0, start.z);
  let posY = here.y, posYV = 0;
  let h = 0, v = 0, sm = 1, camYaw = 0, camYawV = 0, dist = window.innerHeight > window.innerWidth * 1.2 ? 74 : 54, wheelA = 0;
  let roll = 0, pitch = 0, lift = 0, liftV = 0, steerA = 0, turnS = 0;
  let puffT = 0, honkT = 0, bumpT = 0, time = 0, surface: Surface = ROAD;
  let frames = 0, slowFrames = 0;

  const fwd = (a: number) => new pc.Vec3(Math.sin(a), 0, -Math.cos(a));
  const tmpQ = new pc.Quat();

  function honk() { if (time - honkT > 0.35) { honkT = time; T.sfx.honk(); } }

  // ---------- keyboard, wheel, pinch ----------
  const onKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const c = KEYS[e.code];
    if (e.type === 'keydown') {
      if (e.key === 'Escape') { e.preventDefault(); stop(true); }
      else if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) honk(); }
      else if (c) { e.preventDefault(); controls.add(c); }
      else if (e.key === '+' || e.key === '=') dist = clamp(dist / 1.2, 34, 150);
      else if (e.key === '-' || e.key === '_') dist = clamp(dist * 1.2, 34, 150);
    } else if (c) controls.delete(c);
    e.stopImmediatePropagation();
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  const onBlur = () => controls.clear();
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
    const up = controls.has('up'), down = controls.has('down');
    // steering: keys are full lock, the touch wheel is analog (a gentle curve so small moves stay precise);
    // either way the turn eases in and out over a moment instead of snapping
    const keyTurn = (controls.has('right') ? 1 : 0) - (controls.has('left') ? 1 : 0);
    const turnWant = analog.active ? Math.sign(analog.steer) * Math.abs(analog.steer) ** 1.4 : keyTurn;
    turnS += (turnWant - turnS) * Math.min(1, dt * (turnWant ? 9 : 12));
    if (Math.abs(turnS) < 0.01 && !turnWant) turnS = 0;
    const turn = turnS;
    surface = city.surface(pos.x, pos.z);
    sm += (SPEED_MUL[surface] - sm) * Math.min(1, dt * 5);
    const want = up ? SPEED * sm : down ? -REVERSE * sm : 0;
    const vPrev = v;
    v += (want - v) * Math.min(1, dt * (want ? 2.2 : 3.4));
    if (Math.abs(v) < 0.05 && !want) v = 0;
    h = wrap(h + turn * TURN * (0.7 + 0.3 * Math.min(1, Math.abs(v) / 6)) * dt * (v < -0.5 ? -1 : 1));   // a bit slower turning on the spot
    const f = fwd(h);
    let nx = pos.x + f.x * v * dt, nz = pos.z + f.z * v * dt;
    const B = city.bounds;
    const hitX = nx < B.x0 || nx > B.x1, hitZ = nz < B.z0 || nz > B.z1;   // the edge of the desk
    nx = clamp(nx, B.x0, B.x1); nz = clamp(nz, B.z0, B.z1);
    if ((hitX || hitZ) && Math.abs(v) > 6) {            // the paper's edge: a soft bonk, slide along it
      v *= 0.45; liftV += 3;
      if (time - bumpT > 0.4) { bumpT = time; T.sfx.backfire(); for (let i = 0; i < 4; i++) fx.puff('dust', new pc.Vec3(nx + f.x * 2, posY + 0.6, nz + f.z * 2), new pc.Vec3((Math.random() - 0.5) * 6, 3, (Math.random() - 0.5) * 6)); }
    }
    const moved = Math.hypot(nx - pos.x, nz - pos.z);
    pos.set(nx, 0, nz);
    // ride up onto a sheet, or drop off its edge onto the desk with a little bounce
    const under = city.at(pos.x, pos.z);
    const groundY = under ? under.y : -0.6;
    if (groundY < posY - 0.2) liftV += 2.5;
    posYV += ((groundY - posY) * 260 - posYV * 22) * dt; posY += posYV * dt;
    if (posY < groundY - 0.02) { posY = groundY; posYV = Math.max(0, posYV); }
    const accel = (v - vPrev) / Math.max(dt, 1e-3);
    const speed01 = Math.abs(v) / SPEED;

    // springs: lean into turns, nose up when accelerating, bounce on rough ground
    const rough = (surface === BLOCK || surface === PARK) && speed01 > 0.1;
    if (rough && Math.random() < dt * 9 * speed01) liftV += 1.2 + Math.random() * 1.5;
    liftV += (-lift * 160 - liftV * 12) * dt; lift += liftV * dt;
    roll += (turn * speed01 * Math.sign(v || 1) * 7 - roll) * Math.min(1, dt * 8);
    pitch += (clamp(accel * 0.35, -7, 7) - pitch) * Math.min(1, dt * 6);
    steerA += (-turn * 24 - steerA) * Math.min(1, dt * 12);
    wheelA -= v * dt / WHEEL_R;

    taxi.root.setLocalPosition(pos.x, posY, pos.z);
    taxi.root.setLocalEulerAngles(0, -h * 180 / Math.PI, 0);
    taxi.body.setLocalPosition(0, Math.max(-0.12, lift * 0.25), 0);
    taxi.body.setLocalEulerAngles(pitch, 0, roll + (rough ? (Math.random() - 0.5) * 1.6 * speed01 : 0));
    const squash = 1 - clamp(lift * 0.05, -0.06, 0.06);
    taxi.body.setLocalScale(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash));
    taxi.wheels.forEach(w => w.setLocalEulerAngles(wheelA * 180 / Math.PI, 0, 0));
    taxi.steer.forEach(s => s.setLocalEulerAngles(0, steerA, 0));

    // engine: putt-putt and exhaust puffs, faster with speed; the odd backfire
    const busy = Math.abs(v) > 0.6 || Math.abs(turn) > 0.05 || up || down;
    puffT -= dt;
    if (puffT <= 0) {
      const lvl = speed01;
      puffT = (busy ? 0.26 - 0.17 * lvl : 0.7) + Math.random() * 0.04;
      if (busy) T.sfx.putt(lvl);
      const ex = taxi.root.getWorldTransform().transformPoint(taxi.exhaust, new pc.Vec3());
      fx.puff('exhaust', ex, new pc.Vec3(-f.x * (2 + v * 0.2) + (Math.random() - 0.5), 1.4, -f.z * (2 + v * 0.2) + (Math.random() - 0.5)), busy ? 0.9 + lvl * 0.5 : 0.6, 0.8);
      if (busy && Math.random() < 0.02) T.sfx.backfire();
    }
    // the ground answers: dust on the blocks and parks, splashes in the river, ink skids on hard turns
    if (speed01 > 0.25) {
      const back = new pc.Vec3(pos.x - f.x * 1.6, posY + 0.4, pos.z - f.z * 1.6);
      if (rough && Math.random() < dt * 14 * speed01) fx.puff('dust', back, new pc.Vec3(-f.x * 3 + (Math.random() - 0.5) * 3, 2.5, -f.z * 3 + (Math.random() - 0.5) * 3), 1.1);
      if (surface === WATER && Math.random() < dt * 30 * speed01) {
        const side = Math.random() < 0.5 ? -1 : 1;
        fx.puff('splash', new pc.Vec3(pos.x + Math.cos(h) * side * 1.2, posY + 0.3, pos.z + Math.sin(h) * side * 1.2), new pc.Vec3(Math.cos(h) * side * 5 + (Math.random() - 0.5) * 2, 8 + Math.random() * 4, Math.sin(h) * side * 5 + (Math.random() - 0.5) * 2), 0.9, 0.6);
      }
    }
    if ((Math.abs(turn) > 0.6 && speed01 > 0.6) || (accel < -40 && speed01 > 0.4)) city.skid(pos.x - f.x * 1.3, pos.z - f.z * 1.3, h, clamp(speed01, 0.4, 1));

    // camera: its yaw chases the heading (critically damped), so the map turns under the taxi
    const om = 4.2;
    camYawV += (om * om * wrap(h - camYaw) - 2 * om * camYawV) * dt;
    camYaw = wrap(camYaw + camYawV * dt);
    const lead = clamp(v, -REVERSE, SPEED) * 0.32;
    look.set(pos.x + f.x * lead, posY + 1.2, pos.z + f.z * lead);
    camPos.set(look.x - Math.sin(camYaw) * dist * Math.cos(PITCH), look.y + dist * Math.sin(PITCH), look.z + Math.cos(camYaw) * dist * Math.cos(PITCH));
    cam.setPosition(camPos);
    cam.lookAt(look);
    tmpQ.copy(cam.getRotation());

    city.update(dt, pos.x, pos.z);
    props.update(dt, pos.x, pos.z, camYaw, time);
    fares.update(dt, pos.x, pos.z, moved, camYaw, time);
    fx.update(dt, tmpQ);

    // HUD
    const st = fares.state, riding = st.phase === 'ride';
    hud.setMeter(st.meter, st.fares, st.total, riding);
    hud.setStatus(st.phase === 'pickup' ? '📍 Земи го патникот кај црвената игла' : riding ? `🏁 До ${st.dest} · ${st.km.toFixed(1)} km` : '✓ Платено!');
    hud.setPlace(under ? under.s.id : null, under ? under.s.name : 'Меѓу мапите');
    hud.speed(speed01 * sm);
    if (st.target) {
      cam.camera!.worldToScreen(new pc.Vec3(st.target.x, 3, st.target.z), screen);
      const W = window.innerWidth, H = window.innerHeight, m = 56, bottom = touchPads ? 110 : 0;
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
    get state() { return { x: pos.x, z: pos.z, y: posY, h, v, camYaw, surface: SURFACE_NAMES[surface], sheet: city.at(pos.x, pos.z)?.s.name ?? null, tier, props: props.count, fullScans: city.sheets.filter(c => c.full).map(c => c.s.name), fares: { ...fares.state, target: fares.state.target && [fares.state.target.x, fares.state.target.z] } }; },
    teleport(x: number, z: number) { pos.set(x, 0, z); },
    controls, analog,
  };

  app.start();
  hud.loading(null);
  T.track('game_drive_start', { sheet: sheet.name, quality: tier });
  T.toast('↑ ↓ ← → или W A S D · Space сирена · Esc излез');
  canvas.focus?.();

  function stop(viaUi: boolean) {
    if (stopped) return;
    stopped = true;
    const st = fares.state;
    T.track('game_drive_end', { sheet: sheet.name, fares: st.fares, denari: st.total, seconds: Math.round((performance.now() - t0) / 1000) });
    if (st.fares) T.toast(`🚕 Смената заврши: ${st.fares} ${st.fares === 1 ? 'возење' : 'возења'}, ${st.total} ден`);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKey, true);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('popstate', onPop);
    if (viaUi && history.state?.ludoDrive) history.back();
    fares.destroy(); fx.destroy(); props.destroy(); taxi.destroy(); city.destroy();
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
