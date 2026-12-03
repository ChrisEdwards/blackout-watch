// Soldier Lab (dev only): a lineup of every enemy loadout under game-like lighting, with pose / camera / LOD
// controls for reviewing the skinned soldier, its kit and its procedural animation.
// Open http://localhost:5173/dev/soldier-lab.html (npm run dev). URL params: pose, cam, lod, i (focus), pitch, slope, bones, clip, compare.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { TexGen } from '../src/render/texgen.js';
import { U } from '../src/render/shared.js';
import { SoldierModel } from '../src/ai/soldier.js';
import { loadLocomotion } from '../src/ai/locomotion.js';
import { parseClips, sampleClip } from '../src/ai/clips.js';

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x3a4452);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.35;
U.uFogDensity.value = 0.002; U.uMistDensity.value = 0.0;
const sun = new THREE.DirectionalLight(0xffc48a, 2.6);
sun.position.set(-4, 6, 3); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 0.5, far: 30 });
sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.02;
scene.add(sun, new THREE.HemisphereLight(0x8090b0, 0x2a2418, 0.9));

const tex = new TexGen(renderer);
const floorTex = tex.get('forestFloor', 512);
for (const t of [floorTex.map, floorTex.normalMap]) t.repeat.set(12, 12);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40, 80, 80), new THREE.MeshStandardMaterial({ map: floorTex.map, normalMap: floorTex.normalMap, roughness: 0.95 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);

await loadLocomotion('/');
const params = new URLSearchParams(location.search);
const $ = id => document.getElementById(id);
for (const k of ['pose', 'cam', 'lod', 'pitch']) if (params.has(k)) $(k).value = params.get(k);
if (params.has('slope')) $('slope').checked = params.get('slope') === '1';
const SLOPE = () => ($('slope').checked ? 0.25 : 0);
if (params.get('compare') === '1') $('compare').checked = true;
if (params.get('bones') === '1') $('bones').checked = true;
// baked clips, played raw (no IK, rifle hidden)
const clips = await fetch('/anim/soldier.bin').then(r => (r.ok ? r.arrayBuffer() : null)).then(b => (b ? parseClips(b) : {})).catch(() => ({}));
for (const n of Object.keys(clips)) $('clip').add(new Option(n));
if (clips[params.get('clip')]) $('clip').value = params.get('clip');
const groundY = (x, z) => -z * SLOPE();

const LOADOUTS = [
  { head: 'helmet', eyes: 'glasses', neck: false, back: 'pack', knee: true, holster: true, mat: false, heavy: false, face: 'black' },
  { head: 'helmetCover', eyes: 'goggles', neck: true, back: 'hydration', knee: true, holster: false, mat: false, heavy: false, face: 'olive' },
  { head: 'beanie', eyes: 'glasses', neck: false, back: 'pack', knee: false, holster: true, mat: true, heavy: false, face: 'tan' },
  { head: 'boonie', eyes: 'glasses', neck: true, back: 'radio', knee: true, holster: true, mat: false, heavy: false, face: 'black' },
  { head: 'beanie', eyes: 'glasses', neck: true, back: 'radio', knee: false, holster: true, mat: false, heavy: false, face: 'olive' },
  { head: 'heavy', eyes: 'none', neck: false, back: 'ruck', knee: true, holster: true, mat: true, heavy: true, face: 'black' },
];
// compare: pairs wear the same kit; even places use the old motion, odd places the new
const spec = i => ($('compare').checked ? { loadout: LOADOUTS[i - (i % 2)], motion: i % 2 ? 'new' : 'old' } : { loadout: LOADOUTS[i] });
const t0 = performance.now();
const soldiers = LOADOUTS.map((lo, i) => {
  const s = new SoldierModel(tex, { ...spec(i), detail: 0 });
  s.home = new THREE.Vector3((i - (LOADOUTS.length - 1) / 2) * 1.5, 0, 0);
  s.root.position.copy(s.home); s.yaw = 0;
  s.groundAt = (x, z) => groundY(x, z);
  scene.add(s.root);
  return s;
});
const buildMs = performance.now() - t0;
// ?solo=1 shows only the focused soldier (close-up cameras)
const applySolo = () => { if (params.get('solo') === '1') soldiers.forEach((s, i) => { s.root.visible = i === +(params.get('i') ?? 0); }); };
applySolo();
const tris = soldiers.map(s => [0, 1].map(d => { s.setDetail(d); return s.lod[d].geometry.index.count / 3; }));
soldiers.forEach(s => s.setDetail(+$('lod').value));

const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.05, 200);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1, 0); camera.position.set(0, 1.6, 8);
const focus = () => soldiers[Math.min(soldiers.length - 1, +(params.get('i') ?? 0))];
function setCam() {
  const s = focus(), p = s.root.position, v = $('cam').value;
  const C = { front: [0, 1.15, -3.2, 0, 1.0, 0], side: [3.2, 1.15, 0, 0, 1.0, 0], back: [0, 1.3, 3.2, 0, 1.0, 0], three4: [2.1, 1.5, -2.4, 0, 1.0, 0], head: [0.35, 1.72, -0.75, 0, 1.68, 0], hands: [0.9, 1.35, -1.1, 0.05, 1.25, -0.3], feet: [0.9, 0.35, -1.2, 0, 0.2, 0], far: [0, 1.8, -25, 0, 1.0, 0] }[v];
  if (v === 'orbit') { controls.target.set(0, 1, 0); camera.position.set(0, 2.2, -9); }
  else { camera.position.set(p.x + C[0], p.y + C[1], p.z + C[2]); controls.target.set(p.x + C[3], p.y + C[4], p.z + C[5]); }
  controls.update();
}
setCam();
for (const id of ['cam', 'lod', 'pose', 'clip']) $(id).addEventListener('change', () => { if (id === 'lod') soldiers.forEach(s => s.setDetail(+$('lod').value)); if (id === 'cam') setCam(); if (id === 'pose' || id === 'clip') reset(); });
$('slope').addEventListener('change', () => { ground.rotation.x = -Math.PI / 2 + Math.atan(SLOPE()); });
ground.rotation.x = -Math.PI / 2 + Math.atan(SLOPE());
$('compare').addEventListener('change', () => reset());
$('reset').onclick = () => reset();
function reset() {
  soldiers.forEach((s, i) => {
    const fresh = new SoldierModel(tex, { ...spec(i), detail: +$('lod').value });
    fresh.home = s.home; fresh.groundAt = s.groundAt; fresh.yaw = 0;
    scene.remove(s.root); scene.add(fresh.root); fresh.root.position.copy(s.home);
    soldiers[i] = fresh;
  });
  T = 0; died = false; applySolo();
}

