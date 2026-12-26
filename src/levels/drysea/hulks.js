// The ships out on the pan: seven derelicts seen from 250 m and more, so the triangles go into outline. Each hull is lofted
// (sheer, raked and flared bow, cruiser stern, bilge), then given its trade (three-island tramp, engines-aft coaster, tanker,
// trawler) and its ruin: plates cut away for scrap with the frames showing, a broken back, a fallen mast, sand to the bilge.
import * as THREE from 'three';
import { cylGeo } from '../../world/kit.js';
import { projUV, KitBatch } from '../../world/buildingKit.js';
import { RNG } from '../../core/noise.js';
import { strut, run, handrail } from './steelwork.js';
import { plateMaterial } from './site.js';

const { clamp, lerp, smoothstep } = THREE.MathUtils, open = { caps: false };
const BOOT = [0.26, 0.09, 0.06], BLACK = [0.075, 0.075, 0.08], GREY = [0.13, 0.15, 0.16], GREEN = [0.10, 0.20, 0.15], CREAM = [0.52, 0.47, 0.36], WHITE = [0.60, 0.57, 0.48], BUFF = [0.46, 0.29, 0.11], RUSTY = [0.22, 0.12, 0.08], NAVY = [0.07, 0.11, 0.18];

// x, z, yaw, heel, trim, length, beam, depth, sunk, topsides, type, ruin
const HULKS = [
  { x: -330, z: -210, yaw: 0.4, roll: 0.10, pitch: 0.012, L: 92, B: 13.4, D: 8.6, sink: 2.4, top: BLACK, kind: 'tramp', strip: [0.60, 0.78], fallen: 1 },
  { x: -420, z: 60, yaw: -0.7, roll: -0.17, pitch: -0.02, L: 74, B: 11.6, D: 6.6, sink: 1.6, top: GREEN, kind: 'coaster', strip: [0.40, 0.52] },
  { x: 300, z: -340, yaw: 2.5, roll: 0.07, pitch: 0.01, L: 110, B: 15, D: 9.6, sink: 2.6, top: GREY, kind: 'tramp', strip: [0.24, 0.38] },
  { x: -160, z: -430, yaw: 1.2, roll: -0.09, pitch: 0.03, L: 84, B: 13, D: 9.0, sink: 3.2, top: RUSTY, kind: 'trawler', strip: [0.55, 0.62] },
  { x: 420, z: -60, yaw: 0.2, roll: 0.24, pitch: -0.015, L: 70, B: 11.4, D: 6.4, sink: 1.8, top: NAVY, kind: 'coaster', strip: [0.62, 0.8], fallen: 1 },
  { x: 120, z: -520, yaw: -0.3, roll: 0.045, pitch: 0.006, L: 128, B: 17, D: 9.4, sink: 2.8, top: BLACK, kind: 'tanker', strip: [0.36, 0.46] },
  { x: -560, z: -300, yaw: 0.9, roll: 0.05, pitch: 0.02, L: 132, B: 17.4, D: 11, sink: 3.4, top: GREY, kind: 'tramp', broken: 0.56, strip: [0.5, 0.62] },
];

/** One material for all seven, so one draw. Full haze would bleach them to flat cut-outs whenever the storm wall stands
 *  behind them, so theirs is thin at the masthead and as thick as the ground's at the foot, where dust really hangs. */
function hulkMaterial(k) {
  const m = plateMaterial(k.ctx.tex, 'hulk', { rust: 0.58, side: THREE.DoubleSide }), patch = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => { patch.call(m, sh, r); const a = 'gl_FragColor.rgb = applyFog(gl_FragColor.rgb, vFogWorld);'; if (!sh.fragmentShader.includes(a)) console.warn('hulks: fog hook moved'); sh.fragmentShader = sh.fragmentShader.replace(a, `{ vec3 lit = gl_FragColor.rgb, hazed = applyFog(lit, vFogWorld); float f = fogFactorAt(vFogWorld), thin = 1.0 - pow(max(1.0 - f, 1e-4), mix(0.8, 0.42, smoothstep(0.0, 11.0, vFogWorld.y)));
    gl_FragColor.rgb = mix(lit, (hazed - lit * (1.0 - f)) / max(f, 1e-3), thin); }`); };
  return m;
}

