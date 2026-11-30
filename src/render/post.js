// HDR post pipeline: MSAA scene -> soft particles -> viewmodel -> god rays -> bloom ->
// filmic tone map + grade + trauma/suppression FX + screen rain droplets + grain.
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { U } from './shared.js';

const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const GODRAY_MASK = /* glsl */`
uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec2 uSun; uniform float uAspect;
varying vec2 vUv;
void main(){
  float d = texture2D(tDepth, vUv).x;
  float sky = step(0.99999, d);
  vec3 c = texture2D(tColor, vUv).rgb;
  float l = dot(c, vec3(0.3, 0.55, 0.15));
  vec2 dv = (vUv - uSun); dv.x *= uAspect;
  float fall = exp(-dot(dv, dv) * 2.2);
  gl_FragColor = vec4(c * sky * smoothstep(0.02, 0.6, l) * fall, 1.0);
}`;

const GODRAY_BLUR = /* glsl */`
uniform sampler2D tInput; uniform vec2 uSun; uniform float uStep;
varying vec2 vUv;
void main(){
  vec2 dir = (uSun - vUv) * uStep;
  vec2 uv = vUv;
  vec3 acc = vec3(0.0); float w = 1.0, tw = 0.0;
  float jitter = fract(sin(dot(vUv, vec2(12.9898, 78.233))) * 43758.5453);
  uv += dir * jitter;
  for (int i = 0; i < 64; i++) { acc += texture2D(tInput, uv).rgb * w; tw += w; w *= 0.975; uv += dir; }
  gl_FragColor = vec4(acc / tw, 1.0);
}`;

const COMPOSITE = /* glsl */`
uniform sampler2D tScene; uniform sampler2D tRays; uniform float uRayStrength; uniform vec3 uRayTint;
varying vec2 vUv;
void main(){
  vec3 c = texture2D(tScene, vUv).rgb;
  c += texture2D(tRays, vUv).rgb * uRayStrength * uRayTint;
  // guard against stray NaN/Inf so bloom can never smear them across the frame
  if (any(isnan(c)) || any(isinf(c))) c = vec3(0.0);
  // soft firefly suppression: compress isolated extreme highlights
  float L = max(c.r, max(c.g, c.b));
  if (L > 16.0) c *= (16.0 + log2(L - 15.0)) / L;
  gl_FragColor = vec4(c, 1.0);
}`;

