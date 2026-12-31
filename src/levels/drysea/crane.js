// The quay crane: a portal slewing crane with a double-link level-luffing jib, after VEB Kranbau Eberswalde's 5 t dockside
// crane of the 1960s (one stands in Magdeburg's Handelshafen). Sizes scaled from photos: 8 m rail gauge, 9 m to the slew ring,
// 28 m to the top pulleys. As the jib luffs, tie and beak keep the hook level, which is what gives the type its outline.
import * as THREE from 'three';
import { cylGeo } from '../../world/kit.js';
import { projUV } from '../../world/buildingKit.js';
import { SITES, QUAY } from './layout.js';
import { strut, run, lattice, handrail, ladder, Marks } from './steelwork.js';

const GREEN = [0.19, 0.31, 0.21], DARK = [0.10, 0.15, 0.11], OCHRE = [0.56, 0.36, 0.09], RED = [0.46, 0.10, 0.07], BLACK = [0.05, 0.05, 0.05], ROOF = [0.30, 0.30, 0.27];
const Z = [Math.PI / 2, 0, 0], X = [0, 0, Math.PI / 2], open = { caps: false };

export function* crane(k) {
  const { x, z } = SITES.crane, y = QUAY.y, M = new Marks(71);
  const box = (x0, x1, y0, y1, z0, z1, key, tint) => k.put(projUV(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), 3), key, [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], null, tint);
  const cyl = (r, h, pos, rot, key, tint, seg = 16, r2 = r) => k.put(cylGeo(r, r2, h, seg, 3), key, pos, rot, tint);
  for (const s of [-1, 1]) { const w = (a, b, c, d) => k.slab(QUAY.x0, 24, y + a, y + b, z + s * 4 + c, z + s * 4 + d, 'steelR', 0.3, { solid: null }); w(0, 0.03, -0.09, 0.09); w(0.03, 0.11, -0.035, 0.035); }
  k.xf = new THREE.Matrix4().makeTranslation(x, y, z); yield; portal(k, M, box, cyl, x, y, z); yield;
  // slewed out over the empty basin, hook still down. Local x = out along the jib, y = up from the slew ring, z = across
  const yaw = 0.35, c = Math.cos(yaw), s = Math.sin(yaw);
  k.xf = new THREE.Matrix4().makeBasis(new THREE.Vector3(-s, 0, -c), new THREE.Vector3(0, 1, 0), new THREE.Vector3(c, 0, -s)).setPosition(x, y + 9.45, z);
  upper(k, M, box, cyl); k.xf = null; yield; M.build(k);
}

