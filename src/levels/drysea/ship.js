// MV Meridian Star, stern half: hull, main deck, the two holds, the engine room, the stairwell and the wheelhouse; and
// the bow half lying off to the east. Coordinates and room order: layout.js and docs/dead-water.md. +x is toward the bow.
import * as THREE from 'three';
import { cylGeo, makeGlow } from '../../world/kit.js';
import { KitBatch, projUV, rbox } from '../../world/buildingKit.js';
import { U, FOG_GLSL } from '../../render/shared.js';
import { noise, RNG } from '../../core/noise.js';
import { SHIP as S, SITES } from './layout.js';
import { plateMaterial, v3 } from './site.js';
import { STORM_U } from './storm.js';

const Y = [0.5, 0.42, 0.16], WHITE = [0.62, 0.60, 0.54], GREEN = [0.30, 0.38, 0.33], GREY = [0.36, 0.38, 0.38], CREAM = [0.60, 0.55, 0.43], RED = [0.42, 0.12, 0.08];
export const HATCH2 = [-12, 0, -74.5, -65.5], HATCH3 = [-30, -19, -74.5, -65.5], COMPANION = [-25.2, -19.8, -63.3, -61.95];

// rust holes in the plating [x, y, r]. The north side faces the evening sun: each one throws a shaft across the hold.
export const HOLES_N = [[-2.4, 6.9, 0.5], [-5.6, 7.7, 0.32], [-8.4, 4.5, 0.42], [-11.2, 7.1, 0.62], [-12.9, 3.6, 0.3],
  [-17.2, 7.4, 0.4], [-20.6, 6.3, 0.55], [-23.4, 7.9, 0.3], [-26.4, 6.6, 0.5], [-29.2, 7.4, 0.5], [-32, 4.3, 0.3],
  [-36.6, 7.2, 0.4], [-40, 6.6, 0.3], [-44.3, 7.5, 0.5], [-47.4, 6.2, 0.35]];
const HOLES_S = [[-26, 7.4, 0.3], [-31, 6.2, 0.45], [-39, 7.2, 0.35], [-45, 5.1, 0.5], [-61, 6.3, 0.4]];

/** half breadth of the hull at station x and height y */
export function beam(x, y) {
  if (x > -48) return 9;
  const t = Math.min(1, (-48 - x) / 16.4), up = THREE.MathUtils.clamp((y - 2) / 5, 0, 1); // the counter overhangs the rudder
  return 9 * Math.pow(Math.max(0, 1 - Math.pow(t, 2 + up * 1.4)), 0.5 + (1 - up) * 0.5);
}

function holeTexture() {
  const W = 1098, H = 182, d = new Uint8Array(W * H * 4);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = i / W * 68.6 - 64, y = j / H * 11.4 - 1, o = (j * W + i) * 4;
    const wob = noise.fbm2(x * 0.9, y * 0.9, 4) * 0.5;
    const tear = 3.7 - x + noise.fbm2(3, y * 0.55, 4) * 3.4 + noise.fbm2(x * 0.7, y * 1.6, 3) * 0.7;
    let n = tear, s = tear;
    for (const [hx, hy, r] of HOLES_N) n = Math.min(n, Math.hypot(x - hx, (y - hy) * 1.15) - r + wob * r * 1.5);
    for (const [hx, hy, r] of HOLES_S) s = Math.min(s, Math.hypot(x - hx, (y - hy) * 1.15) - r + wob * r * 1.5);
    d[o] = THREE.MathUtils.clamp((n / 2 + 0.5) * 255, 0, 255); d[o + 1] = THREE.MathUtils.clamp((s / 2 + 0.5) * 255, 0, 255); d[o + 3] = 255;
  }
  const t = new THREE.DataTexture(d, W, H); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}

// a side of plating: grid over (station, height), dished between frames. sideOf(x, y) → z offset (half breadth)
function skin(x0, x1, y0, y1, half, sign, uvx = x => x) {
  const nx = Math.round((x1 - x0) / 0.4), ny = Math.round((y1 - y0) / 0.6), pos = [], uv = [], idx = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const x = x0 + (x1 - x0) * i / nx, y = y0 + (y1 - y0) * j / ny, dish = (0.5 - 0.5 * Math.cos(x / 0.8 * Math.PI * 2 + 0.001)) * 0.03 * (0.4 + 0.6 * Math.abs(noise.noise2(x * 0.4, y * 0.5)));
    pos.push(x, y, sign * (half(x, y) - dish)); uv.push(uvx(x) / 3, y / 3);
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1; sign > 0 ? idx.push(a, b, c, b, d, c) : idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  g.setAttribute('color', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 2 ? (sign < 0 ? 1 : 0) : 1)), 3));
  return g;
}
/** Collision that follows drawn plating however it leans and flares: rings of short yawed plates, one ring per band of heights, their
 *  outer faces on the plate. half(u, y): half breadth as drawn, in the hull's own frame; xf: that frame in the world.
 *  levels: world heights between bands. thick: how far in a plate reaches, by band height */
function hullColliders(ph, half, xf, u0, u1, du, levels, thick, unsheer = (u, y) => y) {
  const M = xf.elements, p = new THREE.Vector3();
  const at = (u, s, Y) => { // the plate at station u, side s, at world height Y
    let y = Y; for (let i = 0; i < 8; i++) y = (Y - M[13] - M[1] * u - M[9] * s * half(u, unsheer(u, y))) / M[5];
    return p.set(u, y, s * half(u, unsheer(u, y))).applyMatrix4(xf).clone();
  };
  const n = Math.ceil((u1 - u0) / du), st = Array.from({ length: n + 1 }, (_, i) => u0 + (u1 - u0) * i / n);
  for (let l = 0; l + 1 < levels.length; l++) for (const s of [-1, 1]) {
    const lo = st.map(u => at(u, s, levels[l])), hi = st.map(u => at(u, s, levels[l + 1])), T = thick(levels[l]);
    for (let i = 0; i < n; i++) {
      const dx = lo[i + 1].x - lo[i].x, dz = lo[i + 1].z - lo[i].z, L = Math.hypot(dx, dz) || 1, nx = -dz / L * s, nz = dx / L * s; // outward
      const c = [lo[i], lo[i + 1], hi[i], hi[i + 1]], out = Math.max(...c.map(q => q.x * nx + q.z * nz)), ax = c.map(q => q.x * dx / L + q.z * dz / L), a0 = Math.min(...ax), a1 = Math.max(...ax), o = out - T / 2, a = (a0 + a1) / 2;
      ph.addBox(nx * o + dx / L * a, (levels[l] + levels[l + 1]) / 2, nz * o + dz / L * a, (a1 - a0) / 2 + 0.05, (levels[l + 1] - levels[l]) / 2, T / 2, -Math.atan2(dz, dx), 'metal', { walkable: false });
    }
  }
}
function hullMesh(q, geo, mat, depth, xf) {
  const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; m.customDepthMaterial = depth; if (xf) { m.applyMatrix4(xf); } q.group.add(m); return m;
}
function holeDepth(tex) {
  const m = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  m.onBeforeCompile = sh => {
    sh.uniforms.uHoles = { value: tex };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 color; varying vec3 vHC; varying vec2 vHU;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvHC = color; vHU = uv * 3.0;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vHC; varying vec2 vHU; uniform sampler2D uHoles;').replace('#include <map_fragment>', '{ vec4 hd = texture2D(uHoles, vec2((vHU.x + 64.0) / 68.6, (vHU.y + 1.0) / 11.4)); if ((vHC.b > 0.5 ? hd.r : hd.g) < 0.5) discard; }');
  };
  m.customProgramCacheKey = () => 'hullholes'; return m;
}

// light through the holes: one soft-edged quad per hole, turned about the sun's own direction to face the camera, with dust in it
function sunShafts(q) {
  const g = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(1, 1); g.index = quad.index; g.attributes.position = quad.attributes.position;
  const a = new Float32Array(HOLES_N.length * 4); HOLES_N.forEach(([x, y, r], i) => a.set([x, y, S.z0 + 0.1, r], i * 4));
  g.setAttribute('aHole', new THREE.InstancedBufferAttribute(a, 4)); g.instanceCount = HOLES_N.length;
  const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { ...U, ...STORM_U, uShaft: { value: 1 }, uShaftC: { value: new THREE.Color(1, 0.6, 0.3) } },
    vertexShader: /* glsl */`attribute vec4 aHole; uniform vec3 uSunDir; varying vec2 vP; varying vec3 vFogWorld; varying float vL;
      void main(){ vec3 d = -uSunDir; float len = min(17.6 / max(d.z, 0.2), (aHole.y - ${(S.hold).toFixed(1)}) / max(uSunDir.y, 0.02)); vec3 mid = aHole.xyz + d * len * (position.y + 0.5);
        vec3 side = normalize(cross(d, cameraPosition - mid)); vec3 w = mid + side * position.x * aHole.w * 2.3; vP = position.xy + 0.5; vL = len; vFogWorld = w; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); }`,
    fragmentShader: /* glsl */`uniform float uTime, uShaft; uniform vec3 uShaftC; varying vec2 vP; varying vec3 vFogWorld; varying float vL; ${FOG_GLSL}
      float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
      float n(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }
      void main(){ float e = 1.0 - abs(vP.x - 0.5) * 2.0; e = smoothstep(0.0, 0.75, e); vec3 p = vFogWorld; p += vec3(uTime * 0.10, -uTime * 0.05, uTime * 0.07);
        float dust = 0.12 + 0.62 * n(p * 0.9) * n(p * 2.6 + 4.0) * 2.0, mote = smoothstep(0.86, 1.0, n(p * 26.0)) * 1.6;
        float a = e * (dust + mote) * exp(-vP.y * vL * 0.045) * smoothstep(0.0, 0.02, vP.y) * smoothstep(1.0, 0.86, vP.y) * smoothstep(0.4, 3.0, length(vFogWorld - cameraPosition));
        gl_FragColor = vec4(uShaftC * uShaft * a, 1.0); }` });
  const m = new THREE.Mesh(g, mat); m.frustumCulled = false; m.renderOrder = 6; q.group.add(m);
  q.shafts = mat.uniforms;
}

/** GLSL for setAmbientVolume: how much of the sky reaches a point below decks (hatches and the break let it in) */
export const SHIP_AMBIENT = /* glsl */`
float shipHatch(vec3 p, vec4 r){ vec2 o = max(vec2(r.x - p.x, r.z - p.z), vec2(p.x - r.y, p.z - r.w)); float d = length(max(o, 0.0)), dep = 9.0 - p.y; return exp(-d * 0.42) * 26.0 / (26.0 + dep * dep * 1.9); }
float ambientAt(vec3 wp, vec3 n){
  vec3 q = wp + n * 0.35;
  if (q.y < 8.95 && q.x > -58.0 && q.x < 4.2 && q.z > -78.95 && q.z < -61.05) {
    float a = 0.075 + 0.8 * exp((q.x - 4.2) / 5.5);
    if (q.x > -34.0) a += 0.62 * shipHatch(q, q.x > -15.0 ? vec4(-12.0, 0.0, -74.5, -65.5) : vec4(-30.0, -19.0, -74.5, -65.5));
    return min(a, 1.0);
  }
  if (q.y < 18.35 && q.y > 8.95 && q.x > -54.95 && q.x < -36.05 && q.z > -76.45 && q.z < -63.55) {
    if (q.y > 15.35 && q.x > -50.0) { float w = min(min(-36.0 - q.x, q.z + 76.5), -63.5 - q.z); return 0.20 + 0.5 * exp(-max(w, 0.0) * 0.4); }
    return 0.14;
  }
  return 1.0;
}`;

