// How sound reaches the ear: through openings, round corners and over walls, or dulled through whatever is in the way.
//
// The approach is Rainbow Six Siege's: a sound behind a wall is not just muffled in place (that points at the enemy through
// the wall), it is heard from the doorway it comes through, as far off as the way round is long. Siege finds the way over
// hand-placed nodes (Louis-Philippe Dion, "Dynamic audio in destructible levels in Rainbow Six: Siege", Game Developer).
// This game has no such nodes, so the listener casts a fan of rays a few times a second and uses the open points along them
// as its nodes, and adds its own last footsteps: you came in by the door, so where you stood in it is where sound bends in
// after you. One fan serves three things:
//   route()        the shortest way in from any source: listener → open point → source
//   space          how closed in and how big the place is, for the reverb
//   reflections()  the nearest big surfaces left and right, for the echo of your own shots
import * as THREE from 'three';

const AROUND = 24, STEPS = [1.2, 2.8, 5, 8.5, 14, 22], REACH = 24, REFRESH = 0.12;
const CORNERS = 16, TRAIL = 24, STRIDE = 0.5; // the listener's own last positions, and metres between them
// what a wall lets through: [dB lost at once, dB per metre, low-pass Hz] by surface
const LOSS = {
  metal: [15, 10, 620], concrete: [18, 26, 420], rock: [18, 22, 420], sandbag: [15, 20, 480], wood: [9, 14, 950], foliage: [1.5, 1.5, 7000],
  ground: [20, 6, 380],
};
const CLEAR = 20000;
const _d = new THREE.Vector3(), _e = new THREE.Vector3(), _s = new THREE.Vector3(), _r = new THREE.Vector3();

// Sound bends round anything smaller than its wavelengths: a trunk, a crate or a railing hides a man but not his footsteps
function soundIgnores(c) {
  if (c._snd !== undefined) return c._snd;
  let small;
  if (c.type === 0) small = c.r < 1.1;
  else if (c.type === 1) small = c.r < 1.2;
  else { const [, b, a] = [c.hx, c.hy, c.hz].sort((x, y) => x - y); small = b < 0.45 || a < 0.9; } // needs two big sides to throw a shadow
  return (c._snd = !!(small || (c.noRay && c.playerClip)));
}

