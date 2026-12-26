// Do bullets agree with the picture? Compares the hit zone the game gives with the soldier mesh as drawn.
//   npm run -s playtest -- timberline --out playtest-out/shooting --run scripts/checks/headshots.js
// mask:  every loadout and pose is drawn into a small software depth buffer from 9 directions, and each pixel is also shot
//        through ctx.ai.raycast. headHit = visible head pixels (head, helmet, hat, neck) that count as head.
//        falseCm = how far past the drawn head a ray over nothing at all still counts as head (99th percentile, max).
// body as head / missed: visible shoulders, chest and arms (inside the 64 cm window) that count as head, or as nothing.
// The picture (columns front, front34, side, sideL, back, back34, above, aboveBack, below; a row per kit): red = visible head that isn't
// a headshot, magenta = headshot over nothing, yellow = body that counts as head, blue = body no bullet can hit.
// live:  a real enemy fights the player while real rounds are fired at random visible points of his head.
const T = p.THREE, SK = await import('/src/ai/soldierKit.js'), SKEL = (await import('/src/ai/skeleton.js')).SKEL;
const ZONES = ['none', 'head', 'torso', 'limb', 'gun'];
const boneZone = SKEL.map(([n]) => (/^(head|neck)$/.test(n) ? 1 : n === 'rifle' ? 4 : n === 'ant' ? 0 : /^(hips|spine2?|chest|clav.)$/.test(n) ? 2 : n === 'root' ? 0 : 3));
const N = 64; // pixels across a view

/** the drawn mesh as world-space triangles near `c`: [positions, zone per triangle] */
function bake(model, c, reach) {
  const mesh = model.lod[model.detail], g = mesh.geometry, P = g.attributes.position, SI = g.attributes.skinIndex, SW = g.attributes.skinWeight, ix = g.index;
  model.root.updateMatrixWorld(true);
  const pos = new Float32Array(P.count * 3), zone = new Uint8Array(P.count), v = new T.Vector3();
  for (let i = 0; i < P.count; i++) {
    mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).toArray(pos, i * 3);
    const w = [0, 0, 0, 0, 0]; for (let k = 0; k < 4; k++) w[boneZone[SI.getComponent(i, k)]] += SW.getComponent(i, k);
    zone[i] = w.indexOf(Math.max(...w));
  }
  const tris = [], zs = [], n = ix ? ix.count : P.count;
  for (let t = 0; t < n; t += 3) {
    const a = ix ? ix.getX(t) : t, b = ix ? ix.getX(t + 1) : t + 1, d = ix ? ix.getX(t + 2) : t + 2;
    if (Math.hypot(pos[a * 3] - c.x, pos[a * 3 + 1] - c.y, pos[a * 3 + 2] - c.z) > reach) continue;
    tris.push(a, b, d); const m = [zone[a], zone[b], zone[d]]; zs.push(m[0] === m[1] || m[0] === m[2] ? m[0] : m[1]);
  }
  return { pos, tris, zs };
}
/** first drawn surface along a ray */
function meshHit({ pos, tris, zs }, o, d) {
  const ray = new T.Ray(o, d), a = new V(), b = new V(), c = new V(), h = new V(); let best = Infinity, z = 0;
  for (let i = 0; i < zs.length; i++) {
    a.fromArray(pos, tris[i * 3] * 3); b.fromArray(pos, tris[i * 3 + 1] * 3); c.fromArray(pos, tris[i * 3 + 2] * 3);
    if (ray.intersectTriangle(a, b, c, false, h)) { const t = h.distanceTo(o); if (t < best) { best = t; z = zs[i]; } }
  }
  return z;
}

