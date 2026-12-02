// Mission briefing flyover. Overwatch's insertion brief plays over a letterboxed tour of the valley: each
// line gets its own camera move over the place she is talking about, map labels pinned to the real
// landmarks, and the objectives typed into the list as she names them. Any skip key drops you straight in.
// The whole briefing is told here, before control starts, so nobody talks over your first steps.
// Camera work follows Cinemachine's deoccluder idea: each shot's crane move is solved against the real
// forest before it plays (keep the camera clear of every trunk and crown, keep the subject in sight,
// stay close to the authored move), and any tree left between lens and subject dissolves with a dither.
import * as THREE from 'three';
import { SITES } from '../world/layout.js';
import { U } from '../render/shared.js';

const ease = t => t * t * (3 - 2 * t);

// a: camera start, b: camera end, look: target; each [x, height above ground, z]
const BEATS = [
  {
    line: 'ow.insert1', a: [52, 26, 200], b: [30, 72, 112], look: [-8, 6, -46], fov: 48,
    labels: [['YOU ARE HERE', SITES.insertion, 2], ['FORWARD OUTPOST', SITES.outpost, 14], ['COMMS RELAY', SITES.terminal, 4]],
    objective: { tag: 'PRIMARY', title: 'Neutralize the comms relay', sub: 'Plant the decryption spike at the Forward Outpost, then hold it for the 60 s upload', at: 0.45 },
  },
  {
    line: 'ow.clear', a: [78, 20, 150], b: [62, 26, 196], look: [42, 2, 168], fov: 52,
    labels: [['INSERTION OVERLOOK · CLEAR', SITES.insertion, 3], ['NEAREST SENTRIES ~100 M', { x: 2, z: 78 }, 3]],
  },
  {
    line: 'ow.insert2', a: [70, 150, 205], b: [10, 175, 150], look: [0, 0, 45], fov: 56,
    labels: [['RIDGE TRAIL', { x: 112, z: 92 }, 3], ['CREEK BED', { x: 4, z: 88 }, 2], ['LOGGING ROAD', { x: -108, z: 118 }, 3]],
  },
  {
    line: 'ow.insert3', a: [-58, 42, 52], b: [-76, 26, 34], look: [-104, 3, 2], fov: 50,
    labels: [['FUEL TANKER', SITES.tanker, 5], ['WESTERN LUMBER MILL', SITES.mill, 12]],
    objective: { tag: 'OPTIONAL', title: 'Sabotage the fuel cache', sub: 'Blow the tanker and their reinforcement convoy never leaves the mill', at: 0.4 },
  },
  {
    line: 'ow.insert4', a: [-36, 42, 156], b: [-54, 22, 138], look: [-78, 2, 112], fov: 50,
    labels: [['SOUTHERN HELIPAD · LZ', SITES.helipad, 3]],
    objective: { tag: 'EXTRACT', title: 'Board Shadow 2-1', sub: 'Push uphill to the Southern Helipad, pop green smoke and hold until wheels down', at: 0.45 },
  },
];

export class Briefing {
  constructor(game) {
    this.g = game;
    this.cam = game.cineCam;
    const el = this.el = document.createElement('div');
    el.id = 'briefing';
    el.innerHTML = `<div class="head"><b>OPERATION BRIEFING</b><span>MISSION 01 · TIMBERLINE BLACKOUT · CASCADE RANGE</span></div>
      <div class="objs"></div><div class="labels"></div>`;
    document.body.appendChild(el);
    this.objsEl = el.querySelector('.objs');
    this.labelsEl = el.querySelector('.labels');
  }

  get active() { return !!this.beats; }

  start(onDone) {
    const g = this.g, T = g.ctx.terrain, A = g.ctx.audio;
    this.onDone = onDone;
    this.t = 0; this.i = -1; this.ending = false;
    const P = (p) => new THREE.Vector3(p[0], T.heightAt(p[0], p[2]) + p[1], p[2]);
    this.beats = BEATS.map(b => {
      const voice = A.voices?.[b.line]?.duration ?? 4;
      const beat = { ...b, A: P(b.a), B: P(b.b), L: P(b.look), dur: Math.max(4.6, voice + 1.1) };
      this._solveShot(beat);
      return beat;
    });
    this.occl = 0;
    // the last move: down out of the sky to Wraith's eyes on the overlook
    const P0 = g.player.camera;
    g.player.update(0, g.input, true); // seats the camera at the spawn
    this.final = { A: P([70, 70, 222]), B: P0.position.clone(), q: P0.quaternion.clone(), dur: 3.2 };
    this.objsEl.innerHTML = ''; this.labelsEl.innerHTML = '';
    this.labels = [];
    this.el.classList.add('on');
    g.hud.show(true); g.hud.cinematic(true, '');
    g.hud.cinematicSkip(`PRESS ${g.bindings.labelFor('jump').toUpperCase()} TO SKIP BRIEFING`);
    g.radio.clear();
  }

