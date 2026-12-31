// Weapon handling: viewmodel scene, ADS with optics + variable zoom, learnable recoil, breathing sway,
// procedural reload / bolt / switch animations, muzzle flash, brass ejection, gadgets & grenades.
import * as THREE from 'three';
import { WEAPONS, CLASSES, recoilKick } from '../rules/rules.js';
import { buildWeaponModel, initWeaponMaterials, setScopeAim } from './models.js';
import { buildReloadScript, poseReload, poseDrop, ramp } from './reloadAnims.js';
import { poseAction } from './action.js';
import { FireClock } from './fireClock.js';
import { damp, clamp, lerp, spring, softAbsSin } from '../core/noise.js';

// which recorded valley echo follows each weapon's shot
const TAILS = { rifle: 'tailRifle', lmg: 'tailRifle', carbineSup: 'tailRifle', sniper: 'tailSniper', shotgun: 'tailShotgun', pistol: 'tailPistol' };

const DEG = Math.PI / 180;
const ease = t => t * t * (3 - 2 * t);
const _ro = { pos: new THREE.Vector3(), rot: new THREE.Vector3(), kp: new THREE.Vector3(), kr: new THREE.Vector3() };
const _wm = new THREE.Vector3(), _wc = new THREE.Vector3(), _rc = new THREE.Vector3(), _an = new THREE.Vector3(), _iq = new THREE.Quaternion();
const _Z = new THREE.Vector3(0, 0, 1);
const ELBOW_L = new THREE.Vector3(-0.02, -0.5, -0.26), ELBOW_R = new THREE.Vector3(0.27, -0.5, -0.12);

// the hands' own little scene and its lamps
function viewmodelRig() {
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(56, innerWidth / innerHeight, 0.01, 10);
  const hemi = new THREE.HemisphereLight(0x8090b0, 0x302820, 0.6), sun = new THREE.DirectionalLight(0xffb070, 2);
  const flashLight = new THREE.PointLight(0xffa040, 0, 3, 2), fill = new THREE.PointLight(0xffc890, 0, 6, 2), rim = new THREE.DirectionalLight(0x9fb4d8, 0.9);
  flashLight.position.set(0.1, 0.0, -0.7); rim.position.set(-1, 1.2, 0.6);
  scene.add(hemi, sun, flashLight, fill, rim);
  return { scene, cam, hemi, sun, flashLight, fill, rim };
}
/** every gun in the hands' light, for the loading screen to draw once (src/render/warmup.js) */
export function* viewmodelStandIn(tex) {
  initWeaponMaterials(tex);
  const rig = viewmodelRig();
  for (const def of new Set(Object.values(CLASSES).flatMap(c => [...c.primaries, c.secondary]).map(id => WEAPONS[id]))) { yield def.name; rig.scene.add(buildWeaponModel(def.model)); }
  return rig;
}

/** the two guns of a loadout, a generator for the screen after Deploy */
export function* loadoutModels(tex, cls, primaryId) {
  const models = {}; initWeaponMaterials(tex);
  for (const id of [primaryId, cls.secondary]) { yield WEAPONS[id].name; models[id] = buildWeaponModel(WEAPONS[id].model); }
  return models;
}

export class WeaponSystem {
  /** models: the two guns, if they were built ahead (loadoutModels) */
  constructor(ctx, player, cls, primaryId, models = null) {
    this.ctx = ctx; this.player = player; this.cls = cls;
    if (!models) initWeaponMaterials(ctx.tex);
    Object.assign(this, viewmodelRig());
    this.root = new THREE.Group();
    this.scene.add(this.root);
    const ids = [primaryId, cls.secondary];
    this.weapons = ids.map(id => {
      const def = WEAPONS[id];
      const model = models?.[id] ?? buildWeaponModel(def.model);
      model.visible = false;
      this.root.add(model);
      return { def, model, mag: def.mag, reserve: def.reserve, mode: 0, shots: 0, chambered: true, zoomIdx: 0 };
    });
    this.cur = 0;
    this.weapons[0].model.visible = true;
    this.state = 'idle'; this.stateT = 0; this.stateDur = 0;
    this.ads = 0; this.adsZoom = 1;
    this.scopeMask = new THREE.Vector4(0, 0, 0, 0); this._oc = new THREE.Vector3(); this._oe = new THREE.Vector3();
    this.lastShot = -10; this.clock = new FireClock();
    this.triggerHeld = false;
    this.kick = 0; this.kickRot = 0; this.kickVel = 0; this.kickRotVel = 0;
    this.swayX = 0; this.swayY = 0; this.swayVX = 0; this.swayVY = 0;
    this.breath = 0; this.holdBreath = 0;
    this.sprintPose = 0; this.lowered = 0;
    this.recoverTimer = 0;
    this.scoped = false;
    this.gadgets = { ...cls.gadgets };
    this.throwCD = 0;
    this.time = 0;
    this.shotsFired = 0; this.shotsHit = 0;
    this._rLast = { model: null, w: 0, t: 0, pos: new THREE.Vector3(), rot: new THREE.Vector3(), hp: new THREE.Vector3(), hq: new THREE.Quaternion() };
    this.spreadBloom = 0;
    ctx.events.on('playerHitEnemy', () => { this.shotsHit++; });
  }

  get w() { return this.weapons[this.cur]; }
  get def() { return this.w.def; }

  resize(a) { this.cam.aspect = a; this.cam.updateProjectionMatrix(); }

  /** is there anything a resupply would add? */
  get full() {
    return this.weapons.every(w => w.reserve >= w.def.reserve) && Object.entries(this.cls.gadgets).every(([k, n]) => (this.gadgets[k] ?? 0) >= n);
  }
  refill() {
    for (const w of this.weapons) w.reserve = Math.max(w.reserve, w.def.reserve); // loot can carry it past a full loadout: never take that away
    this.gadgets = { ...this.cls.gadgets };
  }

