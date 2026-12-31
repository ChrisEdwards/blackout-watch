// The Forward Outpost's tactical operations centre (TOC): the mission's relay terminal room.
// Built the way environment artists dress a hero interior: real construction (a cast-in-place concrete bunker on a
// raised slab, plywood-sheathed inside), materials box-projected in world space so texture runs continuously across
// faces, a world-space weathering pass on the concrete (roof-drip streaks, splash-back mud, moss at the foot), and
// set dressing that tells the story of the room: ops counter, three working monitors, a rugged laptop on tactical chat,
// radios in a transit case, a 42U rack with live activity LEDs, the valley map, the comm-plan whiteboard, cable trays,
// fluorescent fixtures. The relay terminal's screen shows the real upload, the planted spike appears on the desk, and
// an alarm beacon sweeps the compound during the hold.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { patchMaterial } from '../render/shared.js';
import { cylGeo, makeGlow, makeLightCone } from './kit.js';
import { SITES } from './layout.js';
import { drawTopoMap, drawMapBoard, drawWhiteboard, drawSign, drawKeyboard, drawRackFront, TocScreens, RackLeds, canvasTex } from './tocArt.js';

// ---- geometry helpers ------------------------------------------------------------------------------------------
// Box projection: UVs from position along the face's dominant axis, in metres / tile. Applied to world-space
// geometry, texture runs on continuously from one wall piece to the next; applied locally, each piece starts its own.
function projUV(g, su, sv = su, ox = 0, oy = 0, oz = 0) {
  const p = g.attributes.position, n = g.attributes.normal;
  const uv = g.attributes.uv || new THREE.BufferAttribute(new Float32Array(p.count * 2), 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) - ox, y = p.getY(i) - oy, z = p.getZ(i) - oz;
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    if (ay >= ax && ay >= az) uv.setXY(i, x / su, z / sv);
    else if (ax >= az) uv.setXY(i, z / su, y / sv);
    else uv.setXY(i, x / su, y / sv);
  }
  g.setAttribute('uv', uv);
  return g;
}
const rbox = (w, h, d, r = 0.02, seg = 2) => new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2.01, h / 2.01, d / 2.01));
const bx = (w, h, d) => new THREE.BoxGeometry(w, h, d);
// a cable / hose: tube through points with a little sag between them
function cable(pts, r = 0.008, seg = 48) {
  const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), false, 'catmullrom', 0.3);
  return new THREE.TubeGeometry(curve, seg, r, 6, false);
}
// coiled handset cord: a helix wound along a sagging path
function coil(a, b, turns = 22, rad = 0.012, sag = 0.12) {
  const pts = [];
  const A = new THREE.Vector3(...a), Bv = new THREE.Vector3(...b), d = Bv.clone().sub(A);
  const t1 = new THREE.Vector3(0, 1, 0).cross(d).normalize(), t2 = d.clone().cross(t1).normalize();
  for (let i = 0; i <= turns * 12; i++) {
    const t = i / (turns * 12), ang = t * turns * Math.PI * 2;
    pts.push(A.clone().lerp(Bv, t).add(new THREE.Vector3(0, -Math.sin(t * Math.PI) * sag, 0)).addScaledVector(t1, Math.cos(ang) * rad).addScaledVector(t2, Math.sin(ang) * rad));
  }
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), turns * 12, 0.0025, 4, false);
}

// ---- interior lighting ------------------------------------------------------------------------------------------
// The forward renderer lights everything with the sky's hemisphere and environment as if there were no walls, which
// floods a closed room flat and bright. Every TOC material instead scales its indirect light by an interior term
// (a hand-placed light-probe volume, in effect): almost none deep in the room, more near the open door, and a soft
// occlusion falloff into the corners, floor and ceiling. The fluorescent tubes and the screens then do the lighting.
const TOC_U = { uTocBox: { value: new THREE.Vector4() }, uTocY: { value: new THREE.Vector2() }, uTocDoor: { value: new THREE.Vector3() } };
const TOC_COMMON = /* glsl */`
uniform vec4 uTocBox; uniform vec2 uTocY; uniform vec3 uTocDoor;
float tH(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float tN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(tH(i), tH(i + vec2(1, 0)), f.x), mix(tH(i + vec2(0, 1)), tH(i + vec2(1, 1)), f.x), f.y); }
float tF(vec2 p){ return tN(p) * 0.55 + tN(p * 2.13 + 7.1) * 0.3 + tN(p * 4.7 + 3.3) * 0.15; }
float tocInside(vec3 p){
  vec2 d = abs(p.xz - uTocBox.xy) - uTocBox.zw;
  return (1.0 - smoothstep(-0.03, 0.05, max(d.x, d.y))) * step(uTocY.x - 0.6, p.y) * step(p.y, uTocY.y + 0.06);
}
// soft occlusion toward the room's edges (walls, floor, ceiling): 0 in a corner, 1 in the open
float tocAO(vec3 p){
  vec2 lp = abs(p.xz - uTocBox.xy);
  float dw = min(uTocBox.z - lp.x, uTocBox.w - lp.y);
  float a = mix(0.45, 1.0, smoothstep(0.0, 0.9, dw));
  a *= mix(0.55, 1.0, smoothstep(0.0, 0.5, p.y - uTocY.x));
  a *= mix(0.6, 1.0, smoothstep(0.0, 0.6, uTocY.y - p.y));
  return a;
}
`;
const interiorHook = fs => fs
  .replace('#include <common>', '#include <common>\n' + TOC_COMMON)
  .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
    {
      float ti = tocInside(vFogWorld);
      float door = exp(-length(vFogWorld - uTocDoor) * 0.75);
      float ao = tocAO(vFogWorld);
      float ka = mix(1.0, (0.07 + 0.55 * door) * ao, ti);
      reflectedLight.indirectDiffuse *= ka; reflectedLight.indirectSpecular *= ka;
      reflectedLight.directDiffuse *= mix(1.0, 0.7 + 0.3 * ao, ti);
    }`);
function std(params, key, opts = {}) {
  const hook = opts.fragHook;
  return patchMaterial(new THREE.MeshStandardMaterial(params), { key, wet: opts.wet ?? 0, ...opts, uniforms: { ...TOC_U, ...(opts.uniforms || {}) }, fragHook: fs => interiorHook(hook ? hook(fs) : fs) });
}

// Walls: world-space grime over the plywood so no two metres look alike: macro tone drift, kick scuffs and dust at the
// base, hand grime at hand height, soot under the ceiling, a roof-leak stain with a tide line on the north wall.
const WALL_GRIME = fs => fs.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  {
    vec3 wp = vFogWorld; vec3 wn = inverseTransformDirection(normalize(vNormal), viewMatrix);
    float along = abs(wn.x) > abs(wn.z) ? wp.z : wp.x;
    float hb = wp.y - uTocY.x, hc = uTocY.y - wp.y;
    float n1 = tF(vec2(along * 2.0, hb * 2.0));
    diffuseColor.rgb *= 0.88 + 0.22 * tF(vec2(along * 0.55, hb * 0.45) + 3.0);
    float kick = 1.0 - smoothstep(0.0, 0.4 + n1 * 0.25, hb);
    float scuff = smoothstep(0.62, 0.74, tF(vec2(along * 16.0, hb * 45.0))) * (1.0 - smoothstep(0.08, 0.5, hb));
    diffuseColor.rgb *= 1.0 - kick * 0.16 - scuff * 0.35;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.26, 0.21), (1.0 - smoothstep(0.0, 0.1 + n1 * 0.08, hb)) * 0.55);
    float hand = smoothstep(0.85, 1.05, hb) * (1.0 - smoothstep(1.45, 1.8, hb)) * smoothstep(0.58, 0.8, tF(vec2(along * 3.5, hb * 2.5) + 11.0));
    float doorHand = exp(-pow(length(vec2(along - uTocDoor.x, wp.y - uTocDoor.y)) / 1.1, 2.0)) * step(0.5, abs(wn.z));
    diffuseColor.rgb *= 1.0 - hand * 0.14 - doorHand * 0.18 * n1;
    diffuseColor.rgb *= 1.0 - (1.0 - smoothstep(0.0, 0.45, hc)) * 0.3 * tF(vec2(along * 2.5, 5.0));
    // roof leak on the north wall: a drip-shaped stain with a darker tide line at its edge
    float north = step(0.5, wn.z);
    vec2 L = vec2(uTocBox.x + 1.75, uTocY.y);
    float dl = length(vec2((wp.x - L.x) / (0.28 + (L.y - wp.y) * 0.12), (wp.y - L.y) / 1.5)) + (tF(vec2(wp.x * 5.0, wp.y * 4.0)) - 0.5) * 0.35;
    float stain = north * (1.0 - smoothstep(0.75, 0.95, dl));
    float tide = north * smoothstep(0.06, 0.0, abs(dl - 0.95));
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.82, 0.76, 0.66), stain * 0.6);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.34, 0.25, 0.15), tide * 0.5);
    roughnessFactor = clamp(roughnessFactor - stain * 0.08 + scuff * 0.05, 0.05, 1.0);
  }`);