  // ---- shot solver -------------------------------------------------------------------------------
  /** trees bucketed on a 12 m grid for fast neighbourhood queries */
  _treeGrid() {
    if (this._grid) return this._grid;
    const grid = new Map(), C = 12;
    for (const t of this.g.forest?.trees ?? []) {
      const k = `${Math.floor(t.x / C)},${Math.floor(t.z / C)}`;
      if (!grid.has(k)) grid.set(k, []); grid.get(k).push(t);
    }
    return (this._grid = { grid, C });
  }
  _near(x, z, r, fn) {
    const { grid, C } = this._treeGrid();
    for (let i = Math.floor((x - r) / C); i <= Math.floor((x + r) / C); i++) for (let j = Math.floor((z - r) / C); j <= Math.floor((z + r) / C); j++) {
      const l = grid.get(`${i},${j}`); if (l) for (const t of l) fn(t);
    }
  }
  /** a tree as a trunk plus a cone of crown: its radius at height y (0 above the top) */
  static radiusAt(t, y) {
    const h = t.h ?? 30 * t.s, top = t.y + h;
    if (y > top + 0.5 || y < t.y - 1) return 0;
    if (t.kind === 'snag') return 0.6;
    const base = t.y + h * (t.kind === 'cedar' ? 0.16 : 0.35), rc = 0.14 * h + 0.6;
    if (y < base) return 0.8 * t.s + 0.3;
    return THREE.MathUtils.lerp(rc, 0.4, (y - base) / Math.max(1, top - base));
  }
  /** cost of a crane move: penetration of crowns along the path, then blocked sight lines to the subject */
  _shotCost(A, B, L) {
    let pen = 0, blocked = 0;
    const p = new THREE.Vector3();
    const N = 18;
    for (let i = 0; i <= N; i++) {
      p.lerpVectors(A, B, ease(i / N));
      const gy = this.g.ctx.terrain.heightAt(p.x, p.z);
      pen += Math.max(0, gy + 2.5 - p.y) * 3;
      this._near(p.x, p.z, 14, t => {
        const need = Briefing.radiusAt(t, p.y) + 2.5;
        if (need > 2.5) pen += Math.max(0, need - Math.hypot(p.x - t.x, p.z - t.z));
      });
      if (i % 3 === 0) blocked += this._blocked(p, L);
    }
    return pen * 10 + blocked * 1.5;
  }
  /** how many crowns stand across the sight line p -> L */
  _blocked(p, L) {
    let n = 0;
    const dx = L.x - p.x, dz = L.z - p.z, len = Math.hypot(dx, dz), steps = Math.ceil(len / 10);
    const seen = new Set();
    for (let k = 1; k < steps; k++) {
      const f = k / steps, x = p.x + dx * f, z = p.z + dz * f, y = p.y + (L.y - p.y) * f;
      this._near(x, z, 10, t => {
        if (seen.has(t)) return;
        const r = Briefing.radiusAt(t, y);
        if (r > 0 && Math.hypot(x - t.x, z - t.z) < r * 0.8) { seen.add(t); n++; }
      });
    }
    return n;
  }
  /** search crane offsets (rise, slide across the view, pull back) for the cheapest clear move */
  _solveShot(b) {
    const base = this._shotCost(b.A, b.B, b.L);
    b.cost0 = base;
    if (base < 0.5) { b.cost = base; return; }
    const mid = new THREE.Vector3().addVectors(b.A, b.B).multiplyScalar(0.5);
    const fwd = new THREE.Vector3().subVectors(b.L, mid).setY(0).normalize();
    const side = new THREE.Vector3(-fwd.z, 0, fwd.x);
    let best = { cost: base, A: b.A, B: b.B };
    for (const up of [0, 4, 8, 14, 22, 32]) for (const lat of [0, -8, 8, -16, 16, -26, 26]) for (const back of [0, 8]) {
      const off = new THREE.Vector3().addScaledVector(side, lat).addScaledVector(fwd, -back); off.y = up;
      const A = b.A.clone().add(off), B = b.B.clone().add(off);
      const cost = this._shotCost(A, B, b.L) + (up * 0.06 + Math.abs(lat) * 0.05 + back * 0.05); // stay near the authored shot
      if (cost < best.cost) best = { cost, A, B };
    }
    b.A = best.A; b.B = best.B; b.cost = best.cost;
  }

