// Western Lumber Co. sawmill: built as a real small mill is. A heavy-timber shed (pier pedestals, 12x12 posts, knee
// braces, glulam eave beams, Howe trusses, purlins, corrugated galvanized roof and upper cladding) over a headrig:
// carriage on rails holding a log against its knees, a circular headsaw with guard and motor, the sawyer's booth, an
// outfeed roller conveyor, a slabwood pile and sawdust drifts. Outside: the log deck (painted end grain), stickered
// and banded lumber stacks, the blower pipe feeding the sawdust pile, and the site office with interior-mapped windows.
import * as THREE from 'three';
import { KitBatch, kitMaterial, member, corrugated, rbox, projUV, cable, interiorWindowMaterial, kitReady } from './buildingKit.js';
import { makeGlow } from './kit.js';
import { canvasTex } from './tocArt.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

export function* buildMill(S, M) {
  const ctx = S.ctx, tex = ctx.tex, phys = ctx.physics, h = (x, z) => S.h(x, z);
  const rng = S.rng;
  const kb = new KitBatch();
  const group = new THREE.Group(); group.name = 'Mill';
  const conc = tex.get('castConcrete', 1024);
  const mats = {
    timber: kitMaterial(tex.get('roughTimber', 256), 'kitTimber', { params: { color: 0xa39684 } }, { splash: 0.35, moss: 0.6, streak: 0.5 }),
    board: kitMaterial(tex.get('roughTimber', 256), 'kitBoard', { params: { color: 0xbfae94 } }, { splash: 0.25, moss: 0.3, streak: 0.6 }),
    // the office's roofing is painted steel: matte, no metal reflection; rust and dirt still vary sheet by sheet
    roofPaint: kitMaterial(tex.get('galvanized', 512), 'kitRoofPaint', { sheet: true, params: { color: 0x6e4a3c, metalness: 0, side: THREE.DoubleSide } }, { splash: 0.0, moss: 0.0, streak: 0.7 }),
    galv: kitMaterial(tex.get('galvanized', 512), 'kitGalv', { metalMap: true, sheet: true, params: { side: THREE.DoubleSide } }, { splash: 0.0, moss: 0.0, streak: 0.6 }),
    conc: kitMaterial(conc, 'kitConc', {}, { splash: 0.25, moss: 0.8, streak: 0.4 }),
    siding: kitMaterial(tex.get('siding', 512), 'kitSiding', {}, { splash: 0.4, moss: 0.5, streak: 0.6 }),
    bark: kitMaterial(tex.get('bark', 512), 'kitBark', { params: { color: 0xa89a8c } }),
    end: kitMaterial(tex.get('endGrain', 512), 'kitEnd'),
    dust: kitMaterial(tex.get('sawdust', 512), 'kitDust', { wet: 0.6 }),
    steel: kitMaterial(null, 'kitSteel', { params: { color: 0x3c3f41, roughness: 0.5, metalness: 0.85 } }),
    green: kitMaterial(null, 'kitGreen', { params: { color: 0x4a5642, roughness: 0.6, metalness: 0.3 } }, { splash: 0.3, moss: 0.2, streak: 0.8 }),
    yellow: kitMaterial(tex.get('paintedMetal', 512), 'kitYellow', { params: { color: 0xd8b030, roughness: 0.6 } }),
    black: kitMaterial(null, 'kitBlack', { params: { color: 0x151515, roughness: 0.7 } }),
    white: kitMaterial(null, 'kitWhite', { params: { color: 0xa9a69c, roughness: 0.65 } }, { splash: 0.3, moss: 0.3, streak: 0.8 }),
    wrap: kitMaterial(null, 'kitWrap', { params: { color: 0x7d796f, roughness: 0.6 } }, { splash: 0.2, moss: 0.0, streak: 0.8 }),
    trim: kitMaterial(tex.get('concrete', 512), 'kitTrim', { params: { color: 0x9e988a, roughness: 0.75 } }, { splash: 0.35, moss: 0.4, streak: 1.0 }),
    blade: kitMaterial(null, 'kitBlade', { params: { color: 0x5e6266, roughness: 0.38, metalness: 1 } }),
    bulb: new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 3.4, 1.6) }),
  };
  yield;
  // a corrugated sheet's condition: tint, rustiness, and now and then a newer replacement sheet
  const sheet = (g, m, tint, key = 'galv') => kb.add(g, key, m, 1, [tint, Math.pow(rng.float(0, 1), 1.6), rng.chance(0.12) ? 1 : 0]);
  yield;
  // eased edges only where they catch light at a distance; small parts are plain boxes (a quarter of the vertices)
  const box = (w, hh, d, key, pos, rot, tint = 1, su = 1, sv = su) => kb.at(projUV(Math.min(w, hh, d) > 0.08 ? rbox(w, hh, d, Math.min(w, hh, d) * 0.08, 1) : new THREE.BoxGeometry(w, hh, d), su, sv), key, pos, rot, tint);
  const mem = (a, b, w, d, key = 'timber', tint = null) => kb.add(member(a, b, w, d), key, null, tint ?? rng.float(0.82, 1.1));

  yield;
  // ===================== SHED =====================
  const sx = M.x - 12, sz = M.z - 2, sy = h(sx, sz);
  const W = 20, D = 12, EAVE = 6.0, PITCH = 0.32, RISE = D / 2 * Math.tan(PITCH);
  const fy = sy + 0.12;
  yield;
  // slab: thickened edge, sawdust drifts on top
  box(W + 1.2, 0.7, D + 1.2, 'conc', [sx, fy - 0.35, sz], null, 0.95, 2.44);
  phys.addBox(sx, fy - 1.5, sz, (W + 1.2) / 2, 1.5, (D + 1.2) / 2, 0, 'concrete', { walkable: true }); // solid into the hill: a prone player could crawl in under a thin one
  ctx.noGrass?.push([sx, sz, (W + 1.2) / 2 + 0.2, (D + 1.2) / 2 + 0.2]);
  const xs = []; for (let x = -W / 2; x <= W / 2 + 0.01; x += 4) xs.push(sx + x);
  const zs = [sz - D / 2, sz + D / 2];
  for (const x of xs) for (const z of zs) {
    box(0.55, 0.45, 0.55, 'conc', [x, fy + 0.225, z], null, rng.float(0.9, 1.05), 2.44);                       // pier
    box(0.36, 0.02, 0.36, 'steel', [x, fy + 0.46, z]);                                                         // base plate
    for (const s of [-1, 1]) box(0.012, 0.3, 0.32, 'steel', [x + s * 0.155, fy + 0.6, z]);                     // knife plates
    mem([x, fy + 0.46, z], [x, fy + EAVE, z], 0.29, 0.29);                                                      // 12x12 post
    phys.addBox(x, fy + EAVE / 2, z, 0.18, EAVE / 2, 0.18, 0, 'wood', { walkable: false });
    // knee braces to the eave beam (along the wall) and to the truss (across)
    for (const s of [-1, 1]) if ((x - sx) * s < W / 2 - 0.1) mem([x, fy + EAVE - 1.4, z], [x + s * 1.3, fy + EAVE - 0.25, z], 0.09, 0.14);
    const inward = z < sz ? 1 : -1;
    mem([x, fy + EAVE - 1.3, z], [x, fy + EAVE - 0.15, z + inward * 1.2], 0.09, 0.14);
  }
  for (const z of zs) mem([sx - W / 2 - 0.4, fy + EAVE + 0.22, z], [sx + W / 2 + 0.4, fy + EAVE + 0.22, z], 0.22, 0.44, 'timber', 0.9);   // glulam eave beams
  yield;
  // Howe trusses: chords, verticals, diagonals; steel gusset plates at the joints
  const yE = fy + EAVE + 0.44;
  for (const x of xs) {
    const zN = sz - D / 2 - 0.35, zS = sz + D / 2 + 0.35, yR = yE + RISE + 0.35 * Math.tan(PITCH);
    mem([x, yE, zN], [x, yR, sz], 0.075, 0.24); mem([x, yE, zS], [x, yR, sz], 0.075, 0.24);
    mem([x, yE + 0.1, sz - D / 2], [x, yE + 0.1, sz + D / 2], 0.075, 0.2);
    for (const dz of [-4, -2, 0, 2, 4]) {
      const top = yE + (D / 2 - Math.abs(dz)) * Math.tan(PITCH);
      mem([x, yE + 0.2, sz + dz], [x, top, sz + dz], 0.075, 0.14);
      if (dz !== 0) { const toward = -Math.sign(dz) * 2; mem([x, yE + 0.2, sz + dz], [x, yE + (D / 2 - Math.abs(dz + toward)) * Math.tan(PITCH) - 0.05, sz + dz + toward], 0.075, 0.12); }
      box(0.012, 0.3, 0.3, 'steel', [x + 0.045, yE + 0.15, sz + dz]);
    }
  }
  yield;
  // purlins along the slope, and the corrugated roof on them; each sheet its own tint, laps visible
  const slope = (D / 2 + 0.7) / Math.cos(PITCH);
  for (const s of [-1, 1]) {
    for (let k = 0; k <= 6; k++) {
      const t = k / 6, zz = sz + s * (D / 2 + 0.35) * (1 - t), yy = yE + 0.17 + (D / 2 + 0.35) * t * Math.tan(PITCH);
      mem([sx - W / 2 - 0.6, yy, zz], [sx + W / 2 + 0.6, yy, zz], 0.075, 0.14, 'timber', 0.95);
    }
    const n = Math.ceil((W + 1.6) / 0.8);
    for (let i = 0; i < n; i++) {
      const x = sx - W / 2 - 0.8 + 0.42 + i * 0.8;
      const g = corrugated(0.84, slope);
      const m = new THREE.Matrix4().compose(
        V(x, yE + 0.27 + (D / 2 + 0.35) * Math.tan(PITCH) / 2 - 0.04 + i % 2 * 0.003, sz + s * (D / 2 + 0.7) / 2 - s * 0.2),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(s * PITCH, 0, 0)), V(1, 1, 1));
      sheet(g, m, rng.float(0.75, 1.15));
    }
  }
  yield;
  // ridge cap
  for (const s of [-1, 1]) sheet(corrugated(W + 1.7, 0.32, 1 / 13, 0.004, false), new THREE.Matrix4().compose(V(sx, yE + 0.29 + RISE + 0.03, sz + s * 0.13), new THREE.Quaternion().setFromEuler(new THREE.Euler(s * PITCH, 0, 0)), V(1, 1, 1)), 0.9); // runs along the ridge (x), each half on its slope
  yield;
  // north wall: upper corrugated cladding on girts (the log infeed passes under it), west gable clad
  for (const gy of [3.0, 4.4]) mem([sx - W / 2, fy + gy, sz - D / 2 - 0.2], [sx + W / 2, fy + gy, sz - D / 2 - 0.2], 0.075, 0.14, 'timber', 0.9);
  for (let i = 0; i < Math.ceil(W / 0.8); i++) {
    const x = sx - W / 2 + 0.42 + i * 0.8, len = EAVE - 2.6 + 0.5;
    sheet(corrugated(0.84, len), new THREE.Matrix4().compose(V(x, fy + 2.6 + len / 2, sz - D / 2 - 0.3), new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)), V(1, 1, 1)), rng.float(0.7, 1.1));
  }
  for (let i = 0; i < Math.ceil(D / 0.8) + 1; i++) {
    const z = sz - D / 2 - 0.3 + 0.42 + i * 0.8, top = yE + (D / 2 - Math.abs(z - sz)) * Math.tan(PITCH) + 0.25, len = top - (fy + 3.4);
    if (len < 0.3) continue;
    sheet(corrugated(0.84, len), new THREE.Matrix4().compose(V(sx - W / 2 - 0.2, fy + 3.4 + len / 2, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, Math.PI / 2, 0, 'YXZ')), V(1, 1, 1)), rng.float(0.7, 1.1));
  }
  phys.addBox(sx, yE + RISE / 2 + 0.3, sz, W / 2 + 1, RISE / 2 + 0.3, D / 2 + 1, 0, 'metal', { walkable: true });

  yield;
  // ---- headrig: track, carriage with the log on its knees, headsaw, sawyer's booth ----
  for (let x = -9; x <= 9; x += 0.8) mem([sx + x, fy + 0.08, sz - 1.1], [sx + x, fy + 0.08, sz + 1.1], 0.2, 0.15, 'timber', 0.75);
  for (const z of [-0.7, 0.7]) box(18.4, 0.12, 0.08, 'steel', [sx, fy + 0.21, sz + z]);
  const cx = sx - 2.5;
  box(4.2, 0.35, 1.7, 'green', [cx, fy + 0.5, sz], null, 1, 1.5);
  for (const k of [-1.6, 0, 1.6]) { box(0.22, 1.2, 0.35, 'green', [cx + k, fy + 1.25, sz + 0.65], null, 1, 1.5); box(0.1, 0.25, 0.4, 'steel', [cx + k, fy + 1.5, sz + 0.35]); }
  for (const k of [-1.7, 1.7]) for (const z of [-0.7, 0.7]) kb.at(new THREE.CylinderGeometry(0.16, 0.16, 0.12, 14), 'steel', [cx + k, fy + 0.32, sz + z], [Math.PI / 2, 0, 0]);
  yield;
  // the log on the carriage: bark cylinder with end-grain faces
  const log = (x0, x1, y, z, r, rot = 0, tint = 1) => {
    const L = x1 - x0;
    const g = new THREE.CylinderGeometry(r, r * 1.04, L, 18, 1, true);
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * r * 6.28 / 1.0, uv.getY(i) * L / 2.0);
    const m = new THREE.Matrix4().compose(V((x0 + x1) / 2, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rot, 0, Math.PI / 2)), V(1, 1, 1));
    kb.add(g, 'bark', m, tint);
    for (const [ex, s] of [[x0, -1], [x1, 1]]) {
      const c = new THREE.CircleGeometry(r * (s < 0 ? 1.04 : 1) * 0.985, 20);
      kb.add(c, 'end', new THREE.Matrix4().compose(V(ex + s * 0.002, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rng.float(0, 6.28), s * Math.PI / 2, 0, 'YXZ')), V(1, 1, 1)), rng.float(0.85, 1.1));
    }
  };
  log(cx - 3.2, cx + 3.0, fy + 1.25, sz + 0.05, 0.5);
  phys.addBox(cx, fy + 0.9, sz, 3.2, 0.9, 0.85, 0, 'wood', { walkable: true });
  yield;
  // circular headsaw: blade, upper guard, arbor housing, motor with cooling fins, belt guard
  const bx = sx + 3.6;
  const blade = new THREE.CylinderGeometry(1.15, 1.15, 0.008, 72);
  kb.at(blade, 'blade', [bx, fy + 1.15, sz - 0.25], [Math.PI / 2, 0, 0]);
  for (let k = 0; k < 36; k++) { const a = k / 36 * Math.PI * 2; box(0.05, 0.03, 0.012, 'steel', [bx + Math.cos(a) * 1.16, fy + 1.15 + Math.sin(a) * 1.16, sz - 0.25], [0, 0, a]); }
  const guard = new THREE.CylinderGeometry(1.3, 1.3, 0.3, 32, 1, true, -Math.PI / 2, Math.PI);
  kb.at(guard, 'yellow', [bx, fy + 1.2, sz - 0.25], [Math.PI / 2, 0, 0]);
  box(0.9, 1.1, 0.9, 'green', [bx, fy + 0.55, sz - 1.05], null, 1, 1.5);
  kb.at(new THREE.CylinderGeometry(0.38, 0.38, 0.9, 20), 'green', [bx, fy + 0.6, sz - 2.1], [Math.PI / 2, 0, 0]);
  for (let k = 0; k < 10; k++) kb.at(new THREE.TorusGeometry(0.39, 0.02, 4, 20), 'green', [bx, fy + 0.6, sz - 1.75 - k * 0.07]);
  box(0.3, 1.4, 0.25, 'yellow', [bx + 0.5, fy + 0.8, sz - 1.6]);
  phys.addBox(bx, fy + 1.1, sz - 0.6, 1.3, 1.1, 1.6, 0, 'metal');
  yield;
  // sawyer's booth: framed, plywood-skinned, a window on the carriage
  const BX = bx - 1.2, BZ = sz + 2.6;
  for (const [ax, az] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) mem([BX + ax, fy, BZ + az], [BX + ax, fy + 2.3, BZ + az], 0.09, 0.09);
  box(1.7, 1.0, 0.03, 'siding', [BX, fy + 0.5, BZ - 0.82], null, 0.9, 1.2, 2.4); box(0.03, 2.3, 1.7, 'siding', [BX + 0.82, fy + 1.15, BZ], null, 0.9, 1.2, 2.4);
  box(0.03, 2.3, 1.7, 'siding', [BX - 0.82, fy + 1.15, BZ], null, 0.9, 1.2, 2.4); sheet(corrugated(1.8, 1.8), new THREE.Matrix4().makeTranslation(BX, fy + 2.36, BZ), 0.8);
  const glass = ctx.mats?.glass;
  const bw = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.0), glass); bw.position.set(BX, fy + 1.55, BZ - 0.82); group.add(bw);
  box(0.6, 0.06, 0.4, 'steel', [BX, fy + 0.95, BZ - 0.55]);
  for (let k = 0; k < 3; k++) box(0.025, 0.35, 0.025, 'black', [BX - 0.15 + k * 0.15, fy + 1.1, BZ - 0.5], [0.3, 0, 0]);
  phys.addBox(BX, fy + 1.15, BZ, 0.85, 1.15, 0.85, 0, 'wood');
  yield;
  // outfeed roller conveyor and slabwood pile
  for (const z of [-0.45, 0.45]) box(5.5, 0.18, 0.08, 'steel', [sx + 7.4, fy + 0.85, sz + z - 0.2]);
  for (let k = 0; k < 18; k++) kb.at(new THREE.CylinderGeometry(0.06, 0.06, 0.86, 12), 'steel', [sx + 4.9 + k * 0.3, fy + 0.92, sz - 0.2], [Math.PI / 2, 0, 0]);
  for (const x of [5, 7, 9.5]) for (const z of [-0.45, 0.45]) box(0.08, 0.85, 0.08, 'steel', [sx + x, fy + 0.42, sz + z - 0.2]);
  yield;
  // slabwood: the bark-on outer cuts, flat sawn face down, piled loosely
  for (let k = 0; k < 16; k++) {
    const L = rng.float(2.4, 4.2), wd = rng.float(0.18, 0.32);
    const g = new THREE.CylinderGeometry(wd, wd, L, 10, 1, false, -Math.PI / 2, Math.PI); g.scale(1, 1, 0.35);
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * wd * 3.14, uv.getY(i) * L / 2);
    const m = new THREE.Matrix4().compose(V(sx + 7.2 + rng.float(-0.9, 0.9), fy + 0.05 + Math.floor(k / 6) * 0.1, sz + 3.6 + (k % 6) * 0.3), new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, rng.float(-0.15, 0.15), Math.PI / 2, 'YXZ')), V(1, 1, 1));
    kb.add(g, 'bark', m, rng.float(0.75, 1.1));
  }
  phys.addBox(sx + 7.2, fy + 0.3, sz + 4.4, 1.8, 0.3, 1.1, 0, 'wood', { walkable: true });
  yield;
  // sawdust drifts: low displaced mounds that feather into the slab
  const drift = (x, z, r, hgt) => {
    const g = new THREE.CircleGeometry(r, 28, 0, Math.PI * 2); g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const px = p.getX(i), pz = p.getZ(i), d = Math.hypot(px, pz) / r; p.setY(i, hgt * Math.pow(Math.max(0, 1 - d), 1.6) * (0.8 + 0.4 * Math.sin(px * 4 + pz * 3)) - 0.01); }
    g.computeVertexNormals();
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) / 1.5, p.getZ(i) / 1.5);
    kb.at(g, 'dust', [x, fy, z], null, rng.float(0.85, 1.05));
  };
  drift(bx + 0.2, sz + 0.4, 1.6, 0.28); drift(bx - 0.6, sz - 1.4, 1.2, 0.18); drift(sx - 8.5, sz - 5.2, 1.4, 0.15); drift(sx + 8.6, sz + 5.0, 1.2, 0.12);
  yield;
  // pendant shop lamps from the bottom chords
  const lamps = [];
  for (const x of [xs[1], xs[3], xs[4]]) {
    const lx = x, lz = sz + 1.2, ly = yE - 1.4;
    kb.add(cable([[lx, yE + 0.1, lz], [lx, ly + 0.2, lz]], 0.006, 4), 'black');
    const shade = new THREE.SphereGeometry(0.28, 18, 6, 0, Math.PI * 2, 0, Math.PI / 2.4); shade.scale(1, 0.55, 1);
    kb.at(shade, 'green', [lx, ly + 0.2, lz], null, 0.9);
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), mats.bulb); b.position.set(lx, ly + 0.12, lz); group.add(b);
    const gl = makeGlow(0xffc070, 0.55, 3.2); gl.position.set(lx, ly + 0.1, lz); group.add(gl);
    lamps.push(V(lx, ly, lz));
  }
  const shedLight = new THREE.PointLight(0xffb468, 14, 16, 1.6);
  shedLight.position.set(sx + 1.5, yE - 1.6, sz + 1.2); group.add(shedLight);

  yield;
  // ===================== LOG DECK (north) =====================
  const dz = sz - D / 2 - 6.2, dx = sx - 1;
  for (const k of [-3.8, -1.3, 1.3, 3.8]) { mem([dx + k, h(dx + k, dz - 2.6), dz - 2.6], [dx + k, h(dx + k, dz - 2.6) + 0.25, dz - 2.6], 0.3, 0.3, 'timber', 0.7); mem([dx + k, h(dx + k, dz) + 0.05, dz - 3.2], [dx + k, h(dx + k, dz) + 0.05, dz + 3.2], 0.25, 0.25, 'timber', 0.7); }
  for (let r = 0; r < 3; r++) for (let i = 0; i < 6 - r; i++) {
    const rr = rng.float(0.4, 0.62), z = dz - 2.4 + i * 1.22 + r * 0.61, len = rng.float(8.5, 10.5);
    log(dx - len / 2 + rng.float(-0.4, 0.4), dx + len / 2 + rng.float(-0.4, 0.4), h(dx, dz) + 0.32 + rr + r * 0.98, z, rr, rng.float(0, 6), rng.float(0.8, 1.1));
  }
  for (const s of [-1, 1]) for (const k of [-3.8, 3.8]) mem([dx + k, h(dx, dz), dz + s * 3.6], [dx + k + s * 0.0, h(dx, dz) + 2.4, dz + s * 3.6], 0.15, 0.15, 'steel', 1);
  phys.addBox(dx, h(dx, dz) + 1.6, dz, 5, 1.6, 3.4, 0, 'wood', { walkable: true });

  yield;
  // ===================== LUMBER STACKS (south) =====================
  for (let k = 0; k < 4; k++) {
    const lx = sx - 6 + k * 4, lz = sz + D / 2 + 5, gy = h(lx, lz);
    const layers = 8 + (k % 2) * 3, wide = 9, len = 4.88;
    for (const bz of [-1.8, 0, 1.8]) mem([lx - 0.75, gy + 0.05, lz + bz], [lx + 0.75, gy + 0.05, lz + bz], 0.1, 0.1, 'timber', 0.7);   // bunks
    let y = gy + 0.1;
    for (let l = 0; l < layers; l++) {
      for (let i = 0; i < wide; i++) {
        const bxp = lx - (wide - 1) * 0.07 + i * 0.14 + rng.float(-0.004, 0.004);
        kb.at(projUV(new THREE.BoxGeometry(0.135, 0.038, len + rng.float(-0.02, 0.03)), 0.4, 2), 'board', [bxp, y + 0.019, lz + rng.float(-0.02, 0.02)], [0, rng.float(-0.004, 0.004), 0], rng.float(0.82, 1.12));
      }
      y += 0.038;
      if (l < layers - 1) { for (const bz of [-2.1, -0.7, 0.7, 2.1]) box(1.3, 0.02, 0.04, 'board', [lx, y + 0.01, lz + bz], null, 0.6, 0.4, 2); y += 0.02; }
    }
    for (const bz of [-1.6, 1.6]) {                                                                          // steel bands
      box(1.32, 0.004, 0.032, 'steel', [lx, y + 0.002, lz + bz]); for (const s of [-1, 1]) box(0.004, y - gy - 0.1, 0.032, 'steel', [lx + s * 0.645, (y + gy + 0.1) / 2, lz + bz]);
    }
    if (k === 2) { box(1.36, y - gy + 0.02, len + 0.06, 'wrap', [lx, (y + gy) / 2 + 0.01, lz], null, 1, 1); }   // a wrapped unit
    phys.addBox(lx, (y + gy) / 2, lz, 0.68, (y - gy) / 2, len / 2, 0, 'wood', { walkable: true });
  }

  yield;
  // ===================== SAWDUST PILE + BLOWER PIPE =====================
  const px = sx - 13, pz = sz + 6, pgy = h(px, pz);
  const pile = new THREE.ConeGeometry(4.2, 2.8, 40, 6, true);
  { const p = pile.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); const n = 1 + 0.08 * Math.sin(Math.atan2(z, x) * 5 + y) + 0.05 * Math.sin(Math.atan2(z, x) * 11); p.setX(i, x * n); p.setZ(i, z * n); } pile.computeVertexNormals(); const uv = pile.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 8, uv.getY(i) * 3); }
  kb.at(pile, 'dust', [px, pgy + 1.2, pz]);
  phys.addCylinder(px, pz, 2.6, pgy - 0.5, pgy + 1.6, 'dirt', { stand: true });
  kb.add(cable([[sx - W / 2 + 0.5, yE - 0.6, sz + 4.5], [sx - W / 2 - 1.5, yE + 0.2, sz + 5.2], [px + 1.5, pgy + 4.0, pz - 0.3], [px + 0.3, pgy + 3.2, pz]], 0.13, 32), 'galv', null, 1, [0.8, 0.5, 0]);
  for (const t of [0.3, 0.65]) { const x = THREE.MathUtils.lerp(sx - W / 2 - 1.5, px + 1.5, t), z = THREE.MathUtils.lerp(sz + 5.2, pz - 0.3, t); mem([x, h(x, z), z], [x, yE - 0.1 + (1 - t) * 0.4, z], 0.14, 0.14, 'timber', 0.8); }

  yield;
  // ===================== SITE OFFICE =====================
  const ox = M.x + 12, oz = M.z + 10, OW = 6, OD = 5, WH = 2.5;
  yield;
  // the lot slopes: the floor sits above the HIGHEST ground under the footprint and every pier runs down to the ground it stands on
  let oy = -1e9;
  for (let ax = -OW / 2; ax <= OW / 2 + 0.01; ax += 1.5) for (let az = -OD / 2; az <= OD / 2 + 0.01; az += 1.25) oy = Math.max(oy, h(ox + ax, oz + az));
  const FL = oy + 0.55;
  for (const ax of [-2.8, 0, 2.8]) for (const az of [-2.3, 0, 2.3]) {
    const gy = h(ox + ax, oz + az) - 0.12, top = FL - 0.25;   // top: under the floor frame
    box(0.4, top - gy, 0.4, 'conc', [ox + ax, (gy + top) / 2, oz + az], null, rng.float(0.85, 1), 0.4);
  }
  yield;
  // skirt boards hide the gap on the low side
  for (const s of [-1, 1]) {
    const lo = Math.min(h(ox - OW / 2, oz + s * OD / 2), h(ox + OW / 2, oz + s * OD / 2)) - 0.1;
    box(OW + 0.1, FL - 0.25 - lo, 0.05, 'timber', [ox, (lo + FL - 0.25) / 2, oz + s * (OD / 2 - 0.1)], null, 0.55, 0.4, 2);
  }
  { const lo = Math.min(h(ox - OW / 2, oz - OD / 2), h(ox - OW / 2, oz + OD / 2)) - 0.1; box(0.05, FL - 0.25 - lo, OD - 0.2, 'timber', [ox - OW / 2 + 0.1, (lo + FL - 0.25) / 2, oz], null, 0.55, 0.4, 2); }
  box(OW + 0.1, 0.25, OD + 0.1, 'timber', [ox, FL - 0.12, oz], null, 0.8, 0.4, 2);
  yield;
  // walls: board-and-batten skins (texture carries boards and battens), trim at corners
  const wall = (w, hh, pos, rot) => kb.at(projUV(new THREE.BoxGeometry(w, hh, 0.12), 1.2, 2.4, -w / 2, -hh / 2, 0), 'siding', pos, rot, rng.float(0.9, 1.05));
  wall(OW, WH, [ox, FL + WH / 2, oz - OD / 2], [0, 0, 0]); wall(OW, WH, [ox, FL + WH / 2, oz + OD / 2], [0, Math.PI, 0]);
  wall(OD, WH, [ox - OW / 2, FL + WH / 2, oz], [0, Math.PI / 2, 0]); wall(OD, WH, [ox + OW / 2, FL + WH / 2, oz], [0, -Math.PI / 2, 0]);
  for (const [cx2, cz2] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(0.14, WH, 0.14, 'trim', [ox + cx2 * OW / 2, FL + WH / 2, oz + cz2 * OD / 2], null, 1, 1);
  yield;
  // gable ends and the roof: rafters, fascia, corrugated sheet in red-painted steel
  const RP = 0.5, RR = OD / 2 * Math.tan(RP);
  for (const s of [-1, 1]) {
    const tri = new THREE.BufferGeometry();
    const yb = FL + WH;
    tri.setAttribute('position', new THREE.Float32BufferAttribute([0, yb, -OD / 2, 0, yb, OD / 2, 0, yb + RR, 0], 3));
    tri.setAttribute('normal', new THREE.Float32BufferAttribute([s, 0, 0, s, 0, 0, s, 0, 0], 3));
    tri.setAttribute('uv', new THREE.Float32BufferAttribute([-OD / 2 / 1.2, yb / 2.4, OD / 2 / 1.2, yb / 2.4, 0, (yb + RR) / 2.4], 2));
    if (s < 0) tri.setIndex([0, 2, 1]); else tri.setIndex([0, 1, 2]);
    kb.at(tri, 'siding', [ox + s * (OW / 2 + 0.06), 0, oz], null, 0.95);
  }
  for (const s of [-1, 1]) {
    const slopeL = (OD / 2 + 0.45) / Math.cos(RP);
    for (let i = 0; i < Math.ceil((OW + 0.9) / 0.8); i++) {
      sheet(corrugated(0.84, slopeL), new THREE.Matrix4().compose(V(ox - OW / 2 - 0.45 + 0.42 + i * 0.8, FL + WH + RR / 2 + 0.06 - (0.45 * Math.tan(RP)) / 2, oz + s * (OD / 2 + 0.45) / 2), new THREE.Quaternion().setFromEuler(new THREE.Euler(s * RP, 0, 0)), V(1, 1, 1)), rng.float(0.8, 1.05), 'roofPaint');
    }
    box(OW + 0.9, 0.18, 0.03, 'trim', [ox, FL + WH - 0.2, oz + s * (OD / 2 + 0.45)], null, 1, 1);
  }
  yield;
  // ridge cap: two folded halves along the ridge (x), each lying on its slope
  for (const s of [-1, 1]) sheet(corrugated(OW + 0.9, 0.34, 1 / 13, 0.004, false), new THREE.Matrix4().compose(V(ox, FL + WH + RR + 0.01, oz + s * 0.14), new THREE.Quaternion().setFromEuler(new THREE.Euler(s * RP, 0, 0)), V(1, 1, 1)), 0.85, 'roofPaint');
  phys.addBox(ox, FL + WH / 2, oz, OW / 2 + 0.1, WH / 2 + 0.55, OD / 2 + 0.1, 0, 'wood');
  yield;
  // windows with interior-mapped rooms behind the glass, white trim and sills
  const windows = [];
  const win = (x, z, rotY, seed, w = 1.0, hh = 0.95) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, hh), interiorWindowMaterial({ w, h: hh, seed, roomD: 3.2, roomW: 3.4, sill: 1.35, lit: 1 }));
    m.position.set(x, FL + 1.35, z); m.rotation.y = rotY; group.add(m); windows.push(m);
    const f = new THREE.Group(); f.position.copy(m.position); f.rotation.y = rotY; group.add(f);
    const fr = (ww, hh2, px2, py) => { const b = new THREE.Mesh(kitReady(rbox(ww, hh2, 0.08, 0.01)), mats.trim); b.position.set(px2, py, 0.03); b.castShadow = true; f.add(b); };
    fr(w + 0.2, 0.09, 0, hh / 2 + 0.045); fr(0.09, hh + 0.18, -w / 2 - 0.045, 0); fr(0.09, hh + 0.18, w / 2 + 0.045, 0); fr(w + 0.04, 0.03, 0, 0);
    const sill = new THREE.Mesh(kitReady(rbox(w + 0.3, 0.05, 0.16, 0.01)), mats.trim); sill.position.set(0, -hh / 2 - 0.06, 0.07); f.add(sill);
  };
  win(ox - 1.4, oz + OD / 2 + 0.065, 0, 3.1); win(ox + 1.3, oz + OD / 2 + 0.065, 0, 7.7);
  win(ox - 0.8, oz - OD / 2 - 0.065, Math.PI, 5.3); win(ox - OW / 2 - 0.065, oz + 0.6, -Math.PI / 2, 9.9, 0.8);
  yield;
  // door and porch on the east side, facing the yard
  const dzz = oz - 0.4;
  box(0.06, 2.05, 0.92, 'green', [ox + OW / 2 + 0.07, FL + 1.03, dzz], null, 0.8, 1);
  for (const s of [-1, 1]) box(0.1, 2.15, 0.1, 'trim', [ox + OW / 2 + 0.08, FL + 1.07, dzz + s * 0.51], null, 1, 1);
  box(0.1, 0.1, 1.12, 'trim', [ox + OW / 2 + 0.08, FL + 2.15, dzz], null, 1, 1);
  kb.at(new THREE.SphereGeometry(0.035, 10, 8), 'blade', [ox + OW / 2 + 0.13, FL + 1.0, dzz + 0.34]);
  const PD = 1.8;
  box(PD, 0.1, 3.2, 'timber', [ox + OW / 2 + PD / 2, FL - 0.05, dzz], null, 0.75, 0.4, 2);
  yield;
  // deck boards: each row broken by a butt joint at its own place over a joist, each board its own tone
  for (let i = 0; i < 12; i++) {
    const x = ox + OW / 2 + 0.1 + i * 0.145, z0 = dzz - 1.6, z1 = dzz + 1.6, cut = z0 + 0.4 + Math.floor(rng.float(0, 6)) * 0.4;
    for (const [a, b] of [[z0, cut], [cut, z1]]) if (b - a > 0.1) box(0.14, 0.03, b - a - 0.004, 'board', [x, FL + 0.015 + rng.float(-0.002, 0.002), (a + b) / 2], [0, rng.float(-0.004, 0.004), 0], rng.float(0.55, 0.9), 0.4, 2);
  }
  for (const s of [-1, 1]) mem([ox + OW / 2 + PD - 0.1, h(ox + OW / 2 + PD - 0.1, dzz + s * 1.5) - 0.1, dzz + s * 1.5], [ox + OW / 2 + PD - 0.1, FL + 2.3, dzz + s * 1.5], 0.1, 0.1);
  mem([ox + OW / 2 + PD - 0.1, FL + 2.3, dzz - 1.6], [ox + OW / 2 + PD - 0.1, FL + 2.3, dzz + 1.6], 0.1, 0.18);
  for (let i = 0; i < 4; i++) sheet(corrugated(0.84, PD + 0.3), new THREE.Matrix4().compose(V(ox + OW / 2 + (PD + 0.3) / 2 - 0.1, FL + 2.45 - 0.08, dzz - 1.25 + i * 0.84), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.16, Math.PI / 2, 0, 'YXZ')), V(1, 1, 1)), rng.float(0.8, 1.05), 'roofPaint');
  for (let i = 0; i < 3; i++) box(0.3, 0.05, 1.2, 'board', [ox + OW / 2 + PD + 0.15 + i * 0.28, FL - 0.14 - i * 0.16, dzz], null, 0.75, 0.4, 2);   // steps
  phys.addBox(ox + OW / 2 + PD / 2, (FL + oy) / 2 - 0.02, dzz, PD / 2, (FL - oy) / 2, 1.6, 0, 'wood', { walkable: true });
  const porchGlow = makeGlow(0xffb070, 0.4, 2.2); porchGlow.position.set(ox + OW / 2 + 0.15, FL + 2.3, dzz + 0.75); group.add(porchGlow);
  kb.at(new THREE.SphereGeometry(0.06, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), 'wrap', [ox + OW / 2 + 0.15, FL + 2.28, dzz + 0.75], [Math.PI, 0, 0]);
  yield;
  // sign over the porch
  const sc = document.createElement('canvas'); sc.width = 1024; sc.height = 192; const g2 = sc.getContext('2d');
  g2.fillStyle = '#2b3a2a'; g2.fillRect(0, 0, 1024, 192); g2.strokeStyle = '#d9cfae'; g2.lineWidth = 10; g2.strokeRect(14, 14, 996, 164);
  g2.fillStyle = '#e6dcbc'; g2.font = 'bold 74px Georgia, serif'; g2.fillText('WESTERN LUMBER CO.', 70, 108); g2.font = '36px Georgia, serif'; g2.fillText('MILL OFFICE  ·  EST. 1958', 300, 158);
  const signM = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.45), kitMaterial(null, 'kitSign', { params: { map: canvasTex(sc), roughness: 0.8 } }));
  kitReady(signM.geometry);
  signM.position.set(ox + OW / 2 + PD - 0.04, FL + 2.62, dzz); signM.rotation.y = Math.PI / 2; group.add(signM);
  yield;
  // utilities: stovepipe, propane tank on its pad, meter and conduit
  sheet(new THREE.CylinderGeometry(0.08, 0.08, 1.4, 12), new THREE.Matrix4().makeTranslation(ox - 1.6, FL + WH + RR * 0.5 + 0.5, oz - 0.8), 0.7);
  sheet(new THREE.ConeGeometry(0.2, 0.15, 12), new THREE.Matrix4().makeTranslation(ox - 1.6, FL + WH + RR * 0.5 + 1.3, oz - 0.8), 0.7);
  const tank = new THREE.CapsuleGeometry(0.38, 1.4, 6, 16); tank.rotateZ(Math.PI / 2);
  const tx = ox - OW / 2 - 1.0, tz = oz - 1.4;
  const ty = Math.max(h(tx, tz), h(tx, tz - 0.5), h(tx, tz + 0.5), h(tx - 0.4, tz), h(tx + 0.4, tz));   // rests on the high side of its pad, saddles sunk into the ground
  kb.at(tank, 'white', [tx, ty + 0.55, tz], [0, Math.PI / 2, 0]);
  for (const s of [-1, 1]) box(0.12, 0.35, 0.6, 'conc', [tx, ty + 0.1, tz + s * 0.5]);
  box(0.2, 0.28, 0.12, 'steel', [tx, ty + 1.03, tz]);
  box(0.18, 0.28, 0.1, 'steel', [ox + 1.8, FL + 1.3, oz - OD / 2 - 0.1]);
  kb.add(cable([[ox + 1.8, FL + 1.15, oz - OD / 2 - 0.1], [ox + 1.8, oy + 0.1, oz - OD / 2 - 0.12], [ox + 1.8, oy - 0.3, oz - OD / 2 - 0.5]], 0.018, 8), 'steel');

  yield* kb.merging(mats, group);
  S.group.add(group);
  return {
    windows, lamps, light: shedLight,
    update(dt, t) {
      // the shop lamps sway a little in the wind: their light breathes with it
      const w = ctx.weather?.windStrength ?? 0.3;
      shedLight.intensity = 14 * (0.97 + 0.03 * Math.sin(t * 2.3) * w);
    },
  };
}
