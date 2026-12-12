// Hand-drawn art made in a 2D canvas at start-up, in the felt-tip palette of the scans: no image files to load.
import * as pc from 'playcanvas';

export const PAL = {
  ink: '#2a2622', taxi: '#f7c600', paper: '#fffdf6', road: '#f3d21d', green: '#62b04a', green2: '#3f8a35',
  brown: '#a0522d', roof: '#c8472d', pink: '#e27aa8', blue: '#5aa7d8', glass: '#bfe3f2', kraft: '#a8875c',
};

type Draw = (x: CanvasRenderingContext2D, w: number, h: number) => void;

export function canvas(w: number, h: number, draw: Draw): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d')!;
  x.lineJoin = 'round'; x.lineCap = 'round';
  draw(x, w, h);
  return c;
}

export function texture(device: pc.GraphicsDevice, src: HTMLCanvasElement | HTMLImageElement, opts: { repeat?: boolean; srgb?: boolean; mipmaps?: boolean; name?: string } = {}): pc.Texture {
  const t = new pc.Texture(device, {
    name: opts.name,
    width: src.width, height: src.height,
    format: opts.srgb === false ? pc.PIXELFORMAT_RGBA8 : pc.PIXELFORMAT_SRGBA8,
    mipmaps: opts.mipmaps ?? true,
    minFilter: (opts.mipmaps ?? true) ? pc.FILTER_LINEAR_MIPMAP_LINEAR : pc.FILTER_LINEAR,
    magFilter: pc.FILTER_LINEAR,
    addressU: opts.repeat ? pc.ADDRESS_REPEAT : pc.ADDRESS_CLAMP_TO_EDGE,
    addressV: opts.repeat ? pc.ADDRESS_REPEAT : pc.ADDRESS_CLAMP_TO_EDGE,
    anisotropy: 8,
  });
  t.setSource(src);
  return t;
}

// A wobbly felt-tip outline: closed path through points with a little jitter, filled then inked.
function blob(x: CanvasRenderingContext2D, cx: number, cy: number, r: number, bumps: number, fill: string, lw: number, rnd: () => number): void {
  x.beginPath();
  const n = bumps * 4;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rr = r * (1 + 0.12 * Math.sin(a * bumps) + (rnd() - 0.5) * 0.05);
    const px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr;
    i ? x.lineTo(px, py) : x.moveTo(px, py);
  }
  x.closePath();
  x.fillStyle = fill; x.fill();
  x.strokeStyle = PAL.ink; x.lineWidth = lw; x.stroke();
}