  _setState(s, dur) { this.state = s; this.stateT = 0; this.stateDur = dur; }

  update(dt, input, blocked) {
    this.time += dt;
    const P = this.player, w = this.w, def = w.def, ctx = this.ctx;
    this.clock.tick(dt); // the cyclic-rate clock (fireClock.js)
    this.throwCD = Math.max(0, this.throwCD - dt);
    const canAct = !blocked && P.alive && P.healing === 0 && !P.shifting; // getting down or up takes both hands
    // ---- state machine ----
    this.stateT += dt;
    if (this.state === 'reload') this._updateReload(dt);
    else if (this.state === 'switchOut' && this.stateT >= this.stateDur) {
      w.model.visible = false;
      this.cur = this.nextIdx; this.w.model.visible = true;
      this._rLast.w = 0; this._rLast.magOut = false; // a reload cancelled by switching is fully abandoned
      this._setState('switchIn', 0.32);
    } else if (this.state !== 'idle' && this.state !== 'reload' && this.stateT >= this.stateDur) {
      if (this.state === 'bolt') this.w.chambered = true;
      // Finish a manual action interrupted by holstering or using a gadget.
      if (!w.chambered) this._setState('bolt', 60 / def.rpm);
      else this._setState('idle', 0);
    }
    // ---- input ----
    if (canAct) {
      if (this.state !== 'switchOut') {
        const idx = input.actHit('primary') ? 0 : input.actHit('sidearm') ? 1 : input.actHit('swapWeapon') ? 1 - this.cur : this.cur;
        if (idx !== this.cur) this.switchTo(idx);
      }
      const wheel = this._wheel || 0; this._wheel = 0;
      if (input.actHit('zoom') && def.zoom.length > 1) { w.zoomIdx = (w.zoomIdx + 1) % def.zoom.length; ctx.audio.play('uiClick', { volume: 0.4 }); }
      if (wheel !== 0) {
        if (this.ads > 0.5 && def.zoom.length > 1) {
          w.zoomIdx = clamp(w.zoomIdx + (wheel < 0 ? 1 : -1), 0, def.zoom.length - 1);
          ctx.audio.play('uiClick', { volume: 0.4 });
        } else if (this.state === 'idle' || this.state === 'bolt') this.switchTo(1 - this.cur);
      }
      if (input.actHit('reload')) this.reload();
      if (input.actHit('fireMode') && def.modes.length > 1) { w.mode = (w.mode + 1) % def.modes.length; ctx.audio.play('dryFire', { volume: 0.5 }); ctx.hud?.toast(def.modes[w.mode].toUpperCase()); }
      if (input.actHit('grenade')) this.throwGrenade();
      if (input.actHit('gadget')) this.useGadget('q');
      if (input.actHit('ammoCrate')) this.useGadget('x');
    }
    const adsAllowed = canAct && !P.sprinting && this.state !== 'switchOut' && this.state !== 'throw' && !(this.state === 'reload' && def.kind !== 'shotgun');
    // toggle aim: a tap latches ADS until tapped again or something forces the gun down (sprint, reload, swap, throw)
    if (input.mode('aim') === 'toggle') {
      if (canAct && input.actHit('aim')) this.adsLatch = !this.adsLatch;
      if (!adsAllowed) this.adsLatch = false;
    } else this.adsLatch = false;
    // Keep the initial sight picture, then come off the scope to work the
    // bolt. Preserve toggle aim and start settling back as the bolt closes.
    const workingBolt = this.state === 'bolt' && def.kind === 'sniper'
      && this.stateT > 0.12 && this.stateT < 0.76 * this.stateDur;
    const wantAds = adsAllowed && !workingBolt && (this.adsLatch || input.act('aim'));
    const adsTime = def.adsTime / (this.cls.move.ads || 1);
    this.ads = clamp(this.ads + (wantAds ? 1 : -1) * dt / adsTime, 0, 1);
    const zoom = def.zoom[Math.min(w.zoomIdx, def.zoom.length - 1)];
    this.adsZoom = zoom;
    P.ads = ease(this.ads); P.adsZoom = zoom;
    this.scoped = def.optic === 'scope' && this.ads > 0.92;
    // ---- firing ----
    const trigger = canAct && input.act('fire');
    const trigHit = canAct && input.actHit('fire');
    const mode = def.modes[w.mode];
    // firing out of a sprint ends it for a moment (instead of for one frame, which made the view flicker)
    if (P.sprinting && trigHit) { P.sprinting = false; P.sprintBlock = 0.45; }
    if (trigger && !P.sprinting) P.sprintBlock = Math.max(P.sprintBlock, 0.3);
    if (trigger && (this.state === 'idle' || (this.state === 'reload' && def.perShell && w.mag > 0)) && this.clock.ready && !P.sprinting) {
      if (this.state === 'reload') this._setState('idle', 0);
      const auto = mode === 'auto';
      if (auto || trigHit) {
        if (w.mag > 0 && (mode !== 'bolt' || w.chambered)) this._fire();
        else if (trigHit) { ctx.audio.play('dryFire', { volume: 0.6 }); if (w.mag === 0) this.reload(); }
      }
    }
    if ((!trigger || w.mag === 0 || this.state !== 'idle') && this.clock.n) ctx.audio.burstEnd(this.clock.release());
    if (!trigger) {
      if (w.shots > 0) this.recoverTimer += dt;
      if (this.recoverTimer > 0.08) { P.recover(def.recoil.recover, dt); if (this.recoverTimer > 0.6) { w.shots = 0; P.recoilPitch = 0; P.recoilYaw = 0; } }
    } else this.recoverTimer = 0;
    this.spreadBloom = Math.max(0, this.spreadBloom - dt * 3);
    this._animate(dt, input);
  }

