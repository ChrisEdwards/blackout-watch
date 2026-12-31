// Shared building kit for the valley's structures: real construction members (timber, steel, corrugated sheet),
// a batcher that keeps per-piece tint (vertex colour) so no two sheets or boards read identical, terrain-relative
// weathering, and an interior-mapped window material (a room ray-traced behind the glass, the technique AAA city
// games use for lit windows) so closed buildings read as occupied without modelling their insides.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { patchMaterial } from '../render/shared.js';
import { atOnce } from '../boot/turns.js';

// ---- geometry ----------------------------------------------------------------------------------------------------
export function projUV(g, su, sv = su, ox = 0, oy = 0, oz = 0) {
  const p = g.attributes.position, n = g.attributes.normal;
  const uv = g.attributes.uv || new THREE.BufferAttribute(new Float32Array(p.count * 2), 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) - ox, y = p.getY(i) - oy, z = p.getZ(i) - oz;
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    if (ay >= ax && ay >= az) uv.setXY(i, x / su, z / sv);
    else if (ax >= az) uv.setXY(i, z / su, y / sv);
    else uv.setXY(i, x / su, y / sv);
  }
  g.setAttribute('uv', uv);
  return g;
}
export const rbox = (w, h, d, r = 0.02, seg = 2) => new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2.01, h / 2.01, d / 2.01));

// a structural member from a to b, w x d section, grain (texture v) along its length, slightly eased edges
export function member(a, b, w, d, su = 0.4, sv = 2.0) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), L = A.distanceTo(B);
  const g = rbox(w, L, d, Math.min(w, d) * 0.06, 1);
  projUV(g, su, sv, 0, -L / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
  g.applyQuaternion(q); g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);
  return g;
}

// corrugated sheet in its own frame: corrugations across x (13 per metre, 18 mm deep), run along z. No two sheets
// are flat the same way: each gets a little oil-canning (long shallow waves) and, often, a dent or two.
export function corrugated(w, l, pitch = 1 / 13, depth = 0.018, rough = true) {
  const nx = Math.max(2, Math.round(w / pitch * 6)), nz = rough ? Math.max(1, Math.round(l / 1.2)) : 1;
  const g = new THREE.PlaneGeometry(w, l, nx, nz);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position, uv = g.attributes.uv;
  const dents = rough ? Array.from({ length: Math.random() < 0.6 ? 1 + (Math.random() * 2 | 0) : 0 }, () => [(Math.random() - 0.5) * w, (Math.random() - 0.5) * l, 0.08 + Math.random() * 0.2, 0.006 + Math.random() * 0.02]) : [];
  const oc = rough ? (Math.random() - 0.5) * 0.008 : 0, ok = 1 + Math.random() * 2;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), k = x / pitch * Math.PI * 2;
    let y = Math.sin(k) * depth / 2 + oc * Math.sin((z / l + 0.5) * Math.PI * ok);
    for (const [dx, dz, r, dd] of dents) y -= dd * Math.exp(-((x - dx) ** 2 + (z - dz) ** 2) / (r * r));
    p.setY(i, y);
    uv.setXY(i, (x + w / 2) / 1.0, (z + l / 2) / 1.2);
  }
  g.computeVertexNormals();
  // the sheet's flat normal, for shaders that fade the corrugation out once it's finer than a pixel
  const f = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) f[i * 3 + 1] = 1;
  g.setAttribute('aFlat', new THREE.BufferAttribute(f, 3));
  return g;
}

// meshes built outside a KitBatch still need the vertex colour (tint 1) and flat-normal attributes kit materials read
export function kitReady(g, tint = 1) {
  if (!g.attributes.color) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(tint), 3));
  if (!g.attributes.aFlat) g.setAttribute('aFlat', g.attributes.normal.clone());
  return g;
}

export function cable(pts, r = 0.01, seg = 32) {
  const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), false, 'catmullrom', 0.3);
  return new THREE.TubeGeometry(curve, seg, r, 6, false);
}

