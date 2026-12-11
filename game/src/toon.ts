// The cartoon look: three-band toon lighting and felt-tip ink outlines (inverted hulls).
import * as pc from 'playcanvas';

export const INK = new pc.Color(0x2a / 255, 0x26 / 255, 0x22 / 255);   // the maps' ink, also the SVG taxi's stroke

// Lambert stepped into lit / mid / shade bands, with soft edges so they don't alias.
const TOON_DIFFUSE = /* glsl */ `
float getLightDiffuse(vec3 worldNormal, vec3 viewDir, vec3 lightDirNorm) {
    float d = dot(worldNormal, -lightDirNorm);
    return 0.16 + 0.3 * smoothstep(-0.02, 0.04, d) + 0.26 * smoothstep(0.42, 0.5, d);
}
`;

export const hex = (h: string, a = 1): pc.Color => {
  const n = parseInt(h.replace('#', ''), 16);
  return new pc.Color(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, a);
};

export function toonMaterial(color: pc.Color | string, opts: { gloss?: number; emissive?: pc.Color; emissiveIntensity?: number } = {}): pc.StandardMaterial {
  const m = new pc.StandardMaterial();
  m.diffuse = typeof color === 'string' ? hex(color) : color;
  m.useMetalness = true;
  m.metalness = 0;
  m.gloss = opts.gloss ?? 0.35;
  m.specularityFactor = 0.12;
  if (opts.emissive) { m.emissive = opts.emissive; m.emissiveIntensity = opts.emissiveIntensity ?? 1; }
  m.shaderChunksVersion = '2.24';
  m.getShaderChunks(pc.SHADERLANGUAGE_GLSL).set('lightDiffuseLambertPS', TOON_DIFFUSE);
  m.update();
  return m;
}

let inkMat: pc.StandardMaterial | null = null;
/** Unlit ink, drawn on the back faces only: an outline when the hull is a little larger than the shape. */
export function inkMaterial(): pc.StandardMaterial {
  if (inkMat) return inkMat;
  const m = new pc.StandardMaterial();
  m.useLighting = false;
  m.diffuse = new pc.Color(0, 0, 0);
  m.emissive = INK.clone();
  m.cull = pc.CULLFACE_FRONT;
  m.update();
  return (inkMat = m);
}
export function resetInk(): void { inkMat = null; }

/** A child entity with a mesh in a toon material, plus an optional ink hull mesh. */
export function addPart(parent: pc.Entity, name: string, mesh: pc.Mesh, mat: pc.Material, hull?: pc.Mesh | null, shadows = true): pc.Entity {
  const e = new pc.Entity(name);
  const mis = [new pc.MeshInstance(mesh, mat)];
  if (hull) mis.push(new pc.MeshInstance(hull, inkMaterial()));
  e.addComponent('render', { meshInstances: mis, castShadows: shadows, receiveShadows: true });
  if (hull) e.render!.meshInstances[1].castShadow = false;
  parent.addChild(e);
  return e;
}
