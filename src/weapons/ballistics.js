// Hybrid ballistics: instant hitscan to 40m, then physical projectiles with gravity drop and wind drift.
// Tracers every Nth round, near-miss supersonic snaps + suppression, surface-aware impacts.
import * as THREE from 'three';
import { HITSCAN_RANGE, GRAVITY, computeDamage, difficultyOf } from '../rules/rules.js';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3(), _c = new THREE.Vector3();

const IMPACT_SOUND = { dirt: 'impDirt', mud: 'impMud', forest: 'impDirt', grass: 'impDirt', gravel: 'impRock', rock: 'impRock', concrete: 'impRock', wood: 'impWood', metal: 'impMetal', sandbag: 'impDirt', water: 'impWater', foliage: 'impFoliage', flesh: 'impFlesh' };

// closest distance from point p to segment ab; returns {d, t}
export function segPointDist(a, b, p) {
  _d.subVectors(b, a);
  const L2 = _d.lengthSq() || 1e-9;
  const t = Math.max(0, Math.min(1, _c.subVectors(p, a).dot(_d) / L2));
  const x = a.x + _d.x * t - p.x, y = a.y + _d.y * t - p.y, z = a.z + _d.z * t - p.z;
  return { d: Math.sqrt(x * x + y * y + z * z), t };
}

export class Ballistics {
  constructor(ctx) {
    this.ctx = ctx;
    this.projectiles = [];
  }

  // Returns true if something was hit within the hitscan window.
  fire({ origin, dir, def, shooter, tracer = false, muzzle = null, pellet = false }) {
    const ctx = this.ctx;
    const range = HITSCAN_RANGE;
    const hit = this._trace(origin, dir, range, shooter);
    const start = muzzle || origin;
    if (hit) {
      if (tracer) ctx.fx.tracers.addSegment(start, hit.point, 0.05, 0.022, 1);
      this._resolve(hit, def, shooter, hit.t, dir);
      this._nearMiss(origin, hit.point, shooter);
      return hit;
    }
    // beyond hitscan: physical projectile
    const p0 = origin.clone().addScaledVector(dir, range);
    this._nearMiss(origin, p0, shooter);
    const proj = {
      pos: p0, prev: p0.clone(), vel: dir.clone().multiplyScalar(def.velocity || 800),
      def, shooter, dist: range, life: 0, tracer: tracer ? ctx.fx.tracers.addSegment(start, p0, 1, 0.03, 1.2) : null,
    };
    if (proj.tracer) proj.tracer.attached = true;
    this.projectiles.push(proj);
    return null;
  }

  _trace(o, d, maxT, shooter, travelled = 0) {
    const ctx = this.ctx;
    const w = ctx.physics.raycast(o, d, maxT, { ignore: c => c.noBlock && !c.onHit });
    const limit = w ? w.t : maxT;
    const e = ctx.ai ? ctx.ai.raycast(o, d, limit, shooter, shooter === 'player' ? ctx.settings.aimAssist : 0, travelled) : null;
    let best = w;
    if (e && (!best || e.t < best.t)) best = { ...e, surface: 'flesh' };
    if (shooter !== 'player' && ctx.player.alive) {
      const ph = this._rayPlayer(o, d, best ? best.t : maxT);
      if (ph) best = ph;
    }
    return best;
  }

  _rayPlayer(o, d, maxT) {
    const P = this.ctx.player;
    const head = _a.copy(P.camera.position);
    const feet = P.pos;
    const crouch = P.eyeSmooth < 1.3;
    // head sphere
    const hc = head.clone().add(new THREE.Vector3(0, 0.04, 0));
    let t = raySphere(o, d, hc, 0.16);
    if (t >= 0 && t < maxT) return { t, point: o.clone().addScaledVector(d, t), normal: d.clone().negate(), player: true, zone: 'head' };
    const a = new THREE.Vector3(feet.x, feet.y + 0.35, feet.z), b = new THREE.Vector3(feet.x, feet.y + (crouch ? 0.95 : 1.4), feet.z);
    t = rayCapsule(o, d, a, b, 0.28);
    if (t >= 0 && t < maxT) return { t, point: o.clone().addScaledVector(d, t), normal: d.clone().negate(), player: true, zone: t > 0 && o.clone().addScaledVector(d, t).y < feet.y + 0.8 ? 'limb' : 'torso' };
    return null;
  }

