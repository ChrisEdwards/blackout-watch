// Procedural enemy soldier: one skinned mesh per soldier (continuous uniform that deforms at every joint,
// bone-rigid kit, AK-74) drawn in a single call from a texture array. Animation is fully procedural:
// foot-planting gait with two-bone leg IK and terrain adaptation, a kneeling crouch, rifle poses
// (shouldered / low ready / high port) with both hands IK'd onto the weapon, recoil, breathing, a sprung
// radio antenna, hit flinches and a collapse death that drops the rifle. Hitboxes follow the bones.
import * as THREE from 'three';
import { patchMaterial } from '../render/shared.js';
import { damp } from '../core/noise.js';
import { SKEL, BIND, BONE_INDEX, HIP_Y, LIMB } from './skeleton.js';
import { Locomotion, locomotionReady, ANKLE_Y } from './locomotion.js';
import { Ragdoll } from './ragdoll.js';
import { LAYERS, LAYER_TILE, RIFLE, HAND_HOLE, pickLoadout, allLoadouts, buildSoldierGeometry } from './soldierKit.js';

let ARR = null;

// Build every pooled loadout (both LODs) and the texture array up front, so spawning never hitches.
// Returns a full-detail soldier the caller can add to the scene for one shader compile, then remove.
export const SOLDIER_TEXTURES = [LAYERS, 512];
/** every loadout's body, a generator for the loading screen; ends with one soldier to draw */
export function* prewarmSoldiers(tex) {
  if (!ARR) ARR = tex.getArray(...SOLDIER_TEXTURES);
  for (const lo of allLoadouts()) for (const D of [0, 1]) { yield lo.head; buildSoldierGeometry(lo, D); }
  return new SoldierModel(tex, { loadout: allLoadouts()[0], detail: 0 });
}

// ---------------------------------------------------------------- material
// Enemy-readability shading, appended after fog: a cool rim light that strengthens with distance, plus a warm
// self-lit pulse (uFire) for a moment after the soldier shoots.
const RIM_HOOK = fs => fs
  .replace('uniform float uWetness;', 'uniform float uFire; uniform vec3 uRim; uniform float uWetness;')
  .replace('gl_FragColor.rgb = applyFog(gl_FragColor.rgb, vFogWorld);', `gl_FragColor.rgb = applyFog(gl_FragColor.rgb, vFogWorld);
    {
      float sd = length(vFogWorld - cameraPosition);
      float rim = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 2.5);
      float k = 0.10 + 0.22 * smoothstep(12.0, 70.0, sd) + uFire * 0.9;
      gl_FragColor.rgb += uRim * rim * k;
      gl_FragColor.rgb += diffuseColor.rgb * vec3(1.0, 0.78, 0.5) * uFire * 0.7;
    }`);

// texture-array PBR: aMat = (layer, roughness multiplier, tint group, emissive)
const VERT_HOOK = vs => vs
  .replace('#include <common>', '#include <common>\nattribute vec4 aMat; varying vec2 vSUv; flat varying float vSLayer; varying vec3 vSMat;')
  .replace('#include <uv_vertex>', '#include <uv_vertex>\n  vSUv = uv; vSLayer = aMat.x; vSMat = aMat.yzw;');
const FRAG_HOOK = fs => RIM_HOOK(fs
  .replace('#include <common>', `#include <common>
uniform sampler2DArray uSAlb; uniform sampler2DArray uSNor; uniform sampler2DArray uSOrm;
uniform float uSTile[${LAYERS.length}];
uniform vec3 uClothTint; uniform vec3 uGearTint; uniform vec3 uBootTint; uniform float uClothLayer;
varying vec2 vSUv; flat varying float vSLayer; varying vec3 vSMat;`)
  .replace('#include <map_fragment>', `
  int sLi = int(vSLayer + 0.5);
  if (sLi == 0) sLi = int(uClothLayer + 0.5); // aircrew: plain flight-suit cloth in place of the camo
  vec2 sUv = vSUv / uSTile[sLi];
  vec3 sTc = vec3(sUv, float(sLi));
  vec3 sTint = vSMat.y > 2.5 ? uBootTint : (vSMat.y > 1.5 ? uGearTint : (vSMat.y > 0.5 ? uClothTint : vec3(1.0)));
  diffuseColor.rgb *= texture(uSAlb, sTc).rgb * sTint;`)
  .replace('#include <roughnessmap_fragment>', `vec4 sOrm = texture(uSOrm, sTc);
  float roughnessFactor = clamp(sOrm.g * vSMat.x, 0.04, 1.0);`)
  .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = sOrm.b;')
  .replace('#include <normal_fragment_maps>', `{
    vec3 mapN = texture(uSNor, sTc).xyz * 2.0 - 1.0;
    vec3 q0 = dFdx(-vViewPosition), q1 = dFdy(-vViewPosition);
    vec2 st0 = dFdx(sUv), st1 = dFdy(sUv);
    vec3 q1p = cross(q1, normal), q0p = cross(normal, q0);
    vec3 T = q1p * st0.x + q0p * st1.x, B = q1p * st0.y + q0p * st1.y;
    float det = max(dot(T, T), dot(B, B));
    float sc = det == 0.0 ? 0.0 : inversesqrt(det);
    normal = normalize(mat3(T * sc, B * sc, normal) * mapN);
  }`)
  .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * vSMat.z * 8.0;')
  .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= sOrm.r; reflectedLight.indirectSpecular *= sOrm.r;'));

function makeMaterial(u) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1 });
  return patchMaterial(m, { key: 'soldier2', wet: 1, vertHook: VERT_HOOK, fragHook: FRAG_HOOK, uniforms: u });
}

// per-soldier colour variety (linear multipliers on the neutral texture-array albedo)
const GEAR = [[1.24, 0.81, 0.43], [0.51, 0.57, 0.3], [0.2, 0.2, 0.19], [1.5, 1.2, 0.7], [0.7, 0.7, 0.66], [1.0, 0.76, 0.43]];
const BOOTS = [[1.3, 0.8, 0.4], [1.5, 1.05, 0.6], [0.2, 0.19, 0.18]];

// ---------------------------------------------------------------- math helpers
const _p = new THREE.Vector3(), _d = new THREE.Vector3(), _j = new THREE.Vector3(), _t = new THREE.Vector3(), _s = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _qw = new THREE.Quaternion(), _qp = new THREE.Quaternion();
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _a1 = new THREE.Vector3(), _b1 = new THREE.Vector3(), _c1 = new THREE.Vector3(), _a2 = new THREE.Vector3(), _b2 = new THREE.Vector3(), _c2 = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const qe = (x, y, z, out = new THREE.Quaternion()) => out.setFromEuler(_e.set(x, y, z, 'YXZ'));

