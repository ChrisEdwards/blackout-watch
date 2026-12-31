// Reload Lab (dev only): renders the first-person viewmodel in isolation and drives the real
// WeaponSystem state machine so reload choreography can be scrubbed, played and reviewed frame by frame.
// Open http://localhost:5173/dev/reload-lab.html (npm run dev).
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { TexGen } from '../src/render/texgen.js';
import { WeaponSystem } from '../src/weapons/weapons.js';
import { WEAPONS, CLASSES } from '../src/rules/rules.js';

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.autoClear = false;
document.body.appendChild(renderer.domElement);

const tex = new TexGen(renderer);
const envTex = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.1;
const events = { on() {}, emit() {} };
const cueLog = [];
const audio = { play(name) { cueLog.push(name); } };
const ctx = { tex, events, audio, hud: null };

const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 100);
const player = {
  alive: true, healing: 0, sprinting: false, stance: 'stand', stamina: 100, staminaMax: 100, suppression: 0,
  bobAmt: 0, bobPhase: 0, roll: 0, yaw: 0, pitch: 0, ads: 0, adsZoom: 1, speed: 0, onGround: true,
  lean: 0, leanS: { x: 0, v: 0 }, proneK: 0, crawlK: 0, crawlT: 0, shifting: false, sprintBlock: 0, // standing up straight (src/player/player.js)
  camera, recover() {}, addRecoil() {}, shake() {},
};
// nothing is pressed
const no = () => false, input = { act: no, actHit: no, actUp: no, hit: no, down: no, mouseDown: no, mouseHit: no, mode: () => 'hold', device: 'kbm', rumble() {} };

// one WeaponSystem per weapon id so every model can be inspected
const LIST = [];
for (const cls of Object.values(CLASSES)) {
  for (const p of cls.primaries) LIST.push({ id: p, cls, slot: 0 });
  if (!LIST.some(e => e.id === cls.secondary)) LIST.push({ id: cls.secondary, cls, slot: 1, primary: cls.primaries[0] });
}
const systems = {};
const sysFor = e => {
  if (systems[e.id]) return systems[e.id];
  const ws = systems[e.id] = new WeaponSystem(ctx, player, e.cls, e.slot === 0 ? e.id : e.primary);
  ws.scene.environment = envTex; ws.scene.environmentIntensity = 0.6;
  return ws;
};

const sel = document.getElementById('wpn');
LIST.forEach((e, i) => { const o = document.createElement('option'); o.value = i; o.textContent = `${e.id} (${WEAPONS[e.id].model})`; sel.appendChild(o); });
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
if (params.has('w')) sel.value = String(Math.max(0, LIST.findIndex(e => e.id === params.get('w'))));
if (params.has('empty')) $('empty').checked = params.get('empty') === '1';
if (params.has('need')) $('need').value = params.get('need');
if (params.has('view')) $('view').value = params.get('view');

const sideCam = new THREE.PerspectiveCamera(40, 1, 0.01, 10);
const STEP = 1 / 240;

// deterministic replay: start a reload and step the real state machine to time T (seconds)
function simulate(T) {
  const e = LIST[+sel.value], ws = sysFor(e);
  ws.cur = e.slot; ws.weapons.forEach((w, i) => { w.model.visible = i === e.slot; });
  const w = ws.w, def = w.def;
  const need = Math.min(+$('need').value || 1, def.mag);
  w.mag = $('empty').checked ? 0 : def.mag - need; w.reserve = def.reserve; w.chambered = true;
  ws._setState('idle', 0); ws.ads = 0; ws.kick = ws.kickVel = ws.kickRot = ws.kickRotVel = 0;
  ws.swayX = ws.swayY = ws.swayVX = ws.swayVY = 0; ws.time = 0; ws.sprintPose = 0; ws.lowered = 0; ws._rLast.w = 0;
  cueLog.length = 0;
  ws.reload();
  let t = 0, done = -1;
  while (t < T - 1e-9) {
    const dt = Math.min(STEP, T - t);
    ws.update(dt, input, false); t += dt;
    if (done < 0 && ws.state === 'idle') done = t;
  }
  ws._animate(0, input);
  return { ws, state: ws.state, stateT: ws.stateT, stateDur: ws.stateDur };
}
// static pose of one weapon: 'hip' | 'ads' | 'sprint'
function poseOf(e, pose) {
  const ws = sysFor(e);
  ws.cur = e.slot; ws.weapons.forEach((w, i) => { w.model.visible = i === e.slot; });
  ws._setState("idle", 0); if (ws._rLast) ws._rLast.w = 0; ws.kick = ws.kickVel = ws.kickRot = ws.kickRotVel = 0;
  ws.swayX = ws.swayY = ws.swayVX = ws.swayVY = 0;
  ws.ads = pose === 'ads' ? 1 : 0; ws.sprintPose = pose === 'sprint' ? 1 : 0; player.sprinting = pose === 'sprint';
  ws._animate(0, input);
  player.sprinting = false;
  return ws;
}
function poseSheet(pose) {
  const W = innerWidth, H = innerHeight, cols = 4, rows = 2, cw = Math.floor(W / cols), ch = Math.floor((H - 40) / rows);
  labels.forEach(d => { d.style.display = 'none'; });
  renderer.setScissorTest(false); renderer.setClearColor(0x1b1f24, 1); renderer.clear();
  LIST.forEach((e, i) => {
    const ws = poseOf(e, pose), cx = (i % cols) * cw, cy = Math.floor(i / cols) * ch;
    ws.sun.position.set(-1, 2, 1.5); ws.sun.intensity = 2.2;
    renderView(ws, ws.cam, cx + 1, H - (cy + 40) - ch + 1, cw - 2, ch - 2);
    label(i, `${e.id} ${pose}`, cx + 4, cy + 44);
  });
}
// total length of the whole reload (all shells / rounds) for the slider
function totalDuration() {
  const e = LIST[+sel.value], ws = sysFor(e);
  simulate(0);
  let t = 0;
  while (t < 30) { ws.update(STEP, input, false); t += STEP; if (ws.state === 'idle') break; }
  return t;
}

