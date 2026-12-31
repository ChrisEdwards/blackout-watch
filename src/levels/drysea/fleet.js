// The stranded fleet: trawlers where the water left them, the channel's buoys, what fell out of the freighter when she
// broke, old moorings, and more hulls out toward the horizon.
import * as THREE from 'three';
import { cylGeo, makeGlow } from '../../world/kit.js';
import { projUV } from '../../world/buildingKit.js';
import { polyAt, polyLength } from '../../world/layout.js';
import { BUOYS } from './layout.js';
import { v3 } from './site.js';
import { strut, run, handrail, Marks } from './steelwork.js';
import { horizon } from './hulks.js';

const BLUE = [0.15, 0.30, 0.37], GREEN = [0.17, 0.30, 0.22], RUST = [0.40, 0.16, 0.09], CREAM = [0.66, 0.61, 0.48], TEAL = [0.15, 0.34, 0.33], OCHRE = [0.60, 0.42, 0.16];

// [x, z, yaw, roll, pitch, length, colour, wheelhouse aft?, sink]
export const TRAWLERS = [
  [-72, 64, 0.5, 0.20, 0.03, 15, BLUE, 1, 0.5], [-58, 50, 2.3, -0.14, -0.04, 13, OCHRE, 1, 0.6], [-88, 48, -0.4, 0.26, 0.05, 16, GREEN, 1, 0.7], [-80, 78, 1.5, -0.2, 0, 12, TEAL, 0, 0.5], [-48, 70, -0.9, 0.12, 0.06, 14, RUST, 1, 0.8],
  [-6, 44, 1.1, -0.24, 0.05, 15, TEAL, 1, 0.8], [30, 30, 2.6, 0.3, -0.05, 14, BLUE, 1, 1.0], [-22, 6, 0.2, 0.16, 0, 13, CREAM, 0, 0.7], [72, 56, -0.7, -0.34, 0.1, 15, OCHRE, 1, 1.9], [62, 135.6, 0.24, 0, 0, 12, GREEN, 1, -0.75],
  [-104, 4, 0.9, 0.18, 0.02, 14, BLUE, 1, 0.7],
];

/** the shape of a trawler L metres long. u runs -h (transom) .. h (stem), t is 0 at the keel and 1 at the rail.
 *  Everything fitted inside a boat asks `inner(u, y)` how wide she is there, so nothing can come out through the planking. */
export function boatLines(L) {
  const h = L / 2, B = L * 0.155, D = 2.5, dk = D * 0.66, { clamp } = THREE.MathUtils;
  // carvel hull: fine bow, full stern, sheer that climbs forward
  const half = (u, t) => { const a = clamp((u + h) / L, 0, 1), plan = Math.pow(Math.max(0, 1 - Math.pow(Math.max(0, (a - 0.42) / 0.58), 2.2)), 0.8) * (0.74 + 0.26 * Math.min(1, a / 0.2)); return B * plan * Math.pow(clamp(t * 1.35 + 0.003, 0, 1), 0.55); };
  const sheer = u => D + 1.15 * Math.pow(Math.max(0, u / h), 2) + 0.35 * Math.pow(Math.max(0, -u / h), 2), rake = (u, t) => u + (u > 0 ? (t - 0.5) * 1.1 * Math.pow(u / h, 3) : 0);
  const deck = u => dk + 0.55 * (sheer(u) - D), inner = (u, y, skin = 0.07) => Math.max(0, half(u, y / sheer(u)) - skin);
  return { h, B, D, dk, half, sheer, rake, deck, inner };
}
export const boatFrame = (k, [x, z, yaw, roll, pitch, , , , sink], y0 = null) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(roll, yaw, pitch, 'YXZ')).setPosition(x, (y0 ?? k.h(x, z)) - sink, z);

