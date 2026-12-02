// Retargets animation clips from GLB or BVH files onto the soldier skeleton and packs them into one file (src/ai/clips.js reads it).
//   node scripts/anim/retarget.mjs list <file.glb|.bvh>   clips and node names
//   node scripts/anim/retarget.mjs bake <config.json>   paths in the config are relative to it
// config: { out, fps, sources: [{ file, sides: { R: "_r", L: "_l" }, map: { "hips": "pelvis", "uArm*": "upperarm*" },
//   clips: { walk: { from: "Walk_Loop", loop: true, inPlace: true } } }] }
// source options: facing (bone that defines the heading, default hips), groundFromClip (rest pose is not standing).
// clip options: from (default: the first), loop, repeat (laps to unroll), even (0-1), start/end (seconds), yawOffset (radians), inPlace (recover travel from the planted feet), fixedRoot (deaths).
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { readGLB, poseAt } from './glb.mjs';
import { readBVH } from './bvh.mjs';
import { SKEL, BIND, HIP_Y, LIMB } from '../../src/ai/skeleton.js';
import { packClips } from '../../src/ai/clips.js';

const V = THREE.Vector3, Q = THREE.Quaternion;
const UP = new V(0, 1, 0);
const FWD = new V(0, 0, -1);
const PARENT = Object.fromEntries(SKEL.map(([n, p]) => [n, p]));
const pos = m => new V().setFromMatrixPosition(m);
const rot = m => { const q = new Q(); m.decompose(new V(), q, new V()); return q; };
const minRot = (a, b) => new Q().setFromUnitVectors(a.clone().normalize(), b.clone().normalize());
const frame = (y, z) => { // orthonormal basis from a primary and a secondary direction
  const a = y.clone().normalize(), c = z.clone().addScaledVector(a, -a.dot(z)).normalize();
  return new Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new V().crossVectors(a, c), a, c));
};

// bones whose direction has to match the source's rest pose (T-pose arms, spread legs); the rest keep their rest orientation
const NEXT = { uArm: 'fArm', fArm: 'hand', thigh: 'shin', shin: 'foot' };
for (const f of ['thumb', 'index', 'middle', 'ring', 'pinky']) { NEXT[f + '1'] = f + '2'; NEXT[f + '2'] = f + '3'; }

function buildMap(src, glb) {
  const id = Object.fromEntries(glb.nodes.map((n, i) => [n.name, i])), map = {};
  for (const [k, v] of Object.entries(src.map)) {
    for (const [s, suffix] of k.endsWith('*') ? Object.entries(src.sides) : [['', '']]) {
      const bone = k.replace('*', s), node = v.replace('*', suffix);
      if (!BIND[bone]) throw new Error(`unknown soldier bone ${bone}`);
      if (id[node] === undefined) throw new Error(`${src.file}: no node named ${node}`);
      map[bone] = id[node];
    }
  }
  for (const b of ['hips', 'thighR', 'thighL', 'shinR', 'footR', 'footL', 'toeR', 'toeL']) if (map[b] === undefined) throw new Error(`map is missing ${b}`);
  return map;
}