// Batches geometry per material key and keeps a per-piece tint as vertex colour (materials use vertexColors).
export class KitBatch {
  constructor() { this.parts = {}; this.jitter = true; }
  add(geo, key, matrix = null, tint = 1, tintRGB = null) {
    const g = geo.clone();
    if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);   // merged indexed: a third of the vertices
    if (!g.attributes.aFlat) g.setAttribute('aFlat', g.attributes.normal.clone());
    if (matrix) {
      g.applyMatrix4(matrix);
      const nm = new THREE.Matrix3().getNormalMatrix(matrix), a = g.attributes.aFlat, v = new THREE.Vector3();
      for (let i = 0; i < a.count; i++) { v.fromBufferAttribute(a, i).applyMatrix3(nm).normalize(); a.setXYZ(i, v.x, v.y, v.z); }
    }
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'aFlat'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    else if (this.jitter) {
      // every piece starts at its own place in the (tileable) texture: whole corrugations across, anywhere along
      const uv = g.attributes.uv, du = Math.floor(Math.random() * 13) / 13 + Math.floor(Math.random() * 6), dv = Math.random() * 6;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + du, uv.getY(i) + dv);
    }
    const c = new Float32Array(g.attributes.position.count * 3);
    const [r, gg, b] = tintRGB || [tint, tint, tint];
    for (let i = 0; i < c.length; i += 3) { c[i] = r; c[i + 1] = gg; c[i + 2] = b; }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    (this.parts[key] ||= []).push(g);
    return g;
  }
  at(geo, key, pos, rot = null, tint = 1, scale = null) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(...(rot || [0, 0, 0]))), new THREE.Vector3(...(scale || [1, 1, 1])));
    return this.add(geo, key, m, tint);
  }
  build(mats, group, opts) { atOnce(this.merging(mats, group, opts)); }
  *merging(mats, group, { cast = true } = {}) {
    for (const [k, list] of Object.entries(this.parts)) {
      yield;
      const merged = mergeGeometries(list, false);
      if (!merged) { console.warn('kit merge failed', k); continue; }
      const mesh = new THREE.Mesh(merged, mats[k]);
      mesh.castShadow = cast; mesh.receiveShadow = true;
      group.add(mesh);
    }
    this.parts = {};
  }
}

