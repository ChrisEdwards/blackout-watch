// Sandbag walls laid the way they are laid for real: bags about 50 x 34 x 16 cm, tamped flat, in courses of
// stretchers (long side out, two deep) tied every third course by headers (end out, right through the wall), joints broken from course to
// course, headers on top (US Army CALL 99-12, FM 5-103).
//  - Every bag is settled onto the ones already down: its underside is the top of whatever lies beneath it, so it sags
//    into the joints and there is nothing to see through. A dark core inside the wall stops light and shadow as well.
//  - Faces nobody can see (undersides, and sides pressed against a neighbour) are left out, which pays for the smaller bags.
//  - Bags share four unwrapped skins (`sandbag~0..3`); mirroring and a tint per bag turn those into dozens.
import * as THREE from 'three';
import { RNG } from '../core/noise.js';

export const N_BAG = 4;
const NT = 20;
// [how far out in plan 0..1, height -1..1] from the middle of the top, over the shoulder and round to the underside
const PROF = [[0, 1], [0.5, 1], [0.8, 0.94], [0.94, 0.68], [1, 0.24], [0.99, -0.35], [0.86, -0.9]];
const NR = PROF.length, RIM = 2, POWER = 4.4;
const lerp = (a, b, t) => a + (b - a) * t, step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const RING = Array.from({ length: NT }, (_, j) => {
  const a = (j + 0.5) / NT * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), f = v => Math.sign(v) * Math.pow(Math.abs(v), 2 / POWER), cx = f(c), cz = f(s);
  const nx = Math.sign(cx) * Math.abs(cx) ** 3.4, nz = Math.sign(cz) * Math.abs(cz) ** 3.4, n = Math.hypot(nx, nz);
  return { cx, cz, nx: nx / n, nz: nz / n, ear: Math.max(0, Math.abs(cx * cz) - 0.45) / 0.3 };
});
const crown = q => { for (let i = 1; i < 5; i++) if (q <= PROF[i][0]) return lerp(PROF[i - 1][1], PROF[i][1], (q - PROF[i - 1][0]) / (PROF[i][0] - PROF[i - 1][0] || 1)); return 0.24; };
const SUN = [1, 1, 1, 1];

export class Sandbags {
  /** ground(x, z): height under the first course. palette: [weight, r, g, b] linear tints. dust: [r, g, b, how much] settled on top */
  constructor({ seed = 7001, palette = [[1, 0.5, 0.45, 0.33]], dust = null } = {}) {
    this.r = new RNG(seed); this.palette = palette; this.dust = dust; this.count = 0; this.jobs = [];
    this.out = Array.from({ length: N_BAG }, () => ({ pos: [], nor: [], uv: [], col: [], idx: [] }));
  }
  tint() {
    const total = this.palette.reduce((a, p) => a + p[0], 0); let k = this.r.float(0, total);
    const p = this.palette.find(q => (k -= q[0]) <= 0) ?? this.palette[0], v = this.r.float(0.84, 1.14), w = this.r.float(-0.03, 0.03);
    return [p[1] * v * (1 + w), p[2] * v, p[3] * v * (1 - w)];
  }

  /** top of the bags in `below` at a point, or null where there is only air */
  topAt(below, x, z) {
    let y = null;
    for (const b of below) {
      const dx = x - b.x, dz = z - b.z; if (dx * dx + dz * dz > 0.22) continue;
      const lx = (dx * b.c - dz * b.s) / b.L, lz = (dx * b.s + dz * b.c) / b.D, q = (Math.abs(lx) ** POWER + Math.abs(lz) ** POWER) ** (1 / POWER);
      if (q < 1) y = Math.max(y ?? -1e9, b.y0 + b.t * (crown(q) + 1) / 2);
    }
    return y;
  }

