// The seabed's material: six dry layers plus quay concrete, height-blended, with brine pools that hold the sky, and sand
// that streams over the surface when the wind gets up (saltation: the thing that makes a desert look alive).
import * as THREE from 'three';
import { U, patchMaterial } from '../../render/shared.js';
import { buildTerrainGeometry } from '../../world/terrainMesh.js';
import { STORM_U } from './storm.js';

export function* createGround(terrain, arrays) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  patchMaterial(mat, {
    key: 'dryground', wet: 0,
    uniforms: { uTAlb: { value: arrays.albedo }, uTNor: { value: arrays.normal }, uTOrm: { value: arrays.orm }, ...STORM_U },
    vertHook: vs => vs
      .replace('#include <common>', '#include <common>\nvarying vec3 vTWorld; varying vec3 vTNormal;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\n vTWorld = (modelMatrix * vec4(transformed, 1.0)).xyz; vTNormal = normalize(mat3(modelMatrix) * objectNormal);'),
    fragHook: fs => fs
      .replace('#include <common>', `#include <common>
        precision highp sampler2DArray;
        varying vec3 vTWorld; varying vec3 vTNormal;
        uniform sampler2DArray uTAlb; uniform sampler2DArray uTNor; uniform sampler2DArray uTOrm;
        uniform sampler2D uMaskTex; uniform sampler2D uMask2Tex; uniform vec2 uTerrainOrigin; uniform float uTerrainSize;
        uniform float uTime; uniform vec2 uWindDir; uniform float uWindStrength; uniform float uGust; uniform float uSand;
        vec3 tAlbedo; float tRough; float tAO; vec3 tNW; float tMirror, tGrain;
        vec3 grain3(vec2 c){ uvec3 v = uvec3(ivec3(c, c.x + c.y * 3.0)) * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return vec3(v >> 8u) / 16777215.0; } // pcg3d: a plain float hash lines the grains up in rows
        float th(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float tvn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(th(i),th(i+vec2(1,0)),f.x), mix(th(i+vec2(0,1)),th(i+vec2(1,1)),f.x), f.y); }
        // snakes of blown sand: long, thin, forking, sliding downwind close to the ground
        float streamers(vec2 p, float t){
          vec2 q = vec2(dot(p, uWindDir), dot(p, vec2(-uWindDir.y, uWindDir.x)));
          q.y += (tvn(q * vec2(0.05, 0.12) - vec2(t * 0.35, 0.0)) - 0.5) * 7.0;
          float a = tvn(vec2(q.x * 0.10 - t * 1.25, q.y * 1.15)), b = tvn(vec2(q.x * 0.23 - t * 2.3, q.y * 2.9 + 7.0));
          float patchy = smoothstep(0.35, 0.75, tvn(q * vec2(0.03, 0.05) - vec2(t * 0.22, 0.0)));
          return smoothstep(0.52, 0.86, a * 0.62 + b * 0.42) * patchy;
        }`)
      .replace('#include <map_fragment>', `
        {
          vec3 wp = vTWorld; vec3 Nw = normalize(vTNormal);
          vec2 mUv = (wp.xz - uTerrainOrigin + 0.5) / uTerrainSize;
          float inGrid = step(abs(wp.x), 219.0) * step(abs(wp.z), 219.0), far = 1.0 - inGrid;
          vec4 m1 = texture2D(uMaskTex, mUv) * inGrid, m2 = texture2D(uMask2Tex, mUv) * inGrid;
          float dist = length(wp - cameraPosition);
          float slope = 1.0 - Nw.y;
          float macro = tvn(wp.xz * 0.045) * 0.6 + tvn(wp.xz * 0.13) * 0.4, wide = tvn(wp.xz * 0.0075) * 0.65 + tvn(wp.xz * 0.021) * 0.35;
          float saltFar = far * smoothstep(0.42, 0.6, wide) * (1.0 - smoothstep(0.02, 0.1, slope));
          float edge = (macro - 0.5) * 0.7;
          float w[7];
          w[0] = 0.62;
          w[1] = clamp(max(m1.g, saltFar) * 1.5 + edge * step(0.05, m1.g + saltFar), 0.0, 1.0);
          w[2] = clamp(m1.b * 1.5 + edge * step(0.05, m1.b), 0.0, 1.0);
          w[3] = smoothstep(0.2, 0.34, slope + (macro - 0.5) * 0.1) * mix(1.0, 0.0, smoothstep(-60.0, -100.0, -wp.z) * 0.0);
          w[4] = clamp(m2.r * 1.3 + edge * step(0.05, m2.r), 0.0, 1.0);
          w[5] = m1.r;
          w[6] = m2.g * 1.7;
          // the steep faces of dunes and drifts are sand, not rock: rock only where the old shore is cut
          float shoreZone = max(smoothstep(92.0, 112.0, wp.z), far); w[3] *= shoreZone; w[0] = max(w[0], (1.0 - shoreZone) * smoothstep(0.12, 0.3, slope));
          float scales[7]; scales[0] = 2.4; scales[1] = 5.0; scales[2] = 3.0; scales[3] = 5.0; scales[4] = 2.0; scales[5] = 4.0; scales[6] = 3.0;
          vec3 tw3 = pow(abs(Nw), vec3(6.0)); tw3 /= (tw3.x + tw3.y + tw3.z);
          vec2 ux = wp.zy / 5.0, uy = wp.xz / 5.0, uz = wp.xy / 5.0;
          float hs[7]; vec4 alb[7]; float maxH = -1.0;
          for (int i = 0; i < 7; i++) {
            hs[i] = -10.0; alb[i] = vec4(0.0);
            if (w[i] < 0.02) continue;
            vec2 uv = wp.xz / scales[i];
            if (i == 3) alb[i] = textureGrad(uTAlb, vec3(ux, 3.0), dFdx(ux), dFdy(ux)) * tw3.x + textureGrad(uTAlb, vec3(uy, 3.0), dFdx(uy), dFdy(uy)) * tw3.y + textureGrad(uTAlb, vec3(uz, 3.0), dFdx(uz), dFdy(uz)) * tw3.z;
            else {
              alb[i] = textureGrad(uTAlb, vec3(uv, float(i)), dFdx(uv), dFdy(uv));
              // a second, larger and turned sample breaks the tiling where the pattern would repeat into the distance
              if (i < 3) { vec2 v2 = mat2(0.809, 0.588, -0.588, 0.809) * uv * 0.37; vec4 a2 = textureGrad(uTAlb, vec3(v2, float(i)), dFdx(v2), dFdy(v2)); alb[i] = mix(alb[i], a2, smoothstep(9.0, 45.0, dist) * 0.6); }
            }
            hs[i] = alb[i].a + w[i] * 1.2; maxH = max(maxH, hs[i]);
          }
          float tw = 0.0; vec3 accA = vec3(0.0), accN = vec3(0.0); vec2 accO = vec2(0.0);
          for (int i = 0; i < 7; i++) {
            float bw = max(hs[i] - maxH + 0.22, 0.0);
            if (bw <= 0.0) continue;
            vec2 uv = wp.xz / scales[i]; vec3 nn; vec2 oo;
            if (i == 3) {
              nn = normalize((textureGrad(uTNor, vec3(ux, 3.0), dFdx(ux), dFdy(ux)).xyz * tw3.x + textureGrad(uTNor, vec3(uy, 3.0), dFdx(uy), dFdy(uy)).xyz * tw3.y + textureGrad(uTNor, vec3(uz, 3.0), dFdx(uz), dFdy(uz)).xyz * tw3.z) * 2.0 - 1.0);
              oo = textureGrad(uTOrm, vec3(ux, 3.0), dFdx(ux), dFdy(ux)).xy * tw3.x + textureGrad(uTOrm, vec3(uy, 3.0), dFdx(uy), dFdy(uy)).xy * tw3.y + textureGrad(uTOrm, vec3(uz, 3.0), dFdx(uz), dFdy(uz)).xy * tw3.z;
            } else {
              nn = textureGrad(uTNor, vec3(uv, float(i)), dFdx(uv), dFdy(uv)).xyz * 2.0 - 1.0;
              oo = textureGrad(uTOrm, vec3(uv, float(i)), dFdx(uv), dFdy(uv)).xy;
            }
            accA += alb[i].rgb * bw; accN += nn * bw; accO += oo * bw; tw += bw;
          }
          accA /= tw; accN /= tw; accO /= tw;
          accA *= 0.80 + 0.36 * macro; accA *= mix(vec3(0.93, 0.95, 1.0), vec3(1.06, 1.0, 0.92), wide);
          // wind-packed sand lies over everything that faces up, thickest in the hollows
          float dustK = smoothstep(0.45, 0.8, tvn(wp.xz * 0.35) * 0.6 + macro * 0.5) * smoothstep(0.86, 0.97, Nw.y) * 0.4;
          accA = mix(accA, vec3(0.42, 0.29, 0.165) * (0.9 + 0.2 * macro), dustK * (1.0 - m2.b));
          vec3 T = normalize(vec3(1.0, 0.0, 0.0) - Nw * Nw.x), B = normalize(cross(T, Nw)), nT = normalize(accN);
          vec3 nw = normalize(T * nT.x * 1.25 + B * nT.y * 1.25 + Nw * nT.z);
          // brine: a skin of the old sea, dead flat, rust-pink at the rim where the salt grows
          float br = m2.b * 1.25 + (macro - 0.5) * 0.35 - accA.r * 0.12, pool = smoothstep(0.42, 0.5, br) * smoothstep(0.97, 0.995, Nw.y);
          float rim = smoothstep(0.24, 0.42, br) * (1.0 - pool) * step(0.02, m2.b);
          accA = mix(accA, vec3(0.62, 0.50, 0.44), rim * 0.7);
          if (pool > 0.001) {
            vec2 rp = vec2(tvn(wp.xz * 5.0 - uWindDir * uTime * 1.6), tvn(wp.xz * 5.0 + 9.0 - uWindDir * uTime * 1.6)) - 0.5;
            nw = normalize(mix(nw, normalize(vec3(rp.x * 0.12 * uWindStrength, 1.0, rp.y * 0.12 * uWindStrength)), pool));
            accA = mix(accA, vec3(0.085, 0.06, 0.05), pool); accO = mix(accO, vec2(1.0, 0.05), pool);
          }
          // sand on the move
          float blow = clamp(uSand * 1.1 + uGust * 0.25, 0.0, 1.0);
          if (blow > 0.02 && dist < 160.0) {
            float st = streamers(wp.xz, uTime) * blow * (1.0 - pool * 0.8) * smoothstep(160.0, 60.0, dist);
            accA = mix(accA, vec3(0.66, 0.50, 0.33), st * 0.62); nw = normalize(mix(nw, Nw, st * 0.7)); accO.y = mix(accO.y, 1.0, st);
          }
          tAlbedo = accA; tRough = accO.y; tAO = accO.x; tNW = nw; tMirror = pool; tGrain = (1.0 - clamp(m2.g * 2.0, 0.0, 1.0)) * (1.0 - clamp(m1.g, 0.0, 1.0) * 0.7);
          diffuseColor.rgb *= tAlbedo;
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * tRough;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n normal = normalize((viewMatrix * vec4(tNW, 0.0)).xyz);')
      .replace('#include <aomap_fragment>', `reflectedLight.indirectDiffuse *= tAO; reflectedLight.indirectSpecular *= mix(0.35, 1.0, tMirror);
        {
          // sand light after John Edwards, "Sand Rendering in Journey" (GDC 2013): a rim sheen, a broad "ocean" highlight
          // toward the low sun, and rare, very bright glints from single grains. All scaled by the sun that actually lands here.
          vec3 V = normalize(cameraPosition - vTWorld), L = uSunDir, H = normalize(V + L);
          vec3 lit = reflectedLight.directDiffuse / max(diffuseColor.rgb, vec3(0.06));
          float nv = max(dot(tNW, V), 0.0), k = 1.0 - tMirror, d = length(cameraPosition - vTWorld);
          float rimS = pow(1.0 - nv, 4.0) * 0.10, ocean = pow(max(dot(normalize(tNW * vec3(1.0, 0.7, 1.0)), H), 0.0), 26.0) * 0.16;
          vec2 cell = floor(vTWorld.xz * 210.0); vec3 g = normalize(grain3(cell) - vec3(0.5, 0.15, 0.5));
          float glint = step(0.9984, dot(reflect(-L, g), V)) * smoothstep(13.0, 2.0, d) * 3.2 * tGrain;
          reflectedLight.directDiffuse += lit * (rimS + ocean + glint) * k * vec3(1.0, 0.86, 0.66);
        }`),
  });
  const mesh = new THREE.Mesh(yield* buildTerrainGeometry(terrain), mat);
  mesh.receiveShadow = true; mesh.frustumCulled = false;
  void U;
  return mesh;
}
