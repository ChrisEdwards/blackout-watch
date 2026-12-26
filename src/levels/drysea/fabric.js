// Cloth in the wind: the garnish nets (simulated) and the canvas of tents (billowing in the vertex shader).
// Why it is built this way, with sources: .claude/skills/cloth-and-nets/SKILL.md
import * as THREE from 'three';
import { U, patchMaterial } from '../../render/shared.js';

const hash = (x, y, k) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(k, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1; };
function noise(x, y, k) {
  const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b);
  const p = hash(i, j, k), q = hash(i + 1, j, k), r = hash(i, j + 1, k), s = hash(i + 1, j + 1, k); return p + (q - p) * u + (r - p) * v + (p - q - r + s) * u * v;
}

/** The air near the ground: the level's wind with frozen eddies of three sizes riding downwind on it (Taylor 1938), so a gust
 *  reaches one end of a net before the other. One field for every sheet; tick it once a frame. */
export class WindField {
  constructor(shelter = 0.62) { this.shelter = shelter; this.ride = 0; this.t = 0; this.dir = { x: 1, y: 0 }; this.speed = 0; this.rough = 0; }
  tick(dt, weather) { this.t += dt; this.dir = weather.windDir; this.speed = weather.windSpeed() * this.shelter; this.rough = 0.55 + 0.35 * Math.min(1, weather.windStrength); this.ride += this.speed * dt; }
  at(x, y, z, out) {
    const d = this.dir, s = x * d.x + z * d.y - this.ride, c = z * d.x - x * d.y, r = this.rough, S = this.speed;
    const a = noise(s / 8, c / 6, 1), b = noise(s / 2.6, c / 1.9, 2), e = noise(s / 0.95 + this.t * 0.4, c / 0.8, 3), v = noise(s / 3.4, c / 2.4, 4), w = noise(s / 4.2, c / 3.1, 5);
    const along = S * Math.max(0.05, 1 + r * (0.75 * a + 0.55 * b + 0.3 * e)), side = S * r * (0.45 * w + 0.25 * e); let ox = d.x * along - d.y * side, oy = S * r * (0.42 * v + 0.28 * b), oz = d.y * along + d.x * side;
    const p = U.uPush.value; if (p.w > 0) { const px = x - p.x, pz = z - p.z, l = Math.hypot(px, pz) + 0.01; if (l < 22) { const k = p.w * (1 - l / 22) * 13; ox += px / l * k; oz += pz / l * k; oy -= k * 0.45; } } // rotor wash
    out[0] = ox; out[1] = oy; out[2] = oz;
  }
}