// Floor: dual-scale anti-tiling, macro tone, dust drifted against the walls, a worn traffic path from the door to the
// desk and rack, muddy boot prints fading in from the door, oil spots, coffee rings by the table, hairline cracks.
const FLOOR_GRIME = fs => fs.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  {
    vec3 wp = vFogWorld;
    vec2 u2 = mat2(0.8, -0.6, 0.6, 0.8) * vMapUv * 0.41 + 0.31;
    vec4 t2 = texture2D(map, u2);
    float mm = smoothstep(0.3, 0.7, tF(wp.xz * 0.33));
    diffuseColor.rgb = mix(diffuseColor.rgb, t2.rgb, mm * 0.55);
    diffuseColor.rgb *= 0.84 + 0.28 * tF(wp.xz * 0.21 + 2.0);
    vec2 lp = wp.xz - uTocBox.xy;
    float dw = min(uTocBox.z - abs(lp.x), uTocBox.w - abs(lp.y));
    float n1 = tF(wp.xz * 3.0);
    float dust = 1.0 - smoothstep(0.0, 0.25 + n1 * 0.35, dw);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.46, 0.43, 0.38), dust * 0.45);
    // traffic: door -> desk, with a branch to the rack
    vec2 D0 = vec2(1.0, uTocBox.w - 0.1), D1 = vec2(0.2, 1.0), D2 = vec2(-1.5, -1.6), D3 = vec2(3.2, -1.5);
    #define SEG(p, a, b) length((p) - (a) - ((b) - (a)) * clamp(dot((p) - (a), (b) - (a)) / dot((b) - (a), (b) - (a)), 0.0, 1.0))
    float dp = min(min(SEG(lp, D0, D1), SEG(lp, D1, D2)), SEG(lp, D1, D3));
    float wear = exp(-pow(dp / (0.4 + n1 * 0.2), 2.0));
    diffuseColor.rgb *= 1.0 - wear * 0.12;
    // boot prints along door -> D1 -> desk, alternating feet, fading as the mud wears off the soles
    vec2 a = D0, b = D1; vec2 ab = b - a; float L1 = length(ab); vec2 dir = ab / L1;
    float sAl = dot(lp - a, dir), lat = dot(lp - a, vec2(-dir.y, dir.x));
    if (sAl > L1) { a = D1; ab = D2 - D1; float L2 = length(ab); dir = ab / L2; sAl = L1 + dot(lp - a, dir); lat = dot(lp - a, vec2(-dir.y, dir.x)); }
    float k = floor(sAl / 0.34), sl = sAl - (k + 0.5) * 0.34;
    float side = mod(k, 2.0) * 2.0 - 1.0;
    float sh = length(vec2(sl / 0.14, (lat - side * 0.11) / 0.055));
    float tread = 0.6 + 0.4 * step(0.45, fract(sl * 38.0));
    float boot = smoothstep(1.0, 0.75, sh) * tread * exp(-max(sAl, 0.0) / 2.2) * step(0.0, sAl) * smoothstep(0.25, 0.55, tF(lp * 9.0 + k));
    float doorMud = exp(-length(lp - D0) * 1.6) * smoothstep(0.35, 0.6, tF(wp.xz * 4.0 + 1.0));
    float mud = clamp(boot + doorMud, 0.0, 1.0);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.20, 0.16, 0.11), mud * 0.75);
    float oil = smoothstep(0.74, 0.8, tF(wp.xz * 1.1 + 17.0));
    diffuseColor.rgb *= 1.0 - oil * 0.35;
    vec2 T = vec2(0.4, 0.55);
    float ring = smoothstep(0.006, 0.0, abs(length(lp - T - vec2(0.55, 0.62)) - 0.04)) + smoothstep(0.006, 0.0, abs(length(lp - T - vec2(-0.7, -0.6)) - 0.035));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.24, 0.17, 0.11), ring * 0.5);
    float crack = smoothstep(0.012, 0.0, abs(tF(wp.xz * 0.9 + 9.0) - 0.5)) * smoothstep(0.5, 0.7, tF(wp.xz * 0.35 + 5.0));
    diffuseColor.rgb *= 1.0 - crack * 0.4;
    roughnessFactor = clamp(roughnessFactor + dust * 0.25 + mud * 0.3 - wear * 0.12 - oil * 0.3, 0.05, 1.0);
  }`);

// World-space weathering for the bunker's concrete: rain that ran off the roof edge streaks the walls (strongest
// right under the drip line), splash-back mud and moss climb the foot, efflorescence blooms just above the mud.
function weatheredConcrete(set, base, top) {
  const uni = { uTocBase: { value: base }, uTocTop: { value: top } };
  const m = new THREE.MeshStandardMaterial({ map: set.map, normalMap: set.normalMap, roughnessMap: set.orm, aoMap: set.orm, roughness: 1, metalness: 0 });
  return patchMaterial(m, {
    key: 'tocConcrete', wet: 1, uniforms: { ...uni, ...TOC_U },
    fragHook: fs => interiorHook(fs
      .replace('#include <common>', '#include <common>\nuniform float uTocBase; uniform float uTocTop;\n')
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float tWall = 0.0, tStreak = 0.0, tFoot = 0.0;
        {
          vec3 wp = vFogWorld;
          vec3 wn = inverseTransformDirection(normalize(vNormal), viewMatrix);
          float vert = 1.0 - smoothstep(0.35, 0.6, abs(wn.y));
          float along = abs(wn.x) > abs(wn.z) ? wp.z : wp.x;
          float hb = wp.y - uTocBase, ht = uTocTop - wp.y;
          // drip streaks: narrow vertical runs, densest under the roof edge, fading as they descend
          float col = tF(vec2(along * 6.0, 0.5));
          float run = smoothstep(0.4, 0.75, tF(vec2(along * 9.0, wp.y * 0.3))) * smoothstep(0.3, 0.7, col);
          tStreak = vert * clamp(run * exp(-ht * 0.45) * 1.2 + smoothstep(0.25, 0.0, ht) * 0.5, 0.0, 1.0);
          // splash-back mud band with a ragged top edge, and moss where it stays damp
          float edge = 0.32 + tF(vec2(along * 3.0, 1.7)) * 0.3;
          tFoot = vert * (1.0 - smoothstep(edge - 0.12, edge, hb));
          float moss = vert * (1.0 - smoothstep(0.0, 0.35 + tF(vec2(along * 2.0, 9.0)) * 0.4, hb)) * smoothstep(0.45, 0.7, tF(wp.xz * 1.7 + wp.y * 2.0));
          float eff = vert * smoothstep(edge - 0.05, edge + 0.05, hb) * (1.0 - smoothstep(edge + 0.05, edge + 0.4, hb)) * smoothstep(0.55, 0.75, tF(vec2(along * 5.0, hb * 4.0)));
          // pour lifts: each 1.2 m lift is its own batch, a slightly different tone, with a thin joint line
          float lift = floor((wp.y - uTocBase) / 1.22);
          float lj = smoothstep(0.012, 0.0, abs(fract((wp.y - uTocBase) / 1.22) - 0.5) - 0.49);
          diffuseColor.rgb *= (0.9 + 0.14 * tH(vec2(lift, floor(along / 6.0)))) * (1.0 - lj * 0.25 * vert);
          diffuseColor.rgb *= 0.86 + 0.2 * tF(vec2(along * 0.4, wp.y * 0.3) + 4.0);
          diffuseColor.rgb *= 1.0 - tStreak * 0.45;
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.92, 0.95, 0.88), tStreak * 0.5);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.20, 0.17, 0.12), tFoot * 0.65);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.15, 0.19, 0.09), moss * 0.5);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.18, eff * 0.5);
          roughnessFactor = clamp(roughnessFactor - tStreak * 0.18 - tFoot * 0.1, 0.05, 1.0);
        }`)),
  });
}

