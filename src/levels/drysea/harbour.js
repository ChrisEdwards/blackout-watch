// Karasu harbour: the quay and its crane, the slipway, a transit shed, and the lighthouse on the bluff that Saber relights.
import * as THREE from 'three';
import { cylGeo, makeGlow, makeLightCone } from '../../world/kit.js';
import { projUV, rbox, corrugated } from '../../world/buildingKit.js';
import { SITES, QUAY, SLIP } from './layout.js';
import { v3 } from './site.js';
import { crane } from './crane.js';

const PALE = [0.62, 0.58, 0.50], YEL = [0.52, 0.38, 0.12], RED = [0.44, 0.13, 0.08];

export function* buildHarbour(k) { yield* quay(k); yield 'quay crane'; yield* crane(k); yield 'transit shed'; shed(k, 80, 143.4); yield 'lighthouse'; yield* lighthouse(k); }

function* quay(k) {
  const y = QUAY.y, z = QUAY.z, R = k.rng, ph = k.ctx.physics;
  yield;
  // battered concrete caissons with a step between pours, a heavy coping, and the tide marks of a sea that isn't there
  for (let x = QUAY.x0; x < QUAY.x1; x += 8) {
    const x1 = Math.min(QUAY.x1, x + 8); if (x1 > SLIP.x - SLIP.hw && x < SLIP.x + SLIP.hw) continue;
    const j = R.float(0, 0.12);
    k.slab(x + 0.02, x1 - 0.02, -2, y - 0.45, z - 1.0 - j, z + 0.1, 'cast', R.float(0.62, 0.78), { solid: 'concrete' }); k.slab(x, x1, y - 0.45, y + 0.06, z - 1.25, z + 0.5, 'cast', R.float(0.70, 0.84), { solid: 'concrete' });
    for (let b = 1.6; b < 8; b += 3.2) { k.slab(x + b - 0.16, x + b + 0.16, 0.4, y - 0.5, z - 1.36, z - 1.0, 'wood', 0.35, { solid: null }); if (R.chance(0.6)) for (const h of [2.2, 3.6]) if (R.chance(0.7)) k.put(new THREE.TorusGeometry(0.42, 0.17, 10, 20), 'rubberK', [x + b, h + R.float(-0.3, 0.3), z - 1.5], [0, 0, 0], 1); }
    if (R.chance(0.8)) { const bx = x + 4; k.put(cylGeo(0.2, 0.28, 0.55, 16, 1), 'steelR', [bx, y + 0.3, z - 0.6], null, 0.3); k.put(cylGeo(0.36, 0.3, 0.16, 16, 1), 'steelR', [bx, y + 0.64, z - 0.6], null, 0.3); ph.addCylinder(bx, z - 0.6, 0.3, y, y + 0.7, 'metal', { stand: true }); if (R.chance(0.45)) k.wire([[bx, y + 0.45, z - 0.9], [bx + 0.3, y + 0.05, z - 1.35], [bx + 0.7, 4, z - 1.6], [bx + 1.6, 0.8, z - 2.2], [bx + 4.2, k.h(bx + 4.2, z - 6) + 0.05, z - 6]], 0.045, 'wood'); }
  }
  yield;
  // the ends beside the slipway, and the retaining walls down both sides of it
  for (const s of [-1, 1]) {
    const e = SLIP.x + s * (SLIP.hw + 0.55), far = s < 0 ? QUAY.x0 + Math.floor((e - QUAY.x0) / 8) * 8 : QUAY.x0 + Math.ceil((e - QUAY.x0) / 8) * 8;
    k.slab(Math.min(e, far), Math.max(e, far), -2, y + 0.06, z - 1.05, z + 0.4, 'cast', 0.72, { solid: 'concrete' });
    for (let zz = z - 1; zz < SLIP.z0; zz += 4) k.slab(e - 0.5, e + 0.5, -1, y + 0.1, zz, Math.min(SLIP.z0, zz + 4), 'cast', R.float(0.62, 0.76), { solid: 'concrete' });
    const n = 5; for (let i = 0; i < n; i++) { const a = z - 1 - i * 3.6, t = (SLIP.z0 - a) / (SLIP.z0 - SLIP.z1), h = 7 - 7.2 * t; k.slab(e - 0.3, e + 0.3, -2, Math.max(0.1, h + 0.25), a - 3.6, a, 'cast', 0.66, { solid: 'concrete' }); }
  }
  yield;
  // winch rails set in the slip
  for (const s of [-1.6, 1.6]) k.bar([SLIP.x + s, 7.02, SLIP.z0], [SLIP.x + s, -0.14, SLIP.z1], 0.09, 0.12, 'steelR', 0.3);
  k.sign('KARASU HARBOUR AUTHORITY', 15, 1.25, [2, 4.9, z - 1.17], [0, Math.PI, 0], { wear: 0.6, color: '#d5cdb8' });
  for (const [x, h] of [[-30, '6'], [60, '6'], [60, '4'], [-30, '4'], [60, '2'], [-30, '2']]) k.sign(h, 0.6, 0.7, [x, -0.2 + +h * 0.9, z - 1.16], [0, Math.PI, 0], { wear: 0.4 });
  yield;
  // clutter on the apron: cover between the bluff and the slip
  for (const [x, zz, yaw, m] of [[14, 141, 0.2, 'containerRed'], [52, 138.5, -0.5, 'containerGreen'], [-34, 137, 1.4, 'containerBlue'], [-33.6, 142.6, 0.1, 'containerRed']]) k.container(x, y, zz, yaw, m);
  k.crates(44, 141, 4); k.crates(-24, 135, 3); k.drums(22, 134, 5);
  for (let i = 0; i < 5; i++) k.put(new THREE.PlaneGeometry(3.4, 2.4, 10, 8), 'net', [46 + i * 0.5, y + 0.2 + i * 0.12, 134 + i * 0.2], [-Math.PI / 2 + R.float(-0.12, 0.12), 0, R.float(0, 3)], 0.8);
}

