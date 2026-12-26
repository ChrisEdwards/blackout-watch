// Effects: soft-particle billboards (smoke, dust, fire, sparks, debris), tracers, impact decals,
// explosions with light flashes, wind-carried smoke grenades, shell casings.
import * as THREE from 'three';
import { U, FOG_GLSL } from '../render/shared.js';

const PVERT = /* glsl */`
attribute vec4 aPos;    // xyz, size
attribute vec4 aCol;    // rgb, alpha
attribute vec4 aMisc;   // rotation, type, stretch, softness
varying vec4 vCol; varying vec2 vUv; varying float vType; varying vec3 vFogWorld; varying vec4 vClip; varying float vViewZ;
varying float vSoft;
void main(){
  vec4 vc = viewMatrix * vec4(aPos.xyz, 1.0);
  float c = cos(aMisc.x), s = sin(aMisc.x);
  vec2 p = position.xy;
  p = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
  vc.xy += p * aPos.w * vec2(1.0, 1.0 + aMisc.z);
  vCol = aCol; vUv = position.xy + 0.5; vType = aMisc.y; vFogWorld = aPos.xyz; vSoft = aMisc.w;
  gl_Position = projectionMatrix * vc;
  vClip = gl_Position; vViewZ = -vc.z;
}`;
const PFRAG = /* glsl */`
uniform sampler2D uDepth; uniform vec2 uCam; uniform float uSoftOn; uniform vec3 uAmbient; uniform vec3 uSunC; uniform float uTime;
varying vec4 vCol; varying vec2 vUv; varying float vType; varying vec3 vFogWorld; varying vec4 vClip; varying float vViewZ; varying float vSoft;
${FOG_GLSL}
float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
float linD(float d){ float z = d * 2.0 - 1.0; return (2.0 * uCam.x * uCam.y) / (uCam.y + uCam.x - z * (uCam.y - uCam.x)); }
void main(){
  vec2 q = vUv - 0.5; float r = length(q) * 2.0;
  float a; vec3 col = vCol.rgb;
  if (vType < 0.5) {            // smoke puff (lit)
    float n = n2(vUv * 4.0 + vCol.a * 3.0) * 0.6 + n2(vUv * 9.0 - vCol.a * 2.0) * 0.4;
    a = smoothstep(1.0, 0.2, r + (n - 0.5) * 0.7);
    float lit = 0.55 + 0.45 * (q.y + 0.5);
    col = vCol.rgb * (uAmbient * 1.4 + uSunC * 0.35 * lit);
  } else if (vType < 1.5) {     // additive glow / fire
    float n = n2(vUv * 5.0 + uTime * 2.0);
    a = smoothstep(1.0, 0.0, r) * (0.7 + 0.3 * n);
    col *= 1.0 + (1.0 - r) * 0.8;
  } else if (vType < 2.5) {     // spark streak
    a = smoothstep(1.0, 0.0, abs(q.x) * 6.0) * smoothstep(0.5, 0.2, abs(q.y));
  } else {                      // dust / debris chunk
    a = smoothstep(1.0, 0.4, r);
    col = vCol.rgb * (uAmbient * 1.6 + uSunC * 0.3);
  }
  a *= (vType < 0.5 || vType > 2.5) ? vCol.a : 1.0;
  // soft particles against the opaque depth buffer
  if (uSoftOn > 0.5 && vSoft > 0.0) {
    vec2 suv = vClip.xy / vClip.w * 0.5 + 0.5;
    float sceneZ = linD(texture2D(uDepth, suv).x);
    a *= clamp((sceneZ - vViewZ) / vSoft, 0.0, 1.0);
  }
  a *= smoothstep(0.2, 1.2, vViewZ);
  float f = fogFactorAt(vFogWorld);
  if (vType > 0.5 && vType < 2.5) { col *= (1.0 - f * 0.6); gl_FragColor = vec4(col * a * vCol.a, 0.0); }
  else { col = mix(col, uFogColor, f); gl_FragColor = vec4(col * a, a); }
}`;