// ---- materials ---------------------------------------------------------------------------------------------------
const NOISE = /* glsl */`
float kH(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float kN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(kH(i), kH(i + vec2(1, 0)), f.x), mix(kH(i + vec2(0, 1)), kH(i + vec2(1, 1)), f.x), f.y); }
float kF(vec2 p){ return kN(p) * 0.55 + kN(p * 2.13 + 7.1) * 0.3 + kN(p * 4.7 + 3.3) * 0.15; }
uniform sampler2D uHeightTex; uniform vec2 uTerrainOrigin;
float kTerrain(vec2 p){
  vec2 g = p - uTerrainOrigin; vec2 i = floor(g); vec2 f = g - i; ivec2 c = ivec2(i);
  float h00 = texelFetch(uHeightTex, c, 0).r, h10 = texelFetch(uHeightTex, c + ivec2(1,0), 0).r;
  float h01 = texelFetch(uHeightTex, c + ivec2(0,1), 0).r, h11 = texelFetch(uHeightTex, c + ivec2(1,1), 0).r;
  return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
}
`;
// Weathering measured from the terrain under each pixel, so any building gets it: splash-back mud and moss at the
// foot of vertical faces, rain-run streaks down them, a macro tone drift so big faces never look stamped.
const weatherHook = (o) => fs => fs
  .replace('#include <common>', '#include <common>\n' + NOISE)
  .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  {
    vec3 wp = vFogWorld; vec3 wn = inverseTransformDirection(normalize(vNormal), viewMatrix);
    float vert = 1.0 - smoothstep(0.35, 0.6, abs(wn.y));
    float along = abs(wn.x) > abs(wn.z) ? wp.z : wp.x;
    float hb = wp.y - kTerrain(wp.xz);
    float edge = ${o.splash.toFixed(2)} * (0.7 + 0.6 * kF(vec2(along * 3.0, 1.7)));
    float foot = vert * (1.0 - smoothstep(edge * 0.6, edge, hb)) * step(-0.5, hb);
    float moss = vert * (1.0 - smoothstep(0.0, edge * 1.4, hb)) * smoothstep(0.5, 0.72, kF(wp.xz * 1.7 + wp.y * 2.0)) * ${o.moss.toFixed(2)};
    float run = vert * smoothstep(0.5, 0.8, kF(vec2(along * 8.0, wp.y * 0.3))) * ${o.streak.toFixed(2)};
    diffuseColor.rgb *= 0.88 + 0.22 * kF(vec2(along * 0.5, wp.y * 0.4) + 4.0);
    diffuseColor.rgb *= 1.0 - run * 0.3;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.19, 0.16, 0.11), foot * 0.6);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.14, 0.18, 0.08), moss * 0.6);
    roughnessFactor = clamp(roughnessFactor + foot * 0.1 - run * 0.1, 0.04, 1.0);
  }`);

// Geometric detail finer than a pixel (corrugation ribs) aliases into moire. Blend the shading normal toward the
// piece's flat normal as the normal's screen-space rate of change grows, like a normal map's mip chain would.
const flatVert = vs => vs
  .replace('#include <common>', '#include <common>\nattribute vec3 aFlat; varying vec3 vFlatN;')
  .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvFlatN = normalize(normalMatrix * aFlat);');
const flatFrag = fs => fs
  .replace('#include <common>', '#include <common>\nvarying vec3 vFlatN;')
  .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
    { float kf = smoothstep(0.08, 0.35, length(fwidth(vNormal))); vec3 fn = normalize(vFlatN) * (gl_FrontFacing ? 1.0 : -1.0); normal = normalize(mix(normal, fn, kf)); }`);
