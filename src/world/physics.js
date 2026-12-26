// Lightweight analytic collision world: heightfield terrain + vertical cylinders (trunks),
// spheres (boulders), yaw-rotated boxes (structures). Spatial hash for rays and movement.
import * as THREE from 'three';

const CELL = 8;
const HALF = 248;
const GN = Math.ceil((HALF * 2) / CELL);

export const CYL = 0, SPH = 1, BOX = 2;

// Trunk radius at height h above its base (matches vegetation makeTrunk: linear taper + base flare)
function treeRayRadius(c, h) {
  const fall = Math.exp(-(h + 0.3) * 1.3);
  return Math.max(0.08, c.rayR0 * (1 - 0.88 * Math.min(1, h / c.rayH)) * (1 + 0.55 * fall + 0.4 * fall * fall));
}

// Fallen log for bullets: a real pitched cylinder (the box collider is only for walking and cover)
function rayLogCyl(o, d, c, maxT) {
  const L = c.rayCyl, wx = o.x - c.x, wy = o.y - c.y, wz = o.z - c.z;
  const wa = wx * L.ax + wy * L.ay + wz * L.az, da = d.x * L.ax + d.y * L.ay + d.z * L.az;
  const px = wx - wa * L.ax, py = wy - wa * L.ay, pz = wz - wa * L.az;
  const qx = d.x - da * L.ax, qy = d.y - da * L.ay, qz = d.z - da * L.az;
  const r2 = L.rad * L.rad;
  let best = -1;
  const a = qx * qx + qy * qy + qz * qz;
  if (a > 1e-10) {
    const b = px * qx + py * qy + pz * qz, cc = px * px + py * py + pz * pz - r2;
    const disc = b * b - a * cc;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      let t = (-b - sq) / a;
      if (t < 0) t = cc < 0 ? 0 : (-b + sq) / a;
      if (t >= 0 && Math.abs(wa + da * t) <= L.half) best = t;
    }
  }
  if (Math.abs(da) > 1e-9) {
    for (const e of [-L.half, L.half]) {
      const t = (e - wa) / da;
      if (t < 0 || (best >= 0 && t >= best)) continue;
      const rx = px + qx * t, ry = py + qy * t, rz = pz + qz * t;
      if (rx * rx + ry * ry + rz * rz <= r2) best = t;
    }
  }
  return best >= 0 && best <= maxT ? best : -1;
}

// Stump: the mesh is a cone frustum, wider at the base
function stumpRayRadius(S, h) {
  return S.rb + (S.rt - S.rb) * Math.min(1, h / S.h);
}

// Boulder for bullets: Moller-Trumbore against the mesh triangles in rock-local space (props.js buildRockTris)
function rockLocal(R, x, y, z, out) { // world offset from rock origin -> local (undo yaw, scale)
  const lx = x * R.c - z * R.sn, lz = x * R.sn + z * R.c, k = 1 / R.s;
  out[0] = lx * k; out[1] = y * k; out[2] = lz * k;
}
const _rl = [0, 0, 0];
let _rockN = null; // local normal of the last hit triangle
function rayRockMesh(o, d, R, maxT) {
  const P = R.prof, T = P.tris;
  rockLocal(R, o.x - R.ox, o.y - R.oy, o.z - R.oz, _rl);
  const px = _rl[0], py = _rl[1], pz = _rl[2];
  rockLocal(R, d.x, d.y, d.z, _rl);
  const dx = _rl[0] * R.s, dy = _rl[1] * R.s, dz = _rl[2] * R.s; // unit direction in local units
  const b = px * dx + py * dy + pz * dz, cc = px * px + py * py + pz * pz - P.rmax * P.rmax;
  const disc = b * b - cc;
  if (disc < 0 || -b + Math.sqrt(disc) < 0) return -1;
  let best = maxT / R.s, hit = -1;
  for (let i = 0; i < T.length; i += 9) {
    const e1x = T[i + 3] - T[i], e1y = T[i + 4] - T[i + 1], e1z = T[i + 5] - T[i + 2];
    const e2x = T[i + 6] - T[i], e2y = T[i + 7] - T[i + 1], e2z = T[i + 8] - T[i + 2];
    const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x;
    const det = e1x * hx + e1y * hy + e1z * hz;
    if (Math.abs(det) < 1e-12) continue;
    const inv = 1 / det, sx = px - T[i], sy = py - T[i + 1], sz = pz - T[i + 2];
    const u = (sx * hx + sy * hy + sz * hz) * inv;
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
    const v = (dx * qx + dy * qy + dz * qz) * inv;
    if (v < 0 || u + v > 1) continue;
    const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (t >= 0 && t < best) { best = t; hit = i; }
  }
  if (hit < 0) return -1;
  const i = hit;
  const e1x = T[i + 3] - T[i], e1y = T[i + 4] - T[i + 1], e1z = T[i + 5] - T[i + 2];
  const e2x = T[i + 6] - T[i], e2y = T[i + 7] - T[i + 1], e2z = T[i + 8] - T[i + 2];
  _rockN = [e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x];
  return best * R.s;
}
const _ro = { x: 0, y: 0, z: 0 };
function rockNormal(R, p, d, n) {
  // re-cast from just before the hit point so the normal belongs to this rock, not the last one tested
  _ro.x = p.x - d.x * 0.05; _ro.y = p.y - d.y * 0.05; _ro.z = p.z - d.z * 0.05;
  rayRockMesh(_ro, d, R, 0.2);
  const g = _rockN || [0, 1, 0];
  // local -> world (re-apply yaw); outward = away from rock origin
  n.set(g[0] * R.c + g[2] * R.sn, g[1], -g[0] * R.sn + g[2] * R.c).normalize();
}

