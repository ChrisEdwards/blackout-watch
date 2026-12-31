// First-person controller: ~0.13s acceleration, tactical sprint + combat slide, generous step-up,
// 100ms coyote time + jump buffering, slope sliding, camera choreography, leaning, prone (crawl, dive), finite health & healing.
import * as THREE from 'three';
import { damp, clamp, lerp, smoothstep, spring, softAbsSin } from '../core/noise.js';
import { HP_MAX, MED, difficultyOf } from '../rules/rules.js';

const STAND = 1.64, CROUCH = 1.08, SLIDE = 0.78, PRONE = 0.34;
const EYE = { stand: STAND, crouch: CROUCH, slide: SLIDE, prone: PRONE };
// Leaning bends the body at the hips: the head swings out, dips, and tilts less than the back does. Bullets leave the leaned eye
// and hits land on the leaned body, so what you show is exactly what can be shot. [out m, dip m, head tilt rad]
const LEAN = { stand: [0.46, 0.09, 0.23], crouch: [0.4, 0.07, 0.21], prone: [0.3, 0.02, 0.16] };
const LEAN_SPEED = 15, LEAN_HEAD = 0.2, LEAN_SLOW = 0.65; // spring rate (about 0.2 s), clearance kept from walls, share of walking speed
// Prone: seconds to get down, to dive down and to get up; the reach of the view; crawling is a pull at a time, each about 0.65 m
const LIE_DOWN = 0.62, DIVE_DOWN = 0.4, GET_UP = 0.6, PRONE_PITCH = [-0.75, 0.75], STROKE = 0.6, LEGS = 1.35, HIPS_FREE = 0.9;
const DIVE_SPEED = 7.6, DIVE_HOP = 2.5, WADE = 0.22; // m/s out, m/s up; deepest water you can lie in
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const STICK_YAW = 3.5, STICK_PITCH = 0.65, STICK_ADS = 0.65; // full stick: rad/s across, share of it up and down, share of it aiming
// jumping carries your speed: in the air, input only adds speed towards where you point it, up to your pace (Quake 3's
// PM_Accelerate), and never takes you faster than you were already going (so no strafe-jumping)
const GRAVITY = 17.5, AIR_ACCEL = 2.5;
// a slide is a body on a slope: gravity along it, drag, and ground friction that lets go as the hill falls away under you,
// so it lasts as long as the hill does (Apex Legends slides the same way). Friction 1/s; drag 1/m; grades are rise over run
const SLIDE_FRICTION = 1.75, SLIDE_DRAG = 0.055, SLIDE_GRADE = [0.03, 0.12], SLIDE_END = 2.6, SLIDE_STEER = 0.7;
const WIND_RECOVER = 0.3, REGEN_DELAY = 0.5, WIND_DELAY = 1.0; // stamina fraction to shake off winded; seconds before regen


const STEPS = { mud: 'stepMud', gravel: 'stepGravel', forest: 'stepForest', grass: 'stepGrass', dirt: 'stepDirt', rock: 'stepRock', concrete: 'stepConcrete', wood: 'stepWood', metal: 'stepMetal', water: 'stepWater', sandbag: 'stepDirt' };

export class Player {
  constructor(ctx, cls) {
    this.ctx = ctx;
    this.cls = cls;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.yaw = 0; this.pitch = 0;
    this.camera = new THREE.PerspectiveCamera(ctx.settings.fov, innerWidth / innerHeight, 0.08, 4500);
    this.camera.rotation.order = 'YXZ';
    this.radius = 0.34;
    this.onGround = true; this.coyote = 0; this.jumpBuffer = 0;
    this.stance = 'stand'; // stand | crouch | slide | prone
    this.eye = STAND; this.eyeSmooth = STAND; this.eyeBase = STAND; // where the eye is going; where it is; the same without prone
    this.leanS = { x: 0, v: 0 }; this.lean = 0; this.leanLatch = 0; this.leanOut = new THREE.Vector3(); // wanted (sprung) -1..1; what fits; toggle; metres
    this.proneT = 0; this.proneK = 0; this.diving = false; this.skid = 0; // 0 up .. 1 down, linear and eased; in a dive; s of sliding left after one
    this.bodyYaw = 0; this.legs = LEGS; this.pivot = 0; // which way the body lies, how far the legs reach before something stops them, turn since the last rustle
    this.crawlT = 0; this.crawlK = 0; this.proneRoll = 0; this.proneLift = 0;
    this.stepSmooth = { x: 0, v: 0 }; // what is left of a step the feet have taken and the eye hasn't
    this.camY = { x: 0, v: 0 }; this._footY = null; // ground follow spring for the eye (smooths terrain kinks)
    this.slideT = 0; this.slideGrade = 0; // seconds into the slide; how steeply the ground falls away ahead
    this.onSolid = false; // on a floor, deck or rock rather than the terrain
    this.stamina = cls.move.stamina; this.staminaMax = cls.move.stamina;
    this.sprinting = false;
    // winded: an emptied stamina bar locks sprint until it refills past WIND_RECOVER (hysteresis, as Apex / Battlefield do),
    // so a held sprint key can't flicker sprint on and off every few frames at empty stamina
    this.winded = false; this.regenWait = 0; this.sprintBlock = 0;
    this.sprintK = 0; // smoothed 0..1 sprint amount: everything visual reads this, never the boolean
    this.hp = HP_MAX;
    this.meds = cls.meds + (difficultyOf(ctx.settings).meds || 0);
    this.lastHighT = -10; // last time Wraith was healthy (see the death's-door gate in takeDamage)
    this.healing = 0; // progress seconds
    this.alive = true;
    this.bobPhase = 0; this.bobAmt = 0;
    this.roll = 0; this.dip = 0; this.dipVel = 0;
    this.fovKick = 0;
    this.trauma = 0;
    this.damageFlash = 0; this.suppression = 0;
    this.stepDist = 0;
    this.lastHurtDir = [];
    this.airTime = 0; this.fallSpeed = 0;
    this.surface = 'forest';
    this.inWater = false;
    this.noiseLevel = 0;
    this.lastShotTime = -10;
    this.stats = { damageTaken: 0, healed: 0 };
    this.ads = 0; // fed by weapon system
    this.adsZoom = 1;
    this.moveLock = 0;
    this.recoilPitch = 0; this.recoilYaw = 0;
    this.assistNear = 0;
    this.turnBoost = 0; this._track = { e: null, yaw: 0, pitch: 0 }; // controller look (lookStick)
    this._v = new THREE.Vector3(); this._n = new THREE.Vector3();
  }

