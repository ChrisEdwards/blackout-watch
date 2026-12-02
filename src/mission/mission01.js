// Mission 01 "Timberline Blackout": insertion & recon -> optional fuel cache sabotage -> plant the
// Signal Decryption Spike -> 60s hold in an escalating storm -> uphill fog extraction -> green smoke + 20s LZ hold.
import * as THREE from 'three';
import { SITES, ASSAULT_VECTORS, smoothPoly, polyAt, polyLength } from '../world/layout.js';
import { MATCH, SPAWN_SAFETY } from '../rules/rules.js';
import { Helicopter } from './helicopter.js';
import { makePickup } from '../world/structures.js';
import { Comms } from './comms.js';

const v3 = (x, y, z) => new THREE.Vector3(x, y, z);

export class Mission01 {
  constructor(ctx) {
    this.ctx = ctx;
    this.name = 'TIMBERLINE BLACKOUT';
    this.phase = 'insertion';
    this.t = 0;
    this.flags = { tanker: false, spike: false, uploaded: false, smoke: false };
    this.upload = 0;
    this.objectives = [];
    this.checkpoint = null;
    this.stats = { kills: 0, headshots: 0, start: 0 };
    this.heli = new Helicopter(ctx);
    this.timers = [];
    this.comms = new Comms(ctx, this);
    ctx.events.on('enemyKilled', ({ zone, shooter }) => { if (shooter === 'player') { this.stats.kills++; if (zone === 'head') this.stats.headshots++; } });
    ctx.events.on('heliLanded', () => {
      const hot = ctx.ai.alive.some(e => e.pos.distanceTo(ctx.structures.lz) < 60);
      ctx.radio.say(hot ? 'df.fire' : 'df.landed', { priority: true });
      if (hot) ctx.radio.say('df.landed');
      this.boardReady = true;
    });
  }

  radio(id, delay = 0, opts = {}) { this.ctx.radio.say(id, { delay, ...opts }); }
  /** a line on the hostiles' net, from the radio of the hostile nearest the player */
  enemyNet(id, delay = 0) { this.later(delay, () => { const e = this.ctx.ai.barks.nearest(this.ctx.player.pos, 90); if (e) this.ctx.ai.barks.radio(e, id); }); }
  later(t, fn) { this.timers.push({ t: this.t + t, fn }); }

  setObjectives() {
    const T = SITES.terminal, M = SITES.tanker, H = SITES.helipad;
    const o = [];
    if (this.phase === 'insertion') {
      o.push({ id: 'relay', text: 'Neutralize the Comms Relay — plant the Decryption Spike', pos: v3(T.x, T.y ?? 0, T.z), state: 'active' });
      o.push({ id: 'tanker', text: 'OPTIONAL: Sabotage the Fuel Cache at the Lumber Mill', pos: this.ctx.structures.tanker.plantPos.clone(), state: this.flags.tanker ? 'done' : 'optional' });
    } else if (this.phase === 'hold') {
      o.push({ id: 'hold', text: 'Defend the terminal until the upload completes', pos: v3(T.x, T.y ?? 0, T.z), state: 'active', progress: true });
    } else if (this.phase === 'extract') {
      o.push({ id: 'lz', text: 'Push uphill to the Southern Helipad', pos: this.ctx.structures.lz.clone(), state: 'active' });
    } else if (this.phase === 'lz') {
      o.push({ id: 'lzhold', text: this.flags.smoke ? 'Hold the LZ perimeter until extraction arrives' : 'Pop green smoke on the landing zone', pos: this.ctx.structures.lz.clone(), state: 'active', progress: this.flags.smoke });
    } else if (this.phase === 'board') {
      o.push({ id: 'board', text: 'Board the helicopter', pos: this.heli.group.position.clone(), state: 'active' });
    }
    if (this.phase !== 'insertion' && this.flags.tanker) o.push({ id: 'tanker', text: 'Fuel cache destroyed', state: 'done' });
    this.objectives = o;
    this.ctx.hud.setObjectives(o);
  }

  // ---------------- start / checkpoints ----------------
  start() {
    const ctx = this.ctx;
    this.phase = 'insertion';
    this.t = 0; this.stats.start = ctx.time;
    ctx.weather.set('overcast', 0.01, false);
    ctx.weather.timer = 150;
    const I = SITES.insertion;
    ctx.player.spawn(I.x, I.z - 1, 0.25);
    this._spawnInitial();
    // the overlook is a safe area: nobody patrols near it, and nobody can make Wraith out there
    ctx.ai.enforceClearance(I, SPAWN_SAFETY.insertionClear);
    ctx.ai.startSafeArea(I);
    this._addInteractables();
    this.setObjectives();
  }

