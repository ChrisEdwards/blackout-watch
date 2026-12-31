// Shared uniforms and material patches: height fog with sun in-scattering, ground mist,
// dynamic wetness (darkening + roughness drop) and synchronized wind deformation.
import * as THREE from 'three';

export const U = {
  uTime: { value: 0 },
  uWindDir: { value: new THREE.Vector2(1, 0) },
  uWindStrength: { value: 0.25 },
  uGust: { value: 0 },
  uWetness: { value: 0 },
  uRain: { value: 0 },
  uFogColor: { value: new THREE.Color(0.1, 0.13, 0.2) },
  uFogSunColor: { value: new THREE.Color(0.6, 0.35, 0.2) },
  uFogDensity: { value: 0.012 },
  uFogFalloff: { value: 0.035 },
  uFogBase: { value: 0 },
  uMistDensity: { value: 0.02 },
  uMistFalloff: { value: 0.35 },
  uMistBase: { value: 0 },
  uSunDir: { value: new THREE.Vector3(-0.86, 0.3, 0.28).normalize() },
  uFlash: { value: 0 },
  uHeightTex: { value: null },
  uMaskTex: { value: null },
  uMask2Tex: { value: null },
  uTerrainOrigin: { value: new THREE.Vector2(-220, -220) },
  uTerrainSize: { value: 441 },
  uPush: { value: new THREE.Vector4(0, -1000, 0, 0) },   // xyz pos, w strength (rotor downwash)
  uPlayerPos: { value: new THREE.Vector3() },
  uPlayerLie: { value: 0 }, // 1 = prone: grass presses flat under the body and in front of the eye
  // axis-aligned footprints (cx, cz, half x, half z) where the procedural grass field never grows: slabs and floors
  uNoGrass: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0)) },
  // camera-occluder dither: xyz subject the camera must see, w strength; radii (core, soft) round the sight line
  uOccl: { value: new THREE.Vector4(0, 0, 0, 0) },
  // the closed space the camera stands in (a hull, a wheelhouse): weather fog starts where the view leaves it. min > max = none
  uRim: { value: new THREE.Vector3(0.50, 0.60, 0.80) }, // soldiers' readability rim light: a level keys it to its own air
  uFogIn0: { value: new THREE.Vector3(1, 1, 1) }, uFogIn1: { value: new THREE.Vector3(-1, -1, -1) },
  uOcclR: { value: new THREE.Vector3(6, 11, 7) },  // x core, y soft edge, z clearance round the camera
};

export const FOG_GLSL = /* glsl */`
uniform vec3 uFogColor; uniform vec3 uFogSunColor; uniform float uFogDensity; uniform float uFogFalloff; uniform float uFogBase;
uniform float uMistDensity; uniform float uMistFalloff; uniform float uMistBase; uniform vec3 uSunDir;
float fogIntegral(float density, float falloff, float base, vec3 ro, vec3 rd, float dist){
  float a = density * exp(-falloff * (ro.y - base));
  float b = rd.y * falloff;
  if (abs(b) < 1e-4) return a * dist;
  return a * (1.0 - exp(-b * dist)) / b;
}
uniform vec3 uFogIn0; uniform vec3 uFogIn1;
float fogAmount(vec3 rd, float dist){
  vec3 ro = cameraPosition; float indoor = 0.0;
  if (all(greaterThan(ro, uFogIn0)) && all(lessThan(ro, uFogIn1))) {
    vec3 t = max((uFogIn0 - ro) / rd, (uFogIn1 - ro) / rd); float ex = min(min(t.x, min(t.y, t.z)), dist);
    indoor = uFogDensity * 0.10 * ex; ro += rd * ex; dist -= ex;
  }
  return indoor + fogIntegral(uFogDensity, uFogFalloff, uFogBase, ro, rd, dist) + fogIntegral(uMistDensity, uMistFalloff, uMistBase, ro, rd, dist);
}
vec3 applyFog(vec3 col, vec3 wp){
  vec3 v = wp - cameraPosition; float dist = length(v); vec3 rd = v / max(dist, 1e-4);
  float amt = fogAmount(rd, dist);
  float f = 1.0 - exp(-amt);
  float sunAmt = pow(max(dot(rd, uSunDir), 0.0), 5.0);
  vec3 fc = mix(uFogColor, uFogSunColor, sunAmt);
  return mix(col, fc, f);
}
float fogFactorAt(vec3 wp){
  vec3 v = wp - cameraPosition; float dist = length(v); vec3 rd = v / max(dist, 1e-4);
  return 1.0 - exp(-fogAmount(rd, dist));
}
`;