  /** one bag: centre x, z, underside y0, thickness t, length and depth, yaw. open: which sides show [+x, -x, +z, -z]; top: whether its top shows */
  bag(spec) { this.jobs.push([this._bag, [spec]]); }
  *_bag(spec) { this._lay(spec); }
  _lay({ x, z, y0, t, L, D, yaw, open = SUN, top = true, below = null, ground = null }) {
    const r = this.r, c = Math.cos(yaw), s = Math.sin(yaw), b = { x, z, y0, t, L: L / 2, D: D / 2, c, s };
    const P = new Float32Array(NR * NT * 3), N = new Float32Array(P.length), UV = new Float32Array(NR * NT * 2), arc = new Float32Array(NT);
    const p1 = r.float(0, 6.3), p2 = r.float(0, 6.3), p3 = r.float(0, 6.3), fat = r.float(0.008, 0.02), tilt = r.float(-0.018, 0.018), roll = r.float(-0.016, 0.016), mx = r.sign(), mz = r.sign();
    for (let i = 0; i < NR; i++) for (let j = 0; j < NT; j++) {
      const [ro, h0] = PROF[i], e = RING[j], k = i * NT + j, wide = 1 + ro * (0.05 * e.ear + 0.02 * Math.sin(j / NT * 25.1 + p1) + 0.016 * Math.sin(j / NT * 44 + p2));
      const lx = e.cx * ro * b.L * wide, lz = e.cz * ro * b.D * wide, wx = x + lx * c + lz * s, wz = z - lx * s + lz * c;
      const hh = h0 > 0 ? h0 * (1 - 0.24 * e.ear * ro) : h0;                                        // corners hold less sand
      const T = y0 + t + fat * (Math.sin(lx * 17 + p1) * Math.cos(lz * 21 + p2) + 0.5 * Math.sin(lx * 39 + lz * 27 + p3)) + tilt * e.cx * ro + roll * e.cz * ro;
      let B; if (ground) B = Math.min(ground(wx, wz) - 0.05, T - 0.06); else { const f = below ? this.topAt(below, wx, wz) : null; B = f === null ? y0 - (below ? 0.085 : 0.004) : Math.max(f, y0 - 0.115) - 0.034; B = Math.min(B, T - 0.05); }
      const y = B + (T - B) * (hh + 1) / 2; P[k * 3] = wx; P[k * 3 + 1] = y; P[k * 3 + 2] = wz;
      if (i > 1) { const q = k - NT; arc[j] += Math.hypot(P[k * 3] - P[q * 3], y - P[q * 3 + 1], P[k * 3 + 2] - P[q * 3 + 2]) * (i > RIM ? 1 : 0); }
      const flat = Math.min(ro, 0.8) / 0.94; // the skin is an unwrapped bag: a 52 x 34 cm top with its sides folded out
      UV[k * 2] = 0.5 + mx * (e.cx * flat * 0.26 + e.nx * arc[j]) / 0.96; UV[k * 2 + 1] = 0.5 + mz * (e.cz * flat * 0.17 + e.nz * arc[j]) / 0.72;
    }
    const tri = (f) => { for (let i = 0; i < NR - 1; i++) for (let j = 0; j < NT; j++) { const a = i * NT + j, a1 = i * NT + (j + 1) % NT, d = a + NT, d1 = a1 + NT; if (i) f(a, a1, d, i, j); f(a1, d1, d, i, j); } };
    tri((a, q, d) => {
      const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2], ux = P[q * 3] - ax, uy = P[q * 3 + 1] - ay, uz = P[q * 3 + 2] - az, vx = P[d * 3] - ax, vy = P[d * 3 + 1] - ay, vz = P[d * 3 + 2] - az;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; for (const k of [a, q, d]) { N[k * 3] += nx; N[k * 3 + 1] += ny; N[k * 3 + 2] += nz; }
    });
    let cx = 0, cy = 0, cz = 0; for (let j = 0; j < NT; j++) { cx += N[j * 3]; cy += N[j * 3 + 1]; cz += N[j * 3 + 2]; } for (let j = 0; j < NT; j++) N.set([cx, cy, cz], j * 3);
    // how open to the air each way round is: 1 on a face you can see, 0 pressed against a neighbour
    const air = RING.map(e => Math.min(1, Math.max(0, e.nx) * open[0] + Math.max(0, -e.nx) * open[1] + Math.max(0, e.nz) * open[2] + Math.max(0, -e.nz) * open[3]));
    const O = this.out[Math.floor(r.float(0, N_BAG)) % N_BAG], base = O.pos.length / 3, map = new Int32Array(NR * NT).fill(-1), tone = this.tint(), du = this.dust; let n = 0;
    const put = k => {
      if (map[k] >= 0) return map[k];
      const i = Math.floor(k / NT), j = k % NT, h = PROF[i][1], l = Math.hypot(N[k * 3], N[k * 3 + 1], N[k * 3 + 2]) || 1, up = N[k * 3 + 1] / l;
      // soft contact shadow: dark where bags touch, and at the foot
      let ao = lerp(0.26, 1, step(-0.95, 0.35, h)); if (i > 2) ao *= lerp(0.3, 1, step(0.05, 0.75, air[j])); if (!top) ao *= lerp(0.4, 1, step(1.0, 0.7, h));
      const col = tone.map((v, q) => (du ? lerp(v, du[q], du[3] * step(0.45, 0.95, up) * (top ? 1 : 0.5)) : v) * ao);
      O.pos.push(P[k * 3], P[k * 3 + 1], P[k * 3 + 2]); O.nor.push(N[k * 3] / l, up, N[k * 3 + 2] / l); O.uv.push(UV[k * 2], UV[k * 2 + 1]); O.col.push(...col);
      return map[k] = base + n++;
    };
    tri((a, q, d, i, j) => { if (!(top && i < 4) && (i < RIM || Math.max(air[j], air[(j + 1) % NT]) < 0.16)) return; O.idx.push(put(a), put(q), put(d)); });
    this.count++;
    return b;
  }

  /** a wall from a to b, H high. deep: two bags thick (0.7 m), else one (0.36). open: [front, back] faces that show; batter: how far each course steps in */
  wall(...args) { this.jobs.push([this._wall, args]); }
  *_wall(ax, az, bx, bz, H, { ground = null, y = 0, deep = true, open = [1, 1], batter = 0.006 } = {}) {
    const r = this.r, len = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / len, uz = (bz - az) / len, yaw = -Math.atan2(uz, ux), base = ground ?? (() => y);
    const nC = Math.max(1, Math.round(H / 0.158)), t = H / nC, at = (s, o) => [ax + ux * s - uz * o, az + uz * s + ux * o];
    let below = null;
    for (let k = 0; k < nC; k++) {
      yield;
      const laid = [], top = k === nC - 1, header = deep && (nC - k) % 3 === 1, course = { t: t * 1.12, top, below, ground: k || !ground ? null : ground };
      const lay = (s, o, L, D, turn, sides) => { const [x, z] = at(s, o); laid.push(this._lay({ ...course, x, z, y0: base(x, z) + k * t - 0.004, L, D, yaw: yaw + turn + r.float(-0.075, 0.075), open: sides })); };
      const n = Math.max(1, Math.round(len / (header ? 0.31 : 0.5))), p = len / n;
      if (header) for (let i = 0; i < n; i++) lay((i + 0.5) * p + (i && i < n - 1 ? r.float(-0.022, 0.022) : 0), r.float(-0.02, 0.02), 0.7 - k * batter * 2 + r.float(-0.02, 0.03), p * r.float(1.1, 1.24), Math.PI / 2, [open[1], open[0], i === n - 1 ? 1 : 0, i ? 0 : 1]);
      else for (const w of deep ? [1, -1] : [0]) {
        // half a bag along on every other course; the back row a third along, so that no joint runs through
        const D = deep ? 0.355 : 0.37, o = w * (0.172 - k * batter), off = (k % 2) * 0.5 + (w < 0 ? 0.34 : 0);
        for (let i = 0; i <= n; i++) { const s0 = Math.max(0, (i - off) * p), s1 = Math.min(len, (i + 1 - off) * p); if (s1 - s0 < 0.1) continue;
          lay((s0 + s1) / 2, o + r.float(-0.02, 0.02), (s1 - s0) * 1.05 + 0.02, D, 0, [s1 > len - 0.01 ? 1 : 0, s0 < 0.01 ? 1 : 0, w >= 0 ? open[0] : 0, w <= 0 ? open[1] : 0]); }
      }
      below = laid;
    }
    this.core(at, len, H, base, deep ? 0.29 : 0.11, nC * batter + (deep ? 0.035 : 0.02));
  }
  core(at, len, H, base, hw, lean) {
    const O = this.out[0], n = Math.max(1, Math.round(len / 1.2)), i0 = O.pos.length / 3;
    for (let i = 0; i <= n; i++) for (const [o, up] of [[-hw, 0], [-hw, 1], [hw, 1], [hw, 0]]) { const S = 0.09 + (len - 0.18) * i / n, [x, z] = at(S, o - Math.sign(o) * up * lean), [x0, z0] = at(S, 0); O.pos.push(x, base(x, z) + (up ? H - 0.07 : -0.05), z); O.nor.push((x - x0) / hw, 0, (z - z0) / hw); O.uv.push(0.5, 0.5); O.col.push(0.02, 0.018, 0.014); }
    const quad = (a, b, c, d) => O.idx.push(i0 + a, i0 + c, i0 + b, i0 + a, i0 + d, i0 + c);
    for (let i = 0; i < n; i++) for (let q = 0; q < 3; q++) quad(i * 4 + q, i * 4 + q + 4, i * 4 + q + 5, i * 4 + q + 1);
    quad(0, 1, 2, 3); quad(n * 4 + 3, n * 4 + 2, n * 4 + 1, n * 4);
  }

  /** a generator, for the loading screen: src/boot/turns.js */
  *build(mats, group) {
    for (const [lay, args] of this.jobs) yield* lay.apply(this, args);
    this.jobs = [];
    for (const [v, o] of this.out.entries()) {
      if (!o.idx.length) continue;
      yield;
      const g = new THREE.BufferGeometry(); for (const [k, a, s] of [['position', o.pos, 3], ['normal', o.nor, 3], ['uv', o.uv, 2], ['color', o.col, 3]]) g.setAttribute(k, new THREE.Float32BufferAttribute(a, s)); g.setIndex(o.idx);
      const m = new THREE.Mesh(g, mats['sandbag' + v]); m.castShadow = m.receiveShadow = true; m.name = 'sandbags'; group.add(m);
    }
    this.out = null;
  }
}
