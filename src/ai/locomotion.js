// Motion matching (Clavet, GDC 2016) for the soldier's hips, spine and legs. Every few frames the captured frame whose
// feet and future path best fit the soldier's is found; switches are hidden by inertialization (Bollo, GDC 2018).
// The AI owns the root: clips only supply the pose, and planted feet are locked to the ground.
import * as THREE from 'three';
import { SKEL, BONE_INDEX } from './skeleton.js';
import { parseClips } from './clips.js';

// playback rates each clip is searched at: the capture studio was small, so its speeds are a little low for the game
const RATES = { swatID: [1], swatFW: [1, 1.3], swatBW: [1, 1.3], swatSW: [1, 1.3], swatFR: [1, 1.4], swatBR: [1, 1.4], swatSR: [1, 1.4], swatTR1: [1, 1.35], jog: [1, 1.23] };
// the jog was captured as a 5.7 m/s run with huge floating steps: shorter steps, less bounce, lower feet, and a travel
// speed worked out from how fast its planted feet move
// TWIST: how much of the torso's twist to keep (the capture swings the chest ±40° with a locked pelvis); the pelvis
// takes PELVIS of it the opposite way, as real runners counter-rotate
const TWIST = { jog: 0.3 }, PELVIS = { jog: 0.3 };
const STRIDE_SCALE = { jog: 0.6 }, BOUNCE = { jog: 0.25 }, LIFT = { jog: 0.5 };
const AHEAD = [0.2, 0.4, 0.7], DIM = 27, STRIDE = 2, LEGS = ['R', 'L'];
const WEIGHT = [...AHEAD.flatMap(() => [1.3, 1.3, 0.8, 0.8]), ...Array(6).fill(0.75), ...Array(6).fill(0.9), 1, 0.5, 1];
const V = THREE.Vector3, Q = THREE.Quaternion;

let DB = null;
export const locomotionReady = () => !!DB;
/** get(path): where its bytes come from (src/boot/downloads.js counts them) */
export async function loadLocomotion(get = path => fetch(import.meta.env.BASE_URL + path).then(r => (r.ok ? r.arrayBuffer() : null)).catch(() => null)) {
  if (DB) return true;
  const bytes = await get('anim/loco.bin');
  if (bytes) { try { buildLocomotion(bytes); } catch (e) { console.warn('locomotion clips:', e); } }
  return !!DB;
}

export const ANKLE_Y = 0.08; // ankle height with the foot flat
const REST = SKEL.map(([, , x, y, z]) => new V(x, y, z));
const CHAIN = Object.fromEntries(LEGS.map(s => [s, ['thigh' + s, 'shin' + s, 'foot' + s, 'toe' + s]]));