export const WIND_GLSL = /* glsl */`
uniform float uTime; uniform vec2 uWindDir; uniform float uWindStrength; uniform float uGust; uniform vec4 uPush;
vec3 windOffset(vec3 wp, float sway, float flutter){
  float phase = dot(wp.xz, vec2(0.071, 0.053));
  float front = sin(uTime * 0.55 - dot(wp.xz, uWindDir) * 0.045) * 0.5 + 0.5;
  float s = uWindStrength * (0.45 + 0.75 * front * (0.4 + uGust));
  float wave = sin(uTime * 1.15 + phase * 2.0) * 0.55 + sin(uTime * 2.35 + phase * 3.7) * 0.25 + 0.6;
  vec2 side = vec2(-uWindDir.y, uWindDir.x);
  vec2 off = uWindDir * s * wave + side * s * 0.22 * sin(uTime * 1.7 + phase * 5.0);
  vec3 o = vec3(off.x, -dot(off, off) * 0.08, off.y) * sway;
  float fl = sin(uTime * (7.0 + s * 6.0) + phase * 31.0 + wp.y * 2.0) * flutter * (0.15 + s);
  o += vec3(fl * 0.04, fl * 0.03, fl * 0.04);
  // helicopter downwash push
  vec3 pd = wp - uPush.xyz; float pl = length(pd.xz);
  if (uPush.w > 0.0 && pl < 22.0) {
    float k = uPush.w * (1.0 - pl / 22.0) * sway;
    o.xz += normalize(pd.xz + 1e-4) * k * (0.8 + 0.4 * sin(uTime * 18.0 + pl));
  }
  return o;
}
`;

