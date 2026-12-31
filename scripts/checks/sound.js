// Is the 3D sound right? Renders the game's own audio engine offline and measures what each ear gets, then checks how sound
// finds its way round the loaded level. npm run -s playtest -- <level> --run scripts/checks/sound.js   (about 20 s)
const A = ctx.audio, SR = 48000, out = [], bad = [], f = (n, d = 1) => (+n).toFixed(d), check = (ok, what) => { if (!ok) bad.push(what); };
const db = x => Math.max(-60, Math.min(60, 20 * Math.log10(x || 1e-9)));
const { glide } = await import('/src/audio/audio.js');
p.clearEnemies();
const cam = g.player.camera.clone();
const engine = async (seconds, at = new V(), yaw = 0, world = null) => {
  const c = new OfflineAudioContext(2, SR * seconds, SR), e = new A.constructor(); await e.init({ context: c, recordings: false, beds: false });
  cam.position.copy(at); cam.rotation.set(0, yaw, 0); cam.updateMatrixWorld(); e.world = world; e.updateListener(cam, null, {});
  e.comp.ratio.value = 1; e.revGain.gain.value = 0; return e; // the mix bus's compressor and the valley would blur the numbers
};
// pink-ish noise, 0.3 s: every band is there to be shaped
const burst = e => { const b = e.ctx.createBuffer(1, SR * 0.3, SR), d = b.getChannelData(0); let y = 0, s = 7; for (let i = 0; i < d.length; i++) { s = (s * 16807) % 2147483647; const w = s / 1073741823.5 - 1; y = 0.8 * y + 0.2 * w; d[i] = (y * 1.5 + w * 0.3) * 0.5 * Math.min(1, i / 200, (d.length - i) / 200); } return b; };
// level, brightness (energy above 4 kHz against all, dB) and lag between the ears in one stretch of the render
const listen = (buf, t0, len = 0.3) => {
  const [l, r] = [0, 1].map(ch => buf.getChannelData(ch).subarray(t0 * SR, (t0 + len) * SR));
  const rms = x => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length), a = Math.exp(-2 * Math.PI * 4000 / SR);
  const high = x => { let y = 0, e = 0; for (const v of x) { y = (1 - a) * v + a * y; e += (v - y) ** 2; } return Math.sqrt(e / x.length); };
  let lag = 0, top = -1; for (let k = -48; k <= 48; k++) { let s = 0; for (let i = 100; i < l.length - 100; i += 2) s += l[i] * r[i + k]; if (s > top) { top = s; lag = k; } } // positive: the right ear hears it later
  return { l: rms(l), r: rms(r), ild: db(rms(r) / rms(l)), all: db(Math.hypot(rms(l), rms(r))), bright: db(Math.hypot(high(l), high(r)) / Math.hypot(rms(l), rms(r))), itd: lag / SR * 1e6 };
};