export function buildLocomotion(buf) {
  const clips = Object.values(parseClips(buf)).filter(c => RATES[c.name]);
  const entries = [], q = new Q(), q2 = new Q(), p = new V();
  let rows = 0;
  for (const c of clips) {
    const n = c.frames, K = c.bones.length, at = Object.fromEntries(c.bones.map((b, i) => [b, i]));
    c.boneIdx = c.bones.map(b => BONE_INDEX[b]);
    if (TWIST[c.name] !== undefined) {
      const e = new THREE.Euler(), qq = new Q(), at = b => c.bones.indexOf(b), put = (f, k, q) => { const o = (f * K + k) * 4; q.normalize(); c.quats[o] = Math.round(q.x * 32767); c.quats[o + 1] = Math.round(q.y * 32767); c.quats[o + 2] = Math.round(q.z * 32767); c.quats[o + 3] = Math.round(q.w * 32767); };
      for (let f = 0; f < n; f++) {
        let sum = 0;
        for (const b of ['spine', 'spine2', 'chest', 'neck']) {
          const k = at(b); if (k < 0) continue;
          e.setFromQuaternion(qq.fromArray(c.quats, (f * K + k) * 4).normalize(), 'YXZ');
          if (b !== 'neck') sum += e.y * (1 - TWIST[c.name]);
          e.y *= TWIST[c.name]; put(f, k, qq.setFromEuler(e));
        }
        const h = at('hips');
        put(f, h, qq.fromArray(c.quats, (f * K + h) * 4).normalize().multiply(new Q().setFromAxisAngle(new V(0, 1, 0), -sum * PELVIS[c.name])));
      }
    }
    c.stride = STRIDE_SCALE[c.name] || 1; c.lift = LIFT[c.name] || 1;
    c.drop = new Float32Array(n); // how far the damped bounce moved the hips; the feet keep their captured height
    if (c.stride !== 1) {
      let mean = 0; for (let f = 0; f < n; f++) mean += c.hips[f * 3 + 1] / n;
      for (let f = 0; f < n; f++) { const y = c.hips[f * 3 + 1]; c.hips[f * 3 + 1] = mean + (y - mean) * BOUNCE[c.name]; c.drop[f] = c.hips[f * 3 + 1] - y; }
    }
    // feet in root space, and the same in the clip's own world for speeds
    c.foot = { R: new Float32Array(n * 3), L: new Float32Array(n * 3) };
    const toe = { R: new Float32Array(n * 3), L: new Float32Array(n * 3) };
    for (let f = 0; f < n; f++) for (const s of LEGS) {
      q.fromArray(c.quats, (f * K + at.hips) * 4).normalize();
      p.fromArray(c.hips, f * 3);
      for (const b of CHAIN[s]) {
        p.add(REST[BONE_INDEX[b]].clone().applyQuaternion(q));
        if (b[0] === 'f') { p.y = ANKLE_Y + (p.y - c.drop[f] - ANKLE_Y) * c.lift; p.x = c.hips[f * 3] + (p.x - c.hips[f * 3]) * c.stride; p.z = c.hips[f * 3 + 2] + (p.z - c.hips[f * 3 + 2]) * c.stride; p.toArray(c.foot[s], f * 3); }
        if (b[0] === 't' && b[1] === 'o') p.toArray(toe[s], f * 3);
        else q.multiply(q2.fromArray(c.quats, (f * K + at[b]) * 4).normalize());
      }
    }
    if (c.stride !== 1) {
      let v = 0, m = 0, d = 0;
      for (const s of LEGS) {
        const low = Float32Array.from({ length: n }, (_, f) => toe[s][f * 3 + 1]).sort()[Math.floor(n * 0.05)] + 0.02;
        for (let f = 1; f < n - 1; f++) if (toe[s][f * 3 + 1] < low) { v += (toe[s][f * 3 + 5] - toe[s][f * 3 - 1]) * c.fps / 2; m++; }
      }
      d = Math.hypot(c.root[(n - 1) * 3] - c.root[0], c.root[(n - 1) * 3 + 1] - c.root[1]) / ((n - 1) / c.fps);
      c.travel = Math.max(0.2, v / m / d);
      for (let f = 0; f < n; f++) { c.root[f * 3] *= c.travel; c.root[f * 3 + 1] *= c.travel; }
    }
    const world = (arr, f, out) => {
      const y = c.root[f * 3 + 2], co = Math.cos(y), si = Math.sin(y), x = arr[f * 3], z = arr[f * 3 + 2];
      return out.set(c.root[f * 3] + co * x + si * z, arr[f * 3 + 1], c.root[f * 3 + 1] - si * x + co * z);
    };
    c.contact = { R: new Uint8Array(n), L: new Uint8Array(n) };
    const a = new V(), b = new V();
    for (const s of LEGS) {
      const floor = Float32Array.from({ length: n }, (_, f) => toe[s][f * 3 + 1]).sort()[Math.floor(n * 0.1)];
      for (let f = 1; f < n - 1; f++) {
        const v = world(toe[s], f + 1, a).distanceTo(world(toe[s], f - 1, b)) * c.fps / 2;
        c.contact[s][f] = v < 0.45 + 0.14 * Math.hypot(c.root[f * 3 + 3] - c.root[f * 3 - 3], c.root[f * 3 + 4] - c.root[f * 3 - 2]) * c.fps / 2 && toe[s][f * 3 + 1] < floor + 0.035 ? 1 : 0;
      }
      for (let f = 1; f < n - 1; f++) if (c.contact[s][f - 1] === c.contact[s][f + 1]) c.contact[s][f] = c.contact[s][f - 1]; // no single-frame flickers
    }
    // root velocity (root space)
    c.vel = new Float32Array(n * 2);
    for (let f = 0; f < n; f++) {
      const i = Math.max(0, f - 2), j = Math.min(n - 1, f + 2), k = c.fps / (j - i), y = c.root[f * 3 + 2];
      const dx = (c.root[j * 3] - c.root[i * 3]) * k, dz = (c.root[j * 3 + 1] - c.root[i * 3 + 1]) * k;
      c.vel[f * 2] = Math.cos(y) * dx - Math.sin(y) * dz; c.vel[f * 2 + 1] = Math.sin(y) * dx + Math.cos(y) * dz;
    }
    for (const rate of RATES[c.name]) {
      const last = n - 2 - Math.ceil(AHEAD[2] * rate * c.fps), count = Math.max(0, Math.floor((last - 2) / STRIDE));
      entries.push({ c, rate, row: rows, count }); rows += count;
    }
  }
  const X = new Float32Array(rows * DIM), E = new Uint8Array(rows), F = new Uint16Array(rows);
  entries.forEach((e, ei) => {
    const { c, rate } = e, R = c.root;
    for (let k = 0; k < e.count; k++) {
      const f = 2 + k * STRIDE, o = (e.row + k) * DIM, y = R[f * 3 + 2], co = Math.cos(y), si = Math.sin(y);
      E[e.row + k] = ei; F[e.row + k] = f;
      let d = o;
      for (const t of AHEAD) {
        const g = Math.round(f + t * rate * c.fps), dx = R[g * 3] - R[f * 3], dz = R[g * 3 + 1] - R[f * 3 + 1], dy = R[g * 3 + 2] - y;
        X[d++] = co * dx - si * dz; X[d++] = si * dx + co * dz; X[d++] = -Math.sin(dy); X[d++] = -Math.cos(dy);
      }
      for (const s of LEGS) for (let i = 0; i < 3; i++) X[d++] = c.foot[s][f * 3 + i];
      for (const s of LEGS) for (let i = 0; i < 3; i++) X[d++] = (c.foot[s][f * 3 + 3 + i] - c.foot[s][f * 3 - 3 + i]) * c.fps / 2 * rate;
      X[d++] = c.vel[f * 2] * rate; X[d++] = (c.hips[f * 3 + 4] - c.hips[f * 3 - 2]) * c.fps / 2 * rate; X[d++] = c.vel[f * 2 + 1] * rate;
    }
  });
  const mean = new Float64Array(DIM), sd = new Float64Array(DIM);
  for (let i = 0; i < X.length; i++) mean[i % DIM] += X[i] / rows;
  for (let i = 0; i < X.length; i++) sd[i % DIM] += (X[i] - mean[i % DIM]) ** 2 / rows;
  // one scale per feature group, so a quiet axis isn't blown up
  const groups = [[0, 1, 4, 5, 8, 9], [2, 3, 6, 7, 10, 11], [12, 13, 14, 15, 16, 17], [18, 19, 20, 21, 22, 23], [24, 25, 26]];
  const k = new Float32Array(DIM);
  for (const g of groups) { const s = Math.sqrt(g.reduce((t, i) => t + sd[i], 0) / g.length) || 1; for (const i of g) k[i] = WEIGHT[i] / s; }
  for (let i = 0; i < X.length; i++) X[i] *= k[i % DIM];
  DB = { clips, entries, X, E, F, rows, k, start: { c: clips.find(c => c.name === 'swatID') || clips[0], rate: 1 } };
  return DB;
}

