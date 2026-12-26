// The soldier asset: skinned uniform (one continuous cloth body that bends at every joint),
// and the bone-rigid kit: helmet / boonie / beanie, balaclava, eyewear, headset, plate carrier, pouches,
// packs, battle belt, holster, knee pads, gloves, boots and an AK-74. Everything is merged into one
// geometry per loadout + LOD (one draw call per soldier).
import * as THREE from 'three';
import { SkinBuilder, loft, lip, tube, curve, lathe, softBox, profile, grid, computeNormals, orient, xf, gauss, V, smooth, sampleRows } from './soldierGeo.js';
import { BONE_INDEX, refit } from './skeleton.js';

// texture-array layers (see texgen recipes) and their tile size in metres
export const LAYERS = ['clothCamo', 'nylon', 'molle', 'knit', 'leather', 'polymer', 'gunmetal', 'rifleWood', 'skin', 'phosphate', 'rifleResin'];
export const LAYER_TILE = [0.6, 0.25, 0.254, 0.15, 0.2, 0.25, 0.3, 0.42, 0.1, 0.19, 0.17];
const CL = 0, NY = 1, MO = 2, KN = 3, LE = 4, PO = 5, ME = 6, WO = 7, SK = 8, PH = 9, RESIN = 10;
// tint groups (per-soldier uniforms): 1 uniform cloth, 2 gear nylon, 3 boots
const T_CLOTH = 1, T_GEAR = 2, T_BOOT = 3;

// ---------------------------------------------------------------- joints this mesh was sculpted around
// The mesh predates the locked skeleton (skeleton.js): it is built on these joints, then refitted at the end.
const MESH_BIND = {
  root: V(0, 0, 0), hips: V(0, 0.98, 0), spine: V(0, 1.09, 0.005), chest: V(0, 1.26, 0), neck: V(0, 1.505, 0.012), head: V(0, 1.61, 0.008),
  clavR: V(0.025, 1.465, 0), uArmR: V(0.195, 1.45, 0.01), fArmR: V(0.225, 1.15, 0.01), handR: V(0.235, 0.88, -0.005),
  thighR: V(0.1, 0.92, 0), shinR: V(0.1, 0.485, 0), footR: V(0.1, 0.08, 0.015), toeR: V(0.1, 0.025, -0.115),
  rifle: V(0, 0, 0), carrier: V(0, 0, 0), ant: V(-0.095, 1.495, 0.198),
};
for (const n of Object.keys(MESH_BIND)) if (/R$/.test(n)) MESH_BIND[n.replace(/R$/, 'L')] = MESH_BIND[n].clone().setX(-MESH_BIND[n].x);
const MESH_BIND_WORLD = Object.fromEntries(Object.entries(MESH_BIND).map(([n, p]) => [n, new THREE.Matrix4().makeTranslation(p.x, p.y, p.z)]));

// rifle sockets (rifle-bone space; -z = muzzle, origin at the top of the pistol grip)
export const RIFLE = {
  muzzle: V(0, 0.03, -0.6),
  butt: V(0, -0.035, 0.37),
  grip: V(0, -0.075, 0.04),
  gripUp: V(0, 0.111, -0.038).normalize(),
  hold: V(0, 0.012, -0.235),
  sight: V(0, 0.085, 0.0),
};
// where the fist "hole" sits in hand-bone space (right hand; mirrored in x for the left)
export const HAND_HOLE = V(-0.032, -0.093, -0.004);

// ---------------------------------------------------------------- loadouts
const pick = (rnd, arr) => arr[Math.floor(rnd() * arr.length) % arr.length];
// A fixed, varied pool of loadouts (built once at load time); soldiers draw from it and get per-soldier colours.
let POOL = null;
export function loadoutPool() {
  if (POOL) return POOL;
  let seed = 11;
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const heads = ['helmet', 'helmetCover', 'helmet', 'beanie', 'helmetCover', 'helmet', 'helmetCover'];
  const backs = ['pack', 'hydration', 'pack', 'pack', 'hydration', 'pack', 'pack'];
  POOL = {
    rifleman: heads.map((head, i) => ({
      head, eyes: i % 3 === 1 ? 'goggles' : 'glasses', neck: i % 3 === 2, back: backs[i],
      knee: i % 4 !== 3, holster: i % 2 === 0, mat: backs[i] === 'pack' && r() < 0.5, heavy: false, face: pick(r, ['black', 'black', 'olive', 'tan']),
    })),
    leader: [
      { head: 'boonie', eyes: 'glasses', neck: true, back: 'radio', knee: true, holster: true, mat: false, heavy: false, face: 'black' },
      { head: 'beanie', eyes: 'glasses', neck: false, back: 'radio', knee: false, holster: true, mat: false, heavy: false, face: 'olive' },
    ],
    heavy: [{ head: 'heavy', eyes: 'none', neck: false, back: 'ruck', knee: true, holster: true, mat: true, heavy: true, face: 'black' }],
  };
  return POOL;
}
export function pickLoadout(role = 'rifleman', heavy = false, rnd = Math.random) {
  const P = loadoutPool();
  return pick(rnd, heavy ? P.heavy : role === 'leader' ? P.leader : P.rifleman);
}
export const allLoadouts = () => { const P = loadoutPool(); return [...P.rifleman, ...P.leader, ...P.heavy]; };
export const loadoutKey = lo => Object.values(lo).join('|');
// friendly aircrew (Shadow 2-1's pilots and crew chief): bare faces, comms helmet, no ruck
export const AIRCREW = [
  { head: 'helmet', eyes: 'none', neck: false, back: 'none', knee: false, holster: true, mat: false, heavy: false, face: 'skinMid' },
  { head: 'helmet', eyes: 'none', neck: false, back: 'none', knee: false, holster: true, mat: false, heavy: false, face: 'skinLight' },
  { head: 'helmetCover', eyes: 'glasses', neck: false, back: 'none', knee: true, holster: false, mat: false, heavy: false, face: 'skinDark' },
];

// ---------------------------------------------------------------- weights
// zones = [[bone, s0, s1], ...] ascending; inside a zone the weight is pure, gaps between zones blend smoothly
function zoneW(s, zones) {
  if (s <= zones[0][2]) return [[zones[0][0], 1]];
  for (let i = 0; i < zones.length - 1; i++) {
    const a = zones[i], b = zones[i + 1];
    if (s <= b[1]) { const t = smooth(a[2], b[1], s); return t <= 0 ? [[a[0], 1]] : t >= 1 ? [[b[0], 1]] : [[a[0], 1 - t], [b[0], t]]; }
    if (s <= b[2]) return [[b[0], 1]];
  }
  return [[zones[zones.length - 1][0], 1]];
}
const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
const FRONT = Math.PI / 2, BACK = -Math.PI / 2;

// ---------------------------------------------------------------- body: torso + collar
function torso(K, D) {
  const rows = [ // y, X, Zf, Zb, cz, n
    [0.835, 0.02, 0.02, 0.02, 0.0, 2],
    [0.845, 0.085, 0.065, 0.07, 0.0, 2.2],
    [0.87, 0.135, 0.085, 0.095, 0.005, 2.4],
    [0.92, 0.165, 0.098, 0.118, 0.01, 2.6],
    [0.97, 0.172, 0.1, 0.122, 0.01, 2.6],
    [1.03, 0.168, 0.1, 0.11, 0.005, 2.5],
    [1.1, 0.155, 0.095, 0.095, 0.0, 2.4],
    [1.18, 0.16, 0.104, 0.094, -0.005, 2.5],
    [1.27, 0.172, 0.114, 0.098, -0.01, 2.7],
    [1.35, 0.178, 0.115, 0.1, -0.01, 2.8],
    [1.41, 0.176, 0.108, 0.1, -0.005, 2.8],
    [1.45, 0.162, 0.095, 0.095, 0.0, 2.6],
    [1.48, 0.13, 0.08, 0.085, 0.005, 2.4],
    [1.505, 0.09, 0.065, 0.07, 0.01, 2.2],
    [1.53, 0.062, 0.058, 0.058, 0.012, 2],
    [1.58, 0.055, 0.055, 0.052, 0.012, 2],
    [1.64, 0.052, 0.05, 0.05, 0.01, 2],
  ];
  const zones = [['hips', -9, 1.0], ['spine', 1.13, 1.16], ['chest', 1.28, 1.47], ['neck', 1.53, 1.6]];
  const N = D ? 18 : 48, seg = D ? 12 : 28, rings = [];
  for (let j = 0; j <= N; j++) {
    const y = 0.835 + (1.64 - 0.835) * (j / N) ** 1.0;
    const [, X, Zf, Zb, cz, n] = sampleRows(rows, y);
    rings.push({ c: V(0, y, cz), ax: V(1, 0, 0), az: V(0, 0, -1), rx: X, rzF: Zf, rzB: Zb, n, w: zoneW(y, zones), y });
  }
  const shape = D ? null : (th, r) => {
    const y = r.y, db = Math.abs(angDiff(th, BACK)), df = Math.abs(angDiff(th, FRONT));
    let m = 1 - 0.07 * gauss(db, 0, 0.16) * gauss(y, 0.93, 0.05);                       // glute cleft
    m -= 0.025 * gauss(db, 0, 0.2) * smooth(1.05, 1.15, y) * (1 - smooth(1.4, 1.47, y)); // spine groove
    m += 0.02 * Math.sin(th * 7 + y * 40) * gauss(y, 1.09, 0.035);                         // shirt blousing at the waist
    m += 0.012 * Math.sin(th * 5 + y * 23) * smooth(1.1, 1.2, y) * (1 - smooth(1.44, 1.5, y));
    m -= 0.03 * gauss(df, 0, 0.25) * gauss(y, 0.845, 0.02);
    return m;
  };
  K.add(loft(rings, seg, shape), { l: CL, t: T_CLOTH });
  // mock-neck collar with a folded edge
  const cr = [];
  for (const [y, X, Zf, Zb] of [[1.488, 0.09, 0.08, 0.08], [1.5, 0.078, 0.073, 0.071], [1.53, 0.07, 0.068, 0.066], [1.565, 0.066, 0.065, 0.062]]) cr.push({ c: V(0, y, 0.012), ax: V(1, 0, 0), az: V(0, 0, -1), rx: X, rzF: Zf, rzB: Zb, w: zoneW(y, [['chest', -9, 1.5], ['neck', 1.555, 9]]) });
  K.add(loft(lip(cr, true, 0.006, 0.02), D ? 12 : 24, D ? null : th => 1 + 0.02 * Math.sin(th * 6)), { l: CL, t: T_CLOTH });
}