const H = 1 / 180; // short steps with one or two passes each beat many passes on long steps
/** A hung sheet, w x d about `origin`. pins: [x, z, y, radius] held where the poles are. slack: cloth per metre of span */
export class ClothSheet {
  constructor({ w, d, origin, pins, slack = 1.03, cell = 0.3, mass = 0.32, solidity = 0.30, material, depth }) {
    const nx = this.nx = Math.round(w / cell) + 1, nz = this.nz = Math.round(d / cell) + 1, n = this.n = nx * nz; this.o = origin; this.k = 0.5 * 1.2 * solidity * 1.6 / mass; this.acc = 0; this.idle = 0;
    const p = this.p = new Float32Array(n * 3), uv = new Float32Array(n * 2), edge = new Float32Array(n), idx = []; this.v = new Float32Array(n * 3); this.q = new Float32Array(n * 3); this.wind = new Float32Array(n * 3); this.nor = new Float32Array(n * 3); this.fix = new Uint8Array(n);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i, x = (i / (nx - 1) - 0.5) * w, z = (j / (nz - 1) - 0.5) * d; let sum = 0, y = 0;
      for (const [a, b, h, r] of pins) { const l = Math.hypot(x - a, z - b), g = 1 / (0.05 + l * l); sum += g; y += h * g; if (l <= r) { this.fix[k] = 1; y = h; sum = 1; break; } }
      p[k * 3] = x; p[k * 3 + 1] = y / sum - (this.fix[k] ? 0 : 0.25); p[k * 3 + 2] = z; uv[k * 2] = x / 1.3; uv[k * 2 + 1] = z / 1.3; edge[k] = Math.min(w / 2 - Math.abs(x), d / 2 - Math.abs(z));
      if (i < nx - 1 && j < nz - 1) idx.push(k, k + nx, k + 1, k + 1, k + nx, k + nx + 1);
    }
    // knotted net: stiff along the cords, limp on the bias, next to no resistance to bending
    const A = [], hx = w / (nx - 1) * slack, hz = d / (nz - 1) * slack, link = (a, b, l, s) => { const wa = this.fix[a] ? 0 : 1, wb = this.fix[b] ? 0 : 1; if (wa + wb) A.push(a * 3, b * 3, l, s * wa / (wa + wb), s * wb / (wa + wb)); };
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; if (i < nx - 1) link(k, k + 1, hx, 1); if (j < nz - 1) link(k, k + nx, hz, 1);
      if (i < nx - 1 && j < nz - 1) { const l = Math.hypot(hx, hz); link(k, k + nx + 1, l, 0.10); link(k + 1, k + nx, l, 0.10); } if (i < nx - 2) link(k, k + 2, hx * 2, 0.02); if (j < nz - 2) link(k, k + nx * 2, hz * 2, 0.02); }
    this.links = new Float64Array(A);
    const g = new THREE.BufferGeometry(); this.pa = new THREE.BufferAttribute(p, 3).setUsage(THREE.DynamicDrawUsage); this.na = new THREE.BufferAttribute(this.nor, 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pa); g.setAttribute('normal', this.na); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('aEdge', new THREE.BufferAttribute(edge, 1)); g.setIndex(idx);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, -0.5, 0), Math.hypot(w, d) / 2 + 1.5);
    const m = this.mesh = new THREE.Mesh(g, material); m.position.copy(origin); m.castShadow = m.receiveShadow = true; m.customDepthMaterial = depth; m.name = 'net';
    this.normals(); for (let i = 0; i < 260; i++) this.step(0.97);                        // hang it before anyone looks
    this.normals(); this.v.fill(0);
  }
  normals() {
    const { nx, nz, p, nor } = this;
    for (let j = 0, k = 0; j < nz; j++) for (let i = 0; i < nx; i++, k++) {
      const l = (i ? k - 1 : k) * 3, r = (i < nx - 1 ? k + 1 : k) * 3, u = (j ? k - nx : k) * 3, d = (j < nz - 1 ? k + nx : k) * 3;
      const ax = p[r] - p[l], ay = p[r + 1] - p[l + 1], az = p[r + 2] - p[l + 2], bx = p[d] - p[u], by = p[d + 1] - p[u + 1], bz = p[d + 2] - p[u + 2];
      const x = by * az - bz * ay, y = bz * ax - bx * az, z = bx * ay - by * ax, s = 1 / (Math.sqrt(x * x + y * y + z * z) || 1); nor[k * 3] = x * s; nor[k * 3 + 1] = y * s; nor[k * 3 + 2] = z * s;
    }
  }
  step(keep) {
    const { n, p, q, v, wind: W, nor: N, fix, links: A, k: K } = this;
    for (let i = 0, a = 0; i < n; i++, a += 3) {
      if (fix[i]) continue;
      // pressure on the face it turns to the wind, and a little drag along it; moving with the air relieves both
      const rx = W[a] - v[a], ry = W[a + 1] - v[a + 1], rz = W[a + 2] - v[a + 2], vn = rx * N[a] + ry * N[a + 1] + rz * N[a + 2], f = K * Math.abs(vn) * vn * H, t = K * 0.07 * Math.sqrt(rx * rx + ry * ry + rz * rz) * H;
      v[a] = (v[a] + f * N[a] + t * rx) * keep; v[a + 1] = (v[a + 1] + f * N[a + 1] + t * ry - 9.81 * H) * keep; v[a + 2] = (v[a + 2] + f * N[a + 2] + t * rz) * keep;
      q[a] = p[a]; q[a + 1] = p[a + 1]; q[a + 2] = p[a + 2]; p[a] += v[a] * H; p[a + 1] += v[a + 1] * H; p[a + 2] += v[a + 2] * H;
    }
    for (let pass = 0; pass < 2; pass++) for (let c = 0; c < A.length; c += 5) {
      const a = A[c], b = A[c + 1], x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2], l = Math.sqrt(x * x + y * y + z * z), e = (l - A[c + 2]) / l, s = e < 0 ? e * 0.12 : e, u = s * A[c + 3], w = s * A[c + 4]; // cords pull, they hardly push
      p[a] += x * u; p[a + 1] += y * u; p[a + 2] += z * u; p[b] -= x * w; p[b + 1] -= y * w; p[b + 2] -= z * w;
    }
    for (let i = 0, a = 0; i < n; i++, a += 3) if (!fix[i]) { v[a] = (p[a] - q[a]) / H; v[a + 1] = (p[a + 1] - q[a + 1]) / H; v[a + 2] = (p[a + 2] - q[a + 2]) / H; }
  }
  update(dt, field, eye) {
    const far = Math.hypot(eye.x - this.o.x, eye.z - this.o.z); if (far > 130) return;     // a few pixels tall: let it hang
    this.acc = Math.min(this.acc + dt, 0.05); if (this.acc < H || (far > 55 && this.acc < 0.03)) return;
    const { n, p, wind, o } = this, w = [0, 0, 0]; for (let i = 0, a = 0; i < n; i++, a += 3) { field.at(p[a] + o.x, p[a + 1] + o.y, p[a + 2] + o.z, w); wind[a] = w[0]; wind[a + 1] = w[1]; wind[a + 2] = w[2]; }
    while (this.acc >= H) { this.step(0.9992); this.acc -= H; }
    this.normals(); this.pa.needsUpdate = this.na.needsUpdate = true;
  }
}