// everything about a source rig that does not depend on the clip
function prepare(src, glb) {
  const map = buildMap(src, glb), W = poseAt(glb, null, 0), P = b => pos(W[map[b]]);
  // turn the source to face -z like the soldier
  const right = P('thighR').sub(P('thighL')).setY(0).normalize();
  const G = minRot(new V().crossVectors(UP, right), FWD);
  if (right.x < -0.999) G.setFromAxisAngle(UP, Math.PI);
  const dir = (a, b) => P(b).sub(P(a)).applyQuaternion(G);
  const tdir = (a, b) => BIND[b].clone().sub(BIND[a]);
  const legS = P('thighR').distanceTo(P('shinR')) + P('shinR').distanceTo(P('footR'));
  const scale = (LIMB.thigh + LIMB.shin) / legS;
  const floor = P('footR').y * scale - BIND.footR.y; // ground by the ankle: the legs carry it, and ankle-to-sole differs per rig
  const align = {}, rest = {};
  for (const [b] of SKEL) {
    if (map[b] === undefined) continue;
    rest[b] = G.clone().multiply(rot(W[map[b]]));
    const stem = b.slice(0, -1), side = b.slice(-1), next = NEXT[stem] && NEXT[stem] + side;
    const par = align[PARENT[b]] || new Q();
    if (stem === 'hand' && map['middle1' + side] !== undefined && map['index1' + side] !== undefined && map['pinky1' + side] !== undefined) {
      align[b] = frame(dir(b, 'middle1' + side), dir('index1' + side, 'pinky1' + side)).multiply(frame(tdir(b, 'middle1' + side), tdir('index1' + side, 'pinky1' + side)).invert());
    } else if (next && map[next] !== undefined) {
      align[b] = minRot(tdir(b, next).applyQuaternion(par), dir(b, next)).multiply(par);
    } else align[b] = /^(hand|thumb|index|middle|ring|pinky)/.test(b) ? par.clone() : new Q();
  }
  return { map, G, scale, floor, align, rest, groundFromClip: !!src.groundFromClip, facing: src.facing || 'hips' };
}

const gauss = (a, sigma) => { // smooth a track; odd reflection at the ends keeps its slope
  const r = Math.ceil(sigma * 3), n = a.length;
  const at = i => (i < 0 ? 2 * a[0] - a[Math.min(n - 1, -i)] : i >= n ? 2 * a[n - 1] - a[Math.max(0, 2 * n - 2 - i)] : a[i]);
  return a.map((_, i) => { let s = 0, w = 0; for (let k = -r; k <= r; k++) { const g = Math.exp(-0.5 * (k / sigma) ** 2); s += at(i + k) * g; w += g; } return s / w; });
};
const gaussLoop = (a, sigma) => { // same for a loop whose last sample equals its first plus the net travel
  const n = a.length - 1, net = a[n] - a[0], r = Math.ceil(sigma * 3);
  const at = i => a[((i % n) + n) % n] + Math.floor(i / n) * net;
  return a.map((_, i) => { let s = 0, w = 0; for (let k = -r; k <= r; k++) { const g = Math.exp(-0.5 * (k / sigma) ** 2); s += at(i + k) * g; w += g; } return s / w; });
};

// Retime a cycle so the legs move at a steadier pace (0 = as captured, 1 = constant): stylized clips hold their extremes.
// The travel over the ground stays linear.
function evenOut(frames, foot, laps, k) {
  const N = frames.length, P = Math.round((N - 1) / laps), trend = frames[N - 1].hips.clone().sub(frames[0].hips).setY(0).divideScalar(N - 1);
  const rel = (s, i) => foot[s][i].clone().sub(frames[i].hips), speed = [];
  for (let i = 0; i < P; i++) { const a = (i || P) - 1, b = i + 1; speed.push('RL'.split('').reduce((t, s) => t + rel(s, b).distanceTo(rel(s, i || 0)) + rel(s, i || P).distanceTo(rel(s, a)), 0)); }
  const smooth = speed.map((_, i) => (speed[(i + P - 1) % P] + 2 * speed[i] + speed[(i + 1) % P]) / 4), mean = smooth.reduce((a, b) => a + b) / P;
  const cum = [0]; for (const v of smooth) cum.push(cum[cum.length - 1] + (v / mean) ** k);
  const src = []; // new frame -> old frame
  for (let i = 0; i < N; i++) {
    const lap = Math.min(laps - 1, Math.floor(i / P)), want = ((i - lap * P) / P) * cum[P];
    let j = 0; while (j < P - 1 && cum[j + 1] < want) j++;
    src.push(Math.min(N - 1, lap * P + j + (want - cum[j]) / (cum[j + 1] - cum[j])));
  }
  const mix = (get, i) => { const a = Math.min(N - 2, Math.floor(src[i])); return get(a).clone().lerp(get(a + 1), src[i] - a); };
  const out = frames.map((f, i) => {
    const a = Math.min(N - 2, Math.floor(src[i])), u = src[i] - a, world = {};
    for (const b in f.world) world[b] = frames[a].world[b].clone().slerp(frames[a + 1].world[b], u);
    return { ...f, world, hips: mix(n => frames[n].hips.clone().addScaledVector(trend, -n), i).addScaledVector(trend, i) };
  });
  for (const s of 'RL') { const p = foot[s].map((_, i) => mix(n => foot[s][n].clone().addScaledVector(trend, -n), i).addScaledVector(trend, i)); foot[s].splice(0, N, ...p); }
  frames.splice(0, N, ...out);
}