let total = 1, T = 0, playing = false, last = performance.now();
let range = params.has('a') ? [+params.get('a'), +(params.get('b') ?? 99)] : null;
const tl = $('tl');
function refresh() { total = totalDuration(); T = Math.min(T, total); draw(); }

function setupSide(ws) {
  const m = ws.w.model;
  const c = m.position.clone();
  sideCam.position.set(c.x - 0.95, c.y + 0.12, c.z + 0.05);
  sideCam.lookAt(c.x, c.y - 0.03, c.z + 0.02);
}

function renderView(ws, cam, x, y, w, h) {
  renderer.setViewport(x, y, w, h); renderer.setScissor(x, y, w, h); renderer.setScissorTest(true);
  renderer.setClearColor(0x3a4350, 1); renderer.clear();
  cam.aspect = w / h; cam.updateProjectionMatrix();
  renderer.render(ws.scene, cam);
}

const labels = [];
function label(i, text, x, y) {
  let d = labels[i];
  if (!d) { d = labels[i] = document.createElement('div'); Object.assign(d.style, { position: 'fixed', color: '#fff', background: 'rgba(0,0,0,0.5)', padding: '1px 4px', font: '11px ui-monospace,monospace', pointerEvents: 'none' }); document.body.appendChild(d); }
  d.style.display = text ? 'block' : 'none'; d.textContent = text; d.style.left = x + 'px'; d.style.top = y + 'px';
}

function draw() {
  const W = innerWidth, H = innerHeight, view = $('view').value;
  labels.forEach(d => { d.style.display = 'none'; });
  renderer.setScissorTest(false); renderer.setClearColor(0x1b1f24, 1); renderer.clear();
  if (view === 'sheet' || view === 'sheetside') {
    const cols = 4, rows = 3, n = cols * rows, cw = Math.floor(W / cols), ch = Math.floor((H - 40) / rows);
    for (let i = 0; i < n; i++) {
      const A = range ? range[0] : 0, B = range ? Math.min(range[1], total) : total;
      const tt = A + (B - A) * i / (n - 1);
      const s = simulate(tt);
      const cx = (i % cols) * cw, cy = Math.floor(i / cols) * ch;
      s.ws.sun.position.set(-1, 2, 1.5); s.ws.sun.intensity = 2.2; s.ws.fill.intensity = 0.4;
      if (view === 'sheetside') setupSide(s.ws);
      renderView(s.ws, view === 'sheetside' ? sideCam : s.ws.cam, cx + 1, H - (cy + 40) - ch + 1, cw - 2, ch - 2);
      label(i, `${tt.toFixed(2)}s ${s.state} ${s.stateDur ? (s.stateT / s.stateDur).toFixed(2) : ''}`, cx + 4, cy + 44);
    }
  } else {
    const s = simulate(T);
    s.ws.sun.position.set(-1, 2, 1.5); s.ws.sun.intensity = 2.2; s.ws.fill.intensity = 0.4;
    if (view === 'side') { setupSide(s.ws); renderView(s.ws, sideCam, 0, 0, W, H); }
    else renderView(s.ws, s.ws.cam, 0, 0, W, H);
    label(0, `${T.toFixed(3)}s / ${total.toFixed(2)}s  ${s.state} local t=${s.stateDur ? (s.stateT / s.stateDur).toFixed(3) : '-'}  cues: ${cueLog.join(', ')}`, 10, H - 24);
  }
  $('t').value = total ? T / total : 0; tl.textContent = `T=${T.toFixed(2)}s`;
}

function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (playing) { T += dt; if (T > total + 0.4) T = 0; draw(); }
  requestAnimationFrame(loop);
}

$('t').addEventListener('input', e => { T = +e.target.value * total; playing = false; draw(); });
$('play').addEventListener('click', () => { playing = !playing; if (playing && T >= total) T = 0; });
['wpn', 'empty', 'need', 'view'].forEach(k => $(k).addEventListener('change', () => { T = 0; refresh(); }));
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); draw(); });