function shed(k, x, z) { // transit shed: steel portal frames, half its sheets gone
  const y = QUAY.y, W = 11, D = 4.6, H = 4.2, R = k.rng, ph = k.ctx.physics;
  for (let i = 0; i <= 5; i++) { const px = x - W + i * W * 0.4; for (const s of [-1, 1]) { k.bar([px, y, z + s * D], [px, y + H, z + s * D], 0.2, 0.2, 'steelR', 0.4); k.bar([px, y + H, z + s * D], [px, y + H + 1.7, z], 0.18, 0.2, 'steelR', 0.4); ph.addCylinder(px, z + s * D, 0.14, y, y + H, 'metal'); } }
  for (let i = 0; i < 20; i++) for (const s of [-1, 1]) {
    const px = x - W + 0.55 + i * 1.1;
    if (R.chance(0.72)) { const g = corrugated(1.16, 5.0); k.put(g, 'sheet', [px, y + H + 0.9 + R.float(0, 0.03), z + s * 2.32], [s * 0.354, 0, 0], [R.float(0.7, 0.95), R.float(0.5, 1), 0]); }
    if ((s > 0 || i < 5 || i > 14) && R.chance(0.86)) { const g = corrugated(1.16, H); k.put(g, 'sheet', [px, y + H / 2, z + s * (D + 0.1)], [Math.PI / 2 + R.float(-0.02, 0.02), 0, 0], [R.float(0.7, 0.95), R.float(0.4, 1), 0]); }
  }
  ph.addBox(x, y + H / 2, z + D + 0.1, W, H / 2, 0.08, 0, 'metal'); ph.addBox(x - W * 0.75, y + H / 2, z - D - 0.1, W * 0.25, H / 2, 0.08, 0, 'metal'); ph.addBox(x + W * 0.75, y + H / 2, z - D - 0.1, W * 0.25, H / 2, 0.08, 0, 'metal');
  k.crates(x - 7, z + 2, 5); k.crates(x + 6, z + 1.6, 4); for (let i = 0; i < 4; i++) k.put(new THREE.PlaneGeometry(3.6, 2.4, 8, 6), 'net', [x + 2, y + 0.15 + i * 0.14, z + 1.5], [-Math.PI / 2 + R.float(-0.1, 0.1), 0, R.float(0, 3)], 0.8);
}