// ---------------------------------------------------------------- body: sleeve (right; mirrored for left)
function sleeve(K, D, mirror) {
  const S = MESH_BIND.uArmR, E = MESH_BIND.fArmR, Wr = MESH_BIND.handR;
  const L1 = S.distanceTo(E), L2 = E.distanceTo(Wr);
  const d1 = E.clone().sub(S).normalize(), d2 = Wr.clone().sub(E).normalize();
  const cap = 0.05, R0 = 0.066, end = L1 + L2 - 0.045;
  const rows = [ // s, rx, rzF, rzB
    [0.0, 0.066, 0.066, 0.068], [0.06, 0.062, 0.06, 0.063], [0.14, 0.056, 0.055, 0.058], [0.24, 0.052, 0.05, 0.053],
    [L1, 0.05, 0.048, 0.051], [L1 + 0.06, 0.052, 0.05, 0.05], [L1 + 0.14, 0.05, 0.046, 0.046], [end, 0.046, 0.043, 0.043],
  ];
  const N = D ? 14 : 46, seg = D ? 10 : 20, rings = [];
  const ss = [];
  for (let j = 0; j <= 6; j++) ss.push(-cap * Math.cos((Math.PI / 2) * (j / 6)));       // dome cap over the shoulder
  for (let j = 1; j <= N; j++) ss.push((end * j) / N);
  for (const s of ss) {
    const c = s < L1 ? S.clone().addScaledVector(d1, s) : E.clone().addScaledVector(d2, s - L1);
    const T = s < L1 ? d1 : d2;
    const az = V(0, 0, -1).addScaledVector(T, T.z).normalize();
    const ax = new THREE.Vector3().crossVectors(T, az).normalize().negate();
    let rx, rzF, rzB;
    if (s < 0) { const k = Math.sqrt(Math.max(0.0, 1 - (s / (cap * 1.02)) ** 2)); rx = R0 * k; rzF = R0 * k; rzB = R0 * k; }
    else [, rx, rzF, rzB] = sampleRows(rows, s);
    let w;
    if (s < 0) w = [['clavR', 0.55], ['uArmR', 0.45]];
    else if (s < 0.05) { const t = smooth(0, 0.05, s); w = [['clavR', 0.55 * (1 - t)], ['uArmR', 0.45 + 0.55 * t]]; }
    else w = zoneW(s, [['uArmR', -9, L1 - 0.04], ['fArmR', L1 + 0.04, 9]]);
    rings.push({ c, ax, az, rx, rzF, rzB, w, s });
  }
  // outward axis must point to +x for the right arm (ax = T x az has a sign we fix here)
  for (const r of rings) if (r.ax.x < 0) r.ax.negate();
  const shape = D ? null : (th, r) => {
    const s = r.s; if (s < 0) return 1;
    let m = 1 + 0.01 * Math.sin(3 * th + s * 20);
    m += gauss(s, L1, 0.045) * 0.06 * Math.sin(s * 130 + 1.5 * Math.cos(th)) * (0.4 + 0.6 * Math.max(0, Math.sin(th)));
    m += gauss(s, end - 0.04, 0.035) * 0.07 * Math.sin(s * 170 + 2 * Math.cos(th) + Math.sin(2 * th));
    m += gauss(s, 0.08, 0.05) * 0.04 * Math.sin(s * 80 + 3 * th) * Math.max(0, -Math.cos(th));
    return m;
  };
  K.add(loft(lip(rings, true, 0.005, 0.03), seg, shape), { l: CL, t: T_CLOTH }, { mirror });
  if (!D) {
    // shoulder pocket with a velcro flag patch
    K.add(softBox(0.018, 0.1, 0.085, { r: 0.008, puff: [0.004, 0, 0], bendX: -5 }), { l: CL, t: T_CLOTH }, { bone: 'uArmR', xf: xf(0.066, -0.075, 0.0, 0, 0, 0.1), mirror });
    K.add(softBox(0.006, 0.045, 0.065, { r: 0.004, k: 1, m: 0, bendX: -5 }), mirror ? { l: NY, c: [0.18, 0.18, 0.16] } : { l: NY, c: [0.62, 0.14, 0.1] }, { bone: 'uArmR', xf: xf(0.078, -0.07, 0.0, 0, 0, 0.1), mirror });
  }
}

// ---------------------------------------------------------------- body: trouser leg (right; mirrored for left)
function trouser(K, D, mirror) {
  const rows = [ // s (= 1.03 - y), rx, rzF, rzB, dz
    [0.0, 0.115, 0.12, 0.13, 0.0], [0.08, 0.105, 0.105, 0.12, 0.0], [0.15, 0.097, 0.098, 0.105, 0.0], [0.25, 0.09, 0.09, 0.094, 0.0],
    [0.37, 0.082, 0.082, 0.084, 0.0], [0.47, 0.074, 0.074, 0.074, 0.0], [0.54, 0.07, 0.076, 0.068, -0.002], [0.6, 0.066, 0.068, 0.068, 0.0],
    [0.67, 0.066, 0.064, 0.078, 0.01], [0.74, 0.062, 0.062, 0.07, 0.01], [0.8, 0.068, 0.068, 0.073, 0.012], [0.86, 0.07, 0.07, 0.074, 0.014],
  ];
  const N = D ? 16 : 60, seg = D ? 10 : 22, rings = [];
  const zones = [['hips', -9, 0.08], ['thighR', 0.19, 0.47], ['shinR', 0.58, 9]];
  for (let j = 0; j <= N; j++) {
    const s = (0.86 * j) / N, y = 1.03 - s;
    const [, rx, rzF, rzB, dz] = sampleRows(rows, s);
    const z = Math.max(0, Math.min(1, (0.92 - y) / 0.84)) * 0.015 + dz;
    rings.push({ c: V(0.1, y, z), ax: V(1, 0, 0), az: V(0, 0, -1), rx, rzF, rzB, n: 2, w: zoneW(s, zones), y });
  }
  const shape = D ? null : (th, r) => {
    const y = r.y;
    let m = 1 + 0.012 * Math.sin(3 * th + y * 13) + 0.008 * Math.sin(5 * th - y * 21);
    m += gauss(y, 0.5, 0.065) * 0.045 * Math.sin(y * 95 + 1.6 * Math.cos(th)) * (0.8 + 0.5 * Math.max(0, -Math.sin(th)));
    m += gauss(y, 0.215, 0.045) * 0.075 * Math.sin(y * 150 + 2.2 * Math.cos(th) + Math.sin(2 * th));
    m += gauss(y, 0.75, 0.12) * 0.02 * Math.sin(y * 40 + 4 * th);
    m -= 0.06 * gauss(Math.abs(angDiff(th, Math.PI)), 0, 0.5) * gauss(y, 0.98, 0.05); // inseam pulls in at the crotch
    return m;
  };
  K.add(loft(lip(rings, true, 0.006, 0.035), seg, shape), { l: CL, t: T_CLOTH }, { mirror });
}