// skeleton overlay (drawn through the mesh), one helper per soldier
const helpers = new Map();
function showBones() {
  for (const [s, h] of helpers) if (!soldiers.includes(s)) { scene.remove(h); h.dispose(); helpers.delete(s); }
  for (const s of soldiers) {
    if (!helpers.has(s)) { const h = new THREE.SkeletonHelper(s.root); scene.add(h); helpers.set(s, h); }
    helpers.get(s).visible = $('bones').checked && s.root.visible;
  }
}

let T = 0, died = false, lastFocus = null;
function poseOf(name, t) {
  const pitch = +$('pitch').value;
  switch (name) {
    case 'aim': return { aim: 1, aimPitch: pitch };
    case 'walk': return { speed: 1.45, vz: -1.45, aim: 0 };
    case 'sling': return { speed: 1.45, vz: -1.45, relax: 1 };
    case 'slingidle': return { relax: 1 };
    case 'patrol': return { speed: 2.2, vz: -2.2, aim: 0.8, aimPitch: pitch };
    case 'run': return { speed: 3.2, vz: -3.2 };
    case 'strafe': return { speed: 2.2, vx: 2.2, aim: 1, aimPitch: pitch };
    case 'back': return { speed: 1.6, vz: 1.6, aim: 1, aimPitch: pitch };
    case 'kneel': return { crouch: 1, aim: 1, aimPitch: pitch };
    case 'crouchwalk': return { speed: 1.2, vz: -1.2, crouch: 0.75, aim: 0.6 };
    case 'turn': return { yawRate: 1.4, aim: 0.5 };
    case 'fire': return { aim: 1, aimPitch: pitch, fire: (t % 0.22) < 0.02 };
    case 'hit': return { aim: 1, hit: t % 1.2 < 0.02 };
    case 'die': return { aim: 1, die: t > 0.6 };
    default: return { aim: 0, aimPitch: pitch * 0.5 };
  }
}