function parentWorldQuat(bone, out) { _m2.extractRotation(bone.parent.matrixWorld); return out.setFromRotationMatrix(_m2); }
// set a bone's world rotation
function setWorldQuat(bone, qWorld) { parentWorldQuat(bone, _qp).invert(); bone.quaternion.copy(_qp.multiply(qWorld)); }
// rotate a bone so localA points along worldA and localB leans toward worldB
function aimBone(bone, localA, worldA, localB, worldB) {
  _a1.copy(localA).normalize(); _b1.copy(localB).addScaledVector(_a1, -_a1.dot(localB)).normalize(); _c1.crossVectors(_a1, _b1);
  _a2.copy(worldA).normalize(); _b2.copy(worldB).addScaledVector(_a2, -_a2.dot(worldB)).normalize(); _c2.crossVectors(_a2, _b2);
  _m.makeBasis(_a2, _b2, _c2).multiply(_m2.makeBasis(_a1, _b1, _c1).transpose());
  _qw.setFromRotationMatrix(_m);
  setWorldQuat(bone, _qw);
}
// analytic two-bone IK: upper/lower bones, world target for the end joint, world pole for the middle joint
function ik2(upper, lower, target, pole, lenA, lenB, axA, axB, bendAx) {
  const a = _p.setFromMatrixPosition(upper.matrixWorld);
  _d.subVectors(target, a);
  const dist = Math.min(lenA + lenB - 1e-3, Math.max(Math.abs(lenA - lenB) + 1e-3, _d.length()));
  _d.normalize();
  const cosA = (lenA * lenA + dist * dist - lenB * lenB) / (2 * lenA * dist), sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  _t.copy(pole).addScaledVector(_d, -pole.dot(_d)).normalize();
  _j.copy(a).addScaledVector(_d, lenA * cosA).addScaledVector(_t, lenA * sinA);
  aimBone(upper, axA, _s.subVectors(_j, a), bendAx, _t);
  upper.updateMatrixWorld(true);
  const end = _s.copy(a).addScaledVector(_d, dist);
  aimBone(lower, axB, end.sub(_j), bendAx, _t);
  lower.updateMatrixWorld(true);
}

// local bone axes from the bind skeleton
const AX = {
  uArmR: BIND.fArmR.clone().sub(BIND.uArmR).normalize(), fArmR: BIND.handR.clone().sub(BIND.fArmR).normalize(),
  uArmL: BIND.fArmL.clone().sub(BIND.uArmL).normalize(), fArmL: BIND.handL.clone().sub(BIND.fArmL).normalize(),
  thigh: new THREE.Vector3(0, -1, 0), shin: BIND.footR.clone().sub(BIND.shinR).normalize(),
};
const ELBOW = new THREE.Vector3(0, 0, 1), KNEE = new THREE.Vector3(0, 0, -1);

// sling carry, root space: the muzzle points down, left and a little forward across the body (about 45 degrees), the
// rifle's top faces out and up to the left. Built from directions, since Euler angles pinch near muzzle-down.
const SLING_Q = (() => {
  const back = new THREE.Vector3(0.55, 0.72, 0.42).normalize();                 // rifle +z (toward the butt)
  const up = new THREE.Vector3(-0.45, 0.35, -0.82); up.addScaledVector(back, -up.dot(back)).normalize();
  const x = new THREE.Vector3().crossVectors(up, back);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, up, back));
})();

// hand frames on the rifle (rifle space): fist hole on the pistol grip / handguard
const HAND = (() => {
  const gUp = RIFLE.gripUp, fwd = new THREE.Vector3(0, 0, -1);
  fwd.addScaledVector(gUp, -gUp.dot(fwd)).normalize();
  const Zr = gUp.clone().negate(), Yr = fwd.clone().negate(), Xr = new THREE.Vector3().crossVectors(Yr, Zr);
  const qR = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(Xr, Yr, Zr));
  const Xl = new THREE.Vector3(0.4, 0.92, 0).normalize(), Zl = new THREE.Vector3(0, 0, 1), Yl = new THREE.Vector3().crossVectors(Zl, Xl);
  const qL = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(Xl, Yl, Zl));
  const holeL = HAND_HOLE.clone(); holeL.x *= -1;
  return {
    qR, posR: RIFLE.grip.clone().sub(HAND_HOLE.clone().applyQuaternion(qR)),
    qL, posL: RIFLE.hold.clone().sub(holeL.applyQuaternion(qL)),
  };
})();

// what counts as head under each kind of headgear: ellipsoids [centre, radii] in head-bone space, a few mm outside the mesh
const HEAD_HIT = (() => {
  const v = (...a) => new THREE.Vector3(...a);
  const face = [v(0, 0.045, -0.014), v(0.084, 0.1, 0.106)], ears = [v(0, 0.08, 0.004), v(0.122, 0.052, 0.055)];
  // the shell is cut high over the ears, so its ellipsoid sits high too; the nape and the lamp mount and battery pouch have their own
  const helmet = [[v(0, 0.14, -0.012), v(0.135, 0.098, 0.152)], [v(0, 0.1, 0.05), v(0.112, 0.062, 0.095)], [v(0, 0.122, -0.004), v(0.056, 0.056, 0.186)], face, ears];
  return {
    helmet, helmetCover: helmet,
    heavy: [[v(0, 0.112, -0.012), v(0.146, 0.13, 0.162)], [v(0, 0.122, -0.004), v(0.056, 0.056, 0.196)], [v(0, 0.045, -0.022), v(0.13, 0.12, 0.146)]],
    beanie: [[v(0, 0.125, 0), v(0.1, 0.12, 0.118)], face, ears],
    boonie: [[v(0, 0.155, -0.006), v(0.118, 0.096, 0.122)], face, ears, [v(0, 0.11, -0.006), v(0.182, 0.034, 0.192)]],
  };
})();

// packs are two upright capsules side by side in chest space; limbs bend, so each has a capsule per bone
const PACK_HIT = { pack: { x: 0.08, y0: -0.1, y1: 0.245, z: 0.2, r: 0.1 }, ruck: { x: 0.08, y0: -0.16, y1: 0.245, z: 0.25, r: 0.11 }, radio: { x: 0.05, y0: -0.1, y1: 0.12, z: 0.22, r: 0.1 } };
const LIMB_HIT = [['thigh', 'shin', 0.10], ['shin', 'foot', 0.08], ['uArm', 'fArm', 0.078], ['fArm', 'hand', 0.06]];

// ---------------------------------------------------------------- model
let SEED = 1;
const rand = () => { SEED = (SEED * 16807) % 2147483647; return SEED / 2147483647; };