// The physics world has yaw-only boxes. Fit short sections to the transformed hull,
// splitting port and starboard so that a buried rail doesn't lower the exposed one.
function hullCollision(k, H, yaw, wheelhouse) {
  const { h, half, rake, sheer, dk } = H, physics = k.ctx.physics;
  const world = (u, y, z) => v3(u, y, z).applyMatrix4(k.xf);
  const count = 24, c = Math.cos(yaw), s = Math.sin(yaw);
  const origin = world(0, 0, 0);
  // Project the keel, widest point and rail back onto the horizontal axes used by addBox.
  const station = (u, t, side) => {
    const p = world(rake(u, t), sheer(u) * t, side * half(u, t)).sub(origin);
    return v3(p.x * c - p.z * s, p.y, p.x * s + p.z * c);
  };
  for (let i = 0; i < count; i++) {
    const a = h * (2 * i / count - 1), b = a + 2 * h / count, u = (a + b) / 2;
    const left = station(a, 0.75, 0).x, right = station(b, 0.75, 0).x;
    const keel = station(u, 0, 0), centre = station(u, 1, 0);
    for (const side of [-1, 1]) {
      const rail = station(u, 1, side), bilge = station(u, 0.74, side);
      const outer = side * Math.max(side * rail.z, side * bilge.z, side * keel.z);
      const inner = Math.min(side * keel.z, side * centre.z) * side;
      const top = Math.max(rail.y, (rail.y + centre.y) / 2) + 0.04;
      const x = (left + right) / 2, z = (outer + inner) / 2;
      physics.addBox(origin.x + x * c + z * s, origin.y + (keel.y + top) / 2, origin.z - x * s + z * c,
        (right - left) / 2 + 0.04, (top - keel.y) / 2, Math.abs(outer - inner) / 2 + 0.04, yaw, 'wood');
    }
  }
  // The narrow stem leans forward and to the side with the hull.
  for (let i = 0; i < 4; i++) {
    const t = (i + 0.5) / 4, p = world(rake(h, t), sheer(h) * t, 0);
    physics.addBox(p.x, p.y, p.z, 0.16, sheer(h) / 8, 0.16, yaw, 'wood');
  }
  const cabin = world(wheelhouse, dk + 1.1, 0);
  physics.addBox(cabin.x, cabin.y, cabin.z, 1.2, 1.1, 0.95, yaw, 'wood');
}

