// Packed animation clips on the soldier skeleton (written by scripts/anim/retarget.mjs).
// File: 'BWCL', header length, JSON header, then per clip float32 root (x, z, yaw) + hips (x, y, z) tracks and int16
// local bone quaternions. Root is the ground track relative to the first frame; hips are relative to the root.
import * as THREE from 'three';

const MAGIC = 0x4c435742; // 'BWCL'

export function packClips(clips) {
  let off = 0;
  const heads = clips.map(c => {
    const frames = c.hips.length / 3, h = { name: c.name, loop: c.loop, fps: c.fps, frames, bones: c.bones, off };
    off += frames * 24 + frames * c.bones.length * 8;
    return h;
  });
  let json = JSON.stringify({ clips: heads });
  json += ' '.repeat((4 - (new TextEncoder().encode(json).length % 4)) % 4);
  const jb = new TextEncoder().encode(json), buf = new ArrayBuffer(8 + jb.length + off), base = 8 + jb.length;
  new Uint32Array(buf, 0, 2).set([MAGIC, jb.length]);
  new Uint8Array(buf, 8, jb.length).set(jb);
  clips.forEach((c, i) => {
    const { frames, off: o } = heads[i];
    new Float32Array(buf, base + o, frames * 3).set(c.root);
    new Float32Array(buf, base + o + frames * 12, frames * 3).set(c.hips);
    new Int16Array(buf, base + o + frames * 24, frames * c.bones.length * 4).set(c.quats.map(v => Math.round(v * 32767)));
  });
  return buf;
}

// ArrayBuffer -> { name: clip }
export function parseClips(buf) {
  const [magic, len] = new Uint32Array(buf, 0, 2);
  if (magic !== MAGIC) throw new Error('not a clip file');
  const { clips } = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, len))), base = 8 + len;
  return Object.fromEntries(clips.map(c => [c.name, {
    ...c, duration: (c.frames - 1) / c.fps,
    root: new Float32Array(buf, base + c.off, c.frames * 3),
    hips: new Float32Array(buf, base + c.off + c.frames * 12, c.frames * 3),
    quats: new Int16Array(buf, base + c.off + c.frames * 24, c.frames * c.bones.length * 4),
  }]));
}

const _a = new THREE.Quaternion(), _b = new THREE.Quaternion();
// Pose `bones` (name -> Bone) from a clip at time t; returns the root track there (accumulated over loops).
export function sampleClip(clip, t, bones, root = { x: 0, z: 0, yaw: 0 }) {
  const n = clip.frames - 1;
  let f = t * clip.fps, laps = 0;
  if (clip.loop) { laps = Math.floor(f / n); f -= laps * n; } else f = Math.min(n, Math.max(0, f));
  const i = Math.min(n - 1, Math.floor(f)), u = f - i, R = clip.root, H = clip.hips, mix = (A, k) => A[i * 3 + k] + (A[i * 3 + 3 + k] - A[i * 3 + k]) * u;
  bones.hips.position.set(mix(H, 0), mix(H, 1), mix(H, 2));
  for (let k = 0; k < clip.bones.length; k++) {
    const o = (i * clip.bones.length + k) * 4;
    _a.fromArray(clip.quats, o).normalize(); _b.fromArray(clip.quats, o + clip.bones.length * 4).normalize();
    bones[clip.bones[k]].quaternion.copy(_a.slerp(_b, u));
  }
  root.x = mix(R, 0); root.z = mix(R, 1); root.yaw = mix(R, 2);
  if (laps) { // each lap starts where the previous one ended, turned by its net yaw
    let x = 0, z = 0; const ex = R[n * 3], ez = R[n * 3 + 1], eyaw = R[n * 3 + 2], s = Math.sign(laps);
    for (let l = 0; l < Math.abs(laps); l++) { const y = (s > 0 ? l : -l - 1) * eyaw; x += s * (Math.cos(y) * ex + Math.sin(y) * ez); z += s * (-Math.sin(y) * ex + Math.cos(y) * ez); }
    const y = laps * eyaw, rx = root.x, rz = root.z;
    root.x = x + Math.cos(y) * rx + Math.sin(y) * rz; root.z = z - Math.sin(y) * rx + Math.cos(y) * rz; root.yaw += y;
  }
  return root;
}