class ParticlePool {
  constructor(max, additive) {
    this.max = max;
    this.count = 0;
    this.p = []; // particle objects
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index; g.attributes.position = quad.attributes.position;
    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aMisc = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aPos', this.aPos); g.setAttribute('aCol', this.aCol); g.setAttribute('aMisc', this.aMisc);
    g.instanceCount = 0;
    this.uniforms = { ...U, uDepth: { value: null }, uCam: { value: new THREE.Vector2(0.1, 4000) }, uSoftOn: { value: 0 }, uAmbient: { value: new THREE.Color(0.05, 0.06, 0.08) }, uSunC: { value: new THREE.Color(0.4, 0.25, 0.15) } };
    const mat = new THREE.ShaderMaterial({
      vertexShader: PVERT, fragmentShader: PFRAG, uniforms: this.uniforms,
      transparent: true, depthWrite: false,
      blending: additive ? THREE.CustomBlending : THREE.CustomBlending,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.geo = g;
  }
  spawn(o) {
    if (this.p.length >= this.max) this.p.shift();
    const p = {
      pos: o.pos.clone(), vel: o.vel ? o.vel.clone() : new THREE.Vector3(), life: 0, max: o.life ?? 1,
      size0: o.size ?? 1, size1: o.size1 ?? o.size ?? 1, col: o.color ? o.color.clone() : new THREE.Color(1, 1, 1), a0: o.alpha ?? 1, a1: o.alpha1 ?? 0,
      rot: o.rot ?? Math.random() * 6.28, spin: o.spin ?? (Math.random() - 0.5), type: o.type ?? 0, drag: o.drag ?? 0, grav: o.grav ?? 0,
      wind: o.wind ?? 0, buoy: o.buoy ?? 0, stretch: o.stretch ?? 0, soft: o.soft ?? 1.5, bounce: o.bounce ?? false, terrain: o.terrain,
      fadeIn: o.fadeIn ?? 0.05, mist: o.mist ?? 0,
    };
    this.p.push(p);
    return p;
  }
  update(dt, ctx) {
    const wind = ctx.weather ? ctx.weather.windVelocity(_w) : _w.set(0, 0, 0);
    const P = this.aPos.array, Cc = this.aCol.array, M = this.aMisc.array;
    let n = 0;
    for (let i = 0; i < this.p.length; i++) {
      const p = this.p[i];
      p.life += dt;
      if (p.life >= p.max) { this.p.splice(i, 1); i--; continue; }
      const k = p.life / p.max;
      if (p.drag) p.vel.multiplyScalar(Math.exp(-p.drag * dt));
      p.vel.y += (p.buoy - p.grav) * dt;
      if (p.wind) p.vel.x += (wind.x - p.vel.x) * p.wind * dt, p.vel.z += (wind.z - p.vel.z) * p.wind * dt;
      p.pos.addScaledVector(p.vel, dt);
      if (p.bounce && ctx.terrain) {
        const gy = ctx.terrain.heightAt(p.pos.x, p.pos.z) + 0.03;
        if (p.pos.y < gy) { p.pos.y = gy; p.vel.y = Math.abs(p.vel.y) * 0.3; p.vel.x *= 0.5; p.vel.z *= 0.5; }
      }
      p.rot += p.spin * dt;
      const fade = Math.min(1, p.life / p.fadeIn);
      const o = n * 4;
      P[o] = p.pos.x; P[o + 1] = p.pos.y; P[o + 2] = p.pos.z; P[o + 3] = p.size0 + (p.size1 - p.size0) * Math.sqrt(k);
      Cc[o] = p.col.r; Cc[o + 1] = p.col.g; Cc[o + 2] = p.col.b; Cc[o + 3] = p.mist ? p.mist * Math.sin(Math.PI * k) : (p.a0 + (p.a1 - p.a0) * k) * fade;
      let rot = p.rot;
      if (p.stretch) {
        // align streak with screen-space velocity
        _v.copy(p.vel).applyMatrix4(ctx.camera.matrixWorldInverse).sub(_o.setFromMatrixPosition(ctx.camera.matrixWorldInverse));
        rot = Math.atan2(_v.y, _v.x) - Math.PI / 2;
      }
      M[o] = rot; M[o + 1] = p.type; M[o + 2] = p.stretch; M[o + 3] = p.soft;
      n++;
    }
    this.geo.instanceCount = n;
    this.aPos.needsUpdate = this.aCol.needsUpdate = this.aMisc.needsUpdate = true;
    this.aPos.clearUpdateRanges(); this.aPos.addUpdateRange(0, n * 4);
    this.aCol.clearUpdateRanges(); this.aCol.addUpdateRange(0, n * 4);
    this.aMisc.clearUpdateRanges(); this.aMisc.addUpdateRange(0, n * 4);
  }
}
const _w = new THREE.Vector3(), _v = new THREE.Vector3(), _o = new THREE.Vector3();

// ---------------- tracers ----------------
const TR_VERT = /* glsl */`
attribute vec3 aA; attribute vec3 aB; attribute float aW; attribute float aI;
varying float vI; varying vec2 vUv; varying vec3 vFogWorld;
void main(){
  vec3 dir = aB - aA;
  vec3 wp = mix(aA, aB, position.y + 0.5);
  vec3 toCam = normalize(cameraPosition - wp);
  vec3 side = normalize(cross(dir, toCam));
  wp += side * position.x * aW;
  vI = aI; vUv = position.xy + 0.5; vFogWorld = wp;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;
const TR_FRAG = /* glsl */`
uniform vec3 uColor; varying float vI; varying vec2 vUv; varying vec3 vFogWorld;
${FOG_GLSL}
void main(){
  float a = smoothstep(0.5, 0.0, abs(vUv.x - 0.5)) * smoothstep(0.0, 0.3, vUv.y) * vI;
  float f = fogFactorAt(vFogWorld);
  gl_FragColor = vec4(uColor * a * (1.0 - f * 0.5), 0.0);
}`;

class Tracers {
  constructor(max = 96) {
    this.max = max; this.list = [];
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index; g.attributes.position = quad.attributes.position;
    this.aA = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aB = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aW = new THREE.InstancedBufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    this.aI = new THREE.InstancedBufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aA', this.aA); g.setAttribute('aB', this.aB); g.setAttribute('aW', this.aW); g.setAttribute('aI', this.aI);
    g.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({ vertexShader: TR_VERT, fragmentShader: TR_FRAG, uniforms: { ...U, uColor: { value: new THREE.Color(9, 3.2, 1.0) } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.geo = g;
  }
  // a moving streak segment: head position supplied each frame by owner, or a fixed segment that fades
  addSegment(a, b, life = 0.06, width = 0.03, intensity = 1) {
    if (this.list.length >= this.max) this.list.shift();
    const t = { a: a.clone(), b: b.clone(), life: 0, max: life, w: width, i: intensity, attached: null };
    this.list.push(t);
    return t;
  }
  update(dt) {
    let n = 0;
    for (let i = 0; i < this.list.length; i++) {
      const t = this.list[i];
      t.life += dt;
      if (t.life > t.max && !t.attached) { this.list.splice(i, 1); i--; continue; }
      const k = t.attached ? 1 : 1 - t.life / t.max;
      this.aA.setXYZ(n, t.a.x, t.a.y, t.a.z);
      this.aB.setXYZ(n, t.b.x, t.b.y, t.b.z);
      this.aW.setX(n, t.w);
      this.aI.setX(n, t.i * k);
      n++;
    }
    this.geo.instanceCount = n;
    this.aA.needsUpdate = this.aB.needsUpdate = this.aW.needsUpdate = this.aI.needsUpdate = true;
  }
}

// ---------------- decals (bullet holes / scorch) ----------------
class Decals {
  constructor(max = 280) {
    this.max = max; this.i = 0; this.n = 0;
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const c = cv.getContext('2d');
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 30);
    g.addColorStop(0, 'rgba(5,4,3,1)'); g.addColorStop(0.25, 'rgba(15,12,10,0.95)'); g.addColorStop(0.5, 'rgba(40,34,28,0.5)'); g.addColorStop(1, 'rgba(40,34,28,0)');
    c.fillStyle = g; c.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, roughness: 0.9, metalness: 0, polygonOffset: true, polygonOffsetFactor: -4 });
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), this.mat, max);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._s = new THREE.Vector3(); this._z = new THREE.Vector3(0, 0, 1);
  }
  add(point, normal, size = 0.12) {
    this._q.setFromUnitVectors(this._z, normal);
    const spin = new THREE.Quaternion().setFromAxisAngle(this._z, Math.random() * 6.28);
    this._q.multiply(spin);
    this._s.setScalar(size * (0.8 + Math.random() * 0.4));
    const p = point.clone().addScaledVector(normal, 0.01);
    this._m.compose(p, this._q, this._s);
    this.mesh.setMatrixAt(this.i, this._m);
    this.i = (this.i + 1) % this.max;
    this.n = Math.min(this.max, this.n + 1);
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// ---------------- casings ----------------
class Casings {
  constructor(max = 60) {
    const g = new THREE.CylinderGeometry(0.0045, 0.0045, 0.045, 6);
    g.rotateZ(Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({ color: 0xc8a050, metalness: 1, roughness: 0.25 });
    this.mesh = new THREE.InstancedMesh(g, mat, max);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.list = [];
    this.max = max;
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._e = new THREE.Euler(); this._s = new THREE.Vector3(1, 1, 1);
  }
  spawn(pos, vel, shell = false, pistol = false) {
    if (this.list.length >= this.max) this.list.shift();
    this.list.push({ pos: pos.clone(), vel: vel.clone(), rot: new THREE.Vector3(Math.random() * 6, Math.random() * 6, 0), spin: new THREE.Vector3(30 * Math.random(), 20, 25), life: 0, landed: false, shell, pistol, sounded: 0 });
  }
  update(dt, ctx) {
    let n = 0;
    for (let i = 0; i < this.list.length; i++) {
      const c = this.list[i];
      c.life += dt;
      if (c.life > 8) { this.list.splice(i, 1); i--; continue; }
      if (!c.landed) {
        c.vel.y -= 9.8 * dt;
        c.pos.addScaledVector(c.vel, dt);
        c.rot.addScaledVector(c.spin, dt);
        const g = ctx.physics.groundAt(c.pos.x, c.pos.z, c.pos.y + 0.05, 0.3, 0.05).y;
        if (c.pos.y < g + 0.005) {
          c.pos.y = g + 0.005;
          if (c.sounded < 2) {
            const surf = ctx.physics.groundAt(c.pos.x, c.pos.z, c.pos.y + 0.1, 0.3, 0.05).surface || ctx.terrain.surfaceAt(c.pos.x, c.pos.z);
            ctx.audio?.casing(c.pos, surf, c.shell, c.sounded);
            c.sounded++;
          }
          if (Math.abs(c.vel.y) < 0.6) { c.landed = true; c.rot.x = Math.PI / 2 * Math.round(c.rot.x / (Math.PI / 2)); }
          c.vel.y = Math.abs(c.vel.y) * 0.35; c.vel.x *= 0.5; c.vel.z *= 0.5; c.spin.multiplyScalar(0.5);
        }
      }
      this._e.set(c.rot.x, c.rot.y, c.rot.z);
      this._q.setFromEuler(this._e);
      this._s.set(c.shell ? 1.5 : c.pistol ? 0.42 : 1, c.shell ? 2.2 : 1, c.shell ? 2.2 : 1);
      this._m.compose(c.pos, this._q, this._s);
      this.mesh.setMatrixAt(n++, this._m);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// ---------------- dynamic light pool ----------------
class LightPool {
  constructor(scene, n) {
    this.lights = [];
    for (let i = 0; i < n; i++) {
      const l = new THREE.PointLight(0xffaa55, 0, 30, 2);
      l.userData = { life: 0, max: 0, i0: 0 };
      scene.add(l);
      this.lights.push(l);
    }
    this.k = 0;
  }
  flash(pos, color, intensity, range, life, keep = false) {
    // pick the weakest light
    // (a burning fire keeps its light: flashes share what's left, and a new fire always leaves one free)
    const burning = l => l.userData.sustain && l.userData.max > 0, free = this.lights.filter(l => !burning(l)), pool = free.length > (keep ? 1 : 0) ? free : this.lights.filter(burning);
    let best = pool[0];
    for (const l of pool) if (l.intensity < best.intensity) best = l;
    best.position.copy(pos); best.color.set(color); best.distance = range;
    best.userData = { life: 0, max: life, i0: intensity, flicker: false };
    best.intensity = intensity;
    return best;
  }
  sustain(pos, color, intensity, range, duration) {
    const l = this.flash(pos, color, intensity, range, duration, true);
    l.userData.flicker = true; l.userData.sustain = true;
    return l;
  }
  update(dt, t) {
    for (const l of this.lights) {
      const u = l.userData;
      if (u.max <= 0) { l.intensity = 0; continue; }
      u.life += dt;
      if (u.life >= u.max) { l.intensity = 0; u.max = 0; continue; }
      const k = u.life / u.max;
      l.intensity = u.sustain ? u.i0 * (0.75 + 0.25 * Math.sin(t * 23 + Math.sin(t * 7) * 3)) * Math.min(1, (1 - k) * 4) : u.i0 * (1 - k) * (1 - k);
    }
  }
}

export class FX {
  constructor(ctx, scene, fxScene) {
    this.ctx = ctx;
    this.alpha = new ParticlePool(1800, false);
    this.add = new ParticlePool(900, true);
    fxScene.add(this.alpha.mesh);
    fxScene.add(this.add.mesh);
    this.tracers = new Tracers();
    fxScene.add(this.tracers.mesh);
    this.decals = new Decals();
    scene.add(this.decals.mesh);
    this.casings = new Casings();
    scene.add(this.casings.mesh);
    this.lights = new LightPool(scene, ctx.level?.fxLights ?? 2);
    this.smokes = []; // active smoke emitters (for AI vision blocking)
    this.fires = [];
    this.bullets = []; // projectile tracers attached
  }

  setDepth(tex, soft, near, far) {
    for (const p of [this.alpha, this.add]) {
      p.uniforms.uDepth.value = tex; p.uniforms.uSoftOn.value = soft ? 1 : 0; p.uniforms.uCam.value.set(near, far);
    }
  }
  setLighting(amb, sun) {
    for (const p of [this.alpha, this.add]) { p.uniforms.uAmbient.value.copy(amb); p.uniforms.uSunC.value.copy(sun); }
  }

  // ---------- impacts ----------
  impact(point, normal, surface, opts = {}) {
    const n = normal;
    const big = opts.big ? 2 : 1;
    const col = {
      dirt: [0.28, 0.22, 0.16], mud: [0.18, 0.13, 0.09], forest: [0.24, 0.18, 0.12], grass: [0.22, 0.24, 0.13], gravel: [0.4, 0.38, 0.35],
      rock: [0.45, 0.44, 0.42], concrete: [0.55, 0.54, 0.52], wood: [0.42, 0.3, 0.18], sandbag: [0.45, 0.4, 0.3], metal: [0.4, 0.4, 0.4],
      water: [0.6, 0.65, 0.7], foliage: [0.15, 0.25, 0.08], flesh: [0.35, 0.02, 0.02],
    }[surface] || [0.3, 0.27, 0.22];
    const c = new THREE.Color(...col);
    if (surface === 'water') {
      for (let i = 0; i < 10; i++) this.alpha.spawn({ pos: point, vel: new THREE.Vector3((Math.random() - 0.5) * 1.5, 2 + Math.random() * 3, (Math.random() - 0.5) * 1.5), life: 0.6, size: 0.08, size1: 0.2, color: c, alpha: 0.6, grav: 9.8, type: 3, soft: 0 });
      this.alpha.spawn({ pos: point, life: 0.8, size: 0.3, size1: 1.2, color: c, alpha: 0.35, type: 0 });
      return;
    }
    if (surface === 'flesh') {
      for (let i = 0; i < 8 * big; i++) this.alpha.spawn({ pos: point, vel: n.clone().multiplyScalar(1.5).add(new THREE.Vector3((Math.random() - 0.5) * 2, Math.random() * 1.5, (Math.random() - 0.5) * 2)), life: 0.5, size: 0.06, size1: 0.12, color: c, alpha: 0.9, grav: 9.8, type: 3, soft: 0 });
      this.alpha.spawn({ pos: point, life: 0.5, size: 0.15, size1: 0.5, color: new THREE.Color(0.3, 0.03, 0.03), alpha: 0.5, type: 0, soft: 0.3 });
      return;
    }
    // dust puff along the normal
    for (let i = 0; i < 3 * big; i++) {
      this.alpha.spawn({ pos: point.clone().addScaledVector(n, 0.05), vel: n.clone().multiplyScalar(0.8 + Math.random() * 1.2).add(new THREE.Vector3((Math.random() - 0.5) * 0.6, Math.random() * 0.4, (Math.random() - 0.5) * 0.6)), life: 1.4 + Math.random(), size: 0.12 * big, size1: 0.9 * big, color: c, alpha: 0.55, drag: 2.5, wind: 0.6, type: 0, soft: 0.5 });
    }
    // debris chunks
    for (let i = 0; i < 6 * big; i++) {
      this.alpha.spawn({ pos: point, vel: n.clone().multiplyScalar(2 + Math.random() * 3).add(new THREE.Vector3((Math.random() - 0.5) * 3, Math.random() * 2, (Math.random() - 0.5) * 3)), life: 0.7, size: 0.025, size1: 0.02, color: c.clone().multiplyScalar(0.7), alpha: 1, alpha1: 1, grav: 12, type: 3, soft: 0, bounce: true });
    }
    if (surface === 'metal' || surface === 'rock' || surface === 'concrete' || surface === 'gravel') this.sparks(point, surface === 'metal' ? 10 : 4, n);
    if (surface !== 'foliage' && surface !== 'grass' && !opts.noDecal) this.decals.add(point, n, surface === 'metal' ? 0.07 : 0.12);
  }

  sparks(point, count = 12, normal = null) {
    for (let i = 0; i < count; i++) {
      const v = new THREE.Vector3((Math.random() - 0.5), Math.random() * 0.8, (Math.random() - 0.5)).normalize().multiplyScalar(3 + Math.random() * 6);
      if (normal) v.addScaledVector(normal, 3);
      this.add.spawn({ pos: point, vel: v, life: 0.25 + Math.random() * 0.35, size: 0.02, size1: 0.01, color: new THREE.Color(9, 4, 1.2), alpha: 1, alpha1: 0.5, grav: 9.8, type: 2, stretch: 3, soft: 0 });
    }
  }

  glass(point) {
    for (let i = 0; i < 25; i++) this.alpha.spawn({ pos: point, vel: new THREE.Vector3((Math.random() - 0.5) * 4, Math.random() * 2, (Math.random() - 0.5) * 4), life: 1.2, size: 0.03, color: new THREE.Color(0.7, 0.75, 0.8), alpha: 0.9, alpha1: 0.9, grav: 9.8, type: 3, bounce: true, soft: 0 });
  }

  // The player has its own flash in viewmodel space. Share just the light.
  muzzleLight(pos, scale, suppressed) {
    if (suppressed) this.lights.flash(pos, 0xffa060, 8, 6, 0.04);
    else this.lights.flash(pos, 0xffa040, 60 * scale, 18, 0.06);
  }

  muzzle(pos, dir, scale = 1, suppressed = false, smoke = true) {
    this.muzzleLight(pos, scale, suppressed);
    if (!suppressed) {
      this.add.spawn({ pos, life: 0.05, size: 0.35 * scale, size1: 0.5 * scale, color: new THREE.Color(10, 5, 1.6), alpha: 1, alpha1: 0, type: 1, soft: 0 });
    }
    if (smoke) for (let i = 0; i < 2; i++) this.alpha.spawn({ pos: pos.clone().addScaledVector(dir, 0.2), vel: dir.clone().multiplyScalar(1.5 + Math.random()).add(new THREE.Vector3(0, 0.3, 0)), life: 1.0, size: 0.08, size1: 0.6, color: new THREE.Color(0.6, 0.6, 0.62), alpha: suppressed ? 0.12 : 0.22, drag: 3, wind: 0.8, buoy: 0.4, type: 0, soft: 0.4 });
  }

  // ---------- explosions ----------
  explosion(pos, size = 1, opts = {}) {
    const fireCol = new THREE.Color(4.2, 1.6, 0.42);
    this.lights.flash(pos.clone().add(new THREE.Vector3(0, 1.5, 0)), 0xff7a2a, 2200 * size * (opts.light ?? 1), 45 * size, 0.6 + size * 0.35);
    // core flash
    this.add.spawn({ pos: pos.clone().add(new THREE.Vector3(0, 0.8 * size, 0)), life: 0.18, size: 3 * size, size1: 7 * size, color: new THREE.Color(6, 4, 2), alpha: 1, alpha1: 0, type: 1, soft: 2 });
    // rolling fireball
    for (let i = 0; i < 34 * size; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.8 + 0.15, Math.random() - 0.5).normalize().multiplyScalar((2 + Math.random() * 7) * Math.sqrt(size));
      this.add.spawn({ pos: pos.clone().add(new THREE.Vector3(0, 0.6, 0)), vel: v, life: 0.55 + Math.random() * 0.7, size: 1.2 * size, size1: 3.6 * size, color: fireCol.clone().multiplyScalar(0.5 + Math.random() * 0.7), alpha: 1, alpha1: 0, drag: 3, buoy: 5 + size, type: 1, soft: 2 });
    }
    // black smoke column, lit warm from below
    for (let i = 0; i < 22 * size; i++) {
      const v = new THREE.Vector3((Math.random() - 0.5) * 0.9, Math.random() * 0.6 + 0.5, (Math.random() - 0.5) * 0.9).normalize().multiplyScalar((2 + Math.random() * 4) * Math.sqrt(size));
      const warm = Math.random() < 0.35;
      this.alpha.spawn({ pos: pos.clone().add(new THREE.Vector3(0, 1, 0)), vel: v, life: 5 + Math.random() * 5, size: 1.4 * size, size1: (5 + Math.random() * 3) * size, color: warm ? new THREE.Color(0.55, 0.28, 0.12) : new THREE.Color(0.13, 0.12, 0.11), alpha: 0.85, alpha1: 0, drag: 1.3, wind: 0.25, buoy: 1.4, type: 0, soft: 3, fadeIn: 0.25 });
    }
    // dirt column
    for (let i = 0; i < 14 * size; i++) {
      const v = new THREE.Vector3((Math.random() - 0.5) * 0.5, 1, (Math.random() - 0.5) * 0.5).normalize().multiplyScalar((6 + Math.random() * 8) * size);
      this.alpha.spawn({ pos, vel: v, life: 1.5, size: 0.3 * size, size1: 1.8 * size, color: new THREE.Color(0.22, 0.17, 0.12), alpha: 0.8, alpha1: 0, grav: 8, drag: 1.2, type: 0, soft: 1 });
    }
    for (let i = 0; i < 30 * size; i++) {
      this.alpha.spawn({ pos, vel: new THREE.Vector3((Math.random() - 0.5) * 16, Math.random() * 12, (Math.random() - 0.5) * 16).multiplyScalar(size * 0.8), life: 1.6, size: 0.05, size1: 0.04, color: new THREE.Color(0.1, 0.08, 0.06), alpha: 1, alpha1: 1, grav: 12, type: 3, bounce: true, soft: 0 });
    }
    this.sparks(pos.clone().add(new THREE.Vector3(0, 0.5, 0)), 30 * size);
    // shockwave ring of dust
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      this.alpha.spawn({ pos: pos.clone().add(new THREE.Vector3(0, 0.3, 0)), vel: new THREE.Vector3(Math.cos(a), 0.05, Math.sin(a)).multiplyScalar(14 * size), life: 1.2, size: 0.6 * size, size1: 2.4 * size, color: new THREE.Color(0.3, 0.26, 0.2), alpha: 0.4, alpha1: 0, drag: 3.5, type: 0, soft: 1 });
    }
    if (!opts.noDecal) {
      const n = this.ctx.terrain.normalAt(pos.x, pos.z, new THREE.Vector3());
      this.decals.add(new THREE.Vector3(pos.x, this.ctx.terrain.heightAt(pos.x, pos.z), pos.z), n, 2.5 * size);
    }
  }

  // persistent fire (burning tanker wreck)
  addFire(pos, size = 1, duration = 120) {
    const f = { pos: pos.clone(), size, t: 0, duration, acc: 0, light: this.lights.sustain(pos.clone().add(new THREE.Vector3(0, 1.5, 0)), 0xff7020, 600 * size, 35, duration) };
    this.fires.push(f);
    return f;
  }

  // smoke grenade emitter
  addSmoke(pos, color = new THREE.Color(0.55, 0.56, 0.58), duration = 22, rate = 9) {
    const s = { pos: pos.clone(), color, t: 0, duration, acc: 0, rate, radius: 0.5, center: pos.clone() };
    this.smokes.push(s);
    return s;
  }

  // Does a segment pass through dense smoke?
  smokeBlocks(a, b) {
    for (const s of this.smokes) {
      if (s.radius < 1.5) continue;
      const ab = _v.subVectors(b, a); const L2 = ab.lengthSq();
      const t = Math.max(0, Math.min(1, _o.subVectors(s.center, a).dot(ab) / L2));
      const px = a.x + ab.x * t, py = a.y + ab.y * t, pz = a.z + ab.z * t;
      const d = Math.hypot(px - s.center.x, (py - s.center.y) * 1.4, pz - s.center.z);
      if (d < s.radius * 0.85) return true;
    }
    return false;
  }

  // low-lying mist banks that cling to the creek bed and drift with the wind
  _updateMist(dt) {
    const ctx = this.ctx, T = ctx.terrain, cam = ctx.camera;
    if (!cam || !T?.creekPts) return; // mist banks belong to a creek
    const k = Math.min(1.6, 0.35 + ctx.weather.cur.mist * 12) * (1 - ctx.weather.rainAmount * 0.5);
    this._mistAcc = (this._mistAcc || 0) + dt * 7 * k;
    while (this._mistAcc > 1) {
      this._mistAcc -= 1;
      const pts = T.creekPts;
      // pick a creek point near the camera
      let p = null;
      for (let tries = 0; tries < 6 && !p; tries++) {
        const q = pts[Math.floor(Math.random() * pts.length)];
        if ((q[0] - cam.position.x) ** 2 + (q[1] - cam.position.z) ** 2 < 110 * 110) p = q;
      }
      if (!p) {
        // fall back to low ground around the camera
        const a = Math.random() * 6.28, r = 20 + Math.random() * 60;
        const x = cam.position.x + Math.cos(a) * r, z = cam.position.z + Math.sin(a) * r;
        if (T.creekDist(x, z) > 30 || Math.random() < 0.6) continue;
        p = [x, z];
      }
      const x = p[0] + (Math.random() - 0.5) * 14, z = p[1] + (Math.random() - 0.5) * 14;
      const y = Math.max(T.heightAt(x, z), T.waterLevelAt(x, z)) + 0.6 + Math.random() * 1.4;
      this.alpha.spawn({ pos: new THREE.Vector3(x, y, z), vel: new THREE.Vector3((Math.random() - 0.5) * 0.3, 0.02, (Math.random() - 0.5) * 0.3), life: 16 + Math.random() * 10, size: 7, size1: 13 + Math.random() * 6,
        color: new THREE.Color(0.62, 0.68, 0.78), alpha: 0.0, alpha1: 0.0, wind: 0.08, type: 0, soft: 3.5, fadeIn: 6, mist: 0.1 * Math.min(1.2, k) });
    }
  }

  update(dt, t) {
    const ctx = this.ctx;
    const wind = ctx.weather.windVelocity(new THREE.Vector3());
    this._updateMist(dt);
    for (let i = 0; i < this.smokes.length; i++) {
      const s = this.smokes[i];
      s.t += dt;
      const active = s.t < s.duration;
      if (active) {
        s.acc += dt * s.rate;
        while (s.acc > 1) {
          s.acc -= 1;
          this.alpha.spawn({ pos: s.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.4, 0.2, (Math.random() - 0.5) * 0.4)), vel: new THREE.Vector3((Math.random() - 0.5) * 1.6, 1.2 + Math.random() * 0.8, (Math.random() - 0.5) * 1.6), life: 11 + Math.random() * 6, size: 0.6, size1: 6 + Math.random() * 3, color: s.color.clone().multiplyScalar(0.75 + Math.random() * 0.4), alpha: 0.55, alpha1: 0, drag: 0.8, wind: 0.28, buoy: 0.05, type: 0, soft: 2.5, fadeIn: 0.4 });
        }
      }
      // track the drifting cloud center for AI occlusion
      s.center.addScaledVector(wind, dt * 0.25);
      s.center.y = s.pos.y + Math.min(3, s.t * 0.4);
      s.radius = active ? Math.min(6.5, 1 + s.t * 0.8) : Math.max(0, s.radius - dt * 0.6);
      if (!active && s.radius <= 0) { this.smokes.splice(i, 1); i--; }
    }
    for (let i = 0; i < this.fires.length; i++) {
      const f = this.fires[i];
      f.t += dt;
      if (f.t > f.duration) { this.fires.splice(i, 1); i--; continue; }
      f.acc += dt * 34 * f.size;
      while (f.acc > 1) {
        f.acc -= 1;
        const off = new THREE.Vector3((Math.random() - 0.5) * 4.5 * f.size, Math.random() * 1.8, (Math.random() - 0.5) * 2.2 * f.size);
        this.add.spawn({ pos: f.pos.clone().add(off), vel: new THREE.Vector3((Math.random() - 0.5), 2.5 + Math.random() * 2.5, (Math.random() - 0.5)).add(wind.clone().multiplyScalar(0.15)), life: 0.9 + Math.random() * 0.7, size: 2.3 * f.size, size1: 0.6, color: new THREE.Color(3.8, 1.35, 0.32).multiplyScalar(0.7 + Math.random() * 0.6), alpha: 1, alpha1: 0, buoy: 1.8, type: 1, soft: 1.5 });
        if (Math.random() < 0.4) this.alpha.spawn({ pos: f.pos.clone().add(off).add(new THREE.Vector3(0, 2.5, 0)), vel: new THREE.Vector3(0, 3, 0), life: 9, size: 1.8 * f.size, size1: 9 * f.size, color: Math.random() < 0.3 ? new THREE.Color(0.4, 0.2, 0.09) : new THREE.Color(0.09, 0.085, 0.08), alpha: 0.75, alpha1: 0, wind: 0.22, buoy: 0.35, type: 0, soft: 2.5, drag: 0.4, fadeIn: 0.4 });
      }
    }
    this.alpha.update(dt, ctx);
    this.add.update(dt, ctx);
    this.tracers.update(dt);
    this.casings.update(dt, ctx);
    this.lights.update(dt, t);
  }
}
