// Can Wraith get into the freighter's plating, or close enough to see through it? Walks at every part of both halves' drawn hull that
// a body can reach, from both sides, and at everything above decks from outside: npm run -s playtest -- drysea --run scripts/checks/hull-walls.js
const T = p.THREE, phys = ctx.physics, R = g.player.radius, ray = new T.Raycaster(), hulls = [], out = [], bad = [];
g.scene.updateMatrixWorld(true); g.scene.traverse(o => { if (o.isMesh && o.material === ctx.mats.hull) { o.geometry.computeBoundingSphere(); hulls.push(o); } });
p.clearEnemies();
// torn-away plate is drawn as nothing: read the same map the shader does
const holes = hulls[0].customDepthMaterial, H = ctx.structures.hullHoles, img = H.image;
const gone = h => { const x = h.uv.x * 3, y = h.uv.y * 3, i = Math.max(0, Math.min(img.width - 1, Math.floor((x + 64) / 68.6 * img.width))), j = Math.max(0, Math.min(img.height - 1, Math.floor((y + 1) / 11.4 * img.height))); const c = h.object.geometry.attributes.color, port = c.getZ(h.face.a) > 0.5; return img.data[(j * img.width + i) * 4 + (port ? 0 : 1)] < 140; };
const cross = (a, b) => { const d = b.clone().sub(a), L = d.length(); if (L < 1e-3) return null; ray.set(a, d.divideScalar(L)); ray.near = 0; ray.far = L; return ray.intersectObjects(hulls, false).find(h => !gone(h)) ?? null; };
const v = [new V(), new V(), new V()], c = new V(), n = new V(), res = new Map(); let probes = 0;
for (const o of hulls) {
  const P = o.geometry.attributes.position, I = o.geometry.index; o.geometry.computeBoundingBox();
  const bow = !new T.Matrix4().makeTranslation(0, 0, -70).equals(o.matrixWorld);
  for (let i = 0; i < I.count; i += 3) {
    if (i % 12) continue; // every other cell of the grid
    for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(P, I.getX(i + k)).applyMatrix4(o.matrixWorld);
    c.copy(v[0]).add(v[1]).add(v[2]).divideScalar(3); n.crossVectors(v[1].clone().sub(v[0]), v[2].clone().sub(v[0])).setY(0); if (n.length() < 1e-6) continue; n.normalize();
    for (const side of [1, -1]) {
      const s = c.clone().addScaledVector(n, side * 1.6);
      // stand there: on the ground, or on whatever deck is under a point on the plating
      s.y = phys.groundAt(s.x, s.z, c.y + 0.2, 0.3, R).y; const up = c.y - s.y; if (up < 0.15 || up > 1.75) continue;
      const free = s.clone(); if (phys.resolve(free, R, 1.75, 0.55, true) || cross(new V(s.x, c.y, s.z), new V(c.x + n.x * side * 0.1, c.y, c.z + n.z * side * 0.1))) continue; // not somewhere you can stand and see the plate from
      const at = c.clone().applyMatrix4(o.matrixWorld.clone().invert()), inside = side * (n.x * c.x + n.z * c.z - (n.x * o.matrixWorld.elements[12] + n.z * o.matrixWorld.elements[14])) < 0;
      if (inside && (bow ? at.x > -19.5 : at.x < -50)) continue; // sealed spaces nobody can be in
      probes++;
      const q = s.clone(); for (let k = 0; k < 40; k++) { q.x -= n.x * side * 0.07; q.z -= n.z * side * 0.07; phys.resolve(q, R, 1.75, 0.55, true); q.y = phys.groundAt(q.x, q.z, q.y, 0.6, R).y; }
      // the eye, and what is right in front of it (the near plane), at every stance's height
      let deep = 0; for (const h of [0.34, 1.08, 1.64]) { const a = new V(s.x, s.y + h, s.z), b = new V(q.x - n.x * side * 0.1, q.y + h, q.z - n.z * side * 0.1), x = cross(a, b); if (x) deep = Math.max(deep, x.point.distanceTo(b)); }
      const local = at, key = `${bow ? 'bow half' : 'stern half'} ${local.z > 0 ? 'south' : 'north'} ${inside ? 'inside' : 'outside'}`;
      const r = res.get(key) ?? { n: 0, in: 0, worst: 0, at: null, xs: [] }; r.n++; if (deep > 0) { r.in++; r.xs.push(local.x); } if (deep > r.worst) { r.worst = deep; r.at = q.clone(); } res.set(key, r);
    }
  }
}
for (const [k, r] of res) { out.push(`${k.padEnd(26)} ${r.in} of ${r.n} get into the plate${r.in ? `, up to ${r.worst.toFixed(2)} m, at ${r.at.toArray().map(x => x.toFixed(1))}; stations ${Math.min(...r.xs).toFixed(0)}..${Math.max(...r.xs).toFixed(0)}` : ''}`); if (r.in) bad.push(k); }
return `${probes} approaches\n${out.sort().join('\n')}\n${bad.length ? 'WRONG: ' + bad.join(', ') : 'nobody gets in'}`;
