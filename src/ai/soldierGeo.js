// Geometry toolkit for the procedural soldier: patch primitives (lofted cloth tubes, padded rounded boxes,
// ribbons/straps, lathes, extruded profiles) and a builder that merges them into ONE skinned geometry.
// All UVs are in metres; the soldier shader scales them per texture layer, so texel density is consistent.
import * as THREE from 'three';

const _v = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();

// ---------------------------------------------------------------- patches
// A patch is { P: [x,y,z...], N: [...], U: [u,v...], I: [...], W?: per-vertex weights, ring?: per-vertex ring index }
const patch = () => ({ P: [], N: [], U: [], I: [] });

// (cols+1) x (rows+1) vertex grid; fn(i, j) -> [x, y, z, u, v]
export function grid(cols, rows, fn) {
  const g = patch();
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) { const r = fn(i, j); g.P.push(r[0], r[1], r[2]); g.U.push(r[3], r[4]); g.N.push(0, 0, 0); }
  const W = cols + 1;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
    g.I.push(a, b, c, b, d, c);
  }
  g.cols = cols; g.rows = rows;
  return g;
}

// area-weighted smooth normals
export function computeNormals(g) {
  const P = g.P, N = g.N.fill(0);
  for (let t = 0; t < g.I.length; t += 3) {
    const ia = g.I[t] * 3, ib = g.I[t + 1] * 3, ic = g.I[t + 2] * 3;
    _a.set(P[ib] - P[ia], P[ib + 1] - P[ia + 1], P[ib + 2] - P[ia + 2]);
    _b.set(P[ic] - P[ia], P[ic + 1] - P[ia + 1], P[ic + 2] - P[ia + 2]);
    _c.crossVectors(_a, _b);
    for (const k of [ia, ib, ic]) { N[k] += _c.x; N[k + 1] += _c.y; N[k + 2] += _c.z; }
  }
  for (let k = 0; k < N.length; k += 3) { _v.set(N[k], N[k + 1], N[k + 2]).normalize(); N[k] = _v.x; N[k + 1] = _v.y; N[k + 2] = _v.z; }
  return g;
}

// grids that wrap in u: share normals across the duplicated seam column
function weldSeamU(g) {
  const W = g.cols + 1;
  for (let j = 0; j <= g.rows; j++) {
    const a = (j * W) * 3, b = (j * W + g.cols) * 3;
    _v.set(g.N[a] + g.N[b], g.N[a + 1] + g.N[b + 1], g.N[a + 2] + g.N[b + 2]).normalize();
    g.N[a] = g.N[b] = _v.x; g.N[a + 1] = g.N[b + 1] = _v.y; g.N[a + 2] = g.N[b + 2] = _v.z;
  }
}

// flip triangle winding if the patch's faces mostly point toward centerOf(vertexIndex) rather than away
export function orient(g, centerOf) {
  let s = 0;
  const P = g.P;
  for (let t = 0; t < g.I.length; t += 3) {
    const ia = g.I[t] * 3, ib = g.I[t + 1] * 3, ic = g.I[t + 2] * 3;
    _a.set(P[ib] - P[ia], P[ib + 1] - P[ia + 1], P[ib + 2] - P[ia + 2]);
    _b.set(P[ic] - P[ia], P[ic + 1] - P[ia + 1], P[ic + 2] - P[ia + 2]);
    _c.crossVectors(_a, _b);
    const ctr = centerOf(g.I[t]);
    s += _c.x * (P[ia] - ctr.x) + _c.y * (P[ia + 1] - ctr.y) + _c.z * (P[ia + 2] - ctr.z);
  }
  if (s < 0) for (let t = 0; t < g.I.length; t += 3) { const k = g.I[t + 1]; g.I[t + 1] = g.I[t + 2]; g.I[t + 2] = k; }
  return g;
}

