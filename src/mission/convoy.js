// The reinforcement convoy: a Hilux technical parked in the mill yard beside the fuel tanker. If the tanker
// survives, the hold phase sends it up the logging road to the outpost with a squad kneeling in the bed.
// It is driven by the raycast suspension rig in src/world/vehicles.js (all four wheels on the ground, the
// body pitching and rolling with the road), brakes to a stop with a nose dive, drops its tailgate and the
// riders vault out over the bed sides one after another. You can shoot them off the truck on the way in.
import * as THREE from 'three';
import { buildHilux, PathDriver } from '../world/vehicles.js';
import { SITES } from '../world/layout.js';

const v3 = () => new THREE.Vector3();
const _w = v3(), _q = new THREE.Quaternion();

export class Convoy {
  /** path: the way it drives, [{x, z}…]; objective: where its squad is sent. Defaults: Mission 01's logging road and outpost */
  constructor(ctx, { path = null, objective = null, color = 0xd4d1c8, vmax = 11.5 } = {}) {
    this.ctx = ctx; this.objective = objective; this.vmax = vmax;
    // the carved road's own centreline from the yard to the bend below the outpost, stopping short of its
    // barrier wall: the squad covers the last 30 m on foot
    this.path = path ?? ctx.terrain.roadPts.filter(([x, z]) => z < 40 && x < -44).map(([x, z]) => ({ x, z }));
    this.truck = buildHilux(ctx.terrain, { color, spot: true });
    this.truck.onClank = k => ctx.audio.play3D('impMetal', this.truck.root.position, { volume: Math.min(1, 0.3 + k * 0.3), rate: 0.6, maxDist: 80 });
    ctx.scene.add(this.truck.root);
    // the collider moves with the truck (bullets ring off it, riders take cover behind it)
    this.box = ctx.physics.addBox(0, -50, 0, 2.55, 0.75, 0.95, 0, 'metal', { walkable: true });
    this.reset();
  }

  /** parked at the head of the logging road, engine off, lights out */
  reset() {
    this.sound?.stop(); this.sound = null;
    this.driver = new PathDriver(this.truck.rig, this.path, { vmax: this.vmax, aLat: 2.8, accel: 2.2, brake: 3.4 });
    this.driver.onShift = () => { this.shiftPuff = 6; };
    const p = this.driver.at(0);
    this.truck.rig.place(p.x, p.z, Math.atan2(-p.tz, p.tx));
    this.truck.setLights(false);
    this.truck.tailgate = this.truck.tailgateV = this.truck.tailgateTarget = 0; this.truck.gate.rotation.z = 0;
    this.truck.scorch(0);
    this.state = 'parked'; this.riders = []; this.t = 0; this.exhaustAcc = 0; this.sprayAcc = 0; this.shiftPuff = 0;
    this.truck.update(0);
    this._syncCollider();
  }

  /** the convoy rolls: riders climb into the bed, lights on, engine up */
  start() {
    const ctx = this.ctx, T = this.truck;
    if (this.state !== 'parked') return;
    this.state = 'driving'; this.t = 0;
    T.setLights(true);
    this.sound = ctx.audio.loop('truckLoop', { pos: T.root.position, volume: 0, ref: 9, size: 5, reverb: 0.15 });
    T.root.updateMatrixWorld(true);
    const objective = this.objective?.clone() ?? new THREE.Vector3(SITES.terminal.x, SITES.terminal.y ?? T.rig.y, SITES.terminal.z);
    const members = T.seats.map((s, i) => { const w = this._seatWorld(i, _w); return { x: w.x, z: w.z, y: w.y, state: 'combat', heavy: i < 2, objective: objective.clone() }; });
    const sq = ctx.ai.squad(members, { tag: 'convoy', exempt: true });
    this.riders = sq.members.map((e, i) => {
      e.ride = { seat: i, gnd: e.model.groundAt, hop: null };
      e.model.groundAt = () => e.pos.y; // feet on the bed floor
      return e;
    });
  }

  /** the tanker went up next to it: blistered paint and blown glass */
  scorchFrom(pos) {
    const d = this.truck.root.position.distanceTo(pos);
    if (d < 32) this.truck.scorch(Math.min(0.8, (32 - d) / 20));
  }

  _seatWorld(i, out) {
    const s = this.truck.seats[i];
    return out.copy(s.p).applyMatrix4(this.truck.body.matrixWorld);
  }
  _syncCollider() {
    const T = this.truck, r = T.root.position, yaw = T.rig.yaw;
    const c = Math.cos(yaw), s = Math.sin(yaw), lx = -0.2;
    this.ctx.physics.moveBox(this.box, r.x + lx * c, T.rig.y + 1.0, r.z - lx * s, yaw);
  }

