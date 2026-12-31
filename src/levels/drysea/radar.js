// The dust radar: a mobile set on a six-wheel truck, dug in among the dunes. It is how they'd see Shadow 2-1 coming
// through the storm; blow it and the helicopter comes in early and their gun truck never gets the call.
import * as THREE from 'three';
import { SITES } from './layout.js';
import { v3 } from './site.js';
import { buildTent } from './tent.js';
import { MAST, buildRadarTruck } from './radarTruck.js';

export function* buildRadar(k) {
  const { x, z } = SITES.radar, y = k.h(x, z), yaw = 0.42, c = Math.cos(yaw), s = Math.sin(yaw), ph = k.ctx.physics;
  const W = (lx, ly, lz) => v3(x + lx * c + lz * s, y + ly, z - lx * s + lz * c), solid = (x0, x1, y0, y1, hw, lz = 0) => { const p = W((x0 + x1) / 2, (y0 + y1) / 2, lz); ph.addBox(p.x, p.y, p.z, (x1 - x0) / 2, (y1 - y0) / 2, hw, yaw, 'metal'); };
  const gen = [x + 5.6, z - 1.4], gx = gen[0] - x, gz = gen[1] - z;
  const { group, spin, char } = yield* buildRadarTruck(k, new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z), [gx * c - gz * s, k.h(...gen) - y, gx * s + gz * c, 1.1 - yaw]);
  k.group.add(group); spin.position.copy(W(MAST[0], MAST[1], 0)); k.group.add(spin);
  solid(1.95, 4.08, 0.5, 3.0, 1.22); solid(-1.12, 1.95, 0.45, 3.18, 1.22); solid(-0.1, 1.2, 2.33, 2.98, 0.2, -1.4); solid(-3.88, -1.12, 0.45, 1.2, 1.2); solid(MAST[0] - 0.27, MAST[0] + 0.27, 1.2, 5.2, 0.27);
  ph.addBox(gen[0], k.h(...gen) + 0.55, gen[1], 0.95, 0.55, 0.5, 1.1, 'metal', { walkable: true });
  const rec = k.radar = { pos: W(-1.4, 1.6, 0), plantPos: W(-1.0, 1.4, 1.5), spin, alive: true, speed: 1.05, group: spin };
  k.updaters.push(dt => { rec.speed += ((rec.alive ? 1.05 : 0) - rec.speed) * (1 - Math.exp(-dt * 0.8)); spin.rotation.y += dt * rec.speed; });
  rec.scorch = () => { rec.alive = false; char.value = 1; spin.rotation.z = 0.5; spin.rotation.x = 0.2; spin.position.y -= 0.9; };
  yield;
  // the position round it
  k.camoNet(x - 8, y + 3.55, z + 7, 9, 7); for (const [a, b] of [[-12, 4], [-4, 4], [-12, 10], [-4, 10]]) k.pipe([x + a, y - 0.2, z + b], [x + a, y + 2.7, z + b], 0.05, 'wood', 0.4);
  yield 'tent'; buildTent(k, x + 9, z + 8, 0.5); k.crates(x - 8, z + 7, 5); k.drums(x + 7, z - 5, 6); k.supplyCrate(x - 5.6, z + 5.2, 'ammo'); k.supplyCrate(x + 6, z + 4, 'med');
  for (const [a, b, d, e] of [[-13, -7, -10, -10], [-3, -12, 2, -12.4], [11, -8, 13, -4], [-14.5, 1, -14, 4], [2, 13, 6, 12]]) k.sandbagWall(x + a, z + b, x + d, z + e, 4);
k.wire([[x + 5.2, y + 0.5, z - 1.2], [x + 4.7, y + 0.06, z - 0.7], [x + 3.6, y + 0.03, z + 0.5], [x + 2.4, y + 0.03, z + 1.6], [x + 0.4, y + 0.05, z + 1.9]], 0.024);
  k.lamp(x - 6, y + 2.5, z + 6.6, 0xffb469, 40, 16); k.lamp(x + 4.6, y + 2.8, z - 6, 0xffb469, 40, 16); k.pipe([x + 4.6, y, z - 6], [x + 4.6, y + 3, z - 6], 0.04, 'steelC', 0.4);
}