/** GLSL for setLightWalls: decks and bulkheads stop a lamp except where the ray goes through a doorway or a hatch, so light
 *  falls out of doors in the shape of the door. Keep in step with the walls below. */
export const SHIP_LIGHT = /* glsl */`
float lpIn(vec2 q, vec4 r){ vec2 a = smoothstep(r.xz - 0.05, r.xz + 0.05, q) * (1.0 - smoothstep(r.yw - 0.05, r.yw + 0.05, q)); return a.x * a.y; } // r = x0, x1, y0, y1
bool lpCut(float a, float b, float at){ return (a - at) * (b - at) < 0.0; }
float lightPass(vec3 p, vec3 l){
  if (l.x > 7.0 || l.x < -66.0 || l.z > -58.0 || l.z < -82.0 || l.y > 22.0) return 1.0;
  float o = 1.0; vec3 d = l - p; vec2 q; const vec4 HULL = vec4(-64.0, 4.0, -79.0, -61.0), HOUSE = vec4(-55.1, -35.9, -76.6, -63.4);
  if (lpCut(p.y, l.y, 8.94)) { q = (p + d * ((8.94 - p.y) / d.y)).xz; o *= max(1.0 - lpIn(q, HULL), max(max(lpIn(q, vec4(-12.0, 0.0, -74.5, -65.5)), lpIn(q, vec4(-30.0, -19.0, -74.5, -65.5))), max(lpIn(q, vec4(-25.2, -19.8, -63.3, -61.95)), lpIn(q, vec4(-55.0, -53.3, -74.4, -69.7))))); }
  if (lpCut(p.y, l.y, 4.94)) { q = (p + d * ((4.94 - p.y) / d.y)).xz; o *= 1.0 - max(max(lpIn(q, vec4(-34.0, 2.0, -78.5, -75.3)), lpIn(q, vec4(-34.0, 1.4, -64.7, -61.5))), lpIn(q, vec4(-55.0, -50.0, -76.5, -63.5))); }
  if (lpCut(p.y, l.y, 12.14)) { q = (p + d * ((12.14 - p.y) / d.y)).xz; o *= max(1.0 - lpIn(q, HOUSE), lpIn(q, vec4(-53.0, -51.4, -72.64, -69.0))); }
  if (lpCut(p.y, l.y, 15.34)) { q = (p + d * ((15.34 - p.y) / d.y)).xz; o *= max(1.0 - lpIn(q, HOUSE), lpIn(q, vec4(-55.0, -53.3, -73.2, -69.6))); }
  if (lpCut(p.y, l.y, 18.32)) { q = (p + d * ((18.32 - p.y) / d.y)).xz; o *= 1.0 - lpIn(q, HOUSE); }
  if (lpCut(p.x, l.x, -15.0)) { q = (p + d * ((-15.0 - p.x) / d.x)).zy; o *= max(1.0 - lpIn(q, vec4(-79.0, -61.0, 0.0, 8.94)), max(lpIn(q, vec4(-72.35, -70.65, 1.0, 3.25)), lpIn(q, vec4(-64.62, -63.47, 5.0, 7.15)))); }
  if (lpCut(p.x, l.x, -34.0)) { q = (p + d * ((-34.0 - p.x) / d.x)).zy; o *= max(1.0 - lpIn(q, vec4(-79.0, -61.0, 0.0, 8.94)), lpIn(q, vec4(-70.75, -69.25, 1.0, 3.2))); }
  if (lpCut(p.x, l.x, -50.0)) { q = (p + d * ((-50.0 - p.x) / d.x)).zy; o *= max(1.0 - lpIn(q, vec4(-79.0, -61.0, 0.0, 8.94)) - lpIn(q, vec4(-76.5, -63.5, 8.94, 18.3)), max(lpIn(q, vec4(-76.0, -74.8, 5.0, 7.15)), max(lpIn(q, vec4(-66.6, -65.4, 9.0, 11.15)), lpIn(q, vec4(-67.65, -66.35, 15.4, 17.55))))); }
  if (lpCut(p.x, l.x, -55.0)) { q = (p + d * ((-55.0 - p.x) / d.x)).zy; o *= 1.0 - lpIn(q, vec4(-76.5, -63.5, 5.0, 18.3)); }
  if (lpCut(p.x, l.x, -36.0)) { q = (p + d * ((-36.0 - p.x) / d.x)).zy; o *= max(1.0 - lpIn(q, vec4(-76.5, -63.5, 9.0, 18.3)), lpIn(q, vec4(-76.2, -63.8, 16.4, 17.7))); }
  for (int i = 0; i < 2; i++) { float Z = i == 0 ? -76.5 : -63.5, H = i == 0 ? -78.95 : -61.05;
    if (lpCut(p.z, l.z, Z)) { q = (p + d * ((Z - p.z) / d.z)).xy; o *= max(1.0 - lpIn(q, vec4(-55.0, -36.0, 9.0, 18.3)), lpIn(q, vec4(-49.6, -36.4, 16.4, 17.7))); }
    if (lpCut(p.z, l.z, H)) { q = (p + d * ((H - p.z) / d.z)).xy; o *= 1.0 - lpIn(q, vec4(-64.0, 4.0, -2.0, 8.94)); } }
  return o;
}
// no sun in the closed rooms of the house; on the bridge only what the windows and the port door let in (the shadow map draws the rest)
float sunPass(vec3 p, vec3 d){
  if (p.x < -55.12 || p.x > -35.92 || p.z < -76.62 || p.z > -63.42 || p.y > 18.3 || p.y < 5.0 || (p.y < 8.94 && p.x > -50.0)) return 1.0;
  if (p.y < 15.34 || p.x < -50.0) return 0.0;
  float tx = ((d.x < 0.0 ? -50.0 : -36.0) - p.x) / d.x, tz = ((d.z < 0.0 ? -76.5 : -63.5) - p.z) / d.z; vec3 q = p + d * min(tx, tz);
  if (tx < tz) return d.x < 0.0 ? 0.0 : lpIn(q.zy, vec4(-76.3, -63.7, 16.35, 17.75));
  return max(lpIn(q.xy, vec4(-49.7, -36.3, 16.35, 17.75)), lpIn(q.xy, vec4(-40.65, -39.35, 15.3, 17.6)));
}`;

