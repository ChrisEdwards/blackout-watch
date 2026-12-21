// The stranded fleet: trawlers where the water left them, the channel's buoys, what fell out of the freighter when she
// broke, old moorings, and more hulls out toward the horizon.
import * as THREE from 'three';
import { cylGeo, makeGlow } from '../../world/kit.js';
import { projUV } from '../../world/buildingKit.js';
import { polyAt, polyLength } from '../../world/layout.js';
import { BUOYS } from './layout.js';
import { v3 } from './site.js';

const BLUE = [0.16, 0.36, 0.48], GREEN = [0.20, 0.38, 0.27], RUST = [0.40, 0.16, 0.09], CREAM = [0.66, 0.61, 0.48], TEAL = [0.17, 0.42, 0.42], OCHRE = [0.60, 0.42, 0.16];

// [x, z, yaw, roll, pitch, length, colour, wheelhouse aft?, sink]
export const TRAWLERS = [
  [-72, 64, 0.5, 0.20, 0.03, 15, BLUE, 1, 0.5], [-58, 50, 2.3, -0.14, -0.04, 13, OCHRE, 1, 0.6], [-88, 48, -0.4, 0.26, 0.05, 16, GREEN, 1, 0.7], [-80, 78, 1.5, -0.2, 0, 12, TEAL, 0, 0.5], [-48, 70, -0.9, 0.12, 0.06, 14, RUST, 1, 0.8],
  [-6, 44, 1.1, -0.24, 0.05, 15, TEAL, 1, 0.8], [30, 30, 2.6, 0.3, -0.05, 14, BLUE, 1, 1.0], [-22, 6, 0.2, 0.16, 0, 13, CREAM, 0, 0.7], [72, 56, -0.7, -0.34, 0.1, 15, OCHRE, 1, 1.9], [62, 135.6, 0.24, 0, 0, 12, GREEN, 1, -0.75],
  [-104, 4, 0.9, 0.18, 0.02, 14, BLUE, 1, 0.7],
];

