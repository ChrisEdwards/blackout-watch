// Procedural first-person weapon models with sockets (muzzle, ejection port, sight, magazine, bolt).
// Convention: -z is forward (barrel), +y up, origin near the trigger.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { patchMaterial } from '../render/shared.js';

let M = null;
export function initWeaponMaterials(tex) {
  const poly = tex.get('polymer', 512), gm = tex.get('gunmetal', 512), fde = tex.get('fde', 512), camo = tex.get('camo', 512);
  const mk = (set, extra, key) => patchMaterial(new THREE.MeshStandardMaterial({ map: set.map, normalMap: set.normalMap, roughnessMap: set.orm, metalnessMap: set.orm, roughness: 1, metalness: 1, ...extra }), { fog: false, wet: 1, key: 'vm' + key });
  M = {
    polymer: mk(poly, {}, 'poly'),
    metal: mk(gm, {}, 'metal'),
    fde: mk(fde, {}, 'fde'),
    od: mk(poly, { color: 0x9aa080 }, 'od'),
    glove: mk(poly, { color: 0x7a6a50, metalness: 0 }, 'glove'),
    sleeve: mk(camo, { metalness: 0, color: 0xaaaaaa }, 'sleeve'),
    brass: patchMaterial(new THREE.MeshStandardMaterial({ color: 0xc9a24a, metalness: 1, roughness: 0.25 }), { fog: false, key: 'vmbrass' }),
    lens: new THREE.MeshPhysicalMaterial({ color: 0x2a3a30, metalness: 0, roughness: 0.02, transparent: true, opacity: 0.22, clearcoat: 1, clearcoatRoughness: 0.02, iridescence: 0.35, iridescenceIOR: 1.4, envMapIntensity: 1.6, depthWrite: false }),
    scopeLens: makeScopeLens(),
    reticle: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 0.12, 0.06), transparent: true, depthTest: false }),
    flash: new THREE.MeshBasicMaterial({ color: new THREE.Color(14, 7, 2.2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  };
  return M;
}

// Coated optic glass for magnified optics. At the hip a real scope's glass reads as a solid, dark, coated lens:
// fresnel reflections, a green / magenta coating sheen, faint rings from the internal lens elements and the small
// bright exit pupil that slides across it as your eye moves. It only becomes a window once your eye is behind it,
// so opacity follows aim-down-sights (setScopeAim) instead of leaving the tube see-through.
function makeScopeLens() {
  const m = new THREE.MeshPhysicalMaterial({
    color: 0x0b0e11, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.97, clearcoat: 1, clearcoatRoughness: 0.02,
    iridescence: 0.12, iridescenceIOR: 1.4, iridescenceThicknessRange: [300, 420], envMapIntensity: 1.8, depthWrite: false,
  });
  const u = { uAim: { value: 0 }, uPupil: { value: new THREE.Color(0.34, 0.42, 0.5) } };
  m.userData.u = u;
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vLensUv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvLensUv = uv;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vLensUv; uniform float uAim; uniform vec3 uPupil;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec2 p = (vLensUv - 0.5) * 2.0; float r = length(p);
          vec3 Vv = normalize(vViewPosition);
          float pupil = smoothstep(0.28, 0.1, length(p + Vv.xy * 1.6));            // exit pupil drifts with the eye
          float rings = smoothstep(0.03, 0.0, abs(r - 0.55)) * 0.5 + smoothstep(0.025, 0.0, abs(r - 0.8)) * 0.3;
          float edge = smoothstep(0.7, 1.0, r);
          vec3 coat = vec3(0.045, 0.05, 0.06);                                      // neutral, faintly cool multi-coat sheen
          totalEmissiveRadiance += (uPupil * pupil * 0.3 + coat * (0.25 + rings) * (1.0 - edge * 0.7)) * (1.0 - uAim);
        }`);
  };
  m.customProgramCacheKey = () => 'scopeLens';
  return m;
}
export function setScopeAim(a) {
  if (!M) return;
  const k = THREE.MathUtils.smoothstep(a, 0.35, 0.85);
  M.scopeLens.opacity = THREE.MathUtils.lerp(0.97, 0.1, k);
  M.scopeLens.userData.u.uAim.value = k;
}

// extruded side profile: pts = [[forward, up], ...] ; thickness along x
function ext(pts, thick, bevel = 0.003) {
  const s = new THREE.Shape();
  pts.forEach(([f, u], i) => (i ? s.lineTo(f, u) : s.moveTo(f, u)));
  const g = new THREE.ExtrudeGeometry(s, { depth: thick - bevel * 2, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 4 });
  g.translate(0, 0, -(thick - bevel * 2) / 2);
  g.rotateY(-Math.PI / 2);
  // 2D x maps directly to z (+z = rearward), 2D y to up
  const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 4, uv.getY(i) * 4);
  return g;
}
const rbox = (w, h, d, r = 0.004) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.1, h / 2.1, d / 2.1));
const cylz = (r, len, seg = 16, r2) => { const g = new THREE.CylinderGeometry(r2 ?? r, r, len, seg); g.rotateX(Math.PI / 2); return g; };

function part(group, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
  m.castShadow = false; m.receiveShadow = false;
  group.add(m);
  return m;
}

function rail(group, z0, z1, y, mat) {
  part(group, rbox(0.022, 0.008, z1 - z0, 0.002), mat, 0, y, (z0 + z1) / 2);
  for (let z = z0 + 0.005; z < z1; z += 0.01) part(group, new THREE.BoxGeometry(0.024, 0.004, 0.005), mat, 0, y + 0.005, z);
}

function hands(g, rightAt, leftAt, opts = {}) {
  // right hand on the pistol grip, left on the handguard. Each forearm is a separate object that
  // the weapon system aims from the wrist toward an off-screen elbow, so it bends at the wrist
  // instead of swinging rigidly with every hand rotation.
  const mkHand = (side, at) => {
    const h = new THREE.Group();
    h.position.copy(at.pos); h.rotation.copy(at.rot);
    part(h, rbox(0.03, 0.085, 0.095, 0.012), M.glove, 0, 0, 0);
    part(h, rbox(0.032, 0.08, 0.035, 0.012), M.glove, -side * 0.012, -0.005, -0.055);
    part(h, new THREE.CapsuleGeometry(0.011, 0.04, 3, 6), M.glove, -side * 0.02, 0.035, -0.035, 1.0, 0, side * 0.6);
    part(h, new THREE.CylinderGeometry(0.036, 0.036, 0.035, 10), M.glove, 0, -0.012, 0.045, Math.PI / 2 - 0.15, 0, 0);
    g.add(h);
    // forearm sleeve: local +z runs from the wrist (z = 0) toward the elbow
    const arm = new THREE.Group();
    const sleeve = new THREE.CylinderGeometry(0.045, 0.036, 0.46, 12); sleeve.rotateX(Math.PI / 2); sleeve.translate(0, 0, 0.23);
    part(arm, sleeve, M.sleeve, 0, 0, 0);
    g.add(arm);
    h.userData.arm = arm;
    h.userData.wrist = new THREE.Vector3(0, -0.015, 0.05);
    return h;
  };
  g.userData.rightHand = mkHand(1, rightAt);
  g.userData.leftHand = mkHand(-1, leftAt);
  if (opts.noLeft) { g.userData.leftHand.visible = false; g.userData.leftHand.userData.arm.visible = false; }
}

// a loose item (round / shell / belt) the support hand carries while reloading; hidden unless animated
function prop(g, name, build) {
  const o = new THREE.Group(); build(o); o.visible = false; g.add(o); g.userData[name] = o; return o;
}

function socket(g, name, x, y, z) { const o = new THREE.Object3D(); o.position.set(x, y, z); g.add(o); g.userData[name] = o; return o; }

function flashMesh(g, at) {
  const f = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 0.11), M.flash);
    p.rotation.z = (i / 3) * Math.PI; p.rotation.y = i === 0 ? 0 : Math.PI / 2 * (i === 1 ? 1 : 0);
    f.add(p);
  }
  const star = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 0.2), M.flash); star.rotation.x = Math.PI / 2; f.add(star);
  f.position.copy(at.position);
  f.visible = false;
  g.add(f);
  g.userData.flash = f;
}

function holoSight(g, z, y) {
  part(g, rbox(0.034, 0.016, 0.075, 0.003), M.polymer, 0, y + 0.008, z);
  part(g, rbox(0.006, 0.042, 0.05, 0.002), M.polymer, 0.019, y + 0.035, z - 0.005);
  part(g, rbox(0.006, 0.042, 0.05, 0.002), M.polymer, -0.019, y + 0.035, z - 0.005);
  part(g, rbox(0.044, 0.006, 0.05, 0.002), M.polymer, 0, y + 0.058, z - 0.005);
  part(g, new THREE.PlaneGeometry(0.032, 0.034), M.lens, 0, y + 0.036, z - 0.02);
  // reticle: 65 MOA ring + 1 MOA dot, rendered on the glass
  const ring = part(g, new THREE.RingGeometry(0.0062, 0.0071, 32), M.reticle, 0, y + 0.036, z - 0.019);
  const dot = part(g, new THREE.CircleGeometry(0.0009, 10), M.reticle, 0, y + 0.036, z - 0.019);
  ring.renderOrder = dot.renderOrder = 20;
  g.userData.sight = new THREE.Vector3(0, y + 0.036, z + 0.03);
  g.userData.reticle = [ring, dot];
}

function lpvo(g, z0, z1, y, big = false) {
  const r = big ? 0.018 : 0.015, rb = big ? 0.027 : 0.022;
  // open-ended tubes (no end caps) so you can actually look down the optic when aiming
  const tube = (rt, len, seg, rb2) => { const t = new THREE.CylinderGeometry(rb2 ?? rt, rt, len, seg, 1, true); t.rotateX(Math.PI / 2); return t; };
  part(g, tube(r, z1 - z0 - 0.08, 20), M.polymer, 0, y, (z0 + z1) / 2);
  part(g, tube(rb, 0.05, 24, r * 1.05), M.polymer, 0, y, z0 + 0.025);
  part(g, tube(rb * 0.95, 0.045, 24, r * 1.1), M.polymer, 0, y, z1 - 0.022);
  // elevation turret: a vertical drum on top (it used to lie along the bore and showed as a disc over the sight picture)
  part(g, new THREE.CylinderGeometry(0.0105, 0.0105, 0.014, 16), M.polymer, 0.0, y + r + 0.006, (z0 + z1) / 2 - 0.01);
  part(g, new THREE.CylinderGeometry(0.0112, 0.0112, 0.004, 24), M.metal, 0.0, y + r + 0.0015, (z0 + z1) / 2 - 0.01);
  part(g, cylz(0.011, 0.02, 12), M.polymer, r + 0.008, y, (z0 + z1) / 2 - 0.01, 0, Math.PI / 2, 0);
  // rings
  for (const zz of [z0 + 0.07, z1 - 0.07]) part(g, rbox(0.03, 0.02, 0.016, 0.003), M.metal, 0, y - r - 0.004, zz);
  // objective (front) and ocular (rear) glass, set slightly into the bells
  const fl = part(g, new THREE.CircleGeometry(rb * 0.85, 32), M.scopeLens, 0, y, z0 + 0.004, 0, Math.PI, 0);
  const rl = part(g, new THREE.CircleGeometry(rb * 0.85, 32), M.scopeLens, 0, y, z1 - 0.003);
  fl.renderOrder = rl.renderOrder = 5;
  // fine reticle at the eyepiece (~0.16 m from the eye: 0.00015 m ~ 1 px): 3 px dot + thin crosshair arms with a centre gap
  const ap = rb * 0.85;
  const dot = part(g, new THREE.CircleGeometry(0.00022, 10), M.reticle, 0, y, z1 - 0.004);
  const lineMat = new THREE.MeshBasicMaterial({ color: 0x050505, transparent: true, opacity: 0.9, depthTest: false });
  const T = 0.00018, G0 = 0.0022, G1 = 0.014, L = G1 - G0, C = (G0 + G1) / 2;
  const z = z1 - 0.005;
  const arms = [
    part(g, new THREE.PlaneGeometry(L, T), lineMat, C, y, z), part(g, new THREE.PlaneGeometry(L, T), lineMat, -C, y, z),
    part(g, new THREE.PlaneGeometry(T, L), lineMat, 0, y + C, z), part(g, new THREE.PlaneGeometry(T, L), lineMat, 0, y - C, z),
  ];
  // scope shadow: the dark, soft-edged rim of the field of view (it slides with sway, like a real eye box)
  const shadow = part(g, new THREE.CircleGeometry(ap * 1.02, 48), new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: { uR: { value: ap * 1.02 } },
    vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform float uR; varying vec2 vP; void main(){ float r = length(vP) / uR; gl_FragColor = vec4(0.0, 0.0, 0.0, smoothstep(0.78, 0.98, r) * 0.96); }',
  }), 0, y, z1 - 0.0025);
  shadow.renderOrder = 19;
  // depth portal: an invisible disc over the ocular, drawn first, so nothing of the gun in front of the eyepiece
  // (turrets, objective bell, mount) can draw inside the field of view; only the world shows through the glass
  const portal = part(g, new THREE.CircleGeometry(ap, 48), new THREE.MeshBasicMaterial({ colorWrite: false }), 0, y, z1 - 0.0025);
  portal.renderOrder = -10;
  [dot, ...arms].forEach(m => { m.renderOrder = 20; });
  g.userData.sight = new THREE.Vector3(0, y, z1 + 0.045);
  g.userData.reticle = [dot, ...arms, shadow, portal];
  g.userData.ocular = { center: new THREE.Vector3(0, y, z1 - 0.0025), r: ap };
}

function ar15(g, opts) {
  const furn = opts.furniture || M.polymer;
  // upper + lower receiver
  part(g, rbox(0.034, 0.05, 0.2, 0.004), M.metal, 0, 0.05, 0.02);
  part(g, ext([[-0.06, -0.035], [0.08, -0.035], [0.1, 0.0], [0.1, 0.025], [-0.06, 0.025]], 0.031), M.metal, 0, 0, 0.0);
  rail(g, -0.07, 0.12, 0.079, M.metal);
  // magwell + magazine
  part(g, rbox(0.03, 0.05, 0.055, 0.003), M.metal, 0, -0.04, -0.035);
  const mag = new THREE.Group(); mag.position.set(0, -0.06, -0.035);
  part(mag, ext([[0.03, 0.02], [-0.03, 0.02], [-0.036, -0.05], [-0.05, -0.14], [0.008, -0.155], [0.022, -0.06]], 0.026, 0.002), opts.magMat || M.polymer, 0, 0, 0);
  g.add(mag); g.userData.mag = mag;
  // pistol grip
  part(g, ext([[0.035, -0.02], [0.07, -0.02], [0.105, -0.13], [0.068, -0.135], [0.04, -0.06]], 0.03, 0.004), furn, 0, 0, 0);
  // trigger guard + trigger
  part(g, rbox(0.006, 0.005, 0.06, 0.002), M.metal, 0, -0.058, 0.035);
  part(g, rbox(0.004, 0.022, 0.006, 0.001), M.metal, 0, -0.045, 0.035, 0.3);
  // bolt catch (left side, behind the magwell): the palm slaps it on an empty reload
  const bc = new THREE.Group(); bc.position.set(-0.0165, -0.004, -0.002);
  part(bc, rbox(0.004, 0.016, 0.022, 0.0015), M.metal, 0, 0, 0);
  g.add(bc); g.userData.boltCatch = bc;
  // charging handle, forward assist, ejection port
  const charge = new THREE.Group(); charge.position.set(0, 0.07, 0.115);
  part(charge, rbox(0.04, 0.008, 0.02, 0.002), M.metal, 0, 0, 0);
  g.add(charge); g.userData.charge = charge;
  part(g, cylz(0.007, 0.03, 8), M.metal, 0.019, 0.06, 0.07, 0.4, 0, 0);
  part(g, rbox(0.002, 0.018, 0.05, 0.001), M.metal, 0.0175, 0.048, 0.0);
  socket(g, 'eject', 0.02, 0.05, 0.0);
  // buffer tube + stock
  part(g, cylz(0.015, 0.2, 12), M.metal, 0, 0.045, 0.22);
  part(g, ext([[0.19, 0.065], [0.33, 0.065], [0.335, -0.075], [0.3, -0.075], [0.19, 0.01]], 0.04, 0.005), furn, 0, 0.0, 0);
  // handguard
  const hgLen = opts.hg;
  part(g, rbox(0.05, 0.058, hgLen, 0.012), furn === M.polymer ? M.polymer : furn, 0, 0.045, -0.08 - hgLen / 2);
  for (let k = 0; k < Math.floor(hgLen / 0.045); k++) {
    for (const s of [-1, 1]) part(g, rbox(0.002, 0.012, 0.03, 0.001), M.polymer, s * 0.0255, 0.04, -0.105 - k * 0.045);
  }
  rail(g, -0.08 - hgLen, -0.08, 0.079, M.metal);
  // barrel + muzzle
  const bz = -0.08 - hgLen;
  part(g, cylz(0.0085, opts.barrel, 12), M.metal, 0, 0.045, bz - opts.barrel / 2);
  let muz = bz - opts.barrel;
  if (opts.suppressor) {
    part(g, cylz(0.019, 0.17, 20), M.metal, 0, 0.045, muz - 0.08);
    part(g, cylz(0.02, 0.012, 20), M.polymer, 0, 0.045, muz - 0.005);
    muz -= 0.17;
  } else {
    part(g, cylz(0.011, 0.05, 10), M.metal, 0, 0.045, muz - 0.025);
    muz -= 0.05;
  }
  socket(g, 'muzzle', 0, 0.045, muz - 0.01);
  if (opts.foregrip) part(g, ext([[0, 0], [0.06, 0], [0.04, -0.06], [-0.005, -0.06]], 0.028, 0.004), M.polymer, 0, 0.016, -0.24);
}

export function buildWeaponModel(kind) {
  const g = new THREE.Group();
  g.userData.kind = kind;
  const R = (x, y, z, rx = 0, ry = 0, rz = 0) => ({ pos: new THREE.Vector3(x, y, z), rot: new THREE.Euler(rx, ry, rz) });
  if (kind === 'mk18') {
    ar15(g, { hg: 0.2, barrel: 0.06, suppressor: true, furniture: M.fde, magMat: M.polymer });
    holoSight(g, 0.02, 0.083);
    hands(g, R(0.0, -0.065, 0.075, 0.25, 0, 0), R(-0.02, 0.005, -0.21, 0.1, 0.25, -0.5));
  } else if (kind === 'm4') {
    ar15(g, { hg: 0.3, barrel: 0.12, foregrip: true });
    lpvo(g, -0.06, 0.18, 0.118);
    hands(g, R(0.0, -0.065, 0.075, 0.25, 0, 0), R(-0.005, -0.025, -0.23, 0.6, 0.0, -0.2));
  } else if (kind === 'm24') {
    // full-length polymer stock (OD)
    part(g, ext([[-0.6, 0.025], [0.42, 0.02], [0.43, -0.09], [0.3, -0.07], [0.15, -0.04], [0.11, -0.1], [0.07, -0.1], [0.05, -0.035], [-0.6, -0.02]], 0.045, 0.008), M.od, 0, 0, 0);
    part(g, cylz(0.017, 0.23, 14), M.metal, 0, 0.04, 0.0);
    part(g, cylz(0.0105, 0.52, 14, 0.0085), M.metal, 0, 0.042, -0.37);
    socket(g, 'muzzle', 0, 0.042, -0.64);
    const bolt = new THREE.Group(); bolt.position.set(0.012, 0.045, 0.07);
    part(bolt, cylz(0.004, 0.05, 8), M.metal, 0.025, 0, 0, 0, Math.PI / 2, 0);
    part(bolt, new THREE.SphereGeometry(0.009, 10, 8), M.metal, 0.05, -0.005, 0);
    g.add(bolt); g.userData.bolt = bolt;
    const mag = new THREE.Group(); mag.position.set(0, -0.02, -0.02);
    part(mag, rbox(0.024, 0.04, 0.07, 0.003), M.metal, 0, 0, 0);
    g.add(mag); g.userData.mag = mag;
    socket(g, 'eject', 0.02, 0.05, 0.0);
    lpvo(g, -0.12, 0.17, 0.1, true);
    hands(g, R(0.0, -0.06, 0.1, 0.35, 0, 0), R(-0.02, -0.01, -0.25, 0.3, 0.1, -0.5));
    prop(g, 'round', o => {
      part(o, cylz(0.0047, 0.05, 10), M.brass, 0, 0, 0.012);
      part(o, cylz(0.0001, 0.026, 10, 0.0042), M.metal, 0, 0, -0.026);
    });
  } else if (kind === 'm249') {
    part(g, rbox(0.06, 0.085, 0.3, 0.008), M.metal, 0, 0.03, 0.03);
    // feed tray + top cover, hinged at the front so the rear lifts toward the shooter
    part(g, rbox(0.05, 0.006, 0.12, 0.002), M.metal, 0, 0.074, 0.06);
    const cover = new THREE.Group(); cover.position.set(0, 0.078, -0.04);
    part(cover, rbox(0.062, 0.025, 0.2, 0.006), M.metal, 0, 0, 0.1);
    part(cover, rbox(0.02, 0.012, 0.014, 0.003), M.metal, 0, 0.0, 0.205);
    g.add(cover); g.userData.cover = cover;
    part(g, cylz(0.014, 0.42, 14), M.metal, 0, 0.04, -0.33);
    part(g, rbox(0.05, 0.04, 0.24, 0.006), M.polymer, 0, 0.0, -0.21);
    part(g, rbox(0.004, 0.05, 0.005, 0.001), M.metal, 0, 0.08, -0.5);
    part(g, ext([[-0.06, 0.08], [0.06, 0.08], [0.08, 0.1], [-0.08, 0.1]], 0.012, 0.002), M.metal, 0, 0.0, -0.18);
    socket(g, 'muzzle', 0, 0.04, -0.58);
    part(g, cylz(0.016, 0.06, 10), M.metal, 0, 0.04, -0.55);
    // bipod folded
    for (const s of [-1, 1]) part(g, cylz(0.005, 0.2, 6), M.metal, s * 0.012, 0.012, -0.42);
    // ammo pouch (box) + belt
    const mag = new THREE.Group(); mag.position.set(-0.055, -0.035, 0.0);
    part(mag, rbox(0.075, 0.12, 0.11, 0.015), M.od, 0, -0.03, 0);
    g.add(mag); g.userData.mag = mag;
    // belt: linked rounds point forward (parallel to the bore), side by side, entering the tray from the left
    const belt = new THREE.Group(); belt.position.set(0, 0.072, 0.05); g.add(belt); g.userData.belt = belt;
    for (let i = 0; i < 8; i++) {
      const x = -0.082 + i * 0.0115, droop = Math.max(0, 3 - i), y = 0.004 - droop * droop * 0.006;
      part(belt, cylz(0.0046, 0.042, 8), M.brass, x, y, 0.004);
      part(belt, cylz(0.0001, 0.014, 8, 0.0042), M.metal, x, y, -0.024);
      part(belt, rbox(0.0105, 0.004, 0.026, 0.001), M.metal, x, y + 0.004, 0.006);
    }
    part(g, ext([[0.05, -0.0], [0.09, -0.0], [0.12, -0.12], [0.085, -0.125], [0.06, -0.05]], 0.032, 0.004), M.polymer, 0, -0.01, 0);
    part(g, ext([[0.18, 0.06], [0.36, 0.05], [0.37, -0.08], [0.33, -0.08], [0.2, -0.03]], 0.05, 0.006), M.polymer, 0, 0.0, 0);
    socket(g, 'eject', 0.02, -0.02, 0.05);
    for (const sx of [-1, 1]) part(g, rbox(0.004, 0.02, 0.01, 0.001), M.metal, sx * 0.008, 0.1, 0.12);
    g.userData.sight = new THREE.Vector3(0, 0.105, 0.17);
    hands(g, R(0.0, -0.07, 0.09, 0.3, 0, 0), R(-0.03, -0.015, -0.22, 0.4, 0.2, -0.6));
  } else if (kind === 'benelli') {
    part(g, rbox(0.036, 0.06, 0.22, 0.006), M.polymer, 0, 0.035, 0.03);
    part(g, cylz(0.011, 0.47, 14), M.metal, 0, 0.055, -0.31);
    part(g, cylz(0.012, 0.4, 14), M.metal, 0, 0.025, -0.27);
    part(g, rbox(0.04, 0.04, 0.2, 0.01), M.polymer, 0, 0.03, -0.2);
    part(g, rbox(0.004, 0.01, 0.004, 0.001), M.metal, 0, 0.07, -0.53);
    socket(g, 'muzzle', 0, 0.055, -0.55);
    part(g, ext([[0.06, 0.0], [0.1, 0.0], [0.13, -0.12], [0.095, -0.125], [0.07, -0.05]], 0.032, 0.004), M.polymer, 0, -0.005, 0);
    part(g, ext([[0.15, 0.06], [0.36, 0.05], [0.37, -0.08], [0.33, -0.085], [0.16, -0.02]], 0.045, 0.006), M.polymer, 0, 0.0, 0);
    part(g, new THREE.TorusGeometry(0.008, 0.0025, 6, 16), M.metal, 0, 0.087, 0.11);
    part(g, rbox(0.022, 0.012, 0.02, 0.002), M.metal, 0, 0.072, 0.11);
    socket(g, 'eject', 0.02, 0.04, 0.0);
    // loading port under the receiver, forward of the trigger guard
    part(g, rbox(0.024, 0.004, 0.07, 0.0015), M.metal, 0, 0.004, 0.02);
    const hull = patchMaterial(new THREE.MeshStandardMaterial({ color: 0x9a1a10, roughness: 0.5 }), { fog: false, key: 'vmshell' });
    g.userData.sight = new THREE.Vector3(0, 0.087, 0.15);
    hands(g, R(0.0, -0.07, 0.09, 0.3, 0, 0), R(-0.005, -0.01, -0.22, 0.4, 0.1, -0.3));
    prop(g, 'shell', o => {
      part(o, cylz(0.0098, 0.052, 12), hull, 0, 0, -0.006);
      part(o, cylz(0.0102, 0.016, 12), M.brass, 0, 0, 0.026);
    });
  } else {
    // pistols
    const frameMat = kind === 'pistolTan' ? M.fde : M.polymer;
    const slide = new THREE.Group(); slide.position.set(0, 0.075, -0.07);
    part(slide, rbox(0.028, 0.032, 0.185, 0.005), M.metal, 0, 0, 0);
    for (let i = 0; i < 6; i++) part(slide, new THREE.BoxGeometry(0.03, 0.022, 0.002), M.polymer, 0, 0, 0.06 + i * 0.005);
    part(slide, rbox(0.006, 0.008, 0.006, 0.001), M.metal, 0, 0.019, -0.085);
    part(slide, rbox(0.02, 0.008, 0.007, 0.001), M.metal, 0, 0.019, 0.085);
    g.add(slide); g.userData.bolt = slide;
    part(g, rbox(0.028, 0.03, 0.16, 0.004), frameMat, 0, 0.047, -0.065);
    part(g, ext([[0.01, 0.04], [0.06, 0.04], [0.085, -0.075], [0.04, -0.085], [0.015, -0.01]], 0.03, 0.005), frameMat, 0, 0, 0);
    part(g, rbox(0.006, 0.005, 0.05, 0.002), frameMat, 0, 0.012, -0.03);
    socket(g, 'muzzle', 0, 0.075, -0.17);
    socket(g, 'eject', 0.016, 0.085, -0.04);
    const mag = new THREE.Group(); mag.position.set(0, -0.08, 0.055); g.add(mag); g.userData.mag = mag;
    part(mag, rbox(0.03, 0.012, 0.045, 0.003), frameMat, 0, 0, 0);
    // mag body: hidden inside the grip when seated, visible while it drops / is inserted
    part(mag, rbox(0.022, 0.11, 0.034, 0.003), M.metal, 0, 0.058, -0.016, -0.32, 0, 0);
    g.userData.sight = new THREE.Vector3(0, 0.097, 0.03);
    hands(g, R(0.0, -0.03, 0.05, 0.25, 0, 0), R(0.015, -0.04, 0.04, 0.3, -0.5, 0.6));
  }
  flashMesh(g, g.userData.muzzle);
  const ud = g.userData;
  // second copy of the magazine: the spent one falling away while the hand fetches a fresh one
  if (ud.mag && kind !== 'm24' && kind !== 'benelli') { ud.magDrop = ud.mag.clone(); ud.magDrop.visible = false; g.add(ud.magDrop); }
  // rest pose of every animated part, so reload animations can always return exactly to it
  ud.rest = ['mag', 'leftHand', 'rightHand', 'bolt', 'cover', 'charge', 'belt', 'boltCatch'].filter(k => ud[k]).map(k => [ud[k], ud[k].position.clone(), ud[k].quaternion.clone()]);
  g.traverse(o => { if (o.isMesh) { o.frustumCulled = false; } });
  return g;
}

// third-person rifle for enemies (cheap)
export function buildEnemyRifle(mats) {
  const g = new THREE.Group();
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; };
  add(new THREE.BoxGeometry(0.05, 0.08, 0.42), mats.metal, 0, 0, 0);
  add(new THREE.BoxGeometry(0.03, 0.03, 0.42), mats.metal, 0, 0.015, -0.4);
  add(new THREE.BoxGeometry(0.04, 0.16, 0.06), mats.metal, 0, -0.1, -0.05);
  add(new THREE.BoxGeometry(0.04, 0.09, 0.22), mats.wood || mats.metal, 0, -0.02, 0.28);
  return g;
}
