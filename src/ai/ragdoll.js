// Death ragdoll: a small position-based (Verlet) body in the soldier's root space. It starts from the pose and
// velocity the soldier died with, takes the bullet's push, loses its legs, and settles on the real ground.
// Joints are limited the way game ragdolls limit them (PhysX/Havok cone-twist and hinge joints, Jakobsen's
// Hitman particle constraints): shoulders, hips and neck swing inside cones, knees and elbows are hinges with a
// flex limit and a bend plane that may turn only as far as the bone above can twist. The body also collides with
// walls, sandbags and trunks, and falls as far as the ground really is (off a watchtower, down a bank).
import * as THREE from 'three';

const V = THREE.Vector3, Q = THREE.Quaternion;
const BODY = { // joint -> [ground radius, inverse mass]
  thighR: [0.13, 0.7], thighL: [0.13, 0.7], uArmR: [0.13, 0.7], uArmL: [0.13, 0.7], head: [0.12, 1.1],
  fArmR: [0.06, 1.6], fArmL: [0.06, 1.6], handR: [0.05, 2], handL: [0.05, 2],
  shinR: [0.075, 1.2], shinL: [0.075, 1.2], footR: [0.08, 1.6], footL: [0.08, 1.6],
};
const TORSO = [['thighR', 'thighL'], ['uArmR', 'uArmL'], ['thighR', 'uArmR'], ['thighL', 'uArmL'], ['thighR', 'uArmL'], ['thighL', 'uArmR'], ['head', 'uArmR'], ['head', 'uArmL']];
const LIMBS = ['R', 'L'].flatMap(s => [['uArm' + s, 'fArm' + s], ['fArm' + s, 'hand' + s], ['thigh' + s, 'shin' + s], ['shin' + s, 'foot' + s]]);
const H = 1 / 120, GRAV = 9.8, D = Math.PI / 180;
// Limits for the right side, in the torso frame (x right, y up the spine, z back); the left side is mirrored.
// Living poses measure: knee bend plane within +-20 deg of straight back, elbow -56..-13 deg (arm twisted in).
const v3 = a => new V(...a).normalize();
const CONES = [ // [torso frame, proximal, distal, cone axis, half-angle]
  ['uArm', 'uArm', 'fArm', v3([0.617, -0.154, -0.772]), 105 * D], // arm overhead yes, about 35 deg behind the back at most
  ['thigh', 'thigh', 'shin', v3([0.149, -0.747, -0.647]), 72 * D], // flexion to about 110, extension about 25
];
const HINGES = [ // [torso frame, proximal, middle, end, cone axis, bend direction at that axis, plane range, max flex]
  ['thigh', 'thigh', 'shin', 'foot', CONES[1], [0, 0, 1], -40 * D, 40 * D, 150 * D],
  ['uArm', 'uArm', 'fArm', 'hand', CONES[0], [0, 0, -1], -115 * D, 65 * D, 145 * D],
].map(([f, a, m, e, [, , , ax, cone], ref, lo, hi, max]) => {
  // bend direction when the bone above lies on its cone axis, carried there from hanging straight down
  const r = new V(...ref).applyQuaternion(new Q().setFromUnitVectors(new V(0, -1, 0), ax));
  return { f, a, m, e, ax, cone, ref: r, lo, hi, max };
});
const NECK = { ax: v3([0, 0.95, -0.31]), ang: 45 * D };
const MAX_REL = 4.5;
// MAXC: the most a limit may turn a segment in one solver pass (9 passes a 1/120 s step): a joint caught past
// its stop is walked back over a few frames instead of snapped back in one
const MAXC = 2 * D;
const ITERS = 8;
const STIFF = 0.8, VN = 0.9; // VN: share of a limit correction kept out of the velocity
export { CONES, HINGES, NECK }; // a joint audit can measure with the same frames
const _a = new V(), _b = new V(), _c = new V(), _x = new V(), _y = new V(), _z = new V(), _m = new THREE.Matrix4(), _q = new Q(), _q2 = new Q();
const _d1 = new V(), _d2 = new V(), _r = new V(), _s = new V(), _ax = new V(), _qa = new Q(), _qb = new Q(), _qs = new Q(), _w = new V();

