// Death ragdoll: a small position-based (Verlet) body in the soldier's root space. It starts from the pose and
// velocity the soldier died with, takes the bullet's push, loses its legs, and settles on the real ground.
import * as THREE from 'three';

const V = THREE.Vector3, Q = THREE.Quaternion;
const BODY = { // joint -> [ground radius, inverse mass]
  thighR: [0.13, 0.7], thighL: [0.13, 0.7], uArmR: [0.13, 0.7], uArmL: [0.13, 0.7], head: [0.12, 1.1],
  fArmR: [0.06, 1.6], fArmL: [0.06, 1.6], handR: [0.05, 2], handL: [0.05, 2],
  shinR: [0.075, 1.2], shinL: [0.075, 1.2], footR: [0.08, 1.6], footL: [0.08, 1.6],
};
const TORSO = [['thighR', 'thighL'], ['uArmR', 'uArmL'], ['thighR', 'uArmR'], ['thighL', 'uArmL'], ['thighR', 'uArmL'], ['thighL', 'uArmR'], ['head', 'uArmR'], ['head', 'uArmL']];
const LIMBS = ['R', 'L'].flatMap(s => [['uArm' + s, 'fArm' + s], ['fArm' + s, 'hand' + s], ['thigh' + s, 'shin' + s], ['shin' + s, 'foot' + s]]);
const H = 1 / 120, GRAV = 9.8;
const _a = new V(), _b = new V(), _c = new V(), _x = new V(), _y = new V(), _z = new V(), _m = new THREE.Matrix4(), _q = new Q(), _q2 = new Q();

export class Ragdoll {
  // vel: root-space velocity; push: root-space impulse (m/s at the struck part); zone: head | torso | limb
  constructor(model, vel, push, zone) {
    this.model = model; this.t = 0; this.acc = 0; this.still = 0; this.asleep = false;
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
  _basis(n) {
    _y.subVectors(this._mid('uArm'), this._mid('thigh')).normalize();
    _x.subVectors(this.p[n + 'R'].x, this.p[n + 'L'].x); _x.addScaledVector(_y, -_x.dot(_y)).normalize();
    _z.crossVectors(_x, _y);
    return new Q().setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
  }

  _ground() {
    const M = this.model, R = M.root.position, c = Math.cos(M.root.rotation.y), s = Math.sin(M.root.rotation.y);
    for (const q of Object.values(this.p)) {
      q.g = 0;
      if (M.groundAt) q.g = Math.max(-1.2, Math.min(1, M.groundAt(R.x + q.x.x * c + q.x.z * s, R.z - q.x.x * s + q.x.z * c, R.y + Math.max(0, q.x.y)) - R.y));
    }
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
      for (const [n, q] of Object.entries(this.p)) {
        _a.subVectors(q.x, q.o).multiplyScalar(0.998);
        q.o.copy(q.x);
        const g = GRAV * (/^(thigh|uArm|head)/.test(n) ? 1 - 0.6 * hold : 1);
        q.x.add(_a); q.x.y -= g * H * H;
        moving = Math.max(moving, _a.length() / H);
      }
      for (let it = 0; it < 8; it++) { this._solve(); this._hinges(); this._collide(); }
    }
    this.still = moving < 0.12 ? this.still + dt : 0;
    if (this.t > 0.8 && (this.still > 0.35 || this.t > 6)) this.asleep = true;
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

  // knees bend forward and elbows backward (in the torso's frame), and neither goes far the wrong way
  _hinges() {
    const q = this._basis('thigh'), fwd = _z.set(0, 0, -1).applyQuaternion(q);
    for (const s of ['R', 'L']) {
      for (const [u, m, e, sign] of [['thigh', 'shin', 'foot', 1], ['uArm', 'fArm', 'hand', -1]]) {
        const A = this.p[u + s], M = this.p[m + s], E = this.p[e + s];
        _a.addVectors(A.x, E.x).multiplyScalar(0.5); _b.subVectors(E.x, A.x).normalize();
        _c.copy(fwd).multiplyScalar(sign).addScaledVector(_b, -_b.dot(fwd) * sign);
        if (_c.lengthSq() < 0.15) continue;
        _c.normalize();
        const off = _x.subVectors(M.x, _a).dot(_c);
        if (off < 0) { M.x.addScaledVector(_c, -off * 0.3); A.x.addScaledVector(_c, off * 0.08); E.x.addScaledVector(_c, off * 0.15); }
      }
    }
  }

  _collide() {
    for (const q of Object.values(this.p)) {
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
    // hands, fingers, feet go slack
    for (const b of this.model.bones) if (/^(hand|foot|toe|thumb|index|middle|ring|pinky)/.test(b.name)) {
      _q.setFromEuler(new THREE.Euler(/^foot/.test(b.name) ? -0.45 : /^hand/.test(b.name) ? 0.15 : 0, 0, 0));
      b.quaternion.copy(L[b.name]).slerp(_q, k * 0.8);
    }
  }
}
