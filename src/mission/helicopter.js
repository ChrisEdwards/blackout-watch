// Extraction helicopter: procedural utility helo with spinning rotors, nav lights, searchlight,
// downwash (pushes grass / foliage) and spatial rotor audio.
import * as THREE from 'three';
import { makeGlow, makeLightCone } from '../world/kit.js';
import { patchMaterial, U } from '../render/shared.js';

export class Helicopter {
  constructor(ctx) {
    this.ctx = ctx;
    const g = this.group = new THREE.Group();
    const body = patchMaterial(new THREE.MeshStandardMaterial({ color: 0x2e3328, roughness: 0.55, metalness: 0.4, map: ctx.mats.olive.map, normalMap: ctx.mats.olive.normalMap }), { key: 'heli' });
    const dark = patchMaterial(new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.5, metalness: 0.6 }), { key: 'helidark' });
    const glass = ctx.mats.glass;
    const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.scale.set(sx, sy, sz); m.castShadow = true; m.receiveShadow = true; g.add(m); return m; };
    add(new THREE.CapsuleGeometry(1.15, 3.6, 8, 16), body, 0, 1.7, 0, Math.PI / 2, 0, 0, 1, 1, 0.92);
    add(new THREE.BoxGeometry(2.0, 1.4, 3.0), body, 0, 1.55, 0.2);
    add(new THREE.SphereGeometry(1.05, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), glass, 0, 1.75, -2.25, -Math.PI / 2.4, 0, 0, 0.95, 1, 0.9);
    add(new THREE.CylinderGeometry(0.22, 0.5, 6.5, 12), body, 0, 2.15, 4.9, Math.PI / 2 - 0.05, 0, 0);
    add(new THREE.BoxGeometry(0.12, 1.5, 1.0), body, 0, 2.9, 8.0, 0.3, 0, 0);
    add(new THREE.BoxGeometry(2.6, 0.08, 0.5), body, 0, 2.3, 7.4);
    add(new THREE.BoxGeometry(1.6, 0.6, 1.6), dark, 0, 2.95, 0.3);
    for (const s of [-1, 1]) {
      add(new THREE.CylinderGeometry(0.06, 0.06, 4.2, 8), dark, s * 1.15, 0.1, 0, Math.PI / 2, 0, 0);
      add(new THREE.CylinderGeometry(0.05, 0.05, 0.9, 6), dark, s * 1.0, 0.5, -1.0, 0, 0, s * 0.3);
      add(new THREE.CylinderGeometry(0.05, 0.05, 0.9, 6), dark, s * 1.0, 0.5, 1.0, 0, 0, s * 0.3);
      add(new THREE.BoxGeometry(0.05, 0.9, 1.3), dark, s * 1.02, 1.7, -0.6);
    }
    // main rotor
    this.rotor = new THREE.Group(); this.rotor.position.set(0, 3.45, 0.2); g.add(this.rotor);
    for (let i = 0; i < 4; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 7.6), dark);
      b.position.z = 3.8; const piv = new THREE.Group(); piv.rotation.y = i * Math.PI / 2; piv.add(b); this.rotor.add(piv);
    }
    const disc = new THREE.Mesh(new THREE.CircleGeometry(7.8, 48), new THREE.MeshBasicMaterial({ color: 0x0a0a0a, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }));
    disc.rotation.x = -Math.PI / 2; this.rotor.add(disc);
    this.tail = new THREE.Group(); this.tail.position.set(0.18, 2.9, 8.1); g.add(this.tail);
    for (let i = 0; i < 2; i++) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.04, 1.6, 0.15), dark); b.rotation.x = i * Math.PI / 2; this.tail.add(b); }
    // lights
    const red = makeGlow(0xff2020, 0.5, 6); red.position.set(-1.2, 1.9, -0.5); g.add(red);
    const grn = makeGlow(0x20ff40, 0.5, 6); grn.position.set(1.2, 1.9, -0.5); g.add(grn);
    this.strobe = makeGlow(0xffffff, 1.0, 10); this.strobe.position.set(0, 3.0, 8.3); g.add(this.strobe);
    this.search = makeLightCone(0xe8eeff, 34, 7, 0.35);
    this.search.position.set(0, 0.8, -2.4);
    this.search.rotation.x = 0.55;
    g.add(this.search);
    this.spot = new THREE.SpotLight(0xf0f4ff, 0, 60, 0.35, 0.5, 1.5);
    this.spot.position.set(0, 0.8, -2.4); g.add(this.spot);
    this.spotTarget = new THREE.Object3D(); this.spotTarget.position.set(0, -25, -16); g.add(this.spotTarget); this.spot.target = this.spotTarget;
    g.visible = false;
    ctx.scene.add(g);
    this.state = 'idle';
    this.t = 0;
  }

  arrive(lz, duration = 20) {
    this.lz = lz.clone();
    this.group.visible = true;
    this.state = 'inbound';
    this.t = 0; this.dur = duration;
    this.start = new THREE.Vector3(lz.x + 60, lz.y + 120, lz.z + 900);
    this.group.position.copy(this.start);
    this.sound = this.ctx.audio.loop('heliLoop', { pos: this.group.position, volume: 1.6, ref: 25, rolloff: 0.9, reverb: 0.4 });
    this.spot.intensity = 2500;
  }

  update(dt, time) {
    if (this.state === 'idle') return;
    this.t += dt;
    this.rotor.rotation.y += dt * 28;
    this.tail.rotation.x += dt * 60;
    this.strobe.visible = (time % 1.1) < 0.08;
    const g = this.group, lz = this.lz;
    if (this.state === 'inbound') {
      const k = Math.min(1, this.t / this.dur);
      const e = 1 - Math.pow(1 - k, 2.4);
      const hover = new THREE.Vector3(lz.x, lz.y + 14, lz.z + 6);
      g.position.lerpVectors(this.start, hover, e);
      const dir = hover.clone().sub(this.start);
      g.rotation.y = Math.atan2(-dir.x, -dir.z) + Math.PI;
      g.rotation.y = Math.atan2(dir.x, dir.z) + Math.PI;
      g.rotation.x = -0.18 * (1 - k) + 0.05;
      g.rotation.z = Math.sin(time * 0.7) * 0.03;
      if (k >= 1) { this.state = 'landing'; this.t = 0; }
    } else if (this.state === 'landing') {
      const k = Math.min(1, this.t / 5);
      g.position.y = THREE.MathUtils.lerp(lz.y + 14, lz.y + 0.15, 1 - Math.pow(1 - k, 2));
      g.position.z = THREE.MathUtils.lerp(lz.z + 6, lz.z, k);
      g.rotation.x = THREE.MathUtils.lerp(g.rotation.x, 0, dt * 2);
      g.rotation.z = Math.sin(time * 1.3) * 0.02 * (1 - k);
      if (k >= 1) { this.state = 'landed'; this.ctx.events.emit('heliLanded'); }
    } else if (this.state === 'landed') {
      g.position.y = lz.y + 0.15 + Math.sin(time * 2) * 0.03;
    } else if (this.state === 'depart') {
      g.position.y += dt * (3 + this.t * 4);
      g.position.z += dt * this.t * 6;
      g.rotation.x = Math.min(0.2, this.t * 0.05);
    }
    // downwash
    const ground = this.ctx.terrain.heightAt(g.position.x, g.position.z);
    const h = g.position.y - ground;
    U.uPush.value.set(g.position.x, ground, g.position.z, Math.max(0, 1 - h / 30) * 1.4);
    this.sound?.setPos(g.position);
    if (h < 18) this.ctx.player.shake(0.02 * (1 - h / 18));
  }
}