export function horizon(k) {
  const main = k.k, own = k.k = new KitBatch(), add = own.add;
  own.add = (g, key, m, t, rgb) => key === 'sand' ? main.add(g, key, m, t, rgb) : add.call(own, g, 'hulk', m, 1, key === 'rubberK' ? [0.012, 0.012, 0.014] : rgb ?? [t * 0.62, t * 0.40, t * 0.30]);
  HULKS.forEach((s, i) => {
    const y = k.ctx.terrain.heightFar(s.x, s.z) - s.sink, frame = (dx, roll, pitch, dy = 0) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(roll, s.yaw, pitch, 'YXZ')).setPosition(s.x + dx * Math.cos(s.yaw), y + dy, s.z - dx * Math.sin(s.yaw));
    if (!s.broken) { k.xf = frame(0, s.roll, s.pitch); ship(k, s, 0, 1, new RNG(900 + i)); }
    else { k.xf = frame(-2, s.roll, 0.055, -0.4); ship(k, s, 0, s.broken - 0.012, new RNG(900 + i)); k.xf = frame(5, -s.roll * 2.4, -0.045, -0.8); ship(k, s, s.broken + 0.012, 1, new RNG(950 + i)); }
    k.xf = null; drift(k, s, new RNG(40 + i));
  });
  k.k = main; own.build({ hulk: hulkMaterial(k) }, k.group, { cast: false });
}

/** hull lines as fractions: a = 0 stern .. 1 stem, t = 0 keel .. 1 sheer */
function lines({ L, B, D }) {
  const sheer = a => D + 0.030 * L * Math.pow(Math.max(0, (a - 0.5) / 0.5), 2.2) + 0.013 * L * Math.pow(Math.max(0, (0.5 - a) / 0.5), 2.2);
  const deckPlan = a => Math.pow(clamp(1 - Math.pow(Math.max(0, (a - 0.74) / 0.26), 2.4), 0, 1), 0.72) * Math.pow(clamp(1 - Math.pow(Math.max(0, (0.14 - a) / 0.14), 2.2), 0, 1), 0.55);
  const keelPlan = a => Math.pow(clamp(1 - Math.pow(Math.max(0, (a - 0.62) / 0.36), 1.7), 0, 1), 1.0) * Math.pow(clamp(1 - Math.pow(Math.max(0, (0.30 - a) / 0.27), 1.6), 0, 1), 0.9);
  const half = (a, t) => B / 2 * lerp(keelPlan(a), deckPlan(a), smoothstep(t, 0.12, 1)) * Math.pow(clamp(t / 0.2 + 0.02, 0, 1), 0.45);
  const xAt = (a, t) => (a - 0.5) * L + (t - 0.45) * 0.050 * L * Math.pow(Math.max(0, (a - 0.7) / 0.3), 2) - (1 - smoothstep(t, 0.15, 0.62)) * -0.055 * L * Math.pow(Math.max(0, (0.2 - a) / 0.2), 2);
  return { sheer, half, xAt };
}

