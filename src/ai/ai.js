// Enemy squads: weather-aware perception (vision shrinks in fog, hearing in rain), cover-to-cover
// bounding, flanking when suppressed, frag/smoke grenades, suppressive fire, loot drops.
import * as THREE from 'three';
import { buildPickup, Drop, Beacon, LOOT_SCALE } from '../world/pickups.js';
import { SoldierModel } from './soldier.js';
import { WEAPONS, HP_MAX, difficultyOf, SPAWN_SAFETY } from '../rules/rules.js';
import { raySphere, segPointDist, hitZone } from '../weapons/ballistics.js';
import { damp, clamp } from '../core/noise.js';
import { Barks } from './barks.js';

const _v = new THREE.Vector3(), _w = new THREE.Vector3();
let NEXT_ID = 1;

export class Enemy {
  constructor(mgr, opts) {
    this.mgr = mgr; this.ctx = mgr.ctx;
    this.id = NEXT_ID++;
    this.model = new SoldierModel(this.ctx.tex, { heavy: opts.heavy, role: opts.kit || opts.role });
    // feet follow the ground (terrain and walkable structures) while the soldier is close to the player
    this.model.groundAt = (x, z, y) => this.ctx.physics.groundAt(x, z, y, 0.4, 0.05).y;
    this.model.physics = this.ctx.physics; // the death ragdoll strikes walls and parapets
    this.ctx.scene.add(this.model.root);
    this.pos = new THREE.Vector3(opts.x, 0, opts.z);
    this.pos.y = this.ctx.physics.groundAt(opts.x, opts.z, opts.y ?? (this.ctx.terrain.heightAt(opts.x, opts.z) + 0.3), opts.y != null ? 1.0 : 0.6).y;
    this.vel = new THREE.Vector3();
    this.yaw = opts.yaw ?? Math.random() * 6.28; this.aimYaw = this.yaw;
    this.hp = opts.heavy ? 130 : HP_MAX;
    this.armor = opts.heavy ? 0.15 : 0;
    this.state = opts.state || 'patrol';
    this.route = opts.route || null; this.routeIdx = 0;
    this.guard = opts.guard || false;
    // inside a multi-storey place the straight-line AI can't use the stairs, so a level can give it either of these:
    this.post = !!opts.post;                 // holds this spot: turns, crouches behind what's there, stands to shoot; never leaves
    this.path = opts.path || null; this.pathI = 0; // walks these [x, y, z] feet points in order (stairs and doors), stopping to fight
    this.squad = opts.squad || null;
    this.role = opts.role || 'rifleman';
    this.alert = 0;
    this.know = { pos: null, time: -100, visible: false, seen: false };
    this.moveTarget = null; this.run = false;
    this.cover = null; this.inCover = false;
    this.crouch = 0; this.aim = 0; this.relax = 1; this.firingT = -9;
    this.burstLeft = 0; this.fireCD = 1 + Math.random(); this.shotIdx = 0;
    this.suppression = 0;
    this.perceiveT = Math.random() * 0.2;
    this.decideT = Math.random();
    this.idleT = 0; this.lookYaw = 0;
    this.stuckT = 0; this.lastPos = this.pos.clone();
    this.revealed = 0;
    this.dead = false; this.deadT = 0;
    this.hitboxes = [];
    this.weapon = WEAPONS.AK;
    this.accuracy = opts.accuracy ?? 1;
    this.reactT = 0;
    this.stepDist = 0;
    this.objective = opts.objective || null;
    this.grenades = opts.grenades ?? (Math.random() < 0.5 ? 1 : 0);
    this.smokes = this.role === 'leader' ? 1 : 0;
    this.spawnT = this.ctx.time;
    this._updateTransform();
  }

  get eye() { return _w.set(this.pos.x, this.pos.y + (this.crouch > 0.5 ? 1.05 : 1.55), this.pos.z); }
  get chest() { return new THREE.Vector3(this.pos.x, this.pos.y + (this.crouch > 0.5 ? 0.85 : 1.25), this.pos.z); }

  damage(amount, zone, shooter, dir, point) {
    if (this.dead) return;
    this.hp -= amount;
    this.model.hit(dir?.x ?? 0, dir?.z ?? 1, zone, amount);
    this.suppression = Math.min(1, this.suppression + 0.5);
    if (shooter === 'player') {
      this.ctx.events.emit('playerHitEnemy', { enemy: this, zone, amount, kill: this.hp <= 0 });
      this._learn(this.ctx.player.pos, true);
      this.mgr.alertSquad(this, this.ctx.player.pos);
    }
    if (this.hp <= 0) this.kill(dir, zone, shooter, amount);
    else this.mgr.barks.say(this, 'hit', { chance: 0.55, force: true, cd: 1.5 });
  }

  kill(dir, zone, shooter, amount = 40) {
    this.dead = true; this.state = 'dead';
    if (this.cover) { this.cover.taken = null; this.cover = null; }
    const fwdX = Math.sin(this.yaw) * -1, fwdZ = Math.cos(this.yaw) * -1;
    const fromFront = dir ? (dir.x * fwdX + dir.z * fwdZ) < 0 : true;
    this.model.die(dir?.x ?? 0, dir?.z ?? 1, fromFront, { zone, power: 1.4 + Math.min(1, amount / 100) * 1.6, vx: this.vel.x, vz: this.vel.z });
    this.ctx.audio.play3D('bodyfall', this.pos, { volume: 0.7, delay: 0.5, maxDist: 60 });
    const B = this.mgr.barks;
    if (zone !== 'head') B.say(this, 'death', { chance: 0.8, force: true });
    // a squadmate who sees it calls it; a kill nobody noticed brings a radio check instead
    const mate = this.squad?.members.find(m => !m.dead && m !== this && m.pos.distanceTo(this.pos) < 45 && m.state === 'combat');
    if (mate) B.say(mate, 'mandown', { delay: 0.9 + Math.random() * 0.6, squadCD: 7, force: true });
    else if (shooter === 'player' && this.state !== 'combat') this.mgr.silentKill(this);
    this.ctx.events.emit('enemyKilled', { enemy: this, zone, shooter });
    this.mgr.onDeath(this);
  }

  _learn(pos, seen) {
    this.know.pos = pos.clone();
    this.know.time = this.ctx.time;
    if (seen) this.know.seen = true;
    if (this.state !== 'combat') {
      const D = difficultyOf(this.ctx.settings);
      this.state = 'combat'; this.reactT = (0.35 + Math.random() * 0.45) * D.react;
      this.warn = D.warn; // the first bursts go wide: you hear and see where they are before they can hurt you
      if (seen) { this.mgr.barks.say(this, 'contact', { squadCD: 12, force: true }); this.ctx.events.emit('playerSpotted', { enemy: this }); }
      else this.ctx.audio.play3D('squelch', this.pos, { volume: 0.5, maxDist: 40 });
    }
  }

  _updateTransform() {
    this.model.root.position.copy(this.pos);
    this.model.root.rotation.y = this.yaw;
  }
}

export class AIManager {
  constructor(ctx) {
    this.ctx = ctx;
    this.enemies = [];
    this.squads = [];
    this.cover = ctx.cover;
    this.grenadeCD = 6;
    this.loot = [];
    this.barks = new Barks(ctx);
    this.safe = null;      // insertion safe area (see SPAWN_SAFETY)
    this.shieldUntil = -1; // respawn shield after a checkpoint restart
    ctx.events.on('noise', n => this.onNoise(n));
  }

