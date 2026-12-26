// Procedural first-person weapon models with sockets (muzzle, ejection port, sight, magazine, bolt).
// Convention: -z is forward (barrel), +y up, origin near the trigger.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { patchMaterial } from '../render/shared.js';
import { engraving, stamp, finishUV, wornFinish } from './finishes.js';

let M = null;
export function initWeaponMaterials(tex) {
  const poly = tex.get('polymer', 512),
    gm = tex.get('phosphate', 1024),
    fde = tex.get('fde', 512),
    camo = tex.get('camo', 512);
  const mk = (set, extra, key) =>
    patchMaterial(
      new THREE.MeshStandardMaterial({ map: set.map, normalMap: set.normalMap, roughnessMap: set.orm, metalnessMap: set.orm, roughness: 1, metalness: 1, ...extra }),
      { fog: false, wet: 1, key: 'vm' + key },
    );
  M = {
    white: new THREE.MeshBasicMaterial({ color: 0xf2f1dc }),
    ink: engraving(),
    tanGrip: mk(tex.get('checkering', 512), { color: new THREE.Color(5.1, 3.2, 1.65) }, 'tanGrip'),
    grip: mk(tex.get('checkering', 512), {}, 'grip'),
    bronze: mk(gm, { color: 0xffc289, metalness: 0.64 }, 'bronze'),
    coyote: mk(fde, { color: 0xe4d1b7, roughness: 0.83 }, 'coat'),
    polymer: mk(poly, { normalScale: new THREE.Vector2(0.28, 0.28), color: 0xe2e4ea }, 'poly'),
    metal: mk(gm, {}, 'metal'),
    fde: mk(fde, {}, 'fde'),
    od: mk(fde, { color: 0x89925e }, 'od'),
    glove: mk(tex.get('leather', 512), { color: 0x736754, normalScale: new THREE.Vector2(0.45, 0.45), metalness: 0 }, 'glove'),
    sleeve: mk(camo, { metalness: 0, color: 0xaaaaaa }, 'sleeve'),
    brass: patchMaterial(new THREE.MeshStandardMaterial({ color: 0x98733a, metalness: 0.68, roughness: 0.64 }), { fog: false, key: 'vmbrass' }),
    lens: new THREE.MeshPhysicalMaterial({
      color: 0x2a3a30,
      metalness: 0,
      roughness: 0.02,
      transparent: true,
      opacity: 0.22,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      iridescence: 0.35,
      iridescenceIOR: 1.4,
      envMapIntensity: 1.6,
      depthWrite: false,
    }),
    scopeLens: makeScopeLens(),
    reticle: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 0.12, 0.06), transparent: true, depthTest: false }),
    slide: mk(gm, { roughness: 1.22, color: 0xb4b8c0 }, 'slide'), // nDLC: matt, or a flat slide top mirrors the sun
    steel: patchMaterial(new THREE.MeshStandardMaterial({ color: 0x8d9094, metalness: 1, roughness: 0.42 }), { fog: false, wet: 1, key: 'vmsteel' }),
    dark: new THREE.MeshBasicMaterial({ color: 0x020202 }), // bores and slots
    tritium: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.16, 0.95, 0.34) }),
    flash: new THREE.MeshBasicMaterial({ map: flashMap(), color: new THREE.Color(14, 7, 2.2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  };
  for (const material of [M.slide, M.metal, M.bronze, M.coyote]) wornFinish(material);
  return M;
}

// Coated optic glass for magnified optics. At the hip a real scope's glass reads as a solid, dark, coated lens:
// fresnel reflections, a green / magenta coating sheen, faint rings from the internal lens elements and the small
// bright exit pupil that slides across it as your eye moves. It only becomes a window once your eye is behind it,
// so opacity follows aim-down-sights (setScopeAim) instead of leaving the tube see-through.
function makeScopeLens() {
  const m = new THREE.MeshPhysicalMaterial({
    color: 0x0b0e11,
    metalness: 0,
    roughness: 0.03,
    transparent: true,
    opacity: 0.97,
    clearcoat: 1,
    clearcoatRoughness: 0.02,
    iridescence: 0.12,
    iridescenceIOR: 1.4,
    iridescenceThicknessRange: [300, 420],
    envMapIntensity: 1.8,
    depthWrite: false,
  });
  const u = { uAim: { value: 0 }, uPupil: { value: new THREE.Color(0.34, 0.42, 0.5) } };
  m.userData.u = u;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLensUv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvLensUv = uv;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vLensUv; uniform float uAim; uniform vec3 uPupil;').replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
        {
          vec2 p = (vLensUv - 0.5) * 2.0; float r = length(p);
          vec3 Vv = normalize(vViewPosition);
          float pupil = smoothstep(0.28, 0.1, length(p + Vv.xy * 1.6));            // exit pupil drifts with the eye
          float rings = smoothstep(0.03, 0.0, abs(r - 0.55)) * 0.5 + smoothstep(0.025, 0.0, abs(r - 0.8)) * 0.3;
          float edge = smoothstep(0.7, 1.0, r);
          vec3 coat = vec3(0.045, 0.05, 0.06);                                      // neutral, faintly cool multi-coat sheen
          totalEmissiveRadiance += (uPupil * pupil * 0.3 + coat * (0.25 + rings) * (1.0 - edge * 0.7)) * (1.0 - uAim);
        }`,
    );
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
function ext(pts, thick, bevel, seg, offset) {
  // bevel grows the outline unless offset takes it back
  const s = new THREE.Shape();
  pts.forEach(([f, u], i) => (i ? s.lineTo(f, u) : s.moveTo(f, u)));
  const g = new THREE.ExtrudeGeometry(s, {
    depth: thick - bevel * 2,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: offset,
    bevelSegments: seg,
    curveSegments: 4,
  });
  g.translate(0, 0, -(thick - bevel * 2) / 2);
  g.rotateY(-Math.PI / 2);
  // 2D x maps directly to z (+z = rearward), 2D y to up
  return g;
}
const cylz = (r, len, seg = 16, r2) => {
  const g = new THREE.CylinderGeometry(r2 ?? r, r, len, seg);
  g.rotateX(Math.PI / 2);
  return g;
};

function part(group, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = false;
  m.receiveShadow = false;
  group.add(m);
  return m;
}

// many small parts, one draw per material: `add` places a geometry, `done` merges them into `group`
function batch(group) {
  const by = new Map(),
    m = new THREE.Matrix4(),
    e = new THREE.Euler(),
    q = new THREE.Quaternion(),
    one = new THREE.Vector3(1, 1, 1);
  const add = (geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    g.morphAttributes = {};
    g.clearGroups();
    g.applyMatrix4(m.compose(new THREE.Vector3(x, y, z), q.setFromEuler(e.set(rx, ry, rz)), one));
    if (!by.has(mat)) by.set(mat, []);
    by.get(mat).push(g);
  };
  return {
    add,
    done: () => {
      for (const [mat, list] of by) part(group, mergeGeometries(list), mat);
    },
  };
}
// a cross-section [[x, y], ...] (counter-clockwise from behind) run along the barrel from z0 (front) to z1
function prism(pts, z0, z1, bevel = 0) {
  const s = new THREE.Shape();
  pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  const g = new THREE.ExtrudeGeometry(s, {
    depth: z1 - z0 - bevel * 2,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 1,
  });
  g.translate(0, 0, z0 + bevel);
  return g;
}

// Dimensions here are mm, +z toward the shoulder. Each moving assembly owns its batches.
const halfPi = Math.PI / 2;
function kit(group) {
  const b = batch(group);
  function put(mat, geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    geo.scale(0.001, 0.001, 0.001);
    if (mat.map && mat !== M.ink && !geo.index) finishUV(geo, mat === M.grip || mat === M.tanGrip ? 0.055 : 0.115);
    b.add(geo, mat, x * 0.001, y * 0.001, z * 0.001, rx, ry, rz);
  }
  const box = (m, w, h, d, x, y, z, r = 0.6, ...rot) =>
    put(m, r ? new RoundedBoxGeometry(w, h, d, 1, Math.min(r, w * 0.45, h * 0.45, d * 0.45)) : new THREE.BoxGeometry(w, h, d), x, y, z, ...rot);
  const drum = (m, r, l, x, y, z, ry = 0, rx = 0, r2 = r, n = 24) => put(m, cylz(r, l, n, r2), x, y, z, rx, ry);
  const side = (m, w, pts, r = 0.8, x = 0) => put(m, ext(pts, w, r, 2, -r), x);
  const label = (id, w, h, x, y, z, ry = -halfPi, rx = 0) => put(M.ink, stamp(id, w, h), x, y, z, rx, ry);
  const pin = (x, y, z, r = 2.6) => {
    const s = Math.sign(x);
    drum(M.dark, r + 0.4, 1, x, y, z, halfPi);
    drum(M.slide, r, 1.4, x + s * 0.35, y, z, halfPi);
    drum(M.dark, r * 0.49, 0.35, x + s * 1.03, y, z, halfPi, 0, r * 0.49, 6);
  };
  return { put, box, drum, side, label, pin, done: b.done };
}

function assembly(g, key, x = 0, y = 0, z = 0) {
  const o = new THREE.Group();
  o.position.set(x / 1000, y / 1000, z / 1000);
  g.add(o);
  g.userData[key] = o;
  return kit(o);
}

// G19 Gen5 FS profile traced against Glock's dimension plate (185 x 128,
// 174 mm slide). SIG M17 has a separate optic cover; M9A3 has an open bridge.
function pistolBody(g, kind) {
  const sig = kind === 'pistolTan',
    ber = kind === 'm9a3',
    glock = !sig && !ber;
  const frame = glock ? M.polymer : M.fde,
    coat = glock ? M.slide : M.coyote;
  const F = kit(g),
    S = assembly(g, 'bolt'),
    barrel = assembly(g, 'barrel');
  const nose = ber ? -161 : sig ? -169 : -151,
    rear = ber ? 27 : sig ? 26 : 23;
  const w = glock ? 12.75 : 14,
    low = glock ? 69 : 65,
    top = 91,
    sight = 96;
  const port = sig ? -83 : -76,
    breech = -42;
  // Separate side lands leave a continuous crown over the grasping grooves.
  function solid(a, b, base = low, bevel = 0.55) {
    const t = glock ? 10.8 : 8,
      shoulder = glock ? 88 : 84;
    S.put(
      coat,
      prism(
        [
          [-w, base],
          [w, base],
          [w, shoulder],
          [t, top],
          [-t, top],
          [-w, shoulder],
        ],
        a,
        b,
        bevel,
      ),
    );
  }
  function grooves(a, b, count) {
    const step = (b - a) / count;
    S.put(
      coat,
      prism(
        [
          [-w + 1, low],
          [w - 1, low],
          [w - 1, 86],
          [-w + 1, 86],
        ],
        a,
        b,
      ),
    );
    solid(a, b, 83.8, 0);
    for (const s of [-1, 1]) S.box(M.metal, 0.4, 14, b - a, s * (w - 1), low + 7, (a + b) / 2, 0.15);
    for (let i = 0; i < count; i++) for (const s of [-1, 1]) S.box(coat, 1.35, 16, step * 0.56, s * (w - 0.675), low + 8, a + (i + 0.5) * step, 0.19, sig ? 0.105 : 0);
  }
  if (ber) {
    solid(nose, nose + 13);
    for (const s of [-1, 1]) S.box(coat, 5.4, 15, -50 - nose - 13, s * 11.3, 72.5, (nose + 13 - 50) / 2, 1.6);
    solid(-50, -11);
    barrel.drum(M.bronze, 7.8, 145, 0, 81, -108);
    barrel.drum(M.slide, 8.5, 14, 0, 81, -174);
    for (let i = 0; i < 6; i++) barrel.drum(M.metal, 8.8, 1, 0, 81, -179 + i * 2);
    const hammer = assembly(g, 'hammer', 0, 65, 26);
    hammer.put(M.metal, new THREE.TorusGeometry(5.6, 1.8, 8, 24), 0, 17, 2, 0, halfPi);
    hammer.box(M.metal, 9, 15, 7, 0, 7, 1, 1, 0.15);
    hammer.done();
  } else {
    solid(nose, nose + 10, low, 1.8);
    grooves(nose + 10, nose + 38, sig ? 7 : 6);
    solid(nose + 38, port);
    S.put(
      coat,
      prism(
        [
          [-w, low],
          [w, low],
          [w, 74],
          [-6, 74],
          [-6, top],
          [-10, top],
          [-w, 86],
        ],
        port,
        breech,
      ),
    );
    solid(breech, -11);
    barrel.box(M.metal, 16, 15, breech - port - 1, 2, 82.6, (port + breech) / 2, 0.9);
    barrel.label(18, 10, 3, 2, 90.2, -62, 0, -halfPi);
    barrel.drum(M.metal, 7, port - nose, 0, 80, (nose + port) / 2);
    F.drum(M.polymer, 4, 55, 0, 72, nose + 27.5);
    S.box(M.metal, 2, 5, 19, w, 80, -32);
    // Arched back plate and its recessed lower edge
    S.put(
      M.dark,
      prism(
        [
          [-10, 70],
          [10, 70],
          [10, 83],
          [7, 87],
          [-7, 87],
          [-10, 83],
        ],
        rear - 0.5,
        rear + 0.3,
      ),
    );
    S.put(
      M.polymer,
      prism(
        [
          [-9, 71],
          [-5, 71],
          [-5, 74],
          [5, 74],
          [5, 71],
          [9, 71],
          [9, 83],
          [6, 86],
          [-6, 86],
          [-9, 83],
        ],
        rear,
        rear + 1.4,
        0.45,
      ),
    );
    for (let i = 0; i < 7; i++) S.box(M.slide, 15, 0.38, 0.34, 0, 75 + i * 1.35, rear + 1.45, 0.12);
    if (sig) {
      S.box(M.bronze, 18, 2, 43, 0, 91, -2, 0.65);
      for (const s of [-1, 1]) S.drum(M.dark, 1.7, 0.45, s * 5, 92, -14, 0, halfPi);
    }
  }
  grooves(-11, 15, ber ? 11 : 7);
  solid(15, rear);
  S.label(ber ? 2 : sig ? 1 : 0, ber ? 34 : glock ? 34 : 47, 5, -w - 0.08, 78, ber ? -30 : glock ? -94 : -103);
  // Rear blade and front post travel with slide. Factory U outline on the Glock.
  const rz = rear - 8,
    fz = glock ? rz - 153 : nose + 10,
    gap = 2.45;
  S.put(
    M.polymer,
    prism(
      [
        [-10, 90],
        [10, 90],
        [10, 94],
        [8, 96],
        [gap, 96],
        [gap, 92.7],
        [-gap, 92.7],
        [-gap, 96],
        [-8, 96],
        [-10, 94],
      ],
      rz - 4,
      rz + 3,
      0.2,
    ),
  );
  S.box(M.polymer, 3.9, 5.5, 7, 0, sight - 2.75, fz, 0.18);
  S.drum(glock ? M.white : M.tritium, 1.16, 0.25, 0, 93.8, fz + 3.5);
  for (const s of [-1, 1]) {
    if (glock) S.box(M.white, 0.92, 4, 0.21, s * 3.55, 93.55, rz + 3, 0.05);
    else S.drum(M.tritium, 0.94, 0.22, s * 5.8, 94, rz + 3);
    if (ber) S.box(M.slide, 4, 5, 17, s * 15, 81, 15, 0.9, -0.15);
    if (sig) F.box(M.slide, 4, 5, 17, s * 15, 63, 12, 0.9, -0.15);
  }
  if (glock) S.box(M.white, 8, 0.95, 0.22, 0, 91.7, rz + 3, 0.04);
  S.done();
  g.userData.travel = ber ? 0.038 : sig ? 0.036 : 0.033;
  const muzzle = ber ? -181 : nose;
  barrel.drum(M.dark, 4.6, 0.4, 0, ber ? 81 : 80, muzzle);
  barrel.done();
  // The polymer dust cover steps up to the frame just ahead of the guard.
  F.side(
    frame,
    25,
    [
      [nose + 2, low - 0.3],
      [22, low - 0.3],
      [24, 57],
      [10, 47],
      [-34, 45],
      [-50, 52],
      [nose + 4, 54],
    ],
    1.6,
  );
  F.box(frame, 23, 5, 37, 0, 53, nose + 23, 1);
  for (let i = 0; i < (glock ? 1 : 3); i++) F.box(M.dark, 23.3, 3, 4, 0, 52, nose + 14 + i * 8, 0.25);
  const base = glock ? -24 : ber ? -36 : -38,
    heel = glock ? 34 : ber ? 35 : 34;
  if (ber) {
    F.side(
      frame,
      31,
      [
        [-46, 52],
        [19, 63],
        [35, 65],
        [33, 60],
        [9, 50],
        [12, 30],
        [30, -32],
        [-24, -36],
        [-36, 18],
      ],
      3,
    );
    F.box(M.metal, 4, 6, 25, -15, 60, -17, 0.8);
    F.pin(-15, 56, -65, 4.5);
  } else if (sig) {
    F.side(
      frame,
      30,
      [
        [-39, 50],
        [10, 60],
        [34, 66],
        [30, 60],
        [7, 51],
        [8, 35],
        [27, -14],
        [28, -34],
        [-20, -36],
      ],
      4,
    );
    F.box(M.slide, 6, 9, 20, -14, 57, -55, 2, -0.18);
    F.pin(-17, 58, -61, 4);
    F.box(M.slide, 4, 7, 16, -15, 59, -26, 1);
  }
  if (glock)
    F.side(
      frame,
      29,
      [
        [-47, 53],
        [7, 63],
        [26, 68],
        [26, 61],
        [20, 60],
        [15, 58],
        [11, 55],
        [9, 51],
        [9, 46],
        [11, 38],
        [16, 26],
        [heel - 4, -1],
        [heel, base + 12],
        [heel - 1, base + 5],
        [heel - 8, base + 1],
        [-22, base],
        [-25, base + 12],
        [-41, 29],
        [-49, 33],
      ],
      4.5,
    );
  // Flat-bottomed guard with undercut and forward hook, curved trigger and safety blade.
  F.side(
    frame,
    13,
    [
      [-100, 54],
      [-84, 54],
      [-88, 47],
      [-88, 39],
      [-87, 35],
      [-84, 32],
      [-81, 31],
      [-51, 31],
      [-47, 32],
      [-44, 35],
      [-41, 42],
      [-28, 42],
      [-29, 26],
      [-47, 27],
      glock ? [-95, 26] : [-85, 26],
      glock ? [-92, 35] : [-93, 32],
      [-92, 44],
      [-93, 48],
      [-96, 51],
    ],
    1.15,
  );
  const trigger = assembly(g, 'trigger', 0, 53, -58);
  trigger.side(
    M.polymer,
    7,
    [
      [-61, 53],
      [-54, 53],
      [-55, 44],
      [-57, 40],
      [-61, 36],
      [-67, 33],
      [-69, 35],
      [-64, 40],
    ],
    0.7,
  );
  if (glock) trigger.box(M.slide, 2, 13, 2, 0, 39, -65, 0.3, 0.64);
  trigger.done();
  for (const part of g.userData.trigger.children) part.position.set(0, -0.053, 0.058);
  for (const s of [-1, 1]) {
    const panel = ber
      ? [
          [-35, 34],
          [-5, 40],
          [3, 34],
          [25, base + 7],
          [-18, base + 5],
        ]
      : [
          [-32, 32],
          [-6, 36],
          [-2, 33],
          [22, base + 12],
          [20, base + 7],
          [-16, base + 6],
        ];
    F.side(ber ? M.bronze : sig ? M.tanGrip : M.grip, 2.2, panel, 0.55, s * (ber ? 16 : sig ? 15.4 : 14.4));
    F.pin(s * 13, 58, -60, 2.2);
    F.pin(s * 14.5, 42, 4, 1.7);
    F.box(M.metal, 2, 5, 12, s * 13.5, low - 4, -32, 0.7);
    F.box(M.slide, 2.4, 7, 4, s * 13, 62, -73, 0.45, -0.36);
    if (ber)
      for (const [y, z] of [
        [25, -12],
        [-17, 3],
      ])
        F.pin(s * 17, y, z, 3);
  }
  F.box(M.polymer, 3, 8, 12, -15, 37, -34, 0.65, -0.33);
  for (let i = 0; i < 6; i++) F.box(M.slide, 0.6, 6, 0.7, -16.5, 37, -38 + i * 1.6, 0.2, -0.33);
  if (glock) {
    F.side(
      frame,
      28,
      [
        [-24, -18],
        [32, -15],
        [32, -21],
        [26, -23],
        [-22, -24],
      ],
      1.8,
    );
    F.box(M.grip, 19, 43, 2, 0, 9, 23, 0.8, -0.44);
  }
  F.done();
  const mag = assembly(g, 'mag', 0, base - 2.9, 1);
  mag.box(frame, 29, 8, 46, 0, 0, 0, 1.7, -0.04);
  mag.box(frame, 27, 4, 42, 0, 5, 0, 1);
  mag.box(M.slide, 21, 78, 30, 0, 39, -10, 1.5, -0.27);
  for (let i = 0; i < 8; i++) mag.drum(M.dark, 1.45, 0.65, 0, 10 + i * 7, 13.4 - i * 1.94, 0, -0.27);
  mag.done();
  socket(g, 'muzzle', 0, 0.08, muzzle * 0.001);
  socket(g, 'eject', 0.016, 0.085, -0.034);
  g.userData.sight = new THREE.Vector3(0, 0.096, rz * 0.001);
}

// MIL rail with the undercut carried all the way through each lug.
function rail(k, a, b, y, mat) {
  k.box(mat, 16, 5, b - a, 0, y, (a + b) / 2, 0.5);
  for (let z = a + 5; z < b - 2; z += 10)
    k.put(
      mat,
      prism(
        [
          [-8, y + 2],
          [8, y + 2],
          [10.6, y + 4],
          [9, y + 6],
          [-9, y + 6],
          [-10.6, y + 4],
        ],
        z - 2.6,
        z + 2.6,
        0.22,
      ),
    );
}

// Hollow turned parts: inside wall and lip matter from behind the eyepiece.
function sleeve(k, m, r, bore, a, b, y) {
  const geo = new THREE.LatheGeometry(
    [
      [bore, a],
      [r - 0.6, a],
      [r, a + 0.6],
      [r, b - 0.6],
      [r - 0.6, b],
      [bore, b],
      [bore, a],
    ].map(([x, z]) => new THREE.Vector2(x, z)),
    48,
  );
  k.put(m, geo, 0, y, 0, halfPi);
}
function knurl(k, m, r, z, y, len, count = 36) {
  for (let i = 0; i < count; i++) {
    const a = (i * 2 * Math.PI) / count;
    k.box(m, 1.9, 1.4, len, -r * Math.sin(a), y + r * Math.cos(a), z, 0, 0, 0, a);
  }
}
function hands(g, rightAt, leftAt, opts = {}) {
  // right hand on the pistol grip, left on the handguard. Each forearm is a separate object that
  // the weapon system aims from the wrist toward an off-screen elbow, so it bends at the wrist
  // instead of swinging rigidly with every hand rotation.
  const mkHand = (side, at) => {
    const h = new THREE.Group();
    h.position.copy(at.pos);
    h.rotation.copy(at.rot);
    const k = kit(h);
    // Cupped palm, wrapped fingers with individual knuckle pads and a broad cuff.
    const palm = new THREE.SphereGeometry(1, 18, 12).scale(23, 41, 49);
    k.put(M.glove, palm, 0, -1, 0);
    k.box(M.glove, 33, 67, 45, 0, 0, -16, 14);
    if (side === 1) {
      // Fit the index pad to this weapon's trigger in hand space. Keep it
      // parented to the glove when the hand leaves the grip to cycle the M24.
      const finger = assembly(h, 'index', 8, 25, -19);
      const pad = g.userData.trigger.position.clone();
      pad.y -= 0.014;
      pad.z -= 0.013;
      pad.sub(h.position).applyQuaternion(h.quaternion.clone().invert()).sub(h.userData.index.position).multiplyScalar(1000);
      const joint = (a, b, r) => {
        const axis = b.clone().sub(a);
        const geo = new THREE.CapsuleGeometry(r, axis.length(), 3, 8);
        geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize()));
        const mid = a.clone().lerp(b, 0.5);
        finger.put(M.glove, geo, mid.x, mid.y, mid.z);
      };
      const knuckle = new THREE.Vector3(1, pad.y * 0.7, pad.z * 0.7);
      joint(new THREE.Vector3(), knuckle, 9);
      joint(knuckle, pad, 8.5);
      joint(pad, pad.clone().add(new THREE.Vector3(-12, -2, 4)), 8);
      finger.done();
    }
    for (let i = side === 1 ? 1 : 0; i < 4; i++) {
      const y = 27 - 18 * i,
        reach = i === 3 ? 48 : 58;
      const joint = (r, len, x, y, z, angle) => k.put(M.glove, new THREE.CapsuleGeometry(r, len, 3, 8), x, y, z, halfPi, 0, angle);
      joint(9, 26, 0, y, -35, side * 0.1);
      joint(8.7, 21, -side * 12, y, -reach, side * 1.08);
      joint(8.3, 13, -side * 31, y, -reach + 2, side * 2);
      k.box(M.polymer, 6, 14, 22, side * 15, y, -21, 2.5);
    }
    k.put(M.glove, new THREE.CapsuleGeometry(15, 37, 4, 10), -side * 12, 19, 9, 0.87, 0, side * 0.43);
    k.put(M.glove, new THREE.CapsuleGeometry(11, 39, 4, 10), -side * 18, 32, -17, 1.45, 0, -side * 0.1);
    k.drum(M.glove, 31, 35, 0, -11, 41, 0, -0.12, 34);
    k.drum(M.polymer, 35, 17, 0, -9, 54, 0, -0.12, 36);
    for (const z of [46, 59]) k.drum(M.glove, 36, 2, 0, -9, z, 0, -0.12, 36);
    k.box(M.glove, 8, 27, 17, side * 33, -9, 54, 2);
    k.done();
    g.add(h);
    // forearm sleeve: local +z runs from the wrist (z = 0) toward the elbow
    const arm = new THREE.Group();
    const sleeve = new THREE.CylinderGeometry(0.045, 0.036, 0.46, 12);
    sleeve.rotateX(Math.PI / 2);
    sleeve.translate(0, 0, 0.23);
    part(arm, sleeve, M.sleeve, 0, 0, 0);
    g.add(arm);
    h.userData.arm = arm;
    h.userData.wrist = new THREE.Vector3(0, -0.015, 0.05);
    return h;
  };
  g.userData.rightHand = mkHand(1, rightAt);
  g.userData.leftHand = mkHand(-1, leftAt);
  if (opts.noLeft) {
    g.userData.leftHand.visible = false;
    g.userData.leftHand.userData.arm.visible = false;
  }
}

// a loose item (round / shell / belt) the support hand carries while reloading; hidden unless animated
function prop(g, name, build) {
  const o = new THREE.Group();
  build(o);
  o.visible = false;
  g.add(o);
  g.userData[name] = o;
  return o;
}

function socket(g, name, x, y, z) {
  const o = new THREE.Object3D();
  o.position.set(x, y, z);
  g.add(o);
  g.userData[name] = o;
  return o;
}

// A hot core with uneven radial jets. The same transparent falloff works
// along the bore on a stretched plane and head-on around the muzzle.
function flashMap() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const ctx = cv.getContext('2d'), pixels = ctx.createImageData(128, 128);
  for (let i = 0; i < 128 * 128; i++) {
    const x = i % 128 - 63.5, y = Math.floor(i / 128) - 63.5;
    const a = Math.atan2(y, x), r = Math.hypot(x, y);
    const jet = Math.pow(Math.max(0, Math.cos(5 * a + 0.3 * Math.sin(r * 0.4))), 6);
    const radius = 14 + 32 * jet + 4 * Math.sin(a * 13) + 2 * Math.cos(a * 23);
    const heat = Math.max(0, 1 - r / radius);
    pixels.data.set([255, 120 + 135 * heat, 40 + 215 * heat, 255 * heat * heat], i * 4);
  }
  ctx.putImageData(pixels, 0, 0);
  return new THREE.CanvasTexture(cv);
}

function flashMesh(g, at) {
  const f = new THREE.Group();
  f.add(new THREE.Mesh(new THREE.PlaneGeometry(0.19, 0.19), M.flash));
  for (const angle of [0, halfPi]) {
    const plume = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.32), M.flash);
    plume.rotation.set(halfPi, angle, 0);
    plume.position.z = -0.035;
    f.add(plume);
  }
  f.position.copy(at.position);
  f.visible = false;
  g.add(f);
  g.userData.flash = f;
}

function holoSight(g, z, y) {
  const k = kit(g),
    Y = y * 1000,
    Z = z * 1000;
  k.box(M.metal, 40, 10, 86, 0, Y + 5, Z, 2);
  k.box(M.polymer, 39, 12, 72, 0, Y + 13, Z, 2);
  // Bent protective hood, stepped inner window frame, transverse battery cap.
  for (const s of [-1, 1]) {
    k.put(
      M.metal,
      prism(
        [
          [22, 5],
          [25, 10],
          [25, 50],
          [23, 55],
          [18, 60],
          [14, 61],
          [0, 61],
          [0, 58],
          [14, 58],
          [18, 56],
          [22, 51],
        ].map(([x, v]) => [s * x, Y + v]),
        Z - 27,
        Z + 19,
        0.45,
      ),
    );
    k.box(M.polymer, 4, 38, 31, s * 18, Y + 36, Z - 6, 1.3);
    k.box(M.slide, 5, 9, 30, s * 16, Y + 53, Z - 6, 0.9, 0, 0, -s * 0.75);
    for (const dz of [-17, 11]) k.pin(s * 25, Y + 13, Z + dz, 3.4);
    k.box(M.slide, 10, 7, 3, s * 10, Y + 13, Z + 37, 1);
  }
  k.box(M.polymer, 33, 4, 31, 0, Y + 54, Z - 6, 1);
  k.drum(M.slide, 10, 49, 0, Y + 14, Z - 35, halfPi);
  k.drum(M.polymer, 10.8, 7, -25, Y + 14, Z - 35, halfPi);
  k.pin(-28, Y + 14, Z - 35, 6);
  k.label(11, 30, 5, 0, Y + 13, Z + 38.7, 0);
  k.label(23, 22, 4, -25.1, Y + 40, Z - 4);
  k.done();
  part(g, new THREE.PlaneGeometry(0.032, 0.034), M.lens, 0, y + 0.036, z - 0.02);
  // reticle: 65 MOA ring + 1 MOA dot, rendered on the glass
  const ring = part(g, new THREE.RingGeometry(0.0062, 0.0071, 32), M.reticle, 0, y + 0.036, z - 0.019);
  const dot = part(g, new THREE.CircleGeometry(0.0009, 10), M.reticle, 0, y + 0.036, z - 0.019);
  ring.renderOrder = dot.renderOrder = 20;
  g.userData.sight = new THREE.Vector3(0, y + 0.036, z + 0.03);
  g.userData.reticle = [ring, dot];
}

function lpvo(g, z0, z1, y, big = false) {
  const r = big ? 0.018 : 0.015,
    rb = big ? 0.027 : 0.022;
  const k = kit(g),
    Y = 1000 * y,
    A = z0 * 1000,
    B = z1 * 1000,
    R = r * 1000,
    E = rb * 1000,
    C = (A + B) / 2;
  sleeve(k, M.slide, R, R - 2, A + 38, B - 38, Y);
  sleeve(k, M.metal, big ? E : 17, R - 2, A, A + 39, Y);
  if (big) {
    const bell = [
      [E, A + 35],
      [E, A + 39],
      [R, A + 56],
      [R - 1, A + 56],
      [R - 1, A + 35],
      [E, A + 35],
    ];
    k.put(
      M.slide,
      new THREE.LatheGeometry(
        bell.map(([x, z]) => new THREE.Vector2(x, z)),
        48,
      ),
      0,
      Y,
      0,
      halfPi,
    );
    sleeve(k, M.slide, E + 1, E - 1, A + 3, A + 11, Y);
  }
  sleeve(k, M.metal, E, E * 0.85, B - 48, B, Y);
  sleeve(k, M.slide, E + 1, E - 1, B - 46, B - 25, Y);
  sleeve(k, M.polymer, E + 1.2, E * 0.85, B - 13, B + 0.8, Y);
  knurl(k, M.metal, E + 1, B - 35, Y, 17);
  knurl(k, M.slide, E + 1.1, B - 7, Y, 10, 48);
  k.label(14, 30, 4, 0, Y - E * 0.86, B + 1, 0);
  k.box(M.metal, 6, 13, 9, -E * 0.65, Y + E * 0.92, B - 36, 1, 0, 0, 0.6);
  // Split rings seated on a rail shoe, clamp ears and cap screws.
  for (const z of [A + 65, B - 67]) {
    sleeve(k, M.metal, R + 3, R - 0.4, z - 9, z + 9, Y);
    const foot = big ? 59 : 84;
    k.box(M.slide, 29, Y - R - foot + 1, 22, 0, (foot + Y - R) / 2, z, 1);
    k.box(M.metal, 34, 6, 27, 0, foot + 1, z, 1);
    for (const s of [-1, 1]) {
      k.box(M.metal, 9, 8, 19, s * (R + 4), Y, z, 1);
      k.box(M.dark, 9.1, 0.6, 19, s * (R + 4), Y, z, 0);
      for (const dz of [-5, 5]) k.drum(M.slide, 2.7, 1.5, s * (R + 5), Y + 4, z + dz, 0, halfPi);
      k.pin(s * 17, foot + 2, z, 3);
    }
  }
  for (const s of [-1, 1]) {
    k.drum(M.metal, 12, 17, s * (R + 6), Y, C, halfPi);
    k.drum(M.slide, 12.8, 7, s * (R + 13), Y, C, halfPi);
    k.pin(s * (R + 17), Y, C, 5);
  }
  k.drum(M.metal, 13, 19, 0, Y + R + 7, C, 0, halfPi);
  k.drum(M.slide, 14, 6, 0, Y + R + 15, C, 0, halfPi);
  for (let i = 0; i < 32; i++) {
    const a = (i * Math.PI) / 16;
    k.box(M.metal, 1.4, 5, 1.3, 14 * Math.sin(a), Y + R + 15, C + 14 * Math.cos(a), 0, 0, a);
    k.box(i % 4 ? M.steel : M.white, 0.52, i % 4 ? 2 : 4, 0.5, 13 * Math.sin(a), Y + R + 9, C + 13 * Math.cos(a), 0, 0, a);
  }
  k.label(19, 16, 5, 0, Y + R + 18.1, C, 0, -halfPi);
  k.label(13, 17, 4, -R - 17.1, Y + 6, C);
  k.done();
  // objective (front) and ocular (rear) glass, set slightly into the bells
  const fl = part(g, new THREE.CircleGeometry(rb * 0.85, 32), M.scopeLens, 0, y, z0 + 0.004, 0, Math.PI, 0);
  const rl = part(g, new THREE.CircleGeometry(rb * 0.85, 32), M.scopeLens, 0, y, z1 - 0.003);
  fl.renderOrder = rl.renderOrder = 5;
  // fine reticle at the eyepiece (~0.16 m from the eye: 0.00015 m ~ 1 px): 3 px dot + thin crosshair arms with a centre gap
  const ap = rb * 0.85;
  const dot = part(g, new THREE.CircleGeometry(0.00026, 10), M.reticle, 0, y, z1 - 0.004);
  const lineMat = new THREE.MeshBasicMaterial({ color: 0x050505, transparent: true, opacity: 0.9, depthTest: false });
  const T = 0.00018,
    G0 = 0.0022,
    G1 = 0.014,
    L = G1 - G0,
    mid = (G0 + G1) / 2;
  const z = z1 - 0.005;
  const arms = [
    part(g, new THREE.PlaneGeometry(L, T), lineMat, mid, y, z),
    part(g, new THREE.PlaneGeometry(L, T), lineMat, -mid, y, z),
    part(g, new THREE.PlaneGeometry(T, L), lineMat, 0, y + mid, z),
    part(g, new THREE.PlaneGeometry(T, L), lineMat, 0, y - mid, z),
  ];
  // scope shadow: the dark, soft-edged rim of the field of view (it slides with sway, like a real eye box)
  const shadow = part(
    g,
    new THREE.CircleGeometry(ap * 1.02, 48),
    new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: { uR: { value: ap * 1.02 } },
      vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform float uR; varying vec2 vP; void main(){ float r = length(vP) / uR; gl_FragColor = vec4(0.0, 0.0, 0.0, smoothstep(0.78, 0.98, r) * 0.96); }',
    }),
    0,
    y,
    z1 - 0.0025,
  );
  shadow.renderOrder = 19;
  // depth portal: an invisible disc over the ocular, drawn first, so nothing of the gun in front of the eyepiece
  // (turrets, objective bell, mount) can draw inside the field of view; only the world shows through the glass
  const portal = part(g, new THREE.CircleGeometry(ap, 48), new THREE.MeshBasicMaterial({ colorWrite: false }), 0, y, z1 - 0.0025);
  portal.renderOrder = -10;
  [dot, ...arms].forEach((m) => {
    m.renderOrder = 20;
  });
  g.userData.sight = new THREE.Vector3(0, y, z1 + 0.045);
  g.userData.reticle = [dot, ...arms, shadow, portal];
  g.userData.ocular = { center: new THREE.Vector3(0, y, z1 - 0.0025), r: ap };
}

// Block II carbines: RIS II quad rails, short suppressed CQBR and 14.5-inch M4A1.
// Cut away the right side through the port. The solid ends hide the carrier
// as it travels aft. Leave the far wall in shadow behind the moving cylinder.
function portedTube(k, radius, y, front, rear, start, end) {
  k.drum(M.metal, radius, start - front, 0, y, (start + front) / 2);
  k.drum(M.metal, radius, rear - end, 0, y, (rear + end) / 2);
  const section = [[-11, y - 9]];
  for (let i = 0; i <= 24; i++) {
    const a = -0.57 - (Math.PI * 2 - 1.14) * i / 24;
    section.push([radius * Math.cos(a), y + radius * Math.sin(a)]);
  }
  section.push([-11, y + 9]);
  k.put(M.metal, prism(section, start, end));
  k.box(M.dark, 1, 18, end - start, -10.5, y, (end + start) / 2, 0);
}

function ar15(g, short) {
  const k = kit(g),
    m = M.metal,
    p = M.polymer,
    f = short ? M.fde : p;
  const end = short ? -321 : -390,
    finish = short ? M.bronze : M.slide;
  portedTube(k, 17, 51, -80, 118, -54, 12);
  k.box(m, 24, 16, 194, 0, 70, 18, 2);
  k.side(
    m,
    31,
    [
      [-81, 41],
      [105, 41],
      [106, 17],
      [83, 5],
      [70, -19],
      [30, -22],
      [20, -14],
      [-5, -14],
      [-7, -57],
      [-69, -51],
      [-78, 0],
    ],
    2,
  );
  k.box(m, 35, 8, 68, 0, -53, -38, 1, -0.09);
  rail(k, -79, 112, 78, m);
  k.label(short ? 4 : 5, 47, 8, -15.6, -19, -39);
  k.label(9, 42, 6, -15.6, 8, 44);
  k.label(3, 48, 6, -15.6, -29, -39);
  for (const s of [-1, 1]) {
    for (const [y, z] of [
      [25, 75],
      [25, -67],
      [0, 25],
      [3, 11],
    ])
      k.pin(s * 16, y, z, 3.2);
    k.box(m, 4, 63, 8, s * 15, 0, -60, 1.2);
  }
  k.drum(M.slide, 6, 5, -17, 0, 49, halfPi);
  k.box(M.slide, 5, 6, 23, -19, 0, 58, 1);
  g.userData.travel = 0.069;
  const carrier = assembly(g, 'bolt');
  carrier.drum(M.slide, 13, 87, 0, 51, -11);
  carrier.box(M.steel, 1.5, 6, 17, 12.5, 51, -29, 0.7);
  for (const z of [-18, -12]) carrier.drum(M.dark, 1.6, 2, 13, 51, z, halfPi);
  carrier.done();
  k.box(M.slide, 3, 15, 65, 18, 33, -21, 0.8, 0.18);
  k.drum(m, 6, 37, 20, 50, 60, 0.38);
  k.drum(p, 7.5, 6, 27, 50, 78, 0.38);
  const bc = assembly(g, 'boltCatch', -16.5, -4, -2);
  bc.box(m, 4, 29, 8, 0, 12, 0);
  bc.box(M.slide, 5, 13, 17, -2, 25, 0);
  for (let i = 0; i < 5; i++) bc.box(m, 1, 1, 15, -4.5, 21 + i * 2, 0, 0.15);
  bc.done();
  const charge = assembly(g, 'charge', 0, 70, 115);
  charge.box(m, 54, 9, 12, 0, 0, 2, 2);
  for (const s of [-1, 1]) {
    charge.box(M.slide, 13, 10, 17, s * 23, 0, -2, 1, 0, s * 0.35);
    for (let i = 0; i < 4; i++) charge.box(m, 1.2, 8, 2, s * (18 + i * 2.7), 0, 7, 0.25);
  }
  charge.done();
  const mag = assembly(g, 'mag', 0, -60, -35);
  mag.side(
    p,
    26,
    [
      [30, 32],
      [-30, 32],
      [-32, -36],
      [-45, -103],
      [11, -116],
      [26, -43],
    ],
    2,
  );
  for (const s of [-1, 1]) {
    for (let i = 0; i < 5; i++) mag.box(M.slide, 2, 3, 52, s * 13, -13 - i * 19, -2 - i * 2.1, 0.6, -i * 0.045);
    for (const z of [-23, 0, 22]) mag.box(p, 2, 98, 3, s * 13, -53, z - 6, 0.7, 0.135);
  }
  mag.box(p, 30, 9, 65, 0, -110, -17, 1.5, 0.22);
  mag.done();
  k.side(
    f,
    31,
    [
      [29, -14],
      [67, -12],
      [99, -114],
      [61, -122],
      [38, -59],
    ],
    3.6,
  );
  k.side(m, 11, [
    [-7, -48],
    [33, -50],
    [41, -38],
    [42, -47],
    [34, -55],
    [-9, -53],
  ]);
  const trigger = assembly(g, 'trigger', 0, -13, 17);
  trigger.side(M.slide, 6, [
    [13, -13],
    [22, -13],
    [20, -27],
    [12, -40],
    [9, -39],
    [15, -26],
  ]);
  trigger.done();
  for (const part of g.userData.trigger.children) part.position.set(0, 0.013, -0.017);
  // Receiver extension, lock ring, sloped cheek pieces, release lever and pad.
  k.drum(m, 15, 163, 0, 51, 195);
  for (let i = 0; i < 6; i++) k.drum(M.slide, 17, 2, 0, 51, 124 + i * 3);
  const butt = short ? 401 : 361;
  k.side(
    f,
    40,
    [
      [butt - 161, 64],
      [butt - 7, 64],
      [butt, -70],
      [butt - 24, -70],
      [butt - 119, -2],
      [butt - 161, 9],
    ],
    4,
  );
  k.box(p, 43, 135, 13, 0, -3, butt, 3, -0.05);
  for (const s of [-1, 1]) {
    k.drum(f, 10, 139, s * 17, 42, butt - 79);
    k.pin(s * 20, 14, butt - 37, 7);
    k.box(p, 3, 8, 50, s * 20, 5, butt - 85, 1, 0.14);
  }
  // Recessed barrel visible through the gaps between handguard webs.
  k.drum(m, 10, -end - 54, 0, 51, (end - 94) / 2);
  k.box(finish, 38, 12, -end - 80, 0, 69, (end - 80) / 2, 2);
  k.box(finish, 38, 12, -end - 80, 0, 32, (end - 80) / 2, 2);
  rail(k, end, -80, 78, finish);
  for (const s of [-1, 1]) {
    k.box(finish, 5, 14, -end - 80, s * 22, 51, (end - 80) / 2);
    for (let z = end + 5; z < -84; z += 10) k.box(finish, 5, 21, 5, s * 26, 51, z, 0);
    for (let z = end + 5; z < -84; z += 25) k.box(finish, 6, 40, 8, s * 18, 51, z, 0.7);
    k.box(finish, 9, 53, 16, s * 21, 51, -90, 1);
    for (const y of [32, 51, 70]) k.pin(s * 26, y, -90, 3.7);
  }
  k.box(finish, 18, 6, -end - 80, 0, 24, (end - 80) / 2);
  k.label(15, 90, 5, -28.6, 51, end + 60);
  const muzzle = short ? -524 : -469;
  k.drum(m, 9, end - muzzle, 0, 51, (end + muzzle) / 2);
  if (short) {
    k.drum(M.slide, 19, 170, 0, 51, -439);
    for (let i = 0; i < 6; i++) k.drum(m, 20, 2, 0, 51, -359 - 3 * i);
    k.label(3, 51, 6, -19.1, 51, -418);
  } else {
    k.drum(M.slide, 11, 49, 0, 51, -444.5);
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      k.box(M.dark, 4, 2, 25, -10.5 * Math.sin(a), 51 + 10.5 * Math.cos(a), -451, 0.45, 0, 0, a);
    }
    k.side(
      p,
      28,
      [
        [-254, 23],
        [-201, 23],
        [-214, -56],
        [-247, -56],
      ],
      3,
    );
  }
  k.drum(M.dark, 5, 0.6, 0, 51, muzzle);
  socket(g, 'muzzle', 0, 0.051, muzzle / 1000);
  socket(g, 'eject', 0.02, 0.05, -0.02);
  k.done();
}
// Remington long action in a tapered composite stock, adjustable butt and heavy barrel.
function m24(g) {
  const k = kit(g),
    m = M.metal,
    p = M.polymer;
  k.side(
    M.od,
    47,
    [
      [-340, 19],
      [-322, 28],
      [117, 28],
      [152, 12],
      [187, 9],
      [204, 28],
      [365, 28],
      [373, -85],
      [323, -72],
      [175, -37],
      [145, -34],
      [119, -84],
      [81, -79],
      [64, -32],
      [40, -22],
      [-85, -22],
      [-318, -8],
      [-340, 1],
    ],
    8,
  );
  k.side(
    M.grip,
    1.6,
    [
      [55, 9],
      [104, 10],
      [125, -20],
      [110, -66],
      [89, -65],
    ],
    0.7,
    -23.3,
  );
  portedTube(k, 18, 40, -118, 110, -56, 32);
  k.drum(M.slide, 10, 544, 0, 40, -390, 0, 0, 14, 32);
  k.drum(M.dark, 4, 0.6, 0, 40, -662);
  k.drum(m, 19, 12, 0, 40, -113);
  k.box(m, 24, 7, 180, 0, 57, -14, 1);

  k.label(6, 69, 8, -18.1, 40, 3);
  k.label(21, 25, 4, -13.8, 40, -138);
  k.box(m, 31, 7, 100, 0, -22, -41, 2);
  k.side(m, 10, [
    [3, -20],
    [8, -43],
    [16, -50],
    [52, -50],
    [64, -30],
    [59, -29],
    [48, -45],
    [14, -44],
    [9, -20],
  ]);
  const trigger = assembly(g, 'trigger', 0, -20, 41);
  trigger.side(m, 7, [
    [36, -20],
    [46, -20],
    [43, -32],
    [32, -41],
    [36, -32],
  ]);
  trigger.done();
  for (const part of g.userData.trigger.children) part.position.set(0, 0.02, -0.041);
  for (const z of [-315, -282, 315]) k.drum(m, 4, 10, 0, z > 0 ? -73 : -10, z, 0, halfPi);
  for (const s of [-1, 1]) {
    for (const z of [-82, 68]) k.pin(s * 23, 4, z, 4);
    k.drum(p, 6, 42, s * 10, -22, 388);
  }
  k.drum(m, 13, 45, 0, 2, 387);
  for (let i = 0; i < 7; i++) k.drum(M.slide, 14, 2, 0, 2, 375 + i * 4);
  k.box(M.od, 46, 112, 14, 0, -28, 406, 4);
  k.box(p, 48, 116, 19, 0, -28, 420.5, 5);
  k.done();
  const bolt = assembly(g, 'bolt', 0, 40, 70);
  bolt.drum(M.steel, 10, 145, 0, 0, -54);
  bolt.drum(M.slide, 13, 40, 0, 0, 26);
  bolt.drum(m, 8, 9, 0, 0, 48);
  bolt.drum(M.slide, 5, 58, 30, -14, 5, halfPi, 0, 6);
  bolt.box(M.slide, 12, 21, 13, 12, -7, 5, 3);
  bolt.put(m, new THREE.SphereGeometry(12, 20, 12), 59, -14, 5);
  bolt.done();
  socket(g, 'muzzle', 0, 0.04, -0.662);
  // The extracted case sits against the moving bolt face until it clears the port.
  prop(g, 'spentCase', o => {
    const c = kit(o);
    c.drum(M.brass, 5.8, 40, 0, 0, -22);
    c.drum(M.brass, 6, 1.5, 0, 0, -0.75);
    c.drum(M.brass, 4.2, 9, 0, 0, -46.5);
    c.drum(M.dark, 3.8, 0.2, 0, 0, -51);
    c.done();
  });
  socket(g, 'eject', 0.02, 0.045, 0.005);
}

// Both aperture sights reference the actual post tip. Receiver and carry handle
// stay below that line. The SAW rear assembly travels with the feed cover.
function aperture(k, z, y, saw) {
  const r = saw ? 6 : 7;
  k.box(M.metal, 32, 8, 36, 0, y - 16, z, 1);
  k.box(M.slide, 15, 9, 12, 0, y - 10, z, 1);
  k.put(M.slide, new THREE.TorusGeometry(r + 1.4, 1.55, 8, 36), 0, y, z);
  for (const s of [-1, 1]) {
    k.side(
      M.metal,
      3,
      [
        [z - 16, y - 16],
        [z - 12, y + 6],
        [z - 5, y + 10],
        [z + 5, y + 10],
        [z + 10, y - 16],
      ],
      0.7,
      14 * s,
    );
    k.drum(M.slide, 7, 7, 18 * s, y - 9, z, halfPi);
    k.pin(s * 21.5, y - 9, z, 4);
    k.drum(M.white, 0.74, 0.4, 6 * s, y - 6, z + 1.5);
  }
  k.label(13, 24, 4, 0, y - 16, z + 18.1, 0);
}
function post(k, z, y, base) {
  k.box(M.metal, 14, y - base - 8, 18, 0, (base + y - 8) / 2, z, 1);
  k.box(M.slide, 3.6, 10, 5, 0, y - 5, z, 0.25);
  k.drum(M.tritium, 1.45, 0.3, 0, y - 2, z + 2.5);
  for (const s of [-1, 1]) k.box(M.metal, 2.6, 18, 10, s * 8, y - 4, z, 0.6, 0, 0, -s * 0.24);
}

function saw(g) {
  const k = kit(g),
    m = M.metal,
    p = M.polymer;
  k.box(m, 56, 77, 310, 0, 28, 30, 4);
  k.box(M.slide, 76, 7, 121, -9, 66, 56, 1);
  k.box(M.dark, 56, 1, 72, 0, 70, 52, 0);
  for (const s of [-1, 1]) {
    k.box(M.slide, 4, 12, 255, 28 * s, 12, 28, 1);
    for (const z of [-99, -51, 10, 116, 159]) k.pin(s * 28, 37, z, 3.7);
    k.box(m, 7, 30, 29, 30 * s, 49, 143, 2);
    k.pin(34 * s, 49, 143, 5);
  }
  k.label(7, 75, 9, -28.1, 28, -42);
  const cover = assembly(g, 'cover', 0, 78, -40);
  cover.put(
    m,
    prism(
      [
        [-31, 0],
        [31, 0],
        [31, 11],
        [24, 17],
        [-24, 17],
        [-31, 11],
      ],
      0,
      200,
      1.4,
    ),
  );
  cover.drum(M.slide, 9, 73, 0, 0, 0, halfPi);
  cover.box(p, 30, 14, 15, 0, 3, 204, 2);
  for (const s of [-1, 1]) {
    cover.box(M.slide, 7, 7, 165, s * 23, 14, 97, 1);
    for (let i = 0; i < 5; i++) cover.pin(s * 31, 6, 28 + i * 35, 2);
    cover.box(m, 8, 5, 77, s * 17, -2, 85);
  }
  rail(cover, 8, 135, 19, m);
  aperture(cover, 165, 35, true);
  cover.label(7, 40, 6, 0, 9, 200.2, 0);
  cover.done();
  k.drum(M.slide, 13, 440, 0, 40, -337);
  k.drum(m, 16, 62, 0, 40, -579);
  k.drum(M.dark, 5, 1, 0, 40, -610);
  k.drum(m, 11, 311, 0, 9, -277);
  for (let i = 0; i < 6; i++) k.drum(m, 16, 4, 0, 40, -437 - 6 * i);
  k.box(p, 56, 40, 209, 0, 7, -225, 6);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 9; i++) k.box(M.slide, 3, 24, 10, 28 * s, 8, -144 - i * 20, 1, -0.24);
    k.drum(m, 5, 215, 21 * s, -1, -416);
    k.box(m, 12, 9, 38, s * 21, -2, -514, 2);
    k.pin(22 * s, 11, -418, 5);
  }
  // Carry handle offset to clear the front sight.
  k.drum(m, 18, 35, 0, 40, -152);
  k.side(
    m,
    9,
    [
      [-168, 42],
      [-139, 42],
      [-126, 84],
      [-146, 89],
    ],
    2,
    18,
  );
  k.drum(p, 12, 129, 18, 84, -199);
  for (let i = 0; i < 12; i++) k.drum(M.slide, 12.5, 3, 18, 84, -255 + 10 * i);
  post(k, -501, 113, 47);
  k.side(
    p,
    32,
    [
      [50, 0],
      [90, 0],
      [120, -120],
      [85, -125],
      [60, -50],
    ],
    3,
  );
  k.side(m, 10, [
    [2, -6],
    [6, -53],
    [62, -53],
    [64, -47],
    [11, -47],
    [9, -6],
  ]);
  const trigger = assembly(g, 'trigger', 0, -9, 42);
  trigger.box(m, 6, 29, 7, 0, -23, 39, 1, 0.22);
  trigger.done();
  for (const part of g.userData.trigger.children) part.position.set(0, 0.009, -0.042);
  k.side(
    p,
    50,
    [
      [175, 60],
      [206, 54],
      [225, 35],
      [260, 25],
      [322, 29],
      [391, 52],
      [420, 55],
      [425, -81],
      [393, -83],
      [315, -53],
      [272, -40],
      [240, -35],
      [219, -42],
      [209, -59],
      [178, -33],
    ],
    5,
  );
  k.box(M.slide, 52, 139, 13, 0, -15, 424, 3);
  k.box(m, 56, 71, 18, 0, 24, 190, 2);
  k.done();
  const mag = assembly(g, 'mag', -55, -35, 0);
  mag.box(M.od, 75, 120, 110, 0, -30, 0, 11);
  for (const y of [22, -81]) mag.box(p, 77, 8, 112, 0, y, 0, 2);
  for (const z of [-36, 36]) mag.box(M.od, 79, 111, 12, 0, -30, z, 2);
  mag.label(20, 53, 12, -37.6, -24, 0);
  mag.done();
  // A round and its link share an instance transform as they turn over the tray.
  const link = new THREE.Group(), round = kit(link);
  round.drum(M.brass, 4.6, 42, 0, 0, 4);
  round.drum(M.bronze, 0.2, 15, 0, 0, -24, 0, 0, 4);
  round.drum(M.brass, 4.8, 2, 0, 0, 27);
  round.drum(M.slide, 2, 0.5, 0, 0, 28);
  for (const z of [-7, 14]) round.drum(m, 5.25, 7, 0, 0, z);
  round.box(m, 11, 2, 26, 0, 4, 4);
  round.done();
  const belt = new THREE.Group();
  g.add(belt); g.userData.belt = belt;
  belt.position.set(0, 0.072, 0.05);
  for (const mesh of link.children) belt.add(new THREE.InstancedMesh(mesh.geometry, mesh.material, 11));
  const matrix = new THREE.Matrix4();
  let lastCount, lastPhase;
  g.userData.feed = (ammo, phase) => {
    const count = Math.min(ammo, phase ? 11 : 10);
    if (count === lastCount && phase === lastPhase) return;
    lastCount = count; lastPhase = phase;
    for (let i = 0; i < count; i++) {
      const d = (i - phase) * 0.011;
      const arc = Math.max(0, d - 0.044) / 0.034;
      const a = Math.min(arc, halfPi);
      matrix.makeRotationZ(a);
      matrix.setPosition(-0.002 - Math.min(d, 0.044) - 0.034 * Math.sin(a),
        0.002 - 0.034 * (1 - Math.cos(a) + arc - a), 0);
      for (const mesh of belt.children) mesh.setMatrixAt(i, matrix);
    }
    for (const mesh of belt.children) { mesh.count = count; mesh.instanceMatrix.needsUpdate = true; }
  };
  g.userData.feed(10, 0);
  part(g, new THREE.BoxGeometry(.002, .018, .074), M.dark, .028, .043, .042);
  part(g, new RoundedBoxGeometry(.007, .023, .083, 1, .001), m, .030, .043, .120);
  const bolt = assembly(g, 'bolt', 0, 0, 75);
  bolt.box(M.slide, 2, 15, 71, 29, 43, 42, 1);
  bolt.done();
  socket(g, 'muzzle', 0, 0.04, -0.61);
  socket(g, 'eject', 0.032, 0.043, 0.05);
  g.userData.sight = new THREE.Vector3(0, 0.113, 0.17);
}

function benelli(g) {
  const k = kit(g),
    m = M.metal,
    p = M.polymer;
  const shell = [[-17, 5], [17, 5], [18, 51], [15, 60], [9, 65], [-9, 65], [-15, 60], [-18, 51]];
  k.put(m, prism(shell, -84, -42, 0.6));
  k.put(m, prism(shell, 42, 142, 0.6));
  k.put(m, prism([shell[0], shell[1], [17.6, 32], [-9, 32], [-9, 54], [17, 54], ...shell.slice(3)], -42, 42));
  k.box(M.dark, 1, 22, 84, -8, 43, 0, 0);
  // Narrow continuation of the slot for the charging handle.
  k.box(M.dark, 1.5, 10, 60, 18, 43, 71, 0.6);
  g.userData.travel = 0.079;
  const bolt = assembly(g, 'bolt');
  bolt.box(M.steel, 15, 20, 82, 8, 43, 0, 2);
  bolt.drum(M.slide, 4, 23, 25, 43, 21, halfPi);
  bolt.drum(m, 6, 10, 38, 43, 21, halfPi);
  bolt.done();
  k.drum(M.slide, 12, 470, 0, 55, -317);
  k.drum(m, 13, 428, 0, 24, -294);
  k.drum(M.dark, 9, 0.6, 0, 55, -552);
  for (const z of [-440, -297]) k.box(m, 29, 59, 11, 0, 39, z, 5);
  for (let i = 0; i < 7; i++) k.drum(m, 14, 3, 0, 24, -496 + i * 5);
  k.box(p, 44, 43, 219, 0, 27, -191, 9);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 19; i++) k.box(M.slide, 3, 25, 4, 22 * s, 26, -106 - i * 9, 1, -0.32);
    k.pin(s * 17.8, 19, 83, 3.8);
  }
  k.label(8, 62, 9, -18.2, 40, 12);
  rail(k, -71, 79, 67, m);
  aperture(k, 111, 85, false);
  post(k, -529, 85, 62);
  k.box(M.slide, 26, 4, 69, 0, 5, 14, 1);
  k.side(
    p,
    31,
    [
      [60, 10],
      [103, 10],
      [133, -103],
      [98, -111],
      [70, -44],
    ],
    4,
  );
  k.side(p, 13, [
    [12, 6],
    [20, -34],
    [74, -34],
    [74, -27],
    [26, -27],
    [19, 7],
  ]);
  const trigger = assembly(g, 'trigger', 0, 2, 57);
  trigger.box(m, 6, 21, 6, 0, -8, 54, 0.5, 0.34);
  trigger.done();
  for (const part of g.userData.trigger.children) part.position.set(0, -0.002, -0.057);
  k.side(
    p,
    45,
    [
      [135, 61],
      [152, 58],
      [186, 43],
      [436, 49],
      [447, -83],
      [413, -84],
      [206, -30],
      [141, 1],
    ],
    4,
  );
  k.box(M.slide, 47, 136, 18, 0, -17, 444, 4, 0.075);
  k.box(p, 46, 13, 54, 0, -8, 337, 5);
  k.box(M.dark, 47, 6, 45, 0, -8, 337, 2);
  k.done();
  socket(g, 'muzzle', 0, 0.055, -0.552);
  socket(g, 'eject', 0.02, 0.04, 0);
  g.userData.sight = new THREE.Vector3(0, 0.085, 0.15);
}

export function buildWeaponModel(kind) {
  const g = new THREE.Group();
  g.userData.kind = kind;
  const R = (x, y, z, rx = 0, ry = 0, rz = 0) => ({ pos: new THREE.Vector3(x, y, z), rot: new THREE.Euler(rx, ry, rz) });
  if (kind === 'mk18') {
    ar15(g, true);
    holoSight(g, 0.02, 0.083);
    hands(g, R(0.021, -0.065, 0.075, 0.25, 0, 0), R(-0.02, 0.005, -0.21, 0.1, 0.25, -0.5));
  } else if (kind === 'm4') {
    ar15(g, false);
    lpvo(g, -0.06, 0.18, 0.118);
    hands(g, R(0.021, -0.065, 0.075, 0.25, 0, 0), R(-0.005, -0.025, -0.23, 0.6, 0.0, -0.2));
  } else if (kind === 'm24') {
    m24(g);
    lpvo(g, -0.12, 0.17, 0.1, true);
    hands(g, R(0.022, -0.06, 0.1, 0.35, 0, 0), R(-0.02, -0.01, -0.25, 0.3, 0.1, -0.5));
    prop(g, 'round', (o) => {
      part(o, cylz(0.0047, 0.05, 10), M.brass, 0, 0, 0.012);
      part(o, cylz(0.0001, 0.026, 10, 0.0042), M.metal, 0, 0, -0.026);
    });
  } else if (kind === 'm249') {
    saw(g);
    hands(g, R(0.021, -0.07, 0.09, 0.3, 0, 0), R(-0.03, -0.015, -0.22, 0.4, 0.2, -0.6));
  } else if (kind === 'benelli') {
    benelli(g);
    const hull = patchMaterial(new THREE.MeshStandardMaterial({ color: 0x9a1a10, roughness: 0.5 }), { fog: false, key: 'vmshell' });

    hands(g, R(0.021, -0.07, 0.09, 0.3, 0, 0), R(-0.005, -0.01, -0.22, 0.4, 0.1, -0.3));
    prop(g, 'shell', (o) => {
      part(o, cylz(0.0098, 0.052, 12), hull, 0, 0, -0.006);
      part(o, cylz(0.0102, 0.016, 12), M.brass, 0, 0, 0.026);
    });
  } else {
    pistolBody(g, kind);
    hands(g, R(0.019, 0.01, 0.005, 0.27, -0.09, -0.12), R(-0.023, 0.005, -0.017, 0.29, 0.18, 0.18));
  }
  flashMesh(g, g.userData.muzzle);
  const ud = g.userData;
  // second copy of the magazine: the spent one falling away while the hand fetches a fresh one
  if (ud.mag && kind !== 'm24' && kind !== 'benelli') {
    ud.magDrop = ud.mag.clone();
    ud.magDrop.visible = false;
    g.add(ud.magDrop);
  }
  // rest pose of every animated part, so reload animations can always return exactly to it
  ud.rest = ['mag', 'leftHand', 'rightHand', 'trigger', 'bolt', 'barrel', 'hammer', 'cover', 'charge', 'belt', 'boltCatch']
    .filter((k) => ud[k])
    .map((k) => [ud[k], ud[k].position.clone(), ud[k].quaternion.clone()]);
  g.traverse((o) => {
    if (o.isMesh) {
      o.frustumCulled = false;
    }
  });
  return g;
}
