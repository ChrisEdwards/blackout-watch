// Procedural enemy soldier: bone hierarchy with merged per-bone meshes, procedural locomotion /
// crouch / aim / flinch / death animation and world-space hitboxes.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { patchMaterial } from '../render/shared.js';
import { damp } from '../core/noise.js';

let MATS = null, GEOS = null;

function initShared(tex) {
  const camo = tex.get('camo', 512), poly = tex.get('polymer', 512), gm = tex.get('gunmetal', 512), paint = tex.get('paintedMetal', 512);
  const mk = (o, key) => patchMaterial(new THREE.MeshStandardMaterial(o), { key: 'sold' + key, wet: 1 });
  MATS = {
    uniform: mk({ map: camo.map, normalMap: camo.normalMap, roughness: 0.95, metalness: 0, color: 0xb0b0a0 }, 'uni'),
    gear: mk({ map: poly.map, normalMap: poly.normalMap, roughness: 0.85, metalness: 0, color: 0x5a5a48 }, 'gear'),
    helmet: mk({ map: paint.map, normalMap: paint.normalMap, roughness: 0.7, metalness: 0, color: 0x7a7a62 }, 'helm'),
    dark: mk({ color: 0x141414, roughness: 0.9, metalness: 0 }, 'dark'),
    skin: mk({ color: 0x8a6650, roughness: 0.6, metalness: 0 }, 'skin'),
    metal: mk({ map: gm.map, roughness: 0.4, metalness: 0.9, color: 0x666666 }, 'metal'),
    lens: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 1.2, 0.4) }),
  };
  const cap = (r, len) => { const g = new THREE.CapsuleGeometry(r, len, 4, 8); g.translate(0, -len / 2 - r * 0.5, 0); return g; };
  const rb = (w, h, d, r = 0.02) => new RoundedBoxGeometry(w, h, d, 2, r);
  const at = (g, x, y, z, rx = 0, ry = 0, rz = 0) => { g.rotateX(rx); g.rotateY(ry); g.rotateZ(rz); g.translate(x, y, z); return g; };
  const strip = g => { for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); return g.index ? g : g; };
  const merge = (arr) => mergeGeometries(arr.map(strip).map(g => (g.index ? g.toNonIndexed() : g)), false);
  GEOS = {
    pelvis: { uniform: merge([at(rb(0.34, 0.2, 0.22), 0, -0.02, 0)]), gear: merge([at(rb(0.36, 0.06, 0.24, 0.01), 0, 0.07, 0), at(rb(0.08, 0.1, 0.06), 0.15, -0.02, -0.08), at(rb(0.08, 0.1, 0.06), -0.15, -0.02, -0.08)]) },
    chest: {
      uniform: merge([at(rb(0.38, 0.52, 0.23, 0.05), 0, 0.24, 0)]),
      gear: merge([
        at(rb(0.4, 0.36, 0.3, 0.03), 0, 0.28, 0),
        at(rb(0.09, 0.13, 0.06), -0.11, 0.2, -0.17), at(rb(0.09, 0.13, 0.06), 0, 0.2, -0.17), at(rb(0.09, 0.13, 0.06), 0.11, 0.2, -0.17),
        at(rb(0.3, 0.34, 0.14, 0.03), 0, 0.3, 0.2),
        at(rb(0.06, 0.12, 0.04), 0.14, 0.36, -0.17),
      ]),
    },
    head: {
      dark: merge([at(new THREE.SphereGeometry(0.105, 14, 10), 0, 0.1, 0), at(rb(0.08, 0.1, 0.08), 0, -0.01, 0)]),
      skin: merge([at(rb(0.12, 0.03, 0.03, 0.01), 0, 0.12, -0.095)]),
      helmet: merge([at(new THREE.SphereGeometry(0.135, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), 0, 0.12, 0.005), at(rb(0.05, 0.04, 0.03), 0, 0.2, -0.12)]),
    },
    upperArm: { uniform: cap(0.055, 0.22) },
    foreArm: { uniform: cap(0.05, 0.2), dark: at(new THREE.SphereGeometry(0.05, 8, 6), 0, -0.31, 0) },
    thigh: { uniform: cap(0.078, 0.34), gear: at(rb(0.1, 0.14, 0.06), 0.07, -0.18, 0) },
    shin: { uniform: cap(0.064, 0.34), gear: at(rb(0.11, 0.11, 0.06, 0.02), 0, -0.04, -0.06), dark: at(rb(0.12, 0.1, 0.26, 0.03), 0, -0.46, -0.05) },
    rifle: {
      metal: merge([at(new THREE.BoxGeometry(0.05, 0.08, 0.42), 0, 0, 0), at(new THREE.BoxGeometry(0.025, 0.025, 0.36), 0, 0.012, -0.38), at(new THREE.BoxGeometry(0.04, 0.17, 0.06), 0, -0.11, -0.06, 0.25), at(new THREE.BoxGeometry(0.04, 0.1, 0.03), 0, -0.07, 0.06, -0.3)]),
      gear: merge([at(rb(0.045, 0.09, 0.24, 0.01), 0, -0.01, 0.31), at(rb(0.05, 0.06, 0.2, 0.01), 0, 0.0, -0.2)]),
    },
  };
}

