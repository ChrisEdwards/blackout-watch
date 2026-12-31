// Forest: procedural Douglas firs / cedars / snags (chunked instancing, wind-synced shadows),
// sword ferns, an infinite camera-following grass field, distant ridge forest and deadfall.
import * as THREE from 'three';
import { RNG, noise, noiseB, smoothstep } from '../core/noise.js';
import { patchMaterial, windDepthMaterial, treeDepthMaterial } from '../render/shared.js';
import { SITES, WORLD } from './layout.js';

// ---------------- geometry builders ----------------
// Trees use the 'tree' wind layout: aSway = (height / H, distance along branch, H), aBranch = (phase, length, card edge).
class GeoBuilder {
  constructor(tree = false) { this.tree = tree; this.pos = []; this.nor = []; this.uv = []; this.sway = []; this.br = []; this.idx = []; }
  vert(p, n, u, v, s0, s1, s2 = 0, b0 = 0, b1 = 0, b2 = 0) {
    this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z); this.uv.push(u, v);
    if (this.tree) { this.sway.push(s0, s1, s2); this.br.push(b0, b1, b2); } else this.sway.push(s0, s1);
    return this.pos.length / 3 - 1;
  }
  tri(a, b, c) { this.idx.push(a, b, c); }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aSway', new THREE.Float32BufferAttribute(this.sway, this.tree ? 3 : 2));
    if (this.tree) g.setAttribute('aBranch', new THREE.Float32BufferAttribute(this.br, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

// Bark tiles are 1.0 m around by 2.0 m tall, rendered at 1:2 so texels are square (see src/render/barkRecipes.js).
const BARK_TILE_U = 1.0, BARK_TILE_V = 2.0;
// Trees closer than this swap to a dense 'hero' trunk whose vertices are displaced by the bark height, so the
// silhouette shows real ridges and furrows; beyond it the light trunk draws and parallax fakes the depth.
const HERO_R = 30;

// Trunk: an irregular, lobed cross-section that drifts with height (no two rings alike), buttress roots that flare
// into the ground (fluted on cedars), a gentle S-bend, and dead branch stubs on the self-pruned lower bole.
function makeTrunk(rng, H, r0, kind, opts = {}) {
  const b = new GeoBuilder(true);
  const hero = !!opts.hero;
  const radial = hero ? 72 : 18, segs = opts.segs || 26;
  const bendX = rng.float(-0.45, 0.45), bendZ = rng.float(-0.45, 0.45);
  const sX = rng.float(-0.12, 0.12), sZ = rng.float(-0.12, 0.12);
  const reps = Math.max(1, Math.round((Math.PI * 2 * r0 * 1.25) / BARK_TILE_U));
  const topFrac = opts.topFrac ?? 1.0;
  const cedar = kind === 'cedar';
  // angular harmonics (lobes) with phases that wander up the trunk
  const harm = [2, 3, 5, 7].map(k => ({ k, a: rng.float(0.015, 0.05) * (k === 2 ? 1.6 : 1), ph: rng.float(0, 6.28), dr: rng.float(-0.35, 0.35) }));
  const roots = []; const nRoots = cedar ? rng.int(7, 10) : rng.int(4, 7);
  for (let k = 0; k < nRoots; k++) roots.push({ a: (k / nRoots) * Math.PI * 2 + rng.float(-0.3, 0.3), s: rng.float(0.5, 1.0) });
  const rootSharp = cedar ? 10 : 5, rootAmp = cedar ? 1.3 : 0.85;
  const radiusAt = (a, y, t) => {
    let r = r0 * (1 - 0.88 * t * topFrac);
    let lob = 1;
    for (const h of harm) lob += h.a * Math.sin(h.k * a + h.ph + y * h.dr);
    let flare = 0;
    const yb = Math.max(0, y + 0.3);
    for (const rt of roots) {
      let d = Math.abs(((a - rt.a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI);
      flare += rt.s * Math.pow(Math.max(0, Math.cos(d)), rootSharp);
    }
    const fall = Math.exp(-yb * (cedar ? 0.9 : 1.3));
    r *= lob * (1 + 0.55 * fall + rootAmp * flare * fall * fall);
    return r;
  };
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  const rowStart = [];
  // ring heights: the light trunk packs rings toward the flared base; the hero trunk rings every 8 cm up to 6 m
  // (eye level, where the displaced silhouette is seen), then coarser to the top
  const ts = [], top = H * topFrac;
  if (hero) {
    for (let y = -0.7; y < 6; y += 0.08) ts.push((y + 0.7) / top);
    const t0 = 6.7 / top;
    for (let j = 0; j <= 40; j++) ts.push(t0 + (1 - t0) * j / 40);
  } else for (let j = 0; j <= segs; j++) ts.push(Math.pow(j / segs, 1.25));   // more rings near the flared base
  const rows = ts.length - 1;
  for (let j = 0; j <= rows; j++) {
    const t = ts[j];
    const y = t * H * topFrac - 0.7;
    const ox = bendX * t * t + sX * Math.sin(t * 5.0), oz = bendZ * t * t + sZ * Math.sin(t * 4.3 + 1);
    rowStart.push(b.pos.length / 3);
    for (let i = 0; i <= radial; i++) {
      const a = (i / radial) * Math.PI * 2;
      const r = radiusAt(a % (Math.PI * 2), y, t);
      p.set(Math.cos(a) * r + ox, y, Math.sin(a) * r + oz);
      n.set(Math.cos(a), 0.1, Math.sin(a)).normalize();
      b.vert(p, n, (i / radial) * reps, y / BARK_TILE_V, Math.max(0, y) / H, 0, H, 0, 0, 0);
    }
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < radial; i++) {
    const a = j * (radial + 1) + i, c = a + radial + 1;
    b.tri(a, c, a + 1); b.tri(a + 1, c, c + 1);
  }
  const trunkVerts = b.pos.length / 3;
  // dead branch stubs (self-pruned lower bole): short tapered spikes angled slightly down
  const crownStart = opts.crownStart ?? 0.35;
  const nStubs = kind === 'snag' ? rng.int(14, 22) : cedar ? rng.int(4, 8) : rng.int(10, 18);
  const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3();
  for (let k = 0; k < nStubs; k++) {
    const yr = rng.float(2.2, H * topFrac * (kind === 'snag' ? 0.9 : crownStart + 0.04));
    const t = (yr + 0.7) / (H * topFrac);
    const a = rng.float(0, Math.PI * 2);
    const r = radiusAt(a, yr, t) * 0.92;
    const ox = bendX * t * t + sX * Math.sin(t * 5.0), oz = bendZ * t * t + sZ * Math.sin(t * 4.3 + 1);
    const len = rng.float(0.25, kind === 'snag' ? 1.6 : 0.9) * (1 - t * 0.5);
    const rad = rng.float(0.035, 0.075) * (r0 / 0.6);
    const droop = rng.float(-0.45, 0.05);
    const dir = tmpA.set(Math.cos(a), droop, Math.sin(a)).normalize();
    const base = tmpB.set(Math.cos(a) * r + ox, yr, Math.sin(a) * r + oz);
    const up = Math.abs(dir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const e1 = new THREE.Vector3().crossVectors(dir, up).normalize(), e2 = new THREE.Vector3().crossVectors(e1, dir).normalize();
    const sides = 5, st = b.pos.length / 3;
    for (let ring = 0; ring <= 1; ring++) {
      const rr = ring ? rad * 0.35 : rad;
      const c = base.clone().addScaledVector(dir, ring ? len : -0.05);
      for (let q = 0; q <= sides; q++) {
        const aa = (q / sides) * Math.PI * 2;
        const nn = e1.clone().multiplyScalar(Math.cos(aa)).addScaledVector(e2, Math.sin(aa));
        p.copy(c).addScaledVector(nn, rr);
        b.vert(p, nn, q / sides * 0.3 + k * 0.17, (yr + ring * len) / BARK_TILE_V, Math.max(0, p.y) / H, 0, H, 0, 0, 0);
      }
    }
    for (let q = 0; q < sides; q++) { const a0 = st + q, c0 = a0 + sides + 1; b.tri(a0, c0, a0 + 1); b.tri(a0 + 1, c0, c0 + 1); }
    // broken end cap
    const tip = b.vert(base.clone().addScaledVector(dir, len * 1.04), dir, 0.5 + k * 0.17, (yr + len) / BARK_TILE_V, Math.max(0, yr) / H, 0, H, 0, 0, 0);
    for (let q = 0; q < sides; q++) b.tri(st + sides + 1 + q, tip, st + sides + 2 + q);
  }
  const g = b.build();
  // smooth normals over the whole trunk, then weld the u-seam so there is no lighting crease
  g.computeVertexNormals();
  const nor = g.attributes.normal;
  for (let j = 0; j <= rows; j++) {
    const a = rowStart[j], c = a + radial;
    const x = nor.getX(a) + nor.getX(c), y = nor.getY(a) + nor.getY(c), z = nor.getZ(a) + nor.getZ(c);
    const l = Math.hypot(x, y, z) || 1;
    nor.setXYZ(a, x / l, y / l, z / l); nor.setXYZ(c, x / l, y / l, z / l);
  }
  void trunkVerts;
  return { geo: g, bendX, bendZ };
}

function addBranchCard(b, base, dir, L, W, droop, roll, H, crownC, phase) {
  const segs = 3;
  const side = new THREE.Vector3(-dir.z, 0, dir.x);
  // roll the card around the branch axis
  const up = new THREE.Vector3(0, 1, 0);
  const sideR = side.clone().multiplyScalar(Math.cos(roll)).addScaledVector(up, Math.sin(roll));
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  const startIdx = b.pos.length / 3;
  for (let s = 0; s <= segs; s++) {
    const t = s / segs;
    const along = t * L;
    const y = base.y + along * 0.18 - t * t * L * droop;
    const cx = base.x + dir.x * along, cz = base.z + dir.z * along;
    const w = W * (0.35 + 0.65 * Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.5 + 0.2));
    for (let k = 0; k <= 1; k++) {
      const o = (k - 0.5) * w;
      p.set(cx + sideR.x * o, y + sideR.y * o, cz + sideR.z * o);
      // volumetric normal: outward from crown axis, biased up
      n.set(p.x - crownC.x, (p.y - crownC.y) * 0.35 + 0.55, p.z - crownC.z).normalize();
      b.vert(p, n, t, k, Math.max(0, base.y) / H, t, H, phase, L, k);
    }
  }
  for (let s = 0; s < segs; s++) {
    const a = startIdx + s * 2;
    b.tri(a, a + 2, a + 1); b.tri(a + 1, a + 2, a + 3);
  }
}

function makeFoliage(rng, H, trunk, kind) {
  const b = new GeoBuilder(true);
  const cfg = kind === 'cedar'
    ? { start: 0.16, tiers: 26, cards: 7, lmax: 0.2, droop: 0.75, width: 0.75, leaderDroop: true }
    : kind === 'firB'
      ? { start: 0.42, tiers: 24, cards: 6, lmax: 0.13, droop: 0.42, width: 0.6 }
      : { start: 0.34, tiers: 26, cards: 6, lmax: 0.16, droop: 0.5, width: 0.62 };
  const base = new THREE.Vector3(), dir = new THREE.Vector3();
  const crownC = new THREE.Vector3(0, H * (cfg.start + 1) * 0.5, 0);
  let ang = rng.float(0, 6.28);
  for (let i = 0; i < cfg.tiers; i++) {
    const t = i / (cfg.tiers - 1);
    const y = H * (cfg.start + (1 - cfg.start) * t) * (0.98 + rng.float(-0.01, 0.01));
    const tt = t;
    const Lt = H * cfg.lmax * Math.pow(1 - tt, 0.85) * (0.75 + 0.25 * Math.sin(t * 20 + rng.float(0, 3)) ** 2) + 0.35;
    const n = Math.max(3, Math.round(cfg.cards * (0.6 + 0.4 * (1 - tt))));
    const ox = trunk.bendX * (y / H) ** 2, oz = trunk.bendZ * (y / H) ** 2;
    for (let k = 0; k < n; k++) {
      ang += 2.39996 + rng.float(-0.25, 0.25);
      const L = Lt * rng.float(0.7, 1.1);
      dir.set(Math.cos(ang), 0, Math.sin(ang));
      base.set(ox + dir.x * 0.15, y + rng.float(-0.3, 0.3), oz + dir.z * 0.15);
      addBranchCard(b, base, dir, L, L * cfg.width + 0.4, cfg.droop * (1 + 0.7 * tt * tt) * rng.float(0.8, 1.2), rng.float(-0.5, 0.5), H, crownC, rng.next());
    }
  }
  // leader spire
  for (let k = 0; k < 3; k++) {
    dir.set(Math.cos(k * 2.1), 0, Math.sin(k * 2.1));
    base.set(trunk.bendX, H * 0.97, trunk.bendZ);
    addBranchCard(b, base, new THREE.Vector3(dir.x * 0.25, 0, dir.z * 0.25).normalize(), 1.6, 0.9, 0.6, 1.2, H, crownC, rng.next()); // leader branches droop downward (no upward horns)
  }
  return b.build();
}

// Bark shading for the instanced trunks (best-of-breed tricks, all on top of three's standard PBR):
// - per-tree UV offset and spiral grain, so no two trunks line up;
// - parallax occlusion mapping (POM) on a tangent frame built from screen-space derivatives, with soft
//   self-shadowing against the sun (Tatarchuk 2006), so raking light leaves the furrows in real shadow;
// - micro-detail normals for the last few metres, blended with reoriented normal mapping (Barre-Brisebois & Hill);
// - macro breakup: rain streaks running down the trunk, soil splash at the base, and fire scars on some firs
//   (char on the plate faces, furrows untouched), which old-growth Pacific Northwest firs commonly carry;
// - moss that climbs the base and the wet side, settling into furrows first;
// - soft indirect light: under sky/ambient light alone, the normal map and AO are eased off, so shaded
//   trunks read as one soft surface instead of high-contrast blotches; the sun gets the full relief.
// The hero variant (near the camera) also displaces its dense mesh by the bark height so the silhouette is ragged.
const barkVert = hero => vs => {
  vs = vs
    .replace('#include <common>', `#include <common>
    varying vec2 vBarkUv; varying vec4 vBark; varying float vBarkH;
    uniform sampler2D uBarkH; uniform float uBarkDepth; uniform float uHeroR;`)
    .replace('#include <uv_vertex>', `#include <uv_vertex>
    #ifdef USE_INSTANCING
      vec3 bOrg = instanceMatrix[3].xyz; float bS = length(instanceMatrix[0].xyz);
    #else
      vec3 bOrg = vec3(0.0); float bS = 1.0;
    #endif
      float bh1 = fract(sin(dot(bOrg.xz, vec2(12.9898, 78.233))) * 43758.5453);
      float bh2 = fract(sin(dot(bOrg.xz, vec2(39.3468, 11.135))) * 24634.6345);
      vBarkUv = uv + vec2(bh1 * 13.0 + position.y * (bh2 - 0.5) * 0.05, bh2 * 7.0);
      vBark = vec4(bh1, bh2, position.y * bS, aSway.z * bS);
      vBarkH = fract(sin(dot(bOrg.xz, vec2(7.13, 157.1))) * 9631.17);`)
    .replace('#include <project_vertex>', `#include <project_vertex>
    #ifdef USE_INSTANCING
      if (uHeroR > 0.0) {
        float bHd = distance(bOrg.xz, cameraPosition.xz);
        if (${hero ? 'bHd >= uHeroR' : 'bHd < uHeroR'}) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);   // other LOD draws it
      }
    #endif`);
  if (hero) vs = vs.replace('#include <begin_vertex>', `#include <begin_vertex>
      // sink the furrows into the dense mesh (ridge tops stay on the surface, POM digs the rest)
      transformed -= objectNormal * (1.0 - textureLod(uBarkH, vBarkUv, 4.0).a) * uBarkDepth * 0.4 * smoothstep(-0.7, -0.2, position.y);`);
  return vs;
};
const BARK_FRAG = fs => fs
  .replace('#include <common>', `#include <common>
    varying vec2 vBarkUv; varying vec4 vBark; varying float vBarkH;
    uniform sampler2D uMossMap; uniform sampler2D uMicroMap; uniform sampler2D uMicroNormal;
    uniform float uBarkDepth; uniform float uMossBias; uniform float uChar; uniform vec3 uBarkTone;
    float bHash(float n){ return fract(sin(n) * 43758.5453); }
    float bNoise(vec3 p){
      vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      float n = dot(i, vec3(1.0, 57.0, 113.0));
      return mix(mix(mix(bHash(n), bHash(n + 1.0), f.x), mix(bHash(n + 57.0), bHash(n + 58.0), f.x), f.y),
                 mix(mix(bHash(n + 113.0), bHash(n + 114.0), f.x), mix(bHash(n + 170.0), bHash(n + 171.0), f.x), f.y), f.z);
    }`)
  .replace('#include <map_fragment>', `
    vec2 bUv = vBarkUv;
    vec2 bdx = dFdx(vBarkUv), bdy = dFdy(vBarkUv);
    float bDist = length(vViewPosition);
    vec3 bN = normalize(vNormal);
    vec3 bq0 = dFdx(-vViewPosition), bq1 = dFdy(-vViewPosition);
    vec3 bq1p = cross(bq1, bN), bq0p = cross(bN, bq0);
    vec3 bT = normalize(bq1p * bdx.x + bq0p * bdy.x + 1e-9), bB = normalize(bq1p * bdx.y + bq0p * bdy.y + 1e-9);
    const vec2 bTile = vec2(${BARK_TILE_U.toFixed(2)}, ${BARK_TILE_V.toFixed(2)});
    float bPomK = (1.0 - smoothstep(7.0, 20.0, bDist)) * uBarkDepth;
    float bHit = 1.0;
    if (bPomK > 0.0005) {
      vec3 Vv = normalize(vViewPosition);
      vec3 Vt = vec3(dot(Vv, bT), dot(Vv, bB), dot(Vv, bN));
      float vz = max(Vt.z, 0.2);
      vec2 P = Vt.xy / vz * bPomK / bTile;
      float NL = mix(12.0, 32.0, 1.0 - vz);
      float layer = 1.0 / NL; vec2 dUV = P * layer;
      float cur = 0.0; vec2 uvp = bUv;
      float dm = 1.0 - textureGrad(map, uvp, bdx, bdy).a;
      for (int i = 0; i < 32; i++) {
        if (cur >= dm || float(i) >= NL) break;
        uvp -= dUV; dm = 1.0 - textureGrad(map, uvp, bdx, bdy).a; cur += layer;
      }
      vec2 prv = uvp + dUV;
      float aft = dm - cur, bef = (1.0 - textureGrad(map, prv, bdx, bdy).a) - cur + layer;
      float wq = clamp(aft / (aft - bef + 1e-5), 0.0, 1.0);
      bUv = mix(uvp, prv, wq);
      bHit = 1.0 - mix(cur, cur - layer, wq);
    }
    vec4 bAlb = textureGrad(map, bUv, bdx * 1.25, bdy * 1.25);           // a touch softer: blended, not etched
    bAlb.rgb = mix(vec3(dot(bAlb.rgb, vec3(0.3, 0.55, 0.15))), bAlb.rgb, 0.85);   // desaturate: dusk light is already warm
    vec3 bc = bAlb.rgb * uBarkTone * mix(vec3(0.9, 0.93, 0.97), vec3(1.07, 1.0, 0.93), vBark.x) * (0.86 + 0.28 * vBark.y);
    float bMicroK = 1.0 - smoothstep(2.0, 9.0, bDist);
    vec2 bmUv = bUv * vec2(4.0, 8.0);
    if (bMicroK > 0.0) bc *= mix(1.0, textureGrad(uMicroMap, bmUv, bdx * 4.0, bdy * 8.0).r / 0.214, 0.12 * bMicroK);
    vec3 bwN = inverseTransformDirection(bN, viewMatrix);
    float hm = vBark.z, Ht = max(vBark.w, 1.0);
    // rain streaks run down the bark from branch stubs and crotches
    float streak = bNoise(vec3(vBarkUv.x * 9.0, hm * 0.35, vBarkH * 17.0)) * 0.7 + bNoise(vec3(vBarkUv.x * 23.0, hm * 0.8, 3.0)) * 0.3;
    bc *= mix(1.0, 0.8, smoothstep(0.5, 0.85, streak));
    // anti-tiling: large, slow tone drift up and around the trunk hides the 2 m texture repeat
    bc *= 0.88 + 0.24 * bNoise(vec3(vBarkUv.x * 0.7, hm * 0.45, vBarkH * 23.0));
    // soil splashed onto the lowest half metre
    float splash = 1.0 - smoothstep(0.0, 0.7, hm + (bAlb.a - 0.5) * 0.3);
    bc = mix(bc, bc * vec3(0.66, 0.6, 0.55), splash * 0.55);
    // fire scar on one side of some trees: char on the plate faces, the furrows keep their colour
    vec2 charDir = vec2(cos(vBarkH * 40.0), sin(vBarkH * 40.0));
    float charZ = step(vBarkH, 0.25 * uChar) * smoothstep(-0.2, 0.5, dot(normalize(bwN.xz + 1e-4), charDir))
                * (1.0 - smoothstep(0.8, 2.2 + 3.0 * fract(vBarkH * 7.0), hm + (bNoise(vFogWorld * 2.0) - 0.5) * 0.8));
    float bChar = charZ * smoothstep(0.35, 0.7, bAlb.a);
    bc = mix(bc, vec3(0.022, 0.02, 0.019), bChar * 0.85);
    diffuseColor.rgb *= bc;
    // moss: a sock at the base, a band up the wet side, patchy, filling furrows first
    float bMoss = 0.0;
    {
      float side = dot(normalize(bwN.xz + 1e-4), normalize(vec2(-0.35, -1.0))) * 0.5 + 0.5;
      float patchy = bNoise(vFogWorld * vec3(1.1, 0.35, 1.1) + vBark.x * 31.0);
      float fine = bNoise(vFogWorld * vec3(6.0, 3.0, 6.0)) * 0.6 + bNoise(vFogWorld * vec3(19.0, 11.0, 19.0)) * 0.4;
      vec4 mossT = texture2D(uMossMap, vBarkUv * vec2(4.0, 8.0));
      float sock = (1.0 - smoothstep(0.1, 0.5 + 2.5 * vBark.y * vBark.y, hm)) * (0.55 + 0.45 * vBark.y);
      float band = side * side * smoothstep(0.25, 0.9, vBark.y + uMossBias) * (1.0 - smoothstep(Ht * 0.15, Ht * 0.55, hm));
      float zone = max(sock, band) * (1.0 - charZ);
      float aff = textureGrad(roughnessMap, bUv, bdx, bdy).a;
      bMoss = smoothstep(0.6, 0.7, zone * (0.35 + 0.8 * patchy) + aff * 0.3 + (fine - 0.5) * 0.35 + (mossT.a - 0.5) * 0.3 + uMossBias * 0.4);
      vec3 mossC = mix(vec3(dot(mossT.rgb, vec3(0.3, 0.55, 0.15))), mossT.rgb, 0.75) * vec3(0.85, 0.95, 0.72);
      mossC = mix(mossC, mossC * vec3(1.15, 1.05, 0.7), patchy);
      diffuseColor.rgb = mix(diffuseColor.rgb, mossC, bMoss);
    }`)
  .replace('#include <roughnessmap_fragment>', `float roughnessFactor = roughness * textureGrad(roughnessMap, bUv, bdx, bdy).g;
    roughnessFactor = mix(mix(roughnessFactor, 0.7, bChar), 0.97, bMoss);`)
  .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replaceAll('vNormalMapUv', 'vBarkUv'))
  .replace('#include <normal_fragment_maps>', `
    vec3 bGeoN = normal;
    {
      vec3 mapN = textureGrad(normalMap, bUv, bdx, bdy).xyz * 2.0 - 1.0;
      mapN.xy *= normalScale * (1.0 - bMoss * 0.65);
      if (bMicroK > 0.0) {
        vec3 dN = textureGrad(uMicroNormal, bmUv, bdx * 4.0, bdy * 8.0).xyz * 2.0 - 1.0;
        dN.xy *= 0.4 * bMicroK * (1.0 - bMoss);
        vec3 t = mapN + vec3(0.0, 0.0, 1.0), u = dN * vec3(-1.0, -1.0, 1.0);   // reoriented normal mapping
        mapN = t * dot(t, u) / t.z - u;
      }
      normal = normalize(tbn * mapN);
    }`)
  .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace(
    'getDirectionalLightInfo( directionalLight, directLight );', `getDirectionalLightInfo( directionalLight, directLight );
    {
      // POM self-shadow: march from the parallax hit toward the light; the deepest blocker sets a soft shadow
      vec3 Lt = vec3(dot(directLight.direction, bT), dot(directLight.direction, bB), dot(directLight.direction, bN));
      if (bPomK > 0.0005 && Lt.z > 0.0) {
        vec2 Ps = Lt.xy / max(Lt.z, 0.15) * bPomK / bTile;
        float sh = 0.0;
        for (int k = 1; k <= 12; k++) {
          float t = float(k) / 12.0;
          float hs = textureGrad(map, bUv + Ps * t * (1.0 - bHit), bdx, bdy).a;
          sh = max(sh, (hs - (bHit + t * (1.0 - bHit))) * (1.0 - t) * 10.0);
        }
        directLight.color *= 1.0 - clamp(sh, 0.0, 1.0) * 0.3 * (1.0 - smoothstep(10.0, 20.0, bDist));
      }
    }`).replace('#if defined( RE_IndirectDiffuse )', `
    // indirect (sky / ambient / env) light sees a softened normal: shaded trunks blend instead of going blotchy
    geometryNormal = normalize(mix(bGeoN, geometryNormal, 0.6));
    #if defined( RE_IndirectDiffuse )`))
  .replace('#include <aomap_fragment>', `{
      float ambientOcclusion = mix(mix(1.0, textureGrad(aoMap, bUv, bdx, bdy).r, 0.5), 1.0, bMoss * 0.6);
      reflectedLight.indirectDiffuse *= ambientOcclusion;
      #if defined( USE_ENVMAP ) && defined( STANDARD )
        float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
        reflectedLight.indirectSpecular *= computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness );
      #endif
    }`);

function makeFern(rng) {
  const b = new GeoBuilder();
  const fronds = rng.int(11, 16);
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  for (let f = 0; f < fronds; f++) {
    const a = (f / fronds) * Math.PI * 2 + rng.float(-0.2, 0.2);
    const L = rng.float(0.75, 1.25), W = L * 0.3;
    const lift = rng.float(0.9, 1.25);
    const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    const roll = rng.float(-0.3, 0.3);
    const segs = 5, st = b.pos.length / 3;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      // arch: rises then droops outward
      const out = Math.sin(t * Math.PI * 0.5) * L * 0.85;
      const y = Math.sin(t * Math.PI * 0.85) * L * 0.55 * lift - t * t * 0.2;
      for (let k = 0; k <= 1; k++) {
        const o = (k - 0.5) * W;
        p.set(dir.x * out + side.x * o, y + o * Math.sin(roll), dir.z * out + side.z * o);
        n.set(dir.x * 0.3, 1, dir.z * 0.3).normalize();
        b.vert(p, n, k, t, t * 0.35, t);
      }
    }
    for (let s = 0; s < segs; s++) { const q = st + s * 2; b.tri(q, q + 2, q + 1); b.tri(q + 1, q + 2, q + 3); }
  }
  return b.build();
}

// ---------------- chunked instancing ----------------
const CHUNKS = 3, CH_SIZE = 450 / CHUNKS, CH_ORIGIN = -225;
function chunkOf(x, z) {
  const i = Math.min(CHUNKS - 1, Math.max(0, Math.floor((x - CH_ORIGIN) / CH_SIZE)));
  const j = Math.min(CHUNKS - 1, Math.max(0, Math.floor((z - CH_ORIGIN) / CH_SIZE)));
  return j * CHUNKS + i;
}

function buildInstanced(group, geo, mat, list, opts = {}) {
  const buckets = Array.from({ length: CHUNKS * CHUNKS }, () => []);
  for (const it of list) buckets[chunkOf(it.x, it.z)].push(it);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), col = new THREE.Color();
  const meshes = [];
  for (const items of buckets) {
    if (!items.length) continue;
    const im = new THREE.InstancedMesh(geo, mat, items.length);
    items.forEach((it, k) => {
      q.setFromEuler(new THREE.Euler(it.tiltX || 0, it.rot, it.tiltZ || 0));
      s.setScalar(it.s);
      p.set(it.x, it.y, it.z);
      m4.compose(p, q, s);
      it.m4 ??= m4.clone();
      im.setMatrixAt(k, m4);
      if (opts.color) { col.copy(it.color || opts.color); im.setColorAt(k, col); }
    });
    im.castShadow = opts.cast !== false;
    im.receiveShadow = true;
    if (opts.depthMat) im.customDepthMaterial = opts.depthMat;
    im.computeBoundingSphere();
    group.add(im);
    meshes.push(im);
  }
  return meshes;
}

