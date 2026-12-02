// Minimal GLB animation reader: nodes and sampled clips only (no meshes, materials or textures).
import fs from 'node:fs';
import * as THREE from 'three';

const TYPES = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const NORM = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };
const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

export function readGLB(file) {
  const buf = fs.readFileSync(file);
  if (buf.toString('latin1', 0, 4) !== 'glTF') throw new Error(`${file}: not a GLB file`);
  let json = null, bin = null;
  for (let o = 12; o + 8 <= buf.length;) {
    const len = buf.readUInt32LE(o), type = buf.readUInt32LE(o + 4), body = buf.subarray(o + 8, o + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(body.toString('utf8')); else if (type === 0x004e4942) bin = body;
    o += 8 + len;
  }
  const accessor = i => {
    const a = json.accessors[i], T = TYPES[a.componentType], n = SIZE[a.type], out = new Float32Array(a.count * n);
    if (a.sparse) throw new Error('sparse accessors are not supported');
    if (a.bufferView === undefined) return out;
    const v = json.bufferViews[a.bufferView], stride = v.byteStride || T.BYTES_PER_ELEMENT * n;
    const base = (v.byteOffset || 0) + (a.byteOffset || 0), dv = new DataView(bin.buffer, bin.byteOffset, bin.length);
    const get = 'get' + T.name.replace('Array', ''), k = a.normalized ? NORM[a.componentType] : 1;
    for (let e = 0; e < a.count; e++) for (let c = 0; c < n; c++) out[e * n + c] = dv[get](base + e * stride + c * T.BYTES_PER_ELEMENT, true) / k;
    return out;
  };
  const nodes = json.nodes.map(n => {
    const o = { name: n.name || '', parent: -1, p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3(1, 1, 1) };
    if (n.matrix) new THREE.Matrix4().fromArray(n.matrix).decompose(o.p, o.q, o.s);
    if (n.translation) o.p.fromArray(n.translation);
    if (n.rotation) o.q.fromArray(n.rotation);
    if (n.scale) o.s.fromArray(n.scale);
    return o;
  });
  json.nodes.forEach((n, i) => (n.children || []).forEach(c => { nodes[c].parent = i; }));
  const order = []; // parents first
  const visit = i => { order.push(i); (json.nodes[i].children || []).forEach(visit); };
  nodes.forEach((n, i) => { if (n.parent < 0) visit(i); });

  const clips = (json.animations || []).map((a, i) => {
    let duration = 0;
    const tracks = a.channels.filter(c => c.target.node !== undefined && c.target.path !== 'weights').map(c => {
      const s = a.samplers[c.sampler], t = accessor(s.input), v = accessor(s.output);
      duration = Math.max(duration, t[t.length - 1]);
      return { node: c.target.node, path: c.target.path, t, v, mode: s.interpolation || 'LINEAR' };
    });
    return { name: a.name || `clip${i}`, duration, tracks };
  });
  return { nodes, order, clips };
}

// local TRS of every node at time t (clip null = rest pose), then world matrices
export function poseAt(glb, clip, t) {
  const L = glb.nodes.map(n => ({ p: n.p.clone(), q: n.q.clone(), s: n.s.clone() }));
  for (const tr of clip ? clip.tracks : []) sampleTrack(tr, t, L[tr.node][{ translation: 'p', rotation: 'q', scale: 's' }[tr.path]]);
  const W = [];
  for (const i of glb.order) {
    const m = new THREE.Matrix4().compose(L[i].p, L[i].q, L[i].s), par = glb.nodes[i].parent;
    W[i] = par < 0 ? m : m.premultiply(W[par]);
  }
  return W;
}

function sampleTrack({ t: T, v, mode, path }, t, out) {
  const n = path === 'rotation' ? 4 : 3, cubic = mode === 'CUBICSPLINE', at = k => (cubic ? k * 3 + 1 : k) * n;
  let i = 0; while (i < T.length - 2 && T[i + 1] <= t) i++;
  const j = Math.min(i + 1, T.length - 1), h = T[j] - T[i], u = h > 0 ? Math.min(1, Math.max(0, (t - T[i]) / h)) : 0;
  out.fromArray(v, at(i));
  if (mode === 'STEP') { if (u >= 1) out.fromArray(v, at(j)); return; }
  if (cubic) {
    const u2 = u * u, u3 = u2 * u, a = [];
    for (let c = 0; c < n; c++) a.push((2 * u3 - 3 * u2 + 1) * v[at(i) + c] + h * (u3 - 2 * u2 + u) * v[at(i) + n + c] + (-2 * u3 + 3 * u2) * v[at(j) + c] + h * (u3 - u2) * v[at(j) - n + c]);
    out.fromArray(a); if (n === 4) out.normalize();
  } else if (n === 4) out.normalize().slerp(new THREE.Quaternion().fromArray(v, at(j)).normalize(), u);
  else out.lerp(new THREE.Vector3().fromArray(v, at(j)), u);
}