// ---------------------------------------------------------------- boots (right; mirrored for left)
function boot(K, D, mirror) {
  const st = { l: LE, t: T_BOOT };
  // shaft: skinned shin -> foot
  const sr = [];
  for (const [y, X, Zf, Zb, z] of [[0.258, 0.063, 0.065, 0.07, 0.012], [0.255, 0.061, 0.063, 0.068, 0.012], [0.2, 0.056, 0.058, 0.066, 0.014], [0.15, 0.052, 0.056, 0.062, 0.016], [0.11, 0.05, 0.06, 0.06, 0.018], [0.075, 0.049, 0.068, 0.058, 0.02]]) {
    sr.push({ c: V(0.1, y, z), ax: V(1, 0, 0), az: V(0, 0, -1), rx: X, rzF: Zf, rzB: Zb, n: 2.2, w: zoneW(0.3 - y, [['shinR', -9, 0.16], ['footR', 0.215, 9]]) });
  }
  K.add(loft(lip(sr, false, 0.008, 0.03), D ? 10 : 18), st, { mirror });
  // foot: rings along -z
  const rows = [ // z, halfW, bottom, top
    [0.08, 0.012, 0.045, 0.075], [0.077, 0.03, 0.03, 0.088], [0.065, 0.04, 0.026, 0.1], [0.04, 0.045, 0.025, 0.108], [0.0, 0.046, 0.025, 0.106],
    [-0.04, 0.049, 0.025, 0.09], [-0.08, 0.052, 0.025, 0.074], [-0.12, 0.054, 0.025, 0.062], [-0.16, 0.051, 0.026, 0.056],
    [-0.19, 0.043, 0.028, 0.052], [-0.207, 0.028, 0.031, 0.049], [-0.214, 0.006, 0.036, 0.044],
  ];
  const fz = [['footR', -9, 0.165], ['toeR', 0.205, 9]];
  const fr = rows.map(([z, hw, b, t]) => ({ c: V(0.1, (b + t) / 2, z), ax: V(1, 0, 0), az: V(0, 1, 0), rx: hw, rzF: (t - b) / 2, rzB: (t - b) / 2, n: 2.6, w: zoneW(0.08 - z, fz) }));
  K.add(loft(fr, D ? 10 : 18), st, { mirror });
  // lugged sole
  const so = [[0.088, 0.01], [0.084, 0.034], [0.07, 0.046], [0.0, 0.05], [-0.06, 0.055], [-0.12, 0.06], [-0.17, 0.056], [-0.2, 0.046], [-0.215, 0.03], [-0.222, 0.008]];
  const sl = so.map(([z, hw]) => ({ c: V(0.1, 0.016, z), ax: V(1, 0, 0), az: V(0, 1, 0), rx: hw + 0.004, rzF: 0.017, rzB: 0.016, n: 5, w: zoneW(0.08 - z, fz) }));
  K.add(loft(sl, D ? 8 : 16), { l: PO, c: [0.32, 0.3, 0.28], r: 1.2 }, { mirror });
  if (!D) {
    // laces + speed hooks
    for (let k = 0; k < 6; k++) {
      const z = -0.002 - k * 0.016, top = sampleRows(rows.map(r => [-r[0], r[3]]), -z)[1];
      K.add(softBox(0.05, 0.005, 0.006, { r: 0.002, k: 1, m: 0 }), { l: PO, c: [0.12, 0.12, 0.11] }, { bone: 'footR', xf: xf(0, top + 0.002 - MESH_BIND.footR.y, z - MESH_BIND.footR.z, 0, (k % 2 ? 0.35 : -0.35), 0), mirror });
    }
    for (let k = 0; k < 2; k++) for (const sx of [-1, 1]) K.add(softBox(0.008, 0.008, 0.008, { r: 0.003, k: 1, m: 0 }), { l: ME, c: [0.5, 0.5, 0.5] }, { bone: 'shinR', xf: xf(sx * 0.028, -0.33 - k * 0.025, -0.062, 0, 0, 0), mirror });
  }
}

// ---------------------------------------------------------------- gloves (right; mirrored for left)
function glove(K, D, mirror) {
  const st = { l: LE, t: T_GEAR, c: [0.62, 0.6, 0.58] };
  const o = { bone: 'handR', mirror };
  K.add(softBox(0.032, 0.088, 0.085, { r: 0.013, puff: [0.004, 0, 0.002], k: D ? 1 : 2, m: D ? 0 : 1 }), st, { ...o, xf: xf(-0.004, -0.05, -0.004) });
  // cuff (tucked under the sleeve)
  const cr = [];
  for (const [y, X, Z] of [[0.065, 0.032, 0.039], [0.03, 0.034, 0.041], [0.0, 0.033, 0.042], [-0.02, 0.026, 0.04]]) cr.push({ c: V(-0.002, y, -0.004), ax: V(1, 0, 0), az: V(0, 0, -1), rx: X, rzF: Z, rzB: Z });
  K.add(loft(cr, D ? 8 : 14), st, o);
  if (!D) K.add(softBox(0.008, 0.026, 0.074, { r: 0.004, k: 1, m: 0 }), { l: PO, t: T_GEAR, c: [0.5, 0.5, 0.5] }, { ...o, xf: xf(0.014, -0.075, -0.004) });
  // fingers curled around a grip whose axis runs along z through HAND_HOLE
  const C = HAND_HOLE;
  const fingers = mirror
    ? [[-0.027, 0.0095, 1.15], [-0.009, 0.01, 1.2], [0.01, 0.0095, 1.15], [0.027, 0.0085, 1.05]]
    : [[-0.027, 0.0095, 0.6], [-0.009, 0.01, 1.15], [0.01, 0.0095, 1.15], [0.027, 0.0085, 1.05]]; // right index finger along the trigger guard
  for (const [z, rf, sweep] of fingers) {
    const R = 0.03 - (rf < 0.009 ? 0.002 : 0);
    const pts = [];
    const n = D ? 4 : 9;
    for (let k = 0; k <= n; k++) { const a = -Math.PI * sweep * (k / n); pts.push(V(C.x + R * Math.cos(a), C.y + R * Math.sin(a), z)); }
    pts.unshift(V(C.x + R + 0.002, C.y + 0.02, z));
    K.add(tube(pts, D ? 5 : 8, { r: t => rf * (1 - 0.15 * t), up: V(0, 0, 1), capEnd: rf * 0.8 }), st, o);
  }
  const th = curve([[-0.012, -0.028, -0.034], [-0.036, -0.05, -0.05], [-0.056, -0.075, -0.048], [-0.066, -0.097, -0.034]], D ? 4 : 8);
  K.add(tube(th, D ? 5 : 8, { r: t => 0.0115 * (1 - 0.2 * t), up: V(1, 0, 0), capEnd: 0.009 }), st, o);
}