export function trawler(k, [x, z, yaw, roll, pitch, L, col, aft, sink], y0 = null) {
  const h = L / 2, B = L * 0.155, D = 2.5, y = (y0 ?? k.h(x, z)) - sink, R = k.rng;
  const xf = k.xf = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(roll, yaw, pitch, 'YXZ')); xf.setPosition(x, y, z);
  // carvel hull: fine bow, full stern, sheer that climbs forward
  const half = (u, t) => { const a = THREE.MathUtils.clamp((u + h) / L, 0, 1), plan = Math.pow(Math.max(0, 1 - Math.pow(Math.max(0, (a - 0.42) / 0.58), 2.2)), 0.8) * (0.74 + 0.26 * Math.min(1, a / 0.2)); return B * plan * Math.pow(Math.min(1, t * 1.35 + 0.02), 0.55); };
  const sheer = u => D + 1.15 * Math.pow(Math.max(0, u / h), 2) + 0.35 * Math.pow(Math.max(0, -u / h), 2), rake = (u, t) => u + (u > 0 ? (t - 0.5) * 1.1 * Math.pow(u / h, 3) : 0);
  for (const s of [-1, 1]) {
    const nu = 26, nt = 9, pos = [], uv = [], idx = []; for (let j = 0; j <= nt; j++) for (let i = 0; i <= nu; i++) { const u = -h + L * i / nu, t = j / nt; pos.push(rake(u, t), t * sheer(u), s * half(u, t)); uv.push(t * 2, u / 5.2); }
    for (let j = 0; j < nt; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1; s > 0 ? idx.push(a, b, c, b, d, c) : idx.push(a, c, b, b, c, d); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); k.put(g, 'wood', [0, 0, 0], null, col);
    for (let i = 0; i < 16; i++) { const u = -h + L * i / 16, u2 = u + L / 16; k.bar([rake(u, 1), sheer(u) + 0.04, s * half(u, 1)], [rake(u2, 1), sheer(u2) + 0.04, s * (half(u2, 1) + 0.01)], 0.14, 0.1, 'wood', CREAM); }
  }
  k.put(new THREE.PlaneGeometry(B * 1.5, D), 'wood', [-h, D / 2 + 0.2, 0], [0, -Math.PI / 2, 0], col);
  for (let i = 0; i < 13; i++) { const u = -h + L * (i + 0.5) / 14, b = half(u, 0.75) - 0.05; k.slab(u - L / 28, u + L / 28, D * 0.66, D * 0.66 + 0.06, -b, b, 'wood', 0.42 + R.float(-0.06, 0.06), { solid: null }); }
  // wheelhouse, mast, gallows, net still on the drum
  const w = aft ? -h * 0.45 : h * 0.18, dk = D * 0.66, O = { solid: null };
  for (const [a, b, c, d] of [[w - 1.2, w + 1.2, -0.95, -0.87], [w - 1.2, w + 1.2, 0.87, 0.95], [w - 1.2, w - 1.12, -0.9, 0.9], [w + 1.12, w + 1.2, -0.9, 0.9]]) { k.slab(a, b, dk, dk + 1.15, c, d, 'wood', CREAM, O); k.slab(a, b, dk + 1.85, dk + 2.2, c, d, 'wood', CREAM, O); }
  for (const a of [-1.15, 0, 1.15]) for (const c of [-0.91, 0.91]) k.slab(w + a - 0.05, w + a + 0.05, dk + 1.1, dk + 1.9, c - 0.05, c + 0.05, 'wood', CREAM, O);
  k.slab(w - 1.4, w + 1.45, dk + 2.2, dk + 2.3, -1.1, 1.1, 'wood', col, O); k.pipe([w - 0.8, dk + 2.3, 0.5], [w - 0.8, dk + 3.2, 0.5], 0.1, 'steelR', 0.3);
  const mx = aft ? h * 0.2 : -h * 0.2; k.pipe([mx, dk, 0], [mx - 0.2, dk + 6.2, 0], 0.1, 'wood', 0.42, 10); k.pipe([mx, dk + 1.1, 0], [mx - (aft ? 3.8 : -3.8), dk + 4.6, 0.5], 0.07, 'wood', 0.42, 8); for (const s of [-1, 1]) k.wire([[mx - 0.2, dk + 6, 0], [mx, dk + 3, s * B * 0.5], [mx + 0.3, dk + 0.8, s * B * 0.95]], 0.016); k.wire([[mx - 0.2, dk + 6, 0], [h * 0.6, dk + 3.6, 0], [h * 1.02, sheer(h) + 0.1, 0]], 0.016);
  for (const s of [-1, 1]) k.pipe([-h * 0.92, dk, s * B * 0.6], [-h * 0.92, dk + 2.2, s * B * 0.42], 0.07, 'steelR', 0.35); k.pipe([-h * 0.92, dk + 2.2, -B * 0.42], [-h * 0.92, dk + 2.2, B * 0.42], 0.07, 'steelR', 0.35);
  k.put(new THREE.PlaneGeometry(B * 1.5, 2.6, 8, 8), 'net', [-h * 0.98, dk + 1.0, 0], [0, Math.PI / 2, 0.06], 0.8); k.put(cylGeo(0.42, 0.42, B * 0.9, 16, 1), 'net', [-h * 0.72, dk + 0.5, 0], [Math.PI / 2, 0, 0], 0.7);
  k.xf = null;
  const c = Math.cos(yaw), s = Math.sin(yaw), at = u => [x + u * c, z - u * s], top = y + D * 0.66;
  for (const [u, hl, hw] of [[-h * 0.45, h * 0.52, B * 0.92], [h * 0.45, h * 0.36, B * 0.72]]) { const [px, pz] = at(u); k.ctx.physics.addBox(px, (y - 1 + top + 0.55) / 2, pz, hl, (top + 0.55 - y + 1) / 2, hw, yaw, 'wood', { walkable: true }); }
  { const [px, pz] = at(w); k.ctx.physics.addBox(px, dk + y + 1.1, pz, 1.2, 1.1, 0.95, yaw, 'wood'); }
  for (const sd of [-1, 1]) for (const u of [-h * 0.6, -h * 0.1, h * 0.4]) { const [px, pz] = at(u); k.ctx.cover.push({ x: px + s * sd * (B + 1.0), z: pz + c * sd * (B + 1.0), ox: px, oz: pz, h: 2, surface: 'wood', taken: null }); }
}