function* lighthouse(k) {
  const { x, z } = SITES.lighthouse, y = k.h(x, z) - 0.4, ph = k.ctx.physics, H = 21;
  const rAt = t => 3.1 - 1.15 * Math.pow(t, 0.8), pts = []; for (let i = 0; i <= 24; i++) pts.push(new THREE.Vector2(rAt(i / 24), i / 24 * H));
  yield;
  // drums of cut stone, limewashed in red and white, the paint gone where the wind comes from
  for (let b = 0; b < 6; b++) { const g = new THREE.LatheGeometry(pts.slice(b * 4, b * 4 + 5), 40); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 6, uv.getY(i) * 1.2 + b); k.put(g, 'cast', [x, y, z], null, b % 2 ? [0.92, 0.36, 0.25] : [1.35, 1.27, 1.12]); }
  k.put(cylGeo(3.9, 4.3, 1.4, 40, 3), 'cast', [x, y + 0.4, z], null, 0.75); ph.addCylinder(x, z, 3.2, y - 1, y + H + 5, 'concrete'); ph.addCylinder(x, z, 4.05, y - 1, y + 1.1, 'concrete', { stand: true });
  for (let i = 0; i < 5; i++) { const a = 2.5 + i * 0.5, h = 3 + i * 3.4, r = rAt(h / H); k.put(rbox(0.6, 1.0, 0.2, 0.04, 1), 'port', [x + Math.sin(a) * r, y + h, z + Math.cos(a) * r], [0, a, 0], 1); }
  k.put(rbox(1.2, 2.3, 0.24, 0.05, 2), 'wood', [x - 3.0, y + 2.2, z], [0, -Math.PI / 2, 0], [0.25, 0.36, 0.40]);
  yield;
  // gallery, lantern, cupola
  k.put(cylGeo(2.9, 2.0, 0.7, 40, 3), 'cast', [x, y + H + 0.2, z], null, 0.8); k.put(cylGeo(2.95, 2.95, 0.14, 40, 3), 'steelR', [x, y + H + 0.6, z], null, 0.35);
  for (let i = 0; i < 20; i++) { const a = i / 20 * 6.283; k.pipe([x + Math.cos(a) * 2.8, y + H + 0.6, z + Math.sin(a) * 2.8], [x + Math.cos(a) * 2.8, y + H + 1.65, z + Math.sin(a) * 2.8], 0.025, 'steelP', RED, 6); }
  for (const h of [1.15, 1.65]) k.put(new THREE.TorusGeometry(2.8, 0.03, 6, 48), 'steelP', [x, y + H + h, z], [Math.PI / 2, 0, 0], RED);
  k.put(cylGeo(1.5, 1.5, 0.8, 24, 3), 'steelP', [x, y + H + 1.05, z], null, RED); for (let i = 0; i < 12; i++) { const a = i / 12 * 6.283; k.pipe([x + Math.cos(a) * 1.45, y + H + 1.4, z + Math.sin(a) * 1.45], [x + Math.cos(a) * 1.45, y + H + 3.5, z + Math.sin(a) * 1.45], 0.035, 'steelP', RED, 6); }
  k.put(cylGeo(1.44, 1.44, 2.1, 24, 3, true), 'pane', [x, y + H + 2.45, z], null, 1); k.put(new THREE.SphereGeometry(1.62, 28, 10, 0, 6.283, 0, Math.PI / 2), 'steelP', [x, y + H + 3.5, z], null, RED, [1, 0.72, 1]); k.pipe([x, y + H + 4.6, z], [x, y + H + 6, z], 0.05, 'steelP', RED);
  yield;
  // the optic: a Fresnel lens on its turntable
  const opt = new THREE.Group(); opt.position.set(x, y + H + 2.4, z); k.group.add(opt); const gm = k.mats.port;
  for (let i = 0; i < 7; i++) { const r = 0.62 - Math.abs(i - 3) * 0.1, m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.05, 6, 28), gm); m.rotation.x = Math.PI / 2; m.position.y = (i - 3) * 0.2; opt.add(m); }
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.3, 14, 10), new THREE.MeshBasicMaterial({ color: new THREE.Color(26, 20, 11) })); opt.add(lamp);
  const beams = [0, Math.PI].map(a => { const c = makeLightCone(0xffe0a6, 300, 19, 0.5); c.rotation.set(0, 0, 0); c.quaternion.setFromUnitVectors(v3(0, -1, 0), v3(Math.cos(a), -0.055, Math.sin(a)).normalize()); opt.add(c); return c; });
  const glow = makeGlow(0xffdc9a, 26, 0); glow.position.copy(opt.position); k.group.add(glow); const core = makeGlow(0xfff0cc, 7, 0); core.position.copy(opt.position); k.group.add(core);
  const L = k.beam = { on: false, k: 0, a: 0, opt, spot: new THREE.SpotLight(0xffe2ae, 0, 420, 0.085, 0.6, 1.15), pos: opt.position };
  L.spot.position.copy(opt.position); k.group.add(L.spot, L.spot.target);
  const show = () => { for (const c of beams) c.visible = L.k > 0.01; glow.visible = core.visible = lamp.visible = L.k > 0.01; }; show();
  k.updaters.push((dt) => {
    L.k += ((L.on ? 1 : 0) - L.k) * (1 - Math.exp(-dt * 0.7)); if (L.k < 0.005 && !L.on) { L.spot.intensity = 0; show(); return; } show();
    L.a += dt * 0.62; opt.rotation.y = L.a; const cam = k.ctx.camera?.position ?? L.pos;
    // toward the camera twice a turn: the flash you steer by
    const to = Math.atan2(-(cam.z - z), cam.x - x), d = Math.abs(((L.a - to) % Math.PI + Math.PI * 1.5) % Math.PI - Math.PI / 2), flash = Math.exp(-Math.pow(Math.min(d, Math.PI - d) / 0.16, 2));
    glow.material.uniforms.uIntensity.value = L.k * (0.35 + 3.2 * flash); core.material.uniforms.uIntensity.value = L.k * (2 + 9 * flash); for (const c of beams) c.material.uniforms.uIntensity.value = 0.55 * L.k;
    L.spot.intensity = 1100 * L.k; const hit = v3(Math.cos(L.a), -0.085, -Math.sin(L.a)); L.spot.target.position.copy(L.pos).addScaledVector(hit, 60);
  });
  yield;
  // keeper's house, roof fallen in, and the wall that makes the insertion a hide
  const hx = 90, hz = 166, hy = k.h(hx, hz); k.wall('z', hz - 3, hx - 4, hx + 4, hy - 1, hy + 2.6, [{ a: hx - 1, w: 1.1, y: hy, h: 2 }], { key: 'cast', tint: PALE, th: 0.3, frame: false, surface: 'concrete' }); k.wall('x', hx - 4, hz - 3, hz + 3, hy - 1, hy + 2.1, [{ a: hz, w: 1, y: hy + 0.9, h: 1 }], { key: 'cast', tint: PALE, th: 0.3, frame: false, surface: 'concrete' }); k.wall('x', hx + 4, hz - 3, hz + 3, hy - 1, hy + 2.8, [], { key: 'cast', tint: PALE, th: 0.3, frame: false, surface: 'concrete' }); k.wall('z', hz + 3, hx - 4, hx + 4, hy - 1, hy + 1.4, [], { key: 'cast', tint: PALE, th: 0.3, frame: false, surface: 'concrete' });
  for (let i = 0; i < 6; i++) k.bar([hx - 3.6 + i * 1.3, hy + 2.6, hz - 3], [hx - 3.4 + i * 1.3, hy + 0.4 + (i % 3) * 0.5, hz + 1.6], 0.12, 0.16, 'wood', 0.35);
  for (let i = 0; i < 9; i++) { const wx = 56 + i * 2.2, wz = 154.6 + Math.sin(i * 1.3) * 0.5 + i * 0.16, gy = k.h(wx, wz); if (i > 1 && i < 6) continue; k.put(projUV(rbox(2.1, 0.7 + (i % 3) * 0.1, 0.42, 0.1, 2), 3), 'cast', [wx, gy + 0.12, wz], [0, 0.05 * i, 0.03], PALE); ph.addBox(wx, gy + 0.12, wz, 1.05, 0.38, 0.21, 0.05 * i, 'concrete'); }
}