// swing-only frame of a limb: the hinge's reference bend direction, carried from the cone axis to the limb's
// direction. The carry uses the direction clamped into the joint's cone, so the frame never flips when a limb
// is briefly outside its cone (a swing near 180 degrees has no stable axis).
const _dc = new V();
export function hingeFrame(h, d1, sg, ref = new V(), side = new V()) {
  _ax.copy(h.ax); _ax.x *= sg;
  const c = d1.dot(_ax);
  _dc.copy(d1);
  if (c < Math.cos(h.cone)) {
    _dc.addScaledVector(_ax, -c);
    if (_dc.lengthSq() < 1e-8) _dc.set(0, 0, -1).addScaledVector(_ax, _ax.z);
    _dc.normalize().multiplyScalar(Math.sin(h.cone)).addScaledVector(_ax, Math.cos(h.cone));
  }
  ref.copy(h.ref); ref.x *= sg;
  ref.applyQuaternion(_qs.setFromUnitVectors(_ax, _dc));
  ref.addScaledVector(d1, -ref.dot(d1)).normalize();
  side.crossVectors(d1, ref).multiplyScalar(sg);
  return { ref, side };
}

// turn unit vector tgt back toward cur so it is at most max radians away (slerp); the limits' torque cap
function toward(cur, tgt, max) {
  const c = Math.max(-1, Math.min(1, cur.dot(tgt))), a = Math.acos(c);
  if (a <= max) return tgt;
  if (a > Math.PI - 1e-3) return tgt.copy(cur); // exactly opposite: no defined way round; wait a step
  const sa = Math.sin(a);
  return tgt.multiplyScalar(Math.sin(max) / sa).addScaledVector(cur, Math.sin(a - max) / sa).normalize();
}