export function buildFleet(k) {
  const R = k.rng;
  for (const t of TRAWLERS) { trawler(k, t); if (t[8] < 0) for (const s of [-1.3, 1.3]) for (const a of [-3.4, 0, 3.4]) k.bar([t[0] + a, 6.9, t[1] + s * 1.4 - a * 0.24], [t[0] + a, 8.6, t[1] + s * 0.95 - a * 0.24], 0.2, 0.2, 'wood', 0.35); } // the last one is hauled out on the quay, on shores
  // a wooden boat with nothing left but her ribs
  { const x = 20, z = 72, yaw = 0.9, y = k.h(x, z); k.xf = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.12, yaw, 0.02, 'YXZ')); k.xf.setPosition(x, y - 0.5, z);
    k.bar([-6, 0.4, 0], [6.4, 0.5, 0], 0.3, 0.34, 'wood', 0.38); k.bar([6.3, 0.4, 0], [7.4, 3.1, 0], 0.24, 0.28, 'wood', 0.38);
    for (let i = 0; i < 13; i++) for (const s of [-1, 1]) { const u = -5.6 + i * 0.92, b = 2.1 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u + 0.4) / 7, 2.4)), 0.7), hh = R.float(1.2, 2.7); if (R.chance(0.12)) continue; k.bar([u, 0.45, 0], [u, 0.85, s * b * 0.72], 0.13, 0.15, 'wood', 0.42); k.bar([u, 0.8, s * b * 0.70], [u + R.float(-0.06, 0.06), hh, s * b], 0.12, 0.15, 'wood', 0.42); }
    for (let j = 0; j < 4; j++) k.bar([-5 + R.float(0, 3), 0.9 + j * 0.4, 2.0], [R.float(1, 4), 0.95 + j * 0.42, 2.1], 0.05, 0.24, 'wood', 0.5); k.xf = null; }
  buoys(k); breakField(k); moorings(k); horizon(k);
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
  k.sandbagWall(7.6, -75.4, 9.2, -72.8, 4); k.sandbagWall(8.4, -66.6, 7.2, -64.2, 4); k.sandbagWall(15.6, -73.2, 17.4, -70.6, 3); k.crates(9.6, -62, 4); k.drums(6.6, -77, 4); k.supplyCrate(6.4, -64.6, 'med');
  k.lamp(5.6, 7.1, -76.6, 0xffb469, 90, 22, { glow: 1.1 }); k.lamp(5.0, 6.6, -63.2, 0xffb469, 70, 20, { glow: 1.0 });
  k.camoNet(12.4, k.h(12.4, -61) + 4.2, -59.6, 8, 7); for (const [x, z] of [[8.8, -56.6], [16, -56.6], [8.8, -62.8], [16, -62.8]]) k.pipe([x, k.h(x, z) - 0.3, z], [x, k.h(12.4, -61) + 3.3, z], 0.05, 'wood', 0.4);
}

