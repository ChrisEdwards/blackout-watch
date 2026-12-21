// The dust radar: a mobile set on a six-wheel truck, dug in among the dunes. It is how they'd see Shadow 2-1 coming
// through the storm; blow it and the helicopter comes in early and their gun truck never gets the call.
import * as THREE from 'three';
import { cylGeo } from '../../world/kit.js';
import { projUV, rbox } from '../../world/buildingKit.js';
import { SITES } from './layout.js';
import { v3 } from './site.js';

const TAN = [0.46, 0.38, 0.25], DARK = [0.13, 0.13, 0.12];
export function buildRadar(k) {
  const { x, z } = SITES.radar, y = k.h(x, z), yaw = 0.42, c = Math.cos(yaw), s = Math.sin(yaw), ph = k.ctx.physics;
  k.xf = new THREE.Matrix4().makeRotationY(yaw); k.xf.setPosition(x, y, z); const N = { solid: null };
  // chassis, cab, shelter
  k.slab(-3.9, 3.9, 0.72, 0.98, -0.5, 0.5, 'steelP', DARK, N);
  for (const wx of [-3.0, -1.7, 2.7]) for (const sd of [-1, 1]) { k.put(new THREE.TorusGeometry(0.42, 0.17, 12, 26), 'rubberK', [wx, 0.56, sd * 1.05], null, 1); k.put(cylGeo(0.3, 0.3, 0.26, 18, 1), 'steelC', [wx, 0.56, sd * 1.05], [Math.PI / 2, 0, 0], TAN); }
  k.put(projUV(rbox(1.7, 1.15, 2.3, 0.1, 3), 3), 'steelC', [3.0, 1.55, 0], null, TAN); k.put(projUV(rbox(1.35, 0.95, 2.1, 0.12, 3), 3), 'steelC', [2.75, 2.45, 0], null, TAN); k.put(new THREE.PlaneGeometry(1.8, 0.62), 'port', [3.44, 2.5, 0], [0, Math.PI / 2, 0], 1); for (const sd of [-1, 1]) { k.put(new THREE.PlaneGeometry(0.8, 0.55), 'port', [2.8, 2.5, sd * 1.06], [0, sd > 0 ? 0 : Math.PI, 0], 1); k.put(cylGeo(0.13, 0.13, 0.08, 14, 1), 'port', [3.86, 1.35, sd * 0.85], [0, 0, Math.PI / 2], 1); } k.slab(3.85, 4.0, 0.7, 1.05, -1.15, 1.15, 'steelP', DARK, N);
  k.slab(-3.9, 1.7, 0.98, 1.1, -1.18, 1.18, 'steelP', TAN, N); k.put(projUV(rbox(2.5, 1.9, 2.3, 0.05, 2), 3), 'steelC', [0.35, 2.05, 0], null, TAN); k.put(rbox(0.8, 1.5, 0.05, 0.02, 1), 'steelC', [0.5, 1.95, 1.17], null, [0.38, 0.31, 0.2]); k.put(rbox(0.7, 0.5, 0.35, 0.04, 2), 'steelC', [-0.3, 2.4, -1.3], null, [0.3, 0.3, 0.27]);
  for (const [px, pz] of [[-3.6, 1.7], [-3.6, -1.7], [1.5, 1.7], [1.5, -1.7]]) { k.bar([px, 0.95, Math.sign(pz) * 0.5], [px, 0.95, pz], 0.14, 0.14, 'steelP', DARK); k.pipe([px, 0, pz], [px, 1.1, pz], 0.06, 'steelC', 0.5); k.put(cylGeo(0.24, 0.28, 0.08, 14, 1), 'steelR', [px, 0.04, pz], null, 0.3); }
  k.pipe([-2.5, 1.1, 0], [-2.5, 5.2, 0], 0.2, 'steelC', TAN, 16); k.pipe([-2.5, 1.1, 0], [-2.5, 3.0, 0], 0.3, 'steelC', TAN, 16); for (const sd of [-1, 1]) k.bar([-3.5, 1.1, sd * 0.9], [-2.5, 2.9, 0], 0.08, 0.08, 'steelC', TAN);
  k.xf = null;
  const W = (lx, ly, lz) => v3(x + lx * c + lz * s, y + ly, z - lx * s + lz * c);
  ph.addBox(W(0.4, 0, 0).x, y + 1.5, W(0.4, 0, 0).z, 1.35, 1.5, 1.2, yaw, 'metal'); ph.addBox(W(3, 0, 0).x, y + 1.45, W(3, 0, 0).z, 0.95, 1.45, 1.2, yaw, 'metal'); ph.addBox(W(-2.4, 0, 0).x, y + 0.75, W(-2.4, 0, 0).z, 1.5, 0.4, 1.2, yaw, 'metal');
  // the antenna: a phased panel, turning
  const spin = new THREE.Group(); spin.position.copy(W(-2.5, 5.3, 0)); k.group.add(spin);
  const M = k.mats, add = (g, m, p, r) => { const o = new THREE.Mesh(g, m); o.position.set(...p); if (r) o.rotation.set(...r); o.castShadow = o.receiveShadow = true; spin.add(o); return o; };
  add(rbox(3.6, 1.7, 0.26, 0.05, 2), M.olive, [0, 0.8, 0.25], [-0.16, 0, 0]); add(rbox(3.3, 1.4, 0.05, 0.02, 1), M.darkMetal, [0, 0.83, 0.42], [-0.16, 0, 0]); for (let i = 0; i < 7; i++) add(rbox(3.3, 0.03, 0.06, 0.01, 1), M.steel, [0, 0.24 + i * 0.2, 0.47 - (i - 3) * 0.032], [-0.16, 0, 0]); add(cylGeo(0.24, 0.24, 0.5, 16, 1), M.darkMetal, [0, 0.0, 0]); add(rbox(0.9, 0.5, 0.5, 0.06, 2), M.olive, [0, 0.55, -0.15]);
  const rec = k.radar = { pos: W(-1.4, 1.6, 0), plantPos: W(-1.0, 1.4, 1.5), spin, alive: true, speed: 1.05, group: spin };
  k.updaters.push(dt => { rec.speed += ((rec.alive ? 1.05 : 0) - rec.speed) * (1 - Math.exp(-dt * 0.8)); spin.rotation.y += dt * rec.speed; });
  rec.scorch = () => { rec.alive = false; spin.rotation.z = 0.5; spin.rotation.x = 0.2; spin.position.y -= 0.9; spin.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); o.material.color.setRGB(0.05, 0.045, 0.04); } }); };
  // the position round it
  k.camoNet(x - 8, y + 3.2, z + 7, 9, 7); for (const [a, b] of [[-12, 4], [-4, 4], [-12, 10], [-4, 10]]) k.pipe([x + a, y - 0.2, z + b], [x + a, y + 2.7, z + b], 0.05, 'wood', 0.4);
  k.tent(x + 9, z + 8, 0.5); k.crates(x - 8, z + 7, 5); k.drums(x + 7, z - 5, 6); k.supplyCrate(x - 5.6, z + 5.2, 'ammo'); k.supplyCrate(x + 6, z + 4, 'med');
  for (const [a, b, d, e] of [[-13, -7, -10, -10], [-3, -12, 2, -12.4], [11, -8, 13, -4], [-14.5, 1, -14, 4], [2, 13, 6, 12]]) k.sandbagWall(x + a, z + b, x + d, z + e, 4);
  k.crate(x + 5.6, y, z - 1.4, 1.9, 1.2, 1.0, 1.1, 'steelC', TAN); k.wire([[x + 5.2, y + 0.5, z - 1.2], [x + 3.6, y + 0.04, z - 0.4], [x + 1.4, y + 0.04, z + 1.9], [x + 0.6, y + 1.6, z + 1.0]], 0.03);
  k.lamp(x - 6, y + 3.0, z + 6.6, 0xffb469, 40, 16); k.lamp(x + 4.6, y + 2.8, z - 6, 0xffb469, 40, 16); k.pipe([x + 4.6, y, z - 6], [x + 4.6, y + 3, z - 6], 0.04, 'steelC', 0.4);
}
