// Pickups: med-pouches and ammo, made to read at a glance the way grounded shooters do it (The Last of Us,
// Battlefield, The Division), not as floating spinning tokens:
// - real, recognisable objects: an IFAK pouch carrying the ISO 7010 first-aid sign (white cross on green; the
//   red cross is a protected emblem) with a red rip-away pull tab, and an olive M2A1 ammo can with yellow
//   ammunition stencils, latch and carry handle
// - each is tossed from the fallen body and tumbles to rest flat on the ground
// - a highlight that is part of the lighting: a soft fresnel rim in the item's colour and a glint that sweeps
//   across it every couple of seconds (The Last of Us's item sparkle), strongest near, gone beyond ~30 m
// - a small HUD icon within reach (src/ui/hud.js), and supply crates that show their stock: one pouch or can
//   per use, and each one taken leaves the pile.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { patchMaterial } from '../render/shared.js';

export const PICKUP_COLOR = { med: new THREE.Color(0.12, 1.0, 0.38), ammo: new THREE.Color(1.0, 0.58, 0.06) };

// ---------------------------------------------------------------- painted textures
let RNG = 7;
const rr = () => ((RNG = (RNG * 16807) % 2147483647) / 2147483647);
function canvas(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function grain(g, w, h, n, a, dark = true) {
  for (let i = 0; i < n; i++) { g.fillStyle = `rgba(${dark ? '0,0,0' : '255,255,255'},${a * rr()})`; g.fillRect(rr() * w, rr() * h, 1 + rr() * 2, 1 + rr() * 2); }
}
// ISO 7010 E003 first-aid sign: a white cross on safety green, here on a sewn velcro patch
function firstAid(g, x, y, s) {
  g.fillStyle = '#1d1f1a'; g.fillRect(x - s * 0.06, y - s * 0.06, s * 1.12, s * 1.12);
  g.fillStyle = '#0f7a43'; g.fillRect(x, y, s, s);
  g.fillStyle = '#f2f2ea'; const a = s * 0.2, b = s * 0.62, o = (s - b) / 2;
  g.fillRect(x + o, y + (s - a) / 2, b, a); g.fillRect(x + (s - a) / 2, y + o, a, b);
  g.strokeStyle = 'rgba(0,0,0,0.35)'; g.setLineDash([3, 3]); g.lineWidth = 1.5; g.strokeRect(x - s * 0.03, y - s * 0.03, s * 1.06, s * 1.06); g.setLineDash([]);
}
let TEX = null;
function textures() {
  if (TEX) return TEX;
  // coyote nylon: weave, MOLLE webbing rows, a little grime
  const fabric = canvas(256, 256, (g, w, h) => {
    g.fillStyle = '#7d6a4b'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 2) { g.fillStyle = `rgba(0,0,0,${0.05 + 0.05 * (y % 4 === 0)})`; g.fillRect(0, y, w, 1); }
    for (let x = 0; x < w; x += 2) { g.fillStyle = 'rgba(255,255,255,0.025)'; g.fillRect(x, 0, 1, h); }
    for (const y of [40, 98, 156, 214]) { g.fillStyle = '#6d5b3f'; g.fillRect(0, y, w, 22); g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(0, y + 21, w, 2); for (let x = 12; x < w; x += 38) { g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x, y, 2, 22); } }
    grain(g, w, h, 2500, 0.12); grain(g, w, h, 600, 0.05, false);
  });
  // the pouch's top: zipper, velcro field with the first-aid patch, "IFAK" stencil
  const top = canvas(256, 160, (g, w, h) => {
    g.drawImage(fabric.image, 0, 0, w, h);
    g.fillStyle = '#2c2a24'; g.fillRect(0, 10, w, 7); for (let x = 0; x < w; x += 4) { g.fillStyle = '#4a463b'; g.fillRect(x, 11, 2, 5); }
    g.fillStyle = '#6a5a40'; g.fillRect(70, 36, 116, 110);
    for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(0,0,0,${0.15 * rr()})`; g.fillRect(70 + rr() * 116, 36 + rr() * 110, 1, 1); }
    firstAid(g, 92, 46, 72);
    g.fillStyle = 'rgba(20,18,14,0.75)'; g.font = 'bold 15px monospace'; g.textAlign = 'center'; g.fillText('IFAK', 128, 140);
  });
  // olive drab enamel, chipped to dark steel at the edges, with the can's yellow stencils
  const paint = (g, w, h) => {
    g.fillStyle = '#4c5228'; g.fillRect(0, 0, w, h);
    const grd = g.createLinearGradient(0, 0, 0, h); grd.addColorStop(0, 'rgba(255,255,255,0.04)'); grd.addColorStop(1, 'rgba(0,0,0,0.12)'); g.fillStyle = grd; g.fillRect(0, 0, w, h);
    grain(g, w, h, 1800, 0.1);
    for (let i = 0; i < 40; i++) { const edge = rr() < 0.7; const x = edge ? (rr() < 0.5 ? rr() * 10 : w - rr() * 10) : rr() * w, y = rr() * h; g.fillStyle = `rgba(40,38,32,${0.5 + rr() * 0.4})`; g.beginPath(); g.ellipse(x, y, 1 + rr() * 4, 1 + rr() * 2.5, rr() * 3, 0, 7); g.fill(); }
    for (let i = 0; i < 6; i++) { g.fillStyle = 'rgba(90,60,30,0.22)'; g.fillRect(rr() * w, rr() * h * 0.3, 1.5, 10 + rr() * 30); } // rust runs
  };
  const canSide = canvas(256, 164, (g, w, h) => {
    paint(g, w, h);
    g.fillStyle = '#d9b83a'; g.textAlign = 'center';
    g.font = 'bold 25px monospace'; g.fillText('CTG 5.56MM', w / 2, 46);
    g.font = 'bold 17px monospace'; g.fillText('BALL M855', w / 2, 76); g.fillText('840 ROUNDS', w / 2, 100);
    g.font = '12px monospace'; g.fillText('10 RD CLIPS  W/ BANDOLEER', w / 2, 124); g.fillText('LOT WCC24K002-117', w / 2, 142);
    g.fillStyle = 'rgba(0,0,0,0.22)'; for (let i = 0; i < 260; i++) g.fillRect(rr() * w, 30 + rr() * 120, 2, 1); // worn stencil
  });
  const canPlain = canvas(128, 128, (g, w, h) => paint(g, w, h));
  TEX = { fabric, top, canSide, canPlain };
  return TEX;
}

// ---------------------------------------------------------------- highlight
// Fresnel rim plus a glint band sweeping the object in object space; phase seeded per object from its position.
const HI = { uHiNear: { value: new THREE.Vector3() } };
function highlight(mat, color, strength) {
  const uniforms = { uHiCol: { value: color.clone().multiplyScalar(strength) }, uHiOn: { value: 1 }, ...HI };
  patchMaterial(mat, {
    key: 'pickup',
    uniforms,
    vertHook: (vs) => vs.replace('#include <common>', '#include <common>\nvarying vec3 vPickObj; varying vec3 vPickW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPickObj = position;\nvPickW = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;'),
    fragHook: (fs) => fs.replace('#include <common>', '#include <common>\nvarying vec3 vPickObj; varying vec3 vPickW; uniform vec3 uHiCol; uniform float uHiOn; uniform vec3 uHiNear; uniform float uTime;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          float dist = distance(vPickW, uHiNear);
          float near = smoothstep(1.2, 4.0, dist) * (1.0 - smoothstep(12.0, 30.0, dist)); // quiet in your hands, gone far off
          float seed = fract(sin(dot(vPickW.xz, vec2(12.9898, 78.233))) * 43758.5453);
          float ph = fract(uTime * 0.42 + seed);
          float s = dot(vPickObj, normalize(vec3(1.0, 1.6, 0.7))) * 4.2;
          float band = (1.0 - smoothstep(0.0, 0.07, abs(s - (ph * 5.0 - 2.2)))) * step(ph, 0.55);
          float rim = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0), 5.0);
          totalEmissiveRadiance += uHiCol * uHiOn * (near * (rim * 0.1 + band * 1.3) + rim * 0.04);
        }`),
  });
  mat.userData.hi = uniforms;
  return mat;
}

