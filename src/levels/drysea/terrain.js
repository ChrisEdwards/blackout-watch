// The dry seabed: salt pans, a dredged channel, barchan dunes in the east, wave-cut terraces under the old shoreline,
// and sand drifted against the wrecks. Same grid, queries and triangulation as Mission 01's Terrain.
import * as THREE from 'three';
import { noise, noiseB, smoothstep, clamp } from '../../core/noise.js';
import { Terrain } from '../../world/terrain.js';
import { smoothPoly } from '../../world/layout.js';
import { SITES, SHIP, QUAY, SLIP, CHANNEL, TRACK, RUN_IN, PATH_DOWN } from './layout.js';

const GH = 220, N = 441;
const lerp = (a, b, t) => a + (b - a) * t;
const box = (x, z, x0, x1, z0, z1, m) => Math.max(0, 1 - Math.max(x0 - x, x - x1, z0 - z, z - z1, 0) / m);

// one barchan: a crescent with a long windward back (wind from the north-west) and a steep slip face to the south-east
const DUNES = [
  [70, 34, 26, 5.2, 0.1], [104, 46, 30, 6.6, -0.1], [140, 20, 32, 7.2, 0.15], [86, -34, 22, 4.2, 0], [134, -34, 28, 6.0, -0.2], [160, 66, 34, 7.6, 0.1],
  [60, 74, 22, 3.8, 0.25], [100, 88, 26, 4.8, 0], [170, -8, 26, 6.0, 0.2], [92, -78, 24, 4.4, 0.1], [140, -92, 30, 6.4, 0], [-120, -84, 26, 4.6, 0.1],
  [-150, 40, 24, 3.8, 0.2], [-168, -70, 30, 5.6, 0], [-40, -140, 30, 5.0, 0.15], [20, -170, 30, 5.4, -0.1], [-110, 100, 20, 2.6, 0.1],
];
function dune(x, z, [cx, cz, L, H, rot]) {
  const a = Math.PI / 4 + rot, c = Math.cos(a), s = Math.sin(a);   // +u points downwind (to the south-east)
  const dx = x - cx, dz = z - cz;
  let u = (dx * c + dz * s) / L; const v = (-dx * s + dz * c) / (L * 1.15);
  if (Math.abs(u) > 1.7 || Math.abs(v) > 1.4) return 0;
  u -= v * v * 0.75;                                                 // the horns run ahead of the middle
  const w = Math.max(0, 1 - v * v), crest = 0.32;
  const prof = u < crest ? smoothstep(-1.05, crest, u) : 1 - smoothstep(crest, crest + 0.42, u);
  return H * prof * Math.pow(w, 0.8);
}

function seabed(x, z) {
  let h = noise.fbm2(x * 0.008, z * 0.008, 4) * 1.5 + noiseB.fbm2(x * 0.05, z * 0.05, 2) * 0.28;
  // sand sheets: low swells across the wind, stronger to the east
  const swell = Math.sin((x * 0.71 + z * 0.71) * 0.16 + noise.noise2(x * 0.03, z * 0.03) * 2.6);
  h += swell * 0.34 * smoothstep(-60, 80, x + noise.noise2(x * 0.02, z * 0.02) * 40);
  let d = 0; for (const k of DUNES) d = Math.max(d, dune(x, z, k));
  return h + d;
}

function shoreline(x) { return 132 + 9 * Math.sin(x * 0.017 + 0.6) + 5 * Math.sin(x * 0.043) + 24 * smoothstep(110, 190, Math.abs(x - 20)); }

function baseHeight(x, z) {
  let h = seabed(x, z);
  // the old shore: a clay and limestone bluff, with the lake's stands cut into the slope below it like bathtub rings
  const zs = shoreline(x), d = z - zs;
  if (d > -46) {
    const wob = noise.fbm2(x * 0.03, z * 0.03, 3) * 5;
    const t = clamp((d + wob + 40) / 40, 0, 1) * 6, f = t - Math.floor(t);
    h += (Math.floor(t) + smoothstep(0.55, 1, f)) * 0.42;                                              // terraces
    h += 11.5 * smoothstep(-2, 9, d + wob * 0.6) + noise.fbm2(x * 0.02 + 9, z * 0.02, 4) * 3.4 * smoothstep(4, 40, d);
    h += noiseB.ridged2(x * 0.09, z * 0.05, 3) * 2.2 * smoothstep(-3, 3, d) * (1 - smoothstep(6, 16, d));  // gullies
  }
  const r = Math.max(Math.abs(x), Math.abs(z));
  if (r > 210) {
    // out past the edge: flat pan to the horizon, low mesas far to the south and east, nothing at all to the north-west
    const away = smoothstep(-0.2, 0.7, (x * 0.6 + z * 0.8) / Math.hypot(x, z));
    const mesa = smoothstep(0.52, 0.6, noise.fbm2(x * 0.0011 + 3, z * 0.0011, 4) * 0.5 + 0.5);
    h = lerp(h, h * 0.4 + away * mesa * (70 + 40 * noise.fbm2(x * 0.004, z * 0.004, 3)), smoothstep(400, 1300, r));
  }
  return h;
}