// light coming through: thin cloth between you and the sun glows with its own colour
const THROUGH = k => fs => fs.replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>
  #if NUM_DIR_LIGHTS > 0
    reflectedLight.directDiffuse += max(0.0, dot(-geometryNormal, directLight.direction)) * directLight.color * diffuseColor.rgb * diffuseColor.rgb * ${k.toFixed(2)} * RECIPROCAL_PI;
  #endif`);

export function netMaterials(tex) {
  const s = tex.get('garnish', 1024); for (const t of [s.map, s.normalMap, s.orm]) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  const m = new THREE.MeshStandardMaterial({ map: s.map, normalMap: s.normalMap, aoMap: s.orm, side: THREE.DoubleSide, roughness: 0.95, metalness: 0, alphaTest: 0.45, alphaToCoverage: true });
  patchMaterial(m, { key: 'garnish', wet: 0,
    vertHook: vs => vs.replace('#include <common>', '#include <common>\nattribute float aEdge; varying float vEdge;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvEdge = aEdge;'),
    fragHook: fs => THROUGH(1.5)(fs).replace('#include <common>', '#include <common>\nvarying float vEdge;').replace('#include <map_fragment>', `#include <map_fragment>
      { // averaged holes would eat the net away in the distance: give back the cover each mip loses. The hem hangs in rags
        vec2 ts = vMapUv * 1024.0; float mip = max(0.0, 0.5 * log2(max(dot(dFdx(ts), dFdx(ts)), dot(dFdy(ts), dFdy(ts))))); diffuseColor.a *= 1.0 + mip * 0.22;
        float rag = 0.02 + 0.34 * pow(0.5 + 0.5 * sin(vMapUv.x * 9.1 + sin(vMapUv.y * 7.3) * 2.0) * sin(vMapUv.y * 8.3 + 1.0 + sin(vMapUv.x * 5.9) * 2.0), 2.0); diffuseColor.a *= smoothstep(rag - 0.05, rag + 0.02, vEdge); }`) });
  // the sun comes through in flecks. At shadow-map scale the holes average away to solid, so read a sharper mip and open the gaps up
  const depth = new THREE.MeshDepthMaterial({ map: s.map, alphaTest: 0.5, side: THREE.DoubleSide });
  depth.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `diffuseColor.a = textureLod(map, vMapUv, 4.0).a;
    { vec2 q = vMapUv * vec2(21.0, 19.0); q += 1.3 * sin(q.yx * 0.63 + 1.0); diffuseColor.a -= 0.75 * smoothstep(0.10, 0.45, sin(q.x) * sin(q.y)); }`); };
  depth.customProgramCacheKey = () => 'garnishDepth'; return { net: m, depth };
}

