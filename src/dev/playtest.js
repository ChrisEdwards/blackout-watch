// Playtest driver: steps the game by hand and walks routes with the real movement keys, so a check needs no sleeps,
// no pointer lock and no visible tab. Dev only (?playtest). Driven by scripts/playtest.mjs; how to use it and how to
// keep it cheap to use: .claude/skills/playtest/SKILL.md.
import * as THREE from 'three';
import { PAD } from '../core/gamepad.js';

export const STEP = 1 / 60;
const REACH = 0.7, REACH_Y = 1.3, PROGRESS = 0.25, STALL = 1.4, TIME_LIMIT = 150, FALL = 4, OFF_CENTRE = 0.5;
const COARSE = 1 / 30;   // walking and long skips: the player's own controller is stable at 30 Hz

/** the yaw at which `key` moves you along (dx, dz), a unit vector: matches Player's forward (-sin, -cos) */
function yawFor(key, dx, dz) {
  if (key === 'moveRight') return Math.atan2(-dz, dx);
  if (key === 'moveLeft') return Math.atan2(dz, -dx);
  return Math.atan2(-dx, -dz);
}
function offsetRoute(points, off) {
  return points.map((p, i) => {
    const a = points[Math.max(0, i - 1)], b = points[Math.max(1, i)] ?? p, dx = b[0] - a[0], dz = b[1] - a[1], n = Math.hypot(dx, dz) || 1;
    return [p[0] - (dz / n) * off, p[1] + (dx / n) * off, ...p.slice(2)];
  });
}

/**
 * Points are [x, z] (on the terrain) or [x, z, y] (feet height, for decks and floors above it).
 */
