// Movement numbers for the level that is loaded. Run: npm run -s playtest -- <level> --run .claude/skills/player-movement/check.js
// (stairs, rails and quay lines appear only where the level has them)
const P = g.player, T = ctx.terrain, out = [], r = (n, d = 2) => +n.toFixed(d), DT = 1 / 60;
p.clearEnemies(); ctx.settings.headBob = 0;
const fresh = () => { P.stamina = P.staminaMax; P.winded = false; P.stance = 'stand'; P.hp = 1e6; P.trauma = 0; };
const face = (dx, dz) => { P.yaw = Math.atan2(-dx, -dz); P.pitch = 0; };
const put = (x, z, y, dx, dz) => { p.place([x, z, y]); face(dx, dz); fresh(); P.vel.set(0, 0, 0); };
const site = ctx.structures;

// ---- stairs: how far the eye strays from a steady climb. jerk = biggest change in rise per frame (mm); lag = furthest the eye gets from its usual height
for (const [name, hold] of [['walk', ['moveForward']], ['sprint', ['moveForward', 'sprint']]]) for (const up of [true, false]) {
  let jerk = 0, off = 0, done = 0; const bad = [];
  for (const f of site.flights || []) {
    const ax = f.dir[1] === 'x', s = f.dir[0] === '+' ? 1 : -1, L = f.n * f.tread, H = f.n * f.rise, d = up ? s : -s, dx = ax ? d : 0, dz = ax ? 0 : d;
    const at = t => [ax ? f.x + t * s : f.x, ax ? f.z : f.z + t * s], a = at(up ? f.tread * 1.5 : L - f.tread * 1.5), ys = [];
    put(...a, up ? f.y + 2 * f.rise : f.y + H - f.rise, dx, dz);
    for (let i = 0; i < 240; i++) {
      p.step(DT, { hold }); const t = ((ax ? P.pos.x - f.x : P.pos.z - f.z) * s) / L;
      if (up ? t > 0.9 : t < 0.1) { done++; break; }
      if (up ? t > 0.35 : t < 0.65) ys.push([P.camera.position.y, P.camera.position.y - (f.y + t * H + f.rise / 2 + 1.64)]);
      if (i === 239) bad.push(`${f.x},${f.z}`);
    }
    for (let i = 2; i < ys.length; i++) jerk = Math.max(jerk, Math.abs(ys[i][0] - 2 * ys[i - 1][0] + ys[i - 2][0]));
    for (const y of ys) off = Math.max(off, Math.abs(y[1]));
  }
  if (site.flights) out.push(`stairs ${name} ${up ? 'up' : 'down'}: ${done}/${site.flights.length} flights, jerk ${r(jerk * 1000, 1)} mm/frame², eye off ${r(off * 100, 1)} cm${bad.length ? ' STUCK ' + bad : ''}`);
}

// ---- rails: push straight and slantwise from the walking side for 1.2 s; a breach is ending beyond the rail
const push = (label, x, z, y, nx, nz, railAt) => {
  let n = 0;
  for (const slant of [-1, 0, 1]) for (const hold of [['moveForward'], ['moveForward', 'sprint']]) {
    const m = Math.hypot(1, slant), dx = (nx - nz * slant) / m, dz = (nz + nx * slant) / m;
    put(x, z, y, dx, dz);
    for (let i = 0; i < 72; i++) { p.step(DT, { hold }); if ((P.pos.x - railAt[0]) * nx + (P.pos.z - railAt[1]) * nz > 0.05 && railAt[2](P.pos)) { n++; break; } }
  }
  return n;
};
if (site.flights) {
  let tries = 0; const bad = [];
  for (const f of site.flights) for (const [side, on] of [[-1, f.railL], [1, f.railR]]) {
    const ax = f.dir[1] === 'x', s = f.dir[0] === '+' ? 1 : -1, L = f.n * f.tread; let n = 0;
    for (const t of [0.06, 0.2, 0.4, 0.6, 0.8, 0.94]) {
      const x = ax ? f.x + t * L * s : f.x, z = ax ? f.z : f.z + t * L * s, nx = ax ? 0 : side, nz = ax ? side : 0;
      const along = q => { const u = ((ax ? q.x - f.x : q.z - f.z) * s) / L; return u > 0 && u < 1; };
      n += push('stair', x, z, f.y + (Math.floor(t * f.n) + 1) * f.rise, nx, nz, [ax ? x : x + side * f.w / 2, ax ? z + side * f.w / 2 : z, along]); tries += 6;
    }
    if (n) bad.push(`(${f.x}, ${f.z}, ${r(f.y, 1)}) ${f.dir} ${side < 0 ? 'L' : 'R'}${on ? '' : ' (no rail drawn)'} ${n}/36`);
  }
  out.push(`stair rails: ${tries} pushes, through: ${bad.join('; ') || 'none'}`);
  tries = 0; bad.length = 0;
  for (const [ax, az, bx, bz, y] of site.rails) for (const side of [-1, 1]) {
    const L = Math.hypot(bx - ax, bz - az), nx = -(bz - az) / L * side, nz = (bx - ax) / L * side; let n = 0;
    for (const t of L < 1.2 ? [0.5] : [0.3 / L, 0.5, 1 - 0.3 / L]) {
      const mx = ax + (bx - ax) * t, mz = az + (bz - az) * t, x = mx - nx * 0.5, z = mz - nz * 0.5;
      if (Math.abs(ctx.physics.groundAt(x, z, y + 0.1, 0.1, 0.05).y - y) > 0.15) continue; // nothing to stand on that side
      const within = q => { const u = ((q.x - ax) * (bx - ax) + (q.z - az) * (bz - az)) / L; return u > 0 && u < L && q.y > y - 0.6; };
      n += push('rail', x, z, y, nx, nz, [mx, mz, within]); tries += 6;
    }
    if (n) bad.push(`(${ax}, ${az})-(${bx}, ${bz}) y ${r(y, 1)} side ${side}: ${n}`);
  }
  out.push(`guard rails: ${tries} pushes, through: ${bad.join('; ') || 'none'}`);
}