export function* buildShip(q) {
  const ctx = q.ctx, ph = ctx.physics, k = q, cz = S.cz;
  const holes = q.hullHoles = holeTexture(), depth = holeDepth(holes), hullMat = q.mats.hull = plateMaterial(ctx.tex, 'hull', { rust: 0.5, hull: { holes }, side: THREE.DoubleSide });
  const at = new THREE.Matrix4().makeTranslation(0, 0, cz);
  for (const s of [-1, 1]) hullMesh(q, skin(-64.3, 4.6, -1, 9, beam, s), hullMat, depth, at);
  yield;
  // bulwarks: whole to the north; to the south there's a gap where the drift comes aboard
  hullMesh(q, skin(-64.3, 4.6, 9, 10.2, beam, -1), hullMat, depth, at);
  hullMesh(q, skin(-64.3, -15.2, 9, 10.2, beam, 1), hullMat, depth, at); hullMesh(q, skin(-0.4, 4.6, 9, 10.2, beam, 1), hullMat, depth, at);
  const HB = (x0, x1, y0, y1, z0, z1, o = {}) => k.slab(x0, x1, y0, y1, z0, z1, 'steelP', 0.4, { geo: false, extra: o });
  HB(-48, 3.4, -2, 9, S.z0, S.z0 + 1); HB(-48, 3.4, -2, 9, S.z1 - 1, S.z1);
  HB(3.4, 4.4, -2, 9, S.z0, S.z0 + 0.3); HB(3.4, 4.4, -2, 9, S.z1 - 0.3, S.z1); // the last ragged metre of plate at the break
  HB(-48, 3.4, 9, 10.2, S.z0, S.z0 + 0.2); HB(-48, -15.2, 9, 10.2, S.z1 - 0.2, S.z1); HB(-0.4, 3.4, 9, 10.2, S.z1 - 0.2, S.z1);
  yield;
  // the counter closes in, further the lower you look
  hullColliders(ph, beam, at, -64.3, -48, 1.1, [-1, 1, 2, 2.7, 3.4, 4.2, 5, 6, 7, 9, 10.2], Y => (Y < 9 ? 0.6 : 0.2));

  yield;
  // ---- decks ----
  k.deck(S.deck, [-55, 3.2, S.z0 + 0.05, S.z1 - 0.05], [HATCH2, HATCH3, COMPANION, [-55, -53.3, -74.4, -69.7]], { beams: 3.2, tint: [0.33, 0.20, 0.15] });
  for (let x = -63.5; x < -55; x += 1.5) { const b = beam(x + 0.4, 9) - 0.15; k.slab(x, x + 1.5, 8.88, 9, cz - b, cz + b, 'steelP', [0.33, 0.20, 0.15]); }
  yield;
  // the torn edge: plates, frames and pipe ends bent out of the break
  const R = q.rng;
  for (let i = 0; i < 34; i++) {
    const y = i < 16 ? S.deck - 0.06 : R.pick([1.0, 5.0, 5.0, 3, 7]), z = i < 16 ? S.z0 + 0.8 + i * 1.09 : R.sign() > 0 ? S.z0 + R.float(0.2, 2.6) : S.z1 - R.float(0.2, 2.6), w = R.float(0.5, 1.2), l = R.float(0.5, 2.1), droop = R.float(-0.75, 0.35);
    k.put(projUV(new THREE.BoxGeometry(l, 0.03, w, 3, 1, 1), 3), 'thin', [3.2 + Math.cos(droop) * l / 2, y + Math.sin(droop) * l / 2, z], [R.float(-0.25, 0.25), 0, droop], [0.3, 0.2, 0.16]);
  }
  for (let i = 0; i < 9; i++) { const z = R.float(-77, -63), y = R.pick([8.4, 8.2, 4.6]); k.wire([[2.6, y, z], [4.2, y - 0.4, z + 0.1], [4.7, y - 1.6, z + 0.2], [4.6 + R.float(-0.2, 0.3), y - R.float(2, 3.4), z + 0.15]], R.float(0.012, 0.035)); }
  for (const [y, z] of [[7.6, -77.6], [7.3, -77.7], [3.4, -62.4]]) k.pipe([-14.8, y, z], [3.9, y, z], 0.11, 'steelR', 0.35);
  k.slab(-58, 3.6, 0.7, S.hold, S.z0 + 1, S.z1 - 1, 'steelR', [0.26, 0.24, 0.22]);                 // tank top
  yield;
  // ribs up the sides, and the wooden sparring on the south wall that keeps the drift outside from showing
  for (let x = -49.2; x < 3; x += 1.6) for (const s of [-1, 1]) {
    const z = cz + s * 8.78; k.slab(x - 0.012, x + 0.012, 1, 8.9, Math.min(z, z - s * 0.42), Math.max(z, z - s * 0.42), 'steelR', 0.42, { solid: null }); k.slab(x - 0.07, x + 0.07, 1, 8.9, z - s * 0.42 - 0.012, z - s * 0.42 + 0.012, 'steelR', 0.42, { solid: null });
  }
  yield;
  // cargo battens: loose boards on cleats that kept sacks off the plating. Some have gone for firewood
  for (const [a, b] of [[-14.8, 1.6], [-33.8, -15.2]]) for (let y = 1.4; y < 8.6; y += 0.46) if (Math.abs(y - 5) > 0.27) for (let x = a; x < b - 0.5; x += 3.2) {
    if (k.vrng.chance(0.2)) continue; const e = Math.min(b, x + 3.16), v = k.vrng.float(0.8, 1.2); k.slab(x, e, y - 0.13, y + 0.13, -62.24, -62.19, 'board', v, { solid: null });
  }
  for (const [a, b] of [[-14.8, 1.6], [-33.8, -15.2]]) for (let x = a + 0.1; x < b; x += 1.6) k.slab(x - 0.05, x + 0.05, 1, 8.6, -62.19, -62.02, 'steelR', 0.35, { solid: null });
  yield;
  // web frames: deep plates standing off the skin, a flange along each edge, lightening holes left to the dark
  for (const [a, b] of [[-33.2, -15.6], [-14.2, 2.4]]) for (let x = a; x < b; x += 1.6) for (const [w, f] of [[-61.55, -62.0], [-78.45, -78.0]]) {
    k.slab(x - 0.012, x + 0.012, 1, 8.85, Math.min(w, f) - (w < -70 ? 0.4 : 0), Math.max(w, f) + (w < -70 ? 0 : 0.4), 'steelP', [0.42, 0.40, 0.34], { solid: null }); k.slab(x - 0.07, x + 0.07, 1, 8.85, f - 0.012, f + 0.012, 'steelP', [0.42, 0.40, 0.34], { solid: null }); }
  for (const y of [2.6, 6.7]) for (const [a, b] of [[-33.8, -15.2], [-14.8, 2.4]]) k.slab(a, b, y - 0.1, y + 0.1, -78.55, -78.05, 'steelR', 0.35, { solid: null }); // stringers
  k.slab(-14.8, 2.4, 1, 8.9, -61.9, -61.84, 'steelR', 0.3, { solid: null }); k.slab(-33.8, -15.2, 1, 8.9, -61.9, -61.84, 'steelR', 0.3, { solid: null });

  yield;
  // ---- bulkheads (x = -15, -34) and the engine room's after bulkhead (x = -50) ----
  k.wall('x', S.bulk1, -78.6, -61.4, 1, 8.9, [{ a: -71.5, w: 1.7, y: 1, h: 2.25 }, { a: -64.05, w: 1.15, y: 5, h: 2.15 }], { tint: GREEN });
  k.wall('x', S.bulk2, -78.6, -61.4, 1, 8.9, [{ a: -70, w: 1.5, y: 1, h: 2.2 }], { tint: GREEN });
  k.wall('x', -50, -78.6, -61.4, 1, 8.9, [{ a: -75.4, w: 1.2, y: 5, h: 2.15 }], { tint: CREAM });
  for (const bx of [S.bulk1, S.bulk2]) for (let z = -77.4; z < -62; z += 1.3) if (Math.abs(z + 71.5) > 1.2 && Math.abs(z + 70) > 1.1 && z < -65.2) k.slab(bx + 0.06, bx + 0.2, 1, 8.8, z - 0.03, z + 0.03, 'steelP', GREEN, { solid: null });
  yield;
  // watertight doors, left swung back on their dogs
  const leaf = (x, y, z, h, w, yaw) => { k.put(projUV(rbox(w, h, 0.09, 0.04, 2), 3), 'steelP', [x, y + h / 2, z], [0, yaw, 0], [0.36, 0.40, 0.36]); for (const sy of [0.3, 0.7]) k.put(cylGeo(0.02, 0.02, 0.3, 6, 1), 'steelC', [x + Math.sin(yaw) * 0.08, y + h * sy, z + Math.cos(yaw) * 0.08], [0, yaw, 1.2], Y); };
  leaf(-14.1, 1.1, -72.45, 2.0, 1.5, 0.12); leaf(-33.3, 1.1, -70.95, 2.0, 1.35, 0.2); leaf(-49.3, 5.1, -76.15, 2.0, 1.1, 0.1); leaf(-15.75, 5.05, -64.75, 2.0, 1.05, 0.1);
  k.sign('No 2 HOLD', 2.6, 0.5, [-14.92, 4.1, -71.5], [0, Math.PI / 2, 0]); k.sign('No 3 HOLD', 2.6, 0.5, [-15.09, 4.1, -71.5], [0, -Math.PI / 2, 0]); k.sign('ENGINE ROOM\nDANGER — HOT SURFACES', 2.6, 0.8, [-33.92, 3.8, -70], [0, Math.PI / 2, 0], { color: '#c9a63a' });

  for (const [name, f] of [['tween decks', tweenDecks], ['number two hold', hold2], ['number three hold', hold3], ['engine room', engineRoom], ['deckhouse', house], ['wheelhouse', wheelhouse], ['topsides', topsides], ['stern', stern]]) { yield name; yield* f(k); }
  yield 'bow half'; sunShafts(q); yield; yield* bowHalf(q, hullMat, depth);
}

function* tweenDecks(k) {
  const t = { beams: 1.6, tint: [0.34, 0.30, 0.25] }, y = S.tween;
  k.deck(y, [-15, 2.4, -78, -75.3], [], t); k.deck(y, [-15, 1.6, -64.7, -62], [], t); k.deck(y, [-15, -13.2, -75.3, -64.7], [], t); k.deck(y, [-9, -7.8, -65.9, -64.7], [], { tint: t.tint });
  k.deck(y, [-34, -15, -78, -75.3], [], t); k.deck(y, [-34, -15, -64.7, -62], [], t); k.deck(y, [-34, -32.3, -75.3, -64.7], [], t); k.deck(y, [-32.3, -31.5, -65.9, -64.7], [], { tint: t.tint });
  yield;
  // rails round every edge, open where the flights land
  k.rail(-13.2, -75.3, 1.6, -75.3, y); k.rail(-13.2, -75.2, -13.2, -64.7, y); k.rail(-13.2, -64.7, -9.1, -64.7, y); k.rail(-7.7, -64.7, 1.2, -64.7, y); k.rail(-9, -65.9, -9, -64.8, y);
  k.rail(-32.2, -75.3, -15.1, -75.3, y); k.rail(-32.3, -75.2, -32.3, -66, y); k.rail(-31.4, -64.7, -15.1, -64.7, y);
  yield;
  // pillars under the galleries, colliders and all: cover on the hold floor
  for (const x of [-11.4, -6.6, -1.6, -30, -25.4, -20.6]) for (const z of [-75.45, -64.55]) { k.pipe([x, 1, z], [x, 8.8, z], 0.13, 'steelP', [0.40, 0.36, 0.28], 12); k.ctx.physics.addCylinder(x, z, 0.14, 1, 8.8, 'metal'); }
  k.stairs(-3, 1, -65.3, '-x', 16, 0.25, 0.3, 1.1); k.stairs(-26.7, 1, -65.3, '-x', 16, 0.25, 0.3, 1.1);
  k.stairs(-24.8, 5, -62.66, '+x', 16, 0.25, 0.3, 1.1, { railR: false });
}

function* hold2(k) {
  const R = k.rng; k.floorY = 1;
  yield;
  // what the freighter was carrying, and what the mercenaries have brought: a lane down the middle, cover on both sides
  k.container(-9.2, 1, -73.4, 0.06, 'containerBlue'); k.container(-2.2, 1.02, -72.8, -0.1, 'containerRed'); k.container(-9.0, 3.6, -73.3, 0.02, 'containerGreen');
  k.crates(-12.6, -67.4, 4); k.crates(-5.6, -68.2, 3); k.crates(0.4, -67.2, 3);
  k.sandbagWall(-9.8, -69.2, -7.0, -68.9, 4); k.sandbagWall(-13.4, -69.6, -11.8, -69.2, 3);
  k.supplyCrate(-13.4, -76.6, 'ammo');
  for (const [x, z] of [[-0.6, -77.1], [-1.3, -77.3], [-0.9, -76.5], [-6.4, -63.0], [-7.1, -63.3]]) { k.put(cylGeo(0.29, 0.29, 0.88, 16, 1), 'steelR', [x, 1.44, z], null, R.pick([RED, GREY, [0.18, 0.28, 0.36]])); k.ctx.physics.addCylinder(x, z, 0.3, 1, 1.88, 'metal', { stand: true }); }
  yield;
  // a cargo net and falls hanging out of the hatch, a sling of sacks still on the hook
  for (const [x, z] of [[-6, -70], [-5.2, -70.6]]) k.pipe([x, 9.2, z], [x + 0.05, 15, z + 0.1], 0.02, 'rubberK', 1, 5);
  k.put(new THREE.PlaneGeometry(4.2, 3.4, 8, 6), 'net', [-3.4, 7.1, -65.55], [0.05, 0, 0], 0.8);
  k.wire([[-12, 8.6, -70], [-8, 7.7, -70.4], [-3, 7.5, -70.6], [1.8, 8.5, -70.4]], 0.02); k.lamp(-7.6, 7.45, -70.45, 0xffb469, 60, 17);
  k.floorY = null;
}

function rack(k, x, z, yaw, n = 1) { // server cabinets in a row, fronts toward +z of their own frame
  for (let i = 0; i < n; i++) {
    const o = (i - (n - 1) / 2) * 0.66, cx = x + Math.cos(yaw) * o, cz = z - Math.sin(yaw) * o;
    k.put(rbox(0.64, 2.06, 0.94, 0.015, 1), 'steelC', [cx, k.floorY + 1.03, cz], [0, yaw, 0], [0.10, 0.11, 0.12]);
    for (const s of [0, Math.PI]) { const g = new THREE.PlaneGeometry(0.60, 1.956); const uv = g.attributes.uv; for (let j = 0; j < 4; j++) uv.setXY(j, uv.getX(j) * 0.2 + (i + Math.round(x * 7)) * 0.2, uv.getY(j) * 0.652 + Math.round(z * 5) * 0.0296); k.put(g, s ? 'steelC' : 'leds', [cx + Math.sin(yaw + s) * 0.476, k.floorY + 1.04, cz + Math.cos(yaw + s) * 0.476], [0, yaw + s, 0], s ? [0.16, 0.17, 0.18] : 1); }
  }
  k.ctx.physics.addBox(x, k.floorY + 1.03, z, n * 0.33, 1.03, 0.47, yaw, 'metal');
}