  // ---------------- spawn fairness ----------------
  /**
   * The insertion overlook is a safe area: while the player stays inside it, enemy sight and hearing
   * are scaled by safeSight (no patrol comes near enough to matter). Leaving the area or making a loud
   * noise ends it for good, and enemy senses fade back to normal over safeFade seconds.
   */
  startSafeArea(center, radius = SPAWN_SAFETY.safeRadius) {
    this.safe = { center: new THREE.Vector3(center.x, 0, center.z), radius, endT: null, reason: null };
  }
  endSafeArea(reason) {
    const g = this.safe;
    if (!g || g.endT != null) return;
    g.endT = this.ctx.time; g.reason = reason;
    if (import.meta.env?.DEV) console.info(`[spawn safety] safe area ended: ${reason}`);
  }
  /** 1 = normal enemy senses; SPAWN_SAFETY.safeSight inside the safe area. */
  concealment() {
    const g = this.safe, S = SPAWN_SAFETY;
    if (!g) return 1;
    if (g.endT == null) return S.safeSight;
    const k = Math.min(1, (this.ctx.time - g.endT) / S.safeFade);
    if (k >= 1) { this.safe = null; return 1; }
    return S.safeSight + (1 - S.safeSight) * (k * k * (3 - 2 * k));
  }
  /** Grant (or keep) an attack token. A token lasts a couple of bursts, then passes to someone else. */
  _token(e, max) {
    const now = this.ctx.time;
    if (e.tokenUntil > now) return true;
    let n = 0;
    for (const o of this.enemies) if (!o.dead && o.tokenUntil > now) n++;
    if (n >= max) return false;
    e.tokenUntil = now + 2.4 + Math.random() * 1.2;
    return true;
  }
  shield(sec = SPAWN_SAFETY.respawnShield) { this.shieldUntil = this.ctx.time + sec; }
  get shielded() { return this.ctx.time < this.shieldUntil; }

  _updateSafeArea() {
    const g = this.safe, P = this.ctx.player;
    if (!g || g.endT != null || !P) return;
    if (!P.alive) this.endSafeArea('dead');
    else if (Math.hypot(P.pos.x - g.center.x, P.pos.z - g.center.z) > g.radius) this.endSafeArea('left');
  }

  /**
   * Keep the opening layout honest: any hostile posted, or patrolling through, within `r` of the
   * insertion point is pushed out to the edge of that circle. Mission data should already respect
   * this; in development every correction is logged so the layout can be fixed at the source.
   */
  enforceClearance(center, r) {
    const fixes = [];
    const out = (x, z) => { const dx = x - center.x, dz = z - center.z, d = Math.hypot(dx, dz) || 1; return d >= r ? null : [center.x + dx / d * (r + 1), center.z + dz / d * (r + 1)]; };
    for (const e of this.alive) {
      const p = out(e.pos.x, e.pos.z);
      if (p) { fixes.push(`${e.squad?.tag ?? '?'} post (${e.pos.x.toFixed(0)}, ${e.pos.z.toFixed(0)})`); e.pos.set(p[0], this.ctx.physics.groundAt(p[0], p[1], this.ctx.terrain.heightAt(p[0], p[1]) + 0.3, 0.6).y, p[1]); e.lastPos.copy(e.pos); e._updateTransform(); }
      if (e.route) e.route = e.route.map(w => { const q = out(w[0], w[1]); if (q) fixes.push(`${e.squad?.tag ?? '?'} waypoint (${w[0]}, ${w[1]})`); return q || w; });
      e.moveTarget = null;
    }
    if (fixes.length && import.meta.env?.DEV) console.warn(`[spawn safety] moved ${fixes.length} hostile positions out of the ${r} m insertion clearance:`, fixes);
    return fixes;
  }

