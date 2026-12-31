// Leaning and prone in numbers and pictures: npm run -s playtest -- <level> --hud --sheet --size 640x360 --run scripts/checks/stances.js
const P = g.player, W = g.weapons, phys = ctx.physics, T = ctx.terrain, DT = 1 / 60, out = [], bad = [], f = (n, d = 2) => (+n).toFixed(d);
const check = (ok, what) => { if (!ok) bad.push(what); };
p.clearEnemies(); ctx.settings.headBob = 1;
const right = () => [Math.cos(P.yaw), -Math.sin(P.yaw)];
const side = () => { const [x, z] = right(); return (P.camera.position.x - P.pos.x) * x + (P.camera.position.z - P.pos.z) * z; };
const reset = (at, yaw = 0) => { p.place(at); P.yaw = yaw; P.pitch = 0; P.stamina = P.staminaMax; P.winded = false; P.trauma = 0; p.step(0.4); };

// ---- a flat, open spot with 12 m clear all round
let open = null, best = 9;
for (let x = -150; x <= 150; x += 6) for (let z = -150; z <= 150; z += 6) {
  const h = T.heightAt(x, z); let e = 0; if (T.waterLevelAt(x, z) > h - 0.05) continue;
  for (let a = 0; a < 12; a++) for (const d of [2, 5, 9]) e = Math.max(e, Math.abs(T.heightAt(x + Math.cos(a / 2) * d, z + Math.sin(a / 2) * d) - h) / d);
  if (e > best) continue; let ok = true;
  phys.forEachNear(x, z, 9, c => { if (!c.noBlock && Math.hypot(c.x - x, c.z - z) < 6 + c.bound) ok = false; });
  if (ok) { best = e; open = [x, z]; }
}
if (!open) return 'no open spot found';

// ---- lean: reach, tilt, time to 90%, return, and what cancels it
for (const [name, hold, tap] of [['stand'], ['crouch', [], ['crouch']], ['prone', [], ['prone']]]) {
  reset(open); if (tap) p.step(DT, { tap }); p.step(1.2);
  const y0 = P.camera.position.y, res = [];
  for (const [id, s] of [['leanLeft', -1], ['leanRight', 1]]) {
    let t = 0; for (; t < 1 && side() * s < 0.9 * [0.46, 0.4, 0.3][['stand', 'crouch', 'prone'].indexOf(name)]; t += DT) p.step(DT, { hold: [id] });
    p.step(0.6, { hold: [id] }); const reach = side() * s, tilt = -P.camera.rotation.z * s * 57.3, dip = y0 - P.camera.position.y;
    p.step(0.8); res.push(`${id} ${f(reach)} m, tilt ${f(tilt, 0)}°, dip ${f(dip * 100, 0)} cm, 90% in ${f(t)} s, back to ${f(side() * 100, 1)} cm`);
    check(reach > 0.25 && tilt > 5 && t < 0.4 && Math.abs(side()) < 0.01, `${name} ${id}`);
  }
  out.push(`lean ${name}: ${res.join('; ')}`);
}
reset(open); p.step(0.5, { hold: ['leanLeft', 'leanRight'] }); check(Math.abs(side()) < 0.01, 'both keys cancel');
p.step(0.6, { hold: ['leanRight', 'moveForward', 'sprint'] }); check(Math.abs(P.lean) < 0.02 && P.sprinting, 'sprint cancels a lean');

