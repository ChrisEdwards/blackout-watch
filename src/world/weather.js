// Dynamic weather: Overcast Breeze -> Driving Rain & Wind Gusts -> Dense Ridge Fog, cycling every 3-4 min
// with scripted escalation. Drives fog, sky, light, wetness, wind, rain streaks, splashes and lightning.
import * as THREE from 'three';
import { U, FOG_GLSL } from '../render/shared.js';
import { SKY_U } from '../render/sky.js';

const C = (r, g, b) => new THREE.Color(r, g, b);

export const WEATHER = {
  overcast: {
    name: 'Overcast Breeze', icon: 'cloud', vis: 150, hearing: 1.0,
    fogDensity: 0.0105, fogFalloff: 0.028, mist: 0.012, mistFalloff: 0.3, rain: 0, wind: 0.3, gust: 0.25,
    cloud: 0.55, cloudDark: 0.12, sun: 4.6, hemi: 2.3, env: 1.3, stars: 0.7, wet: 0, exposure: 1.55,
    fogColor: C(0.07, 0.095, 0.15), fogSun: C(0.62, 0.32, 0.14), zenith: C(0.01, 0.028, 0.08), horizon: C(0.2, 0.2, 0.27), sunGlow: C(1.5, 0.55, 0.18),
    sunColor: C(1.0, 0.62, 0.36), rays: 0.75,
  },
  rain: {
    name: 'Driving Rain & Wind Gusts', icon: 'rain', vis: 70, hearing: 0.55,
    fogDensity: 0.024, fogFalloff: 0.02, mist: 0.03, mistFalloff: 0.25, rain: 1, wind: 0.95, gust: 1.0,
    cloud: 0.98, cloudDark: 0.72, sun: 0.9, hemi: 1.7, env: 1.0, stars: 0, wet: 1, exposure: 1.8,
    fogColor: C(0.04, 0.05, 0.065), fogSun: C(0.13, 0.1, 0.09), zenith: C(0.008, 0.012, 0.022), horizon: C(0.06, 0.07, 0.085), sunGlow: C(0.25, 0.14, 0.08),
    sunColor: C(0.75, 0.62, 0.55), rays: 0.12,
  },
  fog: {
    name: 'Dense Ridge Fog', icon: 'fog', vis: 30, hearing: 0.85,
    fogDensity: 0.058, fogFalloff: 0.012, mist: 0.11, mistFalloff: 0.18, rain: 0.06, wind: 0.12, gust: 0.1,
    cloud: 0.9, cloudDark: 0.4, sun: 1.3, hemi: 2.0, env: 1.2, stars: 0, wet: 0.55, exposure: 1.7,
    fogColor: C(0.1, 0.115, 0.135), fogSun: C(0.3, 0.22, 0.16), zenith: C(0.02, 0.03, 0.05), horizon: C(0.12, 0.13, 0.15), sunGlow: C(0.5, 0.3, 0.16),
    sunColor: C(0.9, 0.65, 0.45), rays: 0.35,
  },
};
const ORDER = ['overcast', 'rain', 'fog'];
const COL_KEYS = ['fogColor', 'fogSun', 'zenith', 'horizon', 'sunGlow', 'sunColor'];

export class Weather {
  /** set: a level's own { table, order }; the default is Mission 01's overcast -> rain -> fog cycle */
  constructor(ctx, { table = WEATHER, order = ORDER, windAngle = Math.atan2(0.38, 0.92) } = {}) {
    this.ctx = ctx;
    this.table = table; this.order = order;
    const first = table[order[0]];
    this.numKeys = Object.keys(first).filter(k => typeof first[k] === 'number'); // a level may add its own numbers (sand, sun height)
    this.colKeys = [...COL_KEYS, ...['hemiSky', 'hemiGround'].filter(k => first[k])];
    this.cur = this._clone(first);
    this.from = this._clone(first);
    this.to = first;
    this.state = order[0];
    this.t = 1; this.dur = 1;
    this.timer = 200;
    this.locked = false;
    this.windAngle = windAngle;
    this.windDir = new THREE.Vector2(Math.cos(windAngle), Math.sin(windAngle));
    this.windStrength = 0.3;
    this.gustLevel = 0;
    this.wetness = 0;
    this.flash = 0;
    this.flashK = ctx.level?.weather?.flash ?? 1; // how hard lightning hits: pale places and thick dust need far less
    this.nextLightning = 12;
    this.lightningSeq = [];
    this.listeners = [];
  }