const FINAL = /* glsl */`
uniform sampler2D tInput; uniform float uTime; uniform vec2 uRes; uniform float uExposure;
uniform float uLowHealth; uniform float uDamage; uniform float uSuppress; uniform float uRainLens; uniform float uHeal;
uniform float uFade; uniform float uScope; uniform float uPulse; uniform float uFlashbang;
varying vec2 vUv;
vec3 ACES(vec3 x){
  const mat3 m1 = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 m2 = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  vec3 v = m1 * x; vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return clamp(m2 * (a / b), 0.0, 1.0);
}
float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 h22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx+33.33); return fract((p3.xx+p3.yz)*p3.zy); }
// screen-space rain droplets: returns uv offset and droplet mask.
// Cells are taller than wide so a drop can sit, then slide DOWN (vUv.y grows upward, so y decreases) leaving a thin
// beaded trail above it. Each cell re-rolls its drop every cycle: fade in, hold, accelerate down, fade out.
vec3 drops(vec2 uv, float t, float scale){
  vec2 aspect = vec2(uRes.x / uRes.y, 1.0);
  vec2 p = uv * aspect * scale * vec2(1.0, 0.4);
  vec2 id = floor(p);
  vec2 f = (fract(p) - 0.5) * vec2(1.0, 2.5);          // x in -0.5..0.5, y in -1.25..1.25 (same unit, so drops are round)
  vec2 n = h22(id);
  float cyc = t * (0.12 + n.x * 0.15) + n.y;
  float life = fract(cyc), k = floor(cyc);
  vec2 n2 = h22(id + k * 17.31 + 3.7);
  vec2 n3 = h22(id * 1.7 + k * 5.1 + 11.0);
  float has = step(0.5, n2.y);
  float r = 0.07 + n2.x * 0.08;
  float y0 = 0.5 + (n3.y - 0.5) * 0.4;
  float travel = 0.5 + n2.x * 0.7;
  float s = max(0.0, life - 0.35) / 0.65;
  float slide = s * s * travel;
  vec2 c = vec2((n3.x - 0.5) * 0.5, y0 - slide);          // drop moves down the screen
  float fadeIn = smoothstep(0.0, 0.08, life), fadeOut = 1.0 - smoothstep(0.8, 1.0, life);
  vec2 d = f - c; d.y /= 1.0 + 0.5 * smoothstep(0.0, 0.15, s);   // slightly teardrop-shaped while sliding
  float m = smoothstep(r, r * 0.55, length(d)) * has * fadeIn * fadeOut;
  // trail: only between the drop's current position and where it started, thin and fading toward the start
  float ty = (f.y - c.y) / max(y0 - c.y, 1e-3);
  float inTrail = step(c.y, f.y) * step(f.y, y0) * step(0.001, slide);
  float w = r * 0.25 * (1.0 - ty * 0.7);
  float trail = smoothstep(w, w * 0.3, abs(f.x - c.x)) * (1.0 - ty) * (0.6 + 0.4 * sin(f.y * 45.0)) * inTrail * has * fadeOut * 0.5;
  return vec3(d * m * 0.9, max(m, trail));
}
void main(){
  vec2 uv = vUv;
  // rain on lens
  vec3 dr = vec3(0.0);
  if (uRainLens > 0.01) {
    dr += drops(uv, uTime, 6.0);
    dr += drops(uv + 0.37, uTime * 1.3, 11.0) * 0.7;
    uv -= dr.xy * 0.05 * uRainLens;
  }
  // chromatic aberration grows with suppression / damage
  vec2 cc = uv - 0.5;
  float ca = 0.0012 + uSuppress * 0.006 + uDamage * 0.01;
  vec3 col;
  col.r = texture2D(tInput, uv + cc * ca).r;
  col.g = texture2D(tInput, uv).g;
  col.b = texture2D(tInput, uv - cc * ca).b;
  // suppression blur (cheap 4-tap)
  if (uSuppress > 0.02) {
    vec2 o = cc * 0.012 * uSuppress;
    vec3 b = texture2D(tInput, uv + o).rgb + texture2D(tInput, uv - o).rgb + texture2D(tInput, uv + o * 2.0).rgb + texture2D(tInput, uv - o * 2.0).rgb;
    col = mix(col, b * 0.25, smoothstep(0.2, 0.7, length(cc)) * uSuppress);
  }
  col *= uExposure;
  col = ACES(col);
  // filmic grade: cool shadows, warm highlights
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  vec3 shadowTint = vec3(0.92, 1.0, 1.12), hiTint = vec3(1.06, 1.0, 0.92);
  col *= mix(shadowTint, hiTint, smoothstep(0.1, 0.7, lum));
  col = mix(vec3(lum), col, 1.08);
  // low health: desaturated periphery + vignette pulse
  float r = length(cc * vec2(uRes.x / uRes.y, 1.0));
  float periph = smoothstep(0.25, 0.85, r);
  float lh = uLowHealth;
  col = mix(col, vec3(lum) * vec3(1.05, 0.95, 0.95), lh * (0.35 + 0.65 * periph));
  float vig = smoothstep(0.95, 0.35, r);
  col *= mix(1.0, vig, 0.55 + lh * 0.35 + uSuppress * 0.3);
  col = mix(col, col * vec3(1.0, 0.25, 0.2), (uDamage * 0.7 + lh * 0.25 * (0.6 + 0.4 * sin(uTime * 7.0))) * periph);
  // healing tint
  col += vec3(0.02, 0.06, 0.03) * uHeal * periph;
  // pulse sensor wash
  col += vec3(1.0, 0.45, 0.1) * uPulse * 0.05 * periph;
  // lens droplet highlights
  col += dr.z * uRainLens * 0.06;
  // grain + dither
  float g = h12(vUv * uRes + fract(uTime * 37.0) * 100.0) - 0.5;
  col += g * (0.012 + lh * 0.03);
  col = clamp(col, 0.0, 1.0);
  col = pow(col, vec3(1.0 / 2.2));
  col = mix(col, vec3(1.0), uFlashbang);
  col *= 1.0 - uFade;
  gl_FragColor = vec4(col, 1.0);
}`;

