// Terrain data: procedural height function, baked 1m heightfield (shared by physics + rendering),
// distance fields for creek/road/trails and splat masks.
import { noise, noiseB, smoothstep, clamp } from '../core/noise.js';
import { WORLD, SITES, CREEK, ROAD, RIDGE_TRAIL, CREEK_TRAIL, HELI_TRAIL, TOWER_TRAIL, polyDist, smoothPoly } from './layout.js';

const GH = WORLD.gridHalf;     // 220
const N = GH * 2 + 1;          // 441 samples per axis, 1m spacing

const PADS = [
  { ...SITES.outpost, r: 27, blend: 16, raise: 0 },
  { ...SITES.mill, r: 26, blend: 16, raise: 0 },
  { ...SITES.helipad, r: 14, blend: 26, raise: 5.5 },
  { ...SITES.tower, r: 9, blend: 12, raise: 0.5 },
  { ...SITES.insertion, r: 7, blend: 12, raise: 2.5 },
];

function baseHeight(x, z) {
  const dc = polyDist(CREEK, x, z);
  let h = 24 * Math.pow(smoothstep(4, 175, dc), 1.1);
  h += 36 * smoothstep(-50, -205, z);
  h += 12 * smoothstep(70, 205, z);
  h += noise.fbm2(x * 0.0062, z * 0.0062, 5) * 12;
  h += noise.ridged2(x * 0.0042 + 3.1, z * 0.0042 - 1.7, 4) * 16 * smoothstep(50, 170, dc);
  h += noiseB.fbm2(x * 0.028, z * 0.028, 3) * 1.9;
  h += noiseB.fbm2(x * 0.11, z * 0.11, 2) * 0.35;
  // Distant Cascade backdrop
  const r = Math.max(Math.abs(x), Math.abs(z));
  if (r > 210) {
    const m = smoothstep(210, 1500, r);
    h += m * (190 + 260 * noise.ridged2(x * 0.0012 + 7, z * 0.0012, 5)) + smoothstep(210, 420, r) * 25;
  }
  return h;
}

export class Terrain {
  constructor() {
    this.N = N;
    this.half = GH;
    this.heights = new Float32Array(N * N);
    this.creekD = new Float32Array(N * N).fill(1e4);
    this.creekS = new Float32Array(N * N);  // index along creek (float)
    this.roadD = new Float32Array(N * N).fill(1e4);
    this.roadS = new Float32Array(N * N);
    this.trailD = new Float32Array(N * N).fill(1e4);
    this.mask1 = new Uint8Array(N * N * 4); // R road, G gravel, B mud/trail, A grass
    this.mask2 = new Uint8Array(N * N * 4); // R canopy, G pad, B puddle, A water
    this.creekPts = smoothPoly(CREEK, 3);
    this.roadPts = smoothPoly(ROAD, 3);
    this.trails = [RIDGE_TRAIL, CREEK_TRAIL, HELI_TRAIL, TOWER_TRAIL].map(p => smoothPoly(p, 3));
  }

  idx(i, j) { return j * N + i; }

  // ---------- build ----------
  *build() {
    this._rasterize(this.creekPts, this.creekD, this.creekS, 45); yield;
    this._rasterize(this.roadPts, this.roadD, this.roadS, 22); yield;
    for (const t of this.trails) { this._rasterize(t, this.trailD, null, 8); yield; }

    // Profiles: creek bed descending north->south; road grade smoothed.
    this.creekBed = this._profile(this.creekPts, -1.8, 10, true);
    this.roadH = this._profile(this.roadPts, 0.05, 14, false);
    this.padH = PADS.map(p => baseHeight(p.x, p.z) + p.raise);

    for (let j = 0; j < N; j++) {
      if (j % 16 === 0) yield;
      const z = j - GH;
      for (let i = 0; i < N; i++) {
        const x = i - GH;
        this.heights[j * N + i] = this._fullHeight(x, z, j * N + i);
      }
    }
    yield* this._computeMasks();
  }

  _rasterize(pts, D, S, R) {
    for (let k = 0; k < pts.length - 1; k++) {
      const ax = pts[k][0], az = pts[k][1], bx = pts[k + 1][0], bz = pts[k + 1][1];
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1e-6;
      const i0 = Math.max(0, Math.floor(Math.min(ax, bx) - R) + GH), i1 = Math.min(N - 1, Math.ceil(Math.max(ax, bx) + R) + GH);
      const j0 = Math.max(0, Math.floor(Math.min(az, bz) - R) + GH), j1 = Math.min(N - 1, Math.ceil(Math.max(az, bz) + R) + GH);
      for (let j = j0; j <= j1; j++) {
        const z = j - GH;
        for (let i = i0; i <= i1; i++) {
          const x = i - GH;
          let t = ((x - ax) * dx + (z - az) * dz) / l2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const ex = x - ax - dx * t, ez = z - az - dz * t;
          const d = Math.sqrt(ex * ex + ez * ez);
          const id = j * N + i;
          if (d < D[id]) { D[id] = d; if (S) S[id] = k + t; }
        }
      }
    }
  }