export class Ragdoll {
  // vel: root-space velocity; push: root-space impulse (m/s at the struck part); zone: head | torso | limb
  constructor(model, vel, push, zone) {
    this.model = model; this.t = 0; this.acc = 0; this.still = 0; this.asleep = false; this.solids = []; this.drowsy = 0;
    this.qh = new Q(); this.qc = new Q(); this.qhi = new Q(); this.qci = new Q();
    const B = model.b;
    model.root.updateMatrixWorld(true);
    this.inv = new THREE.Matrix4().copy(model.root.matrixWorld).invert();
    const at = n => new V().setFromMatrixPosition(B[n].matrixWorld).applyMatrix4(this.inv);
    this.p = {};
    for (const [n, [r, w]] of Object.entries(BODY)) {
      const x = n === 'head' ? B.head.localToWorld(new V(0, 0.1, 0)).applyMatrix4(this.inv) : at(n);
      this.p[n] = { x, o: x.clone(), r, w, g: 0 };
    }
    // velocity: the soldier's own, plus the hit; knees and feet keep their footing, so the body folds over them
    const share = zone === 'head' ? { head: 1.3, uArmR: 0.55, uArmL: 0.55 } : zone === 'limb' ? { thighR: 0.7, thighL: 0.4, uArmR: 0.2, uArmL: 0.2 } : { uArmR: 1, uArmL: 1, head: 0.7, thighR: 0.4, thighL: 0.4 };
    const spin = (Math.random() - 0.5) * 0.7; // off-centre hits turn the body
    for (const [n, q] of Object.entries(this.p)) {
      const k = share[n] || 0, side = n.endsWith('R') ? spin : n.endsWith('L') ? -spin : 0;
      const foot = /^(foot|shin)/.test(n) ? 0.35 : 1;
      q.v0 = new V(vel.x * foot + push.x * k * (1 + side), push.y * k, vel.z * foot + push.z * k * (1 + side));
      q.o.copy(q.x).addScaledVector(q.v0, -H);
    }
    const d = (a, b) => this.p[a].x.distanceTo(this.p[b].x);
    this.links = [...TORSO, ...LIMBS].map(([a, b]) => [this.p[a], this.p[b], d(a, b), 0]);
    const min = (a, b, l) => this.links.push([this.p[a], this.p[b], l, 1]);
    const max = (a, b, l) => this.links.push([this.p[a], this.p[b], l, -1]);
    for (const s of ['R', 'L']) {
      min('thigh' + s, 'foot' + s, 0.4); min('uArm' + s, 'hand' + s, 0.24); min('shin' + s, 'uArm' + s, 0.38);
      min('hand' + s, 'thigh' + s, 0.12); min('fArm' + s, 'thigh' + s, 0.16); min('fArm' + s, 'head', 0.16);
      min('hand' + s, 'head', 0.14);
    }
    min('shinR', 'shinL', 0.17); min('footR', 'footL', 0.14); max('shinR', 'shinL', 0.62); max('footR', 'footL', 0.95);
    min('head', 'thighR', 0.5); min('head', 'thighL', 0.5);
    // bone orientation bookkeeping: world bases of the torso at the start, and each limb's rest relation to its parent
    const wq = n => B[n].getWorldQuaternion(new Q()).premultiply(this._rootQInv());
    this.hipsOff = this._basis('thigh').invert().multiply(wq('hips'));
    this.chestOff = this._basis('uArm').invert().multiply(wq('chest'));
    this.hipPos = at('hips').sub(this._mid('thigh')).applyQuaternion(this._basis('thigh').invert());
    this.local = {}; for (const b of model.bones) this.local[b.name] = b.quaternion.clone();
    this.dir0 = {}; // direction to the next joint in the parent's frame
    this.qPar = {};
    for (const [a, b] of LIMBS) {
      const par = wq(B[a].parent.name);
      this.dir0[a] = this.p[b].x.clone().sub(this.p[a].x).applyQuaternion(par.clone().invert()).normalize();
      this.qPar[a] = par.clone().invert().multiply(wq(a));
    }
    const cq = wq('chest');
    this.headDir0 = this.p.head.x.clone().sub(this._mid('uArm')).applyQuaternion(cq.clone().invert()).normalize();
    this.headLocal = cq.clone().invert().multiply(wq('head'));
  }

  _rootQInv() { return this.model.root.getWorldQuaternion(new Q()).invert(); }
  _mid(n) { return this.p[n + 'R'].x.clone().add(this.p[n + 'L'].x).multiplyScalar(0.5); }
  // torso frame at the hips or shoulders: x = right, y = up the spine
  _basis(n, out = new Q()) {
    _y.subVectors(this._mid('uArm'), this._mid('thigh')).normalize();
    _x.subVectors(this.p[n + 'R'].x, this.p[n + 'L'].x); _x.addScaledVector(_y, -_x.dot(_y)).normalize();
    _z.crossVectors(_x, _y);
    return out.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
  }

  _ground() {
    const M = this.model, R = M.root.position, c = Math.cos(M.root.rotation.y), s = Math.sin(M.root.rotation.y);
    for (const q of Object.values(this.p)) {
      q.g = 0;
      // the real ground under each part, however far below: a body knocked off the watchtower lands at its foot
      if (M.groundAt) q.g = Math.max(-60, Math.min(2, M.groundAt(R.x + q.x.x * c + q.x.z * s, R.z - q.x.x * s + q.x.z * c, R.y + q.x.y) - R.y));
    }
    // solid scenery the body can strike on the way: sandbag parapets, walls, posts, trunks, boulders
    this.solids.length = 0;
    if (M.physics) {
      let ext = 1.5; for (const q of Object.values(this.p)) ext = Math.max(ext, Math.hypot(q.x.x, q.x.z) + 1);
      M.physics.forEachNear(R.x, R.z, ext, k => { if (!k.noBlock && !k.vehicle) this.solids.push(k); });
    }
    this.cos = c; this.sin = s;
  }