// ---------------------------------------------------------------- head (balaclava) + face + eyewear
const HEAD_ROWS = [ // y, X, Zf, Zb, cz
  [-0.075, 0.054, 0.054, 0.05, 0.012], [-0.04, 0.057, 0.058, 0.055, 0.008], [-0.02, 0.062, 0.074, 0.062, -0.002], [0.0, 0.066, 0.09, 0.07, -0.008],
  [0.03, 0.07, 0.097, 0.08, -0.008], [0.06, 0.074, 0.1, 0.088, -0.006], [0.09, 0.077, 0.098, 0.095, -0.004], [0.12, 0.078, 0.1, 0.098, -0.002],
  [0.15, 0.074, 0.092, 0.096, 0.0], [0.18, 0.062, 0.074, 0.082, 0.002], [0.205, 0.04, 0.046, 0.052, 0.004], [0.218, 0.004, 0.004, 0.004, 0.004],
];
function headShape(th, y) {
  const f = angDiff(th, FRONT), af = Math.abs(f);
  let m = 1;
  m += 0.2 * gauss(f, 0, 0.16) * gauss(y, 0.052, 0.026);                 // nose
  m += 0.06 * gauss(f, 0, 0.12) * gauss(y, 0.085, 0.018);                // bridge
  m -= 0.1 * gauss(af, 0.42, 0.16) * gauss(y, 0.093, 0.018);             // eye sockets
  m += 0.04 * gauss(af, 0.4, 0.35) * gauss(y, 0.118, 0.014);             // brow
  m += 0.03 * gauss(af, 0.8, 0.3) * gauss(y, 0.068, 0.02);               // cheekbones
  m += 0.05 * gauss(f, 0, 0.3) * gauss(y, -0.004, 0.014);                // chin
  m -= 0.03 * gauss(f, 0, 0.25) * gauss(y, 0.026, 0.008);                // mouth
  const side = Math.min(Math.abs(angDiff(th, -0.2)), Math.abs(angDiff(th, Math.PI + 0.2)));
  m += 0.1 * gauss(side, 0, 0.2) * gauss(y, 0.083, 0.028);               // ears
  m -= 0.2 * gauss(af, 0.8, 0.45) * smooth(0.07, -0.015, y);           // jaw tapers to the chin
  m += 0.04 * gauss(af, 1.2, 0.5) * gauss(y, 0.105, 0.03);              // temples
  m -= 0.06 * smooth(0.0, -0.06, y) * gauss(af, 0, 0.6);                // throat sits behind the chin
  return m;
}
const headPoint = (th, y, off = 0, feats = true) => {
  const [, X, Zf, Zb, cz] = sampleRows(HEAD_ROWS, y);
  const m = feats ? headShape(th, y) : 1, cs = Math.cos(th), sn = Math.sin(th);
  const rz = sn >= 0 ? Zf : Zb;
  return V(cs * (X * m + off), y, cz - sn * (rz * m + off));
};
// patch over the head surface: theta range, y range, offset from the skin
function headPatch(t0, t1, y0, y1, off, cols, rows, feats = true) {
  const g = grid(cols, rows, (i, j) => { const th = t0 + (t1 - t0) * (i / cols), y = y0 + (y1 - y0) * (j / rows); const p = headPoint(th, y, off, feats); return [p.x, p.y, p.z, th * 0.09, y]; });
  orient(g, vi => V(0, g.P[vi * 3 + 1], -0.005));
  return computeNormals(g);
}
function head(K, D, lo) {
  const face = { black: [0.5, 0.5, 0.48], olive: [0.8, 0.85, 0.6], tan: [1.55, 1.35, 1.0] }[lo.face] || [0.5, 0.5, 0.48];
  // friendly aircrew go bare-faced: skin instead of a knit balaclava
  const skin = { skinLight: [0.95, 0.86, 0.8], skinMid: [0.76, 0.64, 0.57], skinDark: [0.46, 0.37, 0.32] }[lo.face];
  const N = D ? 12 : 30, seg = D ? 12 : 30, rings = [];
  for (let j = 0; j <= N; j++) {
    const y = -0.075 + (0.218 + 0.075) * (j / N);
    const [, X, Zf, Zb, cz] = sampleRows(HEAD_ROWS, y);
    rings.push({ c: V(0, y, cz), ax: V(1, 0, 0), az: V(0, 0, -1), rx: X, rzF: Zf, rzB: Zb, y });
  }
  K.add(loft(rings, seg, D ? null : (th, r) => headShape(th, r.y)), skin ? { l: SK, c: skin } : { l: KN, c: face }, { bone: 'head' });
  if (lo.head === 'heavy') return;
  // eye opening: skin, eyes, ribbed edges of the balaclava
  K.add(headPatch(FRONT - 0.95, FRONT + 0.95, 0.07, 0.118, 0.0025, D ? 6 : 16, D ? 1 : 4), { l: SK, c: [0.95, 0.85, 0.8] }, { bone: 'head' });
  for (const sx of [-1, 1]) {
    const p = headPoint(FRONT + sx * 0.42, 0.094, -0.004);
    K.add(lathe([[0, -0.011], [0.008, -0.008], [0.011, 0], [0.008, 0.008], [0, 0.011]], D ? 6 : 10, { sz: 0.8 }), { l: PO, c: [0.09, 0.07, 0.06], r: 0.25 }, { bone: 'head', xf: xf(p.x, p.y, p.z, Math.PI / 2, 0, 0) });
  }
  if (!D) for (const y of [0.069, 0.119]) {
    const pts = []; for (let k = 0; k <= 16; k++) pts.push(headPoint(FRONT - 0.98 + 1.96 * (k / 16), y, 0.004));
    K.add(tube(pts, 6, { r: 0.0045, up: V(0, 1, 0), capStart: 0.003, capEnd: 0.003 }), { l: KN, c: face }, { bone: 'head' });
  }
  if (lo.eyes === 'glasses') {
    // wraparound ballistic glasses
    const g = grid(D ? 6 : 18, D ? 1 : 3, (i, j) => { const th = FRONT - 0.95 + 1.9 * (i / (D ? 6 : 18)), y = 0.084 + 0.026 * (j / (D ? 1 : 3)); const p = headPoint(th, y, 0.017 + 0.004 * Math.cos(f2(th)), false); return [p.x, p.y, p.z, th * 0.1, y]; });
    orient(g, vi => V(0, g.P[vi * 3 + 1], 0)); computeNormals(g);
    K.add(g, { l: PO, c: [0.11, 0.1, 0.1], r: 0.12 }, { bone: 'head' });
    const top = []; for (let k = 0; k <= 12; k++) top.push(headPoint(FRONT - 0.97 + 1.94 * (k / 12), 0.111, 0.019, false));
    K.add(tube(top, 6, { r: 0.0035, up: V(0, 1, 0) }), { l: PO, c: [0.12, 0.12, 0.12] }, { bone: 'head' });
    for (const sg of [-1, 1]) {
      const arm = []; for (let k = 0; k <= 6; k++) arm.push(headPoint(FRONT + sg * (0.95 + 0.8 * (k / 6)), 0.104 + 0.004 * k / 6, 0.012 - 0.004 * k / 6, false));
      K.add(tube(arm, 5, { r: 0.0025, up: V(0, 1, 0) }), { l: PO, c: [0.12, 0.12, 0.12] }, { bone: 'head' });
    }
  } else if (lo.eyes === 'goggles') {
    const cols = D ? 6 : 16;
    const g = grid(cols, D ? 1 : 3, (i, j) => { const th = FRONT - 1.0 + 2.0 * (i / cols), y = 0.071 + 0.05 * (j / (D ? 1 : 3)); const p = headPoint(th, y, 0.03, false); return [p.x, p.y, p.z, th * 0.1, y]; });
    orient(g, vi => V(0, g.P[vi * 3 + 1], 0)); computeNormals(g);
    K.add(g, { l: PO, c: [0.5, 0.33, 0.12], r: 0.1 }, { bone: 'head' });
    // foam frame around the lens
    const ring = [];
    for (let k = 0; k <= 10; k++) ring.push(headPoint(FRONT - 1.0 + 2 * (k / 10), 0.121, 0.026, false));
    for (let k = 0; k <= 4; k++) ring.push(headPoint(FRONT + 1.0, 0.121 - 0.05 * (k / 4), 0.026, false));
    for (let k = 0; k <= 10; k++) ring.push(headPoint(FRONT + 1.0 - 2 * (k / 10), 0.071, 0.026, false));
    for (let k = 0; k <= 4; k++) ring.push(headPoint(FRONT - 1.0, 0.071 + 0.05 * (k / 4), 0.026, false));
    K.add(tube(ring, D ? 4 : 6, { r: 0.008, up: V(0, 1, 0) }), { l: PO, c: [0.13, 0.13, 0.12] }, { bone: 'head' });
    const strap = []; for (let k = 0; k <= 16; k++) strap.push(headPoint(FRONT + 1.0 + (2 * Math.PI - 2.0) * (k / 16), 0.098, 0.012, false));
    K.add(tube(strap, 4, { rx: 0.0025, rz: 0.016, up: V(0, 1, 0), n: 4 }), { l: NY, c: [0.15, 0.15, 0.15] }, { bone: 'head' });
  }
}
const f2 = th => angDiff(th, FRONT) * 1.2;

