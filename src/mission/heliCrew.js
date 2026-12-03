// Shadow 2-1's crew, acted. The crew are the game's own skinned soldiers in flight suits (heliModel.js); this
// drives them every frame through SoldierModel.poseCrew, everything by IK onto real things in the aircraft:
//
// - Flight controls follow the flight model, the way the real aircraft works: the cyclic leans with the attitude
//   the aircraft is being flown into (and the rate it is getting there), the collective rises with lift and climb,
//   the pedals slide with the yaw rate, and there is always a little closed-loop correction in them, more in the
//   hover. The controls are dual and linked, so both sets move. The flying pilot's hands and feet are IK'd onto
//   them, so what you see in his hands is what the aircraft does.
// - The pilot flying looks where the aircraft is going, down at the pad in the flare, and glances at the panel.
//   The co-pilot works a task list as pilots-not-flying do: scans out his side, checks the MFDs, reaches up to the
//   overhead panel and down to the console, calls the LZ by pointing it out, and guards the controls in the flare.
// - The door gunners sit on their gunner seats with both fists on the M134's spade grips; their torsos turn and
//   lean with the gun, they look down the barrels and shake with it when it fires. On the pad the crew chief
//   leans out and beckons Wraith in, watches him climb aboard and gives him a thumbs-up before the liftoff.
import * as THREE from 'three';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _w = new THREE.Vector3();
const ease = (t) => t * t * (3 - 2 * t);
const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const damp = THREE.MathUtils.damp, clamp = THREE.MathUtils.clamp;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
/**
 * A hand's world rotation from where its fingers point and which way its palm faces, both in `frame`'s space.
 * Hand space (skeleton.js): -y runs along the fingers, the palm faces -x on the right hand and +x on the left.
 */
function handQ(frame, fingers, palm, side = 'R') {
  const f = fingers.clone().normalize(), p = palm.clone().addScaledVector(f, -palm.dot(f)).normalize();
  const Y = f.negate(), X = side === 'R' ? p.negate() : p, Z = new THREE.Vector3().crossVectors(X, Y);
  _m.makeBasis(X, Y, Z);
  return frame.getWorldQuaternion(new THREE.Quaternion()).multiply(_q.setFromRotationMatrix(_m));
}
const FWD = V(0, 0, -1), DOWN = V(0, -1, 0), UPV = V(0, 1, 0);

export class HeliCrew {
  constructor(heli) {
    this.h = heli; this.m = heli.model;
    this.in = { cx: 0, cz: 0, col: 0, ped: 0 };
    this.prevAtt = { p: 0, r: 0, y: 0 };
    this.task = { name: 'scan', t: 0, dur: 3 };
    this.glance = { t: 0, dur: 2, off: new THREE.Vector3() };
  }

  update(dt, time) {
    if (dt <= 0) return;
    const h = this.h, g = h.group;
    this._controls(dt, time);
    g.updateMatrixWorld(true);
    this._pilot(dt, time);
    this._copilot(dt, time);
    for (const gun of this.m.gunners) this._gunner(gun, dt, time);
  }

  // ---------------------------------------------------------------- flight controls
  _controls(dt, time) {
    const h = this.h, C = this.m.controls, I = this.in;
    const dp = wrap(h.pitch - this.prevAtt.p) / dt, dr = wrap(h.roll - this.prevAtt.r) / dt, dy = wrap(h.yaw - this.prevAtt.y) / dt;
    this.prevAtt = { p: h.pitch, r: h.roll, y: h.yaw };
    const flying = h.state === 'inbound' || h.state === 'landing' || h.state === 'liftoff';
    const hover = h.state === 'landing' || (h.state === 'liftoff' && h.t < 3.5);
    // the stick leads the attitude (rate) and holds it (angle); a hover needs constant small corrections
    const work = (hover ? 0.035 : 0.014) * (flying ? 1 : 0.2);
    const nx = Math.sin(time * 1.7) * 0.6 + Math.sin(time * 3.9 + 1) * 0.4, nz = Math.sin(time * 1.3 + 2) * 0.6 + Math.sin(time * 4.3) * 0.4;
    // trimmed into a steady bank or climb the stick sits near centre: it mostly moves to change attitude
    I.cx = damp(I.cx, clamp(h.pitch * 0.45 + dp * 0.5, -0.18, 0.18) + nx * work, 9, dt);
    I.cz = damp(I.cz, clamp(h.roll * 0.3 + dr * 0.45, -0.18, 0.18) + nz * work, 9, dt);
    const climb = h.vel.y, lift = h.state === 'landed' || h.state === 'boarding' || h.state === 'idle' ? 0 : 0.16;
    I.col = damp(I.col, clamp(lift + climb * 0.025 + (h.state === 'landing' ? -0.03 : 0) + (h.state === 'liftoff' && h.t < 3.2 ? 0.08 : 0), 0, 0.34), 3, dt);
    I.ped = damp(I.ped, clamp(dy * 0.18, -0.05, 0.05) + (hover ? Math.sin(time * 0.9) * 0.008 : 0), 6, dt);
    for (const c of C.cyclic) c.pivot.rotation.set(I.cx, 0, -I.cz);
    for (const c of C.collective) c.pivot.rotation.set(I.col, 0, 0);
    for (const p of C.pedals) p.pivot.position.z = p.base + p.k * -I.ped;
  }