// Corrugated sheet condition, per sheet from its vertex colour (r tint, g rustiness, b a newer replacement sheet),
// plus world-space fields that run across sheets: rust blooms, fir-needle litter and moss on up-facing faces.
const sheetHook = fs => fs
  .replace('#include <color_fragment>', `
    float sheetRust = 0.0, sheetNew = 0.0;
    #if defined( USE_COLOR )
      diffuseColor.rgb *= vColor.r; sheetRust = vColor.g; sheetNew = vColor.b;
    #endif`)
  .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
  {
    vec3 wp = vFogWorld;
    // rust runs down the sheet (along v) in narrow streaks from laps and fasteners, gathered into patches
    float streak = kF(vec2(vMapUv.x * 26.0, vMapUv.y * 0.9));
    float big = kF(wp.xz * 0.3 + 3.1) * 0.45 + streak * 0.55;
    float r2 = smoothstep(0.78 - sheetRust * 0.5, 0.95 - sheetRust * 0.35, big) * (1.0 - sheetNew);
    vec3 rc = mix(vec3(0.24, 0.10, 0.04), vec3(0.50, 0.26, 0.10), kF(wp.xz * 3.0 + vMapUv * 7.0));
    diffuseColor.rgb = mix(diffuseColor.rgb, rc, r2 * 0.85);
    roughnessFactor = mix(roughnessFactor, 0.92, r2); metalnessFactor = mix(metalnessFactor, 0.05, r2);
    // a replacement sheet: a little less rust and a slightly cleaner zinc, but it has weathered outside too
    diffuseColor.rgb *= 1.0 + sheetNew * 0.08; roughnessFactor = mix(roughnessFactor, max(roughnessFactor - 0.06, 0.5), sheetNew);
    vec3 wn = inverseTransformDirection(normalize(vFlatN), viewMatrix);
    float up = smoothstep(0.55, 0.9, wn.y) * (gl_FrontFacing ? 1.0 : 0.0);   // litter only on the weather side
    float deb = up * smoothstep(0.5, 0.75, kF(wp.xz * 1.1 + 5.0));
    float needles = deb * step(0.55, kH(floor(wp.xz * 110.0)));
    float mossR = up * smoothstep(0.7, 0.82, kF(wp.xz * 0.8 + 11.0));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.17, 0.07), needles * 0.85);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.15, 0.21, 0.08), mossR * 0.75);
    diffuseColor.rgb *= 1.0 - deb * 0.15;
    roughnessFactor = max(roughnessFactor, max(mossR * 0.95, needles * 0.9)); metalnessFactor *= 1.0 - max(mossR, needles);
  }`);
export function kitMaterial(set, key, extra = {}, weather = null) {
  const m = new THREE.MeshStandardMaterial({
    map: set?.map, normalMap: set?.normalMap, roughnessMap: set?.orm, metalnessMap: extra.metalMap ? set?.orm : null, aoMap: set?.orm,
    roughness: 1, metalness: extra.metalMap ? 1 : 0, vertexColors: true, ...extra.params,
  });
  const sheet = extra.sheet ? sheetHook : (fs => fs);
  return patchMaterial(m, { key, wet: extra.wet ?? 1, vertHook: flatVert, fragHook: fs => flatFrag(sheet(weather ? weatherHook(weather)(fs) : fs)) });
}

// ---- interior-mapped window ------------------------------------------------------------------------------------
// The glass is a mirror-ish dielectric; behind it, the fragment shader ray-traces a box room in the window's own
// space (Joost van Dongen's interior mapping): walls with wainscot and a calendar, plank floor, a lit ceiling lamp,
// a desk and a filing cabinet as boxes, and a curtain half drawn across the pane. Seeds vary rooms per window.
export function interiorWindowMaterial(opts = {}) {
  const uni = {
    uRoom: { value: new THREE.Vector4(opts.roomW ?? 3.2, opts.roomH ?? 2.4, opts.roomD ?? 3.0, opts.sill ?? 1.25) },
    uWin: { value: new THREE.Vector2(opts.w ?? 1.0, opts.h ?? 0.9) },
    uSeed: { value: opts.seed ?? 1 },
    uLit: { value: opts.lit ?? 1 },
  };
  const m = new THREE.MeshStandardMaterial({ color: 0x050607, roughness: 0.06, metalness: 0.0, envMapIntensity: 1.2 });
  return patchMaterial(m, {
    key: 'interiorWin', wet: 0, uniforms: uni,
    vertHook: vs => vs
      .replace('#include <common>', '#include <common>\nvarying vec3 vOP; varying vec3 vOC;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOP = position; vOC = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;'),
    fragHook: fs => fs
      .replace('#include <common>', `#include <common>
        varying vec3 vOP; varying vec3 vOC; uniform vec4 uRoom; uniform vec2 uWin; uniform float uSeed; uniform float uLit;
        float iH(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + uSeed * 17.3) * 43758.5453); }
        vec2 boxHit(vec3 o, vec3 d, vec3 bmin, vec3 bmax){
          vec3 inv = 1.0 / d; vec3 t0 = (bmin - o) * inv, t1 = (bmax - o) * inv;
          vec3 tmin = min(t0, t1), tmax = max(t0, t1);
          return vec2(max(max(tmin.x, tmin.y), tmin.z), min(min(tmax.x, tmax.y), tmax.z));
        }
        vec3 room(vec3 o, vec3 d){
          float W = uRoom.x * 0.5, H = uRoom.y, D = uRoom.z, S = uRoom.w;
          // room space: window centre at (0, 0, 0), floor at y = -S, back wall at z = -D
          float tx = ((d.x > 0.0 ? W : -W) - o.x) / d.x;
          float ty = ((d.y > 0.0 ? H - S : -S) - o.y) / d.y;
          float tz = (-D - o.z) / d.z;
          float t = min(tx, min(ty, tz));
          vec3 p = o + d * t;
          vec3 lamp = vec3(0.3 * (iH(vec2(2.0)) - 0.5), H - S - 0.15, -D * 0.5);
          vec3 col; vec3 nrm;
          float wallTone = iH(vec2(5.0));
          vec3 wall = mix(vec3(0.62, 0.55, 0.42), vec3(0.5, 0.56, 0.5), wallTone);
          if (t == tz) { nrm = vec3(0, 0, 1);
            col = p.y < -S + 0.9 ? wall * 0.62 : wall;                     // wainscot
            vec2 cal = vec2(p.x - (iH(vec2(3.0)) - 0.5) * W, p.y - 0.25);
            if (abs(cal.x) < 0.22 && abs(cal.y) < 0.3) col = abs(cal.y) > 0.22 ? vec3(0.7, 0.15, 0.1) : vec3(0.85, 0.83, 0.78);
            if (abs(p.x + W * 0.45) < 0.5 && p.y > 0.05 && p.y < 0.1) col = vec3(0.3, 0.2, 0.12); // shelf
          } else if (t == ty) {
            if (d.y < 0.0) { nrm = vec3(0, 1, 0); col = vec3(0.36, 0.25, 0.16) * (0.85 + 0.2 * step(0.5, fract(p.x * 5.0 + floor(p.z * 1.2) * 0.37))); }
            else { nrm = vec3(0, -1, 0); col = vec3(0.7, 0.68, 0.62); }
          } else { nrm = vec3(-sign(d.x), 0, 0); col = p.y < -S + 0.9 ? wall * 0.6 : wall * 0.92; }
          // furniture: a desk under the window's view and a filing cabinet in a back corner
          vec2 hd = boxHit(o, d, vec3(-0.7, -S, -D * 0.62), vec3(0.6, -S + 0.76, -D * 0.38));
          if (hd.x > 0.0 && hd.x < hd.y && hd.x < t) { t = hd.x; p = o + d * t; col = vec3(0.28, 0.2, 0.13); nrm = vec3(0, 1, 0); }
          vec2 hc = boxHit(o, d, vec3(W - 0.5, -S, -D), vec3(W, -S + 1.3, -D + 0.6));
          if (hc.x > 0.0 && hc.x < hc.y && hc.x < t) { t = hc.x; p = o + d * t; col = vec3(0.32, 0.34, 0.3); nrm = vec3(-1, 0, 0); }
          vec3 L = lamp - p; float ld = length(L);
          float diff = max(dot(nrm, L / ld), 0.0) * 0.8 + 0.2;
          vec3 lampC = vec3(1.0, 0.72, 0.42);
          vec3 lit = col * lampC * diff * 1.25 / (1.0 + ld * ld * 0.35);
          lit += lampC * 4.0 * smoothstep(0.12, 0.0, length(p - lamp) - 0.02);   // the bulb itself
          return lit * uLit + col * 0.02;
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec3 o = vOP; vec3 d = normalize(vOP - vOC);
          if (d.z > -1e-3) d.z = -1e-3;
          vec3 c = room(o, d);
          // curtain: a pleated fabric panel drawn over part of the pane, backlit by the lamp
          float side = iH(vec2(9.0)) < 0.5 ? -1.0 : 1.0;
          float cover = 0.25 + 0.3 * iH(vec2(11.0));
          float u = (vOP.x / uWin.x + 0.5); if (side > 0.0) u = 1.0 - u;
          float pleat = 0.75 + 0.25 * sin(u * 60.0);
          if (u < cover) c = mix(c, vec3(0.55, 0.32, 0.18) * pleat * 0.9 * uLit, 0.9);
          // dirt on the glass and a fresnel loss toward grazing views
          float fres = pow(1.0 - abs(d.z), 4.0);
          totalEmissiveRadiance += c * (1.0 - fres * 0.85);
        }`),
  });
}