function playClip(s, clip) {
  s.bones.forEach((b, i) => { b.position.copy(s.rest[i]); b.quaternion.identity(); });
  const t = clip.loop ? T : T % (clip.duration + 0.8), r = sampleClip(clip, t, s.b);
  s.root.position.set(r.x, 0, r.z);
  if (clip.loop) s.root.position.z %= 5;
  s.root.position.add(s.home); s.root.rotation.y = r.yaw;
  s.b.rifle.scale.setScalar(1e-4);
}

const clock = new THREE.Clock();
const stats = $('stats');
function frame() {
  const dt = Math.min(0.05, clock.getDelta());
  if (!$('pause').checked) {
    T += dt;
    const P = poseOf($('pose').value, T);
    for (const s of soldiers) {
      if (clips[$('clip').value]) { playClip(s, clips[$('clip').value]); continue; }
      if (P.yawRate) s.yaw += P.yawRate * dt;
      const vx = P.vx || 0, vz = P.vz || 0;
      // move through the world so planted feet can be judged; loop back after a few metres
      const c = Math.cos(s.yaw), sn = Math.sin(s.yaw);
      const wx = c * vx + sn * vz, wz = -sn * vx + c * vz;
      s.root.position.x += wx * dt; s.root.position.z += wz * dt;
      if (s.root.position.distanceTo(s.home) > 5) s.root.position.copy(s.home);
      s.root.position.y = groundY(s.root.position.x, s.root.position.z);
      s.root.rotation.y = s.yaw;
      if (P.fire) s.fire = 1;
      // hits come from a different side every time
      const dirs = [[0, 1], [1, 0], [0, -1], [-1, 0]], [hx, hz] = dirs[($('pose').value === 'hit' ? Math.floor(T / 1.2) : soldiers.indexOf(s) >> ($('compare').checked ? 1 : 0)) % 4];
      if (P.hit && T - (s.hitT ?? -1) > 0.5) { s.hitT = T; s.hit(hx, hz); }
      if (P.die && !s.dead) s.die(hx, hz, hz > 0);
      s.animate(dt, { speed: P.speed || 0, crouch: P.crouch || 0, aim: P.aim || 0, relax: P.relax || 0, aimPitch: P.aimPitch || 0, vx: wx, vz: wz, yaw: s.yaw });
    }
  }
  // follow the focused soldier
  if ($('cam').value !== 'orbit') { const p = focus().root.position; if (lastFocus) { const d = p.clone().sub(lastFocus); camera.position.add(d); controls.target.add(d); } lastFocus = p.clone(); }
  controls.update();
  showBones();
  renderer.render(scene, camera);
  stats.textContent = `build ${buildMs.toFixed(0)} ms · tris LOD0/LOD1: ${tris.map(t => t.join('/')).join(', ')} · calls ${renderer.info.render.calls}`;
  requestAnimationFrame(frame);
}
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });
camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
window.lab = { soldiers, scene, camera, renderer, setCam, reset };
frame();