function search(query, best) { // best: cost to beat; returns [row, cost]
  const { X, rows } = DB;
  let hit = -1;
  for (let r = 0, o = 0; r < rows; r++, o += DIM) {
    let s = 0;
    for (let i = 0; i < DIM; i++) {
      const d = X[o + i] - query[i]; s += d * d;
      if ((i & 3) === 3 && s >= best) break;
    }
    if (s < best) { best = s; hit = r; }
  }
  return [hit, best];
}

const _q = new Q(), _r = new Q(), _s = new Q();
const toVec = (q, out, o) => { // quaternion -> rotation vector
  const s = q.w < 0 ? -1 : 1, l = Math.hypot(q.x, q.y, q.z), k = l < 1e-6 ? 2 : 2 * Math.atan2(l, q.w * s) / l;
  out[o] = q.x * s * k; out[o + 1] = q.y * s * k; out[o + 2] = q.z * s * k;
};
const fromVec = (a, o, out) => {
  const x = a[o], y = a[o + 1], z = a[o + 2], l = Math.hypot(x, y, z), k = l < 1e-6 ? 0.5 : Math.sin(l / 2) / l;
  return out.set(x * k, y * k, z * k, Math.cos(l / 2));
};
const HALF = 0.09, DECAY = (4 * Math.LN2 / HALF) / 2;