  /** control starts (after the briefing flyover, src/mission/briefing.js): the brief has been given, so the radio stays quiet */
  beginInsertion() {
    this.t = 0; this.stats.start = this.ctx.time;
    this.ctx.audio.stopMusic(5);
  }

  saveCheckpoint(name) {
    const P = this.ctx.player, W = this.ctx.weapons;
    this.checkpoint = {
      name, phase: this.phase, hp: Math.max(P.hp, 60), meds: P.meds, pos: P.pos.clone(), yaw: P.yaw,
      weapons: W.weapons.map(w => ({ mag: w.mag, reserve: w.reserve })), gadgets: { ...W.gadgets }, flags: { ...this.flags },
    };
    this.ctx.hud.toast('CHECKPOINT');
  }

  restoreCheckpoint() {
    const c = this.checkpoint, ctx = this.ctx;
    if (!c) return false;
    ctx.ai.clear();
    this.timers = [];
    ctx.radio.clear();
    this._stopAlarm();
    const P = ctx.player;
    P.alive = true; P.hp = c.hp; P.meds = c.meds; P.healing = 0; P.damageFlash = 0; P.suppression = 0;
    P.spawn(c.pos.x, c.pos.z, c.yaw);
    ctx.weapons.weapons.forEach((w, i) => { w.mag = c.weapons[i].mag; w.reserve = Math.max(c.weapons[i].reserve, w.def.mag * 2); });
    ctx.weapons.gadgets = { ...c.gadgets };
    this.flags = { ...c.flags };
    this.heli.reset(); this.boardReady = false;
    if (c.phase === 'hold') this._enterHold(true);
    else if (c.phase === 'extract') this._enterExtract(true);
    ctx.ai.shield(); // a beat to get your hands on the gun before anyone opens up
    return true;
  }

  // ---------------- spawns ----------------
  _spawnInitial() {
    const ai = this.ctx.ai, st = this.ctx.structures;
    const pat = (x, z, route, extra = {}) => ({ x, z, route, state: 'patrol', ...extra });
    // lane sentries (every post and waypoint stays SPAWN_SAFETY.insertionClear from the overlook)
    ai.squad([pat(122, 72, [[124, 70], [128, 30], [116, -6], [128, 30]]), pat(126, 66, [[128, 30], [124, 70], [112, 98], [124, 70]])], { tag: 'ridge' });
    ai.squad([pat(2, 78, [[2, 78], [8, 56], [18, 22], [8, 56]]), pat(10, 52, [[8, 56], [2, 78], [8, 56], [18, 22]])], { tag: 'creek' });
    ai.squad([pat(-110, 108, [[-112, 104], [-120, 62], [-112, 104], [-92, 140]]), pat(-96, 136, [[-92, 140], [-112, 104], [-92, 140], [-60, 156]])], { tag: 'road' });
    ai.squad([pat(-30, 96, [[-30, 96], [-14, 84], [-30, 96], [-50, 104]])], { tag: 'scout' });
    // lumber mill guards
    const M = SITES.mill;
    ai.squad([
      pat(M.x + 4, M.z - 4, [[M.x + 4, M.z - 4], [M.x - 10, M.z + 10], [M.x - 20, M.z - 8]]),
      pat(M.x + 10, M.z + 8, [[M.x + 10, M.z + 8], [M.x + 14, M.z - 10], [M.x - 4, M.z + 16]]),
      { x: SITES.tanker.x + 3, z: SITES.tanker.z + 3, state: 'patrol', guard: true, yaw: -1.2 },
      { x: M.x + 13, z: M.z + 13, state: 'patrol', guard: true, yaw: 2.5 },
      { x: M.x - 14, z: M.z - 10, state: 'patrol', guard: true, yaw: 0.6 },
    ], { tag: 'mill' });
    // outpost garrison
    const O = SITES.outpost;
    const cw = st.catwalkY;
    ai.squad([
      { x: O.x - 10, z: O.z - 17.6, y: cw, state: 'patrol', guard: true, yaw: Math.PI },
      { x: O.x + 2, z: O.z - 17.6, y: cw, state: 'patrol', guard: true, yaw: Math.PI },
      { x: st.watchtower.x, z: st.watchtower.z, y: st.watchtower.y, state: 'patrol', guard: true, yaw: Math.PI * 0.75, accuracy: 1.2 },
      pat(O.x - 12, O.z + 4, [[O.x - 12, O.z + 4], [O.x + 12, O.z + 4], [O.x + 12, O.z - 4], [O.x - 12, O.z - 2]]),
      pat(O.x + 14, O.z + 14, [[O.x + 14, O.z + 14], [O.x - 16, O.z + 14], [O.x - 16, O.z - 10]]),
      { x: O.x + 1, z: O.z - 0.5, state: 'patrol', guard: true, yaw: 0 },
      { x: O.x - 25, z: O.z - 4, state: 'patrol', guard: true, yaw: -Math.PI / 2 },
      { x: O.x + 25, z: O.z + 2, state: 'patrol', guard: true, yaw: Math.PI / 2 },
    ], { tag: 'outpost' });
    // tower guards
    const T = SITES.tower;
    ai.squad([{ x: T.x + 6, z: T.z + 8, state: 'patrol', guard: true, yaw: 0.3 }, pat(T.x - 4, T.z + 10, [[T.x - 4, T.z + 10], [T.x + 10, T.z + 30], [T.x - 4, T.z + 10]])], { tag: 'tower' });
  }

