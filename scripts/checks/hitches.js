// Does anything stall the first time it is seen? Plays the mission's firsts in order, drawing every frame, on a cold shader cache,
// and reports the longest frame and the shader programs built at each one.
//   npm run -s playtest -- <level> --title --hud --size 1280x720 --run scripts/checks/hitches.js   (about 40 s; nothing else running)
const gl = g.renderer.getContext(), px = new Uint8Array(4), progs = () => g.renderer.info.programs.length, out = [], bad = [];
// macOS keeps compiled shaders between runs, whatever the browser profile, and a second run would look ten times better than a player's
// first: a different harmless constant in every shader makes each run a first one
const salt = (Date.now() % 1e7) / 1e3, source = gl.shaderSource.bind(gl);
gl.shaderSource = (sh, src) => source(sh, src.replace(/void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/, m => m + (gl.getShaderParameter(sh, gl.SHADER_TYPE) === gl.VERTEX_SHADER ? ` gl_PointSize = ${salt.toFixed(4)};` : ` if (gl_FragCoord.x < -${salt.toFixed(4)}) discard;`)));
// what stalled: every draw is timed to the driver's answer, so a pipeline built late has a name
const slow = [], direct = g.renderer.renderBufferDirect; let timing = false;
g.renderer.renderBufferDirect = function (cam, scene, geo, mat, o, group) {
  if (!timing) return direct.call(this, cam, scene, geo, mat, o, group);
  const t = performance.now(); direct.call(this, cam, scene, geo, mat, o, group); gl.getError(); const ms = performance.now() - t;
  if (ms > 40) slow.push(`${ms.toFixed(0)} ms ${o.name || o.parent?.name || o.type}${o.isInstancedMesh ? ` ×${o.count}` : ''} ${mat.type} ${mat.customProgramCacheKey().slice(0, 24)} side ${mat.side} blend ${mat.blending}${mat.transparent ? ' transparent' : ''}, ${Object.keys(geo.attributes).join(' ')}`);
};
const wait = ms => new Promise(r => setTimeout(r, ms));
let names = new Set(g.renderer.info.programs.map(q => q.cacheKey));
const draw = (dt = 1 / 60) => { const t = performance.now(); g._frame(dt, true); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return performance.now() - t; };
/** do something once, then draw `sec` seconds of game */
const beat = async (name, act, sec = 1, dt = 1 / 30, limit = 120) => {
  const n0 = progs(), t0 = performance.now(); await act?.(); const call = performance.now() - t0;
  let worst = 0, sum = 0, n = 0, late = 0; for (let t = 0; t < sec; t += dt) { const ms = draw(dt); worst = Math.max(worst, ms); if (ms > 100) late++; sum += ms; if (++n % 10 === 0) await wait(0); }
  const fresh = g.renderer.info.programs.filter(q => !names.has(q.cacheKey)); for (const q of fresh) names.add(q.cacheKey);
  out.push(`${name.padEnd(20)} call ${call.toFixed(0).padStart(5)} ms · longest frame ${worst.toFixed(0).padStart(5)} ms · ${String(late).padStart(2)} over 100 · ${String(fresh.length).padStart(3)} new programs${fresh.length && fresh.length < 9 ? ` (${fresh.map(q => q.name || q.type).join(', ')})` : ''}`);
  if (worst > limit) bad.push(`${name}: ${worst.toFixed(0)} ms`);
};
const w0 = performance.now(); let gap = 0, last = w0; const pulse = setInterval(() => { const n = performance.now(); gap = Math.max(gap, n - last); last = n; }, 5);
const W = await g.warmUp?.(); clearInterval(pulse); names = new Set(g.renderer.info.programs.map(q => q.cacheKey));
out.push(`${progs()} programs after a warm-up of ${((performance.now() - w0) / 1000).toFixed(1)} s: ${W?.draws} draws, the page never away for more than ${gap.toFixed(0)} ms (shaders ready after ${W?.compiled.toFixed(0)} ms; slowest draw ${W?.longest.toFixed(0)} ms, ${W?.who})`);
if (gap > 1500) bad.push(`warm-up: page away ${gap.toFixed(0)} ms`);
timing = !!globalThis.HITCH_DRAWS; // set it (prefix this file with a line) to name slow draws: the round trips slow every frame, so not by default
await beat('title', null, 1);
await beat('title, all shots', null, 66, 5.5);
g.showClassSelect(); document.getElementById('title').classList.add('hidden');
await beat('deploy', async () => { await g.deploy('assault', 'M4A1'); }, 1);
await beat('briefing', null, 30, 0.5);
for (let i = 0; i < 300 && g.mode !== 'play'; i++) { draw(0.1); await wait(10); }
const P = g.player, M = g.mission, C = g.ctx; P.hp = 1e6;
await beat('first steps', null, 2);
await beat('look around', () => { for (let i = 0; i < 12; i++) { P.yaw += 0.52; draw(); } }, 0.3);
await beat('firing', () => p.step(0.4, { hold: ['fire'] }), 1);
await beat('sidearm', () => g.weapons.switchTo?.(1), 1.2);
await beat('kill', () => { const e = C.ai.alive[0]; P.spawn(e.pos.x + 6, e.pos.z, Math.PI / 2); P.pos.y = e.pos.y; draw(); e.kill(); }, 2);
await beat('frag', () => C.throwables.throw('frag', P.camera.position.clone(), P.forward.clone().multiplyScalar(8), { fuse: 0.5 }), 2);
await beat('gadgets', () => { C.throwables.placeClaymore(P); C.throwables.placeAmmoCrate(P); C.throwables.throw('pulse', P.camera.position.clone(), P.forward.clone().multiplyScalar(4)); C.throwables.throw('smoke', P.camera.position.clone(), P.forward.clone().multiplyScalar(4)); }, 3);
await beat('truck', () => { const t = M.convoy.truck.root.position; P.spawn(t.x + 8, t.z, Math.PI / 2); M.convoy.start(); }, 2);
await beat('to the landing zone', () => { const L = C.structures.lz; C.ai.clear(); P.spawn(L.x + 4, L.z + 8, 0.4); M.phase = 'lz'; M.setObjectives(); }, 1);
await beat('green smoke', () => M._popSmoke(), 3);
await beat('helicopter', () => { P.hp = 1e6; }, 40, 0.25);
P.hp = 1e6; for (let i = 0; i < 400 && !M.heli.landed; i++) p.step(0.1);
await beat('boarding', () => { for (const e of C.ai.alive) e.kill(); M._complete(1); }, 4);
await beat('liftoff', null, 10, 0.1);
timing = false;
await beat('nothing new', () => g.player.straighten(), 12); // the machine's own noise: compare the others with it
out.push(`${progs()} programs in all`, ...slow.map(q => `  slow draw: ${q}`), bad.length ? `HITCHES over 120 ms: ${bad.join('; ')}` : 'no hitch over 120 ms');
return out.join('\n');
