// The soldier skeleton: the contract between animation clips, body meshes and kit. Bone names, hierarchy and
// proportions are locked; meshes and clips are fitted to it, not the other way round.
// Metres, y up, facing -z. The rest pose stands with arms down and every bone at identity rotation, so a bone's
// local axes are the model's axes and clips can be retargeted as plain world-space rotations. A mesh may be
// modelled in another pose (an A-pose, say): it only needs its own inverse bind matrices.
// Limb lengths are Winter's segment ratios for a 1.80 m man (thigh 0.245 H, shank 0.246 H, upper arm 0.186 H,
// forearm 0.146 H).
import * as THREE from 'three';

const FINGERS = [ // name, knuckle (hand space: -y along the fingers, -x palm, -z thumb side), phalange lengths
  ['index', [-0.002, -0.092, -0.027], [0.043, 0.025]],
  ['middle', [0.0, -0.095, -0.009], [0.047, 0.029]],
  ['ring', [-0.001, -0.09, 0.01], [0.043, 0.027]],
  ['pinky', [-0.003, -0.082, 0.027], [0.033, 0.019]],
];

// [name, parent, offset from the parent]. *R bones are mirrored to *L.
const SKEL_R = [
  ['root', null, 0, 0, 0],
  ['hips', 'root', 0, 1.024, 0],
  ['spine', 'hips', 0, 0.11, 0.005],
  ['spine2', 'spine', 0, 0.085, -0.0025],
  ['chest', 'spine2', 0, 0.085, -0.0025],
  ['neck', 'chest', 0, 0.245, 0.012],
  ['head', 'neck', 0, 0.105, -0.004],
  ['clavR', 'chest', 0.025, 0.205, 0],
  ['uArmR', 'clavR', 0.17, -0.015, 0.01],
  ['uArmTwR', 'uArmR', 0.0167, -0.1667, 0],     // *Tw: leaf twist bones, driven in code; clips never key them
  ['fArmR', 'uArmR', 0.0333, -0.3333, 0],
  ['fArmTwR', 'fArmR', 0.0058, -0.1574, -0.0087],
  ['handR', 'fArmR', 0.0097, -0.2624, -0.0146],
  ['thumb1R', 'handR', -0.012, -0.025, -0.028],
  ['thumb2R', 'thumb1R', -0.014, -0.03, -0.026],
  ['thumb3R', 'thumb2R', -0.008, -0.023, -0.018],
  ...FINGERS.flatMap(([n, k, [a, b]]) => [
    [n + '1R', 'handR', ...k], [n + '2R', n + '1R', 0, -a, 0], [n + '3R', n + '2R', 0, -b, 0],
  ]),
  ['thighR', 'hips', 0.1, -0.06, 0],
  ['thighTwR', 'thighR', 0, -0.2205, 0],
  ['shinR', 'thighR', 0, -0.441, 0],
  ['footR', 'shinR', 0, -0.443, 0.015],
  ['toeR', 'footR', 0, -0.055, -0.13],
  ['rifle', 'root', 0, 0, 0],                    // weapon socket; both hands are IK'd to it
  ['ant', 'chest', -0.095, 0.235, 0.198],        // radio whip antenna (spring)
  ['carrier', 'rifle', 0, 0, 0],                // AK reciprocating handle and carrier
];

export const SKEL = [];
for (const b of SKEL_R) {
  SKEL.push(b);
  if (/R$/.test(b[0])) SKEL.push([b[0].replace(/R$/, 'L'), b[1].replace(/R$/, 'L'), -b[2], b[3], b[4]]);
}
export const BONE_INDEX = Object.fromEntries(SKEL.map((b, i) => [b[0], i]));
export const BIND = {}; // rest joint positions, model space
for (const [n, p, x, y, z] of SKEL) BIND[n] = new THREE.Vector3(x, y, z).add(p ? BIND[p] : new THREE.Vector3());
export const HIP_Y = BIND.hips.y;
export const LIMB = {
  upper: BIND.fArmR.distanceTo(BIND.uArmR), fore: BIND.handR.distanceTo(BIND.fArmR),
  thigh: BIND.shinR.distanceTo(BIND.thighR), shin: BIND.footR.distanceTo(BIND.shinR),
};

// Move a geometry modelled around other joint positions (`from`: name -> Vector3, model space, same pose) onto
// this skeleton. Limb vertices slide along their segment, so a longer shin stretches evenly instead of at the joint.
const CHILD = { uArm: 'fArm', fArm: 'hand', thigh: 'shin', shin: 'foot' };
export function refit(geo, from) {
  const P = geo.attributes.position, SI = geo.attributes.skinIndex, SW = geo.attributes.skinWeight;
  const p = new THREE.Vector3(), seg = new THREE.Vector3(), d = new THREE.Vector3(), sum = new THREE.Vector3();
  const move = SKEL.map(([n]) => {
    if (!from[n]) return null;
    const side = n.slice(-1), child = CHILD[n.slice(0, -1)] && CHILD[n.slice(0, -1)] + side;
    return { a: from[n], da: BIND[n].clone().sub(from[n]), b: child && from[child], db: child && BIND[child].clone().sub(from[child]) };
  });
  for (let i = 0; i < P.count; i++) {
    p.fromBufferAttribute(P, i); sum.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const w = SW.getComponent(i, k);
      if (!w) continue;
      const m = move[SI.getComponent(i, k)];
      d.copy(m.da);
      if (m.b) { seg.subVectors(m.b, m.a); d.lerp(m.db, Math.min(1, Math.max(0, p.clone().sub(m.a).dot(seg) / seg.lengthSq()))); }
      sum.addScaledVector(d, w);
    }
    P.setXYZ(i, p.x + sum.x, p.y + sum.y, p.z + sum.z);
  }
  geo.computeBoundingSphere();
  return geo;
}
