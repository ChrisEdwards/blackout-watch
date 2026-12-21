// The storm: Karasu's weather states, the dust wall that closes in from the north all through the infiltration, sand
// driven past the camera, and the sun going down behind it.
import * as THREE from 'three';
import { U, FOG_GLSL } from '../../render/shared.js';
import { SKY_U } from '../../render/sky.js';
import { SHIP } from './layout.js';

const C = (r, g, b) => new THREE.Color(r, g, b);
const V2 = THREE.Vector2, V3 = THREE.Vector3;
const smooth = THREE.MathUtils.smoothstep, lerp = THREE.MathUtils.lerp;

/** shared by the ground, the hull and the particles: sand (how hard it is blowing, 0..1), sandLit (its colour just now) */
export const STORM_U = { uSand: { value: 0 }, uSandLit: { value: C(0.5, 0.35, 0.2) } };

// sand: driven-sand strength. sunEl: sun height in degrees. Every number and colour here is interpolated by Weather.
export const WEATHER = {
  golden: {
    name: 'Clear · Storm Front Approaching', icon: 'cloud', vis: 150, hearing: 1.0,
    fogDensity: 0.0021, fogFalloff: 0.012, mist: 0.0016, mistFalloff: 0.09, rain: 0, wind: 0.34, gust: 0.35, sand: 0.22, sunEl: 15.5,
    cloud: 0.42, cloudDark: 0.0, sun: 7.2, hemi: 1.75, env: 1.0, stars: 0, wet: 0, exposure: 0.92, rays: 0.10,
    fogColor: C(0.52, 0.42, 0.34), fogSun: C(0.95, 0.52, 0.24), zenith: C(0.09, 0.19, 0.38), horizon: C(0.66, 0.50, 0.36), sunGlow: C(0.52, 0.24, 0.085),
    sunColor: C(1.0, 0.66, 0.36), hemiSky: C(0.50, 0.56, 0.70), hemiGround: C(0.40, 0.27, 0.16),
  },
  gusts: {
    name: 'Rising Wind · Blowing Sand', icon: 'cloud', vis: 105, hearing: 0.75,
    fogDensity: 0.0062, fogFalloff: 0.02, mist: 0.010, mistFalloff: 0.16, rain: 0, wind: 0.72, gust: 0.8, sand: 0.55, sunEl: 11.5,
    cloud: 0.5, cloudDark: 0.12, sun: 5.6, hemi: 1.6, env: 0.95, stars: 0, wet: 0, exposure: 0.98, rays: 0.16,
    fogColor: C(0.50, 0.35, 0.23), fogSun: C(0.92, 0.43, 0.16), zenith: C(0.10, 0.15, 0.26), horizon: C(0.62, 0.41, 0.26), sunGlow: C(0.62, 0.24, 0.07),
    sunColor: C(1.0, 0.54, 0.24), hemiSky: C(0.55, 0.50, 0.50), hemiGround: C(0.38, 0.24, 0.13),
  },
  storm: {
    name: 'Haboob · Near-Zero Visibility', icon: 'fog', vis: 27, hearing: 0.45, lightning: true,
    fogDensity: 0.066, fogFalloff: 0.004, mist: 0.03, mistFalloff: 0.25, rain: 0, wind: 1.05, gust: 1.0, sand: 1, sunEl: 5,
    cloud: 1, cloudDark: 0.5, sun: 0.35, hemi: 1.75, env: 0.7, stars: 0, wet: 0, exposure: 1.25, rays: 0.05,
    fogColor: C(0.235, 0.125, 0.055), fogSun: C(0.36, 0.18, 0.07), zenith: C(0.16, 0.085, 0.04), horizon: C(0.24, 0.13, 0.06), sunGlow: C(0.3, 0.13, 0.05),
    sunColor: C(1.0, 0.45, 0.2), hemiSky: C(0.72, 0.44, 0.23), hemiGround: C(0.32, 0.18, 0.08),
  },
  night: {
    name: 'Sandstorm · Last Light Gone', icon: 'fog', vis: 34, hearing: 0.5, lightning: true,
    fogDensity: 0.05, fogFalloff: 0.006, mist: 0.03, mistFalloff: 0.25, rain: 0, wind: 0.95, gust: 1.0, sand: 0.9, sunEl: -4,
    cloud: 1, cloudDark: 0.7, sun: 0.0, hemi: 2.3, env: 0.8, stars: 0, wet: 0, exposure: 1.5, rays: 0.0,
    fogColor: C(0.082, 0.060, 0.050), fogSun: C(0.09, 0.062, 0.048), zenith: C(0.03, 0.024, 0.024), horizon: C(0.075, 0.055, 0.046), sunGlow: C(0.03, 0.015, 0.01),
    sunColor: C(0.5, 0.55, 0.75), hemiSky: C(0.46, 0.38, 0.36), hemiGround: C(0.18, 0.12, 0.08),
  },
  clearing: {
    name: 'Storm Passing', icon: 'cloud', vis: 90, hearing: 0.8,
    fogDensity: 0.013, fogFalloff: 0.03, mist: 0.012, mistFalloff: 0.2, rain: 0, wind: 0.5, gust: 0.4, sand: 0.35, sunEl: -7,
    cloud: 0.3, cloudDark: 0.4, sun: 0.0, hemi: 1.7, env: 0.8, stars: 1, wet: 0, exposure: 1.55, rays: 0.0,
    fogColor: C(0.045, 0.055, 0.085), fogSun: C(0.09, 0.075, 0.08), zenith: C(0.006, 0.014, 0.045), horizon: C(0.10, 0.10, 0.15), sunGlow: C(0.20, 0.09, 0.05),
    sunColor: C(0.5, 0.6, 0.9), hemiSky: C(0.34, 0.42, 0.64), hemiGround: C(0.12, 0.10, 0.09),
  },
};
export const ORDER = ['golden'];

