// One set of driving inputs from three sources: keyboard, touch (the HUD writes into `touch`) and gamepads
// (standard mapping, polled every frame). Values are merged: whichever says more wins.

export interface TouchInput { gas: boolean; reverse: boolean; steer: number; steering: boolean; turbo: boolean; handbrake: boolean }

export interface DriveInput {
  throttle: number;    // 0..1 forward
  reverse: number;     // 0..1 brake / reverse
  steer: number;       // -1..1
  analogSteer: boolean;  // steer came from a stick / the touch wheel (no easing curve on top)
  turbo: boolean;
  handbrake: boolean;
}

export type Edge = 'honk' | 'radio' | 'exit' | 'zoomIn' | 'zoomOut' | 'confirm' | 'jump';

const KEYMAP: Record<string, keyof typeof keyState> = {
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ShiftLeft: 'turbo', ShiftRight: 'turbo', Space: 'handbrake',
};
const keyState = { up: false, down: false, left: false, right: false, turbo: false, handbrake: false };

export interface Input {
  touch: TouchInput;
  read(): DriveInput;
  /** One-shot presses since the last frame (horn, radio, exit, zoom). */
  edges(): Edge[];
  readonly gamepad: string | null;
  /** Shake the gamepad, or buzz the phone. */
  rumble(strength: number, ms: number): void;
  clear(): void;
  destroy(): void;
}

export function buildInput(onGamepad: (name: string | null) => void): Input {
  const touch: TouchInput = { gas: false, reverse: false, steer: 0, steering: false, turbo: false, handbrake: false };
  const keys = { ...keyState };
  let pending: Edge[] = [];

  const onKey = (e: KeyboardEvent) => {
    if (e.type === 'keydown' && (e.metaKey || e.ctrlKey || e.altKey)) return;   // releases always count, or keys would stick
    const k = KEYMAP[e.code];
    if (e.type === 'keydown') {
      if (k) { e.preventDefault(); keys[k] = true; }
      else if (!e.repeat) {
        if (e.key === 'Escape') { e.preventDefault(); pending.push('exit'); }
        else if (e.code === 'KeyH') pending.push('honk');
        else if (e.code === 'KeyJ') pending.push('jump');
        else if (e.code === 'KeyR') pending.push('radio');
        else if (e.key === '+' || e.key === '=') pending.push('zoomIn');
        else if (e.key === '-' || e.key === '_') pending.push('zoomOut');
      }
    } else if (k) keys[k] = false;
    e.stopImmediatePropagation();          // the main map never sees keys while the game is open
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);

  // gamepads (standard mapping): RT gas, LT brake/reverse, left stick or d-pad steer,
  // A turbo, B handbrake, X horn, Y radio, RB jump, Back/View exit,
  // right stick up/down zoom
  let padName: string | null = null;
  const prevButtons: boolean[] = [];
  let prevZoom = 0;
  const onConnect = () => poll();
  window.addEventListener('gamepadconnected', onConnect);
  window.addEventListener('gamepaddisconnected', onConnect);
  function pad(): Gamepad | null {
    const list = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const g of list) if (g && g.connected) return g;
    return null;
  }
  function poll(): Gamepad | null {
    const g = pad();
    const name = g ? g.id.replace(/\s*\(.*$/, '').slice(0, 40) || 'Gamepad' : null;
    if (name !== padName) { padName = name; onGamepad(name); }
    return g;
  }
  const btn = (g: Gamepad, i: number) => !!g.buttons[i] && (g.buttons[i].pressed || g.buttons[i].value > 0.5);
  const val = (g: Gamepad, i: number) => g.buttons[i] ? Math.max(g.buttons[i].value, g.buttons[i].pressed ? 1 : 0) : 0;

  return {
    touch,
    get gamepad() { return padName; },
    read() {
      const g = poll();
      let throttle = keys.up || touch.gas ? 1 : 0;
      let reverse = keys.down || touch.reverse ? 1 : 0;
      let steer = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
      let analogSteer = false;
      let turbo = keys.turbo || touch.turbo, handbrake = keys.handbrake || touch.handbrake;
      if (touch.steering) { steer = touch.steer; analogSteer = true; }
      if (g) {
        throttle = Math.max(throttle, val(g, 7), btn(g, 12) ? 1 : 0);
        reverse = Math.max(reverse, val(g, 6), btn(g, 13) ? 1 : 0);
        const ax = g.axes[0] ?? 0, stick = Math.abs(ax) > 0.15 ? Math.sign(ax) * (Math.abs(ax) - 0.15) / 0.85 : 0;
        const dpad = (btn(g, 15) ? 1 : 0) - (btn(g, 14) ? 1 : 0);
        if (Math.abs(stick) > Math.abs(steer)) { steer = stick; analogSteer = true; }
        if (dpad) steer = dpad;
        turbo = turbo || btn(g, 0);
        handbrake = handbrake || btn(g, 1);
        const edges: [number, Edge][] = [[0, 'confirm'], [2, 'honk'], [3, 'radio'], [8, 'exit'], [5, 'jump']];
        for (const [i, e] of edges) { const b = btn(g, i); if (b && !prevButtons[i]) pending.push(e); prevButtons[i] = b; }
        const ry = g.axes[3] ?? 0, zoom = ry < -0.6 ? -1 : ry > 0.6 ? 1 : 0;      // one step per flick
        if (zoom && zoom !== prevZoom) pending.push(zoom < 0 ? 'zoomIn' : 'zoomOut');
        prevZoom = zoom;
      }
      return { throttle, reverse, steer: Math.max(-1, Math.min(1, steer)), analogSteer, turbo, handbrake };
    },
    edges() { const e = pending; pending = []; return e; },
    rumble(strength, ms) {
      const act = (pad() as any)?.vibrationActuator;
      if (act?.playEffect) act.playEffect('dual-rumble', { duration: ms, strongMagnitude: strength, weakMagnitude: strength * 0.6 }).catch(() => {});
      else if (window.matchMedia('(pointer: coarse)').matches) navigator.vibrate?.(Math.round(ms * strength * 0.5));
    },
    clear() {
      for (const k of Object.keys(keys) as (keyof typeof keys)[]) keys[k] = false;
      Object.assign(touch, { gas: false, reverse: false, steer: 0, steering: false, turbo: false, handbrake: false });
    },
    destroy() {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
      window.removeEventListener('gamepadconnected', onConnect);
      window.removeEventListener('gamepaddisconnected', onConnect);
    },
  };
}