  spawn(x, z, yaw = 0) {
    this.pos.set(x, this.ctx.physics.groundAt(x, z, this.ctx.terrain.heightAt(x, z) + 0.3, 0.6).y, z);
    this.vel.set(0, 0, 0);
    this.yaw = yaw; this.pitch = 0;
    this.onGround = true; this.onSolid = false;
    this._footY = null; this.stepSmooth.x = this.stepSmooth.v = 0;
    this.straighten();
  }

  /** back on your feet and upright at once (respawning, boarding) */
  straighten() {
    this.stance = 'stand'; this.eye = this.eyeBase = this.eyeSmooth = STAND;
    this.proneT = this.proneK = this.crawlK = this.skid = 0; this.diving = false;
    this.lean = this.leanLatch = this.leanS.x = this.leanS.v = 0; this.leanOut.set(0, 0, 0);
  }

  /** getting down or up: both hands are busy, so the gun is down */
  get shifting() { return this.stance === 'prone' ? this.proneT < 0.92 || this.diving : this.proneT > 0.25; }

  // ---------------- the body others see and shoot ----------------
  /** a point on the body: 'head', or 'chest' (leaned out, or flat on the ground, like the body itself) */
  aimPoint(part, out = new THREE.Vector3()) {
    if (part === 'head') return out.copy(this.camera.position);
    const k = this.proneK, x = this.pos.x + this.leanOut.x * 0.6 + Math.sin(this.bodyYaw) * 0.25 * k, z = this.pos.z + this.leanOut.z * 0.6 + Math.cos(this.bodyYaw) * 0.25 * k;
    return out.set(x, this.pos.y + lerp(this.eyeSmooth * 0.72, 0.2, k), z);
  }
  /** the player's hit shapes: { head: {c, r}, body: [{ a, b, r, zone }] }. Bends with a lean; lying down it runs back along the ground */
  hitShapes() {
    const p = this.pos, e = this.eyeSmooth, L = this.leanOut, V = (x, y, z) => new THREE.Vector3(x, y, z);
    const head = { c: this.camera.position.clone().add(V(0, 0.04, 0)), r: 0.16 };
    if (this.proneK > 0.6) {
      const bx = Math.sin(this.bodyYaw), bz = Math.cos(this.bodyYaw), T = this.ctx.terrain;
      const at = d => { const x = p.x + bx * d, z = p.z + bz * d; return V(x, (this.onSolid ? p.y : Math.max(p.y - 0.5, Math.min(p.y + 0.5, T.heightAt(x, z)))) + 0.17, z); };
      const chest = at(0.12).add(V(L.x * 0.6, 0, L.z * 0.6)), hips = at(Math.min(0.62, this.legs));
      return { head, body: [{ a: chest, b: hips, r: 0.21, zone: 'torso' }, { a: hips, b: at(this.legs), r: 0.13, zone: 'limb' }] };
    }
    const hip = p.y + e * 0.55, neck = V(p.x + L.x * 0.75, p.y + e - 0.24, p.z + L.z * 0.75);
    return { head, body: [{ a: V(p.x, hip, p.z), b: neck, r: 0.28, zone: 'torso' }, { a: V(p.x, p.y + 0.35, p.z), b: V(p.x, hip - 0.1, p.z), r: 0.26, zone: 'limb' }] };
  }

  get eyePos() { return this.camera.position; }
  get forward() { return this.camera.getWorldDirection(this._v); }
  get speed() { return Math.hypot(this.vel.x, this.vel.z); }

  look(dx, dy) {
    const s = this.ctx.settings;
    // base ~0.057 deg/count; ADS scaling blends in with the aim so it never snaps mid-transition
    // aim assist: slow the view (up to 60%) while the crosshair is over an enemy
    const sens = 0.0010 * s.sensitivity * (1 - 0.6 * s.aimAssist * this.assistNear) * lerp(1, s.adsSensitivity / this.adsZoom, this.ads);
    this._turn(-dx * sens, -dy * sens * (s.invertY ? -1 : 1));
  }