// ---------------------------------------------------------------- helmets & hats (head-bone space)
function helmet(K, D, lo) {
  const heavy = lo.head === 'heavy';
  const c = V(0, 0.105, -0.012), rx = heavy ? 0.142 : 0.132, ry = heavy ? 0.134 : 0.128, rz = heavy ? 0.156 : 0.148;
  const edge = heavy
    ? [[0, 0.14], [0.6, 0.135], [1.1, 0.07], [1.6, 0.035], [2.2, 0.03], [2.7, 0.03], [Math.PI, 0.03]]
    : [[0, 0.137], [0.55, 0.135], [1.05, 0.15], [1.5, 0.162], [1.95, 0.13], [2.4, 0.075], [Math.PI, 0.062]];
  const eh = a => sampleRows(edge, Math.abs(angDiff(a, 0)))[1];
  const phiAt = (a, y) => Math.acos(Math.max(-0.999, Math.min(0.999, (y - c.y) / ry)));
  const P = (a, phi, s = 1) => V(c.x + Math.sin(phi) * Math.sin(a) * rx * s, c.y + Math.cos(phi) * ry * s, c.z - Math.sin(phi) * Math.cos(a) * rz * s);
  const cols = D ? 16 : 40, rows = D ? 5 : 11;
  const g = grid(cols, rows + 1, (i, j) => {
    const a = (i / cols) * Math.PI * 2, pm = phiAt(a, eh(a));
    const p = j <= rows ? P(a, pm * (j / rows)) : P(a, pm, 0.93);
    return [p.x, p.y, p.z, a * 0.14, (j / rows) * 0.3];
  });
  orient(g, () => c); computeNormals(g);
  const cover = lo.head === 'helmetCover';
  const shellSt = cover ? { l: CL, t: T_CLOTH, c: [0.95, 0.95, 0.95], uv: 1.6 } : { l: PO, t: T_GEAR, c: [1.6, 1.6, 1.5], r: 0.85, uv: 3 };
  K.add(g, shellSt, { bone: 'head' });
  // rubber edge trim
  const rim = []; for (let k = 0; k <= (D ? 24 : 64); k++) { const a = (k / (D ? 24 : 64)) * Math.PI * 2; rim.push(P(a, phiAt(a, eh(a)), 1.005)); }
  K.add(tube(rim, D ? 4 : 6, { r: 0.0065, up: V(0, 1, 0) }), { l: PO, c: [0.16, 0.16, 0.15] }, { bone: 'head' });
  const surf = (a, y, off) => { const phi = phiAt(a, y); const p = P(a, phi); const n = V((p.x - c.x) / (rx * rx), (p.y - c.y) / (ry * ry), (p.z - c.z) / (rz * rz)).normalize(); return { p: p.addScaledVector(n, off), n }; };
  const onShell = (a, y, off) => {
    const { p, n } = surf(a, y, off);
    const up = V(0, 1, 0).addScaledVector(n, -n.y).normalize();
    const xa = new THREE.Vector3().crossVectors(up, n).normalize();
    return new THREE.Matrix4().makeBasis(xa, up, n).setPosition(p);
  };
  if (heavy) {
    // ballistic face shield
    const vc = D ? 10 : 24, vr = D ? 3 : 8;
    const vg = grid(vc, vr, (i, j) => {
      const a = -1.25 + 2.5 * (i / vc), y = 0.135 - 0.18 * (j / vr);
      const R = 0.158 - 0.02 * (j / vr) ** 2, X = 0.148 - 0.03 * (j / vr) ** 2;
      return [Math.sin(a) * X, y, -0.01 - Math.cos(a) * R, a * 0.15, y];
    });
    orient(vg, vi => V(0, vg.P[vi * 3 + 1], -0.01)); computeNormals(vg);
    K.add(vg, { l: PO, c: [0.1, 0.11, 0.1], r: 0.08 }, { bone: 'head' });
    const fr = []; for (let k = 0; k <= 16; k++) { const a = -1.25 + 2.5 * (k / 16); fr.push(V(Math.sin(a) * 0.15, 0.137, -0.01 - Math.cos(a) * 0.16)); }
    K.add(tube(fr, 6, { r: 0.008, up: V(0, 1, 0) }), { l: PO, c: [0.14, 0.14, 0.13] }, { bone: 'head' });
    for (const sg of [-1, 1]) K.add(softBox(0.02, 0.045, 0.03, { r: 0.006 }), { l: PO, c: [0.14, 0.14, 0.13] }, { bone: 'head', xf: new THREE.Matrix4().multiplyMatrices(onShell(sg * 1.25, 0.1, 0.006), xf()) });
  }
  if (D) return;
  // ARC rails, NVG shroud, velcro, counterweight
  for (const sg of [-1, 1]) {
    const pts = []; for (let k = 0; k <= 10; k++) { const a = sg * (1.0 + 1.1 * (k / 10)); pts.push(surf(a, eh(a) + 0.016, 0.006).p); }
    K.add(tube(pts, 6, { rx: 0.011, rz: 0.0055, n: 6, up: t => surf(sg * (1 + 1.1 * t), 0.15, 0).n }), { l: PO, c: [0.16, 0.16, 0.15] }, { bone: 'head' });
  }
  K.add(softBox(0.05, 0.032, 0.016, { r: 0.005 }), { l: PO, c: [0.18, 0.18, 0.17] }, { bone: 'head', xf: onShell(0, 0.152, 0.008) });
  K.add(softBox(0.016, 0.02, 0.02, { r: 0.004 }), { l: ME, c: [0.35, 0.35, 0.35] }, { bone: 'head', xf: onShell(0, 0.152, 0.022) });
  K.add(softBox(0.085, 0.06, 0.034, { r: 0.01, puff: [0, 0, 0.006] }), { l: NY, t: T_GEAR }, { bone: 'head', xf: onShell(Math.PI, 0.1, 0.017) });
  const top = softBox(0.08, 0.1, 0.004, { r: 0.0018, k: 1, m: 2 });
  for (let i = 0; i < top.P.length; i += 3) top.P[i + 2] -= 3.5 * (top.P[i] ** 2 + top.P[i + 1] ** 2);
  computeNormals(top);
  K.add(top, { l: NY, c: [0.25, 0.25, 0.23] }, { bone: 'head', xf: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(c.x, c.y + ry + 0.001, c.z + 0.01) });
}

function headset(K, D, lo) {
  const shell = { l: PO, t: T_GEAR, c: [0.55, 0.55, 0.5], r: 0.9 }, black = { l: PO, c: [0.12, 0.12, 0.12] };
  const helm = lo.head === 'helmet' || lo.head === 'helmetCover';
  for (const sg of [-1, 1]) {
    const m = (x, y, z) => xf(sg * x, y, z, 0, 0, -sg * Math.PI / 2);
    K.add(lathe([[0.028, 0.0], [0.038, 0.002], [0.041, 0.01], [0.035, 0.014]], D ? 8 : 16, { sx: 1.08, sz: 0.92 }), black, { bone: 'head', xf: m(0.07, 0.078, 0.004) });
    K.add(lathe([[0.036, 0.0], [0.041, 0.004], [0.041, 0.02], [0.034, 0.028], [0.016, 0.032], [0.0, 0.033]], D ? 8 : 16, { sx: 1.08, sz: 0.92 }), shell, { bone: 'head', xf: m(0.083, 0.078, 0.004) });
    if (!D) {
      if (helm) K.add(softBox(0.012, 0.05, 0.022, { r: 0.004 }), black, { bone: 'head', xf: xf(sg * 0.112, 0.128, 0.004, 0, 0, sg * 0.15) });
      else if (lo.head === 'beanie') {
        const arc = []; for (let k = 0; k <= 12; k++) { const a = (k / 12) * Math.PI; arc.push(V(Math.cos(a) * 0.104, 0.11 + Math.sin(a) * 0.125, 0.004)); }
        if (sg > 0) K.add(tube(arc, 5, { rx: 0.012, rz: 0.004, n: 4, up: t => V(Math.cos(t * Math.PI), Math.sin(t * Math.PI), 0) }), black, { bone: 'head' });
      } else {
        const arc = []; for (let k = 0; k <= 10; k++) { const a = (k / 10) * Math.PI; arc.push(V(Math.cos(a) * 0.1, 0.06 - Math.sin(a) * 0.02, 0.03 + Math.sin(a) * 0.075)); }
        if (sg > 0) K.add(tube(arc, 5, { r: 0.005 }), black, { bone: 'head' });
      }
    }
  }
  if (!D) {
    const boom = curve([[0.105, 0.065, -0.025], [0.1, 0.035, -0.07], [0.072, 0.02, -0.105], [0.035, 0.022, -0.12]], 10);
    K.add(tube(boom, 5, { r: 0.0032 }), black, { bone: 'head' });
    K.add(softBox(0.02, 0.012, 0.012, { r: 0.005 }), black, { bone: 'head', xf: xf(0.03, 0.022, -0.121) });
  }
}

function boonie(K, D) {
  const st = { l: CL, t: T_CLOTH };
  K.add(lathe([[0.097, 0.112], [0.102, 0.13], [0.101, 0.19], [0.097, 0.215], [0.087, 0.232], [0.05, 0.24], [0.0, 0.234]], D ? 12 : 28, { shape: D ? null : (th, r) => 1 + 0.03 * Math.sin(th * 3 + r.c.y * 40) }), st, { bone: 'head', xf: xf(0, 0, -0.006) });
  const br = [[0.097, 0.128], [0.12, 0.124], [0.15, 0.112], [0.172, 0.097], [0.174, 0.092], [0.15, 0.106], [0.12, 0.118], [0.097, 0.122]];
  const rings = br.map(([r, y]) => ({ c: V(0, y, -0.006), ax: V(1, 0, 0), az: V(0, 0, -1), rx: r, rzF: r * 1.06, rzB: r }));
  K.add(loft(rings, D ? 14 : 36, D ? null : th => 1 + 0.035 * Math.sin(th * 3) + 0.015 * Math.sin(th * 7)), st, { bone: 'head' });
  K.add(lathe([[0.104, 0.13], [0.105, 0.15]], D ? 12 : 28), { l: MO, t: T_GEAR }, { bone: 'head', xf: xf(0, 0, -0.006) });
}

function beanie(K, D) {
  const st = { l: KN, c: [0.3, 0.32, 0.26] };
  const N = D ? 6 : 16, rings = [];
  // follows the skull up to the crown, then a soft round dome
  for (let j = 0; j <= N; j++) {
    const y = 0.075 + (0.19 - 0.075) * (j / N);
    const [, X, Zf, Zb, cz] = sampleRows(HEAD_ROWS, y);
    const off = 0.007 + 0.011 * gauss(y, 0.098, 0.017) + 0.006 * smooth(0.14, 0.19, y);
    rings.push({ c: V(0, y, cz), ax: V(1, 0, 0), az: V(0, 0, -1), rx: X + off, rzF: Zf + off, rzB: Zb + off });
  }
  const top = rings[rings.length - 1], H = 0.05, M = D ? 3 : 7;
  for (let j = 1; j <= M; j++) {
    const a = (j / M) * Math.PI / 2, k = Math.max(0.02, Math.cos(a));
    rings.push({ ...top, c: V(0, top.c.y + Math.sin(a) * H, top.c.z + 0.004 * j / M), rx: top.rx * k, rzF: top.rzF * k, rzB: top.rzB * k });
  }
  K.add(loft(lip(rings, false, 0.006, 0.015), D ? 12 : 28, D ? null : (th, r) => 1 + 0.015 * Math.sin(th * 5 + r.c.y * 30) * smooth(0.15, 0.2, r.c.y)), st, { bone: 'head' });
}