function* hold3(k) {
  k.floorY = 1;
  yield;
  // the server farm: raised grating, rows of cabinets, ducted air, and a hatch full of sky above it
  const uvJ = k.k.jitter; k.k.jitter = false;                       // LED panels carry their own exact UVs
  for (const [x, z, n, yaw] of [[-20.4, -73.2, 7, 0], [-28.2, -73.2, 6, 0], [-19.9, -69.4, 5, Math.PI], [-28.4, -69.8, 5, 0], [-21.2, -67.0, 6, Math.PI]]) rack(k, x, z, yaw, n);
  k.k.jitter = uvJ;
  for (const z of [-74.6, -68.2]) { // spiral duct with branch drops
    k.pipe([-32.6, 4.25, z], [-16.4, 4.25, z], 0.27, 'steelC', [0.55, 0.56, 0.56], 16); for (const x of [-29, -25, -21, -17.6]) k.pipe([x, 4.2, z], [x, 3.3, z], 0.16, 'steelC', [0.55, 0.56, 0.56], 12);
    for (const x of [-31, -26.8, -22.6, -18.4]) k.pipe([x, 4.4, z], [x, 8.6, z], 0.012, 'steelP', 0.4, 4);
  }
  for (let i = 0; i < 9; i++) { const z = -76.9 + i * 0.13; k.wire([[-33.8, 3.2 + i * 0.03, -71.2 - i * 0.05], [-31, 2.9, z + 0.9], [-24, 3.05 + (i % 3) * 0.04, z], [-16, 3.0, z]], 0.022); }
  k.crate(-17.2, 1, -77.0, 1.9, 1.35, 1.1, 0.04, 'steelC', [0.42, 0.36, 0.14]); k.crate(-32.4, 1, -63.3, 1.5, 1.1, 0.9, 0.1, 'steelC', [0.25, 0.3, 0.24]); // genset, transit case
  k.sandbagWall(-24.9, -72.7, -24.7, -71.7, 4); k.crates(-17.6, -63.4, 3); k.supplyCrate(-32.2, -77.2, 'med');
  k.slab(-24.6, -23.0, 1, 1.78, -67.4, -66.5, 'steelC', [0.3, 0.32, 0.3]); k.put(rbox(0.5, 0.32, 0.03, 0.01, 1), 'steelC', [-23.7, 2.0, -66.9], [0.1, 0.3, 0], 0.1);
  k.lamp(-24.4, 3.9, -70.2, 0x7fc4ff, 34, 13, { glow: 0.55 }); k.lamp(-18, 6.9, -76.6, 0xffb469, 16, 9, { flicker: 0.12 });
  k.floorY = null;
}

function* engineRoom(k) {
  const y = S.tween, R = k.rng, t = { beams: 1.6, key: 'gratingK', tint: 0.6 };
  k.deck(y, [-50, -34, -78, -75.6], [], t); k.deck(y, [-50, -34, -64.4, -62], [], t); k.deck(y, [-50, -48.2, -75.6, -64.4], [], t); k.deck(y, [-42.5, -41.3, -75.6, -74.4], [], { key: 'gratingK', tint: 0.6 });
  k.rail(-41.2, -75.6, -34.2, -75.6, y); k.rail(-48.2, -75.6, -42.6, -75.6, y); k.rail(-42.5, -75.5, -42.5, -74.4, y); k.rail(-48.2, -75.5, -48.2, -64.5, y); k.rail(-48.2, -64.4, -34.2, -64.4, y);
  k.stairs(-36.5, 1, -75, '-x', 16, 0.25, 0.3, 1.1);
  yield;
  // the main engine: a six-cylinder two-stroke, three metres of it above the plates
  const ex0 = -46.6, ex1 = -38.2, G = [0.24, 0.34, 0.27];
  k.slab(ex0, ex1, 1, 1.55, -72.2, -67.8, 'steelR', 0.3); k.slab(ex0 + 0.2, ex1 - 0.2, 1.55, 3.3, -71.5, -68.5, 'steelP', G); k.slab(ex0 + 0.3, ex1 - 0.3, 3.3, 4.5, -71.1, -68.9, 'steelP', G);
  for (let i = 0; i < 6; i++) {
    const x = ex0 + 1.05 + i * 1.26;
    k.put(cylGeo(0.5, 0.54, 0.9, 22, 3), 'steelP', [x, 4.9, cz0], null, G); k.put(cylGeo(0.36, 0.42, 0.34, 18, 3), 'steelC', [x, 5.5, cz0], null, GREY); for (let b = 0; b < 8; b++) k.put(cylGeo(0.035, 0.035, 0.16, 6, 1), 'steelC', [x + Math.cos(b * 0.785) * 0.42, 5.42, cz0 + Math.sin(b * 0.785) * 0.42], null, 0.5);
    for (const s of [-1, 1]) { k.put(projUV(rbox(0.8, 1.05, 0.08, 0.05, 2), 3), 'steelP', [x, 2.35, cz0 + s * 1.53], null, [0.20, 0.29, 0.23]); for (const [a, b] of [[-0.3, -0.4], [0.3, -0.4], [-0.3, 0.4], [0.3, 0.4]]) k.put(cylGeo(0.03, 0.03, 0.1, 6, 1), 'steelC', [x + a, 2.35 + b, cz0 + s * 1.58], [Math.PI / 2, 0, 0], 0.55); }
    k.pipe([x, 5.0, cz0 + 0.4], [x, 5.3, cz0 + 1.35], 0.15, 'steelR', 0.4, 12); k.pipe([x + 0.3, 5.3, cz0 - 0.3], [x + 0.3, 4.2, cz0 - 1.2], 0.03, 'steelC', [0.5, 0.3, 0.16], 6);
  }
  k.pipe([ex0, 5.35, cz0 + 1.45], [ex1 + 0.6, 5.35, cz0 + 1.45], 0.36, 'steelR', [0.42, 0.40, 0.36], 18); k.pipe([ex0 + 0.3, 5.35, cz0 + 1.45], [ex0 + 0.3, 8.9, cz0 + 1.45], 0.36, 'steelR', [0.42, 0.40, 0.36], 18);
  k.pipe([ex0, 1.9, cz0], [ex0 - 1.6, 1.9, cz0], 0.62, 'steelC', GREY, 20); k.sign('MERIDIAN STAR · No 1 MAIN', 3.0, 0.32, [-42.4, 3.9, -68.89], [0, 0, 0], { color: '#c9b27a' });
  yield;
  // day tanks, switchboard, bench, pumps
  for (const x of [-46.4, -42.6]) { k.put(cylGeo(0.9, 0.9, 3.1, 24, 3), 'steelP', [x, 2.2, -63.3], [0, 0, Math.PI / 2], CREAM); k.ctx.physics.addBox(x, 2.1, -63.3, 1.55, 1.05, 0.9, 0, 'metal'); }
  k.slab(-38.6, -35.0, 1, 3.1, -63.0, -62.35, 'steelP', [0.33, 0.38, 0.34]); for (let i = 0; i < 6; i++) { k.put(cylGeo(0.11, 0.11, 0.04, 18, 1), 'port', [-38.2 + i * 0.58, 2.6, -63.02], [Math.PI / 2, 0, 0], 1); k.slab(-38.3 + i * 0.58, -38.1 + i * 0.58, 1.9, 2.1, -63.08, -63.0, 'steelC', i % 2 ? RED : GREY, { solid: null }); }
  k.slab(-49.6, -47.4, 1.8, 1.88, -67.4, -66.4, 'wood', 0.5); k.slab(-49.5, -49.3, 1, 1.8, -67.3, -66.5, 'steelR', 0.3, { solid: null }); k.slab(-47.7, -47.5, 1, 1.8, -67.3, -66.5, 'steelR', 0.3, { solid: null });
  for (const [x, z] of [[-36, -72.6], [-36, -67.2]]) { k.crate(x, 1, z, 1.1, 0.5, 0.8, 0, 'steelR', 0.35); k.put(cylGeo(0.3, 0.3, 0.8, 16, 1), 'steelP', [x, 1.85, z], null, [0.18, 0.28, 0.40]); k.ctx.physics.addCylinder(x, z, 0.4, 1, 2.3, 'metal'); }
  for (let i = 0; i < 11; i++) { const z = -77.7 + (i % 4) * 0.22, yy = 7.4 + (i % 5) * 0.24, r = R.float(0.04, 0.12); k.pipe([-49.8, yy, z], [-34.2, yy, z], r, i % 3 ? 'steelP' : 'steelR', R.pick([GREY, RED, [0.18, 0.28, 0.36], CREAM])); }
  for (const x of [-48.9, -45.2, -37.4]) { k.pipe([x, 1, -77.7], [x, 7.6, -77.7], 0.08, 'steelP', RED); k.put(new THREE.TorusGeometry(0.17, 0.02, 6, 18), 'steelP', [x, 2.3, -77.45], null, RED); }
  k.lamp(-41.6, 7.9, -73.6, 0xff3a22, 90, 17, { pulse: 2.1 }); k.lamp(-36.4, 4.2, -66.4, 0xffb469, 95, 17, { flicker: 0.06 });
}
const cz0 = S.cz;