// Canvas on a frame: it can't stream, so each panel is a drum skin. Windward panels are pushed in and drum, lee and roof panels
// are sucked out, and ripples run downwind across them. aSway = (how far this point may move, 1 at a loose hem)
const BILLOW = vs => vs.replace('#include <common>', '#include <common>\nattribute vec2 aSway; varying vec2 vSway;')
  .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
    float bAmt; { vSway = aSway; vec3 bp = (modelMatrix * vec4(position, 1.0)).xyz; float s = dot(bp.xz, uWindDir), c = dot(bp.xz, vec2(-uWindDir.y, uWindDir.x)), W = min(uWindStrength, 1.6);
      float face = dot(objectNormal.xz, uWindDir), hold = face < 0.0 ? face * 1.1 : 0.35 + 0.25 * objectNormal.y;                    // pressure or suction
      float gust = 0.55 + 0.45 * sin(uTime * 0.9 - s * 0.35 + sin(uTime * 0.37) * 2.0), p1 = s * 3.1 - uTime * (5.0 + 4.0 * W) + sin(c * 1.7 + uTime * 0.8), p2 = s * 7.3 + c * 2.1 - uTime * (13.0 + 8.0 * W);
      float hem = aSway.y * W * (0.05 * sin(p2 * 1.3 + bp.y * 6.0) + 0.05 * sin(p1 * 1.9 - bp.y * 4.0));
      bAmt = aSway.x * W * (hold * gust * 0.13 + 0.026 * sin(p1) * (0.5 + gust) + 0.007 * sin(p2) * gust) + hem;
      float slope = aSway.x * W * (0.08 * cos(p1) * (0.5 + gust) + 0.05 * cos(p2) * gust); objectNormal = normalize(objectNormal - vec3(uWindDir.x, 0.0, uWindDir.y) * slope); }`)
  .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += normal * bAmt;');
export function duckMaterial(tex) {
  const s = tex.get('duck', 1024), m = new THREE.MeshStandardMaterial({ map: s.map, normalMap: s.normalMap, roughness: 0.92, metalness: 0, aoMap: s.orm, vertexColors: true, side: THREE.DoubleSide, normalScale: new THREE.Vector2(1.3, 1.3) });
  patchMaterial(m, { key: 'duck', wet: 0, vertHook: BILLOW, fragHook: THROUGH(0.7) });
  const depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  depth.onBeforeCompile = sh => { Object.assign(sh.uniforms, U); sh.vertexShader = BILLOW(sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime, uWindStrength; uniform vec2 uWindDir;').replace('#include <beginnormal_vertex>', '').replace('#include <begin_vertex>', '#include <beginnormal_vertex>\n#include <begin_vertex>')); };
  depth.customProgramCacheKey = () => 'duckDepth'; return { canvas: m, depth };
}
