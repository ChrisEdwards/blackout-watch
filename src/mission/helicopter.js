// Shadow 2-1, the MH-60M extraction helicopter. Flies a real approach (attitude comes from its own
// acceleration: nose down to speed up, flare to stop, bank into turns), pedal-turns to present its open
// door to Wraith, settles onto its gear in a storm of rotor wash, and waits. Boarding hands the camera to a
// scripted climb into the cabin and a seat on the troop bench; liftoff is ridden from inside, free-look,
// with the crew chief working the minigun on the tree line, out over the valley until the fade to the debrief.
import * as THREE from 'three';
import { makeLightCone } from '../world/kit.js';
import { U } from '../render/shared.js';
import { buildHeliModel } from './heliModel.js';

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const ease = t => t * t * (3 - 2 * t);
const wrap = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
// M134 minigun: 7.62 mm at ~3,000 rounds a minute (the game resolves every third round; the rest are flash and noise)
const M134 = { id: 'M134', damage: 34, head: 2.5, limb: 0.8, falloff: [80, 400, 0.8], rpm: 3000, velocity: 850 };

export class Helicopter {
  constructor(ctx) {
    this.ctx = ctx;
    const m = this.model = buildHeliModel(ctx);
    const g = this.group = m.group;
    g.rotation.order = 'YXZ';
    g.visible = false;
    ctx.scene.add(g);
    // lights live outside the (initially hidden) group, so showing the helicopter never changes the
    // scene's light count, which would recompile every material mid-fight
    this.spot = new THREE.SpotLight(0xf0f4ff, 0, 80, 0.32, 0.5, 1.4);
    this.spotTarget = new THREE.Object3D();
    this.spot.target = this.spotTarget;
    ctx.scene.add(this.spot, this.spotTarget);
    this.cabinLight = m.cabinLight; g.remove(this.cabinLight); ctx.scene.add(this.cabinLight);
    this.search = makeLightCone(0xe8eeff, 30, 6, 0.0);
    this.search.position.set(0, 0.48, -4.2); this.search.rotation.x = 0.55;
    g.add(this.search);
    this.state = 'idle';
    this.t = 0; this.rpm = 0; this.time = 0;
    this.vel = new THREE.Vector3(); this.acc = new THREE.Vector3(); this.prev = new THREE.Vector3();
    this.yaw = 0; this.pitch = 0; this.roll = 0; this.squash = 0;
    // boarding points at each door (world, refreshed every frame for the interaction prompts)
    this.doorPos = { [-1]: new THREE.Vector3(), [1]: new THREE.Vector3() };
    this.gunT = 0; this.burst = 0;
  }

  get landed() { return this.state === 'landed'; }

  // ---------------------------------------------------------------- approach
  arrive(lz, duration = 20) {
    const ctx = this.ctx;
    this.lz = lz.clone();
    this.group.visible = true;
    this.state = 'inbound';
    this.t = 0; this.dur = Math.max(8, duration - 6);
    this.rpm = 1;
    // in from the north-east, low over the valley, descending into a flare over the pad
    const pts = [[230, 115, -300], [130, 70, -170], [55, 34, -72], [16, 15, -18], [0, 11, 0]].map(([x, y, z]) => new THREE.Vector3(lz.x + x, lz.y + y, lz.z + z));
    this.path = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    this.group.position.copy(pts[0]); this.prev.copy(pts[0]);
    const d = _v.subVectors(pts[1], pts[0]);
    this.yaw = Math.atan2(-d.x, -d.z);
    this.vel.copy(d).normalize().multiplyScalar(40);
    this.sound = ctx.audio.loop('heliLoop', { pos: this.group.position, volume: 1.6, ref: 25, rolloff: 0.9, reverb: 0.4 });
    this.spot.intensity = 3200;
    this.search.material.uniforms.uIntensity.value = 0.35;
  }

