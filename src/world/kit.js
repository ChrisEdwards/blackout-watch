// Building kit: static geometry batcher, world-scaled UV boxes/cylinders, HDR glow sprites,
// fake-volumetric light cones and destructible floodlights.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { U, FOG_GLSL } from '../render/shared.js';
import { atOnce } from '../boot/turns.js';

// Box with UVs in meters / uvScale so textures keep a consistent texel density.
export function boxGeo(w, h, d, uvScale = 2) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv, n = g.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i));
    let su, sv;
    if (nx > 0.5) { su = d; sv = h; } else if (ny > 0.5) { su = w; sv = d; } else { su = w; sv = h; }
    uv.setXY(i, uv.getX(i) * su / uvScale, uv.getY(i) * sv / uvScale);
  }
  return g;
}

export function cylGeo(rt, rb, h, seg = 12, uvScale = 2, open = false) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
  const uv = g.attributes.uv;
  const circ = Math.PI * 2 * Math.max(rt, rb);
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * circ / uvScale, uv.getY(i) * h / uvScale);
  return g;
}

export class Batcher {
  constructor() { this.parts = {}; }
  add(geo, matKey, pos, rot = null, scale = null) {
    const g = geo.index ? geo.clone() : geo.clone();
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    if (rot) q.setFromEuler(rot instanceof THREE.Euler ? rot : new THREE.Euler(rot[0] || 0, rot[1] || 0, rot[2] || 0, rot[3] || 'XYZ'));
    m.compose(new THREE.Vector3(pos[0], pos[1], pos[2]), q, scale ? new THREE.Vector3(...scale) : new THREE.Vector3(1, 1, 1));
    g.applyMatrix4(m);
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    const gi = g.index ? g : g;
    (this.parts[matKey] ||= []).push(gi.index ? gi : gi);
    return g;
  }
  addMatrix(geo, matKey, matrix) {
    const g = geo.clone();
    g.applyMatrix4(matrix);
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    (this.parts[matKey] ||= []).push(g);
  }
  build(materials, group, opts) { atOnce(this.merging(materials, group, opts)); }
  *merging(materials, group, opts = {}) {
    for (const [key, list] of Object.entries(this.parts)) {
      yield;
      const indexed = list.filter(g => g.index), nonIdx = list.filter(g => !g.index);
      const all = [...indexed, ...nonIdx.map(g => { const c = g.clone(); c.setIndex([...Array(g.attributes.position.count).keys()]); return c; })];
      const merged = mergeGeometries(all, false);
      if (!merged) { console.warn('merge failed', key); continue; }
      const mesh = new THREE.Mesh(merged, materials[key]);
      mesh.castShadow = opts.cast !== false;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    this.parts = {};
  }
}

// ---------- glow sprites ----------
const GLOW_VERT = /* glsl */`
uniform float uSize; varying vec2 vUv; varying vec3 vFogWorld;
void main(){
  vUv = uv;
  vec4 c = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vFogWorld = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float dist = length(c.xyz);
  float s = uSize * (1.0 + dist * 0.004);
  c.xy += position.xy * s;
  gl_Position = projectionMatrix * c;
}`;
const GLOW_FRAG = /* glsl */`
uniform vec3 uColor; uniform float uIntensity; varying vec2 vUv; varying vec3 vFogWorld;
${FOG_GLSL}
void main(){
  vec2 p = vUv - 0.5; float r = length(p) * 2.0;
  float core = exp(-r * r * 18.0);
  float halo = exp(-r * 3.5) * 0.35;
  float f = fogFactorAt(vFogWorld);
  float a = (core + halo * (1.0 + f * 3.0)) * (1.0 - smoothstep(0.85, 1.0, r));
  vec3 col = uColor * uIntensity * a * mix(1.0, 0.55, f);
  gl_FragColor = vec4(col, 1.0);
}`;
const glowGeo = new THREE.PlaneGeometry(1, 1);
export function makeGlow(color, size = 1, intensity = 4) {
  const mat = new THREE.ShaderMaterial({
    vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG,
    uniforms: { ...U, uColor: { value: new THREE.Color(color) }, uIntensity: { value: intensity }, uSize: { value: size } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const m = new THREE.Mesh(glowGeo, mat);
  m.frustumCulled = false;
  m.renderOrder = 5;
  return m;
}

// ---------- fake volumetric light cone ----------
const CONE_VERT = /* glsl */`
varying vec3 vN; varying vec3 vV; varying float vAlong; varying vec3 vFogWorld;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vFogWorld = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vV = normalize(cameraPosition - wp.xyz);
  vAlong = 1.0 - uv.y;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const CONE_FRAG = /* glsl */`
uniform vec3 uColor; uniform float uIntensity; uniform float uTime; uniform float uRain;
varying vec3 vN; varying vec3 vV; varying float vAlong; varying vec3 vFogWorld;
${FOG_GLSL}
float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
void main(){
  float facing = abs(dot(normalize(vN + 1e-5), normalize(vV)));
  float edge = pow(facing, 3.0);
  float fall = pow(clamp(1.0 - vAlong, 0.0, 1.0), 1.6) * smoothstep(0.0, 0.06, vAlong);
  float dust = 0.9 + 0.1 * sin(vFogWorld.y * 0.9 + uTime * 0.5 + vFogWorld.x * 0.4);
  float atm = min(0.85, 0.1 + uFogDensity * 9.0 + uMistDensity * 2.0 + uRain * 0.15);
  float camD = length(cameraPosition - vFogWorld);
  float nearFade = smoothstep(4.0, 22.0, camD);
  vec3 col = uColor * uIntensity * edge * fall * dust * atm * nearFade;
  gl_FragColor = vec4(col, 1.0);
}`;
export function makeLightCone(color, length, radius, intensity = 1) {
  const g = new THREE.ConeGeometry(radius, length, 24, 1, true);
  g.translate(0, -length / 2, 0); // apex at origin, opening toward -y
  const mat = new THREE.ShaderMaterial({
    vertexShader: CONE_VERT, fragmentShader: CONE_FRAG,
    uniforms: { ...U, uColor: { value: new THREE.Color(color) }, uIntensity: { value: intensity } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const m = new THREE.Mesh(g, mat);
  m.renderOrder = 4;
  return m;
}

// ---------- floodlight (destructible) ----------
export class Floodlight {
  constructor(ctx, pos, target, opts = {}) {
    this.ctx = ctx;
    this.alive = true;
    this.group = new THREE.Group();
    const poleH = opts.height ?? 7.5;
    const mats = ctx.mats;
    const pole = new THREE.Mesh(cylGeo(0.09, 0.13, poleH, 8, 1), mats.darkMetal);
    pole.position.set(pos.x, pos.y + poleH / 2, pos.z);
    pole.castShadow = true;
    this.group.add(pole);
    const head = new THREE.Group();
    head.position.set(pos.x, pos.y + poleH, pos.z);
    const dir = new THREE.Vector3().subVectors(target, head.position).normalize();
    head.lookAt(target);
    const housing = new THREE.Mesh(boxGeo(0.7, 0.5, 0.35, 1), mats.darkMetal);
    housing.castShadow = true;
    head.add(housing);
    const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.4), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 5, 3.6) }));
    lens.position.z = 0.18;
    head.add(lens);
    this.lens = lens;
    this.group.add(head);
    const color = opts.color ?? 0xffd29a;
    const light = new THREE.SpotLight(color, opts.intensity ?? 900, 55, 0.62, 0.55, 2);
    light.position.copy(head.position).addScaledVector(dir, 0.3);
    light.target.position.copy(target);
    light.castShadow = !!opts.shadow;
    if (light.castShadow) { light.shadow.mapSize.set(1024, 1024); light.shadow.bias = -0.0004; light.shadow.camera.near = 0.5; light.shadow.camera.far = 60; }
    this.group.add(light, light.target);
    this.light = light;
    this.baseIntensity = light.intensity;
    const cone = makeLightCone(color, 22, 22 * Math.tan(0.45), 0.3);
    cone.position.copy(light.position);
    // orient -y of cone toward target
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    this.group.add(cone);
    this.cone = cone;
    const glow = makeGlow(color, 1.6, 5);
    glow.position.copy(light.position).addScaledVector(dir, 0.15);
    this.group.add(glow);
    this.glow = glow;
    // collider on the head: shooting it kills the light
    this.collider = ctx.physics.addSphere(head.position.x, head.position.y, head.position.z, 0.45, 'metal', {
      onHit: (hit) => this.destroy(hit),
      noBlock: true,
    });
    this.flicker = 0;
  }

  destroy() {
    if (!this.alive) return;
    this.alive = false;
    this.light.intensity = 0;
    this.cone.visible = false;
    this.glow.visible = false;
    this.lens.material.color.setRGB(0.02, 0.02, 0.02);
    this.collider.enabled = false;
    const p = this.light.position;
    this.ctx.fx?.sparks(p, 40);
    this.ctx.fx?.glass(p);
    this.ctx.audio?.play3D('glassBreak', p, { volume: 1 });
    this.ctx.events?.emit('floodlightDestroyed', this);
  }

  update(dt, t) {
    if (!this.alive) return;
    // subtle flicker from the generator
    const f = 0.96 + 0.04 * Math.sin(t * 50 + this.light.position.x) * Math.sin(t * 13.0);
    this.light.intensity = this.baseIntensity * f * (this.power ?? 1);
    this.cone.material.uniforms.uIntensity.value = 0.3 * f * (this.power ?? 1);
  }
}
