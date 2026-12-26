// Road vehicles, built in code on real machines and driven by a real suspension model.
//
//  • Toyota Hilux 1989-97 (N80/N90 regular cab, long bed, 4WD), the classic "technical", measured off a
//    general-arrangement drawing: 2,850 mm wheelbase, 1,430 mm track, 31x10.5 R15 tyres on pressed-steel
//    wheels, body 4.9 x 1.69 m. Flat nose with rectangular lamps and a chrome bumper, upright screen, wide
//    C-pillar, a 2 m bed with wheel tubs and a drop tailgate on its hinge, roll bar, tubular bull bar, solid
//    rear axle on leaf springs, independent front with live control arms.
//  • Kenworth W900 day cab tractor (long nose, tall chrome grille, fender-mounted rectangular lamps,
//    vertical chrome air cleaners, twin stacks, west-coast mirrors, polished tanks) pulling a DOT-406
//    aluminium fuel tank trailer: elliptical barrel with dished heads, rollover rings, top walkway and
//    rails, domed manhole lids, hose tubes, valve manifold, landing gear, ICC bumper, DOT-C2
//    conspicuity tape and UN 1203 / Class 3 placards.
//
// Technique
//  • Bodies are extruded side profiles (wheel arches cut into the outline) whose normals are smoothed
//    within a crease angle and then deformed (tumblehome, plan-view nose taper, hood / roof crown) with
//    the normals carried through the deformation's inverse-transpose Jacobian, so glossy clearcoat
//    reflections stay clean. Parts are merged per material: a whole truck is a handful of draw calls.
//  • One weathering shader on every painted / plastic / metal part, in vehicle space: panel gaps, road
//    mud that rises to a ragged line and climbs the wheel arches, splatter above it, dust on upward
//    faces, rain streaks, rust (wreck) and fire charring (destroyed tanker). Clearcoat dies under mud.
//  • VehicleRig: raycast suspension in the style of Bullet's btRaycastVehicle / Unity's WheelCollider.
//    Each wheel probes the terrain, a spring + damper + bump stop pushes on a sprung body with heave,
//    pitch and roll, and longitudinal / lateral acceleration transfers load (nose dive under braking,
//    squat on throttle, body roll in turns). Fixed 240 Hz substeps. A speed planner slows for curves
//    and brakes to a stop; a 5-speed gearbox drives the engine note and the diesel smoke.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { patchMaterial } from '../render/shared.js';
import { makeGlow } from './kit.js';

const V3 = THREE.Vector3;
const TAU = Math.PI * 2;
const clamp = THREE.MathUtils.clamp;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const M4 = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) =>
  new THREE.Matrix4().compose(new V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new V3(sx, sy, sz));

// ------------------------------------------------------------------ geometry toolkit
/** non-indexed, position / normal / uv only, so anything merges with anything */
function prep(g) {
  if (g.index) g = g.toNonIndexed();
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
  g.clearGroups(); g.morphAttributes = {};
  return g;
}
/** mirror across z = 0 (left <-> right) with the winding fixed */
function mirrorZ(g) {
  const m = prep(g.clone()).applyMatrix4(new THREE.Matrix4().makeScale(1, 1, -1));
  for (const a of [m.attributes.position, m.attributes.normal, m.attributes.uv]) {
    const s = a.itemSize, arr = a.array;
    for (let i = 0; i < a.count; i += 3) for (let k = 0; k < s; k++) { const t = arr[(i + 1) * s + k]; arr[(i + 1) * s + k] = arr[(i + 2) * s + k]; arr[(i + 2) * s + k] = t; }
  }
  return m;
}
function flipWinding(g) {
  for (const a of [g.attributes.position, g.attributes.normal, g.attributes.uv]) {
    const s = a.itemSize, arr = a.array;
    for (let i = 0; i < a.count; i += 3) for (let k = 0; k < s; k++) { const t = arr[(i + 1) * s + k]; arr[(i + 1) * s + k] = arr[(i + 2) * s + k]; arr[(i + 2) * s + k] = t; }
  }
  const n = g.attributes.normal; for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  return g;
}
/** matrix taking local x, y, z to the given axes, then translating */
const basis = (ax, ay, az, x, y, z) => new THREE.Matrix4().makeBasis(new V3(...ax), new V3(...ay), new V3(...az)).setPosition(x, y, z);
/** grow a polygon outward from its centroid by e (window frit borders) */
const ext = (pts, e) => { const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cy = pts.reduce((s, p) => s + p[1], 0) / pts.length; return pts.map(([x, y]) => [x + Math.sign(x - cx) * e, y + Math.sign(y - cy) * e]); };
/** Per-material collector; build() merges each material's parts into one mesh. */
class Parts {
  constructor() { this.by = new Map(); }
  add(mat, geo, m, both = false) {
    geo = prep(geo); if (m) geo.applyMatrix4(m);
    if (!this.by.has(mat)) this.by.set(mat, []);
    this.by.get(mat).push(geo);
    if (both) this.by.get(mat).push(mirrorZ(geo));
    return geo;
  }
  build(parent, shadow = true) {
    const out = [];
    for (const [mat, list] of this.by) {
      const mesh = new THREE.Mesh(mergeGeometries(list), mat);
      mesh.castShadow = shadow && !mat.userData.noShadow; mesh.receiveShadow = true;
      parent.add(mesh); out.push(mesh);
    }
    this.by.clear();
    return out;
  }
}