  /**
   * Controller look: the stick sets a turn rate. An ease-in curve gives fine control near the centre, and holding the
   * stick at its edge speeds the turn up while hip-firing. Aim assist adds friction (slower over an enemy) and rotation
   * (the view follows part of a target's movement, only while a stick is in use): the techniques of Weihs, "Techniques
   * for Building Aim Assist in Console Shooters", GDC 2013. Returns the turn in mouse counts, for the gun's sway.
   */
  lookStick(right, left, dt, target) {
    const s = this.ctx.settings, y0 = this.yaw, p0 = this.pitch, assist = Math.min(1, s.aimAssist * 2);
    this.turnBoost = right.m > 0.95 ? Math.min(1, this.turnBoost + dt / 0.35) : 0;
    if (right.m > 0) {
      const curve = right.m ** 0.8; // on top of the stick's own magnitude: exponent 1.8 in all
      const rate = STICK_YAW * s.padSensitivity * lerp(1, STICK_ADS * s.padAdsSensitivity / this.adsZoom, this.ads) * (1 - 0.5 * assist * this.assistNear) * curve * dt;
      this._turn(-right.x * rate * (1 + 0.5 * this.turnBoost * (1 - this.ads)), -right.y * rate * STICK_PITCH * (s.padInvertY ? -1 : 1));
    }
    const T = this._track;
    if (target && assist > 0) {
      const dx = target.chest.x - this.pos.x, dy = target.chest.y - this.pos.y - this.eyeSmooth, dz = target.chest.z - this.pos.z;
      const yaw = Math.atan2(-dx, -dz), pitch = Math.atan2(dy, Math.hypot(dx, dz));
      if (T.e === target && (right.m > 0 || left.m > 0)) {
        const k = 0.45 * assist * this.assistNear, turn = Math.atan2(Math.sin(yaw - T.yaw), Math.cos(yaw - T.yaw));
        this.yaw += clamp(turn, -0.05, 0.05) * k;
        this.pitch = this._clampPitch(this.pitch + clamp(pitch - T.pitch, -0.05, 0.05) * k);
      }
      T.yaw = yaw; T.pitch = pitch;
    }
    T.e = target;
    return { dx: (y0 - this.yaw) / 0.001, dy: (p0 - this.pitch) / 0.001 };
  }

  // on your stomach the neck only bends so far; the ground's own slope is added, so you can always look up the hill you lie on
  _clampPitch(p) {
    const k = this.proneK; if (k <= 0) return clamp(p, -1.52, 1.52);
    const s = Math.atan(this.gradeAhead || 0);
    return clamp(p, lerp(-1.52, PRONE_PITCH[0] + Math.min(0, s), k), lerp(1.52, PRONE_PITCH[1] + Math.max(0, s), k));
  }

  _turn(dyaw, dp) {
    this.yaw += dyaw;
    this.pitch = this._clampPitch(this.pitch + dp);
    // player pulling down counts as recoil compensation (no double-correction)
    if (dp < 0 && this.recoilPitch > 0) this.recoilPitch = Math.max(0, this.recoilPitch + dp);
  }

  addRecoil(vDeg, hDeg) {
    const v = THREE.MathUtils.degToRad(vDeg), h = THREE.MathUtils.degToRad(hDeg);
    this.pitch = this._clampPitch(this.pitch + v);
    this.yaw -= h;
    this.recoilPitch += v; this.recoilYaw += h;
  }

  recover(frac, dt) {
    // pull back a fraction of accumulated recoil (keeps patterns learnable)
    const k = 1 - Math.exp(-dt * 9);
    const dp = this.recoilPitch * k, dy = this.recoilYaw * k;
    this.pitch -= dp * frac; this.yaw += dy * frac;
    this.recoilPitch -= dp; this.recoilYaw -= dy;
  }

  takeDamage(amount, fromPos, zone = 'torso') {
    if (!this.alive || this.ctx.mission?.phase === 'complete') return; // safe once aboard the helicopter
    let dmg = amount;
    if (zone === 'torso') dmg *= 1 - (this.cls.torsoArmor || 0);
    const D = difficultyOf(this.ctx.settings);
    if (this.hp < 35) dmg *= 1 - D.mercy;
    // death's door: one burst can't take a healthy Wraith straight to dead; it leaves them on 1 HP to react
    // (a certain death, 1e4, such as a ship going up under you, is exempt)
    if (D.gate && amount < 1e4 && this.hp - dmg <= 0 && this.ctx.time - this.lastHighT < 1.2) dmg = Math.max(0, this.hp - 1);
    this.hp -= dmg;
    this.stats.damageTaken += dmg;
    this.damageFlash = Math.min(1, this.damageFlash + 0.35 + dmg / 60);
    this.trauma = Math.min(1, this.trauma + 0.25 + dmg / 80);
    this.healing = 0;
    if (fromPos) this.ctx.hud?.damageIndicator(fromPos);
    if (zone !== 'fall') this.ctx.audio?.play('impFlesh', { volume: 0.6 });
    this.ctx.input?.rumble(0.3 + dmg / 50, 0.5, 180);
    this.ctx.events.emit('playerDamaged', { amount: dmg, zone });
    if (this.hp <= 0) { this.hp = 0; this.alive = false; this.ctx.events.emit('playerDied'); }
  }

  suppress(amount) { this.suppression = Math.min(1, this.suppression + amount); }
  shake(a) { this.trauma = Math.min(1, this.trauma + a); if (a > 0.25) this.ctx.input?.rumble(a, a * 0.6, 150 + a * 350); } // blasts