export class Locomotion {
  constructor() {
    const s = DB.start, n = SKEL.length;
    this.c = s.c; this.rate = 1; this.f = 4 + Math.random() * (s.c.frames - 60);
    this.wait = Math.random() * 0.15;
    this.off = new Float32Array(n * 3); this.offV = new Float32Array(n * 3); // inertialization, per bone
    this.hOff = new Float32Array(3); this.hOffV = new Float32Array(3);
    this.query = new Float32Array(DIM);
    this.lock = { R: { on: false, p: new V(), d: new V(), dv: new V() }, L: { on: false, p: new V(), d: new V(), dv: new V() } };
    this.stride = this.c.stride; // eased stride scale, applied to the ankle targets
    this.dropOff = 0; this.drop = 0; this.lift = this.c.lift;
    this.searches = 0; this.switches = 0;
  }

  // vx, vz: root-space velocity now; wx, wz: wanted velocity; w: yaw rate
  update(dt, vx, vz, wx, wz, w, slow) {
    const c = this.c, speed = Math.hypot(vx, vz);
    const fi = Math.min(c.frames - 3, Math.max(1, Math.floor(this.f)));
    const cs = Math.hypot(c.vel[fi * 2], c.vel[fi * 2 + 1]) * this.rate;
    const trim = speed > 0.3 && cs > 0.3 ? Math.min(1.2, Math.max(0.85, speed / cs)) : 1;
    this.f += dt * c.fps * this.rate * trim;
    this.wait -= dt; this.age = (this.age ?? 1) + dt;
    const end = this.f > c.frames - 3 - AHEAD[2] * this.rate * c.fps;
    const turned = Math.hypot(wx - (this.wx || 0), wz - (this.wz || 0)) > 0.6;
    if (end || turned || this.wait <= 0) {
      this.wait = slow ? 0.3 : 0.13; this.wx = wx; this.wz = wz;
      const idle = speed < 0.06 && Math.hypot(wx, wz) < 0.06 && Math.abs(w) < 0.15 && c.name === 'swatID';
      if ((!idle || end) && (end || turned || this.age > 0.28)) this._match(vx, vz, wx, wz, w, end);
    }
  }

