// Mission 02 "Dead Water": cross the dry seabed ahead of the storm -> (optional) blow the dust radar -> up through the
// freighter to the bridge -> hold the relay while the storm hits -> off the ship before the scuttling charges go ->
// home by the lighthouse -> green smoke on the salt pan. Beat table: docs/dead-water.md.
import * as THREE from 'three';
import { SITES, SHIP } from './layout.js';
import { MATCH, SPAWN_SAFETY } from '../../rules/rules.js';
import { Helicopter } from '../../mission/helicopter.js';
import { Convoy } from '../../mission/convoy.js';
import { DryComms } from './comms.js';

const v3 = (x, y, z) => new THREE.Vector3(x, y, z);
const DECK = SHIP.deck, BR = SHIP.bridge, ESCAPE = 75;

// ways up to the bridge, as feet positions. The AI walks these in order (ai.js _followPath).
const UP = [[-52.2, DECK, -68.1], [-52.2, 12.2, -73.5], [-54.15, 12.2, -74.1], [-54.15, BR, -68.7], [-51.2, BR, -67], [-48.8, BR, -67], [-44.7, BR, -68.6]];
const ALONG = [[-24.3, 5, -63.9], [-25.4, 5, -62.7], [-19.2, DECK, -62.7], [-19.1, DECK, -64.8], [-33, DECK, -64.8], [-37.2, DECK, -61.9]];
export const ROUTES = {
  below: [[-35.6, 1, -75], [-41.9, 5, -75], [-43.4, 5, -76.7], [-49, 5, -75.6], [-51.2, 5, -75.4], [-54.15, 5, -75.3], [-54.15, DECK, -68.8], ...UP],
  deck: [...ALONG, [-51.9, DECK, -61.9], [-51.9, DECK, -64.8], ...UP],
  wing: [...ALONG, [-51.6, DECK, -61.9], [-51.1, DECK, -63], [-46.6, 12.2, -62.98], [-41.7, BR, -62.9], [-40, BR, -62.3], [-40, BR, -64.6], [-42.4, BR, -67.8]],
};
export const aboard = p => p.x > SHIP.x0 - 7 && p.x < SHIP.x1 && p.z > SHIP.z0 - 0.5 && p.z < SHIP.z1 + 0.5;

export class DeadWater {
  constructor(ctx) {
    this.ctx = ctx; this.name = 'DEAD WATER'; this.phase = 'insertion'; this.t = 0;
    this.flags = { radar: false, spike: false, uploaded: false, smoke: false, off: false };
    this.upload = 0; this.objectives = []; this.checkpoint = null; this.timers = []; this.said = {}; this.fires = [];
    this.stats = { kills: 0, headshots: 0, start: 0 };
    this.heli = new Helicopter(ctx, { search: 0.14 }); this.comms = new DryComms(ctx, this);
    this.storm = ctx.storm;
    const ev = ctx.events;
    ev.on('enemyKilled', ({ zone, shooter }) => { if (shooter === 'player') { this.stats.kills++; if (zone === 'head') this.stats.headshots++; } });
    ev.on('heliLanded', () => { ctx.radio.say('df.landed', { priority: true }); this.boardReady = true; });
    // up through the top of it: the storm falls away under the skids and the stars are out
    ev.on('heliBoarded', () => { ctx.weather.set('clearing', 9, true); this.storm.approach(-900, 14); });
  }

  radio(id, delay = 0, opts = {}) { this.ctx.radio.say(id, { delay, ...opts }); }
  enemyNet(id, delay = 0) { this.later(delay, () => { const e = this.ctx.ai.barks.nearest(this.ctx.player.pos, 90); if (e) this.ctx.ai.barks.radio(e, id); }); }
  later(t, fn) { this.timers.push({ t: this.t + t, fn }); }
  sayOnce(id, delay, opts) { if (!this.said[id]) { this.said[id] = true; this.radio(id, delay, opts); } }