  update(dt, input, blocked) {
    const ctx = this.ctx, physics = ctx.physics, M = this.cls.move, settings = ctx.settings;
    if (!this.alive) { this._updateCamera(dt); return; }
    if (this.ride) { if (this.stance !== 'stand' || this.lean || this.proneT) this.straighten(); this.ride.heli.updateRideCamera(this, dt); this.sprinting = false; this.healing = 0; return; }
    if (this.hp >= 40) this.lastHighT = ctx.time;
    // ---- input ----
    let fx = 0, fz = 0;
    if (!blocked) {
      if (input.act('moveForward')) fz -= 1; if (input.act('moveBack')) fz += 1;
      if (input.act('moveLeft')) fx -= 1; if (input.act('moveRight')) fx += 1;
    }
    // the left stick is analog: how far it is pushed sets the pace
    if (!blocked && input.pad) { fx += input.pad.left.x; fz += input.pad.left.y; }
    const wishLen = Math.hypot(fx, fz), push = Math.min(1, wishLen);
    if (wishLen > 0) { fx /= wishLen; fz /= wishLen; }
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    const wx = fx * cy + fz * sy, wz = -fx * sy + fz * cy;
    const crouchHit = !blocked && input.actHit('crouch');
    const proneHit = !blocked && (input.mode('prone') === 'hold' ? input.act('prone') !== (this.stance === 'prone') && (input.actHit('prone') || this.proneHeld) : input.actHit('prone'));
    this.proneHeld = !blocked && input.mode('prone') === 'hold' && this.stance === 'prone';
    const crouchHeld = !blocked && input.act('crouch');
    const holdCrouch = input.mode('crouch') === 'hold';
    const jumpHit = !blocked && input.actHit('jump');
    // sprint: held, or latched by a tap (toggle) until you stop pushing forward, aim, heal or run dry
    const sprintOk = !blocked && fz < -0.4 && push > 0.5 && this.ads < 0.3 && this.healing === 0;
    if (input.mode('sprint') === 'toggle') {
      const pad = input.device === 'pad'; // clicking the stick only ever starts a sprint; easing off, aiming or firing ends it
      if (pad) this.sprintLatch ||= !blocked && input.act('sprint');
      else if (!blocked && input.actHit('sprint')) this.sprintLatch = !this.sprintLatch;
      if (!sprintOk || this.stamina <= 0.05 || input.act('aim') || (pad && input.act('fire'))) this.sprintLatch = false;
    } else this.sprintLatch = false;
    const wantsSprint = sprintOk && (this.sprintLatch || (input.mode('sprint') !== 'toggle' && input.act('sprint')));

    // ---- stance / slide ----
    if (this.stance === 'prone') {
      // up again: crouch rises to a crouch, everything else to your feet, as far as the room above allows
      if (crouchHit) this._getUp('crouch');
      else if (proneHit || jumpHit) this._getUp('stand');
      else if (!this.diving && sprintOk && (input.mode('sprint') === 'toggle' ? this.sprintLatch : input.actHit('sprint'))) this._getUp('stand'); // a fresh press: the key is still down after a dive
      else if (this.onGround && !this.diving && this._depth() > WADE + 0.08) this._getUp('crouch'); // crawled in too deep
    } else if (proneHit) this._goProne();
    else if (this.stance === 'slide') {
      this.slideT += dt;
      if ((this.onGround && this.speed < SLIDE_END) || jumpHit || crouchHit) this.stance = crouchHeld ? 'crouch' : (this._canStand() ? 'stand' : 'crouch');
    } else if (crouchHit) {
      if (this.sprinting && this.onGround && this.speed > M.sprint * 0.8) {
        this.stance = 'slide'; this.slideT = 0; this.slideGrade = 0; this.slideSound = 0.55;
        const sp = Math.max(this.speed, 8.6);
        const d = this._v.set(this.vel.x, 0, this.vel.z).normalize();
        this.vel.x = d.x * sp; this.vel.z = d.z * sp;
        ctx.audio?.play('slide', { volume: 0.7 });
        this.fovKick = 1;
      } else if (holdCrouch) this.stance = 'crouch';
      else this.stance = this.stance === 'crouch' ? (this._canStand() ? 'stand' : 'crouch') : 'crouch';
    } else if (holdCrouch) {
      // hold-to-crouch: stand back up on release (or when the key is no longer down), headroom permitting
      if (this.stance === 'crouch' && !crouchHeld && this._canStand()) this.stance = 'stand';
    }
    if (this.stance === 'crouch' && wantsSprint && this._canStand()) this.stance = 'stand';
    this.eye = EYE[this.stance];
    const lying = this.stance === 'prone';
    this.proneT = clamp(this.proneT + dt / (lying ? (this.diving || this.skid > 0 ? DIVE_DOWN : LIE_DOWN) : -GET_UP), 0, 1);
    this._updateLean(dt, input, blocked);

    // ---- stamina / sprint ----
    // a one-frame hop off a crest (coyote time) keeps the sprint; firing blocks it for a moment (sprintBlock)
    this.sprintBlock = Math.max(0, this.sprintBlock - dt);
    const wasSprinting = this.sprinting;
    this.sprinting = wantsSprint && !this.winded && this.sprintBlock <= 0 && this.stance === 'stand' && this.proneT < 0.15 && this.stamina > 0 && wishLen > 0
      && (this.onGround || this.coyote > 0 || (wasSprinting && !input.act('aim'))); // a jump doesn't break the sprint
    if (this.sprinting) {
      if (this.onGround) this.stamina = Math.max(0, this.stamina - dt);
      if (this.stamina <= 0) { this.winded = true; ctx.audio?.play('breath', { volume: 0.45 }); }
    } else {
      // regen waits a beat after a sprint (longer when winded), then refills
      if (wasSprinting) this.regenWait = this.winded ? WIND_DELAY : REGEN_DELAY;
      this.regenWait = Math.max(0, this.regenWait - dt);
      if (this.regenWait <= 0) this.stamina = Math.min(this.staminaMax, this.stamina + dt * M.staminaRegen * (this.speed < 0.5 ? 1.4 : 1));
    }
    if (this.winded && this.stamina >= this.staminaMax * WIND_RECOVER) this.winded = false;
    this.sprintK = damp(this.sprintK, this.sprinting ? 1 : 0, 9, dt);

    // ---- target speed ----
    let speed = M.walk;
    if (this.sprinting) speed = M.sprint;
    if (this.stance === 'crouch') speed = M.crouch;
    // a crawl goes a pull at a time: reach, drag, reach with the other arm
    this.crawlK = damp(this.crawlK, lying && push > 0.1 && this.proneT > 0.9 ? 1 : 0, 10, dt);
    if (lying) {
      const before = Math.floor(this.crawlT);
      if (push > 0.1 && this.proneT >= 0.9) this.crawlT += dt / STROKE * push;
      if (Math.floor(this.crawlT) !== before) this._crawlSound();
      speed = M.crawl * (0.45 + 1.1 * Math.sin(Math.PI * this.crawlT) ** 2);
    }
    if (this.proneT > 0) speed *= lying ? smoothstep(0.55, 1, this.proneT) : 1 - 0.8 * this.proneT;
    if (!this.sprinting && push > 0) speed *= push;
    speed *= lerp(1, 0.55, this.ads) * lerp(1, LEAN_SLOW, Math.abs(this.lean));
    if (this.healing > 0) speed *= 0.5;
    if (this.inWater) speed *= 0.78;
    const n = ctx.terrain.normalAt(this.pos.x, this.pos.z, this._n);
    // (a deck, floor or quay over the slope is level ground, whatever the hill under it does)
    const steep = n.y < 0.72 && !this.onSolid;
    // ---- horizontal velocity ----
    if (this.stance === 'slide') {
      const v = this.speed || 1, ground = this.onGround, hill = ground && !this.onSolid;
      const grade = hill ? (n.x * this.vel.x + n.z * this.vel.z) / (v * n.y) : 0;
      this.slideGrade = damp(this.slideGrade, grade, 10, dt);
      const slow = Math.exp(-((ground ? SLIDE_FRICTION * (1 - smoothstep(...SLIDE_GRADE, this.slideGrade)) : 0) + SLIDE_DRAG * v) * dt);
      this.vel.x *= slow; this.vel.z *= slow;
      if (hill) { const a = GRAVITY * n.y * dt; this.vel.x += n.x * a; this.vel.z += n.z * a; }
      if (ground && fx) { // strafing leans the slide one way or the other
        const t = -fx * push * SLIDE_STEER * dt, c = Math.cos(t), s = Math.sin(t), x = this.vel.x, z = this.vel.z;
        this.vel.x = x * c + z * s; this.vel.z = -x * s + z * c;
      }
      if (ground && (this.slideSound -= dt) <= 0) { this.slideSound = 0.45; ctx.audio?.play('slide', { volume: Math.min(0.6, v * 0.05), vary: 0.12 }); }
    } else if (this.onGround) {
      // after a dive the chest skids to a stop; boots stop at once
      this.skid = Math.max(0, this.skid - dt);
      const grip = this.skid > 0 ? 5 : 22;
      this.vel.x = damp(this.vel.x, wx * speed, grip, dt);
      this.vel.z = damp(this.vel.z, wz * speed, grip, dt);
    } else if (wishLen > 0 && !this.diving) {
      const most = Math.max(this.speed, speed), add = Math.min(speed - (this.vel.x * wx + this.vel.z * wz), AIR_ACCEL * speed * dt);
      if (add > 0) {
        this.vel.x += wx * add; this.vel.z += wz * add;
        const over = this.speed / most; if (over > 1) { this.vel.x /= over; this.vel.z /= over; }
      }
    }
    if (steep && this.onGround && this.stance !== 'slide') {
      // smooth slide down steep slopes; can't climb them
      const into = this.vel.x * n.x + this.vel.z * n.z;
      if (into < 0) { this.vel.x -= n.x * into * 0.9; this.vel.z -= n.z * into * 0.9; }
      this.vel.x += n.x * 9 * dt; this.vel.z += n.z * 9 * dt;
    }
    // ---- vertical ----
    this.jumpBuffer = jumpHit ? 0.13 : Math.max(0, this.jumpBuffer - dt);
    this.coyote = this.onGround ? 0.1 : Math.max(0, this.coyote - dt);
    if (this.jumpBuffer > 0 && this.coyote > 0 && this.stance !== 'crouch' && this.proneT <= 0 && !steep) {
      this.vel.y = 5.4; this.onGround = false; this.coyote = 0; this.jumpBuffer = 0;
      if (this.stance === 'slide') this.stance = 'stand';
      this.stamina = Math.max(0, this.stamina - 0.4);
    }
    if (!this.onGround) this.vel.y -= GRAVITY * dt;

    // ---- integrate + collide ----
    const prevY = this.pos.y;
    this.pos.y += this.vel.y * dt;
    const height = lying ? Math.max(this.eye, this.eyeSmooth) + 0.12 : this.eye + 0.15, step = lying ? 0.3 : 0.55, hops = Math.max(1, Math.ceil(this.speed * dt / 0.2)); // never far enough in one go to skip a railing
    for (let i = 0; i < hops; i++) {
      const x = this.pos.x += this.vel.x * dt / hops, z = this.pos.z += this.vel.z * dt / hops;
      if (!physics.resolve(this.pos, this.radius, height, step, true) || this.stance !== 'slide') continue;
      // a slide glances off what it meets, or stops against it
      const nx = this.pos.x - x, nz = this.pos.z - z, d = Math.hypot(nx, nz), into = d > 1e-6 ? (this.vel.x * nx + this.vel.z * nz) / d : 0;
      if (into < 0) { this.vel.x -= nx / d * into; this.vel.z -= nz / d * into; }
    }
    // world boundary
    const lim = 205;
    if (Math.abs(this.pos.x) > lim) { this.pos.x = Math.sign(this.pos.x) * lim; this.vel.x = 0; }
    if (Math.abs(this.pos.z) > lim) { this.pos.z = Math.sign(this.pos.z) * lim; this.vel.z = 0; }
    const g = physics.groundAt(this.pos.x, this.pos.z, Math.max(this.pos.y, prevY), lying && !this.diving ? 0.32 : 0.6, this.radius);
    const wasGround = this.onGround;
    if (this.vel.y <= 0.01 && this.pos.y <= g.y + (wasGround ? 0.62 : 0.02)) {
      if (!wasGround) this._land(-this.vel.y);
      if (this.diving) this._diveLand();
      // a kerb or a crate moves the feet at once; the eye follows on a spring. Slopes and stair ramps are already smooth
      const rise = g.y - this.pos.y;
      if (wasGround && Math.abs(rise) > 0.03 && (g.flat || (this.onFlat && !g.ramp))) { this.stepSmooth.x = clamp(this.stepSmooth.x - rise, -0.7, 0.7); this.camY.x += rise; if (this._footY != null) this._footY += rise; }
      this.pos.y = g.y; this.vel.y = 0; this.onGround = true;
    } else {
      if (wasGround && this.vel.y <= 0) this.vel.y = Math.min(this.vel.y, -1);
      this.onGround = false;
      if (this.pos.y < g.y) { this.pos.y = g.y; this._land(-this.vel.y); if (this.diving) this._diveLand(); this.vel.y = 0; this.onGround = true; }
    }
    if (this.vel.y > 0 && physics.ceilingAt(this.pos.x, this.pos.z, this.pos.y + 0.2, this.pos.y + height + 0.1, this.radius)) this.vel.y = 0;
    this.onSolid = !!g.surface; this.onFlat = g.flat;
    this.surface = g.surface || ctx.terrain.surfaceAt(this.pos.x, this.pos.z);
    const wl = ctx.terrain.waterLevelAt(this.pos.x, this.pos.z);
    this.inWater = wl > this.pos.y + 0.05 && !g.surface;
    if (this.inWater) this.surface = 'water';

    if (this.proneT > 0) this._updateBody(dt);
    // ---- footsteps + noise ----
    const sp = this.speed;
    if (this.onGround && sp > 0.6 && this.stance !== 'slide' && !lying) {
      this.stepDist += sp * dt;
      const stride = this.sprinting ? 2.5 : this.stance === 'crouch' ? 1.5 : 2.0;
      if (this.stepDist > stride) {
        this.stepDist = 0;
        const name = STEPS[this.surface] || 'stepForest';
        const vol = M.footstep * (this.sprinting ? 0.75 : this.stance === 'crouch' ? 0.25 : 0.45);
        ctx.audio?.play(name, { volume: vol, vary: 0.12 });
        const radius = 14 * M.footstep * (this.sprinting ? 1.6 : this.stance === 'crouch' ? 0.3 : 0.8) * ctx.weather.hearing;
        ctx.events.emit('noise', { pos: this.pos.clone(), radius, kind: 'step' });
      }
    }
    // ---- healing ----
    if (!blocked && input.actHit('heal') && this.healing === 0 && this.meds > 0 && this.hp < HP_MAX) {
      this.healing = 0.0001; ctx.audio?.play('velcro', { volume: 0.7 });
    }
    if (this.healing > 0) {
      if (this.sprinting || jumpHit) { this.healing = 0; ctx.hud?.toast('Healing interrupted'); }
      else {
        const prev = this.healing;
        this.healing += dt;
        if (prev < 1.4 && this.healing >= 1.4) ctx.audio?.play('velcro', { volume: 0.5, rate: 1.2 });
        if (this.healing >= MED.time) {
          const before = this.hp;
          this.hp = Math.min(HP_MAX, this.hp + MED.heal);
          this.stats.healed += this.hp - before;
          this.meds--; this.healing = 0;
          ctx.audio?.play('breath', { volume: 0.3 });
          ctx.events.emit('healed');
        }
      }
    }
    this._updateCamera(dt);
  }