  _controlHands(side, curlR = 1, curlL = 1) {
    const C = this.m.controls;
    const cyc = C.cyclic.find((c) => c.side === side), col = C.collective.find((c) => c.side === side);
    return {
      R: { pos: cyc.pivot.localToWorld(cyc.grip.clone()), quat: handQ(cyc.pivot, FWD, V(-1, 0, 0), 'R'), curl: curlR }, // round the cyclic, thumb on the trim
      L: { pos: col.pivot.localToWorld(col.grip.clone()), quat: handQ(col.pivot, FWD, DOWN, 'L'), curl: curlL },        // over the collective, palm down
    };
  }
  _pedals(side) {
    const P = this.m.controls.pedals.filter((p) => p.side === side);
    const at = (k) => P.find((p) => p.k === k).pivot.localToWorld(V(0, 0.02, 0.03));
    return [at(1), at(-1)];
  }

  // ---------------------------------------------------------------- the pilot flying (right seat)
  _pilot(dt, time) {
    const h = this.h, g = h.group, p = this.m.pilots[0];
    // eyes: along the flight path, down onto the pad in the flare, and a glance at the panel now and then
    const G = this.glance;
    G.t += dt;
    if (G.t > G.dur) { G.t = 0; G.dur = 1.5 + Math.random() * 3.5; G.panel = Math.random() < 0.35; G.off.set((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 4, 0); }
    let look;
    if (G.panel && G.t < 0.9) look = g.localToWorld(V(0.25, 1.55, -4.45));
    else if (h.state === 'landing' || (h.state === 'inbound' && h.t > h.dur * 0.75)) look = h.lz.clone().add(V(0, 0.5, 0));
    else if (h.state === 'boarding' && h.t < 2.4) look = this.h.ctx.player.camera.position.clone(); // over the shoulder: is he in?
    else look = g.localToWorld(V(G.off.x, -6 + G.off.y, -60));
    p.poseCrew(dt, { hipsY: 0.62, hipsZ: -0.08, lean: 0.12, pedals: this._pedals(1), hands: this._controlHands(1), look, lookRate: 4 });
  }

  // ---------------------------------------------------------------- the co-pilot (left seat), pilot not flying
  _copilot(dt, time) {
    const h = this.h, g = h.group, p = this.m.pilots[1], T = this.task;
    T.t += dt;
    const guarding = h.state === 'landing' || (h.state === 'liftoff' && h.t < 3.5);
    if (T.t > T.dur) {
      T.t = 0;
      const pool = guarding ? ['guard'] : h.state === 'inbound' && h.t > h.dur * 0.55 ? ['point', 'scan', 'mfd'] : ['scan', 'scan', 'mfd', 'overhead', 'console', 'scanOut'];
      T.name = pool[Math.floor(Math.random() * pool.length)];
      T.dur = { guard: 2, point: 2.6, scan: 3 + Math.random() * 2, mfd: 1.8, overhead: 2.2, console: 2.2, scanOut: 2.5 }[T.name];
      T.side = Math.random() < 0.5 ? 1 : -1;
    }
    const k = Math.min(1, T.t / 0.45) * Math.min(1, (T.dur - T.t) / 0.45); // reach in, hold, return
    const rest = this._controlHands(-1, 0.45, 0.5); // fingers resting on the controls, not gripping
    rest.R.pos.add(V(0.03, 0.03, 0.05).applyQuaternion(g.quaternion));
    let hands = rest, look = g.localToWorld(V(-8, -4, -60)), lean = 0.08;
    const reach = (local, fingers, palm, point = false) => {
      const pos = g.localToWorld(local.clone());
      return { pos: rest.R.pos.clone().lerp(pos, ease(k)), quat: rest.R.quat.clone().slerp(handQ(g, fingers, palm, 'R'), ease(k)), curl: point ? 0.9 : 0.35, point: point && k > 0.6 };
    };
    if (T.name === 'overhead') { hands = { ...rest, R: reach(V(-0.12, 2.2, -3.62), V(0, 0.4, -1), UPV) }; look = g.localToWorld(V(-0.1, 2.3, -3.6)); lean = 0.02; }      // a switch on the overhead panel
    else if (T.name === 'console') { hands = { ...rest, R: reach(V(-0.06, 1.36, -3.85), V(0.3, -0.3, -1), DOWN) }; look = g.localToWorld(V(0, 1.3, -3.9)); lean = 0.22; } // the radio on the centre console
    else if (T.name === 'mfd') look = g.localToWorld(V(-0.4, 1.6, -4.45));
    else if (T.name === 'scanOut') look = g.localToWorld(V(-50, -12, -20));
    else if (T.name === 'point' && h.lz) { // "LZ in sight, two o'clock": an arm out at the pad
      const S = V(-0.42, 1.98, -3.45), dir = g.worldToLocal(h.lz.clone()).sub(S).normalize();
      hands = { ...rest, R: reach(S.clone().addScaledVector(dir, 0.6), dir, DOWN, true) }; look = h.lz.clone();
    }
    else if (T.name === 'guard') { hands = this._controlHands(-1, 0.6, 0.7); look = h.lz ? h.lz.clone() : look; }
    p.poseCrew(dt, { hipsY: 0.62, hipsZ: -0.08, lean, pedals: this._pedals(-1), hands, look, lookRate: 3 });
  }

  // ---------------------------------------------------------------- door gunners
  _gunner(c, dt, time) {
    const h = this.h, g = h.group, s = c.seatSide, gun = this.m.guns.find((G) => G.side === s);
    const base = s > 0 ? -Math.PI / 2 : Math.PI / 2;
    const yawRel = wrap(gun.gun.rotation.y - base), pitch = gun.gun.rotation.x;
    gun.gun.updateMatrixWorld(true);
    const grip = (k) => gun.gun.localToWorld(V(k * 0.1, -0.02, 0.24));
    // both fists on the spade grips, thumbs on the butterfly trigger
    let hands = { R: { pos: grip(1), quat: handQ(gun.gun, FWD, V(-1, 0, 0), 'R') }, L: { pos: grip(-1), quat: handQ(gun.gun, FWD, V(1, 0, 0), 'L') } };
    let look = gun.muzzle.getWorldPosition(new THREE.Vector3()).add(_v.set(0, 0, -30).applyQuaternion(gun.gun.getWorldQuaternion(_q)));
    let twist = yawRel * 0.75, lean = 0.1 - pitch * 0.5;
    const firing = (gun.spin || 0) > 0.4;
    const chief = c === this.m.chief, P = h.ctx.player.camera.position;
    if (chief && h.state === 'landed') {
      // leans out of the window and beckons Wraith in: "on me, let's go"
      const root = c.root, beck = Math.sin(time * 5.5);
      const hand = root.localToWorld(V(0.18, 1.32, -0.5 + beck * 0.1)); // root space: floor at y 0, facing out (-z)
      hands.R = { pos: hand, quat: handQ(root, V(0, 1, -0.5 + 0.4 * beck), V(0, 0.3, 1), 'R'), curl: 0.15 + 0.6 * (beck * 0.5 + 0.5) }; // palm in, fingers curling him in
      look = P.clone(); lean = 0.28; twist = 0.25;
    } else if (chief && h.state === 'boarding') {
      // watches Wraith climb in, then a thumbs-up
      look = P.clone(); twist = -0.6 * s; lean = 0.05; // Wraith comes in behind his right shoulder
      if (h.t > 2.0) { // fist up, thumb up: "you're good"
        const k = ease(Math.min(1, (h.t - 2.0) / 0.35));
        hands.R = { pos: hands.R.pos.clone().lerp(c.root.localToWorld(V(0.3, 1.3, -0.15)), k), quat: hands.R.quat.clone().slerp(handQ(c.root, V(1, 0, 0), V(0, 0, 1), 'R'), k), curl: 1, thumbUp: k > 0.5 };
      }
    }
    c.poseCrew(dt, { hipsY: 0.515, hipsZ: 0.05, lean, twist, hands, look, lookRate: firing ? 9 : 4, shake: firing ? 1 : 0 });
  }
}