function portal(k, M, box, cyl, wx, wy, wz) {
  const ph = k.ctx.physics, B = 4.2, G = 4;
  for (const sz of [-1, 1]) {
    for (const sx of [-1, 1]) {
      const X0 = sx * B, Z0 = sz * G;
      // two-wheel bogie: side plates, flanged wheels between them, axle caps, guard to the rail, buffer, the pin that carries the leg
      for (const e of [-1, 1]) { box(X0 - 1.15, X0 + 1.15, 0.36, 0.92, Z0 + e * 0.25 - 0.025, Z0 + e * 0.25 + 0.025, 'steelR', BLACK); for (const w of [-0.68, 0.68]) cyl(0.12, 0.08, [X0 + w, 0.44, Z0 + e * 0.31], Z, 'steelR', 0.4, 10); }
      for (const w of [-0.68, 0.68]) { cyl(0.33, 0.15, [X0 + w, 0.44, Z0], Z, 'steelR', 0.5, 20); cyl(0.39, 0.03, [X0 + w, 0.44, Z0 + 0.085], Z, 'steelR', 0.5, 20); }
      box(X0 - 1.1, X0 + 1.1, 0.86, 1.0, Z0 - 0.34, Z0 + 0.34, 'steelR', BLACK); for (const e of [-1, 1]) box(X0 + e * 1.18 - 0.03, X0 + e * 1.18 + 0.03, 0.16, 0.96, Z0 - 0.3, Z0 + 0.3, 'steelP', OCHRE);
      cyl(0.13, 0.26, [X0 + sx * 1.32, 0.66, Z0], X, 'steelR', 0.3, 10); cyl(0.19, 0.05, [X0 + sx * 1.46, 0.66, Z0], X, 'rubberK', 1, 12);
      box(X0 - 0.3, X0 + 0.3, 1.0, 1.3, Z0 - 0.2, Z0 + 0.2, 'steelR', BLACK); cyl(0.13, 0.66, [X0, 1.14, Z0], Z, 'steelR', 0.45, 12);
      if (sx === sz) { box(X0 - sx * 0.95 - 0.28, X0 - sx * 0.95 + 0.28, 1.0, 1.34, Z0 - 0.2, Z0 + 0.2, 'steelP', GREEN); cyl(0.17, 0.5, [X0 - sx * 0.45, 1.19, Z0 + sz * 0.44], X, 'steelP', GREEN, 14); } // travel motor
      M.flat(k, '///', 0.6, 0.76, [X0 + sx * 1.215, 0.56, Z0], [0, 0, -sx]); M.flat(k, '///', 0.6, 0.76, [X0 - sx * 1.215, 0.56, Z0], [0, 0, sx]);
      // the leg: a riveted box that widens to its knee, then leans in to the ring. Flange plates stand proud on two faces
      const P = [[X0, 1.3, Z0], [X0 * 0.985, 4.7, Z0 * 0.985], [sx * 2.35, 8.3, sz * 2.2]], W = [0.62, 0.92, 0.78], up = [0, 0, 1];
      for (let i = 0; i < 2; i++) {
        strut(k, P[i], P[i + 1], W[i] - 0.1, W[i] - 0.06, 'steelP', GREEN, { w1: W[i + 1] - 0.1, d1: W[i + 1] - 0.06, up });
        const d = new THREE.Vector3(...P[i + 1]).sub(new THREE.Vector3(...P[i])).normalize(), f = new THREE.Vector3(0, 0, 1).addScaledVector(d, -d.z).normalize();
        for (const e of [-1, 1]) { const o = (p, w) => p.map((v, j) => v + f.getComponent(j) * e * w / 2); strut(k, o(P[i], W[i]), o(P[i + 1], W[i + 1]), W[i] + 0.06, 0.05, 'steelP', GREEN, { w1: W[i + 1] + 0.06, up: f.toArray() }); }
        for (let j = 1, n = i ? 5 : 4; j < n; j++) { const t = j / n, w = W[i] + (W[i + 1] - W[i]) * t, p = P[i].map((v, q) => v + (P[i + 1][q] - v) * t), a = p.map((v, q) => v - d.getComponent(q) * 0.02), b = p.map((v, q) => v + d.getComponent(q) * 0.02); strut(k, a, b, w - 0.02, w - 0.04, 'steelP', GREEN, { up }); } // stiffeners
      }
      box(P[1][0] - 0.52, P[1][0] + 0.52, 4.66, 4.74, P[1][2] - 0.52, P[1][2] + 0.52, 'steelP', DARK);
      box(X0 - 0.46, X0 + 0.46, 1.28, 1.36, Z0 - 0.46, Z0 + 0.46, 'steelP', DARK); for (const bx of [-0.38, 0.38]) for (const bz of [-0.38, 0, 0.38]) cyl(0.035, 0.09, [X0 + bx, 1.4, Z0 + bz], null, 'steelR', 0.4, 6);
      for (const e of [-1, 1]) M.add(k, '///', 0.62, 0.95, (s, t) => [X0 + e * (s - 0.5) * (0.66 + t * 0.09), 1.42 + t * 0.95, Z0 + e * (0.35 + t * 0.045)]);
      ph.addBox(wx + X0, wy + 0.5, wz + Z0, 1.48, 0.5, 0.36, 0, 'metal'); ph.addBox(wx + X0, wy + 2.9, wz + Z0, 0.42, 1.9, 0.46, 0, 'metal');
    }
    // sill beam between the feet (you walk under it), the V above, the tie at the knee
    const S = sz * G; box(-B + 0.3, B - 0.3, 2.42, 2.9, S - 0.13, S + 0.13, 'steelP', GREEN); for (const h of [2.42, 2.9]) box(-B + 0.3, B - 0.3, h - 0.03, h + 0.03, S - 0.24, S + 0.24, 'steelP', GREEN);
    for (let i = -3; i <= 3; i++) box(i * 1.05 - 0.02, i * 1.05 + 0.02, 2.44, 2.88, S - 0.21, S + 0.21, 'steelP', GREEN); ph.addBox(wx, wy + 2.67, wz + S, B - 0.4, 0.26, 0.24, 0, 'metal', { walkable: false });
    for (const sx of [-1, 1]) { strut(k, [sx * 0.2, 2.9, S], [sx * 3.35, 6.1, sz * 3.35], 0.26, 0.2, 'steelP', GREEN); strut(k, [sx * 0.75, 2.92, S - sz * 0.14], [sx * 0.75, 3.5, S - sz * 0.14], 0.5, 0.03, 'steelP', GREEN, { up: [0, 0, 1] }); }
    strut(k, [-3.3, 6.15, sz * 3.3], [3.3, 6.15, sz * 3.3], 0.2, 0.2, 'steelP', GREEN); box(-0.62, 0.62, 2.95, 3.35, S - 0.1, S + 0.1, 'steelP', GREEN);
    M.flat(k, 'KARASU No 7', 3.0, 0.34, [0, 2.66, S + sz * 0.222], [sz, 0, 0], { color: '#ddd5bd' });
  }
  // ring girder: four plated beams, the drum, the slew rack and its rollers
  for (const s of [-1, 1]) for (const ax of [0, 1]) {
    const q = (a0, a1, y0, y1, b0, b1) => ax ? box(b0, b1, y0, y1, a0, a1, 'steelP', GREEN) : box(a0, a1, y0, y1, b0, b1, 'steelP', GREEN);
    q(-2.9, 2.9, 7.95, 8.75, s * 2.6 - 0.05, s * 2.6 + 0.05); q(-2.95, 2.95, 7.92, 7.98, s * 2.6 - 0.2, s * 2.6 + 0.2); q(-2.95, 2.95, 8.72, 8.78, s * 2.6 - 0.2, s * 2.6 + 0.2); for (let i = -4; i <= 4; i++) q(i * 0.62 - 0.02, i * 0.62 + 0.02, 7.96, 8.74, s * 2.6 - 0.18, s * 2.6 + 0.18);
  }
  box(-2.6, 2.6, 8.5, 8.6, -2.6, 2.6, 'steelR', 0.3); for (const s of [-0.9, 0.9]) { box(-2.55, 2.55, 8.05, 8.5, s - 0.06, s + 0.06, 'steelR', 0.35); box(s - 0.06, s + 0.06, 8.05, 8.5, -2.55, 2.55, 'steelR', 0.35); }
  cyl(2.15, 0.42, [0, 8.98, 0], null, 'steelP', GREEN, 36); cyl(2.35, 0.1, [0, 9.0, 0], null, 'steelR', 0.35, 48); for (let i = 0; i < 48; i++) { const a = i / 48 * 6.2832; k.put(projUV(new THREE.BoxGeometry(0.1, 0.1, 0.13), 3), 'steelR', [Math.cos(a) * 2.38, 9.0, Math.sin(a) * 2.38], [0, -a, 0], 0.4); }
  for (let i = 0; i < 20; i++) { const a = i / 20 * 6.2832; k.put(cylGeo(0.12, 0.12, 0.3, 8, 3), 'steelR', [Math.cos(a) * 2.0, 9.3, Math.sin(a) * 2.0], [0, -a, Math.PI / 2], 0.45); }
  // gallery round the ring
  const E = 3.75; for (const s of [-1, 1]) { const i = Math.min(s * 2.7, s * E), o = Math.max(s * 2.7, s * E); box(-E, E, 8.74, 8.79, i, o, 'gratingK', 0.55); box(i, o, 8.74, 8.79, -2.7, 2.7, 'gratingK', 0.55); box(-E, E, 8.62, 8.8, s * E - 0.03, s * E + 0.03, 'steelP', GREEN); box(s * E - 0.03, s * E + 0.03, 8.62, 8.8, -E, E, 'steelP', GREEN); for (const a of [-2.2, 0, 2.2]) { strut(k, [a, 8.05, s * 2.7], [a, 8.7, s * E], 0.09, 0.09, 'steelP', GREEN, open); strut(k, [s * 2.7, 8.05, a], [s * E, 8.7, a], 0.09, 0.09, 'steelP', GREEN, open); } }
  handrail(k, [[2.5, 8.8, E], [-E, 8.8, E], [-E, 8.8, -E], [E, 8.8, -E], [E, 8.8, E], [3.2, 8.8, E]], 'steelP', RED);
  ladder(k, [2.85, 2.9, 3.98], [2.85, 9.8, 3.98], [0, 0, 1], 'steelP', RED, { cage: 2.3 }); ladder(k, [3.55, 0.5, 4.32], [3.55, 2.95, 4.32], [0, 0, 1], 'steelP', RED);
  for (const s of [-1, 1]) { box(-1.1, 1.1, 8.08, 8.64, s * 2.8 - 0.02, s * 2.8 + 0.02, 'steelC', [0.62, 0.6, 0.52]); M.flat(k, 'SWL 5 t   8 - 22 m', 2.1, 0.4, [0, 8.36, s * 2.83], [s, 0, 0], { color: '#1d2320', wear: 0.35 }); }
  // shore power: cable reel on the landward leg, its tail down to the quay; switch box and conduit; dead floodlights
  { const X0 = -B - 0.95, Y = 3.5, Z0 = 3.9; box(-B - 0.75, -B - 0.3, Y - 0.15, Y + 0.15, Z0 - 0.15, Z0 + 0.15, 'steelP', GREEN); for (const e of [-0.2, 0.2]) { k.put(new THREE.TorusGeometry(0.95, 0.045, 6, 28), 'steelP', [X0 + e, Y, Z0], [0, Math.PI / 2, 0], RED); for (let i = 0; i < 6; i++) { const a = i * 1.0472; strut(k, [X0 + e, Y, Z0], [X0 + e, Y + Math.cos(a) * 0.94, Z0 + Math.sin(a) * 0.94], 0.05, 0.05, 'steelP', RED, open); } }
    cyl(0.56, 0.36, [X0, Y, Z0], X, 'rubberK', 1, 24); cyl(0.14, 0.8, [X0 + 0.15, Y, Z0], X, 'steelR', 0.4, 12); k.wire([[X0, Y, Z0 + 0.56], [X0, 1.6, Z0 + 0.6], [X0, 0.12, Z0 + 0.66], [X0 - 0.7, 0.05, Z0 + 0.9], [X0 - 3.2, 0.05, Z0 + 0.6], [X0 - 5.4, 0.05, Z0 + 1.5]], 0.035);
    box(-3.42, -2.82, 2.95, 3.85, G - 0.18, G + 0.18, 'steelC', [0.42, 0.44, 0.4]); box(-3.38, -2.86, 3.0, 3.8, G + 0.18, G + 0.2, 'steelC', [0.42, 0.44, 0.4]); k.wire([[-3.12, 3.85, G], [-3.2, 5, 3.6], [-3.1, 6.2, 3.1], [-2.7, 8, 2.7]], 0.03); }
  for (const [lx, lz] of [[3.2, -3.6], [-3.2, -3.6], [-3.2, 3.6]]) flood(k, [lx, 8.5, lz], [0.3 * Math.sign(lx), -1, 0.35 * Math.sign(lz)]);
}