  /** The heading that turns the right-hand (starboard) door toward Wraith. */
  _presentYaw() {
    const P = this.ctx.player.pos, d = _v.set(P.x - this.lz.x, 0, P.z - this.lz.z);
    if (d.lengthSq() < 1) return this.yaw;
    d.normalize();
    return Math.atan2(-d.z, d.x); // local +x = (cos y, 0, -sin y)
  }

  // ---------------------------------------------------------------- boarding
  /** Wraith climbs in through the door on `side` (-1 port, +1 starboard). */
  board(side) {
    const ctx = this.ctx, P = ctx.player, g = this.group;
    if (this.state !== 'landed') return;
    this.state = 'boarding'; this.t = 0; this.side = side;
    g.updateMatrixWorld(true);
    const inv = g.matrixWorld.clone().invert();
    const seat = this.model.outSeats[side > 0 ? 1 : 0];
    const eye0 = P.camera.position.clone().applyMatrix4(inv);
    const ex = side;
    // local-space camera keys: walk up to the door, step up onto the sill, duck in, sit on the bench
    this.boardPath = new THREE.CatmullRomCurve3([
      eye0,
      new THREE.Vector3(ex * 2.05, 1.62, -0.95),
      new THREE.Vector3(ex * 1.35, 2.0, -0.9),
      new THREE.Vector3(ex * 0.55, 1.95, -0.75),
      new THREE.Vector3(seat.x - ex * 0.05, 1.98, seat.z),
    ], false, 'centripetal');
    this.seatEye = new THREE.Vector3(seat.x - ex * 0.05, 1.98, seat.z);
    this.headBase = -ex * Math.PI / 2; // seated facing out of the door
    const camLocal = _q.copy(g.quaternion).invert().multiply(P.camera.quaternion);
    const look = (from, to) => { const m = new THREE.Matrix4().lookAt(from, to, new THREE.Vector3(0, 1, 0)); return new THREE.Quaternion().setFromRotationMatrix(m); };
    this.boardRot = [
      camLocal.clone(),
      look(new THREE.Vector3(ex * 2.05, 1.62, -0.95), new THREE.Vector3(ex * 0.6, 1.2, -0.6)),           // eyes on the cabin floor
      look(new THREE.Vector3(ex * 1.3, 2.0, -0.9), new THREE.Vector3(-ex * 0.3, 1.5, 1.4)),               // turning round toward the seat
      new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.1, -ex * Math.PI / 2 + ex * 0.25, 0, 'YXZ')), // sitting, glancing aft
      new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.06, -ex * Math.PI / 2, 0, 'YXZ')),            // seated, looking out the door
    ];
    P.ride = { heli: this, stage: 'board' };
    P.vel.set(0, 0, 0);
    P.yaw = -ex * Math.PI / 2; P.pitch = -0.06; // head angles relative to the airframe once seated
    ctx.audio.play('stepMetal', { volume: 0.7, delay: 0.75 });
    ctx.audio.play('stepMetal', { volume: 0.8, delay: 1.05 });
    ctx.audio.play('velcro', { volume: 0.5, delay: 2.6 });
    ctx.audio.play('stepMetal', { volume: 0.5, delay: 1.6 });
    this.ctx.hud?.cinematic?.(true, 'SHADOW 2-1 · MH-60M · WRAITH-ONE ABOARD');
  }

  /** Player.update hands the camera here while riding. */
  updateRideCamera(P, dt) {
    const g = this.group, c = P.camera;
    g.updateMatrixWorld(true);
    if (this.state === 'boarding') {
      const k = Math.min(1, this.t / 3.1);
      const s = ease(k);
      const p = this.boardPath.getPoint(s);
      // climbing the sill: a step up and a duck under the door header
      p.y += Math.sin(THREE.MathUtils.clamp((k - 0.28) / 0.25, 0, 1) * Math.PI) * 0.12 - Math.sin(THREE.MathUtils.clamp((k - 0.5) / 0.3, 0, 1) * Math.PI) * 0.18;
      const R = this.boardRot, seg = s * (R.length - 1), i = Math.min(R.length - 2, Math.floor(seg));
      _q.copy(R[i]).slerp(R[i + 1], ease(seg - i));
      c.position.copy(p).applyMatrix4(g.matrixWorld);
      c.quaternion.copy(g.quaternion).multiply(_q);
    } else {
      // seated: free look within the head's reach, the airframe's buzz in the seat
      P.yaw = THREE.MathUtils.clamp(P.yaw, this.headBase - 1.9, this.headBase + 1.9); P.pitch = THREE.MathUtils.clamp(P.pitch, -1.1, 0.9);
      const t = this.time, buzz = 0.004 + this.rpm * 0.004 + Math.min(1, this.vel.length() / 30) * 0.004;
      _v.copy(this.seatEye).add(_w.set(Math.sin(t * 31) * buzz, Math.sin(t * 43) * buzz + Math.sin(t * 2.3) * 0.01, Math.sin(t * 37) * buzz * 0.6));
      c.position.copy(_v).applyMatrix4(g.matrixWorld);
      _e.set(P.pitch + Math.sin(t * 29) * buzz * 0.6, P.yaw, Math.sin(t * 1.7) * 0.006, 'YXZ');
      c.quaternion.copy(g.quaternion).multiply(_q.setFromEuler(_e));
    }
    c.fov = THREE.MathUtils.damp(c.fov, this.ctx.settings.fov, 4, dt); c.updateProjectionMatrix();
    c.updateMatrixWorld(true);
    P.pos.set(c.position.x, c.position.y - 1.6, c.position.z);
    this.ctx.uniforms.uPlayerPos.value.copy(P.pos);
  }

  // ---------------------------------------------------------------- departure
  _liftoff() {
    const ctx = this.ctx, T = ctx.terrain, lz = this.lz;
    this.state = 'liftoff'; this.t = 0;
    ctx.player.ride.stage = 'seated';
    ctx.events.emit('heliBoarded');
    // out over the valley in a long right-hand climbing turn, the open door looking down on it
    const xz = [[0, 0], [6, -22], [28, -62], [66, -110], [110, -150], [170, -170], [240, -150], [320, -100]];
    let agl = 9;
    const pts = xz.map(([x, z], i) => {
      const wx = lz.x + x, wz = lz.z + z;
      let top = -1e9;
      for (let a = 0; a < 6; a++) top = Math.max(top, T.heightAt(wx + Math.cos(a) * 14, wz + Math.sin(a) * 14));
      top = Math.max(top, T.heightAt(wx, wz));
      const p = new THREE.Vector3(wx, i === 0 ? lz.y + 7 : Math.max(lz.y + agl, top + 48 + i * 8), wz);
      agl += 14;
      return p;
    });
    this.depPath = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    this.depLen = this.depPath.getLength();
    this.depS = 0; this.depSpeed = 0;
    const d0 = _v.subVectors(pts[1], pts[0]);
    this.depYaw = Math.atan2(-d0.x, -d0.z);
    this.gunTargets = [];
  }

  skip() { if (this.state === 'liftoff' && !this.done) this._finish(true); }

  _finish(skipped) {
    if (this.done) return;
    this.done = true;
    this.ctx.events.emit('extractionDone', { skipped });
  }

  // ---------------------------------------------------------------- per frame
  update(dt, time) {
    if (this.state === 'idle') return;
    const ctx = this.ctx, g = this.group, m = this.model;
    this.t += dt; this.time = time;
    const lz = this.lz;
    if (this.state === 'inbound') {
      const k = Math.min(1, this.t / this.dur);
      // cruise across the valley, then a steady deceleration into the flare over the pad
      const s = (k < 0.5 ? k : 0.5 + (k - 0.5) - (k - 0.5) ** 2) / 0.75;
      g.position.copy(this.path.getPoint(s));
      this._kinematics(dt, k > 0.82 ? this._presentYaw() : null, k > 0.82 ? (k - 0.82) / 0.18 : 0);
      if (k >= 1) { this.state = 'landing'; this.t = 0; this.hoverYaw = this.yaw; }
    } else if (this.state === 'landing') {
      const k = Math.min(1, this.t / 5.5);
      const h = 11 * (1 - ease(k));
      const drift = (1 - k) * 0.6;
      g.position.set(lz.x + Math.sin(time * 0.9) * drift, lz.y + h, lz.z + Math.cos(time * 0.7) * drift);
      this._kinematics(dt, this._presentYaw(), 0.9);
      if (k >= 1) {
        this.state = 'landed'; this.t = 0; this.squash = 1;
        ctx.audio.play3D('land', g.position, { volume: 1.2, maxDist: 60 });
        ctx.events.emit('heliLanded');
      }
    } else if (this.state === 'landed' || this.state === 'boarding') {
      // weight on the wheels: a settling bounce, then the gentle rock of a running aircraft
      this.squash = Math.max(0, this.squash - dt * 0.8);
      g.position.set(lz.x, lz.y + Math.sin(this.t * 7) * 0.05 * this.squash - 0.03 + Math.sin(time * 9) * 0.004, lz.z);
      this.pitch = THREE.MathUtils.damp(this.pitch, 0.015, 3, dt); this.roll = THREE.MathUtils.damp(this.roll, Math.sin(time * 1.3) * 0.004, 3, dt);
      this.vel.set(0, 0, 0);
      if (this.state === 'boarding' && this.t > 3.25) this._liftoff();
    } else if (this.state === 'liftoff') {
      this._depart(dt);
    }
    g.rotation.set(this.pitch, this.yaw, this.roll, 'YXZ');
    g.updateMatrixWorld(true);
    this._animate(dt, time);
    this._lights(time);
    this._downwash(dt);
    this._doors();
    this._audio();
    // the airframe has moved this frame: re-seat the rider's camera so it never lags a frame behind
    const P = ctx.player;
    if (P?.ride?.heli === this) this.updateRideCamera(P, dt);
  }

  _depart(dt) {
    const g = this.group, lz = this.lz, t = this.t;
    if (t < 3.2) {
      // collective up: light on the wheels, a wobble, a slow climb into a low hover while the nose comes round
      const k = THREE.MathUtils.clamp((t - 0.6) / 2.6, 0, 1);
      g.position.set(lz.x, lz.y - 0.03 + ease(k) * 7, lz.z);
      g.position.x += Math.sin(t * 2.1) * 0.15 * k; g.position.z += Math.cos(t * 1.7) * 0.15 * k;
      this.yaw += wrap(this.depYaw - this.yaw) * (1 - Math.exp(-dt * 0.9 * k));
      this._kinematics(dt, null, 0, true);
      this.pitch = THREE.MathUtils.damp(this.pitch, 0.02 - k * 0.04, 3, dt);
    } else {
      this.depSpeed = Math.min(34, this.depSpeed + dt * (this.depSpeed < 8 ? 4.5 : 3.2));
      this.depS = Math.min(this.depLen, this.depS + this.depSpeed * dt);
      g.position.copy(this.depPath.getPointAt(this.depS / this.depLen));
      this._kinematics(dt, undefined, 0);
      if (this.depS / this.depLen > 0.84 || t > 28) this._finish(false);
    }
    if (t > 1.5 && t < 11) this._doorGun(dt);
  }

  /**
   * Attitude from motion: heading follows the velocity (or `yawTarget` with weight w), the nose dips to
   * accelerate and rises to brake, and the aircraft banks with its sideways acceleration.
   */
  _kinematics(dt, yawTarget = undefined, w = 0, holdYaw = false) {
    const g = this.group;
    if (dt <= 0) return;
    const v = _v.subVectors(g.position, this.prev).divideScalar(dt);
    const vPrev = this.vel.clone();
    this.vel.lerp(v, 1 - Math.exp(-dt * 6));
    this.acc.lerp(_w.subVectors(this.vel, vPrev).divideScalar(dt), 1 - Math.exp(-dt * 2.5));
    this.prev.copy(g.position);
    const sp = Math.hypot(this.vel.x, this.vel.z);
    if (!holdYaw) {
      let target = this.yaw;
      if (sp > 4) target = Math.atan2(-this.vel.x, -this.vel.z);
      if (yawTarget != null) target = this.yaw + wrap(target - this.yaw) * (1 - w) + wrap(yawTarget - this.yaw) * w;
      this.yaw += wrap(target - this.yaw) * (1 - Math.exp(-dt * 1.6));
    }
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw), rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    const aF = this.acc.x * fx + this.acc.z * fz, aR = this.acc.x * rx + this.acc.z * rz;
    const pitchT = THREE.MathUtils.clamp(-Math.atan(aF / 9.8) * 0.75 - sp * 0.0045, -0.3, 0.27);
    const rollT = THREE.MathUtils.clamp(-Math.atan(aR / 9.8), -0.45, 0.45);
    this.pitch = THREE.MathUtils.damp(this.pitch, pitchT, 2.2, dt);
    this.roll = THREE.MathUtils.damp(this.roll, rollT, 2.2, dt);
  }

  // ---------------------------------------------------------------- door gun
  _doorGun(dt) {
    const ctx = this.ctx, side = this.side ?? 1, gun = this.model.guns.find(G => G.side === side);
    if (!gun) return;
    this.gunT -= dt;
    const mw = gun.muzzle.getWorldPosition(new THREE.Vector3());
    if (!this.target || this.target.dead || this.retarget <= 0) {
      this.retarget = 1.2;
      this.target = null;
      let best = 1e9;
      for (const e of ctx.ai.alive) {
        const d = e.pos.distanceTo(mw);
        if (d > 170 || d > best) continue;
        const loc = gun.mount.worldToLocal(e.chest.clone());
        if (loc.x * side < 0.5) continue; // the gun covers its own side only
        if (ctx.physics.segmentBlocked(mw.clone(), e.chest.clone())) continue;
        best = d; this.target = e;
      }
    }
    this.retarget -= dt;
    // aim: at a hostile, or hosing the tree line on our side when there is nobody to see
    const aim = this.target ? this.target.chest.clone() : this.group.localToWorld(new THREE.Vector3(side * 60, -25 + Math.sin(this.time * 0.7) * 8, Math.sin(this.time * 0.4) * 30));
    const loc = gun.mount.worldToLocal(aim.clone());
    const yaw = Math.atan2(-loc.x, -loc.z), pitch = Math.atan2(loc.y, Math.hypot(loc.x, loc.z));
    const base = side > 0 ? -Math.PI / 2 : Math.PI / 2;
    gun.gun.rotation.set(THREE.MathUtils.clamp(pitch, -0.9, 0.4), base + THREE.MathUtils.clamp(wrap(yaw - base), -1.1, 1.1), 0, 'YXZ');
    // short buzzing bursts: barrels spin up, fire for a second or so, spin down
    if (this.burst <= 0 && this.gunT <= 0) { this.burst = 20 + Math.floor(Math.random() * 25); this.gunT = 0; }
    gun.spin = THREE.MathUtils.damp(gun.spin || 0, this.burst > 0 ? 1 : 0, this.burst > 0 ? 12 : 2.5, dt);
    gun.barrels.rotation.z += dt * 300 * gun.spin;
    if (this.burst > 0 && this.gunT <= 0) {
      this.burst--; this.gunT = this.burst > 0 ? 3 * 60 / M134.rpm : 0.7 + Math.random() * 0.8;
      gun.gun.updateMatrixWorld(true);
      const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(gun.gun.getWorldQuaternion(_q));
      dir.x += (Math.random() - 0.5) * 0.03; dir.y += (Math.random() - 0.5) * 0.03; dir.z += (Math.random() - 0.5) * 0.03; dir.normalize();
      this.shots = (this.shots || 0) + 1;
      ctx.ballistics.fire({ origin: mw.clone(), dir, def: M134, shooter: 'heli', tracer: this.shots % 2 === 0, muzzle: mw.clone() });
      ctx.fx.muzzle(mw, dir, 1.1, false, this.shots % 3 === 0);
      ctx.fx.casings?.spawn(mw.clone().addScaledVector(dir, -0.6), new THREE.Vector3(side * 1.5, -1, 0).applyQuaternion(this.group.quaternion), false);
      // the minigun's tearing buzz: overlapping, sped-up machine-gun takes
      ctx.audio.play3D(ctx.audio.has('lmg') ? 'lmg' : 'enemyRifle', mw, { volume: 0.8, rate: 1.55, maxDist: 900, reverb: 0.5, noDelay: true, vary: 0.05 });
      gun.gun.position.z = 0.03; // recoil
    }
    gun.gun.position.z = THREE.MathUtils.damp(gun.gun.position.z, 0, 30, dt);
  }

  // ---------------------------------------------------------------- dressing
  _animate(dt, time) {
    const m = this.model;
    m.rotor.rotation.y += dt * 27 * this.rpm;
    m.tailRotor.rotation.x += dt * 120 * this.rpm;
    const blur = THREE.MathUtils.smoothstep(this.rpm, 0.35, 0.85);
    m.disc.material.opacity = blur * 0.85; m.tailDisc.material.opacity = blur * 0.7;
    m.disc.rotation.z = -m.rotor.rotation.y * 0.02 + time * 0.6; // slow wagon-wheel drift, as on film
    for (const b of m.blades) { b.visible = blur < 0.98; b.rotation.z = THREE.MathUtils.lerp(-0.045, 0.035, this.rpm); }
    for (const b of m.tailBlades) b.visible = blur < 0.98;
    // crew chief: waves Wraith in, watches them climb aboard, then gets on the gun
    const ch = m.chief, R = ch.arms[1], Lft = ch.arms[0];
    if (this.state === 'landed') {
      R.sh.rotation.set(2.5 + Math.sin(time * 6) * 0.35, 0, 0); R.el.rotation.set(0.6 + Math.sin(time * 6 + 1) * 0.5, 0, 0);
      Lft.sh.rotation.set(0.4, 0, 0);
      const P = this.ctx.player.camera.position, loc = ch.root.worldToLocal(P.clone());
      ch.head.rotation.y = THREE.MathUtils.damp(ch.head.rotation.y, THREE.MathUtils.clamp(Math.atan2(-loc.x, -loc.z), -1.2, 1.2), 4, dt);
    } else if (this.state === 'boarding') {
      R.sh.rotation.x = THREE.MathUtils.damp(R.sh.rotation.x, 1.0, 4, dt); R.el.rotation.x = THREE.MathUtils.damp(R.el.rotation.x, 1.2, 4, dt);
      ch.head.rotation.y = THREE.MathUtils.damp(ch.head.rotation.y, 1.1, 3, dt);
    } else if (this.state === 'liftoff') {
      for (const A of [R, Lft]) { A.sh.rotation.x = THREE.MathUtils.damp(A.sh.rotation.x, 1.25, 5, dt); A.el.rotation.x = THREE.MathUtils.damp(A.el.rotation.x, 0.35, 5, dt); }
      ch.head.rotation.y = THREE.MathUtils.damp(ch.head.rotation.y, 0, 4, dt);
      ch.torso.rotation.x = Math.sin(time * 40) * 0.01 * (this.burst > 0 ? 1 : 0);
    }
    // pilots look around, as pilots do
    m.pilots.forEach((p, i) => { p.head.rotation.y = Math.sin(time * 0.37 + i * 2) * 0.5; p.head.rotation.x = Math.sin(time * 0.23 + i) * 0.1; });
  }

  _lights(time) {
    const m = this.model, g = this.group;
    const blink = (time % 1.2) < 0.08;
    m.beacon.visible = blink; m.belly.visible = ((time + 0.6) % 1.2) < 0.08;
    // searchlight down and ahead; cabin red light once Wraith is inside
    const on = this.state === 'inbound' || this.state === 'landing';
    this.spot.position.set(0, 0.45, -4.2).applyMatrix4(g.matrixWorld);
    this.spotTarget.position.set(0, -30, -18).applyMatrix4(g.matrixWorld);
    this.spot.intensity = THREE.MathUtils.damp(this.spot.intensity, on ? 3200 : this.state === 'landed' || this.state === 'boarding' ? 900 : 0, 2, 0.016);
    this.search.material.uniforms.uIntensity.value = on ? 0.35 : 0.1;
    this.cabinLight.position.set(0, 2.05, -0.2).applyMatrix4(g.matrixWorld);
    this.cabinLight.intensity = this.state === 'idle' ? 0 : 2.2;
  }

  _downwash(dt) {
    const ctx = this.ctx, g = this.group;
    const ground = ctx.terrain.heightAt(g.position.x, g.position.z);
    const h = g.position.y - ground;
    const k = Math.max(0, 1 - h / 28) * this.rpm;
    U.uPush.value.set(g.position.x, ground, g.position.z, k * 1.6);
    if (k <= 0.05) return;
    // spray or grit blasted out in a ring under the disc
    const wet = ctx.weather.rainAmount > 0.2 || ctx.weather.state === 'rain';
    this._wash = (this._wash || 0) + dt * 70 * k;
    const col = wet ? new THREE.Color(0.62, 0.66, 0.7) : new THREE.Color(0.36, 0.31, 0.24);
    while (this._wash > 1) {
      this._wash--;
      const a = Math.random() * Math.PI * 2, r = 2 + Math.random() * 6;
      const p = new THREE.Vector3(g.position.x + Math.cos(a) * r, ground + 0.3, g.position.z + Math.sin(a) * r);
      ctx.fx.alpha.spawn({ pos: p, vel: new THREE.Vector3(Math.cos(a), 0.12 + Math.random() * 0.2, Math.sin(a)).multiplyScalar(9 + Math.random() * 9), life: 1.2 + Math.random(), size: 0.5, size1: 3.2, color: col, alpha: wet ? 0.22 : 0.3, alpha1: 0, drag: 1.6, type: 0, soft: 1 });
    }
    if (h < 18 && !this.ctx.player.ride) this.ctx.player.shake(0.02 * (1 - h / 18));
  }

  _doors() {
    const g = this.group;
    for (const s of [-1, 1]) this.doorPos[s].set(s * 1.7, 1.5, -0.95).applyMatrix4(g.matrixWorld);
  }

  _audio() {
    const s = this.sound; if (!s) return;
    s.setPos(this.group.position);
    const inside = !!this.ctx.player.ride;
    // inside the cabin: closer, heavier, the top end soaked up by helmet and insulation
    s.set(inside ? 0.55 : 1.6, 0.4);
    s.filt.frequency.setTargetAtTime(inside ? 2600 : 20000, this.ctx.audio.ctx.currentTime, 0.4);
  }

  /** checkpoint restore / mission reset */
  reset() {
    this.state = 'idle'; this.group.visible = false; this.rpm = 0; this.done = false;
    this.sound?.stop(); this.sound = null;
    this.spot.intensity = 0; this.cabinLight.intensity = 0;
    U.uPush.value.set(0, -1000, 0, 0);
  }
}
