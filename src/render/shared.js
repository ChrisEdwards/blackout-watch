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
vec3 applyFog(vec3 col, vec3 wp){
  vec3 v = wp - cameraPosition; float dist = length(v); vec3 rd = v / max(dist, 1e-4);
  float amt = fogIntegral(uFogDensity, uFogFalloff, uFogBase, cameraPosition, rd, dist)
            + fogIntegral(uMistDensity, uMistFalloff, uMistBase, cameraPosition, rd, dist);
  float f = 1.0 - exp(-amt);
  float sunAmt = pow(max(dot(rd, uSunDir), 0.0), 5.0);
  vec3 fc = mix(uFogColor, uFogSunColor, sunAmt);
  return mix(col, fc, f);
}
float fogFactorAt(vec3 wp){
  vec3 v = wp - cameraPosition; float dist = length(v); vec3 rd = v / max(dist, 1e-4);
  float amt = fogIntegral(uFogDensity, uFogFalloff, uFogBase, cameraPosition, rd, dist)
            + fogIntegral(uMistDensity, uMistFalloff, uMistBase, cameraPosition, rd, dist);
  return 1.0 - exp(-amt);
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

const VARY_V = `varying vec3 vFogWorld;\n`;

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
    vs = vs.replace('#include <common>', '#include <common>\n' + VARY_V + WIND_GLSL + (wind ? 'attribute vec2 aSway;\n' : ''));
    if (wind === 'instanced') {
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

// Standard PBR material from a texgen set.
export function pbr(set, params = {}, repeat = 1) {
  const m = new THREE.MeshStandardMaterial({
    map: set.map, normalMap: set.normalMap, roughnessMap: set.orm, metalnessMap: set.orm, aoMap: set.orm,
    roughness: 1, metalness: params.metalness ?? 1, envMapIntensity: 1, ...params,
  });
  if (repeat !== 1) m.userData.repeat = repeat;
  return m;
}