// ---------------------------------------------------------------- models
let MATS = null;
function mats() {
  if (MATS) return MATS;
  const T = textures();
  const std = (o) => new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, ...o });
  MATS = {
    fabric: highlight(std({ map: T.fabric, roughness: 0.92 }), PICKUP_COLOR.med, 0.5),
    fabricTop: highlight(std({ map: T.top, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 }), PICKUP_COLOR.med, 0.5),
    tab: highlight(std({ color: 0xb3221a, roughness: 0.7 }), PICKUP_COLOR.med, 0.5),
    strap: std({ color: 0x2b2a24, roughness: 0.8 }),
    canSide: highlight(std({ map: T.canSide, roughness: 0.72, metalness: 0.15 }), PICKUP_COLOR.ammo, 0.55),
    can: highlight(std({ map: T.canPlain, roughness: 0.72, metalness: 0.15 }), PICKUP_COLOR.ammo, 0.55),
    steel: std({ color: 0x3a3a34, roughness: 0.55, metalness: 0.6 }),
  };
  return MATS;
}

/** an IFAK pouch lying on its back: 20 x 13 x 8.5 cm */
export function buildIFAK() {
  const M = mats(), g = new THREE.Group();
  const body = new THREE.Mesh(new RoundedBoxGeometry(0.2, 0.085, 0.13, 3, 0.03), M.fabric); // (no face groups: one material)
  body.position.y = 0.0425; g.add(body);
  const top = new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.106), M.fabricTop); top.rotation.x = -Math.PI / 2; top.position.y = 0.0855; g.add(top);
  for (const x of [-0.065, 0.065]) { const s = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.088, 0.134), M.strap); s.position.set(x, 0.043, 0); g.add(s); } // elastic retention bands
  const tab = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.006, 6, 14, Math.PI), M.tab); // red rip-away pull loop
  tab.position.set(0.1, 0.05, 0); tab.rotation.set(0, Math.PI / 2, -Math.PI / 2); g.add(tab);
  g.userData.half = new THREE.Vector3(0.1, 0.0425, 0.065);
  return finish(g);
}