  _profile(pts, offset, smoothR, monotonic) {
    const raw = pts.map(p => baseHeight(p[0], p[1]));
    // pads influence the road so the road meets the mill/outpost yards
    const out = new Float32Array(pts.length);
    for (let i = 0; i < pts.length; i++) {
      let acc = 0, w = 0;
      for (let k = -smoothR; k <= smoothR; k++) {
        const q = Math.min(pts.length - 1, Math.max(0, i + k));
        const ww = 1 - Math.abs(k) / (smoothR + 1);
        acc += raw[q] * ww; w += ww;
      }
      out[i] = acc / w + offset;
    }
    if (monotonic) {
      for (let i = 1; i < out.length; i++) out[i] = Math.min(out[i], out[i - 1] - 0.03);
      for (let i = 0; i < out.length; i++) out[i] = Math.min(out[i], raw[i] - 1.7);
    }
    return out;
  }

  _sampleProfile(prof, s) {
    const i = Math.floor(s), t = s - i;
    const a = prof[Math.min(prof.length - 1, Math.max(0, i))], b = prof[Math.min(prof.length - 1, Math.max(0, i + 1))];
    return a + (b - a) * t;
  }

  // Height including roads, pads, creek. id = grid index when known (fast path).
  _fullHeight(x, z, id = -1) {
    let h = baseHeight(x, z);
    // pads
    for (let p = 0; p < PADS.length; p++) {
      const pd = PADS[p];
      const d = Math.hypot(x - pd.x, z - pd.z);
      if (d < pd.r + pd.blend) {
        const w = 1 - smoothstep(pd.r, pd.r + pd.blend, d);
        h = h + (this.padH[p] - h) * w;
      }
    }
    let roadD, roadS, creekD, creekS, trailD;
    if (id >= 0) { roadD = this.roadD[id]; roadS = this.roadS[id]; creekD = this.creekD[id]; creekS = this.creekS[id]; trailD = this.trailD[id]; }
    else { roadD = 1e4; creekD = polyDist(CREEK, x, z); creekS = 0; trailD = 1e4; }
    if (roadD < 16) {
      const target = this._sampleProfile(this.roadH, roadS);
      const w = 1 - smoothstep(3.6, 13, roadD);
      h = h + (target - h) * w;
      // tire ruts and crown
      h -= 0.07 * Math.exp(-(((roadD - 0.95) / 0.28) ** 2));
      h += 0.05 * (1 - smoothstep(0, 3, roadD));
    }
    if (trailD < 3) h -= 0.06 * (1 - trailD / 3);
    if (creekD < 26 && id >= 0) {
      const bed = this._sampleProfile(this.creekBed, creekS) + noise.noise2(x * 0.15, z * 0.15) * 0.18;
      const w = 1 - smoothstep(2.4, 14 + noise.noise2(x * 0.03, z * 0.03) * 5, creekD);
      const bank = bed + Math.pow(Math.max(0, creekD - 2.4), 1.35) * 0.32;
      h = Math.min(h, h + (Math.min(h, bank) - h) * Math.min(1, w * 1.4));
    }
    return h;
  }

  *_computeMasks() {
    const m1 = this.mask1, m2 = this.mask2;
    for (let j = 0; j < N; j++) {
      if (j % 16 === 0) yield;
      const z = j - GH;
      for (let i = 0; i < N; i++) {
        const x = i - GH, id = j * N + i, o = id * 4;
        const rd = this.roadD[id], cd = this.creekD[id], td = this.trailD[id];
        const road = 1 - smoothstep(2.9, 5.0 + noise.noise2(x * 0.2, z * 0.2) * 0.8, rd);
        const gravel = 1 - smoothstep(2.6, 5.2 + noiseB.noise2(x * 0.12, z * 0.12) * 1.5, cd);
        let mud = Math.max(1 - smoothstep(0.7, 2.2, td), (smoothstep(3.5, 5, rd) * (1 - smoothstep(5, 8, rd))) * 0.7);
        let pad = 0;
        for (const p of PADS) {
          const d = Math.hypot(x - p.x, z - p.z);
          pad = Math.max(pad, 1 - smoothstep(p.r - 4, p.r + 2, d));
          mud = Math.max(mud, (1 - smoothstep(p.r - 2, p.r + 8, d)) * 0.75);
        }
        const nx = this.heights[id];
        const slope = this.slopeAtGrid(i, j);
        const meadow = smoothstep(0.15, 0.55, noise.fbm2(x * 0.012 + 40, z * 0.012, 3) + 0.15);
        let grass = (0.45 + 0.55 * meadow) * (1 - road) * (1 - gravel * 0.9) * (1 - pad * 0.8) * (1 - mud * 0.6) * (1 - smoothstep(0.55, 0.9, slope));
        // road edges are lush
        grass = Math.max(grass * 0.85, (smoothstep(4.5, 6, rd) * (1 - smoothstep(9, 14, rd))) * 0.95 * (1 - smoothstep(0.6, 0.9, slope)));
        // rain pools only where it can: in ruts and low mud on near-flat ground, never in the creek channel
        // or on its banks (moving water and gravel bars drain; the creek has its own surface)
        const pool = (1 - smoothstep(0.1, 0.24, slope)) * smoothstep(5.5, 8.0, cd);
        const puddle = clamp((road * 0.8 + mud * 0.6) * smoothstep(0.1, 0.5, noiseB.fbm2(x * 0.09, z * 0.09, 3) + 0.15) * pool, 0, 1);
        const water = 1 - smoothstep(1.5, 3.6, cd);
        m1[o] = road * 255; m1[o + 1] = gravel * 255; m1[o + 2] = mud * 255; m1[o + 3] = clamp(grass, 0, 1) * 255;
        m2[o] = 0; m2[o + 1] = pad * 255; m2[o + 2] = puddle * 255; m2[o + 3] = water * 255;
        void nx;
      }
    }
  }