  /** aiming through an optic with more than one magnification */
  get zoomable() { return this.ads > 0.5 && this.def.zoom.length > 1; }
  onWheel(v) { this._wheel = (this._wheel || 0) + v; }

  switchTo(idx) {
    this.nextIdx = idx;
    this._setState('switchOut', 0.22);
    this.ctx.audio.play('switchWpn', { volume: 0.6 });
  }

  reload() {
    const w = this.w;
    if (this.state !== 'idle' && this.state !== 'bolt') return;
    if (w.mag >= w.def.mag || w.reserve <= 0) return;
    w.reloadEmpty = w.mag === 0;
    const d = w.def.perShell ? w.def.reload : (w.reloadEmpty ? w.def.reloadEmpty : w.def.reload);
    this._setState('reload', d);
    w.reloadCue = 0; w.reloadChain = false; w.reloadSt = {};
    w.reloadScript = this._reloadScript(w);
  }

  _updateReload() {
    const w = this.w, def = w.def, t = this.stateT / this.stateDur, au = this.ctx.audio;
    // sound cues at the animation's phase points, each fired once per reload (or per shell)
    const S = w.reloadScript || (w.reloadScript = this._reloadScript(w));
    const cues = w.reloadChain && S.cuesChain ? S.cuesChain : S.cues;
    while (w.reloadCue < cues.length && t >= cues[w.reloadCue][0]) {
      const [, name, o] = cues[w.reloadCue++];
      au.play(name, { volume: 0.75, ...o });
    }
    if (def.perShell) {
      if (t >= 1) {
        w.mag++; w.reserve--;
        if (w.mag < def.mag && w.reserve > 0) { this._setState('reload', def.reload); w.reloadCue = 0; w.reloadChain = true; }
        else { this._setState('bolt', 0.35); au.play('boltRelease', { volume: 0.6 }); this._ammoFlash(); }
      }
      return;
    }
    if (t >= 1) {
      const need = def.mag - w.mag;
      const take = Math.min(need, w.reserve);
      w.mag += take; w.reserve -= take;
      w.chambered = true;
      this._setState('idle', 0);
      this._ammoFlash();
    }
  }

  // brief HUD confirmation that the reload completed
  _ammoFlash() {
    document.getElementById('ammo')?.animate?.([{ color: '#fff', textShadow: '0 0 12px rgba(255,220,140,0.9)', transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: 450, easing: 'ease-out' });
  }

  // Reload choreography (see reloadAnims.js), cached per model / empty-ness / rounds needed
  _reloadScript(w) {
    const def = w.def, ud = w.model.userData, E = !!w.reloadEmpty;
    const need = Math.max(1, Math.min(def.mag - w.mag, w.reserve, 5));
    const key = (E ? 'E' : 'T') + (ud.kind === 'm24' ? need : '');
    ud.scripts ??= {};
    return (ud.scripts[key] ??= buildReloadScript(w.model, def, E, need));
  }

  _fire() {
    const ctx = this.ctx, P = this.player, w = this.w, def = w.def;
    w.mag--; w.shots++;
    w.firedAt = this.time;
    w.spent = true;
    this.shotsFired++;
    const { when, n } = this.clock.fire(def.rpm, def.modes[w.mode] === 'auto', ctx.audio.now());
    if (def.modes[0] === 'bolt') { w.chambered = false; this._setState('bolt', 60 / def.rpm); ctx.audio.play('boltCycle', { volume: 0.7, delay: 0.25 }); }
    P.lastShotTime = this.time;
    // aim direction with hip spread (no random bloom while ADS)
    const cam = P.camera;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    const moving = Math.min(1, P.speed / 5);
    const hipSpread = def.hipSpread * (1 + moving * 0.8) * (P.stance === 'prone' ? 0.5 + P.crawlK * 0.6 : P.stance === 'crouch' ? 0.7 : 1) * (P.onGround ? 1 : 2) + this.spreadBloom;
    const spread = lerp(hipSpread, 0, ease(this.ads)) * DEG;
    const muzzle = this.muzzleWorld();
    const pellets = def.pellets || 1;
    for (let i = 0; i < pellets; i++) {
      let sx = 0, sy = 0;
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random());
      sx = Math.cos(a) * r * spread; sy = Math.sin(a) * r * spread;
      if (pellets > 1) { const pr = (def.pelletSpread * DEG) * Math.sqrt(Math.random()); const pa = Math.random() * Math.PI * 2; sx += Math.cos(pa) * pr; sy += Math.sin(pa) * pr; }
      const dir = fwd.clone().addScaledVector(right, Math.tan(sx)).addScaledVector(up, Math.tan(sy)).normalize();
      const tracer = def.tracerEvery > 0 && (w.shots % def.tracerEvery === 0) && i === 0;
      ctx.ballistics.fire({ origin: cam.position.clone(), dir, def, shooter: 'player', tracer, muzzle });
    }
    this.spreadBloom = Math.min(3, this.spreadBloom + 0.35);
    // recoil
    const k = recoilKick(def, w.shots - 1);
    // both elbows on the ground, and the M249's bipod planted
    const low = P.stance === 'prone' ? 0.6 : P.stance === 'crouch' ? 0.78 : 1;
    const stab = low * (def.bipod && low < 1 && this.ads > 0.5 ? 0.5 : 1) * lerp(1, 0.8, this.ads);
    P.addRecoil(k.v * stab, k.h * stab);
    this.kickVel += def.kind === 'sniper' || def.kind === 'shotgun' ? 2.4 : 0.9;
    this.kickRotVel += def.kind === 'sniper' || def.kind === 'shotgun' ? 9 : 3 + Math.random();
    P.shake(def.kind === 'sniper' || def.kind === 'shotgun' ? 0.22 : 0.05);
    { const heavy = def.kind === 'sniper' || def.kind === 'shotgun'; ctx.input?.rumble(heavy ? 0.9 : 0.25, heavy ? 0.7 : 0.45, heavy ? 160 : 55); }
    // audio
    // dry recorded shot + the valley's echo tail (synth fallback keeps the convolver doing the tail)
    const tail = TAILS[def.sound], tails = ctx.audio.has(tail);
    ctx.audio.playerShot(def.sound, { when, n });
    if (tails) ctx.audio.gunTail(tail, def.suppressed ? 0.25 : def.kind === 'sniper' ? 1.15 : 1, when);
    // AI hears it
    ctx.events.emit('noise', { pos: P.pos.clone(), radius: (def.suppressed ? 28 : 170) * ctx.weather.hearing, kind: 'shot', player: true });
    ctx.events.emit('playerFired', { def });
    // flash + light
    ctx.fx.muzzleLight(muzzle, def.kind === 'pistol' ? 0.6 : def.kind === 'shotgun' ? 1.5 : 1, def.suppressed);
  }