// ---------------- Forest ----------------
export class Forest {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.trees = [];
    this.heroSets = [];
  }

  // Hero trunk LOD: every tree within HERO_R (+ margin) of the camera goes into the dense displaced-trunk meshes.
  // The shaders split exactly at HERO_R by instance origin, so each tree draws once; refilled every 3 m of travel.
  updateLod(p) {
    if (!this.heroSets.length || (this._lodAt && this._lodAt.distanceToSquared(p) < 9)) return;
    (this._lodAt ||= new THREE.Vector3()).copy(p);
    const R2 = (this.heroR + 6) ** 2;
    for (const hs of this.heroSets) {
      let n = 0;
      for (const it of hs.list) if ((it.x - p.x) ** 2 + (it.z - p.z) ** 2 < R2) hs.mesh.setMatrixAt(n++, it.m4);
      hs.mesh.count = n;
      hs.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /** a generator, for the loading screen: src/boot/turns.js */
  *build() {
    const { terrain, physics, tex } = this.ctx;
    const rng = new RNG(77);
    // ---- materials ----
    const bsz = this.ctx.quality.shadow >= 2048 ? 1024 : 512;
    const moss = tex.get('moss', 512);
    const micro = tex.get('barkMicro', 512);
    const heroR = this.heroR = bsz >= 1024 ? HERO_R : 0;
    const uHeroR = { value: heroR };
    // depth = metres from ridge top to furrow floor (matches the recipe's phys depth, so normals and POM agree)
    const barkMat = (recipe, tone, mossBias, depth, char, hero = false) => {
      const set = tex.get(recipe, bsz);
      const m = new THREE.MeshStandardMaterial({
        map: set.map, normalMap: set.normalMap, roughnessMap: set.orm, aoMap: set.orm, roughness: 1, metalness: 0, normalScale: new THREE.Vector2(0.95, 0.95),
      });
      return patchMaterial(m, {
        wind: 'tree', wet: 1, key: 'bark|' + recipe + (hero ? '|hero' : ''), vertHook: barkVert(hero), fragHook: BARK_FRAG,
        uniforms: {
          uMossMap: { value: moss.map }, uMicroMap: { value: micro.map }, uMicroNormal: { value: micro.normalMap }, uBarkH: { value: set.map },
          uBarkDepth: { value: bsz >= 1024 ? depth : 0 }, uMossBias: { value: mossBias }, uBarkTone: { value: new THREE.Color(...tone) },
          uChar: { value: char }, uHeroR,
        },
      });
    };
    const barkDefs = {
      firA: ['barkFir', [1, 1, 1], 0.0, 0.045, 1],
      firB: ['barkFirOld', [0.96, 0.95, 0.96], -0.1, 0.055, 1],
      cedar: ['barkCedar', [1, 1, 1], 0.15, 0.025, 0.3],
      snag: ['barkDead', [1, 1, 1], -0.3, 0.03, 0.6],
    };
    const barkMats = {}, heroMats = {};
    for (const k in barkDefs) { barkMats[k] = barkMat(...barkDefs[k]); if (heroR) heroMats[k] = barkMat(...barkDefs[k], true); }
    const branch = tex.get('firBranch', 512);
    const foliageMat = patchMaterial(new THREE.MeshStandardMaterial({
      map: branch.map, normalMap: branch.normalMap, roughnessMap: branch.orm, alphaTest: 0.45, side: THREE.DoubleSide,
      roughness: 1, metalness: 0, alphaToCoverage: true, color: 0xffffff,
    }), {
      wind: 'tree', wet: 0.6, key: 'foliage',
      fragHook: fs => fs.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // subsurface-ish transmission when backlit by the low sun
        { vec3 vd = normalize(vFogWorld - cameraPosition); float bl = pow(max(dot(vd, uSunDir), 0.0), 4.0);
          reflectedLight.indirectDiffuse += diffuseColor.rgb * uFogSunColor * bl * 0.9; }`),
    });
    const depthMat = treeDepthMaterial(branch.map, 0.45);
    const trunkDepth = treeDepthMaterial(null, 0);
    this.materials = { barkMats, foliageMat };

    // ---- variants: two distinct trunks + crowns per species, so neighbours never share a silhouette ----
    const kinds = ['firA', 'firB', 'cedar', 'snag'];
    const heights = { firA: 34, firB: 42, cedar: 27, snag: 17 };
    const radii = { firA: 0.55, firB: 0.62, cedar: 0.75, snag: 0.45 };
    const crownStart = { firA: 0.34, firB: 0.42, cedar: 0.16, snag: 0.9 };
    const NV = 2;
    const variants = {};
    for (const k of kinds) {
      variants[k] = [];
      for (let vi = 0; vi < NV; vi++) {
        yield;
        const H = heights[k] * (vi ? 0.94 : 1);
        const topts = k === 'snag' ? { topFrac: 0.85, crownStart: 0.9 } : { crownStart: crownStart[k] };
        const seed = rng.int(1, 1 << 30);                 // the hero trunk replays the same seed: same lobes, roots, stubs
        const trunk = makeTrunk(new RNG(seed), H, radii[k], k, topts);
        yield;
        const heroTrunk = heroR ? makeTrunk(new RNG(seed), H, radii[k], k, { ...topts, hero: true }).geo : null;
        yield;
        variants[k].push({ H, r: radii[k], trunk: trunk.geo, heroTrunk, foliage: k === 'snag' ? null : makeFoliage(rng, H, trunk, k) });
      }
    }

    // ---- scatter ----
    const S = this.ctx.sitesExclusion;
    const lists = {}; kinds.forEach(k => { lists[k] = []; });
    const spacing = this.ctx.quality.treeSpacing;
    for (let gz = -216; gz <= 216; gz += spacing) {
      yield;
      for (let gx = -216; gx <= 216; gx += spacing) {
        const x = gx + rng.float(-0.45, 0.45) * spacing, z = gz + rng.float(-0.45, 0.45) * spacing;
        const dens = smoothstep(-0.35, 0.35, noise.fbm2(x * 0.011, z * 0.011, 3)) * 0.65 + 0.35;
        if (rng.next() > dens) continue;
        const cd = terrain.creekDist(x, z), rd = terrain.roadDist(x, z), td = terrain.trailDist(x, z);
        if (rd < 8.5 || cd < 7.5 || td < 3.2) continue;
        if (S(x, z, 0)) continue;
        const slope = terrain.slopeAtGrid(Math.round(x + 220), Math.round(z + 220));
        if (slope > 1.3) continue;
        let kind;
        const r = rng.next();
        if (cd < 16) kind = r < 0.6 ? 'cedar' : 'firA';
        else kind = r < 0.47 ? 'firA' : r < 0.82 ? 'firB' : r < 0.94 ? 'cedar' : 'snag';
        const young = rng.chance(0.16);
        const s = young ? rng.float(0.18, 0.38) : rng.float(0.78, 1.18);
        const y = terrain.heightAt(x, z);
        const hue = rng.float(-0.04, 0.04);
        const color = new THREE.Color().setHSL(0.0, 0, 1).multiplyScalar(rng.float(0.82, 1.12));
        color.r *= 1 + hue; color.b *= 1 - hue;
        if (kind === 'snag') color.setRGB(0.92, 0.92, 0.95);
        const it = { x, y: y - 0.2, z, s, rot: rng.float(0, Math.PI * 2), color, kind, vi: rng.int(0, NV - 1), tiltX: rng.float(-0.025, 0.025), tiltZ: rng.float(-0.025, 0.025) };
        it.h = variants[kind][it.vi].H * s; // height (cinematic camera solver)
        lists[kind].push(it);
        this.trees.push(it);
        const v = variants[kind][it.vi];
        const cr = v.r * s * 1.25;
        physics.addCylinder(x, z, Math.max(0.12, cr), y - 1, y + v.H * s * 0.92, 'wood', { tree: true, rayR0: v.r * s, rayH: v.H * s, rayY0: y - 0.2 });
      }
    }
    // ---- meshes ----
    for (const k of kinds) for (let vi = 0; vi < NV; vi++) {
      const v = variants[k][vi], list = lists[k].filter(it => it.vi === vi);
      if (!list.length) continue;
      yield;
      buildInstanced(this.group, v.trunk, barkMats[k], list, { color: new THREE.Color(1, 1, 1), depthMat: trunkDepth });
      if (v.heroTrunk) {
        // hero LOD: refilled with the trees near the camera (updateLod); shadows come from the light trunks
        const hm = new THREE.InstancedMesh(v.heroTrunk, heroMats[k], list.length);
        hm.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        hm.count = 0; hm.frustumCulled = false; hm.castShadow = false; hm.receiveShadow = true;
        this.group.add(hm);
        this.heroSets.push({ mesh: hm, list });
      }
      // per-instance color gives the crowns tint variety
      if (v.foliage) buildInstanced(this.group, v.foliage, foliageMat, list, { color: new THREE.Color(1, 1, 1), depthMat });
    }

    // canopy density mask (for grass suppression, AI concealment, rain shelter)
    const cg = new Float32Array(89 * 89);
    for (const t of this.trees) {
      if (t.kind === 'snag' || t.s < 0.4) continue;
      const ci = Math.round((t.x + 220) / 5), cj = Math.round((t.z + 220) / 5);
      for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
        const i = ci + di, j = cj + dj;
        if (i < 0 || j < 0 || i >= 89 || j >= 89) continue;
        cg[j * 89 + i] += Math.max(0, 1 - Math.hypot(di, dj) / 2.6) * 0.35;
      }
    }
    yield;
    terrain.setCanopy((x, z) => {
      const i = Math.min(88, Math.max(0, Math.round((x + 220) / 5))), j = Math.min(88, Math.max(0, Math.round((z + 220) / 5)));
      return cg[j * 89 + i];
    });

    yield; this._buildFarForest(rng);
    yield 'ferns'; this._buildFerns(rng);
    yield 'deadfall'; this._buildDeadfall(rng);
    return this.group;
  }

  _buildFarForest(rng) {
    const { terrain } = this.ctx;
    // Low-poly conifer silhouettes on distant ridges.
    const cone = new THREE.ConeGeometry(1, 1, 6, 1, true);
    cone.translate(0, 0.5, 0);
    const mat = patchMaterial(new THREE.MeshStandardMaterial({ color: 0x1a2a1a, roughness: 1, metalness: 0 }), { wet: 0, key: 'farforest' });
    const items = [];
    for (let k = 0; k < this.ctx.quality.farTrees; k++) {
      const a = rng.float(0, Math.PI * 2), r = rng.float(225, 900);
      const x = Math.cos(a) * r * (1 + rng.float(-0.1, 0.1)), z = Math.sin(a) * r;
      if (Math.max(Math.abs(x), Math.abs(z)) < 222) continue;
      const y = terrain.heightFar(x, z);
      if (y > 300 + noise.noise2(x * 0.01, z * 0.01) * 60) continue;
      items.push({ x, y: y - 1, z, s: rng.float(0.8, 1.3) });
    }
    const im = new THREE.InstancedMesh(cone, mat, items.length);
    const m4 = new THREE.Matrix4(), col = new THREE.Color();
    items.forEach((it, i) => {
      m4.makeScale(it.s * 4.2, it.s * 30, it.s * 4.2).setPosition(it.x, it.y, it.z);
      im.setMatrixAt(i, m4);
      im.setColorAt(i, col.setScalar(rng.float(0.7, 1.2)));
    });
    im.frustumCulled = false;
    this.group.add(im);
  }

  _buildFerns(rng) {
    const { terrain, tex } = this.ctx;
    const frond = tex.get('fernFrond', 256);
    const mat = patchMaterial(new THREE.MeshStandardMaterial({
      map: frond.map, normalMap: frond.normalMap, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.6, metalness: 0, alphaToCoverage: true,
    }), {
      wind: 'instanced', wet: 1, key: 'fern',
      fragHook: fs => fs.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        { vec3 vd = normalize(vFogWorld - cameraPosition); float bl = pow(max(dot(vd, uSunDir), 0.0), 3.0);
          reflectedLight.indirectDiffuse += diffuseColor.rgb * uFogSunColor * bl * 1.2; }`),
    });
    const depth = windDepthMaterial(frond.map, 0.4);
    const geos = [makeFern(rng), makeFern(rng)];
    const lists = [[], []];
    const S = this.ctx.sitesExclusion;
    let count = 0;
    const target = this.ctx.quality.ferns;
    for (let tries = 0; tries < target * 6 && count < target; tries++) {
      const x = rng.float(-212, 212), z = rng.float(-212, 212);
      const clump = noiseB.fbm2(x * 0.05, z * 0.05, 3);
      if (clump < -0.05 + rng.float(-0.15, 0.15)) continue;
      if (terrain.roadDist(x, z) < 4.5 || terrain.creekDist(x, z) < 4.2 || terrain.trailDist(x, z) < 1.4) continue;
      if (S(x, z, -6)) continue;
      const y = terrain.heightAt(x, z);
      const it = { x, y: y - 0.05, z, s: rng.float(0.7, 1.35), rot: rng.float(0, 6.28), color: new THREE.Color().setScalar(rng.float(0.75, 1.15)) };
      lists[count % 2].push(it);
      count++;
    }
    geos.forEach((g, i) => buildInstanced(this.group, g, mat, lists[i], { color: new THREE.Color(1, 1, 1), depthMat: depth }));
    this.ferns = lists[0].concat(lists[1]);
  }

  _buildDeadfall(rng) {
    const { terrain, tex } = this.ctx;
    const bark = tex.get('bark', 512);
    const g = new THREE.CylinderGeometry(0.035, 0.05, 1, 5, 1);
    g.rotateZ(Math.PI / 2);
    const mat = patchMaterial(new THREE.MeshStandardMaterial({ map: bark.map, color: 0x6a5e54, roughness: 0.95, metalness: 0 }), { wet: 1, key: 'twigs' });
    const items = [];
    for (let k = 0; k < this.ctx.quality.twigs; k++) {
      const x = rng.float(-205, 205), z = rng.float(-205, 205);
      if (terrain.roadDist(x, z) < 3.5 || terrain.creekDist(x, z) < 3) continue;
      const y = terrain.heightAt(x, z);
      items.push({ x, y: y + 0.03, z, s: 1, rot: rng.float(0, 6.28), len: rng.float(0.6, 2.4), tiltZ: rng.float(-0.08, 0.08) });
    }
    const im = new THREE.InstancedMesh(g, mat, items.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
    items.forEach((it, i) => {
      q.setFromEuler(new THREE.Euler(0, it.rot, it.tiltZ));
      sc.set(it.len, 1, 1);
      p.set(it.x, it.y, it.z);
      im.setMatrixAt(i, m4.compose(p, q, sc));
    });
    im.receiveShadow = true;
    this.group.add(im);
  }
}

// ---------------- Grass field ----------------
/** look: { dry, lush: [r, g, b] blade colours, density, height } for other climates */
export function createGrass(ctx, look = {}) {
  const { dry = [0.42, 0.40, 0.18], lush = [0.13, 0.22, 0.06], density = 1.15, height = 1 } = look, v3 = c => `vec3(${c.map(x => x.toFixed(3)).join(', ')})`;
  const T = 64;           // tile size (m)
  const COUNT = ctx.quality.grass;
  const blade = new THREE.InstancedBufferGeometry();
  const segs = 4;
  const pos = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const w = 0.5 * (1 - t * 0.92);
    if (i < segs) { pos.push(-w, t, 0, w, t, 0); } else { pos.push(0, 1, 0); }
  }
  for (let i = 0; i < segs - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const a = (segs - 1) * 2; idx.push(a, a + 1, a + 2);
  blade.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  blade.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  blade.setIndex(idx);
  const rng = new RNG(5);
  const off = new Float32Array(COUNT * 4);
  for (let i = 0; i < COUNT; i++) {
    off[i * 4] = rng.float(0, T); off[i * 4 + 1] = rng.float(0, T); off[i * 4 + 2] = rng.next(); off[i * 4 + 3] = rng.next();
  }
  blade.setAttribute('aOff', new THREE.InstancedBufferAttribute(off, 4));
  blade.instanceCount = COUNT;

  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0, side: THREE.DoubleSide });
  patchMaterial(mat, {
    key: 'grass' + (look.dry ? 'Dry' : ''), wet: 0.8,
    vertHook: vs => vs
      .replace('#include <common>', `#include <common>
        attribute vec4 aOff; varying float vGT; varying vec3 vGCol;
        uniform sampler2D uHeightTex; uniform sampler2D uMaskTex; uniform sampler2D uMask2Tex; uniform vec2 uTerrainOrigin; uniform float uTerrainSize; uniform vec3 uPlayerPos; uniform float uPlayerLie; uniform vec4 uNoGrass[8];
        float terrainH(vec2 p){
          vec2 g = p - uTerrainOrigin; vec2 i = floor(g); vec2 f = g - i;
          ivec2 c = ivec2(i);
          float h00 = texelFetch(uHeightTex, c, 0).r, h10 = texelFetch(uHeightTex, c + ivec2(1,0), 0).r;
          float h01 = texelFetch(uHeightTex, c + ivec2(0,1), 0).r, h11 = texelFetch(uHeightTex, c + ivec2(1,1), 0).r;
          if (f.x + f.y <= 1.0) return h00 + (h10 - h00) * f.x + (h01 - h00) * f.y;
          return h11 + (h01 - h11) * (1.0 - f.x) + (h10 - h11) * (1.0 - f.y);
        }`)
      .replace('#include <begin_vertex>', 'vec3 transformed = gTransformed;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n if (gHide > 0.5) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);')
      .replace('#include <beginnormal_vertex>', `
        vec2 cam = cameraPosition.xz;
        vec2 wxz = cam - ${T / 2}.0 + mod(aOff.xy - (cam - ${T / 2}.0), ${T}.0);
        float d = length(wxz - cam);
        vec2 muv = (wxz - uTerrainOrigin + 0.5) / uTerrainSize;
        float g = texture2D(uMaskTex, muv).a;
        float keep = step(aOff.z, g * ${density.toFixed(3)}) * step(abs(wxz.x), 214.0) * step(abs(wxz.y), 214.0);
        for (int i = 0; i < 8; i++) { vec4 r = uNoGrass[i]; if (abs(wxz.x - r.x) < r.z && abs(wxz.y - r.y) < r.w) keep = 0.0; }
        float fade = 1.0 - smoothstep(${(T / 2 - 8).toFixed(1)}, ${(T / 2 - 1).toFixed(1)}, d);
        float hgt = ${height.toFixed(3)} * (0.28 + 0.55 * aOff.w) * (0.55 + 0.65 * g) * fade * keep;
        float gHide = step(hgt, 0.004);
        float yaw = aOff.z * 47.0;
        float t = position.y;
        float pressed = 1.0 - 0.88 * uPlayerLie * smoothstep(1.7, 0.8, length(wxz - uPlayerPos.xz)); hgt *= pressed;
        vec3 bp = pressed * vec3(position.x * (0.028 + 0.022 * aOff.w), 0.0, 0.0);
        bp = vec3(bp.x * cos(yaw), 0.0, bp.x * sin(yaw));
        vec3 base = vec3(wxz.x, terrainH(wxz), wxz.y);
        vec3 tip = base + vec3(0.0, hgt, 0.0);
        // lean: random + wind + player trample
        vec2 lean = vec2(cos(yaw * 1.7), sin(yaw * 1.3)) * 0.25 * hgt;
        vec3 w = windOffset(tip, 1.0, 0.6) * 0.55 * hgt;
        vec2 pp = wxz - uPlayerPos.xz; float pd = length(pp);
        vec2 trample = (pd < 1.1) ? normalize(pp + 1e-4) * (1.1 - pd) * 0.7 * hgt : vec2(0.0);
        vec3 bend = vec3(lean.x + w.x + trample.x, 0.0, lean.y + w.z + trample.y) * (t * t);
        vec3 gTransformed = base + bp + vec3(0.0, t * hgt, 0.0) + bend;
        gTransformed.y -= length(bend) * 0.3 * t;
        vGT = t;
        vec3 dry = ${v3(dry)}, lush = ${v3(lush)};
        vGCol = mix(lush, dry, fract(aOff.w * 7.3) * 0.55) * (0.6 + 0.4 * t) * (0.8 + 0.4 * fract(aOff.z * 13.1));
        vec3 objectNormal = normalize(vec3(bend.x, 1.0, bend.z) + vec3(cos(yaw), 0.0, sin(yaw)) * 0.4);
      `),
    fragHook: fs => fs
      .replace('#include <common>', '#include <common>\nvarying float vGT; varying vec3 vGCol;')
      .replace('#include <map_fragment>', 'diffuseColor.rgb *= vGCol;')
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= mix(0.25, 1.0, vGT); reflectedLight.directDiffuse *= mix(0.5, 1.0, vGT);')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        { vec3 vd = normalize(vFogWorld - cameraPosition); float bl = pow(max(dot(vd, uSunDir), 0.0), 3.0);
          reflectedLight.indirectDiffuse += vGCol * uFogSunColor * bl * vGT * 1.4; }`),
  });
  const mesh = new THREE.Mesh(blade, mat);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}