// ---- quay edge: stand at each distance from the lip, then try to walk inland for a second
if (m.def?.id === 'drysea' || site.flights) {
  const bad = []; let n = 0;
  for (const x of [-60, -40, -23, -6, 10, 26.5, 41, 55, 70, 90]) for (const o of [0.6, 0.4, 0.2, 0, -0.3, -0.6, -0.9, -1.1, -1.25, -1.35, -1.4]) {
    put(x, 128 + o, 7.06, 0, 1); P.pos.y = ctx.physics.groundAt(x, 128 + o, 7.3, 0.3, P.radius).y; if (P.pos.y < 6.9) continue;
    n++; p.step(1, { hold: ['moveForward'] }); if (P.pos.z < 128 + o + 2.5) bad.push(`x ${x} lip ${o}: ${r(P.pos.z - 128 - o)} m, y ${r(P.pos.y, 1)}`);
  }
  out.push(`quay edge: ${n - bad.length}/${n} get back${bad.length ? '; ' + bad.slice(0, 6).join('; ') : ''}`);
}

// ---- open ground: find long, clear, evenly sloping lines
const lines = (() => {
  const best = {}, want = { flat: 0, 'down 6°': -0.105, 'down 12°': -0.21, 'down 20°': -0.36, 'up 12°': 0.21 };
  for (let x = -190; x <= 190; x += 5) for (let z = -190; z <= 190; z += 5) for (let k = 0; k < 16; k++) {
    const dx = Math.cos(k * Math.PI / 8), dz = Math.sin(k * Math.PI / 8), len = 20; if (Math.abs(x + dx * 30) > 200 || Math.abs(z + dz * 30) > 200) continue;
    const h0 = T.heightAt(x, z), G = (T.heightAt(x + dx * len, z + dz * len) - h0) / len;
    for (const [n, w] of Object.entries(want)) {
      if (Math.abs(G - w) > 0.05) continue; let e = Math.abs(G - w); if (best[n] && e >= best[n].e) continue;
      for (let s = -6; s <= len; s += 1) e = Math.max(e, Math.abs(T.heightAt(x + dx * s, z + dz * s) - h0 - w * s) * 0.15);
      if (best[n] && e >= best[n].e) continue;
      let clear = true; for (let s = -7; s <= len + 4 && clear; s += 1.5) { ctx.physics.forEachNear(x + dx * s, z + dz * s, 1.2, c => { if (!c.noBlock && Math.hypot(c.x - x - dx * s, c.z - z - dz * s) < c.bound + 1) clear = false; }); if (T.waterLevelAt(x + dx * s, z + dz * s) > T.heightAt(x + dx * s, z + dz * s)) clear = false; }
      if (clear) best[n] = { x, z, dx, dz, e, G };
    }
  }
  return best;
})();
const start = L => { put(L.x - L.dx * 6, L.z - L.dz * 6, undefined, L.dx, L.dz); for (let i = 0; i < 120 && (P.pos.x - L.x) * L.dx + (P.pos.z - L.z) * L.dz < 0; i++) p.step(DT, { hold: ['moveForward', 'sprint'] }); };
for (const [n, L] of Object.entries(lines)) {
  start(L); let v0 = P.speed, x0 = P.pos.x, z0 = P.pos.z, t = 0, top = 0;
  p.step(DT, { hold: ['moveForward', 'sprint'], tap: ['crouch'] });
  while (P.stance === 'slide' && t < 12) { p.step(DT, { hold: ['moveForward'] }); t += DT; top = Math.max(top, P.speed); }
  const rise = T.heightAt(P.pos.x, P.pos.z) - T.heightAt(x0, z0), dist = Math.hypot(P.pos.x - x0, P.pos.z - z0);
  out.push(`slide ${n} (${r(Math.atan(L.G) * 57.3, 0)}°) from ${L.x},${L.z}: ${r(t)} s, ${r(dist, 1)} m, dropped ${r(-rise, 1)} m, top ${r(top, 1)} m/s, left at ${r(P.speed, 1)}`);
  if (n !== 'flat') continue;
  for (const [what, hold, back] of [['sprint jump', ['moveForward', 'sprint']], ['walk jump', ['moveForward']], ['sprint jump, key let go in the air', ['moveForward', 'sprint'], []], ['sprint jump, pull back', ['moveForward', 'sprint'], ['moveBack']]]) {
    start(L); p.step(0.3, { hold }); v0 = P.speed; let lo = 99, air = 0, end = 0; x0 = P.pos.x; z0 = P.pos.z;
    p.step(DT, { hold, tap: ['jump'] });
    while (!P.onGround && air < 2) { p.step(DT, { hold: back ?? hold }); air += DT; if (!P.onGround) lo = Math.min(lo, P.speed); }
    end = Math.hypot(P.pos.x - x0, P.pos.z - z0); let after = 99; for (let i = 0; i < 20; i++) { p.step(DT, { hold: back ?? hold }); after = Math.min(after, P.speed); }
    out.push(`${what}: ${r(v0)} m/s before, ${r(lo)} slowest in the air, ${r(after)} slowest after landing; ${r(air)} s, ${r(end)} m`);
  }
}
return '\n' + out.join('\n');