export class DryTerrain extends Terrain {
  constructor() {
    super();
    this.creekPts = null;                       // no water: the dredged channel is dry
    this.channel = smoothPoly(CHANNEL, 3);
    this.roadPts = smoothPoly(TRACK, 3);
    this.runIn = smoothPoly(RUN_IN, 3);
    this.trails = [this.runIn];
    this.pathDown = smoothPoly(PATH_DOWN, 3);
  }

  *build() {
    this.creekD.fill(1e4);
    this.chanD = new Float32Array(N * N).fill(1e4); this.pathD = new Float32Array(N * N).fill(1e4); this.pathS = new Float32Array(N * N);
    this._rasterize(this.channel, this.chanD, null, 26); yield;
    this._rasterize(this.roadPts, this.roadD, this.roadS, 16); yield;
    this._rasterize(this.runIn, this.trailD, null, 14); yield;
    this._rasterize(this.pathDown, this.pathD, this.pathS, 12); yield;
    this.roadH = this._smooth(this.roadPts, 8); this.pathN = this.pathDown.length - 1;
    this.padH = { radar: 0.6 + seabed(SITES.radar.x, SITES.radar.z) * 0.25, lz: -0.35 };
    for (let j = 0; j < N; j++) { if (j % 8 === 0) yield; for (let i = 0; i < N; i++) this.heights[j * N + i] = this._full(i - GH, j - GH, j * N + i); }
    yield* this._masks();
  }
  _smooth(pts, R) {
    const raw = pts.map(p => seabed(p[0], p[1]));
    return raw.map((_, i) => { let a = 0, w = 0; for (let k = -R; k <= R; k++) { const q = clamp(i + k, 0, raw.length - 1), ww = 1 - Math.abs(k) / (R + 1); a += raw[q] * ww; w += ww; } return a / w; });
  }

  _full(x, z, id) {
    let h = baseHeight(x, z);
    // graded track with two wheel ruts
    const rd = this.roadD[id];
    if (rd < 11) { h = lerp(h, this._sampleProfile(this.roadH, this.roadS[id]), 1 - smoothstep(3, 11, rd)); h -= 0.08 * Math.exp(-(((rd - 0.95) / 0.3) ** 2)); }
    const td = this.trailD[id];
    if (td < 3) h -= 0.05 * Math.exp(-(((td - 0.95) / 0.3) ** 2));
    // the channel: a flat dredged floor between slumped banks, silted up where the ship came to rest across it
    const cd = this.chanD[id], silt = box(x, z, -8, 60, -92, -48, 26);
    if (cd < 24) { const bed = -2.7 + silt * 2.5 + noiseB.fbm2(x * 0.07, z * 0.07, 2) * 0.25; h = lerp(h, Math.min(h, bed), 1 - smoothstep(4, 14 + noise.noise2(x * 0.05, z * 0.05) * 3, cd)); }
    // pads
    const pr = Math.hypot(x - SITES.radar.x, z - SITES.radar.z), pl = Math.hypot(x - SITES.lz.x, z - SITES.lz.z);
    h = lerp(h, this.padH.radar, 1 - smoothstep(15, 27, pr));
    h = lerp(h, this.padH.lz + noiseB.fbm2(x * 0.1, z * 0.1, 2) * 0.05, 1 - smoothstep(20, 34, pl));
    // harbour: apron on the quay, the basin in front of it dredged flat, the slipway, the footpath off the bluff
    const inQ = x >= QUAY.x0 && x <= QUAY.x1;
    if (z >= QUAY.z && z < 196 && x > QUAY.x0 - 24 && x < QUAY.x1 + 24) {
      const side = box(x, z, QUAY.x0, QUAY.x1, -999, 999, 22), bluff = 8 * smoothstep(QUAY.back, 163, z + noise.noise2(x * 0.06, z * 0.06) * 2.5) + noise.fbm2(x * 0.03, z * 0.03, 3) * 1.2 * smoothstep(156, 175, z);
      h = lerp(h, QUAY.y + bluff, side * side * (3 - 2 * side));
    } else if (inQ && z < QUAY.z && z > QUAY.z - 26) h = lerp(h, 0.1 + noiseB.fbm2(x * 0.06, z * 0.06, 2) * 0.3, box(x, z, QUAY.x0 + 6, QUAY.x1 - 6, QUAY.z - 12, QUAY.z, 14));
    const path = this.pathD[id];
    if (path < 8) h = lerp(h, lerp(14.8, QUAY.y, clamp(this.pathS[id] / this.pathN * 1.12, 0, 1)), 1 - smoothstep(1.8, 7, path));
    if (Math.hypot(x - 72, z - 167) < 22) h = lerp(h, 15, 1 - smoothstep(9, 21, Math.hypot((x - 72) * 0.8, z - 167)) * 1);
    if (Math.abs(x - SLIP.x) <= SLIP.hw && z <= SLIP.z0 && z >= SLIP.z1 - 8) {
      const t = clamp((SLIP.z0 - z) / (SLIP.z0 - SLIP.z1), 0, 1);
      h = lerp(QUAY.y, -0.2, t) - (z < SLIP.z1 ? 0 : 0);
      if (z < SLIP.z1) h = lerp(-0.2, this._full0(x, z, id), smoothstep(0, 8, SLIP.z1 - z));
    }
    return this._drifts(x, z, h);
  }
  _full0(x, z, id) { const cd = this.chanD[id]; const b = baseHeight(x, z); return cd < 24 ? lerp(b, Math.min(b, -2.7), 1 - smoothstep(4, 14, cd)) : b; }