// ---------------------------------------------------------------- neck scarf
function shemagh(K, D) {
  const rings = [];
  for (const [y, X, Zf, Zb] of [[1.475, 0.095, 0.1, 0.088], [1.495, 0.104, 0.108, 0.094], [1.52, 0.098, 0.1, 0.09], [1.55, 0.084, 0.086, 0.078], [1.575, 0.074, 0.074, 0.07]]) rings.push({ c: V(0, y, 0.008), ax: V(1, 0, 0), az: V(0, 0, -1), rx: X, rzF: Zf, rzB: Zb, w: zoneW(y, [['chest', -9, 1.5], ['neck', 1.56, 9]]), y });
  const st = { l: NY, c: [0.8, 0.72, 0.56] };
  K.add(loft(lip(lip(rings, true, 0.01, 0.02), false, 0.01, 0.02), D ? 12 : 28, D ? null : (th, r) => 1 + 0.07 * Math.sin(th * 7 + (r.y || 1.5) * 60) + 0.035 * Math.sin(th * 13)), st);
  K.add(softBox(0.13, 0.08, 0.03, { r: 0.012, puff: [0, 0, 0.01] }), st, { bone: 'chest', xf: xf(0, 0.215, -0.148, -0.35, 0, 0) });
}

// ---------------------------------------------------------------- plate carrier, pouches, packs (chest-bone space)
function carrier(K, D, lo) {
  const nyl = { l: NY, t: T_GEAR }, mol = { l: MO, t: T_GEAR }, blk = { l: PO, c: [0.13, 0.13, 0.12] };
  const H = lo.heavy, o = (x, y, z, rx = 0, ry = 0, rz = 0) => ({ bone: 'chest', xf: xf(x, y, z, rx, ry, rz) });
  const lod = D ? { k: 1, m: 0 } : {};
  // plates
  K.add(softBox(H ? 0.33 : 0.29, H ? 0.34 : 0.31, H ? 0.06 : 0.045, { r: 0.014, puff: [0, 0, 0.004], bendZ: 0.9, ...lod }), mol, o(0, 0.085, H ? -0.152 : -0.147));
  K.add(softBox(H ? 0.33 : 0.3, H ? 0.36 : 0.33, H ? 0.055 : 0.04, { r: 0.014, puff: [0, 0, 0.004], bendZ: -0.8, ...lod }), mol, o(0, 0.075, H ? 0.122 : 0.118));
  // cummerbund
  const cb = [];
  const cX = H ? 0.196 : 0.186, cF = H ? 0.132 : 0.124, cB = H ? 0.12 : 0.112;
  for (const y of [-0.11, -0.04, 0.05]) cb.push({ c: V(0, 1.26 + y, -0.008), ax: V(1, 0, 0), az: V(0, 0, -1), rx: cX, rzF: cF, rzB: cB, n: 2.7, w: [['chest', 1]] });
  K.add(loft(lip(lip(cb, true, 0.008, 0.012), false, 0.008, 0.012), D ? 14 : 32), mol);
  // shoulder straps
  for (const mirror of [false, true]) {
    const pts = curve([[0.092, 0.215, -0.15], [0.105, 0.238, -0.1], [0.112, 0.252, -0.035], [0.11, 0.25, 0.03], [0.1, 0.232, 0.085], [0.092, 0.205, 0.12]], D ? 6 : 14).map(p => p.add(MESH_BIND.chest));
    K.add(tube(pts, D ? 4 : 10, { rx: 0.027, rz: t => 0.008 + 0.007 * gauss(t, 0.45, 0.2), n: 4, up: t => V(0, Math.sin(Math.PI * t) + 0.35, -Math.cos(Math.PI * t)).normalize(), w: [['chest', 1]] }), nyl, { mirror });
  }
  // front: three AK mag pouches with mags, admin pouch, patches
  for (const x of [-0.074, 0, 0.074]) {
    const z = (H ? -0.152 : -0.147) - 0.0225 - 0.024;
    K.add(softBox(0.068, 0.105, 0.046, { r: 0.01, puff: [0.002, 0, 0.004], ...lod }), mol, o(x, -0.005, z));
    K.add(softBox(0.026, 0.075, 0.062, { r: 0.006, k: 1, m: 0 }), { l: PO, c: [0.42, 0.2, 0.12], r: 0.8 }, o(x, 0.072, z + 0.004, -0.14));
    if (!D) K.add(tube(curve([[x, 0.046, z - 0.024], [x, 0.098, z - 0.02], [x, 0.105, z + 0.004], [x, 0.098, z + 0.026], [x, 0.046, z + 0.026]], 10).map(p => p.add(MESH_BIND.chest)), 4, { r: 0.0028, w: [['chest', 1]] }), blk);
  }
  const fz = H ? -0.152 : -0.147;
  K.add(softBox(0.17, 0.07, 0.028, { r: 0.01, puff: [0, 0, 0.004], ...lod }), nyl, o(0, 0.12, fz - 0.036));
  if (!D) {
    K.add(softBox(0.06, 0.036, 0.004, { r: 0.002, k: 1, m: 0 }), { l: NY, c: [0.6, 0.13, 0.09] }, o(-0.045, 0.125, fz - 0.051));
    K.add(softBox(0.07, 0.018, 0.004, { r: 0.002, k: 1, m: 0 }), { l: NY, c: [0.16, 0.16, 0.15] }, o(0.045, 0.13, fz - 0.051));
    K.add(softBox(0.03, 0.065, 0.03, { r: 0.01 }), { l: NY, c: [0.15, 0.15, 0.14] }, o(-0.1, 0.205, fz - 0.025, -0.35));
  }
  // right side: frag pouches; left side: radio
  for (const [z, k] of [[-0.065, 0], [0.005, 1]]) {
    K.add(softBox(0.05, 0.07, 0.056, { r: 0.01, puff: [0.004, 0, 0.004], ...lod }), mol, o(cX + 0.025, -0.045, z, 0, -0.2 + k * 0.2, 0));
    if (!D) {
      K.add(lathe([[0, -0.026], [0.02, -0.02], [0.027, 0], [0.02, 0.02], [0, 0.026]], 10), { l: PO, c: [0.3, 0.33, 0.22] }, o(cX + 0.02, 0.0, z));
      K.add(softBox(0.012, 0.04, 0.01, { r: 0.003, k: 1, m: 0 }), { l: ME, c: [0.4, 0.4, 0.38] }, o(cX + 0.035, 0.005, z - 0.01, 0, 0, -0.2));
    }
  }
  K.add(softBox(0.046, 0.13, 0.062, { r: 0.01, puff: [0.004, 0, 0.004], ...lod }), mol, o(-cX - 0.024, -0.02, 0.03, 0, 0.15, 0));
  K.add(softBox(0.036, 0.045, 0.052, { r: 0.006 }), blk, o(-cX - 0.024, 0.065, 0.03, 0, 0.15, 0));
  if (lo.back !== 'radio') K.add(tube(curve([[-cX - 0.03, 0.085, 0.04], [-cX - 0.035, 0.16, 0.05], [-cX - 0.038, 0.22, 0.06]], 4).map(p => p.add(MESH_BIND.chest)), 5, { r: 0.006, capEnd: 0.004, w: [['chest', 1]] }), blk);
  if (H) {
    // ballistic collar + groin flap
    const col = [];
    for (const [y, X, Zf, Zb] of [[1.44, 0.15, 0.13, 0.12], [1.47, 0.135, 0.125, 0.115], [1.53, 0.11, 0.105, 0.1], [1.56, 0.1, 0.095, 0.09]]) col.push({ c: V(0, y, 0.005), ax: V(1, 0, 0), az: V(0, 0, -1), rx: X, rzF: Zf, rzB: Zb, w: [['chest', 1]] });
    K.add(loft(lip(lip(col, true, 0.012, 0.02), false, 0.012, 0.02), D ? 14 : 30, D ? null : th => 1 + 0.02 * Math.sin(th * 9)), mol);
    K.add(softBox(0.2, 0.17, 0.03, { r: 0.014, puff: [0, 0, 0.008], bendZ: 1.2, ...lod }), mol, { bone: 'hips', xf: xf(0, -0.105, -0.13, 0.1) });
  }
  // back
  const bz = (H ? 0.122 : 0.118) + (H ? 0.0275 : 0.02);
  if (lo.back === 'none') { /* aircrew: nothing on the back, they sit against a seat */ }
  else if (lo.back === 'hydration') {
    K.add(softBox(0.22, 0.3, 0.05, { r: 0.016, puff: [0, 0, 0.012], bendZ: -0.6, ...lod }), mol, o(0, 0.06, bz + 0.025));
  } else {
    const big = lo.back === 'ruck', radio = lo.back === 'radio';
    const w = big ? 0.34 : radio ? 0.27 : 0.3, h = big ? 0.48 : radio ? 0.34 : 0.4, d = big ? 0.2 : radio ? 0.13 : 0.15;
    const cy = big ? 0.0 : 0.03;
    K.add(softBox(w, h, d, { r: 0.03, puff: [0.01, 0.008, 0.02], ...lod }), nyl, o(0, cy, bz + d / 2));
    K.add(softBox(w * 0.8, h * 0.45, 0.05, { r: 0.018, puff: [0.004, 0, 0.012], ...lod }), mol, o(0, cy - h * 0.18, bz + d + 0.02));
    if (!D) {
      for (const sx of [-1, 1]) for (const yy of [-0.1, 0.08]) K.add(softBox(0.008, 0.022, d * 0.9, { r: 0.003, k: 1, m: 0 }), blk, o(sx * (w / 2 + 0.006), cy + yy, bz + d / 2));
      K.add(tube(curve([[-0.04, cy + h / 2 - 0.005, bz + 0.03], [0, cy + h / 2 + 0.03, bz + 0.035], [0.04, cy + h / 2 - 0.005, bz + 0.03]], 8).map(p => p.add(MESH_BIND.chest)), 4, { rx: 0.012, rz: 0.004, n: 4, up: V(0, 0, 1), w: [['chest', 1]] }), nyl);
    }
    if (lo.mat) {
      const mat = lathe([[0.0, -0.17], [0.05, -0.168], [0.058, -0.16], [0.058, 0.16], [0.05, 0.168], [0.0, 0.17]], D ? 8 : 18);
      K.add(mat, { l: PO, c: [0.36, 0.42, 0.26], r: 1.1 }, o(0, cy + h / 2 + 0.05, bz + d / 2, 0, 0, Math.PI / 2));
      if (!D) for (const x of [-0.1, 0.1]) K.add(lathe([[0.062, -0.01], [0.064, 0], [0.062, 0.01]], 14), blk, o(x, cy + h / 2 + 0.05, bz + d / 2, 0, 0, Math.PI / 2));
    }
    if (radio) {
      K.add(softBox(0.075, 0.17, 0.05, { r: 0.008 }), blk, o(-0.095, 0.15, bz + 0.06));
      // whip antenna, weighted onto the springy 'ant' bone above its base
      const base = MESH_BIND.ant;
      const pts = curve([[0, 0, 0], [-0.003, 0.25, 0.015], [-0.006, 0.55, 0.05], [-0.01, 0.8, 0.1]], 18).map(p => p.add(base));
      K.add(tube(pts, 5, { r: t => 0.0055 * (1 - t) + 0.0016, capEnd: 0.004 }), blk, { weightFn: p => { const t = smooth(base.y + 0.05, base.y + 0.4, p.y); return [['chest', 1 - t], ['ant', t + 1e-4]]; } });
      K.add(lathe([[0.0, -0.018], [0.009, -0.016], [0.01, 0.0], [0.006, 0.012], [0, 0.014]], 8), blk, { bone: 'chest', xf: xf(base.x - MESH_BIND.chest.x, base.y - MESH_BIND.chest.y + 0.005, base.z - MESH_BIND.chest.z) });
    }
  }
  if (!D && lo.back !== 'ruck') K.add(tube(curve([[-0.045, 0.215, 0.14], [0, 0.25, 0.15], [0.045, 0.215, 0.14]], 8).map(p => p.add(MESH_BIND.chest)), 4, { rx: 0.012, rz: 0.004, n: 4, up: V(0, 0, 1), w: [['chest', 1]] }), nyl);
  // deltoid armour
  if (H) for (const mirror of [false, true]) K.add(softBox(0.03, 0.15, 0.13, { r: 0.012, puff: [0.008, 0, 0], bendX: -5 }), mol, { bone: 'uArmR', xf: xf(0.068, -0.05, 0.0, 0, 0, 0.12), mirror });
}