// ---- directions, in the open: facing north (-z), a source 6 m away all round, above and below
{
  const dirs = [['ahead', 0, 0], ['ahead right', 45, 0], ['right', 90, 0], ['behind right', 135, 0], ['behind', 180, 0], ['left', -90, 0], ['above', 0, 70], ['below', 0, -40]], res = {};
  for (const mode of ['headphones', 'speakers']) {
    const e = await engine(dirs.length * 0.5 + 0.5); e.setOutput(mode, 'high'); const b = burst(e);
    dirs.forEach(([, az, el], i) => { const a = az * Math.PI / 180, q = el * Math.PI / 180; e.play3D('n', new V(Math.sin(a) * Math.cos(q) * 6, Math.sin(q) * 6, -Math.cos(a) * Math.cos(q) * 6), { buffer: b, vary: 0, reverb: 0, delay: i * 0.5, noDelay: true }); });
    const buf = await e.ctx.startRendering(); res[mode] = dirs.map((d, i) => listen(buf, i * 0.5 + 0.005));
  }
  dirs.forEach(([n], i) => { const h = res.headphones[i], s = res.speakers[i]; out.push(`${n.padEnd(13)} ear difference ${f(h.ild).padStart(6)} dB, ${f(h.itd, 0).padStart(5)} µs, brightness ${f(h.bright)} dB, level ${f(h.all)} dB   | speakers ${f(s.ild)} dB, level ${f(s.all)} dB`); });
  const H = Object.fromEntries(dirs.map((d, i) => [d[0], res.headphones[i]]));
  check(H.right.ild > 6 && H.left.ild < -6, 'left and right'); check(Math.abs(H.right.itd) > 350 && Math.sign(H.right.itd) !== Math.sign(H.left.itd), 'time between the ears'); check(Math.abs(H.ahead.ild) < 1.5, 'straight ahead is centred');
  check(H.ahead.bright - H.behind.bright > 2, `front and back differ by only ${f(H.ahead.bright - H.behind.bright)} dB`); check(Math.abs(H.above.bright - H.below.bright) > 1, 'above and below sound alike');
  check(Math.abs(H.ahead.all - res.speakers[0].all) < 6, 'headphones and speakers are far apart in level');
}

// ---- the level: random pairs of listener and source at head height near buildings
const W = A.world, phys = ctx.physics, T = ctx.terrain;
{
  let n = 0, seen = 0, round = 0, through = 0, wrong = 0, us = 0, rays = 0; const big = phys.colliders.filter(c => c.enabled && c.type === 2 && !c.noBlock && c.hy > 1.1 && Math.max(c.hx, c.hz) > 1.5), R = { pos: new V() }, d = new V();
  const spot = c => { const a = Math.random() * 6.28, r = c.bound + 0.6 + Math.random() * 7, x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r, y = phys.groundAt(x, z, c.y - c.hy + 1, 0.5, 0.34).y, q = new V(x, y, z); return phys.resolve(q, 0.34, 1.7, 0.55, true) ? null : q; };
  const quiet = { ignore: W.opts.ignore };
  for (let k = 0; k < 900; k++) {
    const c = big[Math.floor(Math.random() * big.length)], a = spot(c), b = spot(c); if (!a || !b || a.distanceTo(b) < 2 || a.distanceTo(b) > 40) continue;
    const ear = a.clone(); ear.y += 1.64; W.at.set(1e9, 0, 0); W.update(ear, 0.016);
    const t0 = performance.now(), r0 = W.rays; W.route(b, R); us += performance.now() - t0; rays += W.rays - r0; n++;
    if (R.open === 1) { seen++; if (R.pos.distanceTo(b) > 0.01 || R.gain !== 1) wrong++; } else if (R.open === 0) through++; else if (R.open < 0.7) {
      round++; d.subVectors(R.pos, ear); const L = d.length(), h = phys.raycast(ear, d.divideScalar(L), 1.1, quiet); if (h && R.round > 0.98) wrong++; // it must be heard from a way that is open
      if (R.dist < b.distanceTo(ear) - 0.8 || !(R.gain > 0) || !Number.isFinite(R.pos.x)) wrong++;
    }
  }
  out.push(`routes: ${n} pairs; ${seen} in the open, ${round} round something, ${through} only through it, ${n - seen - round - through} past an edge; ${wrong} wrong; ${f(rays / n, 0)} rays, ${f(us / n * 1000, 0)} µs each`);
  check(!wrong, `${wrong} routes wrong`); check(us / n < 1, 'routing is slow');
}