  _addInteractables() {
    const ctx = this.ctx, st = ctx.structures;
    ctx.interactables.push({
      kind: 'tanker', pos: st.tanker.plantPos, radius: 2.6, prompt: 'Plant Breaching Charge', time: 2.5,
      enabled: () => !this.flags.tanker && !this.chargeArmed,
      onUse: () => this._armCharge(),
    });
    ctx.interactables.push({
      kind: 'terminal', pos: st.terminal.pos, radius: 2.2, prompt: 'Plant Signal Decryption Spike', time: 4,
      enabled: () => this.phase === 'insertion',
      onUse: () => { this.saveCheckpointPre = true; this._enterHold(false); },
    });
    ctx.interactables.push({
      kind: 'lz', pos: st.lz, radius: 9, prompt: 'Pop Green Extraction Smoke', time: 1,
      enabled: () => this.phase === 'lz' && !this.flags.smoke,
      onUse: () => this._popSmoke(),
    });
    // one boarding point at each cabin door; the helicopter keeps their positions current
    for (const side of [-1, 1]) ctx.interactables.push({
      kind: 'board', pos: this.heli.doorPos[side], radius: 3.2, prompt: 'Board Shadow 2-1', time: 0.5,
      enabled: () => this.boardReady && this.heli.landed,
      onUse: () => this._complete(side),
    });
  }