// ---------------------------------------------------------------- battle belt, holster, pockets, knee pads
function belt(K, D, lo) {
  const mol = { l: MO, t: T_GEAR }, nyl = { l: NY, t: T_GEAR }, blk = { l: PO, c: [0.13, 0.13, 0.12] };
  const lod = D ? { k: 1, m: 0 } : {};
  const o = (x, y, z, rx = 0, ry = 0, rz = 0) => ({ bone: 'hips', xf: xf(x, y, z, rx, ry, rz) });
  const br = [];
  for (const y of [0.02, 0.075]) br.push({ c: V(0, 0.98 + y, 0.006), ax: V(1, 0, 0), az: V(0, 0, -1), rx: 0.181, rzF: 0.113, rzB: 0.124, n: 2.5, w: [['hips', 1]] });
  K.add(loft(lip(lip(br, true, 0.008, 0.01), false, 0.008, 0.01), D ? 14 : 32), mol);
  K.add(softBox(0.05, 0.04, 0.014, { r: 0.005 }), { l: ME, c: [0.3, 0.3, 0.3] }, o(0, 0.048, -0.118));
  K.add(softBox(0.16, 0.09, 0.065, { r: 0.015, puff: [0.004, 0, 0.008], ...lod }), mol, o(0, 0.035, 0.162));
  if (!D) K.add(softBox(0.03, 0.012, 0.006, { r: 0.002, k: 1, m: 0 }), { l: NY, c: [0.7, 0.1, 0.08] }, o(0, 0.083, 0.196));
  K.add(softBox(0.11, 0.15, 0.06, { r: 0.022, puff: [0.01, 0.005, 0.02], ...lod }), nyl, o(-0.152, -0.03, 0.1, 0, -0.9, 0));
  for (const [x, z, ry] of [[-0.12, -0.11, 0.3], [-0.153, -0.087, 0.65]]) K.add(softBox(0.032, 0.08, 0.026, { r: 0.006, ...lod }), mol, o(x, 0.028, z, 0, ry, 0));
  K.add(softBox(0.08, 0.11, 0.06, { r: 0.016, puff: [0.004, 0, 0.008], ...lod }), nyl, o(0.155, 0.0, 0.1, 0, 0.9, 0));
  // pistol: drop-leg holster on the right thigh
  if (lo.holster) {
    const t = (x, y, z, rx = 0, ry = 0, rz = 0) => ({ bone: 'thighR', xf: xf(x, y, z, rx, ry, rz) });
    K.add(softBox(0.022, 0.18, 0.1, { r: 0.008, ...lod }), mol, t(0.098, -0.15, -0.005));
    K.add(softBox(0.045, 0.165, 0.062, { r: 0.012, puff: [0.004, 0, 0], ...lod }), { l: PO, t: T_GEAR, c: [0.6, 0.6, 0.55], r: 0.9 }, t(0.124, -0.15, -0.01, 0, 0, 0.04));
    K.add(softBox(0.028, 0.075, 0.034, { r: 0.006, ...lod }), blk, t(0.124, -0.035, 0.014, 0.35, 0, 0.04));
    for (const y of [-0.11, -0.215]) {
      const rr = [];
      for (const dy of [-0.012, 0.012]) rr.push({ c: V(0.1, 0.92 + y + dy, 0.0), ax: V(1, 0, 0), az: V(0, 0, -1), rx: 0.095, rzF: 0.096, rzB: 0.1, w: [['thighR', 1]] });
      K.add(loft(lip(lip(rr, true, 0.004, 0.006), false, 0.004, 0.006), D ? 10 : 20), blk);
    }
  }
  // cargo pockets
  for (const mirror of [false, true]) {
    const hol = lo.holster && !mirror, ang = hol ? 0.75 : 0.42, y = hol ? -0.3 : -0.26;
    const r = 0.088, px = Math.cos(ang) * (r + 0.011), pz = -Math.sin(ang) * (r + 0.011);
    K.add(softBox(0.022, 0.15, 0.12, { r: 0.01, puff: [0.007, 0, 0], bendX: -4, ...lod }), { l: CL, t: T_CLOTH }, { bone: 'thighR', xf: xf(px, y, pz, 0, ang, 0), mirror });
    if (!D) K.add(softBox(0.01, 0.042, 0.128, { r: 0.004, bendX: -4 }), { l: CL, t: T_CLOTH }, { bone: 'thighR', xf: xf(px + Math.cos(ang) * 0.013, y + 0.06, pz - Math.sin(ang) * 0.013, 0, ang, 0), mirror });
  }
  // knee pads
  if (lo.knee) for (const mirror of [false, true]) {
    K.add(softBox(0.096, 0.13, 0.02, { r: 0.012, puff: [0, 0, 0.006], bendZ: 4, ...lod }), nyl, { bone: 'shinR', xf: xf(0, -0.012, -0.079), mirror });
    K.add(softBox(0.085, 0.11, 0.028, { r: 0.016, puff: [0, 0, 0.012], bendZ: 4.5, ...lod }), { l: PO, t: T_GEAR, c: [0.55, 0.55, 0.5], r: 0.8 }, { bone: 'shinR', xf: xf(0, -0.008, -0.091), mirror });
    const rr = [];
    for (const dy of [-0.012, 0.012]) rr.push({ c: V(0.1, 0.485 - 0.075 + dy, 0.0), ax: V(1, 0, 0), az: V(0, 0, -1), rx: 0.07, rzF: 0.072, rzB: 0.074, w: [['shinR', 1]] });
    K.add(loft(lip(lip(rr, true, 0.004, 0.006), false, 0.004, 0.006), D ? 10 : 20), { l: NY, c: [0.15, 0.15, 0.14] }, { mirror });
  }
}