  _eject(w) {
    w.spent = false;
    const p = this.ejectWorld(), player = this.player;
    const v = new THREE.Vector3(2.2 + Math.random(), 1.4 + Math.random() * 0.6, 0.4);
    if (w.def.kind === 'sniper') v.set(1.5, 2, 0);
    v.applyQuaternion(w.model.quaternion).applyQuaternion(player.camera.quaternion).add(player.vel);
    this.ctx.fx.casings.spawn(p, v, w.def.kind === 'shotgun', w.def.kind === 'pistol');
  }

  muzzleWorld() {
    const m = this.w.model.userData.muzzle;
    const p = new THREE.Vector3();
    m.getWorldPosition(p); // in viewmodel camera space (camera at origin)
    return this.player.camera.localToWorld(p);
  }
  ejectWorld() {
    const m = this.w.model.userData.eject;
    if (!m) return null;
    const p = new THREE.Vector3(); m.getWorldPosition(p);
    return this.player.camera.localToWorld(p.multiplyScalar(1));
  }

  throwGrenade() {
    const g = this.gadgets;
    const kind = g.frag > 0 ? 'frag' : g.smoke > 0 ? 'smoke' : null;
    if (!kind || this.throwCD > 0 || this.state === 'switchOut') return;
    g[kind]--;
    this.throwCD = 1.0;
    this._setState('throw', 0.7);
    this.ctx.audio.play('pin', { volume: 0.6 });
    setTimeout(() => {
      const P = this.player;
      const dir = P.forward.clone(); dir.y += 0.18; dir.normalize();
      this.ctx.throwables.throw(kind, P.camera.position.clone().addScaledVector(dir, 0.5), dir.multiplyScalar(17).add(P.vel));
      this.ctx.audio.play('throw', { volume: 0.6 });
      if (kind === 'frag' && Math.random() < 0.75) this.ctx.audio.playVoice('wr.frag');
    }, 280);
  }

  useGadget(key) {
    const g = this.gadgets, P = this.player, T = this.ctx.throwables;
    if (key === 'q') {
      if (g.pulse > 0) { g.pulse--; const dir = P.forward.clone(); dir.y += 0.06; T.throw('pulse', P.camera.position.clone().addScaledVector(dir, 0.5), dir.normalize().multiplyScalar(32)); this.ctx.audio.play('throw', { volume: 0.4, rate: 1.6 }); this._setState('throw', 0.45); }
      else if (g.claymore > 0) { if (T.placeClaymore(P)) { g.claymore--; this._setState('throw', 0.8); } }
      else if (g.smoke > 0 && g.frag > 0) { /* assault has none */ }
    } else if (key === 'x') {
      if (g.ammoCrate > 0) { if (T.placeAmmoCrate(P)) { g.ammoCrate--; this._setState('throw', 0.8); } }
      else if (g.smoke > 0 && g.pulse !== undefined) { g.smoke--; const dir = P.forward.clone(); dir.y += 0.2; T.throw('smoke', P.camera.position.clone().addScaledVector(dir, 0.5), dir.normalize().multiplyScalar(16)); this._setState('throw', 0.7); }
    }
  }

