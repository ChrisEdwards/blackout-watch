// The construction kit every Karasu structure is built with: weathered ship's plate, slabs with openings, walls with
// doors, stairs, rails, lamps. Adds to Mission 01's Structures (sandbags, crates, containers), so the two share helpers.
import * as THREE from 'three';
import { Structures, buildMaterials } from '../../world/structures.js';
import { KitBatch, kitMaterial, member, cable, projUV, rbox } from '../../world/buildingKit.js';
import { Batcher, cylGeo, makeGlow } from '../../world/kit.js';
import { RNG } from '../../core/noise.js';
import { patchMaterial } from '../../render/shared.js';
import { STORM_U } from './storm.js';
import { Sandbags } from '../../world/sandbags.js';
import { ClothSheet, WindField, netMaterials } from './fabric.js';

export const v3 = (x, y, z) => new THREE.Vector3(x, y, z);
const BOX = new Map();
function ubox(w, h, d) { // world-scaled box, cached by size
  const k = `${w.toFixed(3)},${h.toFixed(3)},${d.toFixed(3)}`;
  if (!BOX.has(k)) BOX.set(k, projUV(new THREE.BoxGeometry(w, h, d), 3));
  return BOX.get(k);
}

const NOISE = /* glsl */`
float sH(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float sN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(sH(i), sH(i+vec2(1,0)), f.x), mix(sH(i+vec2(0,1)), sH(i+vec2(1,1)), f.x), f.y); }
float sF(vec2 p){ return sN(p)*0.5 + sN(p*2.1+3.1)*0.27 + sN(p*4.3+7.7)*0.15 + sN(p*9.1+1.3)*0.08; }`;

/** Ship's plate, built up the way it fails: pitted scale; an orange stain creeping out under the paint; a rim of red-lead
 *  primer; then the paint itself (vertex colour), which has thickness and lets go in angular flakes; runs of rust water below.
 *  Where it fails is read from the `paintWear` map: broad clouds decide where, flakes decide the edge. rust 0..1.
 *  wall: big flat plating, so it also gets welded seams, dishing between stiffeners, corrosion at the foot and the ship's
 *  two-tone interior. hull: { holes } eats the plate away from a distance field and paints the bands. */