/** an M2A1 ammo can standing upright: 28 x 18 x 15 cm */
export function buildAmmoCan() {
  const M = mats(), g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.16, 0.14), [M.can, M.can, M.can, M.can, M.canSide, M.canSide]);
  body.position.y = 0.08; g.add(body);
  const lid = new THREE.Mesh(new RoundedBoxGeometry(0.292, 0.026, 0.152, 2, 0.006), M.can); lid.position.y = 0.172; g.add(lid);
  for (const x of [-0.1, 0.1]) for (const z of [-0.071, 0.071]) { const rib = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.12, 0.006), M.can); rib.position.set(x, 0.075, z); g.add(rib); } // pressed stiffening ribs
  const latch = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.1, 0.06), M.can); latch.position.set(0.146, 0.13, 0); latch.rotation.z = -0.08; g.add(latch);
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.008, 0.026), M.steel); handle.position.set(-0.01, 0.189, 0); g.add(handle);
  for (const x of [-0.06, 0.04]) { const lug = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.014, 0.03), M.steel); lug.position.set(x, 0.186, 0); g.add(lug); }
  g.userData.half = new THREE.Vector3(0.146, 0.095, 0.076);
  return finish(g);
}

function finish(g) {
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

export const buildPickup = (kind) => (kind === 'med' ? buildIFAK() : buildAmmoCan());
/** a dropped pickup is drawn 1.3x real size: shooters exaggerate loot a little so it reads at range */
export const LOOT_SCALE = 1.3;

/** every frame: where the highlight is judged from (the camera) */
export function updatePickupHighlight(camPos) { HI.uHiNear.value.copy(camPos); }

// ---------------------------------------------------------------- a dropped item, tossed and settling
const _n = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler(), UP = new THREE.Vector3(0, 1, 0);
export class Drop {
  constructor(kind, mesh, from, groundAt) {
    this.kind = kind; this.mesh = mesh; this.groundAt = groundAt;
    this.pos = from.clone();
    const a = Math.random() * Math.PI * 2, sp = 1.1 + Math.random() * 1.1;
    this.vel = new THREE.Vector3(Math.cos(a) * sp, 2.2 + Math.random() * 1.2, Math.sin(a) * sp);
    this.spin = new THREE.Vector3((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 14);
    this.yaw = Math.random() * Math.PI * 2;
    this.rest = false; this.t = 0;
    mesh.position.copy(this.pos);
    mesh.rotation.set(Math.random() * 6, this.yaw, Math.random() * 6);
  }
  update(dt) {
    if (this.rest) return;
    this.t += dt;
    const m = this.mesh;
    this.vel.y -= 9.8 * dt;
    this.pos.addScaledVector(this.vel, dt);
    const gy = this.groundAt(this.pos.x, this.pos.z, this.pos.y + 0.4);
    _e.set(this.spin.x * dt, this.spin.y * dt, this.spin.z * dt);
    m.quaternion.multiply(_q.setFromEuler(_e));
    if (this.pos.y <= gy) {
      this.pos.y = gy;
      if (this.vel.y < -1.2) { this.vel.y *= -0.28; this.vel.x *= 0.55; this.vel.z *= 0.55; this.spin.multiplyScalar(0.45); }
      else { this.vel.set(0, 0, 0); this.spin.multiplyScalar(0.0); this.settling = true; }
    }
    if (this.settling) {
      // fall flat onto the slope under it, keeping its heading
      const e = 0.18;
      _n.set(this.groundAt(this.pos.x - e, this.pos.z, gy + 0.3) - this.groundAt(this.pos.x + e, this.pos.z, gy + 0.3), 2 * e,
        this.groundAt(this.pos.x, this.pos.z - e, gy + 0.3) - this.groundAt(this.pos.x, this.pos.z + e, gy + 0.3)).normalize();
      _q2.setFromUnitVectors(UP, _n).multiply(_q.setFromAxisAngle(UP, this.yaw));
      m.quaternion.slerp(_q2, 1 - Math.exp(-14 * dt));
      if (m.quaternion.angleTo(_q2) < 0.01 || this.t > 4) { m.quaternion.copy(_q2); this.rest = true; }
    }
    m.position.copy(this.pos);
  }
}

// ---------------------------------------------------------------- supply crate stock
/** lay `n` pickups out on a crate lid (local space of `parent`, lid at height y); returns them in take order */
export function stockCrate(parent, kind, n, w, d, y) {
  const items = [];
  for (let i = 0; i < n; i++) {
    const m = buildPickup(kind);
    if (kind === 'med') m.position.set((i - (n - 1) / 2) * 0.24, y, (i % 2 ? 0.08 : -0.08) * (w > 1 ? 1 : 0.5));
    else m.position.set((i - (n - 1) / 2) * 0.32, y, 0);
    m.rotation.y = (i % 2 ? 0.12 : -0.1) + (kind === 'med' ? 0.3 * (i - 1) : 0);
    parent.add(m); items.push(m);
  }
  return items.reverse();
}

/** a stencilled marking for a supply crate's side: a small medical cross and contents line, or ammunition stencils */
export function crateDecal(kind, w, h) {
  const px = 256, py = Math.round(256 * h / w);
  const tex = canvas(px, py, (g, W, H) => {
    if (kind === 'med') {
      // spray-stencilled straight onto the olive paint, as on issued medical chests: a small cross with the
      // stencil's bridges, a contents line and a stock number, all weathered
      const s = H * 0.5, x = W * 0.1, y = (H - s) / 2, a = s * 0.3, o = (s - a) / 2;
      g.fillStyle = 'rgba(214,210,190,0.82)';
      g.fillRect(x + o, y, a, s * 0.47); g.fillRect(x + o, y + s * 0.53, a, s * 0.47);     // vertical bar, bridged
      g.fillRect(x, y + o, s * 0.47, a); g.fillRect(x + s * 0.53, y + o, s * 0.47, a);     // horizontal bar, bridged
      g.font = `bold ${Math.round(H * 0.15)}px monospace`; g.textAlign = 'left';
      g.fillText('MED RESUPPLY', W * 0.32, H * 0.45);
      g.font = `${Math.round(H * 0.1)}px monospace`; g.fillText('IFAK II  ·  NSN 6545-01-530-0929', W * 0.32, H * 0.64);
        } else {
      g.fillStyle = '#d9b83a'; g.textAlign = 'center';
      g.font = `bold ${Math.round(H * 0.26)}px monospace`; g.fillText('AMMUNITION', W / 2, H * 0.38);
      g.font = `bold ${Math.round(H * 0.16)}px monospace`; g.fillText('CTG 5.56MM · 7.62MM · 12GA', W / 2, H * 0.64);
      g.font = `${Math.round(H * 0.11)}px monospace`; g.fillText('HANDLE WITH CARE', W / 2, H * 0.84);
    }
    g.globalCompositeOperation = 'destination-out'; // worn, overspray-edged stencil
    for (let i = 0; i < 700; i++) { g.globalAlpha = 0.4 + rr() * 0.6; g.fillRect(rr() * W, rr() * H, 1 + rr() * 3, 1); }
    g.globalAlpha = 1;
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, transparent: true, opacity: 0.85, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -2 }));
  m.receiveShadow = true;
  return m;
}

// ---------------------------------------------------------------- beacons: seeing loot from across the valley
// Colour-coded beacons like Apex's and Warzone's loot beams: a soft vertical light shaft (green: medical, amber:
// ammunition) that widens with distance so it stays a few pixels wide on screen, a pulsing glow on the ground
// under the item and a star glint that flares with the sweep. All additive and unlit, so they read through dusk
// and rain. They fade as you walk up (the item itself takes over) and beyond 55 m.
const BEAM_V = /* glsl */`varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const BEAM_F = /* glsl */`
  varying vec2 vUv; uniform vec3 uCol; uniform float uA, uT;
  void main() {
    float core = max(0.0, 1.0 - abs(vUv.x * 2.0 - 1.0));                    // brightest down the middle of each card (clamped: pow() of a hair below zero is NaN, and bloom turns NaN into black boxes)
    float h = clamp(vUv.y, 0.0, 1.0);
    float a = (pow(core, 4.0) * 1.2 + pow(core, 1.5) * 0.15) * pow(1.0 - h, 1.5) * smoothstep(0.0, 0.05, h);
    a *= 0.75 + 0.25 * sin(h * 18.0 - uT * 5.0);                           // a slow upward shimmer
    gl_FragColor = vec4(uCol * a * uA, 1.0);
  }`;
const GLOW_F = /* glsl */`
  varying vec2 vUv; uniform vec3 uCol; uniform float uA, uT;
  void main() {
    float r = length(vUv - 0.5) * 2.0;
    float ring = (1.0 - smoothstep(0.0, 0.12, abs(r - fract(uT * 0.6) * 0.9))) * (1.0 - fract(uT * 0.6));
    float a = (pow(max(0.0, 1.0 - r), 2.5) * 0.8 + ring * 0.6) * step(r, 1.0);
    gl_FragColor = vec4(uCol * a * uA, 1.0);
  }`;
let STAR = null;
function starTex() {
  if (STAR) return STAR;
  STAR = canvas(64, 64, (g, w, h) => {
    const c = w / 2, grd = g.createRadialGradient(c, c, 0, c, c, c); grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.2, 'rgba(255,255,255,0.35)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,255,0.9)'; g.fillRect(c - 0.8, 4, 1.6, h - 8); g.fillRect(4, c - 0.8, w - 8, 1.6);
  });
  STAR.colorSpace = THREE.NoColorSpace;
  return STAR;
}
const addMat = (frag, col) => new THREE.ShaderMaterial({
  vertexShader: BEAM_V, fragmentShader: frag, uniforms: { uCol: { value: col.clone() }, uA: { value: 0 }, uT: { value: 0 } },
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
});
export class Beacon {
  constructor(kind, scene) {
    const col = PICKUP_COLOR[kind];
    this.group = new THREE.Group();
    this.beamMat = addMat(BEAM_F, col);
    const card = new THREE.PlaneGeometry(1, 1); card.translate(0, 0.5, 0);
    for (let i = 0; i < 3; i++) { const m = new THREE.Mesh(card, this.beamMat); m.rotation.y = i * Math.PI / 3; m.frustumCulled = false; this.group.add(m); } // three crossed cards: a shaft from any side
    this.glowMat = addMat(GLOW_F, col);
    this.glow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.glowMat); this.glow.rotation.x = -Math.PI / 2; this.glow.position.y = 0.02;
    this.group.add(this.glow);
    this.star = new THREE.Sprite(new THREE.SpriteMaterial({ map: starTex(), color: col.clone().lerp(new THREE.Color(1, 1, 1), 0.45), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    this.group.add(this.star);
    this.seed = Math.random();
    this.pop = 1; // the moment it lands, a flash
    scene.add(this.group);
  }
  update(dt, pos, camPos, t) {
    const d = pos.distanceTo(camPos);
    const fade = THREE.MathUtils.smoothstep(d, 1.6, 4.5) * (1 - THREE.MathUtils.smoothstep(d, 40, 55));
    const far = 1 - THREE.MathUtils.smoothstep(d, 40, 55);
    this.group.visible = far > 0; // nothing to draw past the fade
    if (!far) return;
    const k = Math.min(2.6, Math.max(1, d / 16)); // grow with distance to hold a readable size on screen
    this.pop = Math.max(0, this.pop - dt * 1.5);
    this.group.position.copy(pos);
    this.group.children.forEach((m) => { if (m.material === this.beamMat) m.scale.set(0.2 * k, 1.8 + 0.5 * k, 1); });
    this.beamMat.uniforms.uA.value = fade * 0.6 + this.pop * 0.9; this.beamMat.uniforms.uT.value = t;
    this.glow.scale.setScalar(0.9 * Math.min(2.2, k));
    this.glowMat.uniforms.uA.value = (0.35 + this.pop) * Math.max(fade, 0.3 * (1 - THREE.MathUtils.smoothstep(d, 40, 55))); this.glowMat.uniforms.uT.value = t + this.seed * 3;
    const ph = (t * 0.42 + this.seed) % 1, flare = Math.max(0, 1 - Math.abs(ph - 0.27) / 0.09); // flares with the glint sweep
    this.star.position.y = 0.22;
    this.star.scale.setScalar((0.28 + flare * 0.5) * Math.min(3, k));
    this.star.material.opacity = (0.25 + flare * 0.9) * (1 - THREE.MathUtils.smoothstep(d, 40, 55)) * THREE.MathUtils.smoothstep(d, 0.8, 2.5);
  }
  dispose() { this.group.removeFromParent(); this.beamMat.dispose(); this.glowMat.dispose(); this.star.material.dispose(); this.glow.geometry.dispose(); }
}