function flood(k, p, d) { const D = new THREE.Vector3(...d).normalize(), e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), D)), r = [e.x, e.y, e.z], q = p.map((v, i) => v + D.getComponent(i) * 0.14); k.put(cylGeo(0.09, 0.24, 0.3, 14, 3), 'steelR', p, r, 0.4); k.put(cylGeo(0.215, 0.215, 0.03, 14, 3), 'port', q, r, 1); }

function upper(k, M, box, cyl) {
  // bed plate and its two girders, a railed foredeck
  for (const s of [-1.25, 1.25]) { box(-6.3, 3.5, 0.0, 0.5, s - 0.05, s + 0.05, 'steelP', GREEN); for (const h of [0.02, 0.5]) box(-6.3, 3.5, h - 0.03, h + 0.03, s - 0.18, s + 0.18, 'steelP', GREEN); }
  for (let f = -6; f <= 3; f += 1.5) box(f - 0.05, f + 0.05, 0.08, 0.46, -1.9, 1.9, 'steelP', GREEN); box(-1.5, 3.4, 0.5, 0.56, -2.0, 2.0, 'gratingK', 0.5);
  handrail(k, [[-1.4, 0.56, -2], [3.4, 0.56, -2], [3.4, 0.56, -1.5]], 'steelP', RED); handrail(k, [[-1.4, 0.56, 2], [0.7, 0.56, 2]], 'steelP', RED);
  house(k, M, box, cyl); cab(k, M, box, cyl);
  // the tower that holds the tie and the counterweight, raked back over the house
  const H = [-2.7, 8.0], F = [1.3, 0.5], mid = t => [F[0] + (H[0] - F[0]) * t, F[1] + (H[1] - F[1]) * t];
  for (const s of [-1, 1]) {
    strut(k, [1.3, 0.5, s * 1.25], [H[0], H[1], s * 0.8], 0.3, 0.62, 'steelP', GREEN, { w1: 0.26, d1: 0.4 }); strut(k, [-4.6, 3.1, s * 1.2], [H[0], H[1], s * 0.8], 0.2, 0.3, 'steelP', GREEN); strut(k, [-1.55, 0.5, s * 1.25], [-1.35, 5.15, s * 1.0], 0.2, 0.2, 'steelP', GREEN, open); strut(k, [-1.45, 3.1, s * 1.1], [-3.55, 5.7, s * 0.98], 0.13, 0.13, 'steelP', GREEN, open);
    box(H[0] - 0.4, H[0] + 0.4, H[1] - 0.4, H[1] + 0.4, s * 0.8 - 0.05, s * 0.8 + 0.05, 'steelP', DARK);
  }
  for (let i = 1; i < 7; i++) { const [f, u] = mid(i / 7), w = 1.25 - 0.45 * i / 7; strut(k, [f, u, -w], [f, u, w], 0.13, 0.13, 'steelP', GREEN, open); if (i < 6) { const [f2, u2] = mid((i + 1) / 7); strut(k, [f, u, i % 2 ? -w : w], [f2, u2, i % 2 ? w : -w], 0.09, 0.09, 'steelP', GREEN, open); } }
  cyl(0.16, 2.1, [H[0], H[1], 0], Z, 'steelR', 0.5, 14); ladder(k, [1.95, 0.6, 0.4], [-2.0, 8.0, 0.4], [1, 0.5, 0], 'steelP', RED);
  box(-3.0, -1.5, 6.5, 6.55, -1.5, 1.5, 'gratingK', 0.5); handrail(k, [[-3.0, 6.55, -1.5], [-1.5, 6.55, -1.5], [-1.5, 6.55, 1.5], [-3.0, 6.55, 1.5]], 'steelP', RED);
  // main jib, beak and tie: the four-bar linkage
  const J0 = [2.7, 1.0, 0], J1 = [10.3, 15.9, 0], tail = [7.5, 18.4, 0], nose = [18.7, 10.9, 0], tri = (t, m, a, b, c) => t < m ? a + (b - a) * t / m : b + (c - b) * (t - m) / (1 - m);
  for (const s of [-1.15, 1.15]) { box(2.35, 3.05, 0.56, 1.3, s - 0.24, s - 0.16, 'steelP', DARK); box(2.35, 3.05, 0.56, 1.3, s + 0.16, s + 0.24, 'steelP', DARK); cyl(0.13, 0.6, [2.7, 1.0, s], Z, 'steelR', 0.5, 12); }
  const J = lattice(k, J0, J1, 13, t => [tri(t, 0.75, 2.3, 1.15, 1.0), tri(t, 0.3, 0.16, 1.55, 0.5)], 0.17, 0.085, 'steelP', GREEN);
  lattice(k, tail, nose, 11, t => [tri(t, 0.27, 0.7, 1.0, 0.55), tri(t, 0.27, 0.3, 1.9, 0.26)], 0.13, 0.07, 'steelP', GREEN);
  const T = lattice(k, [H[0], H[1], 0], tail, 12, t => [tri(t, 0.4, 1.1, 1.0, 0.7), tri(t, 0.4, 0.2, 1.05, 0.2)], 0.12, 0.065, 'steelP', GREEN);
  for (const s of [-1, 1]) box(J1[0] - 0.4, J1[0] + 0.5, J1[1] - 0.4, J1[1] + 0.34, s * 0.56 - 0.03, s * 0.56 + 0.03, 'steelP', DARK); cyl(0.12, 1.4, J1, Z, 'steelR', 0.5, 12);
  // inspection ways: hoops along the tie, a caged ladder up the jib, the crow's nest at the top pulleys
  for (let i = 1; i < 16; i++) { const t = i / 16, a = T(t, -1, 1), b = T(t, 1, 1), up = (p, h, z) => [p[0] - 0.42 * h, p[1] + 0.9 * h, p[2] + z]; run(k, [a, up(a, 0.6, -0.05), up(a, 1.0, 0.16), up(b, 1.0, -0.16), up(b, 0.6, 0.05), b], 0.045, 0.03, 'steelP', RED, open); }
  for (const s of [-1, 1]) for (const h of [0.6, 1.0]) { const e = t => { const p = T(t, s, 1); return [p[0] - 0.42 * h, p[1] + 0.9 * h, p[2] + s * (h < 1 ? 0.05 : -0.16)]; }; run(k, [1 / 16, 0.4, 15 / 16].map(e), 0.04, 0.03, 'steelP', RED, open); }
  { ladder(k, J(0.06, 0, -1), J(0.93, 0, -1), [1, -0.5, 0], 'steelP', RED, { cage: 3 }); const m = J(0.42, 0, 1), a = m[0] - 0.1, b = m[0] - 1.2, u = m[1]; box(b, a, u - 0.05, u, -1.2, 1.2, 'gratingK', 0.5); handrail(k, [[a, u, -1.2], [b, u, -1.2], [b, u, 1.2], [a, u, 1.2]], 'steelP', RED); }
  { const a = tail[0] + 0.55, b = tail[0] - 0.75, u = tail[1] + 0.47; box(b, a, u - 0.05, u, -0.65, 0.65, 'gratingK', 0.5); handrail(k, [[a, u, -0.65], [b, u, -0.65], [b, u, 0.65], [a, u, 0.65], [a, u, -0.65]], 'steelP', RED, { every: 0.7 }); }
  const sheave = (p, r) => { for (const s of [-0.2, 0.2]) { cyl(r - 0.05, 0.06, [p[0], p[1], s], Z, 'steelR', 0.45, 20); for (const e of [-0.04, 0.04]) cyl(r, 0.02, [p[0], p[1], s + e], Z, 'steelR', 0.45, 20); } cyl(0.07, 0.8, p, Z, 'steelR', 0.3, 8); };
  const tp = [tail[0] - 0.1, tail[1] + 0.12, 0], np = [nose[0] + 0.12, nose[1] - 0.12, 0], hp = [H[0] + 0.35, H[1] + 0.75, 0]; sheave(tp, 0.42); sheave(np, 0.42); sheave(hp, 0.36); for (const s of [-0.34, 0.34]) { strut(k, [H[0], H[1], s], [hp[0], hp[1], s], 0.1, 0.1, 'steelP', GREEN); box(nose[0] - 0.5, nose[0] + 0.45, nose[1] - 0.4, nose[1] + 0.25, s - 0.02, s + 0.02, 'steelP', DARK); }
  // counterweight on its rocker, pulled up by the rods as the jib goes out; the luffing rack from the house
  for (const s of [-1, 1]) { const j = J(0.36, s, 1); strut(k, [-1.2, 8.75, s], [-7.6, 6.2, s], 0.12, 0.35, 'steelP', GREEN, { d1: 0.6 }); strut(k, [-1.2, 8.75, s], [j[0], j[1], s * 0.95], 0.1, 0.1, 'steelP', GREEN); strut(k, [H[0], H[1], s * 0.95], [-5.0, 7.1, s], 0.1, 0.2, 'steelP', GREEN); cyl(0.12, 0.3, [-1.2, 8.75, s], Z, 'steelR', 0.5, 10); }
  strut(k, [-4.4, 7.45, -1], [-4.4, 7.45, 1], 0.12, 0.12, 'steelP', GREEN); for (let i = 0; i < 5; i++) box(-8.6 + i * 0.42, -8.22 + i * 0.42, 5.35, 6.55 - (i % 2) * 0.03, -1.28, 1.28, 'steelP', i % 4 ? DARK : [0.13, 0.19, 0.14]); box(-8.66, -6.5, 5.28, 5.36, -1.32, 1.32, 'steelP', DARK);
  M.flat(k, '///', 2.4, 0.9, [-8.612, 5.95, 0], [0, 0, 1]);
  { const e = J(0.24, 0, 1), at = t => [-1.3 + (e[0] + 1.3) * t, 3.5 + (e[1] - 3.5) * t]; strut(k, [-1.3, 3.5, 0], e, 0.22, 0.16, 'steelR', 0.4); box(-1.9, -0.9, 3.1, 3.85, -0.32, 0.32, 'steelP', GREEN); for (let i = 1; i < 16; i++) { const [f, u] = at(i / 16); box(f - 0.03, f + 0.03, u + 0.06, u + 0.15, -0.09, 0.09, 'steelR', 0.35); } }
  // two hoist ropes: winch, tower head, top pulleys, beak, hook block hanging a little off plumb
  const by = -8.6; for (const s of [-0.2, 0.2]) {
    k.wire([[-3.4, 3.0, s], [hp[0] - 0.36, hp[1], s]], 0.024); k.wire([[hp[0] - 0.2, hp[1] + 0.32, s], [2.6, 13.5, s], [tp[0] - 0.2, tp[1] + 0.4, s]], 0.024); k.wire([[tp[0] + 0.2, tp[1] + 0.4, s], [np[0], np[1] + 0.44, s]], 0.024); k.wire([[np[0] + 0.42, np[1], s], [np[0] + 0.45, 1, s * 0.9], [np[0] + 0.5, by + 0.3, s * 0.7]], 0.024);
  }
  { const X0 = np[0] + 0.5; for (const s of [-0.14, 0.14]) cyl(0.3, 0.05, [X0, by, s], Z, 'steelR', 0.4, 18); for (const s of [-0.22, 0.22]) box(X0 - 0.27, X0 + 0.27, by - 0.42, by + 0.36, s - 0.02, s + 0.02, 'steelP', OCHRE); cyl(0.2, 0.34, [X0, by - 0.55, 0], null, 'steelR', 0.3, 14, 0.15); cyl(0.06, 0.3, [X0, by - 0.82, 0], null, 'steelR', 0.35, 10); k.put(new THREE.TorusGeometry(0.24, 0.075, 8, 18, 4.5), 'steelR', [X0, by - 1.16, 0], [0, 0, 2.6], 0.35); }
  for (const [p, d] of [[J(0.55, 1, -1), [0.5, -1, 0.2]], [J(0.55, -1, -1), [0.5, -1, -0.2]], [[3.3, 0.35, -1.7], [0.8, -1, 0]]]) flood(k, p, d);
}

