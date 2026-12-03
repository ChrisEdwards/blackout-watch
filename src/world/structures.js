// Man-made landmarks: Forward Outpost, 120ft comms tower with aviation beacon, Western Lumber Mill
// with fuel tanker, Southern Helipad, power lines, log bridge, vehicles.
import * as THREE from 'three';
import { crateDecal, stockCrate } from './pickups.js';
import { RNG } from '../core/noise.js';
import { patchMaterial } from '../render/shared.js';
import { Batcher, boxGeo, cylGeo, makeGlow, Floodlight } from './kit.js';
import { buildHilux, buildTanker as buildTankerModel, seatWheels } from './vehicles.js';
import { SITES, ROAD, TOWER_TRAIL, smoothPoly, polyAt, polyLength } from './layout.js';
import { buildTOC } from './toc.js';
import { buildMill as buildMillSite } from './mill.js';
import { buildCommsTower, buildWatchtower } from './tower.js';

function pbrMat(set, extra = {}, wet = 1, key = '') {
  const m = new THREE.MeshStandardMaterial({
    map: set.map, normalMap: set.normalMap, roughnessMap: set.orm, metalnessMap: set.orm, aoMap: set.orm,
    roughness: 1, metalness: 1, ...extra,
  });
  return patchMaterial(m, { wet, key });
}

export function buildMaterials(tex) {
  const concrete = tex.get('concrete', 512), steel = tex.get('rustSteel', 512), paint = tex.get('paintedMetal', 512);
  const cont = tex.get('container', 512), hesco = tex.get('hesco', 512), sand = tex.get('sandbag', 512);
  const planks = tex.get('planks', 512), grating = tex.get('grating', 512), camo = tex.get('camo', 512);
  const mats = {
    concrete: pbrMat(concrete, {}, 1, 'concrete'),
    steel: pbrMat(steel, {}, 1, 'steel'),
    darkMetal: pbrMat(paint, { color: 0x555555 }, 1, 'darkmetal'),
    olive: pbrMat(paint, {}, 1, 'olive'),
    containerRed: pbrMat(cont, { color: 0x9a3a28 }, 1, 'contR'),
    containerBlue: pbrMat(cont, { color: 0x3a5a78 }, 1, 'contB'),
    containerGreen: pbrMat(cont, { color: 0x4a5a3a }, 1, 'contG'),
    hesco: pbrMat(hesco, {}, 1, 'hesco'),
    sandbag: pbrMat(sand, { metalness: 0 }, 1, 'sandbag'),
    planks: pbrMat(planks, { metalness: 0 }, 1, 'planks'),
    grating: pbrMat(grating, {}, 1, 'grating'),
    tarp: pbrMat(camo, { metalness: 0, color: 0x9a9a8a, side: THREE.DoubleSide }, 1, 'tarp'),
    tank: pbrMat(paint, { color: 0xc8c8c0 }, 1, 'tank'),
    rubber: patchMaterial(new THREE.MeshStandardMaterial({ color: 0x121212, roughness: 0.9, metalness: 0 }), { key: 'rubber' }),
    glass: patchMaterial(new THREE.MeshStandardMaterial({ color: 0x0a0f12, roughness: 0.05, metalness: 0.2, envMapIntensity: 1.5 }), { key: 'glass', wet: 0 }),
    window: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.1, 0.62, 0.26) }),
    screen: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 1.1, 0.8) }),
    screenRed: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.8, 0.2, 0.12) }),
    wire: patchMaterial(new THREE.LineBasicMaterial({ color: 0x0b0b0b }), { key: 'wire', wet: 0 }),
    beacon: new THREE.MeshBasicMaterial({ color: new THREE.Color(12, 0.4, 0.2) }),
  };
  // re-rolled variants (different liner colour, rust, mud, sand spill) so no two baskets or bags read as the same photo
  for (let i = 0; i < N_HESCO; i++) mats['hesco' + i] = pbrMat(tex.get('hesco~' + i, 512), {}, 1, 'hesco');
  for (let i = 0; i < N_BAG; i++) mats['sandbag' + i] = pbrMat(tex.get('sandbag~' + i, 512), { metalness: 0 }, 1, 'sandbag');
  return mats;
}
const N_HESCO = 5, N_BAG = 6;