export function trawler(k, spec, y0 = null, marks = null, no = 0) {
  const [x, z, yaw, , , L, col, aft] = spec, H = boatLines(L), { h, B, dk, half, sheer, rake, deck, inner } = H, R = k.rng, O = { solid: null }, open = { caps: false }; k.xf = boatFrame(k, spec, y0);
  const DARK = [0.13, 0.10, 0.075], RED = [0.27, 0.10, 0.065], mesh = (pos, uv, idx, key, tint, nor = null) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); if (nor) g.setAttribute('normal', nor); return k.put(g, key, [0, 0, 0], null, tint); };
  const nu = 52, nt = 10, boot = 4, V = k.vrng;
  for (const s of [-1, 1]) {
    const pos = [], uv = [], low = [], up = []; for (let j = 0; j <= nt; j++) for (let i = 0; i <= nu; i++) { const u = -h + L * i / nu, t = j / nt; pos.push(rake(u, t), t * sheer(u), s * half(u, t)); uv.push(t * 2, u / 5.2); }
    for (let j = 0; j < nt; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1, to = j < boot ? low : up; s > 0 ? to.push(a, b, c, b, d, c) : to.push(a, c, b, b, c, d); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex([...low, ...up]); g.computeVertexNormals(); const weep = Array.from({ length: nu + 1 }, (_, i) => i % 5 === 2 || V.chance(0.10) ? V.float(0.35, 1) : V.float(0, 0.12));
    for (const q of [mesh(pos, uv, low, 'wood', RED, g.attributes.normal), mesh(pos, uv, up, 'wood', col, g.attributes.normal)]) { // red lead below the waterline
      // weather, per vertex: rust weeping down from the chain plates and scuppers, bleached under the rail, black weed line, bare grey at the foot
      const c = q?.attributes.color; if (c) for (let n = 0; n < c.count; n++) { const i = n % (nu + 1), t = Math.floor(n / (nu + 1)) / nt, w = weep[i] * THREE.MathUtils.smoothstep(t, 0.25, 0.8) * (t > 0.87 ? 0.4 : 1), foul = Math.exp(-Math.pow((t - 0.40) / 0.09, 2)) * 0.5, bare = 0.45 * (1 - THREE.MathUtils.smoothstep(t, 0, 0.3)), pale = 0.16 * THREE.MathUtils.smoothstep(t, 0.55, 1), P = [c.getX(n), c.getY(n), c.getZ(n)], to = (T, f) => P.forEach((v, j) => P[j] = v + (T[j] - v) * f); to([0.42, 0.39, 0.33], pale); to([0.30, 0.27, 0.22], bare); to([0.05, 0.05, 0.035], foul); to([0.24, 0.095, 0.035], w * 0.72); c.setXYZ(n, ...P); }
    }
    const line = (t, o = 0, n = 20) => Array.from({ length: n + 1 }, (_, i) => { const u = -h + L * i / n; return [rake(u, t), t * sheer(u), s * (half(u, t) + o)]; });
    run(k, line(1).map(p => [p[0], p[1] + 0.04, p[2]]), 0.18, 0.08, 'wood', CREAM, open); run(k, line(0.86, 0.03), 0.1, 0.12, 'wood', DARK, open);        // cap rail, rubbing strake
    for (let i = 1; i < 17; i++) { const u = -h + L * i / 17.6, a = deck(u), b = sheer(u); strut(k, [rake(u, a / b), a, s * (inner(u, a) - 0.03)], [rake(u, 1), b, s * (half(u, 1) - 0.08)], 0.09, 0.08, 'wood', 0.36, open); }      // bulwark timbers
  }
  { const pos = [], uv = [], idx = []; for (let j = 0; j <= nt; j++) for (const s of [-1, 1]) { const t = j / nt, w = half(-h, t); pos.push(-h, t * sheer(-h), s * w); uv.push(t * 2, s * w / 3.4); } for (let j = 0; j < nt; j++) { const a = j * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } mesh(pos, uv, idx, 'wood', col); }   // transom, cut to the same section
  strut(k, [-h - 0.03, sheer(-h) + 0.04, -half(-h, 1)], [-h - 0.03, sheer(-h) + 0.04, half(-h, 1)], 0.18, 0.08, 'wood', CREAM);
  // backbone: keel, stem, sternpost, rudder hung on it, and the screw
  strut(k, [-h - 0.05, 0.0, 0], [rake(h, 0) - 0.05, 0.0, 0], 0.22, 0.3, 'wood', DARK); run(k, [0, 0.3, 0.65, 1.06].map(t => [rake(h, t) + 0.02, t * sheer(h), 0]), 0.2, 0.24, 'wood', DARK); strut(k, [-h - 0.08, -0.1, 0], [-h - 0.08, 1.9, 0], 0.18, 0.16, 'wood', DARK);
  strut(k, [-h - 0.4, -0.05, 0], [-h - 0.34, 1.45, 0], 0.07, 0.62, 'wood', DARK, { d1: 0.4, up: [1, 0, 0] }); strut(k, [-h - 0.2, 1.3, 0], [-h - 0.1, 1.72, 0], 0.09, 0.09, 'steelR', 0.35); for (let i = 0; i < 3; i++) { const a = i * 2.094 + no; strut(k, [-h - 0.17, 0.5, 0], [-h - 0.17, 0.5 + Math.cos(a) * 0.4, Math.sin(a) * 0.4], 0.2, 0.03, 'steelR', 0.5, { up: [1, 0.4, 0] }); }
  // deck: thirteen planks laid fore and aft, each one trimmed to the inside of the hull at the height it lies
  for (let j = 0; j < 13; j++) {
    const z0 = B * (2 * j / 13 - 1) + 0.006, z1 = B * (2 * (j + 1) / 13 - 1) - 0.006, pos = [], uv = [], idx = [], n = 28;
    for (let i = 0; i <= n; i++) { const u = -h + 0.03 + (L - 0.35) * i / n, yy = deck(u), w = inner(u, yy); for (const q of [z0, z1]) { const c = THREE.MathUtils.clamp(q, -w, w); pos.push(rake(u, yy / sheer(u)), yy, c); uv.push((j % 8 + 0.06 + 0.88 * (c - z0) / (z1 - z0)) / 8, u / 3.4 + j * 0.37); } }
    for (let i = 0; i < n; i++) { const a = i * 2; if (Math.abs(pos[a * 3 + 2] - pos[a * 3 + 5]) + Math.abs(pos[a * 3 + 8] - pos[a * 3 + 11]) > 0.002) idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } mesh(pos, uv, idx, 'wood', 0.42 + R.float(-0.06, 0.06));
  }
  // wheelhouse, mast, gallows, net still on the drum
  const w = aft ? -h * 0.45 : h * 0.18;
  for (const [a, b, c, d] of [[w - 1.2, w + 1.2, -0.95, -0.87], [w - 1.2, w + 1.2, 0.87, 0.95], [w - 1.2, w - 1.12, -0.9, 0.9], [w + 1.12, w + 1.2, -0.9, 0.9]]) { k.slab(a, b, dk, dk + 1.15, c, d, 'wood', CREAM, O); k.slab(a, b, dk + 1.85, dk + 2.2, c, d, 'wood', CREAM, O); }
  for (const a of [-1.15, 0, 1.15]) for (const c of [-0.91, 0.91]) k.slab(w + a - 0.05, w + a + 0.05, dk + 1.1, dk + 1.9, c - 0.05, c + 0.05, 'wood', CREAM, O);
  for (const e of [-1, 1]) { k.slab(w + e * 1.2 - 0.05, w + e * 1.2 + 0.05, dk + 1.12, dk + 1.18, -0.97, 0.97, 'wood', DARK, O); k.slab(w - 1.24, w + 1.24, dk + 1.12, dk + 1.18, e * 0.92 - 0.06, e * 0.92 + 0.06, 'wood', DARK, O); k.slab(w + 1.15, w + 1.2, dk + 1.1, dk + 1.9, e * 0.3 - 0.03, e * 0.3 + 0.03, 'wood', CREAM, O); }
  k.slab(w - 1.4, w + 1.45, dk + 2.2, dk + 2.3, -1.1, 1.1, 'wood', col, O); k.pipe([w - 0.8, dk + 2.3, 0.5], [w - 0.8, dk + 3.2, 0.5], 0.1, 'steelR', 0.3); k.put(cylGeo(0.17, 0.17, 0.05, 10, 3), 'steelR', [w - 0.8, dk + 3.24, 0.5], [0, 0, 0.3], 0.3);
  k.put(new THREE.TorusGeometry(0.3, 0.025, 5, 16), 'wood', [w + 0.72, dk + 1.12, 0], [0, Math.PI / 2, 0], DARK); strut(k, [w + 0.86, dk, 0], [w + 0.86, dk + 1.1, 0], 0.3, 0.2, 'wood', 0.35); for (const e of [-1, 1]) { k.slab(w + 0.7, w + 1.0, dk + 2.3, dk + 2.55, e * 0.98 - 0.02, e * 0.98 + 0.02, 'wood', DARK, O); k.put(cylGeo(0.07, 0.09, 0.2, 8, 3), 'steelR', [w + 0.85, dk + 2.42, e * 1.07], null, 0.35); }
  const mx = aft ? h * 0.2 : -h * 0.2, bx = mx - (aft ? 3.8 : -3.8), rl = u => [rake(u, 1), sheer(u) + 0.05];
  k.pipe([mx, dk, 0], [mx - 0.2, dk + 6.2, 0], 0.1, 'wood', 0.42, 10); k.pipe([mx, dk + 1.1, 0], [bx, dk + 4.6, 0.5], 0.07, 'wood', 0.42, 8); k.wire([[mx - 0.2, dk + 6, 0], [bx, dk + 4.55, 0.5]], 0.014); strut(k, [mx - 0.17, dk + 5.1, -0.6], [mx - 0.17, dk + 5.1, 0.6], 0.07, 0.07, 'wood', 0.36); k.put(cylGeo(0.09, 0.09, 0.2, 8, 3), 'steelR', [mx - 0.1, dk + 5.5, 0.12], null, 0.35);
  for (const s of [-1, 1]) for (const d of [-0.7, 0.3]) { const q = rl(mx + d); k.wire([[mx - 0.2, dk + 6, 0], [q[0], q[1], s * (half(mx + d, 1) - 0.06)]], 0.014); } k.wire([[mx - 0.2, dk + 6, 0], [h * 0.6, dk + 3.6, 0], [rake(h, 1), sheer(h) + 0.1, 0]], 0.016);
  // ratlines up both shrouds, a block and fall on the boom, a rail round the bow, a net left hanging over the side
  for (const s of [-1, 1]) for (let i = 1; i < 13; i++) { const e = d => { const q = rl(mx + d), a = [q[0], q[1], s * (half(mx + d, 1) - 0.06)], f = i / 16; return [a[0] + (mx - 0.2 - a[0]) * f, a[1] + (dk + 6 - a[1]) * f, a[2] * (1 - f)]; }; strut(k, e(-0.7), e(0.3), 0.022, 0.022, 'wood', 0.3, open); }
  { const e = [bx, dk + 4.5, 0.5]; k.put(cylGeo(0.1, 0.1, 0.09, 10, 3), 'steelR', [e[0], e[1] - 0.2, e[2]], [Math.PI / 2, 0, 0], 0.35); for (const d of [-0.06, 0.06]) k.wire([[e[0] + d, e[1] - 0.2, e[2]], [e[0] + d * 0.6, dk + 2.75, e[2] + 0.04]], 0.01); k.put(cylGeo(0.09, 0.09, 0.09, 10, 3), 'steelR', [e[0], dk + 2.7, e[2] + 0.04], [Math.PI / 2, 0, 0], 0.35); k.put(new THREE.TorusGeometry(0.08, 0.02, 6, 12, 4.5), 'steelR', [e[0], dk + 2.5, e[2] + 0.04], null, 0.35); }
  for (const s of [-1, 1]) { const q = u => { const p = rl(u); return [p[0], p[1], s * Math.max(0.03, half(u, 1) - 0.03)]; }; handrail(k, [0.66, 0.8, 0.92, 0.995].map(f => q(h * f)), 'steelR', 0.35, { h: 0.55, r: 0.035, every: 1.2 }); }
  if (no % 3 !== 1) { const s = no % 2 ? 1 : -1, g = new THREE.PlaneGeometry(1, 1, 16, 10), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const a = p.getX(i) + 0.5, t = 0.5 - p.getY(i), u = mx - 0.9 - (a - 0.5) * (2.6 - t * 0.7), len = 0.55 + 0.5 * Math.pow(Math.sin(a * 3.1 + 0.2), 2) + 0.12 * Math.sin(a * 19 + no), y = sheer(u) + 0.1 - t * len * 1.3; p.setXYZ(i, u, y, s * (half(u, Math.min(1, y / sheer(u))) + 0.06 + 0.05 * Math.sin(a * 23 + t * 2) + 0.03 * Math.sin(a * 41))); } g.computeVertexNormals(); const q = g.attributes.uv; for (let i = 0; i < q.count; i++) q.setXY(i, q.getX(i) * 1.6, q.getY(i) * 0.7); k.put(g, 'net', [0, 0, 0], null, [2.1, 1.7, 1.2]); }
  { const c = aft ? h * 0.42 : h * 0.52, cw = Math.min(0.7, inner(c + 0.8, deck(c)) - 0.35), q = deck(c); k.slab(c - 0.8, c + 0.8, q - 0.1, q + 0.38, -cw, cw, 'wood', DARK, O); k.slab(c - 0.86, c + 0.3, q + 0.38, q + 0.43, -cw - 0.05, cw + 0.05, 'wood', 0.4, O); }           // fish hold, one cover gone
  { const c = mx + (aft ? -0.75 : 0.75), q = deck(c); for (const s of [-1, 1]) strut(k, [c, q, s * 0.42], [c, q + 0.62, s * 0.42], 0.34, 0.07, 'steelR', 0.35); k.put(cylGeo(0.15, 0.15, 1.16, 12, 3), 'steelR', [c, q + 0.42, 0], [Math.PI / 2, 0, 0], 0.32); for (const s of [-0.3, 0.3, 0.55, -0.55]) k.put(cylGeo(0.26, 0.26, 0.04, 14, 3), 'steelR', [c, q + 0.42, s], [Math.PI / 2, 0, 0], 0.4); k.put(cylGeo(0.09, 0.11, 0.55, 10, 3), 'steelR', [h * 0.8, deck(h * 0.8) + 0.25, 0], null, 0.35); strut(k, [h * 0.8, deck(h * 0.8) + 0.42, -0.28], [h * 0.8, deck(h * 0.8) + 0.42, 0.28], 0.07, 0.07, 'steelR', 0.35); }  // winch, samson post
  const gx = -h * 0.92; for (const s of [-1, 1]) { k.pipe([gx, deck(gx), s * B * 0.6], [gx, dk + 2.2, s * B * 0.42], 0.07, 'steelR', 0.35); k.pipe([gx + 0.9, deck(gx + 0.9), s * B * 0.56], [gx, dk + 1.7, s * B * 0.46], 0.05, 'steelR', 0.35, 6); } k.pipe([gx, dk + 2.2, -B * 0.42], [gx, dk + 2.2, B * 0.42], 0.07, 'steelR', 0.35);
  { const g = new THREE.PlaneGeometry(1, 1, 14, 12), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const s = p.getX(i) * 2, t = 0.5 - p.getY(i), f = Math.sin(s * 9 + no) * 0.07 + Math.sin(s * 21 + t * 3) * 0.035; p.setXYZ(i, gx + 0.08 + h * 0.27 * Math.pow(t, 1.5) + f * (1.4 - t), dk + 2.25 - 1.95 * Math.pow(t, 0.75) + 0.12 * Math.sin(s * 5 + no) * t, s * B * (0.36 - 0.17 * Math.sin(Math.min(1, t * 1.25) * 3.14)) + Math.sin(t * 7 + no) * 0.05); } g.computeVertexNormals(); k.put(g, 'net', [0, 0, 0], null, 0.8); }   // the last haul's net, hung on the gallows to dry
  k.put(cylGeo(0.42, 0.42, B * 0.9, 16, 1), 'net', [-h * 0.72, dk + 0.5, 0], [Math.PI / 2, 0, 0], 0.7); for (const s of [-1, 1]) k.put(cylGeo(0.5, 0.5, 0.05, 16, 3), 'steelR', [-h * 0.72, dk + 0.5, s * B * 0.46], [Math.PI / 2, 0, 0], 0.35);
  if (marks) { // registration on both bows, laid on the planking; port on the transom
    const reg = `KR-${137 + no * 61 % 700}`, W = 1.9, T = 0.42; for (const s of [-1, 1]) marks.add(k, reg, W, T, (a, b) => { const u = h * 0.52 + (s > 0 ? a : 1 - a) * W, y = sheer(u) * 0.70 + (b - 0.5) * T, t = y / sheer(u); return [rake(u, t), y, s * (half(u, t) + 0.012)]; }, { color: col === CREAM ? '#23262a' : '#d9d2bd', wear: 0.55, n: 6, px: 84 });
    marks.flat(k, `${['UMIDORI', 'HAMAKAZE', 'TOKI', 'SHIOMARU', 'AOI'][no % 5]}`, 1.7, 0.3, [-h - 0.012, sheer(-h) * 0.76, 0], [0, 0, 1], { color: '#d9d2bd', wear: 0.55, px: 84 });
  }
  hullCollision(k, H, yaw, w);
  k.xf = null;
  const c = Math.cos(yaw), s = Math.sin(yaw), at = u => [x + u * c, z - u * s];
  for (const sd of [-1, 1]) for (const u of [-h * 0.6, -h * 0.1, h * 0.4]) { const [px, pz] = at(u); k.ctx.cover.push({ x: px + s * sd * (B + 1.0), z: pz + c * sd * (B + 1.0), ox: px, oz: pz, h: 2, surface: 'wood', taken: null }); }
}