  // ---------- viewmodel animation ----------
  _animate(dt, input) {
    const P = this.player, w = this.w, def = w.def, model = w.model;
    const ud = model.userData;
    // springs
    this.kickVel += (-this.kick * 260 - this.kickVel * 22) * dt; this.kick += this.kickVel * dt;
    this.kickRotVel += (-this.kickRot * 220 - this.kickRotVel * 20) * dt; this.kickRot += this.kickRotVel * dt;
    // mouse sway lag
    const md = this._lastMouse || { dx: 0, dy: 0 };
    const swayK = lerp(1, 0.15, this.ads);
    // frame-rate independent damped spring; mouse movement is an impulse (the gun lags behind the view)
    const SK = 120, SC = 17;
    this.swayVX += -md.dx * 0.006 * swayK; this.swayVY += md.dy * 0.006 * swayK;
    this.swayVX = clamp(this.swayVX, -0.6, 0.6); this.swayVY = clamp(this.swayVY, -0.6, 0.6);
    this.swayVX += (-this.swayX * SK - this.swayVX * SC) * dt; this.swayVY += (-this.swayY * SK - this.swayVY * SC) * dt;
    this.swayX = clamp(this.swayX + this.swayVX * dt, -0.04, 0.04); this.swayY = clamp(this.swayY + this.swayVY * dt, -0.04, 0.04);
    this._lastMouse = { dx: 0, dy: 0 };
    // breathing sway while ADS (hold breath, Shift by default, to steady scoped rifles)
    const hold = def.holdBreath && this.ads > 0.6 && input.act('holdBreath');
    this.holdBreath = hold ? Math.min(4, this.holdBreath + dt) : Math.max(0, this.holdBreath - dt * 0.5);
    const steady = hold && this.holdBreath < 3.5 ? 0.15 : (this.holdBreath >= 3.5 ? 1.8 : 1);
    const bAmp = (def.kind === 'sniper' ? 0.0035 : 0.0014) * steady * (P.stance === 'prone' ? 0.3 : P.stance === 'crouch' ? 0.6 : 1) * (1 + P.suppression) * (1 + (1 - P.stamina / P.staminaMax) * 1.5);
    const bx = Math.sin(this.time * 0.9) * bAmp + Math.sin(this.time * 2.1) * bAmp * 0.3;
    const by = Math.sin(this.time * 1.4 + 1) * bAmp * 0.8;
    // breathing actually moves the aim when ADS (subtle, learnable)
    if (this.ads > 0.5) { P.yaw += (bx - (this._pbx || 0)) * 0.9; P.pitch += (by - (this._pby || 0)) * 0.9; }
    this._pbx = bx; this._pby = by;
    // poses
    const sight = ud.sight || new THREE.Vector3(0, 0.1, 0.05);
    const isPistol = def.kind === 'pistol';
    const eyeRelief = def.optic === 'scope' ? 0.12 : def.optic === 'lpvo' ? 0.11 : isPistol ? 0.33 : 0.2; // a pistol is held out at arm's length, which is also what keeps its notch narrow
    const hip = isPistol ? new THREE.Vector3(0.15, -0.19, -0.44) : new THREE.Vector3(0.17, -0.205, -0.47);
    const adsPos = new THREE.Vector3(-sight.x, -sight.y, -sight.z - eyeRelief);
    const a = ease(this.ads);
    const pos = hip.clone().lerp(adsPos, a);
    let rx = 0, ry = 0, rz = 0;
    // pose blends ride critically damped springs: they ease in and out, so a sprint ending (or a throw) never pops the gun
    this.sprintPose = spring(this._sprS ??= { x: 0, v: 0 }, P.sprinting && this.state !== 'reload' ? 1 : 0, 13, dt);
    this.lowered = spring(this._lowS ??= { x: 0, v: 0 }, P.healing > 0 || this.state === 'throw' || (P.shifting && this.state !== 'reload') ? 1 : 0, 13, dt);
    const sp = this.sprintPose;
    pos.x += -0.06 * sp; pos.y += -0.05 * sp; rx += -0.35 * sp; ry += 0.75 * sp; rz += 0.25 * sp;
    // state animations
    const t = this.stateDur > 0 ? clamp(this.stateT / this.stateDur, 0, 1) : 0;
    // every frame: animated parts start from their exact rest pose (so an interrupted reload never leaves them offset)
    for (const [o, p, q] of ud.rest) { o.position.copy(p); o.quaternion.copy(q); }
    for (const k of ['round', 'shell', 'magDrop']) if (ud[k]) ud[k].visible = false;
    if (ud.mag) ud.mag.visible = true;
    if (ud.belt) ud.belt.visible = true;
    // reload: the gun is presented in camera space (blended over the base pose) while the support
    // hand works; an interrupted reload (shotgun fired mid-load, weapon switch) fades out instead of popping
    const S = w.reloadScript, R = this._rLast;
    const flex = ud.leftHand.userData.flex;
    flex.fill(0);
    let g = 0;
    if (this.state === 'reload' && S) {
      g = poseReload(S, t, ud, w.reloadChain, _ro) * (1 - a); // shotgun can ADS mid-load
      R.model = model; R.w = g; R.t = 0; R.pos.copy(_ro.pos); R.rot.copy(_ro.rot);
      R.reach = flex[0]; R.carry = flex[1];
      R.hp.copy(ud.leftHand.position); R.hq.copy(ud.leftHand.quaternion);
      // remember whether the magazine was out of the gun, so a cancelled reload doesn't snap it back in view
      R.magOut = !!ud.mag && (!ud.mag.visible || ud.mag.position.distanceToSquared(ud.rest.find(e => e[0] === ud.mag)[1]) > 1e-6);
    } else if (R.model === model && R.w > 0) {
      if (R.magOut) ud.mag.visible = false;
      R.t += dt;
      const f = 1 - ramp(R.t, 0, def.perShell ? 0.34 : 0.26);
      g = R.w * f;
      flex[0] = R.reach * f; flex[1] = R.carry * f;
      ud.leftHand.position.lerp(R.hp, f); ud.leftHand.quaternion.slerp(R.hq, f);
      _ro.pos.copy(R.pos); _ro.rot.copy(R.rot); _ro.kp.set(0, 0, 0); _ro.kr.set(0, 0, 0);
      if (f <= 0) { R.w = 0; R.magOut = false; }
    }
    if (g > 0 || this.state === 'reload') {
      pos.lerp(_ro.pos, g);
      rx = lerp(rx, _ro.rot.x, g); ry = lerp(ry, _ro.rot.y, g); rz = lerp(rz, _ro.rot.z, g);
      if (this.state === 'reload') { pos.add(_ro.kp); rx += _ro.kr.x; ry += _ro.kr.y; rz += _ro.kr.z; }
    }
    // movement bob
    const bob = P.bobAmt * (1 - a * 0.8);
    pos.x += Math.cos(P.bobPhase) * 0.008 * bob * (1 + sp);
    pos.y += -softAbsSin(P.bobPhase) * 0.01 * bob * (1 + sp);
    // sway & kick
    pos.x += this.swayX + bx * 0.6 * (1 - a); pos.y += this.swayY + by * 0.6 * (1 - a); // aiming: the view breathes, and the sights stay on it
    pos.z += this.kick * 0.035 * (1 - a * 0.4);
    rx += this.kickRot * 0.02;
    rz += (Math.random() - 0.5) * this.kickRot * 0.003;
    // tilt with strafe
    rz += P.roll * 1.5 * (1 - a);
    // a lean starts at the hips, so the gun trails the head and then settles canted a touch further over
    rz += (P.leanS.v * 0.018 - P.lean * 0.05) * (1 - a * 0.8); pos.x -= P.leanS.v * 0.0035 * (1 - a * 0.7);
    // prone: propped on the elbows, rolled in off the ground; crawling, the gun rides up across the forearms, side to side
    const lie = P.proneK * (1 - a) * (1 - g), crawl = P.crawlK * lie, elbow = Math.sin(Math.PI * P.crawlT);
    rz += 0.16 * lie + 0.1 * elbow * crawl; pos.y += 0.022 * lie - 0.05 * crawl + 0.02 * Math.abs(elbow) * crawl;
    ry += 0.42 * crawl; rx += -0.1 * crawl; pos.x += (-0.03 + 0.03 * elbow) * crawl;
    const age = this.time - (w.firedAt ?? -Infinity);
    const impulse = poseAction(w, age, this.state, t, input.act('fire'), this.clock.cooldown);
    pos.z += 0.017 * impulse * (1 - a * 0.62);
    rx += 0.045 * impulse * (1 - a * 0.74);
    rz -= 0.013 * impulse * (1 - a);
    if (this.state === 'bolt' && def.kind === 'sniper') {
      const work = ramp(t, 0.08, 0.3) - ramp(t, 0.68, 0.93);
      // Bring the handle inside the right edge of the first-person view.
      rz += 0.16 * work; pos.x -= 0.085 * work; pos.y += 0.025 * work;
    }
    if (this.state === 'switchOut') { rx += -1.0 * ease(t); pos.y -= 0.25 * ease(t); }
    if (this.state === 'switchIn') { rx += -1.0 * (1 - ease(t)); pos.y -= 0.25 * (1 - ease(t)); }
    const low = this.lowered;
    rx += -0.9 * low; pos.y -= 0.22 * low;
    model.position.copy(pos);
    model.rotation.set(rx, ry, rz);
    model.visible = !this.scoped;
    if (w.spent) {
      const extracted = def.kind === 'sniper' ? ud.bolt.position.z >= 0.150
        : age >= (def.kind === 'shotgun' ? 0.034 : ud.feed ? 0.025 : 0.016);
      if (extracted) this._eject(w);
    }
    if (this.state === 'reload' && S) poseDrop(S, t, ud, model, w.reloadSt || (w.reloadSt = {}), P.camera);
    this._aimArms(model, hip);
    // reticle only meaningful while aiming
    if (ud.reticle) ud.reticle.forEach(r => { r.visible = this.ads > 0.6; });
    setScopeAim(this.ads);
    // ADS depth of field (CoD / Battlefield practice for magnified optics): the post pass blurs and dims everything
    // outside the glass, so it needs the ocular's position and radius on screen
    this.scopeMask.w = 0;
    if (ud.ocular && def.optic === 'lpvo' && this.ads > 0.4 && model.visible) {
      model.updateMatrixWorld(true);
      const c = model.localToWorld(this._oc.copy(ud.ocular.center));
      const e = model.localToWorld(this._oe.copy(ud.ocular.center).setY(ud.ocular.center.y + ud.ocular.r));
      c.project(this.cam); e.project(this.cam);
      this.scopeMask.set(c.x * 0.5 + 0.5, c.y * 0.5 + 0.5, Math.abs(e.y - c.y) * 0.5, THREE.MathUtils.smoothstep(this.ads, 0.55, 0.95));
    }
    // muzzle flash
    if (ud.flash) {
      ud.flash.visible = !def.suppressed && age < 0.025;
      if (ud.flash.visible) {
        ud.flash.rotation.z = Math.random() * 2 * Math.PI;
        ud.flash.scale.setScalar((ud.barrel ? 0.7 : 1) * (0.85 + Math.random() * 0.3) * (1 - age * 24));
      }
    }
    // The pistol muzzle is much closer to the glove than a rifle muzzle.
    const peak = def.suppressed ? 0.35 : ud.barrel ? 0.52 : 2.7;
    this.flashLight.intensity = peak * (1 - ramp(age, 0, 0.034));
    this.flashLight.position.copy(ud.muzzle.getWorldPosition(new THREE.Vector3()));
  }