  /** sand against the wrecks. Inside the hull the ground stays under the tank top; outside it climbs the plating */
  _drifts(x, z, h) {
    const S = SHIP;
    // general scour hollow, then drift, round the stern half
    const dx = Math.max(S.x0 - x, x - S.x1, 0), dz = Math.max(S.z0 - z, z - S.z1, 0), d = Math.hypot(dx, dz);
    if (d < 34) {
      const near = 1 - smoothstep(0, 24, d);
      h = lerp(h, 0.5, near * 0.85);
      const lee = z >= S.z1 ? 1 : 0.5;
      h += (0.9 + 0.8 * noise.noise2(x * 0.11, 3.7)) * lee * Math.exp(-d / 4.5) * (d > 0 ? 1 : 0);
      // the great lee drift: sand carried over the deck and dropped on the sheltered (south) side, a ramp to the main deck
      if (z >= S.z1 - 0.01) {
        const run = z - S.z1, cx = -7 + run * 0.16, half = 6.5 + run * 0.2;
        const across = 1 - smoothstep(half * 0.55, half + 7, Math.abs(x - cx));
        const up = 9.1 * Math.pow(1 - smoothstep(0, 25, run), 1.0);
        h = Math.max(h, h + (up - h) * across * (run < 25 ? 1 : 0));
      }
    }
    if (x > S.x0 - 0.5 && x <= S.x1 && z > S.z0 + 0.5 && z < S.z1 - 0.5) {
      // under the tank top; at the break, sand has blown in over the floor
      const spill = smoothstep(-5, 4, x) * (0.8 + 0.4 * noise.noise2(x * 0.3, z * 0.3)) + 0.5 * smoothstep(-9, 3, x) * smoothstep(-66, -62, z);
      h = 0.35 + spill * 1.0;
    } else if (x > S.x1 && x < 22 && z > S.z0 - 3 && z < S.z1 + 3) h = lerp(1.35, h, smoothstep(S.x1 + 1, 19, x));
    // bow half: half buried
    const bx = x - SITES.bow.x, bz = z - SITES.bow.z, a = -0.32, u = bx * Math.cos(a) - bz * Math.sin(a), v = bx * Math.sin(a) + bz * Math.cos(a);
    const bd = Math.hypot(Math.max(Math.abs(u) - 21, 0), Math.max(Math.abs(v) - 8, 0));
    if (bd < 22) h = lerp(h, 0.4 + 2.2 * Math.exp(-bd / 5) * (0.6 + 0.4 * noise.noise2(x * 0.1, z * 0.1)), 1 - smoothstep(4, 20, bd));
    return h;
  }