  step(dt) {
    if (this.asleep) return;
    this._ground();
    this.acc = Math.min(0.06, this.acc + dt);
    let moving = 0;
    while (this.acc >= H) {
      this.acc -= H; this.t += H;
      // the legs give way over a fraction of a second instead of vanishing
      const hold = Math.max(0, 1 - this.t / 0.28);
      // drowsy: once nearly still, damping climbs so contact chatter dies out instead of shimmering until sleep
      const damp = 0.998 - 0.12 * Math.min(1, this.drowsy / 0.4);
      for (const [n, q] of Object.entries(this.p)) {
        _a.subVectors(q.x, q.o).multiplyScalar(damp);
        q.o.copy(q.x);
        const g = GRAV * (/^(thigh|uArm|head)/.test(n) ? 1 - 0.6 * hold : 1);
        q.x.add(_a); q.x.y -= g * H * H;
        moving = Math.max(moving, _a.length() / H);
      }
      for (let it = 0; it < ITERS; it++) { this._solve(); this._limits(); this._collide(); }
      this._limits(); this._collide();
      if (this.t > 0.12) this._capSpin();
    }
    this.drowsy = this.t > 0.8 && moving < 0.5 ? this.drowsy + dt : Math.max(0, this.drowsy - dt * 2);
    this.still = moving < 0.12 ? this.still + dt : 0;
    if (this.t > 0.8 && (this.still > 0.35 || this.t > 6)) this.asleep = true;
  }

  // A part may not move faster than MAX_REL relative to the body's centre of mass: the particle form of PhysX's
  // and Unity's per-body maxAngularVelocity. A falling body's limbs swing at 2-4 m/s; only solver fights at a
  // ground impact go faster, and those read as a limb snapping. The bullet's own push (the first 0.12 s) is exempt.
  _capSpin() {
    let m = 0; _b.set(0, 0, 0);
    for (const q of Object.values(this.p)) { const w = 1 / q.w; _b.addScaledVector(_a.subVectors(q.x, q.o), w); m += w; }
    _b.divideScalar(m);
    const cap = MAX_REL * H;
    for (const q of Object.values(this.p)) {
      _a.subVectors(q.x, q.o).sub(_b); const l = _a.length();
      if (l > cap) q.o.addScaledVector(_a, 1 - cap / l);
    }
  }

  _solve() {
    for (const [a, b, l, kind] of this.links) {
      _a.subVectors(b.x, a.x);
      const d = _a.length() || 1e-6;
      if ((kind > 0 && d >= l) || (kind < 0 && d <= l)) continue;
      _a.multiplyScalar((d - l) / d / (a.w + b.w));
      a.x.addScaledVector(_a, a.w); b.x.addScaledVector(_a, -b.w);
    }
  }

  // move the distal particle d (and a little of p) so that d lands at target; masses share the correction.
  // Limits have zero restitution: the correction moves the previous position too, so holding a joint at its
  // stop never turns into speed (plain PBD would fling a limb back off the stop, which reads as a hard jerk).
  _pull(p, d, tx, ty, tz, k) {
    const wsum = p.w + d.w, ex = (tx - d.x.x) * k, ey = (ty - d.x.y) * k, ez = (tz - d.x.z) * k;
    const kd = d.w / wsum, kp = -p.w / wsum * 0.5;
    d.x.x += ex * kd; d.x.y += ey * kd; d.x.z += ez * kd; d.o.x += ex * kd * VN; d.o.y += ey * kd * VN; d.o.z += ez * kd * VN;
    p.x.x += ex * kp; p.x.y += ey * kp; p.x.z += ez * kp; p.o.x += ex * kp * VN; p.o.y += ey * kp * VN; p.o.z += ez * kp * VN;
  }

