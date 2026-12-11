// Small procedural meshes: rounded boxes (the chunky toy look), upright quads for paper cut-outs, flat quads.
import * as pc from 'playcanvas';

/** A box with rounded edges and corners. Rows / columns are duplicated at the flat faces, so faces stay flat. */
export function roundedBox(device: pc.GraphicsDevice, hx: number, hy: number, hz: number, r: number, seg = 5): pc.Mesh {
  r = Math.min(r, hx, hy, hz);
  const thetas: [number, number][] = [];
  for (let k = 0; k <= seg; k++) thetas.push([(k / seg) * Math.PI / 2, 1]);
  for (let k = 0; k <= seg; k++) thetas.push([Math.PI / 2 + (k / seg) * Math.PI / 2, -1]);
  const phis: [number, number, number][] = [];
  for (let q = 0; q < 4; q++) for (let k = 0; k <= seg; k++) {
    phis.push([(q + k / seg) * Math.PI / 2, q === 0 || q === 3 ? 1 : -1, q < 2 ? 1 : -1]);
  }
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
  thetas.forEach(([t, sy], i) => phis.forEach(([p, sx, sz], j) => {
    const nx = Math.sin(t) * Math.cos(p), ny = Math.cos(t), nz = Math.sin(t) * Math.sin(p);
    positions.push(sx * (hx - r) + r * nx, sy * (hy - r) + r * ny, sz * (hz - r) + r * nz);
    normals.push(nx, ny, nz);
    uvs.push(j / (phis.length - 1), i / (thetas.length - 1));
  }));
  const C = phis.length;
  for (let i = 0; i < thetas.length - 1; i++) for (let j = 0; j < C - 1; j++) {
    const a = i * C + j, b = a + C;
    indices.push(a, a + 1, b, a + 1, b + 1, b);
  }
  for (let i = 0; i < thetas.length - 1; i++) {        // close the seam: the last column back to the first (the +X face)
    const a = i * C + C - 1, b = a + C, a1 = i * C, b1 = a1 + C;
    indices.push(a, a1, b, a1, b1, b);
  }
  // the flat centres of the top and bottom faces: the rows above only reach round their rounded rims
  for (const sy of [1, -1]) {
    const base = positions.length / 3;
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      positions.push(sx * (hx - r), sy * hy, sz * (hz - r));
      normals.push(0, sy, 0);
      uvs.push(sx < 0 ? 0 : 1, sz < 0 ? 0 : 1);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  fixWinding(positions, normals, indices);
  const g = new pc.Geometry();
  g.positions = positions; g.normals = normals; g.uvs = uvs; g.indices = indices;
  return pc.Mesh.fromGeometry(device, g);
}

/** Make every triangle face the way its vertex normals point (cheap insurance against a wrong winding guess). */
function fixWinding(p: number[], n: number[], idx: number[]): void {
  for (let i = 0; i < idx.length; i += 3) {
    const [a, b, c] = [idx[i], idx[i + 1], idx[i + 2]];
    const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2];
    const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (cx * cx + cy * cy + cz * cz < 1e-12) continue;
    const nx = n[a * 3] + n[b * 3] + n[c * 3], ny = n[a * 3 + 1] + n[b * 3 + 1] + n[c * 3 + 1], nz = n[a * 3 + 2] + n[b * 3 + 2] + n[c * 3 + 2];
    if (cx * nx + cy * ny + cz * nz < 0) { idx[i + 1] = c; idx[i + 2] = b; }
  }
}

/** Rounded box plus an ink hull `t` bigger all round. */
export function roundedBoxPair(device: pc.GraphicsDevice, hx: number, hy: number, hz: number, r: number, t: number, seg = 5): [pc.Mesh, pc.Mesh] {
  return [roundedBox(device, hx, hy, hz, r, seg), roundedBox(device, hx + t, hy + t, hz + t, r + t, seg)];
}

/** An upright quad in the XY plane facing +Z, with its pivot at the bottom centre (for cut-outs that fold up). */
export function standingQuad(device: pc.GraphicsDevice, w: number, h: number): pc.Mesh {
  const g = new pc.Geometry();
  g.positions = [-w / 2, 0, 0, w / 2, 0, 0, w / 2, h, 0, -w / 2, h, 0];
  g.normals = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
  g.uvs = [0, 1, 1, 1, 1, 0, 0, 0];
  g.indices = [0, 1, 2, 0, 2, 3];
  return pc.Mesh.fromGeometry(device, g);
}

/** A centred quad in the XY plane facing +Z (billboards). */
export function centredQuad(device: pc.GraphicsDevice, w: number, h: number): pc.Mesh {
  const g = new pc.Geometry();
  g.positions = [-w / 2, -h / 2, 0, w / 2, -h / 2, 0, w / 2, h / 2, 0, -w / 2, h / 2, 0];
  g.normals = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
  g.uvs = [0, 1, 1, 1, 1, 0, 0, 0];
  g.indices = [0, 1, 2, 0, 2, 3];
  return pc.Mesh.fromGeometry(device, g);
}

/** A flat quad on the ground (XZ plane, facing up). uv (0,0) is the top-left of the image, at -x / -z. */
export function groundQuad(device: pc.GraphicsDevice, w: number, h: number, tile = 1): pc.Mesh {
  const g = new pc.Geometry();
  g.positions = [-w / 2, 0, -h / 2, w / 2, 0, -h / 2, w / 2, 0, h / 2, -w / 2, 0, h / 2];
  g.normals = [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0];
  g.uvs = [0, 0, tile, 0, tile, tile * h / w, 0, tile * h / w];
  g.indices = [0, 2, 1, 0, 3, 2];
  return pc.Mesh.fromGeometry(device, g);
}

export function cylinder(device: pc.GraphicsDevice, radius: number, height: number, seg = 20): pc.Mesh {
  return pc.Mesh.fromGeometry(device, new pc.CylinderGeometry({ radius, height, heightSegments: 1, capSegments: seg }));
}
export function sphere(device: pc.GraphicsDevice, radius: number, seg = 14): pc.Mesh {
  return pc.Mesh.fromGeometry(device, new pc.SphereGeometry({ radius, latitudeBands: seg, longitudeBands: seg }));
}
export function cone(device: pc.GraphicsDevice, baseRadius: number, peakRadius: number, height: number, seg = 18): pc.Mesh {
  return pc.Mesh.fromGeometry(device, new pc.ConeGeometry({ baseRadius, peakRadius, height, heightSegments: 1, capSegments: seg }));
}