export class Propagation {
  constructor(physics) {
    this.physics = physics;
    this.at = new THREE.Vector3(1e9, 0, 0); this.age = 1e9;
    this.nodes = []; this.trail = []; this.corners = [];
    this.space = { closed: 0, size: 30 }; // share of directions that end nearby, metres to them on average
    this.rays = 0; this._turn = 0;
    this.own = []; this.inside = null; // colliders the source / the listener is inside of: a truck's own body doesn't muffle its engine
    this.opts = { ignore: c => c.noBlock || soundIgnores(c) || c === this.inside || this.own.includes(c) };
    // rings: level, and tilted up (sound comes over a wall as readily as round it)
    this.fan = [];
    for (let i = 0; i < AROUND; i++) { const a = i / AROUND * Math.PI * 2; this.fan.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a))); }
    for (let i = 0; i < 8; i++) { const a = (i + 0.5) / 8 * Math.PI * 2, c = Math.cos(0.8); this.fan.push(new THREE.Vector3(Math.cos(a) * c, Math.sin(0.8), Math.sin(a) * c)); }
    for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI * 2 + 0.2, c = Math.cos(1.2); this.fan.push(new THREE.Vector3(Math.cos(a) * c, Math.sin(1.2), Math.sin(a) * c)); }
    this.fan.push(new THREE.Vector3(0, 1, 0));
    this.slots = this.fan.map(() => ({ t: REACH, hit: null, nodes: [] }));
  }

  _ray(o, d, max) { this.rays++; return this.physics.raycast(o, d, max, this.opts); }

  /** refresh the fan: all of it after a jump, otherwise a few rays a frame, so it costs the same every frame */
  update(pos, dt) {
    const far = this.at.distanceToSquared(pos) > 9;
    if (far) this.trail.length = this.corners.length = 0;
    if (!this.trail.length || this.trail[this.trail.length - 1].distanceToSquared(pos) > STRIDE * STRIDE) { this.trail.push(pos.clone()); if (this.trail.length > TRAIL) this.trail.shift(); }
    const n = far ? this.fan.length : Math.max(1, Math.ceil(this.fan.length * dt / REFRESH));
    this.at.copy(pos); this.own.length = 0; this.inside = null;
    const in0 = this._ray(pos, this.fan[this.fan.length - 1], 0.05); if (in0 && in0.t < 0.01) this.inside = in0.collider;
    for (let k = 0; k < Math.min(n, this.fan.length); k++) this._cast(this._turn = (this._turn + 1) % this.fan.length);
    this.nodes.length = 0; for (const s of this.slots) for (const q of s.nodes) this.nodes.push(q);
    for (const p of this.trail) if (p.distanceToSquared(pos) > 0.01) this.nodes.push({ p, trail: true });
    let near = 0, sum = 0; for (const s of this.slots) { sum += Math.min(s.t, REACH); if (s.hit && s.t < 14 && s.hit.collider) near++; }
    this.space.closed = near / this.slots.length; this.space.size = sum / this.slots.length;
  }
  _cast(i) {
    const s = this.slots[i], d = this.fan[i], h = this._ray(this.at, d, REACH);
    s.t = h ? h.t : REACH; s.hit = h; s.nodes.length = 0;
    for (const t of STEPS) { if (t > s.t - 0.35) break; s.nodes.push({ p: new THREE.Vector3().copy(this.at).addScaledVector(d, t), t }); }
    if (h && s.t > 1.6) s.nodes.push({ p: new THREE.Vector3().copy(this.at).addScaledVector(d, s.t - 0.4), t: s.t - 0.4 }); // the far end: often just inside the next door
  }

  _open(a, b) {
    _d.subVectors(b, a); const L = _d.length(); if (L < 0.05) return true;
    const h = this._ray(a, _d.divideScalar(L), L); return !h || h.t > L - 0.3;
  }

  /**
   * How a sound at `src` reaches the listener: out = { pos: where it seems to come from, gain, cutoff, dist: metres it travelled,
   * open: 0 (only through the wall) .. 1 (in plain view) }.
   */
  route(src, out = { pos: new THREE.Vector3() }) {
    const L = this.at, S = _s.copy(src); S.y += 0.35; // feet and grenades lie on the floor: listen from just above it
    const direct = L.distanceTo(S);
    out.dist = direct; out.gain = 1; out.cutoff = CLEAR; out.open = 1; out.pos.copy(src);
    this.own.length = 0;
    if (direct < 0.6 || !Number.isFinite(direct)) return out;
    const h = this.physics.terrain.heightAt(S.x, S.z); if (S.y < h && h - S.y < 1) S.y = h + 0.15;
    _e.subVectors(S, L).divideScalar(direct);
    let block = this._ray(L, _e, direct), back = null;
    if (block && block.t <= direct - 0.3) for (let i = 0; i < 4; i++) {
      back = this._ray(S, _r.copy(_e).negate(), direct); if (!back?.collider || back.t > 0.02) break;
      this.own.push(back.collider); block = this._ray(L, _e, direct);
    }
    if (!block || block.t > direct - 0.3) return out;
    const mine = this.own.length;
    // a head higher or a shoulder to the side may already see it: an edge, not a wall
    let partial = 0;
    for (const [side, up] of [[0, 0.8], [0.7, 0.25], [-0.7, 0.25]]) { _r.set(S.x - _e.z * side, S.y + up, S.z + _e.x * side); if (this._sees(S, _r) && this._open(L, _r)) { partial = 1; break; } }
    if (partial) { out.gain = 0.8; out.cutoff = 6500; out.open = 0.8; return out; }
    // straight through: every wall on the line takes its share, the first the most
    let lost = 0, lp = CLEAR;
    for (let n = 0, q = block; q && q.t < direct - 0.1 && n < 4; n++) {
      const [once, per, low] = LOSS[q.collider ? q.surface : 'ground'] || LOSS.concrete, c = q.collider;
      const thick = c ? (c.type === 2 ? 2 * Math.min(c.hx, c.hy, c.hz) : c.r * 1.5) : Math.max(0.5, direct - q.t - (back ? back.t : 0));
      lost += once * (n ? 0.5 : 1) + per * Math.min(thick, 2); lp = Math.min(lp, low);
      if (!c || lost > 48) break;
      this.own.push(c); q = this._ray(L, _e, direct);
    }
    this.own.length = Math.min(this.own.length, mine);
    const gThru = Math.pow(10, -Math.min(48, lost) / 20);
    // the ways round, nearest first: up to three that lead to different places, each pulled taut against the corner it turns
    const list = this._list ??= [], ways = this._ways ??= [], most = Math.min(direct + 40, direct * 3 + 14); list.length = ways.length = 0;
    for (const q of this.nodes) { const l = q.p.distanceTo(L) + q.p.distanceTo(S); if (l < most) list.push([l, q.p, q.trail]); }
    for (const p of this.corners) { const l = p.distanceTo(L) + p.distanceTo(S); if (l < most) list.push([l - 0.5, p, true]); }
    list.sort((m, n) => m[0] - n[0]);
    const over = (this._over ??= new THREE.Vector3()).copy(S); over.y += 0.8; let tries = 0; // (a man behind a crate is heard over it)
    for (const [, p, trail] of list) {
      if (ways.length === 3) break;
      let end = S;
      _r.subVectors(p, L).normalize(); if (ways.some(w => w.dir.dot(_r) > 0.8)) continue;
      if ((trail && !this._sees(L, p)) || !(this._open(p, S) || (tries++ < 30 && this._open(p, over) && (end = over)))) continue;
      const w = this._taut(L, p, end, direct); ways.push(w); this._learn(w.at);
    }
    // each way's loudness: bending costs level and treble, more the sharper the corner. They blend by energy, so one way takes
    // over from another as you walk instead of the sound jumping across
    let sum = 0, dist = 0, cut = 0, turned = 0, amp = 0; const thru = gThru / direct;
    out.pos.set(0, 0, 0);
    for (const w of ways) {
      const g = Math.pow(10, -(2 + 13 * w.turn) / 20), e = (g / w.len) ** 4; // fourth power: the ear follows the strongest, it doesn't average
      sum += e; dist += w.len * e; cut += Math.log(CLEAR * Math.exp(-w.turn * 4.2) + 350) * e; turned += w.turn * e; amp = Math.max(amp, g / w.len); out.pos.addScaledVector(w.dir, e);
    }
    const e = thru ** 4; sum += e; dist += direct * e; cut += Math.log(lp) * e; out.pos.addScaledVector(_e, e);
    const w = 1 - e / sum;
    out.dist = dist / sum; out.cutoff = Math.exp(cut / sum); out.round = w; out.open = ways.length ? 0.6 * w * (1 - turned / sum) : 0;
    out.gain = Math.min(1, Math.hypot(amp, thru) * out.dist);
    if (out.pos.lengthSq() < 1e-20) out.pos.copy(_e);
    out.pos.normalize().multiplyScalar(out.dist).add(L);
    return out;
  }

  // door posts and wall ends that sound has bent round before are worth trying first the next time, whoever makes it
  _learn(p) {
    const C = this.corners, i = C.findIndex(q => q.distanceToSquared(p) < 0.16);
    if (i >= 0) C.splice(i, 1); C.push(p); if (C.length > CORNERS) C.shift();
  }

  // Slide an open point towards the straight line for as long as both ends still see it: it stops at the corner itself
  _taut(L, p, S, direct) {
    const q = p.clone(), on = L.clone().addScaledVector(_e, Math.max(0.3, Math.min(direct - 0.3, _r.subVectors(p, L).dot(_e)))), m = new THREE.Vector3();
    let lo = 0, hi = 1; // share of the way to the line: lo is open, hi is not
    for (let i = 0; i < 5; i++) { const k = (lo + hi) / 2; m.lerpVectors(p, on, k); if (this._sees(L, m) && this._sees(m, S)) { lo = k; q.copy(m); } else hi = k; }
    const dir = new THREE.Vector3().subVectors(q, L), a = dir.length(); dir.divideScalar(a || 1);
    _d.subVectors(S, q); const b = _d.length(); _d.divideScalar(b || 1);
    return { at: q, dir, len: a + b, turn: Math.acos(Math.max(-1, Math.min(1, dir.dot(_d)))) / Math.PI };
  }
  _sees(a, b) { _d.subVectors(b, a); const L = _d.length(); if (L < 0.05) return true; const h = this._ray(a, _d.divideScalar(L), L); return !h || h.t > L - 0.08; }

  /** the strongest surface on each side of a listener facing `yaw`: [{ side: -1 | 1, dist, pan, gain, bright }] */
  reflections(yaw) {
    const rx = Math.cos(yaw), rz = -Math.sin(yaw), out = [];
    for (const side of [-1, 1]) {
      let best = null;
      for (let i = 0; i < AROUND; i++) {
        const s = this.slots[i], h = s.hit; if (!h || s.t < 0.5) continue;
        const pan = this.fan[i].x * rx + this.fan[i].z * rz; if (pan * side < 0.15) continue;
        // square-on surfaces answer; glancing ones throw the sound away. Hard ones answer brightly
        const face = Math.abs(h.normal.dot(this.fan[i])), hard = h.collider ? { metal: 1, concrete: 0.95, rock: 0.85, wood: 0.6, sandbag: 0.3 }[h.surface] ?? 0.4 : 0.25;
        const gain = face * hard / (1 + s.t / 5); if (!best || gain > best.gain) best = { side, dist: s.t, pan, gain, bright: hard };
      }
      if (best && best.gain > 0.03) out.push(best);
    }
    return out;
  }
}