/** Smooth normals across faces within `crease` of each other; `split(n)` keeps classes (caps vs walls) apart. */
function smoothNormals(g, crease = 0.6, split = null) {
  const p = g.attributes.position, n = g.attributes.normal, cnt = p.count;
  const fu = [];
  const a = new V3(), b = new V3(), c = new V3();
  for (let t = 0; t < cnt / 3; t++) {
    a.fromBufferAttribute(p, t * 3); b.fromBufferAttribute(p, t * 3 + 1); c.fromBufferAttribute(p, t * 3 + 2);
    const f = new V3().subVectors(c, b).cross(new V3().subVectors(a, b));
    fu.push(f);
  }
  const groups = new Map();
  for (let i = 0; i < cnt; i++) {
    const u = fu[Math.floor(i / 3)], ul = u.length() || 1;
    const cls = split ? split(u.x / ul, u.y / ul, u.z / ul) : 0;
    const k = `${Math.round(p.getX(i) * 1e4)},${Math.round(p.getY(i) * 1e4)},${Math.round(p.getZ(i) * 1e4)},${cls}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(i);
  }
  const cosC = Math.cos(crease), s = new V3(), ui = new V3(), uj = new V3();
  for (const list of groups.values()) for (const i of list) {
    ui.copy(fu[Math.floor(i / 3)]).normalize(); s.set(0, 0, 0);
    for (const j of list) { uj.copy(fu[Math.floor(j / 3)]); if (uj.clone().normalize().dot(ui) >= cosC) s.add(uj); }
    if (s.lengthSq() < 1e-12) s.copy(ui);
    s.normalize(); n.setXYZ(i, s.x, s.y, s.z);
  }
  n.needsUpdate = true;
  return g;
}

/** Deform positions with F(v) (mutates v) and carry normals through the inverse-transpose Jacobian. */
function deform(g, F) {
  const p = g.attributes.position, n = g.attributes.normal, e = 1e-3;
  const a = new V3(), o = new V3(), dx = new V3(), dy = new V3(), dz = new V3(), N = new V3(), J = new THREE.Matrix3();
  for (let i = 0; i < p.count; i++) {
    a.fromBufferAttribute(p, i);
    F(o.copy(a));
    F(dx.copy(a).setX(a.x + e)).sub(o).divideScalar(e);
    F(dy.copy(a).setY(a.y + e)).sub(o).divideScalar(e);
    F(dz.copy(a).setZ(a.z + e)).sub(o).divideScalar(e);
    J.set(dx.x, dy.x, dz.x, dx.y, dy.y, dz.y, dx.z, dy.z, dz.z).invert().transpose();
    N.fromBufferAttribute(n, i).applyMatrix3(J).normalize();
    p.setXYZ(i, o.x, o.y, o.z); n.setXYZ(i, N.x, N.y, N.z);
  }
  p.needsUpdate = n.needsUpdate = true;
  return g;
}
const wrapF = F => F ? (v => { F(v); return v; }) : null;

/** Outline from points [x, y], quadratic {q:[cx, cy, x, y]} and arcs {arc:[cx, cy, r, a0, a1, cw]}. */
function shapeFrom(cmds) {
  const s = new THREE.Shape(); let first = true;
  for (const c of cmds) {
    if (Array.isArray(c)) { if (first) s.moveTo(c[0], c[1]); else s.lineTo(c[0], c[1]); first = false; }
    else if (c.q) s.quadraticCurveTo(...c.q);
    else if (c.arc) { const [cx, cy, r, a0, a1, cw] = c.arc; if (first) { s.moveTo(cx + Math.cos(a0) * r, cy + Math.sin(a0) * r); first = false; } s.absarc(cx, cy, r, a0, a1, cw); }
  }
  return s;
}
/** Side-profile body: extruded across z (half width hw), creased normals, then deformed. */
function profileBody(cmds, hw, { bevel = 0.035, segs = 3, steps = 6, curve = 14, F = null, z0 = 0, holes = [] } = {}) {
  const shape = shapeFrom(cmds);
  for (const h of holes) shape.holes.push(shapeFrom(h));
  const depth = Math.max(0.002, 2 * hw - 2 * bevel);
  const g = prep(new THREE.ExtrudeGeometry(shape, { depth, steps, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: segs, curveSegments: curve }));
  g.translate(0, 0, -depth / 2 + z0);
  smoothNormals(g, 0.62, (x, y, z) => (Math.abs(z) > 0.985 ? (z > 0 ? 1 : 2) : 0));
  if (F) deform(g, wrapF(F));
  return g;
}
/** Flat plate (shape in x-y) lying on the z = zc plane, deformed with the body it sits on. */
function plateOn(cmds, zc, F = null) {
  const g = prep(new THREE.ShapeGeometry(shapeFrom(cmds), 8));
  // subdivide a little so curved deformations follow
  g.translate(0, 0, Math.abs(zc));
  const out = zc < 0 ? mirrorZ(g) : g;
  if (F) deform(out, wrapF(F));
  return out;
}
/** Grid strip on the extrusion wall between profile points a and b (z = zc +- zh), lifted by `off`. */
function wallPanel(a, b, zh, off, F, nu = 6, nv = 10, t0 = 0, t1 = 1, zc = 0) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
  const nx = dy / L, ny = -dx / L; // right-hand normal of the segment: outward for the outlines used here
  const g = new THREE.PlaneGeometry(1, 1, nv, nu);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + 0.5, v = p.getY(i) + 0.5, t = t0 + (t1 - t0) * v;
    p.setXYZ(i, a[0] + dx * t + nx * off, a[1] + dy * t + ny * off, zc + (u * 2 - 1) * zh);
  }
  g.computeVertexNormals();
  const out = prep(g);
  const n0 = new V3().fromBufferAttribute(out.attributes.normal, 0);
  if (n0.x * nx + n0.y * ny < 0) flipWinding(out);
  if (F) deform(out, wrapF(F));
  return out;
}
const rbox = (w, h, d, r = 0.02, s = 2) => new RoundedBoxGeometry(w, h, d, s, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4));
const cyl = (rt, rb, h, seg = 16, open = false) => new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
const tube = (pts, r, seg = 40, rs = 8, closed = false) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new V3(...p)), closed, 'catmullrom', 0.2), seg, r, rs, closed);
/** straight tube between two points */
function bar(a, b, r, seg = 10) {
  const A = new V3(...a), B = new V3(...b), d = new V3().subVectors(B, A), L = d.length();
  const g = cyl(r, r, L, seg, false); g.translate(0, L / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new V3(0, 1, 0), d.normalize())); g.translate(A.x, A.y, A.z);
  return g;
}
/** Loft along x of superellipse sections {x, y, w, h, n} (barrels, tanks). */
function loftX(secs, { seg = 48, dx = 0.12, scale = 1 } = {}) {
  const x0 = secs[0].x, x1 = secs[secs.length - 1].x, dir = Math.sign(x1 - x0);
  const rings = Math.max(2, Math.ceil(Math.abs(x1 - x0) / dx) + 1);
  const at = x => {
    let i = 0; while (i < secs.length - 2 && (x - secs[i + 1].x) * dir > 0) i++;
    const a = secs[i], b = secs[i + 1], t = clamp((x - a.x) / (b.x - a.x), 0, 1), e = b.ease === 'dome' ? Math.sqrt(1 - (1 - t) * (1 - t)) : b.ease === 'in' ? 1 - Math.sqrt(1 - t * t) : t;
    const o = {}; for (const k of ['y', 'w', 'h', 'n']) o[k] = a[k] + (b[k] - a[k]) * (k === 'y' || k === 'n' ? t : e); return o;
  };
  const pos = [], uv = [], idx = [];
  const sp = (t, n) => Math.sign(t) * Math.pow(Math.abs(t), 2 / n);
  for (let i = 0; i < rings; i++) {
    const x = x0 + (x1 - x0) * i / (rings - 1), s = at(x);
    for (let j = 0; j <= seg; j++) {
      const th = TAU * j / seg;
      pos.push(x, s.y + s.h * scale * sp(Math.sin(th), s.n), s.w * scale * sp(Math.cos(th), s.n));
      uv.push((x - x0), j / seg * TAU * s.w);
    }
  }
  for (let i = 0; i < rings - 1; i++) for (let j = 0; j < seg; j++) {
    const a = i * (seg + 1) + j, b = a + seg + 1;
    if (dir > 0) idx.push(a, b, a + 1, b, b + 1, a + 1); else idx.push(a, a + 1, b, b, a + 1, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// ------------------------------------------------------------------ wheels
/**
 * Tyre: a lathe of a real section (bead, sidewall bulge, shoulder, crown) swept round the axle (z), with
 * the tread built into the geometry: staggered lug blocks either side of a zig-zag centre groove and
 * shoulder lugs that wrap onto the sidewall. `flat` squashes the contact patch (a deflated tyre).
 */
export function tyreGeo(R, W, rimR, { lugs = 30, aSeg = 120, flat = 0, block = 0.014 } = {}) {
  const prof = [ // [radial 0..1 between rim and R, axial -1..1]
    [0.0, -0.86], [0.18, -0.97], [0.45, -1.0], [0.72, -0.97], [0.88, -0.9], [0.95, -0.78], [0.985, -0.6], [1, -0.4], [1, -0.18], [1, 0], [1, 0.18], [1, 0.4], [0.985, 0.6], [0.95, 0.78], [0.88, 0.9], [0.72, 0.97], [0.45, 1.0], [0.18, 0.97], [0.0, 0.86],
  ];
  const pos = [], idx = [], uv = [];
  const P = prof.length;
  for (let i = 0; i <= aSeg; i++) {
    const th = TAU * i / aSeg, ca = Math.cos(th), sa = Math.sin(th);
    const lugPh = (i / aSeg) * lugs, cell = Math.floor(lugPh), f = lugPh - cell;
    for (let j = 0; j < P; j++) {
      const [rr, ax] = prof[j];
      let r = rimR + (R - rimR) * rr, z = ax * W / 2;
      // tread: grooves cut down by `block` where there is no lug
      if (rr > 0.94) {
        const side = ax < 0 ? 0 : 1;
        const stagger = (f + side * 0.5) % 1;
        const centre = Math.abs(ax) < 0.12 + 0.08 * Math.abs(Math.sin(lugPh * Math.PI)); // zig-zag centre rib groove
        const lateral = stagger > 0.72; // groove between lugs
        const shoulder = Math.abs(ax) > 0.55;
        let cut = (centre ? 1 : 0) || (lateral ? 1 : 0);
        if (shoulder && stagger > 0.62) cut = 1;
        r -= cut * block * (shoulder ? 0.8 : 1);
      } else if (rr > 0.85) {
        // shoulder lugs wrap onto the sidewall
        const stagger = (f + (ax < 0 ? 0 : 0.5)) % 1;
        r -= (stagger > 0.62 ? 1 : 0) * block * 0.5;
      }
      let x = ca * r, y = sa * r;
      if (flat > 0 && y < -(R - flat)) { const k = (-(R - flat) - y); y = -(R - flat) - k * 0.15; z *= 1 + k * 1.8; }
      pos.push(x, y, z);
      uv.push(i / aSeg * lugs, j / (P - 1));
    }
  }
  for (let i = 0; i < aSeg; i++) for (let j = 0; j < P - 1; j++) {
    const a = i * P + j, b = (i + 1) * P + j;
    idx.push(a, a + 1, b, b, a + 1, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
/** Truck wheel: polished 10-hole aluminium disc, hub with lug nuts and a chrome cone (front / outer duals). */
function truckWheel(parts, M, R, W, { outer = true, cone = true } = {}) {
  const prof = [[R * 0.98, -W / 2], [R * 1.02, -W / 2 + 0.01], [R * 0.95, -W / 2 + 0.03], [R * 0.9, -W * 0.1], [R * 0.9, W * 0.2], [R * 0.96, W / 2 - 0.03], [R * 1.02, W / 2 - 0.01], [R * 0.98, W / 2], [R * 0.9, W / 2 - 0.02], [R * 0.6, W / 2 - 0.06], [R * 0.42, W / 2 - 0.07]];
  const lg = new THREE.LatheGeometry(prof.map(([r, z]) => new THREE.Vector2(r, z)), 40);
  lg.rotateX(Math.PI / 2); // lathe axis y -> z: profile (r, a) becomes radius r at axial z = a (+z outboard)
  parts.add(outer ? M.alu : M.under, lg);
  // hand holes in the disc (dark pockets)
  for (let k = 0; k < 10; k++) { const a = (k + 0.5) / 10 * TAU; parts.add(M.under, cyl(0.045, 0.045, 0.012, 12), M4(Math.cos(a) * R * 0.52, Math.sin(a) * R * 0.52, W / 2 - 0.055, Math.PI / 2)); }
  parts.add(M.alu, cyl(R * 0.36, R * 0.38, 0.05, 28), M4(0, 0, W / 2 - 0.06, Math.PI / 2));
  for (let k = 0; k < 10; k++) { const a = k / 10 * TAU; parts.add(M.chrome, cyl(0.016, 0.016, 0.05, 6), M4(Math.cos(a) * R * 0.3, Math.sin(a) * R * 0.3, W / 2 - 0.03, Math.PI / 2)); }
  if (cone) parts.add(M.chrome, cyl(0.05, R * 0.25, 0.16, 24), M4(0, 0, W / 2 + 0.03, Math.PI / 2));
}

// ------------------------------------------------------------------ materials + weathering
const WEAR_COMMON = /* glsl */`
uniform vec4 uMud;      // x line height, y amount, z splatter, w arch boost
uniform vec4 uWear;     // x dust, y rust, z streaks, w char
uniform vec4 uArch;     // wheel-arch stations (x), -99 = unused
uniform vec4 uArch2;
uniform vec2 uArchR;    // arch radius, axle height
uniform vec4 uSeams[6]; // vertical panel gaps: x station, y0, y1, min |z|
uniform float uSeamOn;
uniform vec4 uDetail;   // x rivets, y orange peel, z dents, w seam depth (m)
uniform vec4 uRows;     // horizontal rivet rows (heights), -99 = unused
uniform vec2 uRowsX;    // rivet rows run between these stations
varying vec3 vOP; varying vec3 vON;
float vhash(float n){ return fract(sin(n) * 43758.5453123); }
float vn3(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float n = dot(i, vec3(1.0, 57.0, 113.0));
  return mix(mix(mix(vhash(n), vhash(n + 1.0), f.x), mix(vhash(n + 57.0), vhash(n + 58.0), f.x), f.y),
             mix(mix(vhash(n + 113.0), vhash(n + 114.0), f.x), mix(vhash(n + 170.0), vhash(n + 171.0), f.x), f.y), f.z);
}
float vfbm(vec3 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vn3(p); p = p * 2.03 + 1.7; a *= 0.5; } return s / 0.9375; }
// Detail height in vehicle space (metres): recessed panel gaps, dome-head rivets, orange peel, dents.
float vRivet(float d){ return sqrt(max(0.0, 1.0 - d * d / (0.0045 * 0.0045))) * 0.0022; }
float vDetailH(vec3 p, vec3 n){
  float h = 0.0, side = smoothstep(0.4, 0.75, abs(n.z));
  if (uSeamOn > 0.5) for (int i = 0; i < 6; i++) {
    vec4 s = uSeams[i]; if (s.w <= 0.0) continue;
    float inY = step(s.y, p.y) * step(p.y, s.z) * step(s.w, abs(p.z));
    float d = abs(p.x - s.x);
    h -= uDetail.w * (1.0 - smoothstep(0.0, 0.006, d)) * inY;
    if (uDetail.x > 0.0) { // rivets either side of the seam
      float ry = (fract(p.y / 0.045) - 0.5) * 0.045;
      h += vRivet(length(vec2(abs(d - 0.02), ry))) * inY * side;
    }
  }
  if (uDetail.x > 0.0 && p.x > uRowsX.x && p.x < uRowsX.y) for (int i = 0; i < 4; i++) {
    float ry = uRows[i]; if (ry < -90.0) continue;
    float rx = (fract(p.x / 0.05) - 0.5) * 0.05;
    h += vRivet(length(vec2(rx, p.y - ry))) * side;
  }
  h += (vn3(p * 380.0) - 0.5) * 0.00012 * uDetail.y;
  h += (vfbm(p * 2.2 + 11.0) - 0.5) * 0.004 * uDetail.z;
  return h;
}
vec3 vPerturb(vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDir){
  vec3 vSigmaX = dFdx(surf_pos), vSigmaY = dFdy(surf_pos), vN = surf_norm;
  vec3 R1 = cross(vSigmaY, vN), R2 = cross(vN, vSigmaX);
  float fDet = dot(vSigmaX, R1) * faceDir;
  vec3 vGrad = sign(fDet) * (dHdxy.x * R1 + dHdxy.y * R2);
  return normalize(abs(fDet) * surf_norm - vGrad);
}
`;
const WEAR_FRAG = /* glsl */`
float wGloss = 1.0;
{
  vec3 p = vOP, n = normalize(vON);
  // panel gaps (doors, hood, tailgate)
  if (uSeamOn > 0.5) for (int i = 0; i < 6; i++) {
    vec4 s = uSeams[i];
    if (s.w <= 0.0) continue;
    float d = abs(p.x - s.x), aa = fwidth(p.x) + 1e-4;
    float ln = (1.0 - smoothstep(0.0028, 0.0028 + aa, d)) * step(s.y, p.y) * step(p.y, s.z) * step(s.w, abs(p.z));
    diffuseColor.rgb *= 1.0 - 0.88 * ln; roughnessFactor = mix(roughnessFactor, 0.9, ln); wGloss *= 1.0 - ln;
  }
  float up = smoothstep(0.35, 0.9, n.y);
  // rust: blooms low on the body and on upward faces where water sits
  if (uWear.y > 0.0) {
    float rn = vfbm(p * 2.6) + (0.7 - p.y) * 0.18 + up * 0.12;
    float rust = smoothstep(0.66 - uWear.y * 0.42, 0.74 - uWear.y * 0.42, rn);
    float pit = vn3(p * 45.0);
    vec3 rc = mix(vec3(0.17, 0.07, 0.03), vec3(0.42, 0.19, 0.07), pit);
    diffuseColor.rgb = mix(diffuseColor.rgb, rc, rust);
    roughnessFactor = mix(roughnessFactor, 0.88, rust); metalnessFactor = mix(metalnessFactor, 0.15, rust); wGloss *= 1.0 - rust;
  }
  // dust settled on upward faces, broken up
  float dust = up * uWear.x * smoothstep(0.32, 0.72, vfbm(p * 1.6 + 3.0));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.40, 0.36, 0.30), dust * 0.65);
  roughnessFactor = mix(roughnessFactor, 0.9, dust * 0.8); wGloss *= 1.0 - dust * 0.8;
  // rain streaks running down the flanks
  float st = smoothstep(0.6, 0.9, vn3(vec3(p.x * 26.0, p.y * 0.8, p.z * 26.0))) * (1.0 - up) * uWear.z;
  diffuseColor.rgb *= 1.0 - st * 0.28; roughnessFactor = mix(roughnessFactor, 0.7, st * 0.4);
  // road mud: ragged line, climbs the arches, splatter above
  float arch = 0.0;
  for (int i = 0; i < 4; i++) {
    float ax = uArch[i]; if (ax > -90.0) arch = max(arch, 1.0 - smoothstep(uArchR.x * 0.8, uArchR.x * 2.1, length(vec2(p.x - ax, p.y - uArchR.y))));
    float bx = uArch2[i]; if (bx > -90.0) arch = max(arch, 1.0 - smoothstep(uArchR.x * 0.8, uArchR.x * 2.1, length(vec2(p.x - bx, p.y - uArchR.y))));
  }
  float line = uMud.x + arch * uMud.w + (vfbm(vec3(p.x * 2.3, 0.0, p.z * 2.3 + 7.0)) - 0.5) * 0.28;
  float mud = 1.0 - smoothstep(line - 0.07, line + 0.05, p.y);
  // splatter: round flecks thrown up by the tyres, densest just above the line
  vec3 sp = p * vec3(34.0, 22.0, 34.0);
  float fleck = smoothstep(0.66, 0.74, vfbm(sp) + vn3(p * 9.0) * 0.12);
  float spl = fleck * (1.0 - smoothstep(line - 0.05, line + 0.32 + arch * 0.25, p.y)) * uMud.z;
  mud = clamp(max(mud, spl * 0.9) * uMud.y, 0.0, 1.0);
  float mt = vfbm(p * 11.0);
  vec3 mudC = mix(vec3(0.13, 0.10, 0.07), vec3(0.32, 0.27, 0.20), mt * (1.0 - mud * 0.5));
  diffuseColor.rgb = mix(diffuseColor.rgb, mudC, mud);
  roughnessFactor = mix(roughnessFactor, 0.93, mud); metalnessFactor = mix(metalnessFactor, 0.0, mud); wGloss *= 1.0 - mud;
  // fire: soot, blistered paint, heat-blued metal
  if (uWear.w > 0.0) {
    float cn = vfbm(p * 1.4);
    float ch = smoothstep(0.15, 0.55, cn + uWear.w * 0.55 - 0.3) * uWear.w;
    vec3 soot = vec3(0.025, 0.022, 0.02) + vec3(0.06, 0.045, 0.03) * vn3(p * 28.0) + vec3(0.08, 0.04, 0.02) * smoothstep(0.75, 0.95, vn3(p * 9.0));
    diffuseColor.rgb = mix(diffuseColor.rgb, soot, ch);
    roughnessFactor = mix(roughnessFactor, 0.96, ch); metalnessFactor = mix(metalnessFactor, 0.25, ch); wGloss *= 1.0 - ch;
  }
}
`;
function wearUniforms({ mudLine = 0.55, mud = 0.9, splatter = 0.8, archBoost = 0.35, dust = 0.5, rust = 0, streaks = 0.5, arches = [], archR = [0.47, 0.375], seams = [], rivets = 0, peel = 1, dents = 0.3, seamDepth = 0.0015, rows = [], rowsX = [0, 0] } = {}) {
  const r = [...rows, -99, -99, -99, -99];
  const a = [...arches, -99, -99, -99, -99, -99, -99, -99, -99];
  const s = Array.from({ length: 6 }, (_, i) => seams[i] ? new THREE.Vector4(...seams[i]) : new THREE.Vector4(0, 0, 0, 0));
  return {
    uMud: { value: new THREE.Vector4(mudLine, mud, splatter, archBoost) },
    uWear: { value: new THREE.Vector4(dust, rust, streaks, 0) },
    uArch: { value: new THREE.Vector4(a[0], a[1], a[2], a[3]) },
    uArch2: { value: new THREE.Vector4(a[4], a[5], a[6], a[7]) },
    uArchR: { value: new THREE.Vector2(...archR) },
    uSeams: { value: s },
    uDetail: { value: new THREE.Vector4(rivets, peel, dents, seamDepth) },
    uRows: { value: new THREE.Vector4(r[0], r[1], r[2], r[3]) },
    uRowsX: { value: new THREE.Vector2(...rowsX) },
  };
}
/** Wheel materials: their own mud (wheel-local space spins with the wheel, so the muck turns with it). */
function wheelMats(M, R) {
  const W = wearUniforms({ mudLine: -R * 0.35, mud: 0.85, splatter: 0.7, archBoost: 0, dust: 0.15, streaks: 0, arches: [] });
  const re = (m) => { const p = { color: m.color.getHex(), roughness: m.roughness, metalness: m.metalness, side: m.side }; if (m.clearcoat) Object.assign(p, { clearcoat: m.clearcoat, clearcoatRoughness: m.clearcoatRoughness }); return wearMat(W, p); };
  const out = { ...M }; for (const k of ['rubber', 'rim', 'under', 'disc', 'chrome', 'alu']) if (M[k]) out[k] = re(M[k]);
  return out;
}
/** A physical material wired to the shared weathering uniforms W (one set per vehicle). */
function wearMat(W, params, { seams = false, wet = 1, key = 'veh' } = {}) {
  const m = new THREE.MeshPhysicalMaterial(params);
  const own = { uSeamOn: { value: seams ? 1 : 0 } };
  return patchMaterial(m, {
    wet, key: key + (params.clearcoat ? 'cc' : '') + (params.anisotropy ? 'an' : ''),
    uniforms: { ...W, ...own },
    vertHook: vs => vs.replace('#include <common>', '#include <common>\nvarying vec3 vOP; varying vec3 vON;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOP = position; vON = normal;'),
    fragHook: fs => fs.replace('#include <common>', '#include <common>\n' + WEAR_COMMON)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n' + WEAR_FRAG)
      .replace('#include <normal_fragment_maps>', `{
        // detail bump: fades out once a millimetre feature is smaller than a pixel
        float hD = vDetailH(vOP, normalize(vON));
        float fade = 1.0 - smoothstep(0.004, 0.012, length(fwidth(vOP)));
        normal = vPerturb(-vViewPosition, normal, vec2(dFdx(hD), dFdy(hD)) * fade, faceDirection);
      }
      #include <normal_fragment_maps>`)
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\n material.clearcoat *= wGloss;\n#endif'),
  });
}
function glassMat(params = {}) {
  return patchMaterial(new THREE.MeshPhysicalMaterial({ color: 0x07090b, roughness: 0.04, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.6, ...params }), { key: 'vglass', wet: 0 });
}
function lampMat(color, emissive, params = {}) {
  return patchMaterial(new THREE.MeshPhysicalMaterial({ color, roughness: 0.12, metalness: 0.4, clearcoat: 1, clearcoatRoughness: 0.05, emissive, emissiveIntensity: 0, ...params }), { key: 'vlamp', wet: 0 });
}

