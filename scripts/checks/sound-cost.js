// What the sound costs its thread when things move, as they do in play: the listener turns and walks, every voice is re-placed each
// frame. npm run -s playtest -- drysea --run scripts/checks/sound-cost.js   (10 s; compare with another commit's on the same machine)
const A = ctx.audio, SR = 48000, V3 = V, cam = g.player.camera.clone(), SECONDS = 4, pct = [];
const run = async ({ voices, room = 0, hall = 0 }) => {
  const c = new OfflineAudioContext(2, SR * SECONDS, SR), e = new A.constructor(); await e.init({ context: c, recordings: false, beds: false });
  e.setOutput('headphones', 'high'); e.hall = hall; e.room = room;
  e.world = { space: { closed: 0, size: hall ? 20 : 3 }, update() {}, reflections: () => [], route: (pos, o) => { o.pos.copy(pos); o.dist = pos.distanceTo(e.listener.pos); o.gain = 1; o.cutoff = 20000; o.open = 1; } };
  const at = [...Array(voices)].map((_, i) => new V3(Math.sin(i) * 9, 0, Math.cos(i) * 9));
  const tick = t => { cam.position.set(Math.sin(t) * 2, 1.6, 0); cam.rotation.set(0, t, 0); cam.updateMatrixWorld(); at.forEach((p, i) => p.set(Math.sin(i + t) * 9, 0, Math.cos(i + t) * 9)); e.setRoom(room, 1 / 60); e.updateListener(cam, null, {}); };
  tick(0); at.forEach(p => { const l = e.loop('fireLoop', { pos: p, follow: p, volume: 0.1 }); if (!l) throw new Error('no voice'); });
  let page = 0; const frames = Math.floor(SECONDS * 60);
  // suspend() lands on a slice; the page's own work between slices is taken off the clock
  for (let k = 1; k < frames; k++) c.suspend(k / 60).then(() => { const a = performance.now(); tick(k / 60); page += performance.now() - a; c.resume(); });
  const t0 = performance.now(); await c.startRendering(); return (performance.now() - t0 - page) / (SECONDS * 10);
};
const best = async o => { let b = 1e9; for (let i = 0; i < 4; i++) b = Math.min(b, await run(o)); return b; };
const cases = { 'nothing playing, outdoors': { voices: 0 }, '12 moving, outdoors': { voices: 12 }, '24 moving, outdoors': { voices: 24 }, '12 moving, in a room': { voices: 12, room: 1 }, '12 moving, in a hall': { voices: 12, room: 1, hall: 1 } };
for (const [n, o] of Object.entries(cases)) pct.push(`${n.padEnd(28)} ${(await best(o)).toFixed(1)}%`);
return '\nshare of the sound thread\n' + pct.join('\n');
