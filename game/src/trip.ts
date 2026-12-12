// The mushroom kicks in: for a few seconds the picture sways a little and takes on a soft rainbow tint.
// A small WebGL canvas over the game redraws each finished frame through one shader, so it works the same on every
// quality tier and costs nothing when it is off. Off unless switched on in the About dialog. It changes smoothly (no flashing), and leaves the taxi itself alone.

const VERT = `attribute vec2 p; varying vec2 uv; void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
const FRAG = `precision highp float;
varying vec2 uv; uniform sampler2D img; uniform float t, k, aspect;
vec3 hue(vec3 c, float a) {                                 // turn the colour wheel
  vec3 w = vec3(0.57735); float s = sin(a), q = cos(a);
  return c * q + cross(w, c) * s + w * dot(w, c) * (1.0 - q);
}
void main() {
  vec2 d = (uv - 0.5) * vec2(aspect, 1.0);
  float r = length(d), far = smoothstep(0.08, 0.55, r);     // nothing at the taxi, growing towards the edges
  float a = k * far * 0.07 * sin(t * 2.0 - r * 5.0);        // a slight swirl that breathes
  d = mat2(cos(a), -sin(a), sin(a), cos(a)) * d;
  d *= 1.0 - k * 0.016 * sin(t * 3.5 - r * 14.0) * far;     // faint ripples running outwards
  d += k * far * 0.006 * vec2(sin(d.y * 17.0 + t * 5.0), cos(d.x * 15.0 - t * 4.3));
  vec2 split = k * 0.005 * far * vec2(cos(t * 3.0), sin(t * 3.0));
  vec2 m = d / vec2(aspect, 1.0) + 0.5;
  #define AT(q) texture2D(img, abs(1.0 - abs(1.0 - (q))))   /* mirrored at the edges */
  vec3 c = vec3(AT(m + split).r, AT(m).g, AT(m - split).b);
  float l = dot(c, vec3(0.3, 0.59, 0.11));
  vec3 trippy = hue(mix(vec3(l), c, 1.2), k * far * 0.7 * sin(t * 2.0 + r * 4.0));
  vec3 rainbow = 0.5 + 0.5 * cos(6.2832 * (r * 1.6 - t * 0.45) + vec3(0.0, 2.1, 4.2));
  trippy = mix(trippy, trippy * 0.6 + rainbow * 0.5, 0.3 * far);
  gl_FragColor = vec4(clamp(mix(c, trippy, k * far), 0.0, 1.0), 1.0);
}`;

export interface Trip {
  start(seconds: number): void;
  update(dt: number): void;
  /** Call right after the game has drawn its frame. */
  draw(): void;
  readonly level: number;
  destroy(): void;
}

export function buildTrip(source: HTMLCanvasElement): Trip {
  const off: Trip = { start() {}, update() {}, draw() {}, level: 0, destroy() {} };
  const el = document.createElement('canvas');
  el.className = 'drive-trip'; el.style.display = 'none';
  const gl = el.getContext('webgl', { alpha: false, antialias: false, depth: false });
  if (!gl) return off;
  const prog = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
    const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn('trip shader:', gl.getProgramInfoLog(prog)); return off; }
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const p = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(p); gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  const at = (n: string) => gl.getUniformLocation(prog, n), uT = at('t'), uK = at('k'), uA = at('aspect');
  source.after(el);

  let t = 0, total = 0, level = 0;
  return {
    get level() { return level; },
    start(seconds) { total = seconds; t = level > 0 ? 0.35 : 0; },      // a second mushroom keeps it going
    update(dt) {
      if (!total) return;
      t += dt;
      if (t >= total) { total = level = 0; el.style.display = 'none'; return; }
      const up = Math.min(1, t / 0.35), down = Math.min(1, (total - t) / 0.9);
      level = up * up * (3 - 2 * up) * down * down * (3 - 2 * down);
    },
    draw() {
      if (!level || !source.width) return;
      if (el.width !== source.width || el.height !== source.height) { el.width = source.width; el.height = source.height; gl.viewport(0, 0, el.width, el.height); }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source);
      gl.uniform1f(uT, t); gl.uniform1f(uK, level); gl.uniform1f(uA, el.width / el.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (el.style.display) el.style.display = '';
    },
    destroy() { el.remove(); gl.getExtension('WEBGL_lose_context')?.loseContext(); },
  };
}
