// Creek water: a flowing ribbon following the creek bed with animated flow normals,
// rain ripples, fresnel sky reflections and soft banks.
import * as THREE from 'three';
import { U, FOG_GLSL } from '../render/shared.js';
import { SKY_U } from '../render/sky.js';

export function createCreek(terrain) {
  const pts = terrain.creekPts;
  const pos = [], uv = [], idx = [];
  let s = 0;
  const W = 7;
  let rows = 0;
  let prevLevel = null;
  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i];
    if (Math.abs(x) > 219 || Math.abs(z) > 219) continue;
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let tx = b[0] - a[0], tz = b[1] - a[1];
    const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    const nx = -tz, nz = tx;
    let level = terrain._sampleProfile(terrain.creekBed, i) + 0.42;
    void prevLevel;
    prevLevel = level;
    if (i > 0) s += Math.hypot(x - pts[i - 1][0], z - pts[i - 1][1]);
    for (let k = 0; k <= 4; k++) {
      const o = (k / 4 - 0.5) * 2 * W;
      pos.push(x + nx * o, level, z + nz * o);
      uv.push(k / 4, s / 6);
    }
    if (rows > 0) {
      const r0 = (rows - 1) * 5, r1 = rows * 5;
      for (let k = 0; k < 4; k++) { idx.push(r0 + k, r0 + k + 1, r1 + k, r0 + k + 1, r1 + k + 1, r1 + k); }
    }
    rows++;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();

  // Analytic twilight-sky reflections (with banks darkening the reflection like a mirrored tree line),
  // flow ripples, rain rings, sun glint and fog.
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, ...SKY_U },
    transparent: true, depthWrite: false,
    vertexShader: `
      varying vec2 vWUv; varying vec3 vWW;
      void main(){ vWUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vWW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `
      varying vec2 vWUv; varying vec3 vWW;
      uniform float uTime; uniform float uRain; uniform float uFlash;
      uniform vec3 uZenith, uHorizon, uSunGlow; uniform float uCloudCover;
      ${FOG_GLSL}
      float wh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      vec2 flowN(vec2 uv, float t){
        vec2 p = vec2((uv.x - 0.5) * 14.0, uv.y * 6.0);
        vec2 g = vec2(0.0);
        for (int k = 0; k < 7; k++) {
          float fk = float(k);
          float ang = (wh(vec2(fk, 3.0)) - 0.5) * 2.6;
          vec2 d = vec2(sin(ang), cos(ang));
          float f = 3.0 + fk * 2.1;
          float sp = 1.2 + wh(vec2(fk, 7.0)) * 1.4;
          g += d * cos(dot(d, p) * f - t * sp * f * 0.6 + fk * 1.7) * (0.55 / (1.0 + fk * 0.7));
        }
        return g;
      }
      vec2 rainRip(vec2 p, float t){
        vec2 acc = vec2(0.0);
        for (int k = 0; k < 2; k++) {
          vec2 q = p * (2.2 + float(k)); vec2 id = floor(q); vec2 f = fract(q) - 0.5;
          float ph = fract(t * 1.1 + wh(id + float(k) * 9.0));
          vec2 c = (vec2(wh(id + 1.7), wh(id + 4.3)) - 0.5) * 0.5;
          vec2 d = f - c; float r = length(d);
          acc += normalize(d + 1e-4) * sin((r - ph * 0.45) * 70.0) * smoothstep(0.08, 0.0, abs(r - ph * 0.45)) * (1.0 - ph);
        }
        return acc;
      }
      vec3 skyCol(vec3 r){
        float h = max(r.y, 0.0);
        vec3 c = mix(uHorizon, uZenith, pow(h, 0.45));
        float az = max(dot(normalize(r.xz + 1e-5), normalize(uSunDir.xz)), 0.0);
        c += uSunGlow * pow(1.0 - h, 6.0) * (0.2 + 0.8 * pow(az, 3.0)) * (1.0 - uCloudCover * 0.5);
        return c;
      }
      void main(){
        vec2 fn = flowN(vWUv, uTime) * 0.028 + rainRip(vWW.xz, uTime) * 0.22 * uRain;
        vec3 n = normalize(vec3(fn.x, 1.0, fn.y));
        vec3 v = normalize(vWW - cameraPosition);
        vec3 r = reflect(v, n);
        float fres = 0.02 + 0.98 * pow(1.0 - max(dot(-v, n), 0.0), 5.0);
        float edge = smoothstep(0.08, 0.42, min(vWUv.x, 1.0 - vWUv.x));
        vec3 refl = skyCol(r) * 1.35 * mix(0.18, 1.0, edge);   // banks & trees darken the mirror near the edges
        // mirrored jagged tree line
        float azm = atan(r.z, r.x);
        float tl = 0.06 + 0.2 * (0.5 + 0.5 * sin(azm * 23.0) * sin(azm * 7.3 + 1.0)) + 0.08 * wh(vec2(floor(azm * 40.0), 2.0));
        refl *= mix(0.08, 1.0, smoothstep(tl - 0.02, tl + 0.02, r.y));
        // riffles / foam where the flow quickens
        float foam = smoothstep(0.82, 1.0, sin(vWUv.y * 9.0 - uTime * 2.2 + sin(vWUv.x * 13.0) * 2.0) * 0.5 + 0.5) * smoothstep(0.35, 0.5, abs(vWUv.x - 0.5) + wh(floor(vWW.xz * 2.0)) * 0.15);
        refl += vec3(0.6, 0.65, 0.9) * uFlash;
        float glint = pow(max(dot(r, uSunDir), 0.0), 220.0) * 6.0 * (1.0 - uCloudCover * 0.7);
        vec3 deep = vec3(0.006, 0.012, 0.011);
        vec3 col = mix(deep, refl, fres) + uSunGlow * glint + uHorizon * foam * 0.5;
        float a = mix(0.55, 0.96, fres) * mix(0.45, 1.0, edge);
        col = applyFog(col, vWW);
        gl_FragColor = vec4(col, a);
      }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.renderOrder = 1;
  return mesh;
}
