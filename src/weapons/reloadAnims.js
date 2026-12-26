// Reload choreography for the first-person viewmodel.
// Each weapon gets a script authored in seconds: a camera-space "presentation" pose for the gun,
// a keyframed track for the support (left) hand, props the hand carries (magazine, round, shell,
// belt), part motion (cover, bolt, charging handle, slide), sound cues and recoil-like kicks.
// Props are animated first and the hand is derived from its grip on the prop, so whatever the hand
// carries stays locked in the palm.
// Weapon-local axes: -z muzzle, +y up, +x right. Camera space: the viewmodel camera sits at the origin.
import * as THREE from 'three';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = t => t * t * (3 - 2 * t);
const C1 = 1.3, C3 = C1 + 1;
const EASES = {
  s: smooth,                                        // ease in-out
  i: t => t * t * t,                                // accelerate (pulls, drops)
  o: t => 1 - (1 - t) ** 3,                         // decelerate (arrivals)
  l: t => t,
  b: t => 1 + C3 * (t - 1) ** 3 + C1 * (t - 1) ** 2, // overshoot then settle (seats, slams)
};
export const ramp = (t, a, b) => smooth(clamp((t - a) / (b - a), 0, 1));
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const _e = new THREE.Euler();
const Q = (x, y, z) => new THREE.Quaternion().setFromEuler(_e.set(x, y, z));
const _q = new THREE.Quaternion(), _p = new THREE.Vector3();

// keyframed pose track: positions lerp, rotations slerp, each segment with its own easing
class Track {
  constructor() { this.k = []; }
  add(t, p, q, e = 's') { this.k.push({ t, p: p.clone(), q: q.clone(), e: EASES[e] }); return this; }
  eval(t, P, R) {
    const k = this.k;
    if (t <= k[0].t) { P.copy(k[0].p); R.copy(k[0].q); return; }
    for (let i = 1; i < k.length; i++) {
      if (t <= k[i].t) {
        const a = k[i - 1], b = k[i], f = b.e((t - a.t) / Math.max(1e-6, b.t - a.t));
        P.lerpVectors(a.p, b.p, f); R.slerpQuaternions(a.q, b.q, f); return;
      }
    }
    const l = k[k.length - 1]; P.copy(l.p); R.copy(l.q);
  }
  last() { return this.k[this.k.length - 1]; }
}

// additive vector keys (gun drift in camera space)
class VTrack {
  constructor() { this.k = []; }
  add(t, p, r, e = 's') { this.k.push({ t, p, r, e: EASES[e] }); return this; }
  eval(t, P, R) {
    const k = this.k;
    if (!k.length) { P.set(0, 0, 0); R.set(0, 0, 0); return; }
    if (t <= k[0].t) { P.copy(k[0].p); R.copy(k[0].r); return; }
    for (let i = 1; i < k.length; i++) {
      if (t <= k[i].t) { const a = k[i - 1], b = k[i], f = b.e((t - a.t) / Math.max(1e-6, b.t - a.t)); P.lerpVectors(a.p, b.p, f); R.lerpVectors(a.r, b.r, f); return; }
    }
    P.copy(k[k.length - 1].p); R.copy(k[k.length - 1].r);
  }
}

// a camera-space offset expressed in weapon space for a gun presented at Euler rotation r
const camToGun = (r, v) => v.clone().applyQuaternion(Q(r.x, r.y, r.z).invert());
// hand pose that holds a prop at (p, q) with the given grip (hand pose expressed in prop space)
const handOn = (p, q, grip) => ({ p: p.clone().add(grip.p.clone().applyQuaternion(q)), q: q.clone().multiply(grip.q) });
// prop pose from the hand pose and grip
function propFrom(hp, hq, grip, outP, outQ) {
  outQ.copy(hq).multiply(_q.copy(grip.q).invert());
  outP.copy(hp).sub(_p.copy(grip.p).applyQuaternion(outQ));
}
const G = (p, r) => ({ p, q: Q(r.x, r.y, r.z) });
// grip that pinches the prop at the fingertips: the hand sits behind the prop along its finger line
const LTIP = V(0.014, 0.004, -0.070);
const tipGrip = (r, off = V(0, 0, 0)) => { const q = Q(r.x, r.y, r.z); return { p: LTIP.clone().applyQuaternion(q).negate().add(off), q }; };

