// Natural cover: moss-draped granite boulders (triplanar rock+moss), fallen logs, stumps.
// Also generates lane cover every 15-25m and registers AI cover points.
import * as THREE from 'three';
import { RNG, Simplex, noise } from '../core/noise.js';
import { patchMaterial } from '../render/shared.js';
import { LANES, SITES, polyLength, polyAt, smoothPoly } from './layout.js';

const sx = new Simplex(31);

export function makeBoulderGeometry(seed, detail = 4) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  const sq = 0.55 + (seed % 5) * 0.08;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n1 = sx.noise2(v.x * 1.3 + seed * 3.1, v.z * 1.3 + v.y * 0.7) * 0.22;
    const n2 = sx.noise2(v.x * 3.7 + seed, v.y * 3.7 - seed) * 0.08;
    // faceted granite: quantize lightly
    let r = 1 + n1 + n2;
    r += Math.max(0, sx.noise2(v.x * 0.9 + seed * 7.0, v.z * 0.9) * 0.3);
    v.multiplyScalar(r);
    v.y *= sq;
    if (v.y < -0.15) v.y = -0.15 + (v.y + 0.15) * 0.25; // flat-ish base buried in soil
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

// Boulder triangles (local space) so bullets hit the visible rock surface, not a fitted sphere
function buildRockTris(geo) {
  const p = geo.attributes.position, tris = new Float32Array(p.count * 3);
  let rmax = 0;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    tris[i * 3] = x; tris[i * 3 + 1] = y; tris[i * 3 + 2] = z;
    rmax = Math.max(rmax, Math.hypot(x, y, z));
  }
  return { tris, rmax };
}