  // The velocity half of a joint stop, as impulse engines solve limits: a limb past its stop may not keep moving
  // further past it. The relative velocity of d about p along "further in" is removed, shared by mass, with no
  // bounce. cur and tgt are unit directions p->d (now, and at the stop) in frame q.
  _stop(p, d, cur, tgt, q) {
    _x.subVectors(cur, tgt).applyQuaternion(q); const l = _x.length(); if (l < 1e-6) return;
    _x.divideScalar(l);
    const vn = (d.x.x - d.o.x - p.x.x + p.o.x) * _x.x + (d.x.y - d.o.y - p.x.y + p.o.y) * _x.y + (d.x.z - d.o.z - p.x.z + p.o.z) * _x.z;
    if (vn <= 0) return;
    const ws = p.w + d.w;
    d.o.addScaledVector(_x, vn * d.w / ws); p.o.addScaledVector(_x, -vn * p.w / ws);
  }

  // joint limits: swing cones (shoulder, hip, neck) and hinges (knee, elbow), solved in the torso's own frame
  _limits() {
    // frames of the pelvis and chest bones themselves (the anatomy), not of the particle quads
    const F = { thigh: this._basis('thigh', this.qh).multiply(this.hipsOff), uArm: this._basis('uArm', this.qc).multiply(this.chestOff) };
    const Fi = { thigh: this.qhi.copy(this.qh).invert(), uArm: this.qci.copy(this.qc).invert() };
    for (const sd of ['R', 'L']) {
      const sg = sd === 'R' ? 1 : -1;
      for (const [f, a, b, ax, ang] of CONES) {
        const A = this.p[a + sd], Bp = this.p[b + sd];
        _d1.subVectors(Bp.x, A.x); const len = _d1.length(); if (len < 1e-5) continue;
        _d1.divideScalar(len).applyQuaternion(Fi[f]);
        _ax.copy(ax); _ax.x *= sg;
        const c = _d1.dot(_ax);
        if (c >= Math.cos(ang)) continue;
        _s.copy(_d1).addScaledVector(_ax, -c);
        if (_s.lengthSq() < 1e-8) _s.set(0, 0, -1).addScaledVector(_ax, _ax.z);
        _s.normalize();
        _w.copy(_ax).multiplyScalar(Math.cos(ang)).addScaledVector(_s, Math.sin(ang));
        this._stop(A, Bp, _d1, _w, F[f]);
        toward(_d1, _w, MAXC).applyQuaternion(F[f]).multiplyScalar(len).add(A.x);
        this._pull(A, Bp, _w.x, _w.y, _w.z, STIFF);
      }
      for (const h of HINGES) {
        const A = this.p[h.a + sd], M = this.p[h.m + sd], E = this.p[h.e + sd];
        _d1.subVectors(M.x, A.x).normalize().applyQuaternion(Fi[h.f]);
        _d2.subVectors(E.x, M.x); const len = _d2.length(); if (len < 1e-5) continue;
        _d2.divideScalar(len).applyQuaternion(Fi[h.f]);
        hingeFrame(h, _d1, sg, _r, _s);
        const along = _d2.dot(_d1);
        _c.copy(_d2).addScaledVector(_d1, -along);
        const perp = _c.length();
        const bend = Math.atan2(perp, along), az = Math.atan2(_c.dot(_s), _c.dot(_r));
        let nb = Math.min(bend, h.max), na = az;
        // the bend plane means little while the joint is nearly straight: its correction fades in with the bend,
        // so a straight knee never chatters between "a little forward" and "a little back"
        const sure = Math.min(1, Math.max(0, (perp - 0.04) / 0.2));
        if (sure > 0 && (az < h.lo || az > h.hi)) {
          // bent the wrong way: swing the bend back into the plane the joint allows, straightening as it goes
          na = Math.max(h.lo, Math.min(h.hi, az));
          nb *= Math.max(0.12, Math.cos(Math.min(1.4, Math.abs(az - na))));
        }
        if (nb === bend && na === az) continue;
        _w.copy(_r).multiplyScalar(Math.cos(na)).addScaledVector(_s, Math.sin(na)).multiplyScalar(Math.sin(nb)).addScaledVector(_d1, Math.cos(nb));
        this._stop(M, E, _d2, _w.normalize(), F[h.f]);
        toward(_d2, _w, MAXC).applyQuaternion(F[h.f]).multiplyScalar(len).add(M.x);
        this._pull(M, E, _w.x, _w.y, _w.z, STIFF * (na === az ? 1 : sure));
      }
    }
    // neck: the head stays inside a cone over the shoulders
    const Hd = this.p.head, mid = this._mid('uArm');
    _d1.subVectors(Hd.x, mid); const len = _d1.length();
    _d1.divideScalar(len).applyQuaternion(Fi.uArm);
    const c = _d1.dot(NECK.ax);
    if (c < Math.cos(NECK.ang)) {
      _s.copy(_d1).addScaledVector(NECK.ax, -c).normalize();
      _w.copy(NECK.ax).multiplyScalar(Math.cos(NECK.ang)).addScaledVector(_s, Math.sin(NECK.ang));
      toward(_d1, _w, MAXC).applyQuaternion(F.uArm).multiplyScalar(len).add(mid);
      _w.sub(Hd.x).multiplyScalar(STIFF); Hd.x.add(_w); Hd.o.addScaledVector(_w, VN);
    }
  }