// ---------------------------------------------------------------- AK-74 (rifle-bone space)
function rifle(K, D) {
  const met = { l: PH, c: [1.28, 1.3, 1.32], r: 0.87 }, wood = { l: WO };
  const plum = { l: RESIN, c: [0.24, 0.19, 0.22] }, blk = { l: PO, c: [0.14, 0.14, 0.14] };
  const bright = { l: PH, c: [3.2, 3.1, 3], r: 0.7 };
  const o = (x, y, z, rx = 0, ry = 0, rz = 0) => ({ bone: 'rifle', xf: xf(x, y, z, rx, ry, rz) });
  const bv = D ? 0 : 0.003;
  K.add(profile([[0.05, 0.0], [0.05, 0.05], [-0.02, 0.058], [-0.175, 0.058], [-0.175, -0.012], [-0.13, -0.022], [-0.02, -0.022], [0.02, -0.01]], 0.044, bv), met, o());
  K.add(softBox(0.042, 0.022, 0.21, { r: 0.009, puff: [0, 0.004, 0] }), met, o(0, 0.06, -0.06));
  K.add(softBox(0.03, 0.022, 0.05, { r: 0.004 }), met, o(0, 0.066, -0.195));
  const bar = (r, z0, z1, y = 0.03) => lathe([[0, 0], [r, 0.001], [r, z1 - z0 - 0.001], [0, z1 - z0]], D ? 6 : 12);
  K.add(bar(0.0105, 0, 0.37), met, o(0, 0.03, -0.17, -Math.PI / 2));
  const brake = D ? bar(.013, 0, .075) : lathe([
    [0,0],[.013,.001],[.013,.009],[.011,.01],[.011,.013],[.013,.014],
    [.013,.043],[.011,.045],[.011,.068],[.013,.069],[.013,.074],[.012,.075],[.005,.075],[.005,.064],[0,.064],
  ], 16);
  K.add(brake, met, o(0, .03, -.53, -Math.PI / 2));
  K.add(softBox(0.026, 0.036, 0.03, { r: 0.004 }), met, o(0, 0.052, -0.44));
  K.add(profile([[-.519,.026],[-.518,.044],[-.51,.049],[-.508,.08],[-.492,.08],[-.488,.054],[-.474,.038],[-.474,.026]], .022, .001), met, o());
  if (!D) for (const sx of [-1, 1]) K.add(softBox(0.004, 0.026, 0.01, { r: 0.0015, k: 1, m: 0 }), met, o(sx * 0.009, 0.092, -0.5));
  K.add(softBox(0.033, 0.026, 0.15, { r: 0.011, puff: [0.002, 0.003, 0] }), wood, o(0, 0.072, -0.31));
  K.add(profile([[-0.17, 0.052], [-0.39, 0.047], [-0.4, 0.032], [-0.4, 0.0], [-0.38, -0.018], [-0.19, -0.022], [-0.17, -0.012]], 0.05, D ? 0 : 0.007), wood, o());
  K.add(profile([[0.008, -0.018], [0.045, -0.018], [0.082, -0.125], [0.072, -0.138], [0.04, -0.135], [-0.002, -0.03]], 0.03, D ? 0 : 0.006), plum, o());
  K.add(profile([[0.05, 0.045], [0.11, 0.04], [0.36, 0.026], [0.37, 0.02], [0.37, -0.105], [0.35, -0.112], [0.2, -0.06], [0.06, -0.028], [0.05, -0.01]], 0.04, D ? 0 : 0.007), wood, o());
  K.add(softBox(0.043, 0.13, 0.012, { r: 0.004 }), met, o(0, -0.042, 0.373, 0.0));
  // AK-74: separate gas tube, handguard retainers and the characteristic long brake.
  // Keep close details in the rifle bone's batch, off the distant mesh.
  if (!D) {
    const fitting = (w,h,d,x,y,z,rx=0,style=met) => K.add(softBox(w,h,d,{ r:0.001,k:1,m:0 }),style,o(x,y,z,rx));
    K.add(bar(.009,0,.226),met,o(0,.064,-.222,-Math.PI/2));
    for (const z of [-.236, -.385]) fitting(.037,.034,.01,0,.068,z);
    for (const z of [-.118, -.088, -.058]) fitting(.043,.021,.003,0,.061,z,0,bright);
    for (const z of [-.167, -.155, -.143]) fitting(.026,.004,.003,0,.077,z);
    fitting(.025,.008,.048,0,.078,-.169,.08);
    fitting(.012,.006,.025,0,.071,.044,0,bright);
    K.add(bar(.002,0,.166),met,o(0,.015,-.373,-Math.PI/2));
    for(const z of [-.223,-.388]) fitting(.052,.078,.012,0,.025,z);
    for(const z of [-.251,-.286,-.321,-.356]) fitting(.044,.008,.022,0,.055,z,0,blk);
    for(const s of [-1,1]) {
      const pin = lathe([[.003,0],[.003,.002],[0,.003]],7);
      for(const z of [-.159,-.138,-.031,.022]) K.add(pin,bright,o(s*.022,.035,z,0,0,-s*Math.PI/2));
      fitting(.003,.015,.054,s*.022,.008,-.096,0,blk);
      fitting(.003,.01,.108,s*.019,-.014,.235,-.15,blk);
      fitting(.002,.012,.02,s*.011,.03,-.586,0,blk);
      fitting(.002,.003,.106,s*.022,.051,-.064,0,bright);
    }
    fitting(.006,.012,.132,.023,.036,-.033,.13,bright);
    fitting(.012,.005,.023,.028,.029,-.092,.13);
    fitting(.003,.016,.083,-.023,.03,-.045);
    fitting(.006,.005,.078,-.025,.033,-.045,0,bright);
    fitting(.003,.018,.16,.022,.049,-.064,0,blk);
    const moving = (w,h,d,x,z) => K.add(softBox(w,h,d,{r:.001,k:1,m:0}), bright, {bone:'carrier',xf:xf(x,.049,z)});
    moving(.004,.015,.07,.024,-.107);
    moving(.033,.009,.012,.038,-.118);
    fitting(.031,.006,.044,0,.079,-.19);
    fitting(.004,.019,.006,0,.088,-.5);
    // The base is perpendicular to the magazine curve at its last ring.
    fitting(.029,.008,.069,0,-.186,-.157,.62);
    for (const side of [-1, 1]) {
      // Mould seam and raised reinforcing panel below the receiver.
      const ridge = t => V(side*.0126, -.32*Math.sin(t), -.098-.32*(1-Math.cos(t)));
      const seam = Array.from({length: 9}, (_,i) => ridge(.09 + i*.064));
      K.add(tube(seam, 5, {r:.0012}), {l:RESIN, r:.77}, {bone:'rifle'});
      fitting(.0018,.022,.045,.013*side,-.036,-.1,-.11,{l:RESIN,r:.76});
    }
  }
  // curved 30-round magazine
  const R = 0.32, pts = [];
  for (let k = 0; k <= (D ? 5 : 12); k++) { const b = (0.62 * k) / (D ? 5 : 12); pts.push(V(0, -0.0 - R * Math.sin(b), -0.098 - R * (1 - Math.cos(b)))); }
  K.add(tube(pts, D ? 6 : 12, { rx: 0.013, rz: t => 0.036 - 0.004 * t, n: 5, up: V(0, 0, -1), capStart: 0.003, capEnd: 0.004 }), { l: RESIN }, { bone: 'rifle' });
  if (!D) K.add(tube(curve([[0, -0.022, -0.035], [0, -0.05, -0.028], [0, -0.055, 0.0], [0, -0.045, 0.018], [0, -0.022, 0.022]], 10), 5, { r: 0.0028 }), met, { bone: 'rifle' });
}

// ---------------------------------------------------------------- assembly
const CACHE = new Map();
export function buildSoldierGeometry(lo, D = 0) {
  const key = loadoutKey(lo) + '#' + D;
  if (CACHE.has(key)) return CACHE.get(key);
  const K = new SkinBuilder(BONE_INDEX, MESH_BIND_WORLD);
  torso(K, D);
  for (const m of [false, true]) { sleeve(K, D, m); trouser(K, D, m); boot(K, D, m); glove(K, D, m); }
  head(K, D, lo);
  if (lo.head === 'boonie') boonie(K, D);
  else if (lo.head === 'beanie') beanie(K, D);
  else helmet(K, D, lo);
  if (lo.head !== 'heavy') headset(K, D, lo);
  if (lo.neck) shemagh(K, D);
  carrier(K, D, lo);
  belt(K, D, lo);
  rifle(K, D);
  // baked contact occlusion from the big volumes
  const occ = (a, b, r, k) => K.occluder(a, b, r, k);
  occ(V(0, 0.9, 0.01), V(0, 1.42, 0), 0.14, 1);
  for (const sx of [-1, 1]) {
    occ(V(sx * 0.1, 0.9, 0), V(sx * 0.1, 0.12, 0.012), 0.075, 1);
    occ(V(sx * 0.2, 1.42, 0.01), V(sx * 0.235, 0.92, 0), 0.05, 0.35);
    occ(V(sx * 0.188, 1.2, -0.01), V(sx * 0.188, 1.3, -0.01), 0.04, 0.6);
  }
  occ(V(-0.1, 1.33, -0.18), V(0.1, 1.33, -0.18), 0.05, 0.8);
  occ(V(0, 1.7, -0.01), null, 0.11, 0.9);
  occ(V(0, 1.29, 0.22), null, 0.12, 0.6);
  occ(V(0, 1.03, 0.17), null, 0.05, 0.6);
  K.bakeAO(0.75);
  const g = refit(K.build(), MESH_BIND);
  CACHE.set(key, g);
  return g;
}