/** Sign plate textures: UN 1203 orange panel, Class 3 flammable diamond, DOT-C2 tape. */
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
let _signs = null;
function signs() {
  if (_signs) return _signs;
  const font = s => `700 ${s}px Rajdhani, "Arial Narrow", Arial, sans-serif`;
  const grime = (g, w, h, k = 1) => { for (let i = 0; i < 900 * k; i++) { g.fillStyle = `rgba(40,30,20,${Math.random() * 0.08})`; g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 3, 1 + Math.random() * 6); } };
  const diamond = canvasTex(256, 256, (g, w) => {
    g.clearRect(0, 0, w, w);
    g.save(); g.translate(w / 2, w / 2); g.rotate(Math.PI / 4);
    g.fillStyle = '#f4f1ea'; g.fillRect(-89, -89, 178, 178);
    g.fillStyle = '#c4161c'; g.fillRect(-84, -84, 168, 168);
    g.strokeStyle = '#f4f1ea'; g.lineWidth = 4; g.strokeRect(-77, -77, 154, 154); g.restore();
    // flame
    g.fillStyle = '#fff'; g.beginPath(); g.moveTo(128, 40); g.bezierCurveTo(150, 70, 165, 85, 150, 112); g.bezierCurveTo(146, 98, 138, 92, 136, 86); g.bezierCurveTo(138, 104, 120, 112, 116, 100); g.bezierCurveTo(110, 80, 124, 62, 128, 40); g.fill();
    g.fillRect(96, 116, 64, 6);
    g.font = font(30); g.textAlign = 'center'; g.fillText('FLAMMABLE', 128, 156);
    g.font = font(40); g.fillText('3', 128, 212);
    grime(g, w, w);
  });
  const un = canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = '#f26a1b'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#111'; g.lineWidth = 8; g.strokeRect(6, 6, w - 12, h - 12);
    g.fillStyle = '#111'; g.font = font(96); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('1203', w / 2, h / 2 + 4);
    grime(g, w, h);
  });
  const tape = canvasTex(256, 16, (g, w, h) => {
    for (let i = 0; i < 4; i++) { g.fillStyle = '#d8191e'; g.fillRect(i * 64, 0, 28, h); g.fillStyle = '#f4f1ea'; g.fillRect(i * 64 + 28, 0, 36, h); }
  });
  tape.wrapS = THREE.RepeatWrapping;
  return (_signs = { diamond, un, tape });
}

/** DOT-C2 tape strip: 2 in tall, the red / white pattern repeating every 18 in */
function tapeGeo(L) { const g = new THREE.PlaneGeometry(L, 0.05); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * L / 1.83); return g; }

// ------------------------------------------------------------------ dynamic struts (shocks, control arms)
const _a = new V3(), _b = new V3(), _q = new THREE.Quaternion(), _up = new V3(0, 1, 0);
class Strut {
  constructor(parent, mat, r, r2 = r) {
    const g = cyl(r2, r, 1, 10); g.translate(0, 0.5, 0);
    this.mesh = new THREE.Mesh(g, mat); this.mesh.castShadow = true; parent.add(this.mesh);
  }
  set(a, b) {
    _b.subVectors(b, a); const L = _b.length();
    this.mesh.position.copy(a); this.mesh.quaternion.setFromUnitVectors(_up, _b.divideScalar(L || 1)); this.mesh.scale.set(1, L, 1);
  }
}

/**
 * Static suspension solve for parked vehicles: probe the ground under each wheel and slide it along its
 * suspension travel (within +-travel) so every tyre rests on the dirt, none sunk, none floating.
 * nodes: wheel Object3Ds (centre at the hub); r: loaded radius (tyre bottom below the hub).
 */
export function seatWheels(nodes, terrain, r, travel = 0.2) {
  const w = new V3(), up = new V3(), q = new THREE.Quaternion();
  for (let pass = 0; pass < 4; pass++) for (const n of nodes) { // a few passes converge on tilted frames
    n.updateWorldMatrix(true, false);
    n.getWorldPosition(w); up.set(0, 1, 0).applyQuaternion(n.parent.getWorldQuaternion(q));
    const bottom = w.y - r * up.y;
    const d = clamp(terrain.heightAt(w.x, w.z) - bottom, -travel, travel) / Math.max(0.5, up.y);
    n.position.y += d;
  }
}

// ================================================================== VEHICLE RIG (suspension + driving)
/**
 * spec: { wheels: [{ x, z, r, steer, mesh, spin, steerNode }], mass, Ipitch, Iroll, k, c, rest, droop, bump,
 *         mountY, cgH, wb }
 * Root (yaw frame) sits at world (x, 0, z); `body` holds the sprung mass: body.position.y = heave,
 * rotation.z = pitch (nose up +), rotation.x = roll (+ lowers the right side).
 */