export function installPlaytest(game) {
  const { ctx, input } = game, T = ctx.terrain;
  const P = () => game.player;
  let lens = null;
  const down = new Set();
  // the game asks its bindings which keys are held; the harness answers for the ones it is "holding"
  const act0 = input.act.bind(input), hit0 = input.actHit.bind(input);
  const pressed = new Set();
  input.act = a => down.has(a) || act0(a);
  input.actHit = a => pressed.has(a) || hit0(a);
  input.lock = () => {}; input.unlock = () => {};

  const ground = p => p[2] ?? T.heightAt(p[0], p[1]);
  const v3 = p => new THREE.Vector3(p[0], ground(p), p[1]);

  /** advance the simulation, holding bound actions such as ['moveForward', 'sprint', 'fire'] (ids: src/core/bindings.js) for the whole time */
  function step(seconds = STEP, { hold = [], tap = [], dt = STEP } = {}) {
    for (const k of hold) down.add(k);
    for (const k of tap) pressed.add(k);
    for (let i = Math.max(1, Math.round(seconds / dt)); i > 0; i--) { game._frame(dt, false); pressed.clear(); }
    down.clear();
  }
  /**
   * hold a made-up PS4 controller in this state until called again (nothing: unplug it), to check src/core/gamepad.js for real:
   * p.pad({ l2: 1, cross: 1, lx: 0, ly: -1, rx: 0.5, ry: 0 }). Button names are in PAD. Buttons need a p.step() to be seen.
   */
  let fake = null;
  function pad(state) {
    if (!navigator.getGamepads.fake) { navigator.getGamepads = () => (fake ? [fake] : []); navigator.getGamepads.fake = true; }
    fake = state ? {
      id: 'DUALSHOCK 4 Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', index: 0, connected: true, mapping: 'standard',
      axes: ['lx', 'ly', 'rx', 'ry'].map(a => state[a] || 0), buttons: Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 })),
    } : null;
    for (const [n, v] of Object.entries(state || {})) if (n in PAD) fake.buttons[PAD[n]] = { pressed: v > 0, touched: v > 0, value: +v };
  }
  /** press and let go, as a thumb would */
  function press(name, hold = 0.1) { pad({ [name]: 1 }); step(hold); pad({}); step(STEP); }
  function render() {
    const L = lens;
    game.debugView = L ? (cam => {
      const c = (L.cam ??= cam.clone()); c.fov = L.fov; c.aspect = innerWidth / innerHeight; c.near = 0.05; c.updateProjectionMatrix();
      c.position.set(...L.from); c.lookAt(...L.at); c.updateMatrixWorld(true); return c;
    }) : null;
    game.renderer.info.autoReset = false; game.renderer.info.reset();
    game._frame(1e-4, true);
    const r = game.renderer.info.render, out = { calls: r.calls, triangles: r.triangles };
    game.renderer.info.autoReset = true;
    return out;
  }
  /** watch from anywhere until called with nothing; [x, y, z] world points (y is absolute) */
  function camera(from, at, fov = 55) {
    lens = from ? { from, at, fov } : null; if (!from) game.debugView = null;
    if (from && !P()) game.cineFocus = new THREE.Vector3(...at);
  }

  /** into the mission, past the briefing, unkillable */
  function deploy({ cls = 'assault', primary = 'M4A1', god = true } = {}) {
    for (const id of ['title', 'loading']) document.getElementById(id).classList.add('hidden');
    game.deploy(cls, primary, { briefing: false });
    document.getElementById('fade').style.display = 'none';
    if (god) P().hp = 1e6;
    step(0.3);
    return game.mission.phase;
  }
  function clearEnemies() { for (const e of ctx.ai.enemies) ctx.scene.remove(e.model.root); ctx.ai.clear(); }

  /** put the player's feet at a point ([x, z] or [x, z, y]) looking at `at` ([x, z] or [x, z, y]) */
  function place(from, at) {
    const p = P(); p.spawn(from[0], from[1], p.yaw);
    p.pos.y = ground(from) + 0.02; p.vel?.set?.(0, 0, 0);
    if (at) {
      const eye = p.pos.y + 1.62, dx = at[0] - from[0], dz = at[1] - from[1], ay = at[2] ?? T.heightAt(at[0], at[1]) + 1.2;
      p.yaw = yawFor('moveForward', dx, dz); p.pitch = Math.atan2(ay - eye, Math.hypot(dx, dz));
    }
  }
  function pose(from, at, settle = 0.4) { camera(); place(from, at); step(settle); place(from, at); step(STEP); }

  function walk(points, key = 'moveForward') {
    let i = 1, t = 0, stall = 0, best = Infinity, metres = 0, air = 0, airtime = 0;
    const p = P(), floor = Math.min(...points.map(ground)) - FALL;
    let lx = p.pos.x, lz = p.pos.z;
    const done = problem => ({ ok: !problem, seconds: +t.toFixed(1), metres: Math.round(metres), airtime: +airtime.toFixed(2),
      ...(problem ? { problem, at: [p.pos.x, p.pos.z, p.pos.y].map(n => +n.toFixed(1)), waypoint: i, to: points[i] } : {}) });
    while (i < points.length) {
      const q = points[i], qy = ground(q), dx = q[0] - p.pos.x, dz = q[1] - p.pos.z, flat = Math.hypot(dx, dz);
      if (flat < REACH && Math.abs(qy - p.pos.y) < REACH_Y) { i++; best = Infinity; stall = 0; continue; }
      p.yaw = yawFor(key, dx / (flat || 1), dz / (flat || 1)); p.hp = 1e6;
      down.add(key); game._frame(COARSE, false); down.delete(key);
      t += COARSE; metres += Math.hypot(p.pos.x - lx, p.pos.z - lz); lx = p.pos.x; lz = p.pos.z;
      air = p.onGround === false ? air + COARSE : 0; airtime = Math.max(airtime, air);
      const d = Math.hypot(q[0] - p.pos.x, qy - p.pos.y, q[1] - p.pos.z);
      if (d < best - PROGRESS) { best = d; stall = 0; } else stall += COARSE;
      if (p.pos.y < floor) return done('fell');
      if (stall > STALL) return done('snag');
      if (t > TIME_LIMIT) return done('timeout');
    }
    return done();
  }
  /** a route there, back, off-centre on both sides and strafing: every way a player might take it */
  function route(points, { quick = false } = {}) {
    clearEnemies(); camera();
    const back = [...points].reverse();
    // step sideways from the centre line, stopping where a railing or a wall would stop a body
    const offset = off => offsetRoute(points, off).map((q, i) => {
      const [x, z] = points[i], v = new THREE.Vector3(x, ground(points[i]), z), n = 10;
      for (let k = 0; k < n; k++) { v.x += (q[0] - x) / n; v.z += (q[1] - z) / n; ctx.physics.resolve(v, P().radius, 1.8, 0.55, true); }
      return Math.hypot(v.x - x, v.z - z) > OFF_CENTRE + 0.1 ? q : [v.x, v.z, ...q.slice(2)]; // (thrown clear of something the point is inside: keep it as it was)
    });
    const passes = [['there', points], ['back', back], ...(quick ? [] : [['left', offset(-OFF_CENTRE)], ['right', offset(OFF_CENTRE)], ['strafe', points, 'moveRight']])];
    return passes.map(([pass, pts, key]) => {
      place(pts[0], pts[1]); step(0.15);
      return { pass, ...walk(pts, key) };
    });
  }
  function snagView(at, to) {
    const dx = to[0] - at[0], dz = to[1] - at[1], n = Math.hypot(dx, dz) || 1;
    pose([at[0] - dx / n * 1.5, at[1] - dz / n * 1.5, at[2]], [at[0] + dx / n * 2, at[1] + dz / n * 2, at[2] + 0.8], 0.05);
  }

  return { step, pad, press, render, camera, deploy, clearEnemies, place, pose, walk, route, snagView, game, ctx, THREE };
}