// ---- lean against walls: at many spots beside real colliders the eye must keep clear of everything solid
{
  let n = 0, near = 9, at = '', squeezed = 0; const Q = new V(), D = new V();
  const boxes = phys.colliders.filter(c => c.enabled && c.type === 2 && !c.noBlock && !c.noRay && !c.playerClip && !c.slope && c.hy > 0.9 && Math.max(c.hx, c.hz) > 0.6);
  for (let i = 0; i < boxes.length && n < 240; i += Math.max(1, Math.floor(boxes.length / 120))) for (const s of [-1, 1]) {
    const c = boxes[i], off = c.hz + 0.36, x = c.x + c.s * off * s, z = c.z + c.c * off * s, y = phys.groundAt(x, z, c.y - c.hy + 0.6, 0.6, P.radius).y;
    if (y + 1.7 > c.y + c.hy || y < c.y - c.hy - 0.5) continue;
    p.place([x, z, y]); p.step(0.05);
    if (Math.hypot(P.pos.x - x, P.pos.z - z) > 0.3) continue;
    Q.copy(P.camera.position); let stuck = false; // squeezed into a gap no player fits: not a fair start
    for (let a = 0; a < 16; a++) { D.set(Math.cos(a * Math.PI / 8), 0, Math.sin(a * Math.PI / 8)); if (phys.raycast(Q, D, 0.3, { noTerrain: true, ignore: k => k.noBlock })) stuck = true; }
    if (stuck) continue;
    P.yaw = Math.atan2(-(c.x - x), -(c.z - z)) + Math.PI / 2 * s; P.pitch = 0;
    for (const id of ['leanLeft', 'leanRight']) {
      p.step(0.7, { hold: [id] }); n++; if (Math.abs(P.lean) < 0.6) squeezed++;
      Q.copy(P.camera.position);
      for (let a = 0; a < 16; a++) { D.set(Math.cos(a * Math.PI / 8), 0, Math.sin(a * Math.PI / 8)); const h = phys.raycast(Q, D, 1, { noTerrain: true, ignore: k => k.noBlock }); if (h && h.t < near) { near = h.t; at = `${id} at ${f(P.pos.x)}, ${f(P.pos.z)}, ${f(P.pos.y)}, yaw ${f(P.yaw)}: ${h.collider.type}/${h.surface} ${f(h.collider.x)}, ${f(h.collider.y)}, ${f(h.collider.z)} half ${f(h.collider.hx)}, ${f(h.collider.hy)}, ${f(h.collider.hz)}`; } }
      p.step(0.4);
    }
  }
  out.push(`lean at walls: ${n} leans, ${squeezed} cut short by the wall, closest the eye came to anything ${f(near * 100, 0)} cm`); check(near > 0.1, `eye ${f(near * 100, 0)} cm from a wall (${at})`);
}

// ---- prone: times, crawl, dive
ctx.settings.headBob = 0; reset(open); const eye0 = P.camera.position.y - P.pos.y; let t = 0, jerk = 0, ys = [];
p.step(DT, { tap: ['prone'] }); while (P.proneT < 1 && t < 3) { ys.push(P.camera.position.y); p.step(DT); t += DT; }
for (let i = 2; i < ys.length; i++) jerk = Math.max(jerk, Math.abs(ys[i] - 2 * ys[i - 1] + ys[i - 2]));
p.step(0.5); const low = P.camera.position.y - P.pos.y; let up = 0; const x0 = P.pos.x, z0 = P.pos.z;
p.step(4, { hold: ['moveForward'] }); const crawl = Math.hypot(P.pos.x - x0, P.pos.z - z0) / 4;
p.step(DT, { tap: ['prone'] }); while (P.proneT > 0 && up < 3) { p.step(DT); up += DT; }
out.push(`prone: eye ${f(eye0)} → ${f(low)} m, down ${f(t)} s (jerk ${f(jerk * 1000, 1)} mm/frame²), crawl ${f(crawl)} m/s, up ${f(up)} s`);
check(low < 0.5 && crawl > 0.6 && crawl < 1.6 && P.stance === 'stand', 'prone');
reset(open); p.step(1, { hold: ['moveForward', 'sprint'] }); const dx = P.pos.x, dz = P.pos.z; p.step(DT, { hold: ['moveForward', 'sprint'], tap: ['prone'] });
let air = 0; while (P.diving && air < 2) { p.step(DT, { hold: ['moveForward', 'sprint'] }); air += DT; } const land = Math.hypot(P.pos.x - dx, P.pos.z - dz);
let last = 0, still = 0; p.step(1, { hold: ['sprint'] }); check(P.stance === 'prone', 'a held sprint key stands you up after a dive');
out.push(`dive: ${f(air)} s in the air, lands after ${f(land)} m, stops after ${f(Math.hypot(P.pos.x - dx, P.pos.z - dz))} m`); void last; void still;
p.step(DT, { tap: ['crouch'] }); p.step(0.8); check(P.stance === 'crouch', 'crouch from prone'); p.step(DT, { tap: ['prone'] }); p.step(1);
const shots = W.w.mag; p.step(0.3, { hold: ['fire'] }); check(W.w.mag < shots, 'fires while prone'); p.step(DT, { tap: ['jump'] }); p.step(0.2, { hold: ['fire'] }); const m1 = W.w.mag; p.step(0.1, { hold: ['fire'] }); check(W.w.mag === m1, 'no firing while getting up'); p.step(1); check(P.stance === 'stand' && P.onGround, 'jump gets you up without a hop');