  _canStand() { return this._room(STAND + 0.2); }
  _room(h) { return !this.ctx.physics.ceilingAt(this.pos.x, this.pos.z, this.pos.y + (this.stance === 'prone' ? 0.4 : 0.5), this.pos.y + h, this.radius); }
  _depth() { const w = this.ctx.terrain.waterLevelAt(this.pos.x, this.pos.z); return this.onSolid ? 0 : w - this.pos.y; }

  // ---------------- prone ----------------
  _goProne() {
    const ctx = this.ctx, P = this.pos;
    if (!this.onGround && this.coyote <= 0) return;
    if (this._depth() > WADE) { ctx.hud?.toast('TOO DEEP TO GO PRONE'); return; }
    if (!this.onSolid && ctx.terrain.normalAt(P.x, P.z, this._n).y < 0.72) { ctx.hud?.toast('TOO STEEP TO GO PRONE'); return; }
    const running = this.sprinting && this.speed > this.cls.move.sprint * 0.8, sliding = this.stance === 'slide';
    this.stance = 'prone'; this.bodyYaw = this.yaw; this.pivot = 0; this.crawlT = Math.ceil(this.crawlT); this.leanLatch = 0;
    if (running) { // a dive: off the feet, out flat, and a skid on the chest
      const k = Math.max(this.speed, DIVE_SPEED) / this.speed;
      this.vel.x *= k; this.vel.z *= k; this.vel.y = DIVE_HOP; this.bodyYaw = Math.atan2(-this.vel.x, -this.vel.z);
      this.onGround = false; this.coyote = 0; this.diving = true; this.sprinting = false; this.sprintLatch = false;
      this.stamina = Math.max(0, this.stamina - 0.8);
      ctx.audio?.play('rustle', { volume: 0.6 }); this.fovKick = 1;
    } else { if (sliding) this.skid = 0.45; ctx.audio?.play('rustle', { volume: 0.4, rate: 0.85 }); }
  }