export function seeded(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** A felt-tip tree, 128×160: brown trunk, lumpy crown with darker hatching. */
export function treeArt(seed: number): HTMLCanvasElement {
  const rnd = seeded(seed);
  const greens = [[PAL.green, PAL.green2], ['#7cc35a', '#4f9a3c'], ['#58a85a', '#2f7a3a']][seed % 3];
  return canvas(128, 160, (x) => {
    x.fillStyle = PAL.brown; x.strokeStyle = PAL.ink; x.lineWidth = 6;
    x.beginPath(); x.moveTo(56, 156); x.lineTo(60, 92); x.lineTo(70, 92); x.lineTo(74, 156); x.closePath(); x.fill(); x.stroke();
    blob(x, 64, 66, 48, 5 + (seed % 3), greens[0], 7, rnd);
    x.save(); x.beginPath(); x.arc(64, 66, 44, 0, Math.PI * 2); x.clip();
    x.strokeStyle = greens[1]; x.lineWidth = 3.5;
    for (let i = 0; i < 9; i++) { const y = 60 + i * 7; x.beginPath(); x.moveTo(30 + i * 3, y); x.lineTo(100 - i * 2, y - 26); x.stroke(); }
    x.restore();
    x.fillStyle = 'rgba(255,255,255,.55)'; x.beginPath(); x.ellipse(48, 44, 12, 7, -0.5, 0, Math.PI * 2); x.fill();
  });
}

/** A small house, 128×128, front on, in one of a few colours. */
export function houseArt(seed: number): HTMLCanvasElement {
  const walls = ['#f4e3c1', '#f6d3c2', '#e9eef2', '#f2e6a6'], roofs = [PAL.roof, '#9b4a2a', '#c8372d', '#7a5a8c'];
  const wall = walls[seed % walls.length], roof = roofs[(seed >> 2) % roofs.length];
  return canvas(128, 128, (x) => {
    x.strokeStyle = PAL.ink; x.lineWidth = 6;
    x.fillStyle = wall; x.beginPath(); x.rect(20, 56, 88, 68); x.fill(); x.stroke();
    x.fillStyle = roof; x.beginPath(); x.moveTo(10, 60); x.lineTo(64, 12); x.lineTo(118, 60); x.closePath(); x.fill(); x.stroke();
    x.strokeStyle = 'rgba(42,38,34,.35)'; x.lineWidth = 3;
    for (let i = 0; i < 4; i++) { x.beginPath(); x.moveTo(30 + i * 18, 54); x.lineTo(52 + i * 10, 26); x.stroke(); }
    x.strokeStyle = PAL.ink; x.lineWidth = 5;
    x.fillStyle = PAL.glass; x.beginPath(); x.rect(30, 70, 22, 20); x.fill(); x.stroke(); x.beginPath(); x.rect(76, 70, 22, 20); x.fill(); x.stroke();
    x.fillStyle = PAL.brown; x.beginPath(); x.rect(54, 92, 20, 32); x.fill(); x.stroke();
  });
}

/** A waving passenger, 96×160; `up` raises the waving arm. */
export function personArt(seed: number, up: boolean): HTMLCanvasElement {
  const shirts = ['#e25b45', '#3d7cc9', '#8d5bc7', '#e2884a', '#2f9a7a'], shirt = shirts[seed % shirts.length];
  return canvas(96, 160, (x) => {
    x.strokeStyle = PAL.ink; x.lineWidth = 6;
    x.beginPath(); x.moveTo(40, 112); x.lineTo(34, 154); x.moveTo(56, 112); x.lineTo(62, 154); x.stroke();          // legs
    x.beginPath(); x.moveTo(36, 64); x.lineTo(16, 98); x.stroke();                                                    // lazy arm
    x.beginPath(); x.moveTo(60, 64); up ? x.lineTo(84, 22) : x.lineTo(88, 52); x.stroke();                           // waving arm
    x.fillStyle = shirt; x.beginPath(); x.moveTo(30, 60); x.lineTo(66, 60); x.lineTo(62, 116); x.lineTo(34, 116); x.closePath(); x.fill(); x.stroke();
    x.fillStyle = '#f2c9a0'; x.beginPath(); x.arc(48, 38, 18, 0, Math.PI * 2); x.fill(); x.stroke();
    x.fillStyle = PAL.ink; x.beginPath(); x.arc(42, 36, 2.6, 0, 7); x.arc(55, 36, 2.6, 0, 7); x.fill();
    x.lineWidth = 3; x.beginPath(); x.arc(48, 42, 7, 0.2, Math.PI - 0.2); x.stroke();
  });
}

/** A round puff with an ink rim (exhaust, dust, splash). */
export function puffArt(fill: string): HTMLCanvasElement {
  return canvas(64, 64, (x) => {
    x.fillStyle = fill; x.strokeStyle = PAL.ink; x.lineWidth = 5;
    x.beginPath(); x.arc(32, 32, 26, 0, Math.PI * 2); x.fill(); x.stroke();
    x.fillStyle = 'rgba(255,255,255,.7)'; x.beginPath(); x.arc(24, 23, 7, 0, 7); x.fill();
  });
}

/** A target ring on the ground. */
export function ringArt(color: string): HTMLCanvasElement {
  return canvas(128, 128, (x) => {
    x.strokeStyle = PAL.ink; x.lineWidth = 16; x.beginPath(); x.arc(64, 64, 52, 0, 7); x.stroke();
    x.strokeStyle = color; x.lineWidth = 9; x.beginPath(); x.arc(64, 64, 52, 0, 7); x.stroke();
    x.setLineDash([10, 12]); x.lineWidth = 4; x.strokeStyle = PAL.ink; x.beginPath(); x.arc(64, 64, 34, 0, 7); x.stroke();
  });
}

export function checkerArt(): HTMLCanvasElement {
  return canvas(128, 32, (x) => {
    for (let i = 0; i < 8; i++) for (let j = 0; j < 2; j++) { x.fillStyle = (i + j) % 2 ? PAL.ink : PAL.paper; x.fillRect(i * 16, j * 16, 16, 16); }
  });
}

export function signArt(): HTMLCanvasElement {
  return canvas(128, 56, (x) => {
    x.fillStyle = PAL.paper; x.fillRect(0, 0, 128, 56);
    x.fillStyle = PAL.ink; x.font = '900 40px system-ui, -apple-system, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText('TAXI', 64, 30);
  });
}

export function flagArt(): HTMLCanvasElement {
  return canvas(96, 128, (x) => {
    x.strokeStyle = PAL.ink; x.lineWidth = 6; x.beginPath(); x.moveTo(14, 124); x.lineTo(14, 8); x.stroke();
    x.save(); x.beginPath(); x.moveTo(16, 10); x.quadraticCurveTo(50, 0, 88, 14); x.lineTo(88, 60); x.quadraticCurveTo(50, 46, 16, 56); x.closePath(); x.clip();
    for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) { x.fillStyle = (i + j) % 2 ? PAL.ink : PAL.paper; x.fillRect(16 + i * 12, 4 + j * 14, 12, 14); }
    x.restore();
    x.beginPath(); x.moveTo(16, 10); x.quadraticCurveTo(50, 0, 88, 14); x.lineTo(88, 60); x.quadraticCurveTo(50, 46, 16, 56); x.closePath(); x.stroke();
  });
}

