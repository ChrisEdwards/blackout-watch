// Terrain mesh (1m grid in the valley, geometric falloff to distant mountains) and the
// height-blended 6-layer PBR splat material with puddles, wet banks and snowy peaks.
import * as THREE from 'three';
import { U, patchMaterial } from '../render/shared.js';

export const TERRAIN_LAYERS = ['forestFloor', 'moss', 'mud', 'granite', 'gravel', 'roadDirt'];

function axisCoords(half, outerSteps, growth, maxR) {
  const inner = [];
  for (let i = -half; i <= half; i++) inner.push(i);
  const outer = [];
  let step = 1, x = half;
  for (let k = 0; k < outerSteps && x < maxR; k++) { step *= growth; x += step; outer.push(x); }
  return [...outer.slice().reverse().map(v => -v), ...inner, ...outer];
}

/** a generator, for the loading screen: src/boot/turns.js */
export function* buildTerrainGeometry(terrain) {
  const half = terrain.half;
  const ax = axisCoords(half, 120, 1.075, 3200);
  const n = ax.length;
  const pos = new Float32Array(n * n * 3);
  const nor = new Float32Array(n * n * 3);
  const N = terrain.N;
  const H = (x, z) => {
    if (Math.abs(x) <= half && Math.abs(z) <= half && Number.isInteger(x) && Number.isInteger(z)) return terrain.heights[(z + half) * N + (x + half)];
    return terrain.heightFar(x, z);
  };
  for (let j = 0; j < n; j++) {
    if (j % 16 === 0) yield;
    for (let i = 0; i < n; i++) {
      const x = ax[i], z = ax[j];
      const o = (j * n + i) * 3;
      const h = H(x, z);
      pos[o] = x; pos[o + 1] = h; pos[o + 2] = z;
    }
  }
  // normals from neighbouring vertices (handles non-uniform spacing)
  for (let j = 0; j < n; j++) {
    if (j % 64 === 0) yield;
    for (let i = 0; i < n; i++) {
      const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(n - 1, j + 1);
      const hx = (pos[(j * n + i1) * 3 + 1] - pos[(j * n + i0) * 3 + 1]) / (ax[i1] - ax[i0]);
      const hz = (pos[(j1 * n + i) * 3 + 1] - pos[(j0 * n + i) * 3 + 1]) / (ax[j1] - ax[j0]);
      const l = Math.hypot(hx, 1, hz);
      const o = (j * n + i) * 3;
      nor[o] = -hx / l; nor[o + 1] = 1 / l; nor[o + 2] = -hz / l;
    }
  }
  const idx = new Uint32Array((n - 1) * (n - 1) * 6);
  let k = 0;
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1; // a=00 b=10 c=01 d=11
      // diagonal from (1,0) to (0,1) to match Terrain.heightAt
      idx[k++] = a; idx[k++] = c; idx[k++] = b;
      idx[k++] = b; idx[k++] = c; idx[k++] = d;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  g.boundingSphere.radius = 1e5;
  return g;
}

export function makeDataTextures(terrain) {
  const N = terrain.N;
  const hTex = new THREE.DataTexture(terrain.heights, N, N, THREE.RedFormat, THREE.FloatType);
  hTex.minFilter = hTex.magFilter = THREE.NearestFilter;
  hTex.needsUpdate = true;
  const mk = (data) => {
    const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.needsUpdate = true;
    return t;
  };
  return { height: hTex, mask: mk(terrain.mask1), mask2: mk(terrain.mask2) };
}