// Script builder. Times are authored in seconds and normalised by the reload duration.
class Script {
  constructor(ud, dur) {
    this.ud = ud; this.dur = dur;
    this.hand = new Track(); this.cues = []; this.kicks = []; this.drift = new VTrack();
    this.holds = []; this.sched = {}; this.parts = [];
    const r = ud.rest.find(e => e[0] === ud.leftHand);
    this.H0 = { p: r[1].clone(), q: r[2].clone() };
  }
  T(s) { return s / this.dur; }
  key(s, pose, e) { this.hand.add(this.T(s), pose.p, pose.q, e); return this; }
  free(s, p, r, e) { return this.key(s, { p, q: Q(r.x, r.y, r.z) }, e); }
  cue(s, name, o) { this.cues.push([this.T(s), name, o]); return this; }
  // damped spring kick on the gun at time s (camera space offsets, metres / radians)
  kick(s, dp, dr, freq = 26, damp = 11) { this.kicks.push({ t: s, dp, dr, freq, damp }); return this; }
  // prop `name` rides in the hand between s0 and s1
  hold(name, s0, s1, grip) { this.holds.push({ name, t0: this.T(s0), t1: this.T(s1), grip }); return this; }
  // visibility / state schedule for a part: list of [s0, s1, state]; default 'rest'
  state(name, s0, s1, st) { (this.sched[name] ??= []).push([this.T(s0), this.T(s1), st]); return this; }
  build(gun, extra = {}) {
    this.cues.sort((a, b) => a[0] - b[0]);
    return { cues: this.cues, hand: this.hand, kicks: this.kicks, drift: this.drift, holds: this.holds, sched: this.sched, parts: this.parts, drop: this.drop, gun, dur: this.dur, ...extra };
  }
}

// ---------------------------------------------------------------------------------------------
// per-weapon choreography

