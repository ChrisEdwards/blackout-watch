// Forest: procedural Douglas firs / cedars / snags (chunked instancing, wind-synced shadows),
// sword ferns, an infinite camera-following grass field, distant ridge forest and deadfall.
import * as THREE from 'three';
import { RNG, noise, noiseB, smoothstep } from '../core/noise.js';
import { U, WIND_GLSL, patchMaterial, windDepthMaterial } from '../render/shared.js';
import { SITES, WORLD } from './layout.js';

// ---------------- geometry builders ----------------
class GeoBuilder {
  constructor() { this.pos = []; this.nor = []; this.uv = []; this.sway = []; this.idx = []; }
  vert(p, n, u, v, s0, s1) { this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z); this.uv.push(u, v); this.sway.push(s0, s1); return this.pos.length / 3 - 1; }
  tri(a, b, c) { this.idx.push(a, b, c); }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aSway', new THREE.Float32BufferAttribute(this.sway, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

function makeTrunk(rng, H, r0, opts = {}) {
  const b = new GeoBuilder();
  const radial = 10, segs = opts.segs || 14;
  const bendX = rng.float(-0.4, 0.4), bendZ = rng.float(-0.4, 0.4);
  const reps = Math.max(1, Math.round((Math.PI * 2 * r0) / 1.6));
  const topFrac = opts.topFrac ?? 1.0;
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  for (let j = 0; j <= segs; j++) {
    const t = j / segs, y = t * H * topFrac - 0.6;
    const flare = 1 + 0.9 * Math.exp(-Math.max(0, y) * 1.4);
    const r = r0 * (1 - 0.88 * t * topFrac) * flare;
    const ox = bendX * t * t, oz = bendZ * t * t;
    for (let i = 0; i <= radial; i++) {
      const a = (i / radial) * Math.PI * 2;
      const wob = 1 + 0.06 * Math.sin(a * 3 + y * 0.7) + (y < 1.5 ? 0.18 * Math.max(0, Math.sin(a * 5)) * (1.5 - y) / 1.5 : 0);
      p.set(Math.cos(a) * r * wob + ox, y, Math.sin(a) * r * wob + oz);
      n.set(Math.cos(a), 0.15, Math.sin(a)).normalize();
      b.vert(p, n, (i / radial) * reps, y / 2.2, Math.pow(Math.max(0, y) / H, 2) * 0.9, 0);
    }
  }
  for (let j = 0; j < segs; j++) for (let i = 0; i < radial; i++) {
    const a = j * (radial + 1) + i, c = a + radial + 1;
    b.tri(a, c, a + 1); b.tri(a + 1, c, c + 1);
  }
  return { geo: b.build(), bendX, bendZ };
}

function addBranchCard(b, base, dir, L, W, droop, roll, H, crownC) {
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
      const sway = Math.pow(Math.max(0, p.y) / H, 2) * 0.9;
      b.vert(p, n, t, k, sway, t * 0.9 + 0.1);
    }
  }
  for (let s = 0; s < segs; s++) {
    const a = startIdx + s * 2;
    b.tri(a, a + 2, a + 1); b.tri(a + 1, a + 2, a + 3);
  }
}