  // Forearms run from the wrist toward an elbow anchor held in camera space (below the view, left
  // elbow left of centre, right elbow right). The anchor follows the gun's translation (hip / ADS)
  // and part of the wrist's travel, so arms always leave through the bottom of the screen however the
  // gun rolls or the hand moves.
  _aimArms(model, hip) {
    const ud = model.userData;
    ud.arms ??= [[ud.rightHand, ELBOW_R], [ud.leftHand, ELBOW_L]].map(([h, A0]) => {
      const [, rp, rq] = ud.rest.find(e => e[0] === h);
      return { h, A0, wr: h.userData.wrist.clone().applyQuaternion(rq).add(rp) };
    });
    model.updateMatrix();
    _iq.copy(model.quaternion).invert();
    for (const A of ud.arms) {
      const h = A.h, arm = h.userData.arm;
      _wm.copy(h.userData.wrist).applyQuaternion(h.quaternion).add(h.position);
      _wc.copy(_wm).applyMatrix4(model.matrix);
      _rc.copy(A.wr).applyMatrix4(model.matrix).sub(_wc).multiplyScalar(-0.3); // 30% of the wrist's travel
      _an.copy(A.A0).add(model.position).sub(hip).add(_rc).sub(_wc).applyQuaternion(_iq).normalize();
      arm.position.copy(_wm);
      arm.quaternion.setFromUnitVectors(_Z, _an);
    }
  }