function arScript(ud, dur, E) {
  const S = new Script(ud, dur);
  const M0 = ud.rest.find(e => e[0] === ud.mag)[1], MQ = new THREE.Quaternion();
  const grip = G(V(-0.031, -0.105, 0.0), V(0.2, 0.25, -0.12));
  const at = (dy, dz = 0, tilt = 0) => [M0.clone().add(V(0, dy, dz)), Q(tilt, 0, 0)];
  const pouch = [M0.clone().add(V(-0.1, -0.42, 0.16)), Q(0.7, 0.3, 0.9)];
  const fetch = [M0.clone().add(V(-0.07, -0.3, 0.1)), Q(0.55, 0.2, 0.6)];
  const index = at(-0.07, -0.004, 0.22), entry = at(-0.03, 0, 0.1), seat = at(0.005), home = [M0, MQ];
  const on = m => handOn(m[0], m[1], grip);
  const H0 = S.H0;
  S.key(0, H0);
  let tIn, tSeat;
  if (!E) {
    // tactical: strip the partial mag, stow it, fetch a fresh one
    S.free(0.16, H0.p.clone().add(V(-0.03, -0.09, 0.07)), V(0.4, 0.05, -0.3), 'l');
    const near = on([M0.clone().add(V(-0.012, -0.03, 0.02)), MQ]);
    S.key(0.27, near, 'o').key(0.33, on(home), 'o');
    S.state('mag', 0.33, 0.74, 'held').hold('mag', 0.33, 0.74, grip);
    S.key(0.36, on(home)).key(0.47, on(at(-0.1, 0.01, -0.12)), 'i').key(0.74, on(pouch), 'i');
    S.cue(0.35, 'magOut', { volume: 0.7 }).cue(0.68, 'rustle', { volume: 0.55 });
    S.kick(0.4, V(0, -0.006, 0), V(-0.03, 0, 0.02));
    S.state('mag', 0.74, 0.86, 'hidden');
    S.key(0.8, on([pouch[0].clone().add(V(0.02, 0.03, 0)), pouch[1]])).key(0.86, on(fetch));
    tIn = 0.86;
  } else {
    // empty: the spent mag drops free as the hand goes straight for a fresh one
    S.cue(0.22, 'magOut', { volume: 0.75 });
    S.state('mag', 0.24, 0.62, 'hidden');
    S.drop = { s: 0.24, v: V(0, -0.4, 0.04), spin: V(2.2, 0.4, 1.6) };
    S.kick(0.25, V(0, 0.004, 0), V(0.02, 0, -0.015));
    S.free(0.22, H0.p.clone().add(V(-0.06, -0.14, 0.12)), V(0.6, 0.2, 0.2), 's');
    S.key(0.44, on(pouch), 's').cue(0.45, 'rustle', { volume: 0.55 });
    S.key(0.55, on([pouch[0].clone().add(V(0.02, 0.03, 0)), pouch[1]])).key(0.62, on(fetch));
    tIn = 0.62;
  }
  // bring the fresh mag up, index the front edge, insert, seat with a firm push, test-tug
  tSeat = tIn + 0.46;
  S.state('mag', tIn, tSeat + 0.03, 'held').hold('mag', tIn, tSeat + 0.03, grip);
  S.key(tIn + 0.27, on(index), 'o').key(tIn + 0.37, on(entry)).key(tSeat, on(seat), 'i').key(tSeat + 0.03, on(home), 'o');
  S.cue(tSeat - 0.02, 'magIn', { volume: 0.95 });
  S.kick(tSeat - 0.01, V(0, 0.016, 0.004), V(0.07, 0, -0.02), 30, 12);
  S.key(tSeat + 0.1, on([M0.clone().add(V(0, -0.003, 0)), MQ]), 'i').key(tSeat + 0.15, on(home), 'o');
  const tDone = tSeat + 0.15;
  if (!E) {
    S.free(tDone + 0.14, H0.p.clone().add(V(-0.02, -0.05, 0.05)), V(0.45, 0.1, -0.3));
    S.key(tDone + 0.32, H0, 'o');
    S.drift.add(0, V(0, 0, 0), V(0, 0, 0)).add(S.T(0.45), V(0, -0.012, 0), V(-0.04, 0, -0.05)).add(S.T(tIn + 0.2), V(-0.006, 0.006, 0), V(0.05, 0.04, -0.06)).add(S.T(tDone), V(0, 0, 0), V(0, 0, 0));
    return S.build({ pos: V(0.06, -0.075, -0.45), rot: V(0.15, 0.4, -0.85), in: [0, 0.32], out: [tDone + 0.08, dur] });
  }
  // empty: palm slaps the bolt catch on the left of the receiver and the bolt slams home
  const BC = ud.boltCatch ? ud.boltCatch.position : V(-0.017, -0.004, 0.0);
  const slapR = V(-0.05, 0.12, -0.12);
  const palm = BC.clone().add(V(-0.022, -0.012, 0.012));
  const wind = palm.clone().add(V(-0.055, -0.035, 0.03));
  S.free(tDone + 0.2, wind, slapR.clone().add(V(0.15, 0.25, -0.2)), 'o');
  const hit = tDone + 0.27;
  S.free(hit, palm, slapR, 'i');
  S.free(hit + 0.1, palm.clone().add(V(-0.04, -0.02, 0.02)), slapR.clone().add(V(0.1, 0.2, -0.1)), 'o');
  S.key(hit + 0.42, H0, 's');
  S.cue(hit - 0.01, 'boltRelease', { volume: 0.95 });
  S.kick(hit, V(0.006, 0.004, -0.01), V(0.03, -0.03, 0.06), 32, 12);
  S.parts.push((t, u) => {
    u.bolt.position.z = u.travel * (1 - ramp(t * dur, hit, hit + 0.04));
    if (u.boltCatch) u.boltCatch.position.x += 0.0025 * (t * dur > hit - 0.01 && t * dur < hit + 0.05 ? 1 : 0);
  });
  S.drift.add(0, V(0, 0, 0), V(0, 0, 0)).add(S.T(0.4), V(0, -0.01, 0), V(-0.03, 0, -0.04)).add(S.T(tIn + 0.2), V(-0.006, 0.006, 0), V(0.05, 0.04, -0.06))
    .add(S.T(tDone + 0.1), V(0, 0, 0), V(0, 0, 0)).add(S.T(hit), V(0.004, 0, 0), V(0, -0.04, -0.05)).add(S.T(hit + 0.3), V(0, 0, 0), V(0, 0, 0));
  return S.build({ pos: V(0.06, -0.075, -0.45), rot: V(0.15, 0.4, -0.85), in: [0, 0.3], out: [hit + 0.12, dur] });
}