export function* buildFleet(k) {
  const R = k.rng;
  const marks = new Marks(23); for (const [i, t] of TRAWLERS.entries()) { yield; trawler(k, t, null, marks, i); } yield; marks.build(k);
  for (const t of TRAWLERS) if (t[8] < 0) { // hauled out on the quay: keel on blocks, shores wedged under the turn of the bilge
    const { half, sheer, h } = boatLines(t[5]), q = 1.25; k.xf = boatFrame(k, t); for (const u of [-3.4, 0, 3.4]) for (const s of [-1, 1]) { const w = half(u, q / sheer(u)); strut(k, [u, t[8], s * (w + 0.75)], [u, q, s * (w + 0.02)], 0.2, 0.2, 'wood', 0.35); strut(k, [u - 0.3, t[8] + 0.05, s * (w + 0.8)], [u + 0.3, t[8] + 0.05, s * (w + 0.8)], 0.3, 0.1, 'wood', 0.3); }
    for (const u of [-h * 0.8, -h * 0.35, h * 0.1, h * 0.55]) for (let i = 0; i < 2; i++) strut(k, i ? [u, t[8] + 0.45, -0.55] : [u - 0.45, t[8] + 0.15, 0], i ? [u, t[8] + 0.45, 0.55] : [u + 0.45, t[8] + 0.15, 0], 0.3, 0.3, 'wood', 0.32); k.xf = null; }
  yield;
  // a wooden boat with nothing left but her ribs
  { const x = 20, z = 72, yaw = 0.9, y = k.h(x, z); k.xf = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.12, yaw, 0.02, 'YXZ')); k.xf.setPosition(x, y - 0.5, z);
    k.bar([-6, 0.4, 0], [6.4, 0.5, 0], 0.3, 0.34, 'wood', 0.38); k.bar([6.3, 0.4, 0], [7.4, 3.1, 0], 0.24, 0.28, 'wood', 0.38);
    // Keep the gaps where ribs broke away. Only surviving timbers block movement.
    const rib = (a, b, radius) => {
      const start = v3(...a).applyMatrix4(k.xf), end = v3(...b).applyMatrix4(k.xf);
      const n = Math.max(1, Math.ceil(Math.hypot(end.x - start.x, end.z - start.z) / 0.24));
      for (let j = 0; j < n; j++) {
        const mid = start.clone().lerp(end, (j + 0.5) / n), dy = (end.y - start.y) / (2 * n);
        k.ctx.physics.addCylinder(mid.x, mid.z, radius, mid.y - dy, mid.y + dy, 'wood');
      }
    };
    rib([6.3, 0.4, 0], [7.4, 3.1, 0], 0.15);
    for (let i = 0; i < 13; i++) for (const s of [-1, 1]) {
      const u = -5.6 + i * 0.92, b = 2.1 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u + 0.4) / 7, 2.4)), 0.7), hh = R.float(1.2, 2.7);
      if (R.chance(0.12)) continue;
      const a = [u, 0.8, s * b * 0.70], tip = [u + R.float(-0.06, 0.06), hh, s * b];
      k.bar([u, 0.45, 0], [u, 0.85, s * b * 0.72], 0.13, 0.15, 'wood', 0.42);
      k.bar(a, tip, 0.12, 0.15, 'wood', 0.42);
      rib(a, tip, 0.085);
    }
    for (let j = 0; j < 4; j++) { const u0 = -5 + R.float(0, 3), u1 = R.float(1, 4), y = 0.95 + j * 0.36, pts = []; for (let i = 0; i <= 10; i++) { const u = u0 + (u1 - u0) * i / 10, b = 2.1 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u + 0.4) / 7, 2.4)), 0.7); pts.push([u, y, b * (0.70 + 0.30 * Math.min(1, (y - 0.8) / 1.15)) + 0.09]); } run(k, pts, 0.05, 0.24, 'wood', 0.5); } k.xf = null; } // strakes bent round the ribs they are nailed to
  yield 'channel buoys'; buoys(k); yield 'wreckage'; breakField(k); yield 'moorings'; moorings(k); yield; horizon(k);
}