export class Post {
  constructor(renderer, opts) {
    this.r = renderer;
    this.samples = opts.msaa ? 4 : 0;
    this.scale = opts.scale || 1;
    this.godrays = opts.godrays !== false;
    const w = 2, h = 2;
    const depth = new THREE.DepthTexture(w, h);
    depth.type = THREE.UnsignedIntType;
    this.sceneRT = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: this.samples, depthTexture: depth });
    this.hdrRT = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false });
    this.grA = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false });
    this.grB = this.grA.clone();
    this.whiteDepth = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    this.whiteDepth.needsUpdate = true;

    this.maskQ = new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: GODRAY_MASK, uniforms: { tColor: { value: null }, tDepth: { value: null }, uSun: { value: new THREE.Vector2() }, uAspect: { value: 1 } }, depthTest: false, depthWrite: false }));
    this.blurQ = new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: GODRAY_BLUR, uniforms: { tInput: { value: null }, uSun: { value: new THREE.Vector2() }, uStep: { value: 0.02 } }, depthTest: false, depthWrite: false }));
    this.compQ = new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: COMPOSITE, uniforms: { tScene: { value: null }, tRays: { value: null }, uRayStrength: { value: 0 }, uRayTint: { value: new THREE.Color(1, 0.75, 0.5) } }, depthTest: false, depthWrite: false }));
    this.finalU = {
      tInput: { value: null }, uTime: U.uTime, uRes: { value: new THREE.Vector2(1, 1) }, uExposure: { value: 1.0 },
      uLowHealth: { value: 0 }, uDamage: { value: 0 }, uSuppress: { value: 0 }, uRainLens: { value: 0 }, uHeal: { value: 0 },
      uFade: { value: 0 }, uScope: { value: 0 }, uPulse: { value: 0 }, uFlashbang: { value: 0 },
    };
    this.finalQ = new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FINAL, uniforms: this.finalU, depthTest: false, depthWrite: false }));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.55, 0.6, 0.85);
    this.bloomEnabled = opts.bloom !== false;
    this.rayStrength = 0.6;
    this._v = new THREE.Vector3();
  }

  get depthTexture() { return this.samples > 0 ? this.sceneRT.depthTexture : this.whiteDepth; }

  setSize(w, h) {
    const pr = this.r.getPixelRatio() * this.scale;
    const W = Math.floor(w * pr), H = Math.floor(h * pr);
    this.sceneRT.setSize(W, H);
    this.hdrRT.setSize(W, H);
    this.grA.setSize(W >> 1, H >> 1);
    this.grB.setSize(W >> 1, H >> 1);
    this.bloom.setSize(W, H);
    this.finalU.uRes.value.set(W, H);
    this.W = W; this.H = H;
  }

  render(scene, camera, fxScene, vmScene, vmCam, sunDir) {
    const r = this.r;
    r.autoClear = false;
    r.setRenderTarget(this.sceneRT);
    r.clear(true, true, true);
    r.render(scene, camera);
    if (fxScene) r.render(fxScene, camera);
    if (vmScene) { r.clearDepth(); r.render(vmScene, vmCam); }

    // god rays from the low dusk sun
    let rays = 0;
    if (this.godrays) {
      const v = this._v.copy(sunDir).multiplyScalar(1000).add(camera.position).project(camera);
      const facing = camera.getWorldDirection(new THREE.Vector3()).dot(sunDir);
      if (facing > 0 && v.x > -1.8 && v.x < 1.8 && v.y > -1.8 && v.y < 1.8) {
        const sx = v.x * 0.5 + 0.5, sy = v.y * 0.5 + 0.5;
        rays = this.rayStrength * Math.min(1, facing * 1.6);
        const mu = this.maskQ.material.uniforms;
        mu.tColor.value = this.sceneRT.texture; mu.tDepth.value = this.sceneRT.depthTexture; mu.uSun.value.set(sx, sy); mu.uAspect.value = this.W / this.H;
        r.setRenderTarget(this.grA); this.maskQ.render(r);
        const bu = this.blurQ.material.uniforms;
        bu.tInput.value = this.grA.texture; bu.uSun.value.set(sx, sy); bu.uStep.value = 0.022;
        r.setRenderTarget(this.grB); this.blurQ.render(r);
        bu.tInput.value = this.grB.texture; bu.uStep.value = 0.008;
        r.setRenderTarget(this.grA); this.blurQ.render(r);
      }
    }
    const cu = this.compQ.material.uniforms;
    cu.tScene.value = this.sceneRT.texture; cu.tRays.value = this.grA.texture; cu.uRayStrength.value = rays;
    r.setRenderTarget(this.hdrRT); this.compQ.render(r);
    if (this.bloomEnabled) this.bloom.render(r, null, this.hdrRT, 0.016, false);
    this.finalU.tInput.value = this.hdrRT.texture;
    r.setRenderTarget(null);
    this.finalQ.render(r);
    r.autoClear = true;
  }
}