export function retargetClip(rig, glb, name, opt, fps) {
  const clip = opt.from ? glb.clips.find(c => c.name === opt.from) : glb.clips[0];
  if (!clip) throw new Error(`no clip named ${opt.from}`);
  const { map, G, scale, floor, align, rest } = rig;
  const t0 = opt.start ?? 0, t1 = Math.min(opt.end ?? clip.duration, clip.duration), laps = opt.repeat || 1, span = (t1 - t0) * laps, N = Math.max(2, Math.round(span * fps) + 1);
  const bones = SKEL.map(b => b[0]).filter(b => map[b] !== undefined);
  const frames = [], foot = { R: [], L: [] }, ankles = [];
  for (let i = 0; i < N; i++) {
    const at = (i / (N - 1)) * span, lap = Math.min(laps - 1, Math.floor(at / (t1 - t0))), W = poseAt(glb, clip, t0 + at - lap * (t1 - t0)), world = {};
    for (const b of bones) world[b] = G.clone().multiply(rot(W[map[b]])).multiply(rest[b].clone().invert()).multiply(align[b]);
    const P = b => pos(W[map[b]]).applyQuaternion(G).multiplyScalar(scale).sub(new V(0, floor, 0));
    // hang the hips from the source's hip-joint midpoint: rigs disagree on where the pelvis bone sits
    const hips = P('thighR').add(P('thighL')).multiplyScalar(0.5).sub(BIND.thighR.clone().add(BIND.thighL).multiplyScalar(0.5).sub(BIND.hips).applyQuaternion(world.hips));
    frames.push({ world, hips, lap });
    for (const s of 'RL') foot[s].push(P('toe' + s));
    ankles.push(P('footR').y, P('footL').y);
  }
  if (laps > 1) { // a loop played several times over: each lap starts where the last one ended
    const last = new V();
    const W = poseAt(glb, clip, t1), a = pos(W[map.hips]), b = pos(poseAt(glb, clip, t0)[map.hips]);
    last.copy(a).sub(b).applyQuaternion(G).multiplyScalar(scale).setY(0);
    for (const f of frames) f.hips.addScaledVector(last, f.lap);
    for (const s of 'RL') foot[s].forEach((p, i) => p.addScaledVector(last, frames[i].lap));
  }
  if (opt.even) evenOut(frames, foot, laps, opt.even);
  if (rig.groundFromClip) { // the rest pose isn't standing on anything: low ankles in the clip are planted feet
    const low = ankles.sort((a, b) => a - b)[Math.floor(ankles.length * 0.1)] - BIND.footR.y;
    for (const f of frames) f.hips.y -= low;
    for (const s of 'RL') for (const p of foot[s]) p.y -= low;
  }
  // travel of an in-place loop: minus the mean velocity of whichever toe is on the ground
  if (opt.inPlace) {
    const low = Math.min(...foot.R.map(p => p.y), ...foot.L.map(p => p.y)), sum = new V(); let n = 0;
    for (let i = 1; i < N; i++) for (const s of 'RL') if (foot[s][i].y < low + 0.02 && foot[s][i - 1].y < low + 0.02) { sum.add(foot[s][i]).sub(foot[s][i - 1]); n++; }
    if (!n) throw new Error(`${name}: no planted feet found`);
    const step = sum.multiplyScalar(-1 / n).setY(0);
    frames.forEach((f, i) => f.hips.addScaledVector(step, i));
  }
  // root = smoothed ground track and heading of the pelvis
  const sm = opt.loop ? gaussLoop : gauss, sigma = 0.2 * fps;
  let yaws = []; let prev = 0;
  for (const f of frames) {
    const d = FWD.clone().applyQuaternion(f.world[rig.facing]); let y = Math.atan2(-d.x, -d.z);
    while (y - prev > Math.PI) y -= 2 * Math.PI; while (y - prev < -Math.PI) y += 2 * Math.PI;
    yaws.push(prev = y);
  }
  if (opt.yawOffset) yaws = yaws.map(y => y + opt.yawOffset);
  let xs = frames.map(f => f.hips.x), zs = frames.map(f => f.hips.z);
  if (opt.fixedRoot) { xs = xs.map(() => xs[0]); zs = zs.map(() => zs[0]); yaws = yaws.map(() => yaws[0]); }
  else { xs = sm(xs, sigma); zs = sm(zs, sigma); yaws = sm(yaws, sigma); }
  const inv0 = new Q().setFromAxisAngle(UP, -yaws[0]);
  const out = { name, loop: !!opt.loop, bones, fps: (N - 1) / span, root: [], hips: [], quats: [] };
  frames.forEach((f, i) => {
    const inv = new Q().setFromAxisAngle(UP, -yaws[i]);
    const r = new V(xs[i] - xs[0], 0, zs[i] - zs[0]).applyQuaternion(inv0);
    out.root.push(r.x, r.z, yaws[i] - yaws[0]);
    const h = new V(f.hips.x - xs[i], f.hips.y, f.hips.z - zs[i]).applyQuaternion(inv);
    out.hips.push(h.x, h.y, h.z);
    const w = { root: new Q() };
    for (const [b, p] of SKEL) {
      if (!p) continue;
      if (!f.world[b]) { w[b] = w[p].clone(); continue; }
      w[b] = inv.clone().multiply(f.world[b]);
      out.quats.push(...w[p].clone().invert().multiply(w[b]).normalize().toArray());
    }
  });
  return out;
}

