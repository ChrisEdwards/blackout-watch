// The comms tower and the outpost watchtower, built out properly.
// Tower: a slip-formed concrete shaft (lift lines, weathering) on a footing, with a steel door, a caged ladder up the
// east face, a cable ladder down the west, a railed platform carrying three sectors of panel antennas with their radio
// heads and jumpers, and the equipment shelter joined to the shaft by an ice bridge.
// Watchtower: four battered timber legs with two tiers of X-bracing, joists and a plank deck, a ladder, and a
// single-pitch corrugated roof on rafters.
import * as THREE from 'three';
import { KitBatch, kitMaterial, member, corrugated, rbox, projUV, cable } from './buildingKit.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

function mats(tex) {
  return {
    conc: kitMaterial(tex.get('castConcrete', 1024), 'kitConc', { params: { color: 0x9c9a94 } }, { splash: 0.3, moss: 0.8, streak: 0.7 }),
    timber: kitMaterial(tex.get('roughTimber', 256), 'kitTimber', { params: { color: 0xa39684 } }, { splash: 0.35, moss: 0.6, streak: 0.5 }),
    board: kitMaterial(tex.get('roughTimber', 256), 'kitBoard', { params: { color: 0xa89a86 } }, { splash: 0.25, moss: 0.4, streak: 0.6 }),
    galv: kitMaterial(tex.get('galvanized', 512), 'kitGalv', { metalMap: true, sheet: true, params: { side: THREE.DoubleSide } }, { splash: 0.0, moss: 0.0, streak: 0.6 }),
    steel: kitMaterial(null, 'kitSteel', { params: { color: 0x3c3f41, roughness: 0.5, metalness: 0.85 } }),
    zinc: kitMaterial(null, 'kitZinc', { params: { color: 0x8c9196, roughness: 0.42, metalness: 0.9 } }),
    white: kitMaterial(null, 'kitWhite', { params: { color: 0xc9c6bc, roughness: 0.55 } }),
    black: kitMaterial(null, 'kitBlack', { params: { color: 0x151515, roughness: 0.7 } }),
    green: kitMaterial(null, 'kitGreen', { params: { color: 0x4a5642, roughness: 0.6, metalness: 0.3 } }, { splash: 0.3, moss: 0.2, streak: 0.8 }),
  };
}