export class VehicleRig {
  constructor(root, body, terrain, spec) {
    this.root = root; this.body = body; this.terrain = terrain;
    Object.assign(this, { mass: 2100, Ipitch: 3600, Iroll: 900, k: 36000, c: 3200, rest: 0.42, droop: 0.12, bump: 0.1, mountY: 0.62, cgH: 0.75, kBump: 260000, rough: 0.018 }, spec);
    for (const w of this.wheels) { w.len = this.rest; w.contact = true; w.spinA = 0; w.y = w.r; w.F = 0; w.steerA = 0; }
    this.y = 0; this.vy = 0; this.pitch = 0; this.vp = 0; this.roll = 0; this.vr = 0;
    this.v = 0; this.aLong = 0; this.aLat = 0; this.acc = 0; this.yaw = 0;
  }
  /** wheel contact ground height at body-local (lx, lz) */
  ground(lx, lz) {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    const wx = this.root.position.x + lx * c + lz * s, wz = this.root.position.z - lx * s + lz * c;
    // a rutted, washboard logging road: small deterministic bumps on top of the terrain
    const b = this.rough * (Math.sin(wx * 1.7 + wz * 0.6) * Math.sin(wz * 2.3 - wx * 0.9) + 0.5 * Math.sin(wx * 4.1 + wz * 3.7));
    return this.terrain.heightAt(wx, wz) + b;
  }
  /** settle on the ground with no bounce */
  place(x, z, yaw) {
    this.root.position.set(x, 0, z); this.root.rotation.y = this.yaw = yaw;
    const g = this.wheels.map(w => this.ground(w.x, w.z));
    const sag = this.mass * 9.81 / (this.wheels.length * this.k);
    const avg = g.reduce((s, v) => s + v, 0) / g.length;
    // least squares plane through the contacts
    let sx = 0, sz = 0, sxx = 0, szz = 0, sxg = 0, szg = 0;
    this.wheels.forEach((w, i) => { sx += w.x; sz += w.z; sxx += w.x * w.x; szz += w.z * w.z; sxg += w.x * (g[i] - avg); szg += w.z * (g[i] - avg); });
    const n = this.wheels.length, mx = sx / n, mz = sz / n;
    this.pitch = Math.atan(sxg / Math.max(1e-6, sxx - n * mx * mx));
    this.roll = -Math.atan(szg / Math.max(1e-6, szz - n * mz * mz));
    this.y = avg + this.wheels[0].r + this.rest - sag - this.mountY;
    this.vy = this.vp = this.vr = 0;
    this.wheels.forEach((w, i) => { w.len = this.rest - sag; w.g = g[i]; w.contact = true; });
    this._apply(0);
  }
  _mount(w) { return this.y + this.mountY + w.x * Math.sin(this.pitch) - w.z * Math.sin(this.roll); }
  step(dt, aLong = 0, aLat = 0) {
    this.aLong = aLong; this.aLat = aLat;
    for (const w of this.wheels) w.g = this.ground(w.x, w.z);
    const H = 1 / 240;
    this.acc += Math.min(dt, 0.1);
    while (this.acc >= H) { this.acc -= H; this._sub(H); }
    this._apply(dt);
  }
  _sub(h) {
    let F = 0, Tp = 0, Tr = 0;
    for (const w of this.wheels) {
      const top = this._mount(w);
      let len = top - (w.g + w.r);
      const prev = w.len;
      let f = 0;
      if (len > this.rest + this.droop) { w.contact = false; len = this.rest + this.droop; }
      else {
        w.contact = true;
        const vel = (len - prev) / h;
        f = this.k * (this.rest - len) - this.c * vel;
        const minL = this.rest - this.bump - 0.1;
        if (len < minL) f += this.kBump * (minL - len) - 4 * this.c * Math.min(0, vel);
        f = Math.max(0, f);
      }
      w.len = len; w.F = f;
      F += f; Tp += f * w.x; Tr += -f * w.z;
    }
    const m = this.mass;
    Tp += m * this.aLong * this.cgH;   // squat on throttle, dive under braking
    Tr += -m * this.aLat * this.cgH;   // roll out of the turn
    this.vy += (F / m - 9.81) * h;
    this.vp += Tp / this.Ipitch * h;
    this.vr += Tr / this.Iroll * h;
    // anti-roll bars / chassis damping keep the body from wallowing
    this.vp *= Math.exp(-h * 1.2); this.vr *= Math.exp(-h * 2.2);
    this.y += this.vy * h; this.pitch += this.vp * h; this.roll += this.vr * h;
  }
  _apply(dt) {
    this.body.position.y = this.y;
    this.body.rotation.set(this.roll, 0, this.pitch);
    for (const w of this.wheels) {
      const top = this._mount(w);
      w.y = w.contact ? w.g + w.r : top - (this.rest + this.droop);
      w.spinA -= this.v * dt / w.r;
      if (w.node) { w.node.position.set(w.x, w.y + (w.drop || 0), w.z); w.node.rotation.y = w.steerA; }
      if (w.spin) w.spin.rotation.z = w.spinA;
    }
  }
}

/** Follows a polyline with a speed plan: curve limits, smooth launches and a braking stop at the end. */
export class PathDriver {
  constructor(rig, path, { vmax = 11, aLat = 2.6, accel = 2.4, brake = 3.2, gears = [0, 4.2, 2.4, 1.5, 1.0, 0.78] } = {}) {
    this.rig = rig; this.path = path; this.vmax = vmax; this.aLatMax = aLat; this.accel = accel; this.brake = brake;
    this.L = 0; this.seg = [];
    for (let i = 0; i < path.length - 1; i++) { const l = Math.hypot(path[i + 1].x - path[i].x, path[i + 1].z - path[i].z); this.seg.push(this.L); this.L += l; }
    this.s = 0; this.v = 0; this.gear = 1; this.shiftT = 0; this.rpm = 800; this.done = false; this.throttle = 0; this.braking = 0;
    this.gears = gears;
    // curvature-limited speed, then propagate braking limits backwards
    const N = Math.ceil(this.L) + 1; this.vlim = new Float32Array(N);
    for (let i = 0; i < N; i++) this.vlim[i] = Math.min(vmax, Math.sqrt(aLat / Math.max(1e-4, Math.abs(this.curv(i)))));
    this.vlim[N - 1] = 0;
    for (let i = N - 2; i >= 0; i--) this.vlim[i] = Math.min(this.vlim[i], Math.sqrt(this.vlim[i + 1] ** 2 + 2 * brake * 0.75));
  }
  at(s, out = {}) {
    s = clamp(s, 0, this.L - 1e-4);
    let i = 0; while (i < this.seg.length - 1 && this.seg[i + 1] <= s) i++;
    const a = this.path[i], b = this.path[i + 1], l = Math.hypot(b.x - a.x, b.z - a.z), t = (s - this.seg[i]) / l;
    out.x = a.x + (b.x - a.x) * t; out.z = a.z + (b.z - a.z) * t; out.tx = (b.x - a.x) / l; out.tz = (b.z - a.z) / l;
    return out;
  }
  heading(s) { const p = this.at(s); return Math.atan2(-p.tz, p.tx); }
  curv(s) { const d = 1.5; let a = this.heading(s + d) - this.heading(s - d); while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a / (2 * d); }
  update(dt) {
    const R = this.rig;
    if (this.done) { R.v = 0; R.step(dt, 0, 0); this.rpm += (750 - this.rpm) * Math.min(1, dt * 3); this.throttle = 0; this.braking = 0.3; return; }
    const target = this.vlim[Math.min(this.vlim.length - 1, Math.floor(this.s + this.v * 0.3))];
    let a;
    this.shiftT -= dt;
    if (target > this.v) { a = Math.min(this.accel * (1 - this.v / (this.vmax * 1.15)) * (this.shiftT > 0 ? 0.05 : 1), (target - this.v) / Math.max(dt, 1e-3)); this.throttle = this.shiftT > 0 ? 0 : 1; this.braking = 0; }
    else { a = Math.max(-this.brake * 1.25, (target - this.v) / Math.max(dt, 0.016) * 0.5); this.throttle = 0; this.braking = clamp(-a / this.brake, 0, 1); }
    const prevV = this.v;
    this.v = Math.max(0, this.v + a * dt);
    this.s += (prevV + this.v) * 0.5 * dt;
    if (this.s >= this.L - 0.05 || (this.vlim[Math.floor(this.s)] === 0 && this.v < 0.15)) { this.v = 0; this.done = true; }
    // gearbox: upshift at 2,400 rpm, downshift at 1,100; a shift cuts the drive for 0.45 s
    const ratio = () => this.gears[this.gear] * 4.1 * 60 / (TAU * 0.375);
    let rpm = 750 + this.v * ratio();
    if (rpm > 2400 && this.gear < this.gears.length - 1 && this.throttle > 0) { this.gear++; this.shiftT = 0.45; this.onShift?.(this.gear); }
    else if (rpm < 1100 && this.gear > 1) { this.gear--; }
    rpm = 750 + this.v * ratio();
    this.rpm += (rpm - this.rpm) * Math.min(1, dt * 8);
    const p = this.at(this.s);
    const yaw = Math.atan2(-p.tz, p.tx);
    const k = this.curv(this.s);
    R.root.position.set(p.x, 0, p.z); R.root.rotation.y = R.yaw = yaw; R.v = this.v;
    // steering: Ackermann geometry, looking a little ahead the way a driver does
    const kAhead = this.curv(this.s + 2.5);
    // (signed radius: + = left, toward -z; the wheel at lateral z turns on radius R + z)
    for (const w of R.wheels) if (w.steer) w.steerA = Math.abs(kAhead) < 1e-4 ? 0 : Math.atan(R.wb / (1 / kAhead + w.z));
    // a heading of +k turns left (toward -z): the lateral acceleration points to -z
    R.step(dt, (this.v - prevV) / Math.max(dt, 1e-4), -this.v * this.v * k);
  }
}

// ================================================================== TOYOTA HILUX (1989-97, N80/N90 regular cab long bed 4WD)
// Measured off a side / top / front / rear general-arrangement drawing (1992 4WD regular cab), scaled by its
// 2,850 mm wheelbase: bumper 0.83 m ahead of the front axle, flat nose 0.76 m ahead, hood 0.81 m above the
// axle rising to 1.0 m at the cowl, screen top 1.04 m behind it, roof to 1.85 m, cab back 1.90 m, bed
// 1.95-4.02 m with its rail level with the beltline. The drawing's truck is lifted on 35s; this one sits
// stock on 31x10.5 R15s. Body 1.69 m wide, roof 1.2 m (strong tumblehome), track 1.43 m.
const HL = { FA: 1.425, RA: -1.425, AR: 0.49, AY: 0.367, R: 0.367, TW: 0.25, hw: 0.845, track: 0.715 };

function hiluxMats(color, W, wreck) {
  const paint = wearMat(W, { color, roughness: wreck ? 0.6 : 0.42, metalness: wreck ? 0.05 : 0.1, clearcoat: wreck ? 0.1 : 0.6, clearcoatRoughness: 0.2 }, { seams: true });
  return {
    paint,
    trim: wearMat(W, { color: 0x151515, roughness: 0.62, metalness: 0 }),
    chrome: wearMat(W, { color: 0xd8d8d8, roughness: wreck ? 0.45 : 0.14, metalness: 1 }),
    rubber: wearMat(W, { color: 0x1a1a1a, roughness: 0.86, metalness: 0, side: THREE.DoubleSide }),
    rim: wearMat(W, { color: 0xcfcfc8, roughness: 0.45, metalness: 0.5, side: THREE.DoubleSide }),
    under: wearMat(W, { color: 0x1b1b19, roughness: 0.72, metalness: 0.3, side: THREE.DoubleSide }),
    disc: wearMat(W, { color: 0x6a5a50, roughness: 0.55, metalness: 0.9 }),
    liner: wearMat(W, { color: 0x2a2a28, roughness: 0.85, metalness: 0.2 }),
    glass: glassMat(wreck ? { roughness: 0.35, color: 0x1a1d1c, clearcoat: 0.2 } : {}),
    head: lampMat(0xb8c0c6, new THREE.Color(1, 0.94, 0.82)),
    tail: lampMat(0x5a0806, new THREE.Color(1, 0.05, 0.02)),
    amber: lampMat(0x8a4a0a, new THREE.Color(1, 0.45, 0.05)),
  };
}

/** Pressed-steel 15 in wheel: a dished face with a ring of round vent holes, hub and six lug nuts. */
function steelWheel(parts, M, R, W) {
  const face = new THREE.Shape(); face.absarc(0, 0, R, 0, TAU, false);
  for (let k = 0; k < 8; k++) { const a = (k + 0.5) / 8 * TAU, h = new THREE.Path(); h.absarc(Math.cos(a) * R * 0.66, Math.sin(a) * R * 0.66, R * 0.12, 0, TAU, true); face.holes.push(h); }
  const fg = new THREE.ExtrudeGeometry(face, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2, curveSegments: 40 });
  parts.add(M.rim, fg, M4(0, 0, W / 2 - 0.06));
  const lip = new THREE.LatheGeometry([[R * 1.08, W / 2 - 0.005], [R * 1.04, W / 2 - 0.015], [R * 1.0, W / 2 - 0.03], [R * 0.98, -W / 2 + 0.03], [R * 1.08, -W / 2 + 0.01]].map(([r, z]) => new THREE.Vector2(r, z)), 40).rotateX(Math.PI / 2);
  parts.add(M.rim, lip);
  parts.add(M.under, cyl(R * 0.97, R * 0.97, 0.01, 32), M4(0, 0, -W * 0.15, Math.PI / 2));
  parts.add(M.disc, cyl(R * 0.75, R * 0.75, 0.025, 32), M4(0, 0, W * 0.02, Math.PI / 2));
  parts.add(M.rim, cyl(R * 0.4, R * 0.46, 0.04, 28), M4(0, 0, W / 2 - 0.035, Math.PI / 2));
  for (let k = 0; k < 6; k++) { const a = k / 6 * TAU; parts.add(M.chrome, cyl(0.012, 0.012, 0.025, 6), M4(Math.cos(a) * R * 0.3, Math.sin(a) * R * 0.3, W / 2 - 0.005, Math.PI / 2)); }
  parts.add(M.chrome, cyl(R * 0.16, R * 0.18, 0.03, 20), M4(0, 0, W / 2 - 0.01, Math.PI / 2));
}