  _clone(s) {
    const o = {};
    for (const k of this.numKeys) o[k] = s[k];
    for (const k of this.colKeys) o[k] = s[k].clone();
    return o;
  }

  get visibility() { return this.cur.vis; }
  get hearing() { return this.cur.hearing; }
  get rainAmount() { return this.cur.rain; }
  get name() { return this.table[this.state].name; }
  // wind velocity in m/s on the XZ plane (for ballistics / smoke)
  windVelocity(out = new THREE.Vector3()) {
    const sp = this.windStrength * 13 + this.gustLevel * 5;
    return out.set(this.windDir.x * sp, 0, this.windDir.y * sp);
  }
  windSpeed() { return this.windStrength * 13 + this.gustLevel * 5; }

  set(state, duration = 25, lock = false) {
    if (!this.table[state]) return;
    this.from = this._clone(this.cur);
    this.to = this.table[state];
    this.state = state;
    this.t = 0; this.dur = Math.max(0.01, duration);
    this.locked = lock;
    this.timer = 180 + Math.random() * 60;
    this.listeners.forEach(f => f(state));
  }
  onChange(f) { this.listeners.push(f); }

  update(dt, time) {
    if (!this.locked) {
      this.timer -= dt;
      if (this.timer <= 0) this.set(this.order[(this.order.indexOf(this.state) + 1) % this.order.length], 30);
    }
    if (this.t < 1) {
      this.t = Math.min(1, this.t + dt / this.dur);
      const k = this.t * this.t * (3 - 2 * this.t);
      for (const key of this.numKeys) this.cur[key] = this.from[key] + (this.to[key] - this.from[key]) * k;
      for (const key of this.colKeys) this.cur[key].copy(this.from[key]).lerp(this.to[key], k);
    }
    const c = this.cur;
    // wind: slowly veering direction + gust noise
    this.windAngle += Math.sin(time * 0.013) * dt * 0.02;
    this.windDir.set(Math.cos(this.windAngle), Math.sin(this.windAngle));
    const gustN = Math.max(0, Math.sin(time * 0.31) * Math.sin(time * 0.173 + 1.3) * 1.4 + Math.sin(time * 1.1) * 0.2);
    this.gustLevel = THREE.MathUtils.lerp(this.gustLevel, gustN * c.gust, 1 - Math.exp(-dt * 1.5));
    this.windStrength = c.wind;
    // wetness accumulates and dries
    const target = Math.max(c.wet, c.rain);
    const rate = target > this.wetness ? 1 / 35 : 1 / 140;
    this.wetness += Math.sign(target - this.wetness) * Math.min(Math.abs(target - this.wetness), rate * dt);
    // lightning during heavy rain
    this.flash = Math.max(0, this.flash - dt * 6);
    if (c.rain > 0.7 || this.to.lightning) {
      this.nextLightning -= dt;
      if (this.nextLightning <= 0) {
        this.nextLightning = 9 + Math.random() * 18;
        this.lightningSeq = [0, 0.08 + Math.random() * 0.05, 0.22 + Math.random() * 0.1].map(x => time + x);
        const dist = 400 + Math.random() * 1800;
        this.ctx.audio?.thunder(dist / 343 * 0.35 + 0.4, 1 - dist / 2600);
      }
    }
    while (this.lightningSeq.length && this.lightningSeq[0] <= time) { this.lightningSeq.shift(); this.flash = (0.7 + Math.random() * 0.6) * this.flashK; }

    // ---- push to shared uniforms ----
    U.uWindDir.value.copy(this.windDir);
    U.uWindStrength.value = this.windStrength + this.gustLevel * 0.45;
    U.uGust.value = this.gustLevel;
    U.uWetness.value = this.wetness;
    U.uRain.value = c.rain;
    U.uFogDensity.value = c.fogDensity;
    U.uFogFalloff.value = c.fogFalloff;
    U.uMistDensity.value = c.mist;
    U.uMistFalloff.value = c.mistFalloff;
    U.uFogColor.value.copy(c.fogColor).multiplyScalar(1 + this.flash * 1.5);
    U.uFogSunColor.value.copy(c.fogSun);
    U.uFlash.value = this.flash;
    SKY_U.uZenith.value.copy(c.zenith);
    SKY_U.uHorizon.value.copy(c.horizon);
    SKY_U.uSunGlow.value.copy(c.sunGlow);
    SKY_U.uCloudCover.value = c.cloud;
    SKY_U.uCloudDark.value = c.cloudDark;
    SKY_U.uStars.value = c.stars;
    SKY_U.uSkyFog.value = c.mist * 3;
  }
}