// Tree wind, after Crytek's vegetation animation (GPU Gems 3, ch. 16) and SpeedTree's hierarchy:
//  1. main bending: the whole tree leans from its base, phase and gusts taken from the tree's ORIGIN (never per vertex,
//     which is what made crowns shear and jitter), length-preserving so the top drops as it leans, at the tree's own
//     slow natural frequency (taller = slower);
//  2. branch bending: each branch bobs as a unit with its own phase and frequency, amplitude growing to the tip;
//  3. edge flutter: a few millimetres to centimetres of needle-tip shiver, phase-coherent along the branch.
// Gust fronts travel downwind across the forest, so you can watch a gust roll through the canopy.
// aSway = (height / H, distance along branch 0..1, H in local units); aBranch = (branch phase, branch length, card edge).
export const TREE_WIND_GLSL = /* glsl */`
float bwHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec4 bwTri(vec4 x){ x = abs(fract(x + 0.5) * 2.0 - 1.0); return x * x * (3.0 - 2.0 * x); }
vec3 treeWind(vec3 org, vec3 rel, float sc, vec3 sw, vec3 br){
  float Hw = sw.z * sc;
  float seed = bwHash(org.xz);
  vec2 side = vec2(-uWindDir.y, uWindDir.x);
  float x = dot(org.xz, uWindDir), y = dot(org.xz, side);
  float g1 = sin(uTime * 0.42 - x * 0.045 + sin(y * 0.021) * 1.5);
  float g2 = sin(uTime * 0.19 - x * 0.017 + 1.3 + y * 0.009);
  float gust = clamp(0.5 + 0.35 * g1 + 0.3 * g2, 0.0, 1.0);
  float w = uWindStrength * (0.55 + 0.9 * gust * (0.35 + uGust));
  float f0 = 0.2 * sqrt(30.0 / max(Hw, 3.0)) * (0.88 + 0.24 * seed);          // Hz
  vec4 tw = bwTri(vec4(uTime * f0 + seed, uTime * f0 * 1.37 + seed * 3.1, uTime * f0 * 0.71 + seed * 5.3, 0.0)) * 2.0 - 1.0;
  float along = w * (0.55 + 0.3 * tw.x + 0.15 * tw.y);
  float across = w * 0.16 * tw.z;
  vec2 bend = (uWindDir * along + side * across) * 0.024;
  float push = 0.0;
  vec3 pd = org - uPush.xyz; float pl = length(pd.xz);
  if (uPush.w > 0.0 && pl < 26.0) {
    push = uPush.w * (1.0 - pl / 26.0);
    bend += normalize(pd.xz + 1e-4) * push * 0.035 * (0.8 + 0.25 * sin(uTime * 6.0 + pl));
  }
  float hN = clamp(sw.x, 0.0, 1.2);
  vec3 off = vec3(bend.x, 0.0, bend.y) * Hw * hN * hN;
  float L = length(rel);
  off = normalize(rel + off) * L - rel;                                           // keep length: the top dips as it leans
  float bt = sw.y;
  if (bt > 0.0) {
    float ph = br.x * 17.0 + seed * 11.0;
    float bf = 0.9 + 0.6 * fract(br.x * 7.13);
    vec4 bw = bwTri(vec4(uTime * bf + ph, uTime * bf * 0.53 + ph * 1.7, uTime * bf * 3.1 + ph * 2.3 + bt * 0.6, 0.0)) * 2.0 - 1.0;
    float energy = w * (0.45 + 0.55 * gust) + push * 1.6;
    float amp = bt * bt * br.y * sc * (0.006 + 0.03 * energy);
    vec3 bo = vec3(0.0, (bw.x * 0.7 + bw.y * 0.3) * amp, 0.0);
    bo.xz += uWindDir * amp * (0.7 + 0.3 * bw.y) * 0.5;
    bo.y += bw.z * bt * sc * (0.003 + 0.012 * energy) * (0.4 + 0.6 * br.z);   // needle-tip flutter
    off += bo;
  }
  return off;
}
`;
const TREE_VERTEX = /* glsl */`
      #ifdef USE_INSTANCING
        vec3 tOrg = instanceMatrix[3].xyz;
        mat3 bwIm = mat3(instanceMatrix); float s2 = dot(bwIm[0], bwIm[0]);
        vec3 tRel = (instanceMatrix * vec4(position, 1.0)).xyz - tOrg;
        transformed += transpose(bwIm) * treeWind(tOrg, tRel, sqrt(s2), aSway, aBranch) / s2;
      #endif`;

// Ambient light inside big structures: a level may supply GLSL `float ambientAt(vec3 wp, vec3 n)` (0 dark .. 1 open sky),
// applied to every patched material, so hulls, crates and soldiers all darken together below decks. Set it before
// anything compiles; without one, nothing changes.
let AMBIENT = null;
/** Steel stops lamps too. GLSL `float lightPass(vec3 wp, vec3 lw)`: how much of a point light at lw reaches wp (world; just off the lit face).
 *  It may add `float sunPass(vec3 wp, vec3 dir)`: how much sun reaches wp. The shadow map's bias is a thicker slab than a steel wall, so
 *  without it closed rooms get a strip of sun along the foot of the sunward walls. */
let LIGHTPASS = null;
export function setLightWalls(glsl) { LIGHTPASS = glsl; }
export function setAmbientVolume(glsl, uniforms = {}) { AMBIENT = { glsl, uniforms }; }