  feedMouse(dx, dy) { const m = this._lastMouse || (this._lastMouse = { dx: 0, dy: 0 }); m.dx += dx; m.dy += dy; }

  // Mirror world lighting onto the viewmodel in camera space.
  syncLighting(sunDirWorld, sunColor, sunIntensity, hemiSky, hemiGround, hemiI, exposure, envTex, shelter) {
    const inv = this.player.camera.quaternion.clone().invert();
    this.sun.position.copy(sunDirWorld).applyQuaternion(inv).multiplyScalar(5);
    this.sun.color.copy(sunColor);
    this.sun.intensity = sunIntensity * (1 - shelter * 0.85);
    this.hemi.color.copy(hemiSky); this.hemi.groundColor.copy(hemiGround); this.hemi.intensity = hemiI;
    this.hemi.position.set(0, 1, 0).applyQuaternion(inv);
    this.scene.environment = envTex;
    this.scene.environmentIntensity = 0.5 * (1 - shelter * 0.5);
    this.scene.environmentRotation.setFromQuaternion(inv);
    void exposure;
  }
}

// ---------------- throwables & placeables ----------------
export class Throwables {
  constructor(ctx) {
    this.ctx = ctx;
    this.items = [];
    this.claymores = [];
    this.crates = [];
    const grenG = new THREE.SphereGeometry(0.045, 10, 8); grenG.scale(1, 1.25, 1);
    this.geo = { frag: grenG, smoke: new THREE.CylinderGeometry(0.035, 0.035, 0.13, 10), pulse: new THREE.CylinderGeometry(0.01, 0.01, 0.18, 6), green: new THREE.CylinderGeometry(0.035, 0.035, 0.13, 10) };
    this.geo.pulse.rotateX(Math.PI / 2);
    this.mats = {
      frag: new THREE.MeshStandardMaterial({ color: 0x3a4430, roughness: 0.6, metalness: 0.3 }),
      smoke: new THREE.MeshStandardMaterial({ color: 0x7a7a70, roughness: 0.5, metalness: 0.4 }),
      green: new THREE.MeshStandardMaterial({ color: 0x2a6a2a, roughness: 0.5, metalness: 0.4 }),
      pulse: new THREE.MeshStandardMaterial({ color: 0x222222, emissive: new THREE.Color(4, 1.2, 0.2), roughness: 0.4 }),
    };
  }

