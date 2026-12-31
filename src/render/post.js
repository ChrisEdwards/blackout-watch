// HDR post pipeline: MSAA scene -> soft particles -> viewmodel -> god rays -> bloom ->
// filmic tone map + grade + trauma/suppression FX + refractive lens rain + grain.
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

// Lens rain, pass 1: a procedural height field of water on the lens, rendered at half resolution into a float
// target (rg = height gradient, b = height, a = wet film). Stateless and screen-attached, after the
// "build-lens-raindrops" two-pass approach and BigWings' "Heartfelt", kept deliberately sparse: a few runner
// drops slide in stick-slip jerks and leave a faint wet trail that wipes static drops out of the way; static drops
// land, sit, and evaporate one by one as the lens dries. uWet is the accumulated water (fast to build, slow to dry); uPhase advances faster in heavier
// rain, so runners speed up when it's pouring.
const LENS_FIELD = /* glsl */`
uniform vec2 uRes; uniform float uWet; uniform float uRain; uniform float uPhase; uniform float uTime;
varying vec2 vUv;
vec3 H3(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yzz) * q.zyx); }
float dome(vec2 d, float r){ return pow(max(0.0, 1.0 - dot(d, d) / (r * r)), 1.4); }

// sliding drops. Cells are 3x taller than wide; d is measured in cell widths so drops stay round. The head and
// its trail are kept fully inside the cell (a drop crossing a cell edge would be clipped into a straight line).
float runners(vec2 p, float dens, float speed, out float wipe){
  vec2 g = p * vec2(dens, dens / 3.0);
  float col = floor(g.x);
  g.y += H3(vec2(col, 7.1)).x * 11.0;
  vec2 id = floor(g), f = fract(g);
  vec3 n = H3(id + 0.37);
  float cyc = uPhase * speed * (0.55 + 0.9 * n.x) + n.y * 9.0;
  float k = floor(cyc), life = fract(cyc);
  vec3 m = H3(id * 1.31 + k * 7.77);
  float on = smoothstep(1.0 - uWet * 0.3, 1.0 - uWet * 0.3 + 0.05, m.x);
  float r = 0.12 + 0.08 * m.y;
  // stick-slip: monotonic progress with lurches
  float prog = clamp(life + 0.04 * sin(life * 18.85 + m.y * 6.28), 0.0, 1.0);
  float lo = r * 1.2 / 3.0, y0 = 0.62 + 0.2 * m.z;
  float hy = mix(y0, lo, prog * prog * (3.0 - 2.0 * prog));
  float cx = 0.5 + (m.y - 0.5) * 0.3;
  float hx = cx + 0.04 * sin(hy * 11.0 + m.z * 6.28);
  vec2 d = (f - vec2(hx, hy)) * vec2(1.0, 3.0);
  d.y *= d.y < 0.0 ? 0.85 : 1.15;                                   // heavier at the bottom, pointed at the top
  float head = dome(d, r);
  // a thin wet trail back up to where it let go, fading out behind it
  float along = (f.y - hy) * 3.0, len = max(1e-3, (y0 - hy) * 3.0);
  float t01 = clamp(along / len, 0.0, 1.0);
  float tx = f.x - (cx + 0.04 * sin(f.y * 11.0 + m.z * 6.28));
  float w = r * mix(0.25, 0.08, t01);
  float trail = smoothstep(w, w * 0.25, abs(tx)) * step(0.0, along) * step(along, len) * (1.0 - t01);
  float fade = 1.0 - smoothstep(0.8, 1.0, life);
  fade *= smoothstep(0.0, 0.05, life);
  wipe = max(wipe, max(trail, step(0.01, head)) * on * fade);
  return max(head, trail * 0.08) * on * fade;
}

// drops that sit where they land, then evaporate
float statics(vec2 p, float dens, float sz){
  vec2 g = p * dens;
  vec2 id = floor(g), f = fract(g) - 0.5;
  vec3 n = H3(id + 11.3);
  float cyc = uTime * (0.03 + 0.05 * n.z) + n.x * 5.0;
  float k = floor(cyc), life = fract(cyc);
  vec3 m = H3(id * 0.71 + k * 3.33);
  float on = smoothstep(1.0 - uWet * 0.22, 1.0 - uWet * 0.22 + 0.06, m.x);
  float land = smoothstep(0.0, 0.015, life) * (1.0 - smoothstep(0.9, 1.0, life));
  // new drops only land while it's raining on the lens; old ones stay until the cycle (evaporation) ends
  land *= step(0.08, uRain) + step(life, 0.6) * (1.0 - step(0.08, uRain));
  float r = sz * (0.35 + 0.65 * m.y * m.y) * (1.0 - 0.35 * smoothstep(0.4, 1.0, life));   // shrink as they evaporate
  vec2 c = (m.yz - 0.5) * (0.9 - 2.0 * r);
  vec2 d = f - c; d.x *= 1.0 + 0.25 * (m.z - 0.5);
  return dome(d, r) * on * land;
}

float field(vec2 p, out float wipe){
  wipe = 0.0;
  float run = runners(p, 6.0, 0.18, wipe);
  float st = statics(p, 9.0, 0.24);
  st = max(st, statics(p + 0.43, 19.0, 0.2) * 0.8);
  return max(run, st * (1.0 - wipe));
}

void main(){
  vec2 p = vUv * vec2(uRes.x / uRes.y, 1.0);
  float e = 1.0 / uRes.y;
  float w0, w1, w2;
  float h = field(p, w0);
  float hx = field(p + vec2(e, 0.0), w1);
  float hy = field(p + vec2(0.0, e), w2);
  gl_FragColor = vec4((hx - h) / e, (hy - h) / e, h, w0);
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
uniform float uFade; uniform float uScope; uniform float uPulse; uniform float uFlashbang; uniform vec4 uScopeMask;
varying vec2 vUv;
vec3 ACES(vec3 x){
  const mat3 m1 = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 m2 = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  vec3 v = m1 * x; vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return clamp(m2 * (a / b), 0.0, 1.0);
}
float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 h22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx+33.33); return fract((p3.xx+p3.yz)*p3.zy); }
uniform sampler2D tLens; uniform vec3 uSkyTint;
void main(){
  vec2 uv = vUv;
  // rain on lens, pass 2: each drop is a tiny lens. Bend the scene through its normal (strongly enough at the
  // centre to flip the image, as real drops do), defocus what's seen through it, darken the rim where light
  // totally internally reflects, and add a specular glint that also picks up bright lights near the drop.
  vec4 lens = vec4(0.0); vec3 Nl = vec3(0.0, 0.0, 1.0); float dropM = 0.0;
  if (uRainLens > 0.002) {
    lens = texture2D(tLens, vUv);
    dropM = smoothstep(0.0, 0.08, lens.z);
    Nl = normalize(vec3(-lens.xy * 0.012, 1.0));
    vec2 asp = vec2(uRes.y / uRes.x, 1.0);
    uv -= Nl.xy * asp * (0.05 + 0.04 * lens.z) * dropM * uRainLens;          // pulls from above for a drop's lower half: the flipped image
    uv = clamp(uv, vec2(0.001), vec2(0.999));
  }
  // chromatic aberration grows with suppression / damage
  vec2 cc = uv - 0.5;
  float ca = 0.0012 + uSuppress * 0.006 + uDamage * 0.01;
  vec3 col;
  col.r = texture2D(tInput, uv + cc * ca).r;
  col.g = texture2D(tInput, uv).g;
  col.b = texture2D(tInput, uv - cc * ca).b;
  if (dropM > 0.0) {
    // out-of-focus view through the water: 6-tap disc, radius grows with drop thickness
    vec2 px = 1.0 / uRes; float br = 0.8 + 1.8 * lens.z;
    vec3 bl = col;
    for (int i = 0; i < 6; i++) { float a = float(i) * 1.0472 + 0.5; bl += texture2D(tInput, uv + vec2(cos(a), sin(a)) * px * br).rgb; }
    bl /= 7.0;
    float rim = pow(1.0 - Nl.z, 1.5);
    col = mix(col, bl * 1.04 * (1.0 - clamp(rim * rim * 1.2, 0.0, 0.3)), dropM * uRainLens);
    // glint: sky light from above plus whatever bright light the drop catches
    vec3 Ld = normalize(vec3(-0.35, 0.75, 0.55));
    float spec = pow(max(dot(Nl, Ld), 0.0), 90.0) * dropM;
    vec3 catchL = texture2D(tInput, vUv + Nl.xy * 0.15).rgb;
    col += (uSkyTint * 1.2 + catchL * 0.6) * spec * uRainLens;
    // caustic crescent: light focused through the drop gathers along its lower edge
    float cres = smoothstep(0.15, 0.6, -Nl.y) * smoothstep(0.02, 0.25, lens.z) * (1.0 - smoothstep(0.35, 0.8, lens.z));
    col += (uSkyTint * 0.6 + catchL * 0.25) * cres * 0.25 * uRainLens;
  }
  // a faint wet film on the glass softens contrast where the lens is soaked
  col = mix(col, col * 0.92 + dot(col, vec3(0.33)) * 0.08 + uSkyTint * 0.04, lens.w * 0.2 * uRainLens);
  // suppression blur (cheap 4-tap)
  if (uSuppress > 0.02) {
    vec2 o = cc * 0.012 * uSuppress;
    vec3 b = texture2D(tInput, uv + o).rgb + texture2D(tInput, uv - o).rgb + texture2D(tInput, uv + o * 2.0).rgb + texture2D(tInput, uv - o * 2.0).rgb;
    col = mix(col, b * 0.25, smoothstep(0.2, 0.7, length(cc)) * uSuppress);
  }
  // ADS depth of field for magnified optics: outside the glass goes soft and a little darker
  if (uScopeMask.w > 0.01) {
    vec2 dv = (vUv - uScopeMask.xy) * vec2(uRes.x / uRes.y, 1.0);
    float out_ = smoothstep(1.0, 1.25, length(dv) / max(uScopeMask.z, 1e-3)) * uScopeMask.w;
    if (out_ > 0.0) {
      vec2 px = 1.0 / uRes; vec3 b = vec3(0.0);
      for (int i = 0; i < 12; i++) { float a = float(i) * 0.5236; float rr = (i % 2 == 0) ? 7.0 : 3.5; b += texture2D(tInput, uv + vec2(cos(a), sin(a)) * px * rr * (0.5 + out_)).rgb; }
      col = mix(col, b / 12.0 * 0.82, out_);
    }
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
      uFade: { value: 0 }, uScope: { value: 0 }, uScopeMask: { value: new THREE.Vector4(0, 0, 0, 0) }, uPulse: { value: 0 }, uFlashbang: { value: 0 },
      tLens: { value: null }, uSkyTint: { value: new THREE.Color(0.35, 0.42, 0.55) },
    };
    // lens rain field (half resolution, float so gradients keep their sign and range)
    this.lensRT = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false });
    this.lensU = { uRes: { value: new THREE.Vector2(1, 1) }, uWet: { value: 0 }, uRain: { value: 0 }, uPhase: { value: 0 }, uTime: U.uTime };
    this.lensQ = new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: LENS_FIELD, uniforms: this.lensU, depthTest: false, depthWrite: false }));
    this.finalU.tLens.value = this.lensRT.texture;
    this.finalQ = new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FINAL, uniforms: this.finalU, depthTest: false, depthWrite: false }));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.55, 0.6, 0.85);
    this.bloomEnabled = opts.bloom !== false;
    this.rayStrength = 0.6;
    this._v = new THREE.Vector3();
  }

  /** every full-screen effect with where it is drawn, for src/render/warmup.js: [mesh, target] */
  get passes() {
    const B = this.bloom, quad = q => new THREE.Mesh(q._mesh.geometry, q.material), own = m => new THREE.Mesh(this.finalQ._mesh.geometry, m);
    return [
      [quad(this.maskQ), this.grA], [quad(this.blurQ), this.grB], [quad(this.compQ), this.hdrRT], [quad(this.lensQ), this.lensRT], [quad(this.finalQ), null],
      ...(this.bloomEnabled ? [B.materialHighPassFilter, ...B.separableBlurMaterials, B.compositeMaterial, B.blendMaterial].map(m => [own(m), this.hdrRT]) : []),
      ...(this.ao && this.samples ? [this.ao.q, this.ao.blur, this.ao.apply].map(q => [quad(q), this.ao.a]) : []),
    ].filter(([m]) => m.material);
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
    this.lensRT.setSize(Math.max(1, W >> 1), Math.max(1, H >> 1));
    this.lensU.uRes.value.set(Math.max(1, W >> 1), Math.max(1, H >> 1));
    this.finalU.uRes.value.set(W, H);
    this.ao?.setSize(W, H);
    this.W = W; this.H = H;
  }

  render(scene, camera, fxScene, vmScene, vmCam, sunDir) {
    const r = this.r;
    r.autoClear = false;
    r.setRenderTarget(this.sceneRT);
    r.clear(true, true, true);
    r.render(scene, camera);
    if (this.ao && this.samples) this.ao.render(r, this.sceneRT, camera); // before particles and hands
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
    if (this.finalU.uRainLens.value > 0.002) { r.setRenderTarget(this.lensRT); this.lensQ.render(r); }
    r.setRenderTarget(null);
    this.finalQ.render(r);
    r.autoClear = true;
  }
}