const VARY_V = `varying vec3 vFogWorld;\n`;
// Camera-occluder fade for instanced trees (cinematics): a tree whose trunk stands near the camera -> subject
// sight line, and is tall enough to reach it, dissolves with an interleaved-gradient-noise dither. Computed
// per instance in the vertex shader; shadow passes are left alone so the forest's shadows never pop.
const OCCL_VERTEX = /* glsl */`
      vOccl = 0.0;
      #ifdef USE_INSTANCING
      if (uOccl.w > 0.001) {
        vec3 oOrg = instanceMatrix[3].xyz; float oS = length(instanceMatrix[0].xyz);
        vec2 oa = cameraPosition.xz, ob = uOccl.xz, op = oOrg.xz, oab = ob - oa;
        float ot = clamp(dot(op - oa, oab) / max(dot(oab, oab), 1e-3), 0.0, 1.0);
        float od = length(oa + oab * ot - op);
        float lineY = mix(cameraPosition.y, uOccl.y, ot);
        float reach = 1.0 - smoothstep(oOrg.y + 30.0 * oS, oOrg.y + 40.0 * oS, lineY);
        float near = 1.0 - smoothstep(uOcclR.z, uOcclR.z + 5.0, length(op - oa));
        vOccl = uOccl.w * max((1.0 - smoothstep(uOcclR.x * mix(0.6, 1.0, oS), uOcclR.y * mix(0.6, 1.0, oS), od)) * reach * step(0.03, ot), near);
      }
      #endif`;
const OCCL_FRAG = /* glsl */`
      if (vOccl > 0.0) { float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); if (ign < vOccl) discard; }`;

// Patch a MeshStandard/Physical material.
// opts: fog (bool), wet (0..1), wind: null | 'instanced', windAttr: attribute name carrying sway (vec2: sway, flutter)
export function patchMaterial(mat, opts = {}) {
  const fog = opts.fog !== false;
  const wet = opts.wet ?? 1.0;
  const wind = opts.wind || null;
  const extraKey = opts.key || '';
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prev && prev !== THREE.Material.prototype.onBeforeCompile) prev(shader, renderer);
    Object.assign(shader.uniforms, U);
    let vs = shader.vertexShader, fs = shader.fragmentShader;
    const attrs = wind === 'tree' ? 'attribute vec3 aSway; attribute vec3 aBranch;\n' + TREE_WIND_GLSL : wind ? 'attribute vec2 aSway;\n' : '';
    vs = vs.replace('#include <common>', '#include <common>\n' + VARY_V + WIND_GLSL + attrs);
    if (wind === 'tree') {
      vs = vs.replace('#include <common>', '#include <common>\nvarying float vOccl; uniform vec4 uOccl; uniform vec3 uOcclR;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>' + TREE_VERTEX + OCCL_VERTEX);
      fs = fs.replace('#include <common>', '#include <common>\nvarying float vOccl;')
        .replace('#include <alphatest_fragment>', OCCL_FRAG + '\n#include <alphatest_fragment>');
    } else if (wind === 'instanced') {
      vs = vs.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 iwp = (instanceMatrix * vec4(position, 1.0)).xyz;
        vec3 wo = windOffset(iwp, aSway.x, aSway.y);
        mat3 bwIm = mat3(instanceMatrix); float s2 = dot(bwIm[0], bwIm[0]);
        transformed += transpose(bwIm) * wo / s2;
      #endif`);
    } else if (wind === 'mesh') {
      vs = vs.replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 mwp = (modelMatrix * vec4(position, 1.0)).xyz;
        transformed += (inverse(mat3(modelMatrix)) * windOffset(mwp, aSway.x, aSway.y));`);
    }
    vs = vs.replace('#include <fog_vertex>', '#include <fog_vertex>\n vFogWorld = cameraPosition + transpose(mat3(viewMatrix)) * mvPosition.xyz;');
    fs = fs.replace('#include <common>', '#include <common>\n' + VARY_V + FOG_GLSL + 'uniform float uWetness; uniform float uFlash;\n');
    if (wet > 0 && fs.includes('roughnessFactor')) {
      fs = fs.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          float exposure = clamp(dot(normal, upV) * 0.55 + 0.6, 0.0, 1.0);
          float wetF = uWetness * exposure * ${wet.toFixed(3)};
          diffuseColor.rgb *= mix(1.0, 0.58, wetF);
          roughnessFactor = mix(roughnessFactor, 0.16 + roughnessFactor * 0.18, wetF);
        }`);
    }
    if (fog) fs = fs.replace('#include <fog_fragment>', 'gl_FragColor.rgb = applyFog(gl_FragColor.rgb, vFogWorld);');
    else fs = fs.replace('#include <fog_fragment>', '');
    if (opts.fragHook) fs = opts.fragHook(fs);
    if (AMBIENT && opts.ambient !== false && fs.includes('reflectedLight')) {
      Object.assign(shader.uniforms, AMBIENT.uniforms);
      fs = fs.replace('void main() {', AMBIENT.glsl + '\nvoid main() {').replace('vec3 totalDiffuse =', '{ float amb = ambientAt(vFogWorld, normalize((vec4(normal, 0.0) * viewMatrix).xyz)); reflectedLight.indirectDiffuse *= amb; reflectedLight.indirectSpecular *= amb; }\n\tvec3 totalDiffuse =');
    }
    if (LIGHTPASS && fs.includes('#include <lights_fragment_begin>')) {
      const call = 'getPointLightInfo( pointLight, geometryPosition, directLight );', sun = 'getDirectionalLightInfo( directionalLight, directLight );';
      fs = fs.replace('void main() {', LIGHTPASS + '\nvoid main() {').replace('#include <lights_fragment_begin>', 'vec3 lpAt = vFogWorld + normalize(cross(dFdx(vFogWorld), dFdy(vFogWorld))) * 0.14;\n' + (() => { // lamps out of range, or behind steel, skip the whole lighting sum
        const c = THREE.ShaderChunk.lights_fragment_begin, i = c.indexOf(call) + call.length, j = c.indexOf('RE_Direct(', i);
        return c.slice(0, i) + '\n if (directLight.visible) { directLight.color *= lightPass(lpAt, cameraPosition + pointLight.position * mat3(viewMatrix)); directLight.visible = directLight.color != vec3(0.0); }' + c.slice(i, j) + 'if (directLight.visible) ' + (LIGHTPASS.includes('float sunPass(') ? c.slice(j).replace(sun, sun + '\n directLight.color *= sunPass(lpAt, uSunDir);') : c.slice(j));
      })());
    }
    if (opts.vertHook) vs = opts.vertHook(vs);
    shader.vertexShader = vs; shader.fragmentShader = fs;
    if (opts.uniforms) Object.assign(shader.uniforms, opts.uniforms);
    mat.userData.shader = shader;
  };
  mat.customProgramCacheKey = () => `bw|${fog}|${wet}|${wind}|${extraKey}`;
  return mat;
}