function pistolScript(ud, dur, E) {
  const S = new Script(ud, dur), PP = V(0.035, -0.04, -0.41), PR = V(0.55, 0.2, -0.95);
  const M0 = ud.rest.find(e => e[0] === ud.mag)[1], MQ = new THREE.Quaternion();
  const D = V(0, -0.95, 0.31).normalize(); // grip axis (out of the magwell)
  const grip = G(V(-0.026, -0.03, 0.012), V(-0.25, 0.1, -0.2));
  const along = (d, tilt = 0) => [M0.clone().addScaledVector(D, d), Q(tilt, 0, 0)];
  const pouch = [M0.clone().add(V(-0.09, -0.36, 0.12)), Q(0.8, 0.3, 0.9)];
  const fetch = [M0.clone().add(V(-0.06, -0.24, 0.08)), Q(0.5, 0.2, 0.5)];
  const on = m => handOn(m[0], m[1], grip);
  const H0 = S.H0;
  S.key(0, H0);
  // support hand peels off the grip; mag drops free (right thumb on the release)
  S.free(0.1, H0.p.clone().add(V(-0.05, -0.04, 0.04)), V(0.5, -0.2, 0.3), 'o');
  S.cue(0.14, 'magOut', { volume: 0.6, rate: 1.15 });
  S.state('mag', 0.15, 0.42, 'hidden');
  S.drop = { s: 0.15, v: D.clone().multiplyScalar(0.7), spin: V(3, 0.4, 2) };
  S.kick(0.16, V(0, 0.003, 0), V(0.03, 0, 0));
  S.key(0.32, on(pouch), 's').cue(0.33, 'rustle', { volume: 0.45, rate: 1.2 });
  S.key(0.38, on([pouch[0].clone().add(V(0.015, 0.02, 0)), pouch[1]])).key(0.42, on(fetch));
  const tIn = 0.42, tSeat = tIn + 0.36;
  S.state('mag', tIn, tSeat + 0.02, 'held').hold('mag', tIn, tSeat + 0.02, grip);
  S.key(tIn + 0.22, on(along(0.075, -0.15)), 'o').key(tIn + 0.29, on(along(0.035, -0.04))).key(tSeat, on(along(-0.004)), 'i').key(tSeat + 0.02, on(along(0)), 'o');
  S.cue(tSeat - 0.015, 'magIn', { volume: 0.85, rate: 1.15 });
  S.kick(tSeat - 0.01, V(0, 0.012, 0.004), V(0.08, 0, 0), 30, 12);
  // palm stays under the mag for a beat (the slap), then back to the support grip
  const tDone = tSeat + 0.08;
  S.key(tDone, on(along(0.012)), 'o');
  if (!E) {
    S.key(tDone + 0.24, H0, 's');
    S.drift.add(0, V(0, 0, 0), V(0, 0, 0)).add(S.T(0.25), V(0, -0.01, 0), V(-0.05, 0, 0)).add(S.T(tIn + 0.2), V(-0.004, 0.004, 0), V(0.06, 0, -0.05)).add(S.T(tDone), V(0, 0, 0), V(0, 0, 0));
    return S.build({ pos: PP, rot: PR, in: [0, 0.24], out: [tDone + 0.06, dur] });
  }
  // empty: the support thumb rides up onto the slide stop as the hand returns; the slide slams home
  const stop = H0.p.clone().add(V(-0.012, 0.03, -0.02));
  S.free(tDone + 0.2, stop, V(0.45, -0.55, 0.75), 's');
  const rel = tDone + 0.24;
  S.free(rel, stop.clone().add(V(0.004, -0.008, 0)), V(0.4, -0.5, 0.65), 'i');
  S.key(rel + 0.14, H0, 'o');
  S.cue(rel - 0.005, 'boltRelease', { volume: 0.9, rate: 1.1 });
  S.kick(rel, V(0, 0.008, -0.012), V(0.09, 0, 0.02), 32, 12);
  S.parts.push((t, u) => {
    const x = t * dur;
    u.bolt.position.z = u.travel * (1 - ramp(x, rel, rel + 0.035));
  });
  S.drift.add(0, V(0, 0, 0), V(0, 0, 0)).add(S.T(0.25), V(0, -0.01, 0), V(-0.05, 0, 0)).add(S.T(tIn + 0.2), V(-0.004, 0.004, 0), V(0.06, 0, -0.05))
    .add(S.T(tDone), V(0, 0, 0), V(0, 0, 0)).add(S.T(rel), V(0, 0.004, 0), V(0.05, -0.05, 0.12)).add(S.T(rel + 0.2), V(0, 0, 0), V(0, 0, 0));
  return S.build({ pos: PP, rot: PR, in: [0, 0.24], out: [rel + 0.06, dur] });
}