  /** one of each thing it can put in the world, for the loading screen to draw once */
  standIns() {
    const g = new THREE.Group(), mesh = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; g.add(m); };
    for (const k of Object.keys(this.geo)) mesh(this.geo[k], this.mats[k]);
    mesh(new THREE.BoxGeometry(0.7, 0.42, 0.45), this.ctx.mats.olive);
    mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshStandardMaterial()); g.add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial())); // charges, claymores and their lamps
    return g;
  }

  throw(kind, pos, vel, opts = {}) {
    const mesh = new THREE.Mesh(this.geo[kind], this.mats[kind]);
    mesh.castShadow = true;
    mesh.position.copy(pos);
    this.ctx.scene.add(mesh);
    const it = { kind, mesh, pos: pos.clone(), vel: vel.clone(), t: 0, fuse: kind === 'frag' ? (opts.fuse ?? 3.2) : kind === 'smoke' || kind === 'green' ? 1.4 : 99, stuck: false, bounces: 0, owner: opts.owner || 'player', spin: new THREE.Vector3(Math.random() * 8, Math.random() * 8, Math.random() * 8) };
    this.items.push(it);
    return it;
  }

  placeClaymore(P) {
    const f = P.forward.clone(); f.y = 0; f.normalize();
    const pos = P.pos.clone().addScaledVector(f, 1.2);
    pos.y = this.ctx.physics.groundAt(pos.x, pos.z, P.pos.y + 0.5, 1).y;
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.04), new THREE.MeshStandardMaterial({ color: 0x4a5236, roughness: 0.7 }));
    body.position.y = 0.12; body.castShadow = true; g.add(body);
    for (const s of [-1, 1]) { const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.12), body.material); leg.position.set(s * 0.08, 0.04, 0); leg.rotation.z = s * 0.3; g.add(leg); }
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.008), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 0.2, 0.1) }));
    led.position.set(0.08, 0.19, 0); g.add(led);
    g.position.copy(pos);
    g.rotation.y = Math.atan2(f.x, f.z);
    this.ctx.scene.add(g);
    this.claymores.push({ group: g, pos, dir: f, armed: 1.5, led });
    this.ctx.audio.play('pin', { volume: 0.5, rate: 0.7 });
    this.ctx.hud?.toast('Claymore armed');
    return true;
  }

  placeAmmoCrate(P) {
    const f = P.forward.clone(); f.y = 0; f.normalize();
    const pos = P.pos.clone().addScaledVector(f, 1.3);
    pos.y = this.ctx.physics.groundAt(pos.x, pos.z, P.pos.y + 0.5, 1).y;
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.42, 0.45), this.ctx.mats.olive);
    m.position.copy(pos).add(new THREE.Vector3(0, 0.21, 0));
    m.rotation.y = Math.atan2(f.x, f.z);
    m.castShadow = true;
    this.ctx.scene.add(m);
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.06, 0.47), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.0, 0.2) }));
    band.position.copy(m.position); band.rotation.copy(m.rotation); this.ctx.scene.add(band);
    this.ctx.interactables.push({ kind: 'ammoCrate', pos: m.position.clone(), radius: 2.0, uses: 99, prompt: 'Resupply Ammo', time: 0.8 });
    this.ctx.audio.play('land', { volume: 0.5 });
    this.ctx.hud?.toast('Ammo crate deployed');
    return true;
  }

  update(dt) {
    const ctx = this.ctx;
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      it.t += dt;
      if (!it.stuck) {
        const steps = 3, h = dt / steps;
        for (let s = 0; s < steps; s++) {
          it.vel.y -= 9.8 * h;
          const d = it.vel.clone().multiplyScalar(h);
          const L = d.length();
          if (L > 1e-5) {
            const hit = ctx.physics.raycast(it.pos, d.clone().divideScalar(L), L + 0.05);
            if (hit) {
              if (it.kind === 'pulse') { it.pos.copy(hit.point); it.stuck = true; ctx.audio.play3D('bounce', it.pos, { volume: 0.4, rate: 1.6 }); break; }
              const n = hit.normal;
              it.pos.copy(hit.point).addScaledVector(n, 0.05);
              const vn = n.clone().multiplyScalar(it.vel.dot(n));
              it.vel.sub(vn.multiplyScalar(1.45)).multiplyScalar(0.55);
              if (it.vel.length() > 1.5) ctx.audio.play3D('bounce', it.pos, { volume: 0.5 });
              it.bounces++;
              if (it.vel.length() < 0.6 && n.y > 0.5) { it.vel.set(0, 0, 0); it.rest = true; }
              continue;
            }
            it.pos.add(d);
          }
        }
        it.mesh.position.copy(it.pos);
        if (!it.rest) it.mesh.rotation.x += it.spin.x * dt, it.mesh.rotation.y += it.spin.y * dt;
      }
      if (it.kind === 'frag' && it.t >= it.fuse) { this.explode(it.pos, it.owner); this._remove(i--); continue; }
      if ((it.kind === 'smoke' || it.kind === 'green') && it.t >= it.fuse && !it.smoke) {
        it.smoke = ctx.fx.addSmoke(it.pos, it.kind === 'green' ? new THREE.Color(0.36, 0.62, 0.36) : new THREE.Color(0.55, 0.56, 0.58), it.kind === 'green' ? 40 : 24, it.kind === 'green' ? 12 : 10);
        ctx.audio.play3D('smokePop', it.pos, { volume: 0.7 });
        it.hiss = ctx.audio.loop('hissLoop', { pos: it.pos, volume: 0.4, ref: 3 });
        ctx.events.emit('smoke', { pos: it.pos.clone(), kind: it.kind });
      }
      if (it.smoke && it.t > it.fuse + (it.kind === 'green' ? 40 : 24)) { it.hiss?.stop(); this._remove(i--); continue; }
      if (it.kind === 'pulse' && it.stuck) {
        it.pulseT = (it.pulseT ?? 0) - dt;
        if (it.pulseT <= 0 && it.t < 11) {
          it.pulseT = 1.6;
          ctx.audio.play3D('beep', it.pos, { volume: 0.6, rate: 0.8, maxDist: 60 });
          ctx.ai?.reveal(it.pos, 32, 2.2);
          ctx.hud?.pulse(it.pos);
        }
        if (it.t > 12) { this._remove(i--); continue; }
      }
    }
    // claymores
    for (let i = 0; i < this.claymores.length; i++) {
      const c = this.claymores[i];
      c.armed -= dt;
      c.led.visible = (performance.now() % 800) < 120;
      if (c.armed > 0) continue;
      const e = ctx.ai?.findInCone(c.pos, c.dir, 4.2, 0.55);
      if (e) {
        ctx.fx.explosion(c.pos.clone().add(new THREE.Vector3(0, 0.2, 0)), 0.9);
        ctx.audio.play3D('explosion', c.pos, { volume: 1.1, reverb: 0.9, maxDist: 600, absorb: 300 });
        ctx.ai.explosionDamage(c.pos.clone().addScaledVector(c.dir, 1.5), 7, 160, 'player', c.dir);
        ctx.events.emit('noise', { pos: c.pos.clone(), radius: 200, kind: 'explosion' });
        ctx.scene.remove(c.group);
        this.claymores.splice(i--, 1);
      }
    }
  }

  explode(pos, owner = 'player') {
    const ctx = this.ctx;
    ctx.fx.explosion(pos, 1);
    ctx.audio.play3D('explosion', pos, { volume: 1.2, reverb: 1.0, maxDist: 800, absorb: 300 });
    ctx.events.emit('noise', { pos: pos.clone(), radius: 220, kind: 'explosion' });
    ctx.ai?.explosionDamage(pos, 9, 150, owner);
    const P = ctx.player;
    const d = P.camera.position.distanceTo(pos);
    if (d < 9) {
      const blocked = ctx.physics.segmentBlocked(pos.clone().add(new THREE.Vector3(0, 0.3, 0)), P.camera.position, { noTerrain: false });
      const dmg = 150 * Math.pow(1 - d / 9, 1.6) * (blocked ? 0.25 : 1) * (P.stance === 'prone' && d > 2.5 ? 0.6 : 1); // flat on the ground, most of it goes over you
      if (dmg > 1) P.takeDamage(dmg, pos, 'torso');
    }
    if (d < 30) { P.shake(Math.max(0, 1 - d / 30) * 0.9); ctx.hearingLoss = Math.max(ctx.hearingLoss || 0, Math.max(0, 1 - d / 20)); }
  }

  _remove(i) {
    const it = this.items[i];
    this.ctx.scene.remove(it.mesh);
    this.items.splice(i, 1);
  }
}