// Depth material for shadow casting that matches wind deformation + alpha cutout.
export function windDepthMaterial(map, alphaTest = 0.5) {
  const m = new THREE.MeshDepthMaterial({ map, alphaTest, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, U);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + WIND_GLSL + 'attribute vec2 aSway;\n')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 iwp = (instanceMatrix * vec4(position, 1.0)).xyz;
        vec3 wo = windOffset(iwp, aSway.x, aSway.y);
        mat3 bwIm = mat3(instanceMatrix); float s2 = dot(bwIm[0], bwIm[0]);
        transformed += transpose(bwIm) * wo / s2;
      #endif`);
  };
  m.customProgramCacheKey = () => 'bwdepth|' + (map ? 1 : 0);
  return m;
}

// Shadow depth material for trees: same three-level wind as the tree materials, so shadows sway in sync.
export function treeDepthMaterial(map, alphaTest = 0.5) {
  const m = new THREE.MeshDepthMaterial({ map, alphaTest, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, U);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + WIND_GLSL + 'attribute vec3 aSway; attribute vec3 aBranch;\n' + TREE_WIND_GLSL)
      .replace('#include <begin_vertex>', '#include <begin_vertex>' + TREE_VERTEX);
  };
  m.customProgramCacheKey = () => 'bwtreedepth|' + (map ? 1 : 0);
  return m;
}

// Standard PBR material from a texgen set.
export function pbr(set, params = {}, repeat = 1) {
  const m = new THREE.MeshStandardMaterial({
    map: set.map, normalMap: set.normalMap, roughnessMap: set.orm, metalnessMap: set.orm, aoMap: set.orm,
    roughness: 1, metalness: params.metalness ?? 1, envMapIntensity: 1, ...params,
  });
  if (repeat !== 1) m.userData.repeat = repeat;
  return m;
}