function buoys(k) {
  const pts = k.ctx.terrain.channel, len = polyLength(pts), ph = k.ctx.physics; k.buoys = [];
  for (const [t, side, i] of BUOYS) {
    const p = polyAt(pts, t * len), q = polyAt(pts, t * len + 2), px = p.x ?? p[0], pz = p.z ?? p[1], qx = q.x ?? q[0], qz = q.z ?? q[1], l = Math.hypot(qx - px, qz - pz) || 1, off = 7.4 + (i % 3) * 0.8;
    const x = px - (qz - pz) / l * side * off, z = pz + (qx - px) / l * side * off, y = k.h(x, z), red = side < 0, col = red ? [0.50, 0.12, 0.07] : [0.10, 0.34, 0.20], a = (i * 2.4 + side) % 6.28, tilt = 0.18 + (i * 37 % 10) * 0.028;
    k.xf = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(tilt, a, 0, 'YXZ')); k.xf.setPosition(x, y - 0.25, z);
    k.put(projUV(cylGeo(1.05, 1.05, 0.95, 24, 3), 3), 'steelP', [0, 0.5, 0], null, col); k.put(cylGeo(1.14, 1.14, 0.08, 24, 3), 'steelR', [0, 0.5, 0], null, 0.3); k.put(cylGeo(0.4, 1.05, 0.3, 24, 3), 'steelP', [0, 1.12, 0], null, col);
    for (let j = 0; j < 4; j++) { const b = j * 1.571; k.bar([Math.cos(b) * 0.62, 1.1, Math.sin(b) * 0.62], [Math.cos(b) * 0.26, 3.0, Math.sin(b) * 0.26], 0.06, 0.06, 'steelP', col); } k.put(cylGeo(0.42, 0.42, 0.06, 16, 1), 'steelP', [0, 3.0, 0], null, col); k.put(new THREE.TorusGeometry(0.46, 0.03, 6, 20), 'steelP', [0, 2.05, 0], [Math.PI / 2, 0, 0], col);
    if (red) k.put(cylGeo(0.27, 0.27, 0.5, 16, 1), 'steelP', [0, 1.8, 0], null, col); else k.put(new THREE.ConeGeometry(0.3, 0.6, 16), 'steelP', [0, 1.8, 0], null, col);
    const top = v3(0, 3.28, 0).applyMatrix4(k.xf); k.put(cylGeo(0.12, 0.14, 0.26, 12, 1), 'port', [0, 3.18, 0], null, 1);
    k.wire([[0.9, 0.3, 0], [1.5, 0.15, 0.5], [2.6, 0.05, 0.9]], 0.05, 'steelR'); k.xf = null;
    ph.addCylinder(x, z, 1.05, y - 0.5, y + 1.1, 'metal', { stand: true }); ph.addCylinder(x + Math.sin(a) * tilt * 2, z + Math.cos(a) * tilt * 2, 0.4, y + 1, y + 3, 'metal');
    k.ctx.cover.push({ x: x + 1.9, z, ox: x, oz: z, h: 1, surface: 'metal', taken: null }, { x: x - 1.9, z, ox: x, oz: z, h: 1, surface: 'metal', taken: null });
    const g = makeGlow(red ? 0xff2a14 : 0x30ff7a, 3.2, 0); g.position.copy(top); g.visible = false; k.group.add(g); k.buoys.push({ g, i, t, red, pos: top });
  }
  // lit from the sea end home, one after another: a runway through the storm
  k.buoyK = 0; k.buoysOn = false;
  k.updaters.push((dt, t) => { k.buoyK = THREE.MathUtils.clamp(k.buoyK + (k.buoysOn ? dt / 5 : -dt), 0, 1); for (const b of k.buoys) { const lit = k.buoyK > 1 - b.t * 1.6 - 0.02 && k.buoyK > 0; b.g.visible = lit; if (lit) { const w = (t * 0.7 + b.t * 3.2) % 1; b.g.material.uniforms.uIntensity.value = 2.2 + 9 * Math.exp(-Math.pow((w - 0.5) / 0.11, 2)); } } });
}