  _diveLand() {
    const ctx = this.ctx;
    this.diving = false; this.skid = 0.5;
    this.dipVel -= 0.5; this.trauma = Math.min(1, this.trauma + 0.3); ctx.input?.rumble(0.5, 0.4, 160);
    ctx.audio?.play('bodyfall', { volume: 0.45 }); ctx.audio?.play('slide', { volume: 0.5, vary: 0.1 });
    ctx.events.emit('noise', { pos: this.pos.clone(), radius: 16 * this.cls.move.footstep * ctx.weather.hearing, kind: 'step' });
  }

  _getUp(to) {
    if (to === 'stand' && !this._canStand()) to = 'crouch';
    if (to === 'crouch' && !this._room(CROUCH + 0.2)) { if (this.ctx.time - (this._noRoomT ?? -9) > 1.5) { this._noRoomT = this.ctx.time; this.ctx.hud?.toast('NO ROOM TO GET UP'); } return; }
    this.stance = to; this.diving = false; this.jumpBuffer = 0; this.leanLatch = 0;
    this.ctx.audio?.play('rustle', { volume: 0.35 });
  }

  _crawlSound() {
    const ctx = this.ctx, F = this.cls.move.footstep;
    ctx.audio?.play(STEPS[this.surface] || 'stepForest', { volume: 0.2 * F, rate: 0.72, vary: 0.15 });
    ctx.audio?.play('rustle', { volume: 0.16, rate: 0.8, vary: 0.2 });
    ctx.events.emit('noise', { pos: this.pos.clone(), radius: 14 * F * 0.14 * ctx.weather.hearing, kind: 'step' });
  }