/**
 * Build a Hilux. Returns { root, body, rig, ... }. root = yaw frame at the ground (+x forward, +z right),
 * body = sprung mass. opts: color, wreck (rust, flats, a missing wheel), spot (a real headlamp light).
 */
export function buildHilux(terrain, opts = {}) {
  const wreck = !!opts.wreck;
  const { FA, RA, AR, AY, R, TW, hw } = HL;
  const W = wearUniforms({
    mudLine: wreck ? 0.75 : 0.6, mud: wreck ? 0.75 : 0.95, splatter: 0.85, archBoost: 0.35, dust: wreck ? 0.9 : 0.55, rust: wreck ? 0.72 : 0, streaks: wreck ? 0.9 : 0.5,
    arches: [FA, RA], archR: [AR, AY], dents: wreck ? 1.6 : 0.4,
    seams: [[0.845, 0.48, 1.2, 0.78], [-0.415, 0.48, 1.2, 0.78], [-0.52, 0.56, 1.2, 0.0]],
  });
  const M = hiluxMats(opts.color ?? 0xd4d1c8, W, wreck);
  const root = new THREE.Group(); root.name = 'hilux';
  const body = new THREE.Group(); root.add(body);
  const P = new Parts();

  // ---- lower body: flat nose, hood, cab lower and doors, front wheel arch
  const SILL = 0.477, BELT = 1.2;
  const ang = Math.asin((SILL - AY) / AR);
  const sy = y => 1 - 0.025 * Math.min(1, ((y - 0.85) / 0.35) ** 2);     // gentle shoulder and rocker roll-in
  const sxN = x => (x > 2.0 ? 1 - 0.04 * ((x - 2.0) / 0.18) ** 2 : 1);  // square nose, just the corners eased
  const Flow = v => {
    const u = clamp(v.z / hw, -1, 1);
    const hood = smooth(1.0, 1.08, v.y) * smooth(0.95, 1.1, v.x);
    v.y += hood * (0.015 * (1 - u * u) + 0.022 * (1 - smooth(0.28, 0.36, Math.abs(v.z))) * smooth(1.2, 1.7, v.x)); // crown + raised centre panel
    v.z *= sy(v.y) * sxN(v.x);
  };
  const lower = [
    [FA + AR * Math.cos(ang), SILL], [2.12, 0.56], [2.18, 0.6], [2.18, 1.0], [2.135, 1.04],
    { q: [1.6, 1.13, 0.955, 1.232] }, [0.92, 1.235], [-0.45, BELT], [-0.471, 1.17], [-0.471, 0.5], [-0.44, SILL], [FA - AR * Math.cos(ang), SILL],
    { arc: [FA, AY, AR, Math.PI - ang, ang, true] },
  ];
  P.add(M.paint, profileBody(lower, hw, { bevel: 0.03, steps: 10, F: Flow }));
  // ---- greenhouse: upright screen, flat roof, wide C-pillar
  const ghw = 0.8;
  const tumble = y => 1 - 0.25 * Math.pow(clamp((y - 1.17) / 0.56, 0, 1), 1.1);
  const Fgh = v => { const u = clamp(v.z / ghw, -1, 1); v.y += 0.015 * (1 - u * u) * smooth(1.7, 1.73, v.y); v.z *= tumble(v.y); };
  const WS0 = [0.955, 1.232], WS1 = [0.39, 1.687];
  const BL0 = [-0.462, 1.69], BL1 = [-0.471, 1.17];
  const gh = [[0.97, 1.17], WS0, WS1, [0.3, 1.727], [-0.4, 1.727], BL0, BL1];
  P.add(M.paint, profileBody(gh, ghw, { bevel: 0.03, steps: 10, F: Fgh }));
  P.add(M.trim, wallPanel(WS0, WS1, ghw - 0.06, 0.004, Fgh, 6, 10, 0.03, 0.96));
  P.add(M.glass, wallPanel(WS0, WS1, ghw - 0.1, 0.008, Fgh, 6, 10, 0.07, 0.92));
  P.add(M.trim, wallPanel(BL0, BL1, 0.56, 0.004, Fgh, 4, 6, 0.06, 0.62));
  P.add(M.glass, wallPanel(BL0, BL1, 0.52, 0.008, Fgh, 4, 6, 0.09, 0.58));
  const dw = [[0.66, 1.235], [0.27, 1.64], [-0.3, 1.64], [-0.3, 1.235]];
  for (const z of [1, -1]) {
    P.add(M.trim, plateOn(ext(dw, 0.02), z * (ghw + 0.004), Fgh));
    P.add(M.glass, plateOn(dw, z * (ghw + 0.008), Fgh));
  }
  // drip rail along the roof edge
  for (const z of [1, -1]) P.add(M.trim, tube([[0.42, 1.68, z * 0.62], [0.3, 1.715, z * 0.605], [-0.38, 1.715, z * 0.605], [-0.45, 1.69, z * 0.61]], 0.008, 16, 5));
  // ---- nose: rectangular grille and headlamps in chrome, chrome bumper over a black apron
  P.add(M.chrome, rbox(0.03, 0.2, 0.9, 0.01), M4(2.185, 0.89, 0));
  P.add(M.trim, rbox(0.03, 0.16, 0.85, 0.005), M4(2.195, 0.89, 0));
  for (let k = 0; k < 4; k++) P.add(M.chrome, rbox(0.012, 0.012, 0.84, 0.004), M4(2.212, 0.83 + k * 0.04, 0));
  P.add(M.chrome, cyl(0.045, 0.045, 0.012, 24), M4(2.22, 0.9, 0, 0, 0, Math.PI / 2, 1, 1, 0.7));
  for (const z of [1, -1]) {
    P.add(M.chrome, rbox(0.03, 0.18, 0.3, 0.01), M4(2.185, 0.89, z * 0.62));
    P.add(M.head, rbox(0.02, 0.145, 0.27, 0.008), M4(2.198, 0.89, z * 0.62));
    P.add(M.amber, rbox(0.06, 0.12, 0.012, 0.004), M4(2.12, 0.89, z * (hw * sxN(2.12) + 0.004)));
    P.add(M.amber, rbox(0.02, 0.05, 0.14, 0.006), M4(2.28, 0.72, z * 0.6));
  }
  P.add(M.chrome, rbox(0.1, 0.17, 1.66, 0.03), M4(2.24, 0.69, 0));
  for (const z of [1, -1]) P.add(M.chrome, rbox(0.22, 0.17, 0.07, 0.03), M4(2.13, 0.69, z * 0.82, 0, z * -0.25, 0));
  P.add(M.trim, rbox(0.14, 0.1, 1.5, 0.02), M4(2.15, 0.56, 0));
  // bull bar (powder-coated steel tube) bolted through the bumper to the frame horns
  for (const z of [1, -1]) P.add(M.trim, tube([[2.2, 0.48, z * 0.32], [2.36, 0.56, z * 0.32], [2.38, 0.9, z * 0.32], [2.32, 1.04, z * 0.27], [2.22, 1.06, z * 0.12]], 0.028, 24, 8));
  P.add(M.trim, bar([2.38, 0.92, -0.62], [2.38, 0.92, 0.62], 0.026));
  P.add(M.trim, bar([2.37, 0.6, -0.7], [2.37, 0.6, 0.7], 0.026));
  for (const z of [1, -1]) P.add(M.trim, tube([[2.38, 0.92, z * 0.62], [2.34, 0.82, z * 0.76], [2.28, 0.68, z * 0.78]], 0.024, 12, 8));
  // wipers, cowl vent, mirrors, door handles, body-side moulding, mudflaps
  for (const z of [0.0, -0.55]) P.add(M.trim, rbox(0.5, 0.012, 0.018, 0.005), M4(0.82, 1.27, z + 0.25, 0, -0.25, 0.68));
  P.add(M.trim, rbox(0.1, 0.01, 1.3, 0.004), M4(0.99, 1.236, 0));
  for (const z of [1, -1]) {
    P.add(M.trim, rbox(0.1, 0.06, 0.06, 0.015), M4(0.64, 1.27, z * 0.83));
    P.add(M.trim, bar([0.62, 1.29, z * 0.84], [0.6, 1.34, z * 0.98], 0.012));
    P.add(M.chrome, rbox(0.05, 0.15, 0.17, 0.02), M4(0.6, 1.37, z * 1.02));
    P.add(M.glass, new THREE.PlaneGeometry(0.15, 0.13), M4(0.573, 1.37, z * 1.02, 0, -Math.PI / 2, 0));
    P.add(M.trim, rbox(0.13, 0.03, 0.02, 0.01), M4(-0.21, 1.06, z * (hw * sy(1.06) + 0.005)));
    for (const [x0, x1] of [[1.95, 2.14], [-0.92, 0.89], [-2.58, -1.93]]) P.add(M.trim, rbox(x1 - x0, 0.022, 0.012, 0.005), M4((x0 + x1) / 2, 0.777, z * (hw * sy(0.777) + 0.004)));
    for (const x of [FA - 0.55, RA - 0.55]) P.add(M.trim, rbox(0.012, 0.32, 0.26, 0.005), M4(x, 0.3, z * 0.72));
  }
  // modest 4WD flares round each arch
  for (const [cx, y0] of [[FA, SILL], [RA, 0.557]]) {
    const a0 = Math.asin((y0 - AY) / (AR + 0.04));
    const sh = shapeFrom([{ arc: [cx, AY, AR + 0.045, Math.PI - a0, a0, true] }, { arc: [cx, AY, AR - 0.005, a0, Math.PI - a0, false] }]);
    const fl = new THREE.ExtrudeGeometry(sh, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 2, curveSegments: 24 });
    P.add(M.trim, fl, M4(0, 0, hw - 0.025), true);
  }
  // ---- long bed: flat-topped sides at beltline height, tubs, ribbed floor
  const BED0 = -0.525, BED1 = -2.6, BTOP = 1.204, BBOT = 0.557, FLOOR = 0.7;
  const rang = Math.asin((BBOT - AY) / AR);
  const bedSide = [[BED0, BBOT], [BED0, BTOP], [BED1 + 0.03, BTOP], [BED1, BTOP - 0.03], [BED1, BBOT + 0.03], [BED1 + 0.04, BBOT], [RA - AR * Math.cos(rang), BBOT], { arc: [RA, AY, AR, Math.PI - rang, rang, true] }];
  const side = profileBody(bedSide, 0.035, { bevel: 0.01, segs: 2, steps: 1 });
  side.translate(0, 0, hw - 0.035); deform(side, wrapF(v => { v.z *= sy(v.y); }));
  P.add(M.paint, side); P.add(M.paint, mirrorZ(side));
  const bw = (hw - 0.07) * 2, bl = BED0 - BED1;
  P.add(M.paint, rbox(0.05, BTOP - FLOOR, bw, 0.01), M4(BED0 - 0.025, (BTOP + FLOOR) / 2, 0));
  P.add(M.liner, rbox(bl - 0.06, 0.04, bw, 0.01), M4((BED0 + BED1) / 2, FLOOR, 0));
  for (let k = 0; k < 8; k++) P.add(M.liner, rbox(bl - 0.08, 0.016, 0.035, 0.006), M4((BED0 + BED1) / 2, FLOOR + 0.025, -0.68 + k * 0.195));
  for (const z of [1, -1]) {
    P.add(M.liner, new THREE.CylinderGeometry(AR - 0.01, AR - 0.01, 0.24, 24, 1, true, Math.PI / 2, Math.PI).rotateX(Math.PI / 2), M4(RA, AY, z * (hw - 0.19)));
    P.add(M.liner, new THREE.CircleGeometry(AR - 0.01, 24, 0, Math.PI), M4(RA, AY, z * (hw - 0.31), 0, z > 0 ? Math.PI : 0, 0));
    P.add(M.paint, rbox(bl, 0.03, 0.075, 0.012), M4((BED0 + BED1) / 2, BTOP + 0.012, z * (hw - 0.035)));
    P.add(M.liner, rbox(bl - 0.05, BTOP - FLOOR, 0.015, 0.004), M4((BED0 + BED1) / 2, (BTOP + FLOOR) / 2, z * (hw - 0.072)));
    for (const x of [BED0 - 0.12, -1.0, -1.85, BED1 + 0.12]) P.add(M.liner, rbox(0.05, 0.03, 0.02, 0.006), M4(x, BTOP - 0.05, z * (hw - 0.085)));
  }
  // rear: tall tail lamps on the bed corners, chrome step bumper, plate
  for (const z of [1, -1]) {
    P.add(M.tail, rbox(0.04, 0.24, 0.1, 0.012), M4(BED1 - 0.01, 0.98, z * 0.78));
    P.add(M.head, rbox(0.035, 0.05, 0.09, 0.01), M4(BED1 - 0.01, 0.83, z * 0.78));
  }
  P.add(M.chrome, rbox(0.15, 0.14, 1.66, 0.03), M4(BED1 - 0.1, 0.55, 0));
  P.add(M.trim, rbox(0.1, 0.012, 0.5, 0.004), M4(BED1 - 0.1, 0.625, 0));
  // roll bar behind the cab
  P.add(M.trim, tube([[-0.62, BTOP, -0.76], [-0.62, 1.5, -0.7], [-0.62, 1.6, -0.52], [-0.62, 1.6, 0.52], [-0.62, 1.5, 0.7], [-0.62, BTOP, 0.76]], 0.035, 40, 10));
  for (const z of [1, -1]) P.add(M.trim, bar([-0.62, 1.5, z * 0.7], [-1.15, BTOP + 0.02, z * 0.77], 0.03));
  P.add(M.trim, bar([-0.62, 1.6, -0.5], [-0.62, BTOP + 0.05, 0.6], 0.025));
  P.add(M.trim, cyl(0.015, 0.02, 0.05, 8), M4(1.0, 1.24, 0.8));
  // ---- underbody: ladder frame, skid plate, engine and box, fuel tank, exhaust, spare
  for (const z of [1, -1]) P.add(M.under, rbox(4.6, 0.15, 0.07, 0.01), M4(-0.25, 0.46, z * 0.42));
  for (const x of [1.95, 1.0, 0.0, -0.95, -1.9, -2.45]) P.add(M.under, rbox(0.08, 0.08, 0.82, 0.01), M4(x, 0.45, 0));
  P.add(M.under, rbox(1.0, 0.04, 0.8, 0.01), M4(1.55, 0.36, 0));
  P.add(M.under, rbox(1.5, 0.36, 0.55, 0.05), M4(1.0, 0.6, 0));
  P.add(M.under, cyl(0.04, 0.04, 2.3, 10), M4(-0.6, 0.38, 0, 0, 0, Math.PI / 2));
  P.add(M.under, rbox(0.7, 0.28, 0.45, 0.05), M4(-0.55, 0.47, -0.6));
  P.add(M.under, tube([[1.0, 0.42, 0.25], [0.1, 0.37, 0.32], [-0.9, 0.36, 0.52], [-2.1, 0.38, 0.52], [-2.55, 0.37, 0.55]], 0.028, 30, 8));
  const spare = new THREE.Group(); spare.position.set(-2.15, 0.33, 0); spare.rotation.x = Math.PI / 2;
  body.add(spare);
  P.build(body);

  // ---- tailgate on its hinge
  const gate = new THREE.Group(); gate.position.set(BED1, BBOT + 0.03, 0); body.add(gate);
  const GP = new Parts();
  const GH = BTOP - BBOT - 0.04;
  GP.add(M.paint, rbox(0.05, GH, bw + 0.08, 0.015), M4(0, GH / 2, 0));
  GP.add(M.paint, rbox(0.015, 0.2, bw - 0.1, 0.006), M4(-0.03, GH * 0.55, 0));
  GP.add(M.trim, rbox(0.02, 0.04, 0.2, 0.01), M4(-0.03, GH - 0.06, 0));
  GP.add(M.liner, rbox(0.01, GH - 0.06, bw - 0.04, 0.004), M4(0.03, GH / 2, 0));
  GP.build(gate);

  // ---- wheels (unsprung, children of root)
  const wheels = [];
  const tg = tyreGeo(R, TW, 0.19, { flat: wreck ? 0.11 : 0, lugs: 28, block: 0.016 });
  const MW = wheelMats(M, R);
  const wheelParts = new Parts();
  wheelParts.add(MW.rubber, tg);
  steelWheel(wheelParts, MW, 0.19, TW * 0.9);
  const wheelGroup = new THREE.Group(); wheelParts.build(wheelGroup);
  const wheelMeshes = wheelGroup.children.slice();
  for (const [x, z, steer] of [[FA, HL.track, true], [FA, -HL.track, true], [RA, HL.track, false], [RA, -HL.track, false]]) {
    if (wreck && x < 0 && z < 0) continue;
    const node = new THREE.Group(), spin = new THREE.Group(); node.add(spin);
    for (const m of wheelMeshes) { const c = new THREE.Mesh(m.geometry, m.material); c.castShadow = true; c.receiveShadow = true; if (z < 0) c.rotation.y = Math.PI; spin.add(c); }
    node.position.set(x, R, z); root.add(node);
    wheels.push({ x, z, r: R, steer, node, spin, drop: wreck ? -0.105 : 0 });
  }
  if (wreck) { // a bare drum where the wheel was
    const drum = new THREE.Mesh(cyl(0.15, 0.15, 0.12, 20).rotateX(Math.PI / 2), M.disc); drum.position.set(RA, 0.2, -HL.track); root.add(drum);
  }
  // spare under the bed
  for (const m of wheelMeshes) { const c = new THREE.Mesh(m.geometry, m.material); c.scale.setScalar(0.98); spare.add(c); }
  // unsprung: rear beam axle with diff, front control arms and four shocks
  const axle = new THREE.Group(); root.add(axle);
  const AP = new Parts();
  AP.add(M.under, cyl(0.045, 0.045, 1.4, 12), M4(0, 0, 0, Math.PI / 2));
  AP.add(M.under, new THREE.SphereGeometry(0.15, 16, 12), M4(0.02, 0, 0.12, 0, 0, 0, 1, 0.85, 1));
  for (const z of [1, -1]) AP.add(M.under, rbox(1.2, 0.05, 0.07, 0.01), M4(0, 0.06, z * 0.44, 0, 0, 0.02));
  AP.build(axle);
  const struts = [];
  for (const w of wheels) {
    const s = new Strut(root, M.under, 0.025, 0.035);
    struts.push({ s, w, top: new V3(w.x + (w.x > 0 ? -0.1 : 0.12), 0.86, Math.sign(w.z) * 0.52), hub: new V3() });
    if (w.steer) {
      for (const dx of [-0.18, 0.12]) struts.push({ s: new Strut(root, M.under, 0.022), w, top: new V3(w.x + dx, 0.44, Math.sign(w.z) * 0.36), hub: new V3(), arm: true });
    }
  }
  // ---- lights
  const glows = [];
  const lightsOn = opts.lights ?? false;
  const heads = [], tails = [];
  for (const z of [1, -1]) {
    const g = makeGlow(0xfff2dc, 0.7, 0); g.position.set(2.24, 0.89, z * 0.62); body.add(g); heads.push(g);
    const t = makeGlow(0xff2410, 0.36, 0); t.position.set(-2.65, 0.98, z * 0.78); body.add(t); tails.push(t);
  }
  glows.push(...heads, ...tails);
  let spot = null;
  if (opts.spot) {
    spot = new THREE.SpotLight(0xfff0dc, 0, 60, 0.52, 0.55, 1.6);
    spot.position.set(2.3, 0.9, 0); spot.target.position.set(14, -0.6, 0);
    body.add(spot, spot.target);
  }
  // whip antenna: a damped spring driven by the body's acceleration
  const ant = new THREE.Group(); ant.position.set(1.0, 1.26, 0.8); body.add(ant);
  const antMesh = new THREE.Mesh(cyl(0.003, 0.006, 1.0, 5), M.trim); antMesh.position.y = 0.5; ant.add(antMesh);

  // ~1.4 Hz ride, 30 % damping; mountY puts the body origin at ground level at static sag
  const k = 30000, mass = 1650, rest = 0.4;
  const rig = new VehicleRig(root, body, terrain, {
    wheels, wb: FA - RA, mass, Ipitch: 2500, Iroll: 600, k, c: 2600, rest, droop: 0.14, bump: 0.1, cgH: 0.7,
    mountY: R + rest - mass * 9.81 / (4 * k),
  });
  if (wreck) { body.position.y = -0.11; body.rotation.set(-0.035, 0, -0.02); for (const w of wheels) w.node.position.y = R - 0.105; }

  const v = {
    kind: 'hilux', root, body, rig, gate, W, M, wheels, axle, struts, heads, tails, spot, ant, antS: { x: 0, z: 0, vx: 0, vz: 0, pv: 0, pl: 0 },
    lights: lightsOn, brake: 0,
    // bed seats for riders (body-local): kneeling, facing outboard
    seats: [
      { p: new V3(-0.95, 0.72, 0.4), yaw: Math.PI }, { p: new V3(-0.95, 0.72, -0.4), yaw: 0 },
      { p: new V3(-2.05, 0.72, 0.4), yaw: Math.PI }, { p: new V3(-2.05, 0.72, -0.4), yaw: 0 },
    ],
    exhaust: new V3(-2.58, 0.37, 0.55),
    setLights(on) { this.lights = on; },
    tailgate: 0, tailgateV: 0, tailgateTarget: 0,
    scorch(k = 1) { W.uWear.value.w = k; },
    update(dt) { updateHilux(this, dt); },
  };
  updateHilux(v, 0);
  return v;
}