export function buildTerrainMaterial(arrays) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  const uniforms = { uTAlb: { value: arrays.albedo }, uTNor: { value: arrays.normal }, uTOrm: { value: arrays.orm } };
  patchMaterial(mat, {
    key: 'terrain',
    wet: 0.85,
    uniforms,
    vertHook: (vs) => vs
      .replace('#include <common>', '#include <common>\nvarying vec3 vTWorld; varying vec3 vTNormal;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\n vTWorld = (modelMatrix * vec4(transformed, 1.0)).xyz; vTNormal = normalize(mat3(modelMatrix) * objectNormal);'),
    fragHook: (fs) => fs
      .replace('#include <common>', `#include <common>
        precision highp sampler2DArray;
        varying vec3 vTWorld; varying vec3 vTNormal;
        uniform sampler2DArray uTAlb; uniform sampler2DArray uTNor; uniform sampler2DArray uTOrm;
        uniform sampler2D uMaskTex; uniform sampler2D uMask2Tex; uniform vec2 uTerrainOrigin; uniform float uTerrainSize;
        uniform float uTime; uniform float uRain;
        vec3 tAlbedo; float tRough; float tAO; vec3 tNW;
        float th(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float tvn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(th(i),th(i+vec2(1,0)),f.x), mix(th(i+vec2(0,1)),th(i+vec2(1,1)),f.x), f.y); }
        vec2 rippleN(vec2 p, float t){
          vec2 acc = vec2(0.0);
          for (int k = 0; k < 3; k++) {
            vec2 q = p * (1.6 + float(k) * 0.7) + float(k) * 3.7;
            vec2 id = floor(q); vec2 f = fract(q) - 0.5;
            float ph = fract(t * 0.9 + th(id + float(k)));
            vec2 c = (vec2(th(id + 1.3), th(id + 7.1)) - 0.5) * 0.6;
            vec2 d = f - c; float r = length(d);
            float ring = sin((r - ph * 0.5) * 60.0) * smoothstep(ph * 0.5 + 0.06, ph * 0.5, r) * smoothstep(ph*0.5 - 0.1, ph*0.5, r) * (1.0 - ph);
            acc += normalize(d + 1e-4) * ring;
          }
          return acc;
        }
      `)
      .replace('#include <map_fragment>', `
        {
          vec3 wp = vTWorld; vec3 Nw = normalize(vTNormal);
          vec2 mUv = (wp.xz - uTerrainOrigin + 0.5) / uTerrainSize;
          vec4 m1 = texture2D(uMaskTex, mUv);
          vec4 m2 = texture2D(uMask2Tex, mUv);
          float inGrid = step(abs(wp.x), 219.0) * step(abs(wp.z), 219.0);
          m1 *= inGrid; m2 *= inGrid;
          float slope = 1.0 - Nw.y;
          float macro = tvn(wp.xz * 0.045) * 0.6 + tvn(wp.xz * 0.13) * 0.4;
          float w[6];
          w[0] = 0.6;
          w[1] = clamp(m1.a * 1.2 + smoothstep(0.55, 0.8, macro) * 0.6 - m2.r * 0.3, 0.0, 1.0);
          w[2] = clamp(m1.b * 1.2, 0.0, 1.0);
          w[3] = smoothstep(0.28, 0.5, slope + (macro - 0.5) * 0.15);
          w[4] = m1.g;
          w[5] = m1.r;
          float far = 1.0 - inGrid;
          w[3] = max(w[3], far * smoothstep(0.18, 0.45, slope));
          vec2 uvs[6];
          uvs[0] = wp.xz / 2.2; uvs[1] = wp.xz / 2.6; uvs[2] = wp.xz / 3.0; uvs[3] = wp.xz / 5.0; uvs[4] = wp.xz / 2.0; uvs[5] = wp.xz / 4.0;
          float hs[6]; float maxH = -1.0;
          vec4 alb[6];
          for (int i = 0; i < 6; i++) {
            if (w[i] > 0.02) {
              vec2 uv = uvs[i];
              if (i == 3) {
                vec3 tw3 = pow(abs(Nw), vec3(6.0)); tw3 /= (tw3.x + tw3.y + tw3.z);
                vec2 ux = wp.zy / 5.0, uy = wp.xz / 5.0, uz = wp.xy / 5.0;
                alb[i] = textureGrad(uTAlb, vec3(ux, 3.0), dFdx(ux), dFdy(ux)) * tw3.x + textureGrad(uTAlb, vec3(uy, 3.0), dFdx(uy), dFdy(uy)) * tw3.y + textureGrad(uTAlb, vec3(uz, 3.0), dFdx(uz), dFdy(uz)) * tw3.z;
              } else
              alb[i] = textureGrad(uTAlb, vec3(uv, float(i)), dFdx(uv), dFdy(uv));
              hs[i] = alb[i].a + w[i] * 1.2;
              maxH = max(maxH, hs[i]);
            } else { hs[i] = -10.0; alb[i] = vec4(0.0); }
          }
          float tw = 0.0; vec3 accA = vec3(0.0); vec3 accN = vec3(0.0); vec2 accO = vec2(0.0);
          for (int i = 0; i < 6; i++) {
            float bw = max(hs[i] - maxH + 0.25, 0.0);
            if (bw > 0.0) {
              vec2 uv = uvs[i];
              vec3 nn; vec2 oo;
              if (i == 3) {
                // rock: triplanar normals approximated as perturbation of the geometric normal
                vec3 tw3 = pow(abs(Nw), vec3(6.0)); tw3 /= (tw3.x + tw3.y + tw3.z);
                vec2 ux = wp.zy / 5.0, uy = wp.xz / 5.0, uz = wp.xy / 5.0;
                vec3 nx = textureGrad(uTNor, vec3(ux, 3.0), dFdx(ux), dFdy(ux)).xyz * 2.0 - 1.0;
                vec3 ny = textureGrad(uTNor, vec3(uy, 3.0), dFdx(uy), dFdy(uy)).xyz * 2.0 - 1.0;
                vec3 nz = textureGrad(uTNor, vec3(uz, 3.0), dFdx(uz), dFdy(uz)).xyz * 2.0 - 1.0;
                nn = normalize(nx * tw3.x + ny * tw3.y + nz * tw3.z);
                oo = (textureGrad(uTOrm, vec3(ux, 3.0), dFdx(ux), dFdy(ux)).xy * tw3.x + textureGrad(uTOrm, vec3(uy, 3.0), dFdx(uy), dFdy(uy)).xy * tw3.y + textureGrad(uTOrm, vec3(uz, 3.0), dFdx(uz), dFdy(uz)).xy * tw3.z);
              } else {
                nn = textureGrad(uTNor, vec3(uv, float(i)), dFdx(uv), dFdy(uv)).xyz * 2.0 - 1.0;
                oo = textureGrad(uTOrm, vec3(uv, float(i)), dFdx(uv), dFdy(uv)).xy;
              }
              accA += alb[i].rgb * bw; accN += nn * bw; accO += oo * bw; tw += bw;
            }
          }
          accA /= tw; accN /= tw; accO /= tw;
          // macro tint variation and anti-tiling
          accA *= 0.78 + 0.42 * macro;
          // snowy distant peaks
          float snow = far * smoothstep(250.0, 330.0, wp.y + macro * 60.0) * smoothstep(0.55, 0.2, slope);
          accA = mix(accA, vec3(0.75, 0.78, 0.85), snow); accO.y = mix(accO.y, 0.6, snow);
          // tangent frame (uv = xz)
          vec3 T = normalize(vec3(1.0, 0.0, 0.0) - Nw * Nw.x);
          vec3 B = normalize(cross(T, Nw));
          vec3 nT = normalize(accN);
          vec3 nw = normalize(T * nT.x * 1.4 + B * nT.y * 1.4 + Nw * nT.z);
          // creek banks are permanently damp
          float bank = m2.a;
          accA *= 1.0 - bank * 0.4; accO.y = mix(accO.y, 0.25, bank);
          // rain puddles in ruts / low mud
          float hLow = 1.0 - (accA.r + accA.g) * 0.5;
          float puddle = smoothstep(1.0 - uWetness * 0.6, 1.06 - uWetness * 0.6, m2.b * (0.75 + hLow * 0.4) + (macro - 0.5) * 0.2) * step(0.05, uWetness);
          // per-pixel gate on the true surface: flat ground only, and nothing in the creek or on its banks
          puddle *= smoothstep(0.965, 0.99, Nw.y) * (1.0 - smoothstep(0.02, 0.2, bank));
          if (puddle > 0.001) {
            vec2 rip = rippleN(wp.xz, uTime) * uRain;
            vec3 pn = normalize(vec3(rip.x * 0.35, 1.0, rip.y * 0.35));
            nw = normalize(mix(nw, pn, puddle));
            accA = mix(accA, accA * 0.35, puddle);
            accO.y = mix(accO.y, 0.14, puddle);
            accO.x = mix(accO.x, 0.35, puddle);
          }
          tAlbedo = accA; tRough = accO.y; tAO = accO.x; tNW = nw;
          diffuseColor.rgb *= tAlbedo;
        }
      `)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * tRough;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n normal = normalize((viewMatrix * vec4(tNW, 0.0)).xyz);')
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= tAO; reflectedLight.indirectSpecular *= mix(1.0, tAO, 0.6);'),
  });
  return mat;
}

export function* createTerrainMesh(terrain, arrays) {
  const geo = yield* buildTerrainGeometry(terrain);
  const mat = buildTerrainMaterial(arrays);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.frustumCulled = false;
  return mesh;
}
