// Dusk sky dome: twilight gradient, low golden sun, moon, stars, wind-driven cloud deck,
// lightning flashes, fog-matched horizon. Also renders the PMREM environment for PBR lighting.
import * as THREE from 'three';
import { U, FOG_GLSL } from './shared.js';

export const SKY_U = {
  uZenith: { value: new THREE.Color(0.012, 0.03, 0.085) },
  uHorizon: { value: new THREE.Color(0.18, 0.2, 0.28) },
  uSunGlow: { value: new THREE.Color(1.4, 0.55, 0.2) },
  uSunColor: { value: new THREE.Color(8, 4.2, 1.8) },
  uCloudCover: { value: 0.45 },
  uCloudDark: { value: 0.2 },
  uStars: { value: 1.0 },
  uMoonDir: { value: new THREE.Vector3(0.5, 0.42, 0.6).normalize() },
  uGround: { value: new THREE.Color(0.015, 0.018, 0.016) },
  uSkyFog: { value: 0.0 },
};

const VERT = /* glsl */`
varying vec3 vDir;
void main(){
  vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const FRAG = /* glsl */`
varying vec3 vDir;
uniform vec3 uZenith, uHorizon, uSunGlow, uSunColor, uGround;
uniform float uCloudCover, uCloudDark, uStars, uSkyFog;
uniform vec3 uMoonDir;
uniform float uTime; uniform vec2 uWindDir; uniform float uWindStrength; uniform float uFlash;
${FOG_GLSL}
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<6;i++){ s+=a*vn(p); p=p*2.03+vec2(1.7,9.2); a*=0.5;} return s; }
void main(){
  vec3 rd = normalize(vDir);
  float h = rd.y;
  float sunD = dot(rd, uSunDir);
  float t = pow(1.0 - clamp(h, 0.0, 1.0), 3.5);
  vec3 col = mix(uZenith, uHorizon, t);
  // warm twilight band hugging the horizon toward the sun
  float az = max(dot(normalize(rd.xz + 1e-5), normalize(uSunDir.xz)), 0.0);
  float band = pow(1.0 - clamp(abs(h - 0.02) * 3.2, 0.0, 1.0), 2.5);
  col += uSunGlow * band * (0.15 + 0.85 * pow(az, 3.0)) * (1.0 - uCloudCover * 0.55);
  col += uSunGlow * 0.6 * pow(max(sunD, 0.0), 14.0);
  col += uSunColor * 0.04 * pow(max(sunD, 0.0), 220.0);
  // sun disk
  col += uSunColor * smoothstep(0.99965, 0.99985, sunD) * (1.0 - uCloudCover * 0.8);
  // stars
  if (h > 0.0) {
    vec2 sp = rd.xz / (rd.y + 0.6) * 380.0;
    float s = h21(floor(sp));
    float star = smoothstep(0.996, 1.0, s) * (0.6 + 0.4 * sin(uTime * 3.0 + s * 100.0));
    col += vec3(0.8, 0.85, 1.0) * star * uStars * smoothstep(0.1, 0.5, h) * (1.0 - uCloudCover);
  }
  // moon
  float md = dot(rd, uMoonDir);
  col += vec3(0.9, 0.95, 1.1) * smoothstep(0.99955, 0.9997, md) * 1.6 * (1.0 - uCloudCover * 0.7);
  col += vec3(0.12, 0.16, 0.26) * pow(max(md, 0.0), 60.0) * (1.0 - uCloudCover * 0.5);
  // cloud deck
  if (h > -0.02) {
    vec2 cp = rd.xz / (max(h, 0.0) + 0.08) * 0.9;
    vec2 drift = uWindDir * uTime * (0.004 + uWindStrength * 0.02);
    float n = fbm(cp * 1.2 + drift);
    float n2 = fbm(cp * 3.1 - drift * 1.7 + 4.0);
    float cov = smoothstep(1.0 - uCloudCover * 1.1, 1.15 - uCloudCover * 0.6, n * 0.75 + n2 * 0.35);
    // lighting: undersides lit warm toward the sun, dark otherwise
    float lit = pow(max(dot(normalize(rd.xz), normalize(uSunDir.xz)), 0.0), 2.0) * (1.0 - h);
    vec3 cloudCol = mix(uHorizon * 0.55, uHorizon * 1.1, n2);
    cloudCol = mix(cloudCol, uSunGlow * 0.9 + uHorizon * 0.4, lit * 0.7 * (1.0 - uCloudDark));
    cloudCol *= 1.0 - uCloudDark * 0.75;
    cloudCol += vec3(0.65, 0.7, 0.95) * uFlash * (0.6 + n);
    float fade = smoothstep(-0.02, 0.18, h);
    col = mix(col, cloudCol, cov * fade * 0.97);
  }
  // below horizon: dark forested ground
  col = mix(col, uGround, smoothstep(0.0, -0.06, h));
  // match terrain fog at the horizon
  float ff = fogFactorAt(cameraPosition + rd * 2600.0);
  float sunAmt = pow(max(sunD, 0.0), 5.0);
  vec3 fc = mix(uFogColor, uFogSunColor, sunAmt);
  col = mix(col, fc, clamp(ff * (0.35 + uSkyFog) * (1.0 - smoothstep(0.0, 0.45, h) * 0.75), 0.0, 1.0));
  col += vec3(0.5, 0.55, 0.8) * uFlash * 0.25;
  gl_FragColor = vec4(col, 1.0);
}`;

export function createSkyMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG,
    uniforms: { ...U, ...SKY_U },
    side: THREE.BackSide, depthWrite: false, depthTest: true,
  });
}

export class Sky {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(4000, 48, 24), createSkyMaterial());
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    scene.add(this.mesh);
    // env scene for PMREM
    this.envScene = new THREE.Scene();
    this.envMesh = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), createSkyMaterial());
    this.envScene.add(this.envMesh);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envRT = null;
    this.lastEnv = -100;
  }

  update(camera) { this.mesh.position.copy(camera.position); }

  updateEnvironment(scene, force = false, now = 0) {
    if (!force && now - this.lastEnv < 1.2) return;
    this.lastEnv = now;
    // save camera pos uniform effect: fog in env uses cameraPosition = origin; fine.
    const rt = this.pmrem.fromScene(this.envScene, 0, 0.1, 200);
    if (this.envRT) this.envRT.dispose();
    this.envRT = rt;
    scene.environment = rt.texture;
  }
}