  // canopy density is filled in after trees are scattered
  setCanopy(fn) {
    const m2 = this.mask2, m1 = this.mask1;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const id = j * N + i;
      const c = clamp(fn(i - GH, j - GH), 0, 1);
      m2[id * 4] = c * 255;
      // dense canopy suppresses grass
      m1[id * 4 + 3] = m1[id * 4 + 3] * (1 - c * 0.85);
    }
  }

  slopeAtGrid(i, j) {
    const i0 = Math.max(0, i - 1), i1 = Math.min(N - 1, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(N - 1, j + 1);
    const h = this.heights;
    const dx = (h[j * N + i1] - h[j * N + i0]) / (i1 - i0);
    const dz = (h[j1 * N + i] - h[j0 * N + i]) / (j1 - j0);
    return Math.sqrt(dx * dx + dz * dz); // tan(slope)
  }

  // ---------- queries ----------
  // Height matching the rendered triangulation exactly.
  heightAt(x, z) {
    const gx = x + GH, gz = z + GH;
    if (gx < 0 || gz < 0 || gx >= N - 1 || gz >= N - 1) return baseHeight(x, z);
    const i = Math.floor(gx), j = Math.floor(gz);
    const fx = gx - i, fz = gz - j;
    const h = this.heights;
    const h00 = h[j * N + i], h10 = h[j * N + i + 1], h01 = h[(j + 1) * N + i], h11 = h[(j + 1) * N + i + 1];
    if (fx + fz <= 1) return h00 + (h10 - h00) * fx + (h01 - h00) * fz;
    return h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
  }

  heightFar(x, z) { return baseHeight(x, z); }

  normalAt(x, z, out) {
    const e = 0.75;
    const hx = this.heightAt(x + e, z) - this.heightAt(x - e, z);
    const hz = this.heightAt(x, z + e) - this.heightAt(x, z - e);
    const nx = -hx, ny = 2 * e, nz = -hz;
    const l = Math.hypot(nx, ny, nz);
    out.set(nx / l, ny / l, nz / l);
    return out;
  }

  _gridSample(arr, x, z, def = 1e4) {
    const i = Math.round(x + GH), j = Math.round(z + GH);
    if (i < 0 || j < 0 || i >= N || j >= N) return def;
    return arr[j * N + i];
  }
  _maskSample(m, ch, x, z) {
    const i = Math.round(x + GH), j = Math.round(z + GH);
    if (i < 0 || j < 0 || i >= N || j >= N) return 0;
    return m[(j * N + i) * 4 + ch] / 255;
  }
  creekDist(x, z) { return this._gridSample(this.creekD, x, z, polyDist(CREEK, x, z)); }
  roadDist(x, z) { return this._gridSample(this.roadD, x, z); }
  trailDist(x, z) { return this._gridSample(this.trailD, x, z); }
  grassAt(x, z) { return this._maskSample(this.mask1, 3, x, z); }
  canopyAt(x, z) { return this._maskSample(this.mask2, 0, x, z); }
  padAt(x, z) { return this._maskSample(this.mask2, 1, x, z); }

  waterLevelAt(x, z) {
    const i = Math.round(x + GH), j = Math.round(z + GH);
    if (i < 0 || j < 0 || i >= N || j >= N) return -1e3;
    const id = j * N + i;
    if (this.creekD[id] > 6) return -1e3;
    return this._sampleProfile(this.creekBed, this.creekS[id]) + 0.42;
  }

  // Surface type for footsteps / impacts.
  surfaceAt(x, z) {
    const wl = this.waterLevelAt(x, z);
    if (wl > this.heightAt(x, z) + 0.05) return 'water';
    const road = this._maskSample(this.mask1, 0, x, z), gravel = this._maskSample(this.mask1, 1, x, z);
    const mud = this._maskSample(this.mask1, 2, x, z), grass = this._maskSample(this.mask1, 3, x, z);
    const pad = this._maskSample(this.mask2, 1, x, z);
    if (gravel > 0.5) return 'gravel';
    if (road > 0.5 || mud > 0.55) return 'mud';
    if (pad > 0.6) return 'dirt';
    if (this.slopeAtGrid(Math.round(x + GH), Math.round(z + GH)) > 0.9) return 'rock';
    if (grass > 0.45) return 'grass';
    return 'forest';
  }
}
