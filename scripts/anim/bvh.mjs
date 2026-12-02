// BVH reader with the same output as glb.mjs. The zero-rotation pose is the rest pose; positions are in the file's units.
import fs from 'node:fs';
import * as THREE from 'three';

const AXIS = { X: new THREE.Vector3(1, 0, 0), Y: new THREE.Vector3(0, 1, 0), Z: new THREE.Vector3(0, 0, 1) };

export function readBVH(file, name) {
  const tok = fs.readFileSync(file, 'utf8').split(/\s+/).filter(Boolean), nodes = [], stack = [], chans = [];
  let i = 0, cur = -1, end = false;
  for (; tok[i] !== 'MOTION'; i++) {
    const t = tok[i];
    if (t === 'ROOT' || t === 'JOINT') {
      nodes.push({ name: tok[++i], parent: cur, p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3(1, 1, 1) });
      stack.push(cur); cur = nodes.length - 1;
    } else if (t === 'End') { end = true; i++; stack.push(cur); }
    else if (t === 'OFFSET') { const v = [tok[++i], tok[++i], tok[++i]].map(Number); if (!end) nodes[cur].p.fromArray(v); }
    else if (t === 'CHANNELS') { const n = +tok[++i]; for (let k = 0; k < n; k++) chans.push([cur, tok[++i]]); }
    else if (t === '}') { cur = stack.pop(); end = false; }
  }
  const frames = +tok[i + 2], ft = +tok[i + 5], data = i + 6;
  const times = Float32Array.from({ length: frames }, (_, f) => f * ft);
  const tracks = [];
  const q = new THREE.Quaternion();
  nodes.forEach((n, j) => {
    const mine = chans.map((c, k) => [c, k]).filter(([c]) => c[0] === j);
    const rot = mine.filter(([c]) => c[1].endsWith('rotation')), pos = mine.filter(([c]) => c[1].endsWith('position'));
    const at = (f, k) => +tok[data + f * chans.length + k];
    if (rot.length) {
      const v = new Float32Array(frames * 4), acc = new THREE.Quaternion(), prev = new THREE.Quaternion();
      for (let f = 0; f < frames; f++) {
        acc.identity();
        for (const [c, k] of rot) acc.multiply(q.setFromAxisAngle(AXIS[c[1][0]], at(f, k) * Math.PI / 180));
        if (f && acc.dot(prev) < 0) acc.set(-acc.x, -acc.y, -acc.z, -acc.w);
        prev.copy(acc); acc.toArray(v, f * 4);
      }
      tracks.push({ node: j, path: 'rotation', t: times, v, mode: 'LINEAR' });
    }
    if (pos.length === 3) {
      const v = new Float32Array(frames * 3);
      for (let f = 0; f < frames; f++) for (const [c, k] of pos) v[f * 3 + 'XYZ'.indexOf(c[1][0])] = at(f, k);
      tracks.push({ node: j, path: 'translation', t: times, v, mode: 'LINEAR' });
    }
  });
  return { nodes, order: nodes.map((_, j) => j), clips: [{ name, duration: (frames - 1) * ft, tracks }] };
}