// ---- walking past: the apparent direction and level must glide, never leap, as the way round changes
{
  const big = phys.colliders.filter(c => c.enabled && c.type === 2 && !c.noBlock && !c.noRay && c.hy > 1.2 && Math.max(c.hx, c.hz) > 2.2 && Math.max(c.hx, c.hz) < 9 && Math.abs(T.heightAt(c.x, c.z) - (c.y - c.hy)) < 1.5), res = []; let worst = 0;
  for (const c of big.slice(0, 200)) {
    if (res.length >= 6) break;
    const h = T.heightAt(c.x, c.z), long = c.hx > c.hz, L = Math.max(c.hx, c.hz), n = long ? [c.s, c.c] : [c.c, -c.s], t = long ? [c.c, -c.s] : [c.s, c.c], w = Math.min(c.hx, c.hz);
    const src = new V(c.x + n[0] * (w + 4), 0, c.z + n[1] * (w + 4)); src.y = T.heightAt(src.x, src.z) + 1; const R = { pos: new V() }, dir = new V(), last = new V(); let level = null, heard = 0, leap = 0, drop = 0, why = '', was = '', lo = 1, pg = null, blocked = 0, N = 0;
    for (let s = -L - 6; s <= L + 6; s += 0.075) { // walking pace at 60 Hz
      const x = c.x - n[0] * (w + 2.5) + t[0] * s, z = c.z - n[1] * (w + 2.5) + t[1] * s, fy = phys.groundAt(x, z, T.heightAt(x, z) + 1.2, 0.3, 0.34).y, ear = new V(x, fy + 1.64, z);
      if (phys.resolve(new V(x, fy, z), 0.34, 1.7, 0.55, true)) { pg = level = null; continue; } // only where a player can walk
      W.update(ear, 1 / 60); W.route(src, R); N++;
      dir.subVectors(R.pos, ear).normalize(); const lv = Math.max(R.gain, 0.05) / R.dist, /* below -26 dB nobody hears a step */ now = `${R.open === 1 ? 'open' : W._ways?.length + ' ways'} gain ${f(R.gain, 3)} dist ${f(R.dist)} at ${f(ear.x)},${f(ear.z)}`; if (pg !== null) { leap = Math.max(leap, dir.angleTo(last) * 57.3); const dd = Math.abs(db(lv / pg)); if (dd > drop) { drop = dd; why = `${was} → ${now}`; } } was = now; { const tau = glide(level ?? R.gain, R.gain), l0 = level ?? R.gain; level = l0 + (R.gain - l0) * (1 - Math.exp(-1 / 60 / tau)); heard = Math.max(heard, Math.abs(db(Math.max(0.05, level) / Math.max(0.05, l0)))); } last.copy(dir); pg = lv; lo = Math.min(lo, R.gain); if (R.open < 0.7) blocked++;
    }
    if (blocked < N * 0.15 || N < 60) continue; res.push(`${f(leap, 0)}° / ${f(drop)} dB, heard ${f(heard)} dB${drop > 15 ? ` (${why}; wall ${f(c.x)},${f(c.z)} ${c.surface} ${f(c.hx)}x${f(c.hy)}x${f(c.hz)})` : ''}`); worst = Math.max(worst, heard);
  }
  out.push(`walking past ${res.length} walls with a source behind: biggest change from one frame to the next, as routed and as heard after the glide: ${res.join(', ')}`); check(worst < 6, 'the level leaps');
}

// ---- what it costs the audio thread: a full firefight's worth of voices, seconds of sound made per second
{
  const cost = async (mode, n) => { const e = await engine(6); e.setOutput(mode, 'high'); for (let i = 0; i < n; i++) e.loop('fireLoop', { pos: new V(Math.sin(i) * 9, 0, Math.cos(i) * 9), volume: 0.1 }); const t0 = performance.now(); await e.ctx.startRendering(); return (performance.now() - t0) / 60; };
  const [e0, e24, h24] = [await cost('speakers', 0), await cost('speakers', 24), await cost('headphones', 24)];
  out.push(`audio thread: ${f(e0)}% idle, ${f(e24)}% with 24 voices panned by level, ${f(h24)}% with 24 binaural`); check(h24 < 35, 'binaural voices cost too much');
}
return '\n' + out.join('\n') + `\n${bad.length ? 'PROBLEMS: ' + bad.join('; ') : 'all checks pass'}`;