  _armCharge() {
    const ctx = this.ctx, st = ctx.structures;
    this.chargeArmed = true;
    ctx.audio.play('beep', { volume: 0.7 });
    ctx.hud.toast('CHARGE ARMED — 8 SECONDS. GET CLEAR!');
    ctx.radio.say('wr.charge', { priority: true }).say('ow.charge');
    const charge = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.06), new THREE.MeshStandardMaterial({ color: 0x3a3a2a }));
    charge.position.copy(st.tanker.plantPos);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.015), new THREE.MeshBasicMaterial({ color: new THREE.Color(8, 0.3, 0.2) }));
    led.position.y = 0.07; charge.add(led);
    ctx.scene.add(charge);
    this.charge = { mesh: charge, led, t: 8 };
  }

  _detonateTanker() {
    const ctx = this.ctx, st = ctx.structures;
    const p = st.tanker.pos.clone();
    ctx.scene.remove(this.charge.mesh); this.charge = null;
    ctx.fx.explosion(p, 3.2, { noDecal: false });
    setTimeout(() => ctx.fx.explosion(p.clone().add(v3(-3, 0.5, 1)), 2.2), 250);
    ctx.fx.addFire(p.clone().add(v3(0, -0.6, 0)), 1.6, 600);
    if (ctx.audio.has('explosionBig')) {
      ctx.audio.play3D('explosionBig', p, { volume: 1.7, reverb: 1.0, maxDist: 1200, absorb: 400, hrtf: true });
      ctx.audio.play3D('explosion', p, { volume: 0.8, reverb: 1.0, maxDist: 1200, absorb: 400, rate: 0.8, delay: 0.25 });
    } else {
      ctx.audio.play3D('explosion', p, { volume: 1.6, reverb: 1.2, maxDist: 1200, absorb: 400, rate: 0.7, hrtf: true });
      ctx.audio.play3D('explosion', p, { volume: 1.0, reverb: 1.2, maxDist: 1200, absorb: 400, rate: 0.55, delay: 0.3 });
    }
    st.tanker.fireLoop = ctx.audio.loop('fireLoop', { pos: p, volume: 1.0, ref: 6, reverb: 0.2 });
    // scorch + tilt the wreck
    st.tanker.group.traverse(o => { if (o.isMesh && o.material && o.material.color) { o.material = o.material.clone(); o.material.color.multiplyScalar(0.12); o.material.roughness = 1; } });
    st.tanker.group.rotation.z = 0.12; st.tanker.group.position.y -= 0.3;
    ctx.ai.explosionDamage(p, 14, 260, 'player');
    ctx.events.emit('noise', { pos: p, radius: 230, kind: 'explosion' });
    const P = ctx.player, d = P.pos.distanceTo(p);
    if (d < 14) P.takeDamage(160 * (1 - d / 14), p, 'torso');
    P.shake(Math.max(0, 1 - d / 120));
    this.flags.tanker = true;
    P.meds += 2;
    ctx.weapons.refill();
    this.radio('ow.tanker', 1.2);
    this.enemyNet('hq.mill', 5);
    ctx.hud.toast('FUEL CACHE DESTROYED  ·  +2 MED-POUCHES  ·  AMMO RESUPPLIED', 5);
    this.setObjectives();
  }

  _enterHold(fromCheckpoint) {
    const ctx = this.ctx;
    this.phase = 'hold';
    this.flags.spike = true;
    this.holdT = 0; this.upload = 0; this.waveIdx = 0;
    if (!fromCheckpoint) this.saveCheckpoint('hold');
    ctx.weather.set('rain', fromCheckpoint ? 1 : 9, true);
    this._startAlarm();
    ctx.ai.alertAll(ctx.player.pos);
    this.said = {};
    ctx.radio.say('wr.spike', { priority: true }).say('ow.hold1').say('ow.hold2', { delay: 2.5 });
    this.enemyNet('hq.alert', 2.5);
    ctx.audio.playMusic('hold', { fade: 3 });
    this.waves = [
      { t: 3, vec: 'northwest', n: 3 }, { t: 7, vec: 'northeast', n: 3 },
      { t: 22, vec: 'northwest', n: 3 }, { t: 30, vec: 'northeast', n: 3 },
      { t: 44, vec: 'northwest', n: 2, heavy: true }, { t: 46, vec: 'northeast', n: 2, heavy: true },
    ];
    if (!this.flags.tanker) this.waves.push({ t: 18, convoy: true });
    this.setObjectives();
  }

  _spawnWave(w) {
    const ctx = this.ctx;
    if (w.convoy) { this._startConvoy(); return; }
    if (w.heavy && !this.said?.heavies) { this.said.heavies = true; this.radio('ow.heavies', 1.5); }
    const pts = ASSAULT_VECTORS[w.vec];
    const base = pts[Math.floor(Math.random() * pts.length)];
    const T = SITES.terminal;
    const members = [];
    for (let i = 0; i < w.n; i++) members.push({ x: base.x + (Math.random() - 0.5) * 8, z: base.z + (Math.random() - 0.5) * 8, state: 'combat', heavy: w.heavy, objective: v3(T.x, 0, T.z), grenades: 1 });
    const sq = ctx.ai.squad(members, { tag: 'wave' });
    for (const m of sq.members) m._learn(ctx.player.pos, false);
  }

  _startConvoy() {
    const ctx = this.ctx;
    this.radio('ow.convoy', 0, { priority: true });
    this.enemyNet('hq.convoy', 3);
    const truck = makePickup(ctx.mats, 0x3a4232, false);
    ctx.scene.add(truck);
    const path = smoothPoly(ASSAULT_VECTORS.convoyPath, 3);
    this.convoy = { truck, path, s: 0, L: polyLength(path), sound: ctx.audio.loop('truckLoop', { pos: truck.position, volume: 1.2, ref: 8 }) };
  }

  _updateConvoy(dt) {
    const c = this.convoy, ctx = this.ctx;
    if (!c || c.done) return;
    c.s += dt * 9;
    const p = polyAt(c.path, Math.min(c.s, c.L));
    const y = ctx.terrain.heightAt(p.x, p.z);
    c.truck.position.set(p.x, y, p.z);
    c.truck.rotation.y = Math.atan2(-p.tz, p.tx);
    c.sound.setPos(c.truck.position);
    for (const wh of c.truck.userData.wheels) wh.rotation.y += dt * 20;
    if (c.s >= c.L) {
      c.done = true;
      c.sound.set(0.4, 1);
      const T = SITES.terminal;
      const members = [0, 1, 2, 3].map(i => ({ x: p.x + (i - 1.5) * 1.6, z: p.z + 2.5, state: 'combat', heavy: i < 2, objective: v3(T.x, 0, T.z) }));
      const sq = ctx.ai.squad(members, { tag: 'convoy', exempt: true }); // they climb out of the truck you watched arrive
      for (const m of sq.members) m._learn(ctx.player.pos, false);
      ctx.physics.addBox(p.x, y + 1, p.z, 2.6, 1, 1.05, c.truck.rotation.y, 'metal');
    }
  }

  _startAlarm() {
    const st = this.ctx.structures;
    if (!this.alarm) this.alarm = this.ctx.audio.loop('alarmLoop', { pos: st.alarmPos, volume: 1.4, ref: 10, reverb: 0.6 });
    st.floodlights.forEach(f => { f.power = 1.25; });
  }
  _stopAlarm() { this.alarm?.stop(); this.alarm = null; }

  _enterExtract(fromCheckpoint) {
    const ctx = this.ctx;
    this.phase = 'extract';
    this.flags.uploaded = true;
    if (!fromCheckpoint) this.saveCheckpoint('extract');
    this._stopAlarm();
    ctx.weather.set('fog', fromCheckpoint ? 1 : 22, true);
    ctx.radio.say('ow.extract', { delay: 0.5, priority: true }).say('wr.ack1');
    ctx.audio.playMusic('extract', { fade: 6 });
    this.later(30, () => ctx.radio.chatter(['net.e1', 'net.e2']));
    const H = SITES.helipad;
    // ambushes in the fog along the extraction trail + a pursuit squad
    ctx.ai.squad([{ x: -40, z: 30, state: 'patrol', guard: true, yaw: 2.6 }, { x: -48, z: 38, state: 'patrol', guard: true, yaw: 2.8 }, { x: -34, z: 40, state: 'patrol', guard: true, yaw: 2.4 }], { tag: 'ambush1' });
    ctx.ai.squad([{ x: -62, z: 78, state: 'patrol', guard: true, yaw: 2.9 }, { x: -70, z: 84, state: 'patrol', guard: true, yaw: 3.0 }], { tag: 'ambush2' });
    this.later(12, () => {
      const sq = ctx.ai.squad([{ x: 10, z: -80, state: 'combat' }, { x: 4, z: -84, state: 'combat' }, { x: 16, z: -86, state: 'combat' }], { tag: 'pursuit' });
      for (const m of sq.members) m._learn(ctx.player.pos, false);
      this.radio('ow.pursuit'); this.radio('wr.ack2');
      this.enemyNet('hq.lz', 2);
    });
    void H;
    this.setObjectives();
  }

  _popSmoke() {
    const ctx = this.ctx, lz = ctx.structures.lz;
    this.flags.smoke = true;
    ctx.throwables.throw('green', ctx.player.camera.position.clone(), lz.clone().sub(ctx.player.camera.position).setY(2).normalize().multiplyScalar(6));
    this.lzT = 0;
    ctx.structures.padActive = true;
    ctx.radio.say('wr.smoke', { next: true }).say('df.smoke', { delay: 0.6 });
    this.heli.arrive(lz, MATCH.extractionHold);
    const H = SITES.helipad;
    this.later(3, () => { const sq = ctx.ai.squad([{ x: H.x + 10, z: H.z - 40, state: 'combat' }, { x: H.x + 16, z: H.z - 36, state: 'combat' }, { x: H.x + 4, z: H.z - 42, state: 'combat' }], { tag: 'lz1', objective: lz }); for (const m of sq.members) { m.objective = lz; m._learn(ctx.player.pos, false); } });
    this.later(9, () => { const sq = ctx.ai.squad([{ x: H.x - 38, z: H.z - 6, state: 'combat' }, { x: H.x - 36, z: H.z + 4, state: 'combat', heavy: true }], { tag: 'lz2' }); for (const m of sq.members) { m.objective = lz; m._learn(ctx.player.pos, false); } });
    this.setObjectives();
  }

  _complete(side = 1) {
    if (this.phase === 'complete') return;
    this.phase = 'complete'; // from here Wraith can't be hurt: they're climbing aboard
    this.ctx.hud.setProgress(null);
    this.heli.board(side);
    this.ctx.events.emit('missionComplete', this.summary());
  }

  summary() {
    const ctx = this.ctx, W = ctx.weapons;
    return {
      time: ctx.time - this.stats.start, kills: this.stats.kills, headshots: this.stats.headshots,
      accuracy: W.shotsFired ? Math.min(1, W.shotsHit / W.shotsFired) : 0, damage: ctx.player.stats.damageTaken, healed: ctx.player.stats.healed,
      tanker: this.flags.tanker, cls: ctx.player.cls.name,
    };
  }

  update(dt) {
    const ctx = this.ctx;
    this.t += dt;
    this.comms.update(dt);
    for (let i = 0; i < this.timers.length; i++) if (this.t >= this.timers[i].t) { const f = this.timers[i].fn; this.timers.splice(i--, 1); f(); }
    if (this.charge) {
      this.charge.t -= dt;
      const rate = this.charge.t < 3 ? 0.18 : 0.5;
      this.charge.blink = (this.charge.blink ?? 0) - dt;
      if (this.charge.blink <= 0) { this.charge.blink = rate; ctx.audio.play3D('beep', this.charge.mesh.position, { volume: 0.8, maxDist: 50, noDelay: true }); }
      this.charge.led.visible = this.charge.blink > rate * 0.5;
      if (this.charge.t <= 0) this._detonateTanker();
    }
    if (this.phase === 'hold') {
      this.holdT += dt;
      while (this.waves.length && this.waves[0].t <= this.holdT) this._spawnWave(this.waves.shift());
      this.waves.sort((a, b) => a.t - b.t);
      const blocked = ctx.ai.alive.some(e => e.atObjective);
      this.uploadBlocked = blocked;
      if (!blocked) this.upload = Math.min(1, this.upload + dt / MATCH.holdDuration);
      const left = (1 - this.upload) * MATCH.holdDuration;
      if (this.upload >= 0.5 && !this.said.half) { this.said.half = true; this.radio('ow.upload50'); }
      if (left <= 10.5 && !this.said.ten) { this.said.ten = true; this.radio('ow.upload10', 0, { priority: true }); }
      if (blocked && !this.wasBlocked && this.t - (this.said.blockedT ?? -99) > 14) { this.said.blockedT = this.t; this.radio(Math.random() < 0.5 ? 'ow.blocked1' : 'ow.blocked2', 0, { priority: true }); }
      this.wasBlocked = blocked;
      ctx.hud.setProgress(this.upload, blocked ? 'UPLOAD INTERRUPTED — CLEAR THE TERMINAL' : `UPLOADING RELAY DATA  ${Math.ceil((1 - this.upload) * MATCH.holdDuration)}s`, blocked);
      if (this.upload >= 1) { ctx.hud.setProgress(null); this._enterExtract(false); }
      this._updateConvoy(dt);
    } else if (this.phase === 'extract') {
      this._updateConvoy(dt);
      if (ctx.player.pos.distanceTo(ctx.structures.lz) < 16) {
        this.phase = 'lz';
        this.radio('ow.lz', 0, { priority: true });
        this.setObjectives();
      }
    } else if (this.phase === 'lz' && this.flags.smoke) {
      this.lzT += dt;
      const k = Math.min(1, this.lzT / MATCH.extractionHold);
      if (this.heli.state === 'inbound' || this.heli.state === 'landing') ctx.hud.setProgress(k, `EXTRACTION INBOUND  ${Math.max(0, Math.ceil(MATCH.extractionHold - this.lzT))}s`);
      if (MATCH.extractionHold - this.lzT < 10.5 && !this._ten) { this._ten = true; this.radio('df.ten'); }
      else ctx.hud.setProgress(null);
      if (this.boardReady && !this._boardObj) { this._boardObj = true; this.phase = 'board'; this.setObjectives(); }
    }
    this.heli.update(dt, ctx.time);
    // keep the board objective pinned to the helicopter
    if (this.phase === 'board' && this.objectives[0]) this.objectives[0].pos.copy(this.heli.group.position);
  }
}