  _match(vx, vz, wx, wz, w, must) {
    const q = this.query, { k } = DB;
    let d = 0, x = 0, z = 0, t = 0, px = vx, pz = vz;
    for (const T of AHEAD) { // where the soldier will be: velocity eases to the wanted one, in the current root frame
      while (t < T - 1e-6) {
        const dx = wx - px, dz = wz - pz, l = Math.hypot(dx, dz), a = l > 0 ? Math.min(1, 5 * 0.05 / l) : 0;
        px += dx * a; pz += dz * a; x += px * 0.05; z += pz * 0.05; t += 0.05;
      }
      const yaw = w * (1 - Math.exp(-5 * T)) / 5;
      q[d++] = x; q[d++] = z; q[d++] = -Math.sin(yaw); q[d++] = -Math.cos(yaw);
    }
    const c = this.c, f = Math.min(c.frames - 3, Math.max(2, Math.round(this.f)));
    for (const s of LEGS) for (let i = 0; i < 3; i++) q[d++] = c.foot[s][f * 3 + i];
    for (const s of LEGS) for (let i = 0; i < 3; i++) q[d++] = (c.foot[s][f * 3 + 3 + i] - c.foot[s][f * 3 - 3 + i]) * c.fps / 2 * this.rate;
    q[d++] = vx; q[d++] = 0; q[d++] = vz;
    for (let i = 0; i < DIM; i++) q[i] *= k[i];
    // the running clip has to be beaten by a margin, or it keeps playing
    let cur = Infinity;
    if (!must) {
      cur = 0;
      const e = DB.entries.find(e => e.c === c && e.rate === this.rate), row = e.row + Math.min(e.count - 1, Math.max(0, Math.round((f - 2) / STRIDE)));
      for (let i = 0; i < DIM; i++) cur += (DB.X[row * DIM + i] - q[i]) ** 2;
    }
    this.searches++;
    const [row] = search(q, cur * 0.85 - 0.15);
    if (row < 0) return;
    const e = DB.entries[DB.E[row]], nf = DB.F[row];
    if (e.c === c && e.rate === this.rate && Math.abs(nf - this.f) < 6) return;
    this._switch(e, nf);
  }

  // jump to another frame, keeping the displayed pose continuous
  _switch(e, nf) {
    this.switches++; this.age = 0;
    const A = this.c, a = Math.min(A.frames - 2, this.f), B = e.c;
    const qa = this._qa ||= new Q(), qb = this._qb ||= new Q(), qa1 = this._qa1 ||= new Q(), qb1 = this._qb1 ||= new Q();
    const tmp = this._tmp ||= new Float32Array(3);
    for (let k = 0; k < A.bones.length; k++) {
      const bi = A.boneIdx[k], kb = B.boneIdx.indexOf(bi), o = bi * 3;
      if (kb < 0) { this.off[o] = this.off[o + 1] = this.off[o + 2] = 0; continue; }
      this._bone(A, a, k, qa); this._bone(B, nf, kb, qb);
      this._bone(A, Math.min(A.frames - 1.001, a + 1), k, qa1); this._bone(B, nf + 1, kb, qb1);
      // displayed = offset * clip, so the new offset is displayed * inverse(new clip)
      fromVec(this.off, o, _q).multiply(qa).multiply(_r.copy(qb).invert());
      toVec(_q, this.off, o);
      toVec(_q.copy(qa1).multiply(qa.invert()), tmp, 0);
      for (let i = 0; i < 3; i++) this.offV[o + i] += tmp[i] * A.fps * this.rate;
      toVec(_q.copy(qb1).multiply(qb.invert()), tmp, 0);
      for (let i = 0; i < 3; i++) this.offV[o + i] -= tmp[i] * B.fps * e.rate;
    }
    for (let i = 0; i < 3; i++) {
      const ha = this._hip(A, a, i), hb = this._hip(B, nf, i);
      this.hOff[i] += ha - hb;
      this.hOffV[i] += (this._hip(A, Math.min(A.frames - 1.001, a + 1), i) - ha) * A.fps * this.rate - (this._hip(B, nf + 1, i) - hb) * B.fps * e.rate;
    }
    this.dropOff += A.drop[Math.round(a)] - B.drop[nf];
    this.c = B; this.rate = e.rate; this.f = nf;
  }