function* house(k) {
  const H = S.house, y9 = S.deck, yb = S.bdeck, yw = S.bridge, W = { tint: WHITE, th: 0.16 };
  yield;
  // stairwell, down in the tween
  k.deck(5, [-55, -50, -76.5, -63.5], [], { tint: GREY }); k.wall('x', -55, -76.5, -63.5, 5, 9, [], { tint: CREAM }); k.wall('z', -76.5, -55, -50, 5, 9, [], { tint: CREAM }); k.wall('z', -63.5, -55, -50, 5, 9, [], { tint: CREAM });
  yield;
  // outer walls, three storeys. South A-deck door at x -51.9: dogged until they blow it
  k.wall('x', -55, -76.5, -63.5, y9, S.roof, [], W); k.wall('z', -76.5, -55, -36, y9, yw, [], W);
  k.wall('z', -63.5, -55, -36, y9, yw, [{ a: -51.9, w: 1.25, y: y9, h: 2.15 }], W); k.wall('x', -36, -76.5, -63.5, y9, yw, [], W);
  k.deck(yb, [-55, -36, -76.5, -63.5], [[-53.0, -51.4, -72.64, -69.0]], { tint: CREAM, beams: 2.3, beamKey: 'steelC' }); k.deck(yw, [-55, -36, -76.5, -63.5], [[-55, -53.3, -73.2, -69.6]], { tint: [0.30, 0.34, 0.30], beams: 2.3, beamKey: 'steelC' }); k.deck(S.roof, [-55.4, -35.2, -77, -63], [], { tint: WHITE, th: 0.16, beams: 2.4, beamKey: 'steelC' });
  k.wall('x', -50, -76.45, -63.55, y9, yb - 0.12, [{ a: -66, w: 1.2, y: y9, h: 2.15 }], { tint: CREAM }); k.wall('x', -50, -76.45, -63.55, yb, yw - 0.12, [], { tint: CREAM });
  k.wall('x', -50, -76.45, -63.55, yw, S.roof - 0.16, [{ a: -67, w: 1.3, y: yw, h: 2.15 }], { tint: CREAM });
  yield;
  // flights: 5 → 9 → 12.2 → 15.4
  k.stairs(-54.15, 5, -74.2, '+z', 16, 0.25, 0.28, 1.4, { railL: false }); k.stairs(-52.2, y9, -69.0, '-z', 13, 3.2 / 13, 0.28, 1.4); k.stairs(-54.15, yb, -73.2, '+z', 13, 3.2 / 13, 0.28, 1.4, { railL: false });
  k.rail(-53.25, -74.4, -53.25, -69.8, y9); k.rail(-53.0, -74.45, -54.9, -74.45, y9); k.rail(-53.05, -68.9, -51.4, -68.9, yb); k.rail(-51.35, -72.5, -51.35, -69, yb); k.rail(-53.25, -73.2, -53.25, -69.7, yw); k.rail(-54.9, -73.3, -53.3, -73.3, yw);
  k.lamp(-52.4, 11.4, -65.2, 0xffc27a, 16, 9, { flicker: 0.08 }); k.lamp(-51, 7.9, -72.2, 0xffc27a, 12, 8, { flicker: 0.16 }); k.lamp(-51.2, 17.6, -71, 0xffc27a, 10, 7);
  const closed = (x, y, z, yaw, tx) => { k.put(projUV(rbox(1.0, 2.0, 0.08, 0.05, 2), 3), 'steelP', [x, y + 1.05, z], [0, yaw, 0], [0.34, 0.26, 0.18]); k.put(cylGeo(0.02, 0.02, 0.24, 6, 1), 'steelC', [x + Math.sin(yaw) * 0.09, y + 1.0, z + Math.cos(yaw) * 0.09], [0, yaw, 1.5], 0.6); if (tx) k.sign(tx, 0.7, 0.14, [x + Math.sin(yaw) * 0.075, y + 1.75, z + Math.cos(yaw) * 0.075], [0, yaw, 0]); };
  closed(-50.06, yb, -74.6, -Math.PI / 2, 'CAPTAIN'); closed(-50.06, yb, -66, -Math.PI / 2, 'RADIO'); closed(-36.1, y9, -66.2, -Math.PI / 2); closed(-35.88, y9, -66.2, Math.PI / 2, 'CREW'); closed(-35.88, y9, -73.8, Math.PI / 2);
  yield;
  // A deck mess: they've been sleeping here
  k.floorY = y9;
  for (const [x, z] of [[-45.5, -73.6], [-41, -73.6], [-41, -67]]) { k.slab(x - 1.1, x + 1.1, 9.72, 9.78, z - 0.42, z + 0.42, 'board', 1.1); k.pipe([x, 9, z], [x, 9.72, z], 0.06, 'steelC', GREY); for (const s of [-1, 1]) k.slab(x - 1.1, x + 1.1, 9.42, 9.47, z + s * 0.82 - 0.16, z + s * 0.82 + 0.16, 'board', 1.0, { solid: 'wood' }); }
  for (const z of [-75.9, -74.6]) for (const yy of [9.35, 10.35]) { k.slab(-39.0, -37.0, yy, yy + 0.14, z - 0.38, z + 0.38, 'canvas', 0.7, { solid: 'foliage' }); } for (const x of [-39, -37]) k.pipe([x, 9, -76.2], [x, 11, -76.2], 0.03, 'steelC', GREY);
  k.supplyCrate(-47.6, -75.4, 'ammo'); k.crates(-47.4, -65.2, 2); k.lamp(-43.4, 11.55, -70, 0xffb469, 30, 13); k.floorY = null;
  k.sign('EMERGENCY STATIONS\nMUSTER ON THE LEE SIDE', 1.8, 0.6, [-50.09, 10.9, -71.6], [0, -Math.PI / 2, 0], { color: '#8a2a1c', bg: 'rgba(214,206,184,0.9)' });
  k.sign('↑ BRIDGE', 1.2, 0.3, [-54.9, 7.4, -67], [0, Math.PI / 2, 0], { color: '#7a2418' }); k.sign('↑ BRIDGE', 1.2, 0.3, [-50.09, 10.6, -73.6], [0, -Math.PI / 2, 0], { color: '#7a2418' });
  yield;
  // the things a crew's mess has: lockers, pipes and a cable tray overhead, a heater, an extinguisher, a notice board
  k.lockers(-49.72, 9, -73.4, 8); k.tray([-49.8, 11.42, -68.4], [-36.2, 11.42, -68.4]); k.pipeRun([[-49.9, 11.5, -76.2], [-36.1, 11.5, -76.2]], [[0.07, CREAM], [0.05, RED], [0.035, GREY], [0.11, [0.56, 0.54, 0.48]]], [0, 0, 0.19]);
  k.pipeRun([[-36.3, 9, -76.1], [-36.3, 12.0, -76.1]], [[0.07, CREAM], [0.05, RED]], [0, 0, 0.17]); k.heater(-44.4, 9.12, -63.68, 1.5); k.heater(-39.4, 9.12, -63.68, 1.5); k.extinguisher(-36.2, 9, -69.4); k.extinguisher(-50.2, 5, -73);
  k.sign('CREW NOTICES\nWATER IS RATIONED. 4 LITRES A MAN.\nPUMPS OFF AT 2200.\nNO SMOKING BELOW THE TWEEN DECK.\nWHOEVER HAS THE CHESS SET, PUT IT BACK.', 1.1, 0.8, [-41.2, 10.75, -76.4], [0, 0, 0], { color: '#2b2721', bg: 'rgba(206,196,168,0.95)', wear: 0.05, font: '600 60px Helvetica, Arial, sans-serif' });
  k.tray([-54.8, 11.5, -64.2], [-50.2, 11.5, -64.2]); k.pipeRun([[-54.8, 5, -64.0], [-54.8, 15.2, -64.0]], [[0.08, CREAM], [0.05, RED], [0.04, GREY]], [0, 0, -0.18]);
  yield;
  // portholes, a few lit
  const port = (x, y, z, ry, lit) => { k.put(new THREE.TorusGeometry(0.24, 0.05, 8, 22), 'steelC', [x, y, z], [0, ry, 0], [0.42, 0.33, 0.18]); const g = new THREE.CircleGeometry(0.22, 20); k.put(g, lit ? 'warm' : 'port', [x + Math.sin(ry) * 0.012, y, z + Math.cos(ry) * 0.012], [0, ry, 0], 1); };
  for (const yy of [10.7, 13.9]) for (const x of [-46.6, -44, -41.4, -38.6]) { port(x, yy, -63.41, 0, (x === -41.4) === (yy < 11)); port(x, yy, -76.59, Math.PI, x === -44 && yy > 12); }
  for (const yy of [10.7, 13.9]) for (const z of [-75, -71.6, -68.4, -64.6]) port(-35.91, yy, z, Math.PI / 2, z === -71.6 || (yy < 11 && z === -68.4));

  yield;
  // outside stair and wings
  k.stairs(-50.8, y9, -63.02, '+x', 13, 3.2 / 13, 0.28, 0.9, { railL: false }); k.deck(yb, [-47.16, -46, -63.45, -62.5], [], { key: 'gratingK' }); k.rail(-47.1, -62.5, -46, -62.5, yb); k.stairs(-46, yb, -63.02, '+x', 13, 3.2 / 13, 0.28, 0.9, { railL: false });
  k.deck(yw, [-42.36, -36.3, -63.45, -60.9], [], { tint: GREY }); k.rail(-42.36, -60.95, -36.3, -60.95, yw); k.rail(-36.3, -60.95, -36.3, -63.4, yw); k.rail(-42.36, -62.45, -42.36, -61, yw);
  k.deck(yw, [-44, -36.3, -79.1, -76.55], [], { tint: GREY }); k.rail(-44, -79.05, -36.3, -79.05, yw); k.rail(-36.3, -79.05, -36.3, -76.6, yw); k.rail(-44, -79.05, -44, -76.6, yw);
  for (const x of [-42, -37]) { k.bar([x, 15.2, -61.2], [x, 12.8, -63.4], 0.1, 0.1); k.bar([x, 15.2, -78.8], [x, 12.8, -76.6], 0.1, 0.1); }
  yield;
  // the two ways in that are shut until the hold
  const door = (x, y, z, text) => {
    const g = new THREE.Group(); g.position.set(x - 0.6, y, z);
    const leafM = new THREE.Mesh(projUV(rbox(1.2, 2.1, 0.09, 0.05, 2), 3), k.mats.steelP); const c = new Float32Array(leafM.geometry.attributes.position.count * 3); for (let i = 0; i < c.length; i += 3) c.set([0.42, 0.40, 0.33], i); leafM.geometry.setAttribute('color', new THREE.BufferAttribute(c, 3)); if (!leafM.geometry.attributes.aFlat) leafM.geometry.setAttribute('aFlat', leafM.geometry.attributes.normal.clone());
    leafM.position.set(0.6, 1.06, 0); leafM.castShadow = leafM.receiveShadow = true; g.add(leafM); k.group.add(g);
    const col = k.ctx.physics.addBox(x, y + 1.05, z, 0.62, 1.05, 0.08, 0, 'metal');
    const d = { g, col, open: false, a: 0, pos: v3(x, y + 1.1, z) };
    d.set = open => { d.open = open; col.enabled = !open; if (!open) { d.a = 0; g.rotation.y = 0; } };
    k.updaters.push(dt => { const t = d.open ? 2.2 : 0; if (d.a !== t) { d.a += (t - d.a) * (1 - Math.exp(-dt * 9)); g.rotation.y = d.a; } });
    return d;
  };
  k.doors = { adeck: door(-51.9, y9, -63.5), wing: door(-40, yw, -63.5) };
  ladderGate(k, k.doors.wing);
}

/** The outside ladder leads only to the wing door, so while that door is shut its foot is caged off, the way crews close outside
 *  ladders in pirate waters (BMP5: block the accommodation block's outside stairs, razor wire; mscio.eu/bmp/bmp5/bmp5-section-5). The charge that opens the door
 *  takes the gate too: gate and door are one switch, so no checkpoint can set one without the other. */