// ---------------------------------------------------------------- loft
// Generalised cylinder through rings. ring = { c, ax, az, rx, rzF, rzB?, n?, w? }.
//   theta = 0 points along +ax, theta = pi/2 along +az ("front"). n is the superellipse exponent (2 = ellipse).
//   shape(theta, ring, j) returns a radial multiplier (cloth folds, noses, glutes...).
export function loft(rings, seg, shape = null) {
  let perim = 0, vlen = [0];
  for (const r of rings) perim = Math.max(perim, Math.PI * (r.rx + (r.rzF + (r.rzB ?? r.rzF)) / 2));
  for (let j = 1; j < rings.length; j++) vlen.push(vlen[j - 1] + rings[j].c.distanceTo(rings[j - 1].c) + 1e-4);
  const g = grid(seg, rings.length - 1, (i, j) => {
    const r = rings[j], th = (i / seg) * Math.PI * 2;
    const cs = Math.cos(th), sn = Math.sin(th), e = 2 / (r.n ?? 2);
    const px = Math.sign(cs) * Math.pow(Math.abs(cs), e), pz = Math.sign(sn) * Math.pow(Math.abs(sn), e);
    const m = shape ? shape(th, r, j) : 1;
    const rz = sn >= 0 ? r.rzF : (r.rzB ?? r.rzF);
    return [
      r.c.x + (r.ax.x * px * r.rx + r.az.x * pz * rz) * m,
      r.c.y + (r.ax.y * px * r.rx + r.az.y * pz * rz) * m,
      r.c.z + (r.ax.z * px * r.rx + r.az.z * pz * rz) * m,
      (i / seg) * perim, vlen[j],
    ];
  });
  orient(g, vi => rings[Math.floor(vi / (seg + 1))].c);
  computeNormals(g); weldSeamU(g);
  g.ring = []; for (let j = 0; j < rings.length; j++) for (let i = 0; i <= seg; i++) g.ring.push(j);
  g.rings = rings;
  return g;
}

// cloth thickness: fold the open end of a ring list back inside itself (cuffs, hems, collars)
export function lip(rings, atEnd, thick = 0.005, depth = 0.025) {
  const r0 = atEnd ? rings[rings.length - 1] : rings[0], r1 = atEnd ? rings[rings.length - 2] : rings[1];
  const back = _v.copy(r1.c).sub(r0.c).normalize().clone();
  const sh = (r, k, d) => ({ ...r, c: r.c.clone().addScaledVector(back, d), rx: Math.max(0.002, r.rx - k), rzF: Math.max(0.002, r.rzF - k), rzB: Math.max(0.002, (r.rzB ?? r.rzF) - k), lip: true });
  const extra = [sh(r0, thick * 0.6, thick * 0.4), sh(r0, thick, depth)];
  return atEnd ? [...rings, ...extra] : [...extra.reverse(), ...rings];
}

// rings that follow a polyline/curve. opts: r | rx/rz (numbers or fn(t)), n, up (Vector3 or fn(t)) defines the rz direction.
export function tube(points, seg, opts = {}) {
  const N = points.length, rings = [];
  for (let j = 0; j < N; j++) {
    const t = j / (N - 1);
    const T = _a.copy(points[Math.min(N - 1, j + 1)]).sub(points[Math.max(0, j - 1)]).normalize().clone();
    const up = typeof opts.up === 'function' ? opts.up(t) : (opts.up || new THREE.Vector3(0, 1, 0));
    let ax = new THREE.Vector3().crossVectors(T, up);
    if (ax.lengthSq() < 1e-8) ax.set(1, 0, 0).cross(T);
    ax.normalize();
    const az = new THREE.Vector3().crossVectors(ax, T).normalize();
    const val = (k, d) => (typeof opts[k] === 'function' ? opts[k](t) : (opts[k] ?? d));
    const rx = val('rx', val('r', 0.01)), rz = val('rz', val('r', 0.01));
    rings.push({ c: points[j].clone(), ax, az, rx, rzF: rz, rzB: rz, n: opts.n ?? 2, w: opts.w });
  }
  if (opts.capStart) rings.unshift({ ...rings[0], c: rings[0].c.clone().addScaledVector(_b.copy(rings[0].c).sub(rings[1].c).normalize(), opts.capStart), rx: 0.0005, rzF: 0.0005, rzB: 0.0005 });
  if (opts.capEnd) { const l = rings[rings.length - 1], p = rings[rings.length - 2]; rings.push({ ...l, c: l.c.clone().addScaledVector(_b.copy(l.c).sub(p.c).normalize(), opts.capEnd), rx: 0.0005, rzF: 0.0005, rzB: 0.0005 }); }
  return loft(rings, seg, opts.shape || null);
}