const read = file => (/\.bvh$/i.test(file) ? readBVH(file, path.basename(file).replace(/\.bvh$/i, '')) : readGLB(file));

export function bake(configFile) {
  const dir = path.dirname(path.resolve(configFile)), cfg = JSON.parse(fs.readFileSync(configFile, 'utf8')), fps = cfg.fps || 30;
  const clips = [];
  for (const src of cfg.sources) {
    const glb = read(path.resolve(dir, src.file)), rig = prepare(src, glb);
    for (const [name, opt] of Object.entries(src.clips)) clips.push(retargetClip(rig, glb, name, opt, fps));
  }
  const buf = packClips(clips), file = path.resolve(dir, cfg.out);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(buf));
  for (const c of clips) {
    const n = c.hips.length / 3, T = (n - 1) / c.fps, k = (n - 1) * 3, hy = c.hips.filter((_, i) => i % 3 === 1);
    console.log(c.name.padEnd(20), `${T.toFixed(2)} s`, `${(Math.hypot(c.root[k], c.root[k + 1]) / T).toFixed(2)} m/s`, `hips y ${Math.min(...hy).toFixed(3)}-${Math.max(...hy).toFixed(3)} (rest ${HIP_Y})`);
  }
  console.log(`${file}: ${clips.length} clips, ${(buf.byteLength / 1024).toFixed(0)} kB`);
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === 'list') {
  const g = read(arg);
  for (const c of g.clips) console.log(c.name.padEnd(32), c.duration.toFixed(2) + ' s');
  console.log(`\n${g.nodes.length} nodes: ${g.nodes.map(n => n.name).join(', ')}`);
} else if (cmd === 'bake') bake(arg);
else if (process.argv[1]?.endsWith('retarget.mjs')) console.log('usage: retarget.mjs list <file.glb> | bake <config.json>');