  setObjectives() {
    const st = this.ctx.structures, o = [], lz = st.lz.clone(), P = this.phase;
    if (P === 'insertion') {
      o.push({ id: 'relay', text: 'Reach the freighter\'s bridge — plant the Decryption Spike', pos: st.terminal.pos.clone(), state: 'active' });
      o.push({ id: 'radar', text: 'OPTIONAL: Blow the dust radar in the eastern dunes', pos: st.radar.plantPos.clone(), state: this.flags.radar ? 'done' : 'optional' });
    } else if (P === 'hold') o.push({ id: 'hold', text: 'Hold the bridge until the copy completes', pos: st.terminal.pos.clone(), state: 'active', progress: true });
    else if (P === 'escape') o.push({ id: 'escape', text: 'Get off the ship — wing stair, main deck, down the drift', pos: v3(-7, DECK + 0.6, -61.4), state: 'active', progress: true });
    else if (P === 'extract') o.push({ id: 'lz', text: 'Follow the buoys and the lighthouse to the salt pan', pos: lz, state: 'active' });
    else if (P === 'lz') o.push({ id: 'lzhold', text: this.flags.smoke ? 'Hold the salt pan until Shadow 2-1 is down' : 'Pop green smoke on the salt pan', pos: lz, state: 'active', progress: this.flags.smoke });
    else if (P === 'board') o.push({ id: 'board', text: 'Board the helicopter', pos: this.heli.group.position.clone(), state: 'active' });
    if (P !== 'insertion' && this.flags.radar) o.push({ id: 'radar', text: 'Dust radar destroyed', state: 'done' });
    this.objectives = o; this.ctx.hud.setObjectives(o);
  }

  // ---------------- start / checkpoints ----------------
  start() {
    const ctx = this.ctx, I = SITES.insertion;
    this.phase = 'insertion'; this.t = 0; this.stats.start = ctx.time;
    ctx.weather.set('golden', 0.01, true); this.storm.jump(1900);
    ctx.player.spawn(I.x, I.z, 0.42);
    this.convoy = this.convoy || new Convoy(ctx, { path: ctx.terrain.runIn.map(([x, z]) => ({ x, z })), objective: ctx.structures.lz, color: 0xb9a377, vmax: 12.5 });
    this.convoy.reset();
    this._resetShip(); this._spawnBasin(); this._spawnShip();
    ctx.ai.enforceClearance(I, SPAWN_SAFETY.insertionClear); ctx.ai.startSafeArea(I);
    this._addInteractables(); this.setObjectives();
  }
  beginInsertion() { this.t = 0; this.stats.start = this.ctx.time; this.ctx.audio.stopMusic(5); this.storm.approach(520, 420); }

  _resetShip() {
    const st = this.ctx.structures; st.doors.adeck.set(false); st.doors.wing.set(false); st.terminal.screen.state = 'idle'; st.beam.on = false; st.buoysOn = false; st.padActive = false; this.blown = false; this.stairFire = false;
    for (const f of this.fires) f.t = 1e9; this.fires = []; for (const l of st.lamps) l.power = 1;
  }

  saveCheckpoint(name) {
    const P = this.ctx.player, W = this.ctx.weapons;
    this.checkpoint = { name, phase: this.phase, hp: Math.max(P.hp, 60), meds: P.meds, pos: P.pos.clone(), yaw: P.yaw, front: this.storm.front, weapons: W.weapons.map(w => ({ mag: w.mag, reserve: w.reserve })), gadgets: { ...W.gadgets }, flags: { ...this.flags } };
    this.ctx.hud.toast('CHECKPOINT');
  }