export const curve = (pts, n, closed = false) => new THREE.CatmullRomCurve3(pts.map(p => (p.isVector3 ? p : new THREE.Vector3(...p))), closed, 'centripetal').getPoints(n);

// surface of revolution around +Y; profile = [[r, y], ...] (bottom -> top). sx/sz squash the section.
export function lathe(profile, seg, o = {}) {
  const rings = profile.map(([r, y]) => ({ c: new THREE.Vector3(0, y, 0), ax: new THREE.Vector3(1, 0, 0), az: new THREE.Vector3(0, 0, -1), rx: r * (o.sx ?? 1), rzF: r * (o.sz ?? 1), rzB: r * (o.sz ?? 1), n: o.n ?? 2 }));
  return loft(rings, seg, o.shape || null);
}

// ---------------------------------------------------------------- soft (rounded, padded) box
// r: edge radius, k: rounding steps, m: interior steps, puff: [x,y,z] bulge of each face pair (padded nylon),
// bendZ: z += bendZ*x^2 (wrap around a vertical axis), bendX: x += bendX*z^2.
export function softBox(w, h, d, o = {}) {
  const hx = w / 2, hy = h / 2, hz = d / 2;
  const r = Math.min(o.r ?? 0.008, hx * 0.95, hy * 0.95, hz * 0.95);
  const k = o.k ?? 2, m = o.m ?? 1;
  const inner = [hx - r, hy - r, hz - r], half = [hx, hy, hz];
  const puff = o.puff || [0, 0, 0];
  const samples = (a, ai) => {
    const s = [];
    for (let i = 0; i <= k; i++) s.push(-ai - r * Math.cos((Math.PI / 2) * (i / k)));
    for (let i = 1; i <= m; i++) s.push(-ai + (2 * ai * i) / (m + 1));
    for (let i = k; i >= 0; i--) s.push(ai + r * Math.cos((Math.PI / 2) * (i / k)));
    return s;
  };
  const S = [samples(hx, inner[0]), samples(hy, inner[1]), samples(hz, inner[2])];
  const out = patch();
  const faces = [[0, 1, 2], [0, -1, 2], [1, 1, 0], [1, -1, 0], [2, 1, 0], [2, -1, 0]]; // [normal axis, sign, u axis]
  const q = [0, 0, 0], p = [0, 0, 0], n = [0, 0, 0];
  for (const [na, sg, ua] of faces) {
    const va = 3 - na - ua;
    const su = S[ua], sv = S[va];
    const base = out.P.length / 3;
    const g = grid(su.length - 1, sv.length - 1, (i, j) => [0, 0, 0, 0, 0]);
    g.P = []; g.N = []; g.U = [];
    for (let j = 0; j < sv.length; j++) for (let i = 0; i < su.length; i++) {
      q[na] = sg * half[na]; q[ua] = su[i]; q[va] = sv[j];
      let lsq = 0;
      for (let c = 0; c < 3; c++) { const cl = Math.max(-inner[c], Math.min(inner[c], q[c])); n[c] = q[c] - cl; p[c] = cl; lsq += n[c] * n[c]; }
      const l = Math.sqrt(lsq) || 1;
      for (let c = 0; c < 3; c++) { n[c] /= l; p[c] += n[c] * r; }
      // padding bulge on the face interior
      const fu = 1 - (su[i] / half[ua]) ** 2, fv = 1 - (sv[j] / half[va]) ** 2;
      const pf = puff[na] * Math.max(0, fu) * Math.max(0, fv);
      if (pf > 0) {
        p[na] += sg * pf;
        const du = puff[na] * (-2 * su[i] / half[ua] ** 2) * Math.max(0, fv), dv = puff[na] * (-2 * sv[j] / half[va] ** 2) * Math.max(0, fu);
        const interior = Math.abs(su[i]) <= inner[ua] + 1e-6 && Math.abs(sv[j]) <= inner[va] + 1e-6;
        if (interior) { n[ua] -= du * sg * sg; n[va] -= dv * sg * sg; n[na] = sg; const nl = Math.hypot(n[0], n[1], n[2]); n[0] /= nl; n[1] /= nl; n[2] /= nl; }
      }
      g.P.push(p[0], p[1], p[2]); g.N.push(n[0], n[1], n[2]); g.U.push(su[i] + na * 0.37, sv[j] + sg * 0.21);
    }
    orient(g, () => _v.set(0, 0, 0));
    out.P.push(...g.P); out.N.push(...g.N); out.U.push(...g.U);
    for (const ix of g.I) out.I.push(ix + base);
  }
  if (o.bendZ) bend(out, 2, 0, o.bendZ);
  if (o.bendX) bend(out, 0, 2, o.bendX);
  if (o.bendY) bend(out, 1, 0, o.bendY);
  if (o.taper) { // narrow the top (+y) by factor taper in x
    for (let i = 0; i < out.P.length; i += 3) { const t = (out.P[i + 1] / hy) * 0.5 + 0.5; out.P[i] *= 1 - o.taper * t; }
  }
  return out;
}