const _p = new V3(), _h = new V3();
function updateHilux(v, dt) {
  const { rig, M } = v;
  // lamps
  const on = v.lights ? 1 : 0;
  M.head.emissiveIntensity = on * 3.2;
  M.tail.emissiveIntensity = on * (1.0 + v.brake * 5);
  for (const g of v.heads) g.material.uniforms.uIntensity.value = on * 5.5;
  for (const g of v.tails) g.material.uniforms.uIntensity.value = on * (1.2 + v.brake * 6);
  if (v.spot) v.spot.intensity = on * 260;
  // unsprung: rear axle follows the two rear wheels; struts link body mounts to hubs
  const rw = v.wheels.filter(w => w.x < 0);
  if (rw.length === 2) {
    const yl = rw.find(w => w.z < 0).node.position.y, yr = rw.find(w => w.z > 0).node.position.y;
    v.axle.position.set(HL.RA, (yl + yr) / 2, 0); v.axle.rotation.x = Math.atan2(yl - yr, 2 * HL.track);
  } else { v.axle.position.set(HL.RA, 0.2, 0); v.axle.rotation.x = -0.12; }
  v.body.updateMatrix();
  for (const s of v.struts) {
    _p.copy(s.top).applyMatrix4(v.body.matrix);
    _h.set(s.w.x + (s.arm ? (s.top.x - s.w.x) * 0.2 : 0), s.w.node.position.y - (s.arm ? 0.1 : 0.02), s.w.z * (s.arm ? 0.88 : 0.82));
    s.s.set(_h, _p);
  }
  // tailgate: drops on its hinge and bounces on its check cables
  if (v.tailgateTarget !== v.tailgate || Math.abs(v.tailgateV) > 1e-3) {
    v.tailgateV += ((v.tailgateTarget > 0.5 ? 9.81 * 1.6 * Math.cos(v.tailgate) : -(v.tailgate) * 40) - v.tailgateV * 1.5) * dt;
    v.tailgate += v.tailgateV * dt;
    const lim = Math.PI / 2 * 0.98;
    if (v.tailgate > lim) { v.tailgate = lim; v.tailgateV = -v.tailgateV * 0.35; if (Math.abs(v.tailgateV) > 0.4) v.onClank?.(Math.abs(v.tailgateV)); }
    if (v.tailgate < 0) { v.tailgate = 0; v.tailgateV = 0; }
    v.gate.rotation.z = v.tailgate;
  }
  // antenna whip: spring-damper on the body's acceleration
  const A = v.antS, ax = (rig.v - A.pv) / Math.max(dt, 1e-3), ay = (rig.vy || 0);
  A.pv = rig.v;
  A.vx += (-A.x * 90 - A.vx * 3 - ax * 0.06 - rig.vp * 0.4) * dt; A.x += A.vx * dt;
  A.vz += (-A.z * 90 - A.vz * 3 + rig.vr * 0.4 - ay * 0.0) * dt; A.z += A.vz * dt;
  v.ant.rotation.set(A.z, 0, clamp(A.x, -0.5, 0.5));
}