  _collide() {
    const R = this.model.root.position, c = this.cos, s = this.sin;
    for (const q of Object.values(this.p)) {
      if (this.solids.length) {
        // to world, push out of each solid, back to root space
        let wx = R.x + q.x.x * c + q.x.z * s, wy = R.y + q.x.y, wz = R.z - q.x.x * s + q.x.z * c, hit = false;
        for (const k of this.solids) {
          let nx = 0, ny = 0, nz = 0, pen = 0;
          if (k.type === 2) { // box
            const px = wx - k.x, py = wy - k.y, pz = wz - k.z;
            const lx = px * k.c - pz * k.s, lz = px * k.s + pz * k.c;
            if (Math.abs(lx) > k.hx + q.r || Math.abs(py) > k.hy + q.r || Math.abs(lz) > k.hz + q.r) continue;
            const cx = Math.max(-k.hx, Math.min(k.hx, lx)), cy = Math.max(-k.hy, Math.min(k.hy, py)), cz = Math.max(-k.hz, Math.min(k.hz, lz));
            let ex = lx - cx, ey = py - cy, ez = lz - cz; const d = Math.hypot(ex, ey, ez);
            if (d >= q.r) continue;
            if (d > 1e-6) { ex /= d; ey /= d; ez /= d; pen = q.r - d; }
            else { // centre inside: out through the nearest face
              const fx = k.hx - Math.abs(lx), fy = k.hy - Math.abs(py), fz = k.hz - Math.abs(lz);
              ex = ey = ez = 0;
              if (fy <= fx && fy <= fz) { ey = Math.sign(py) || 1; pen = fy + q.r; } else if (fx <= fz) { ex = Math.sign(lx) || 1; pen = fx + q.r; } else { ez = Math.sign(lz) || 1; pen = fz + q.r; }
            }
            nx = ex * k.c + ez * k.s; ny = ey; nz = -ex * k.s + ez * k.c;
          } else if (k.type === 0) { // upright cylinder
            if (wy < k.y0 - q.r || wy > k.y1 + q.r) continue;
            const dx = wx - k.x, dz = wz - k.z, d = Math.hypot(dx, dz);
            if (d >= k.r + q.r || d < 1e-6) continue;
            nx = dx / d; nz = dz / d; pen = k.r + q.r - d;
          } else { // sphere
            const dx = wx - k.x, dy = wy - k.y, dz = wz - k.z, d = Math.hypot(dx, dy, dz);
            if (d >= k.r + q.r || d < 1e-6) continue;
            nx = dx / d; ny = dy / d; nz = dz / d; pen = k.r + q.r - d;
          }
          wx += nx * pen; wy += ny * pen; wz += nz * pen; hit = true;
          _c.set(nx * c - nz * s, ny, nx * s + nz * c); // contact normal in root space
        }
        if (hit) {
          const dx = wx - R.x, dz = wz - R.z;
          q.x.set(dx * c - dz * s, wy - R.y, dx * s + dz * c);
          // inelastic: the push out of the solid must not become speed (a deep projection would fling the body),
          // and rough sandbags and bark bleed off sliding
          _a.subVectors(q.x, q.o); const vn = _a.dot(_c);
          if (vn > 0) { q.o.addScaledVector(_c, vn); _a.addScaledVector(_c, -vn); }
          q.o.addScaledVector(_a, 0.12);
        }
      }
      const pen = q.g + q.r - q.x.y;
      if (pen <= 0) continue;
      q.x.y += pen;
      // friction: kill most of the sliding while in contact, and all of the bounce
      q.o.x += (q.x.x - q.o.x) * 0.16; q.o.z += (q.x.z - q.o.z) * 0.16;
      if (q.o.y < q.x.y) q.o.y = q.x.y - (q.x.y - q.o.y) * 0.1;
    }
  }