export function plateMaterial(tex, key, { rust = 0.4, hull = null, wall = false, side = THREE.FrontSide } = {}) {
  const p = tex.get('shipPaint', 1024), r = tex.get('scaleRust', 1024), w = tex.get('paintWear', 1024), T = 0.93 - rust * 0.62;
  const m = new THREE.MeshStandardMaterial({ map: p.map, normalMap: p.normalMap, roughness: 1, metalness: 0, vertexColors: true, side });
  return patchMaterial(m, {
    key: 'plate' + key, wet: 0,
    uniforms: { uRustMap: { value: r.map }, uRustN: { value: r.normalMap }, uWear: { value: w.orm }, uHoles: { value: hull?.holes ?? null }, ...STORM_U },
    fragHook: fs => fs
      .replace('#include <common>', `#include <common>\n${NOISE}
uniform sampler2D uRustMap, uRustN, uWear, uHoles; uniform float uSand; float pRust, pSand, pDado; vec2 pBump;
float cloud(vec2 q){ return texture2D(uWear, q / 11.0).b * 0.60 + texture2D(uWear, q.yx / 4.1 + 0.37).b * 0.40; }`)
      .replace('#include <color_fragment>', `
        vec3 wp = vFogWorld, gN = normalize(cross(dFdx(wp), dFdy(wp)));
        float vert = 1.0 - smoothstep(0.35, 0.7, abs(gN.y)), along = abs(gN.x) > abs(gN.z) ? wp.z : wp.x;
        vec2 fp = vert > 0.5 ? vec2(along, wp.y) : wp.xz;
        vec3 paint = vColor.rgb; float extra = 0.0, relief = 0.0, grime = 0.0; pDado = 0.0;
        ${hull ? `
        vec2 hm = vMapUv * 3.0;                                       // metres along and up the plating
        vec4 hd = texture2D(uHoles, vec2((hm.x + 64.0) / 68.6, (hm.y + 1.0) / 11.4));
        float sd = ((vColor.b > 0.5 ? hd.r : hd.g) - 0.5) * 2.0 + (sN(hm * 9.0) - 0.5) * 0.10 + (sN(hm * 27.0) - 0.5) * 0.04;
        if (sd < 0.0) discard;
        extra = smoothstep(0.55, 0.0, sd) * 0.5;
        paint = hm.y < 3.5 ? vec3(0.36, 0.105, 0.07) : vec3(0.085, 0.135, 0.165); if (abs(hm.y - 3.55) < 0.07) paint = vec3(0.72, 0.70, 0.64);
        if (hm.y > 9.05) paint = vec3(0.62, 0.60, 0.55);
        float sdx = min(abs(fract(hm.y / 1.8) - 0.5) * 1.8, abs(fract(hm.x / 6.0 + step(0.5, fract(hm.y / 3.6)) * 0.5) - 0.5) * 6.0);
        extra += exp(-sdx * 16.0) * 0.10; relief += exp(-sdx * sdx * 4500.0) * 0.006;` : ''}
        ${wall ? `
        float fl = wp.y < 4.86 ? 1.0 : wp.y < 8.86 ? 5.0 : wp.y < 12.06 ? 9.0 : wp.y < 15.26 ? 12.2 : 15.4, up = wp.y - fl, top = (fl < 9.0 ? 3.88 : 3.05) - up;
        vec3 ip = wp + gN * 0.3; float aboard = step(-58.0, ip.x) * step(ip.x, 3.0) * step(-78.0, ip.z) * step(ip.z, -62.0) * step(0.9, wp.y) * step(wp.y, 18.5);
        float inHouse = aboard * step(ip.x, -36.0) * step(-55.0, ip.x) * step(-76.5, ip.z) * step(ip.z, -63.5) * step(9.0, wp.y) * step(ip.y, 18.3);
        inHouse = max(inHouse, step(-55.0, ip.x) * step(ip.x, -50.0) * step(-76.5, ip.z) * step(ip.z, -63.5) * step(5.0, wp.y) * step(wp.y, 9.0));
        // plates about 2.2 m wide, butt welded; the stiffeners behind them print through as a shallow dish every 0.73 m
        float sdx = abs(fract(along / 2.2 + 0.31) - 0.5) * 2.2, sdy = abs(up - 2.32); sdx = vert > 0.5 ? min(sdx, sdy) : min(sdx, abs(fract(wp.z / 2.6) - 0.5) * 2.6);
        float dish = 0.5 - 0.5 * cos(along / 0.7333 * 6.2832); relief += dish * 0.0035 * (0.4 + texture2D(uWear, fp / 17.0).b) + exp(-sdx * sdx * 9000.0) * 0.0035 * (0.8 + 0.3 * sin((vert > 0.5 && sdy > sdx ? wp.y : along) * 420.0));
        extra += exp(-sdx * 18.0) * 0.09 + (1.0 - dish) * 0.02;
        float foot = exp(-max(up, 0.0) * 5.5) * vert * aboard; extra += foot * 0.20 + exp(-max(top, 0.0) * 7.0) * vert * aboard * 0.07; grime = max(foot * 0.8, exp(-max(top, 0.0) * 9.0) * vert * aboard * 0.5);
        if (gN.y < -0.5) extra -= 0.05;
        // below the rail the paint is darker, so boots and shoulders don't show; a black line divides them
        pDado = inHouse * vert; float dl = up - 1.18;
        paint = mix(paint, vec3(0.115, 0.175, 0.150), pDado * step(dl, 0.0)); paint = mix(paint, vec3(0.03, 0.032, 0.03), pDado * step(abs(dl - 0.02), 0.022));` : ''}
        // a few squares were touched up from another tin
        vec2 tc = fp / vec2(1.7, 1.15) + 3.0 + (cloud(fp * 3.0) - 0.5) * 0.10, ti = floor(tc); paint *= 1.0 + (sH(ti) - 0.5) * 0.26 * step(0.80, sH(ti + 5.0));
        float where = cloud(fp * vec2(1.0, vert > 0.5 ? 0.72 : 1.0)) + extra, above = cloud((fp + vec2(0.0, 0.55)) * vec2(1.0, 0.72)) + extra * 0.6;
        #define FLAKE(uv) ((texture2D(uWear, uv).r - 0.5) * 0.46 + (texture2D(uWear, (uv) * 3.7 + 0.21).r - 0.5) * 0.20)
        float amt = where + FLAKE(vMapUv), ax = where + FLAKE(vMapUv + dFdx(vMapUv)), ay = where + FLAKE(vMapUv + dFdy(vMapUv));
        const float T = ${T.toFixed(3)}; float w0 = 0.012 + fwidth(where) * 0.5;
        #define BARE(a) smoothstep(T - w0, T + w0, a)
        pRust = BARE(amt); pBump = vec2(BARE(ax) - pRust, BARE(ay) - pRust) * -0.0022 + vec2(dFdx(relief), dFdy(relief));
        // paint: chalked, grimy, stained from beneath, then the primer rim
        float dirt = cloud(fp * 1.7 + 20.0), drips = texture2D(uWear, vec2(along / 2.3, wp.y / 7.0)).g;
        vec3 col = diffuseColor.rgb * paint * (0.90 + 0.24 * (dirt - 0.4)); col *= 1.0 - grime * (0.35 + 0.4 * dirt);
        float stain = smoothstep(T - 0.17, T, amt); col *= mix(vec3(1.0), vec3(0.80, 0.56, 0.36), stain * stain * 0.75);
        float runs = vert * smoothstep(T - 0.17, T + 0.06, above) * smoothstep(0.46, 0.86, drips); col = mix(col, col * vec3(0.62, 0.36, 0.20) + vec3(0.030, 0.012, 0.004), runs * 0.8);
        col = mix(col, vec3(0.27, 0.095, 0.055), smoothstep(T - 0.030, T - 0.016, amt) * smoothstep(0.35, 0.6, texture2D(uWear, vMapUv * 2.3).b) * 0.85);
        // scale: fresh and orange at the rim, old and dark in the middle
        vec3 rc = texture2D(uRustMap, vMapUv * 1.3).rgb; float deep = smoothstep(T, T + 0.20, amt);
        rc *= 0.45 + texture2D(uRustMap, vMapUv * 5.3 + 0.4).r * 4.2;                                  // grit close to
        rc *= mix(vec3(1.75, 1.35, 0.95), mix(vec3(0.78, 0.80, 0.86), vec3(1.35, 1.15, 0.9), smoothstep(0.40, 0.62, cloud(fp * 2.6 + 5.0))), deep);
        diffuseColor.rgb = mix(col, rc, pRust);
        pSand = smoothstep(0.6, 0.95, gN.y) * smoothstep(0.42, 0.62, cloud(wp.xz * 1.3 + 9.0) + (texture2D(uWear, wp.xz / 1.9).r - 0.5) * 0.12);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.46, 0.33, 0.20) * (0.85 + 0.3 * sN(wp.xz * 40.0)), pSand * 0.85); pBump *= 1.0 - pSand;`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = mix(mix(${wall ? 'mix(0.66, 0.46, pDado)' : '0.62'} + 0.16 * (cloud(fp * 2.2) - 0.3), 0.93, pRust), 0.96, pSand);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { vec3 rn = texture2D(uRustN, vMapUv * 1.3).xyz * 2.0 - 1.0; normal = normalize(mix(normal, normalize(tbn * rn), pRust)); normal = normalize(mix(normal, nonPerturbedNormal, pSand * 0.8));
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition), r1 = cross(sy, normal), r2 = cross(normal, sx); float det = dot(sx, r1) * faceDirection;
          normal = normalize(abs(det) * normal - sign(det) * (pBump.x * r1 + pBump.y * r2)); }`)
  });
}

/** server and radio fronts: rows of real equipment with LEDs that chatter */
function ledMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0x15181b, roughness: 0.5, metalness: 0.2 });
  return patchMaterial(m, { key: 'leds', wet: 0, vertHook: vs => vs.replace('#include <common>', '#include <common>\nvarying vec2 vLu;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLu = uv * 3.0;'),
    fragHook: fs => fs.replace('#include <common>', `#include <common>\n${NOISE}\nvarying vec2 vLu; uniform float uTime;`)
      .replace('#include <emissivemap_fragment>', `
        { vec2 u = vec2(vLu.x / 0.60, vLu.y / 0.0889); vec2 unit = floor(u), f = fract(u); float kind = sH(unit + 3.0);
          float bez = step(0.03, f.x) * step(f.x, 0.97) * step(0.08, f.y) * step(f.y, 0.92); diffuseColor.rgb *= 0.35 + bez * (0.7 + 0.8 * sH(unit));
          float vent = step(0.5, fract(f.x * 46.0)) * step(0.3, f.x) * step(kind, 0.6); diffuseColor.rgb *= 1.0 - 0.6 * vent * bez;
          vec2 c = vec2(f.x * 24.0, f.y * 3.0), ci = floor(c), cf = fract(c) - 0.5; float on = step(0.52, sH(ci + unit * 7.0)) * step(f.x, 0.30) * bez;
          float bl = step(0.35, sN(vec2(uTime * (3.0 + 9.0 * sH(ci + unit)), sH(ci * 3.0 + unit) * 90.0)));
          float dotm = smoothstep(0.30, 0.16, length(cf * vec2(1.0, 0.8))); vec3 col = sH(ci + unit * 2.0) < 0.62 ? vec3(0.10, 1.0, 0.35) : sH(ci + unit * 5.0) < 0.6 ? vec3(0.12, 0.5, 1.0) : vec3(1.0, 0.45, 0.05);
          totalEmissiveRadiance += col * dotm * on * bl * 3.2; }`) });
}