// ================================================================== KENWORTH W900 + DOT-406 TANK TRAILER
/** The rig is built with the tank's middle third at the origin (where a charge is planted). */
export function buildTanker(opts = {}) {
  const OX = 2.4; // shift: rig coordinates -> group local
  // weathering runs in the meshes' own space (the inner rig group), so no OX shift here
  const W = wearUniforms({
    mudLine: 0.75, mud: 0.8, splatter: 0.8, archBoost: 0.25, dust: 0.55, rust: 0, streaks: 0.7,
    arches: [7.25, 1.9, 0.6, -6.45], archR: [0.6, 0.52],
    seams: [[5.62, 1.25, 3.0, 0.9], [4.15, 1.25, 3.0, 0.9], [4.03, 1.15, 3.0, 0.9]],
    rivets: 1, rows: [1.2, 2.22, 2.98], rowsX: [4.0, 5.76], dents: 0.25,
  });
  W.uArch2.value.set(-7.7, -99, -99, -99);
  const M = {
    paint: wearMat(W, { color: opts.color ?? 0x7a0d10, roughness: 0.32, metalness: 0.2, clearcoat: 0.9, clearcoatRoughness: 0.1 }, { seams: true }),
    chrome: wearMat(W, { color: 0xe2e2e2, roughness: 0.08, metalness: 1 }),
    alu: wearMat(W, { color: 0xc9cdd0, roughness: 0.2, metalness: 1, clearcoat: 0.3, side: THREE.DoubleSide }),
    tank: wearMat(W, { color: 0xbfc4c8, roughness: 0.3, metalness: 1, anisotropy: 0.75, side: THREE.DoubleSide }),
    trim: wearMat(W, { color: 0x141414, roughness: 0.6, metalness: 0.1 }),
    under: wearMat(W, { color: 0x1a1a18, roughness: 0.7, metalness: 0.4, side: THREE.DoubleSide }),
    rubber: wearMat(W, { color: 0x1a1a1a, roughness: 0.88, metalness: 0, side: THREE.DoubleSide }),
    disc: wearMat(W, { color: 0x5a4a40, roughness: 0.6, metalness: 0.8 }),
    grate: wearMat(W, { color: 0x8a8e90, roughness: 0.5, metalness: 1 }),
    glass: glassMat(),
    head: lampMat(0xc0c8cc, new THREE.Color(1, 0.94, 0.82)),
    amber: lampMat(0x9a5a10, new THREE.Color(1, 0.5, 0.06)),
    tail: lampMat(0x5a0806, new THREE.Color(1, 0.05, 0.02)),
  };
  const S = signs();
  const signMat = (map) => patchMaterial(new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, roughness: 0.55, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2 }), { key: 'vsign', wet: 0.6 });
  M.diamond = signMat(S.diamond); M.un = signMat(S.un);
  M.tape = patchMaterial(new THREE.MeshStandardMaterial({ map: S.tape, roughness: 0.35, metalness: 0, emissive: 0xffffff, emissiveMap: S.tape, emissiveIntensity: 0.05, polygonOffset: true, polygonOffsetFactor: -2 }), { key: 'vtape', wet: 0.4 });
  const group = new THREE.Group(); group.name = 'tanker';
  const rig = new THREE.Group(); rig.position.x = OX; group.add(rig);
  const P = new Parts();

  // ---------------- tractor
  const FX = 7.25, R = 0.52, TW = 0.28;
  // frame, crossmembers, deck plate, fifth wheel
  for (const z of [1, -1]) P.add(M.under, rbox(8.5, 0.27, 0.08, 0.01), M4(3.95, 1.0, z * 0.43));
  for (const x of [8.0, 6.6, 4.8, 3.2, 1.25, -0.1]) P.add(M.under, rbox(0.1, 0.18, 0.86, 0.01), M4(x, 1.0, 0));
  P.add(M.grate, rbox(1.3, 0.03, 1.3, 0.005), M4(3.15, 1.16, 0));
  P.add(M.under, rbox(1.0, 0.1, 1.6, 0.02), M4(1.25, 1.22, 0));
  P.add(M.under, cyl(0.3, 0.35, 0.12, 24), M4(1.25, 1.3, 0));
  // bumper
  P.add(M.chrome, rbox(0.32, 0.36, 2.48, 0.06), M4(8.4, 0.68, 0));
  P.add(M.under, rbox(0.4, 0.12, 0.9, 0.02), M4(8.15, 0.48, 0));
  // hood
  const hood = [[8.22, 1.3], [8.22, 2.02], [8.16, 2.07], [5.75, 2.13], [5.75, 1.3]];
  const hhw = 0.6;
  const Fhood = v => { const u = clamp(v.z / hhw, -1, 1); v.y += 0.035 * (1 - u * u) * smooth(1.95, 2.05, v.y); v.z *= 1 - 0.07 * smooth(5.8, 8.2, v.x); };
  P.add(M.paint, profileBody(hood, hhw, { bevel: 0.06, steps: 8, F: Fhood }));
  // grille: chrome shell, dark core, horizontal bars
  P.add(M.chrome, rbox(0.1, 1.18, 1.06, 0.04), M4(8.25, 1.48, 0));
  P.add(M.trim, rbox(0.04, 1.02, 0.9, 0.01), M4(8.3, 1.48, 0));
  for (let k = 0; k < 13; k++) P.add(M.chrome, rbox(0.03, 0.018, 0.9, 0.006), M4(8.31, 1.02 + k * 0.077, 0));
  P.add(M.chrome, rbox(0.05, 0.05, 0.4, 0.02), M4(8.32, 2.02, 0));
  // fenders, measured off the W900 general-arrangement drawing (polar about the wheel centre): the edge
  // starts just above the hub behind the tyre, peaks 0.92 m up under the hood line, and comes down in a
  // broad round front to hub height ahead of the tyre. Across the truck the sheet is crowned and rolls
  // down from the hood side to a turned lip past the tyre; a black liner closes the underside.
  const fz0 = 0.5, fz1 = 1.24;
  const RO = [[0.06, 0.66], [0.35, 0.7], [0.62, 0.77], [1.0, 0.87], [1.57, 0.92], [2.1, 0.92], [2.55, 0.87], [3.06, 0.85]];
  const rOut = th => { let i = 0; while (i < RO.length - 2 && th > RO[i + 1][0]) i++; const [a0, r0] = RO[i], [a1, r1] = RO[i + 1], t = clamp((th - a0) / (a1 - a0), 0, 1); return r0 + (r1 - r0) * (t * t * (3 - 2 * t)); };
  const fenderSheet = (inset) => {
    const NU = 48, V = [[0, 0.03], [0.25, 0.02], [0.5, 0.0], [0.72, -0.025], [0.88, -0.06], [0.97, -0.1], [1.0, -0.15], [0.985, -0.2]];
    const pos = [], idx = [];
    for (let i = 0; i <= NU; i++) {
      const th = RO[0][0] + (RO.at(-1)[0] - RO[0][0]) * i / NU, r = rOut(th) - inset, c = Math.cos(th), sn = Math.sin(th);
      for (const [v, dr] of V) { const rr = r + dr; pos.push(FX + c * rr, R + sn * rr, fz0 + (fz1 - fz0) * v - (v > 0.99 ? inset : 0)); }
    }
    for (let i = 0; i < NU; i++) for (let j = 0; j < V.length - 1; j++) { const a = i * V.length + j, b = a + V.length; idx.push(a, b, a + 1, b, b + 1, a + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    const out = prep(g); if (out.attributes.normal.getY(Math.floor(NU / 2) * V.length * 6) < 0) flipWinding(out); return out;
  };
  const fendTop = fenderSheet(0), fendLiner = fenderSheet(0.03);
  flipWinding(fendLiner);
  P.add(M.paint, fendTop); P.add(M.paint, mirrorZ(fendTop));
  P.add(M.trim, fendLiner); P.add(M.trim, mirrorZ(fendLiner));
  // inner splash wall between fender and frame
  for (const z of [1, -1]) P.add(M.trim, new THREE.PlaneGeometry(1.7, 0.7), M4(FX - 0.05, 1.05, z * fz0, 0, z > 0 ? Math.PI : 0, 0));
  for (const z of [1, -1]) {
    // fender-mounted rectangular headlamps in chrome bezels, turn lamps
    P.add(M.chrome, rbox(0.2, 0.22, 0.46, 0.04), M4(8.0, 1.38, z * 0.84));
    for (const dz of [-0.11, 0.11]) P.add(M.head, rbox(0.03, 0.15, 0.18, 0.02), M4(8.11, 1.38, z * 0.84 + dz));
    P.add(M.chrome, bar([7.9, 1.3, z * 0.84], [7.6, 1.02, z * 0.62], 0.025));
    P.add(M.amber, rbox(0.08, 0.08, 0.12, 0.02), M4(8.25, 1.12, z * 1.06));
    // chrome air cleaners on the cowl, with intake elbows
    P.add(M.chrome, cyl(0.22, 0.22, 0.78, 32), M4(6.15, 1.7, z * 0.86));
    P.add(M.chrome, cyl(0.235, 0.235, 0.05, 32), M4(6.15, 2.11, z * 0.86));
    P.add(M.chrome, cyl(0.235, 0.235, 0.05, 32), M4(6.15, 1.3, z * 0.86));
    P.add(M.chrome, tube([[6.15, 1.5, z * 0.7], [6.15, 1.5, z * 0.62], [6.05, 1.55, z * 0.58]], 0.09, 10, 14));
    // cab
  }
  // cab
  const cab = [[5.76, 1.1], [5.76, 2.18], [5.62, 3.0], [5.52, 3.08], [4.1, 3.1], [4.0, 3.0], [4.0, 1.1]];
  const chw = 1.02;
  const Fcab = v => { const u = clamp(v.z / chw, -1, 1); v.y += 0.03 * (1 - u * u) * smooth(3.02, 3.09, v.y); v.z *= 1 - 0.04 * smooth(2.2, 3.1, v.y); };
  P.add(M.paint, profileBody(cab, chw, { bevel: 0.06, steps: 10, F: Fcab }));
  // windscreen (split), backlight, door glass
  const C0 = [5.76, 2.22], C1 = [5.63, 2.96];
  for (const s of [1, -1]) {
    P.add(M.glass, wallPanel(C0, C1, 0.44, 0.01, Fcab, 4, 6, 0.04, 0.96, s * 0.5));
  }
  P.add(M.chrome, rbox(0.05, 0.78, 0.06, 0.02), M4(5.7, 2.59, 0, 0, 0, -0.17));
  P.add(M.trim, wallPanel([4.0, 3.0], [4.0, 1.1], 0.62, 0.005, Fcab, 4, 6, 0.1, 0.38));
  P.add(M.glass, wallPanel([4.0, 3.0], [4.0, 1.1], 0.56, 0.01, Fcab, 4, 6, 0.12, 0.35));
  const dw = [[5.5, 2.28], [5.42, 2.9], [4.62, 2.9], [4.62, 2.28]];
  for (const z of [1, -1]) {
    P.add(M.trim, plateOn(ext(dw, 0.025), z * (chw + 0.004), Fcab));
    P.add(M.glass, plateOn(dw, z * (chw + 0.008), Fcab));
    // west-coast mirror on tube brackets, grab handle, door handle, steps
    P.add(M.chrome, bar([5.45, 2.15, z * 1.0], [5.55, 2.25, z * 1.3], 0.016));
    P.add(M.chrome, bar([5.45, 2.85, z * 1.0], [5.55, 2.75, z * 1.3], 0.016));
    P.add(M.chrome, rbox(0.06, 0.62, 0.2, 0.02), M4(5.56, 2.5, z * 1.33));
    P.add(M.glass, rbox(0.01, 0.56, 0.16, 0.005), M4(5.525, 2.5, z * 1.33));
    P.add(M.chrome, bar([4.05, 1.6, z * 1.04], [4.05, 2.6, z * 1.04], 0.016));
    P.add(M.chrome, rbox(0.14, 0.03, 0.03, 0.01), M4(4.75, 2.1, z * 1.035));
    // polished fuel tanks under the doors, with straps and a step
    P.add(M.alu, cyl(0.33, 0.33, 1.3, 32), M4(4.9, 0.82, z * 0.95, 0, 0, Math.PI / 2));
    for (const x of [4.45, 5.35]) P.add(M.under, cyl(0.338, 0.338, 0.05, 32), M4(x, 0.82, z * 0.95, 0, 0, Math.PI / 2));
    P.add(M.chrome, cyl(0.07, 0.07, 0.04, 16), M4(4.9, 1.16, z * 0.95));
    P.add(M.grate, rbox(0.42, 0.03, 0.3, 0.01), M4(5.6, 0.62, z * 1.0));
    // exhaust stacks: chrome with a perforated heat shield
    P.add(M.chrome, cyl(0.1, 0.1, 3.0, 20), M4(3.85, 2.55, z * 0.94));
    P.add(M.alu, cyl(0.125, 0.125, 1.0, 20), M4(3.85, 2.1, z * 0.94));
    P.add(M.chrome, cyl(0.1, 0.11, 0.14, 20), M4(3.85, 4.08, z * 0.94, 0, 0, 0.25));
    // quarter fenders and mudflaps behind the tandem
    P.add(M.chrome, new THREE.CylinderGeometry(0.62, 0.62, 0.66, 24, 1, true, Math.PI * 1.5, Math.PI * 0.5), M4(0.6, 0.52, z * 0.9, Math.PI / 2, 0, 0));
    P.add(M.rubber, rbox(0.02, 0.6, 0.62, 0.01), M4(-0.15, 0.4, z * 0.9));
  }
  // sun visor, roof markers, air horns, back-of-cab lines
  P.add(M.paint, rbox(0.42, 0.04, 2.06, 0.02), M4(5.68, 3.07, 0, 0, 0, -0.2));
  for (let k = 0; k < 5; k++) P.add(M.amber, rbox(0.06, 0.04, 0.08, 0.015), M4(5.88, 3.03, (k - 2) * 0.22));
  for (const z of [0.25, 0.42]) P.add(M.chrome, cyl(0.025, 0.06, 0.5 + z * 0.4, 16), M4(4.5, 3.16, z, 0, 0, Math.PI / 2));
  for (const [c, dz] of [[0xb01515, -0.15], [0x1535b0, 0.15], [0x707070, 0]]) {
    const hm = wearMat(W, { color: c, roughness: 0.5, metalness: 0 });
    const pts = []; for (let i = 0; i <= 60; i++) { const t = i / 60, a = t * Math.PI * 10; pts.push([3.85 - t * 1.6, 1.9 - t * 0.1 + Math.sin(a) * 0.06, dz + Math.cos(a) * 0.06]); }
    P.add(hm, tube(pts, 0.008, 160, 5));
  }
  // ---------------- trailer: DOT-406 elliptical aluminium barrel
  const TY = 2.22, TWd = 1.2, TH = 0.86, TN = 2.4;
  const secs = [
    { x: 2.46, y: TY, w: 0.12, h: 0.09, n: TN }, { x: 2.38, y: TY, w: 0.78, h: 0.56, n: TN, ease: 'dome' }, { x: 2.18, y: TY, w: 1.14, h: 0.82, n: TN, ease: 'dome' }, { x: 2.0, y: TY, w: TWd, h: TH, n: TN, ease: 'dome' },
    { x: -8.5, y: TY, w: TWd, h: TH, n: TN }, { x: -8.68, y: TY, w: 1.14, h: 0.82, n: TN }, { x: -8.88, y: TY, w: 0.78, h: 0.56, n: TN, ease: 'in' }, { x: -8.96, y: TY, w: 0.12, h: 0.09, n: TN, ease: 'in' },
  ];
  P.add(M.tank, loftX(secs, { seg: 64, dx: 0.08 }));
  // rollover / stiffener rings, slightly proud of the barrel
  for (let k = 0; k < 7; k++) {
    const x = 1.6 - k * 1.65;
    P.add(M.alu, loftX([{ x: x + 0.05, y: TY, w: TWd, h: TH, n: TN }, { x: x + 0.03, y: TY, w: TWd * 1.018, h: TH * 1.022, n: TN }, { x: x - 0.03, y: TY, w: TWd * 1.018, h: TH * 1.022, n: TN }, { x: x - 0.05, y: TY, w: TWd, h: TH, n: TN }], { seg: 64, dx: 0.02 }));
  }
  // top: walkway, rollover rails, manhole domes, vapour line
  const top = TY + TH;
  P.add(M.grate, rbox(10.0, 0.03, 0.5, 0.005), M4(-3.2, top + 0.01, 0));
  for (const z of [0.42, -0.42]) {
    P.add(M.alu, rbox(10.0, 0.12, 0.06, 0.01), M4(-3.2, top + 0.12, z));
    for (let k = 0; k < 9; k++) P.add(M.alu, rbox(0.05, 0.14, 0.05, 0.005), M4(1.6 - k * 1.2, top + 0.03, z));
  }
  for (const x of [1.0, -1.7, -4.4, -7.1]) {
    P.add(M.alu, cyl(0.3, 0.32, 0.1, 32), M4(x, top + 0.06, 0));
    P.add(M.alu, new THREE.SphereGeometry(0.28, 24, 8, 0, TAU, 0, Math.PI / 2), M4(x, top + 0.1, 0, 0, 0, 0, 1, 0.25, 1));
    P.add(M.chrome, cyl(0.05, 0.05, 0.1, 12), M4(x + 0.18, top + 0.15, 0.12));
  }
  P.add(M.alu, cyl(0.04, 0.04, 9.4, 10), M4(-3.2, top + 0.05, -0.3, 0, 0, Math.PI / 2));
  // hose tubes along both sides, conspicuity tape, placards
  for (const z of [1, -1]) {
    P.add(M.alu, rbox(6.4, 0.17, 0.17, 0.02), M4(-3.2, 1.42, z * 1.08));
    P.add(M.tape, tapeGeo(9.8), z > 0 ? M4(-3.2, 1.42, z * 1.168) : M4(-3.2, 1.42, z * 1.168, 0, Math.PI, 0));
    for (const x of [0.8, -6.6]) {
      P.add(M.alu, rbox(0.3, 0.3, 0.02, 0.01), M4(x, TY + 0.05, z * (TWd + 0.01), 0, 0, Math.PI / 4));
      P.add(M.diamond, new THREE.PlaneGeometry(0.42, 0.42), M4(x, TY + 0.05, z * (TWd + 0.022), 0, z > 0 ? 0 : Math.PI, 0));
      P.add(M.un, new THREE.PlaneGeometry(0.4, 0.2), M4(x, TY - 0.3, z * (TWd + 0.016), 0, z > 0 ? 0 : Math.PI, 0));
    }
  }
  // subframe, landing gear, valve manifold
  for (const z of [1, -1]) {
    P.add(M.under, rbox(4.0, 0.22, 0.1, 0.01), M4(-6.9, 1.25, z * 0.45));
    P.add(M.under, rbox(1.6, 0.16, 0.1, 0.01), M4(1.4, 1.32, z * 0.4));
    P.add(M.alu, rbox(0.12, 1.1, 0.12, 0.01), M4(-0.6, 0.85, z * 0.85));
    P.add(M.under, rbox(0.24, 0.04, 0.24, 0.01), M4(-0.6, 0.3, z * 0.85));
  }
  P.add(M.under, bar([-0.6, 1.0, 0.85], [-0.6, 1.0, -0.85], 0.025));
  P.add(M.chrome, bar([-0.6, 1.1, 0.85], [-0.6, 1.1, 1.1], 0.015));
  for (const x of [0.6, -1.8, -4.2]) { P.add(M.alu, cyl(0.07, 0.07, 0.4, 12), M4(x, 1.25, 0.2)); P.add(M.alu, tube([[x, 1.05, 0.2], [x, 0.98, 0.5], [x, 0.98, 0.85]], 0.06, 10, 10)); }
  P.add(M.alu, cyl(0.065, 0.065, 4.9, 12), M4(-1.8, 0.98, 0.85, 0, 0, Math.PI / 2));
  P.add(M.alu, rbox(1.3, 0.45, 0.25, 0.03), M4(-2.4, 0.95, 1.02));
  for (let k = 0; k < 4; k++) { P.add(M.chrome, cyl(0.06, 0.06, 0.12, 16), M4(-2.9 + k * 0.32, 0.92, 1.18, Math.PI / 2)); P.add(M.trim, cyl(0.065, 0.065, 0.03, 16), M4(-2.9 + k * 0.32, 0.92, 1.25, Math.PI / 2)); }
  // rear: ICC bumper with lamps, ladder, rear placards
  P.add(M.under, rbox(0.14, 0.16, 2.35, 0.02), M4(-9.08, 0.55, 0));
  for (const z of [1, -1]) {
    P.add(M.under, bar([-9.05, 0.6, z * 0.55], [-8.4, 1.25, z * 0.45], 0.04));
    for (const dz of [0.85, 0.65]) P.add(M.tail, cyl(0.055, 0.055, 0.03, 18), M4(-9.15, 0.56, z * dz, 0, 0, Math.PI / 2));
    P.add(M.tape, tapeGeo(1.0), M4(-9.155, 0.47, z * 0.6, 0, -Math.PI / 2, 0));
  }
  P.add(M.under, rbox(0.03, 0.75, 0.5, 0.01), M4(-9.03, 1.2, -0.5));
  P.add(M.diamond, new THREE.PlaneGeometry(0.42, 0.42), M4(-9.05, 1.36, -0.5, 0, -Math.PI / 2, 0));
  P.add(M.un, new THREE.PlaneGeometry(0.4, 0.2), M4(-9.05, 1.02, -0.5, 0, -Math.PI / 2, 0));
  for (const z of [0.25, 0.65]) P.add(M.alu, tube([[-9.0, 0.7, z], [-9.0, 2.2, z], [-8.95, 2.9, z], [-8.4, 3.2, z]], 0.022, 20, 8));
  for (let k = 0; k < 7; k++) P.add(M.alu, bar([-9.0, 0.85 + k * 0.28, 0.25], [-9.0, 0.85 + k * 0.28, 0.65], 0.016));
  P.add(M.amber, rbox(0.05, 0.06, 2.0, 0.02), M4(-8.95, 3.16, 0));
  P.build(rig);

  // ---------------- wheels: tractor steer, tractor drive duals, trailer duals
  const tg = tyreGeo(R, TW, 0.29, { lugs: 34, block: 0.012 });
  const MW = wheelMats(M, R);
  const mk = (outer, cone) => { const WP = new Parts(); WP.add(MW.rubber, tg); truckWheel(WP, MW, 0.29, TW, { outer, cone }); const g = new THREE.Group(); WP.build(g); return g.children; };
  const steerW = mk(true, true), outerW = mk(true, false), innerW = mk(false, false);
  const place = (ms, x, z, flip) => { const node = new THREE.Group(); for (const m of ms) { const c = new THREE.Mesh(m.geometry, m.material); c.castShadow = true; c.receiveShadow = true; if (flip) c.rotation.y = Math.PI; node.add(c); } node.position.set(x, R, z); rig.add(node); return node; };
  const wheelNodes = [];
  for (const z of [1, -1]) {
    wheelNodes.push(place(steerW, FX, z * 1.03, z < 0));
    for (const x of [1.9, 0.6, -6.45, -7.7]) { wheelNodes.push(place(outerW, x, z * 1.06, z < 0)); wheelNodes.push(place(innerW, x, z * 0.73, z < 0)); }
  }
  // axles
  const AX = new Parts();
  for (const x of [FX, 1.9, 0.6, -6.45, -7.7]) AX.add(M.under, cyl(0.06, 0.06, 2.0, 12), M4(x, R, 0, Math.PI / 2));
  for (const x of [1.9, 0.6]) AX.add(M.under, new THREE.SphereGeometry(0.22, 16, 12), M4(x, R, 0.05));
  AX.build(rig);

  // ---------------- lamps (parked: dark)
  const heads = [];
  for (const z of [1, -1]) { const g = makeGlow(0xfff2dc, 0.6, 0); g.position.set(8.2 + OX, 1.38, z * 0.84); group.add(g); heads.push(g); }
  return {
    kind: 'tanker', group, rig, W, M, wheels: wheelNodes, heads, len: [8.6 + OX, -9.15 + OX], axles: [FX + OX, -7.08 + OX],
    // colliders in group-local coordinates: [cx, cy, cz, hx, hy, hz]
    boxes: { tank: [-3.25 + OX, TY, 0, 5.7, TH + 0.05, TWd], cab: [4.88 + OX, 2.1, 0, 0.88, 1.0, 1.02], hood: [7.0 + OX, 1.45, 0, 1.4, 0.7, 0.62], chassis: [3.6 + OX, 0.9, 0, 4.9, 0.4, 1.1] },
    scorch(k = 1) { W.uWear.value.w = k; M.glass.color.setRGB(0.02, 0.02, 0.02); M.glass.roughness = 0.6; },
  };
}
