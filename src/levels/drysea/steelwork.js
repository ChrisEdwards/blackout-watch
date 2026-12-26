// Steelwork shared by the crane, the boats and the hulks: straight members at 12 triangles instead of `bar`'s 108, box
// lattices, handrails, caged ladders, and painted marks (letters, numbers, hazard stripes) from one texture in one draw.
import * as THREE from 'three';
import { RNG } from '../../core/noise.js';
import { patchMaterial } from '../../render/shared.js';

const V = a => new THREE.Vector3(...a), lerp = THREE.MathUtils.lerp;
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** straight, square-edged member from a to b, w x d, may taper to w1 x d1. `up` is where the d side faces. caps: false when the ends are buried */
export function strut(k, a, b, w, d = w, key = 'steelP', tint = 0.45, { w1 = w, d1 = d, up = [0, 1, 0], caps = true, grain = null } = {}) {
  const A = V(a), y = V(b).sub(A), L = y.length(); y.divideScalar(L);
  let z = V(up); if (Math.abs(z.dot(y)) > 0.96) z = Math.abs(y.x) > 0.8 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
  const x = new THREE.Vector3().crossVectors(y, z).normalize(); z.crossVectors(x, y);
  const g = new THREE.BoxGeometry(1, 1, 1), p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) + 0.5, X = p.getX(i) * lerp(w, w1, t), Z = p.getZ(i) * lerp(d, d1, t), f = i >> 2;
    p.setXYZ(i, X, t * L, Z); uv.setXY(i, (f < 2 ? Z : X) / 3, (f === 2 || f === 3 ? Z : t * L) / 3);
  }
  const timber = key === 'wood' || key === 'board', J = k.k.jitter;   // timber: one board per face, grain along it, unbroken from one piece of a run to the next
  if (timber) { const [n, v0] = grain ?? [Math.abs(Math.round((a[0] * 7.1 + a[1] * 13.7 + a[2] * 5.3 + b[0] * 3.9) * 10)), 0]; for (let i = 0; i < p.count; i++) { const f = i >> 2, q = (f < 2 ? p.getZ(i) / Math.max(d, d1) : p.getX(i) / Math.max(w, w1)) + 0.5; uv.setXY(i, ((n + f * 3) % 8 + 0.08 + 0.84 * q) / 8, (v0 + p.getY(i)) / 3.4 + n * 0.37); } }
  if (!caps) { const ix = [...g.index.array]; ix.splice(12, 12); g.setIndex(ix); }
  g.computeVertexNormals(); g.applyMatrix4(new THREE.Matrix4().makeBasis(x, y, z).setPosition(A)); k.k.jitter = J && !timber; k.put(g, key, [0, 0, 0], null, tint); k.k.jitter = J;
}
/** the same member through several points */
export function run(k, pts, w, d, key, tint, o) { const n = Math.abs(Math.round(pts[0][1] * 31 + pts[0][2] * 17)); for (let i = 0, v = 0; i + 1 < pts.length; i++) { strut(k, pts[i], pts[i + 1], w, d, key, tint, { ...o, grain: [n, v] }); v += Math.hypot(...pts[i].map((q, j) => pts[i + 1][j] - q)); } }

/** four-chord lattice from a to b in the local x-y plane (z is across). size(t) gives [width across, depth] */
export function lattice(k, a, b, n, size, chord, brace, key, tint) {
  const A = V(a), ax = V(b).sub(A), L = ax.length(); ax.divideScalar(L); const nm = new THREE.Vector3(-ax.y, ax.x, 0).normalize();
  const at = (t, s, q) => { const [w, d] = size(t); return [A.x + ax.x * L * t + nm.x * q * d / 2, A.y + ax.y * L * t + nm.y * q * d / 2, s * w / 2]; };
  for (let i = 0; i < n; i++) {
    const t = i / n, u = (i + 1) / n, z = i % 2 ? 1 : -1, o = { caps: false };
    for (const s of [-1, 1]) for (const q of [-1, 1]) strut(k, at(t, s, q), at(u, s, q), chord, chord, key, tint, o);
    for (const s of [-1, 1]) { strut(k, at(t, s, z), at(u, s, -z), brace, brace, key, tint, o); strut(k, at(u, s, -1), at(u, s, 1), brace, brace, key, tint, o); }
    for (const q of [-1, 1]) { strut(k, at(t, z * q, q), at(u, -z * q, q), brace, brace, key, tint, o); strut(k, at(u, -1, q), at(u, 1, q), brace, brace, key, tint, o); }
  }
  return at;
}

/** handrail through points, looks only (nothing you can reach) */
export function handrail(k, pts, key, tint, { h = 1.05, r = 0.05, every = 1.3 } = {}) {
  const up = (p, d) => [p[0], p[1] + d, p[2]];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], n = Math.max(1, Math.round(V(a).distanceTo(V(b)) / every)), o = { caps: false };
    for (const q of [h, h * 0.52]) strut(k, up(a, q), up(b, q), r, r, key, tint, o);
    for (let j = 0; j <= n; j++) { const p = mix3(a, b, j / n); strut(k, p, up(p, h), r, r, key, tint, o); }
  }
}