// p[a] += kk * p[b]^2 with the matching normal transform (J^-T)
export function bend(g, a, b, kk) {
  for (let i = 0; i < g.P.length; i += 3) {
    const x = g.P[i + b];
    g.P[i + a] += kk * x * x;
    const nb = g.N[i + b] - 2 * kk * x * g.N[i + a];
    g.N[i + b] = nb;
    _v.set(g.N[i], g.N[i + 1], g.N[i + 2]).normalize(); g.N[i] = _v.x; g.N[i + 1] = _v.y; g.N[i + 2] = _v.z;
  }
  return g;
}

// side-profile extrusion: pts = [[z, y], ...] (z rearward positive), thickness along x
export function profile(pts, thick, bevel = 0.003, curveSegs = 3) {
  const s = new THREE.Shape();
  pts.forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y)));
  const geo = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.001, thick - bevel * 2), bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: curveSegs });
  const g = fromGeometry(geo);
  // shape (x, y, z) -> model (z - t/2, y, x): a reflection, so flip the winding
  const t = thick - bevel * 2;
  for (let i = 0; i < g.P.length; i += 3) { const x = g.P[i], z = g.P[i + 2]; g.P[i] = z - t / 2; g.P[i + 2] = x; const nx = g.N[i], nz = g.N[i + 2]; g.N[i] = nz; g.N[i + 2] = nx; }
  for (let i = 0; i < g.I.length; i += 3) { const k = g.I[i + 1]; g.I[i + 1] = g.I[i + 2]; g.I[i + 2] = k; }
  return g;
}

export function fromGeometry(geo) {
  const g = patch();
  const p = geo.attributes.position, n = geo.attributes.normal, uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) { g.P.push(p.getX(i), p.getY(i), p.getZ(i)); g.N.push(n.getX(i), n.getY(i), n.getZ(i)); g.U.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0); }
  if (geo.index) for (let i = 0; i < geo.index.count; i++) g.I.push(geo.index.getX(i));
  else for (let i = 0; i < p.count; i++) g.I.push(i);
  return g;
}

