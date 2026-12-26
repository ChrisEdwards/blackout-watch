// A squad tent of the old wall-tent pattern (after the US GP Small / Soviet USB type): cotton duck over a ridge pole and two
// uprights, eaves hauled out by guys to stakes, laced door, rolled window flaps, stove pipe, and a sod cloth weighed down
// with sandbags. 5 m along the ridge, 3.9 m across, 2.6 m high. The panels sag between their supports and move in the wind.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cylGeo } from '../../world/kit.js';
import { rbox } from '../../world/buildingKit.js';
import { duckMaterial } from './fabric.js';

const CLOTH = [0.40, 0.355, 0.245], PATCH = [0.33, 0.30, 0.20], WEB = [0.27, 0.24, 0.16], INSIDE = [0.05, 0.043, 0.03];
const HX = 2.5, HZ = 1.95, RIDGE = 2.6, EAVE = 1.32, OUT = 0.26, GUYS = 4;
const sin = Math.sin, cos = Math.cos, PI = Math.PI, clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp, smooth = THREE.MathUtils.smoothstep;

export function buildTent(k, x, z, yaw) {
  const y = k.h(x, z), c = cos(yaw), s = sin(yaw), W = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c], floor = (lx, lz) => k.h(...W(lx, lz)) - y, mats = duckMaterial(k.ctx.tex), geos = [];
  /** a panel: f(u, v) -> [x, y, z]; w, h its size in metres (cloth grain); sway(u, v) -> [billow, flutter]; shade(u, v) */
  const panel = (nu, nv, f, w, h, { tint = CLOTH, sway = () => [0, 0], shade = () => 1, off = 0 } = {}) => {
    const g = new THREE.PlaneGeometry(1, 1, nu, nv), p = g.attributes.position, uv = g.attributes.uv, sw = new Float32Array(p.count * 2), col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { const u = p.getX(i) + 0.5, v = 0.5 - p.getY(i), a = sway(u, v), q = shade(u, v); p.setXYZ(i, ...f(u, v)); uv.setXY(i, u * w / 2 + off, -v * h / 2 + off * 1.7); sw.set(a, i * 2); col.set(tint.map(t => t * q), i * 3); }
    g.setAttribute('aSway', new THREE.BufferAttribute(sw, 2)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals(); geos.push(g); return g;
  };
  // the fly: tight along the ridge and at each guy, slack between, with creases fanning out from where it is pulled
  const roofAt = (u, v, e) => {
    const g = u * GUYS, mid = sin(PI * (g - Math.floor(g))) ** 2, sag = 0.085 * sin(PI * v) * (0.45 + 0.55 * sin(PI * u)) + 0.075 * mid * v * v, near = Math.abs(g - Math.round(g)) / GUYS * HX * 2, d = Math.hypot(near, (1 - v) * 2.2);
    const fold = 0.034 * sin(Math.atan2(near, (1 - v) * 2.2 + 0.05) * 13) * Math.exp(-d * 1.3) * smooth(d, 0, 0.35) + 0.010 * sin(u * 61 + v * 5) * v + 0.012 * sin(v * 9 + 3 * sin(u * 7)) * mid;
    const ridge = RIDGE - 0.035 * sin(PI * u), run = HZ + OUT - 0.05 * mid * v; return [lerp(-HX - 0.06, HX + 0.06, u), lerp(ridge, EAVE - 0.16, v) - sag + fold, e * v * run];
  };
  const hold = (u, v) => [1.1 * sin(PI * v) * sin(PI * u) ** 0.5 + 0.15 * v, 0], dirty = v => lerp(1, 0.62, smooth(v, 0.55, 1));
  for (const e of [-1, 1]) {
    const flip = (u, v) => (e > 0 ? [u, v] : [1 - u, v]), R = (u, v) => roofAt(...flip(u, v), e);
    panel(48, 14, R, 5.12, 2.6, { sway: hold, shade: (u, v) => 1.04 - 0.05 * v, off: e * 0.31 });
    panel(48, 3, (u, v) => { const p = R(u, 0.975); return [p[0], p[1] - 0.012 - 0.17 * v, p[2] + e * (0.035 * smooth(v, 0, 0.3) + 0.012 * sin(u * 70) * v)]; }, 5.12, 0.13, { tint: PATCH, sway: (u, v) => [0.15, v] });   // valance
    for (let i = 1; i < GUYS; i++) for (const o of [0, 0.5]) { if (o && i === GUYS - 1) continue; const u0 = (i + o) / GUYS; panel(1, 14, (u, v) => { const p = R(u0 + (u - 0.5) * 0.009, v); return [p[0], p[1] + 0.012, p[2] + e * 0.006]; }, 0.045, 2.6, { sway: (u, v) => hold(u0, v), shade: u => (u < 0.5 ? 0.62 : 0.95) }); } // the cloth is made up in widths, felled together
    // side wall: hangs from the eave in soft pleats, bellied out by the wind behind it, and turns out along the ground as the sod cloth
    const wall = (u, v) => { const [X] = R(u, 0.9), Y0 = roofAt(...flip(u, 0.885), e)[1], F = floor(X, e * HZ), pl = (0.030 * sin(u * 43 + 1.3 * sin(u * 9)) + 0.018 * sin(u * 97 + v * 2)) * (1 - 0.55 * v) + 0.02 * sin(u * 14 + v * 5); return [X * 0.985, lerp(Y0, F + 0.02, v), e * (HZ - 0.03 + pl + 0.05 * v * v)]; };
    panel(48, 8, wall, 5, 1.35, { sway: (u, v) => [0.7 * sin(PI * v) * sin(PI * u), 0], shade: (u, v) => dirty(v) * (0.62 + 0.38 * smooth(v, 0.02, 0.3)), off: 0.9 });
    panel(40, 4, (u, v) => { const a = wall(u, 1), o = 0.42 * v * (0.8 + 0.2 * sin(u * 31 + e)), X = a[0], Z = a[2] + e * o; return [X, floor(X, Z) + 0.045 * (1 - v) + 0.014 * (1 + sin(u * 57 + v * 4)) - 0.012 * v, Z]; }, 5, 0.42, { tint: PATCH, shade: () => 0.8, off: 0.4 });
    // window: flap rolled up and tied over a dark screen
    for (const wu of [0.27, 0.73]) { panel(8, 4, (u, v) => { const p = wall(wu + (u - 0.5) * 0.13, 0.30 + v * 0.30); return [p[0], p[1], p[2] + e * 0.014]; }, 0.66, 0.4, { tint: INSIDE, sway: (u, v) => [0.55, 0] });
      const a = wall(wu - 0.07, 0.29), b = wall(wu + 0.07, 0.29), roll = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 0.014, (a[2] + b[2]) / 2], b].map(q => new THREE.Vector3(q[0], q[1], q[2] + e * 0.05))), 14, 0.046, 9); tag(roll, PATCH);
      for (const t of [0.2, 0.8]) panel(1, 5, (u, v) => { const A = v * PI * 1.9; return [lerp(a[0], b[0], t) + (u - 0.5) * 0.03, a[1] - 0.006 + 0.054 * cos(A), a[2] + e * (0.05 + 0.054 * sin(A))]; }, 0.03, 0.3, { tint: WEB }); }
  }
  function tag(g, tint, sway = 0) { if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]); const n = g.attributes.position.count, C = new Float32Array(n * 3), S = new Float32Array(n * 2); for (let i = 0; i < n; i++) { C.set(tint, i * 3); S[i * 2] = sway; } g.setAttribute('color', new THREE.BufferAttribute(C, 3)); g.setAttribute('aSway', new THREE.BufferAttribute(S, 2)); geos.push(g); }
  // gables. The front one is a door: two flaps that overlap and lace, one corner thrown back
  const line = Z => { const v = Math.abs(Z) / (HZ + OUT); return lerp(RIDGE - 0.01, EAVE - 0.16, v) - 0.03 * sin(PI * v); };
  for (const e of [-1, 1]) for (const q of e < 0 ? [0] : [-1, 1]) {
    const door = e > 0, z0 = q === 0 ? -HZ : q < 0 ? -HZ : -0.13, z1 = q === 0 ? HZ : q < 0 ? 0.13 : HZ;
    panel(q ? 16 : 30, 14, (u, v) => {
      let Z = lerp(z0, z1, u), X = HX - 0.04 + (q < 0 ? 0.018 : 0); const t = line(Z), F = floor(e * X, Z), inner = door ? (q < 0 ? u : 1 - u) : 0; let Y = lerp(t, F + 0.01, v);
      X += (0.026 * sin(Z * 11 + 1.7 * sin(v * 3)) + 0.012 * sin(Z * 29 + v * 4)) * v + 0.03 * sin(PI * v) * sin(PI * u) + 0.022 * sin(Z * 4 + v * 6) * sin(PI * v);
      if (door && q > 0) { const back = smooth(inner, 0.35, 1) * smooth(v, 0.45, 1); Z += back * 0.85; X += sin(back * PI * 0.8) * 0.26 + back * 0.05; Y += back * back * 0.22; }                    // folded back on itself
      return [e * X, Y, e * Z];
    }, z1 - z0, 2.4, { sway: (u, v) => [0.75 * sin(PI * v) * sin(PI * u), door && q > 0 ? 0.6 * smooth(1 - u, 0.6, 1) * smooth(v, 0.6, 1) : 0], shade: (u, v) => dirty(v) * (0.72 + 0.28 * smooth(v, 0, 0.12)) * (door ? 1 - 0.55 * smooth(q < 0 ? u : u < 0.5 ? 1 - u * 4 : 0, 0.86, q < 0 ? 0.93 : 1) : 1), off: 0.2 + q * 0.4 });
    if (door && q < 0) for (let i = 0; i < 7; i++) { const Y = 0.55 + i * 0.25; tag(rbox(0.02, 0.035, 0.13, 0.01, 1).translate(HX + 0.055, Y, 0.02), [0.62, 0.55, 0.40]); tag(new THREE.TorusGeometry(0.022, 0.005, 5, 10).rotateY(PI / 2).translate(HX + 0.05, Y, -0.09), [0.3, 0.26, 0.16]); }
  }
  panel(1, 1, (u, v) => [HX - 0.10, lerp(1.2, floor(HX, 0), v), lerp(-0.25, 0.8, u)], 1, 1, { tint: [0.012, 0.010, 0.008] });                                                      // it is dark in there
  // canvas dressings: ridge cap, and doubled patches where the guys pull
  panel(40, 4, (u, v) => { const p = roofAt(u, Math.abs(v - 0.5) * 0.17, v < 0.5 ? -1 : 1); return [p[0], p[1] + 0.012, p[2]]; }, 5.12, 0.4, { tint: PATCH, shade: () => 1.05 });
  for (const e of [-1, 1]) for (let i = 0; i <= GUYS; i++) { const at = clamp(i / GUYS, 0.022, 0.978); panel(4, 4, (u, v) => { const p = roofAt(clamp(at + (u - 0.5) * 0.05, 0, 1), 0.88 + v * 0.115, e); return [p[0], p[1] + 0.008, p[2] + e * 0.004]; }, 0.25, 0.28, { tint: PATCH, sway: (u, v) => [0.15, 0], shade: () => 0.86 }); }
  const g = mergeGeometries(geos.map(q => { for (const n of Object.keys(q.attributes)) if (!['position', 'normal', 'uv', 'color', 'aSway'].includes(n)) q.deleteAttribute(n); return q; })), m = new THREE.Mesh(g, mats.canvas);
  // the merged tent lives in world space, so the wind's direction needs no turning
  g.applyMatrix4(new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z)); m.customDepthMaterial = mats.depth; m.castShadow = m.receiveShadow = true; m.name = 'tent'; k.group.add(m);

  // poles, guys, stakes, pipe: into the shared batch
  const old = k.xf; k.xf = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z); const V = k.vrng;
  for (const e of [-1, 1]) { k.pipe([e * (HX - 0.06), RIDGE - 0.1, 0], [e * (HX - 0.06), RIDGE + 0.13, 0], 0.013, 'steelR', 0.4, 8); k.put(cylGeo(0.035, 0.035, 0.03, 10, 1), 'steelR', [e * (HX - 0.06), RIDGE + 0.03, 0], null, 0.4);
    const F = floor(e * (HX + 2.0), 0); k.wire([[e * (HX - 0.05), RIDGE + 0.05, 0], [e * (HX + 1.0), RIDGE / 2 + F / 2, 0.02], [e * (HX + 2.0), F + 0.12, 0]], 0.008, 'board'); k.bar([e * (HX + 2.07), F - 0.2, 0], [e * (HX + 1.97), F + 0.2, 0], 0.05, 0.035, 'board', 0.6);
    for (let i = 0; i <= GUYS; i++) { const p = roofAt(clamp(i / GUYS, 0.02, 0.98), 1, e), X = p[0] + (i === 0 ? -0.25 : i === GUYS ? 0.25 : 0) + V.float(-0.06, 0.06), Z = e * (HZ + 1.35 + V.float(-0.08, 0.08)), G = floor(X, Z);
      k.put(new THREE.TorusGeometry(0.026, 0.008, 5, 12), 'steelR', [p[0], p[1] + 0.012, p[2] - e * 0.05], [PI / 2 + e * 0.5, 0, 0], 0.5); k.wire([[p[0], p[1] + 0.015, p[2] - e * 0.05], [(p[0] + X) / 2, (p[1] + G) / 2 + 0.03, (p[2] + Z) / 2], [X, G + 0.1, Z]], 0.011, 'board'); k.bar([X, G - 0.18, Z + e * 0.06], [X, G + 0.17, Z - e * 0.025], 0.045, 0.03, 'board', 0.62);
      k.put(rbox(0.022, 0.09, 0.03, 0.005, 1), 'board', [lerp(p[0], X, 0.42), lerp(p[1], G + 0.1, 0.42) - 0.005, lerp(p[2], Z, 0.42)], [e * 0.75, 0, 0], 0.8); }                                    // wooden tensioner on the guy
  }
  const pipe = roofAt(0.22, 0.42, -1); k.put(cylGeo(0.16, 0.18, 0.03, 18, 1), 'steelR', [pipe[0], pipe[1] + 0.03, pipe[2]], [-0.52, 0, 0], 0.35); k.pipe([pipe[0], pipe[1] - 0.1, pipe[2]], [pipe[0], RIDGE + 0.62, pipe[2]], 0.055, 'steelR', 0.28, 14); k.put(new THREE.ConeGeometry(0.12, 0.08, 16), 'steelR', [pipe[0], RIDGE + 0.72, pipe[2]], null, 0.28); for (let i = 0; i < 3; i++) k.pipe([pipe[0] + cos(i * 2.1) * 0.05, RIDGE + 0.6, pipe[2] + sin(i * 2.1) * 0.05], [pipe[0] + cos(i * 2.1) * 0.08, RIDGE + 0.7, pipe[2] + sin(i * 2.1) * 0.08], 0.005, 'steelR', 0.3, 5);
  k.xf = old;
  // sandbags on the sod cloth
  for (const e of [-1, 1]) for (let i = 0; i < 6; i++) { const lx = -2.15 + i * 0.86 + V.float(-0.1, 0.1), lz = e * (HZ + 0.25 + V.float(-0.03, 0.05)), [X, Z] = W(lx, lz); k.bags.bag({ x: X, z: Z, y0: k.h(X, Z) + 0.02, t: 0.145, L: 0.52, D: 0.34, yaw: yaw + V.float(-0.25, 0.25), ground: (a, b) => k.h(a, b) + 0.04 }); }
  for (const lz of [-1.3, -0.55, 1.35]) { const [X, Z] = W(HX + 0.2, lz); k.bags.bag({ x: X, z: Z, y0: k.h(X, Z), t: 0.15, L: 0.52, D: 0.34, yaw: yaw + PI / 2 + V.float(-0.2, 0.2), ground: (a, b) => k.h(a, b) + 0.03 }); }
  const ph = k.ctx.physics; ph.addBox(x, y + EAVE / 2, z, HX, EAVE / 2, HZ, yaw, 'foliage', { walkable: false }); ph.addBox(x, y + (EAVE + RIDGE) / 2 - 0.1, z, HX, (RIDGE - EAVE) / 2 - 0.1, HZ * 0.5, yaw, 'foliage', { walkable: false });
}