function house(k, M, box, cyl) { // machinery house: framed sheet, chamfered at the back so it can swing past a ship's side
  const f0 = -6.3, f1 = -1.55, W = 1.8, u0 = 0.56, u1 = 3.1, ch = 0.55, plan = [[f1, -W], [f1, W], [f0 + ch, W], [f0, W - ch], [f0, -W + ch], [f0 + ch, -W]];
  const prism = (pts, a, b, key, tint) => { const s = new THREE.Shape(pts.map(([f, r]) => new THREE.Vector2(f, -r))), g = new THREE.ExtrudeGeometry(s, { depth: b - a, bevelEnabled: false }); g.rotateX(-Math.PI / 2); k.put(projUV(g, 3), key, [0, a, 0], null, tint); };
  const grow = d => plan.map(([f, r]) => [f + (f > -3 ? d : -d), r + Math.sign(r) * d]);
  prism(plan, u0, u1, 'steelP', OCHRE); prism(grow(0.06), u0 - 0.1, u0 + 0.08, 'steelP', DARK); prism(grow(0.13), u1, u1 + 0.07, 'steelP', ROOF); prism(grow(-0.25), u1 + 0.07, u1 + 0.13, 'steelP', ROOF);
  for (let i = 0; i < plan.length; i++) { const a = plan[i], b = plan[(i + 1) % 6], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.95)); for (let j = 0; j < n; j++) { const f = a[0] + (b[0] - a[0]) * j / n, r = a[1] + (b[1] - a[1]) * j / n; strut(k, [f, u0, r], [f, u1, r], 0.07, 0.07, 'steelP', OCHRE, open); } strut(k, [a[0], 1.3, a[1]], [b[0], 1.3, b[1]], 0.05, 0.05, 'steelP', OCHRE, open); }
  // steel windows: frame, dark room behind, glazing bars, a few panes gone. dx, dz = the wall's direction as read from outside
  const win = (f, r, dx, dz, w, h, u) => {
    const nx = -dz, nz = dx, q = (a, b, o) => [f + dx * a + nx * o, u + b, r + dz * a + nz * o], ry = Math.atan2(-dz, dx), R = k.vrng, N = 4, V = 3;
    k.put(new THREE.BoxGeometry(w, h, 0.04), 'rubberK', q(0, 0, 0.015), [0, ry, 0], 1); for (let i = 0; i < N; i++) for (let j = 0; j < V; j++) if (R.chance(0.72)) k.put(new THREE.PlaneGeometry(w / N, h / V), 'port', q((i + 0.5) / N * w - w / 2, (j + 0.5) / V * h - h / 2, 0.045), [R.float(-0.02, 0.02), ry + R.float(-0.02, 0.02), 0], 1);
    for (let i = 0; i <= N; i++) { const t = i % N ? 0.03 : 0.08; strut(k, q(i / N * w - w / 2, -h / 2, 0.05), q(i / N * w - w / 2, h / 2, 0.05), t, t, 'steelP', DARK, open); } for (let j = 0; j <= V; j++) { const t = j % V ? 0.03 : 0.08; strut(k, q(-w / 2, j / V * h - h / 2, 0.05), q(w / 2, j / V * h - h / 2, 0.05), t, t, 'steelP', DARK, open); }
    strut(k, q(-w / 2 - 0.08, h / 2 + 0.07, 0.09), q(w / 2 + 0.08, h / 2 + 0.07, 0.09), 0.18, 0.03, 'steelP', OCHRE);
  };
  win(-4.3, W, 1, 0, 1.35, 0.85, 2.15); win(-4.3, -W, -1, 0, 1.35, 0.85, 2.15); win(f0, 0, 0, 1, 1.5, 0.85, 2.15);
  for (const s of [-1, 1]) M.flat(k, '7', 0.62, 0.95, [-2.95, 2.3, s * (W + 0.045)], [s, 0, 0], { color: '#191713', wear: 0.35 }); M.flat(k, 'KARASU HARBOUR', 2.2, 0.24, [f0 - 0.045, 0.98, 0], [0, 0, 1], { color: '#191713', wear: 0.4 });
  // door and louvres to the foredeck, roof fittings
  box(f1, f1 + 0.04, 0.6, 2.55, -1.55, -0.8, 'steelP', DARK); box(f1 + 0.02, f1 + 0.07, 0.66, 2.48, -1.5, -0.86, 'steelP', OCHRE); cyl(0.02, 0.2, [f1 + 0.1, 1.55, -0.95], null, 'steelR', 0.5, 6);
  for (const s of [-1, 1]) { box(-5.5, -5.15, 0.75, 1.2, s * W - 0.02, s * W + 0.02, 'rubberK', 1); for (let i = 0; i < 5; i++) strut(k, [-5.5, 0.8 + i * 0.09, s * (W + 0.04)], [-5.15, 0.8 + i * 0.09, s * (W + 0.04)], 0.02, 0.08, 'steelP', OCHRE, open); }
  for (const r of [0.9, -0.9]) { cyl(0.16, 0.34, [-5.4, u1 + 0.25, r], null, 'steelR', 0.4, 12); cyl(0.3, 0.1, [-5.4, u1 + 0.44, r], null, 'steelR', 0.4, 14, 0.34); } box(-3.9, -2.9, u1 + 0.1, u1 + 0.3, -0.5, 0.5, 'steelP', ROOF);
  const rf = u1 + 0.07; handrail(k, [[f1, rf, -W], [f0 + ch, rf, -W], [f0, rf, -W + ch], [f0, rf, W - ch], [f0 + ch, rf, W], [f1, rf, W]], 'steelP', RED); ladder(k, [f1 + 0.12, 0.56, 1.45], [f1 + 0.12, 4.0, 1.45], [1, 0, 0], 'steelP', RED);
}