function lmgScript(ud, dur) {
  // authored for 5.2 s; longer (empty) reloads stretch evenly
  const k = dur / 5.2, S = new Script(ud, dur), s = x => x * k;
  const M0 = ud.rest.find(e => e[0] === ud.mag)[1], MQ = new THREE.Quaternion();
  const C = ud.rest.find(e => e[0] === ud.cover)[1], OPEN = -1.15;
  const B0 = ud.rest.find(e => e[0] === ud.belt)[1];
  const H0 = S.H0;
  // the hand on the cover's rear edge (cover space: pivot at the front, rear edge at z = +0.2)
  const coverGrip = G(V(-0.012, 0.03, 0.2), V(-1.25, -0.2, -1.4));
  const coverAt = a => [C.clone(), Q(a, 0, 0)];
  const boxGrip = G(V(-0.05, -0.02, 0.0), V(0.1, 0.1, -0.25));
  const beltGrip = G(V(-0.07, 0.03, 0.012), V(-0.7, -1.2, -0.5));
  const onC = (a) => handOn(coverAt(a)[0], coverAt(a)[1], coverGrip);
  const onBox = m => handOn(m[0], m[1], boxGrip);
  const onBelt = m => handOn(m[0], m[1], beltGrip);
  S.key(0, H0);
  // 1. latch + lift the feed cover
  S.key(s(0.42), handOn(C.clone().add(V(0, 0.03, 0)), Q(0, 0, 0), coverGrip), 'o').key(s(0.52), onC(0), 'o');
  S.parts.push((t, u) => {
    const x = t * dur;
    let a = 0;
    if (x > s(0.52) && x < s(4.2)) a = OPEN * EASES.o(clamp((x - s(0.52)) / s(0.3), 0, 1));
    if (x >= s(4.2)) a = OPEN * (1 - EASES.b(clamp((x - s(4.2)) / s(0.16), 0, 1)));
    u.cover.rotation.x += a;
  });
  S.key(s(0.82), onC(OPEN), 'o');
  S.cue(s(0.55), 'lmgCover', { volume: 0.55 });
  S.kick(s(0.6), V(0, 0.004, 0), V(0.03, 0, 0), 20, 9);
  // 2. strip the old belt off the tray
  const beltOut = [B0.clone().add(V(-0.16, 0.06, 0.04)), Q(0.4, 0.3, 0.8)];
  S.key(s(1.08), onBelt([B0, MQ]), 'o');
  S.state('belt', s(1.08), s(1.45), 'held').hold('belt', s(1.08), s(1.45), beltGrip);
  S.key(s(1.45), onBelt(beltOut), 'i').cue(s(1.15), 'shellLoad', { volume: 0.4, rate: 0.7 });
  S.state('belt', s(1.45), s(3.5), 'hidden');
  // 3. unhook the empty box, fetch a full one, hook it on
  const below = [M0.clone().add(V(-0.01, -0.06, 0.01)), Q(0.15, 0, 0.12)];
  const pouch = [M0.clone().add(V(-0.12, -0.4, 0.14)), Q(0.6, 0.3, 0.8)];
  S.key(s(1.8), onBox([M0, MQ]), 'o');
  S.cue(s(1.9), 'magOut', { volume: 0.8, rate: 0.8 });
  S.state('mag', s(1.92), s(2.4), 'hidden');
  S.drop = { s: s(1.92), v: V(-0.25, -0.5, 0.05), spin: V(1.5, 0.3, 2.2) };
  S.kick(s(1.94), V(0, 0.006, 0), V(0.03, 0, -0.02), 18, 8);
  S.key(s(2.25), onBox(pouch), 'i').cue(s(2.25), 'rustle', { volume: 0.6, rate: 0.8 });
  S.key(s(2.4), onBox([pouch[0].clone().add(V(0.02, 0.03, 0)), pouch[1]]));
  S.state('mag', s(2.4), s(3.1), 'held').hold('mag', s(2.4), s(3.1), boxGrip);
  S.key(s(2.85), onBox(below), 'o').key(s(3.1), onBox([M0, MQ]), 'b');
  S.cue(s(3.05), 'magIn', { volume: 0.9, rate: 0.85 });
  S.kick(s(3.08), V(0, 0.012, 0), V(0.05, 0, -0.02), 24, 10);
  // 4. pull the belt from the box and lay it on the tray
  const beltBox = [B0.clone().add(V(-0.07, -0.1, 0)), Q(0, 0, 0.5)];
  S.key(s(3.35), onBelt([beltBox[0].clone().add(V(-0.01, -0.02, 0)), beltBox[1]]), 'o').key(s(3.5), onBelt(beltBox), 'o');
  S.state('belt', s(3.5), s(3.92), 'held').hold('belt', s(3.5), s(3.92), beltGrip);
  S.key(s(3.75), onBelt([B0.clone().add(V(0.0, 0.03, 0)), Q(0, 0, 0.05)]), 'o').key(s(3.92), onBelt([B0, MQ]), 'o');
  S.cue(s(3.9), 'shellLoad', { volume: 0.45, rate: 0.75 });
  // 5. slam the cover shut
  S.key(s(4.12), onC(OPEN - 0.05), 'o').key(s(4.2), onC(OPEN), 'o').key(s(4.36), onC(0), 'i');
  S.cue(s(4.34), 'lmgCover', { volume: 1.0, rate: 0.9 });
  S.kick(s(4.35), V(0, -0.014, 0.004), V(-0.07, 0, 0.02), 28, 10);
  S.free(s(4.52), C.clone().add(V(-0.07, -0.03, 0.06)), V(0.2, 0.1, -0.9), 'o');
  S.key(s(4.95), H0, 's');
  S.drift.add(0, V(0, 0, 0), V(0, 0, 0)).add(S.T(s(1.0)), V(0.01, 0.01, 0), V(0.06, 0, 0.05))
    .add(S.T(s(1.75)), V(-0.01, 0.035, 0.02), V(0.05, 0.1, -0.45)).add(S.T(s(3.15)), V(-0.01, 0.035, 0.02), V(0.05, 0.1, -0.45))
    .add(S.T(s(3.6)), V(0.01, 0.01, 0), V(0.06, 0, 0.05)).add(S.T(s(4.5)), V(0, 0, 0), V(0, 0, 0));
  return S.build({ pos: V(0.075, -0.15, -0.52), rot: V(0.12, 0.3, -0.12), in: [0, s(0.45)], out: [s(4.55), dur] });
}