  _beat(i) {
    const g = this.g, b = this.beats[i];
    this.i = i; this.bt = 0;
    if (!b) return;
    g.radio.say(b.line, { delay: 0.35 });
    for (const l of this.labels) l.el.classList.add('out');
    const old = this.labels; setTimeout(() => old.forEach(l => l.el.remove()), 600);
    this.labels = b.labels.map(([text, site, up], k) => {
      const e = document.createElement('div');
      e.className = 'lbl'; e.innerHTML = `<i></i><span>${text}</span>`;
      e.style.transitionDelay = `${0.5 + k * 0.35}s`;
      this.labelsEl.appendChild(e);
      requestAnimationFrame(() => e.classList.add('in'));
      const T = g.ctx.terrain;
      return { el: e, pos: new THREE.Vector3(site.x, T.heightAt(site.x, site.z) + up, site.z) };
    });
    b.shown = false;
  }

  _objective(o) {
    const n = this.objsEl.children.length + 1;
    const e = document.createElement('div');
    e.className = 'obj ' + o.tag.toLowerCase();
    e.innerHTML = `<div class="n">0${n}</div><div><div class="tag">${o.tag}</div><div class="t"></div><div class="s">${o.sub}</div></div>`;
    this.objsEl.appendChild(e);
    requestAnimationFrame(() => e.classList.add('in'));
    // type the title out
    const t = e.querySelector('.t'); let k = 0;
    const tick = () => { t.textContent = o.title.slice(0, ++k); if (k < o.title.length) setTimeout(tick, 28); };
    setTimeout(tick, 250);
    this.g.ctx.audio.play('uiClick', { bus: 'ui', volume: 0.5 });
  }

  skip() {
    if (!this.beats || this.ending) return;
    this.g.radio.clear();
    this._end(true);
  }

  _end(skipped) {
    this.ending = true;
    const fade = document.getElementById('fade');
    fade.style.transition = 'opacity 0.35s'; fade.style.opacity = 1;
    setTimeout(() => {
      this.el.classList.remove('on');
      this.labels.forEach(l => l.el.remove()); this.labels = [];
      this.beats = null;
      U.uOccl.value.w = 0;
      this.g.hud.cinematic(false);
      fade.style.transition = 'opacity 0.9s'; fade.style.opacity = 0;
      this.onDone?.(skipped);
    }, skipped ? 380 : 150);
  }

  update(dt) {
    if (!this.beats) return;
    const g = this.g, c = this.cam;
    this.t += dt;
    if (!this.ending && (g.input.actHit('jump') || g.input.actHit('interact'))) { this.skip(); return; }
    if (this.i < 0) this._beat(0);
    const b = this.beats[this.i];
    if (b) {
      this.bt += dt;
      const k = Math.min(1, this.bt / b.dur), s = ease(k);
      c.position.lerpVectors(b.A, b.B, s);
      c.fov = b.fov; c.aspect = innerWidth / innerHeight; c.updateProjectionMatrix();
      c.lookAt(b.L);
      if (b.objective && !b.shown && k > b.objective.at) { b.shown = true; this._objective(b.objective); }
      if (k >= 1) this._beat(this.i + 1);
      // fade through black between shots
      const fade = document.getElementById('fade');
      fade.style.transition = 'opacity 0.25s';
      fade.style.opacity = (k > 0.94 && this.i < this.beats.length - 1) || this.bt < 0.12 ? 0.85 : 0;
    } else {
      // final descent to the overlook, then hand over
      const F = this.final;
      F.t = (F.t || 0) + dt;
      if (F.t < dt * 1.5) g.radio.say('wr.insert', { delay: 1.2 });
      const k = Math.min(1, F.t / F.dur), s = 1 - Math.pow(1 - k, 3);
      c.position.lerpVectors(F.A, F.B, s);
      const look = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(F.A, new THREE.Vector3(SITES.insertion.x, F.B.y - 6, SITES.insertion.z - 40), new THREE.Vector3(0, 1, 0)));
      c.quaternion.copy(look).slerp(F.q, ease(Math.min(1, k * 1.2)));
      c.fov = THREE.MathUtils.lerp(50, g.player.camera.fov, s); c.updateProjectionMatrix();
      document.getElementById('fade').style.opacity = 0;
      if (k >= 1 && !this.ending) this._end(false);
    }
    c.updateMatrixWorld();
    g.cineFocus = c.position.clone();
    // occluder dither: anything left between the lens and the subject dissolves (eased in and out)
    const subj = b ? b.L : null;
    this.occl = THREE.MathUtils.lerp(this.occl ?? 0, subj ? 1 : 0, 1 - Math.exp(-dt * 4));
    if (subj) U.uOccl.value.set(subj.x, subj.y, subj.z, this.occl);
    else U.uOccl.value.w = this.occl;
    // pin the map labels to their landmarks
    const w = innerWidth, h = innerHeight, v = new THREE.Vector3();
    for (const l of this.labels) {
      v.copy(l.pos).project(c);
      const vis = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
      l.el.style.display = vis ? '' : 'none';
      if (vis) l.el.style.transform = `translate(${(v.x * 0.5 + 0.5) * w}px, ${(-v.y * 0.5 + 0.5) * h}px)`;
    }
  }
}