function cab(k, M, box, cyl) { // the driver's cab hangs off the starboard side of the jib foot, glass down to his boots
  const f0 = 0.9, f1 = 2.7, r0 = 1.75, r1 = 3.2, a = 0.2, b = 2.35, top = f1 + 0.3, C = (p, q, w = 0.07) => strut(k, p, q, w, w, 'steelP', OCHRE);
  box(f0, f1, a - 0.08, a, r0, r1, 'steelR', 0.35); for (const r of [r0 + 0.2, r1 - 0.3]) strut(k, [f0 + 0.1, a - 0.14, r], [f1, a - 0.14, r], 0.12, 0.1, 'steelP', GREEN); for (const f of [f0 + 0.3, f1 - 0.4]) strut(k, [f, 0.3, 1.2], [f, a - 0.05, r1], 0.12, 0.16, 'steelP', GREEN);
  box(f0 - 0.08, top + 0.12, b, b + 0.07, r0 - 0.08, r1 + 0.1, 'steelP', ROOF); box(f0, f0 + 0.04, a, b, r0, r1, 'steelP', OCHRE); box(f0, f1 - 0.55, a, 1.05, r1 - 0.04, r1, 'steelP', OCHRE); box(f0, f1, a, 1.05, r0, r0 + 0.04, 'steelP', OCHRE);
  const fr = u => f1 + (top - f1) * (u - a) / (b - a), rm = (r0 + r1) / 2; // the front leans out so he can see straight down
  for (const r of [r0, rm, r1]) C([f1, a, r], [top, b, r], r === rm ? 0.04 : 0.09); for (const u of [a, 0.95, b - 0.04]) C([fr(u), u, r0], [fr(u), u, r1], 0.06);
  for (const r of [r0, r1]) { C([f0, a, r], [f0, b, r], 0.09); C([f0, 1.05, r], [fr(1.05), 1.05, r], 0.06); C([f0 + 0.85, a, r], [f0 + 0.85, b, r], 0.05); C([f0, b - 0.03, r], [top, b - 0.03, r], 0.08); }
  const pane = (...p) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p.flat(), 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2)); g.setIndex([0, 1, 2, 0, 2, 3]); g.computeVertexNormals(); k.put(g, 'pane', [0, 0, 0], null, 1); };
  pane([fr(0.95), 0.95, r0], [fr(0.95), 0.95, rm], [top, b, rm], [top, b, r0]); pane([f1, a, rm], [f1, a, r1], [fr(0.95), 0.95, r1], [fr(0.95), 0.95, rm]); pane([f0 + 0.85, 1.05, r1], [fr(1.05), 1.05, r1], [top, b, r1], [f0 + 0.85, b, r1]);
  box(1.35, 1.8, 0.62, 0.72, 2.25, 2.75, 'rubberK', 1); box(1.32, 1.4, 0.7, 1.35, 2.25, 2.75, 'rubberK', 1); cyl(0.05, 0.4, [1.57, 0.42, 2.5], null, 'steelR', 0.4, 8); for (const r of [2.05, 2.8]) { box(1.6, 2.0, a, 0.85, r, r + 0.22, 'steelC', [0.3, 0.34, 0.32]); strut(k, [1.85, 0.85, r + 0.11], [1.95, 1.12, r + 0.11], 0.025, 0.025, 'steelR', 0.3); }
  strut(k, [top - 0.02, b - 0.1, 2.9], [fr(1.4) + 0.05, 1.4, 2.72], 0.02, 0.02, 'rubberK', 1); flood(k, [top + 0.05, b + 0.2, r1 - 0.25], [0.8, -1, 0]); M.flat(k, '7', 0.3, 0.42, [f0 + 0.42, 0.66, r1 + 0.012], [1, 0, 0], { color: '#191713', wear: 0.35 });
}