function boltScript(ud, dur, need) {
  // M24: bolt up and back, thumb rounds one at a time down into the action, bolt home
  const S = new Script(ud, dur);
  const H0 = S.H0;
  const grip = tipGrip(V(0.3, -1.0, -0.2), V(-0.004, 0.006, 0));
  const port = V(0.0, 0.052, 0.035);
  const over = [port.clone().add(V(-0.045, 0.026, 0)), Q(0, 0, 0)];
  const lip = [port.clone().add(V(-0.008, 0.012, 0)), Q(0, 0, 0)];
  const inn = [port.clone().add(V(0.0, -0.004, -0.01)), Q(0, 0, 0)];
  const fetch = [port.clone().add(V(-0.09, -0.07, 0.07)), Q(0.3, 0.4, 0.4)];
  const on = m => handOn(m[0], m[1], grip);
  S.key(0, H0);
  S.cue(0.14, 'boltRelease', { volume: 0.55, rate: 0.75 }).cue(0.3, 'chargePull', { volume: 0.5, rate: 0.9 });
  const per = Math.min(0.6, 2.2 / need), t0 = 0.45;
  S.key(t0, on(fetch), 's');
  for (let i = 0; i < need; i++) {
    const a = t0 + i * per;
    S.state('round', a, a + per * 0.82, 'held').hold('round', a, a + per * 0.82, grip);
    S.key(a + per * 0.45, on(over), 'o').key(a + per * 0.62, on(lip), 's').key(a + per * 0.82, on(inn), 'i');
    S.cue(a + per * 0.8, 'shellLoad', { volume: 0.5, rate: 1.4 });
    S.kick(a + per * 0.8, V(0, -0.003, 0), V(-0.02, 0, 0), 30, 14);
    S.key(a + per, on(i < need - 1 ? fetch : over), 's');
  }
  const close = t0 + need * per + 0.05;
  S.key(close + 0.35, H0, 's');
  S.cue(close + 0.02, 'boltCycle', { volume: 0.5, rate: 1.1 }).cue(close + 0.17, 'boltRelease', { volume: 0.85 });
  S.kick(close + 0.18, V(0, 0, -0.006), V(0.02, 0, 0.03), 26, 12);
  S.parts.push((t, u) => {
    const x = t * dur;
    const up = ramp(x, 0.06, 0.18) * (1 - ramp(x, close + 0.1, close + 0.2));
    const back = ramp(x, 0.2, 0.34) * (1 - ramp(x, close, close + 0.1));
    u.bolt.rotation.z += 1.2 * up; u.bolt.position.z += 0.089 * back;
  });
  S.drift.add(0, V(0, 0, 0), V(0, 0, 0)).add(S.T(0.3), V(0, 0, 0.01), V(0.02, 0, 0.03)).add(S.T(close), V(0, 0, 0.01), V(0.02, 0, 0.03)).add(S.T(close + 0.3), V(0, 0, 0), V(0, 0, 0));
  return S.build({ pos: V(0.075, -0.11, -0.5), rot: V(0.1, 0.38, -0.5), in: [0, 0.38], out: [close + 0.25, Math.min(dur, close + 0.85)] });
}