// ---------------- rain streaks ----------------
const RAIN_VERT = /* glsl */`
attribute vec4 aSeed;
uniform float uTime; uniform vec2 uWindDir; uniform float uWindStrength; uniform float uRain; uniform vec4 uRoofs[6];
varying float vA; varying vec3 vFogWorld; varying vec2 vUv;
void main(){
  const vec3 B = vec3(34.0, 22.0, 34.0);
  float speed = 9.0 + aSeed.w * 3.0;
  vec3 wind = vec3(uWindDir.x, 0.0, uWindDir.y) * (uWindStrength * 9.0);
  vec3 vel = vec3(wind.x, -speed, wind.z);
  vec3 p = aSeed.xyz * B + vel * uTime;
  vec3 cam = cameraPosition;
  vec3 rel = mod(p - cam + B * 0.5, B) - B * 0.5;
  vec3 wp = cam + rel;
  float keep = step(aSeed.w, uRain);
  for (int i = 0; i < 6; i++) {
    vec4 r = uRoofs[i];
    if (r.z > 0.0 && abs(wp.x - r.x) < r.z && abs(wp.z - r.y) < r.w && wp.y < 10.0 + cam.y) keep = 0.0;
  }
  // stretch along velocity in view space
  vec3 vdir = normalize(vel);
  vec4 vc = viewMatrix * vec4(wp, 1.0);
  vec3 vv = normalize((viewMatrix * vec4(vdir, 0.0)).xyz);
  vec3 side = normalize(cross(vv, vec3(0.0, 0.0, 1.0)));
  float len = 0.55 + aSeed.w * 0.25;
  vec3 pos = vc.xyz + vv * position.y * len + side * position.x * 0.012;
  gl_Position = projectionMatrix * vec4(pos, 1.0) * keep;
  vA = keep * (0.2 + aSeed.w * 0.15) * smoothstep(0.5, 3.0, length(rel));
  vFogWorld = wp; vUv = position.xy + 0.5;
}`;
const RAIN_FRAG = /* glsl */`
uniform float uFlash; uniform vec3 uRainColor;
varying float vA; varying vec3 vFogWorld; varying vec2 vUv;
${FOG_GLSL}
void main(){
  float a = vA * smoothstep(0.0, 0.5, vUv.y) * smoothstep(1.0, 0.5, vUv.y) * (1.0 - abs(vUv.x - 0.5) * 2.0);
  vec3 col = uRainColor * (1.0 + uFlash * 6.0);
  float f = fogFactorAt(vFogWorld);
  col = mix(col, uFogColor * 1.5, f);
  gl_FragColor = vec4(col, a);
}`;