export class Site extends Structures {
  constructor(ctx) { super(ctx); this.k = new KitBatch(); this.lamps = []; this.updaters = []; this.sheets = []; this.air = new WindField(); this.floorY = null; this.vrng = new RNG(77); /* looks only: never moves anything you can bump into */ }

  makeMaterials() {
    const tex = this.ctx.tex, M = this.mats = this.ctx.mats = buildMaterials(tex);
    M.steelP = plateMaterial(tex, 'mid', { rust: 0.52 }); M.steelR = plateMaterial(tex, 'rust', { rust: 0.86 }); M.steelC = plateMaterial(tex, 'clean', { rust: 0.14 });
    M.wallP = plateMaterial(tex, 'wall', { rust: 0.46, wall: true });
    M.thin = plateMaterial(tex, 'thin', { rust: 0.6, side: THREE.DoubleSide });
    M.cast = kitMaterial(tex.get('castConcrete', 1024), 'dryCast', { wet: 0 }, { splash: 0.5, moss: 0, streak: 0.9 });
    M.wood = kitMaterial(tex.get('boatPlank', 512), 'dryPlank', { wet: 0, params: { side: THREE.DoubleSide } });
    M.board = kitMaterial(tex.get('oldBoard', 1024), 'dryBoard', { wet: 0 });
    M.gratingK = kitMaterial(tex.get('grating', 512), 'dryGrate', { wet: 0, metalMap: true });
    M.net = kitMaterial(tex.get('trawlNet', 512), 'dryNet', { wet: 0, params: { side: THREE.DoubleSide, alphaTest: 0.4 } });
    M.canvas = kitMaterial(tex.get('camo', 512), 'dryCanvas', { wet: 0, params: { side: THREE.DoubleSide, color: 0xb8a888 } });
    M.sand = kitMaterial(tex.get('drySand', 512), 'drySandK', { wet: 0 });
    M.sheet = kitMaterial(tex.get('galvanized', 512), 'drySheet', { wet: 0, sheet: true, metalMap: true, params: { side: THREE.DoubleSide } }, { splash: 0.4, moss: 0, streak: 0.8 });
    M.leds = ledMaterial();
    M.rubberK = patchMaterial(new THREE.MeshStandardMaterial({ color: 0x16140f, roughness: 0.92 }), { key: 'rubberK', wet: 0 });
    M.lens = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 3.4, 1.7) });
    M.pane = patchMaterial(new THREE.MeshStandardMaterial({ color: 0x9a8f78, roughness: 0.28, transparent: true, opacity: 0.17, side: THREE.DoubleSide, depthWrite: false }), { key: 'pane', wet: 0 });
    M.port = patchMaterial(new THREE.MeshStandardMaterial({ color: 0x0b0d0e, roughness: 0.12, metalness: 0.1 }), { key: 'port', wet: 0 });
    M.warm = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 0.82, 0.34) });
  }

  h(x, z) { return this.floorY ?? this.ctx.terrain.heightAt(x, z); }
  ground() { const y = this.floorY; return (x, z) => y ?? this.ctx.terrain.heightAt(x, z); }
  // every solid thing goes through here. x0..x1, y0..y1, z0..z1 in the world; key = material, tint = [r,g,b] or grey
  slab(x0, x1, y0, y1, z0, z1, key = 'steelP', tint = 0.5, { solid = 'metal', extra = null, geo = true } = {}) {
    const w = x1 - x0, h = y1 - y0, d = z1 - z0, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, cz = (z0 + z1) / 2;
    if (w < 0.01 || h < 0.01 || d < 0.01) return null;
    if (geo) key === 'wood' || key === 'board' ? this.plank(w, h, d, [cx, cy, cz], tint, key) : this.put(ubox(w, h, d), key, [cx, cy, cz], null, tint);
    return solid ? this.ctx.physics.addBox(cx, cy, cz, w / 2, h / 2, d / 2, 0, solid, { walkable: true, ...extra }) : null;
  }
  /** timber, grain along the longest side. Narrow faces are one board each; wide ones are planked */
  plank(w, h, d, pos, tint, key = 'wood') {
    const g = new THREE.BoxGeometry(w, h, d), p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv, dim = [w, h, d], L = w >= h && w >= d ? 0 : h >= d ? 1 : 2, R = this.vrng, dv = R.float(0, 6);
    for (let i = 0; i < p.count; i++) {
      const N = [n.getX(i), n.getY(i), n.getZ(i)].map(Math.abs), P = [p.getX(i), p.getY(i), p.getZ(i)], f = N.indexOf(Math.max(...N)), a = [0, 1, 2].find(k => k !== L && k !== f) ?? 0, l = f === L ? [0, 1, 2].find(k => k !== f && k !== a) : L;
      const t = P[a] / dim[a] + 0.5, b = i >> 2; uv.setXY(i, dim[a] < 0.45 ? ((b * 3 + Math.floor(dv * 8)) % 8 + 0.08 + 0.84 * t) / 8 : P[a] / 1.2, P[l] / 3.4 + dv);
    }
    const j = this.k.jitter; this.k.jitter = false; this.put(g, key, pos, null, tint); this.k.jitter = j;
  }
  put(geo, key, pos, rot = null, tint = 0.5, scale = null) {
    const m = new THREE.Matrix4().compose(v3(...pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(...(rot || [0, 0, 0]))), v3(...(scale || [1, 1, 1])));
    if (this.xf) m.premultiply(this.xf);
    return Array.isArray(tint) ? this.k.add(geo, key, m, 1, tint) : this.k.add(geo, key, m, tint);
  }
  /** yawed box with a collider, base at y */
  crate(x, y, z, w, h, d, yaw = 0, key = 'steelC', tint = 0.5, solid = 'metal') {
    this.put(projUV(rbox(w, h, d, 0.03, 1), 3), key, [x, y + h / 2, z], [0, yaw, 0], tint);
    if (solid) this.ctx.physics.addBox(x, y + h / 2, z, w / 2, h / 2, d / 2, yaw, solid, { walkable: true });
  }
  bar(a, b, w = 0.06, d = w, key = 'steelP', tint = 0.45) { this.put(member(a, b, w, d, 1, 3), key, [0, 0, 0], null, tint); }
  pipe(a, b, r = 0.06, key = 'steelP', tint = 0.45, seg = 8) {
    const A = v3(...a), B = v3(...b), L = A.distanceTo(B), g = cylGeo(r, r, L, seg, 3), q = new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), B.clone().sub(A).normalize());
    g.applyQuaternion(q); this.put(g, key, [(A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2], null, tint);
  }
  wire(pts, r = 0.018, key = 'rubberK') { this.put(cable(pts, r, Math.max(8, pts.length * 7)), key, [0, 0, 0], null, 1); }

  /** a deck: rect [x0,x1,z0,z1] with its top at y, minus rectangular openings, with beams under it */
  deck(y, [x0, x1, z0, z1], holes = [], { th = 0.12, key = 'wallP', tint = 0.4, beams = 0, beamKey = 'steelR', surface = 'metal' } = {}) {
    const xs = [...new Set([x0, x1, ...holes.flatMap(h => [h[0], h[1]])])].filter(v => v >= x0 && v <= x1).sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i++) {
      const a = xs[i], b = xs[i + 1], m = (a + b) / 2; let run = z0;
      const cut = holes.filter(h => m > h[0] && m < h[1]).sort((p, q) => p[2] - q[2]);
      for (const h of [...cut, [0, 0, z1, z1]]) { if (h[2] > run) this.slab(a, b, y - th, y, run, h[2], key, tint, { solid: surface }); run = Math.max(run, h[3]); }
    }
    if (beams) for (let x = x0 + beams / 2; x < x1; x += beams) {
      let run = z0; const cut = holes.filter(h => x > h[0] - 0.1 && x < h[1] + 0.1).sort((p, q) => p[2] - q[2]);
      for (const h of [...cut, [0, 0, z1, z1]]) { if (h[2] - run > 0.4) { this.slab(x - 0.05, x + 0.05, y - th - 0.34, y - th, run, h[2], beamKey, 0.35, { solid: null }); this.slab(x - 0.11, x + 0.11, y - th - 0.37, y - th - 0.33, run, h[2], beamKey, 0.35, { solid: null }); } run = Math.max(run, h[3]); }
    }
  }

  /** a wall in the plane axis = at ('x' or 'z'), from a0 to a1 along the other axis. openings: { a, w, y, h } centred on a */
  wall(axis, at, a0, a1, y0, y1, openings = [], { th = 0.12, key = 'wallP', tint = 0.5, frame = true, surface = 'metal' } = {}) {
    const S = (p, q, b, t) => { if (q - p > 0.01 && t - b > 0.01) axis === 'x' ? this.slab(at - th / 2, at + th / 2, b, t, p, q, key, tint, { solid: surface }) : this.slab(p, q, b, t, at - th / 2, at + th / 2, key, tint, { solid: surface }); };
    let run = a0;
    for (const o of [...openings].sort((p, q) => p.a - q.a)) {
      const l = o.a - o.w / 2, r = o.a + o.w / 2; S(run, l, y0, y1); S(l, r, y0, o.y); S(l, r, o.y + o.h, y1); run = r;
      if (!frame || o.frame === false) continue;
      const F = (p, q, b, t) => { const e = th / 2 + 0.05; axis === 'x' ? this.slab(at - e, at + e, b, t, p, q, 'steelR', 0.4, { solid: null }) : this.slab(p, q, b, t, at - e, at + e, 'steelR', 0.4, { solid: null }); };
      F(l - 0.07, l + 0.02, o.y, o.y + o.h + 0.07); F(r - 0.02, r + 0.07, o.y, o.y + o.h + 0.07); F(l, r, o.y + o.h, o.y + o.h + 0.07);
    }
    S(run, a1, y0, y1);
  }

  /** a flight up from (x, y, z) in direction dir ('+x','-x','+z','-z'): n steps of rise x tread, width w; solid treads you can see through */
  stairs(x, y, z, dir, n, rise, tread, w, { key = 'gratingK', tint = 0.55, railL = true, railR = true } = {}) {
    const ax = dir[1] === 'x', s = dir[0] === '+' ? 1 : -1;
    (this.flights ??= []).push({ x, y, z, dir, n, rise, tread, w, railL, railR }); // for the movement checks
    for (let i = 0; i < n; i++) {
      const p = (i + 0.5) * tread * s, top = y + (i + 1) * rise, cx = ax ? x + p : x, cz = ax ? z : z + p, hx = ax ? tread / 2 : w / 2, hz = ax ? w / 2 : tread / 2;
      this.slab(cx - hx, cx + hx, top - 0.04, top, cz - hz, cz + hz, key, tint, { solid: null });
      this.ctx.physics.addBox(cx, top - 0.1, cz, hx, 0.1, hz, 0, 'metal', { walkable: true, tread: true });
    }
    // people walk a ramp through the middle of the treads (half a tread early, so it starts and ends level with the floors),
    // and the handrails keep them on it
    const run = n * tread / 2, up = rise / tread, yaw = ax ? (s > 0 ? 0 : Math.PI) : -s * Math.PI / 2, sheared = (o, dy, hy, hz, back, extra) =>
      this.ctx.physics.addBox(ax ? x + s * (run - back) : x + o, y + n * rise / 2 + dy, ax ? z + o : z + s * (run - back), run, hy, hz, yaw, 'metal', { slope: up, noRay: true, ...extra });
    sheared(0, -0.1, 0.1, w / 2, tread / 2, { ramp: true, noBlock: true, lip: tread / 2 });
    for (const [side, on] of [[-1, railL], [1, railR]]) if (on) sheared(side * (w / 2 + 0.01), 0.55, 0.5, 0.03, 0, { walkable: false, playerClip: true });
    const L = n * tread * s, H = n * rise, at = (t, o, h) => ax ? [x + L * t, y + H * t + h, z + o] : [x + o, y + H * t + h, z + L * t];
    for (const [side, on] of [[-1, railL], [1, railR]]) {
      const o = side * w / 2; this.bar(at(0, o, -0.02), at(1, o, -0.02), 0.05, 0.24, 'steelP', [0.5, 0.42, 0.16]);
      if (!on) continue;
      for (const h of [0.55, 1.0]) this.pipe(at(0, o, h), at(1, o, h), 0.022, 'steelP', [0.5, 0.42, 0.16], 6);
      for (const t of [0.02, 0.35, 0.68, 0.98]) this.pipe(at(t, o, 0), at(t, o, 1.0), 0.02, 'steelP', [0.5, 0.42, 0.16], 6);
    }
  }
  /** guard rail between two points at deck height y: stops bodies, not bullets */
  rail(ax, az, bx, bz, y, { tint = [0.5, 0.42, 0.16], chain = false } = {}) {
    const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(L / 1.6));
    (this.rails ??= []).push([ax, az, bx, bz, y]);
    for (let i = 0; i <= n; i++) { const t = i / n; this.pipe([ax + (bx - ax) * t, y, az + (bz - az) * t], [ax + (bx - ax) * t, y + 1.05, az + (bz - az) * t], 0.022, 'steelP', tint, 6); }
    if (!chain) for (const h of [0.55, 1.05]) this.pipe([ax, y + h, az], [bx, y + h, bz], 0.022, 'steelP', tint, 6);
    this.ctx.physics.addBox((ax + bx) / 2, y + 0.55, (az + bz) / 2, L / 2, 0.5, 0.04, -Math.atan2(bz - az, bx - ax), 'metal', { walkable: false, noRay: true });
  }

  /** a caged work lamp. It can be shot out. */
  lamp(x, y, z, color, power, range, { glow = 0.7, flicker = 0, pulse = 0 } = {}) {
    const L = new THREE.PointLight(color, power, range, 1.8); L.position.set(x, y, z); this.group.add(L);
    const g = makeGlow(color, glow, 3.4); g.position.set(x, y, z); this.group.add(g);
    this.put(cylGeo(0.09, 0.12, 0.16, 10, 1), 'steelR', [x, y + 0.14, z], null, 0.3);
    const lamp = { L, g, base: power, flicker, pulse, on: true, k: 1, pos: v3(x, y, z) };
    lamp.col = this.ctx.physics.addSphere(x, y, z, 0.16, 'metal', { noBlock: true, onHit: () => { if (!lamp.on) return; lamp.on = false; lamp.col.enabled = false; this.ctx.fx?.sparks(lamp.pos, 26); this.ctx.audio?.play3D('glassBreak', lamp.pos, { volume: 0.7 }); } });
    this.lamps.push(lamp); return lamp;
  }

  /** slatted packing cases: boards on a frame, a diagonal brace, gaps you can see are dark. Same places as the plain ones */
  crates(x, z, n) {
    let prev = null; const r = this.rng;
    for (let i = 0; i < n; i++) {
      const s = r.float(0.7, 1.05), stack = prev && i > 1 && r.chance(0.5), dx = stack ? prev.x : x + r.float(-1.6, 1.6), dz = stack ? prev.z : z + r.float(-1.6, 1.6), y = stack ? prev.top : this.h(dx, dz), yaw = stack ? prev.yaw + r.float(-0.2, 0.2) : r.float(0, 1.5);
      this.packingCase(dx, y, dz, s * 1.2, s, s, yaw); prev = stack ? null : { x: dx, z: dz, top: y + s, yaw };
    }
  }
  packingCase(x, y, z, w, h, d, yaw) {
    const old = this.xf, R = this.vrng, v = R.float(0.85, 1.2), tone = () => { const k = v * R.float(0.88, 1.12); return [1.05 * k, 0.88 * k, 0.68 * k]; };
    this.xf = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z);
    this.put(new THREE.BoxGeometry(w - 0.07, h - 0.05, d - 0.07), 'rubberK', [0, h / 2, 0], null, 1);
    const n = Math.max(4, Math.round(h / 0.16)), b = h / n;
    for (let i = 0; i < n; i++) { const yy = b * (i + 0.5); for (const e of [-1, 1]) { this.plank(w - 0.02, b - 0.014, 0.022, [0, yy, e * (d / 2 - 0.028)], tone(), 'board'); this.plank(0.022, b - 0.014, d - 0.06, [e * (w / 2 - 0.028), yy, 0], tone(), 'board'); } }
    for (let i = 0, m = Math.max(4, Math.round(d / 0.16)); i < m; i++) this.plank(w - 0.02, 0.022, d / m - 0.012, [0, h - 0.028, -d / 2 + d / m * (i + 0.5)], tone(), 'board');
    for (const e of [-1, 1]) { for (const q of [-1, 1]) { this.plank(0.09, h, 0.022, [q * (w / 2 - 0.045), h / 2, e * (d / 2 - 0.008)], tone(), 'board'); this.plank(0.022, h, 0.09, [e * (w / 2 - 0.008), h / 2, q * (d / 2 - 0.045)], tone(), 'board'); this.plank(w - 0.18, 0.09, 0.022, [0, h / 2 + q * (h / 2 - 0.045), e * (d / 2 - 0.008)], tone(), 'board'); }
      const L = Math.hypot(w - 0.2, h - 0.2), g = new THREE.BoxGeometry(L, 0.085, 0.018), uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, (0.1 + uv.getY(i) * 0.8) / 8 + 0.25, uv.getX(i) * L / 3.4); this.put(g, 'board', [0, h / 2, e * (d / 2 - 0.006)], [0, 0, e * Math.atan2(h - 0.2, w - 0.2)], tone()); }
    this.xf = old; this.ctx.physics.addBox(x, y + h / 2, z, w / 2, h / 2, d / 2, yaw, 'wood', { walkable: true });
  }

  /** garnish net over four corner poles (at w/2 - 0.45, d/2 - 0.45) and a taller middle one, hung and blown by a real cloth
   *  solver. Each pole carries a spreader, so the net domes over it; guys run from the corners to stakes */
  camoNet(x, y, z, w, d) {
    const px = w / 2 - 0.45, pz = d / 2 - 0.45, M = (this.mats.garnish ??= netMaterials(this.ctx.tex)), pins = [[0, 0, 0.25, 0.42]], top = y - 0.85;
    this.pipe([x, y - 4.6, z], [x, y + 0.2, z], 0.045, 'board', 0.8);
    for (let i = 0; i < 3; i++) { const a = i * 2.094 + 0.4, c = Math.cos(a) * 0.46, s = Math.sin(a) * 0.46; this.bar([x - c * 0.1, y + 0.21, z - s * 0.1], [x + c, y + 0.2, z + s], 0.05, 0.025, 'board', 0.7); }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      pins.push([sx * px, sz * pz, -0.85, 0.3]); const X = x + sx * px, Z = z + sz * pz, q = 0.24;
      this.bar([X - q, top - 0.03, Z - q], [X + q, top - 0.03, Z + q], 0.05, 0.025, 'board', 0.7); this.bar([X - q, top - 0.03, Z + q], [X + q, top - 0.03, Z - q], 0.05, 0.025, 'board', 0.7);
      for (const [gx, gz] of [[1.5, 0.5], [0.4, 1.6]]) { const ex = X + sx * gx, ez = Z + sz * gz, ey = this.h(ex, ez); this.wire([[X, top - 0.05, Z], [(X + ex) / 2, (top + ey) / 2 - 0.06, (Z + ez) / 2], [ex, ey + 0.1, ez]], 0.007, 'board'); this.bar([ex + sx * 0.06, ey - 0.2, ez + sz * 0.06], [ex - sx * 0.02, ey + 0.16, ez - sz * 0.02], 0.045, 0.03, 'board', 0.6); }
    }
    const sheet = new ClothSheet({ w, d, origin: v3(x, y, z), pins, slack: 1.03, material: M.net, depth: M.depth }); this.group.add(sheet.mesh); this.sheets.push(sheet);
  }

  // ---- fittings (drawn only, except the lockers: nothing here snags a boot)
  lockers(x, y, z0, n) {
    const T = [0.26, 0.30, 0.29], R = this.vrng; this.slab(x - 0.22, x + 0.2, y + 0.08, y + 1.92, z0, z0 + n * 0.5, 'steelC', T);
    for (let i = 0; i < n; i++) { const z = z0 + i * 0.5 + 0.25, a = R.chance(0.25) ? R.float(0.15, 0.9) : 0, c = Math.cos(a), s = Math.sin(a), t = T.map(v => v * R.float(0.85, 1.15)); // some hang open
      this.put(projUV(rbox(0.022, 1.78, 0.47, 0.006, 1), 3), 'steelC', [x + 0.215 + s * 0.235, y + 1.0, z - 0.235 + c * 0.235], [0, a, 0], t); for (let j = 0; j < 4; j++) this.put(rbox(0.012, 0.012, 0.2, 0.003, 1), 'rubberK', [x + 0.23 + s * 0.235, y + 1.66 + j * 0.04, z - 0.235 + c * 0.235], [0, a, 0], 1); this.put(cylGeo(0.012, 0.012, 0.1, 6, 1), 'steelC', [x + 0.24 + s * 0.42, y + 1.05, z - 0.235 + c * 0.42], null, 0.6); }
  }
  /** cable tray on drop hangers, loaded with sagging cable */
  tray(a, b) {
    const x = Math.abs(b[0] - a[0]) > 0.1, L = Math.hypot(b[0] - a[0], b[2] - a[2]), at = (t, o, h) => x ? [a[0] + (b[0] - a[0]) * t, a[1] + h, a[2] + o] : [a[0] + o, a[1] + h, a[2] + (b[2] - a[2]) * t], R = this.vrng;
    for (const s of [-0.17, 0.17]) this.bar(at(0, s, 0), at(1, s, 0), 0.02, 0.06, 'steelC', 0.5); for (let i = 0; i <= L / 0.3; i++) this.bar(at(i * 0.3 / L, -0.17, -0.02), at(i * 0.3 / L, 0.17, -0.02), 0.02, 0.015, 'steelC', 0.45);
    for (let i = 0; i <= L / 1.8; i++) for (const s of [-0.17, 0.17]) this.pipe(at(Math.min(1, i * 1.8 / L), s, 0), at(Math.min(1, i * 1.8 / L), s, 0.5), 0.008, 'steelC', 0.45, 5);
    for (let i = 0; i < 7; i++) { const pts = []; for (let j = 0; j <= 6; j++) pts.push(at(j / 6, -0.13 + i * 0.043 + R.float(-0.015, 0.015), 0.012 + (i % 3) * 0.018)); this.wire(pts, R.pick([0.011, 0.015, 0.019])); }
  }
  /** parallel pipes with flanges and saddles. list: [radius, tint]; step: offset from one to the next */
  pipeRun([a, b], list, step) {
    const L = Math.hypot(...a.map((v, i) => b[i] - v)), dir = a.map((v, i) => (b[i] - v) / L), up = Math.abs(dir[1]) > 0.5, rot = up ? null : Math.abs(dir[0]) > 0.5 ? [0, 0, Math.PI / 2] : [Math.PI / 2, 0, 0];
    list.forEach(([r, tint], n) => { const o = step.map(v => v * n), P = t => a.map((v, i) => v + dir[i] * t + o[i]); this.pipe(P(0), P(L), r, 'steelP', tint, 12);
      for (let t = 0.7 + n * 0.23; t < L; t += 2.9) { for (const e of [-0.013, 0.013]) this.put(cylGeo(r * 1.75, r * 1.75, 0.02, 14, 1), 'steelR', P(t + e), rot, tint); } for (let t = 1.6; t < L; t += 1.9) this.put(cylGeo(r * 1.18, r * 1.18, 0.05, 12, 1), 'steelC', P(t), rot, 0.4); });
  }
  heater(x, y, z, w) { for (let i = 0; i < w / 0.075; i++) this.put(rbox(0.05, 0.62, 0.11, 0.02, 2), 'steelP', [x - w / 2 + i * 0.075, y + 0.36, z], null, [0.60, 0.57, 0.48]); this.pipe([x - w / 2 - 0.1, y + 0.1, z], [x + w / 2 + 0.1, y + 0.1, z], 0.02, 'steelR', 0.4); }
  extinguisher(x, y, z) { this.put(cylGeo(0.075, 0.075, 0.46, 16, 1), 'steelC', [x, y + 1.0, z], null, [0.50, 0.045, 0.03]); this.put(new THREE.SphereGeometry(0.075, 14, 8), 'steelC', [x, y + 1.23, z], null, [0.50, 0.045, 0.03]); this.pipe([x, y + 1.28, z], [x, y + 1.36, z], 0.018, 'steelC', 0.4); this.wire([[x, y + 1.33, z], [x + 0.05, y + 1.3, z + 0.12], [x + 0.03, y + 0.95, z + 0.1]], 0.011); this.put(rbox(0.05, 0.05, 0.2, 0.01, 1), 'steelR', [x - 0.03, y + 1.1, z], null, 0.3); }
  /** the Karasu chart as it was: soundings for water that isn't there */
  chart(x, y, z) {
    const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 720; const c = cv.getContext('2d'), R = this.vrng; c.fillStyle = '#d9cfae'; c.fillRect(0, 0, 1024, 720);
    for (let i = 7; i > 0; i--) { c.fillStyle = `rgba(120,160,176,${0.10 + (7 - i) * 0.02})`; c.strokeStyle = '#5b7480'; c.lineWidth = 1.5; c.beginPath(); for (let a = 0; a <= 6.3; a += 0.1) { const r = i * 48 * (1 + 0.22 * Math.sin(a * 3 + i * 0.6) + 0.1 * Math.sin(a * 7)); c.lineTo(520 + Math.cos(a) * r * 1.45, 370 + Math.sin(a) * r); } c.fill(); c.stroke(); }
    c.fillStyle = '#39454a'; c.font = '15px Georgia, serif'; for (let i = 0; i < 260; i++) c.fillText(String(R.int?.(3, 58) ?? Math.floor(R.float(3, 58))), R.float(40, 980), R.float(90, 690)); c.font = '600 40px Georgia, serif'; c.fillText('KARASU SEA', 40, 62); c.font = '17px Georgia, serif'; c.fillText('Soundings in metres · Corrected to 1981', 330, 58);
    c.strokeStyle = '#8c2f22'; c.lineWidth = 3; c.setLineDash([14, 9]); c.beginPath(); c.moveTo(210, 690); c.lineTo(400, 470); c.lineTo(560, 330); c.lineTo(690, 130); c.stroke(); c.fillStyle = 'rgba(96,58,22,0.16)'; for (const [a, b, r] of [[780, 560, 74], [300, 260, 46]]) { c.beginPath(); c.arc(a, b, r, 0, 7); c.arc(a, b, r * 0.88, 0, 7, true); c.fill(); }
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; const m = new THREE.Mesh(new THREE.PlaneGeometry(0.98, 0.69), patchMaterial(new THREE.MeshStandardMaterial({ map: t, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 }), { key: 'chart', wet: 0 })); m.rotation.set(-Math.PI / 2, 0, 0.14); m.position.set(x, y, z); m.receiveShadow = true; this.group.add(m);
  }

  /** painted lettering: worn, a decal just proud of the plate */
  sign(text, w, h, pos, rot, { color = '#d8d2c2', wear = 0.35, font = 'bold 150px Impact, "Arial Narrow", sans-serif', bg = null } = {}) {
    const cv = document.createElement('canvas'); cv.width = 1024; cv.height = Math.max(64, Math.round(1024 * h / w)); const c = cv.getContext('2d'), rng = this.rng;
    if (bg) { c.fillStyle = bg; c.fillRect(0, 0, cv.width, cv.height); }
    c.fillStyle = color; c.textAlign = 'center'; c.textBaseline = 'middle'; const lines = text.split('\n'); const fs = cv.height / lines.length * 0.86; c.font = font.replace(/\d+px/, `${fs}px`);
    lines.forEach((t, i) => { const mw = c.measureText(t).width; c.save(); c.translate(cv.width / 2, (i + 0.54) * cv.height / lines.length); c.scale(Math.min(1.25, cv.width * 0.96 / mw), 1); c.fillText(t, 0, 0); c.restore(); });
    c.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 2600 * wear * 3; i++) { c.globalAlpha = rng.float(0.3, 1); c.beginPath(); c.ellipse(rng.float(0, cv.width), rng.float(0, cv.height), rng.float(1, 9), rng.float(1, 5), rng.float(0, 3), 0, 7); c.fill(); }
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), patchMaterial(new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -3, depthWrite: false }), { key: 'sign', wet: 0 }));
    m.position.set(...pos); m.rotation.set(...rot); m.receiveShadow = true; if (this.xf) m.applyMatrix4(this.xf); this.group.add(m); return m;
  }

  /** parts: [what it is called, its builder (a generator)]. For the loading screen: src/boot/turns.js */
  *build(parts) {
    this.makeMaterials(); yield; this.batch = new Batcher(); this.rng = new RNG(4071);
    this.bags = new Sandbags({ palette: this.bagPalette, dust: [0.52, 0.42, 0.30, 0.45] });
    for (const [name, f] of parts) { yield name; yield* f(this); }
    yield 'sandbags'; yield* this.bags.build(this.mats, this.group);
    yield 'steelwork'; yield* this.batch.merging(this.mats, this.group); yield* this.k.merging(this.mats, this.group);
    return this.group;
  }
  update(dt, t) {
    super.update(dt, t);
    for (const l of this.lamps) {
      const f = l.pulse ? 0.25 + 0.75 * Math.pow(0.5 + 0.5 * Math.sin(t * l.pulse), 2) : l.flicker && Math.sin(t * 13.7 + l.base) * Math.sin(t * 5.1 + 2) > 1 - l.flicker ? 0.15 : 1;
      l.k = l.on ? f * (l.power ?? 1) : 0; l.L.intensity = l.base * l.k; l.g.material.uniforms.uIntensity.value = 3.4 * l.k;
    }
    this.air.tick(dt, this.ctx.weather); for (const c of this.sheets) c.update(dt, this.air, this.ctx.camera.position);
    for (const f of this.updaters) f(dt, t);
  }
}