export class PhysicsWorld {
  constructor(terrain) {
    this.terrain = terrain;
    this.colliders = [];
    this.cells = Array.from({ length: GN * GN }, () => []);
    this.stamp = 1;
    this._n = new THREE.Vector3();
  }

  _cellRange(minX, minZ, maxX, maxZ, fn) {
    const i0 = Math.max(0, Math.floor((minX + HALF) / CELL)), i1 = Math.min(GN - 1, Math.floor((maxX + HALF) / CELL));
    const j0 = Math.max(0, Math.floor((minZ + HALF) / CELL)), j1 = Math.min(GN - 1, Math.floor((maxZ + HALF) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(this.cells[j * GN + i]);
  }

  _add(c) {
    c.id = this.colliders.length;
    c.enabled = true;
    c._s = 0;
    this.colliders.push(c);
    const r = c.bound;
    this._cellRange(c.x - r, c.z - r, c.x + r, c.z + r, cell => cell.push(c));
    return c;
  }

  addCylinder(x, z, r, y0, y1, surface = 'wood', extra = {}) {
    return this._add({ type: CYL, x, z, r, y0, y1, surface, bound: r, top: y1, ...extra });
  }
  addSphere(x, y, z, r, surface = 'rock', extra = {}) {
    return this._add({ type: SPH, x, y, z, r, surface, bound: r, top: y + r, ...extra });
  }
  // center x,y,z ; half extents hx,hy,hz ; yaw radians
  // slope: metres it climbs per metre of local x, for things that run up a flight of stairs (movement only: give it noRay).
  // ramp: what bodies walk on over the treads, so nobody bobs up a flight; feet, bullets and casings still meet the treads (tread: true).
  // lip: how far a ramp's end height carries on past its ends
  addBox(x, y, z, hx, hy, hz, yaw = 0, surface = 'concrete', extra = {}) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    return this._add({ type: BOX, x, y, z, hx, hy, hz, yaw, c, s, surface, bound: Math.hypot(hx, hz), top: y + hy, walkable: true, ...extra });
  }

  // move a box collider (vehicles): re-bin it in the grid only when it changes cells
  moveBox(c, x, y, z, yaw) {
    const r = c.bound;
    const key = (px, pz) => `${Math.floor((px - r + HALF) / CELL)},${Math.floor((pz - r + HALF) / CELL)},${Math.floor((px + r + HALF) / CELL)},${Math.floor((pz + r + HALF) / CELL)}`;
    const k0 = key(c.x, c.z), k1 = key(x, z);
    if (k0 !== k1) {
      this._cellRange(c.x - r, c.z - r, c.x + r, c.z + r, cell => { const i = cell.indexOf(c); if (i >= 0) cell.splice(i, 1); });
      this._cellRange(x - r, z - r, x + r, z + r, cell => cell.push(c));
    }
    c.x = x; c.y = y; c.z = z; c.yaw = yaw; c.c = Math.cos(yaw); c.s = Math.sin(yaw); c.top = y + c.hy;
  }

  // ----- raycast -----
  raycast(o, d, maxDist, opts = {}) {
    let best = maxDist, hit = null;
    const stamp = ++this.stamp;
    // DDA through XZ cells
    const dx = d.x, dz = d.z;
    let gx = (o.x + HALF) / CELL, gz = (o.z + HALF) / CELL;
    let ci = Math.floor(gx), cj = Math.floor(gz);
    const stepI = dx > 0 ? 1 : -1, stepJ = dz > 0 ? 1 : -1;
    const hl = Math.hypot(dx, dz);
    const tDeltaI = Math.abs(dx) > 1e-9 ? Math.abs(CELL / dx) : 1e9;
    const tDeltaJ = Math.abs(dz) > 1e-9 ? Math.abs(CELL / dz) : 1e9;
    let tMaxI = Math.abs(dx) > 1e-9 ? ((dx > 0 ? (ci + 1 - gx) : (gx - ci)) * CELL) / Math.abs(dx) : 1e9;
    let tMaxJ = Math.abs(dz) > 1e-9 ? ((dz > 0 ? (cj + 1 - gz) : (gz - cj)) * CELL) / Math.abs(dz) : 1e9;
    let tCell = 0;
    const ignore = opts.ignore;
    for (let it = 0; it < 400; it++) {
      if (ci >= 0 && cj >= 0 && ci < GN && cj < GN) {
        const cell = this.cells[cj * GN + ci];
        for (let k = 0; k < cell.length; k++) {
          const c = cell[k];
          if (c._s === stamp || !c.enabled) continue;
          c._s = stamp;
          if (c.noRay || (ignore && ignore(c))) continue; // noRay: blocks movement only (open bracing, see-through)
          const t = this._rayCollider(o, d, c, best);
          if (t >= 0 && t < best) { best = t; hit = c; }
        }
      }
      if (tCell > best || (hl < 1e-6 && it > 0)) break;
      if (tMaxI < tMaxJ) { tCell = tMaxI; tMaxI += tDeltaI; ci += stepI; } else { tCell = tMaxJ; tMaxJ += tDeltaJ; cj += stepJ; }
      if (tCell > best) {
        // still need to process the cell we just entered only if tCell < best
        break;
      }
    }
    let result = null;
    if (hit) {
      const p = new THREE.Vector3().copy(d).multiplyScalar(best).add(o);
      result = { t: best, point: p, normal: this._colliderNormal(hit, p, d), collider: hit, surface: hit.surface };
    }
    if (!opts.noTerrain) {
      const tt = this.rayTerrain(o, d, result ? result.t : maxDist);
      if (tt >= 0) {
        const p = new THREE.Vector3().copy(d).multiplyScalar(tt).add(o);
        const n = this.terrain.normalAt(p.x, p.z, new THREE.Vector3());
        const wl = this.terrain.waterLevelAt(p.x, p.z);
        result = { t: tt, point: p, normal: n, collider: null, surface: wl > p.y - 0.05 ? 'water' : this.terrain.surfaceAt(p.x, p.z) };
      }
    }
    return result;
  }

  rayTerrain(o, d, maxDist) {
    const T = this.terrain;
    let t = 0;
    let prevT = 0;
    let h = o.y - T.heightAt(o.x, o.z);
    if (h < 0) return 0;
    for (let i = 0; i < 600 && t < maxDist; i++) {
      const step = Math.max(0.25, h * 0.5);
      prevT = t;
      t = Math.min(maxDist, t + step);
      const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
      h = y - T.heightAt(x, z);
      if (h < 0) {
        let a = prevT, b = t;
        for (let k = 0; k < 10; k++) {
          const m = (a + b) * 0.5;
          const mh = (o.y + d.y * m) - T.heightAt(o.x + d.x * m, o.z + d.z * m);
          if (mh < 0) b = m; else a = m;
        }
        return (a + b) * 0.5;
      }
      if (t >= maxDist) break;
    }
    return -1;
  }

  _rayCollider(o, d, c, maxT) {
    if (c.type === CYL) {
      const ox = o.x - c.x, oz = o.z - c.z;
      const a = d.x * d.x + d.z * d.z;
      if (a < 1e-10) return -1;
      const b = ox * d.x + oz * d.z;
      // trees: bullets test the real tapered trunk, not the fat movement cylinder
      let R = c.r, t = -1;
      for (let pass = c.rayR0 || c.rayStump ? 0 : 3; pass < 4; pass++) {
        const cc = ox * ox + oz * oz - R * R;
        const disc = b * b - a * cc;
        if (disc < 0) return -1;
        const sq = Math.sqrt(disc);
        t = (-b - sq) / a;
        if (t < 0) t = cc < 0 ? 0 : (-b + sq) / a;
        if (t < 0 || t > maxT) return -1;
        if (pass < 3) {
          const h = Math.max(0, o.y + d.y * t - (c.rayStump ? c.rayStump.y0 : c.rayY0));
          R = c.rayStump ? stumpRayRadius(c.rayStump, h) : treeRayRadius(c, h);
        }
      }
      const y = o.y + d.y * t;
      if (y < c.y0 || y > c.y1) return -1;
      return t;
    }
    if (c.type === SPH && c.rayRock) return rayRockMesh(o, d, c.rayRock, maxT);
    if (c.type === SPH) {
      const ox = o.x - c.x, oy = o.y - c.y, oz = o.z - c.z;
      const b = ox * d.x + oy * d.y + oz * d.z;
      const cc = ox * ox + oy * oy + oz * oz - c.r * c.r;
      const disc = b * b - cc;
      if (disc < 0) return -1;
      let t = -b - Math.sqrt(disc);
      if (t < 0) t = cc < 0 ? 0 : -1;
      return t <= maxT ? t : -1;
    }
    if (c.rayCyl) return rayLogCyl(o, d, c, maxT);
    // BOX: to local
    const px = o.x - c.x, py = o.y - c.y, pz = o.z - c.z;
    const lx = px * c.c - pz * c.s, lz = px * c.s + pz * c.c;
    const dlx = d.x * c.c - d.z * c.s, dlz = d.x * c.s + d.z * c.c;
    let tmin = -1e9, tmax = 1e9;
    const slab = (p, dd, h) => {
      if (Math.abs(dd) < 1e-9) { if (p < -h || p > h) { tmin = 1e9; } return; }
      let t1 = (-h - p) / dd, t2 = (h - p) / dd;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
    };
    slab(lx, dlx, c.hx); slab(py, d.y, c.hy); slab(lz, dlz, c.hz);
    if (tmax < tmin || tmax < 0) return -1;
    const t = tmin >= 0 ? tmin : 0;
    return t <= maxT ? t : -1;
  }

  _colliderNormal(c, p, d) {
    const n = new THREE.Vector3();
    if (c.type === CYL) {
      n.set(p.x - c.x, 0, p.z - c.z).normalize();
    } else if (c.type === SPH && c.rayRock) {
      rockNormal(c.rayRock, p, d, n);
    } else if (c.type === SPH) {
      n.set(p.x - c.x, p.y - c.y, p.z - c.z).normalize();
    } else if (c.rayCyl) {
      const L = c.rayCyl, px = p.x - c.x, py = p.y - c.y, pz = p.z - c.z;
      const u = px * L.ax + py * L.ay + pz * L.az;
      if (Math.abs(u) > L.half - 0.02) n.set(L.ax, L.ay, L.az).multiplyScalar(Math.sign(u));
      else n.set(px - u * L.ax, py - u * L.ay, pz - u * L.az).normalize();
    } else {
      const px = p.x - c.x, py = p.y - c.y, pz = p.z - c.z;
      const lx = px * c.c - pz * c.s, lz = px * c.s + pz * c.c;
      const ax = Math.abs(lx) / c.hx, ay = Math.abs(py) / c.hy, az = Math.abs(lz) / c.hz;
      let nx = 0, ny = 0, nz = 0;
      if (ax > ay && ax > az) nx = Math.sign(lx); else if (ay > az) ny = Math.sign(py); else nz = Math.sign(lz);
      // back to world (inverse rotation)
      n.set(nx * c.c + nz * c.s, ny, -nx * c.s + nz * c.c);
    }
    if (n.dot(d) > 0) n.negate();
    return n;
  }

  segmentBlocked(a, b, opts) {
    const d = new THREE.Vector3().subVectors(b, a);
    const L = d.length();
    if (L < 1e-4) return false;
    d.divideScalar(L);
    const h = this.raycast(a, d, L - 0.05, opts);
    return !!h;
  }

  // ----- movement -----
  forEachNear(x, z, r, fn) {
    const stamp = ++this.stamp;
    this._cellRange(x - r, z - r, x + r, z + r, cell => {
      for (let k = 0; k < cell.length; k++) {
        const c = cell[k];
        if (c._s === stamp || !c.enabled) continue;
        c._s = stamp;
        fn(c);
      }
    });
  }

  // Highest surface under (x,z) that is at most `reach` above feetY.
  groundAt(x, z, feetY, reach = 0.55, radius = 0.25) {
    let g = this.terrain.heightAt(x, z);
    let surf = null, on = null;
    const body = radius >= 0.3; // a person, not a foot, a casing or a dropped gun
    this.forEachNear(x, z, radius + 1, c => {
      let top = -1e9;
      if (c.type === BOX && c.walkable) {
        if (body ? c.tread : c.ramp) return;
        const px = x - c.x, pz = z - c.z;
        const lx = px * c.c - pz * c.s, lz = px * c.s + pz * c.c;
        if (Math.abs(lx) <= c.hx + radius * 0.5 + (c.lip || 0) && Math.abs(lz) <= c.hz + radius * 0.5) top = c.y + c.hy + (c.slope ? c.slope * Math.max(-c.hx, Math.min(c.hx, lx)) : 0);
      } else if (c.type === SPH) {
        const dd = Math.hypot(x - c.x, z - c.z);
        if (dd < c.r * 0.92) top = c.y + Math.sqrt(c.r * c.r - dd * dd);
      } else if (c.type === CYL && c.stand) {
        if (Math.hypot(x - c.x, z - c.z) < c.r + radius * 0.5) top = c.y1;
      }
      if (top > g && top <= feetY + reach) { g = top; surf = c.surface; on = c; }
    });
    return { y: g, surface: surf, ramp: !!on?.ramp, flat: !!on && !on.ramp && on.type !== SPH };
  }

  // Push a vertical capsule (circle in XZ) out of colliders. pos = feet position (mutated).
  // playerClip colliders stop only the player (as Source's player clip brushes do): soldiers keep to their paths and cut corners
  resolve(pos, radius, height, step = 0.5, player = false) {
    const lo = pos.y + step, hi = pos.y + height;
    let pushed = false;
    this.forEachNear(pos.x, pos.z, radius + 2, c => {
      if (c.noBlock || (c.playerClip && !player)) return;
      if (c.type === CYL) {
        if (c.y1 < lo || c.y0 > hi) return;
        const dx = pos.x - c.x, dz = pos.z - c.z, d = Math.hypot(dx, dz), m = c.r + radius;
        if (d < m && d > 1e-5) { pos.x = c.x + dx / d * m; pos.z = c.z + dz / d * m; pushed = true; }
      } else if (c.type === SPH) {
        if (c.y + c.r < lo || c.y - c.r > hi) return;
        const yy = Math.min(Math.max(c.y, lo), hi);
        const rs2 = c.r * c.r - (yy - c.y) * (yy - c.y);
        if (rs2 <= 0) return;
        const rs = Math.sqrt(rs2) * 0.95;
        const dx = pos.x - c.x, dz = pos.z - c.z, d = Math.hypot(dx, dz), m = rs + radius;
        if (d < m && d > 1e-5) { pos.x = c.x + dx / d * m; pos.z = c.z + dz / d * m; pushed = true; }
      } else {
        if (!c.slope && (c.y + c.hy < lo || c.y - c.hy > hi)) return;
        const px = pos.x - c.x, pz = pos.z - c.z;
        let lx = px * c.c - pz * c.s, lz = px * c.s + pz * c.c;
        const cx = Math.max(-c.hx, Math.min(c.hx, lx));
        if (c.slope) { const y = c.y + c.slope * cx; if (y + c.hy < lo || y - c.hy > hi) return; }
        const cz = Math.max(-c.hz, Math.min(c.hz, lz));
        let ex = lx - cx, ez = lz - cz;
        const d = Math.hypot(ex, ez);
        if (d >= radius) return;
        if (d > 1e-5) { lx = cx + ex / d * radius; lz = cz + ez / d * radius; }
        else {
          const penX = c.hx - Math.abs(lx), penZ = c.hz - Math.abs(lz);
          if (penX < penZ) lx = Math.sign(lx || 1) * (c.hx + radius); else lz = Math.sign(lz || 1) * (c.hz + radius);
        }
        pos.x = c.x + lx * c.c + lz * c.s;
        pos.z = c.z - lx * c.s + lz * c.c;
        pushed = true;
      }
    });
    return pushed;
  }

  // Is there any blocking collider overlapping a point volume (used for ceiling checks)
  ceilingAt(x, z, y0, y1, radius) {
    let blocked = false;
    this.forEachNear(x, z, radius + 1, c => {
      if (blocked || c.type !== BOX || c.noBlock || c.slope) return;
      const bot = c.y - c.hy;
      if (bot < y0 || bot > y1) return;
      const px = x - c.x, pz = z - c.z;
      const lx = px * c.c - pz * c.s, lz = px * c.s + pz * c.c;
      if (Math.abs(lx) < c.hx + radius && Math.abs(lz) < c.hz + radius) blocked = true;
    });
    return blocked;
  }
}