export function buildCommsTower(S, T) {
  const ctx = S.ctx, tex = ctx.tex, phys = ctx.physics, rng = S.rng;
  const kb = new KitBatch(), M = mats(tex), group = new THREE.Group(); group.name = 'CommsTower';
  const y = S.h(T.x, T.z), H = 30, R0 = 2.4, R1 = 1.5;
  const rAt = yy => R0 + (R1 - R0) * (yy / H);
  // footing and shaft (UVs in metres around and up, so the formwork lifts read at true scale)
  kb.at(projUV(rbox(7, 0.7, 7, 0.05), 2.44), 'conc', [T.x, y + 0.1, T.z]);
  const shaft = new THREE.CylinderGeometry(R1, R0, H, 56, 12, true);
  { const uv = shaft.attributes.uv, p = shaft.attributes.position; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.PI * 2 * R0 / 2.44, (p.getY(i) + H / 2) / 2.44); }
  kb.at(shaft, 'conc', [T.x, y + H / 2 + 0.4, T.z]);
  // steel door at the base, facing the shelter
  const da = -1.2; // door faces south-east, clear of the ladder (east) and the ice bridge
  const dn = V(Math.cos(da), 0, -Math.sin(da));
  const dp = V(T.x, y + 0.45 + 1.05, T.z).addScaledVector(dn, rAt(1) + 0.02);
  kb.at(rbox(1.0, 2.1, 0.06, 0.01), 'green', dp.toArray(), [0, da - Math.PI / 2, 0]);
  kb.at(rbox(1.16, 2.24, 0.04, 0.01), 'steel', dp.clone().addScaledVector(dn, -0.03).toArray(), [0, da - Math.PI / 2, 0]);
  // caged ladder up the east face, following the taper
  const lx = (yy, o = 0.32) => T.x + rAt(yy) + o;
  for (const s of [-1, 1]) kb.add(member([lx(0.5), y + 0.5, T.z + s * 0.22], [lx(H), y + H + 0.4, T.z + s * 0.22], 0.05, 0.012), 'zinc');
  for (let yy = 0.8; yy < H; yy += 0.3) kb.at(new THREE.CylinderGeometry(0.012, 0.012, 0.44, 6), 'zinc', [lx(yy), y + yy, T.z], [Math.PI / 2, 0, 0]);
  for (let yy = 2.6; yy < H; yy += 1.0) {
    const hoop = new THREE.TorusGeometry(0.36, 0.01, 4, 16, Math.PI);
    kb.at(hoop, 'zinc', [lx(yy) + 0.02, y + yy, T.z], [Math.PI / 2, 0, -Math.PI / 2]);
  }
  for (let k = 0; k < 5; k++) {
    const a = (k / 4 - 0.5) * Math.PI;
    kb.add(member([lx(2.6) + 0.02 + Math.cos(a) * 0.36, y + 2.6, T.z + Math.sin(a) * 0.36], [lx(H - 0.2) + 0.02 + Math.cos(a) * 0.36, y + H - 0.2, T.z + Math.sin(a) * 0.36], 0.04, 0.008), 'zinc');
  }
  // cable ladder down the west face with the feeder bundle
  for (const s of [-1, 1]) kb.add(member([T.x - rAt(0.6) - 0.18, y + 0.6, T.z + s * 0.2], [T.x - rAt(H) - 0.18, y + H + 0.3, T.z + s * 0.2], 0.05, 0.02), 'zinc');
  for (let yy = 1; yy < H; yy += 0.9) kb.at(new THREE.BoxGeometry(0.03, 0.02, 0.4), 'zinc', [T.x - rAt(yy) - 0.18, y + yy, T.z]);
  for (let k = 0; k < 5; k++) kb.add(cable([[T.x - rAt(0.4) - 0.22, y + 0.4, T.z - 0.12 + k * 0.06], [T.x - rAt(H / 2) - 0.22, y + H / 2, T.z - 0.12 + k * 0.06], [T.x - rAt(H) - 0.22, y + H + 0.3, T.z - 0.12 + k * 0.06]], 0.014, 24), 'black');
  // platform: deck, toe board, railing posts and two rails
  const PY = y + H + 0.4;
  kb.at(new THREE.CylinderGeometry(3.2, 3.0, 0.4, 48), 'conc', [T.x, PY, T.z]);
  kb.at(new THREE.CylinderGeometry(3.12, 3.12, 0.12, 48, 1, true), 'steel', [T.x, PY + 0.26, T.z]);
  for (let k = 0; k < 18; k++) { const a = k / 18 * Math.PI * 2; kb.add(member([T.x + Math.cos(a) * 3.1, PY + 0.2, T.z + Math.sin(a) * 3.1], [T.x + Math.cos(a) * 3.1, PY + 1.25, T.z + Math.sin(a) * 3.1], 0.05, 0.05), 'zinc'); }
  for (const hy of [0.7, 1.22]) kb.at(new THREE.TorusGeometry(3.1, 0.025, 6, 64), 'zinc', [T.x, PY + hy, T.z], [Math.PI / 2, 0, 0]);
  // three sectors of panel antennas with remote radio heads and jumpers
  for (let k = 0; k < 3; k++) {
    const a = k / 3 * Math.PI * 2 + 0.5, ca = Math.cos(a), sa = Math.sin(a);
    for (const o of [-0.55, 0.55]) {
      const px = T.x + ca * 3.3 - sa * o, pz = T.z + sa * 3.3 + ca * o;
      kb.add(member([px, PY - 0.3, pz], [px, PY + 2.4, pz], 0.06, 0.06), 'zinc');
      kb.at(rbox(0.32, 1.4, 0.12, 0.03), 'white', [px + ca * 0.12, PY + 1.5, pz + sa * 0.12], [0, -a + Math.PI / 2, 0.0]);
      kb.at(rbox(0.3, 0.42, 0.16, 0.02), 'steel', [px + ca * 0.1, PY + 0.45, pz + sa * 0.1], [0, -a + Math.PI / 2, 0]);
      kb.add(cable([[px + ca * 0.1, PY + 0.65, pz + sa * 0.1], [px + ca * 0.25, PY + 0.75, pz + sa * 0.25], [px + ca * 0.14, PY + 0.85, pz + sa * 0.14]], 0.008, 8), 'black');
    }
  }
  phys.addBox(T.x, PY, T.z, 2.6, 0.2, 2.6, 0, 'concrete', { walkable: true });
  // equipment shelter: prefab concrete box, steel door, wall-pack HVAC, ice bridge to the shaft
  const hx = T.x + 4.5, hz = T.z + 3, hy = S.h(hx, hz), yaw = 0.2;
  const hq = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0));
  const at = (lx2, ly, lz) => V(lx2, ly, lz).applyQuaternion(hq).add(V(hx, hy, hz)).toArray();
  kb.at(projUV(rbox(4.2, 3.0, 3.7, 0.04), 2.44), 'conc', at(0, 1.4, 0), [0, yaw, 0]);
  kb.at(projUV(rbox(4.5, 0.18, 4.0, 0.03), 2.44), 'conc', at(0, 2.95, 0), [0, yaw, 0]);
  kb.at(rbox(0.95, 2.05, 0.06), 'green', at(0.8, 1.05, 1.86), [0, yaw, 0]);
  kb.at(rbox(1.1, 0.9, 0.35), 'white', at(-1.2, 1.6, 1.98), [0, yaw, 0]);
  for (let k = 0; k < 6; k++) kb.at(new THREE.BoxGeometry(0.9, 0.02, 0.03), 'steel', at(-1.2, 1.28 + k * 0.12, 2.17), [0, yaw, 0]);
  const bA = at(-2.1, 2.3, -0.4), bB = [T.x + rAt(2.3) * Math.cos(0.6), y + 2.7, T.z + rAt(2.3) * Math.sin(0.6)];
  for (const s of [-0.25, 0.25]) kb.add(member([bA[0], bA[1], bA[2] + s], [bB[0], bB[1], bB[2] + s], 0.05, 0.05), 'zinc');
  for (let t = 0; t <= 1.001; t += 0.2) { const px = bA[0] + (bB[0] - bA[0]) * t, pz = bA[2] + (bB[2] - bA[2]) * t; kb.add(member([px, S.h(px, pz), pz], [px, bA[1] + (bB[1] - bA[1]) * t, pz], 0.07, 0.07), 'zinc'); }
  for (let k = 0; k < 4; k++) kb.add(cable([[bA[0], bA[1] + 0.05, bA[2] - 0.15 + k * 0.1], [bB[0], bB[1] + 0.05, bB[2] - 0.15 + k * 0.1]], 0.016, 8), 'black');
  phys.addBox(hx, hy + 1.4, hz, 2.1, 1.5, 1.85, yaw, 'concrete');
  ctx.noGrass?.push([hx, hz, 2.4, 2.2], [T.x, T.z, 3.6, 3.6]);
  kb.build(M, group);
  S.group.add(group);
  return { platformY: PY };
}