const ai = ctx.ai, keep = ai.enemies, Model = (keep[0] ?? ai.spawn({ x: 0, z: 0 })).model.constructor;
const POSES = { // animate() arguments, seconds to settle
  idle: { relax: 1 }, lowReady: {}, walk: { speed: 1.4, relax: 1 }, jog: { speed: 3.6 }, aim: { aim: 1 }, aimDown: { aim: 1, aimPitch: -0.35 }, kneel: { crouch: 1, aim: 1 },
  crouchWalk: { crouch: 1, speed: 1.3, aim: 0.3 }, strafe: { aim: 1, speed: 1.6, vx: 1.6, vz: 0 }, flinch: { aim: 1, hit: 1 },
};
const VIEWS = { front: [0, 0], front34: [40, 0], side: [90, 0], sideL: [-90, 0], back: [180, 0], back34: [140, 0], above: [15, 45], aboveBack: [170, 40], below: [10, -35] }; // yaw off the face, elevation
const kits = Object.values(Object.fromEntries(SK.allLoadouts().map(l => [l.head + (l.neck ? '+scarf' : ''), l])));
// one picture of where picture and hit zone disagree: rows are kits, columns views (aim pose, no assist)
const COL = { ok: [40, 120, 50], lost: [255, 40, 40], bodyHead: [255, 210, 0], bodyLost: [60, 120, 255], pastHead: [255, 0, 255], pastBody: [90, 50, 60], body: [70, 70, 70], gun: [110, 100, 80] };
const vNames = Object.keys(VIEWS), map = document.createElement('canvas'); map.width = N * vNames.length; map.height = N * kits.length;
const cg = map.getContext('2d'), px = cg.createImageData(map.width, map.height);
const tally = () => ({ vis: 0, ok: 0, as: {}, past: [], body: 0, arm: 0, lost: 0, bodyAll: 0 });
const right = new V(), up = new V(), d = new V(), o = new V(), at = new V();
/** 64 x 64 pixels over `size` metres, centred `drop` below the head */
function mask(assist, size = 0.64, drop = 0) {
  const CELL = size / N, HALF = size / 2;
  const S = { all: tally(), pose: {}, view: {}, kit: {} };
  for (const lo of kits) for (const [pn, q] of Object.entries(POSES)) {
    const model = new Model(null, { loadout: lo, detail: 0 }), { hit, ...arg } = q;
    if (!('vx' in arg)) { arg.vx = 0; arg.vz = -(arg.speed ?? 0); }
    for (let i = 0; i < 130; i++) model.animate(1 / 60, { yaw: 0, ...arg });
    if (hit) { model.hit(0.3, 1, 'head', 40); for (let i = 0; i < 6; i++) model.animate(1 / 60, { yaw: 0, ...arg }); }
    model.root.updateMatrixWorld(true);
    const hc = model.b.head.localToWorld(new V(0, 0.07, 0)); hc.y -= drop; const B = bake(model, hc, 0.8 + size / 2);
    const fake = { model, pos: new V(0, 0, 0), hitboxes: [], dead: false }; ai.enemies = [fake];
    const um = model.root.updateMatrixWorld; model.root.updateMatrixWorld = () => {};
    const face = new V(0, 0, -1).transformDirection(model.b.head.matrixWorld), fy = Math.atan2(face.x, face.z);
    for (const [vn, [yaw, el]] of Object.entries(VIEWS)) {
      const a = fy + yaw * Math.PI / 180, e = el * Math.PI / 180;
      d.set(-Math.sin(a) * Math.cos(e), -Math.sin(e), -Math.cos(a) * Math.cos(e)); right.crossVectors(d, new V(0, 1, 0)).normalize(); up.crossVectors(right, d);
      const depth = new Float32Array(N * N).fill(1e9), z = new Uint8Array(N * N);
      const sx = [0, 0, 0], sy = [0, 0, 0], sz = [0, 0, 0];
      for (let i = 0; i < B.zs.length; i++) {
        for (let k = 0; k < 3; k++) { at.fromArray(B.pos, B.tris[i * 3 + k] * 3).sub(hc); sx[k] = (at.dot(right) + HALF) / CELL - 0.5; sy[k] = (at.dot(up) + HALF) / CELL - 0.5; sz[k] = at.dot(d); }
        const x0 = Math.max(0, Math.ceil(Math.min(...sx))), x1 = Math.min(N - 1, Math.floor(Math.max(...sx))), y0 = Math.max(0, Math.ceil(Math.min(...sy))), y1 = Math.min(N - 1, Math.floor(Math.max(...sy)));
        const den = (sy[1] - sy[2]) * (sx[0] - sx[2]) + (sx[2] - sx[1]) * (sy[0] - sy[2]); if (!den) continue;
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const u = ((sy[1] - sy[2]) * (x - sx[2]) + (sx[2] - sx[1]) * (y - sy[2])) / den, w = ((sy[2] - sy[0]) * (x - sx[2]) + (sx[0] - sx[2]) * (y - sy[2])) / den;
          if (u < 0 || w < 0 || u + w > 1) continue;
          const zz = u * sz[0] + w * sz[1] + (1 - u - w) * sz[2]; if (zz < depth[y * N + x]) { depth[y * N + x] = zz; z[y * N + x] = B.zs[i]; }
        }
      }
      const heads = []; for (let i = 0; i < N * N; i++) if (z[i] === 1) heads.push(i % N, (i / N) | 0);
      const sets = [S.all, S.pose[pn] ??= tally(), S.view[vn] ??= tally(), S.kit[lo.head + (lo.neck ? '+scarf' : '')] ??= tally()];
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        o.copy(hc).addScaledVector(right, (x + 0.5) * CELL - HALF).addScaledVector(up, (y + 0.5) * CELL - HALF).addScaledVector(d, -20);
        const r = ai.raycast(o, d, 60, 'player', assist), zn = r ? r.zone : 'none', v = z[y * N + x];
        if (pn === 'aim' && !assist && !drop) {
          const c = v === 1 ? (zn === 'head' ? COL.ok : COL.lost) : v === 0 ? (zn === 'head' ? COL.pastHead : zn === 'none' ? null : COL.pastBody) : v === 4 ? COL.gun : zn === 'head' ? COL.bodyHead : zn === 'none' ? COL.bodyLost : COL.body;
          if (c) px.data.set([...c, 255], ((kits.indexOf(lo) * N + N - 1 - y) * map.width + vNames.indexOf(vn) * N + x) * 4);
        }
        if (v === 1) for (const s of sets) { s.vis++; if (zn === 'head') s.ok++; else s.as[zn] = (s.as[zn] ?? 0) + 1; }
        else {
          if (v === 2 || v === 3) for (const s of sets) { s.bodyAll++; if (zn === 'head') { if (v === 2) s.body++; else s.arm++; } if (zn === 'none') s.lost++; }
          if (v === 0 && zn === 'head') { let m = 1e9; for (let i = 0; i < heads.length; i += 2) m = Math.min(m, (heads[i] - x) ** 2 + (heads[i + 1] - y) ** 2); for (const s of sets) s.past.push(Math.sqrt(m) * CELL * 100); }
        }
      }
    }
    model.root.updateMatrixWorld = um;
  }
  ai.enemies = keep;
  const show = s => { s.past.sort((a, b) => a - b); const n = s.past.length;
    return `${(100 * s.ok / s.vis).toFixed(1)}% head${Object.entries(s.as).map(([k, v]) => ` ${k} ${(100 * v / s.vis).toFixed(1)}`).join('')} · falseCm p99 ${(s.past[Math.floor(n * 0.99)] ?? 0).toFixed(1)} max ${(s.past[n - 1] ?? 0).toFixed(1)} · area +${(100 * n / s.vis).toFixed(0)}% · body as head ${(100 * s.body / s.bodyAll).toFixed(1)}% (arm in front ${(100 * s.arm / s.bodyAll).toFixed(1)}%), missed ${(100 * s.lost / s.bodyAll).toFixed(1)}%`; };
  return { all: show(S.all), ...Object.fromEntries(['pose', 'view', 'kit'].map(k => [k, Object.entries(S[k]).map(([n, s]) => `${n}: ${show(s)}`)])) };
}