  update(dt) {
    const ctx = this.ctx, T = this.truck, D = this.driver;
    if (this.state === 'parked') return;
    this.t += dt;
    D.update(dt);
    T.brake = D.braking;
    T.update(dt);
    T.root.updateMatrixWorld(true);
    this._syncCollider();
    // engine: pitch follows rpm, load follows throttle; a breath of exhaust between shifts
    if (this.sound) {
      const load = D.done ? 0.35 : 0.55 + D.throttle * 0.45;
      this.sound.set(1.25 * load, 0.15);
      this.sound.src.playbackRate.setTargetAtTime(0.62 + (D.rpm - 750) / 2600, ctx.audio.ctx.currentTime, 0.08);
      this.sound.setPos(T.root.position);
    }
    this._exhaust(dt, D);
    this._spray(dt, D);
    // riders follow their seats (alive or dead), then vault out once the truck has stopped
    if (D.done && this.state === 'driving') { this.state = 'arrived'; this.t = 0; T.tailgateTarget = 1; ctx.audio.play3D('impMetal', T.root.position, { volume: 0.7, rate: 0.5, maxDist: 90 }); }
    this.riders.forEach((e, i) => {
      if (!e.ride) return;
      const R = e.ride;
      const seat = this._seatWorld(R.seat, _w);
      const s = T.seats[R.seat];
      if (this.state === 'arrived' && !R.hop && !e.dead && this.t > 0.5 + i * 0.5) {
        // over the side they face, landing a stride clear of the truck
        const out = new THREE.Vector3(s.p.x - 0.15, 0, s.p.z + Math.sign(s.p.z) * 1.35).applyMatrix4(T.body.matrixWorld);
        out.y = ctx.terrain.heightAt(out.x, out.z);
        R.hop = { t: 0, a: seat.clone(), b: out };
      }
      if (R.hop) {
        const h = R.hop; h.t += dt / 0.62;
        const k = Math.min(1, h.t);
        e.pos.lerpVectors(h.a, h.b, k); e.pos.y += Math.sin(Math.PI * k) * 0.55;
        if (k >= 1) {
          e.ride = null; e.model.groundAt = R.gnd;
          e.pos.y = h.b.y; e.moveTarget = null;
          e._learn(ctx.player.pos, false);
          ctx.audio.play3D('bodyfall', e.pos, { volume: 0.25, rate: 1.4, maxDist: 40 });
        }
      } else e.pos.copy(seat);
      e.yaw = T.rig.yaw + s.yaw;
      e._updateTransform();
    });
    if (this.state === 'arrived' && this.t > 30) { this.sound?.set(0.35, 1.5); }
  }

  _exhaust(dt, D) {
    const fx = this.ctx.fx, T = this.truck;
    const rate = D.done ? 3 : 5 + D.throttle * 14;
    this.exhaustAcc += dt * rate;
    const tip = v3().copy(T.exhaust).applyMatrix4(T.body.matrixWorld);
    const back = v3().set(-1, 0, 0).applyQuaternion(T.root.getWorldQuaternion(_q));
    const burst = this.shiftPuff; this.shiftPuff = 0;
    const n = Math.floor(this.exhaustAcc) + burst; this.exhaustAcc -= Math.floor(this.exhaustAcc);
    for (let i = 0; i < n; i++) {
      const dark = D.throttle > 0 || burst > 0 ? 0.08 : 0.16;
      fx.alpha.spawn({
        pos: tip, vel: back.clone().multiplyScalar(1.2 + Math.random()).add(new THREE.Vector3((Math.random() - 0.5) * 0.4, 0.3 + Math.random() * 0.3, (Math.random() - 0.5) * 0.4)),
        life: 1.4 + Math.random(), size: 0.12, size1: 0.9 + Math.random() * 0.5, color: new THREE.Color(dark, dark, dark * 1.05), alpha: burst > 0 ? 0.5 : 0.28, drag: 1.6, buoy: 0.35, wind: 0.6,
      });
    }
  }

  _spray(dt, D) {
    const ctx = this.ctx, T = this.truck, v = T.rig.v;
    if (v < 2.5) return;
    const wet = ctx.weather?.wetness ?? 0;
    this.sprayAcc += dt * v * (wet > 0.3 ? 7 : 2.5);
    const back = v3().set(-1, 0, 0).applyQuaternion(T.root.getWorldQuaternion(_q));
    while (this.sprayAcc >= 1) {
      this.sprayAcc -= 1;
      const w = T.wheels[Math.floor(Math.random() * T.wheels.length)];
      const p = v3().set(w.x - w.r * 0.9, 0.12, w.z).applyMatrix4(T.root.matrixWorld);
      p.y = w.g + 0.12;
      if (wet > 0.3) {
        ctx.fx.alpha.spawn({ pos: p, vel: back.clone().multiplyScalar(v * (0.25 + Math.random() * 0.3)).add(new THREE.Vector3((Math.random() - 0.5) * 1.2, 1.2 + Math.random() * 2.2, (Math.random() - 0.5) * 1.2)), life: 0.7, size: 0.05, size1: 0.12, color: new THREE.Color(0.16, 0.12, 0.08), alpha: 0.85, grav: 9.8, type: 3, soft: 0 });
      } else {
        ctx.fx.alpha.spawn({ pos: p, vel: back.clone().multiplyScalar(v * 0.15).add(new THREE.Vector3(0, 0.4, 0)), life: 2.2, size: 0.3, size1: 2.2, color: new THREE.Color(0.32, 0.28, 0.22), alpha: 0.16, drag: 1.2, wind: 0.8 });
      }
    }
  }
}