// ---------------------------------------------------------------- builder
// Style: { l: texture layer, c: [r,g,b] vertex tint, r: roughness multiplier, t: tint group, e: emissive }
export class SkinBuilder {
  constructor(boneIndex, bindWorld) {
    this.boneIndex = boneIndex; this.bindWorld = bindWorld;
    this.P = []; this.N = []; this.U = []; this.C = []; this.M = []; this.SI = []; this.SW = []; this.I = [];
    this.occ = [];
  }
  // add a patch. opts: bone (rigid) | weights per ring, xf (Matrix4 in bone-local or model space), mirror (swap R/L)
  add(g, st, opts = {}) {
    const mir = !!opts.mirror;
    const nm = n => (mir ? n.replace(/R$/, 'L') : n);
    const M = new THREE.Matrix4();
    if (opts.bone) M.copy(this.bindWorld[nm(opts.bone)]);
    if (opts.xf) M.multiply(opts.xf);
    if (mir) {
      // build in right-side bone space, then mirror the result across x = 0
      const base = new THREE.Matrix4();
      if (opts.bone) base.copy(this.bindWorld[opts.bone]);
      if (opts.xf) base.multiply(opts.xf);
      M.makeScale(-1, 1, 1).multiply(base);
    }
    const NM = new THREE.Matrix3().getNormalMatrix(M);
    const flip = M.determinant() < 0;
    const base = this.P.length / 3;
    const rigid = opts.bone ? [[this.boneIndex[nm(opts.bone)], 1]] : null;
    const c = st.c || [1, 1, 1];
    for (let i = 0; i < g.P.length / 3; i++) {
      _v.set(g.P[i * 3], g.P[i * 3 + 1], g.P[i * 3 + 2]).applyMatrix4(M);
      this.P.push(_v.x, _v.y, _v.z);
      _a.set(g.N[i * 3], g.N[i * 3 + 1], g.N[i * 3 + 2]).applyMatrix3(NM).normalize();
      this.N.push(_a.x, _a.y, _a.z);
      this.U.push(g.U[i * 2] * (st.uv ?? 1), g.U[i * 2 + 1] * (st.uv ?? 1));
      this.C.push(c[0], c[1], c[2]);
      this.M.push(st.l, st.r ?? 1, st.t ?? 0, st.e ?? 0);
      let w = rigid;
      if (!w) {
        const rw = opts.weights || (g.ring && g.rings[g.ring[i]].w) || (opts.weightFn && opts.weightFn(_v));
        w = rw.map(([n, k]) => [this.boneIndex[nm(n)], k]);
      }
      let sum = 0; for (const e of w) sum += e[1];
      for (let k = 0; k < 4; k++) { this.SI.push(w[k] ? w[k][0] : 0); this.SW.push(w[k] ? w[k][1] / sum : 0); }
    }
    for (let t = 0; t < g.I.length; t += 3) {
      if (flip) this.I.push(base + g.I[t], base + g.I[t + 2], base + g.I[t + 1]);
      else this.I.push(base + g.I[t], base + g.I[t + 1], base + g.I[t + 2]);
    }
    return this;
  }
  // analytic occluder for baked vertex AO: sphere (a) or capsule (a-b), in model space
  occluder(a, b, r, k = 1) { this.occ.push({ a: a.clone(), b: (b || a).clone(), r, k }); }

  bakeAO(strength = 0.8) {
    const seg = new THREE.Vector3(), cp = new THREE.Vector3(), p = new THREE.Vector3(), n = new THREE.Vector3();
    for (let i = 0; i < this.P.length / 3; i++) {
      p.set(this.P[i * 3], this.P[i * 3 + 1], this.P[i * 3 + 2]); n.set(this.N[i * 3], this.N[i * 3 + 1], this.N[i * 3 + 2]);
      let occ = 0;
      for (const o of this.occ) {
        seg.subVectors(o.b, o.a);
        const L2 = seg.lengthSq();
        const t = L2 > 0 ? Math.max(0, Math.min(1, _v.subVectors(p, o.a).dot(seg) / L2)) : 0;
        cp.copy(o.a).addScaledVector(seg, t);
        _v.subVectors(cp, p); const d = _v.length();
        if (d < 1e-4) continue;
        const cosT = n.dot(_v) / d;
        if (cosT <= 0) continue;
        const dd = Math.max(d, o.r * 1.05);
        occ += o.k * cosT * (o.r * o.r) / (dd * dd);
      }
      const ao = Math.max(0.3, 1 - strength * Math.min(1, occ));
      this.C[i * 3] *= ao; this.C[i * 3 + 1] *= ao; this.C[i * 3 + 2] *= ao;
    }
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.N, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.U, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.C, 3));
    g.setAttribute('aMat', new THREE.Float32BufferAttribute(this.M, 4));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.SI, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.SW, 4));
    g.setIndex(this.I);
    g.computeBoundingSphere();
    return g;
  }
}

// helpers
export const xf = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(s, s, s));
export const gauss = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));
export const V = (x, y, z) => new THREE.Vector3(x, y, z);
export const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Catmull-Rom through table rows (first column = parameter, ascending); returns interpolated row
export function sampleRows(rows, s) {
  let k = 0;
  while (k < rows.length - 2 && s > rows[k + 1][0]) k++;
  const r0 = rows[Math.max(0, k - 1)], r1 = rows[k], r2 = rows[k + 1], r3 = rows[Math.min(rows.length - 1, k + 2)];
  const t = Math.max(0, Math.min(1, (s - r1[0]) / (r2[0] - r1[0] || 1)));
  const t2 = t * t, t3 = t2 * t;
  return r1.map((_, c) => 0.5 * ((2 * r1[c]) + (-r0[c] + r2[c]) * t + (2 * r0[c] - 5 * r1[c] + 4 * r2[c] - r3[c]) * t2 + (-r0[c] + 3 * r1[c] - 3 * r2[c] + r3[c]) * t3));
}