/** Hand-drawn water squiggles, tileable, white on transparent. */
export function rippleArt(): HTMLCanvasElement {
  const rnd = seeded(7);
  return canvas(256, 256, (x) => {
    x.strokeStyle = 'rgba(255,255,255,1)'; x.lineWidth = 4;
    for (let i = 0; i < 22; i++) {
      const cx = rnd() * 256, cy = rnd() * 256, w = 26 + rnd() * 24;
      for (const [ox, oy] of [[0, 0], [-256, 0], [256, 0], [0, -256], [0, 256]]) {
        x.beginPath();
        for (let k = 0; k <= 12; k++) { const px = cx + ox - w / 2 + (k / 12) * w, py = cy + oy + Math.sin(k / 12 * Math.PI * 2) * 4; k ? x.lineTo(px, py) : x.moveTo(px, py); }
        x.stroke();
      }
    }
  });
}

/** Kraft-paper desk, tileable. */
export function deskArt(night: boolean): HTMLCanvasElement {
  const rnd = seeded(3);
  return canvas(256, 256, (x) => {
    x.fillStyle = night ? '#2b2a33' : PAL.kraft; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2600; i++) {
      const v = rnd();
      x.fillStyle = v < 0.5 ? 'rgba(0,0,0,.06)' : 'rgba(255,255,255,.07)';
      x.fillRect(rnd() * 256, rnd() * 256, 1 + rnd() * 3, 1);
    }
  });
}

/** A soft drop shadow for the sheet lying on the desk (shadowBlur works everywhere, unlike ctx.filter). */
export function sheetShadowArt(aspect: number): HTMLCanvasElement {
  const w = 256, h = Math.round(256 * aspect), pad = 28;
  return canvas(w, h, (x) => {
    x.shadowColor = 'rgba(0,0,0,.55)'; x.shadowBlur = 22; x.shadowOffsetX = w * 4;
    x.fillStyle = '#000'; x.fillRect(pad - w * 4, pad, w - pad * 2, h - pad * 2);
  });
}

