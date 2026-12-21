// Ambient occlusion: the soft dark where things meet. Ground-truth AO (Jimenez et al., "Practical Realtime Strategies for
// Accurate Indirect Occlusion", 2016): in a few slices through the view ray, find the horizon each way and integrate the
// sky left between them, cosine weighted. Half resolution, a 4x4 noise tile blurred away with depth weights, then laid
// over the opaque scene before particles and hands. A level opts in with `ao: { strength, radius, far }`.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const DEPTH = /* glsl */`
uniform sampler2D tDepth; uniform vec2 uNF; uniform vec2 uTan; varying vec2 vUv;
float linZ(vec2 uv){ float d = texture2D(tDepth, uv).x; return uNF.x * uNF.y / (uNF.y - d * (uNF.y - uNF.x)); }
vec3 posAt(vec2 uv){ float z = linZ(uv); return vec3((uv * 2.0 - 1.0) * uTan * z, -z); }`;

const GTAO = DEPTH + /* glsl */`
uniform vec2 uTexel; uniform float uRadius, uFar;
#define PI 3.14159265
void main(){
  vec3 P = posAt(vUv); float z = -P.z;
  if (z > uFar) { gl_FragColor = vec4(1.0, z, 0.0, 1.0); return; }
  // normal from the nearer neighbour each way, so edges stay clean
  vec3 l = posAt(vUv - vec2(uTexel.x, 0.0)), r = posAt(vUv + vec2(uTexel.x, 0.0)), b = posAt(vUv - vec2(0.0, uTexel.y)), t = posAt(vUv + vec2(0.0, uTexel.y));
  vec3 dx = abs(l.z - P.z) < abs(r.z - P.z) ? P - l : r - P, dy = abs(b.z - P.z) < abs(t.z - P.z) ? P - b : t - P;
  vec3 N = normalize(cross(dx, dy)), V = normalize(-P);
  P += V * z * 0.0015;
  ivec2 px = ivec2(gl_FragCoord.xy) & 3; float n0 = float((((px.x + px.y) & 3) << 2) + px.x) / 16.0, n1 = float((px.y - px.x) & 3) / 4.0;
  vec2 scr = min(uRadius / (z * uTan) * 0.5, vec2(0.22)); float vis = 0.0;
  const int SL = 3, ST = 5;
  for (int s = 0; s < SL; s++) {
    float phi = (float(s) + n0) * PI / float(SL); vec3 D = vec3(cos(phi), sin(phi), 0.0);
    vec3 O = D - dot(D, V) * V, A = normalize(cross(O, V)), pN = N - A * dot(N, A); float len = length(pN) + 1e-5;
    float cosN = clamp(dot(pN, V) / len, 0.0, 1.0), n = sign(dot(O, pN)) * acos(cosN); vec2 low = cos(vec2(n + PI * 0.5, n - PI * 0.5)), hc = low;
    for (int i = 0; i < ST; i++) {
      float k = (float(i) + 0.3 + n1) / float(ST); k *= k; vec2 o = D.xy * scr * k + sign(D.xy) * uTexel * 0.7;
      vec3 a = posAt(vUv + o) - P, c = posAt(vUv - o) - P; float la = length(a), lc = length(c);
      vec2 w = clamp((uRadius - vec2(la, lc)) / (uRadius * 0.6), 0.0, 1.0);
      hc = max(hc, mix(low, vec2(dot(a, V) / la, dot(c, V) / lc), w));
    }
    float h0 = -acos(clamp(hc.y, -1.0, 1.0)), h1 = acos(clamp(hc.x, -1.0, 1.0));
    h0 = n + clamp(h0 - n, -PI * 0.5, PI * 0.5); h1 = n + clamp(h1 - n, -PI * 0.5, PI * 0.5);
    vis += len * ((cosN + 2.0 * h0 * sin(n) - cos(2.0 * h0 - n)) + (cosN + 2.0 * h1 * sin(n) - cos(2.0 * h1 - n))) * 0.25;
  }
  gl_FragColor = vec4(clamp(vis / float(SL), 0.0, 1.0), z, 0.0, 1.0);
}`;
const BLUR = /* glsl */`
uniform sampler2D tAO; uniform vec2 uTexel; varying vec2 vUv;
void main(){
  float z = texture2D(tAO, vUv).g, s = 0.0, w = 0.0;
  for (int j = -2; j < 2; j++) for (int i = -2; i < 2; i++) { vec2 a = texture2D(tAO, vUv + (vec2(i, j) + 0.5) * uTexel).rg; float k = exp(-abs(a.g - z) * 14.0 / (0.4 + z * 0.12)) + 1e-4; s += a.r * k; w += k; }
  gl_FragColor = vec4(s / w, z, 0.0, 1.0);
}`;
const APPLY = DEPTH + /* glsl */`
uniform sampler2D tAO; uniform vec2 uTexel; uniform float uStrength, uFar;
void main(){
  float z = linZ(vUv); if (z > uFar) discard;
  vec2 g = vUv / uTexel - 0.5, f = fract(g), c = (floor(g) + 0.5) * uTexel; float s = 0.0, w = 0.0;
  for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) { vec2 a = texture2D(tAO, c + vec2(i, j) * uTexel).rg; float k = (i == 0 ? 1.0 - f.x : f.x) * (j == 0 ? 1.0 - f.y : f.y) * exp(-abs(a.g - z) * 10.0 / (0.3 + z * 0.1)) + 1e-4; s += a.r * k; w += k; }
  float v = s / w; const vec3 al = vec3(0.34, 0.28, 0.22);                       // light bounces out of warm corners (the paper's multi-bounce fit)
  vec3 m = max(vec3(v), ((v * (2.0404 * al - 0.3324) + (-4.7951 * al + 0.6417)) * v + (2.7552 * al + 0.6903)) * v);
  gl_FragColor = vec4(mix(vec3(1.0), m, uStrength * smoothstep(uFar, uFar * 0.4, z)), 1.0);
}`;

export class AmbientOcclusion {
  constructor({ strength = 1, radius = 1.1, far = 45 } = {}) {
    const rt = () => new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.a = rt(); this.b = rt(); this.far = far;
    const u = this.u = { tDepth: { value: null }, tAO: { value: null }, uNF: { value: new THREE.Vector2() }, uTan: { value: new THREE.Vector2() }, uTexel: { value: new THREE.Vector2() }, uRadius: { value: radius }, uStrength: { value: strength }, uFar: { value: far } };
    const q = (fragmentShader, o = {}) => new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms: u, depthTest: false, depthWrite: false, ...o }));
    this.q = q(GTAO); this.blur = q(BLUR); this.apply = q(APPLY, { blending: THREE.MultiplyBlending, transparent: true, premultipliedAlpha: true });
  }
  setSize(W, H) { const w = Math.max(1, W >> 1), h = Math.max(1, H >> 1); this.a.setSize(w, h); this.b.setSize(w, h); this.u.uTexel.value.set(1 / w, 1 / h); }
  render(r, target, camera) {
    const u = this.u, t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / camera.zoom; u.tDepth.value = target.depthTexture; u.uNF.value.set(camera.near, camera.far); u.uTan.value.set(t * camera.aspect, t);
    u.tAO.value = null; r.setRenderTarget(this.a); this.q.render(r);
    u.tAO.value = this.a.texture; r.setRenderTarget(this.b); this.blur.render(r);
    u.tAO.value = this.b.texture; r.setRenderTarget(target); this.apply.render(r);
  }
}