export class SoldierModel {
  constructor(tex, opts = {}) {
    if (!ARR) ARR = tex.getArray(LAYERS, 512);
    this.old = opts.motion === 'old'; // the previous procedural motion, kept for side-by-side review in the soldier lab
    const lo = this.loadout = opts.loadout || pickLoadout(opts.role, !!opts.heavy, rand);
    this.fireU = {
      uFire: { value: 0 },
      uClothTint: { value: new THREE.Color(0.9 + rand() * 0.08, 0.88 + rand() * 0.06, 0.82) },
      uGearTint: { value: new THREE.Color(...GEAR[Math.floor(rand() * GEAR.length)]) },
      uBootTint: { value: new THREE.Color(...BOOTS[Math.floor(rand() * BOOTS.length)]) },
      uSAlb: { value: ARR.albedo }, uSNor: { value: ARR.normal }, uSOrm: { value: ARR.orm },
      uSTile: { value: LAYER_TILE },
      uClothLayer: { value: 0 },
    };
    if (opts.crew) { // friendly aircrew: a sage Nomex flight suit, ranger-green gear, tan boots
      this.fireU.uClothLayer.value = 1;
      this.fireU.uClothTint.value.setRGB(0.27, 0.31, 0.2).multiplyScalar(0.9 + rand() * 0.15);
      this.fireU.uGearTint.value.setRGB(0.51, 0.57, 0.3); // ranger green
      this.fireU.uBootTint.value.setRGB(1.4, 1.0, 0.6);
    }
    if (lo.heavy) this.fireU.uGearTint.value.setRGB(0.42, 0.46, 0.32);
    this.fire = 0; this.actionTime = Infinity;
    this.mat = makeMaterial(this.fireU);
    const root = this.root = new THREE.Group();
    // skeleton
    const bones = this.bones = SKEL.map(([n]) => { const b = new THREE.Bone(); b.name = n; return b; });
    SKEL.forEach(([, p, x, y, z], i) => { bones[i].position.set(x, y, z); if (p) bones[BONE_INDEX[p]].add(bones[i]); });
    root.add(bones[0]);
    const inv = SKEL.map(([n]) => new THREE.Matrix4().makeTranslation(-BIND[n].x, -BIND[n].y, -BIND[n].z));
    this.skeleton = new THREE.Skeleton(bones, inv);
    const B = this.b = Object.fromEntries(SKEL.map(([n], i) => [n, bones[i]]));
    B.muzzle = new THREE.Object3D(); B.muzzle.position.copy(RIFLE.muzzle); B.rifle.add(B.muzzle);
    this.rest = bones.map(b => b.position.clone());
    // LOD meshes share the skeleton; LOD0 geometry is built on first use
    this.lod = [null, this._mesh(1)];
    this.detail = -1; this.setDetail(opts.detail ?? 1);
    this.root.updateMatrixWorld(true);

    this.phase = rand(); this.t = rand() * 100;
    this.crouch = 0; this.aim = 0; this.flinch = 0; this.flinchSide = 1; this.speed = 0; this.aimPitch = 0;
    this.moveAmt = 0; this.run = 0; this.kneel = 0; this.recoil = 0;
    this.vl = new THREE.Vector2(); this.prevYaw = null; this.yawRate = 0;
    this.feet = [{ side: 'R', off: 0, pos: new THREE.Vector3(), pitch: 0, toe: 0, gy: 0 }, { side: 'L', off: 0.5, pos: new THREE.Vector3(), pitch: 0, toe: 0, gy: 0 }];
    this.loco = !this.old && locomotionReady() ? new Locomotion() : null; // captured motion; without it the procedural gait
    this.leg = { R: { knee: new THREE.Vector3(), ankle: new THREE.Vector3(), q: new THREE.Quaternion(), target: new THREE.Vector3() }, L: { knee: new THREE.Vector3(), ankle: new THREE.Vector3(), q: new THREE.Quaternion(), target: new THREE.Vector3() } };
    this.hipDrop = 0;
    this.jolt = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }; // sprung torso reaction to hits (pitch, twist, roll)
    this.ant = { x: 0, z: 0, vx: 0, vz: 0, prev: null, vel: new THREE.Vector3() };
    this.dead = false; this.fall = 0; this.fallVel = 0; this.fallDir = 1; this.deathT = 0;
    this.groundAt = null;           // optional (x, z, yHint) => world ground height, for foot IK on slopes
    this.lookYaw = 0; this.lookPitch = 0;
    this.relax = 0; this.freeL = 0; this.oneHand = rand() < 0.6 ? 1 : 0; // most carry one-handed on patrol
  }

  _mesh(D) {
    const m = new THREE.SkinnedMesh(buildSoldierGeometry(this.loadout, D), this.mat);
    m.bind(this.skeleton, new THREE.Matrix4());
    m.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.75);
    m.castShadow = true; m.receiveShadow = true;
    this.root.add(m);
    return m;
  }

  // 0 = full detail (near), 1 = reduced
  setDetail(d) {
    if (d === this.detail) return;
    if (d === 0 && !this.lod[0]) { this.lod[0] = this._mesh(0); this.lod[0].castShadow = this.lod[1].castShadow; }
    this.detail = d;
    this.lod.forEach((m, i) => { if (m) m.visible = i === d; });
  }

  // speed m/s, crouch 0..1, aimPitch radians; vx/vz world velocity and yaw improve the gait.
  // Weapon stance, as soldiers really carry a rifle (and as Ghost Recon / ArmA / The Last of Us stage their NPCs):
  //   relax 1: sling carry on patrol, muzzle well down across the body, support hand off the gun and swinging
  //   aim 0, relax 0: low ready (alert), butt in the shoulder pocket, muzzle 35 degrees down
  //   running (from speed): high port, rifle diagonal across the chest
  //   aim 1: shouldered, only while actually engaging
  animate(dt, { speed = 0, crouch = 0, aim = 0, relax = 0, aimPitch = 0, firing = false, vx, vz, yaw, wantX, wantZ } = {}) {
    dt = Math.min(dt, 0.05);
    const B = this.b;
    // The AI resets the flash to one on every shot, even mid-burst.
    if (this.fire === 1) { this.recoil = 1; this.actionTime = 0; }
    this.actionTime += dt;
    this.fire = Math.max(0, this.fire - dt * 2.2); this.fireU.uFire.value = this.dead ? 0 : this.fire;
    this.t += dt;
    if (this.dead) { this._animateDeath(dt); return; }

    // ---- inputs
    if (yaw === undefined) yaw = this.root.rotation.y;
    if (this.prevYaw === null) this.prevYaw = yaw;
    let dyaw = yaw - this.prevYaw; while (dyaw > Math.PI) dyaw -= 2 * Math.PI; while (dyaw < -Math.PI) dyaw += 2 * Math.PI;
    this.prevYaw = yaw;
    this.yawRate = damp(this.yawRate, dyaw / Math.max(dt, 1e-4), 10, dt);
    let wx, wz; // wanted velocity (root space), so starts and stops are seen coming
    if (wantX !== undefined) { const c = Math.cos(yaw), s = Math.sin(yaw); wx = c * wantX - s * wantZ; wz = s * wantX + c * wantZ; }
    if (vx === undefined) { vx = 0; vz = -speed; } else { const c = Math.cos(yaw), s = Math.sin(yaw); const lx = c * vx - s * vz, lz = s * vx + c * vz; vx = lx; vz = lz; }
    wx ??= vx; wz ??= vz;
    this.vl.x = damp(this.vl.x, vx, 10, dt); this.vl.y = damp(this.vl.y, vz, 10, dt);
    this.speed = damp(this.speed, speed, 8, dt);
    this.crouch = damp(this.crouch, crouch, 6, dt);
    this.aim = damp(this.aim, aim, 8, dt);
    this.relax = damp(this.relax, relax, 3, dt);
    this.aimPitch = damp(this.aimPitch, aimPitch, 10, dt);
    this.flinch = damp(this.flinch, 0, 6, dt);
    this.recoil = damp(this.recoil, 0, 14, dt);
    const J = this.jolt;
    for (let k = 0, n = Math.ceil(dt * 120); k < n; k++) for (const a of ['x', 'y', 'z']) { J['v' + a] += (-170 * J[a] - 17 * J['v' + a]) * dt / n; J[a] += J['v' + a] * dt / n; }
    const sp = Math.hypot(this.vl.x, this.vl.y), w = this.yawRate;
    this.moveAmt = damp(this.moveAmt, smoothstep(0.12, 0.7, sp + Math.abs(w) * 0.35), 8, dt);
    this.run = damp(this.run, (this.loco ? smoothstep(2.3, 3.0, sp) : smoothstep(2.6, 4.0, sp)), 5, dt);
    const mv = this.moveAmt, run = this.run, a = this.aim, c = this.crouch;
    this.kneel = damp(this.kneel, smoothstep(0.55, 0.95, c) * (1 - smoothstep(0.05, 0.4, mv)), 5, dt);
    const kn = this.kneel, low = c * (1 - kn);

    // ---- gait phase
    const beta = lerp(0.62, 0.36, run);
    const freq = Math.max(0.95 + 0.12 * sp, (sp * beta) / 0.78, 1.2 * smoothstep(0.1, 0.6, Math.abs(w)));
    this.phase = (this.phase + dt * freq) % 1;
    const Tst = beta / freq;

    // ---- reset skeleton to bind
    for (let i = 0; i < this.bones.length; i++) { this.bones[i].position.copy(this.rest[i]); this.bones[i].quaternion.identity(); }

    const breathe = Math.sin(this.t * 1.7), ap = this.aimPitch * (0.35 + 0.65 * a);
    if (this.loco) this._locoBody(dt, vx, vz, wx, wz, w, low, kn, ap, breathe);
    else {
    // ---- pelvis
    const ph2 = this.phase * Math.PI * 4;
    const bob = mv * (lerp(0.018, 0.045, run) * (run > 0.5 ? -Math.cos(ph2) : Math.cos(ph2)) * 0.5 - lerp(0.01, 0.05, run));
    B.hips.position.y = HIP_Y + bob - low * 0.24 - kn * 0.458 + this.hipDrop;
    B.hips.position.x = mv * Math.sin(this.phase * Math.PI * 2) * 0.022 * (1 - run * 0.5) + (1 - mv) * Math.sin(this.t * 0.35) * 0.012;
    B.hips.position.z = kn * 0.06 + low * 0.05;
    B.hips.quaternion.copy(qe(-(kn * 0.1 + low * 0.2 + run * 0.14), Math.sin(this.phase * Math.PI * 2) * 0.12 * mv - a * 0.12 * (1 - kn), -B.hips.position.x * 2.5));

    // ---- spine / chest: running lean, bladed aim stance, aim pitch, breathing, flinch, recoil
    const lean = run * 0.26 * (1 - a * 0.5) + low * 0.12 + kn * 0.02;
    B.spine.quaternion.copy(qe(-lean * 0.45 + ap * 0.25 + this.flinch * 0.15, -a * 0.12 - Math.sin(this.phase * Math.PI * 2) * 0.07 * mv * (1 - a), 0));
    B.chest.quaternion.copy(qe(-lean * 0.55 + ap * 0.35 + this.flinch * 0.3 + this.recoil * 0.05 + breathe * 0.012, -a * 0.18 - Math.sin(this.phase * Math.PI * 2) * 0.05 * mv * (1 - a), this.flinch * 0.22 * this.flinchSide));
    }
    if (!this.old) {
      for (const [bone, w] of [[B.hips, 0.25], [B.spine, 0.35], [B.chest, 0.55]]) bone.quaternion.premultiply(qe(J.x * w, J.y * w, J.z * w, _q));
      B.hips.position.x -= J.z * 0.12; B.hips.position.z += J.x * 0.12;
    }
    // clavicles: protract the support shoulder, lift the firing shoulder when shouldering the rifle
    B.clavL.quaternion.copy(qe(0, -0.28 * a - 0.12, -0.05 * a + breathe * 0.01));
    B.clavR.quaternion.copy(qe(0, 0.1 * a + 0.05, 0.06 * a + breathe * 0.01));
    this.root.updateMatrixWorld(true);

    // ---- rifle pose (root space)
    const chestM = B.chest.matrixWorld, rootInv = _m.copy(this.root.matrixWorld).invert();
    const anchor = _p.set(0.112, 0.17, -0.16).applyMatrix4(chestM).applyMatrix4(rootInv);
    const swayX = Math.sin(this.t * 0.9) * 0.012 + Math.sin(this.phase * Math.PI * 4) * 0.02 * mv;
    const swayY = Math.sin(this.t * 1.3 + 1) * 0.01 + breathe * 0.006;
    const qAim = qe(this.aimPitch + swayY * (1 - a * 0.7) + this.recoil * 0.1, swayX * (1 - a * 0.7) + 0.02, 0, new THREE.Quaternion());
    const qLow = qe(-0.62 + this.aimPitch * 0.25 + swayY, 0.42 + swayX, 0.18, new THREE.Quaternion());
    const qRun = qe(0.55 + swayY, 0.95, -0.45 + swayX, new THREE.Quaternion());
    // sling carry: the rifle hangs muzzle-down across the belly, butt off the shoulder by the ribs, and swings a little
    const rl = this.relax * (1 - a) * (1 - kn);
    const qRelax = SLING_Q.clone().premultiply(qe(swayY * 1.2, swayX * 0.6, swayX * 0.5, _q));
    const qR = qLow.clone().slerp(qRelax, rl).slerp(qRun, run * (1 - a)).slerp(qAim, a);
    const anchorLow = _s.copy(anchor).add(_t.set(0.0, -0.06, 0.02));
    const anchorRelax = anchorLow.clone().add(_t.set(0.01, -0.1, -0.08));
    const anchorRun = _j.set(0.12, B.hips.position.y + 0.1, B.hips.position.z - 0.2);
    const butt = anchorLow.clone().lerp(anchorRelax, rl).lerp(anchorRun, run * (1 - a)).lerp(anchor, a);
    const rPos = butt.sub(RIFLE.butt.clone().applyQuaternion(qR)).addScaledVector(new THREE.Vector3(0, 0, 1).applyQuaternion(qR), this.recoil * 0.04);
    const stroke = Math.min(1, this.actionTime / 0.034, Math.max(0, (0.09 - this.actionTime) / 0.056));
    B.carrier.position.z = 0.079 * stroke * (2 - stroke);
    B.rifle.position.copy(rPos); B.rifle.quaternion.copy(qR);
    B.rifle.updateMatrixWorld(true);

    // ---- head & neck: look along the aim, cheek onto the stock when shouldered
    const rootQ = _q2.setFromRotationMatrix(_m2.extractRotation(this.root.matrixWorld));
    this.lookYaw = damp(this.lookYaw, (1 - a) * Math.sin(this.t * 0.23) * 0.35 * (1 - mv), 2, dt);
    const look = new THREE.Vector3(0, 0, -1).applyQuaternion(qe(this.aimPitch * (0.4 + 0.5 * a) - 0.1 * a - run * 0.05, this.lookYaw, 0, _q)).applyQuaternion(rootQ);
    const lookUp = new THREE.Vector3(0.22 * a, 1, 0).normalize().applyQuaternion(rootQ);
    aimBone(B.head, _a1.set(0, 0, -1), look, UP, lookUp);
    const qHead = B.head.quaternion.clone();
    B.neck.quaternion.identity().slerp(qHead, 0.45); B.neck.position.z = this.rest[BONE_INDEX.neck].z - 0.025 * a;
    B.neck.updateMatrixWorld(true);
    aimBone(B.head, _a1.set(0, 0, -1), look, UP, lookUp);
    B.head.updateMatrixWorld(true);

    // ---- arms: two-bone IK onto the grip and handguard
    if (!this.old) this._reachRifle();
    const rifleQ = _qw.setFromRotationMatrix(_m2.extractRotation(B.rifle.matrixWorld)).clone();
    for (const s of ['R', 'L']) {
      const hp = (s === 'R' ? HAND.posR : HAND.posL).clone().applyMatrix4(B.rifle.matrixWorld);
      const pole = (s === 'R' ? _t.set(0.8, -0.55, 0.35) : _t.set(-0.55, -0.8, 0.05)).normalize().applyQuaternion(rootQ).clone();
      ik2(B['uArm' + s], B['fArm' + s], hp, pole, LIMB.upper, LIMB.fore, AX['uArm' + s], AX['fArm' + s], ELBOW);
      setWorldQuat(B['hand' + s], rifleQ.clone().multiply(s === 'R' ? HAND.qR : HAND.qL));
    }

    if (this.loco) this._locoLegs(dt, kn, rootQ, yaw); else {
    // ---- legs: foot placement, terrain, kneel
    let minDy = 0;
    const cyaw = Math.cos(yaw), syaw = Math.sin(yaw);
    for (const f of this.feet) {
      const sx = f.side === 'R' ? 1 : -1;
      const home = _s.set(sx * 0.11, 0, (f.side === 'L' ? -0.07 : 0.05) * a + 0.01);
      // velocity of the ground under this foot, in root space (linear + turning)
      const fvx = this.vl.x + w * home.z, fvz = this.vl.y - w * home.x;
      const p = (this.phase + f.off) % 1;
      let ox, oz, lift = 0, pitch = 0;
      if (p < beta) {
        const s = p / beta;
        ox = fvx * Tst * (0.5 - s); oz = fvz * Tst * (0.5 - s);
        pitch = (s < 0.2 ? lerp(0.2, 0, s / 0.2) : s > 0.7 ? -0.45 * smoothstep(0.7, 1, s) : 0) * (0.6 + 0.4 * run);
      } else {
        const s = (p - beta) / (1 - beta), e = 0.5 - 0.5 * Math.cos(Math.PI * s);
        ox = fvx * Tst * (-0.5 + e); oz = fvz * Tst * (-0.5 + e);
        lift = Math.sin(Math.PI * s) * lerp(0.09, 0.2, run) * (1 - low * 0.4);
        pitch = lerp(-0.5, 0.25, s) * (0.6 + 0.4 * run);
      }
      lift *= mv; pitch *= mv;
      // kneeling: right knee down, left foot planted forward
      const kx = f.side === 'R' ? 0.13 : -0.13, kz = f.side === 'R' ? 0.395 : -0.3;
      let tx = lerp(home.x + ox, kx, kn), tz = lerp(home.z + oz, kz, kn);
      // terrain under the foot
      let gy = 0;
      if (this.groundAt) {
        const wx = this.root.position.x + tx * cyaw + tz * syaw, wz = this.root.position.z - tx * syaw + tz * cyaw;
        gy = Math.max(-0.35, Math.min(0.35, this.groundAt(wx, wz, this.root.position.y) - this.root.position.y));
        const fx = -syaw * 0.12, fz = -cyaw * 0.12;
        const slope = Math.atan2(this.groundAt(wx + fx, wz + fz, this.root.position.y + gy) - this.groundAt(wx - fx, wz - fz, this.root.position.y + gy), 0.24);
        f.slope = damp(f.slope || 0, Math.max(-0.5, Math.min(0.5, slope)), 10, dt);
      } else f.slope = 0;
      f.gy = damp(f.gy, gy, 14, dt);
      minDy = Math.min(minDy, f.gy);
      pitch = lerp(pitch + f.slope * (1 - lift * 5), f.side === 'R' ? -1.25 : 0, kn);
      const kneelLift = f.side === 'R' ? 0.04 * kn : 0;
      f.pos.set(tx, f.gy + lift + kneelLift, tz);
      f.pitch = pitch;
      f.toe = pitch < 0 ? Math.min(1.1, -pitch * 0.95) : 0;
    }
    this.hipDrop = damp(this.hipDrop, minDy, 10, dt);
    for (const f of this.feet) {
      const s = f.side;
      // ankle from a flat-foot contact point, rolling over the ball (heel up) or the heel (toes up)
      const ankle = _j.copy(f.pos).add(_t.set(0, 0.08, 0.015));
      if (f.pitch < 0) { const ball = _s.copy(ankle).add(_t.set(0, -0.055, -0.13)); ankle.copy(ball).add(_t.set(0, 0.055, 0.13).applyAxisAngle(_d.set(1, 0, 0), f.pitch)); }
      else if (f.pitch > 0) { const heel = _s.copy(ankle).add(_t.set(0, -0.07, 0.06)); ankle.copy(heel).add(_t.set(0, 0.07, -0.06).applyAxisAngle(_d.set(1, 0, 0), f.pitch)); }
      const target = ankle.applyMatrix4(this.root.matrixWorld).clone();
      const kneePole = (s === 'R' ? _t.set(0.08, -0.6 * kn, -1) : _t.set(-0.08, 0.25 * kn, -1)).normalize().applyQuaternion(rootQ).clone();
      ik2(B['thigh' + s], B['shin' + s], target, kneePole, LIMB.thigh, LIMB.shin, AX.thigh, AX.shin, KNEE);
      setWorldQuat(B['foot' + s], _q.copy(rootQ).multiply(qe(f.pitch, s === 'R' ? 0.06 : -0.06, 0, _qp)));
      B['toe' + s].quaternion.copy(qe(f.toe, 0, 0, _qp));
    }

    }

    // ---- the support hand lets go in a sling carry and swings with the stride (opposite the left leg)
    if (!this.old) this._freeArm(rl * this.oneHand, rootQ, mv, dt);

    // ---- sprung radio antenna
    this._antenna(dt);
  }

  // captured hips, spine and legs, with the crouch, kneel, aim and breathing layered on top
  _locoBody(dt, vx, vz, wx, wz, w, low, kn, ap, breathe) {
    const B = this.b, L = this.loco;
    L.update(dt, vx, vz, wx, wz, w, this.detail === 1);
    L.pose(dt, this.bones);
    // where the capture puts knees and ankles (root space), before the hips are lowered
    for (const s of ['R', 'L']) {
      const g = this.leg[s], p = _p.copy(B.hips.position), q = _q.copy(B.hips.quaternion);
      p.add(_d.copy(this.rest[BONE_INDEX['thigh' + s]]).applyQuaternion(q)); q.multiply(B['thigh' + s].quaternion);
      p.add(_d.copy(this.rest[BONE_INDEX['shin' + s]]).applyQuaternion(q)); g.knee.copy(p); q.multiply(B['shin' + s].quaternion);
      p.add(_d.copy(this.rest[BONE_INDEX['foot' + s]]).applyQuaternion(q)); g.ankle.copy(p); g.ankle.y = ANKLE_Y + (p.y - L.drop - ANKLE_Y) * L.lift; g.ankle.x = lerp(B.hips.position.x, p.x, L.stride); g.ankle.z = lerp(B.hips.position.z, p.z, L.stride); g.q.copy(q).multiply(B['foot' + s].quaternion);
      if (L.lift < 0.999) g.q.slerp(qe(0, 0, 0, _q2), (1 - L.lift) * 0.6); // a lower kick also points the toe down less
    }
    const h = B.hips.position;
    h.y = lerp(h.y - low * 0.2, HIP_Y - 0.458, kn) + this.hipDrop;
    h.x *= 1 - kn; h.z = lerp(h.z + low * 0.04, 0.06, kn);
    B.hips.quaternion.slerp(qe(-0.1, -this.aim * 0.1, 0, _q2), kn).premultiply(qe(-low * 0.14, 0, 0, _q2));
    B.spine.quaternion.slerp(_q2.identity(), kn * 0.7).premultiply(qe(ap * 0.25 - low * 0.05, 0, 0, _q2));
    B.spine2.quaternion.slerp(_q2.identity(), kn * 0.7);
    B.chest.quaternion.slerp(_q2.identity(), kn * 0.7).premultiply(qe(ap * 0.35 + this.recoil * 0.05 + breathe * 0.012, 0, 0, _q2));
  }

  _locoLegs(dt, kn, rootQ, yaw) {
    const R = this.root.position, cy = Math.cos(yaw), sy = Math.sin(yaw);
    // a teleport carries the footprints along
    const P = this.prevRoot ||= R.clone(), jx = R.x - P.x, jz = R.z - P.z; P.copy(R);
    if (Math.hypot(jx, jz) > 0.8) for (const s of ['R', 'L']) { this.loco.lock[s].p.x += jx; this.loco.lock[s].p.z += jz; }
    let minDy = 0;
    for (const f of this.feet) {
      const s = f.side, g = this.leg[s], sx = s === 'R' ? 1 : -1, T = g.target;
      // kneeling: right knee down, left foot planted forward
      const kp = s === 'R' ? -1.25 : 0, ball = _d.set(sx * 0.13, (s === 'R' ? 0.04 : 0) + 0.025, (s === 'R' ? 0.395 : -0.3) - 0.115);
      const kneel = ball.add(_t.set(0, 0.055, 0.13).applyAxisAngle(_s.set(1, 0, 0), kp));
      T.copy(g.ankle).lerp(kneel, kn);
      // world xz, with planted feet held still
      const wx = R.x + T.x * cy + T.z * sy, wz = R.z - T.x * sy + T.z * cy;
      T.set(wx, T.y, wz);
      // the ball of the foot is what stays put: the heel may roll up around it
      const b = _d.copy(this.rest[BONE_INDEX['toe' + s]]).applyQuaternion(_q.copy(g.q).premultiply(rootQ)), bx = b.x, bz = b.z;
      T.y = Math.max(T.y, 0.022 - b.y); // toes never dip into the ground
      T.x += bx; T.z += bz;
      this.loco.lockFoot(dt, s, T, kn > 0.2 ? 0 : 0.2 + Math.hypot(this.vl.x, this.vl.y) * 0.04);
      T.x -= bx; T.z -= bz;
      let gy = 0, slope = 0;
      if (this.groundAt) {
        gy = Math.max(-0.35, Math.min(0.35, this.groundAt(T.x, T.z, R.y) - R.y));
        const fx = -sy * 0.12, fz = -cy * 0.12;
        slope = Math.atan2(this.groundAt(T.x + fx, T.z + fz, R.y + gy) - this.groundAt(T.x - fx, T.z - fz, R.y + gy), 0.24);
      }
      f.slope = damp(f.slope || 0, Math.max(-0.5, Math.min(0.5, slope)), 10, dt);
      f.gy = damp(f.gy, gy, 14, dt);
      minDy = Math.min(minDy, f.gy);
      T.y += R.y + f.gy;
    }
    this.hipDrop = damp(this.hipDrop, minDy, 10, dt);
    for (const f of this.feet) {
      const s = f.side, B = this.b, g = this.leg[s];
      const pole = _t.copy(g.knee).sub(_j.copy(g.ankle).add(_s.copy(this.rest[BONE_INDEX['thigh' + s]]).applyQuaternion(B.hips.quaternion).add(B.hips.position)).multiplyScalar(0.5));
      pole.z -= 0.08; // a nearly straight leg still bends forward
      pole.normalize().lerp(_j.set(s === 'R' ? 0.08 : -0.08, s === 'R' ? -0.6 : 0.25, -1).normalize(), kn).applyQuaternion(rootQ);
      const q = new THREE.Quaternion().copy(rootQ).multiply(qe(f.slope * (1 - kn), 0, 0, _qp)).multiply(_q.copy(g.q).slerp(qe(s === 'R' ? -1.25 : 0, 0, 0, _qp), kn));
      ik2(B['thigh' + s], B['shin' + s], g.target, pole.clone(), LIMB.thigh, LIMB.shin, AX.thigh, AX.shin, KNEE);
      setWorldQuat(B['foot' + s], q);
      B['toe' + s].quaternion.slerp(qe(s === 'R' ? 1.1 : 0, 0, 0, _qp), kn);
    }
  }

  // ---- seated crew (Shadow 2-1's pilots and door gunners): no locomotion, everything placed by IK.
  // c: { hipsY, hipsZ, lean (rad, pitch forward), twist (rad, torso yaw), pedals: [R, L] world points | null,
  //      hands: { R: { pos, quat }, L: { pos, quat } } world grip point (where the fist closes) and hand frame,
  //      look: world point, curl: 0..1 how closed the fists are, shake: recoil jitter }
  poseCrew(dt, c) {
    const B = this.b;
    this.t += dt;
    for (let i = 0; i < this.bones.length; i++) { this.bones[i].position.copy(this.rest[i]); this.bones[i].quaternion.identity(); }
    B.rifle.scale.setScalar(1e-4); // no rifle aboard
    const sh = c.shake || 0, br = Math.sin(this.t * 1.5);
    B.hips.position.set(0, c.hipsY, c.hipsZ ?? 0);
    B.hips.quaternion.copy(qe(-0.12, (c.twist || 0) * 0.15, 0));
    B.spine.quaternion.copy(qe((c.lean || 0) * 0.4 + 0.08 + sh * 0.01 * Math.sin(this.t * 61), (c.twist || 0) * 0.3, 0));
    B.spine2.quaternion.copy(qe((c.lean || 0) * 0.3 + br * 0.006, (c.twist || 0) * 0.25, 0));
    B.chest.quaternion.copy(qe((c.lean || 0) * 0.3 + br * 0.01 + sh * 0.012 * Math.sin(this.t * 73), (c.twist || 0) * 0.2, sh * 0.01 * Math.sin(this.t * 57)));
    B.clavL.quaternion.copy(qe(0, -0.08, 0)); B.clavR.quaternion.copy(qe(0, 0.08, 0));
    this.root.updateMatrixWorld(true);
    const rootQ = _q2.setFromRotationMatrix(_m2.extractRotation(this.root.matrixWorld)).clone();
    // legs: feet on the pedals (or flat on the floor), knees up and a little out
    for (const s of ['R', 'L']) {
      const sx = s === 'R' ? 1 : -1;
      const foot = c.pedals ? c.pedals[s === 'R' ? 0 : 1].clone() : _t.set(sx * 0.16, 0.1, (c.hipsZ ?? 0) - 0.5).applyMatrix4(this.root.matrixWorld).clone();
      const pole = _p.set(sx * 0.25, 0.7, -1).normalize().applyQuaternion(rootQ).clone();
      ik2(B['thigh' + s], B['shin' + s], foot, pole, LIMB.thigh, LIMB.shin, AX.thigh, AX.shin, KNEE);
      setWorldQuat(B['foot' + s], _q.copy(rootQ).multiply(qe(c.pedals ? -0.35 : 0.05, sx * 0.1, 0, _qp)));
    }
    // head: a soft look-at split over the neck
    if (c.look) {
      const hp = _s.setFromMatrixPosition(B.head.matrixWorld);
      const dir = _d.subVectors(c.look, hp).normalize();
      this._look = this._look ? this._look.lerp(dir, 1 - Math.exp(-dt * (c.lookRate ?? 6))).normalize() : dir.clone();
      const upW = _j.set(0, 1, 0).applyQuaternion(rootQ);
      aimBone(B.head, _a1.set(0, 0, -1), this._look, UP, upW);
      const qh = B.head.quaternion.clone();
      B.neck.quaternion.identity().slerp(qh, 0.4); B.neck.updateMatrixWorld(true);
      aimBone(B.head, _a1.set(0, 0, -1), this._look, UP, upW);
    }
    B.head.updateMatrixWorld(true);
    // arms onto the grips: the wrist sits so the fist's hole closes on the grip point
    for (const s of ['R', 'L']) {
      const h = c.hands?.[s]; if (!h) continue;
      const hole = s === 'R' ? HAND_HOLE : _a2.copy(HAND_HOLE).setX(-HAND_HOLE.x);
      const wrist = h.pos.clone().sub(hole.clone().applyQuaternion(h.quat));
      const pole = _t.set(s === 'R' ? 0.7 : -0.7, -0.8, 0.35).normalize().applyQuaternion(rootQ).clone();
      ik2(B['uArm' + s], B['fArm' + s], wrist, pole, LIMB.upper, LIMB.fore, AX['uArm' + s], AX['fArm' + s], ELBOW);
      setWorldQuat(B['hand' + s], h.quat);
      // fists close round the grip: each finger joint curls toward the palm, the thumb wraps over
      const k = h.curl ?? c.curl ?? 1, sg = s === 'R' ? -1 : 1;
      for (const f of ['index', 'middle', 'ring', 'pinky']) {
        B[f + '1' + s]?.quaternion.copy(qe(0, 0, sg * 1.15 * k));
        B[f + '2' + s]?.quaternion.copy(qe(0, 0, sg * 1.25 * k));
        B[f + '3' + s]?.quaternion.copy(qe(0, 0, sg * 0.8 * k));
      }
      B['thumb1' + s]?.quaternion.copy(qe(0.35 * k, 0, sg * 0.3 * k));
      B['thumb2' + s]?.quaternion.copy(qe(0, 0, sg * 0.5 * k));
      if (h.point) { B['index1' + s].quaternion.identity(); B['index2' + s].quaternion.identity(); B['index3' + s].quaternion.identity(); } // pointing
      if (h.thumbUp) { B['thumb1' + s].quaternion.copy(qe(-0.5, 0, -sg * 0.4)); B['thumb2' + s].quaternion.identity(); }
    }
    this._antenna(dt);
  }

  _freeArm(k, rootQ, mv, dt) {
    this.freeL = damp(this.freeL, k, 4, dt);
    const f = smoothstep(0, 1, this.freeL);
    if (f < 0.01) return;
    const B = this.b, rootInv = _m.copy(this.root.matrixWorld).invert();
    const fr = _s.setFromMatrixPosition(B.footR.matrixWorld).applyMatrix4(rootInv), fl = _d.setFromMatrixPosition(B.footL.matrixWorld).applyMatrix4(rootInv);
    // fr.z - fl.z < 0 when the right foot leads (forward is -z): then the left arm swings forward
    this.swing = damp(this.swing ?? 0, Math.max(-0.2, Math.min(0.2, (fr.z - fl.z) * 0.42)) * mv, 12, dt);
    const sh = _p.setFromMatrixPosition(B.uArmL.matrixWorld);
    const handNow = _j.setFromMatrixPosition(B.handL.matrixWorld);
    const hang = _t.set(-0.07, -0.55, this.swing + 0.03 * (1 - mv)).applyQuaternion(rootQ).add(sh);
    const target = handNow.clone().lerp(hang, f);
    const pole = _a1.set(-0.25, -0.1, 1).normalize().applyQuaternion(rootQ).clone();
    const qOld = B.handL.getWorldQuaternion(new THREE.Quaternion());
    ik2(B.uArmL, B.fArmL, target, pole, LIMB.upper, LIMB.fore, AX.uArmL, AX.fArmL, ELBOW);
    B.fArmL.updateMatrixWorld(true);
    // relaxed hand: in line with the forearm, fingers curled a touch toward the thigh
    const qRel = B.fArmL.getWorldQuaternion(new THREE.Quaternion()).multiply(qe(0.25, 0, 0, _q));
    setWorldQuat(B.handL, qOld.slerp(qRel, f));
  }

  // keep the handguard inside the support arm's reach: roll that shoulder toward it, then tuck the rifle in
  _reachRifle() {
    const B = this.b, reach = LIMB.upper + LIMB.fore - 0.006;
    const hand = HAND.posL.clone().applyMatrix4(B.rifle.matrixWorld);
    const sh = _s.setFromMatrixPosition(B.uArmL.matrixWorld), cl = _p.setFromMatrixPosition(B.clavL.matrixWorld);
    const over = hand.distanceTo(sh) - reach;
    if (over <= 0) return;
    const arm = _d.subVectors(sh, cl), axis = _t.crossVectors(arm, _j.subVectors(hand, cl)).normalize();
    const turn = _q.setFromAxisAngle(axis, Math.min(0.42, over / arm.length() * 1.3));
    setWorldQuat(B.clavL, turn.multiply(B.clavL.getWorldQuaternion(new THREE.Quaternion())));
    B.clavL.updateMatrixWorld(true);
    const toSh = sh.setFromMatrixPosition(B.uArmL.matrixWorld).sub(hand), left = toSh.length() - reach;
    if (left <= 0) return;
    toSh.setLength(left).applyQuaternion(_q.setFromRotationMatrix(_m.extractRotation(this.root.matrixWorld)).invert());
    B.rifle.position.add(toSh);
    B.rifle.updateMatrixWorld(true);
  }

  _antenna(dt) {
    const A = this.ant, B = this.b;
    const p = _p.setFromMatrixPosition(B.chest.matrixWorld);
    if (!A.prev) A.prev = p.clone();
    const v = _d.subVectors(p, A.prev).divideScalar(Math.max(dt, 1e-4)); A.prev.copy(p);
    const acc = _t.subVectors(v, A.vel).divideScalar(Math.max(dt, 1e-4)); A.vel.copy(v);
    acc.applyQuaternion(_q.setFromRotationMatrix(_m.extractRotation(this.root.matrixWorld)).invert());
    A.vx += (-60 * A.x - 3 * A.vx + acc.z * 0.6) * dt; A.x += A.vx * dt;
    A.vz += (-60 * A.z - 3 * A.vz - acc.x * 0.6) * dt; A.z += A.vz * dt;
    A.x = Math.max(-0.6, Math.min(0.6, A.x)); A.z = Math.max(-0.6, Math.min(0.6, A.z));
    B.ant.quaternion.copy(qe(A.x - this.run * 0.15, 0, A.z, _q));
  }

  // a wound that doesn't kill: the torso is knocked the way the shot travelled and springs back
  hit(dirX, dirZ, zone = 'torso', amount = 30) {
    if (this.old) { this.flinch = 1; this.flinchSide = Math.random() < 0.5 ? -1 : 1; return; }
    const c = Math.cos(this.root.rotation.y), s = Math.sin(this.root.rotation.y), l = Math.hypot(dirX, dirZ) || 1;
    const x = (c * dirX - s * dirZ) / l, z = (s * dirX + c * dirZ) / l;
    const k = (zone === 'limb' ? 2.4 : 4.2) * (0.6 + Math.min(1, amount / 60) * 0.6);
    this.jolt.vx += z * k; this.jolt.vz -= x * k; this.jolt.vy += (Math.random() - 0.5) * k * 1.4;
  }

  // dirX, dirZ: world direction the hit travelled; hit: { zone, power (m/s), vx, vz (world velocity) }
  die(dirX = 0, dirZ = 1, fromFront = true, hit = {}) {
    this.dead = true;
    this.fallDir = fromFront ? 1 : -1;
    this.fallVel = 0.8 + Math.random() * 0.8;
    this.fall = 0.02; this.deathT = 0;
    this.dieKnee = Math.random() < 0.5;
    this.dieTwist = (Math.random() - 0.5) * 0.9;
    this.dieRoll = (Math.random() - 0.5) * 0.7;
    this.dieHead = (Math.random() - 0.5) * 1.2;
    this.dieArm = (Math.random() - 0.5) * 0.8;
    const back = { pack: 0.1, ruck: 0.14, radio: 0.08, hydration: 0.03 }[this.loadout.back] || 0;
    this.restY = this.fallDir > 0 ? 0.2 + back * (1 - Math.abs(this.dieRoll)) : 0.22;
    // the rifle leaves the hands and falls on its own
    this.gun = {
      vel: new THREE.Vector3((Math.random() - 0.5) * 0.8, 0.6 + Math.random() * 0.6, -this.fallDir * (0.4 + Math.random() * 0.5)),
      flat: qe(0, Math.random() * 6.28, (Math.random() < 0.5 ? 1 : -1) * Math.PI / 2), rest: false,
    };
    if (!this.old) {
      const c = Math.cos(this.root.rotation.y), s = Math.sin(this.root.rotation.y), rot = (x, z) => new THREE.Vector3(c * x - s * z, 0, s * x + c * z);
      const push = rot(dirX, dirZ).normalize().multiplyScalar((hit.power ?? 2.2) * (0.85 + Math.random() * 0.3)); push.y = 0.25;
      this.ragdoll = new Ragdoll(this, rot(hit.vx || 0, hit.vz || 0), push, hit.zone || 'torso');
      const v = rot(hit.vx || 0, hit.vz || 0); this.gun.vel.x += v.x * 0.7 + push.x * 0.2; this.gun.vel.z = v.z * 0.7 + push.z * 0.2 + (Math.random() - 0.5) * 0.6;
      for (const m of this.lod) if (m) m.boundingSphere.radius = 4;
    }
    // remember the pose we died in, so the collapse blends from it
    this.deathPose = this.bones.map(b => b.quaternion.clone());
  }

  _animateDeath(dt) {
    const B = this.b;
    this.deathT += dt;
    if (this.ragdoll) {
      if (!this.ragdoll.asleep) { this.ragdoll.step(dt); this.ragdoll.apply(dt); }
      this._dropGun(dt);
      this.fire = 0;
      return;
    }
    if (this.fall < 1.52) {
      this.fallVel += Math.sin(this.fall + 0.15) * 9.0 * dt;
      this.fall = Math.min(1.52, this.fall + this.fallVel * dt);
      if (this.fall >= 1.52) this.landed = true;
    }
    const f = this.fall / 1.52, fd = this.fallDir;
    const k = r => 1 - Math.exp(-r * dt);
    const to = (bone, x, y, z, rate) => bone.quaternion.slerp(qe(x, y, z, _q), k(rate));
    // crumple: knees buckle first, then the torso topples
    const buck = smoothstep(0, 0.45, this.deathT);
    B.hips.position.y = damp(B.hips.position.y, lerp(HIP_Y - buck * 0.3, this.restY, f), 6, dt);
    B.hips.position.z = damp(B.hips.position.z, fd * f * 0.35, 4, dt);
    to(B.hips, fd * this.fall * 0.98, this.dieTwist * f, this.dieRoll * f, 8);
    to(B.spine, fd * -0.08, 0, 0, 4); to(B.chest, fd * -0.18 * (1 - f) - 0.05, this.dieTwist * 0.3, 0, 4);
    to(B.neck, fd * 0.2 * f, this.dieHead * 0.4, 0, 3); to(B.head, fd * 0.35 * f, this.dieHead * f, this.dieHead * 0.3, 3);
    // legs: buckle at the knees, then settle along the ground (thigh angles are relative to the toppled pelvis)
    const kneeUp = this.dieKnee && fd > 0;
    const thF = fd > 0 ? (kneeUp ? 0.35 : -0.22) : 0.18, shF = fd > 0 ? (kneeUp ? -1.25 : -0.12) : -0.35;
    to(B.thighL, lerp(this.dieKnee ? 0.9 : 0.4, thF, f), 0, -0.14, 5); to(B.thighR, lerp(0.35, fd > 0 ? -0.18 : 0.12, f), 0, 0.16, 5);
    to(B.shinL, lerp(this.dieKnee ? -1.5 : -0.6, shF, f), 0, 0, 5); to(B.shinR, lerp(-0.5, -0.2, f), 0, 0, 5);
    to(B.footL, -0.35 * f, 0, fd > 0 ? -0.6 * f : 0, 4); to(B.footR, -0.35 * f, 0, fd > 0 ? 0.6 * f : 0, 4); to(B.toeL, 0, 0, 0, 4); to(B.toeR, 0, 0, 0, 4);
    to(B.clavL, 0, 0, 0, 3); to(B.clavR, 0, 0, 0, 3);
    to(B.uArmL, (0.5 + this.dieArm) * f * -fd, 0, -0.3 - 0.75 * f, 3); to(B.uArmR, (0.8 - this.dieArm) * f * -fd, 0, 0.3 + 0.55 * f, 3);
    to(B.fArmL, 0.5, 0, 0, 3); to(B.fArmR, 0.7, 0, 0, 3);
    to(B.handL, 0.2, 0, 0.3, 3); to(B.handR, 0.3, 0, -0.3, 3);
    to(B.ant, fd * 0.6 * f, 0, 0, 2);
    this._dropGun(dt);
    this.fire = 0;
  }

  _dropGun(dt) {
    const k = r => 1 - Math.exp(-r * dt);
    const g = this.gun, R = this.b.rifle;
    let floor = 0.035;
    if (this.groundAt && !this.old && !g.rest) { const p = R.getWorldPosition(_s); floor += Math.max(-60, Math.min(2, this.groundAt(p.x, p.z, p.y) - this.root.position.y)); }
    if (!g.rest) {
      g.vel.y -= 9.8 * dt;
      R.position.addScaledVector(g.vel, dt);
      R.quaternion.slerp(g.flat, k(3));
      if (R.position.y < floor) {
        R.position.y = floor;
        if (Math.abs(g.vel.y) < 0.8) { g.rest = true; } else { g.vel.y *= -0.25; g.vel.x *= 0.4; g.vel.z *= 0.4; }
      }
    } else R.quaternion.slerp(g.flat, k(6));
  }

  // World-space hitboxes, checked against the drawn mesh by scripts/checks/headshots.js: ellipsoids that ride the head
  // bone, one capsule for the neck, and a torso that stops at the collar. `pad` is how far a near miss may be forgiven at
  // full aim assist.
  hitboxes(out) {
    const B = this.b;
    const wp = (o, x = 0, y = 0, z = 0) => o.localToWorld(new THREE.Vector3(x, y, z));
    const H = this.loadout.heavy, inv = B.head.matrixWorld.clone().invert();
    out.length = 0;
    for (const [c, r] of HEAD_HIT[this.loadout.head] ?? HEAD_HIT.helmet) out.push({ type: 'e', inv, c, r, pad: 0.04, zone: 'head' });
    out.push({ type: 'c', a: wp(B.neck, 0, 0.062, 0), b: wp(B.head, 0, 0.02, 0), r: this.loadout.neck ? 0.092 : 0.08, pad: 0.04, zone: 'head' });
    const r = H ? 0.24 : 0.22;
    out.push({ type: 'c', a: wp(B.hips, 0, -0.02, 0), b: wp(B.chest, 0, 0.235 - r, 0), r, pad: r * 0.8, zone: 'torso' });
    out.push({ type: 'c', a: wp(B.uArmL, 0.02, -0.03, 0), b: wp(B.uArmR, -0.02, -0.03, 0), r: 0.09, pad: 0.12, zone: 'torso' }); // shoulders
    const pack = PACK_HIT[this.loadout.back];
    if (pack) for (const x of [-pack.x, pack.x]) out.push({ type: 'c', a: wp(B.chest, x, pack.y0, pack.z), b: wp(B.chest, x, pack.y1, pack.z), r: pack.r, pad: 0.03, zone: 'torso' });
    for (const s of ['L', 'R']) {
      for (const [a, b, r] of LIMB_HIT) out.push({ type: 'c', a: wp(B[a + s]), b: wp(B[b + s]), r, pad: r * 0.8, zone: 'limb' });
      // The shin and forearm end at the ankle and wrist. Follow the boot and glove through foot roll and grip IK.
      out.push({ type: 'c', a: wp(B['foot' + s], 0, -0.025, 0), b: wp(B['toe' + s], 0, 0.01, -0.055), r: 0.058, pad: 0.04, zone: 'limb' });
      out.push({ type: 'c', a: wp(B['hand' + s]), b: wp(B['hand' + s], 0, -0.085, 0), r: 0.048, pad: 0.03, zone: 'limb' });
    }
    return out;
  }
}