function shotgunScript(ud, dur) {
  // Benelli: one script per shell. The gun is rolled so the loading port under the receiver faces
  // the shooter; the shell comes up from below, is pushed up through the port and thumbed forward
  // into the tube. Chained shells start from below the gun instead of the fore-end.
  const S = new Script(ud, dur), H0 = S.H0;
  const GP = V(0.09, -0.09, -0.47), GR = V(0.25, 0.35, -1.25);
  const grip = G(V(0.0, -0.03, 0.03), V(-0.15, 0, Math.PI / 2)); // palm up under the shell, fingers forward
  const port = V(0, -0.002, 0.02);
  const under = [port.clone().add(V(0, -0.04, 0.02)), Q(-0.3, 0, 0)];
  const inPort = [port.clone().add(V(0, 0.004, 0.01)), Q(-0.1, 0, 0)];
  const pushed = [port.clone().add(V(0, 0.012, -0.05)), Q(0, 0, 0)];
  // fetch point: down and left of the port in camera space, just out of view
  const below = [port.clone().add(camToGun(GR, V(-0.2, -0.1, 0.05))), Q(-0.5, 0.2, 0.3)];
  const on = m => handOn(m[0], m[1], grip);
  const build = chained => {
    const h = new Track();
    const k = (u, pose, e) => h.add(u, pose.p, pose.q, e);
    if (chained) k(0, on(below)); else { k(0, H0); k(0.34, on(below), 's'); }
    const a = chained ? 0 : 0.34, span = 1 - a, at = f => a + span * f;
    k(at(0.4), on(under), 'o'); k(at(0.58), on(inPort), 's'); k(at(0.74), on(pushed), 'i'); k(at(1), on(below), 's');
    return { hand: h, hold: { name: 'shell', t0: chained ? 0 : 0.3, t1: at(0.74), grip }, push: at(0.7) };
  };
  const first = build(false), chain = build(true);
  const kick = b => [{ t: b.push * dur, dp: V(0, 0.004, -0.005), dr: V(0.03, 0, 0), freq: 30, damp: 14 }];
  return {
    cues: [[first.push, 'shellLoad', { volume: 0.75 }]], cuesChain: [[chain.push, 'shellLoad', { volume: 0.75 }]],
    hand: first.hand, handChain: chain.hand,
    holds: [first.hold], holdsChain: [chain.hold],
    kicks: kick(first), kicksChain: kick(chain),
    drift: new VTrack(), sched: {}, parts: [], dur,
    gun: { pos: GP, rot: GR, in: [0, Math.min(0.3, dur * 0.7)], out: null, shotgun: true },
  };
}

export function buildReloadScript(model, def, empty, need) {
  const ud = model.userData, kind = ud.kind;
  const dur = def.perShell ? def.reload : (empty ? def.reloadEmpty : def.reload);
  if (kind === 'mk18' || kind === 'm4') return arScript(ud, dur, empty);
  if (kind === 'm249') return lmgScript(ud, dur);
  if (kind === 'm24') return boltScript(ud, dur, need);
  if (def.perShell) return shotgunScript(ud, dur);
  return pistolScript(ud, dur, empty);
}

// ---------------------------------------------------------------------------------------------
// evaluation

const _hp = new THREE.Vector3(), _hq = new THREE.Quaternion(), _dp = new THREE.Vector3(), _dr = new THREE.Vector3();
const _m = new THREE.Matrix4(), _mi = new THREE.Matrix4(), _cp = new THREE.Vector3(), _cq = new THREE.Quaternion(), _cs = new THREE.Vector3();
const _ax = new THREE.Vector3(), _sq = new THREE.Quaternion();
const PROPS = ['mag', 'magDrop', 'round', 'shell', 'belt'];