// ---------------- the dust wall ----------------
// A curtain some 700 m high whose middle leads and whose wings lag. The billows are a noise heightfield lit by the real sun
// from the side, turning over as they come; the foot churns, the crest feathers into the sky.
const FROM = new V3(0.17, 0, -0.985).normalize();   // where it comes from: just east of north
const SIDE = new V3(-FROM.z, 0, FROM.x);
const WIDTH = 3100, HEIGHT = 820;

const WALL_VERT = /* glsl */`
uniform float uFront; uniform vec3 uFrom; uniform vec3 uSide; varying vec3 vW; varying vec2 vP;
void main(){
  float s = position.x, y = position.y;
  vP = vec2(s * ${WIDTH.toFixed(1)}, y * ${HEIGHT.toFixed(1)});
  // the face leans back a little and bulges at mid height
  float back = s * s * (120.0 + uFront * 0.10) + y * 70.0 - sin(y * 3.1) * 26.0;
  vec3 wp = uFrom * (uFront + back) + uSide * vP.x + vec3(0.0, vP.y - 14.0, 0.0);
  vW = wp; gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;
const WALL_FRAG = /* glsl */`
varying vec3 vW; varying vec2 vP;
uniform float uTime, uFront, uFlash; uniform vec3 uSunC, uSkyC, uSide, uFrom; uniform float uBoil;
${FOG_GLSL}
float h2(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*f*(f*(f*6.0-15.0)+10.0); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x), mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x), f.y); }
// cauliflower: rounded lobes with sharp creases between them
float billow(vec2 p, float t){
  float s = 0.0, a = 0.55;
  for (int i = 0; i < 6; i++) { float n = n2(p + vec2(0.0, -t * (0.045 + 0.03 * float(i)))); s += a * (1.0 - abs(n * 2.0 - 1.0)); p = mat2(1.62, 1.18, -1.18, 1.62) * p + 3.7; a *= 0.46; }
  return s;
}
void main(){
  float t = uTime * uBoil; vec2 p = vP / 255.0; p.y *= 1.15;
  float warp = n2(p * 0.35 + vec2(t * 0.02, 0.0)); p += vec2(warp * 1.6, warp * 0.9);
  float e = 0.05, h = billow(p, t), hx = billow(p + vec2(e, 0.0), t), hy = billow(p + vec2(0.0, e), t);
  vec3 toward = -uFrom;
  vec3 n = normalize(toward * 0.62 - uSide * (hx - h) / e * 0.26 - vec3(0.0, 1.0, 0.0) * (hy - h) / e * 0.26);
  float y = vP.y / ${HEIGHT.toFixed(1)};
  float dif = pow(max(dot(n, uSunDir) * 0.6 + 0.4, 0.0), 1.5), up = n.y * 0.5 + 0.5, crease = smoothstep(0.25, 0.85, h);
  // sunlight reaches the upper face; the foot stands in the wall's own shadow and in its own dust
  float reach = smoothstep(0.02, 0.6, y);
  vec3 dust = mix(vec3(0.30, 0.165, 0.085), vec3(0.66, 0.42, 0.235), clamp(crease * 0.55 + y * 0.75, 0.0, 1.0));
  vec3 col = dust * (uSunC * dif * mix(0.12, 1.0, reach) * (0.35 + 0.65 * crease) + uSkyC * (0.35 + 0.65 * up) * (0.45 + 0.55 * crease));
  // light scattered through the thin crest
  float crest = 0.72 + (n2(vec2(vP.x / 620.0 + t * 0.01, 3.0)) - 0.5) * 0.42 + (billow(p * 0.6 + 5.0, t) - 0.5) * 0.24;
  float wing = abs(vP.x) / ${WIDTH}.0; crest *= 1.0 - 0.72 * smoothstep(0.35, 1.0, wing);
  float a = 1.0 - smoothstep(crest - 0.09, crest + 0.05, y);
  float sd = max(dot(normalize(vW - cameraPosition), uSunDir), 0.0);
  col += uSunC * vec3(1.0, 0.62, 0.32) * (0.05 + 0.5 * pow(sd, 6.0)) * smoothstep(crest - 0.28, crest, y);
  col *= 1.0 + uFlash * 2.2 * n2(vP / 300.0 + floor(uTime * 3.0));
  float d = length(vW - cameraPosition);
  // haze between here and there, then the last metres dissolve as it takes you
  float f = 1.0 - exp(-d * 0.00010); col = mix(col, uFogColor * 1.05, f);
  a *= smoothstep(1.0, 0.8, wing) * smoothstep(6.0, 70.0, d) * smoothstep(-0.03, 0.02, y + 0.04);
  gl_FragColor = vec4(col, a);
}`;

// ---------------- driven sand ----------------
const SAND_VERT = /* glsl */`
attribute vec4 aSeed; uniform float uTime, uSand, uWindStrength, uPhase; uniform vec2 uWindDir; uniform vec4 uIn0, uIn1; uniform vec2 uInY;
varying float vA; varying vec3 vFogWorld; varying vec2 vUv;
void main(){
  const vec3 B = vec3(30.0, 11.0, 30.0);
  vec3 dir = normalize(vec3(uWindDir.x, -0.05, uWindDir.y));
  float v = 0.75 + aSeed.w * 0.6;
  vec3 p = aSeed.xyz * B + dir * uPhase * v;
  p.y += sin(uTime * (2.0 + aSeed.x * 3.0) + aSeed.z * 30.0) * 0.25;
  vec3 rel = mod(p - cameraPosition + B * 0.5, B) - B * 0.5, wp = cameraPosition + rel;
  float keep = step(aSeed.w, uSand * 1.05);
  // none inside the ship
  if (wp.x > uIn0.x && wp.x < uIn0.y && wp.z > uIn0.z && wp.z < uIn0.w && wp.y < uInY.x) keep = 0.0;
  if (wp.x > uIn1.x && wp.x < uIn1.y && wp.z > uIn1.z && wp.z < uIn1.w && wp.y < uInY.y) keep = 0.0;
  vec4 vc = viewMatrix * vec4(wp, 1.0); vec3 vv = normalize((viewMatrix * vec4(dir, 0.0)).xyz), side = normalize(cross(vv, vec3(0.0, 0.0, 1.0)));
  float len = (0.18 + aSeed.y * 0.5) * (0.35 + uWindStrength);
  gl_Position = projectionMatrix * vec4(vc.xyz + vv * position.y * len + side * position.x * (0.006 + aSeed.z * 0.012), 1.0) * keep;
  vA = keep * (0.12 + aSeed.x * 0.3) * smoothstep(0.35, 2.2, length(rel)) * smoothstep(15.0, 9.0, length(rel.xz)); vFogWorld = wp; vUv = position.xy + 0.5;
}`;
const SAND_FRAG = /* glsl */`
uniform vec3 uSandLit; uniform float uFlash; varying float vA; varying vec3 vFogWorld; varying vec2 vUv;
${FOG_GLSL}
void main(){
  float a = vA * smoothstep(0.0, 0.4, vUv.y) * smoothstep(1.0, 0.6, vUv.y) * (1.0 - abs(vUv.x - 0.5) * 2.0);
  gl_FragColor = vec4(mix(uSandLit * (1.0 + uFlash * 4.0), uFogColor * 1.25, fogFactorAt(vFogWorld)), a);
}`;

export function createSand(count) {
  const quad = new THREE.PlaneGeometry(1, 1), g = new THREE.InstancedBufferGeometry();
  g.index = quad.index; g.attributes.position = quad.attributes.position;
  const n = Math.round(count * 0.8), seeds = new Float32Array(n * 4); for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4)); g.instanceCount = n;
  const S = SHIP, H = S.house;
  const mat = new THREE.ShaderMaterial({ vertexShader: SAND_VERT, fragmentShader: SAND_FRAG, transparent: true, depthWrite: false,
    uniforms: { ...U, ...STORM_U, uPhase: { value: 0 }, uIn0: { value: new THREE.Vector4(S.x0, S.x1, S.z0, S.z1) }, uIn1: { value: new THREE.Vector4(H.x0, H.x1, H.z0, H.z1) }, uInY: { value: new V2(S.deck - 0.2, S.roof) } } });
  const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.renderOrder = 10;
  return { mesh, splash: new THREE.Object3D() };
}

export class Storm {
  constructor(game) {
    this.g = game; this.ctx = game.ctx;
    this.front = 1900;            // metres from the wall to the middle of the map
    this.target = 1900; this.speed = 0;
    this.swallowed = false;
    this.sunAz = Math.atan2(-0.64, -0.72);
    this.dustAcc = 0; this.windPhase = 0;
    SKY_U.uGround.value.setRGB(0.30, 0.21, 0.14);
    const cols = 90, rows = 10, pos = [], idx = [];
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) pos.push(i / cols * 2 - 1, j / rows, 0);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { const a = j * (cols + 1) + i, b = a + cols + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    this.wall = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: WALL_VERT, fragmentShader: WALL_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { ...U, uFront: { value: this.front }, uFrom: { value: FROM }, uSide: { value: SIDE }, uSunC: { value: C(1, 1, 1) }, uSkyC: { value: C(1, 1, 1) }, uBoil: { value: 1 } } }));
    this.wall.frustumCulled = false; this.wall.renderOrder = -5;
    game.scene.add(this.wall);
  }

  /** bring the wall to `front` metres, over `sec` seconds */
  approach(front, sec) { this.target = front; this.speed = Math.abs(this.front - front) / Math.max(0.1, sec); }
  jump(front) { this.front = this.target = front; }

  update(dt) {
    const w = this.ctx.weather, cur = w.cur;
    if (this.front !== this.target) { const s = Math.sign(this.target - this.front); this.front += s * Math.min(Math.abs(this.target - this.front), this.speed * dt); }
    const M = this.wall.material.uniforms;
    M.uFront.value = this.front; this.wall.visible = this.front > -40;
    M.uSunC.value.copy(cur.sunColor).multiplyScalar(cur.sun * 0.27); M.uSkyC.value.copy(cur.hemiSky).multiplyScalar(cur.hemi * 0.30);
    M.uBoil.value = 1;
    // the sun comes down with the weather
    const el = THREE.MathUtils.degToRad(cur.sunEl), d = U.uSunDir.value;
    d.set(Math.cos(this.sunAz) * Math.cos(el), Math.sin(el), Math.sin(this.sunAz) * Math.cos(el)).normalize();
    // wind out of the storm, veering a little with the gusts; the shared weather owns the drift
    STORM_U.uSand.value = cur.sand;
    STORM_U.uSandLit.value.copy(cur.sunColor).multiplyScalar(cur.sun * 0.075).add(new THREE.Color().copy(cur.hemiSky).multiplyScalar(cur.hemi * 0.24)).multiply(C(0.95, 0.72, 0.5));
    const sp = 6 + w.windSpeed() * 1.3; this.windPhase += dt * sp;
    this.g.rain.mesh.material.uniforms.uPhase.value = this.windPhase;
    this._dust(dt);
  }

  // soft sheets of dust that roll past at eye level: thin at first, thick in the storm
  _dust(dt) {
    const fx = this.ctx.fx, cam = this.ctx.camera, w = this.ctx.weather; if (!fx || !cam) return;
    const s = w.cur.sand, inside = this.g.level.sheltered(cam.position);
    this.dustAcc += dt * (inside ? 0 : 3 + s * s * 20);
    const wind = w.windVelocity(new V3()), T = this.ctx.terrain, lit = STORM_U.uSandLit.value;
    while (this.dustAcc > 1) {
      this.dustAcc -= 1;
      const a = Math.random() * 6.283, r = 6 + Math.random() * 34, x = cam.position.x + Math.cos(a) * r - wind.x * 0.6, z = cam.position.z + Math.sin(a) * r - wind.z * 0.6;
      if (this.g.level.sheltered({ x, y: 2, z })) continue;
      const y = T.heightAt(x, z) + 0.3 + Math.random() * (1 + s * 3), near = Math.max(0.35, Math.min(1, r / 20));
      fx.alpha.spawn({ pos: new V3(x, y, z), vel: new V3(wind.x * 0.9, 0.15, wind.z * 0.9), life: 2.4 + Math.random() * 2, size: 1.6, size1: 5 + Math.random() * 5, color: new THREE.Color().copy(lit).multiplyScalar(1.5), alpha: (0.035 + 0.10 * s) * near, drag: 0, wind: 0, type: 0, soft: 2.5, fadeIn: 0.7 });
    }
  }
}
export { FROM as STORM_FROM };
void lerp; void smooth;