function makeFoliage(rng, H, trunk, kind) {
  const b = new GeoBuilder();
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
      addBranchCard(b, base, dir, L, L * cfg.width + 0.4, cfg.droop * (1 + 0.7 * tt * tt) * rng.float(0.8, 1.2), rng.float(-0.5, 0.5), H, crownC);
    }
  }
  // leader spire
  for (let k = 0; k < 3; k++) {
    dir.set(Math.cos(k * 2.1), 0, Math.sin(k * 2.1));
    base.set(trunk.bendX, H * 0.97, trunk.bendZ);
    addBranchCard(b, base, new THREE.Vector3(dir.x * 0.25, 0, dir.z * 0.25).normalize(), 1.6, 0.9, 0.6, 1.2, H, crownC); // leader branches droop downward (no upward horns)
  }
  return b.build();
}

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
  }

  build() {
    const { terrain, physics, tex } = this.ctx;
    const rng = new RNG(77);
    // ---- materials ----
    const bark = tex.get('bark', 512);
    const barkMat = patchMaterial(new THREE.MeshStandardMaterial({
      map: bark.map, normalMap: bark.normalMap, roughnessMap: bark.orm, aoMap: bark.orm, roughness: 1, metalness: 0, normalScale: new THREE.Vector2(1.6, 1.6),
    }), { wind: 'instanced', wet: 1, key: 'bark' });
    const branch = tex.get('firBranch', 512);
    const foliageMat = patchMaterial(new THREE.MeshStandardMaterial({
      map: branch.map, normalMap: branch.normalMap, roughnessMap: branch.orm, alphaTest: 0.45, side: THREE.DoubleSide,
      roughness: 1, metalness: 0, alphaToCoverage: true, color: 0xffffff,
    }), {
      wind: 'instanced', wet: 0.6, key: 'foliage',
      fragHook: fs => fs.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // subsurface-ish transmission when backlit by the low sun
        { vec3 vd = normalize(vFogWorld - cameraPosition); float bl = pow(max(dot(vd, uSunDir), 0.0), 4.0);
          reflectedLight.indirectDiffuse += diffuseColor.rgb * uFogSunColor * bl * 0.9; }`),
    });
    const depthMat = windDepthMaterial(branch.map, 0.45);
    const trunkDepth = windDepthMaterial(null, 0);
    this.materials = { barkMat, foliageMat };

    // ---- variants ----
    const kinds = ['firA', 'firB', 'cedar', 'snag'];
    const heights = { firA: 34, firB: 42, cedar: 27, snag: 17 };
    const radii = { firA: 0.55, firB: 0.62, cedar: 0.75, snag: 0.45 };
    const variants = {};
    for (const k of kinds) {
      const H = heights[k];
      const trunk = makeTrunk(rng, H, radii[k], k === 'snag' ? { topFrac: 0.85 } : {});
      variants[k] = { H, r: radii[k], trunk: trunk.geo, foliage: k === 'snag' ? null : makeFoliage(rng, H, trunk, k) };
    }

    // ---- scatter ----
    const S = this.ctx.sitesExclusion;
    const lists = {}; kinds.forEach(k => { lists[k] = []; });
    const spacing = this.ctx.quality.treeSpacing;
    for (let gz = -216; gz <= 216; gz += spacing) {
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
        if (kind === 'snag') color.setRGB(0.75, 0.75, 0.78);
        const it = { x, y: y - 0.2, z, s, rot: rng.float(0, Math.PI * 2), color, kind };
        lists[kind].push(it);
        this.trees.push(it);
        const v = variants[kind];
        const cr = v.r * s * 1.25;
        physics.addCylinder(x, z, Math.max(0.12, cr), y - 1, y + v.H * s * 0.92, 'wood', { tree: true });
      }
    }
    // ---- meshes ----
    for (const k of kinds) {
      const v = variants[k];
      buildInstanced(this.group, v.trunk, barkMat, lists[k], { color: new THREE.Color(1, 1, 1), depthMat: trunkDepth });
      if (v.foliage) {
        // pass per-instance color for tint variety
        buildInstanced(this.group, v.foliage, foliageMat, lists[k], { color: new THREE.Color(1, 1, 1), depthMat: depthMat });
      }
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
    terrain.setCanopy((x, z) => {
      const i = Math.min(88, Math.max(0, Math.round((x + 220) / 5))), j = Math.min(88, Math.max(0, Math.round((z + 220) / 5)));
      return cg[j * 89 + i];
    });

    this._buildFarForest(rng);
    this._buildFerns(rng);
    this._buildDeadfall(rng);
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
export function createGrass(ctx) {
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
    key: 'grass', wet: 0.8,
    vertHook: vs => vs
      .replace('#include <common>', `#include <common>
        attribute vec4 aOff; varying float vGT; varying vec3 vGCol;
        uniform sampler2D uHeightTex; uniform sampler2D uMaskTex; uniform sampler2D uMask2Tex; uniform vec2 uTerrainOrigin; uniform float uTerrainSize; uniform vec3 uPlayerPos;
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
        float keep = step(aOff.z, g * 1.15) * step(abs(wxz.x), 214.0) * step(abs(wxz.y), 214.0);
        float fade = 1.0 - smoothstep(${(T / 2 - 8).toFixed(1)}, ${(T / 2 - 1).toFixed(1)}, d);
        float hgt = (0.28 + 0.55 * aOff.w) * (0.55 + 0.65 * g) * fade * keep;
        float gHide = step(hgt, 0.004);
        float yaw = aOff.z * 47.0;
        float t = position.y;
        vec3 bp = vec3(position.x * (0.028 + 0.022 * aOff.w), 0.0, 0.0);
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
        vec3 dry = vec3(0.42, 0.40, 0.18), lush = vec3(0.13, 0.22, 0.06);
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