function ladderGate(k, door) {
  const y = S.deck, x0 = -51.0, x1 = -48.7, zi = -63.42, zo = -62.49, h = 2.15, steel = [0.20, 0.19, 0.17], kb = k.k, rng = k.rng, ph = k.ctx.physics;
  k.rng = new RNG(51); // painted wear, from its own dice: the site's stay in step
  const panel = (at, w) => { // at(u, h): along the panel and up
    for (const v of [0.08, h / 2, h]) k.bar(at(0, v), at(w, v), 0.05, 0.05, 'steelR', steel);
    for (let i = 0, n = Math.round(w / 0.115); i <= n; i++) k.bar(at(i * w / n, 0.04), at(i * w / n, h + (i % n ? 0.12 : 0)), i % n ? 0.022 : 0.06, i % n ? 0.022 : 0.06, 'steelR', steel);
  };
  const wire = (a, b) => { const L = Math.hypot(b[0] - a[0], b[2] - a[2]), n = Math.round(L / 0.1), alongX = Math.abs(b[0] - a[0]) > 0.1; for (let i = 0; i <= n; i++) { const t = i / n; k.put(new THREE.TorusGeometry(0.17 + (i % 3) * 0.012, 0.007, 3, 12), 'steelC', [a[0] + (b[0] - a[0]) * t, a[1], a[2] + (b[2] - a[2]) * t], [0, (alongX ? Math.PI / 2 : 0) + (i % 2 ? 0.45 : -0.45), 0], 0.62); } };
  panel((u, v) => [x0 + u, y + v, zo], x1 - x0); panel((u, v) => [x1, y + (v > 1 ? v * 0.8 : v), zi + u], zo - zi); wire([x0, y + h + 0.2, zo], [x1, y + h + 0.2, zo]);
  ph.addBox((x0 + x1) / 2, y + 1.1, zo, (x1 - x0) / 2 + 0.03, 1.15, 0.03, 0, 'metal', { walkable: false, playerClip: true, noRay: true }); ph.addBox(x1, y + 0.85, (zi + zo) / 2, 0.03, 0.88, 0.46, 0, 'metal', { walkable: false, noRay: true });
  // over the walkway where you see it on the way aft, and again on the gate
  const RED_BG = 'rgba(96,22,14,0.96)', say = (t, w, hh, pos, ry) => k.sign(t, w, hh, pos, [0, ry, 0], { color: '#9c927c', bg: RED_BG, wear: 0.12 });
  const board = 'BRIDGE LADDER CHAINED\nWAY UP IS INSIDE: HOLD 3', bx = x1 + 0.02, by = y + 2.62, bz = zo + 0.62;
  k.slab(bx - 0.012, bx + 0.012, by - 0.21, by + 0.21, bz - 0.6, bz + 0.6, 'steelC', 0.3, { solid: null }); k.bar([bx, y + h, zo], [bx, by + 0.26, zo], 0.05); k.bar([bx, by + 0.24, zo], [bx, by + 0.24, bz + 0.6], 0.04);
  say(board, 1.18, 0.4, [bx + 0.014, by, bz], Math.PI / 2); say(board, 1.18, 0.4, [bx - 0.014, by, bz], -Math.PI / 2);
  // the gate itself, built round its own middle so it can be thrown
  const gate = new THREE.Group(), w = zo - zi - 0.06, home = v3(x0, y + h / 2, (zi + zo) / 2); k.k = new KitBatch();
  panel((u, v) => [0, v - h / 2, u - w / 2], w);
for (let n = 0; n < 2; n++) for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2; k.put(new THREE.TorusGeometry(0.02, 0.0065, 5, 10), 'steelC', [Math.cos(a) * 0.055, 0.02 + n * 0.05 + Math.sin(a) * 0.02, w / 2 - 0.05 + Math.sin(a) * 0.12], [i % 2 ? 1.57 : 0, 1.57 - a, 0], 0.3, [1.4, 1, 1]); } // chain, twice round the post
  k.put(rbox(0.035, 0.075, 0.06, 0.012, 1), 'steelC', [-0.085, -0.05, w / 2 - 0.05], null, Y); k.put(new THREE.TorusGeometry(0.02, 0.006, 5, 10), 'steelC', [-0.085, -0.008, w / 2 - 0.05], [0, 1.57, 0], 0.5);
  wire([0, h / 2 + 0.2, -w / 2], [0, h / 2 + 0.2, w / 2]); k.slab(-0.05, -0.03, 0.2, 0.62, -0.4, 0.4, 'steelC', 0.3, { solid: null }); k.k.build(k.mats, gate); k.k = kb;
  const plate = say('CHAINED SHUT\nBRIDGE: INSIDE STAIR\nVIA HOLD 3', 0.78, 0.4, [-0.054, 0.41, 0], -Math.PI / 2); gate.add(plate); gate.position.copy(home); k.group.add(gate); k.rng = rng;
  const col = ph.addBox(x0, y + 1.1, home.z, 0.04, 1.15, 0.47, 0, 'metal', { walkable: false, noRay: true });
  // thrown clear of the ladder, to lie on its edge against the bulwark
  const lean = 0.2, end = v3(-49.3, y + 0.5, -61.38), qEnd = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(v3(0, Math.sin(lean), -Math.cos(lean)), v3(-1, 0, 0), v3(0, Math.cos(lean), Math.sin(lean)))), T = 0.75;
  const G = k.gate = { g: gate, col, pos: home.clone(), open: false, t: T };
  G.set = open => { if (open && !G.open) G.t = 0; G.open = open; col.enabled = !open; if (!open) { G.t = T; gate.position.copy(home); gate.quaternion.identity(); } };
  k.updaters.push(dt => { if (!G.open || G.t >= T) return; G.t = Math.min(T, G.t + dt); const t = G.t / T; gate.position.lerpVectors(home, end, t); gate.position.y += Math.sin(t * Math.PI) * 0.9; gate.quaternion.identity().slerp(qEnd, t * t * (3 - 2 * t)); });
  const set = door.set; door.set = open => { set(open); G.set(open); };
}

function* wheelhouse(k) {
  const y = S.bridge, top = S.roof - 0.16, sill = y + 1.0, wh = 1.3, W = { tint: WHITE, th: 0.14, frame: false };
  const win = (a0, a1, n) => Array.from({ length: n }, (_, i) => ({ a: a0 + (a1 - a0) * (i + 0.5) / n, w: (a1 - a0) / n - 0.12, y: sill, h: wh }));
  k.wall('x', -36, -76.5, -63.5, y, top, win(-76.2, -63.8, 9), W);
  k.wall('z', -76.5, -50, -36, y, top, [...win(-49.6, -42.4, 5), { a: -40, w: 1.2, y, h: 2.15 }, { a: -37.4, w: 2.0, y: sill, h: wh }], W);
  k.wall('z', -63.5, -50, -36, y, top, [...win(-49.6, -42.4, 5), { a: -40, w: 1.2, y, h: 2.15 }, { a: -37.4, w: 2.0, y: sill, h: wh }], W);
  k.wall('z', -76.5, -55, -50, y, top, [], W); k.wall('z', -63.5, -55, -50, y, top, [], W);
  yield;
  // salted glass: you can see through it, bodies can't pass it, a round can
  const pane = (x0, x1, z0, z1) => k.slab(x0, x1, sill, sill + wh, z0, z1, 'pane', 1, { extra: { noRay: true, walkable: false } });
  pane(-36.01, -35.99, -76.2, -63.8); for (const z of [-76.5, -63.5]) { pane(-49.6, -42.4, z - 0.01, z + 0.01); pane(-38.4, -36.4, z - 0.01, z + 0.01); }
  yield;
  // consoles under the forward windows, telegraph, wheel, chart table with the relay terminal on it
  const con = (z, w, tint) => { k.slab(-37.1, -36.4, y, y + 0.92, z - w / 2, z + w / 2, 'steelP', tint); k.put(projUV(rbox(0.78, 0.06, w, 0.02, 1), 3), 'steelP', [-36.78, y + 1.0, z], [0, 0, -0.32], tint); for (let i = 0; i < w / 0.34; i++) k.put(cylGeo(0.08, 0.08, 0.03, 16, 1), i % 3 ? 'port' : 'steelC', [-36.8, y + 1.035, z - w / 2 + 0.2 + i * 0.34], [0, 0, -0.32], i % 3 ? 1 : Y); };
  con(-74, 3, GREEN); con(-70, 2.6, GREEN); con(-66.4, 2.8, GREEN);
  k.pipe([-38.3, y, -70], [-38.3, y + 1.0, -70], 0.14, 'wood', 0.35, 14); k.put(new THREE.TorusGeometry(0.42, 0.028, 8, 30), 'wood', [-38.52, y + 1.12, -70], [0, Math.PI / 2, 0], 0.4); for (let i = 0; i < 8; i++) k.pipe([-38.52, y + 1.12, -70], [-38.52, y + 1.12 + Math.sin(i * 0.785) * 0.56, -70 + Math.cos(i * 0.785) * 0.56], 0.014, 'wood', 0.4, 6);
  k.ctx.physics.addCylinder(-38.35, -70, 0.3, y, y + 1.5, 'wood');
  k.pipe([-38.2, y, -72.2], [-38.2, y + 1.0, -72.2], 0.09, 'steelC', [0.55, 0.42, 0.16], 14); k.put(cylGeo(0.19, 0.19, 0.16, 24, 1), 'steelC', [-38.2, y + 1.12, -72.2], [Math.PI / 2, 0, 0], [0.55, 0.42, 0.16]); k.ctx.physics.addCylinder(-38.2, -72.2, 0.2, y, y + 1.2, 'metal');
  k.slab(-43.5, -41.7, y, y + 0.95, -71.1, -68.9, 'board', [1.0, 0.72, 0.50], { solid: 'wood' }); k.slab(-43.6, -41.6, y + 0.95, y + 1.0, -71.2, -68.8, 'board', [1.15, 0.80, 0.54], { solid: 'wood' });
  const T = k.terminal = { pos: v3(-42.4, y + 1.2, -70) };
  k.put(rbox(0.7, 0.16, 0.5, 0.03, 2), 'steelC', [-42.4, y + 1.08, -70], null, [0.13, 0.15, 0.13]); k.put(rbox(0.68, 0.46, 0.05, 0.02, 2), 'steelC', [-42.4, y + 1.38, -70.3], [-0.25, 0, 0], [0.13, 0.15, 0.13]);
  const scr = T.screen = terminalScreen(); const sm = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.38), new THREE.MeshBasicMaterial({ map: scr.tex, toneMapped: true, color: new THREE.Color(2.2, 2.2, 2.2) })); sm.position.set(-42.4, y + 1.385, -70.272); sm.rotation.x = -0.25; k.group.add(sm);
  k.updaters.push((dt, t) => scr.draw(t));
  k.wire([[-42.2, y + 1.1, -70.2], [-41.6, y + 1.0, -70.9], [-41.5, y + 0.02, -71.3], [-46, y + 0.02, -74.6], [-49.3, y + 0.3, -75.6], [-49.5, y + 2.6, -75.9]], 0.03); k.wire([[-42.6, y + 1.1, -70.2], [-43.7, y + 1.0, -70.6], [-43.8, y + 0.02, -71], [-47, y + 0.02, -73.8], [-49.4, y + 0.3, -75]], 0.024);
  k.floorY = y; const uvJ = k.k.jitter; k.k.jitter = false; rack(k, -48.3, -75.2, 0, 4); k.k.jitter = uvJ;
  k.crate(-46.2, y, -65.0, 2.2, 0.85, 0.8, 0, 'steelP', GREEN); k.put(rbox(0.9, 0.5, 0.4, 0.03, 2), 'steelC', [-46.4, y + 1.1, -65], null, 0.12); k.supplyCrate(-48.9, -71.8, 'med'); k.supplyCrate(-48.8, -69.6, 'ammo');
  k.tray([-49.8, y + 2.36, -66.2], [-36.4, y + 2.36, -66.2]); k.tray([-49.8, y + 2.36, -74.2], [-36.4, y + 2.36, -74.2]); k.extinguisher(-49.8, y, -65.2); k.chart(-42.85, y + 1.006, -69.45);
  k.floorY = null; k.lamp(-44.6, y + 2.3, -70, 0xffc98a, 8, 12, { glow: 0.3 });
  k.sign('PORT', 0.6, 0.18, [-40, y + 2.45, -76.42], [0, 0, 0]); k.sign('STARBOARD', 0.9, 0.18, [-40, y + 2.45, -63.58], [0, Math.PI, 0]);
}