  /** Is ground point (x, z) inside the player's horizontal field of view with a clear line of sight? */
  _inPlayerView(x, z) {
    const ctx = this.ctx, P = ctx.player, cam = P.camera;
    const eye = _w.set(P.pos.x, P.pos.y + 1.6, P.pos.z);
    const pt = new THREE.Vector3(x, ctx.terrain.heightAt(x, z) + 1.5, z);
    const dx = x - eye.x, dz = z - eye.z, d = Math.hypot(dx, dz) || 1;
    if (d > ctx.weather.visibility * 1.1 + 10) return false; // swallowed by fog or rain anyway
    const hfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) * cam.aspect);
    const cos = (dx * -Math.sin(P.yaw) + dz * -Math.cos(P.yaw)) / d;
    if (cos < Math.cos(Math.min(Math.PI, hfov / 2 + 0.2))) return false;
    return !ctx.physics.segmentBlocked(eye.clone(), pt);
  }

  /** Move a requested spawn point until it is neither on top of the player nor popping in before their eyes. */
  _safeSpot(m) {
    const ctx = this.ctx, P = ctx.player, S = SPAWN_SAFETY;
    if (!P || m.y != null) return m; // structure posts (catwalks, towers) are placed by hand
    const ok = (x, z) => {
      if (Math.abs(x) > 194 || Math.abs(z) > 194) return false;
      if (ctx.terrain.waterLevelAt(x, z) > ctx.terrain.heightAt(x, z) + 0.3) return false;
      const d = Math.hypot(x - P.pos.x, z - P.pos.z);
      return d >= S.minSpawnDist && !(d < S.viewSpawnDist && this._inPlayerView(x, z));
    };
    if (ok(m.x, m.z)) return m;
    // search outward from the requested point, preferring directions that lead away from the player
    const base = Math.atan2(m.z - P.pos.z, m.x - P.pos.x);
    for (let r = 6; r <= 72; r += 6) for (const da of [0, 0.5, -0.5, 1, -1, 1.6, -1.6, 2.3, -2.3, Math.PI]) {
      const x = m.x + Math.cos(base + da) * r, z = m.z + Math.sin(base + da) * r;
      if (ok(x, z)) return { ...m, x, z };
    }
    return m;
  }

  // a sentry dropped without a sound: some seconds later their net asks for a check-in, heard from
  // the radio of whichever hostile is near the player (if any is)
  silentKill(e) {
    const ctx = this.ctx;
    const t0 = ctx.time;
    if (t0 - (this._lastCheck ?? -99) < 30) return;
    this._lastCheck = t0;
    setTimeout(() => {
      if (!ctx.player?.alive) return;
      const near = this.barks.nearest(ctx.player.pos, 55, o => o.state !== 'combat');
      if (near) this.barks.radio(near, Math.random() < 0.5 ? 'hq.check1' : 'hq.check2');
    }, 8000 + Math.random() * 5000);
  }

  get alive() { return this.enemies.filter(e => !e.dead); }

  spawn(opts) {
    const e = new Enemy(this, opts);
    this.enemies.push(e);
    return e;
  }

  squad(members, opts = {}) {
    // difficulty thins every squad (the leader always comes)
    const keep = Math.max(1, Math.round(members.length * difficultyOf(this.ctx.settings).count));
    if (keep < members.length) members = members.slice(0, keep);
    const sq = { id: this.squads.length, members: [], movers: 0, lastGrenade: -100, objective: opts.objective || null, tag: opts.tag };
    // kit: the radio-carrying leader loadout only for real squads; pairs and lone sentries dress as riflemen
    if (!opts.exempt) members = members.map(m => this._safeSpot(m));
    members.forEach((m, i) => { const e = this.spawn({ kit: i === 0 && members.length >= 3 ? 'leader' : 'rifleman', ...m, squad: sq }); sq.members.push(e); });
    if (sq.members[0]) sq.members[0].role = 'leader';
    if (sq.members[2]) sq.members[2].role = 'flanker';
    this.squads.push(sq);
    return sq;
  }

  clear() {
    for (const e of this.enemies) this.ctx.scene.remove(e.model.root);
    this.enemies = []; this.squads = [];
    for (const c of this.cover) c.taken = null;
    for (const l of this.loot) { this.ctx.scene.remove(l.mesh); l.beacon.dispose(); }
    this.loot = [];
    this.safe = null;
  }

  alertSquad(src, pos) {
    if (!src.squad) return;
    const k = difficultyOf(this.ctx.settings).react;
    for (const m of src.squad.members) if (!m.dead && m !== src) setTimeout(() => { if (!m.dead) m._learn(pos, false); }, (400 + Math.random() * 900) * k);
  }

  alertAll(pos) { for (const e of this.alive) e._learn(pos, false); }

  onNoise({ pos, radius, kind, player }) {
    // opening fire (or any blast) gives the position away
    if (this.safe && ((kind === 'shot' && player) || kind === 'explosion')) this.endSafeArea('noise');
    if (kind === 'step') radius *= this.concealment();
    for (const e of this.enemies) {
      if (e.dead) continue;
      const d = e.pos.distanceTo(pos);
      if (d > radius) continue;
      if (kind === 'step') {
        if (e.state !== 'combat') { e.alert = Math.min(1.2, e.alert + 0.35); e.suspect = pos.clone(); if (e.state !== 'suspicious') { e.state = 'suspicious'; this.barks.say(e, 'suspicious', { chance: 0.6, cd: 12 }); } e.suspT = 7; }
      } else if (kind === 'shot' || kind === 'explosion') {
        const err = Math.min(25, d * 0.18);
        const guess = pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * err, 0, (Math.random() - 0.5) * err));
        if (d < radius * 0.6 || kind === 'explosion') e._learn(guess, false);
        else if (e.state !== 'combat') { e.state = 'suspicious'; e.suspect = guess; e.suspT = 10; e.alert = Math.max(e.alert, 0.6); }
      }
    }
  }

  // bullets fired by the player passing near enemies suppress them
  bulletPassed(a, b) {
    for (const e of this.enemies) {
      if (e.dead) continue;
      const r = segPointDist(a, b, e.chest);
      if (r.d < 2.6 && r.t > 0.01) {
        e.suppression = Math.min(1, e.suppression + 0.3 * (1 - r.d / 2.6));
        if (e.state !== 'combat') e._learn(a, false);
      }
    }
  }

  // Aim assist: 0..1 for how close the view ray passes to a visible enemy's body (1 = dead centre); assistTarget is that enemy.
  aimAssistAt(o, d, range) {
    let best = 0;
    this.assistTarget = null;
    for (const e of this.enemies) {
      if (e.dead) continue;
      _v.copy(e.chest).sub(o);
      const t = _v.dot(d);
      if (t < 2 || t > range) continue;
      const perp = Math.sqrt(Math.max(0, _v.lengthSq() - t * t));
      const rad = 0.45 + t * 0.01;
      if (perp >= rad) continue;
      const k = 1 - perp / rad;
      if (k > best && !this.ctx.physics.segmentBlocked(o, e.chest.clone())) { best = k; this.assistTarget = e; }
    }
    return best;
  }

  // assist > 0 forgives the player's near misses, a little more at range (hitZone in ballistics.js says how)
  raycast(o, d, maxT, shooter, assist = 0, travelled = 0) {
    let best = null;
    for (const e of this.enemies) {
      if (e.dead || e === shooter) continue;
      if (e.pos.distanceToSquared(o) > (maxT + 3) * (maxT + 3)) continue;
      // quick bounding sphere reject
      const c = _v.set(e.pos.x, e.pos.y + 1, e.pos.z);
      // Keep the same angular tolerance when a shot crosses from hitscan to short projectile segments.
      const extra = assist ? assist * 0.0025 * (travelled + e.pos.distanceTo(o)) : 0;
      if (raySphere(o, d, c, 1.3 + (assist ? 0.5 + extra : 0)) < 0) continue;
      // the bones still hold the pose of the last drawn frame, which is what the player aimed at
      e.model.root.updateMatrixWorld(true);
      const h = hitZone(o, d, e.model.hitboxes(e.hitboxes), assist, extra);
      if (h && h.t < maxT && (!best || h.t < best.t)) best = { t: h.t, point: o.clone().addScaledVector(d, h.t), normal: d.clone().negate(), enemy: e, zone: h.zone };
    }
    return best;
  }

  reveal(pos, radius, dur) {
    let n = 0;
    for (const e of this.alive) if (e.pos.distanceTo(pos) < radius) { e.revealed = Math.max(e.revealed, dur); n++; }
    return n;
  }

  findInCone(pos, dir, range, cosHalf) {
    for (const e of this.alive) {
      const dx = e.pos.x - pos.x, dz = e.pos.z - pos.z, d = Math.hypot(dx, dz);
      if (d < range && (dx * dir.x + dz * dir.z) / (d || 1) > cosHalf) return e;
    }
    return null;
  }

  explosionDamage(pos, radius, maxDmg, owner, dir = null) {
    for (const e of this.alive) {
      const c = e.chest;
      const d = c.distanceTo(pos);
      if (d > radius) continue;
      let k = Math.pow(1 - d / radius, 1.4);
      if (dir) { const to = c.clone().sub(pos).normalize(); k *= clamp(to.dot(dir) * 1.5, 0.15, 1); }
      const blocked = this.ctx.physics.segmentBlocked(pos.clone().add(new THREE.Vector3(0, 0.4, 0)), c);
      const dmg = maxDmg * k * (blocked ? 0.3 : 1);
      e.damage(dmg, 'torso', owner, c.clone().sub(pos).normalize(), c);
    }
  }

  onDeath(e) {
    // loot drops (scavenging)
    const r = Math.random();
    if (r < 0.38) this._dropLoot(e.pos, 'med');
    else if (r < 0.85) this._dropLoot(e.pos, 'ammo');
  }

  // an IFAK or an ammo can, tossed from the body as it falls (src/world/pickups.js)
  _dropLoot(pos, kind) {
    const mesh = buildPickup(kind); mesh.scale.setScalar(LOOT_SCALE);
    const ph = this.ctx.physics;
    const drop = new Drop(kind, mesh, pos.clone().add(new THREE.Vector3(0, 0.95, 0)), (x, z, yh) => ph.groundAt(x, z, yh, 1).y);
    this.ctx.scene.add(mesh);
    this.loot.push({ kind, mesh, drop, pos: drop.pos, beacon: new Beacon(kind, this.ctx.scene), pull: 0 });
  }

  // ---------------- the terminal assault: a node graph into the bunker, and breachers ----------------
  // Waypoint graph with line-of-sight edges and A* (the Half-Life node-graph approach): enough for one building,
  // and the bunker is the only place the AI has to get into. Nodes come from the TOC (src/world/toc.js).
  _nav() {
    if (this.navG !== undefined) return this.navG;
    const n = this.ctx.structures?.tocNav;
    if (!n) return (this.navG = null);
    const gates = this.ctx.structures.outpostGates ?? [];
    const nodes = [...gates.flat(), ...n.corners, n.out, n.door, n.mid, n.desk];
    const g = { n, nodes, out: nodes.length - 4, door: nodes.length - 3, mid: nodes.length - 2, desk: nodes.length - 1, adj: nodes.map(() => []) };
    // fixed links: through each perimeter gate, and the way in (step, door, mid-room, desk); the rest by sight
    const link = (a, b) => { const d = nodes[a].distanceTo(nodes[b]); g.adj[a].push([b, d]); g.adj[b].push([a, d]); };
    gates.forEach((_, i) => link(2 * i, 2 * i + 1));
    const linked = (a, b) => g.adj[a].some(([j]) => j === b);
    link(g.out, g.door); link(g.door, g.mid); link(g.mid, g.desk);
    for (let i = 0; i < g.out; i++) for (let j = i + 1; j <= g.out; j++) if (!linked(i, j) && this._clear(nodes[i], nodes[j])) link(i, j);
    return (this.navG = g);
  }
  // can a soldier walk straight from a to b? two rays, at knee and chest height, ignoring the lie of the land
  // two rays, at knee and chest height, hugging the ground in short legs so a slope can't lift them over a wall
  _clear(a, b) {
    const T = this.ctx.terrain, n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 3));
    const at = (k, h) => { const t = k / n, x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t; return new THREE.Vector3(x, (k === 0 ? a.y : k === n ? b.y : T.heightAt(x, z)) + h, z); };
    for (const h of [0.45, 1.1]) for (let k = 0; k < n; k++) {
      if (this.ctx.physics.segmentBlocked(at(k, h), at(k + 1, h), { noTerrain: true, ignore: c => c.surface === 'metal' && c.hy < 0.2 })) return false;
    }
    return true;
  }
  inRoom(p) { const r = this._nav()?.n.room; return !!r && Math.abs(p.x - r.x) < r.hx && Math.abs(p.z - r.z) < r.hz && p.y > r.y0 - 0.5 && p.y < r.y1; }
  // A* from a position to the desk; returns world waypoints
  _planBreach(from) {
    const g = this._nav(); if (!g) return null;
    const start = g.nodes.length, N = g.nodes, adj = g.adj.map(a => a.slice()); adj.push([]);
    if (this.inRoom(from)) adj[start].push([g.desk, from.distanceTo(N[g.desk])]);
    else for (let i = 0; i <= g.out; i++) if (this._clear(from, N[i])) adj[start].push([i, from.distanceTo(N[i])]);
    // nothing in view yet (still out among the trees and outbuildings): head for the nearest waypoint, replan on the way
    if (!adj[start].length) { let k = 0; for (let i = 1; i <= g.out; i++) if (from.distanceTo(N[i]) < from.distanceTo(N[k])) k = i; adj[start].push([k, from.distanceTo(N[k])]); }
    const pos = i => (i === start ? from : N[i]);
    const gs = new Map([[start, 0]]), prev = new Map(), open = new Set([start]);
    while (open.size) {
      let cur = null, best = Infinity;
      for (const i of open) { const f = gs.get(i) + pos(i).distanceTo(N[g.desk]); if (f < best) { best = f; cur = i; } }
      if (cur === g.desk) break;
      open.delete(cur);
      for (const [j, d] of adj[cur]) { const t = gs.get(cur) + d; if (t < (gs.get(j) ?? Infinity)) { gs.set(j, t); prev.set(j, cur); open.add(j); } }
    }
    if (!prev.has(g.desk) && start !== g.desk) return null;
    const out = []; for (let i = g.desk; i !== start; i = prev.get(i)) out.unshift({ p: N[i], node: i });
    return out;
  }

  // During the hold, one soldier at a time (two if the player has walked away) is the breacher: the rest fight
  // from cover, the breacher works round to the door, frags the room if Wraith is inside, goes in and starts
  // pulling the spike. When one dies another takes over after a pause, shorter if nobody is guarding the room.
  updateAssault(dt, holdT) {
    const g = this._nav(); if (!g) return;
    const P = this.ctx.player, away = P.pos.distanceTo(g.n.desk) > 28;
    this.breachWait = (this.breachWait ?? 14) - dt * (away ? 3 : 1);
    const breachers = this.enemies.filter(e => !e.dead && e.breach);
    if (breachers.length >= (away ? 2 : 1) || this.breachWait > 0) return;
    let pick = null, best = Infinity;
    for (const e of this.enemies) {
      if (e.dead || e.breach || !e.objective || e.state !== 'combat' || e.ride) continue;
      const d = e.pos.distanceTo(g.n.out); if (d < best) { best = d; pick = e; }
    }
    if (!pick) return;
    pick.breach = { stage: 'move', path: null, i: 0, t: 0, replan: 0 };
    if (pick.cover) { pick.cover.taken = null; pick.cover = null; }
    this.barks.say(pick, 'push', { force: true, squadCD: 4 });
    this.breachWait = away ? 4 : 10;
  }

  _breach(e, dt) {
    const b = e.breach, g = this._nav(), P = this.ctx.player;
    if (!g) { e.breach = null; return; }
    b.t += dt; b.replan -= dt;
    if (b.stage === 'move' || b.stage === 'enter') {
      if (!b.path || b.replan <= 0) { b.path = this._planBreach(e.pos); b.i = 0; b.replan = 3; if (!b.path) { e.breach = null; return; } }
      let wp = b.path[b.i];
      if (wp && Math.hypot(e.pos.x - wp.p.x, e.pos.z - wp.p.z) < (wp.node === g.desk ? 1.3 : 1.0)) {
        if (wp.node === g.desk) { b.stage = 'sabotage'; e.moveTarget = null; return; }
        if (wp.node === g.out && b.stage === 'move' && this.inRoom(P.pos)) { b.stage = 'stack'; b.t = 0; e.moveTarget = null; return; }
        if (wp.node === g.out) b.stage = 'enter';
        wp = b.path[++b.i];
      }
      if (wp) { e.moveTarget = wp.p; e.run = true; }
      e.passThrough = true;
    } else if (b.stage === 'stack') {
      // stacked beside the door: a beat to listen, then frag the room (from cover of the door jamb)
      e.moveTarget = null; e.crouch = 0.4; e.run = false;
      e.yaw = turnTo(e.yaw, Math.atan2(-(g.n.door.x - e.pos.x), -(g.n.door.z - e.pos.z)), 6, dt, e);
      if (b.t > 1.2 && !b.thrown) {
        b.thrown = true;
        if (e.grenades > 0) { const m = g.n.mid; this._throwGrenade(e, new THREE.Vector3(m.x - 0.6, m.y + 0.2, m.z - 0.8), 'frag'); e.grenades--; b.t = -1.6; }
      }
      if (b.thrown && b.t > 0.4) { b.stage = 'enter'; b.path = null; this.barks.say(e, 'push', { force: true, cd: 0 }); }
    } else if (b.stage === 'sabotage') {
      // at the desk pulling the spike; turn and fight if Wraith is right there
      e.moveTarget = null; e.run = false; e.crouch = 0;
      const close = e.know.visible && e.pos.distanceTo(P.pos) < 9;
      const t = close ? P.pos : this.ctx.structures.terminal.pos;
      e.yaw = turnTo(e.yaw, Math.atan2(-(t.x - e.pos.x), -(t.z - e.pos.z)), close ? 7 : 4, dt, e);
      e.aim = close ? 1 : 0.25;
      if (Math.hypot(e.pos.x - g.n.desk.x, e.pos.z - g.n.desk.z) > 1.6) { b.stage = 'enter'; b.path = null; }
    }
  }

  // Fighting along a fixed route (the freighter's stairs): press on while Wraith is out of sight, plant the feet and
  // shoot when they aren't, then push again. The end of the path is the objective.
  _followPath(e, dist, dt) {
    const wp = e.path[e.pathI];
    e.holdT = Math.max(0, (e.holdT || 0) - dt);
    if (!wp) { e.moveTarget = null; e.run = false; return; }
    if (Math.hypot(e.pos.x - wp[0], e.pos.z - wp[2]) < 0.75 && Math.abs(e.pos.y - wp[1]) < 1.1) { e.pathI++; return; }
    if (e.know.visible && !e._sawT) { e._sawT = true; e.holdT = 0.9 + Math.random() * 1.6; } else if (!e.know.visible) e._sawT = false;
    if (e.know.visible && e.holdT <= 0 && Math.random() < dt * 0.35) e.holdT = 0.8 + Math.random() * 1.2;
    if (e.holdT > 0 && e.know.visible) { e.moveTarget = null; e.run = false; return; }
    e.moveTarget = new THREE.Vector3(wp[0], 0, wp[2]); e.run = dist > 9 || !e.know.visible;
  }

  // ---------------- cover selection ----------------
  findCover(e, threat, opts = {}) {
    let best = null, bestS = -1e9;
    const pref = opts.pref ?? 24;
    const maxR = opts.radius ?? 32;
    const flankDir = opts.flank ? opts.flank : 0;
    for (const c of this.cover) {
      if (c.taken && c.taken !== e) continue;
      const dx = c.x - e.pos.x, dz = c.z - e.pos.z;
      const travel = Math.hypot(dx, dz);
      if (travel > maxR) continue;
      const tx = threat.x - c.x, tz = threat.z - c.z;
      const dist = Math.hypot(tx, tz);
      if (dist < 7) continue;
      // obstacle must sit between cover point and threat
      const ox = c.ox - c.x, oz = c.oz - c.z;
      const ol = Math.hypot(ox, oz) || 1;
      const cosA = (ox * tx + oz * tz) / (ol * dist);
      if (cosA < 0.55) continue;
      let s = -Math.abs(dist - pref) * 0.8 - travel * 0.35 + cosA * 6;
      if (opts.objective) s -= c.x !== undefined ? Math.hypot(c.x - opts.objective.x, c.z - opts.objective.z) * 0.5 : 0;
      if (flankDir) {
        // prefer cover rotated around the threat relative to current bearing
        const a0 = Math.atan2(e.pos.z - threat.z, e.pos.x - threat.x), a1 = Math.atan2(c.z - threat.z, c.x - threat.x);
        let da = a1 - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
        s += clamp(da * flankDir, -0.5, 1.2) * 14;
      }
      // avoid crowding squadmates
      for (const o of this.enemies) if (o !== e && !o.dead && o.cover && Math.hypot(o.cover.x - c.x, o.cover.z - c.z) < 3) s -= 8;
      if (s > bestS) { bestS = s; best = c; }
    }
    return best;
  }

  // ---------------- per-frame ----------------
  update(dt) {
    const ctx = this.ctx;
    this.grenadeCD -= dt;
    this._updateSafeArea();
    const P = ctx.player;
    for (const sq of this.squads) sq.movers = sq.members.filter(m => !m.dead && m.moving).length;
    for (const e of this.enemies) {
      if (e.dead) {
        e.deadT += dt;
        e.model.animate(dt, {});
        e._updateTransform();
        if (e.deadT > 90) { ctx.scene.remove(e.model.root); }
        continue;
      }
      if (e.ride) { // riding in a vehicle: the vehicle places them (src/mission/convoy.js); kneel and hold on
        e.model.setDetail(e.pos.distanceToSquared(P.pos) < 28 * 28 ? 0 : 1);
        e.model.animate(dt, { speed: 0, crouch: e.ride.hop ? 0.25 : 1, aim: 0.15, yaw: e.yaw });
        continue;
      }
      this._think(e, dt);
      this._move(e, dt);
      this._shoot(e, dt);
      e.revealed = Math.max(0, e.revealed - dt);
      e.markT = Math.max(0, (e.markT || 0) - dt);
      e.suppression = Math.max(0, e.suppression - dt * 0.35);
      if (e.suppression > 0.6 && !e._pinned) { e._pinned = true; this.barks.say(e, 'suppressed', { chance: 0.6, cd: 8 }); }
      else if (e.suppression < 0.3) e._pinned = false;
      const aimPitch = e.know.pos ? Math.atan2((P.pos.y + P.eyeSmooth * 0.73) - (e.pos.y + 1.4), Math.hypot(P.pos.x - e.pos.x, P.pos.z - e.pos.z)) : 0;
      const d2 = e.pos.distanceToSquared(P.pos);
      e.model.setDetail(d2 < 28 * 28 ? 0 : 1);
      const gnd = e.model.groundAt; if (d2 > 35 * 35) e.model.groundAt = null;
      e.model.animate(dt, { speed: Math.hypot(e.vel.x, e.vel.z), crouch: e.crouch, aim: e.aim, relax: e.relax, aimPitch, firing: e.firingT > 0, vx: e.vel.x, vz: e.vel.z, yaw: e.yaw, wantX: e.wantX, wantZ: e.wantZ });
      e.model.groundAt = gnd;
      e._updateTransform();
      // shadows only for nearby soldiers
      const near = d2 < 70 * 70;
      if (near !== e._near) { e._near = near; e.model.root.traverse(o => { if (o.isMesh) o.castShadow = near; }); }
    }
    // the player's frags: whoever is closest to one shouts a warning
    for (const it of ctx.throwables?.items ?? []) {
      if (it.kind !== 'frag' || it.owner !== 'player' || it.warned || it.t < 0.5) continue;
      const e = this.barks.nearest(it.pos, 8);
      if (e) { it.warned = true; this.barks.say(e, 'dodge', { force: true, cd: 0 }); }
    }
    // loot pickup
    for (let i = 0; i < this.loot.length; i++) {
      const l = this.loot[i];
      if (l.pull > 0) {
        // magnet: once taken, it flies up into Wraith's hands and shrinks away
        l.pull = Math.min(1, l.pull + dt / 0.2);
        const to = P.camera.position.clone().add(new THREE.Vector3(0, -0.45, 0)), k = l.pull * l.pull;
        l.mesh.position.lerpVectors(l.from, to, k); l.mesh.scale.setScalar(LOOT_SCALE * (1 - 0.8 * k));
        l.beacon.group.visible = false;
        if (l.pull >= 1) { ctx.scene.remove(l.mesh); l.beacon.dispose(); this.loot.splice(i--, 1); }
        continue;
      }
      l.drop.update(dt);
      l.beacon.update(dt, l.pos, P.camera.position, ctx.time);
      if (!P.alive || l.drop.t < 0.3 || l.pos.distanceTo(P.pos) > 2.0) continue;
      if (l.kind === 'med') { P.meds++; ctx.hud?.toast('+1 MED-POUCH'); ctx.audio.play('velcro', { volume: 0.55 }); }
      else {
        // with every reserve full the can stays on the ground for later, as in Halo and Doom
        if (!ctx.weapons.addAmmo(0.35)) { if (ctx.time - (this._fullT ?? -9) > 4) { this._fullT = ctx.time; ctx.hud?.toast('AMMO FULL'); } continue; }
        ctx.hud?.toast('+ AMMO'); ctx.audio.play('magIn', { volume: 0.6 }); ctx.audio.play('casingHard', { volume: 0.35, delay: 0.05 });
      }
      ctx.hud?.pickupFlash?.(l.kind);
      l.pull = 1e-4; l.from = l.mesh.position.clone();
    }
  }

  _perceive(e) {
    const ctx = this.ctx, P = ctx.player;
    if (!P.alive) { e.know.visible = false; return; }
    const target = P.camera.position;
    const d = e.pos.distanceTo(P.pos);
    const wv = ctx.weather.visibility;
    const D = difficultyOf(ctx.settings);
    let range = wv * 1.05 * D.vis * this.concealment();
    if (P.stance === 'prone') range *= 0.42; else if (P.stance !== 'stand') range *= 0.68;
    if (P.sprinting) range *= 1.2;
    if (ctx.player.litByFlood) range *= 1.35;
    if (e.state === 'combat') range *= 1.35;
    // concealment in dense undergrowth
    const veg = ctx.terrain.grassAt(P.pos.x, P.pos.z) * 0.3 + ctx.terrain.canopyAt(P.pos.x, P.pos.z) * 0.25;
    if (P.stance !== 'stand') range *= 1 - (P.stance === 'prone' ? Math.min(0.75, veg * 1.6) : veg);
    let visible = false;
    if (d < range) {
      const dx = P.pos.x - e.pos.x, dz = P.pos.z - e.pos.z;
      const fx = -Math.sin(e.yaw), fz = -Math.cos(e.yaw);
      const cos = (dx * fx + dz * fz) / (d || 1);
      const fov = e.state === 'combat' ? -0.2 : 0.42;
      if (cos > fov || d < 4) {
        const eye = e.eye.clone();
        const chest = P.aimPoint('chest'), hid = q => ctx.physics.segmentBlocked(eye, q, { ignore: c => c.noBlock });
        // remember which part shows: a head leaned round a corner is what gets shot at, not the wall the body is behind
        const headHid = hid(target), chestHid = hid(chest), blocked = headHid && chestHid;
        e.know.part = chestHid ? 'head' : headHid ? 'chest' : null;
        if (!blocked && !ctx.fx.smokeBlocks(eye, target)) visible = true;
      }
    }
    e.know.visible = visible;
    if (visible) {
      const k = 1 - d / range;
      const rate = (0.6 + k * 3.2) * (P.speed > 3 ? 1.5 : 1) * (e.state === 'combat' ? 4 : 1) * D.alert;
      e.alert = Math.min(1.5, e.alert + rate * 0.15);
      if (e.alert >= 1) { e._learn(P.pos, true); this.alertSquad(e, P.pos); }
      else if (e.state === 'patrol' || e.state === 'guard') { e.state = 'suspicious'; e.suspect = P.pos.clone(); e.suspT = 6; this.barks.say(e, 'suspicious', { chance: 0.7, cd: 12 }); }
    } else e.alert = Math.max(0, e.alert - 0.15 * 0.12);
  }

  _think(e, dt) {
    const ctx = this.ctx, P = ctx.player;
    if (e.path && e.state !== 'combat') e._learn(P.pos, false);
    e.perceiveT -= dt;
    if (e.perceiveT <= 0) { e.perceiveT = 0.15 + Math.random() * 0.08; this._perceive(e); }
    if (e.reactT > 0) { e.reactT -= dt; }
    e.decideT -= dt;
    const now = ctx.time;
    e.relax = e.state === 'patrol' ? 1 : 0; // weapon stance: sling carry on patrol (src/ai/soldier.js animate)
    if (e.state === 'patrol') {
      e.aim = 0; e.crouch = 0; e.run = false;
      if (e.guard || !e.route) {
        e.moveTarget = null;
        e.lookT = (e.lookT ?? 0) - dt;
        if (e.lookT <= 0) { e.lookT = 3 + Math.random() * 4; e.lookYaw = (e.baseYaw ?? (e.baseYaw = e.yaw)) + (Math.random() - 0.5) * 2.2; }
        e.yaw = damp(e.yaw, e.lookYaw || e.yaw, 1.5, dt);
      } else {
        const wp = e.route[e.routeIdx];
        if (!e.moveTarget) e.moveTarget = new THREE.Vector3(wp[0], 0, wp[1]);
        if (Math.hypot(e.pos.x - e.moveTarget.x, e.pos.z - e.moveTarget.z) < 1.5) {
          e.idleT += dt;
          if (e.idleT > 2 + Math.random() * 3) { e.idleT = 0; e.routeIdx = (e.routeIdx + 1) % e.route.length; e.moveTarget = null; }
        }
      }
    } else if (e.state === 'suspicious') {
      e.suspT -= dt;
      e.aim = 0; e.run = false; // low ready: alert, rifle down, eyes up
      if (e.suspect) {
        const d = Math.hypot(e.suspect.x - e.pos.x, e.suspect.z - e.pos.z);
        e.moveTarget = d > 3 && e.suspT < 5 && !e.post ? e.suspect : null;
        e.yaw = turnTo(e.yaw, Math.atan2(-(e.suspect.x - e.pos.x), -(e.suspect.z - e.pos.z)), 3, dt, e);
      }
      if (e.suspT <= 0) { e.state = 'patrol'; e.moveTarget = null; e.alert = 0.3; this.barks.say(e, 'clear', { chance: 0.5, cd: 12 }); }
    } else if (e.state === 'combat') {
      const age = now - e.know.time;
      const threat = e.know.pos || P.pos;
      const dist = e.pos.distanceTo(threat);
      // shoulder the rifle only to engage (seen target, a burst on, suppressing from cover, or just fired) and hold it
      // up a moment after; otherwise low ready, and high port on the run. A rifle is never carried shouldered.
      const engaging = e.burstLeft > 0 || (e.firingT ?? -9) > -1.2 || (e.know.visible && (!e.run || dist < 15)) || (e.inCover && e.know.seen && age < 3);
      e.aimHold = engaging ? 1.4 : Math.max(0, (e.aimHold || 0) - dt);
      e.aim = e.run && dist > 15 ? 0 : e.aimHold > 0 ? 1 : 0.1;
      if (age > 22 && !e.objective && e.post) { e.state = 'patrol'; e.alert = 0.4; e.baseYaw = e.yaw; }
      else if (age > 22 && !e.objective) { e.state = 'search'; e.searchT = 15; e.moveTarget = threat.clone(); e.run = false; this.barks.say(e, 'search', { squadCD: 15 }); }
      // decide movement (a breacher follows its own plan)
      if (e.breach) { this._breach(e, dt); if (e.breach) e.decideT = 0.5; }
      else if (e.path) this._followPath(e, dist, dt);
      else if (e.post) { e.moveTarget = null; e.run = false; e.inCover = true; }
      else if (e.decideT <= 0) {
        e.decideT = 0.6 + Math.random() * 0.9;
        const sq = e.squad;
        const coverOK = e.cover && e.inCover;
        const flanking = difficultyOf(ctx.settings).flank && e.role === 'flanker' && (e.suppression > 0.4 || (age > 4 && e.know.seen));
        const tooFar = dist > 55;
        const objectiveRush = e.objective && (!e.know.visible || dist > 25);
        const canMove = !sq || dist > 40 || sq.movers < Math.max(1, Math.ceil(sq.members.filter(m => !m.dead).length / 2));
        if ((!coverOK || flanking || tooFar || objectiveRush || (e.inCover && Math.random() < 0.12)) && canMove && !(e.suppression > 0.8 && coverOK)) {
          const ref = objectiveRush ? e.objective : threat;
          const c = this.findCover(e, threat, {
            pref: e.objective ? 16 : (e.role === 'flanker' ? 18 : 26), radius: e.objective ? 40 : 30,
            flank: flanking ? (e.flankSide || (e.flankSide = Math.random() < 0.5 ? 1 : -1)) : 0,
            objective: objectiveRush ? ref : null,
          });
          if (c && c !== e.cover) {
            if (e.cover) e.cover.taken = null;
            e.cover = c; c.taken = e; e.inCover = false;
            e.moveTarget = new THREE.Vector3(c.x, 0, c.z); e.run = true;
            if (flanking) this.barks.say(e, 'flank', { chance: 0.7, squadCD: 12 });
            else if (objectiveRush) this.barks.say(e, 'push', { chance: 0.5, squadCD: 14 });
          } else if (!c && (objectiveRush || tooFar)) {
            // no cover: advance directly
            const t = objectiveRush ? e.objective : threat;
            const dir = new THREE.Vector3(t.x - e.pos.x, 0, t.z - e.pos.z).normalize();
            e.moveTarget = e.pos.clone().addScaledVector(dir, 10); e.run = true;
          }
        }
        // grenades: flush a player hiding in cover
        if (e.grenades > 0 && this.grenadeCD <= 0 && this.concealment() >= 1 && !this.shielded && !e.know.visible && age < 6 && age > 1.5 && dist > 8 && dist < 32 && (!sq || now - sq.lastGrenade > 14) && Math.random() < 0.5 * difficultyOf(ctx.settings).nade) {
          this._throwGrenade(e, threat, 'frag');
          e.grenades--; this.grenadeCD = 10; if (sq) sq.lastGrenade = now;
        } else if (e.smokes > 0 && e.suppression > 0.6 && e.moving && Math.random() < 0.4) {
          const mid = e.pos.clone().lerp(threat, 0.35);
          this._throwGrenade(e, mid, 'smoke'); e.smokes--;
        }
      }
      // in cover: crouch when hidden / suppressed, stand to peek & shoot
      if (e.breach && e.breach.stage !== 'move' && e.breach.stage !== 'enter') { /* posture set by _breach */ }
      else if (e.inCover) {
        const peek = e.suppression < 0.55 && (e.burstLeft > 0 || e.fireCD < 0.4);
        e.crouch = peek ? (e.cover && e.cover.h > 1.5 ? 0 : 0) : 1;
        if (e.cover && e.cover.h < 1.0) e.crouch = peek ? 0.6 : 1;
      } else e.crouch = e.run ? 0 : 0.3;
      // face the threat when not running
      const ty = Math.atan2(-(threat.x - e.pos.x), -(threat.z - e.pos.z));
      e.faceYaw = null;
      if (e.breach && (e.breach.stage === 'stack' || e.breach.stage === 'sabotage')) { /* facing set by _breach */ }
      else if (!e.run) e.yaw = turnTo(e.yaw, ty, 7, dt, e);
      else if (dist < 25) e.faceYaw = ty; // running close by: _move leans the heading toward the threat
    } else if (e.state === 'search') {
      e.searchT -= dt; e.aim = 0.5; e.crouch = 0.2; // high ready: rifle half up, sweeping
      if (e.moveTarget && e.pos.distanceTo(e.moveTarget) < 2) e.moveTarget = e.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 20, 0, (Math.random() - 0.5) * 20));
      if (e.searchT <= 0) { e.state = e.route ? 'patrol' : 'patrol'; e.moveTarget = null; }
    }
  }

  _throwGrenade(e, target, kind) {
    const from = e.pos.clone().add(new THREE.Vector3(0, 1.6, 0));
    const T = Math.max(0.9, from.distanceTo(target) / 15 + 0.35);
    const v = new THREE.Vector3((target.x - from.x) / T, (target.y + 0.2 - from.y + 0.5 * 9.8 * T * T) / T, (target.z - from.z) / T);
    v.x += (Math.random() - 0.5) * 2; v.z += (Math.random() - 0.5) * 2;
    this.ctx.throwables.throw(kind, from, v, { owner: e, fuse: T + 1.1 });
    this.ctx.audio.play3D('throw', from, { volume: 0.5, maxDist: 40 });
    this.barks.say(e, kind === 'frag' ? 'frag' : 'smoke', { force: true, cd: 0 });
    if (kind === 'frag') this.ctx.hud?.grenadeWarning(target);
  }

  _move(e, dt) {
    const ctx = this.ctx;
    let tx = 0, tz = 0, speed = 0, face = null;
    e.moving = false;
    if (e.moveTarget && e.reactT <= 0) {
      const dx = e.moveTarget.x - e.pos.x, dz = e.moveTarget.z - e.pos.z, d = Math.hypot(dx, dz);
      if (d > (e.path ? 0.15 : 0.6)) {
        tx = dx / d; tz = dz / d;
        speed = e.run ? (e.suppression > 0.5 ? 2.8 : 3.2) : (e.state === 'combat' ? 2.2 : 1.45);
        if (e.crouch > 0.6) speed *= 0.55;
        if (e.state === 'combat' && !e.breach && !e.path) speed = Math.min(speed, 0.5 + Math.sqrt(2 * 3.5 * (d - 0.6))); // brake into cover
        if (e.breach && this.inRoom(e.pos)) speed = Math.min(speed, 2.4); // inside: rifle up, no sprinting
        e.moving = true;
        // obstacle avoidance + separation
        let ax = 0, az = 0;
        if (!e.path && (!e.breach || e.breach.stage === 'move')) ctx.physics.forEachNear(e.pos.x, e.pos.z, 2.5, c => {
          if (c.type === 1 && c.top < e.pos.y + 0.5) return;
          const ox = e.pos.x - c.x, oz = e.pos.z - c.z, od = Math.hypot(ox, oz);
          const rr = (c.type === 2 ? Math.max(c.hx, c.hz) : c.r) + 1.0;
          if (od < rr && od > 0.01 && (ox * tx + oz * tz) < 0) { const k = (rr - od) / rr; ax += ox / od * k; az += oz / od * k; }
        });
        for (const o of this.enemies) {
          if (o === e || o.dead) continue;
          const ox = e.pos.x - o.pos.x, oz = e.pos.z - o.pos.z, od = Math.hypot(ox, oz);
          if (od < 1.4 && od > 0.01) { ax += ox / od * (1.4 - od); az += oz / od * (1.4 - od); }
        }
        tx += ax * 1.2; tz += az * 1.2;
        const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
        if (e.state !== 'combat' || e.run) face = Math.atan2(-tx, -tz);
      } else {
        if (e.state === 'combat') { if (e.cover) e.inCover = true; e.run = false; } // arrived: stop sprinting so it can return fire
        e.moveTarget = e.state === 'combat' ? null : e.moveTarget;
      }
    }
    if (e.state === 'combat' && e.run && e.faceYaw != null) { // the heading splits between travel and threat
      let d = face === null ? 0 : e.faceYaw - face; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      face = face === null ? e.faceYaw : face + d * 0.4;
    }
    if (face !== null) e.yaw = turnTo(e.yaw, face, 6, dt, e);
    // a body has mass: limited acceleration, so starts, stops and direction changes take a step or two
    e.wantX = tx * speed; e.wantZ = tz * speed;
    const dvx = tx * speed - e.vel.x, dvz = tz * speed - e.vel.z, dv = Math.hypot(dvx, dvz);
    const cur = Math.hypot(e.vel.x, e.vel.z), acc = speed < cur ? 7 : e.run ? 5.5 : 4;
    const k = dv > 0 ? Math.min(1, (acc * dt) / dv) : 0;
    e.vel.x += dvx * k; e.vel.z += dvz * k;
    e.pos.x += e.vel.x * dt; e.pos.z += e.vel.z * dt;
    ctx.physics.resolve(e.pos, 0.32, 1.7, 0.55);
    const g = ctx.physics.groundAt(e.pos.x, e.pos.z, e.pos.y + 0.6, 0.65, 0.3);
    e.pos.y = damp(e.pos.y, g.y, 18, dt);
    // stuck detection
    e.stuckT += dt;
    if (e.stuckT > 1.5) {
      if (e.moving && e.pos.distanceTo(e.lastPos) < 0.5) {
        const side = Math.random() < 0.5 ? 1 : -1;
        if (e.path) { e.pos.x += -tz * side * 0.25; e.pos.z += tx * side * 0.25; } // on the stairs: a shoulder past whoever is in the way
        else e.moveTarget = e.pos.clone().add(new THREE.Vector3(-tz * side * 4 - tx * 2, 0, tx * side * 4 - tz * 2));
        if (e.cover) { e.cover.taken = null; e.cover = null; }
      }
      e.stuckT = 0; e.lastPos.copy(e.pos);
    }
    // footsteps audible to the player
    if (e.moving) {
      e.stepDist += speed * dt;
      if (e.stepDist > (e.run ? 2.3 : 1.8)) {
        e.stepDist = 0;
        const d = e.pos.distanceTo(ctx.player.pos);
        if (d < 32) {
          // the floor they are really on: boots on the steel overhead say "above you" before any ear model does
          const s = g.surface || ctx.terrain.surfaceAt(e.pos.x, e.pos.z);
          const name = { mud: 'stepMud', gravel: 'stepGravel', sand: 'stepDirt', sandbag: 'stepDirt', concrete: 'stepConcrete', metal: 'stepMetal', wood: 'stepWood', grass: 'stepGrass', water: 'stepWater', rock: 'stepRock', dirt: 'stepDirt' }[s] || 'stepForest';
          // a hostile closing in unseen is what you most need to hear
          const P = ctx.player, f = P.forward, ahead = ((e.pos.x - P.pos.x) * f.x + (e.pos.z - P.pos.z) * f.z) / (d || 1);
          const threat = e.state === 'combat' || e.state === 'suspicious' ? Math.max(0, 1 - d / 18) * (ahead > 0.6 && e.know.visible ? 0.4 : 1) * (e.run ? 1 : 0.75) : 0;
          ctx.audio.play3D(name, e.pos, { volume: (e.run ? 0.8 : 0.45) * (1 - ctx.weather.rainAmount * 0.6), maxDist: 32, ref: 2, reverb: 0.05, threat });
        }
      }
    }
    // reach objective (hold-phase interruption)
    // (inside the room and at the desk: pressed against the outside wall no longer counts)
    if (e.objective) { const g = this._nav(); e.atObjective = g ? this.inRoom(e.pos) && Math.hypot(e.pos.x - g.n.desk.x, e.pos.z - g.n.desk.z) < 1.6 : Math.hypot(e.pos.x - e.objective.x, e.pos.z - e.objective.z) < 3.2 && Math.abs(e.pos.y - e.objective.y) < 2.2; }
  }

  _shoot(e, dt) {
    const ctx = this.ctx, P = ctx.player;
    e.firingT = (e.firingT || 0) - dt;
    e.fireCD -= dt;
    if (e.state !== 'combat' || e.reactT > 0 || !P.alive || this.shielded) return;
    const vis = e.know.visible;
    const age = ctx.time - e.know.time;
    const suppressive = !vis && age < 3 && e.know.seen && (e.role === 'leader' || e.inCover) && Math.random() < 0.5;
    if (!vis && !suppressive) { e.burstLeft = 0; return; }
    const target = vis ? P.pos : e.know.pos;
    const d = e.pos.distanceTo(target);
    const D = difficultyOf(ctx.settings);
    // nobody shoots you from further than the weather lets them see you: no rounds out of the fog
    const maxR = Math.min(D.range, ctx.weather.visibility * 0.95 + 5);
    if (d > (vis ? maxR : Math.min(60, maxR))) return;
    // must face roughly toward the target
    const ty = Math.atan2(-(target.x - e.pos.x), -(target.z - e.pos.z));
    let dy = ty - e.yaw; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
    if (Math.abs(dy) > 0.35) return;
    if (e.run && d > 15) return;
    if (e.fireCD > 0) return;
    if (e.burstLeft <= 0) {
      if (e.model.aim < 0.8) { e.aimHold = 1.4; return; } // the rifle comes up to the shoulder before the first round
      if (e.suppression > 0.75 && e.inCover && Math.random() < 0.6) { e.fireCD = 0.8; return; }
      // attack tokens: only so many hostiles may be shooting at you at once; the rest hold, then rotate in
      if (!this._token(e, D.attackers)) { e.fireCD = 0.35 + Math.random() * 0.5; return; }
      e.burstLeft = 3 + Math.floor(Math.random() * 4);
      if (e.shotIdx > 18 && Math.random() < 0.12) { e.shotIdx = 0; e.fireCD = 1.6; this.barks.say(e, 'reload', { cd: 30, squadCD: 12 }); return; }
      e.aimSettle = e.aimSettle ?? 0;
      e.missBurst = vis && e.warn > 0; if (e.missBurst) e.warn--;
    }
    e.burstLeft--; e.shotIdx++;
    e.fireCD = (e.burstLeft > 0 ? 60 / e.weapon.rpm * (1 + Math.random() * 0.3) : 0.55 + Math.random() * 0.9) * (e.burstLeft > 0 ? 1 : D.cd);
    e.firingT = 0.08; e.model.fire = 1; e.markT = 2.5; // markT: HUD fire-marker timer // brief highlight so the shooter is easier to pick out
    // accuracy model
    const muzzle = e.model.b.muzzle.getWorldPosition(new THREE.Vector3());
    const aimPoint = vis
      ? P.aimPoint(e.know.part === 'head' && Math.random() < 0.45 ? 'head' : e.know.part !== 'chest' && Math.random() < 0.18 ? 'head' : 'chest')
      : target.clone().add(new THREE.Vector3(0, 1.2, 0));
    const weatherK = 1 + (1 - ctx.weather.visibility / 150) * 0.6;
    const err = (0.22 + d * 0.016 + Math.min(1, P.speed / 6) * 0.5 + e.suppression * 0.9 + (vis ? 0 : 1.6) + (P.stance === 'prone' ? 0.22 : P.stance !== 'stand' ? 0.12 : 0)) * weatherK / (e.accuracy * D.acc) * (e.shotIdx < 3 ? 1.35 : 1);
    aimPoint.x += (Math.random() - 0.5) * 2 * err; aimPoint.y += (Math.random() - 0.5) * 1.6 * err; aimPoint.z += (Math.random() - 0.5) * 2 * err;
    if (e.missBurst) {
      // a warning burst: snaps past and kicks up the dirt beside you, never into you
      const side = Math.random() < 0.5 ? -1 : 1, rx = P.pos.z - e.pos.z, rz = e.pos.x - P.pos.x, rl = Math.hypot(rx, rz) || 1;
      const off = 1.4 + Math.random() * 1.6;
      aimPoint.set(P.pos.x + rx / rl * side * off, P.pos.y + (Math.random() < 0.6 ? 0.05 : 1.2 + Math.random()), P.pos.z + rz / rl * side * off);
    }
    const from = e.eye.clone();
    const dir = aimPoint.sub(from).normalize();
    ctx.ballistics.fire({ origin: from, dir, def: e.weapon, shooter: e, tracer: e.shotIdx % 3 === 0, muzzle });
    ctx.fx.muzzle(muzzle, dir, 1, false);
    if (vis) ctx.events.emit('enemyFiredOnPlayer', { enemy: e });   // overwatch's "you've been made" keys off this, not off being merely seen
    ctx.audio.play3D('enemyRifle', muzzle, { volume: 1.0, maxDist: 650, reverb: 0.9, absorb: 140, far: ['enemyRifleFar', 130] });
  }
}

// critically damped turn (rate kept on e.yawVel) with a top speed, so bodies wind up and settle instead of snapping
function turnTo(a, b, k, dt, e) {
  let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
  const w = k * 1.6, v = e.yawVel || 0;
  e.yawVel = clamp((v + w * w * d * dt) / (1 + 2 * w * dt + w * w * dt * dt), -4.5, 4.5);
  return a + e.yawVel * dt;
}
