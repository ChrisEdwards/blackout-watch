// First-person controller: ~0.13s acceleration, tactical sprint + combat slide, generous step-up,
// 100ms coyote time + jump buffering, slope sliding, camera choreography, finite health & healing.
import * as THREE from 'three';
import { damp, clamp, lerp, spring, softAbsSin } from '../core/noise.js';
import { HP_MAX, MED, difficultyOf } from '../rules/rules.js';

const UP = new THREE.Vector3(0, 1, 0);
const STAND = 1.64, CROUCH = 1.08, SLIDE = 0.78;
const STICK_YAW = 3.5, STICK_PITCH = 0.65, STICK_ADS = 0.65; // full stick: rad/s across, share of it up and down, share of it aiming
const WIND_RECOVER = 0.3, REGEN_DELAY = 0.5, WIND_DELAY = 1.0; // stamina fraction to shake off winded; seconds before regen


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
    this.stance = 'stand'; // stand | crouch | slide
    this.eye = STAND; this.eyeSmooth = STAND;
    this.stepSmooth = 0;
    this.camY = { x: 0, v: 0 }; this._footY = null; // ground follow spring for the eye (smooths terrain kinks)
    this.slideT = 0;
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
    this.onGround = true;
    this._footY = null;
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
        this.pitch = clamp(this.pitch + clamp(pitch - T.pitch, -0.05, 0.05) * k, -1.52, 1.52);
      }
      T.yaw = yaw; T.pitch = pitch;
    }
    T.e = target;
    return { dx: (y0 - this.yaw) / 0.001, dy: (p0 - this.pitch) / 0.001 };
  }

  _turn(dyaw, dp) {
    this.yaw += dyaw;
    this.pitch = clamp(this.pitch + dp, -1.52, 1.52);
    // player pulling down counts as recoil compensation (no double-correction)
    if (dp < 0 && this.recoilPitch > 0) this.recoilPitch = Math.max(0, this.recoilPitch + dp);
  }

  addRecoil(vDeg, hDeg) {
    const v = THREE.MathUtils.degToRad(vDeg), h = THREE.MathUtils.degToRad(hDeg);
    this.pitch = clamp(this.pitch + v, -1.52, 1.52);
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
    this.ctx.audio?.play('impFlesh', { volume: 0.6 });
    this.ctx.input?.rumble(0.3 + dmg / 50, 0.5, 180);
    this.ctx.events.emit('playerDamaged', { amount: dmg });
    if (this.hp <= 0) { this.hp = 0; this.alive = false; this.ctx.events.emit('playerDied'); }
  }

  suppress(amount) { this.suppression = Math.min(1, this.suppression + amount); }
  shake(a) { this.trauma = Math.min(1, this.trauma + a); if (a > 0.25) this.ctx.input?.rumble(a, a * 0.6, 150 + a * 350); } // blasts

  update(dt, input, blocked) {
    const ctx = this.ctx, physics = ctx.physics, M = this.cls.move, settings = ctx.settings;
    if (!this.alive) { this._updateCamera(dt); return; }
    if (this.ride) { this.ride.heli.updateRideCamera(this, dt); this.sprinting = false; this.healing = 0; return; }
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
    if (this.stance === 'slide') {
      this.slideT -= dt;
      if (this.slideT <= 0 || this.speed < 2.6 || jumpHit) this.stance = crouchHeld ? 'crouch' : (this._canStand() ? 'stand' : 'crouch');
    } else if (crouchHit) {
      if (this.sprinting && this.onGround && this.speed > M.sprint * 0.8) {
        this.stance = 'slide'; this.slideT = 0.9;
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
    this.eye = this.stance === 'stand' ? STAND : this.stance === 'crouch' ? CROUCH : SLIDE;

    // ---- stamina / sprint ----
    // a one-frame hop off a crest (coyote time) keeps the sprint; firing blocks it for a moment (sprintBlock)
    this.sprintBlock = Math.max(0, this.sprintBlock - dt);
    const wasSprinting = this.sprinting;
    this.sprinting = wantsSprint && !this.winded && this.sprintBlock <= 0 && this.stance === 'stand' && this.stamina > 0 && (this.onGround || this.coyote > 0) && wishLen > 0;
    if (this.sprinting) {
      this.stamina = Math.max(0, this.stamina - dt);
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
    if (!this.sprinting && push > 0) speed *= push;
    speed *= lerp(1, 0.55, this.ads);
    if (this.healing > 0) speed *= 0.5;
    if (this.inWater) speed *= 0.78;
    const n = ctx.terrain.normalAt(this.pos.x, this.pos.z, this._n);
    // (a deck or floor over the slope is level ground, whatever the hill under it does)
    const steep = (n.y < 0.72) && this.pos.y < ctx.terrain.heightAt(this.pos.x, this.pos.z) + 0.12;
    // ---- horizontal velocity ----
    if (this.stance === 'slide') {
      const fr = 2.0;
      this.vel.x *= Math.exp(-fr * dt); this.vel.z *= Math.exp(-fr * dt);
      // downhill boosts the slide
      this.vel.x += n.x * 14 * dt; this.vel.z += n.z * 14 * dt;
    } else {
      const k = this.onGround ? 22 : 3.2;
      this.vel.x = damp(this.vel.x, wx * speed, k, dt);
      this.vel.z = damp(this.vel.z, wz * speed, k, dt);
    }
    if (steep && this.onGround) {
      // smooth slide down steep slopes; can't climb them
      const into = this.vel.x * n.x + this.vel.z * n.z;
      if (into < 0) { this.vel.x -= n.x * into * 0.9; this.vel.z -= n.z * into * 0.9; }
      this.vel.x += n.x * 9 * dt; this.vel.z += n.z * 9 * dt;
    }
    // ---- vertical ----
    this.jumpBuffer = jumpHit ? 0.13 : Math.max(0, this.jumpBuffer - dt);
    this.coyote = this.onGround ? 0.1 : Math.max(0, this.coyote - dt);
    if (this.jumpBuffer > 0 && this.coyote > 0 && this.stance !== 'crouch' && !steep) {
      this.vel.y = 5.4; this.onGround = false; this.coyote = 0; this.jumpBuffer = 0;
      if (this.stance === 'slide') this.stance = 'stand';
      this.stamina = Math.max(0, this.stamina - 0.4);
    }
    if (!this.onGround) this.vel.y -= 17.5 * dt;

    // ---- integrate + collide ----
    const prevY = this.pos.y;
    this.pos.x += this.vel.x * dt; this.pos.z += this.vel.z * dt; this.pos.y += this.vel.y * dt;
    const height = this.eye + 0.15;
    physics.resolve(this.pos, this.radius, height, 0.55);
    // world boundary
    const lim = 205;
    if (Math.abs(this.pos.x) > lim) { this.pos.x = Math.sign(this.pos.x) * lim; this.vel.x = 0; }
    if (Math.abs(this.pos.z) > lim) { this.pos.z = Math.sign(this.pos.z) * lim; this.vel.z = 0; }
    const g = physics.groundAt(this.pos.x, this.pos.z, Math.max(this.pos.y, prevY), 0.6, this.radius);
    const wasGround = this.onGround;
    if (this.vel.y <= 0.01 && this.pos.y <= g.y + (wasGround ? 0.62 : 0.02)) {
      if (!wasGround) this._land(-this.vel.y);
      const stepUp = g.y - this.pos.y;
      if (stepUp > 0.05) this.stepSmooth -= stepUp; // hide step pops in the camera
      this.pos.y = g.y; this.vel.y = 0; this.onGround = true;
    } else {
      if (wasGround && this.vel.y <= 0) this.vel.y = Math.min(this.vel.y, -1);
      this.onGround = false;
      if (this.pos.y < g.y) { this.pos.y = g.y; this._land(-this.vel.y); this.vel.y = 0; this.onGround = true; }
    }
    if (this.vel.y > 0 && physics.ceilingAt(this.pos.x, this.pos.z, this.pos.y + 0.2, this.pos.y + height + 0.1, this.radius)) this.vel.y = 0;
    this.surface = g.surface || ctx.terrain.surfaceAt(this.pos.x, this.pos.z);
    const wl = ctx.terrain.waterLevelAt(this.pos.x, this.pos.z);
    this.inWater = wl > this.pos.y + 0.05 && !g.surface;
    if (this.inWater) this.surface = 'water';

    // ---- footsteps + noise ----
    const sp = this.speed;
    if (this.onGround && sp > 0.6 && this.stance !== 'slide') {
      this.stepDist += sp * dt;
      const stride = this.sprinting ? 2.5 : this.stance === 'crouch' ? 1.5 : 2.0;
      if (this.stepDist > stride) {
        this.stepDist = 0;
        const name = { mud: 'stepMud', gravel: 'stepGravel', forest: 'stepForest', grass: 'stepGrass', dirt: 'stepDirt', rock: 'stepRock', concrete: 'stepConcrete', wood: 'stepWood', metal: 'stepMetal', water: 'stepWater', sandbag: 'stepDirt' }[this.surface] || 'stepForest';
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

  _canStand() { return !this.ctx.physics.ceilingAt(this.pos.x, this.pos.z, this.pos.y + 0.5, this.pos.y + STAND + 0.2, this.radius); }

  _land(speed) {
    if (speed > 3) {
      this.dipVel -= Math.min(speed, 14) * 0.045;
      this.ctx.audio?.play('land', { volume: Math.min(1, speed / 10) });
      if (speed > 11) this.takeDamage((speed - 11) * 9, null, 'limb');
    }
  }

  _updateCamera(dt) {
    const s = this.ctx.settings;
    this.eyeSmooth = damp(this.eyeSmooth, this.alive ? this.eye : 0.25, this.stance === 'slide' ? 14 : 10, dt);
    this.stepSmooth = damp(this.stepSmooth, 0, 12, dt);
    // landing dip spring
    this.dipVel += (-this.dip * 140 - this.dipVel * 14) * dt;
    this.dip += this.dipVel * dt;
    // head bob
    const sp = this.onGround ? this.speed : 0;
    this.bobAmt = damp(this.bobAmt, Math.min(1, sp / 7), 8, dt);
    this.bobPhase += sp * dt * lerp(1.75, 1.45, this.sprintK);
    const bobK = s.headBob * this.bobAmt * (1 - this.ads * 0.85) * (this.stance === 'slide' ? 0 : 1);
    const bobY = softAbsSin(this.bobPhase) * 0.045 * bobK * lerp(1, 1.6, this.sprintK) - 0.02 * bobK;
    const bobX = Math.cos(this.bobPhase) * 0.028 * bobK;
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
      this.pos.x + bobX * cosY,
      cy.x + this.eyeSmooth + this.stepSmooth + bobY + this.dip,
      this.pos.z - bobX * sinY,
    );
    c.rotation.set(this.pitch + shy, this.yaw + shx, this.roll + shr);
    if (!this.alive) c.rotation.z = 0.5;
    this.damageFlash = Math.max(0, this.damageFlash - dt * 1.6);
    this.suppression = Math.max(0, this.suppression - dt * 0.45);
    this.ctx.uniforms.uPlayerPos.value.copy(this.pos);
  }
}
void UP;
