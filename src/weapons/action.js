// Visual timing in seconds from the shot. Sample by elapsed time so a burst
// doesn't accumulate spring travel, and dry fire never starts another stroke.
import * as THREE from 'three';
import { ramp } from './reloadAnims.js';

const knob = new THREE.Vector3();
const barrelPivot = new THREE.Vector3();
const closed = new THREE.Vector3();

function pistol(ud, slide) {
  ud.bolt.position.z = slide;
  const unlock = ramp(slide, 0, 0.004);
  // The 92-series barrel stays level. The other two drop at the chamber,
  // rotating around the muzzle rather than around the weapon origin.
  if (ud.hammer) {
    ud.barrel.position.z = 0.005 * unlock;
    ud.hammer.rotation.x = 0.97 + 0.32 * ramp(slide, 0, 0.012);
  } else {
    const b = ud.barrel;
    barrelPivot.set(0, 0.08, ud.muzzle.position.z);
    b.rotation.x = 0.047 * ramp(slide, 0.002, 0.011);
    b.position.copy(barrelPivot).sub(closed.copy(barrelPivot).applyQuaternion(b.quaternion));
    b.position.z += 0.004 * unlock;
  }
}

// Pose after reload tracks have set their parts. Returns the short shoulder impulse.
export function poseAction(w, age, state, t, held, cooldown) {
  const { def, mag } = w, u = w.model.userData;
  const reload = state === 'reload';
  const manual = def.kind === 'sniper', shotgun = def.kind === 'shotgun';
  const pulled = age < 0.055 || (held && state === 'idle' && Number.isFinite(age));
  u.trigger.rotation.x = -0.22 * (pulled ? 1 : 1 - ramp(age, 0.055, 0.09));
  u.rightHand.userData.index.rotation.y = -0.55 * u.trigger.rotation.x;
  if (manual) {
    if (state === 'bolt') {
      const lift = ramp(t, 0.16, 0.27) - ramp(t, 0.71, 0.82);
      const pull = ramp(t, 0.27, 0.46) - ramp(t, 0.53, 0.71);
      u.bolt.rotation.z = 1.2 * lift;
      u.bolt.position.z += 0.089 * pull;
    }
    const lift = u.bolt.rotation.z / 1.2;
    if (state === 'bolt' || reload) {
      // Reach around the scope, follow the knob, then return to the grip.
      const grip = reload ? ramp(t, 0, 0.04) * (1 - ramp(t, 0.86, 0.98))
        : ramp(t, 0.045, 0.16) - ramp(t, 0.82, 0.96);
      knob.set(0.059, -0.014, 0.005).applyQuaternion(u.bolt.quaternion).add(u.bolt.position);
      knob.x += 0.024;
      knob.z += 0.035;
      u.rightHand.position.lerp(knob, grip);
      u.rightHand.rotation.z += 0.95 * lift;
      u.rightHand.rotation.x -= 0.45 * grip;
    }
    const z = u.bolt.position.z;
    const tip = ramp(z, 0.13, 0.15);
    u.spentCase.visible = !!w.spent && z > 0.071 && z < 0.15;
    u.spentCase.position.set(0.005 * tip, 0.04 + 0.004 * tip, z - 0.1265);
    u.spentCase.rotation.y = -0.55 * tip;
  } else if (u.feed) {
    // The SAW rests open. Each new round replaces the one disappearing
    // under the cover, including the short tail of a nearly empty belt.
    const back = ramp(age, 0, 0.038);
    // During a burst the bolt runs forward again before the next shot.
    // Releasing the trigger catches it at the rear.
    const running = held && mag > 0 && state === 'idle' && cooldown > 0;
    u.bolt.position.z *= back * (running ? ramp(cooldown, 0, 0.035) : 1);
    const advance = ramp(age, 0.006, 0.056);
    if (reload && t >= 3.5 / 5.2) u.feed(Math.min(def.mag, mag + w.reserve), 0);
    else if (advance < 1) u.feed(mag + 1, advance);
    else u.feed(mag, 0);
  } else {
    const duration = shotgun ? 0.142 : u.barrel ? 0.086 : 60 / def.rpm;
    const phase = age / duration;
    const rear = ramp(phase, 0, 0.31);
    let stroke = rear * (mag === 0 ? 1 : 1 - ramp(phase, 0.41, 0.97));
    if (reload && w.reloadEmpty) {
      // Release cues for pistols and ARs live with the corresponding hand track.
      if (shotgun) stroke *= 1 - ramp(t, 0.80, 0.93);
      else stroke = Math.min(rear, u.bolt.position.z / u.travel);
    }
    if (u.barrel) {
      pistol(u, u.travel * stroke);
      // The M9A3 starts hammer down. The slide cocks it on the first shot.
      if (u.hammer) u.hammer.rotation.x *= Number.isFinite(age) ? ramp(age, 0, 0.012) : 0;
    } else u.bolt.position.z = u.travel * stroke;
    if (u.boltCatch && !mag) u.boltCatch.rotation.z = 0.14 * stroke;
  }
  // A quick impulse on top of the slower recovery spring. Keep the sight
  // stationary again before the next round can fire.
  const phase = age / Math.min(0.145, 60 / def.rpm);
  return (ramp(phase, 0, 0.24) - ramp(phase, 0.24, 0.96)) *
    (manual || shotgun ? 1.4 : u.barrel ? 1.1 : u.feed ? 0.48 : 0.65);
}
