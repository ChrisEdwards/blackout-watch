// Can everything be used from where you'd stand, and nothing through a wall or a deck? And does a full loadout leave the ammunition alone?
//   npm run -s playtest -- <level> --run scripts/checks/reach.js
p.clearEnemies(); const P = g.player, phys = ctx.physics, out = [], bad = [], R = P.radius;
const seen = (a, b, own) => { const d = b.clone().sub(a), L = d.length(); const h = phys.raycast(a, d.divideScalar(L), L - 0.05, { noTerrain: true, ignore: c => c.noBlock || own(c) }); return h; };
let through = 0;
for (const it of ctx.interactables) {
  if (it.radius >= 5 || it.kind === 'board') continue;
  let can = 0, stand = 0, wall = 0, before = 0;
  for (let a = 0; a < 24; a++) for (const r of [0.7, 1.1, 1.5, 1.9]) for (const lift of [0, -3.3, 3.2]) {
    const x = it.pos.x + Math.cos(a * 0.2618) * r, z = it.pos.z + Math.sin(a * 0.2618) * r, y = phys.groundAt(x, z, it.pos.y + lift, 0.6, R).y, q = new V(x, y, z);
    if (phys.resolve(q, R, 1.75, 0.55, true)) continue;
    for (const eye of [1.64, 1.08]) {
      const e = new V(x, y + eye, z); if (e.distanceTo(it.pos) > it.radius) continue; stand++;
      P.camera.position.copy(e); const ok = g._inReach(it); before++;
      const block = seen(e, it.pos, c => c.type === 2 && g._holds(c, it.pos, 0.3)); // the check's own, looser idea of "the thing itself"
      if (ok) can++; if (ok && block) wall++; if (!ok) through++;
    }
  }
  if (!can || wall) bad.push(`${it.kind} at ${it.pos.toArray().map(v => v.toFixed(1))}: usable from ${can} of ${stand}, ${wall} through something`);
  out.push(`${it.kind.padEnd(10)} ${it.pos.toArray().map(v => v.toFixed(1)).join(', ').padEnd(20)} usable from ${can} of ${stand} standing places in range`);
}
// a crate, a full loadout, and the key held down
const crate = ctx.interactables.find(i => i.kind === 'ammoCrate'), W = g.weapons, n0 = crate.uses, near = () => { for (let a = 0; a < 24; a++) { const x = crate.pos.x + Math.cos(a) * 1.2, z = crate.pos.z + Math.sin(a) * 1.2, y = phys.groundAt(x, z, crate.pos.y, 0.6, R).y; if (phys.resolve(new V(x, y, z), R, 1.75, 0.55, true)) continue; p.place([x, z, y], [crate.pos.x, crate.pos.z, crate.pos.y]); p.step(0.1); if (ctx.interaction.target === crate) return; } };
const use = () => { near(); p.step(1.2, { hold: ['interact'] }); return crate.uses; };
W.refill(); const a = use(), note = ctx.interaction.note; W.weapons[0].reserve -= 30; const b = use(); W.weapons[0].reserve = W.weapons[0].def.reserve + 40; W.weapons[1].reserve = 0; use(); const kept = W.weapons[0].reserve === W.weapons[0].def.reserve + 40;
out.push(`crate of ${n0}: full loadout leaves ${a} ("${note}"), 30 rounds short leaves ${b}; loot past a full loadout ${kept ? 'is kept' : 'IS LOST'}`);
if (a !== n0 || b !== n0 - 1 || !kept || note !== 'Ammo full') bad.push('ammo crate');
// the clock watcher: a clock that keeps time changes nothing, one that loses it halves the binaural voices, and stops at 4
const A = new ctx.audio.constructor(); let t = 0, c = 0; const tick = (n, rate) => { for (let i = 0; i < n * 20; i++) { t += 0.05; c += 0.05 * rate; A._watchClock(t, c, true); } };
tick(10, 1); const v0 = A.maxHrtf; tick(3.2, 0.8); const v1 = A.maxHrtf; tick(20, 0.8); out.push(`binaural voices: ${v0} in time, ${v1} after falling behind, ${A.maxHrtf} at the least`); if (v0 !== 24 || v1 >= 24 || A.maxHrtf !== 4) bad.push('clock watcher');
{ // where the browser counts its own gaps, 20 ms lost is enough, and a stalled page is not one
  const B = new ctx.audio.constructor(), st = { underrunDuration: 0 }; let t = 0; const tick = (n, gap, step = 0.05) => { for (let i = 0; i < n / step; i++) { t += step; B._watchClock(t, t * 0.5, true, st); } st.underrunDuration += gap; };
  tick(10, 0.02); const calm = B.maxHrtf; tick(3, 0.02); tick(3, 0); out.push(`counted by the browser: ${calm} voices in time, ${B.maxHrtf} after two gaps of 20 ms`); if (calm !== 24 || B.maxHrtf !== 12) bad.push('gap counter');
}
return [...out, `${through} places could reach through something solid and no longer can`, bad.length ? `WRONG:\n${bad.join('\n')}` : 'all right'].join('\n');