  // How the body lies. The shoulders turn freely over the hips, then drag the body round after them; the legs draw up when
  // something solid is behind, so they never stick out through the far side of a wall.
  _updateBody(dt) {
    const { physics, terrain, audio } = this.ctx, p = this.pos, was = this.bodyYaw;
    const off = wrap(this.yaw - this.bodyYaw), over = Math.abs(off) - HIPS_FREE;
    if (!this.diving) this.bodyYaw += over > 0 ? Math.sign(off) * over : off * (1 - Math.exp(-3 * this.crawlK * dt));
    this.pivot += Math.abs(wrap(this.bodyYaw - was));
    if (this.pivot > 0.6 && this.proneT > 0.9) { this.pivot = 0; audio?.play('rustle', { volume: 0.14, rate: 0.8, vary: 0.2 }); }
    const d = this._d ??= new THREE.Vector3(), o = this._o ??= new THREE.Vector3();
    d.set(Math.sin(this.bodyYaw), 0, Math.cos(this.bodyYaw)); o.set(p.x, p.y + 0.25, p.z);
    const hit = physics.raycast(o, d, LEGS + 0.1, { noTerrain: true, ignore: c => c.noBlock });
    this.legs = damp(this.legs, hit ? Math.max(0.35, hit.t - 0.1) : LEGS, 12, dt);
    // the ground under a prone body tilts the view a little, and is never allowed to rise through it
    const sx = -Math.sin(this.yaw), sz = -Math.cos(this.yaw), H = (x, z) => terrain.heightAt(x, z);
    let side = 0, ahead = 0, lift = 0;
    if (!this.onSolid) {
      side = (H(p.x - sz * 0.35, p.z + sx * 0.35) - H(p.x + sz * 0.35, p.z - sx * 0.35)) / 0.7; // right minus left
      ahead = (H(p.x + sx * 0.5, p.z + sz * 0.5) - H(p.x - sx * 0.5, p.z - sz * 0.5));
      for (const f of [0.25, 0.6]) lift = Math.max(lift, H(p.x + sx * f, p.z + sz * f) + 0.2 - p.y - PRONE);
    }
    this.gradeAhead = damp(this.gradeAhead || 0, ahead, 8, dt);
    this.proneRoll = damp(this.proneRoll, clamp(side * 0.35, -0.12, 0.12), 6, dt);
    this.proneLift = damp(this.proneLift, clamp(lift, 0, 0.3), 12, dt);
    this.pitch = damp(this.pitch, this._clampPitch(this.pitch), 14, dt);
  }

  // ---------------- leaning ----------------
  _updateLean(dt, input, blocked) {
    const can = !blocked && !this.sprinting && this.stance !== 'slide' && !this.diving && (this.onGround || this.coyote > 0) && !(this.proneT > 0 && this.shifting);
    let want = 0;
    if (input.mode('lean') === 'toggle') {
      const l = input.actHit('leanLeft'), r = input.actHit('leanRight');
      if (can && l !== r) { const side = r ? 1 : -1; this.leanLatch = this.leanLatch === side ? 0 : side; }
      if (!can || (input.device === 'pad' && this.ads < 0.05 && !input.act('aim'))) this.leanLatch = 0; // on a controller it lasts as long as the aim
      want = this.leanLatch;
    } else { this.leanLatch = 0; if (can) want = (input.act('leanRight') ? 1 : 0) - (input.act('leanLeft') ? 1 : 0); }
    if (want && want !== this._leanWant) this.ctx.audio?.play('rustle', { volume: 0.13, rate: 1.1, vary: 0.15 });
    this._leanWant = want;
    spring(this.leanS, want, LEAN_SPEED, dt);
    if (Math.abs(this.leanS.x) < 0.002 && !want) { this.leanS.x = this.leanS.v = 0; }
    this._fitLean();
  }

  // As much of the lean as the wall beside you leaves room for: feelers from the upright head, at the brow, the chin and the shoulder.
  _fitLean() {
    const s = this.leanS.x, side = Math.sign(s);
    const A = LEAN[this.stance === 'crouch' ? 'crouch' : 'stand'], B = LEAN.prone, k = this.proneK, out = lerp(A[0], B[0], k);
    if (!side) { this.lean = 0; this.leanOut.set(0, 0, 0); return; }
    const rx = Math.cos(this.yaw) * side, rz = -Math.sin(this.yaw) * side, d = this._d2 ??= new THREE.Vector3(), o = this._o2 ??= new THREE.Vector3();
    d.set(rx, 0, rz);
    let room = out + LEAN_HEAD;
    for (const [f, y] of [[0, 0.05], [0.12, -0.1], [-0.1, -0.1], [0, lerp(-0.4, -0.16, k)]]) {
      o.set(this.pos.x - Math.sin(this.yaw) * f, this.pos.y + this.eyeSmooth + y, this.pos.z - Math.cos(this.yaw) * f);
      const hit = this.ctx.physics.raycast(o, d, room, { ignore: c => c.noBlock });
      if (hit) room = hit.t;
    }
    const m = Math.min(Math.abs(s), Math.max(0, room - LEAN_HEAD) / out);
    this.lean = side * m;
    this.leanOut.set(rx * out * m, -lerp(A[1], B[1], k) * m * m, rz * out * m);
    this.leanTilt = lerp(A[2], B[2], k);
  }