export function* buildTOC(S) {
  const ctx = S.ctx, O = SITES.outpost, phys = ctx.physics, tex = ctx.tex, batch = S.batch, mats = S.mats;
  const B = { x: O.x - 3, z: O.z - 6 };
  const by = S.h(B.x, B.z), fy = by + 0.18;       // ground, and the floor's top (a raised slab)
  const IX = 4.6, IZ = 3.1, T = 0.4, HIN = 3.0;   // interior half-extents, wall thickness, clear height
  const W = (ix, iz) => [B.x + ix, B.z + iz];
  const group = new THREE.Group(); group.name = 'TOC';

  yield;
  // ---- materials ----
  const cc = tex.get('castConcrete', 1024), slab = tex.get('slabFloor', 1024), pm = tex.get('paintedMetal', 512);
  TOC_U.uTocBox.value.set(B.x, B.z, IX, IZ); TOC_U.uTocY.value.set(fy, fy + HIN); TOC_U.uTocDoor.value.set(B.x + 1, fy + 1.1, B.z + IZ + 0.2);
  const plyMat = (name, extra = {}) => { const t = tex.get(name, 512); return std({ map: t.map, normalMap: t.normalMap, roughnessMap: t.orm, aoMap: t.orm, roughness: 1, metalness: 0, ...extra }, 'tocPly', { fragHook: WALL_GRIME }); };
  Object.assign(mats, {
    tocConcrete: weatheredConcrete(cc, by, fy + HIN + 0.35),
    tocPly: plyMat('plywood'), tocPlyB: plyMat('plywoodB'), tocPlyC: plyMat('plywoodC'),
    tocPlyTop: std({ map: tex.get('plywoodC', 512).map, normalMap: tex.get('plywoodC', 512).normalMap, color: 0xb59a7a, roughness: 0.8, metalness: 0 }, 'tocPlyTop'),
    tocSlab: std({ map: slab.map, normalMap: slab.normalMap, roughnessMap: slab.orm, aoMap: slab.orm, roughness: 1, metalness: 0 }, 'tocSlab', { wet: 0.5, fragHook: FLOOR_GRIME }),
    tocOlive: std({ normalMap: pm.normalMap, normalScale: new THREE.Vector2(0.4, 0.4), color: 0x3f4536, roughness: 0.62, metalness: 0.35 }, 'tocOlive', { wet: 1 }),
    tocSteel: std({ color: 0x3a3d40, roughness: 0.45, metalness: 0.85 }, 'tocSteel'),
    tocZinc: std({ color: 0x9a9fa3, roughness: 0.38, metalness: 0.9 }, 'tocZinc'),
    tocBlack: std({ color: 0x141517, roughness: 0.55, metalness: 0.1 }, 'tocBlack'),
    tocPlastic: std({ color: 0x2a2c2f, roughness: 0.42, metalness: 0 }, 'tocPlastic'),
    tocWhite: std({ color: 0xb4b4ad, roughness: 0.5, metalness: 0.05 }, 'tocWhite'),
    tocBeige: std({ color: 0xb9ae94, roughness: 0.55, metalness: 0.2 }, 'tocBeige'),
    tocPolymer: std({ color: 0x4a4e3c, roughness: 0.6, metalness: 0 }, 'tocPolymer'),
    tocCoyote: std({ color: 0x8a7558, roughness: 0.7, metalness: 0 }, 'tocCoyote'),
    tocCard: std({ color: 0xa88e64, roughness: 0.9, metalness: 0 }, 'tocCard'),
    tocRubber: std({ color: 0x0d0d0e, roughness: 0.92, metalness: 0 }, 'tocRubber'),
    tocRed: std({ color: 0xa3140f, roughness: 0.35, metalness: 0.1 }, 'tocRed'),
    tocYellow: std({ color: 0xd8b21c, roughness: 0.5, metalness: 0.1 }, 'tocYellow'),
    tocCableBlue: std({ color: 0x1d4fb0, roughness: 0.5 }, 'tocCableB'),
    tocCableYel: std({ color: 0xd6c21e, roughness: 0.5 }, 'tocCableY'),
    tocCableGry: std({ color: 0x6d7074, roughness: 0.55 }, 'tocCableG'),
    tocTube: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 1.6, 1.55) }),
    tocLensWarm: new THREE.MeshBasicMaterial({ color: new THREE.Color(4.0, 2.6, 1.4) }),
    tocLed: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 3.0, 0.6) }),
  });
  const put = (geo, key, pos, rot = null, proj = null) => {
    const g = batch.add(geo, key, pos, rot);
    if (proj) projUV(g, ...proj);
    return g;
  };
  const solid = (cx, cy, cz, hx, hy, hz, surface, walkable = true) => phys.addBox(cx, cy, cz, hx, hy, hz, 0, surface, { walkable });

  yield;
  // ================= SHELL =================
  // footing to 0.6 m below grade so no gap shows on the ground; walls from there to the slab soffit
  const wb = by - 0.6, wt = fy + HIN, wh = wt - wb;
  const wall = (ix0, ix1, iz0, iz1, y0 = wb, y1 = wt) => {
    const [x0, z0] = W(ix0, iz0), [x1, z1] = W(ix1, iz1);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = Math.abs(x1 - x0), d = Math.abs(z1 - z0), h = y1 - y0;
    put(rbox(w, h, d, 0.03), 'tocConcrete', [cx, y0 + h / 2, cz], null, [2.44]);
    solid(cx, y0 + h / 2, cz, w / 2, h / 2, d / 2, 'concrete');
  };
  wall(-5, 5, -3.5, -3.1);                 // north
  wall(-5, -4.6, -3.1, 3.1); wall(4.6, 5, -3.1, 3.1);
  yield;
  // south wall: door 0.1..1.9, slit windows 1.2 m wide at sill 2.5 m (above the sheathing)
  const SW = [-3.5, 3.1], doorI = [0.1, 1.9], DOOR_H = 2.2, WIN = [[-3.8, -2.6], [2.6, 3.8]], SILL = 2.56, HEAD = 2.84;
  wall(-5, WIN[0][0], 3.1, 3.5); wall(WIN[0][1], doorI[0], 3.1, 3.5); wall(doorI[1], WIN[1][0], 3.1, 3.5); wall(WIN[1][1], 5, 3.1, 3.5);
  for (const [a, b] of WIN) { wall(a, b, 3.1, 3.5, wb, fy + SILL); wall(a, b, 3.1, 3.5, fy + HEAD, wt); }
  wall(doorI[0], doorI[1], 3.1, 3.5, fy + DOOR_H, wt);
  void SW;
  yield;
  // roof slab with a 0.3 m overhang and a low curb; the drip line is what streaks the walls
  const RY = wt, RT = 0.35;
  put(rbox(10.6, RT, 7.6, 0.04), 'tocConcrete', [B.x, RY + RT / 2, B.z], null, [2.44]);
  solid(B.x, RY + RT / 2, B.z, 5.3, RT / 2, 3.8, 'concrete');
  for (const [ix, iz, w, d] of [[0, -3.72, 10.6, 0.16], [0, 3.72, 10.6, 0.16], [-5.22, 0, 0.16, 7.6], [5.22, 0, 0.16, 7.6]]) put(rbox(w, 0.16, d, 0.02), 'tocConcrete', [B.x + ix, RY + RT + 0.08, B.z + iz], null, [2.44]);
  yield;
  // floor slab and the entry apron (one step up into the room)
  put(bx(IX * 2, fy - by + 0.3, IZ * 2), 'tocSlab', [B.x, (fy + by - 0.3) / 2, B.z], null, [2, 2, B.x - IX, 0, B.z - IZ]);
  solid(B.x, (fy + by - 0.3) / 2, B.z, IX, (fy - by + 0.3) / 2, IZ, 'concrete');
  put(bx(1.8, fy - by + 0.3, 0.4), 'tocSlab', [B.x + 1, (fy + by - 0.3) / 2, B.z + 3.3], null, [2]);      // threshold
  put(rbox(3.0, 0.16, 1.4, 0.03), 'tocConcrete', [B.x + 1, by + 0.06, B.z + 4.2], null, [2.44]);           // apron
  solid(B.x + 1, (fy + by - 0.3) / 2, B.z + 3.3, 0.9, (fy - by + 0.3) / 2, 0.2, 'concrete');
  solid(B.x + 1, by + 0.06, B.z + 4.2, 1.5, 0.08, 0.7, 'concrete');
  yield;
  // grass, rain: footprint is solid and roofed
  ctx.noGrass?.push([B.x, B.z, 5.4, 3.9], [B.x + 1, B.z + 4.2, 1.6, 0.8]);

  yield;
  // ================= INTERIOR SHEATHING (plywood on the concrete) =================
  // sheets are 1.22 x 2.44 m with a 3 mm gap, laid from each corner; a 2x4 ledger caps them, filler strips above
  const sheet = (axis, fixed, a0, a1, y0, y1, inward, holes = []) => {
    // cut the run [a0,a1] around holes, then into sheet widths
    let spans = [[a0, a1]];
    for (const [h0, h1] of holes) spans = spans.flatMap(([s0, s1]) => (h1 <= s0 || h0 >= s1 ? [[s0, s1]] : [[s0, h0], [h1, s1]].filter(([p, q]) => q - p > 0.02)));
    let k = 0;
    for (const [s0, s1] of spans) for (let s = s0; s < s1 - 0.01; s += 1.22) {
      const e = Math.min(s1, s + 1.22) - 0.003, w = e - s, h = y1 - y0 - 0.003;
      const g = bx(axis === 'x' ? w : 0.019, h, axis === 'x' ? 0.019 : w);
      // per-sheet grain: start each sheet's texture at its own corner, flip every other one
      projUV(g, k % 2 ? -1.22 : 1.22, 2.44, axis === 'x' ? -w / 2 : 0, -h / 2, axis === 'x' ? 0 : -w / 2);
      const mid = (s + e) / 2;
      const pos = axis === 'x' ? [B.x + mid, fy + y0 + h / 2, B.z + fixed + inward * 0.0095] : [B.x + fixed + inward * 0.0095, fy + y0 + h / 2, B.z + mid];
      // pick one of three seeded sheet variants, hashed from position so neighbours rarely match
      const hv = Math.abs(Math.sin(pos[0] * 12.9898 + pos[1] * 4.1 + pos[2] * 78.233) * 43758.5453) % 1;
      batch.add(g, hv < 0.34 ? 'tocPly' : hv < 0.67 ? 'tocPlyB' : 'tocPlyC', pos);
      k++;
    }
  };
  const ledger = (axis, fixed, a0, a1, inward, holes = []) => {
    let spans = [[a0, a1]];
    for (const [h0, h1] of holes) spans = spans.flatMap(([s0, s1]) => (h1 <= s0 || h0 >= s1 ? [[s0, s1]] : [[s0, h0], [h1, s1]]));
    for (const [s0, s1] of spans) {
      const w = s1 - s0; if (w < 0.05) continue;
      const g = axis === 'x' ? bx(w, 0.089, 0.038) : bx(0.038, 0.089, w);
      projUV(g, 1.22, 2.44);
      const mid = (s0 + s1) / 2;
      batch.add(g, 'tocPly', axis === 'x' ? [B.x + mid, fy + 2.48, B.z + fixed + inward * 0.038] : [B.x + fixed + inward * 0.038, fy + 2.48, B.z + mid]);
    }
  };
  sheet('x', -IZ, -IX, IX, 0, 2.44, 1); sheet('x', -IZ, -IX, IX, 2.44, HIN, 1); ledger('x', -IZ, -IX, IX, 1);
  sheet('z', -IX, -IZ, IZ, 0, 2.44, 1); sheet('z', -IX, -IZ, IZ, 2.44, HIN, 1); ledger('z', -IX, -IZ, IZ, 1);
  sheet('z', IX, -IZ, IZ, 0, 2.44, -1); sheet('z', IX, -IZ, IZ, 2.44, HIN, -1); ledger('z', IX, -IZ, IZ, -1);
  sheet('x', IZ, -IX, IX, 0, 2.44, -1, [doorI]); ledger('x', IZ, -IX, IX, -1, [doorI]);
  sheet('x', IZ, -IX, IX, 2.44, SILL, -1, [doorI]); sheet('x', IZ, -IX, IX, HEAD, HIN, -1, [doorI]);
  sheet('x', IZ, doorI[0], doorI[1], DOOR_H + 0.02, HIN, -1);
  sheet('x', IZ, -IX, IX, SILL, HEAD, -1, [doorI, ...WIN]);
  yield;
  // decals on the sheathing: grade stamps, a crew's paint marks, carpenter's pencil
  const decal = (kind, w, h, pos, rotY, rotZ = 0) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), std({ map: canvasTex(drawSign(kind)), transparent: true, roughness: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }, 'tocDecal'));
    m.position.set(...pos); m.rotation.set(0, rotY, rotZ); m.renderOrder = 1; group.add(m); return m;
  };
  decal('apa', 0.5, 0.25, [B.x + 2.9, fy + 2.05, B.z - IZ + 0.021], 0, 0.04);
  decal('apa2', 0.5, 0.25, [B.x - IX + 0.021, fy + 0.62, B.z - 2.3], Math.PI / 2, -0.03);
  decal('apa', 0.5, 0.25, [B.x + IX - 0.021, fy + 2.15, B.z - 2.0], -Math.PI / 2, 1.57);
  decal('apa2', 0.5, 0.25, [B.x + 3.6, fy + 0.5, B.z + IZ - 0.021], Math.PI, 0.02);
  decal('pencil', 0.4, 0.4, [B.x - 3.2, fy + 2.1, B.z - IZ + 0.021], 0);
  decal('pencil', 0.4, 0.4, [B.x + IX - 0.021, fy + 0.55, B.z + 2.2], -Math.PI / 2, 0.1);
  decal('spray', 0.6, 0.3, [B.x - IX + 0.021, fy + 2.62, B.z + 2.4], Math.PI / 2);
  yield;
  // door casing (2x6 trim) and window reveals' sills
  for (const ix of [doorI[0] - 0.045, doorI[1] + 0.045]) put(bx(0.09, DOOR_H + 0.09, 0.05), 'tocPly', [B.x + ix, fy + (DOOR_H + 0.09) / 2, B.z + IZ - 0.025], null, [1.22, 2.44]);
  put(bx(doorI[1] - doorI[0] + 0.18, 0.09, 0.05), 'tocPly', [B.x + 1, fy + DOOR_H + 0.045, B.z + IZ - 0.025], null, [1.22, 2.44]);
  yield;
  // skirting: rubber cove base
  for (const [ax, ix0, ix1, iz] of [['x', -IX, IX, -IZ + 0.025], ['x', -IX, doorI[0], IZ - 0.025], ['x', doorI[1], IX, IZ - 0.025]]) put(bx(ix1 - ix0, 0.1, 0.012), 'tocRubber', [B.x + (ix0 + ix1) / 2, fy + 0.05, B.z + iz]);
  for (const ix of [-IX + 0.025, IX - 0.025]) put(bx(0.012, 0.1, IZ * 2), 'tocRubber', [B.x + ix, fy + 0.05, B.z]);

  yield;
  // ================= EXTERIOR DRESSING =================
  // steel double blast door, both leaves swung right back to rest 15 degrees off the wall (latched on their
  // hold-back hooks), so the doorway is clear to run through and fight from
  const DZ = B.z + 3.5;
  for (const [hx, sgn] of [[B.x + doorI[0], -1], [B.x + doorI[1], 1]]) {
    const ang = sgn * (Math.PI - 0.26);   // around the hinge
    const leaf = new THREE.Group();
    leaf.position.set(hx, fy, DZ + 0.03); leaf.rotation.y = ang;
    const L = 0.9, add = (g, k, p, r) => { const m = new THREE.Mesh(g, mats[k]); m.position.set(...p); if (r) m.rotation.set(...r); m.castShadow = m.receiveShadow = true; leaf.add(m); };
    const dir = -sgn; // leaf extends from the hinge toward the opening's centre (local +x or -x)
    add(projUV(rbox(L, DOOR_H - 0.02, 0.05, 0.008), 1.5), 'tocOlive', [dir * L / 2, DOOR_H / 2, 0]);
    for (const y of [0.25, 0.8, 1.4, 1.95]) add(bx(L - 0.1, 0.06, 0.04), 'tocOlive', [dir * L / 2, y, -0.045]);           // stiffeners
    for (const y of [0.3, 1.1, 1.9]) add(cylGeo(0.022, 0.022, 0.18, 10, 1), 'tocSteel', [0, y, 0]);                       // hinges
    add(bx(0.03, 0.18, 0.03), 'tocSteel', [dir * (L - 0.08), 1.05, 0.05]);                                                // lever
    add(bx(0.14, 0.025, 0.03), 'tocSteel', [dir * (L - 0.14), 1.12, 0.07]);
    group.add(leaf);
    leaf.updateMatrixWorld(true);
    const c = new THREE.Vector3(dir * L / 2, 0, 0).applyMatrix4(leaf.matrixWorld);
    phys.addBox(c.x, fy + DOOR_H / 2, c.z, L / 2, DOOR_H / 2, 0.04, ang, 'metal', { walkable: false });
    // hold-back hook on the wall that the leaf's lever latches into
    put(bx(0.03, 0.03, 0.2), 'tocSteel', [hx - dir * (L - 0.1), fy + 1.05, DZ + 0.1]);
  }
  yield;
  // steel door frame on the outer face
  for (const ix of [doorI[0] - 0.05, doorI[1] + 0.05]) put(bx(0.1, DOOR_H + 0.1, 0.06), 'tocSteel', [B.x + ix, fy + (DOOR_H + 0.1) / 2, DZ + 0.03]);
  put(bx(doorI[1] - doorI[0] + 0.2, 0.1, 0.06), 'tocSteel', [B.x + 1, fy + DOOR_H + 0.05, DZ + 0.03]);
  yield;
  // caged bulkhead lamp over the door
  const lampP = [B.x + 1, fy + DOOR_H + 0.42, DZ + 0.09];
  put(cylGeo(0.11, 0.11, 0.06, 16, 1), 'tocSteel', [lampP[0], lampP[1], lampP[2] - 0.04], [Math.PI / 2, 0, 0]);
  put(new THREE.SphereGeometry(0.085, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), 'tocLensWarm', [lampP[0], lampP[1], lampP[2] - 0.01], [Math.PI / 2, 0, 0]);
  for (const r of [0.06, 0.09]) put(new THREE.TorusGeometry(r, 0.005, 5, 18), 'tocSteel', [lampP[0], lampP[1], lampP[2] + 0.09 - r * 0.6]);
  for (let k = 0; k < 4; k++) put(new THREE.TorusGeometry(0.095, 0.005, 4, 12, Math.PI), 'tocSteel', lampP, [0, k * Math.PI / 4, Math.PI / 2, 'YXZ']);
  const lampGlow = makeGlow(0xffb070, 0.5, 2.4); lampGlow.position.set(lampP[0], lampP[1], lampP[2] + 0.05); group.add(lampGlow);
  yield;
  // steel shutters over the slits, propped open
  for (const [a, b] of WIN) {
    const cx = B.x + (a + b) / 2;
    put(rbox(b - a + 0.12, 0.42, 0.03, 0.006), 'tocOlive', [cx, fy + HEAD + 0.05 + 0.18, DZ + 0.2], [-1.05, 0, 0], [1.5]);
    put(cylGeo(0.012, 0.012, 0.5, 6, 1), 'tocSteel', [cx, fy + HEAD - 0.07, DZ + 0.2], [0.75, 0, 0]);
    put(bx(b - a, 0.02, 0.03), 'tocSteel', [cx, fy + HEAD + 0.02, DZ + 0.015]);
    // dark glass in the slit
    put(bx(b - a - 0.02, HEAD - SILL - 0.02, 0.01), 'glass', [cx, fy + (SILL + HEAD) / 2, B.z + 3.3]);
  }
  yield;
  // through-wall air conditioner: condenser box outside, grille inside
  const acI = -1.55;
  put(rbox(0.68, 0.44, 0.52, 0.015), 'tocBeige', [B.x + acI, fy + 1.45, DZ + 0.26], null, [1]);
  for (let k = 0; k < 9; k++) put(bx(0.6, 0.012, 0.03), 'tocSteel', [B.x + acI, fy + 1.27 + k * 0.042, DZ + 0.53]);
  put(bx(0.7, 0.03, 0.4), 'tocSteel', [B.x + acI, fy + 1.215, DZ + 0.22]);
  put(cylGeo(0.012, 0.012, 0.5, 6, 1), 'tocSteel', [B.x + acI, fy + 1.0, DZ + 0.22], [0.8, 0, 0]);
  yield;
  // signage: TOC door sign and a spray-stencil
  // paper and painted signs are matte: no mirror glints off a printed sheet
  const sign = (c, w, h, p, transparent = false, rough = 0.95) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), std({ map: canvasTex(c), roughness: rough, metalness: 0, transparent, alphaTest: transparent ? 0.05 : 0, polygonOffset: true, polygonOffsetFactor: -2 }, 'tocSign' + (transparent ? 'T' : ''), { wet: 1 }));
    m.position.set(...p.pos); if (p.rot) m.rotation.set(...p.rot); m.receiveShadow = true; group.add(m); return m;
  };
  sign(drawSign('door'), 0.5, 0.25, { pos: [B.x + 3.2, fy + 1.55, DZ + 0.006] }, false, 0.7); // clear of the open leaf
  sign(drawSign('stencil'), 1.5, 0.75, { pos: [B.x - 2.0, fy + 1.15, DZ + 0.004] }, true);
  yield;
  // roof: sandbag rows on the exposed north and west edges, a SATCOM terminal, whip antennas, a heater flue
  const roofTop = RY + RT;
  S.skipRng(92);
  S.bags.wall(B.x - 4.9, B.z - 3.35, B.x + 4.85, B.z - 3.35, 0.49, { y: roofTop });
  S.bags.wall(B.x - 4.95, B.z - 2.98, B.x - 4.95, B.z + 3.2, 0.49, { y: roofTop });
  phys.addBox(B.x, roofTop + 0.25, B.z - 3.35, 4.9, 0.25, 0.35, 0, 'sandbag');
  phys.addBox(B.x - 4.95, roofTop + 0.25, B.z, 0.35, 0.25, 3.3, 0, 'sandbag');
  yield;
  // sandbag revetment against the side walls, four courses, stepped back like a real blast wall
  for (const sx of [-1, 1]) {
    S.skipRng(76); S.bags.wall(B.x + sx * 5.33, B.z - 3.4, B.x + sx * 5.33, B.z + 3.35, 0.95, { ground: () => by, open: sx > 0 ? [0, 1] : [1, 0], batter: 0.012 });
    phys.addBox(B.x + sx * 5.33, by + 0.48, B.z, 0.35, 0.48, 3.4, 0, 'sandbag', { walkable: true });
  }
  yield;
  // SATCOM: 1.2 m offset dish on a tripod ballasted with sandbags, looking south at 31 degrees
  const sat = [B.x + 3.0, roofTop, B.z + 1.4];
  for (let k = 0; k < 3; k++) {
    const a = k * Math.PI * 2 / 3 + 0.4;
    put(cylGeo(0.02, 0.02, 1.15, 6, 1), 'tocZinc', [sat[0] + Math.cos(a) * 0.35, sat[1] + 0.5, sat[2] + Math.sin(a) * 0.35], [Math.sin(a) * 0.55, 0, -Math.cos(a) * 0.55, 'XYZ']);
    S.bags.bag({ x: sat[0] + Math.cos(a) * 0.68, z: sat[2] + Math.sin(a) * 0.68, y0: roofTop, t: 0.17, L: 0.54, D: 0.36, yaw: a });
  }
  const dish = new THREE.SphereGeometry(0.62, 28, 10, 0, Math.PI * 2, 0, 0.62); dish.scale(1, 0.55, 1);
  const dishRot = [Math.PI / 2 - 0.54, 0, 0];
  put(dish, 'tocWhite', [sat[0], sat[1] + 1.15, sat[2]], dishRot);
  put(cylGeo(0.012, 0.012, 0.8, 6, 1), 'tocZinc', [sat[0], sat[1] + 1.05, sat[2] + 0.32], [1.1, 0, 0]);
  put(cylGeo(0.04, 0.05, 0.14, 10, 1), 'tocWhite', [sat[0], sat[1] + 0.86, sat[2] + 0.66], [1.1, 0, 0]);
  yield;
  // whip antenna on a short mast with guys, and a second whip
  const ant = [B.x - 4.0, roofTop, B.z - 2.6];
  put(cylGeo(0.035, 0.04, 2.4, 8, 1), 'tocOlive', [ant[0], ant[1] + 1.2, ant[2]]);
  put(cylGeo(0.006, 0.012, 3.2, 5, 1), 'tocBlack', [ant[0], ant[1] + 4.0, ant[2]]);
  put(cylGeo(0.005, 0.01, 2.4, 5, 1), 'tocBlack', [B.x - 2.4, roofTop + 1.2, B.z - 2.9]);
  const guys = [];
  for (let k = 0; k < 3; k++) { const a = k * 2.094 + 0.3; guys.push(ant[0], ant[1] + 2.3, ant[2], ant[0] + Math.cos(a) * 1.4, roofTop + 0.05, ant[2] + Math.sin(a) * 1.4); }
  const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(guys, 3));
  group.add(new THREE.LineSegments(gg, mats.wire));
  yield;
  // heater flue with a rain cap
  put(cylGeo(0.07, 0.07, 1.1, 12, 1), 'tocZinc', [B.x - 1.0, roofTop + 0.55, B.z + 2.5]);
  put(new THREE.ConeGeometry(0.16, 0.1, 12), 'tocZinc', [B.x - 1.0, roofTop + 1.2, B.z + 2.5]);
  yield;
  // coax from the antennas over the edge and down the east wall into an entry box; generator feed on the ground
  put(cable([[sat[0], roofTop + 0.86, sat[2] + 0.5], [B.x + 4.2, roofTop + 0.04, B.z + 1.5], [B.x + 5.32, roofTop + 0.02, B.z + 0.6], [B.x + 5.32, RY - 0.05, B.z + 0.6], [B.x + 5.02, RY - 0.4, B.z + 0.58], [B.x + 5.015, fy + 1.9, B.z + 0.55], [B.x + 5.015, fy + 1.55, B.z + 0.5]], 0.011, 64), 'tocBlack', [0, 0, 0]);
  put(cable([[ant[0], roofTop + 0.2, ant[2]], [B.x + 2.0, roofTop + 0.04, B.z - 2.4], [B.x + 5.32, roofTop + 0.02, B.z - 0.2], [B.x + 5.32, RY - 0.05, B.z - 0.1], [B.x + 5.02, RY - 0.4, B.z + 0.3], [B.x + 5.015, fy + 1.9, B.z + 0.36], [B.x + 5.015, fy + 1.55, B.z + 0.38]], 0.009, 64), 'tocBlack', [0, 0, 0]);
  put(rbox(0.25, 0.3, 0.12, 0.01), 'tocOlive', [B.x + 5.06, fy + 1.4, B.z + 0.45], null, [1]);
  if (S.generatorPos) {
    const gp = S.generatorPos;
    put(cable([[gp.x - 0.9, by + 0.5, gp.z], [gp.x - 2, by + 0.03, gp.z - 0.4], [B.x + 3, by + 0.03, B.z + 4.6], [B.x + 2.3, by + 0.04, B.z + 3.62], [B.x + 2.1, fy + 0.25, B.z + 3.55]], 0.016, 64), 'tocBlack', [0, 0, 0]);
  }

  yield;
  // ================= OPS COUNTER (north wall) =================
  const CT = 0.76, CD = 0.85, CX0 = -IX, CX1 = 2.3;
  const czF = -IZ + CD;
  const ctr = (CX0 + CX1) / 2;
  put(bx(CX1 - CX0, 0.038, CD), 'tocPlyTop', [B.x + ctr, fy + CT - 0.019, B.z - IZ + CD / 2], null, [1.22, 2.44]);
  put(bx(CX1 - CX0, 0.089, 0.038), 'tocPly', [B.x + ctr, fy + CT - 0.06, B.z + czF - 0.019], null, [1.22, 2.44]);           // front band
  put(bx(CX1 - CX0, 0.019, CD - 0.1), 'tocPly', [B.x + ctr, fy + 0.16, B.z - IZ + CD / 2], null, [1.22, 2.44]);             // lower shelf
  for (let ix = CX0 + 0.1; ix <= CX1 - 0.05; ix += 1.15) put(bx(0.089, CT - 0.04, 0.038), 'tocPly', [B.x + Math.min(ix, CX1 - 0.05), fy + (CT - 0.04) / 2, B.z + czF - 0.05], null, [1.22, 2.44]);
  put(bx(0.089, CT - 0.04, 0.038), 'tocPly', [B.x + CX1 - 0.05, fy + (CT - 0.04) / 2, B.z + czF - 0.05], null, [1.22, 2.44]);
  solid(B.x + ctr, fy + CT / 2, B.z - IZ + CD / 2, (CX1 - CX0) / 2, CT / 2, CD / 2, 'wood', true);
  yield;
  // wall shelf on steel brackets with binders, a printer, a charger and MRE cases
  const SH = 1.62;
  put(bx(5.6, 0.019, 0.3), 'tocPly', [B.x - 1.8, fy + SH, B.z - IZ + 0.15], null, [1.22, 2.44]);
  for (const ix of [-4.4, -3.0, -1.6, -0.2, 0.9]) { put(bx(0.025, 0.2, 0.004), 'tocSteel', [B.x + ix, fy + SH - 0.1, B.z - IZ + 0.04]); put(bx(0.025, 0.004, 0.26), 'tocSteel', [B.x + ix, fy + SH - 0.012, B.z - IZ + 0.14]); }
  const binderCols = ['tocBlack', 'tocRed', 'tocCableBlue', 'tocWhite', 'tocBlack', 'tocBlack', 'tocYellow', 'tocWhite'];
  for (let i = 0; i < 11; i++) put(bx(0.05 + (i % 3) * 0.012, 0.3, 0.26), binderCols[i % binderCols.length], [B.x - 4.4 + i * 0.075, fy + SH + 0.16, B.z - IZ + 0.15], [0, 0, i === 10 ? 0.3 : 0]);
  put(rbox(0.44, 0.24, 0.3, 0.02), 'tocWhite', [B.x - 2.9, fy + SH + 0.13, B.z - IZ + 0.15]);                                  // printer
  put(bx(0.3, 0.004, 0.2), 'tocBlack', [B.x - 2.9, fy + SH + 0.25, B.z - IZ + 0.2]);
  put(rbox(0.36, 0.1, 0.2, 0.01), 'tocBlack', [B.x - 1.9, fy + SH + 0.06, B.z - IZ + 0.13]);                                    // battery charger
  for (let k = 0; k < 4; k++) put(bx(0.05, 0.11, 0.06), 'tocPolymer', [B.x - 2.03 + k * 0.085, fy + SH + 0.16, B.z - IZ + 0.13]);
  for (let k = 0; k < 4; k++) put(bx(0.008, 0.008, 0.004), 'tocLed', [B.x - 2.03 + k * 0.085, fy + SH + 0.08, B.z - IZ + 0.232]);
  for (let k = 0; k < 2; k++) put(rbox(0.42, 0.26, 0.28, 0.01), 'tocCard', [B.x - 0.75 + k * 0.03, fy + SH + 0.13 + k * 0.26, B.z - IZ + 0.15], [0, k * 0.06, 0]);
  put(rbox(0.07, 0.24, 0.05, 0.01), 'tocPolymer', [B.x + 0.4, fy + SH + 0.12, B.z - IZ + 0.15]);                                // handheld radio
  put(cylGeo(0.004, 0.006, 0.18, 5, 1), 'tocBlack', [B.x + 0.4, fy + SH + 0.33, B.z - IZ + 0.15]);

  yield;
  // ================= WORKSTATION =================
  const MON = [[-2.14, 0.32, 'isr'], [-1.5, 0, 'term'], [-0.86, -0.32, 'spec']];
  const mapCanvas = drawTopoMap(ctx.terrain, ctx.sitesExclusion);
  const screens = new TocScreens(mapCanvas);
  const scrMats = {};
  const monZ = -IZ + 0.36;
  for (const [ix, yaw, key] of MON) {
    const g = new THREE.Group(); g.position.set(B.x + ix, fy + CT, B.z + monZ); g.rotation.y = yaw;
    const add = (geo, mat, p, r) => { const m = new THREE.Mesh(geo, mat); m.position.set(...p); if (r) m.rotation.set(...r); m.castShadow = true; m.receiveShadow = true; g.add(m); return m; };
    add(rbox(0.25, 0.015, 0.2, 0.006), mats.tocPlastic, [0, 0.008, 0]);                         // base
    add(rbox(0.05, 0.3, 0.025, 0.008), mats.tocPlastic, [0, 0.16, -0.04], [-0.08, 0, 0]);         // neck
    add(rbox(0.565, 0.34, 0.035, 0.008), mats.tocPlastic, [0, 0.31, -0.005]);                    // body
    add(rbox(0.3, 0.2, 0.05, 0.02), mats.tocPlastic, [0, 0.31, -0.04]);                          // back hump
    add(bx(0.03, 0.006, 0.004), mats.tocLed, [0.24, 0.147, 0.013]);                              // power LED
    const sm = scrMats[key] = std({ color: 0x020304, roughness: 0.16, metalness: 0, emissive: 0xffffff, emissiveMap: screens.tex[key], emissiveIntensity: 1.35 }, 'tocScreen');
    add(new THREE.PlaneGeometry(0.535, 0.302), sm, [0, 0.315, 0.0126]);
    group.add(g);
  }
  yield;
  // keyboard, mouse on a pad, the operator's mug, a headset, papers
  const kb = drawKeyboard();
  const kbTop = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.137), std({ map: canvasTex(kb), roughness: 0.82 }, 'tocKb'));
  kbTop.rotation.x = -Math.PI / 2 + 0.07; kbTop.position.set(B.x - 1.5, fy + CT + 0.026, B.z - IZ + 0.62); group.add(kbTop);
  put(rbox(0.45, 0.024, 0.145, 0.006), 'tocPlastic', [B.x - 1.5, fy + CT + 0.012, B.z - IZ + 0.62], [0.07, 0, 0]);
  put(bx(0.25, 0.003, 0.21), 'tocBlack', [B.x - 1.08, fy + CT + 0.0015, B.z - IZ + 0.6]);
  const mouse = new THREE.SphereGeometry(0.03, 12, 8); mouse.scale(1, 0.55, 1.75);
  put(mouse, 'tocPlastic', [B.x - 1.08, fy + CT + 0.012, B.z - IZ + 0.6]);
  put(cable([[B.x - 1.08, fy + CT + 0.012, B.z - IZ + 0.55], [B.x - 1.1, fy + CT + 0.006, B.z - IZ + 0.4], [B.x - 1.25, fy + CT + 0.006, B.z - IZ + 0.18], [B.x - 1.3, fy + CT - 0.1, B.z - IZ + 0.05]], 0.0025, 24), 'tocBlack', [0, 0, 0]);
  put(cylGeo(0.042, 0.038, 0.1, 16, 1), 'tocWhite', [B.x - 2.62, fy + CT + 0.05, B.z - IZ + 0.6]);
  put(new THREE.TorusGeometry(0.026, 0.007, 6, 12), 'tocWhite', [B.x - 2.58, fy + CT + 0.05, B.z - IZ + 0.62], [0, -0.5, 0]);
  put(cylGeo(0.039, 0.039, 0.004, 16, 1), 'tocCard', [B.x - 2.62, fy + CT + 0.094, B.z - IZ + 0.6]);  // coffee
  for (let k = 0; k < 5; k++) put(bx(0.21, 0.001, 0.297), 'tocWhite', [B.x - 2.95 + k * 0.03, fy + CT + 0.002 + k * 0.001, B.z - IZ + 0.55 + k * 0.01], [0, 0.2 - k * 0.17, 0]);
  put(new THREE.TorusGeometry(0.085, 0.012, 6, 16, Math.PI * 1.1), 'tocBlack', [B.x - 0.55, fy + CT + 0.02, B.z - IZ + 0.65], [Math.PI / 2, 0, 0]);
  for (const s of [-1, 1]) put(cylGeo(0.035, 0.035, 0.025, 12, 1), 'tocBlack', [B.x - 0.55 + s * 0.085, fy + CT + 0.02, B.z - IZ + 0.65], [0, 0, Math.PI / 2]);
  yield;
  // PC tower under the desk with its LED, a UPS, a power strip
  put(rbox(0.19, 0.42, 0.44, 0.01), 'tocBlack', [B.x - 1.55, fy + 0.4, B.z - IZ + 0.3]);
  put(bx(0.01, 0.01, 0.004), 'tocLed', [B.x - 1.55, fy + 0.58, B.z - IZ + 0.522]);
  put(rbox(0.15, 0.24, 0.36, 0.01), 'tocBlack', [B.x - 1.2, fy + 0.29, B.z - IZ + 0.24]);
  put(rbox(0.4, 0.04, 0.06, 0.008), 'tocWhite', [B.x - 0.8, fy + 0.19, B.z - IZ + 0.12]);
  yield;
  // Toughbook-style rugged laptop: magnesium base with a carry handle, lid open on tactical chat
  const lap = new THREE.Group(); lap.position.set(B.x + 0.05, fy + CT, B.z - IZ + 0.5); lap.rotation.y = -0.25;
  const lapAdd = (geo, mat, p, r) => { const m = new THREE.Mesh(geo, mat); m.position.set(...p); if (r) m.rotation.set(...r); m.castShadow = m.receiveShadow = true; lap.add(m); return m; };
  lapAdd(rbox(0.31, 0.05, 0.26, 0.012), mats.tocBeige, [0, 0.025, 0]);
  lapAdd(rbox(0.16, 0.025, 0.04, 0.01), mats.tocBlack, [0, 0.02, 0.15]);
  const lid = new THREE.Group(); lid.position.set(0, 0.05, -0.12); lid.rotation.x = -0.32; lap.add(lid);
  const lidM = new THREE.Mesh(rbox(0.31, 0.24, 0.025, 0.01), mats.tocBeige); lidM.position.set(0, 0.12, 0); lidM.castShadow = true; lid.add(lidM);
  const chatMat = scrMats.chat = std({ color: 0x020304, roughness: 0.2, emissive: 0xffffff, emissiveMap: screens.tex.chat, emissiveIntensity: 1.1 }, 'tocScreen');
  const chatScr = new THREE.Mesh(new THREE.PlaneGeometry(0.256, 0.16), chatMat); chatScr.position.set(0, 0.125, 0.0135); lid.add(chatScr);
  group.add(lap);
  yield;
  // the decryption spike: a coyote-tan ruggedized box with a stub antenna, cabled to the tower; appears once planted
  const spike = new THREE.Group(); spike.position.set(B.x - 0.95, fy + CT, B.z - IZ + 0.52); spike.rotation.y = 0.35; spike.visible = false;
  const spAdd = (geo, mat, p, r) => { const m = new THREE.Mesh(geo, mat); m.position.set(...p); if (r) m.rotation.set(...r); m.castShadow = true; spike.add(m); return m; };
  spAdd(rbox(0.15, 0.05, 0.1, 0.01), mats.tocCoyote, [0, 0.025, 0]);
  spAdd(rbox(0.13, 0.008, 0.08, 0.003), mats.tocBlack, [0, 0.053, 0]);
  spAdd(cylGeo(0.006, 0.008, 0.16, 6, 1), mats.tocBlack, [0.06, 0.13, -0.03]);
  const spLed = spAdd(bx(0.012, 0.006, 0.004), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 3, 0.5) }), [-0.05, 0.035, 0.051]);
  spAdd(cable([[-0.07, 0.025, -0.04], [-0.2, 0.0, -0.15], [-0.45, -0.02, -0.25], [-0.6, -0.4, -0.2]], 0.004, 24), mats.tocBlack, [0, 0, 0]);
  group.add(spike);
  yield;
  // radio station: an open transit case with two manpack radios, handsets on coiled cords
  const RC = [B.x - 3.75, fy + CT, B.z - IZ + 0.42];
  put(rbox(0.62, 0.36, 0.42, 0.025), 'tocPolymer', [RC[0], RC[1] + 0.18, RC[2]]);
  put(rbox(0.62, 0.42, 0.06, 0.025), 'tocPolymer', [RC[0], RC[1] + 0.56, RC[2] - 0.24], [-0.35, 0, 0]);   // lid
  for (const k of [0, 1]) {
    const y = RC[1] + 0.12 + k * 0.15;
    put(bx(0.56, 0.13, 0.02), 'tocBlack', [RC[0], y, RC[2] + 0.21]);
    put(bx(0.12, 0.05, 0.004), 'tocLed', [RC[0] - 0.14, y + 0.02, RC[2] + 0.222]);
    for (let j = 0; j < 3; j++) put(cylGeo(0.018, 0.018, 0.025, 10, 1), 'tocPlastic', [RC[0] + 0.06 + j * 0.07, y, RC[2] + 0.235], [Math.PI / 2, 0, 0]);
    for (let j = 0; j < 6; j++) put(bx(0.018, 0.014, 0.008), 'tocPlastic', [RC[0] - 0.22 + j * 0.022, y - 0.035, RC[2] + 0.224]);
  }
  for (const s of [-1, 1]) {
    const hp = [RC[0] + s * 0.42, RC[1] + 0.03, RC[2] + 0.18];
    put(rbox(0.06, 0.04, 0.2, 0.015), 'tocBlack', hp, [0, s * 0.3, 0]);
    put(coil([RC[0] + s * 0.2, RC[1] + 0.3, RC[2] + 0.22], [hp[0], hp[1] + 0.02, hp[2] - 0.05], 18, 0.01, 0.1), 'tocBlack', [0, 0, 0]);
  }
  yield;
  // the TOC's wall display: a 50-inch panel on a wall arm, carrying the drone feed
  const wd = new THREE.Group(); wd.position.set(B.x + 1.75, fy + 1.98, B.z - IZ + 0.09);
  const wdAdd = (geo, mat, p) => { const m = new THREE.Mesh(geo, mat); m.position.set(...p); m.castShadow = true; m.receiveShadow = true; wd.add(m); };
  wdAdd(rbox(1.13, 0.66, 0.05, 0.01), mats.tocPlastic, [0, 0, 0]);
  wdAdd(bx(0.3, 0.3, 0.06), mats.tocSteel, [0, 0, -0.055]);
  wdAdd(new THREE.PlaneGeometry(1.1, 0.62), std({ color: 0x020304, roughness: 0.14, emissive: 0xffffff, emissiveMap: screens.tex.isr, emissiveIntensity: 1.2 }, 'tocScreen'), [0, 0, 0.026]);
  wdAdd(bx(0.02, 0.006, 0.004), mats.tocLed, [0.52, -0.32, 0.026]);
  group.add(wd);
  put(cable([[B.x + 1.75, fy + 1.7, B.z - IZ + 0.04], [B.x + 1.8, fy + 1.2, B.z - IZ + 0.03], [B.x + 1.9, fy + CT + 0.02, B.z - IZ + 0.05]], 0.006, 16), 'tocBlack', [0, 0, 0]);
  yield;
  // SOP checklist on the wall beside the station
  sign(drawSign('checklist'), 0.21, 0.28, { pos: [B.x - 0.3, fy + 1.24, B.z - IZ + 0.021] });

  yield;
  // ================= SERVER RACK =================
  const RK = { ix: 3.55, iz: -IZ + 0.52, w: 0.6, d: 1.0, h: 2.0 };
  const rx = B.x + RK.ix, rz = B.z + RK.iz;
  for (const s of [-1, 1]) put(bx(0.012, RK.h, RK.d), 'tocSteel', [rx + s * (RK.w / 2 - 0.006), fy + RK.h / 2, rz]);
  put(bx(RK.w, 0.04, RK.d), 'tocSteel', [rx, fy + RK.h - 0.02, rz]);
  put(bx(RK.w, 0.06, RK.d), 'tocSteel', [rx, fy + 0.03, rz]);
  for (const s of [-1, 1]) put(bx(0.04, RK.h, 0.04), 'tocSteel', [rx + s * (RK.w / 2 - 0.03), fy + RK.h / 2, rz + RK.d / 2 - 0.02]);
  const rack = drawRackFront(), leds = new RackLeds(rack);
  const rackFace = new THREE.Mesh(new THREE.PlaneGeometry(RK.w - 0.08, RK.h - 0.12), std({ map: canvasTex(rack.canvas), emissiveMap: leds.tex, emissive: 0xffffff, emissiveIntensity: 2.2, roughness: 0.5, metalness: 0.4 }, 'tocRack'));
  rackFace.position.set(rx, fy + RK.h / 2, rz + RK.d / 2 - 0.05); group.add(rackFace);
  solid(rx, fy + RK.h / 2, rz, RK.w / 2, RK.h / 2, RK.d / 2, 'metal', false);
  yield;
  // cable management: bundles spilling out of the rack's side and up to the tray
  const trayY = fy + 2.68, trayZ = B.z - IZ + 0.55;
  const bundles = [['tocCableBlue', 0.0], ['tocCableYel', 0.03], ['tocCableGry', -0.03], ['tocBlack', 0.05]];
  for (const [m, o] of bundles) {
    put(cable([[rx - RK.w / 2 + 0.05, fy + 1.4 + o * 4, rz + RK.d / 2 - 0.08], [rx - RK.w / 2 - 0.04, fy + 1.6 + o, rz + 0.3], [rx - RK.w / 2 - 0.02 + o, fy + RK.h + 0.1, rz + 0.05 + o], [rx - 0.5 + o, trayY + 0.02, trayZ + o]], 0.01), m, [0, 0, 0]);
    put(cable([[B.x - 1.5 + o * 3, trayY + 0.02, trayZ + o], [B.x - 1.45 + o * 3, fy + 2.1, B.z - IZ + 0.06], [B.x - 1.45 + o * 3, fy + CT + 0.1, B.z - IZ + 0.05], [B.x - 1.5 + o * 2, fy + 0.6, B.z - IZ + 0.1]], 0.008), m, [0, 0, 0]);
  }
  yield;
  // stacked transit cases beside the rack
  put(rbox(0.62, 0.42, 0.5, 0.03), 'tocPolymer', [B.x + 2.75, fy + 0.21, B.z - IZ + 0.3]);
  put(rbox(0.55, 0.36, 0.45, 0.03), 'tocBlack', [B.x + 2.77, fy + 0.6, B.z - IZ + 0.3], [0, 0.08, 0]);
  solid(B.x + 2.75, fy + 0.4, B.z - IZ + 0.3, 0.31, 0.4, 0.25, 'metal', true);

  yield;
  // ================= CEILING SERVICES =================
  // ladder cable tray on threaded rods with cable bundles laid in it
  const TX0 = -4.4, TX1 = 3.1;
  for (const s of [-1, 1]) put(bx(TX1 - TX0, 0.05, 0.006), 'tocZinc', [B.x + (TX0 + TX1) / 2, trayY, trayZ + s * 0.15]);
  for (let ix = TX0; ix <= TX1; ix += 0.3) put(bx(0.025, 0.012, 0.3), 'tocZinc', [B.x + ix, trayY - 0.02, trayZ]);
  for (let ix = TX0 + 0.3; ix <= TX1; ix += 1.5) for (const s of [-1, 1]) put(cylGeo(0.005, 0.005, HIN - 2.68 + 0.05, 4, 1), 'tocZinc', [B.x + ix, (trayY + fy + HIN) / 2, trayZ + s * 0.17]);
  for (const [m, o] of bundles) put(cable([[B.x + TX0, trayY + 0.005, trayZ + o * 2], [B.x - 1.5, trayY + 0.01, trayZ + o * 2.2], [B.x + 1, trayY + 0.005, trayZ + o * 1.8], [B.x + TX1, trayY + 0.01, trayZ + o * 2]], 0.012, 64), m, [0, 0, 0]);
  yield;
  // coax drops from the roof penetration down to the radio case
  put(cable([[B.x - 4.4, fy + HIN, B.z - IZ + 0.3], [B.x - 4.4, trayY, trayZ - 0.1], [B.x - 4.1, fy + 1.5, B.z - IZ + 0.12], [RC[0] - 0.2, RC[1] + 0.3, RC[2] - 0.15]], 0.009), 'tocBlack', [0, 0, 0]);
  yield;
  // four two-tube fluorescent strips
  const fixtures = [];
  for (const [ix, iz] of [[-2.3, -1.5], [2.0, -1.5], [-2.3, 1.4], [2.0, 1.4]]) {
    const fx = B.x + ix, fz = B.z + iz, fyy = fy + HIN - 0.05;
    put(rbox(1.24, 0.07, 0.24, 0.01), 'tocWhite', [fx, fyy, fz]);
    const tubes = [];
    for (const s of [-1, 1]) {
      const tm = new THREE.Mesh(cylGeo(0.013, 0.013, 1.18, 8, 1), mats.tocTube.clone());
      tm.rotation.z = Math.PI / 2; tm.position.set(fx, fyy - 0.05, fz + s * 0.06); group.add(tm); tubes.push(tm);
    }
    fixtures.push(tubes);
  }
  yield;
  // conduit from the breaker panel by the door up to the lights
  put(rbox(0.36, 0.5, 0.1, 0.01), 'tocWhite', [B.x + 2.45, fy + 1.55, B.z + IZ - 0.05]);
  put(bx(0.3, 0.42, 0.004), 'tocSteel', [B.x + 2.45, fy + 1.55, B.z + IZ - 0.102]);
  put(cylGeo(0.012, 0.012, HIN - 1.8, 6, 1), 'tocZinc', [B.x + 2.45, fy + (HIN + 1.8) / 2, B.z + IZ - 0.04]);
  put(cable([[B.x + 2.45, fy + HIN - 0.03, B.z + IZ - 0.04], [B.x + 2.3, fy + HIN - 0.04, B.z + 1.6], [B.x + 2.0, fy + HIN - 0.04, B.z + 1.45]], 0.012, 16), 'tocZinc', [0, 0, 0]);
  put(rbox(0.07, 0.11, 0.03, 0.005), 'tocWhite', [B.x + 2.15, fy + 1.2, B.z + IZ - 0.03]);                         // light switch

  yield;
  // ================= WALLS: MAP, WHITEBOARD, POSTERS, CLOCK, EXTINGUISHER =================
  const board = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.2), std({ map: canvasTex(drawMapBoard(mapCanvas)), roughness: 0.22, metalness: 0 }, 'tocMap'));
  board.position.set(B.x + IX - 0.03, fy + 1.6, B.z + 0.4); board.rotation.y = -Math.PI / 2; board.receiveShadow = true; group.add(board);
  for (const [dz, dy, w, h] of [[0, 0.62, 2.48, 0.04], [0, -0.62, 2.48, 0.04], [1.22, 0, 0.04, 1.28], [-1.22, 0, 0.04, 1.28]]) put(bx(0.03, h, w), 'tocPly', [B.x + IX - 0.025, fy + 1.6 + dy, B.z + 0.4 + dz], null, [1.22, 2.44]);
  yield;
  // whiteboard with an aluminium frame and marker tray
  const wbM = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.2), std({ map: canvasTex(drawWhiteboard()), roughness: 0.12, metalness: 0 }, 'tocWb'));
  wbM.position.set(B.x - IX + 0.03, fy + 1.55, B.z + 0.1); wbM.rotation.y = Math.PI / 2; group.add(wbM);
  for (const [dz, dy, w, h] of [[0, 0.61, 1.84, 0.025], [0, -0.61, 1.84, 0.025], [0.91, 0, 0.025, 1.24], [-0.91, 0, 0.025, 1.24]]) put(bx(0.03, h, w), 'tocZinc', [B.x - IX + 0.03, fy + 1.55 + dy, B.z + 0.1 + dz]);
  put(bx(0.07, 0.02, 1.0), 'tocZinc', [B.x - IX + 0.06, fy + 0.93, B.z + 0.1]);
  ['tocBlack', 'tocRed', 'tocCableBlue'].forEach((m, k) => put(cylGeo(0.009, 0.009, 0.13, 8, 1), m, [B.x - IX + 0.07, fy + 0.95, B.z - 0.1 + k * 0.06], [Math.PI / 2, 0, 0]));
  put(rbox(0.05, 0.04, 0.13, 0.01), 'tocBlack', [B.x - IX + 0.07, fy + 0.96, B.z + 0.35]);
  sign(drawSign('opsec'), 0.42, 0.59, { pos: [B.x - 0.7, fy + 1.55, B.z + IZ - 0.021], rot: [0, Math.PI, 0] });
  const clockM = sign(drawSign('clock'), 0.3, 0.3, { pos: [B.x + 1, fy + 2.7, B.z + IZ - 0.035], rot: [0, Math.PI, 0] });
  put(cylGeo(0.16, 0.16, 0.04, 24, 1), 'tocBlack', [B.x + 1, fy + 2.7, B.z + IZ - 0.012], [Math.PI / 2, 0, 0]);
  const hands = [];
  for (const [len, w] of [[0.08, 0.012], [0.12, 0.008], [0.12, 0.003]]) {
    const hg = new THREE.PlaneGeometry(w, len); hg.translate(0, len / 2 - 0.01, 0);
    const hm = new THREE.Mesh(hg, new THREE.MeshBasicMaterial({ color: w < 0.005 ? 0xb01010 : 0x151515 }));
    hm.position.set(B.x + 1, fy + 2.7, B.z + IZ - 0.04); hm.rotation.y = Math.PI; group.add(hm); hands.push(hm);
  }
  void clockM;
  yield;
  // fire extinguisher on its bracket by the door
  const FE = [B.x - 0.25, fy + 0.55, B.z + IZ - 0.11];
  put(cylGeo(0.075, 0.075, 0.46, 16, 1), 'tocRed', FE);
  put(new THREE.SphereGeometry(0.075, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2), 'tocRed', [FE[0], FE[1] + 0.23, FE[2]]);
  put(rbox(0.05, 0.07, 0.05, 0.01), 'tocBlack', [FE[0], FE[1] + 0.33, FE[2]]);
  put(bx(0.12, 0.015, 0.03), 'tocBlack', [FE[0] + 0.03, FE[1] + 0.37, FE[2]]);
  put(cable([[FE[0] + 0.02, FE[1] + 0.32, FE[2] + 0.02], [FE[0] + 0.1, FE[1] + 0.2, FE[2] + 0.06], [FE[0] + 0.09, FE[1] - 0.1, FE[2] + 0.07]], 0.008, 16), 'tocBlack', [0, 0, 0]);
  put(bx(0.1, 0.05, 0.04), 'tocSteel', [FE[0], FE[1] + 0.05, FE[2] + 0.07]);
  yield;
  // AC grille inside
  put(rbox(0.64, 0.4, 0.1, 0.01), 'tocWhite', [B.x + acI, fy + 1.45, B.z + IZ - 0.05]);
  for (let k = 0; k < 8; k++) put(bx(0.56, 0.01, 0.03), 'tocBeige', [B.x + acI, fy + 1.3 + k * 0.04, B.z + IZ - 0.11], [0.5, 0, 0]);

  yield;
  // ================= PLANNING TABLE + FURNITURE =================
  const TBL = [B.x + 0.4, fy, B.z + 0.55];
  put(rbox(1.83, 0.045, 0.76, 0.015), 'tocWhite', [TBL[0], TBL[1] + 0.72, TBL[2]]);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) put(cylGeo(0.013, 0.013, 0.7, 8, 1), 'tocZinc', [TBL[0] + sx * 0.78, TBL[1] + 0.35, TBL[2] + sz * 0.3], [sz * 0.05, 0, 0]);
    put(cylGeo(0.012, 0.012, 0.62, 8, 1), 'tocZinc', [TBL[0] + sx * 0.78, TBL[1] + 0.12, TBL[2]], [Math.PI / 2, 0, 0]);
  }
  solid(TBL[0], TBL[1] + 0.37, TBL[2], 0.92, 0.37, 0.38, 'wood', true);
  yield;
  // a printed copy of the map, a closed laptop, a helmet, a handheld, a compass, water
  const printMap = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.6), std({ map: canvasTex(mapCanvas), roughness: 0.8 }, 'tocPrint'));
  printMap.rotation.set(-Math.PI / 2, 0, 0.25); printMap.position.set(TBL[0] - 0.35, TBL[1] + 0.745, TBL[2] + 0.05); group.add(printMap);
  put(rbox(0.33, 0.025, 0.24, 0.01), 'tocPlastic', [TBL[0] + 0.45, TBL[1] + 0.756, TBL[2] - 0.12], [0, -0.3, 0]);
  const helm = new THREE.SphereGeometry(0.13, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2); helm.scale(1, 0.85, 1.15);
  put(helm, 'tocPolymer', [TBL[0] + 0.62, TBL[1] + 0.745, TBL[2] + 0.18], [0, 0.6, 0]);
  put(rbox(0.065, 0.2, 0.045, 0.012), 'tocPolymer', [TBL[0] + 0.15, TBL[1] + 0.77, TBL[2] + 0.22], [Math.PI / 2 - 0.1, 0, 0.7]);
  put(cylGeo(0.04, 0.04, 0.012, 14, 1), 'tocPolymer', [TBL[0] - 0.05, TBL[1] + 0.748, TBL[2] - 0.22]);
  for (let k = 0; k < 2; k++) put(cylGeo(0.033, 0.033, 0.22, 10, 1), 'glass', [TBL[0] + 0.78 - k * 0.08, TBL[1] + 0.85, TBL[2] - 0.25]);
  yield;
  // chairs: two office chairs at the counter, two folding chairs at the table
  const officeChair = (x, z, yaw) => {
    const g = new THREE.Group(); g.position.set(x, fy, z); g.rotation.y = yaw;
    const a = (geo, m, p, r) => { const o = new THREE.Mesh(geo, mats[m]); o.position.set(...p); if (r) o.rotation.set(...r); o.castShadow = true; o.receiveShadow = true; g.add(o); };
    for (let k = 0; k < 5; k++) { const an = k * Math.PI * 2 / 5; a(bx(0.3, 0.03, 0.04), 'tocPlastic', [Math.cos(an) * 0.15, 0.07, Math.sin(an) * 0.15], [0, -an, 0]); a(new THREE.SphereGeometry(0.025, 8, 6), 'tocBlack', [Math.cos(an) * 0.3, 0.025, Math.sin(an) * 0.3]); }
    a(cylGeo(0.025, 0.025, 0.36, 10, 1), 'tocZinc', [0, 0.26, 0]);
    a(rbox(0.48, 0.08, 0.46, 0.035), 'tocBlack', [0, 0.47, 0]);
    a(rbox(0.46, 0.5, 0.07, 0.035), 'tocBlack', [0, 0.82, 0.24], [-0.12, 0, 0]);
    a(bx(0.05, 0.3, 0.03), 'tocPlastic', [0, 0.6, 0.22], [-0.1, 0, 0]);
    for (const s of [-1, 1]) a(rbox(0.05, 0.03, 0.26, 0.01), 'tocPlastic', [s * 0.26, 0.66, 0.02]);
    group.add(g);
    phys.addCylinder(x, z, 0.3, fy, fy + 0.6, 'metal', { noBlock: false });
  };
  officeChair(B.x - 1.45, B.z - IZ + 1.35, 0.15);
  officeChair(B.x - 3.65, B.z - IZ + 1.4, -0.4);
  const foldChair = (x, z, yaw) => {
    const g = new THREE.Group(); g.position.set(x, fy, z); g.rotation.y = yaw;
    const a = (geo, m, p, r) => { const o = new THREE.Mesh(geo, mats[m]); o.position.set(...p); if (r) o.rotation.set(...r); o.castShadow = true; g.add(o); };
    a(rbox(0.42, 0.03, 0.4, 0.01), 'tocBeige', [0, 0.45, 0]);
    a(rbox(0.42, 0.2, 0.02, 0.01), 'tocBeige', [0, 0.78, 0.22], [-0.08, 0, 0]);
    for (const s of [-1, 1]) { a(cylGeo(0.011, 0.011, 0.92, 6, 1), 'tocBeige', [s * 0.2, 0.44, 0.08], [0.32, 0, 0]); a(cylGeo(0.011, 0.011, 0.5, 6, 1), 'tocBeige', [s * 0.2, 0.22, -0.08], [-0.42, 0, 0]); }
    group.add(g);
  };
  foldChair(TBL[0] - 0.4, TBL[2] + 0.7, Math.PI + 0.2);
  foldChair(TBL[0] + 0.5, TBL[2] - 0.72, -0.15);
  yield;
  // floor: anti-fatigue mat, cables to a spider box, ammo cans, water, MRE cases, a ruck with a plate carrier, trash
  put(rbox(1.6, 0.012, 0.8, 0.006), 'tocRubber', [B.x - 1.8, fy + 0.006, B.z - IZ + 1.25]);
  put(rbox(0.32, 0.16, 0.24, 0.02), 'tocYellow', [B.x + 2.9, fy + 0.08, B.z + IZ - 0.5]);
  put(cable([[B.x + 2.1, fy + 0.25, B.z + IZ - 0.02], [B.x + 2.3, fy + 0.02, B.z + IZ - 0.25], [B.x + 2.75, fy + 0.02, B.z + IZ - 0.5]], 0.016, 20), 'tocBlack', [0, 0, 0]);
  put(cable([[B.x + 2.9, fy + 0.04, B.z + IZ - 0.62], [B.x + 3.2, fy + 0.012, B.z + 0.5], [B.x + 3.4, fy + 0.012, B.z - 1.4], [rx, fy + 0.05, rz + RK.d / 2 - 0.1]], 0.012, 40), 'tocBlack', [0, 0, 0]);
  put(cable([[B.x + 2.8, fy + 0.04, B.z + IZ - 0.62], [B.x + 1.5, fy + 0.012, B.z + 0.4], [B.x - 0.5, fy + 0.012, B.z - 1.3], [B.x - 1.2, fy + 0.15, B.z - IZ + 0.3]], 0.01, 40), 'tocYellow', [0, 0, 0]);
  for (let k = 0; k < 5; k++) {
    const x = B.x - IX + 0.35 + (k % 2) * 0.32, z = B.z + 1.5 + Math.floor(k / 2) * 0.2, y = fy + (k === 4 ? 0.19 : 0);
    put(rbox(0.3, 0.19, 0.16, 0.012), 'tocOlive', [x, y + 0.095, z], [0, (k % 3) * 0.05, 0], [0.5]);
    put(bx(0.12, 0.012, 0.025), 'tocSteel', [x, y + 0.2, z]);
  }
  for (let k = 0; k < 3; k++) put(rbox(0.4, 0.26, 0.27, 0.01), 'tocCard', [B.x - IX + 0.3, fy + 0.13 + k * 0.26, B.z - 1.3], [0, k * 0.07 - 0.05, 0]);
  put(rbox(0.38, 0.28, 0.27, 0.03), 'glass', [B.x - IX + 0.75, fy + 0.14, B.z - 1.35]);
  const ruck = rbox(0.4, 0.6, 0.28, 0.1); put(ruck, 'tocCoyote', [B.x - 3.3, fy + 0.3, B.z + IZ - 0.35], [-0.2, 0.4, 0]);
  put(rbox(0.34, 0.42, 0.06, 0.03), 'tocCoyote', [B.x - 3.0, fy + 0.22, B.z + IZ - 0.55], [-0.9, 0.2, 0]);
  put(cylGeo(0.17, 0.15, 0.48, 16, 1), 'tocPolymer', [B.x + 1.9, fy + 0.24, B.z - IZ + 1.1]);
  solid(B.x - IX + 0.5, fy + 0.3, B.z + 1.7, 0.35, 0.3, 0.3, 'metal', true);

  yield;
  // ================= LIGHTS =================
  // fluorescent: cool, slightly green-white; positioned mid-room so it never shines on the exterior
  const light = new THREE.PointLight(0xeaf3ea, 7, 9, 1.5);
  light.position.set(B.x - 0.2, fy + 2.2, B.z - 0.3);
  yield;
  // a static shadow: rendered once (the room doesn't move), giving every desk, chair and rack its contact shadow
  light.castShadow = true;
  light.shadow.mapSize.set(512, 512); light.shadow.bias = -0.003; light.shadow.normalBias = 0.02;
  light.shadow.camera.near = 0.1; light.shadow.camera.far = 9;
  light.shadow.autoUpdate = false; light.shadow.needsUpdate = true;
  group.add(light);
  yield;
  // alarm beacon on the roof over the door: rotating red spot, live only during the hold (intensity, not
  // visibility, so the light count, and so every shader, stays fixed)
  const bcn = [B.x + 1, roofTop + 0.25, B.z + 3.3];
  put(cylGeo(0.09, 0.1, 0.06, 14, 1), 'tocBlack', [bcn[0], bcn[1] - 0.12, bcn[2]]);
  const domeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 0.02, 0.02) });
  const dome = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.17, 14), domeMat); dome.position.set(...bcn); group.add(dome);
  const bGlow = makeGlow(0xff1a10, 1.3, 5); bGlow.position.set(...bcn); bGlow.material.uniforms.uIntensity.value = 0; group.add(bGlow);
  yield;
  // two opposed volumetric beams on a turntable (a mirror beacon), drawn as fog-lit cones: a real light here
  // would shine through the roof into the room (no shadows), and cost every lit pixel in the valley
  const beams = new THREE.Group(); beams.position.set(...bcn); group.add(beams);
  for (const s of [-1, 1]) {
    const cone = makeLightCone(0xff2a14, 16, 16 * Math.tan(0.22), 0);
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), new THREE.Vector3(s, -0.06, 0).normalize());
    beams.add(cone);
  }

  yield;
  // ================= STATE =================
  SITES.terminal.x = B.x - 1.5; SITES.terminal.z = B.z - IZ + 0.9; SITES.terminal.y = fy + 0.9;
  S.terminal = { pos: new THREE.Vector3(B.x - 1.5, fy + 0.9, B.z - IZ + 1.1) };
  yield;
  // the way in, for the AI: the worn path the floor shows (door -> mid-room -> desk), the step outside the door,
  // and the bunker's four outside corners (clear of the sandbag revetments) to get round to the door
  const N = (ix, iz, y = fy) => new THREE.Vector3(B.x + ix, y, B.z + iz);
  S.tocNav = {
    room: { x: B.x, z: B.z, hx: IX, hz: IZ, y0: fy - 0.3, y1: fy + HIN },
    out: N(1, IZ + 2.4, by), door: N(1, IZ + 0.2), mid: N(0.2, 1.0), desk: N(-1.5, -1.6),
    corners: [N(-6.4, -4.6, by), N(6.4, -4.6, by), N(-6.4, IZ + 2.4, by), N(6.4, IZ + 2.4, by)],
  };
  S.bunkerLamp = light;
  S.group.add(group);
  yield;
  // roofs for rain and shelter tests (matches game.js's list)
  const center = new THREE.Vector3(B.x, fy + 1.5, B.z);
  const _v = new THREE.Vector3();
  let flick = 0;
  return {
    center, fy, B,
    update(dt, t) {
      const m = ctx.mission, P = ctx.player;
      const phase = m?.phase || 'insertion';
      const hold = phase === 'hold';
      const near = P ? _v.copy(P.pos).distanceTo(center) < 32 : true;
      spike.visible = phase !== 'insertion';
      spLed.material.color.setRGB(0.2, ((t * 3) | 0) % 2 ? 3 : 0.3, 0.5);
      if (near) {
        screens.update(dt, {
          phase, upload: m?.upload || 0, blocked: !!m?.uploadBlocked, left: (1 - (m?.upload || 0)) * 60,
          enemies: (ctx.ai?.alive || []).filter(e => Math.abs(e.pos.x - O.x) < 80 && Math.abs(e.pos.z - O.z) < 80).map(e => ({ x: e.pos.x, z: e.pos.z })),
          player: P?.pos,
        });
        leds.update(dt, hold && !m?.uploadBlocked ? 1 : 0.2);
        // clock hands (zulu time runs from the briefing's 2140)
        const sec = 21 * 3600 + 40 * 60 + t;
        hands[0].rotation.z = -((sec / 3600) % 12) / 12 * Math.PI * 2;
        hands[1].rotation.z = -((sec / 60) % 60) / 60 * Math.PI * 2;
        hands[2].rotation.z = -(Math.floor(sec) % 60) / 60 * Math.PI * 2;
      }
      // one tube's starter is going: it stutters, worse when the generator is loaded during the hold
      flick -= dt;
      const bad = fixtures[1][0];
      if (flick <= 0) { flick = hold ? 0.04 + Math.random() * 0.25 : 0.3 + Math.random() * 3; bad.userData.on = Math.random() < (hold ? 0.55 : 0.85); }
      const k = bad.userData.on === false ? 0.12 : 1;
      bad.material.color.setRGB(1.5 * k, 1.6 * k, 1.55 * k);
      light.intensity = 7 * (0.94 + 0.06 * k) * (hold ? 0.97 + 0.03 * Math.sin(t * 50) : 1);
      // alarm beacon
      const on = hold ? 1 : 0;
      const a = t * 4.2;
      beams.rotation.y = -a;
      for (const c of beams.children) c.material.uniforms.uIntensity.value = on * 1.6;
      const facing = 0.55 + 0.45 * Math.max(0, Math.cos(a - Math.atan2(P ? P.pos.z - bcn[2] : 0, P ? P.pos.x - bcn[0] : 1)));
      bGlow.material.uniforms.uIntensity.value = on * (1.5 + 8 * facing ** 6);
      domeMat.color.setRGB(0.25 + on * 3.5 * facing, 0.02 + on * 0.2 * facing, 0.02);
    },
  };
}