// Pose the support hand and every animated part for normalised time t. Returns the gun
// presentation weight; writes the camera-space gun offset into out.{pos, rot}.
export function poseReload(S, t, ud, chained, out) {
  const hand = chained && S.handChain ? S.handChain : S.hand;
  const holds = chained && S.holdsChain ? S.holdsChain : S.holds;
  const kicks = chained && S.kicksChain ? S.kicksChain : S.kicks;
  hand.eval(t, _hp, _hq);
  ud.leftHand.position.copy(_hp); ud.leftHand.quaternion.copy(_hq);
  // Release before the wrist leaves, then close over the prop. Use the
  // actual hand track end because the gun can settle later than the hand.
  const flex = ud.leftHand.userData.flex;
  const leave = chained ? 1 : ramp(t*S.dur, 0, 0.10);
  const away = leave * (S.gun.shotgun ? 1 : ramp((hand.last().t-t)*S.dur, 0, 0.16));
  let grasp = 0;
  for (const h of holds) {
    const lead = (h.t0-t)*S.dur, past = (t-h.t1)*S.dur;
    grasp = Math.max(grasp, 1-ramp(Math.max(lead,past), 0, 0.09));
  }
  // A chained shell starts at the fetch point. Close over the next
  // shell on approach so the first frame of the new track is continuous.
  if (S.gun.shotgun) grasp = Math.max(grasp, 1-ramp((1-t)*S.dur, 0, 0.06));
  flex[0] = away * (1-grasp) * 0.76;
  flex[1] = away * grasp;
  // part schedules: rest / hidden / held
  for (const name of PROPS) {
    const o = ud[name]; if (!o) continue;
    const isProp = name === 'round' || name === 'shell';
    let st = isProp ? 'hidden' : 'rest';
    for (const [a, b, s] of S.sched[name] || []) if (t >= a && t < b) st = s;
    for (const h of holds) if (h.name === name && t >= h.t0 && t < h.t1) { st = 'held'; propFrom(_hp, _hq, h.grip, o.position, o.quaternion); }
    if (name !== 'magDrop') o.visible = st !== 'hidden';
  }
  for (const f of S.parts) f(t, ud);
  // gun presentation pose
  const gun = S.gun;
  let w = ramp(t, gun.in[0] / S.dur, gun.in[1] / S.dur);
  if (gun.shotgun && chained) w = 1;
  if (gun.out) w *= 1 - ramp(t, gun.out[0] / S.dur, gun.out[1] / S.dur);
  S.drift.eval(t, _dp, _dr);
  out.pos.copy(gun.pos).add(_dp); out.rot.copy(gun.rot).add(_dr);
  // damped-spring kicks (camera space, added on top regardless of weight)
  out.kp.set(0, 0, 0); out.kr.set(0, 0, 0);
  const sec = t * S.dur;
  for (const k of kicks) {
    const d = sec - k.t; if (d < 0 || d > 0.6) continue;
    const a = Math.sin(d * k.freq) * Math.exp(-d * k.damp);
    out.kp.addScaledVector(k.dp, a); out.kr.addScaledVector(k.dr, a);
  }
  return w;
}

// The spent magazine falls under world gravity from where it was released, so it stays put in the
// world if the player turns or looks down while it drops.
const _cw = new THREE.Matrix4(), _cwi = new THREE.Matrix4();
export function poseDrop(S, t, ud, model, st, camera) {
  const o = ud.magDrop; if (!o) return;
  o.visible = false;
  if (!S.drop) return;
  const d = t * S.dur - S.drop.s;
  if (d < 0 || d > 0.45) return;
  model.updateMatrix();
  _cw.copy(camera.matrixWorld); _cwi.copy(_cw).invert();
  if (!st.drop) {
    const r = ud.rest.find(e => e[0] === ud.mag);
    _m.compose(r[1], r[2], _cs.set(1, 1, 1));
    _m.premultiply(model.matrix).premultiply(_cw).decompose(_cp, _cq, _cs); // world-space release pose
    // initial velocity is authored in weapon space (out of the magwell), so it follows the cant
    const v = S.drop.v.clone().applyQuaternion(model.quaternion).applyQuaternion(_sq.setFromRotationMatrix(_cw));
    st.drop = { p: _cp.clone(), q: _cq.clone(), v };
  }
  const D = S.drop;
  _cp.copy(st.drop.p).addScaledVector(st.drop.v, d); _cp.y -= 4.9 * d * d;
  _sq.setFromAxisAngle(_ax.copy(D.spin).normalize(), D.spin.length() * d);
  _cq.copy(_sq).multiply(st.drop.q);
  _m.compose(_cp, _cq, _cs.set(1, 1, 1));
  _mi.copy(model.matrix).invert();
  _m.premultiply(_cwi).premultiply(_mi).decompose(o.position, o.quaternion, _cs);
  o.visible = d < 0.45; // ~1 m of fall: well below the frame
}