// Automated sweep: every weapon x tactical/empty x round counts (+ interrupted reloads). Steps the
// real state machine at 240 Hz and reports per-frame jumps of the gun, the support hand and any
// visible prop (camera space), NaNs, and parts not back at rest once idle.
function check({ step = 1 / 240, handJump = 0.02, gunJump = 0.012, propJump = 0.03 } = {}) {
  const issues = [], P = new THREE.Vector3(), Qd = new THREE.Quaternion();
  const snap = ws => {
    const m = ws.w.model, u = m.userData; m.updateMatrixWorld(true);
    const o = { cur: ws.cur, gun: m.position.clone(), gq: m.quaternion.clone(), hand: u.leftHand.getWorldPosition(new THREE.Vector3()), props: {} };
    for (const k of ['mag', 'magDrop', 'round', 'shell', 'belt']) if (u[k]?.visible) o.props[k] = u[k].getWorldPosition(new THREE.Vector3());
    return o;
  };
  const runs = [];
  for (const e of LIST) {
    const def = WEAPONS[e.id];
    const needs = def.perShell || def.model === 'm24' ? [1, 3, def.mag] : [Math.ceil(def.mag / 3)];
    for (const empty of [false, true]) for (const need of needs) {
      runs.push({ e, empty, need });
      if (def.perShell && need > 1 && !empty) runs.push({ e, empty, need, interrupt: 0.75 });
      if (!def.perShell && need === needs[0] && !empty) runs.push({ e, empty, need, interrupt: 0.45, kind: 'switch' });
    }
  }
  for (const r of runs) {
    sel.value = String(LIST.indexOf(r.e)); $('empty').checked = r.empty; $('need').value = r.need;
    const s0 = simulate(0), ws = s0.ws, label = `${r.e.id}${r.empty ? ' empty' : ''} need=${r.need}${r.interrupt ? ' interrupt@' + r.interrupt + (r.kind || '') : ''}`;
    let prev = snap(ws), t = 0, idleFor = 0;
    while (t < 30 && idleFor < 0.6) {
      if (r.interrupt && Math.abs(t - r.interrupt) < step / 2) {
        // switch away mid-reload, let the swap finish, then switch straight back
        if (r.kind === 'switch') { const back = ws.cur; ws.switchTo(1 - back); for (let k = 0; k < 160; k++) ws.update(step, input, false); ws.switchTo(back); }
        else ws._setState('idle', 0);
      }
      ws.update(step, input, false); t += step;
      const cur = snap(ws);
      const bad = (what, d, lim) => { if (cur.cur !== prev.cur) return; if (!(d <= lim)) issues.push(`${label}: ${what} jump ${(d * 100).toFixed(1)}cm at ${t.toFixed(3)}s (${ws.state})`); };
      bad('gun', cur.gun.distanceTo(prev.gun), gunJump);
      bad('gun-rot', 2 * Math.acos(Math.min(1, Math.abs(Qd.copy(cur.gq).dot(prev.gq)))) / 10, gunJump);
      bad('hand', cur.hand.distanceTo(prev.hand), handJump);
      for (const k in cur.props) if (prev.props[k]) bad(k, cur.props[k].distanceTo(prev.props[k]), propJump);
      if ([cur.gun.x, cur.hand.x, cur.hand.y].some(Number.isNaN)) issues.push(`${label}: NaN at ${t.toFixed(3)}`);
      prev = cur;
      idleFor = ws.state === 'idle' ? idleFor + step : 0;
    }
    const u = ws.w.model.userData;
    for (const [o, p, q] of u.rest) {
      if (o.position.distanceTo(p) > 1e-4 || Math.abs(o.quaternion.dot(q)) < 0.99999) issues.push(`${label}: ${o.type} part not at rest when idle`);
    }
    for (const k of ['round', 'shell', 'magDrop']) if (u[k]?.visible) issues.push(`${label}: ${k} still visible when idle`);
  }
  // collapse repeated jumps per run+what
  const seen = new Map();
  for (const i of issues) { const k = i.replace(/ at [\d.]+s.*$/, ''); if (!seen.has(k)) seen.set(k, i); }
  return { runs: runs.length, issues: [...seen.values()] };
}

// console / automation hooks
window.lab = {
  set(o = {}) {
    if (o.w) sel.value = String(LIST.findIndex(e => e.id === o.w));
    if (o.empty !== undefined) $('empty').checked = !!o.empty;
    if (o.need) $('need').value = o.need;
    if (o.view) $('view').value = o.view;
    if (o.range !== undefined) range = o.range;
    refresh();
    if (o.T !== undefined) { T = o.T; draw(); }
    if (o.t !== undefined) { T = o.t * total; draw(); }
    return { total, T };
  },
  get total() { return total; },
  systems, simulate, check, poseSheet,
};
if (params.has('T')) T = +params.get('T');
refresh();
requestAnimationFrame(loop);