export function buildWatchtower(S, wx, wz) {
  const ctx = S.ctx, tex = ctx.tex, rng = S.rng;
  const kb = new KitBatch(), M = mats(tex), group = new THREE.Group(); group.name = 'Watchtower';
  const wy = S.h(wx, wz), DECK = wy + 4.5;
  // battered legs from the ground to the roof
  const leg = (sx, sz, y0, y1, b0, b1) => kb.add(member([wx + sx * b0, y0, wz + sz * b0], [wx + sx * b1, y1, wz + sz * b1], 0.2, 0.2), 'timber', null, rng.float(0.8, 1.05));
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { leg(sx, sz, wy - 0.3, DECK, 1.75, 1.45); leg(sx, sz, DECK, wy + 7.0, 1.45, 1.42); kb.at(projUV(rbox(0.5, 0.35, 0.5, 0.04), 2.44), 'timber', [wx + sx * 1.75, wy, wz + sz * 1.75], null, 0.6); }
  // two tiers of X-bracing on every face
  const bAt = (s, yy) => 1.75 + (1.45 - 1.75) * ((yy - wy) / 4.5);
  for (const [y0, y1] of [[wy + 0.3, wy + 2.3], [wy + 2.3, wy + 4.3]]) {
    for (const side of [-1, 1]) {
      const a0 = bAt(0, y0), a1 = bAt(0, y1);
      kb.add(member([wx - a0, y0, wz + side * a0], [wx + a1, y1, wz + side * a1], 0.05, 0.14), 'timber', null, 0.9);
      kb.add(member([wx + a0, y0, wz + side * a0], [wx - a1, y1, wz + side * a1], 0.05, 0.14), 'timber', null, 0.9);
      kb.add(member([wx + side * a0, y0, wz - a0], [wx + side * a1, y1, wz + a1], 0.05, 0.14), 'timber', null, 0.9);
      kb.add(member([wx + side * a0, y0, wz + a0], [wx + side * a1, y1, wz - a1], 0.05, 0.14), 'timber', null, 0.9);
    }
    for (const side of [-1, 1]) { const a = bAt(0, y1); kb.add(member([wx - a, y1, wz + side * a], [wx + a, y1, wz + side * a], 0.05, 0.14), 'timber'); kb.add(member([wx + side * a, y1, wz - a], [wx + side * a, y1, wz + a], 0.05, 0.14), 'timber'); }
  }
  // joists and the plank deck (each plank its own length and tone)
  for (let k = -1.5; k <= 1.51; k += 0.5) kb.add(member([wx - 1.7, DECK - 0.1, wz + k], [wx + 1.7, DECK - 0.1, wz + k], 0.05, 0.19), 'timber', null, 0.85);
  for (let i = 0; i < 24; i++) {
    const x = wx - 1.65 + i * 0.143, cut = wz - 1.7 + 0.5 + Math.floor(rng.float(0, 5)) * 0.5;
    for (const [a, b] of [[wz - 1.7, cut], [cut, wz + 1.7]]) if (b - a > 0.1) kb.at(projUV(rbox(0.138, 0.035, b - a - 0.004, 0.004, 1), 0.4, 2), 'board', [x, DECK + 0.02, (a + b) / 2], null, rng.float(0.55, 0.85));
  }
  // ladder up the west side
  for (const s of [-1, 1]) kb.add(member([wx - 2.6, wy, wz + s * 0.24], [wx - 1.72, DECK + 1.0, wz + s * 0.24], 0.05, 0.1), 'timber', null, 0.9);
  for (let t = 0.06; t < 1; t += 0.06) { const x = wx - 2.6 + 0.88 * t, yy = wy + (DECK + 1.0 - wy) * t; kb.at(new THREE.BoxGeometry(0.06, 0.035, 0.5), 'timber', [x, yy, wz], null, 0.8); }
  // roof: rafters on a single pitch, corrugated sheet
  const RY = wy + 7.0;
  for (const s of [-1, 1]) kb.add(member([wx - 1.9, RY + 0.25, wz + s * 1.42], [wx + 1.9, RY - 0.15, wz + s * 1.42], 0.08, 0.16), 'timber');
  for (let k = -1.5; k <= 1.51; k += 0.75) kb.add(member([wx + k, RY + 0.1 - k * 0.1, wz - 1.9], [wx + k, RY + 0.1 - k * 0.1, wz + 1.9], 0.05, 0.1), 'timber', null, 0.85);
  for (let i = 0; i < 5; i++) {
    const g = corrugated(0.84, 4.3);
    kb.add(g, 'galv', new THREE.Matrix4().compose(V(wx, RY + 0.19, wz - 1.65 + i * 0.8), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, -0.105, 'YXZ')), V(1, 1, 1)), 1, [rng.float(0.7, 1.1), rng.float(0.2, 1), rng.chance(0.15) ? 1 : 0]);
  }
  kb.build(M, group);
  S.group.add(group);
  return { deckY: DECK + 0.04 };
}