  _resolve(hit, def, shooter, dist, dir) {
    const ctx = this.ctx;
    if (hit.enemy) {
      const dmg = computeDamage(def, hit.zone, dist, hit.enemy.armor || 0);
      hit.enemy.damage(dmg, hit.zone, shooter, dir, hit.point);
      ctx.fx.impact(hit.point, hit.normal, 'flesh');
      ctx.audio.play3D('impFlesh', hit.point, { volume: 0.7, maxDist: 60 });
      return;
    }
    if (hit.player) {
      const dmg = computeDamage(def, hit.zone, dist, 0);
      ctx.player.takeDamage(dmg * difficultyOf(ctx.settings).dmg, shooter && shooter.pos ? shooter.pos : null, hit.zone);
      return;
    }
    if (hit.collider && hit.collider.onHit) hit.collider.onHit(hit);
    ctx.fx.impact(hit.point, hit.normal, hit.surface);
    ctx.audio.play3D(IMPACT_SOUND[hit.surface] || 'impDirt', hit.point, { volume: shooter === 'player' ? 0.55 : 0.35, maxDist: 70, ref: 2 });
    if ((hit.surface === 'rock' || hit.surface === 'metal') && Math.random() < 0.3) ctx.audio.play3D('ricochet', hit.point, { volume: 0.35, maxDist: 60 });
    if (shooter !== 'player' && hit.point.distanceTo(ctx.player.camera.position) < 3) ctx.player.suppress(0.18);
  }

  _nearMiss(a, b, shooter) {
    const ctx = this.ctx;
    if (shooter === 'player') {
      ctx.ai?.bulletPassed(a, b);
      return;
    }
    if (!ctx.player.alive) return;
    const r = segPointDist(a, b, ctx.player.camera.position);
    if (r.d < 2.4 && r.t > 0.02 && r.t < 0.999) {
      const p = new THREE.Vector3().lerpVectors(a, b, r.t);
      ctx.audio.play3D('snap', p, { volume: 0.9 * (1 - r.d / 2.4) + 0.2, noDelay: true, ref: 1.5, reverb: 0.1 });
      ctx.player.suppress(0.32 * (1 - r.d / 2.4) + 0.08);
    }
  }

  update(dt) {
    const ctx = this.ctx;
    const wind = ctx.weather.windVelocity(_b);
    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      p.life += dt;
      p.prev.copy(p.pos);
      // integrate (sub-stepped for accuracy)
      const steps = 2, h = dt / steps;
      for (let s = 0; s < steps; s++) {
        p.vel.y -= GRAVITY * h;
        p.vel.x += wind.x * 1.15 * h; p.vel.z += wind.z * 1.15 * h;
        p.pos.addScaledVector(p.vel, h);
      }
      const seg = _a.subVectors(p.pos, p.prev);
      const L = seg.length();
      const d = seg.clone().divideScalar(L || 1);
      const hit = this._trace(p.prev, d, L, p.shooter, p.dist);
      if (p.tracer) { p.tracer.b.copy(hit ? hit.point : p.pos); p.tracer.a.copy(p.pos).addScaledVector(d, -Math.min(14, L * 1.6)); }
      this._nearMiss(p.prev, hit ? hit.point : p.pos, p.shooter);
      p.dist += hit ? hit.t : L;
      if (hit) {
        this._resolve(hit, p.def, p.shooter, p.dist, d);
        this._kill(i--); continue;
      }
      if (p.life > 3 || p.pos.y < -50) { this._kill(i--); continue; }
    }
  }

  _kill(i) {
    const p = this.projectiles[i];
    if (p.tracer) { p.tracer.attached = false; p.tracer.life = 0; p.tracer.max = 0.05; }
    this.projectiles.splice(i, 1);
  }
}

export function raySphere(o, d, c, r) {
  const ox = o.x - c.x, oy = o.y - c.y, oz = o.z - c.z;
  const b = ox * d.x + oy * d.y + oz * d.z;
  const cc = ox * ox + oy * oy + oz * oz - r * r;
  const disc = b * b - cc;
  if (disc < 0) return -1;
  const t = -b - Math.sqrt(disc);
  return t >= 0 ? t : (cc < 0 ? 0 : -1);
}