  _land(speed) {
    if (speed > 3) {
      this.dipVel -= Math.min(speed, 14) * 0.045;
      this.ctx.audio?.play('land', { volume: Math.min(1, speed / 10) });
      if (speed > 11) this.takeDamage((speed - 11) * 9, null, 'fall');
    }
  }

  _updateCamera(dt) {
    const s = this.ctx.settings;
    this.eyeBase = damp(this.eyeBase, !this.alive ? 0.25 : this.stance === 'prone' ? CROUCH : this.eye, this.stance === 'slide' ? 14 : 10, dt);
    // going prone is choreographed, not eased: a knee, the hands, then the chest meets the ground with a small bounce
    const t0 = this.proneK; this.proneK = this.proneT * this.proneT * (3 - 2 * this.proneT);
    if (this.stance === 'prone' && t0 < 0.93 && this.proneK >= 0.93 && !this.diving && this.skid <= 0) { this.dipVel -= 0.22; this.ctx.audio?.play('land', { volume: 0.16, rate: 0.9 }); }
    this.eyeSmooth = lerp(this.eyeBase, PRONE + this.proneLift, this.proneK);
    if (!this.alive) { spring(this.leanS, 0, 8, dt); this._fitLean(); }
    spring(this.stepSmooth, 0, 14, dt);
    // landing dip spring
    this.dipVel += (-this.dip * 140 - this.dipVel * 14) * dt;
    this.dip += this.dipVel * dt;
    // head bob
    const sp = this.onGround ? this.speed : 0;
    this.bobAmt = damp(this.bobAmt, Math.min(1, sp / 7), 8, dt);
    this.bobPhase += sp * dt * lerp(1.75, 1.45, this.sprintK);
    const bobK = s.headBob * this.bobAmt * (1 - this.ads * 0.85) * (this.stance === 'slide' ? 0 : 1 - this.proneK);
    // crawling: the shoulders heave up and over from one elbow to the other
    const pull = this.crawlK * s.headBob * (1 - this.ads * 0.7), heave = Math.sin(Math.PI * this.crawlT) ** 2, elbow = Math.sin(Math.PI * this.crawlT);
    const bobY = softAbsSin(this.bobPhase) * 0.045 * bobK * lerp(1, 1.6, this.sprintK) - 0.02 * bobK + 0.035 * heave * pull;
    const bobX = Math.cos(this.bobPhase) * 0.028 * bobK + 0.03 * elbow * pull;
    // what getting down and up does to the head: it looks where the hands go and rolls over one shoulder
    const shift = Math.sin(Math.PI * this.proneT) * (this.diving ? 0.4 : 1) * Math.min(1, s.headBob);
    const bodyRoll = -this.lean * (this.leanTilt || 0) * lerp(0.4, 1, Math.min(1, s.headBob)) + this.proneRoll * this.proneK - 0.028 * elbow * pull + 0.05 * shift;
    // strafe roll
    const lx = this.vel.x * Math.cos(this.yaw) - this.vel.z * Math.sin(this.yaw);
    const rollT = -lx * 0.0045 * s.headBob + (this.stance === 'slide' ? 0.05 : 0);
    this.roll = damp(this.roll, rollT, 8, dt);
    // trauma shake
    this.trauma = Math.max(0, this.trauma - dt * 1.4);
    const sh = this.trauma * this.trauma * s.shake;
    const t = performance.now() * 0.001;
    const shx = (Math.sin(t * 37.1) + Math.sin(t * 23.3) * 0.5) * 0.012 * sh;
    const shy = (Math.sin(t * 41.7) + Math.sin(t * 19.1) * 0.5) * 0.012 * sh;
    const shr = Math.sin(t * 29.3) * 0.02 * sh;
    // FOV
    this.fovKick = Math.max(0, this.fovKick - dt * 1.5);
    let fov = s.fov + 7 * this.sprintK * (1 - this.ads) + (this.stance === 'slide' ? 9 : 0);
    fov = fov / lerp(1, this.adsZoom, this.ads);
    this.camera.fov = damp(this.camera.fov, fov, this.ads > 0.05 ? 18 : 9, dt);
    this.camera.updateProjectionMatrix();
    const c = this.camera;
    const cosY = Math.cos(this.yaw), sinY = Math.sin(this.yaw);
    // the eye follows the feet through a velocity-matched spring: no lag on a steady slope, but each terrain
    // facet edge or root the capsule rides over at a sprint is rounded off instead of jolting the view and gun
    const fy = this.pos.y, cy = this.camY;
    if (this._footY == null || Math.abs(fy - cy.x) > 0.6 || dt <= 0) { cy.x = fy; cy.v = 0; }
    else spring(cy, fy, 22, dt, this.onGround ? (fy - this._footY) / dt : this.vel.y);
    this._footY = fy;
    c.position.set(
      this.pos.x + bobX * cosY + this.leanOut.x,
      cy.x + this.eyeSmooth + this.stepSmooth.x + bobY + this.leanOut.y + Math.max(this.dip, this.proneK > 0.5 ? -0.09 : -1),
      this.pos.z - bobX * sinY + this.leanOut.z,
    );
    c.rotation.set(this.pitch + shy - 0.11 * shift, this.yaw + shx, this.roll + shr + bodyRoll);
    if (!this.alive) c.rotation.z = 0.5;
    this.damageFlash = Math.max(0, this.damageFlash - dt * 1.6);
    this.suppression = Math.max(0, this.suppression - dt * 0.45);
    this.ctx.uniforms.uPlayerPos.value.copy(this.pos); this.ctx.uniforms.uPlayerLie.value = this.proneK;
  }
}
