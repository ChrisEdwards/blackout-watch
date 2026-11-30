// Weapon handling: viewmodel scene, ADS with optics + variable zoom, learnable recoil, breathing sway,
// procedural reload / bolt / switch animations, muzzle flash, brass ejection, gadgets & grenades.
import * as THREE from 'three';
import { WEAPONS, recoilKick } from '../rules/rules.js';
import { buildWeaponModel, initWeaponMaterials } from './models.js';
import { damp, clamp, lerp } from '../core/noise.js';

const DEG = Math.PI / 180;
const ease = t => t * t * (3 - 2 * t);
const bump = (t, a, b) => (t <= a || t >= b ? 0 : Math.sin(((t - a) / (b - a)) * Math.PI));
const ramp = (t, a, b) => ease(clamp((t - a) / (b - a), 0, 1));
const V = (x, y, z) => new THREE.Vector3(x, y, z);
// piecewise eased keyframes: K = [[t, Vector3], ...] sorted by t
function track(t, K, out) {
  if (t <= K[0][0]) return out.copy(K[0][1]);
  for (let i = 1; i < K.length; i++) {
    if (t <= K[i][0]) return out.copy(K[i - 1][1]).lerp(K[i][1], ease((t - K[i - 1][0]) / Math.max(1e-6, K[i][0] - K[i - 1][0])));
  }
  return out.copy(K[K.length - 1][1]);
}
const _hp = new THREE.Vector3(), _hr = new THREE.Vector3(), _mo = new THREE.Vector3();

export class WeaponSystem {
  constructor(ctx, player, cls, primaryId) {
    this.ctx = ctx; this.player = player; this.cls = cls;
    initWeaponMaterials(ctx.tex);
    this.scene = new THREE.Scene();
    this.cam = new THREE.PerspectiveCamera(56, innerWidth / innerHeight, 0.01, 10);
    this.hemi = new THREE.HemisphereLight(0x8090b0, 0x302820, 0.6);
    this.sun = new THREE.DirectionalLight(0xffb070, 2);
    this.flashLight = new THREE.PointLight(0xffa040, 0, 3, 2);
    this.flashLight.position.set(0.1, 0.0, -0.7);
    this.fill = new THREE.PointLight(0xffc890, 0, 6, 2);
    this.rim = new THREE.DirectionalLight(0x9fb4d8, 0.9);
    this.rim.position.set(-1, 1.2, 0.6);
    this.scene.add(this.hemi, this.sun, this.flashLight, this.fill, this.rim);
    this.root = new THREE.Group();
    this.scene.add(this.root);
    const ids = [primaryId, cls.secondary];
    this.weapons = ids.map(id => {
      const def = WEAPONS[id];
      const model = buildWeaponModel(def.model);
      model.visible = false;
      this.root.add(model);
      return { def, model, mag: def.mag, reserve: def.reserve, mode: 0, shots: 0, chambered: true, zoomIdx: 0 };
    });
    this.cur = 0;
    this.weapons[0].model.visible = true;
    this.state = 'idle'; this.stateT = 0; this.stateDur = 0;
    this.ads = 0; this.adsZoom = 1;
    this.lastShot = -10; this.cooldown = 0;
    this.triggerHeld = false;
    this.kick = 0; this.kickRot = 0; this.kickVel = 0; this.kickRotVel = 0;
    this.swayX = 0; this.swayY = 0; this.swayVX = 0; this.swayVY = 0;
    this.breath = 0; this.holdBreath = 0;
    this.sprintPose = 0; this.lowered = 0;
    this.flashT = 0;
    this.recoverTimer = 0;
    this.scoped = false;
    this.gadgets = { ...cls.gadgets };
    this.throwCD = 0;
    this.time = 0;
    this.shotsFired = 0; this.shotsHit = 0;
    this.spreadBloom = 0;
    ctx.events.on('playerHitEnemy', () => { this.shotsHit++; });
  }