  restoreCheckpoint() {
    const c = this.checkpoint, ctx = this.ctx; if (!c) return false;
    ctx.ai.clear(); this.timers = []; ctx.radio.clear(); this._stopAlarm(); ctx.hud.setProgress(null);
    const P = ctx.player; P.alive = true; P.hp = c.hp; P.meds = c.meds; P.healing = 0; P.damageFlash = 0; P.suppression = 0;
    P.spawn(c.pos.x, c.pos.z, c.yaw); P.pos.y = c.pos.y + 0.02; // the bridge is five storeys above the ground under it
    ctx.weapons.weapons.forEach((w, i) => { w.mag = c.weapons[i].mag; w.reserve = Math.max(c.weapons[i].reserve, w.def.mag * 2); }); ctx.weapons.gadgets = { ...c.gadgets };
    this.flags = { ...c.flags }; this.heli.reset(); this.boardReady = this._boardObj = this._ten = false; this.convoy.reset(); this._resetShip(); this.said = { 'k.aboard': true, 'k.bridge': c.phase !== 'insertion' };
    if (c.phase === 'insertion') { this.phase = 'insertion'; this._spawnShip(); ctx.weather.set('gusts', 1, true); this.storm.jump(c.front); this.storm.approach(520, 160); this.setObjectives(); }
    else if (c.phase === 'hold') this._enterHold(true);
    else if (c.phase === 'escape') this._enterEscape(true);
    else this._enterExtract(true);
    ctx.ai.shield(); return true;
  }

  // ---------------- spawns ----------------
  _spawnBasin() {
    const ai = this.ctx.ai, pat = (x, z, route, extra = {}) => ({ x, z, route, state: 'patrol', ...extra }), g = (x, z, yaw, extra = {}) => ({ x, z, yaw, state: 'patrol', guard: true, ...extra });
    ai.squad([pat(12, 54, [[12, 54], [7, 32], [7, 8], [7, 32]]), pat(9, 20, [[7, 8], [12, -14], [7, 8], [12, 50]])], { tag: 'channel' });
    ai.squad([pat(-60, 58, [[-60, 58], [-68, 42], [-84, 58], [-68, 74]]), g(-82, 66, 2.6), pat(-50, 60, [[-50, 60], [-40, 44], [-56, 40], [-62, 58]])], { tag: 'trawlers' });
    ai.squad([pat(-26, 66, [[-26, 66], [-20, 40], [-26, 14], [-20, 40]])], { tag: 'scout' });
    ai.squad([pat(92, 38, [[92, 38], [116, 34], [124, 18], [100, 30]]), pat(84, 14, [[84, 14], [92, -10], [84, 14], [80, 34]])], { tag: 'dunes' });
    const R = SITES.radar;
    ai.squad([g(R.x + 2.5, R.z + 4.5, 2.9), pat(R.x - 10, R.z + 1, [[R.x - 10, R.z + 1], [R.x - 2, R.z - 9], [R.x + 9, R.z - 2], [R.x + 1, R.z + 9]]), g(R.x + 9, R.z - 7, -0.7), g(R.x - 7, R.z + 8, 2.4), pat(R.x + 6, R.z + 10, [[R.x + 6, R.z + 10], [R.x + 14, R.z + 2], [R.x + 6, R.z + 10]])], { tag: 'radar' });
    ai.squad([g(13.2, -71.6, -Math.PI / 2 - 0.4), g(6.6, -74.4, -1.3), pat(18, -58, [[18, -58], [26, -34], [2, -44], [12, -58]]), pat(-22, -44, [[-22, -44], [-44, -46], [-22, -44], [0, -46]])], { tag: 'break' });
  }
  _spawnShip() {
    const ai = this.ctx.ai, p = (x, y, z, yaw, extra = {}) => ({ x, y, z, yaw, state: 'patrol', guard: true, post: true, ...extra }), E = -Math.PI / 2, W = Math.PI / 2, So = Math.PI;
    ai.squad([p(-3.2, DECK, -76.6, So), p(-17.2, DECK, -62.6, So + 0.4), p(-38.4, BR, -61.8, So, { accuracy: 1.1 })], { tag: 'deck' });
    ai.squad([p(-12.9, 1, -70.6, E), p(-7.4, 5, -76.4, E - 0.9), p(-11.6, 5, -63.4, E + 0.7)], { tag: 'hold2' });
    ai.squad([p(-25.8, 1, -72.1, E), p(-31.6, 1, -68.2, E + 0.2), p(-27.6, 5, -76.5, E - 0.7)], { tag: 'hold3' });
    ai.squad([p(-48.9, 5, -70.2, E), p(-36.6, 1, -65.4, E)], { tag: 'engine' });
    ai.squad([p(-43.4, DECK, -70.6, W)], { tag: 'mess' });
    ai.squad([p(-44.8, BR, -67.4, W - 0.2), p(-38.9, BR, -73.6, W - 0.4)], { tag: 'bridge' });
  }