/** real shots: [distance] -> what the game called each round aimed at a visible bit of head */
function live() {
  const P = g.player, W = g.weapons, out = {}; ai.clear();
  // somewhere to stand still with 55 m of clear air
  let spot = null; const home = P.pos.clone();
  for (let i = 0; i < 6000 && !spot; i++) {
    const x = home.x + (Math.random() - 0.5) * 200, z = home.z + (Math.random() - 0.5) * 200, a = Math.random() * 6.283, dir = new V(Math.sin(a), 0, Math.cos(a));
    const h = r => ctx.terrain.heightAt(x + dir.x * r, z + dir.z * r), eye = new V(x, h(0) + 1.62, z);
    if (![5, 20, 50].every(r => { const t = new V(x + dir.x * r, h(r) + 0.9, z + dir.z * r), q = t.clone().sub(eye), L = q.length(); return Math.abs(h(r) - h(0)) < 4 && !ctx.physics.raycast(eye, q.normalize(), L + 1, {}); })) continue;
    p.place([x, z], [x + dir.x, z + dir.z]); p.step(0.5); // (a boulder or a steep bank would have pushed him off it)
    if (Math.hypot(P.pos.x - x, P.pos.z - z) < 0.1 && P.camera.position.distanceTo(eye) < 0.2) spot = { x, z, dir };
  }
  if (!spot) return 'no clear lane here';
  let last = null; ctx.events.on('playerHitEnemy', ev => { last ??= ev.zone; });
  for (const dist of [5, 20, 50]) {
    ai.clear(); p.place([spot.x, spot.z], [spot.x + spot.dir.x * dist, spot.z + spot.dir.z * dist]);
    const e = ai.spawn({ x: spot.x + spot.dir.x * dist, z: spot.z + spot.dir.z * dist, post: true }), c = {}; let n = 0;
    for (let i = 0; i < 400 && n < 60; i++) {
      e.hp = 1e6; P.hp = 1e6; W.w.mag = 30; p.step(0.1 + Math.random() * 0.25, { hold: ['aim'] });
      const eye = P.camera.position.clone(), hc = e.model.b.head.localToWorld(new V(0, 0.07, 0)), B = bake(e.model, hc, 0.6);
      const f = hc.clone().sub(eye).normalize(), r = new V().crossVectors(f, new V(0, 1, 0)).normalize(), u = new V().crossVectors(r, f);
      let aim = null;
      for (let k = 0; k < 30 && !aim; k++) { const t = hc.clone().addScaledVector(r, (Math.random() - 0.5) * 0.3).addScaledVector(u, (Math.random() - 0.5) * 0.4).sub(eye).normalize(); if (meshHit(B, eye, t) === 1) aim = t; }
      if (!aim) continue;
      P.yaw = Math.atan2(-aim.x, -aim.z); P.pitch = Math.asin(aim.y); P.recoilPitch = P.recoilYaw = 0;
      W.ads = 1; W.spreadBloom = 0; P.trauma = 0; last = null; const shots = W.shotsFired;
      p.step(1 / 60, { hold: ['aim', 'fire'] }); if (W.shotsFired === shots) continue;
      if (dist > 40) p.step(0.1);
      n++; c[last ?? 'miss'] = (c[last ?? 'miss'] ?? 0) + 1;
    }
    out[dist + ' m'] = { shots: n, ...c };
  }
  return out;
}
const t0 = performance.now(), fight = live(), m0 = mask(0), m5 = mask(ctx.settings.aimAssist || 0.5), whole = mask(0, 2, 0.75);
cg.putImageData(px, 0, 0); map.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;object-fit:contain;background:#000;z-index:99999;image-rendering:pixelated';
document.body.append(map); await shot('mask'); map.remove();
const lines = [`mask, no assist:  ${m0.all}`, `mask, assist ${ctx.settings.aimAssist || 0.5}: ${m5.all}`, `whole body: ${whole.all.replace(/.*· body/, 'body')}`, `live: ${JSON.stringify(fight)}`];
for (const s of ['pose', 'view', 'kit']) lines.push(`${s} (no assist)`, ...m0[s].map(l => '  ' + l.replace(/ · area.*/, '')));
return lines.join('\n') + `\n${((performance.now() - t0) / 1000).toFixed(0)} s`;