  get w() { return this.weapons[this.cur]; }
  get def() { return this.w.def; }

  resize(a) { this.cam.aspect = a; this.cam.updateProjectionMatrix(); }

  refill() {
    for (const w of this.weapons) { w.reserve = w.def.reserve; }
    this.gadgets = { ...this.cls.gadgets };
  }

  _setState(s, dur) { this.state = s; this.stateT = 0; this.stateDur = dur; }

  update(dt, input, blocked) {
    this.time += dt;
    const P = this.player, w = this.w, def = w.def, ctx = this.ctx;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.throwCD = Math.max(0, this.throwCD - dt);
    const canAct = !blocked && P.alive && P.healing === 0;
    // ---- state machine ----
    this.stateT += dt;
    if (this.state === 'reload') this._updateReload(dt);
    else if (this.state === 'switchOut' && this.stateT >= this.stateDur) {
      w.model.visible = false;
      this.cur = this.nextIdx; this.w.model.visible = true;
      this._setState('switchIn', 0.32);
    } else if (this.state !== 'idle' && this.state !== 'reload' && this.stateT >= this.stateDur) {
      if (this.state === 'bolt') { this.w.chambered = true; }
      this._setState('idle', 0);
    }
    // ---- input ----
    if (canAct) {
      if ((input.hit('Digit1') || input.hit('Digit2')) && this.state !== 'switchOut') {
        const idx = input.hit('Digit1') ? 0 : 1;
        if (idx !== this.cur) this.switchTo(idx);
      }
      const wheel = this._wheel || 0; this._wheel = 0;
      if (wheel !== 0) {
        if (this.ads > 0.5 && def.zoom.length > 1) {
          w.zoomIdx = clamp(w.zoomIdx + (wheel < 0 ? 1 : -1), 0, def.zoom.length - 1);
          ctx.audio.play('uiClick', { volume: 0.4 });
        } else if (this.state === 'idle' || this.state === 'bolt') this.switchTo(1 - this.cur);
      }
      if (input.hit('KeyR')) this.reload();
      if (input.hit('KeyB') && def.modes.length > 1) { w.mode = (w.mode + 1) % def.modes.length; ctx.audio.play('dryFire', { volume: 0.5 }); ctx.hud?.toast(def.modes[w.mode].toUpperCase()); }
      if (input.hit('KeyG')) this.throwGrenade();
      if (input.hit('KeyQ')) this.useGadget('q');
      if (input.hit('KeyX')) this.useGadget('x');
    }
    const wantAds = canAct && input.mouseDown(2) && !P.sprinting && this.state !== 'switchOut' && this.state !== 'throw' && !(this.state === 'reload' && def.kind !== 'shotgun');
    const adsTime = def.adsTime / (this.cls.move.ads || 1);
    this.ads = clamp(this.ads + (wantAds ? 1 : -1) * dt / adsTime, 0, 1);
    const zoom = def.zoom[Math.min(w.zoomIdx, def.zoom.length - 1)];
    this.adsZoom = zoom;
    P.ads = ease(this.ads); P.adsZoom = zoom;
    this.scoped = def.optic === 'scope' && this.ads > 0.92;
    // ---- firing ----
    const trigger = canAct && input.mouseDown(0);
    const trigHit = canAct && input.mouseHit(0);
    const mode = def.modes[w.mode];
    if (P.sprinting && trigHit) P.sprinting = false;
    if (trigger && (this.state === 'idle' || (this.state === 'reload' && def.perShell && w.mag > 0)) && this.cooldown <= 0 && !P.sprinting) {
      if (this.state === 'reload') this._setState('idle', 0);
      const auto = mode === 'auto';
      if (auto || trigHit) {
        if (w.mag > 0 && (mode !== 'bolt' || w.chambered)) this._fire();
        else if (trigHit) { ctx.audio.play('dryFire', { volume: 0.6 }); if (w.mag === 0) this.reload(); }
      }
    }
    if (!trigger) {
      if (w.shots > 0) this.recoverTimer += dt;
      if (this.recoverTimer > 0.08) { P.recover(def.recoil.recover, dt); if (this.recoverTimer > 0.6) { w.shots = 0; P.recoilPitch = 0; P.recoilYaw = 0; } }
    } else this.recoverTimer = 0;
    this.spreadBloom = Math.max(0, this.spreadBloom - dt * 3);
    this._animate(dt, input);
  }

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
    w.reloadCue = 0; w.reloadChain = false;
    w.reloadScript = this._reloadScript(w);
  }

  _updateReload() {
    const w = this.w, def = w.def, t = this.stateT / this.stateDur, au = this.ctx.audio;
    // sound cues at the animation's phase points, each fired once per reload (or per shell)
    const S = w.reloadScript || (w.reloadScript = this._reloadScript(w));
    while (w.reloadCue < S.cues.length && t >= S.cues[w.reloadCue][0]) {
      const [, name, o] = S.cues[w.reloadCue++];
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

  // Reload choreography per weapon model: sound cues + a pose function driven by normalized t.
  // Positions are in weapon-local space (-z muzzle, +y up, +z toward the player).
  _reloadScript(w) {
    const def = w.def, ud = w.model.userData, kind = ud.kind, E = !!w.reloadEmpty;
    const rest = o => ud.rest.find(e => e[0] === o);
    const [, H0, HR0e] = rest(ud.leftHand), HR0 = V(HR0e.x, HR0e.y, HR0e.z);
    const M0 = ud.mag ? rest(ud.mag)[1] : V(0, 0, 0);
    const need = Math.max(1, Math.min(def.mag - w.mag, w.reserve, 5));
    const key = kind + (E ? 'E' : '') + need;
    ud.scripts ??= {};
    if (ud.scripts[key]) return ud.scripts[key];
    let S;
    // shared magazine choreography: hand to mag -> mag drops -> hand fetches new mag -> insert + seat
    const magSwap = o => {
      const HM = o.HM, pouch = HM.clone().add(o.pouch), below = HM.clone().addScaledVector(o.dir, o.insert);
      const hand = [[0, H0], [o.grab, HM], [o.drop, HM], [o.gone, pouch], [o.fetch, pouch], [o.align, below], [o.seat, HM.clone().addScaledVector(o.dir, -0.006)], [o.seat + 0.04, HM]];
      const handRot = [[0, HR0], [o.grab, o.HMR], [o.drop, o.HMR], [o.gone, o.HMR.clone().add(V(0.4, 0, 0))], [o.fetch, o.HMR.clone().add(V(0.4, 0, 0))], [o.align, o.HMR], [o.seat + 0.04, o.HMR]];
      const mag = (t, m) => {
        if (t >= o.drop && t < o.fetch) { // released: falls away with gravity, hidden once off-screen
          const s = clamp((t - o.drop) / (o.gone - o.drop), 0, 1);
          m.position.addScaledVector(o.dir, 0.5 * s * s); m.position.x += o.fall.x * s; m.position.z += o.fall.z * s;
          m.rotation.x += o.spin.x * s; m.rotation.z += o.spin.z * s;
          m.visible = s < 1;
        } else if (t >= o.fetch && t < o.seat + 0.04) { // new mag rides in the hand, angled, then straightens as it seats
          m.position.add(_mo.copy(_hp).sub(HM));
          m.rotation.x += o.tiltIn * (1 - ramp(t, o.fetch, o.align));
        }
      };
      return { hand, handRot, mag };
    };
    if (kind === 'mk18' || kind === 'm4') {
      const HM = V(M0.x - 0.032, M0.y - 0.075, M0.z - 0.005), HMR = V(0.25, 0.15, -0.15);
      const sw = magSwap({ HM, HMR, dir: V(0, -1, 0), pouch: V(-0.06, -0.34, 0.1), insert: 0.08, fall: V(0, 0, 0.05), spin: V(0.7, 0, 0.3), tiltIn: 0.4, grab: 0.15, drop: 0.21, gone: 0.39, fetch: 0.44, align: 0.56, seat: 0.63 });
      const CH = V(-0.03, 0.06, 0.115), CHR = V(1.25, -0.5, 0.2);
      if (E) { sw.hand.push([0.76, CH], [0.81, CH.clone().add(V(0, 0, 0.075))], [0.835, CH.clone().add(V(0, 0, 0.075))], [0.95, H0]); sw.handRot.push([0.76, CHR], [0.835, CHR], [0.95, HR0]); }
      else { sw.hand.push([0.84, H0]); sw.handRot.push([0.84, HR0]); }
      const chg = [[0.76, V(0, 0, 0)], [0.81, V(0, 0, 0.075)], [0.835, V(0, 0, 0.075)], [0.85, V(0, 0, 0)]];
      S = {
        cues: [[0.21, 'magOut'], [0.625, 'magIn', { volume: 0.9 }], ...(E ? [[0.8, 'dryFire', { volume: 0.5, rate: 0.6 }], [0.84, 'boltRelease', { volume: 0.85 }]] : [])],
        gun: { pos: V(-0.1, 0.09, -0.06), rot: V(0.05, 0.2, -0.4), out: E ? 0.86 : 0.78, seat: 0.63 },
        anim: (t, u) => { track(t, sw.hand, _hp); track(t, sw.handRot, _hr); sw.mag(t, u.mag); if (E && u.charge) u.charge.position.add(track(t, chg, _mo)); },
      };
    } else if (kind === 'm249') {
      const C = rest(ud.cover)[1], OPEN = 0.95;
      const CTc = V(-0.02, C.y + 0.02, C.z - 0.19), CTo = V(-0.02, C.y + 0.2 * Math.sin(OPEN) + 0.02, C.z - 0.2 * Math.cos(OPEN));
      const HM = V(M0.x - 0.05, M0.y - 0.035, M0.z), HMR = V(0.2, 0.2, -0.4);
      const sw = magSwap({ HM, HMR, dir: V(0, -1, 0), pouch: V(-0.06, -0.32, 0.1), insert: 0.09, fall: V(-0.05, 0, 0.04), spin: V(0.3, 0, 0.6), tiltIn: 0.3, grab: 0.26, drop: 0.31, gone: 0.46, fetch: 0.5, align: 0.62, seat: 0.67 });
      // hand opens the feed cover first, then the box swap, then lays the belt and slams the cover
      const CR = V(-0.3, -0.6, -0.8);
      sw.hand.splice(1, 0, [0.08, CTc], [0.18, CTo]); sw.handRot.splice(1, 0, [0.08, CR], [0.18, CR]);
      const tray = V(-0.01, C.y + 0.03, C.z - 0.12);
      sw.hand.push([0.76, tray], [0.79, tray.clone().add(V(0.0, 0, -0.04))], [0.83, CTo], [0.88, CTc], [0.97, H0]);
      sw.handRot.push([0.76, CR], [0.88, CR], [0.97, HR0]);
      const cov = [[0.08, V(0, 0, 0)], [0.18, V(OPEN, 0, 0)], [0.83, V(OPEN, 0, 0)], [0.88, V(0, 0, 0)]];
      S = {
        cues: [[0.1, 'lmgCover', { volume: 0.6 }], [0.31, 'magOut'], [0.665, 'magIn', { volume: 0.9 }], [0.875, 'lmgCover', { volume: 0.85 }]],
        gun: { pos: V(-0.08, 0.13, -0.05), rot: V(0.05, 0.25, -0.45), out: 0.86, seat: 0.67 },
        anim: (t, u) => { track(t, sw.hand, _hp); track(t, sw.handRot, _hr); sw.mag(t, u.mag); u.cover.rotation.x += track(t, cov, _mo).x; if (t > 0.88) u.cover.rotation.x -= 0.12 * bump(t, 0.88, 0.94); },
      };
    } else if (kind === 'm24') {
      // internal magazine: open bolt, thumb rounds in one at a time through the port, close bolt
      const P = V(-0.045, 0.1, 0.035), Pin = V(-0.015, 0.072, 0.035), PR = V(1.1, -0.5, 0.1);
      const hand = [[0, H0], [0.2, V(-0.08, -0.3, 0.05)], [0.24, P]], handRot = [[0, HR0], [0.2, PR], [0.24, PR]];
      const cues = [[0.05, 'boltRelease', { volume: 0.6, rate: 0.8 }]];
      const win = (0.8 - 0.26) / need, pushes = [];
      for (let i = 0; i < need; i++) {
        const ts = 0.26 + i * win;
        hand.push([ts + win * 0.5, Pin], [ts + win, P]); pushes.push(ts + win * 0.5);
        cues.push([ts + win * 0.5, 'shellLoad', { volume: 0.55, rate: 1.35 }]);
      }
      hand.push([0.92, H0]); handRot.push([0.8, PR], [0.92, HR0]);
      cues.push([0.88, 'boltRelease', { volume: 0.8 }]);
      S = {
        cues,
        gun: { pos: V(-0.1, 0.1, -0.04), rot: V(0.08, 0.25, -0.4), out: 0.85, seat: -1 },
        anim: (t, u) => {
          track(t, hand, _hp); track(t, handRot, _hr);
          const open = ramp(t, 0.03, 0.09) * (1 - ramp(t, 0.89, 0.93)), back = ramp(t, 0.09, 0.15) * (1 - ramp(t, 0.84, 0.89));
          u.bolt.rotation.z += 1.2 * open; u.bolt.position.z += 0.07 * back;
          u.handItem.visible = t > 0.22 && t < 0.8 && !pushes.some(p => t > p - win * 0.06 && t < p + win * 0.3);
        },
      };
    } else if (def.perShell) {
      // shotgun: per-shell cycle (this script runs once per shell); the gun stays rolled between shells
      const PB = V(-0.02, -0.22, 0.12), Pin = V(-0.01, -0.06, 0.03), Pl = V(-0.012, -0.085, 0.085), PR = V(-0.5, 0.1, 0.4);
      const first = [[0, H0], [0.4, Pl], [0.62, Pin], [1, PB]], chain = [[0, PB], [0.4, Pl], [0.62, Pin], [1, PB]];
      const rot0 = [[0, HR0], [0.4, PR], [1, PR]], rotC = [[0, PR], [1, PR]];
      S = {
        cues: [[0.6, 'shellLoad', { volume: 0.7 }]],
        gun: { pos: V(-0.08, 0.13, -0.04), rot: V(0.2, 0.25, -0.6), shotgun: true, seat: 0.62 },
        anim: (t, u, chained) => {
          track(t, chained ? chain : first, _hp); track(t, chained ? rotC : rot0, _hr);
          u.handItem.visible = t < 0.6;
        },
        PB, PR,
      };
    } else {
      // pistols: support hand leaves the grip, mag drops out of the grip, new mag pushed in, slide released if empty
      const D = V(0, -0.95, 0.31).normalize();
      const HM = V(M0.x - 0.004, M0.y - 0.04, M0.z + 0.015), HMR = V(-0.2, -0.3, 0.3);
      const sw = magSwap({ HM, HMR, dir: D, pouch: V(-0.08, -0.26, 0.08), insert: 0.08, fall: V(0, 0, 0.02), spin: V(-0.3, 0, 0.3), tiltIn: -0.25, grab: 0.1, drop: 0.14, gone: 0.34, fetch: 0.42, align: 0.55, seat: 0.62 });
      sw.hand[1][1] = H0.clone().add(V(-0.07, -0.05, 0.03)); // hand moves off the grip (mag button press)
      const SL = V(-0.01, 0.1, -0.01), SLR = V(1.0, -0.5, 0.1);
      if (E) { sw.hand.push([0.73, SL], [0.79, SL.clone().add(V(0, 0, 0.045))], [0.81, SL.clone().add(V(0, 0, 0.045))], [0.93, H0]); sw.handRot.push([0.73, SLR], [0.81, SLR], [0.93, HR0]); }
      else { sw.hand.push([0.8, H0]); sw.handRot.push([0.8, HR0]); }
      const sl = [[0, V(0, 0, 0.03)], [0.73, V(0, 0, 0.03)], [0.79, V(0, 0, 0.05)], [0.81, V(0, 0, 0.05)], [0.825, V(0, 0, 0)]];
      S = {
        cues: [[0.14, 'magOut', { volume: 0.6, rate: 1.15 }], [0.615, 'magIn', { volume: 0.8, rate: 1.15 }], ...(E ? [[0.815, 'boltRelease', { volume: 0.8, rate: 1.1 }]] : [])],
        gun: { pos: V(-0.12, 0.17, -0.04), rot: V(0.45, 0.25, -0.5), out: E ? 0.84 : 0.74, seat: 0.62 },
        anim: (t, u) => { track(t, sw.hand, _hp); track(t, sw.handRot, _hr); sw.mag(t, u.mag); if (E) u.bolt.position.add(track(t, sl, _mo)); },
      };
    }
    return (ud.scripts[key] = S);
  }

  _fire() {
    const ctx = this.ctx, P = this.player, w = this.w, def = w.def;
    w.mag--; w.shots++;
    this.shotsFired++;
    this.cooldown = 60 / def.rpm;
    if (def.modes[0] === 'bolt') { w.chambered = false; this._setState('bolt', 60 / def.rpm); ctx.audio.play('boltCycle', { volume: 0.7, delay: 0.25 }); }
    P.lastShotTime = this.time;
    // aim direction with hip spread (no random bloom while ADS)
    const cam = P.camera;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    const moving = Math.min(1, P.speed / 5);
    const hipSpread = def.hipSpread * (1 + moving * 0.8) * (P.stance === 'crouch' ? 0.7 : 1) * (P.onGround ? 1 : 2) + this.spreadBloom;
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
    const stab = (P.stance === 'crouch' ? 0.78 : 1) * (def.bipod && P.stance === 'crouch' && this.ads > 0.5 ? 0.5 : 1) * lerp(1, 0.8, this.ads);
    P.addRecoil(k.v * stab, k.h * stab);
    this.kickVel += def.kind === 'sniper' || def.kind === 'shotgun' ? 2.4 : 0.9;
    this.kickRotVel += def.kind === 'sniper' || def.kind === 'shotgun' ? 9 : 3 + Math.random();
    P.shake(def.kind === 'sniper' || def.kind === 'shotgun' ? 0.22 : 0.05);
    // audio
    ctx.audio.play(def.sound, { volume: def.suppressed ? 0.55 : 0.95, reverb: def.suppressed ? 0.25 : 0.85, vary: 0.03 });
    // AI hears it
    ctx.events.emit('noise', { pos: P.pos.clone(), radius: (def.suppressed ? 28 : 170) * ctx.weather.hearing, kind: 'shot', player: true });
    ctx.events.emit('playerFired', { def });
    // flash + light
    this.flashT = def.suppressed ? 0 : 0.045;
    this.flashLight.intensity = def.suppressed ? 0.6 : 4;
    ctx.fx.muzzle(muzzle, fwd, def.kind === 'pistol' ? 0.6 : def.kind === 'shotgun' ? 1.5 : 1, def.suppressed, false); // no muzzle smoke in the player's own sightline
    // brass
    const ej = this.ejectWorld();
    if (ej && def.modes[0] !== 'bolt') {
      const v = right.clone().multiplyScalar(2.2 + Math.random()).addScaledVector(up, 1.4 + Math.random() * 0.6).addScaledVector(fwd, -0.4).add(P.vel);
      ctx.fx.casings.spawn(ej, v, def.kind === 'shotgun');
    }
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
    // breathing sway while ADS (hold Shift to steady scoped rifles)
    const hold = def.holdBreath && this.ads > 0.6 && input.down('ShiftLeft');
    this.holdBreath = hold ? Math.min(4, this.holdBreath + dt) : Math.max(0, this.holdBreath - dt * 0.5);
    const steady = hold && this.holdBreath < 3.5 ? 0.15 : (this.holdBreath >= 3.5 ? 1.8 : 1);
    const bAmp = (def.kind === 'sniper' ? 0.0035 : 0.0014) * steady * (P.stance === 'crouch' ? 0.6 : 1) * (1 + P.suppression) * (1 + (1 - P.stamina / P.staminaMax) * 1.5);
    const bx = Math.sin(this.time * 0.9) * bAmp + Math.sin(this.time * 2.1) * bAmp * 0.3;
    const by = Math.sin(this.time * 1.4 + 1) * bAmp * 0.8;
    // breathing actually moves the aim when ADS (subtle, learnable)
    if (this.ads > 0.5) { P.yaw += (bx - (this._pbx || 0)) * 0.9; P.pitch += (by - (this._pby || 0)) * 0.9; }
    this._pbx = bx; this._pby = by;
    // poses
    const sight = ud.sight || new THREE.Vector3(0, 0.1, 0.05);
    const isPistol = def.kind === 'pistol';
    const eyeRelief = def.optic === 'scope' ? 0.12 : def.optic === 'lpvo' ? 0.11 : isPistol ? 0.3 : 0.2;
    const hip = isPistol ? new THREE.Vector3(0.15, -0.19, -0.44) : new THREE.Vector3(0.17, -0.205, -0.47);
    const adsPos = new THREE.Vector3(-sight.x, -sight.y, -sight.z - eyeRelief);
    const a = ease(this.ads);
    const pos = hip.clone().lerp(adsPos, a);
    let rx = 0, ry = 0, rz = 0;
    this.sprintPose = damp(this.sprintPose, P.sprinting && this.state !== 'reload' ? 1 : 0, 10, dt);
    this.lowered = damp(this.lowered, P.healing > 0 || this.state === 'throw' ? 1 : 0, 10, dt);
    const sp = this.sprintPose;
    pos.x += -0.06 * sp; pos.y += -0.05 * sp; rx += -0.35 * sp; ry += 0.75 * sp; rz += 0.25 * sp;
    // movement bob
    const bob = P.bobAmt * (1 - a * 0.8);
    pos.x += Math.cos(P.bobPhase) * 0.008 * bob * (1 + sp);
    pos.y += -Math.abs(Math.sin(P.bobPhase)) * 0.01 * bob * (1 + sp);
    // sway & kick
    pos.x += this.swayX + bx * 0.6; pos.y += this.swayY + by * 0.6;
    pos.z += this.kick * 0.035 * (1 - a * 0.4);
    rx += this.kickRot * 0.02;
    rz += (Math.random() - 0.5) * this.kickRot * 0.003;
    // tilt with strafe
    rz += P.roll * 1.5 * (1 - a);
    // state animations
    const t = this.stateDur > 0 ? clamp(this.stateT / this.stateDur, 0, 1) : 0;
    // every frame: animated parts start from their exact rest pose (so an interrupted reload never leaves them offset)
    for (const [o, p, r] of ud.rest) { o.position.copy(p); o.rotation.copy(r); }
    if (ud.mag) ud.mag.visible = true;
    if (ud.handItem) ud.handItem.visible = false;
    const S = w.reloadScript;
    const shotgunOut = this.state === 'bolt' && def.perShell && S?.PB;
    if ((this.state === 'reload' && S) || shotgunOut) {
      const L = ud.leftHand, G = S.gun;
      let g;
      if (shotgunOut) { // after the last shell: hand returns from the loading port, gun rolls back
        g = 1 - ramp(t, 0, 1);
        _hp.copy(S.PB).lerp(L.position, ramp(t, 0, 1)); _hr.copy(S.PR).lerp(_mo.set(L.rotation.x, L.rotation.y, L.rotation.z), ramp(t, 0, 1));
      } else {
        S.anim(t, ud, w.reloadChain);
        g = G.shotgun ? (w.reloadChain ? 1 : ramp(t, 0, 0.3)) : ramp(t, 0, 0.14) * (1 - ramp(t, G.out, 1));
      }
      L.position.copy(_hp); L.rotation.set(_hr.x, _hr.y, _hr.z);
      g *= 1 - a; // shotgun can ADS mid-load
      pos.x += G.pos.x * g; pos.y += G.pos.y * g; pos.z += G.pos.z * g;
      rx += G.rot.x * g; ry += G.rot.y * g; rz += G.rot.z * g;
      if (G.seat > 0 && this.state === 'reload') { const k = bump(t, G.seat - 0.01, G.seat + 0.06); pos.y += 0.014 * k; rx += 0.06 * k; }
    }
    if (this.state === 'bolt' && ud.bolt && def.kind === 'sniper') {
      const b = bump(t, 0.15, 0.85);
      ud.bolt.rotation.z = (ud.boltR0 ??= 0) + 1.2 * Math.min(1, b * 2);
      ud.bolt.position.z = (ud.boltZ0 ??= ud.bolt.position.z) + 0.07 * b;
      rz += -0.08 * b; pos.y -= 0.01 * b;
      if (t > 0.45 && !w.ejected) { w.ejected = true; const ej = this.ejectWorld(); if (ej) this.ctx.fx.casings.spawn(ej, new THREE.Vector3(1.5, 2, 0).applyQuaternion(P.camera.quaternion), false); }
    } else w.ejected = false;
    if (def.kind === 'pistol' && ud.bolt && this.state !== 'reload') {
      ud.boltZ0 ??= ud.bolt.position.z;
      ud.bolt.position.z = ud.boltZ0 + Math.max(0, this.kick) * 0.6 + (w.mag === 0 ? 0.03 : 0);
    }
    if (this.state === 'switchOut') { rx += -1.0 * ease(t); pos.y -= 0.25 * ease(t); }
    if (this.state === 'switchIn') { rx += -1.0 * (1 - ease(t)); pos.y -= 0.25 * (1 - ease(t)); }
    const low = this.lowered;
    rx += -0.9 * low; pos.y -= 0.22 * low;
    model.position.copy(pos);
    model.rotation.set(rx, ry, rz);
    model.visible = !this.scoped;
    // reticle only meaningful while aiming
    if (ud.reticle) ud.reticle.forEach(r => { r.visible = this.ads > 0.6; });
    // muzzle flash
    if (ud.flash) {
      this.flashT -= dt;
      ud.flash.visible = this.flashT > 0;
      if (ud.flash.visible) { ud.flash.rotation.z = Math.random() * 6.28; ud.flash.scale.setScalar(0.7 + Math.random() * 0.6); }
    }
    this.flashLight.intensity = Math.max(0, this.flashLight.intensity - dt * 80);
    this.flashLight.position.copy(ud.muzzle.getWorldPosition(new THREE.Vector3()));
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
    ctx.audio.play3D('explosion', pos, { volume: 1.2, reverb: 1.0, maxDist: 800, absorb: 300, hrtf: true });
    ctx.events.emit('noise', { pos: pos.clone(), radius: 220, kind: 'explosion' });
    ctx.ai?.explosionDamage(pos, 9, 150, owner);
    const P = ctx.player;
    const d = P.camera.position.distanceTo(pos);
    if (d < 9) {
      const blocked = ctx.physics.segmentBlocked(pos.clone().add(new THREE.Vector3(0, 0.3, 0)), P.camera.position, { noTerrain: false });
      const dmg = 150 * Math.pow(1 - d / 9, 1.6) * (blocked ? 0.25 : 1);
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