  // write the body back onto the bones
  apply(dt) {
    const B = this.model.b, L = this.local, k = Math.min(1, this.t * 3);
    const hips = this._basis('thigh').multiply(this.hipsOff), chest = this._basis('uArm').multiply(this.chestOff);
    B.hips.quaternion.copy(hips);
    B.hips.position.copy(this.hipPos).applyQuaternion(this._basis('thigh')).add(this._mid('thigh'));
    // the spine shares the twist and bend between pelvis and chest
    const s1 = hips.clone().slerp(chest, 0.35), s2 = hips.clone().slerp(chest, 0.7);
    B.spine.quaternion.copy(hips).invert().multiply(s1);
    B.spine2.quaternion.copy(s1).invert().multiply(s2);
    B.chest.quaternion.copy(s2).invert().multiply(chest);
    B.clavR.quaternion.copy(L.clavR).slerp(_q.identity(), k * 0.7); B.clavL.quaternion.copy(L.clavL).slerp(_q.identity(), k * 0.7);
    const W = { hips, chest, clavR: chest.clone().multiply(B.clavR.quaternion), clavL: chest.clone().multiply(B.clavL.quaternion) };
    for (const [a, b] of LIMBS) {
      const par = W[B[a].parent.name];
      _a.subVectors(this.p[b].x, this.p[a].x).normalize();
      _b.copy(this.dir0[a]).applyQuaternion(par);
      W[a] = new Q().setFromUnitVectors(_b, _a).multiply(par).multiply(this.qPar[a]);
      B[a].quaternion.copy(par).invert().multiply(W[a]);
    }
    _a.subVectors(this.p.head.x, this._mid('uArm')).normalize(); _b.copy(this.headDir0).applyQuaternion(chest);
    const head = new Q().setFromUnitVectors(_b, _a).multiply(chest).multiply(this.headLocal);
    _q2.copy(chest).invert().multiply(head);
    B.neck.quaternion.identity().slerp(_q2, 0.45);
    B.head.quaternion.copy(B.neck.quaternion).invert().multiply(_q2);
    // keep the body inside the meshes' culling sphere wherever it lands
    let far = 1.75; for (const q of Object.values(this.p)) far = Math.max(far, Math.hypot(q.x.x, q.x.y - 0.9, q.x.z) + 0.6);
    for (const m of this.model.lod) if (m) m.boundingSphere.radius = far;
    // hands, fingers, feet go slack
    for (const b of this.model.bones) if (/^(hand|foot|toe|thumb|index|middle|ring|pinky)/.test(b.name)) {
      _q.setFromEuler(new THREE.Euler(/^foot/.test(b.name) ? -0.45 : /^hand/.test(b.name) ? 0.15 : 0, 0, 0));
      b.quaternion.copy(L[b.name]).slerp(_q, k * 0.8);
    }
  }
}