function triplanarRockMaterial(tex) {
  const rock = tex.get('granite', 1024), moss = tex.get('moss', 512);
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, color: 0xffffff });
  patchMaterial(mat, {
    key: 'mossyrock', wet: 1,
    uniforms: {
      uRA: { value: rock.map }, uRN: { value: rock.normalMap }, uRO: { value: rock.orm },
      uMA: { value: moss.map }, uMN: { value: moss.normalMap }, uMO: { value: moss.orm },
      uMossAmt: { value: 1.0 },
    },
    vertHook: vs => vs
      .replace('#include <common>', '#include <common>\nvarying vec3 vRW; varying vec3 vRN;')
      .replace('#include <fog_vertex>', `#include <fog_vertex>
        { mat4 mm = modelMatrix;
          #ifdef USE_INSTANCING
            mm = modelMatrix * instanceMatrix;
          #endif
          vRW = (mm * vec4(transformed, 1.0)).xyz; vRN = normalize(mat3(mm) * objectNormal); }`),
    fragHook: fs => fs
      .replace('#include <common>', `#include <common>
        varying vec3 vRW; varying vec3 vRN;
        uniform sampler2D uRA, uRN, uRO, uMA, uMN, uMO; uniform float uMossAmt;
        vec3 rTN; float rR; float rAO;
        vec4 tri(sampler2D t, vec3 p, vec3 w){ return texture2D(t, p.zy) * w.x + texture2D(t, p.xz) * w.y + texture2D(t, p.xy) * w.z; }
        vec3 triN(sampler2D t, vec3 p, vec3 w, vec3 N){
          vec3 nx = texture2D(t, p.zy).xyz * 2.0 - 1.0, ny = texture2D(t, p.xz).xyz * 2.0 - 1.0, nz = texture2D(t, p.xy).xyz * 2.0 - 1.0;
          // whiteout-style reorientation
          nx = vec3(nx.xy + N.zy, abs(nx.z) * N.x); ny = vec3(ny.xy + N.xz, abs(ny.z) * N.y); nz = vec3(nz.xy + N.xy, abs(nz.z) * N.z);
          return normalize(nx.zyx * w.x + ny.xzy * w.y + nz.xyz * w.z);
        }`)
      .replace('#include <map_fragment>', `
        {
          vec3 N = normalize(vRN);
          vec3 w = pow(abs(N), vec3(4.0)); w /= (w.x + w.y + w.z);
          vec3 p = vRW / 3.0;
          vec3 pm = vRW / 1.6;
          vec4 ra = tri(uRA, p, w); vec4 ro = tri(uRO, p, w);
          vec4 ma = tri(uMA, pm, w); vec4 mo = tri(uMO, pm, w);
          float mossN = texture2D(uRA, vRW.xz * 0.07).a;
          float moss = smoothstep(0.62, 0.92, N.y + (mossN - 0.5) * 0.7 + (ma.a - 0.5) * 0.35) * uMossAmt;
          vec3 nr = triN(uRN, p, w, N), nm = triN(uMN, pm, w, N);
          diffuseColor.rgb *= mix(ra.rgb, ma.rgb * 0.75, moss);
          rR = mix(ro.y, mo.y, moss); rAO = mix(ro.x, mo.x, moss);
          rTN = normalize(mix(nr, nm, moss));
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rR;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n normal = normalize((viewMatrix * vec4(rTN, 0.0)).xyz);')
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= rAO;'),
  });
  return mat;
}

export class Props {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.cover = ctx.cover; // shared cover point array
  }

  /** a generator, for the loading screen: src/boot/turns.js */
  *build() {
    const { terrain, physics, tex } = this.ctx;
    const rng = new RNG(4242);
    this.rockMat = triplanarRockMaterial(tex);
    const geos = [], profiles = [];
    for (const i of [0, 1, 2, 3, 4, 5]) { yield; geos.push(makeBoulderGeometry(i + 1, 4)); profiles.push(buildRockTris(geos[i])); }
    const rocks = [];
    const S = this.ctx.sitesExclusion;
    const addRock = (x, z, s, opts = {}) => {
      const y = terrain.heightAt(x, z);
      const gi = opts.g ?? rng.int(0, geos.length - 1);
      const sink = opts.sink ?? 0.25;
      const it = { x, y: y - s * sink, z, s, rot: rng.float(0, 6.28), g: gi };
      rocks.push(it);
      // colliders: main sphere + a squat lower sphere for footprint
      const prof = profiles[gi];
      physics.addSphere(x, it.y + s * 0.05, z, s * 0.82, 'rock', {
        bound: prof.rmax * s + 0.1, // grid cells must cover the whole visible rock, not just the walking sphere
        rayRock: { prof, s, ox: x, oy: it.y, oz: z, c: Math.cos(it.rot), sn: Math.sin(it.rot) },
      });
      if (s > 0.9) this._coverAround(x, z, s * 0.9 + 0.55, s * 0.7, 'rock');
      return it;
    };
    // lane cover: every 15-25m, alternating sides
    for (const key of Object.keys(LANES)) {
      const path = smoothPoly(LANES[key].path, 4);
      const L = polyLength(path);
      let s = 12, side = 1;
      while (s < L - 10) {
        const p = polyAt(path, s);
        const nx = -p.tz, nz = p.tx;
        const off = rng.float(key === 'road' ? 5.2 : 3.2, key === 'road' ? 8 : 6) * side;
        const x = p.x + nx * off, z = p.z + nz * off;
        if (!S(x, z, -4) && terrain.creekDist(x, z) > 3.5) {
          if (rng.chance(0.62)) addRock(x, z, rng.float(1.0, 1.7));
          else this._addLog(x, z, Math.atan2(p.tz, p.tx) + rng.float(-0.5, 0.5), rng.float(5, 9), rng.float(0.38, 0.55), rng);
        }
        side = -side;
        s += rng.float(15, 25);
      }
    }
    yield;
    // forest boulders in clusters
    for (let k = 0; k < this.ctx.quality.boulders; k++) {
      const cx = rng.float(-205, 205), cz = rng.float(-205, 205);
      if (S(cx, cz, 2) || terrain.roadDist(cx, cz) < 6) continue;
      const n = rng.int(1, 4);
      for (let i = 0; i < n; i++) {
        const x = cx + rng.float(-4, 4), z = cz + rng.float(-4, 4);
        if (terrain.roadDist(x, z) < 5 || S(x, z, 0)) continue;
        addRock(x, z, rng.float(0.5, 2.2) * (i === 0 ? 1.3 : 0.8));
      }
    }
    yield;
    // creek stones
    for (let k = 0; k < 160; k++) {
      const pts = terrain.creekPts;
      const p = pts[rng.int(0, pts.length - 1)];
      const x = p[0] + rng.float(-5, 5), z = p[1] + rng.float(-5, 5);
      if (Math.abs(x) > 210 || Math.abs(z) > 210 || S(x, z, -8)) continue;
      addRock(x, z, rng.float(0.3, 1.1), { sink: 0.35 });
    }
    // insertion overlook: dramatic mossy outcrop
    const ins = SITES.insertion;
    [[-5, -3, 2.6], [5, -4, 2.2], [7, 3, 3.0], [-7, 4, 2.4], [0, -8, 1.6], [9, -1, 1.5]].forEach(([dx, dz, s]) => addRock(ins.x + dx, ins.z + dz, s, { sink: 0.35 }));
    this._addLog(ins.x - 2, ins.z - 5.5, 0.2, 7, 0.55, rng);

    yield;
    // instanced boulders
    const buckets = geos.map(() => []);
    rocks.forEach(r => buckets[r.g].push(r));
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pp = new THREE.Vector3();
    buckets.forEach((list, gi) => {
      if (!list.length) return;
      const im = new THREE.InstancedMesh(geos[gi], this.rockMat, list.length);
      list.forEach((r, i) => {
        q.setFromEuler(new THREE.Euler(0, r.rot, 0)); sc.setScalar(r.s); pp.set(r.x, r.y, r.z);
        im.setMatrixAt(i, m4.compose(pp, q, sc));
      });
      im.castShadow = true; im.receiveShadow = true;
      im.computeBoundingSphere();
      this.group.add(im);
    });
    this.rocks = rocks;

    yield 'fallen logs';
    // scattered logs & stumps
    for (let k = 0; k < this.ctx.quality.logs; k++) {
      const x = rng.float(-205, 205), z = rng.float(-205, 205);
      if (S(x, z, 0) || terrain.roadDist(x, z) < 7 || terrain.creekDist(x, z) < 5 || terrain.trailDist(x, z) < 2.5) continue;
      this._addLog(x, z, rng.float(0, Math.PI), rng.float(6, 15), rng.float(0.35, 0.75), rng);
    }
    yield; this._buildLogs();
    yield 'stumps'; this._buildStumps(rng);
    return this.group;
  }

  _coverAround(x, z, r, h, surface) {
    for (let a = 0; a < 6; a++) {
      const ang = (a / 6) * Math.PI * 2;
      this.cover.push({ x: x + Math.cos(ang) * r, z: z + Math.sin(ang) * r, ox: x, oz: z, h, surface, taken: null });
    }
  }

  _addLog(x, z, yaw, len, rad, rng) {
    if (!this.logs) this.logs = [];
    const { terrain, physics } = this.ctx;
    const dx = Math.cos(yaw) * len * 0.5, dz = Math.sin(yaw) * len * 0.5;
    const ya = terrain.heightAt(x - dx, z - dz), yb = terrain.heightAt(x + dx, z + dz);
    const pitch = Math.atan2(yb - ya, len);
    const y = (ya + yb) * 0.5 + rad * 0.75;
    this.logs.push({ x, y, z, yaw, len, rad, pitch, moss: rng.float(0.6, 1.0) });
    // three.js yaw for box: rotation.y = -yaw aligns local x with (cos yaw, sin yaw)
    physics.addBox(x, y, z, len * 0.5, rad * 0.95, rad * 0.95, -yaw, 'wood', { walkable: true, log: true, rayCyl: { rad, half: len * 0.5, ax: Math.cos(pitch) * Math.cos(yaw), ay: Math.sin(pitch), az: Math.cos(pitch) * Math.sin(yaw) } });
    const nx = -Math.sin(yaw), nz = Math.cos(yaw);
    for (let s = -1; s <= 1; s += 1) for (const side of [-1, 1]) {
      this.cover.push({ x: x + Math.cos(yaw) * s * len * 0.3 + nx * side * (rad + 0.6), z: z + Math.sin(yaw) * s * len * 0.3 + nz * side * (rad + 0.6), ox: x, oz: z, h: rad * 1.6, surface: 'wood', taken: null });
    }
  }

  _buildLogs() {
    const { tex } = this.ctx;
    const bark = tex.get('barkDead', 512);
    const moss = tex.get('moss', 512);
    const geo = new THREE.CylinderGeometry(1, 1, 1, 14, 6, false);
    geo.rotateZ(Math.PI / 2); // along x
    // jagged broken ends
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      if (Math.abs(x) > 0.49) p.setX(i, x + sx.noise2(p.getY(i) * 5, p.getZ(i) * 5) * 0.05);
    }
    geo.computeVertexNormals();
    const uv = geo.attributes.uv;
    const mat = new THREE.MeshStandardMaterial({ map: bark.map, normalMap: bark.normalMap, roughnessMap: bark.orm, roughness: 1, metalness: 0, color: 0xe0d8d0 });
    patchMaterial(mat, {
      key: 'log', wet: 1, uniforms: { uMA: { value: moss.map } },
      vertHook: vs => vs.replace('#include <common>', '#include <common>\nvarying vec3 vLN;')
        .replace('#include <fog_vertex>', `#include <fog_vertex>
          { mat4 mm = modelMatrix;
            #ifdef USE_INSTANCING
              mm = modelMatrix * instanceMatrix;
            #endif
            vLN = normalize(mat3(mm) * objectNormal); }`),
      fragHook: fs => fs.replace('#include <common>', '#include <common>\nvarying vec3 vLN; uniform sampler2D uMA;')
        .replace('#include <map_fragment>', `#include <map_fragment>
          { float m = smoothstep(0.35, 0.8, normalize(vLN).y + (texture2D(uMA, vMapUv * 3.0).g - 0.2));
            diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(uMA, vMapUv * 2.0).rgb, m * 0.9); }`),
    });
    void uv;
    const im = new THREE.InstancedMesh(geo, mat, this.logs.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pp = new THREE.Vector3();
    this.logs.forEach((l, i) => {
      q.setFromEuler(new THREE.Euler(0, -l.yaw, l.pitch, 'YXZ'));
      sc.set(l.len, l.rad, l.rad); pp.set(l.x, l.y, l.z);
      im.setMatrixAt(i, m4.compose(pp, q, sc));
    });
    // stretch bark UVs along the log
    const uvA = geo.attributes.uv;
    for (let i = 0; i < uvA.count; i++) uvA.setXY(i, uvA.getX(i) * 3, uvA.getY(i) * 4);
    im.castShadow = true; im.receiveShadow = true;
    im.computeBoundingSphere();
    this.group.add(im);
  }

  _buildStumps(rng) {
    const { terrain, physics, tex } = this.ctx;
    const bark = tex.get('barkDead', 512);
    const geo = new THREE.CylinderGeometry(0.5, 0.62, 1, 12, 1);
    geo.translate(0, 0.5, 0);
    const mat = patchMaterial(new THREE.MeshStandardMaterial({ map: bark.map, normalMap: bark.normalMap, roughness: 0.95, metalness: 0, color: 0xe0d8d0 }), { key: 'stump', wet: 1 });
    const items = [];
    const S = this.ctx.sitesExclusion;
    for (let k = 0; k < this.ctx.quality.stumps; k++) {
      const x = rng.float(-205, 205), z = rng.float(-205, 205);
      // stumps cluster near the logging road (old clear-cut)
      const rd = terrain.roadDist(x, z);
      if (rd < 6 || rd > 45 || S(x, z, 0) || terrain.creekDist(x, z) < 5) continue;
      const s = rng.float(0.6, 1.4), h = rng.float(0.5, 1.3);
      const y = terrain.heightAt(x, z);
      items.push({ x, y: y - 0.1, z, s, h, rot: rng.float(0, 6.28) });
      physics.addCylinder(x, z, 0.55 * s, y - 0.5, y - 0.1 + h, 'wood', { stand: true, rayStump: { rb: 0.62 * s, rt: 0.5 * s, y0: y - 0.1, h } });
    }
    const im = new THREE.InstancedMesh(geo, mat, items.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pp = new THREE.Vector3();
    items.forEach((it, i) => { q.setFromEuler(new THREE.Euler(0, it.rot, 0)); sc.set(it.s, it.h, it.s); pp.set(it.x, it.y, it.z); im.setMatrixAt(i, m4.compose(pp, q, sc)); });
    im.castShadow = true; im.receiveShadow = true;
    im.computeBoundingSphere();
    this.group.add(im);
  }
}
void noise;