export class Structures {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.floodlights = [];
    this.interactables = [];
    this.beacons = [];
    this.animated = [];
  }

  build() {
    const ctx = this.ctx;
    this.mats = ctx.mats = buildMaterials(ctx.tex);
    this.batch = new Batcher();
    this.rng = new RNG(99);
    this._sandbagGeos = Array.from({ length: 4 }, (_, i) => this._makeSandbagGeo(i));
    this.sandbags = [];
    this.buildOutpost();
    this.buildTower();
    this.buildMill();
    this.buildHelipad();
    this.buildPowerLines();
    this.buildBridge();
    this.buildWreck();
    this._flushSandbags();
    this.batch.build(this.mats, this.group);
    return this.group;
  }

  h(x, z) { return this.ctx.terrain.heightAt(x, z); }

  // solid box: geometry + collider
  box(x, y, z, w, hgt, d, yaw, mat, surface = 'concrete', opts = {}) {
    this.batch.add(boxGeo(w, hgt, d, opts.uv ?? 2), mat, [x, y + hgt / 2, z], [0, yaw, 0]);
    if (opts.collide !== false) this.ctx.physics.addBox(x, y + hgt / 2, z, w / 2, hgt / 2, d / 2, yaw, surface, { walkable: opts.walkable !== false });
  }

  // A filled bag: a pillow with a pinched, tied end, a sagging belly, and a lumpy fill. Four shapes (seeded) so rows
  // don't repeat; the sand's weight flattens the bottom and the top slumps toward the middle.
  _makeSandbagGeo(seed) {
    const g = new THREE.SphereGeometry(0.5, 14, 9);
    const p = g.attributes.position;
    const r = new RNG(700 + seed * 31);
    const ph = [r.float(0, 6.28), r.float(0, 6.28), r.float(0, 6.28)], amp = r.float(0.03, 0.06);
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const u = x * 2;                                  // -1..1 along the bag
      x *= 1.3; y *= 0.44; z *= 0.78;
      y = Math.sign(y) * Math.min(Math.abs(y), 0.15 + Math.abs(y) * 0.2);
      if (y < 0) y *= 0.6;                              // flat bottom: sand settles
      else y *= 1 - 0.25 * Math.abs(u) ** 2;            // the top slumps over the ends
      const pinch = Math.abs(u) > 0.7 ? 1 - (Math.abs(u) - 0.7) * (seed % 2 ? 1.5 : 0.9) : 1;   // tied end narrows
      z *= pinch; y *= 0.5 + 0.5 * pinch;
      const lump = 1 + amp * (Math.sin(u * 7 + ph[0]) + Math.sin(z * 9 + ph[1]) * Math.cos(y * 8 + ph[2]));
      p.setXYZ(i, x * 0.6 * (1 + (seed - 1.5) * 0.04), y * 0.9 * lump, z * 0.6 * lump);
    }
    g.computeVertexNormals();
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i), uv.getY(i));
    return g;
  }

  // Wall of stacked sandbags from a to b (world xz), rows high.
  sandbagWall(ax, az, bx, bz, rows = 3, cover = true) {
    const len = Math.hypot(bx - ax, bz - az);
    const yaw = -Math.atan2(bz - az, bx - ax);
    const n = Math.max(1, Math.round(len / 0.7));
    let maxY = -1e9;
    for (let r = 0; r < rows; r++) {
      for (let i = 0; i < n - (r % 2); i++) {
        const t = (i + 0.5 + (r % 2) * 0.5) / n;
        const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
        const y = this.h(x, z) + 0.12 + r * 0.24;
        this.sandbags.push({ x, y, z, yaw: yaw + this.rng.float(-0.12, 0.12), s: this.rng.float(0.95, 1.08) });
        maxY = Math.max(maxY, y);
      }
    }
    const cx = (ax + bx) / 2, cz = (az + bz) / 2;
    const top = rows * 0.24 + 0.05;
    const gy = this.h(cx, cz);
    this.ctx.physics.addBox(cx, gy + top / 2, cz, len / 2, top / 2, 0.38, yaw, 'sandbag', { walkable: true });
    if (cover) {
      const nx = Math.sin(-yaw), nz = Math.cos(-yaw);
      const segs = Math.max(1, Math.floor(len / 2.2));
      for (let i = 0; i < segs; i++) {
        const t = (i + 0.5) / segs;
        const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
        for (const s of [-1, 1]) this.ctx.cover.push({ x: x + nx * s * 0.95, z: z + nz * s * 0.95, ox: x, oz: z, h: top, surface: 'sandbag', taken: null });
      }
    }
  }

  _flushSandbags() {
    // each bag draws one of N_BAG weathered textures on one of four shapes, with its own slight tone; one instanced mesh per texture
    const groups = Array.from({ length: N_BAG }, () => []);
    this.sandbags.forEach((b) => groups[Math.floor(this.rng.float(0, N_BAG)) % N_BAG].push(b));
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), col = new THREE.Color();
    groups.forEach((list, v) => {
      if (!list.length) return;
      const im = new THREE.InstancedMesh(this._sandbagGeos[v % 4], this.mats['sandbag' + v], list.length);
      list.forEach((b, i) => {
        q.setFromEuler(new THREE.Euler(this.rng.float(-0.06, 0.06), b.yaw, this.rng.float(-0.06, 0.06)));
        s.set(b.s * this.rng.float(0.94, 1.08), b.s * this.rng.float(0.9, 1.1), b.s * this.rng.float(0.92, 1.08)); p.set(b.x, b.y, b.z);
        im.setMatrixAt(i, m4.compose(p, q, s));
        const t = this.rng.float(0.82, 1.1); im.setColorAt(i, col.setRGB(t, t * this.rng.float(0.97, 1.03), t * this.rng.float(0.94, 1.04)));
      });
      im.castShadow = true; im.receiveShadow = true;
      im.computeBoundingSphere();
      this.group.add(im);
    });
  }

  // ---------------- OUTPOST ----------------
  buildOutpost() {
    const O = SITES.outpost;
    const L = (lx, lz) => [O.x + lx, O.z + lz];
    const physics = this.ctx.physics;
    // HESCO perimeter with gates
    const walls = [
      // [ax, az, bx, bz] local, gaps defined by splitting
      [-22, -20, 9, -20], [15, -20, 22, -20],           // north (gate x 9..15)
      [22, -20, 22, -3.2], [22, 3.2, 22, 20],           // east (gate)
      [-22, 20, -16, 20], [-10, 20, 22, 20],            // south (gate -16..-10)
      [-22, -20, -22, -4.5], [-22, 2.5, -22, 20],       // west (road gate)
    ];
    // the gates as AI waypoints: a node just outside and just inside each (see AIManager._nav)
    this.outpostGates = [[12, -20, 0, -1], [22, 0, 1, 0], [-13, 20, 0, 1], [-22, -1, -1, 0]].map(([gx, gz, nx, nz]) => [-3.5, 3.5].map(k => {
      const [x, z] = L(gx + nx * k, gz + nz * k); return new THREE.Vector3(x, this.h(x, z), z);
    }));
    // a filled basket is a sand-packed cushion: each face bulges between its corner posts, the top sags and is lumpy
    const hescoGeos = Array.from({ length: 3 }, (_, k) => {
      const g = new THREE.BoxGeometry(1.08, 1.4, 1.08, 6, 8, 6), p = g.attributes.position, nrm = g.attributes.normal, uv = g.attributes.uv;
      const r = new RNG(900 + k * 17), ph = [r.float(0, 6), r.float(0, 6)];
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const ex = Math.abs(x) / 0.54, ey = Math.abs(y) / 0.7, ez = Math.abs(z) / 0.54;
        const edge = Math.max(0, 1 - Math.max(ex, ez) ** 6) * Math.max(0, 1 - ey ** 8);              // 0 at the rim, 1 mid-face
        const b = 0.035 * edge * (1 + 0.5 * Math.sin(y * 9 + ph[0] + (x + z) * 5)) + 0.012 * Math.sin(x * 11 + z * 7 + ph[1]) * edge;
        p.setXYZ(i, x + nrm.getX(i) * b, y + nrm.getY(i) * b * 1.4 - (nrm.getY(i) > 0.5 ? 0.04 * (1 - ex * ex) * (1 - ez * ez) : 0), z + nrm.getZ(i) * b);
        const nx = Math.abs(nrm.getX(i)), ny = Math.abs(nrm.getY(i));
        const su = nx > 0.5 ? 1.08 : 1.08, sv = ny > 0.5 ? 1.08 : 1.4;
        uv.setXY(i, uv.getX(i) * su / 1.08, uv.getY(i) * sv / 1.08);
      }
      g.computeVertexNormals();
      return g;
    });
    for (const [ax, az, bx, bz] of walls) {
      const [wx0, wz0] = L(ax, az), [wx1, wz1] = L(bx, bz);
      const len = Math.hypot(wx1 - wx0, wz1 - wz0);
      const n = Math.max(1, Math.round(len / 1.1));
      const yaw = -Math.atan2(wz1 - wz0, wx1 - wx0);
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const x = wx0 + (wx1 - wx0) * t, z = wz0 + (wz1 - wz0) * t;
        const y = this.h(x, z);
        this.batch.add(hescoGeos[Math.floor(this.rng.float(0, 3)) % 3], 'hesco' + Math.floor(this.rng.float(0, N_HESCO)), [x, y + 0.66, z], [0, yaw + this.rng.float(-0.03, 0.03), 0], [1, this.rng.float(0.96, 1.04), 1]);
      }
      const cx = (wx0 + wx1) / 2, cz = (wz0 + wz1) / 2, gy = this.h(cx, cz);
      physics.addBox(cx, gy + 0.68, cz, len / 2, 0.72, 0.55, yaw, 'sandbag', { walkable: true });
      // cover just inside and outside
      const nx = Math.sin(-yaw), nz = Math.cos(-yaw);
      for (let i = 0; i < n; i += 2) {
        const t = (i + 0.5) / n;
        const x = wx0 + (wx1 - wx0) * t, z = wz0 + (wz1 - wz0) * t;
        for (const s of [-1, 1]) this.ctx.cover.push({ x: x + nx * s * 1.2, z: z + nz * s * 1.2, ox: x, oz: z, h: 1.4, surface: 'sandbag', taken: null, outpost: true });
      }
    }
    // Command bunker (the TOC, terminal inside) is built in toc.js once the generator it's cabled to exists
    const B = { x: O.x - 3, z: O.z - 6, d: 7 };
    const doorX = B.x + 1;
    // sandbag L at bunker door
    this.sandbagWall(doorX - 3, B.z + B.d / 2 + 2.5, doorX + 3.5, B.z + B.d / 2 + 2.5, 3);
    // Containers
    const c1 = L(12, -13), c2 = L(12, -10.4), c3 = L(12, -13);
    this.container(c1[0], this.h(...c1), c1[1], 0, 'containerRed');
    this.container(c2[0], this.h(...c2), c2[1], 0, 'containerBlue');
    this.container(c3[0], this.h(...c1) + 2.6, c3[1], 0, 'containerGreen');
    // Stairs up to the blue container roof (solid steps)
    for (let i = 0; i < 9; i++) {
      const [sx, sz] = L(19.4 - i * 0.4, -10.4);
      this.box(sx, this.h(sx, sz) - 0.3, sz, 0.42, (i + 1) * 0.288 + 0.3, 1.3, 0, 'grating', 'metal', { uv: 1 });
    }
    // Catwalk along north wall
    const cwY = this.h(...L(-6, -17.6)) + 2.4;
    const [cwx, cwz] = L(-6, -17.6);
    this.box(cwx, cwY - 0.12, cwz, 24, 0.12, 2.0, 0, 'grating', 'metal', { uv: 1 });
    for (let i = -12; i <= 12; i += 4) {
      this.box(cwx + i, this.h(cwx + i, cwz - 0.8), cwz - 0.8, 0.15, cwY - this.h(cwx + i, cwz - 0.8), 0.15, 0, 'steel', 'metal', { collide: false });
      this.box(cwx + i, this.h(cwx + i, cwz + 0.8), cwz + 0.8, 0.15, cwY - this.h(cwx + i, cwz + 0.8), 0.15, 0, 'steel', 'metal', { collide: false });
    }
    this.box(cwx, cwY + 0.95, cwz + 0.95, 24, 0.06, 0.06, 0, 'steel', 'metal', { collide: false });
    this.sandbagWall(cwx - 10, cwz - 0.85, cwx + 10, cwz - 0.85, 2, false);
    // catwalk stairs down at west end (heading south)
    for (let i = 0; i < 9; i++) {
      const sx = cwx - 11, sz = cwz + 1.25 + i * 0.4;
      const gy = this.h(sx, sz);
      const top = cwY - (i + 1) * (cwY - gy) / 9.5;
      this.box(sx, gy - 0.3, sz, 1.6, top - gy + 0.3, 0.42, 0, 'grating', 'metal', { uv: 1 });
    }
    this.catwalkY = cwY;
    // Watchtower SE
    const [wx, wz] = L(18, 16);
    const wy = this.h(wx, wz);
    buildWatchtower(this, wx, wz);
    this.ctx.physics.addBox(wx, wy + 4.55, wz, 1.7, 0.06, 1.7, 0, 'wood', { walkable: true });
    // legs lean in (1.75 m out at the ground, 1.45 at the deck, tower.js): stacked boxes follow the lean, and each
    // X-braced face is a wall you can't walk through but can shoot through (the bracing is mostly gaps)
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) for (let k = 0; k < 3; k++) {
      const b = 1.75 - 0.3 * (k + 0.5) / 3;
      this.ctx.physics.addBox(wx + sx * b, wy + 0.75 + k * 1.5, wz + sz * b, 0.12, 0.75, 0.12, 0, 'wood', { walkable: false });
    }
    for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) this.ctx.physics.addBox(wx + nx * 1.6, wy + 2.3, wz + nz * 1.6, nz ? 1.6 : 0.05, 2.0, nx ? 1.6 : 0.05, 0, 'wood', { walkable: false, noRay: true });
    this.watchtower = { x: wx, y: wy + 4.7, z: wz };
    const tbY = wy + 4.6;
    for (const [ax, az, bx, bz] of [[-1.6, -1.6, 1.6, -1.6], [1.6, -1.6, 1.6, 1.6], [1.6, 1.6, -1.6, 1.6], [-1.6, 1.6, -1.6, -1.6]]) {
      const len = Math.hypot(bx - ax, bz - az), yaw = -Math.atan2(bz - az, bx - ax);
      const n = 5;
      for (let r = 0; r < 3; r++) for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        this.sandbags.push({ x: wx + ax + (bx - ax) * t, y: tbY + 0.12 + r * 0.24, z: wz + az + (bz - az) * t, yaw, s: 0.9 });
      }
      this.ctx.physics.addBox(wx + (ax + bx) / 2, tbY + 0.4, wz + (az + bz) / 2, len / 2, 0.4, 0.3, yaw, 'sandbag');
    }
    // Comms mast (lattice) + dishes
    const [mx, mz] = L(-14, -12);
    this.lattice(mx, this.h(mx, mz), mz, 22, 0.9);
    this.dish(mx + 0.9, this.h(mx, mz) + 15, mz, 0.6, 1.1);
    this.dish(mx - 0.9, this.h(mx, mz) + 12, mz + 0.3, -2.2, 0.8);
    const mastBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), this.mats.beacon);
    mastBeacon.position.set(mx, this.h(mx, mz) + 22.2, mz);
    this.group.add(mastBeacon);
    const mg = makeGlow(0xff2010, 1.6, 6); mg.position.copy(mastBeacon.position); this.group.add(mg);
    this.beacons.push({ mesh: mastBeacon, glow: mg, phase: 0.5 });
    // Generator + drums
    const [gx, gz] = L(6, -3);
    this.box(gx, this.h(gx, gz), gz, 2.2, 1.4, 1.2, 0.2, 'olive', 'metal');
    this.drums(gx + 2, gz + 1, 4);
    this.generatorPos = new THREE.Vector3(gx, this.h(gx, gz) + 1, gz);
    // Tent
    const [tx2, tz2] = L(-12, 9);
    this.tent(tx2, tz2, 0.1);
    // Interior sandbag positions
    this.sandbagWall(...L(-6, 6), ...L(1, 6), 3);
    this.sandbagWall(...L(4, 12), ...L(10, 14), 3);
    this.sandbagWall(...L(-18, -4), ...L(-18, 2), 3);
    this.sandbagWall(...L(17, -5), ...L(17, 2), 3);
    this.sandbagWall(...L(-3, -15), ...L(3, -15), 3);
    // Supply crates (interactive)
    this.supplyCrate(...L(8, 5), 'med');
    this.supplyCrate(...L(-15, 12), 'ammo');
    this.crates(...L(-8, 14), 4);
    this.crates(...L(14, 6), 3);
    // Floodlights at corners aimed inward
    const center = new THREE.Vector3(O.x, this.h(O.x, O.z), O.z);
    [[-20, -18], [20, -18], [20, 18], [-20, 18]].forEach(([lx, lz], i) => {
      const [fx, fz] = L(lx, lz);
      const base = new THREE.Vector3(fx, this.h(fx, fz), fz);
      const tgt = center.clone().add(new THREE.Vector3(-lx * 0.35, 0, -lz * 0.35));
      const fl = new Floodlight(this.ctx, base, tgt, { shadow: i === 0 && this.ctx.quality.spotShadow, intensity: 1100 });
      this.group.add(fl.group);
      this.floodlights.push(fl);
    });
    // camo net over containers
    this.camoNet(O.x + 12, this.h(...c1) + 5.6, O.z - 11.7, 9, 7);
    // concertina wire outside north and east
    this.concertina(...L(-23.5, -21.5), ...L(8, -21.5));
    this.concertina(...L(23.5, -21), ...L(23.5, -4));
    this.concertina(...L(23.5, 4), ...L(23.5, 21));
    this.toc = buildTOC(this);
    this.outpostCenter = center;
    this.alarmPos = new THREE.Vector3(mx, this.h(mx, mz) + 6, mz);
  }

  container(x, y, z, yaw, mat) {
    const w = 6.06, h = 2.59, d = 2.44;
    this.batch.add(boxGeo(w, h, d, 6.06), mat, [x, y + h / 2, z], [0, yaw, 0]);
    // corner castings / frame
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) this.batch.add(boxGeo(0.16, h, 0.16, 1), 'darkMetal', [x + sx * (w / 2 - 0.08), y + h / 2, z + sz * (d / 2 - 0.08)], [0, yaw, 0]);
    this.ctx.physics.addBox(x, y + h / 2, z, w / 2, h / 2, d / 2, yaw, 'metal', { walkable: true });
    const nx = Math.sin(-yaw), nz = Math.cos(-yaw);
    for (const s of [-1, 1]) for (const a of [-2, 0, 2]) this.ctx.cover.push({ x: x + Math.cos(yaw) * a + nx * s * 1.9, z: z - Math.sin(yaw) * a + nz * s * 1.9, ox: x, oz: z, h: 2.5, surface: 'metal', taken: null, outpost: true });
  }

  lattice(x, y, z, height, w) {
    const seg = 2.0;
    for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      this.batch.add(cylGeo(0.05, 0.05, height, 5, 1), 'steel', [x + dx * w / 2, y + height / 2, z + dz * w / 2]);
    }
    for (let k = 0; k * seg < height; k++) {
      const yy = y + k * seg + 0.2;
      for (const [a, b, rot] of [[0, -1, 0], [0, 1, 0], [-1, 0, Math.PI / 2], [1, 0, Math.PI / 2]]) {
        this.batch.add(boxGeo(w, 0.05, 0.05, 1), 'steel', [x + a * w / 2, yy, z + b * w / 2], [0, rot, 0]);
        // diagonal brace
        this.batch.add(boxGeo(Math.hypot(w, seg), 0.04, 0.04, 1), 'steel', [x + a * w / 2, yy + seg / 2, z + b * w / 2], [0, rot, Math.atan2(seg, w) * (k % 2 ? 1 : -1), 'YXZ']);
      }
    }
    this.ctx.physics.addCylinder(x, z, w * 0.6, y, y + height, 'metal', { noBlock: false });
  }

  dish(x, y, z, yaw, r) {
    const g = new THREE.SphereGeometry(r, 16, 8, 0, Math.PI * 2, 0, 0.7);
    g.scale(1, 0.5, 1);
    this.batch.add(g, 'tank', [x, y, z], [Math.PI / 2, yaw, 0, 'YXZ']);
    this.batch.add(cylGeo(0.03, 0.03, r * 1.2, 4, 1), 'steel', [x + Math.sin(yaw) * r * 0.5, y, z + Math.cos(yaw) * r * 0.5], [Math.PI / 2, yaw, 0, 'YXZ']);
  }

  drums(x, z, n) {
    for (let i = 0; i < n; i++) {
      const dx = x + (i % 2) * 0.62, dz = z + Math.floor(i / 2) * 0.62;
      const y = this.h(dx, dz);
      this.batch.add(cylGeo(0.29, 0.29, 0.88, 14, 1), i % 3 ? 'olive' : 'containerBlue', [dx, y + 0.44, dz], [0, this.rng.float(0, 6), 0]);
      this.ctx.physics.addCylinder(dx, dz, 0.3, y, y + 0.88, 'metal', { stand: true });
    }
  }

  crates(x, z, n) {
    let prev = null;
    for (let i = 0; i < n; i++) {
      const s = this.rng.float(0.7, 1.05);
      const stack = prev && i > 1 && this.rng.chance(0.5);
      const dx = stack ? prev.x : x + this.rng.float(-1.6, 1.6), dz = stack ? prev.z : z + this.rng.float(-1.6, 1.6);
      const y = stack ? prev.top : this.h(dx, dz);
      const yaw = stack ? prev.yaw + this.rng.float(-0.2, 0.2) : this.rng.float(0, 1.5);
      this.box(dx, y, dz, s * 1.2, s, s, yaw, 'planks', 'wood', { uv: 1.2 });
      prev = stack ? null : { x: dx, z: dz, top: y + s, yaw };
    }
  }

  // a supply point that shows its stock: the crate is marked for what it holds, and one IFAK or ammo can per use
  // sits on the lid, so you can see from across the compound what's left (src/world/pickups.js)
  supplyCrate(x, z, kind) {
    const y = this.h(x, z), uses = kind === 'med' ? 2 : 3;
    this.box(x, y, z, 1.4, 0.7, 0.9, 0.3, kind === 'med' ? 'olive' : 'darkMetal', 'metal');
    const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = 0.3; this.group.add(g);
    for (const s of [1, -1]) { const d = crateDecal(kind, 0.9, 0.36); d.position.set(0, 0.38, s * 0.452); d.rotation.y = s > 0 ? 0 : Math.PI; g.add(d); }
    const stock = stockCrate(g, kind, uses, 1.4, 0.9, 0.7);
    this.interactables.push({
      kind: kind === 'med' ? 'medCrate' : 'ammoCrate', pos: new THREE.Vector3(x, y + 0.7, z), radius: 2.2, uses,
      prompt: kind === 'med' ? 'Take Med-Pouch' : 'Resupply Ammo', time: 0.8, stock, pickup: kind,
    });
  }

  tent(x, z, yaw) {
    const y = this.h(x, z);
    const w = 5, d = 4, h = 2.6;
    const shape = new THREE.Shape();
    shape.moveTo(-d / 2, 0); shape.lineTo(d / 2, 0); shape.lineTo(0, h); shape.lineTo(-d / 2, 0);
    const g = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false });
    g.translate(0, 0, -w / 2);
    g.rotateY(Math.PI / 2);
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.3, uv.getY(i) * 0.3);
    this.batch.add(g, 'tarp', [x, y, z], [0, yaw, 0]);
    this.ctx.physics.addBox(x, y + 1.0, z, w / 2, 1.0, d / 2 - 0.4, yaw, 'foliage', { walkable: false });
  }

  camoNet(x, y, z, w, d) {
    const g = new THREE.PlaneGeometry(w, d, 18, 14);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    const sway = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) {
      const px = p.getX(i), pz = p.getZ(i);
      const edge = Math.max(Math.abs(px) / (w / 2), Math.abs(pz) / (d / 2));
      p.setY(i, -edge * edge * 1.6 + Math.sin(px * 1.3) * Math.cos(pz * 1.1) * 0.15);
      sway[i * 2] = 0.15 + edge * 0.3; sway[i * 2 + 1] = 0.6;
    }
    g.setAttribute('aSway', new THREE.BufferAttribute(sway, 2));
    g.computeVertexNormals();
    const camo = this.ctx.tex.get('camo', 512);
    const holes = makeNetAlpha();
    const mat = patchMaterial(new THREE.MeshStandardMaterial({ map: camo.map, alphaMap: holes, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.95, metalness: 0, color: 0x8a9070 }), { wind: 'mesh', key: 'camonet' });
    const m = new THREE.Mesh(g, mat);
    m.position.set(x, y, z);
    m.castShadow = true; m.receiveShadow = true;
    m.customDepthMaterial = new THREE.MeshDepthMaterial({ alphaMap: holes, alphaTest: 0.5 });
    this.group.add(m);
  }

  concertina(ax, az, bx, bz) {
    const len = Math.hypot(bx - ax, bz - az);
    const pts = [];
    const loops = Math.floor(len / 0.35);
    const ux = (bx - ax) / len, uz = (bz - az) / len, nx = -uz, nz = ux;
    for (let i = 0; i <= loops * 12; i++) {
      const t = i / (loops * 12);
      const a = t * loops * Math.PI * 2;
      const x = ax + ux * len * t + nx * Math.cos(a) * 0.45, z = az + uz * len * t + nz * Math.cos(a) * 0.45;
      pts.push(new THREE.Vector3(x, this.h(x, z) + 0.45 + Math.sin(a) * 0.45, z));
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x3a3a3a }));
    this.group.add(line);
  }

  // ---------------- COMMS TOWER (120 ft) ----------------
  buildTower() {
    const T = SITES.tower;
    const y = this.h(T.x, T.z);
    const H = 36.6;
    // shaft, ladder, cable ladder, railed platform with antenna sectors, equipment shelter: tower.js
    buildCommsTower(this, T);
    this.ctx.physics.addCylinder(T.x, T.z, 2.3, y - 1, y + 30, 'concrete');
    // antenna mast
    this.lattice(T.x, y + 30.2, T.z, 6.2, 0.5);
    this.batch.add(cylGeo(0.05, 0.08, 4.5, 6, 1), 'steel', [T.x + 1.4, y + 32.4, T.z]);
    this.batch.add(cylGeo(0.05, 0.08, 3.5, 6, 1), 'steel', [T.x - 1.2, y + 31.9, T.z + 0.6]);
    this.dish(T.x + 1.25, y + 26, T.z - 2.05, 2.6, 1.2);
    this.dish(T.x - 1.2, y + 26, T.z + 2.2, 0.3, 1.0);
    this.dish(T.x - 1.3, y + 24, T.z - 2.1, -2.6, 0.9);

    // beacons
    const addBeacon = (yy, size, phase) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), this.mats.beacon);
      m.position.set(T.x, y + yy, T.z);
      this.group.add(m);
      const gl = makeGlow(0xff1808, size, 9);
      gl.position.copy(m.position);
      this.group.add(gl);
      this.beacons.push({ mesh: m, glow: gl, phase });
    };
    addBeacon(H + 0.3, 6, 0);
    addBeacon(30.9, 3.2, 0.5);
    this.towerTop = new THREE.Vector3(T.x, y + H, T.z);
  }

  // ---------------- LUMBER MILL ----------------
  buildMill() {
    const M = SITES.mill;
    this.mill = buildMillSite(this, M);
    // mill yard light (spot)
    const lampBase = new THREE.Vector3(M.x - 2, this.h(M.x - 2, M.z), M.z);
    const fl = new Floodlight(this.ctx, lampBase, new THREE.Vector3(M.x + 4, lampBase.y, M.z + 2), { height: 8, intensity: 800, color: 0xffc480 });
    this.group.add(fl.group);
    this.floodlights.push(fl);
    this.drums(M.x + 4, M.z - 8, 6);
    this.crates(M.x - 2, M.z + 14, 4);
    this.supplyCrate(M.x + 8, M.z + 5, 'ammo');
    // Fuel tanker
    this.tanker = this.buildTanker(SITES.tanker.x, SITES.tanker.z, SITES.tanker.yaw);
  }

  buildTanker(x, z, yaw) {
    const T = buildTankerModel();
    const y = this.h(x, z);
    const g = T.group;
    g.position.set(x, y, z); g.rotation.y = yaw;
    // sit level on the average of the ground under the axles
    const c = Math.cos(yaw), s = Math.sin(yaw), at = (lx, lz) => this.h(x + lx * c + lz * s, z - lx * s + lz * c);
    // rest the rig on its axles: pitch through the steer axle and the trailer tandem, roll across the track
    const [xf, xr] = T.axles, gf = at(xf, 0), gr = at(xr, 0);
    const pitch = Math.atan2(gf - gr, xf - xr);
    const roll = Math.atan2(Math.min(at(xf, -1.05), at(xr, -1.05)) - Math.min(at(xf, 1.05), at(xr, 1.05)), 2.1);
    g.rotation.set(roll, yaw, pitch, 'YXZ');
    g.position.y = gf - xf * Math.sin(pitch) - 0.015;
    this.group.add(g);
    seatWheels(T.wheels, this.ctx.terrain, 0.505); // every tyre on the dirt (loaded radius: a little squat)
    let collider = null;
    for (const [k, [cx, cy, cz, hx, hy, hz]] of Object.entries(T.boxes)) {
      const box = this.ctx.physics.addBox(x + cx * c + cz * s, g.position.y + cy, z - cx * s + cz * c, hx, hy, hz, yaw, 'metal', { walkable: true, tanker: k === 'tank' });
      if (k === 'tank') collider = box;
    }
    // cover along both flanks of the barrel and beside the cab
    for (const sd of [-1, 1]) for (const a of [-7, -4, -1, 2, 6]) this.ctx.cover.push({ x: x + c * a + s * sd * 1.9, z: z - s * a + c * sd * 1.9, ox: x, oz: z, h: 2.5, surface: 'metal', taken: null });
    const plant = new THREE.Vector3(x + s * 1.6, g.position.y + 1.3, z + c * 1.6);
    return { group: g, model: T, collider, pos: new THREE.Vector3(x, g.position.y + 2.2, z), plantPos: plant, alive: true };
  }

  // ---------------- HELIPAD ----------------
  buildHelipad() {
    const P = SITES.helipad;
    const y = this.h(P.x, P.z);
    const pad = new THREE.Mesh(cylGeo(9, 9.3, 0.5, 40, 3), this.mats.concrete);
    pad.position.set(P.x, y, P.z);
    pad.receiveShadow = true;
    this.group.add(pad);
    this.ctx.physics.addBox(P.x, y, P.z, 6.4, 0.25, 6.4, 0, 'concrete', { walkable: true });
    this.ctx.physics.addBox(P.x, y, P.z, 6.4, 0.25, 6.4, Math.PI / 4, 'concrete', { walkable: true });
    // painted markings
    const cv = document.createElement('canvas'); cv.width = cv.height = 512;
    const c = cv.getContext('2d');
    c.clearRect(0, 0, 512, 512);
    c.strokeStyle = 'rgba(235,225,200,0.9)'; c.lineWidth = 18;
    c.beginPath(); c.arc(256, 256, 200, 0, Math.PI * 2); c.stroke();
    c.fillStyle = 'rgba(235,190,60,0.92)';
    c.fillRect(170, 140, 40, 232); c.fillRect(302, 140, 40, 232); c.fillRect(170, 236, 172, 40);
    // weathering
    for (let i = 0; i < 3000; i++) { c.clearRect(Math.random() * 512, Math.random() * 512, Math.random() * 6, Math.random() * 3); }
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const decal = new THREE.Mesh(new THREE.PlaneGeometry(17, 17), patchMaterial(new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.7, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2 }), { key: 'helidecal' }));
    decal.rotation.x = -Math.PI / 2; decal.position.set(P.x, y + 0.26, P.z);
    decal.receiveShadow = true;
    this.group.add(decal);
    // edge lights
    this.padLights = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const gl = makeGlow(i % 3 === 0 ? 0xffffff : 0x30ff60, 0.28, 2.2);
      gl.position.set(P.x + Math.cos(a) * 9.1, y + 0.4, P.z + Math.sin(a) * 9.1);
      this.group.add(gl);
      this.padLights.push(gl);
    }
    // windsock
    const wsx = P.x + 12, wsz = P.z - 6, wsy = this.h(wsx, wsz);
    this.batch.add(cylGeo(0.05, 0.07, 5, 6, 1), 'steel', [wsx, wsy + 2.5, wsz]);
    const sockG = new THREE.CylinderGeometry(0.15, 0.35, 1.8, 12, 4, true);
    sockG.rotateZ(-Math.PI / 2); sockG.translate(0.9, 0, 0);
    const sockMat = new THREE.MeshStandardMaterial({ color: 0xff5a10, roughness: 0.8, side: THREE.DoubleSide, emissive: 0x220500 });
    const sock = new THREE.Mesh(sockG, patchMaterial(sockMat, { key: 'sock' }));
    const sockPivot = new THREE.Group();
    sockPivot.position.set(wsx, wsy + 4.8, wsz);
    sockPivot.add(sock);
    sock.castShadow = true;
    this.group.add(sockPivot);
    this.windsock = sockPivot;
    // sandbag nests around the LZ
    for (let k = 0; k < 4; k++) {
      const a0 = k * Math.PI / 2 + 0.35, a1 = a0 + 0.75;
      this.sandbagWall(P.x + Math.cos(a0) * 15, P.z + Math.sin(a0) * 15, P.x + Math.cos(a1) * 15, P.z + Math.sin(a1) * 15, 3);
    }
    this.crates(P.x - 12, P.z + 4, 3);
    this.lz = new THREE.Vector3(P.x, y + 0.3, P.z);
  }

  // ---------------- POWER LINES ----------------
  buildPowerLines() {
    const routes = [ROAD.slice(7), TOWER_TRAIL.slice().reverse()];
    const lines = [];
    for (const r of routes) {
      const path = smoothPoly(r, 6);
      const L = polyLength(path);
      const poles = [];
      const place = (x, z, yaw) => {
        const y = this.h(x, z);
        this.batch.add(cylGeo(0.14, 0.18, 10, 8, 1.5), 'planks', [x, y + 5, z]);
        this.batch.add(boxGeo(2.4, 0.14, 0.14, 1), 'planks', [x, y + 9.2, z], [0, yaw, 0]);
        this.ctx.physics.addCylinder(x, z, 0.18, y - 1, y + 10, 'wood');
        return { x, y: y + 9.3, z, yaw };
      };
      for (let s = 4; s < L; s += 34) {
        const p = polyAt(path, s);
        const x = p.x - p.tz * 7.5, z = p.z + p.tx * 7.5;
        if (this.ctx.sitesExclusion(x, z, -10)) continue;
        poles.push(place(x, z, -Math.atan2(p.tz, p.tx) + Math.PI / 2));
      }
      // a wire must clear whatever it crosses: where a span would dip below the ground (a hill between two poles)
      // add a pole at the worst spot, so a line never runs under a truck or through the hill
      const CLEAR = 6.5, SAMPLES = 24;
      for (let pass = 0; pass < 6; pass++) {
        let added = false;
        for (let i = 0; i < poles.length - 1; i++) {
          const a = poles[i], b = poles[i + 1];
          let worst = null;
          for (let k = 1; k < SAMPLES; k++) {
            const t = k / SAMPLES, x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
            const clr = a.y + (b.y - a.y) * t - 0.9 * 4 * t * (1 - t) - this.h(x, z);
            if (clr < CLEAR && (!worst || clr < worst.clr)) worst = { clr, x, z };
          }
          if (worst && !this.ctx.sitesExclusion(worst.x, worst.z, -10)) {
            poles.splice(i + 1, 0, place(worst.x, worst.z, a.yaw));
            added = true; i++;
          }
        }
        if (!added) break;
      }
      for (let i = 0; i < poles.length - 1; i++) {
        const a = poles[i], b = poles[i + 1];
        for (const off of [-1.0, 0, 1.0]) {
          const ax = a.x + Math.cos(-a.yaw) * off, az = a.z + Math.sin(-a.yaw) * off;
          const bx = b.x + Math.cos(-b.yaw) * off, bz = b.z + Math.sin(-b.yaw) * off;
          // sampled catenary, lifted over terrain and over compounds (roofs, trucks), then smoothed so it drapes
          const N = 12, ys = [], xs = [], zs = [];
          for (let k = 0; k <= N; k++) {
            const t = k / N, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
            const y = a.y + (b.y - a.y) * t - 0.9 * 4 * t * (1 - t);
            const need = this.h(x, z) + (this.ctx.sitesExclusion(x, z, 4) ? 12 : CLEAR);
            xs.push(x); zs.push(z); ys.push(Math.max(y, need));
          }
          for (let it = 0; it < 3; it++) for (let k = 1; k < N; k++) ys[k] = Math.max(ys[k], (ys[k - 1] + ys[k] * 2 + ys[k + 1]) / 4);
          for (let k = 0; k < N; k++) lines.push(xs[k], ys[k], zs[k], xs[k + 1], ys[k + 1], zs[k + 1]);
        }
      }
    }
    this.wireVerts = lines;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
    const seg = new THREE.LineSegments(g, this.mats.wire);
    this.group.add(seg);
  }

  // ---------------- BRIDGE where the road crosses the creek ----------------
  buildBridge() {
    const T = this.ctx.terrain;
    let best = null;
    for (let i = 0; i < T.roadPts.length; i++) {
      const [x, z] = T.roadPts[i];
      const d = T.creekDist(x, z);
      if (!best || d < best.d) best = { d, i, x, z };
    }
    if (!best || best.d > 3) return;
    const a = T.roadPts[Math.max(0, best.i - 4)], b = T.roadPts[Math.min(T.roadPts.length - 1, best.i + 4)];
    const yaw = -Math.atan2(b[1] - a[1], b[0] - a[0]);
    const deckY = Math.max(T.heightAt(a[0], a[1]), T.heightAt(b[0], b[1])) + 0.15;
    this.box(best.x, deckY - 0.3, best.z, 11, 0.3, 5, yaw, 'planks', 'wood', { uv: 1.5 });
    for (const s of [-1, 1]) {
      const ox = Math.sin(-yaw) * s * 2.6, oz = Math.cos(-yaw) * s * 2.6;
      this.batch.add(cylGeo(0.2, 0.2, 11, 10, 2), 'planks', [best.x + ox, deckY + 0.5, best.z + oz], [0, yaw, Math.PI / 2, 'YXZ']);
      for (const e of [-5, 0, 5]) {
        const px = best.x + ox + Math.cos(-yaw) * e, pz = best.z + oz + Math.sin(-yaw) * e;
        const gy = T.heightAt(px, pz);
        this.batch.add(cylGeo(0.18, 0.18, deckY + 0.6 - gy, 8, 1.5), 'planks', [px, (deckY + 0.6 + gy) / 2, pz]);
      }
    }
    this.bridge = { x: best.x, z: best.z, y: deckY };
  }

  // ---------------- abandoned pickup near the road (cover + set dressing) ----------------
  buildWreck() {
    const x = -66, z = 154.5;
    const truck = buildHilux(this.ctx.terrain, { wreck: true, color: 0x5a3a2c });
    truck.root.position.set(x, this.h(x, z) - 0.02, z);
    truck.root.rotation.set(0.04, 0.6, 0.06);
    this.group.add(truck.root);
    seatWheels(truck.wheels.map(w => w.node), this.ctx.terrain, 0.26, 0.15); // flats: hub 0.26 m up
    truck.update(0);
    this.wreck = truck;
    this.ctx.physics.addBox(x, this.h(x, z) + 1, z, 2.6, 1.0, 1.05, 0.6, 'metal');
    for (const s of [-1, 1]) this.ctx.cover.push({ x: x + Math.sin(0.6) * s * 2, z: z + Math.cos(0.6) * s * 2, ox: x, oz: z, h: 1.6, surface: 'metal', taken: null });
  }

  update(dt, t) {
    for (const f of this.floodlights) f.update(dt, t);
    this.toc?.update(dt, t);
    this.mill?.update(dt, t);
    for (const b of this.beacons) {
      const on = ((t * 0.75 + b.phase) % 1) < 0.45 ? 1 : 0;
      const k = b.k = THREE.MathUtils.lerp(b.k ?? 0, on, 1 - Math.exp(-dt * 25));
      b.glow.material.uniforms.uIntensity.value = 0.5 + k * 11;
      b.mesh.material.color.setRGB(0.4 + k * 14, 0.02 + k * 0.4, 0.02 + k * 0.2);
    }
    if (this.windsock) {
      const w = this.ctx.weather;
      const dir = U_windDir(this.ctx);
      const target = Math.atan2(-dir.y, dir.x);
      this.windsock.rotation.y = THREE.MathUtils.lerp(this.windsock.rotation.y, target + Math.sin(t * 2.3) * 0.12, 1 - Math.exp(-dt * 2));
      const str = w ? w.windStrength : 0.3;
      this.windsock.rotation.z = -0.9 * (1 - Math.min(1, str * 1.4)) + Math.sin(t * 6) * 0.05;
    }
    if (this.padLights) {
      const k = (t % 1.6) / 1.6;
      this.padLights.forEach((g, i) => { g.material.uniforms.uIntensity.value = this.padActive ? (Math.abs(k * 12 - i) < 1.5 ? 9 : 2.5) : 1.2; });
    }
  }
}

function U_windDir(ctx) { return ctx.weather ? ctx.weather.windDir : new THREE.Vector2(1, 0); }

function makeNetAlpha() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 256;
  const c = cv.getContext('2d');
  c.fillStyle = '#000'; c.fillRect(0, 0, 256, 256);
  c.fillStyle = '#fff';
  for (let i = 0; i < 260; i++) {
    const x = Math.random() * 256, y = Math.random() * 256, r = 6 + Math.random() * 14;
    c.beginPath();
    for (let k = 0; k < 7; k++) { const a = k / 7 * Math.PI * 2; const rr = r * (0.6 + Math.random() * 0.6); c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
    c.fill();
  }
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(3, 3);
  return t;
}

// Kept for callers that want a generic pickup: now the Hilux from vehicles.js.
export function makePickup(terrain, opts = {}) { return buildHilux(terrain, opts); }