// ---- being shot: rays at the body in each stance from 25 m; what the enemy sees must match what the eye shows
{
  const ray = (from, to) => { const d = to.clone().sub(from); const L = d.length(); return ctx.ballistics._rayPlayer(from, d.divideScalar(L), L + 2); };
  for (const [name, hold, tap] of [['stand', []], ['lean right', ['leanRight']], ['prone', [], ['prone']], ['prone, side on', [], ['prone'], 1]]) {
    reset(open); if (tap) p.step(DT, { tap }); p.step(1.2, { hold });
    if (hold.length) p.step(0.3, { hold });
    const fwd = tap && tap[1] ? 0 : 0, a = P.yaw + (name.endsWith('on') ? Math.PI / 2 : 0) + fwd, o = new V(P.pos.x - Math.sin(a) * 25, P.pos.y + 1.6, P.pos.z - Math.cos(a) * 25), rx = Math.cos(a), rz = -Math.sin(a); let area = 0, minU = 9, maxU = -9;
    if (hold.length) { for (const k of hold) p.step(DT, { hold }); }
    for (let u = -2; u <= 2; u += 0.05) for (let v = 0; v <= 2; v += 0.05) if (ray(o, new V(P.pos.x + rx * u, P.pos.y + v, P.pos.z + rz * u))) { area += 0.0025; minU = Math.min(minU, u); maxU = Math.max(maxU, u); }
    out.push(`target ${name}: ${f(area)} m², from ${f(minU)} to ${f(maxU)} m across; head ${ray(o, P.aimPoint('head'))?.zone}, chest ${ray(o, P.aimPoint('chest'))?.zone}`);
    check(ray(o, P.aimPoint('head'))?.zone === 'head', `${name}: aiming at the head hits ${ray(o, P.aimPoint('head'))?.zone}`); check(ray(o, P.aimPoint('chest')), `${name}: aiming at the chest misses`);
  }
}

// ---- pictures
ctx.settings.headBob = 1;
reset(open); await shot('stand'); p.step(0.6, { hold: ['leanLeft'] }); P.leanS.v = 0; await shot('lean left');
reset(open); p.step(0.6, { hold: ['leanRight'] }); await shot('lean right');
p.step(0.6, { hold: ['leanRight', 'aim'] }); await shot('lean right, aiming');
reset(open); p.step(DT, { tap: ['prone'] }); p.step(0.3); await shot('going down'); p.step(1); await shot('prone');
p.step(0.6, { hold: ['aim'] }); await shot('prone, aiming'); p.step(1.35, { hold: ['moveForward'] }); await shot('crawling');
reset(open); p.step(1, { hold: ['moveForward', 'sprint'] }); p.step(DT, { hold: ['moveForward', 'sprint'], tap: ['prone'] }); p.step(0.22); await shot('dive');
return '\n' + out.join('\n') + `\n${bad.length ? 'PROBLEMS: ' + bad.join('; ') : 'all checks pass'}`;