  _bone(c, f, k, out) {
    const i = Math.min(c.frames - 2, Math.floor(f)), o = (i * c.bones.length + k) * 4;
    out.fromArray(c.quats, o).normalize();
    return out.slerp(_s.fromArray(c.quats, o + c.bones.length * 4).normalize(), f - i);
  }
  _hip(c, f, a) { const i = Math.min(c.frames - 2, Math.floor(f)); return c.hips[i * 3 + a] + (c.hips[i * 3 + 3 + a] - c.hips[i * 3 + a]) * (f - i); }

  // write hips, spine, neck, head and legs (bones are in SKEL order, already at rest)
  pose(dt, bones) {
    const c = this.c, e = Math.exp(-DECAY * dt), f = Math.min(c.frames - 1.001, this.f);
    const decay = (x, v, i) => { const j = v[i] + x[i] * DECAY; x[i] = e * (x[i] + j * dt); v[i] = e * (v[i] - j * DECAY * dt); };
    for (let k = 0; k < c.bones.length; k++) {
      const bi = c.boneIdx[k], o = bi * 3;
      for (let i = 0; i < 3; i++) decay(this.off, this.offV, o + i);
      bones[bi].quaternion.copy(this._bone(c, f, k, _r)).premultiply(fromVec(this.off, o, _q));
    }
    { const i = Math.min(c.frames - 2, Math.floor(f)); this.dropOff *= Math.exp(-12 * dt); this.drop = c.drop[i] + (c.drop[i + 1] - c.drop[i]) * (f - i) + this.dropOff; }
    this.lift += (c.lift - this.lift) * (1 - Math.exp(-14 * dt));
    this.stride += (c.stride - this.stride) * (1 - Math.exp(-14 * dt));
    for (let i = 0; i < 3; i++) decay(this.hOff, this.hOffV, i);
    bones[BONE_INDEX.hips].position.set(this._hip(c, f, 0) + this.hOff[0], this._hip(c, f, 1) + this.hOff[1], this._hip(c, f, 2) + this.hOff[2]);
  }

  // is this foot on the ground in the clip right now?
  planted(s) { return this.c.contact[s][Math.min(this.c.frames - 1, Math.max(0, Math.round(this.f)))] === 1; }

  // world ball-of-foot target (xz changed in place) with planted feet held still; breaks when the body moves too far away
  lockFoot(dt, s, target, reach) {
    const L = this.lock[s], want = this.planted(s);
    if (want && !L.on && !L.broke) { L.on = true; L.p.copy(target).add(L.d); L.d.set(0, 0, 0); L.dv.set(0, 0, 0); }
    if (!want) L.broke = false;
    // moved further than any step could (a teleport): drop the old footprint instead of blending away from it
    if (L.on && Math.hypot(L.p.x - target.x, L.p.z - target.z) > reach + 0.4) { L.on = false; L.d.set(0, 0, 0); L.dv.set(0, 0, 0); }
    if (L.on && (!want || Math.hypot(L.p.x - target.x, L.p.z - target.z) > reach)) { L.on = false; L.broke = want; L.d.set(L.p.x - target.x, 0, L.p.z - target.z); L.dv.set(0, 0, 0); }
    if (L.on) { target.x = L.p.x; target.z = L.p.z; return; }
    const y = DECAY * 0.9, ex = Math.exp(-y * dt);
    for (const a of ['x', 'z']) { const j = L.dv[a] + L.d[a] * y; L.d[a] = ex * (L.d[a] + j * dt); L.dv[a] = ex * (L.dv[a] - j * y * dt); target[a] += L.d[a]; }
  }
}
