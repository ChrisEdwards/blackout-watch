// Does anything fitted inside a Dead Water boat stick out through her planking? `node scripts/check-hulls.mjs`
// Builds every trawler without a browser and measures each vertex against the hull section at its own height. Up to 0.15 m is
// allowed: the rubbing strake and the net over the side are meant to be outside. (The old deck planks were 0.38 m out.)
import * as THREE from 'three';
import { boatLines, trawler, TRAWLERS } from '../src/levels/drysea/fleet.js';
import { Site } from '../src/levels/drysea/site.js';

const mid = (a, b) => (a + b) / 2; let fail = 0, n = 0;
TRAWLERS.forEach((t, i) => {
  const { h, half, sheer, rake } = boatLines(t[5]), k = Object.create(Site.prototype); let max = 0, who = '';
  const put = (g, key, pos, rot, tint, sc) => {
    const p = g.clone().applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(...(rot || [0, 0, 0]))), new THREE.Vector3(...(sc || [1, 1, 1])))).attributes.position;
    for (let v = 0; v < p.count; v++) {
      const x = p.getX(v), y = p.getY(v); if (y > sheer(x) - 0.03 || y < 0.35 || x < -h) continue;
      let u = Math.min(h, x); for (let q = 0; q < 12; q++) u = Math.min(h, u + x - rake(u, y / sheer(u))); if (u > h - 0.05) continue; // undo the raked stem
      const out = Math.abs(p.getZ(v)) - half(u, y / sheer(u)); n++; if (out > max) { max = out; who = new Error().stack.match(/fleet\.js:\d+/)?.[0] + ' ' + key; }
    }
  };
  Object.assign(k, { put, k: {}, rng: { float: mid }, vrng: { float: mid, chance: () => false }, ctx: { physics: { addBox() {} }, cover: [] }, h: () => 0 });
  trawler(k, t, 0, null, i); if (max > 0.15) fail++;
  console.log(`${max > 0.15 ? 'FAIL' : 'ok  '} boat ${i} (${t[5]} m): furthest out ${max.toFixed(3)} m, ${who}`);
});
console.log(`${n} vertices tested`); process.exit(fail ? 1 : 0);
