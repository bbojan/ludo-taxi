// Reading the drawing: what the driver coloured under the taxi.
// The scan is shrunk once into a small grid of surface classes; the shrink also averages away the felt-tip hatching.

export const ROAD = 0, PAPER = 1, WATER = 2, PARK = 3, BLOCK = 4;
export type Surface = typeof ROAD | typeof PAPER | typeof WATER | typeof PARK | typeof BLOCK;
export const SURFACE_NAMES = ['road', 'paper', 'water', 'park', 'block'] as const;

/** Speed factor on each surface: yellow roads are fastest, the river and the hatched blocks slow you down. */
export const SPEED_MUL: Record<Surface, number> = { [ROAD]: 1, [PAPER]: 0.75, [WATER]: 0.38, [PARK]: 0.5, [BLOCK]: 0.45 };

/** Pure colour classifier for one averaged scan pixel (0–255 sRGB). */
export function classify(r: number, g: number, b: number): Surface {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const v = mx / 255, s = mx ? (mx - mn) / mx : 0;
  if (v < 0.28) return PAPER;                // ink lines and lettering: never punish the driver for those
  if (s < 0.2) return PAPER;
  let h: number;
  const d = mx - mn;
  if (mx === r) h = 60 * (((g - b) / d) % 6);
  else if (mx === g) h = 60 * ((b - r) / d + 2);
  else h = 60 * ((r - g) / d + 4);
  if (h < 0) h += 360;
  if (h >= 36 && h <= 68 && s > 0.3 && v > 0.55) return ROAD;   // the yellow felt-tip roads
  if (h >= 170 && h <= 260) return WATER;                     // Вардар, Серава, Лепенец
  if (h > 68 && h < 170) return PARK;
  return BLOCK;                                                // brown / red / pink hatched blocks
}

export class SurfaceMap {
  readonly w: number;
  readonly h: number;
  readonly data: Uint8Array;
  readonly counts = [0, 0, 0, 0, 0];

  constructor(img: CanvasImageSource, aspect: number, w = 256) {
    this.w = w; this.h = Math.round(w * aspect);
    const c = document.createElement('canvas');
    c.width = this.w; c.height = this.h;
    const x = c.getContext('2d', { willReadFrequently: true })!;
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, this.w, this.h);
    const px = x.getImageData(0, 0, this.w, this.h).data;
    this.data = new Uint8Array(this.w * this.h);
    for (let i = 0; i < this.data.length; i++) {
      const k = classify(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
      this.data[i] = k; this.counts[k]++;
    }
  }

  /** Surface at sheet coordinates u, v (0..1, top-left origin). */
  at(u: number, v: number): Surface {
    const x = Math.min(this.w - 1, Math.max(0, Math.floor(u * this.w)));
    const y = Math.min(this.h - 1, Math.max(0, Math.floor(v * this.h)));
    return this.data[y * this.w + x] as Surface;
  }

  /** A random point (u, v) of the given kind, away from the paper edge; falls back to any point. */
  random(kind: Surface, accept: (u: number, v: number) => boolean = () => true, tries = 4000): [number, number] {
    for (let i = 0; i < tries; i++) {
      const u = 0.06 + Math.random() * 0.88, v = 0.06 + Math.random() * 0.88;
      if (this.at(u, v) === kind && accept(u, v)) return [u, v];
    }
    return [0.2 + Math.random() * 0.6, 0.2 + Math.random() * 0.6];
  }

  /** A mask canvas: opaque where the surface is `kind`, softened a little. */
  mask(kind: Surface): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = this.w; c.height = this.h;
    const x = c.getContext('2d')!;
    const img = x.createImageData(this.w, this.h);
    for (let i = 0; i < this.data.length; i++) {
      const on = this.data[i] === kind ? 255 : 0;
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255; img.data[i * 4 + 3] = on;
    }
    x.putImageData(img, 0, 0);
    const out = document.createElement('canvas');
    out.width = this.w * 2; out.height = this.h * 2;
    const o = out.getContext('2d')!;
    o.imageSmoothingQuality = 'high';
    o.drawImage(c, 0, 0, out.width, out.height);
    return out;
  }
}