  _addInteractables() {
    const ctx = this.ctx, st = ctx.structures, I = (o) => ctx.interactables.push(o);
    I({ kind: 'radar', pos: st.radar.plantPos, radius: 2.6, prompt: 'Plant Breaching Charge', time: 2.5, enabled: () => !this.flags.radar && !this.charge, onUse: () => this._armCharge() });
    I({ kind: 'terminal', pos: st.terminal.pos, radius: 2.2, prompt: 'Plant Signal Decryption Spike', time: 4, enabled: () => this.phase === 'insertion', onUse: () => this._enterHold(false) });
    I({ kind: 'lz', pos: st.lz, radius: 9, prompt: 'Pop Green Extraction Smoke', time: 1, enabled: () => this.phase === 'lz' && !this.flags.smoke, onUse: () => this._popSmoke() });
    for (const side of [-1, 1]) I({ kind: 'board', pos: this.heli.doorPos[side], radius: 3.2, prompt: 'Board Shadow 2-1', time: 0.5, enabled: () => this.boardReady && this.heli.landed, onUse: () => this._complete(side) });
  }

  // ---------------- the radar ----------------
  _armCharge() {
    const ctx = this.ctx, p = ctx.structures.radar.plantPos;
    ctx.audio.play('beep', { volume: 0.7 }); ctx.hud.toast('CHARGE ARMED — 8 SECONDS. GET CLEAR!'); ctx.radio.say('wr.charge', { priority: true }).say('ow.charge');
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.06), new THREE.MeshStandardMaterial({ color: 0x3a3a2a })); mesh.position.copy(p);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.015), new THREE.MeshBasicMaterial({ color: new THREE.Color(8, 0.3, 0.2) })); led.position.y = 0.07; mesh.add(led); ctx.scene.add(mesh);
    this.charge = { mesh, led, t: 8, blink: 0 };
  }
  _boom(p, size, { vol = 1.4, dmg = 0, radius = 14, near = 0 } = {}) {
    const ctx = this.ctx, P = ctx.player, A = ctx.audio; ctx.fx.explosion(p, size, { light: aboard(P.pos) ? 0.06 : 1 }); // below decks there is steel between you and the blast
    A.play3D(A.has('explosionBig') && size > 1.5 ? 'explosionBig' : 'explosion', p, { volume: vol, reverb: 1, maxDist: 1200, absorb: 400, hrtf: true });
    const d = P.pos.distanceTo(p); if (dmg) { ctx.ai.explosionDamage(p, radius, dmg, 'player'); if (d < radius) P.takeDamage(dmg * 0.6 * (1 - d / radius), p, 'torso'); }
    P.shake(Math.max(near, (1 - d / (40 * size)) * Math.min(1, size * 0.5)));
  }
  _detonateRadar() {
    const ctx = this.ctx, st = ctx.structures, p = st.radar.pos.clone(); ctx.scene.remove(this.charge.mesh); this.charge = null;
    this._boom(p, 2.8, { vol: 1.7, dmg: 260 }); setTimeout(() => ctx.fx.explosion(p.clone().add(v3(2.4, 0.5, 1)), 1.8), 260);
    ctx.fx.addFire(p.clone().add(v3(0, -0.4, 0)), 1.5, 600); st.radar.scorch(); ctx.audio.loop('fireLoop', { pos: p, volume: 1, ref: 6, reverb: 0.2 });
    ctx.events.emit('noise', { pos: p, radius: 210, kind: 'explosion' });
    this.flags.radar = true; ctx.player.meds += 2; ctx.weapons.refill(); this.radio('k.radarDown', 1.2); this.enemyNet('k.hqRadar', 5);
    ctx.hud.toast('DUST RADAR DESTROYED  ·  +2 MED-POUCHES  ·  AMMO RESUPPLIED', 5); this.setObjectives();
  }

  // ---------------- the hold: the copy runs while the storm takes the ship ----------------
  _enterHold(cp) {
    const ctx = this.ctx, st = ctx.structures; this.phase = 'hold'; this.flags.spike = true; this.holdT = 0; this.upload = 0; this.awayT = 0;
    if (!cp) this.saveCheckpoint('hold');
    this.storm.jump(Math.min(this.storm.front, 520)); this.storm.approach(-80, 15); ctx.weather.set('gusts', 1, true); this.later(6, () => ctx.weather.set('storm', 9, true));
    this._startAlarm(); ctx.ai.alertAll(ctx.player.pos); st.terminal.screen.state = 'copy';
    ctx.radio.say('wr.spike', { priority: true }).say('k.hold1').say('k.hold2', { delay: 1.5 }); this.enemyNet('k.hqAlert', 2.5); ctx.audio.playMusic('hold', { fade: 3 });
    this.waves = [
      { t: 3, via: 'below', n: 2 }, { t: 11, door: 'wing' }, { t: 12, via: 'wing', n: 2 }, { t: 19, door: 'adeck' }, { t: 20, via: 'deck', n: 2 },
      { t: 29, via: 'wing', n: 2 }, { t: 33, via: 'below', n: 2 }, { t: 41, via: 'deck', n: 2, heavy: true }, { t: 45, via: 'wing', n: 2 },
    ];
    this.setObjectives();
  }
  _wave(w) {
    const ctx = this.ctx, st = ctx.structures, T = st.terminal.pos;
    if (w.door) { const d = st.doors[w.door]; if (d.open) return; d.set(true); this._boom(d.pos.clone(), 0.55, { vol: 1.1, near: 0.3 }); ctx.fx.sparks(d.pos, 40); if (w.door === 'wing') { this._boom(st.gate.pos.clone(), 0.5, { vol: 0.9 }); ctx.fx.sparks(st.gate.pos, 50); } this.radio(w.door === 'wing' ? 'k.wing' : 'k.adeck', 0.4, { priority: true }); return; }
    if (w.heavy) this.sayOnce('ow.heaviesK', 1);
    const path = ROUTES[w.via], s = w.via === 'below' ? [-35.6, 1, -72.4] : [-28.2, 5, -63.9], members = [];
    for (let i = 0; i < w.n; i++) members.push({ x: s[0] - (w.via === 'below' ? 0 : i * 1.3), y: s[1], z: s[2] + (w.via === 'below' ? i * 1.3 : 0), state: 'combat', heavy: w.heavy && i === 0, objective: v3(T.x, BR, T.z), path, grenades: 0 });
    for (const m of ctx.ai.squad(members, { tag: 'wave' }).members) m._learn(ctx.player.pos, false);
  }
  _startAlarm() { if (!this.alarm) this.alarm = this.ctx.audio.loop('alarmLoop', { pos: v3(-41, 20, -70), volume: 1.2, ref: 12, reverb: 0.6 }); }
  _stopAlarm() { this.alarm?.stop(); this.alarm = null; }

  // ---------------- the escape ----------------
  _enterEscape(cp) {
    const ctx = this.ctx, st = ctx.structures; this.phase = 'escape'; this.flags.uploaded = true; this.escT = ESCAPE; this.nextBoom = 5;
    if (!cp) this.saveCheckpoint('escape'); else { ctx.weather.set('storm', 1, true); this.storm.jump(-80); }
    for (const e of ctx.ai.enemies) { e.atObjective = false; e.objective = null; }
    st.doors.wing.set(true); st.doors.adeck.set(true); st.terminal.screen.state = 'done'; this._startAlarm();
    ctx.radio.say('k.scuttle1', { priority: true }).say('k.scuttle2'); ctx.audio.playMusic('extract', { fade: 2 });
    this.later(1.2, () => { this._boom(v3(-52.5, 10.2, -68), 1.2, { near: 0.6 }); this.stairFire = true; for (const [x, y, z, s] of [[-52.2, 15.4, -67.4, 0.7], [-53.9, 12.2, -73.6, 0.7], [-52.2, 9, -66.6, 0.8]]) this._fire(x, y, z, s, 0.07); });
    this.later(3, () => { const sq = ctx.ai.squad([{ x: -30.6, y: DECK, z: -63.2, state: 'combat', post: true, yaw: 1.4 }, { x: -13.6, y: DECK, z: -76, state: 'combat', post: true, yaw: 1.2 }, { x: -12.4, y: DECK, z: -63.4, state: 'combat', post: true, yaw: 1.5 }], { tag: 'topside' }); for (const m of sq.members) m._learn(ctx.player.pos, false); });
    this.later(9, () => { st.beam.on = true; ctx.radio.say('k.light1').say('k.light2'); });
    this.setObjectives();
  }
  /** dim: how much light it throws (a fire in a small steel room would otherwise burn out the picture) */
  _fire(x, y, z, size, dim = 1) { const f = this.ctx.fx.addFire(v3(x, y + 0.1, z), size, 900); if (f.light && dim !== 1) f.light.userData.i0 *= dim; this.fires.push(f); }
  _shipBlows() {
    if (this.blown) return; this.blown = true; const ctx = this.ctx, P = ctx.player; this._stopAlarm();
    const seq = [[0, -26, 4, 3.4], [0.35, -44, 5, 3.2], [0.8, -8, 3, 3.0], [1.3, -40, 14, 2.6], [2.2, -20, 9, 2.8]];
    for (const [t, x, y, s] of seq) this.later(t, () => this._boom(v3(x, y, -70), s, { vol: 1.7, near: 0.35 }));
    this.later(0.5, () => { for (const [x, y, z, s] of [[-24, 8.6, -70, 2.4], [-6, 5, -70, 2], [-44, 12, -66, 1.8], [-40, 17, -70, 1.6], [3, 2, -66, 1.6]]) this._fire(x, y, z, s); for (const l of ctx.structures.lamps) if (aboard(l.pos)) l.power = 0; });
    ctx.ai.explosionDamage(v3(-28, 6, -70), 40, 900, 'ship');
    if (aboard(P.pos)) P.takeDamage(1e4, v3(-28, 5, -70), 'torso'); else this.radio('k.blown', 2.4);
  }

  // ---------------- home by the light ----------------
  _enterExtract(cp) {
    const ctx = this.ctx, st = ctx.structures; this.phase = 'extract'; this.flags.off = true; ctx.hud.setProgress(null);
    if (!cp) this.saveCheckpoint('extract'); else { ctx.weather.set('storm', 1, true); this.storm.jump(-80); st.doors.wing.set(true); st.doors.adeck.set(true); this._shipBlows(); ctx.audio.playMusic('extract', { fade: 2 }); }
    this.escT = Math.min(this.escT ?? 0, 7);
    st.beam.on = true; this.later(2.5, () => { st.buoysOn = true; ctx.radio.say('k.buoys').say('wr.ack1'); }); this.later(8, () => ctx.weather.set('night', 55, true));
    const amb = (tag, list) => { const sq = ctx.ai.squad(list.map(([x, z, yaw]) => ({ x, z, yaw, state: 'patrol', guard: true })), { tag }); return sq; };
    amb('ambush1', [[4, -4, 0.2], [13, -8, -0.1], [8, 6, 0]]); amb('ambush2', [[8, 46, 0.1], [20, 52, 0.3]]);
    this.later(16, () => { const sq = ctx.ai.squad([{ x: 24, z: -52, state: 'combat' }, { x: 29, z: -49, state: 'combat' }], { tag: 'pursuit' }); for (const m of sq.members) m._learn(ctx.player.pos, false); this.radio('k.pursuit'); this.enemyNet('k.hqLight', 3); });
    this.setObjectives();
  }

  _popSmoke() {
    const ctx = this.ctx, lz = ctx.structures.lz; this.flags.smoke = true; this.lzT = 0; this.lzHold = this.flags.radar ? MATCH.extractionHold : 36;
    ctx.throwables.throw('green', ctx.player.camera.position.clone(), lz.clone().sub(ctx.player.camera.position).setY(2).normalize().multiplyScalar(6));
    ctx.structures.padActive = true; ctx.radio.say('wr.smoke', { next: true }).say(this.flags.radar ? 'df.smoke' : 'k.dfFar', { delay: 0.6 }); this.heli.arrive(lz, this.lzHold);
    const go = (delay, tag, list) => this.later(delay, () => { const sq = ctx.ai.squad(list.map(m => ({ state: 'combat', ...m })), { tag, objective: lz }); for (const m of sq.members) { m.objective = lz; m._learn(ctx.player.pos, false); } });
    go(3, 'lz1', [{ x: 12, z: 52 }, { x: 18, z: 50 }, { x: 6, z: 50 }]); go(10, 'lz2', [{ x: 48, z: 88 }, { x: 50, z: 96, heavy: true }]);
    if (!this.flags.radar) { this.later(4, () => { this.radio('k.technical', 0, { priority: true }); this.convoy.start(); }); go(25, 'lz3', [{ x: -30, z: 66 }, { x: -36, z: 72 }]); }
    this.setObjectives();
  }

  _complete(side = 1) { if (this.phase === 'complete') return; this.phase = 'complete'; this.ctx.hud.setProgress(null); this.heli.board(side); this.ctx.events.emit('missionComplete', this.summary()); }
  summary() {
    const ctx = this.ctx, W = ctx.weapons;
    return { time: ctx.time - this.stats.start, kills: this.stats.kills, headshots: this.stats.headshots, accuracy: W.shotsFired ? Math.min(1, W.shotsHit / W.shotsFired) : 0, damage: ctx.player.stats.damageTaken, healed: ctx.player.stats.healed, radar: this.flags.radar, cls: ctx.player.cls.name };
  }

  update(dt) {
    const ctx = this.ctx, P = ctx.player, st = ctx.structures; this.t += dt; this.comms.update(dt);
    for (let i = 0; i < this.timers.length; i++) if (this.t >= this.timers[i].t) { const f = this.timers[i].fn; this.timers.splice(i--, 1); f(); }
    if (this.charge) {
      const c = this.charge; c.t -= dt; c.blink -= dt; const rate = c.t < 3 ? 0.18 : 0.5;
      if (c.blink <= 0) { c.blink = rate; ctx.audio.play3D('beep', c.mesh.position, { volume: 0.8, maxDist: 50, noDelay: true }); } c.led.visible = c.blink > rate * 0.5; if (c.t <= 0) this._detonateRadar();
    }
    if (this.phase === 'insertion') this._insertion(P);
    else if (this.phase === 'hold') this._hold(dt, P, st);
    else if (this.phase === 'escape') this._escape(dt, P);
    else if (this.phase === 'extract') {
      if (!this.blown && (this.escT -= dt) <= 0) this._shipBlows();
      if (P.pos.distanceTo(st.lz) < 16) { this.phase = 'lz'; this.radio('k.lz', 0, { priority: true }); this.setObjectives(); }
    } else if (this.phase === 'lz' && this.flags.smoke) {
      this.lzT += dt; const left = this.lzHold - this.lzT;
      if (this.heli.state === 'inbound' || this.heli.state === 'landing') ctx.hud.setProgress(Math.min(1, this.lzT / this.lzHold), `EXTRACTION INBOUND  ${Math.max(0, Math.ceil(left))}s`); else ctx.hud.setProgress(null);
      if (left < 10.5 && !this._ten) { this._ten = true; this.radio('df.ten'); }
      if (this.boardReady && !this._boardObj) { this._boardObj = true; this.phase = 'board'; ctx.hud.setProgress(null); this.setObjectives(); }
    }
    this.convoy?.update(dt); this.heli.update(dt, ctx.time);
    if (this.phase === 'board' && this.objectives[0]) this.objectives[0].pos.copy(this.heli.group.position);
  }

  _insertion(P) {
    const ctx = this.ctx, S = this.storm;
    if (S.front < 1150 && !this.said.gusts) { this.said.gusts = true; ctx.weather.set('gusts', 40, true); this.radio('k.front', 1); }
    if (aboard(P.pos) && P.pos.x < SHIP.x1 - 3 && !this.said['k.aboard']) { this.sayOnce('k.aboard', 0.5); this.saveCheckpoint('aboard'); if (!this.said.gusts) { this.said.gusts = true; ctx.weather.set('gusts', 25, true); } }
    if (P.pos.y > 11.5 && aboard(P.pos)) { if (!this.said['k.bridge']) { this.sayOnce('k.bridge', 0.3); S.approach(Math.min(S.front, 520), 18); } }
  }
  _hold(dt, P, st) {
    const ctx = this.ctx, T = st.terminal; this.holdT += dt;
    while (this.waves.length && this.waves[0].t <= this.holdT) this._wave(this.waves.shift());
    const blocked = ctx.ai.alive.some(e => e.atObjective), D = MATCH.holdDuration;
    this.upload = THREE.MathUtils.clamp(this.upload + (blocked ? -0.5 : 1) * dt / D, 0, 1); T.screen.k = this.upload;
    const away = P.pos.distanceTo(T.pos) > 13; this.awayT = away ? this.awayT + dt : 0;
    if (this.awayT > 4 && this.t - (this.said.awayT ?? -99) > 25) { this.said.awayT = this.t; this.radio(Math.random() < 0.5 ? 'ow.away1' : 'ow.away2', 0, { priority: true }); }
    const left = (1 - this.upload) * D; if (this.upload >= 0.5) this.sayOnce('ow.upload50'); if (left <= 10.5) this.sayOnce('ow.upload10', 0, { priority: true });
    if (blocked && !this.wasBlocked && this.t - (this.said.blockedT ?? -99) > 14) { this.said.blockedT = this.t; this.radio(['ow.blocked1', 'ow.blocked3'][Math.floor(Math.random() * 2)], 0, { priority: true }); }
    this.wasBlocked = blocked;
    ctx.hud.setProgress(this.upload, blocked ? 'HOSTILE AT TERMINAL — COPY REVERSING' : `COPYING BASIN NETWORK  ${Math.ceil(left)}s`, blocked);
    if (this.upload >= 1) { ctx.hud.setProgress(null); this._enterEscape(false); }
  }
  _escape(dt, P) {
    const ctx = this.ctx; this.escT -= dt; this.nextBoom -= dt;
    ctx.hud.setProgress(Math.max(0, this.escT / ESCAPE), `SCUTTLING CHARGES  ${Math.max(0, Math.ceil(this.escT))}s`, this.escT < 20);
    // she comes apart round you: always near enough to feel, never on top of you
    if (this.nextBoom <= 0) { this.nextBoom = 3.5 + Math.random() * 4 * Math.max(0.35, this.escT / ESCAPE); const a = Math.random() * 6.28, r = 9 + Math.random() * 12, p = v3(THREE.MathUtils.clamp(P.pos.x + Math.cos(a) * r, -54, 0), Math.random() < 0.5 ? 3 : 8, THREE.MathUtils.clamp(P.pos.z + Math.sin(a) * r, -77, -64)); if (p.distanceTo(P.pos) > 7) { this._boom(p, 0.8 + Math.random() * 0.7, { near: 0.35 }); if (Math.random() < 0.4) this._fire(p.x, p.y, p.z, 0.8); } }
    if (this.stairFire && P.pos.x < -50 && P.pos.x > -55 && P.pos.z > -76.5 && P.pos.z < -63.5 && P.pos.y > 8 && (this.burnT = (this.burnT ?? 0) + dt) > 0.5) { this.burnT = 0; P.takeDamage(9, P.pos.clone().add(v3(0, 0, 1)), 'limb'); }
    if (this.escT < 30) this.sayOnce('k.thirty', 0, { priority: true }); if (this.escT < 11) this.sayOnce('k.ten', 0, { priority: true });
    if (this.escT <= 0) { this._shipBlows(); return; }
    if (!aboard(P.pos) && (P.pos.z > -52 || P.pos.z < -88 || P.pos.x > 9)) this._enterExtract(false);
  }
}