  *_masks() {
    const m1 = this.mask1, m2 = this.mask2, S = SHIP;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      if (!i && j % 8 === 0) yield;
      const x = i - GH, z = j - GH, id = j * N + i, o = id * 4, h = this.heights[id];
      const slope = this.slopeAtGrid(i, j), rd = this.roadD[id], cd = this.chanD[id], td = Math.min(this.trailD[id], this.pathD[id] + 0.4);
      const track = Math.max(1 - smoothstep(2.4, 4.6, rd), (1 - smoothstep(1.4, 3, td)) * 0.8);
      let dn = 0; for (const k of DUNES) dn = Math.max(dn, dune(x, z, k) / k[3]);
      // salt where the ground is low, flat and away from the sand; mud in the channel, which held water last
      const patch = noise.fbm2(x * 0.014 + 20, z * 0.014, 4), low = 1 - smoothstep(0.4, 1.7, h);
      const chan = 1 - smoothstep(6, 15, cd);
      let salt = smoothstep(-0.28, 0.12, patch) * low * (1 - smoothstep(0.02, 0.2, dn)) * (1 - smoothstep(0.18, 0.4, slope));
      salt = Math.max(salt, 1 - smoothstep(18, 30, Math.hypot(x - SITES.lz.x, z - SITES.lz.z)));
      salt *= 1 - chan * 0.75;
      let mud = Math.max(chan, smoothstep(0.12, 0.4, -patch) * low * 0.8) * (1 - smoothstep(0.3, 0.6, slope));
      const shipD = Math.max(S.x0 - x, x - S.x1, S.z0 - z, z - S.z1);
      const sandNear = 1 - smoothstep(2, 18, Math.max(0, shipD));
      salt *= 1 - sandNear; mud *= 1 - sandNear;
      const shore = z - shoreline(x), shells = smoothstep(-34, -26, shore) * (1 - smoothstep(-4, 2, shore)) * smoothstep(-0.3, 0.3, noiseB.fbm2(x * 0.05, z * 0.09, 3) + 0.1);
      // brine: the last of the sea, in the deepest reaches of the channel
      const brine = smoothstep(0.05, 0.4, noiseB.fbm2(x * 0.035 + 5, z * 0.035, 3) + 0.12) * (1 - smoothstep(2.6, 5.5, cd)) * (1 - smoothstep(-2.4, -2.0, h));
      const scrub = smoothstep(0.1, 0.5, noise.fbm2(x * 0.03 + 60, z * 0.03, 3)) * (0.25 + 0.75 * smoothstep(-20, 6, shore)) * (1 - track) * (1 - salt) * (1 - smoothstep(0.5, 0.9, slope)) * (shipD < 1 ? 0 : 1);
      const paved = z > QUAY.z - 0.5 && z < QUAY.back + 1 && x > QUAY.x0 && x < QUAY.x1 ? 1 - 0.55 * smoothstep(0.1, 0.5, noiseB.fbm2(x * 0.06, z * 0.06, 3) + 0.15) : 0;
      const slip = Math.abs(x - SLIP.x) <= SLIP.hw + 0.5 && z < SLIP.z0 && z > SLIP.z1 ? 1 : 0;
      m1[o] = track * 255; m1[o + 1] = clamp(salt, 0, 1) * 255; m1[o + 2] = clamp(mud, 0, 1) * 255; m1[o + 3] = clamp(scrub * (1 - paved) * (1 - slip), 0, 1) * 255;
      m2[o] = shells * 255; m2[o + 1] = Math.max(paved, slip) * 255; m2[o + 2] = brine * 255; m2[o + 3] = 0;
    }
  }

  heightAt(x, z) { return Math.abs(x) >= GH || Math.abs(z) >= GH ? baseHeight(x, z) : super.heightAt(x, z); }
  // beside the hull the grid drops away inside the plating: take the slope from the outside only
  normalAt(x, z, out = new THREE.Vector3()) {
    const S = SHIP, s = Math.abs(z - S.z1) < 1.7 ? 1 : Math.abs(z - S.z0) < 1.7 ? -1 : 0;
    if (!s || x < S.x0 || x > S.x1) return super.normalAt(x, z, out);
    const z0 = s > 0 ? Math.max(z, S.z1) : Math.min(z, S.z0), h = this.heightAt(x, z0);
    return out.set(this.heightAt(x - 0.5, z0) - this.heightAt(x + 0.5, z0), 1, (h - this.heightAt(x, z0 + s)) * s).normalize();
  }
  heightFar(x, z) { return baseHeight(x, z); }
  creekDist() { return 1e4; }
  waterLevelAt() { return -1e3; }
  canopyAt() { return 0; }                                    // nothing out here to hide under
  channelDist(x, z) { return this._gridSample(this.chanD, x, z); }
  surfaceAt(x, z) {
    if (this._maskSample(this.mask2, 1, x, z) > 0.55) return 'concrete';
    if (this._maskSample(this.mask2, 2, x, z) > 0.5) return 'mud';
    if (this._maskSample(this.mask2, 0, x, z) > 0.5 || this._maskSample(this.mask1, 1, x, z) > 0.5) return 'gravel'; // salt crust and shell crunch
    if (this.slopeAtGrid(Math.round(x + GH), Math.round(z + GH)) > 1) return 'rock';
    return 'sand';
  }
}