/** A walker mid-stride, 96×160; `step` swaps the legs. */
export function walkerArt(seed: number, step: boolean): HTMLCanvasElement {
  const shirts = ['#e25b45', '#3d7cc9', '#8d5bc7', '#e2884a', '#2f9a7a', '#d84f8a'], shirt = shirts[seed % shirts.length];
  const hair = ['#3b2a1e', '#c98b3c', '#1d1b18', '#8a8a8a'][seed % 4];
  return canvas(96, 160, (x) => {
    x.strokeStyle = PAL.ink; x.lineWidth = 6;
    const [a, b] = step ? [[30, 152], [64, 150]] : [[42, 154], [54, 154]];
    x.beginPath(); x.moveTo(44, 112); x.lineTo(a[0], a[1]); x.moveTo(52, 112); x.lineTo(b[0], b[1]); x.stroke();
    x.beginPath(); x.moveTo(34, 66); x.lineTo(step ? 22 : 30, 104); x.moveTo(62, 66); x.lineTo(step ? 74 : 66, 104); x.stroke();
    x.fillStyle = shirt; x.beginPath(); x.moveTo(30, 60); x.lineTo(66, 60); x.lineTo(62, 116); x.lineTo(34, 116); x.closePath(); x.fill(); x.stroke();
    x.fillStyle = '#f2c9a0'; x.beginPath(); x.arc(48, 38, 18, 0, Math.PI * 2); x.fill(); x.stroke();
    x.fillStyle = hair; x.beginPath(); x.arc(48, 32, 18, Math.PI * 1.05, Math.PI * 1.95); x.fill();
    x.fillStyle = PAL.ink; x.beginPath(); x.arc(42, 38, 2.6, 0, 7); x.arc(55, 38, 2.6, 0, 7); x.fill();
  });
}

/** A felt-tip bird, wings up or down, 96×64. */
export function birdArt(up: boolean): HTMLCanvasElement {
  return canvas(96, 64, (x) => {
    x.strokeStyle = PAL.ink; x.lineWidth = 7;
    x.beginPath();
    if (up) { x.moveTo(6, 14); x.quadraticCurveTo(28, 8, 48, 40); x.quadraticCurveTo(68, 8, 90, 14); }
    else { x.moveTo(8, 46); x.quadraticCurveTo(28, 30, 48, 36); x.quadraticCurveTo(68, 30, 88, 46); }
    x.stroke();
    x.fillStyle = PAL.ink; x.beginPath(); x.ellipse(48, 38, 8, 6, 0, 0, 7); x.fill();
  });
}

/** The driver's signature as a golden token: „МБ“. */
export function coinArt(): HTMLCanvasElement {
  return canvas(128, 128, (x) => {
    x.fillStyle = '#f7c600'; x.strokeStyle = PAL.ink; x.lineWidth = 8;
    x.beginPath(); x.arc(64, 64, 56, 0, 7); x.fill(); x.stroke();
    x.lineWidth = 3; x.strokeStyle = '#b88a00'; x.beginPath(); x.arc(64, 64, 44, 0, 7); x.stroke();
    x.fillStyle = PAL.ink; x.font = 'italic 900 50px Georgia, serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText('МБ', 64, 68);
    x.fillStyle = 'rgba(255,255,255,.75)'; x.beginPath(); x.ellipse(42, 34, 14, 7, -0.6, 0, 7); x.fill();
  });
}

/** A speech-bubble-free glow disc for street lamps (additive). */
export function glowArt(): HTMLCanvasElement {
  return canvas(128, 128, (x) => {
    const g = x.createRadialGradient(64, 64, 4, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,230,150,1)'); g.addColorStop(0.35, 'rgba(255,200,90,.45)'); g.addColorStop(1, 'rgba(255,180,60,0)');
    x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  });
}