function ship(k, s, a0, a1, R) {
  const { L, B, D, top } = s, H = lines(s), has = (p, q = p) => p >= a0 && q <= a1, X = a => (a - 0.5) * L, dk = a => H.sheer(a) - 1.05;
  const box = (x0, x1, y0, y1, z0, z1, key, tint) => k.put(projUV(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), 3), key, [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], null, tint);
  const mesh = (pos, uv, idx, key, tint) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); k.put(g, key, [0, 0, 0], null, tint); };
  // shell plating in real strakes: whole plates are missing where the breakers got to it, so the frames and the sky show through
  const nu = Math.round((a1 - a0) * L / 2.1), T = [0, 0.05, 0.13, 0.24, 0.36, 0.48, 0.60, 0.72, 0.86, 1], nt = T.length - 1, cutA = nu ? s.strip : null;
  for (const sd of [-1, 1]) {
    const gone = new Set(); for (let i = 0; i < nu; i++) { const a = a0 + (a1 - a0) * (i + 0.5) / nu, inside = a > cutA[0] && a < cutA[1] && (sd > 0 || R.chance(0.6)), ragged = s.broken && Math.min(Math.abs(a - s.broken), 1) < 0.045; for (let j = 3; j < nt; j++) if ((inside && j < nt - (i % 5 ? 0 : 1) && R.chance(0.86)) || (ragged && R.chance(0.45)) || R.chance(0.006)) gone.add(i * 16 + j); }
    for (const [j0, j1, tint] of [[0, 4, BOOT], [4, nt, top]]) {
      const pos = [], uv = [], idx = [], w = nu + 1;
      for (let j = j0; j <= j1; j++) for (let i = 0; i <= nu; i++) { const a = a0 + (a1 - a0) * i / nu, dent = 1 - 0.012 * Math.abs(Math.sin(i * 1.7 + j * 2.3)); pos.push(H.xAt(a, T[j]), T[j] * H.sheer(a), sd * H.half(a, T[j]) * dent); uv.push(X(a) / 3, T[j] * H.sheer(a) / 3); }
      for (let j = 0; j < j1 - j0; j++) for (let i = 0; i < nu; i++) { if (gone.has(i * 16 + j + j0)) continue; const p = j * w + i, q = p + 1, r = p + w, t = r + 1; sd > 0 ? idx.push(p, q, r, q, t, r) : idx.push(p, r, q, q, r, t); }
      mesh(pos, uv, idx, 'thin', tint);
    }
    for (let i = 0; i < nu; i++) if (gone.has(i * 16 + 5) || gone.has(i * 16 + 6)) { const a = a0 + (a1 - a0) * i / nu; run(k, [0.24, 0.48, 0.72, 1].map(t => [H.xAt(a, t), t * H.sheer(a), sd * (H.half(a, t) - 0.12)]), 0.18, 0.3, 'steelR', 0.3, open); } // frames
    const pts = []; for (let i = 0; i <= 24; i++) { const a = a0 + (a1 - a0) * i / 24; pts.push([H.xAt(a, 1), H.sheer(a) + 0.03, sd * H.half(a, 1)]); } run(k, pts, 0.32, 0.14, 'steelR', 0.35, open); // bulwark rail, the bright line of the sheer
  }
  const cap = (p, q, up, key, tint, n = 14) => { const pos = [], uv = [], idx = []; for (let i = 0; i <= n; i++) { const a = lerp(p, q, i / n); for (const sd of [-1, 1]) { const w = H.half(a, 0.97) - 0.05; pos.push(H.xAt(a, 1), up(a), sd * w); uv.push(X(a) / 3, sd * w / 3); } } for (let i = 0; i < n; i++) { const c = i * 2; idx.push(c, c + 1, c + 2, c + 1, c + 3, c + 2); } mesh(pos, uv, idx, 'thin', tint); };
  cap(a0, a1, dk, 'steelR', RUSTY, 24);
  // raised islands: forecastle, bridge deck, poop. Their sides carry the hull's flare up one more deck
  const island = (p, q, h, tint = top) => {
    if (!has(p, q)) return; const n = Math.max(6, Math.round((q - p) * 60));
    for (const sd of [-1, 1]) { const pos = [], uv = [], idx = []; for (let i = 0; i <= n; i++) { const a = lerp(p, q, i / n); for (const e of [0, 1]) { const w = H.half(a, 1) + e * h * 0.10 * smoothstep(a, 0.75, 0.97); pos.push(H.xAt(a, 1) + e * h * 0.4 * smoothstep(a, 0.85, 1), H.sheer(a) + e * h, sd * w); uv.push(X(a) / 3, e * h / 3); } } for (let i = 0; i < n; i++) { const c = i * 2; sd > 0 ? idx.push(c, c + 2, c + 1, c + 1, c + 2, c + 3) : idx.push(c, c + 1, c + 2, c + 1, c + 3, c + 2); } mesh(pos, uv, idx, 'thin', tint); }
    cap(p, q, a => H.sheer(a) + h - 0.06, 'thin', RUSTY, n); for (const a of [p, q]) if (a > 0.02 && a < 0.98) { const w = H.half(a, 1); box(X(a) - 0.06, X(a) + 0.06, dk(a), H.sheer(a) + h, -w, w, 'steelP', WHITE); }
    for (const sd of [-1, 1]) { const f = a => [H.xAt(a, 1) + h * 0.4 * smoothstep(a, 0.85, 1), H.sheer(a) + h, sd * (H.half(a, 1) - 0.1)]; for (let i = 0; i < 5; i++) if (R.chance(0.75)) handrail(k, [f(lerp(p, q, i / 5)), f(lerp(p, q, (i + 1) / 5))], 'steelR', 0.4, { h: 1.1, r: 0.09, every: 3 }); }
  };
  // a deckhouse storey: walls set in under a deck that oversails them, a row of windows or ports, some broken in
  const storey = (x0, x1, y, h, w, tint, { win = 1.7, over = 0.9, front = false } = {}) => {
    box(x0, x1, y, y + h, -w, w, 'steelP', tint); box(x0 - over * 0.5, x1 + over, y + h, y + h + 0.16, -w - over, w + over, 'steelR', 0.42);
    const v = y + h * 0.58; for (const sd of [-1, 1]) { for (let x = x0 + 1; x < x1 - 0.6; x += win) if (R.chance(0.85)) box(x, x + (front ? 1.1 : 0.6), v - 0.35, v + 0.4, Math.min(sd * w, sd * (w + 0.05)), Math.max(sd * w, sd * (w + 0.05)), 'rubberK', 1); for (let x = x0; x <= x1; x += 3.4) strut(k, [x, y, sd * (w + over - 0.1)], [x, y + h, sd * (w + over - 0.1)], 0.12, 0.12, 'steelR', 0.4, open); if (R.chance(0.8)) handrail(k, [[x0, y + h + 0.16, sd * (w + over - 0.1)], [x1, y + h + 0.16, sd * (w + over - 0.1)]], 'steelR', 0.45, { h: 1.1, r: 0.08, every: 2.6 }); }
    for (let z = -w + 0.5; z < w - 0.8; z += front ? 1.45 : 2.2) if (R.chance(0.9)) box(x1, x1 + 0.05, v - (front ? 0.55 : 0.35), v + 0.45, z, z + (front ? 1.15 : 0.6), 'rubberK', 1);
  };
  const funnel = (x, y, r, h, col) => { const g = cylGeo(r * 0.94, r, h, 18, 3); g.scale(1.35, 1, 1); k.put(g, 'steelP', [x - h * 0.05, y + h / 2, 0], [0, 0, 0.1], col); const b = cylGeo(r * 1.0, r * 1.0, h * 0.2, 18, 3); b.scale(1.35, 1, 1); k.put(b, 'steelP', [x - h * 0.085, y + h * 0.86, 0], [0, 0, 0.1], BLACK); strut(k, [x + r * 1.5, y, 0.6], [x + r * 1.2, y + h * 1.05, 0.6], 0.2, 0.2, 'steelR', 0.4); };
  const boat = (x, y, z) => { const g = new THREE.SphereGeometry(1, 10, 6, 0, 6.2832, Math.PI / 2, Math.PI / 2); k.put(projUV(g.scale(3.4, 1.25, 1.1), 3), 'thin', [x, y + 1.9, z], [0.0, 0, 0], CREAM); for (const e of [-2.2, 2.2]) run(k, [[x + e, y, z * 0.86], [x + e, y + 2.5, z * 0.9], [x + e, y + 3.1, z * 1.04]], 0.18, 0.18, 'steelR', 0.4); };
  // mast with crosstrees, derricks topped or dropped, and the stays that tie the outline together
  const mast = (a, h, { twin = 0, booms = [1, -1], lean = 0 } = {}) => {
    if (!has(a)) return; const x = X(a), y = dk(a), zs = twin ? [-twin, twin] : [0], tp = z => [x + lean * h, y + h, z * 0.9];
    for (const z of zs) { strut(k, [x, y, z], tp(z), 0.62, 0.62, 'steelP', BUFF, { w1: 0.34, d1: 0.34 }); strut(k, [x + lean * h, y + h - 0.2, z], [x + lean * h, y + h * 1.0 + (twin ? 0.6 : 3.2), z], 0.16, 0.16, 'steelR', 0.35); }
    if (twin) strut(k, tp(-twin), tp(twin), 0.5, 0.4, 'steelP', BUFF); else { strut(k, [x + lean * h * 0.72, y + h * 0.72, -1.9], [x + lean * h * 0.72, y + h * 0.72, 1.9], 0.24, 0.24, 'steelP', BUFF); box(x - 1.6, x + 1.6, y, y + 2.6, -2, 2, 'steelP', WHITE); }
    booms.forEach((b, i) => { if (!b) return; const z = (i % 2 ? -1 : 1) * (twin || 1.1), up = Math.abs(b) > 1 ? 0.12 : R.float(0.35, 0.8), len = h * 0.92, e = [x + Math.sign(b) * Math.cos(up) * len, y + 2.2 + Math.sin(up) * len, z + R.float(-1.5, 1.5)]; strut(k, [x + Math.sign(b) * 0.4, y + 2.2, z], e, 0.28, 0.28, 'steelP', BUFF, { w1: 0.18, d1: 0.18 }); strut(k, tp(twin ? z : 0), e, 0.07, 0.07, 'steelR', 0.3, open); });
    for (const sd of [-1, 1]) for (const d of [-2.2, 1.2]) strut(k, [x + lean * h * 0.9, y + h * 0.9, 0], [x + d, dk(a) + 1, sd * (H.half(a, 1) - 0.1)], 0.07, 0.07, 'steelR', 0.3, open);
  };
  const hatch = (p, q) => { if (!has(p, q)) return; const m = (p + q) / 2, w = B * 0.26; box(X(p), X(q), dk(m), dk(m) + 1.3, -w, w, 'steelR', 0.36); for (let i = 0; i < 4; i++) if (R.chance(0.6)) box(lerp(X(p), X(q), i / 4) + 0.1, lerp(X(p), X(q), (i + 1) / 4) - 0.1, dk(m) + 1.3, dk(m) + 1.5, -w - 0.2, w + 0.2, 'steelP', RUSTY); };
  const vent = (a, z, h) => { if (!has(a)) return; const x = X(a), y = dk(a); k.put(cylGeo(0.34, 0.4, h, 8, 3), 'steelP', [x, y + h / 2, z], null, BUFF); k.put(cylGeo(0.75, 0.4, 0.9, 8, 3), 'steelP', [x + 0.3, y + h + 0.2, z], [0, 0, -1.1], BUFF); };
  const anchor = () => { if (has(0.95)) for (const sd of [-1, 1]) box(H.xAt(0.945, 0.8) - 0.7, H.xAt(0.945, 0.8) + 0.7, H.sheer(0.95) * 0.72, H.sheer(0.95) * 0.72 + 1.5, sd * H.half(0.945, 0.74) - 0.3, sd * H.half(0.945, 0.74) + 0.3, 'steelR', 0.2); };
  if (a0 === 0) { // rudder post, rudder and screw: a ship on dry ground shows them
    box(X(0.035), X(0.062), 0.2, D * 0.62, -0.18, 0.18, 'steelR', 0.28); for (let i = 0; i < 4; i++) { const q = i * 1.571 + 0.5; strut(k, [X(0.082), D * 0.27, 0], [X(0.082), D * 0.27 + Math.cos(q) * D * 0.24, Math.sin(q) * D * 0.24], 0.9, 0.14, 'steelR', 0.5, { w1: 0.5, up: [1, 0.3, 0] }); } }
  anchor(); island(0.885, 0.998, 2.5);
  if (has(0.93)) { const f = 0.955; strut(k, [X(f), H.sheer(f) + 2.4, 0], [X(f), H.sheer(f) + 7.4, 0], 0.18, 0.18, 'steelR', 0.35); box(X(0.92) - 1, X(0.92) + 1, H.sheer(0.92) + 2.4, H.sheer(0.92) + 3.5, -1.6, 1.6, 'steelR', 0.3); }
  const w = B * 0.36;
  if (s.kind === 'tramp') {
    island(0.002, 0.10, 2.4); island(0.43, 0.61, 2.4, WHITE); hatch(0.13, 0.22); hatch(0.27, 0.40); hatch(0.64, 0.73); hatch(0.775, 0.86);
    if (has(0.43, 0.6)) { const y = H.sheer(0.52) + 2.4, x0 = X(0.44), x1 = X(0.595), l = x1 - x0; storey(x0 + 0.5, x1 - 1, y, 2.5, w + 0.6, WHITE); storey(x0 + l * 0.42, x1 - 1.6, y + 2.66, 2.5, w * 0.9, WHITE); storey(x0 + l * 0.52, x1 - 2.2, y + 5.32, 2.4, w * 0.72, CREAM, { front: true, over: 1.2 }); box(x1 - 4.4, x1 - 2.4, y + 5.2, y + 6.5, -B * 0.5, B * 0.5, 'steelP', CREAM);
      funnel(x0 + l * 0.27, y + 2.6, 1.75, 7.2, s.top === GREY ? BUFF : [0.36, 0.10, 0.07]); for (const sd of [-1, 1]) if (sd > 0 || R.chance(0.5)) boat(x0 + l * 0.3, y + 2.66, sd * (w + 1.6)); strut(k, [x1 - 5.5, y + 7.8, 0], [x1 - 5.7, y + 14, 0], 0.26, 0.26, 'steelR', 0.35, { w1: 0.12, d1: 0.12 }); strut(k, [x1 - 5.6, y + 11, -1.7], [x1 - 5.6, y + 11, 1.7], 0.12, 0.12, 'steelR', 0.35); }
    if (has(0.02, 0.09)) storey(X(0.03), X(0.085), H.sheer(0.05) + 2.4, 2.3, w * 0.62, WHITE);
    mast(0.245, L * 0.17, { booms: [1, -1, 1.5] }); mast(0.752, L * 0.18, { booms: [1, -1], lean: s.fallen ? 0.42 : 0 }); mast(0.415, L * 0.09, { twin: w * 0.8, booms: [-1, 0] }); mast(0.625, L * 0.09, { twin: w * 0.8, booms: [1, 1.2] });
    for (const a of [0.12, 0.745, 0.63]) for (const z of [-1, 1]) vent(a, z * B * 0.33, 2.6);
  } else if (s.kind === 'coaster') {
    island(0.002, 0.30, 2.3); hatch(0.34, 0.55); hatch(0.62, 0.84); const y = H.sheer(0.15) + 2.3, x0 = X(0.05), x1 = X(0.285);
    storey(x0, x1 - 0.8, y, 2.5, w, WHITE); storey(x0 + 5, x1 - 1.6, y + 2.66, 2.4, w * 0.8, WHITE); storey(x0 + 8, x1 - 2, y + 5.2, 2.3, w * 0.66, CREAM, { front: true, over: 1.1 }); funnel(x0 + 4.4, y + 2.6, 1.3, 5.4, BUFF); boat(x0 + 3.5, y + 2.66, w + 1.1); strut(k, [x0 + 10, y + 7.6, 0], [x0 + 9.8, y + 13, 0], 0.22, 0.22, 'steelR', 0.35, { w1: 0.1, d1: 0.1 });
    mast(0.585, L * 0.2, { booms: [1, -1.4], lean: s.fallen ? -0.3 : 0.02 }); mast(0.865, L * 0.12, { booms: [-1.3] }); for (const z of [-1, 1]) vent(0.32, z * B * 0.3, 2.4);
  } else if (s.kind === 'tanker') {
    island(0.002, 0.27, 2.6); island(0.50, 0.60, 2.4); const y = H.sheer(0.13) + 2.6, x0 = X(0.06), x1 = X(0.25); storey(x0, x1, y, 2.6, w, WHITE); storey(x0 + 4, x1 - 3, y + 2.76, 2.5, w * 0.8, WHITE); funnel(x0 + 7, y + 5.4, 2.0, 7.4, [0.36, 0.10, 0.07]); boat(x0 + 5, y + 2.76, w + 1.4); boat(x0 + 13, y + 2.76, w + 1.4);
    { const v = H.sheer(0.55) + 2.4, p = X(0.51), q = X(0.592); storey(p, q, v, 2.5, w, WHITE); storey(p + 1, q - 0.6, v + 2.66, 2.5, w * 0.86, WHITE); storey(p + 2.4, q - 1, v + 5.32, 2.4, w * 0.66, CREAM, { front: true, over: 1.3 }); box(q - 4, q - 2, v + 5.2, v + 6.5, -B * 0.5, B * 0.5, 'steelP', CREAM); strut(k, [p + 3.4, v + 7.8, 0], [p + 3.1, v + 15, 0], 0.26, 0.26, 'steelR', 0.35, { w1: 0.12, d1: 0.12 }); }
    for (const [p, q] of [[0.27, 0.50], [0.60, 0.885]]) { const h = H.sheer((p + q) / 2) + 2.2; box(X(p), X(q), h, h + 0.14, -0.7, 0.7, 'steelR', 0.35); for (let a = p; a < q; a += 0.022) for (const z of [-0.6, 0.6]) strut(k, [X(a), dk(a), z], [X(a), h, z], 0.14, 0.14, 'steelR', 0.35, open); handrail(k, [[X(p), h + 0.14, 0.65], [X(q), h + 0.14, 0.65]], 'steelR', 0.4, { r: 0.08, every: 3 }); for (const z of [-1.6, -2.1, 1.7]) strut(k, [X(p), dk(p) + 0.8, z], [X(q), dk(q) + 0.8, z], 0.28, 0.28, 'steelR', 0.4); for (let a = p + 0.03; a < q - 0.02; a += 0.045) for (const z of [-1, 1]) k.put(cylGeo(0.9, 0.9, 1.0, 10, 3), 'steelR', [X(a), dk(a) + 0.5, z * B * 0.27], null, 0.36); }
    mast(0.40, L * 0.10, { twin: 2.6, booms: [1, -1.3] }); mast(0.76, L * 0.10, { twin: 2.6, booms: [1.3, 0] });
  } else { // stern trawler and fish factory: high house forward of midships, gantries aft over an open ramp
    island(0.40, 0.72, 2.6, WHITE); hatch(0.76, 0.85); const y = H.sheer(0.56) + 2.6, x0 = X(0.42), x1 = X(0.71); storey(x0 + 6, x1 - 0.8, y, 2.5, w, WHITE); storey(x0 + 11, x1 - 1.6, y + 2.66, 2.5, w * 0.82, WHITE); storey(x0 + 14, x1 - 2.4, y + 5.32, 2.5, w * 0.7, CREAM, { front: true, over: 1.0 }); funnel(x0 + 4.4, y, 1.6, 7.5, NAVY); boat(x0 + 9, y + 2.66, w + 1.3);
    strut(k, [x1 - 6, y + 8, 0], [x1 - 6.4, y + 17, 0], 0.5, 0.5, 'steelR', 0.35, { w1: 0.2, d1: 0.2 }); for (const [d, l] of [[3, 3.2], [6, 2.2]]) strut(k, [x1 - 6.2, y + 8 + d, -l / 2], [x1 - 6.2, y + 8 + d, l / 2], 0.16, 0.16, 'steelR', 0.35);
    for (const [a, h] of [[0.045, 9], [0.27, 12]]) { const x = X(a), q = B * 0.33, b = dk(a); for (const z of [-q, q]) { strut(k, [x, b, z], [x, b + h, z * 0.86], 0.9, 0.9, 'steelP', BUFF, { w1: 0.6, d1: 0.6 }); strut(k, [x + 4.6, b, z], [x, b + h * 0.86, z * 0.86], 0.36, 0.36, 'steelP', BUFF); } strut(k, [x, b + h, -q], [x, b + h, q], 0.9, 0.9, 'steelP', BUFF); for (const z of [-1.8, 1.8]) k.put(cylGeo(0.5, 0.5, 0.3, 10, 3), 'steelR', [x, b + h - 1.1, z], [Math.PI / 2, 0, 0], 0.3); }
    mast(0.80, L * 0.15, { booms: [1, -1.3] });
  }
}

function drift(k, s, R) { // sand banked against her, so she lies in the pan and not on it
  const c = Math.cos(s.yaw), n = Math.sin(s.yaw);
  for (let i = 0; i < 7; i++) { const u = (i / 6 - 0.5) * s.L * 0.98 + R.float(-4, 4), v = (R.chance(0.7) ? 1 : -1) * s.B * R.float(0.42, 0.6), x = s.x + u * c + v * n, z = s.z - u * n + v * c, g = new THREE.SphereGeometry(1, 18, 7, 0, 6.2832, 0, Math.PI / 2), h = R.float(1.6, 3.6); projUV(g.scale(R.float(11, 20), h, R.float(5, 9)), 3); { const q = g.attributes.normal; for (let j = 0; j < q.count; j++) { const m = new THREE.Vector3(q.getX(j) * 0.25, 1, q.getZ(j) * 0.25).normalize(); q.setXYZ(j, m.x, m.y, m.z); } } k.put(g, 'sand', [x, k.ctx.terrain.heightFar(x, z) - 0.7, z], [0, s.yaw + R.float(-0.25, 0.25), 0], 1.15); }
}