/** ladder from a to b, standing off along `out`; hoops from `cage` metres up */
export function ladder(k, a, b, out, key, tint, { w = 0.42, cage = 99, step = 0.3 } = {}) {
  const A = V(a), y = V(b).sub(A), L = y.length(); y.divideScalar(L); const O = V(out).normalize(), s = new THREE.Vector3().crossVectors(y, O).normalize();
  const at = (t, q, o = 0) => A.clone().addScaledVector(y, t).addScaledVector(s, q).addScaledVector(O, o).toArray(), c = { caps: false };
  for (const q of [-w / 2, w / 2]) strut(k, at(0, q), at(L, q), 0.06, 0.03, key, tint, c);
  for (let t = step; t < L; t += step) strut(k, at(t, -w / 2), at(t, w / 2), 0.028, 0.028, key, tint, c);
  const ring = [0, 1, 2, 3, 4, 5].map(i => i / 5 * Math.PI), hoop = (t, i) => at(t, Math.cos(ring[i]) * 0.36, 0.06 + Math.sin(ring[i]) * 0.66);
  for (let t = cage; t < L + 0.1; t += 0.9) for (let i = 0; i < 5; i++) strut(k, hoop(t, i), hoop(t, i + 1), 0.045, 0.02, key, tint, c);
  if (cage < L) for (const i of [1, 2, 3, 4]) strut(k, hoop(cage, i), hoop(L, i), 0.03, 0.02, key, tint, c);
}

/** Painted marks: every text and stripe of one prop shares a texture and a draw call. A mark is laid on a surface given by
 *  at(s, t) -> [x, y, z], s left to right and t bottom to top as you read it, so it can follow a curved hull. */
export class Marks {
  constructor(seed = 5) {
    this.cv = document.createElement('canvas'); this.cv.width = this.cv.height = 1024; this.c = this.cv.getContext('2d'); this.R = new RNG(seed);
    this.x = this.y = this.row = 0; this.cells = new Map(); this.pos = []; this.uv = []; this.idx = [];
  }
  cell(text, w, h, color, wear, px) {
    const id = `${text}|${color}|${(w / h).toFixed(1)}`; if (this.cells.has(id)) return this.cells.get(id);
    const { c, R } = this, H = px, W = Math.min(1000, Math.round(H * w / h)); if (this.x + W > 1020) { this.x = 0; this.y += this.row + 6; this.row = 0; }
    const x = this.x + 2, y = this.y + 2; this.x += W + 6; this.row = Math.max(this.row, H); if (y + H > 1024) console.warn('marks: sheet full', text);
    c.save(); c.beginPath(); c.rect(x, y, W, H); c.clip(); c.globalCompositeOperation = 'source-over';
    if (text === '///') { c.fillStyle = '#c9b98c'; c.fillRect(x, y, W, H); c.fillStyle = '#1b1a17'; for (let i = -4; i < W / 48 + 2; i += 2) { c.beginPath(); c.moveTo(x + i * 48, y + H); c.lineTo(x + i * 48 + 48, y + H); c.lineTo(x + i * 48 + 48 + H, y); c.lineTo(x + i * 48 + H, y); c.fill(); } }
    else { c.fillStyle = color; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `bold ${H * 0.98}px "Arial Narrow", Impact, sans-serif`; c.translate(x + W / 2, y + H * 0.55); c.scale(Math.min(1.6, W * 0.97 / c.measureText(text).width), 1); c.fillText(text, 0, 0); c.setTransform(1, 0, 0, 1, 0, 0); }
    c.globalCompositeOperation = 'destination-out'; // lost in flakes that gather, not evenly
    for (let i = 0; i < W * H / 9000 * wear * 12; i++) { const X = x + R.float(0, W), Y = y + R.float(0, H), r = R.float(6, 26); for (let j = 0; j < 16; j++) { c.globalAlpha = R.float(0.4, 1); c.beginPath(); c.ellipse(X + R.float(-r, r) * R.float(0, 1), Y + R.float(-r, r) * R.float(0, 1), R.float(1, 5), R.float(1, 4), R.float(0, 3), 0, 7); c.fill(); } }
    c.restore(); const q = [x / 1024, 1 - (y + H) / 1024, (x + W) / 1024, 1 - y / 1024]; this.cells.set(id, q); return q;
  }
  add(k, text, w, h, at, { color = '#e6dfcb', wear = 0.5, n = 1, px = text === '///' ? 96 : 150 } = {}) {
    const [u0, v0, u1, v1] = this.cell(text, w, h, color, wear, px), o = this.pos.length / 3, p = new THREE.Vector3();
    for (let j = 0; j < 2; j++) for (let i = 0; i <= n; i++) { p.set(...at(i / n, j)); if (k.xf) p.applyMatrix4(k.xf); this.pos.push(p.x, p.y, p.z); this.uv.push(lerp(u0, u1, i / n), j ? v1 : v0); }
    for (let i = 0; i < n; i++) { const a = o + i, b = a + 1, c = a + n + 1, d = c + 1; this.idx.push(a, b, d, a, d, c); }
  }
  /** a flat mark: centre, the direction it reads in, and up */
  flat(k, text, w, h, [x, y, z], [rx, ry, rz], o = {}, up = [0, 1, 0]) { this.add(k, text, w, h, (s, t) => { const a = (s - 0.5) * w, b = (t - 0.5) * h; return [x + rx * a + up[0] * b, y + ry * a + up[1] * b, z + rz * a + up[2] * b]; }, o); }
  build(k) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2)); g.setIndex(this.idx); g.computeVertexNormals();
    const t = new THREE.CanvasTexture(this.cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    const m = new THREE.Mesh(g, patchMaterial(new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, depthWrite: false }), { key: 'sign', wet: 0 }));
    m.receiveShadow = true; k.group.add(m);
  }
}