// between the two halves: her cargo, her plates, and the mercenaries' front door
function breakField(k) {
  const R = k.rng;
  for (const [x, z, yaw, m, dy] of [[14.5, -80.5, 0.7, 'containerRed', -0.9], [21, -84.6, -0.3, 'containerBlue', -0.4], [17.6, -50.6, 1.9, 'containerGreen', -0.5], [25.6, -45.4, 0.2, 'containerRed', -0.7], [8.4, -91.2, 2.6, 'containerBlue', -0.8], [-2, -96, 0.4, 'containerRed', -1.1], [28.6, -93, 1.2, 'containerGreen', -1.0], [-24, -48.5, 0.2, 'containerBlue', -0.6]]) k.container(x, k.h(x, z) + dy, z, yaw, m);
  for (let i = 0; i < 26; i++) { const x = R.float(6, 24), z = R.float(-88, -50); if (Math.abs(z + 70) < 5) continue; k.put(projUV(new THREE.BoxGeometry(R.float(0.8, 2.8), 0.04, R.float(0.6, 2), 3, 1, 2), 3), 'thin', [x, k.h(x, z) + R.float(0, 0.5), z], [R.float(-0.7, 0.7), R.float(0, 6), R.float(-0.9, 0.9)], [0.28, 0.2, 0.17]); }
  for (let i = 0; i < 9; i++) { const x = 6.4 + i * 1.25, z = i % 2 ? -78.5 : -61.6, h = R.float(1.6, 5.2) * (1 - i * 0.07); k.bar([x, k.h(x, z) - 0.4, z], [x + R.float(-0.5, 0.9), k.h(x, z) + h, z + (i % 2 ? 1 : -1) * R.float(0.1, 0.8)], 0.16, 0.34, 'steelR', 0.35); }
  k.sandbagWall(7.6, -75.4, 9.2, -72.8, 4); k.sandbagWall(8.4, -66.6, 7.2, -64.2, 4); k.sandbagWall(15.6, -73.2, 17.4, -70.6, 3); k.crates(8.0, -60.8, 4); k.drums(6.6, -77, 4); k.supplyCrate(6.4, -64.6, 'med');
  k.lamp(5.6, 7.1, -76.6, 0xffb469, 90, 22, { glow: 1.1 }); k.lamp(5.0, 6.6, -63.2, 0xffb469, 70, 20, { glow: 1.0 });
  k.camoNet(12.4, k.h(12.4, -61) + 4.2, -59.6, 8, 7); for (const [x, z] of [[8.8, -56.6], [16, -56.6], [8.8, -62.8], [16, -62.8]]) k.pipe([x, k.h(x, z) - 0.3, z], [x, k.h(12.4, -61) + 3.3, z], 0.05, 'wood', 0.4);
}