// ray vs capsule (segment a-b radius r): approximate via closest approach + sphere test
export function rayCapsule(o, d, a, b, r) {
  const ba = new THREE.Vector3().subVectors(b, a), oa = new THREE.Vector3().subVectors(o, a);
  const baba = ba.dot(ba), bard = ba.dot(d), baoa = ba.dot(oa), rdoa = d.dot(oa), oaoa = oa.dot(oa);
  let A = baba - bard * bard, B = baba * rdoa - baoa * bard, C = baba * oaoa - baoa * baoa - r * r * baba;
  let h = B * B - A * C;
  if (h >= 0) {
    const t = (-B - Math.sqrt(h)) / A;
    const y = baoa + t * bard;
    if (y > 0 && y < baba && t >= 0) return t;
    const oc = y <= 0 ? oa : new THREE.Vector3().subVectors(o, b);
    B = d.dot(oc); C = oc.dot(oc) - r * r;
    h = B * B - C;
    if (h > 0) { const t2 = -B - Math.sqrt(h); if (t2 >= 0) return t2; }
  }
  return -1;
}

// ray vs ellipsoid (centre c, radii r) in a bone's space; `inv` is the bone's inverse world matrix, `pad` grows every radius
export function rayEllipsoid(o, d, inv, c, r, pad = 0) {
  const p = _a.copy(o).applyMatrix4(inv).sub(c), e = inv.elements;
  const x = r.x + pad, y = r.y + pad, z = r.z + pad;
  const dx = (e[0] * d.x + e[4] * d.y + e[8] * d.z) / x, dy = (e[1] * d.x + e[5] * d.y + e[9] * d.z) / y, dz = (e[2] * d.x + e[6] * d.y + e[10] * d.z) / z;
  p.set(p.x / x, p.y / y, p.z / z);
  const A = dx * dx + dy * dy + dz * dz, B = p.x * dx + p.y * dy + p.z * dz, C = p.lengthSq() - 1, disc = B * B - A * C;
  if (disc < 0) return -1;
  const t = (-B - Math.sqrt(disc)) / A;
  return t >= 0 ? t : (C < 0 ? 0 : -1);
}

const rayBox = (o, d, h, pad) => (h.type === 'e' ? rayEllipsoid(o, d, h.inv, h.c, h.r, pad) : h.type === 's' ? raySphere(o, d, h.c, h.r + pad) : rayCapsule(o, d, h.a, h.b, h.r + pad));
const HEAD_TIE = 0.17, HEAD_SKIN = 0.005, PAD_STEP = 0.015; // metres

/**
 * Which part of a soldier a bullet hits: { t, zone } or null. The true shapes decide first, so forgiveness can never turn
 * a hit on the face into a hit on the chest. A hand or forearm held in front of the face doesn't save it, and a torso only wins
 * over the head when the bullet meets it clearly earlier. If nothing is hit, the boxes grow a little at a time, up to
 * `assist` × their own pad + `extra`, and the first one touched (the one the shot passed closest to) takes it.
 */
export function hitZone(o, d, boxes, assist = 0, extra = 0) {
  const limit = h => h.pad * assist + (h.zone === 'head' ? extra * 0.5 : extra);
  let most = 0; if (assist > 0) for (const h of boxes) most = Math.max(most, limit(h));
  for (let g = 0; ; g = Math.min(g + PAD_STEP, most)) {
    let head = Infinity, torso = Infinity, limb = Infinity;
    for (const h of boxes) {
      const t = rayBox(o, d, h, (g && Math.min(g, limit(h))) + (h.zone === 'head' ? HEAD_SKIN : 0));
      if (t < 0) continue;
      if (h.zone === 'head') head = Math.min(head, t); else if (h.zone === 'torso') torso = Math.min(torso, t); else limb = Math.min(limb, t);
    }
    if (head < torso + HEAD_TIE) return { t: head, zone: 'head' };
    if (torso < Infinity || limb < Infinity) return torso <= limb ? { t: torso, zone: 'torso' } : { t: limb, zone: 'limb' };
    if (g >= most) return null;
  }
}