function terminalScreen() {
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 320; const c = cv.getContext('2d'), tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const s = { tex, state: 'idle', k: 0, last: -1 };
  s.draw = t => {
    if (t - s.last < 0.25) return; s.last = t;
    c.fillStyle = '#04100e'; c.fillRect(0, 0, 512, 320); c.font = '600 20px ui-monospace, Menlo, monospace'; c.fillStyle = '#6ff0c8'; c.fillText('KARASU NET · NODE 7 · MERIDIAN', 18, 32); c.fillStyle = '#2c7f6c'; c.fillRect(18, 44, 476, 2);
    c.font = '16px ui-monospace, Menlo, monospace';
    if (s.state === 'idle') for (let i = 0; i < 10; i++) { const n = Math.floor(t * 2) + i; c.fillStyle = i === 9 ? '#a9ffe6' : '#3fae92'; c.fillText(`${(n * 7919 % 65536).toString(16).padStart(4, '0')}  relay ${String(n * 31 % 24).padStart(2, '0')}  ${n % 5 ? 'link ok' : 'RETRY · DUST'}  ${(n * 53 % 97)}ms`, 18, 74 + i * 24); }
    else if (s.state === 'done') { c.fillStyle = '#a9ffe6'; c.font = '700 40px ui-monospace, Menlo, monospace'; c.fillText('COPY COMPLETE', 92, 150); c.fillStyle = '#ff6a4a'; c.font = '700 26px ui-monospace, Menlo, monospace'; if (Math.floor(t * 3) % 2) c.fillText('SCUTTLE CHARGES ARMED', 92, 210); }
    else { c.fillStyle = '#ff9a4a'; c.fillText('UNAUTHORISED DEVICE ON BUS 0', 18, 76); c.fillStyle = '#123c34'; c.fillRect(18, 130, 476, 40); c.fillStyle = '#6ff0c8'; c.fillRect(18, 130, 476 * s.k, 40); c.font = '700 44px ui-monospace, Menlo, monospace'; c.fillText(`${Math.floor(s.k * 100)}%`, 18, 230); c.font = '16px ui-monospace, Menlo, monospace'; c.fillText('copying  /basin/routes  /basin/payroll  /basin/names', 18, 268); }
    tex.needsUpdate = true;
  };
  return s;
}

function* topsides(k) {
  const y = S.deck, R = k.rng;
  yield;
  // hatch coamings, their steel covers thrown aside
  for (const [x0, x1, z0, z1] of [HATCH2, HATCH3]) { const c = { solid: 'metal' }; k.slab(x0 - 0.14, x0, y, y + 0.95, z0 - 0.14, z1 + 0.14, 'steelP', RED, c); k.slab(x1, x1 + 0.14, y, y + 0.95, z0 - 0.14, z1 + 0.14, 'steelP', RED, c); k.slab(x0, x1, y, y + 0.95, z0 - 0.14, z0, 'steelP', RED, c); k.slab(x0, x1, y, y + 0.95, z1, z1 + 0.14, 'steelP', RED, c); for (let x = x0 + 0.6; x < x1; x += 1.3) for (const [z, s] of [[z0 - 0.14, -1], [z1 + 0.14, 1]]) k.slab(x - 0.02, x + 0.02, y, y + 0.9, Math.min(z, z + s * 0.2), Math.max(z, z + s * 0.2), 'steelP', RED, { solid: null }); }
  for (let i = 0; i < 4; i++) k.crate(-33.2 + i * 0.03, y + i * 0.2, -70 + R.float(-0.1, 0.1), 2.4, 0.2, 7.6, R.float(-0.03, 0.03), 'steelR', [0.38, 0.22, 0.16]);
  k.crate(-26, y + 0.98, -73.3, 5.4, 0.18, 2.2, 0.16, 'steelR', [0.38, 0.22, 0.16]);
  yield;
  // companionway down to the server hold
  k.slab(-25.3, -25.18, y, y + 0.9, -63.4, -61.9, 'steelP', RED); k.slab(-25.3, -19.8, y, y + 0.9, -63.42, -63.32, 'steelP', RED); k.rail(-25.2, -62, -19.95, -62, y); k.sign('HOLD 3 · BRIDGE ↓', 2.6, 0.46, [-22.6, y + 0.52, -63.43], [0, Math.PI, 0]);
  for (const x of [-25.2, -19.9]) k.pipe([x, y, -63.36], [x, y + 2.2, -63.36], 0.03, 'steelP', Y); k.bar([-25.2, y + 2.2, -63.36], [-19.9, y + 2.2, -63.36], 0.05); k.put(new THREE.PlaneGeometry(5.4, 1.5, 10, 3), 'canvas', [-22.55, y + 2.16, -62.65], [-Math.PI / 2 + 0.1, 0, 0], 0.75);
  yield;
  // samson posts and derricks between the hatches; winches at their feet
  for (const z of [-75.6, -64.4]) { k.pipe([-15.5, y, z], [-15.5, 19.5, z], 0.3, 'steelP', CREAM, 16); k.put(cylGeo(0.42, 0.3, 0.5, 14, 1), 'steelP', [-15.5, 19.7, z], null, CREAM); k.ctx.physics.addCylinder(-15.5, z, 0.32, y, 19.5, 'metal'); }
  k.pipe([-15.5, 18.4, -75.6], [-15.5, 18.4, -64.4], 0.22, 'steelP', CREAM, 14);
  const boom = (a, b) => { k.pipe(a, b, 0.17, 'steelP', CREAM, 12); k.wire([[-15.5, 19.4, a[2]], [(b[0] - 15.5) / 2, (19.4 + b[1]) / 2 - 0.4, (a[2] + b[2]) / 2], b], 0.022); };
  boom([-15.2, 10.2, -75.6], [-6, 15.4, -70]); boom([-15.8, 10.2, -64.4], [-27.5, 16.6, -68.4]); boom([-15.8, 10.2, -75.6], [-29.6, 11.1, -76.4]); k.wire([[-27.5, 16.6, -68.4], [-27.4, 13, -68.4], [-27.5, 10.6, -68.4]], 0.02); k.put(new THREE.TorusGeometry(0.16, 0.045, 8, 14, 4.6), 'steelR', [-27.5, 10.4, -68.4], null, 0.3);
  for (const z of [-73.2, -66.8]) { k.crate(-15.5, y, z, 1.3, 0.4, 1.6, 0, 'steelR', GREEN); k.put(cylGeo(0.34, 0.34, 1.1, 18, 1), 'steelR', [-15.5, y + 0.72, z], [Math.PI / 2, 0, 0], 0.35); for (const s of [-1, 1]) k.put(cylGeo(0.5, 0.5, 0.06, 20, 1), 'steelP', [-15.5, y + 0.72, z + s * 0.56], [Math.PI / 2, 0, 0], GREEN); k.ctx.physics.addBox(-15.5, y + 0.6, z, 0.55, 0.6, 0.8, 0, 'metal'); }
  yield;
  // cowl ventilators, bollards, a coil of hawser, merc clutter
  const cowl = (x, z, yaw, h = 1.7) => { k.pipe([x, y, z], [x, y + h, z], 0.24, 'steelP', CREAM, 16); const g = new THREE.SphereGeometry(0.42, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.62); g.rotateX(-Math.PI / 2 - 0.2); k.put(projUV(g, 3), 'thin', [x, y + h + 0.18, z], [0, yaw, 0], CREAM); k.ctx.physics.addCylinder(x, z, 0.26, y, y + h + 0.4, 'metal'); };
  cowl(-34.8, -77.6, 0.6); cowl(-34.8, -62.4, 2.2); cowl(-17.8, -77.4, 0.2, 1.4); cowl(-13.2, -62.6, 2.8, 1.4);
  for (const x of [-46, -20, -8]) for (const s of [-1, 1]) { if (s > 0 && x > -15) continue; const z = S.cz + s * 8.2; for (const d of [-0.35, 0.35]) { k.put(cylGeo(0.13, 0.13, 0.5, 14, 1), 'steelR', [x + d, y + 0.25, z], null, 0.3); k.put(cylGeo(0.17, 0.17, 0.06, 14, 1), 'steelR', [x + d, y + 0.5, z], null, 0.3); } k.ctx.physics.addBox(x, y + 0.25, z, 0.5, 0.25, 0.15, 0, 'metal'); }
  k.floorY = y; k.sandbagWall(-18.4, -63.9, -18.0, -61.9, 4); k.sandbagWall(-31.6, -63.8, -31.4, -61.9, 4); k.sandbagWall(-13.4, -76.8, -11.4, -76.9, 3); k.crates(-33.6, -76.0, 3); k.floorY = null;
  yield;
  // sand on the deck, thickest where the drift comes over the rail
// blown sand: a low heap whose skirt runs out to nothing, rippled by the same wind as the ground (one texture space, world metres)
  const sand = (x, z, sx, sz, h, yaw = 0) => {
    const N = 22, pos = [0, h, 0], idx = [], c = Math.cos(yaw), s = Math.sin(yaw);
    for (let r = 1; r <= N; r++) for (let a = 0; a < 96; a++) { const t = r / N, A = a / 96 * Math.PI * 2, n = 1 + noise.noise2(Math.cos(A) * 1.7 + x, Math.sin(A) * 1.7 + z) * 0.34, u = Math.cos(A) * t * n * sx * 1.25, v = Math.sin(A) * t * n * sz * 1.25; const X = u * c + v * s, Z = -u * s + v * c, e = noise.noise2((X + x) * 2.1, (Z + z) * 2.1) * 0.6 + noise.noise2((X + x) * 5.3, (Z + z) * 5.3) * 0.4; pos.push(X, (h + 0.03) * Math.pow(1 - t * t, 2) * (1 + 0.25 * noise.noise2(u + x, v + z)) - 0.03 * t + e * 0.05 * t * (1 - t * 0.4), Z); }
    for (let a = 0; a < 96; a++) idx.push(0, 1 + (a + 1) % 96, 1 + a);
    for (let r = 0; r < N - 1; r++) for (let a = 0; a < 96; a++) { const A = 1 + r * 96 + a, B = 1 + r * 96 + (a + 1) % 96, C = A + 96, D = B + 96; idx.push(A, B, C, B, D, C); }
    const q = new THREE.BufferGeometry(), uv = []; for (let i = 0; i < pos.length; i += 3) uv.push((pos[i] + x) / 2.4, (pos[i + 2] + z) / 2.4);
    q.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); q.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); q.setIndex(idx); q.computeVertexNormals();
    const J = k.k.jitter; k.k.jitter = false; k.put(q, 'sand', [x, y - 0.004, z], null, 1); k.k.jitter = J;
  };
  sand(-7, -61.6, 6.8, 2.6, 0.34); sand(-14.2, -64.2, 2.2, 0.9, 0.2, 0.4); sand(-34.4, -69.6, 1.1, 5.2, 0.3); sand(-24, -64.4, 5, 0.6, 0.16); sand(-6, -76.6, 6, 1.6, 0.26); sand(-24, -77.6, 7, 1.0, 0.24); sand(1.4, -70, 1.4, 4.6, 0.2);
  yield;
  // monkey island: funnel, mast, and the dishes this whole operation hangs on
  k.put(projUV(cylGeo(1.45, 1.6, 4.4, 28, 3), 3), 'steelP', [-52.4, 20.5, -70], null, [0.10, 0.15, 0.18], [1.25, 1, 0.9]); k.put(projUV(cylGeo(1.49, 1.5, 0.9, 28, 3), 3), 'steelP', [-52.4, 21.6, -70], null, [0.55, 0.50, 0.40], [1.25, 1, 0.9]); k.put(cylGeo(1.5, 1.46, 0.25, 28, 3), 'steelR', [-52.4, 22.8, -70], null, 0.12, [1.25, 1, 0.9]);
  k.pipe([-41, 18.4, -70], [-41, 29, -70], 0.16, 'steelP', WHITE, 12); k.pipe([-41, 25, -73], [-41, 25, -67], 0.06, 'steelP', WHITE); k.pipe([-41, 27.2, -71.6], [-41, 27.2, -68.4], 0.05, 'steelP', WHITE); for (const [z, x] of [[-73, -47], [-67, -47], [-73, -36.4], [-67, -36.4]]) k.wire([[-41, 28, -70], [(x - 41) / 2, 23, (z - 70) / 2], [x, 18.5, z]], 0.014);
  k.floorY = null; for (const [x, z, yaw, r, h] of [[-46.4, -66, 0.6, 1.3, 1.5], [-46.8, -74, 0.95, 1.0, 1.3], [-38.6, -74.4, 0.3, 0.75, 1.0]]) { k.pipe([x, 18.4, z], [x, 18.4 + h, z], 0.07, 'steelC', GREY); const g = new THREE.SphereGeometry(r, 26, 10, 0, Math.PI * 2, 0, 0.72); g.scale(1, 0.55, 1); g.rotateX(-1.0); k.put(projUV(g, 3), 'thin', [x, 18.4 + h + r * 0.1, z], [0, yaw, 0], [0.62, 0.62, 0.58]); k.pipe([x, 18.4 + h, z], [x + Math.sin(yaw) * -r * 0.7, 18.4 + h + r * 0.7, z - Math.cos(yaw) * r * 0.7], 0.02, 'steelC', GREY); }
  yield;
  // radar scanner, still turning
  const spin = new THREE.Group(); spin.position.set(-41, 29.2, -70); const bar = new THREE.Mesh(rbox(2.6, 0.22, 0.24, 0.05, 2), k.mats.darkMetal); bar.castShadow = true; spin.add(bar); k.group.add(spin); k.updaters.push(dt => { spin.rotation.y += dt * 1.9; });
  const bc = { mesh: new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff2010 })), glow: makeGlow(0xff2a18, 2.2, 6), phase: 0.3 }; bc.mesh.position.set(-41, 29.6, -70); bc.glow.position.copy(bc.mesh.position); k.group.add(bc.mesh, bc.glow); k.beacons.push(bc);
  yield;
  // a lifeboat still in its davits, and the empty pair opposite
  for (const s of [-1, 1]) for (const x of [-41.4, -37.4]) { const z = S.cz + s * 7.4; if (s > 0) continue; k.bar([x, y, z], [x, 12.6, z - 0.5], 0.14, 0.14, 'steelP', CREAM); k.bar([x, 12.6, z - 0.5], [x, 13.1, z - 1.9], 0.14, 0.14, 'steelP', CREAM); k.wire([[x, 13.1, z - 1.9], [x, 11.9, z - 1.9]], 0.02); }
  const lb = new THREE.SphereGeometry(1, 22, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2); k.put(projUV(lb, 3), 'thin', [-39.4, 11.9, -79.3], null, [0.62, 0.40, 0.18], [3.1, 1.1, 1.05]); k.put(new THREE.PlaneGeometry(5.6, 1.9, 8, 3), 'canvas', [-39.4, 11.98, -79.3], [-Math.PI / 2, 0, 0], 0.8);
}