function moorings(k) { // clump weights and timber dolphins out on the salt: something to put between you and a rifle
  const R = k.rng, B = (x, z, s = 1, yaw = R.float(0, 3)) => { const y = k.h(x, z); k.crate(x, y - 0.35, z, 1.9 * s, 1.55 * s, 1.5 * s, yaw, 'cast', R.float(0.6, 0.8), 'concrete'); k.put(new THREE.TorusGeometry(0.2, 0.05, 8, 16), 'steelR', [x, y + 1.25 * s, z], [0, yaw, 0], 0.3); for (const [a, b] of [[1.9, 0], [-1.9, 0], [0, 1.9], [0, -1.9]]) k.ctx.cover.push({ x: x + a, z: z + b, ox: x, oz: z, h: 1.2, surface: 'concrete', taken: null }); };
  for (const [x, z] of [[2, 74], [28, 60], [-10, 62], [-34, 34], [-30, 40], [22, 10], [-4, 20], [26, -14], [0, -14], [-12, -30], [24, -30], [-44, 26], [-62, 8], [50, 60], [46, 40], [60, 8], [-14, 92.6], [22, 98], [-8, 108], [16, 112], [-50, -36], [-28, -36], [60, 98], [-62, 96]]) { B(x, z, R.float(0.85, 1.1)); if (R.chance(0.5)) B(x + R.float(1.9, 2.6), z + R.float(-1.6, 1.6), R.float(0.6, 0.8)); }
  for (const [x, z] of [[-24, 114], [10, 116], [58, 114], [-48, 116], [84, 112]]) { const y = k.h(x, z); for (let i = 0; i < 5; i++) { const a = i * 1.257; k.bar([x + Math.cos(a) * 0.9, y - 1, z + Math.sin(a) * 0.9], [x + Math.cos(a) * 0.35, y + R.float(5.6, 6.6), z + Math.sin(a) * 0.35], 0.34, 0.34, 'wood', 0.32); } k.put(cylGeo(0.62, 0.7, 0.4, 14, 1), 'steelR', [x, y + 4.7, z], null, 0.3); k.ctx.physics.addCylinder(x, z, 0.95, y - 1, y + 6, 'wood'); }
  k.supplyCrate(-66, 58, 'med'); k.supplyCrate(20, 32, 'ammo'); k.supplyCrate(10, 104, 'ammo'); k.supplyCrate(-2, 105, 'med');
}