function boneMesh(parent, parts) {
  for (const [mat, geo] of Object.entries(parts)) {
    const m = new THREE.Mesh(geo, MATS[mat]);
    m.castShadow = true; m.receiveShadow = true;
    parent.add(m);
  }
}

export class SoldierModel {
  constructor(tex, opts = {}) {
    if (!MATS) initShared(tex);
    const root = this.root = new THREE.Group();
    const B = this.b = {};
    const bone = (name, parent, x, y, z) => { const o = new THREE.Group(); o.position.set(x, y, z); parent.add(o); B[name] = o; return o; };
    bone('hips', root, 0, 0.98, 0); boneMesh(B.hips, GEOS.pelvis);
    bone('chest', B.hips, 0, 0.06, 0); boneMesh(B.chest, GEOS.chest);
    bone('head', B.chest, 0, 0.55, 0); boneMesh(B.head, GEOS.head);
    for (const s of ['L', 'R']) {
      const sx = s === 'L' ? -1 : 1;
      bone('uArm' + s, B.chest, sx * 0.23, 0.46, 0); boneMesh(B['uArm' + s], GEOS.upperArm);
      bone('fArm' + s, B['uArm' + s], 0, -0.3, 0); boneMesh(B['fArm' + s], GEOS.foreArm);
      bone('thigh' + s, B.hips, sx * 0.1, -0.06, 0); boneMesh(B['thigh' + s], GEOS.thigh);
      bone('shin' + s, B['thigh' + s], 0, -0.44, 0); boneMesh(B['shin' + s], GEOS.shin);
    }
    bone('rifle', B.chest, 0.12, 0.34, -0.3); boneMesh(B.rifle, GEOS.rifle);
    const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0.012, -0.58); B.rifle.add(muzzle); B.muzzle = muzzle;
    if (opts.heavy) { B.chest.scale.set(1.12, 1.05, 1.15); }
    this.phase = Math.random() * 10;
    this.crouch = 0; this.aim = 0; this.lean = 0; this.flinch = 0; this.flinchSide = 1;
    this.dead = false; this.fall = 0; this.fallVel = 0; this.fallDir = 1; this.fallYaw = 0;
    this.speed = 0; this.aimPitch = 0;
    this._v = new THREE.Vector3();
  }

  // pose update; speed m/s, run bool, crouch 0..1, aim 0..1, aimPitch radians
  animate(dt, { speed, crouch, aim, aimPitch, firing }) {
    const B = this.b;
    if (this.dead) { this._animateDeath(dt); return; }
    this.speed = damp(this.speed, speed, 8, dt);
    this.crouch = damp(this.crouch, crouch, 7, dt);
    this.aim = damp(this.aim, aim, 9, dt);
    this.aimPitch = damp(this.aimPitch, aimPitch, 10, dt);
    this.flinch = damp(this.flinch, 0, 6, dt);
    const sp = this.speed, run = Math.min(1, Math.max(0, (sp - 2) / 2.5));
    this.phase += dt * (sp * (run > 0.5 ? 1.7 : 2.4) + 0.001);
    const ph = this.phase;
    const swing = Math.min(1, sp / 1.5) * (0.45 + run * 0.35) * (1 - this.crouch * 0.4);
    const c = this.crouch;
    // legs
    const sL = Math.sin(ph), sR = Math.sin(ph + Math.PI);
    B.thighL.rotation.x = sL * swing + c * 1.25;
    B.thighR.rotation.x = sR * swing + c * 0.35;
    B.shinL.rotation.x = -(Math.max(0, Math.cos(ph)) * swing * 1.3 + c * 2.0);
    B.shinR.rotation.x = -(Math.max(0, Math.cos(ph + Math.PI)) * swing * 1.3 + c * 1.5);
    B.thighR.rotation.z = c * 0.15; B.thighL.rotation.z = -c * 0.05;
    // hips height + bob
    const bob = Math.abs(Math.cos(ph)) * 0.04 * Math.min(1, sp / 2);
    B.hips.position.y = 0.98 - c * 0.42 - bob + (c > 0.5 ? 0 : 0);
    B.hips.position.z = c * 0.1;
    // torso lean / aim
    const lean = run * 0.32 * (1 - this.aim * 0.6) + c * 0.25;
    B.chest.rotation.x = -lean + this.aimPitch * this.aim * 0.7 + this.flinch * 0.4;
    B.chest.rotation.z = this.flinch * 0.25 * this.flinchSide;
    B.chest.rotation.y = Math.sin(ph) * 0.08 * Math.min(1, sp / 2) * (1 - this.aim);
    B.head.rotation.x = this.aimPitch * this.aim * 0.3 + lean * 0.4;
    // arms / rifle: aim pose vs low ready
    const a = this.aim;
    const lowReady = 1 - a;
    B.rifle.position.set(0.12 - a * 0.04, 0.34 + a * 0.08 - lowReady * 0.06, -0.28 - a * 0.06);
    B.rifle.rotation.set(-lowReady * 0.55 + (firing ? 0.06 : 0), lowReady * 0.35, lowReady * 0.2);
    B.uArmR.rotation.set(0.75 + a * 0.55, 0, -0.3);
    B.fArmR.rotation.set(1.05 + a * 0.15, 0.2, 0);
    B.uArmL.rotation.set(1.0 + a * 0.45, 0, 0.42);
    B.fArmL.rotation.set(0.55 + a * 0.35, -0.35, 0);
    if (sp > 0.5 && a < 0.3) { B.uArmL.rotation.x += Math.sin(ph) * 0.15; }
  }

  die(dirX = 0, dirZ = 1, fromFront = true) {
    this.dead = true;
    this.fallDir = fromFront ? 1 : -1;
    this.fallVel = 0.8 + Math.random() * 0.8;
    this.fall = 0.02;
    this.fallYaw = Math.atan2(dirX, dirZ);
    this.dieKnee = Math.random() < 0.5;
  }

  _animateDeath(dt) {
    const B = this.b;
    if (this.fall < 1.52) {
      this.fallVel += Math.sin(this.fall + 0.15) * 9.0 * dt;
      this.fall = Math.min(1.52, this.fall + this.fallVel * dt);
      if (this.fall >= 1.52) this.landed = true;
    }
    const f = this.fall / 1.52;
    // crumple: knees buckle first, then torso topples
    B.hips.position.y = damp(B.hips.position.y, 0.98 - f * 0.78, 6, dt);
    B.hips.rotation.x = this.fallDir * this.fall * 0.95;
    B.thighL.rotation.x = damp(B.thighL.rotation.x, this.dieKnee ? 0.9 : -0.1, 5, dt);
    B.thighR.rotation.x = damp(B.thighR.rotation.x, 0.2, 5, dt);
    B.shinL.rotation.x = damp(B.shinL.rotation.x, this.dieKnee ? -1.4 : -0.2, 5, dt);
    B.shinR.rotation.x = damp(B.shinR.rotation.x, -0.3, 5, dt);
    B.chest.rotation.x = damp(B.chest.rotation.x, this.fallDir * -0.25, 4, dt);
    B.uArmL.rotation.z = damp(B.uArmL.rotation.z, -1.2, 3, dt);
    B.uArmR.rotation.z = damp(B.uArmR.rotation.z, 1.0, 3, dt);
    B.uArmL.rotation.x = damp(B.uArmL.rotation.x, 1.5 * f, 3, dt);
    B.uArmR.rotation.x = damp(B.uArmR.rotation.x, 1.2 * f, 3, dt);
    B.fArmL.rotation.x = damp(B.fArmL.rotation.x, 0.3, 3, dt);
    B.fArmR.rotation.x = damp(B.fArmR.rotation.x, 0.5, 3, dt);
    B.head.rotation.x = damp(B.head.rotation.x, this.fallDir * 0.5, 3, dt);
    B.rifle.rotation.x = damp(B.rifle.rotation.x, -1.2, 3, dt);
  }

  // world-space hitboxes (sphere head, capsules torso + legs)
  hitboxes(out) {
    const B = this.b, v = this._v;
    const wp = (o, x = 0, y = 0, z = 0) => o.localToWorld(new THREE.Vector3(x, y, z));
    out.length = 0;
    out.push({ type: 's', c: wp(B.head, 0, 0.11, 0), r: 0.14, zone: 'head' });
    out.push({ type: 'c', a: wp(B.hips, 0, 0.0, 0), b: wp(B.chest, 0, 0.48, 0), r: 0.23, zone: 'torso' });
    out.push({ type: 'c', a: wp(B.thighL), b: wp(B.shinL, 0, -0.42, 0), r: 0.09, zone: 'limb' });
    out.push({ type: 'c', a: wp(B.thighR), b: wp(B.shinR, 0, -0.42, 0), r: 0.09, zone: 'limb' });
    out.push({ type: 'c', a: wp(B.uArmL), b: wp(B.fArmL, 0, -0.3, 0), r: 0.07, zone: 'limb' });
    out.push({ type: 'c', a: wp(B.uArmR), b: wp(B.fArmR, 0, -0.3, 0), r: 0.07, zone: 'limb' });
    void v;
    return out;
  }
}