function moorings(k) { // clump weights and timber dolphins out on the salt: something to put between you and a rifle
  const R = k.rng, B = (x, z, s = 1, yaw = R.float(0, 3)) => { const y = k.h(x, z); k.crate(x, y - 0.35, z, 1.9 * s, 1.55 * s, 1.5 * s, yaw, 'cast', R.float(0.6, 0.8), 'concrete'); k.put(new THREE.TorusGeometry(0.2, 0.05, 8, 16), 'steelR', [x, y + 1.25 * s, z], [0, yaw, 0], 0.3); for (const [a, b] of [[1.9, 0], [-1.9, 0], [0, 1.9], [0, -1.9]]) k.ctx.cover.push({ x: x + a, z: z + b, ox: x, oz: z, h: 1.2, surface: 'concrete', taken: null }); };
  for (const [x, z] of [[2, 74], [28, 60], [-10, 62], [-34, 34], [-30, 40], [22, 10], [-4, 20], [26, -14], [0, -14], [-12, -30], [24, -30], [-44, 26], [-62, 8], [50, 60], [46, 40], [60, 8], [-14, 92.6], [22, 98], [-8, 108], [16, 112], [-50, -36], [-28, -36], [60, 98], [-62, 96]]) { B(x, z, R.float(0.85, 1.1)); if (R.chance(0.5)) B(x + R.float(1.9, 2.6), z + R.float(-1.6, 1.6), R.float(0.6, 0.8)); }
  for (const [x, z] of [[-24, 114], [10, 116], [58, 114], [-48, 116], [84, 112]]) { const y = k.h(x, z); for (let i = 0; i < 5; i++) { const a = i * 1.257; k.bar([x + Math.cos(a) * 0.9, y - 1, z + Math.sin(a) * 0.9], [x + Math.cos(a) * 0.35, y + R.float(5.6, 6.6), z + Math.sin(a) * 0.35], 0.34, 0.34, 'wood', 0.32); } k.put(cylGeo(0.62, 0.7, 0.4, 14, 1), 'steelR', [x, y + 4.7, z], null, 0.3); k.ctx.physics.addCylinder(x, z, 0.95, y - 1, y + 6, 'wood'); }
  k.supplyCrate(-66, 58, 'med'); k.supplyCrate(20, 32, 'ammo'); k.supplyCrate(10, 104, 'ammo'); k.supplyCrate(-2, 105, 'med');
}

function horizon(k) { // sister ships, bows every which way, going blue with distance
  for (const [x, z, yaw, L, h, roll] of [[-330, -210, 0.4, 92, 17, 0.12], [-420, 60, -0.7, 74, 14, -0.2], [300, -340, 2.5, 110, 19, 0.08], [-160, -430, 1.2, 84, 16, -0.1], [420, -60, 0.2, 70, 14, 0.24], [120, -520, -0.3, 120, 20, 0.05], [-560, -300, 0.9, 130, 21, 0.06]]) {
    const y = k.ctx.terrain.heightFar(x, z) - 3; k.xf = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(roll, yaw, 0.02, 'YXZ')); k.xf.setPosition(x, y, z);
    const s = new THREE.Shape(); s.moveTo(-L / 2, -7); s.lineTo(L * 0.3, -7); s.quadraticCurveTo(L * 0.46, -5, L / 2, 0); s.quadraticCurveTo(L * 0.46, 5, L * 0.3, 7); s.lineTo(-L / 2, 7); s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: h * 0.62, bevelEnabled: false }); g.rotateX(-Math.PI / 2); k.put(projUV(g, 3), 'steelR', [0, 0, 0], null, [0.30, 0.2, 0.17]);
    const N = { solid: null }; k.slab(-L * 0.44, -L * 0.26, h * 0.62, h * 1.1, -5.5, 5.5, 'steelP', [0.5, 0.48, 0.42], N); k.slab(-L * 0.42, -L * 0.30, h * 1.1, h * 1.4, -5, 5, 'steelP', [0.5, 0.48, 0.42], N); k.put(cylGeo(2, 2.3, h * 0.5, 14, 3), 'steelR', [-L * 0.38, h * 1.6, 0], null, 0.3); for (const a of [-0.08, 0.16]) k.pipe([L * a, h * 0.6, 0], [L * a, h * 1.7, 0], 0.5, 'steelR', 0.3, 8);
    k.xf = null;
  }
}