// Rain impacts. Rings only form on standing water (puddles, read from the terrain puddle mask and gated on
// flat ground and wetness); creek rings live in the water shader. Everywhere else a drop makes a tiny dry
// bounce of droplets, never a ring.
const SPLASH_VERT = /* glsl */`
attribute vec4 aSeed;
uniform float uTime; uniform float uRain; uniform float uWetness;
uniform sampler2D uHeightTex; uniform sampler2D uMask2Tex; uniform vec2 uTerrainOrigin; uniform float uTerrainSize;
varying vec2 vUv; varying float vLife; varying float vA; varying float vWater; varying float vSeed;
float hh(float n){ return fract(sin(n) * 43758.5453); }
float terrainH(vec2 p){
  vec2 g = p - uTerrainOrigin; vec2 i = floor(g); vec2 f = g - i; ivec2 c = ivec2(i);
  float h00 = texelFetch(uHeightTex, c, 0).r, h10 = texelFetch(uHeightTex, c + ivec2(1,0), 0).r;
  float h01 = texelFetch(uHeightTex, c + ivec2(0,1), 0).r, h11 = texelFetch(uHeightTex, c + ivec2(1,1), 0).r;
  if (f.x + f.y <= 1.0) return h00 + (h10 - h00) * f.x + (h01 - h00) * f.y;
  return h11 + (h01 - h11) * (1.0 - f.x) + (h10 - h11) * (1.0 - f.y);
}
void main(){
  float period = 0.45 + aSeed.z * 0.3;
  float tt = uTime / period + aSeed.w * 10.0;
  float cyc = floor(tt); float life = fract(tt);
  vec2 off = vec2(hh(cyc * 1.7 + aSeed.x * 91.0), hh(cyc * 2.3 + aSeed.y * 57.0)) * 2.0 - 1.0;
  vec2 xz = cameraPosition.xz + off * 16.0;
  float y = terrainH(xz);
  // is there standing water here? puddle mask, flat ground, off the creek banks, and the ground is wet
  vec4 m2 = texture2D(uMask2Tex, (xz - uTerrainOrigin + 0.5) / uTerrainSize);
  float dx = terrainH(xz + vec2(0.4, 0.0)) - terrainH(xz - vec2(0.4, 0.0));
  float dz = terrainH(xz + vec2(0.0, 0.4)) - terrainH(xz - vec2(0.0, 0.4));
  float flatG = 1.0 - smoothstep(0.05, 0.2, length(vec2(dx, dz)));
  float water = smoothstep(0.55, 0.85, m2.b) * flatG * (1.0 - smoothstep(0.02, 0.2, m2.a)) * step(0.15, uWetness);
  vWater = water;
  float s = water > 0.5 ? (0.05 + life * 0.22) * (0.6 + aSeed.z) : 0.045 + life * 0.1;   // rings expand; dry bounces stay tiny
  vec3 wp = vec3(xz.x + position.x * s, y + 0.05, xz.y + position.y * s);
  vUv = position.xy + 0.5; vLife = life; vSeed = aSeed.x;
  float rate = water > 0.5 ? 1.0 : 0.35;
  vA = step(aSeed.z, uRain * rate) * (1.0 - life) * smoothstep(0.0, 0.08, life);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;
const SPLASH_FRAG = /* glsl */`
varying vec2 vUv; varying float vLife; varying float vA; varying float vWater; varying float vSeed;
void main(){
  vec2 p = vUv - 0.5;
  float r = length(p) * 2.0;
  if (vWater > 0.5) {
    float ring = smoothstep(0.15, 0.0, abs(r - 0.8));
    gl_FragColor = vec4(vec3(0.5, 0.55, 0.6), ring * vA * 0.35);
  } else {
    // a few droplets thrown outward, fading as they fall
    float a = 0.0;
    for (int k = 0; k < 5; k++) {
      float ang = (float(k) + vSeed * 3.0) * 1.2566;
      vec2 d = vec2(cos(ang), sin(ang)) * (0.25 + 0.55 * vLife);
      a += smoothstep(0.1, 0.0, length(p * 2.0 - d));
    }
    gl_FragColor = vec4(vec3(0.55, 0.58, 0.62), clamp(a, 0.0, 1.0) * vA * 0.28);
  }
}`;

export function createRain(count) {
  const quad = new THREE.PlaneGeometry(1, 1);
  const g = new THREE.InstancedBufferGeometry();
  g.index = quad.index; g.attributes.position = quad.attributes.position;
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) { seeds[i * 4] = Math.random(); seeds[i * 4 + 1] = Math.random(); seeds[i * 4 + 2] = Math.random(); seeds[i * 4 + 3] = Math.random(); }
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  g.instanceCount = count;
  const roofs = Array.from({ length: 6 }, () => new THREE.Vector4(0, 0, 0, 0));
  const mat = new THREE.ShaderMaterial({
    vertexShader: RAIN_VERT, fragmentShader: RAIN_FRAG,
    uniforms: { ...U, uRoofs: { value: roofs }, uRainColor: { value: new THREE.Color(0.22, 0.25, 0.3) } },
    transparent: true, depthWrite: false,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  mesh.userData.roofs = roofs;

  const sg = new THREE.InstancedBufferGeometry();
  const sq = new THREE.PlaneGeometry(1, 1);
  sg.index = sq.index; sg.attributes.position = sq.attributes.position;
  const sc = 900;
  const ss = new Float32Array(sc * 4);
  for (let i = 0; i < sc * 4; i++) ss[i] = Math.random();
  sg.setAttribute('aSeed', new THREE.InstancedBufferAttribute(ss, 4));
  sg.instanceCount = sc;
  const smat = new THREE.ShaderMaterial({ vertexShader: SPLASH_VERT, fragmentShader: SPLASH_FRAG, uniforms: { ...U }, transparent: true, depthWrite: false });
  const splash = new THREE.Mesh(sg, smat);
  splash.frustumCulled = false;
  return { mesh, splash };
}