function* stern(k) {
  const y = S.deck;
  k.rail(-63.4, -72.6, -63.4, -67.4, y); k.put(cylGeo(0.4, 0.5, 0.9, 16, 1), 'steelR', [-60.6, y + 0.45, -70], null, 0.3); k.ctx.physics.addCylinder(-60.6, -70, 0.5, y, y + 0.9, 'metal', { stand: true });
  k.pipe([-63.6, y, -70], [-64.6, y + 3.6, -70], 0.05, 'steelP', WHITE);
  yield;
  // rudder and one blade of the screw, standing out of the sand
  k.put(projUV(rbox(2.4, 5.4, 0.4, 0.15, 2), 3), 'steelR', [-62.9, 2.2, -70], null, [0.36, 0.12, 0.08]); k.ctx.physics.addBox(-62.9, 2.2, -70, 1.2, 2.7, 0.2, 0, 'metal');
  for (const a of [0.35, 2.4, 4.5]) { const g = new THREE.SphereGeometry(1, 16, 10); g.scale(0.10, 1.35, 0.62); g.translate(0, 1.35, 0); g.rotateY(0.6); g.rotateX(a); k.put(projUV(g, 3), 'steelC', [-60.9, 1.3, -70], null, [0.46, 0.36, 0.16]); }
  k.put(cylGeo(0.3, 0.42, 0.9, 16, 1), 'steelC', [-60.9, 1.3, -70], [0, 0, Math.PI / 2], [0.46, 0.36, 0.16]);
  k.sign('MERIDIAN STAR\nKARASU', 7, 1.9, [-61.5, 7.0, S.cz + beam(-61.5, 7) + 0.16], [0, -0.62, 0], { wear: 0.5 });
  k.sign('MERIDIAN STAR', 9, 1.1, [-52.6, 7.9, -60.72], [0, -0.06, 0], { wear: 0.55 });
}

// the bow half: broken off, slewed and listing. You can climb about its foot but not aboard.
function* bowHalf(q, hullMat, depth) {
  const B = SITES.bow, yaw = -0.32, L = 21, xf = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.17, yaw, 0.045, 'YXZ')); xf.setPosition(B.x, -0.5, B.z);
  const half = (u, y) => { const t = THREE.MathUtils.clamp((u + 4) / (24.5 + THREE.MathUtils.clamp((y - 1) * 0.42, 0, 4.4)), 0, 1); return 9 * Math.pow(1 - Math.pow(t, 2.1), 0.75 + 0.25 * (1 - y / 12)) + 0.02; };
  const flip = u => 4.6 - (u + L); // the torn edge of the shared hole map lands on this half's own break
  const top = u => 9 + 2.6 * Math.pow(Math.max(0, (u + 6) / 30), 2);
  for (const s of [-1, 1]) {
    const g = skin(-L, 24, -1.5, 10.2, half, s, flip); const p = g.attributes.position; // sheer: the rail sweeps up to the stem
    for (let i = 0; i < p.count; i++) { const u = p.getX(i), y = p.getY(i); if (y > 4) p.setY(i, y + (top(u) - 9) * (y - 4) / 5); } g.computeVertexNormals();
    hullMesh(q, g, hullMat, depth, xf);
  }
  q.xf = xf; const k = q, N = { solid: null };
  for (let u = -20; u < 23; u += 1.5) { const b = half(u + 1.5, 9) - 0.1; if (b > 0.4) k.slab(u, u + 1.5, top(u) - 0.15, top(u) - 0.05, -b, b, 'steelP', [0.33, 0.20, 0.15], N); }
  for (let u = -19.4; u < 12; u += 1.6) for (const s of [-1, 1]) for (let y = 0; y < 8.7; y += 0.87) { const b = Math.min(half(u - 0.05, y), half(u + 0.05, y), half(u + 0.05, y + 0.87)) - 0.05; k.slab(u - 0.05, u + 0.05, y, y + 0.87, Math.min(s * b, s * (b - 0.45)), Math.max(s * b, s * (b - 0.45)), 'steelR', 0.35, N); } // each length set to the plate at its own height: a straight rib came out through the flare
  k.slab(-20.6, -4, 4.9, 5.02, -8.7, 8.7, 'steelR', 0.3, N); k.slab(-4.1, -4, 0, 9, -8.6, 8.6, 'steelR', GREEN, N);
  k.pipe([4, 9, 0], [4, 21, 0], 0.26, 'steelP', CREAM, 14); k.pipe([4, 17.5, -3.4], [4, 17.5, 3.4], 0.1, 'steelP', CREAM); for (const s of [-1, 1]) k.wire([[4, 20.5, 0], [1, 14, s * 4], [-1, 9.6, s * 8]], 0.02);
  k.put(cylGeo(0.5, 0.5, 2.2, 18, 1), 'steelR', [14, 10.9, 0], [Math.PI / 2, 0, 0], GREEN); for (const s of [-1, 1]) { k.wire([[14, 11.2, s * 0.7], [17, 10.9, s * 1.2], [18.6, 10.2, s * 2.4]], 0.07, 'steelR'); }
  yield;
  // anchor home in its hawse, chain run out across the salt
  for (const s of [-1, 1]) { const a = s * (half(17.4, 7.4) + 0.2); k.put(projUV(rbox(0.26, 2.2, 0.26, 0.05, 1), 3), 'steelR', [17.4, 7.4, a], [0, 0, 0], 0.25); k.put(projUV(rbox(1.9, 0.34, 0.34, 0.12, 2), 3), 'steelR', [17.4, 6.3, a], null, 0.25); for (const e of [-1, 1]) k.put(projUV(rbox(0.3, 0.9, 0.28, 0.1, 2), 3), 'steelR', [17.4 + e * 0.85, 6.7, a], [0, 0, e * -0.4], 0.25); }
  const nm = (s) => k.sign('MERIDIAN STAR', 8, 1.1, [10.4, 8.4, s * (half(10.4, 8.4) + 0.22)], [0, s > 0 ? 0.33 : Math.PI - 0.33, 0], { wear: 0.5 }); nm(1); nm(-1);
  q.xf = null;
  yield;
  // she lies over 10 degrees, so the south side overhangs you and the north side falls away
  const unsheer = (u, y) => (y > 4 ? 4 + (y - 4) / (1 + (top(u) - 9) / 5) : y);
  hullColliders(q.ctx.physics, half, xf, -L, 23.9, 1.15, [-1, 0.6, 1.2, 1.8, 2.4, 3.2, 4.4, 6, 8, 11], () => 0.6, unsheer);
  const c = Math.cos(yaw), s = Math.sin(yaw), core = 0.6; // and she is full of wreckage: nobody gets in by the torn end
  for (let u = -20; u < 20; u += 2.4) { const b = Math.min(half(u, 0.5), half(u + 2.4, 0.5)) - core; if (b > 0.3) q.ctx.physics.addBox(B.x + (u + 1.2) * c, 4.5, B.z - (u + 1.2) * s, 1.2, 5.5, b, yaw, 'metal', { walkable: false }); }
}
