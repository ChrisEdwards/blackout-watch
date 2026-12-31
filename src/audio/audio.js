// Procedural audio: every sound is synthesized at load (no assets). Layered gunshots with a valley
// convolution reverb + ridge echoes, speed-of-sound delay, distance air absorption, surface footsteps,
// brass casings (rock vs mud), weather beds (rain / gusting wind), heartbeat & breathing.
// Everything in the world is a voice in 3D (_place): binaural on headphones, routed round walls and through doorways
// (propagation.js) and, if it lasts, re-routed as it and you move.
import * as THREE from 'three';
import { analyzeTake, toneMatch } from './takeAnalysis.js';
import { breathe, inTurns } from '../boot/turns.js';

let SR = 48000;
const rnd = (() => { let s = 12345; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); })();
const N = (sec) => new Float32Array(Math.max(1, Math.floor(sec * SR)));
const white = () => rnd() * 2 - 1;

function lp(x, fc) { const a = Math.exp(-2 * Math.PI * fc / SR); let y = 0; for (let i = 0; i < x.length; i++) { y = (1 - a) * x[i] + a * y; x[i] = y; } return x; }
function hp(x, fc) { const a = Math.exp(-2 * Math.PI * fc / SR); let y = 0, px = 0; for (let i = 0; i < x.length; i++) { y = a * (y + x[i] - px); px = x[i]; x[i] = y; } return x; }
function bp(x, f, q = 1) {
  const w = 2 * Math.PI * f / SR, al = Math.sin(w) / (2 * q), c = Math.cos(w);
  const b0 = al, b1 = 0, b2 = -al, a0 = 1 + al, a1 = -2 * c, a2 = 1 - al;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y; x[i] = y;
  }
  return x;
}
function add(dst, src, offset = 0, gain = 1) { const o = Math.floor(offset * SR); for (let i = 0; i < src.length && i + o < dst.length; i++) dst[i + o] += src[i] * gain; return dst; }
function env(x, attack, decay, power = 1) {
  const a = attack * SR;
  for (let i = 0; i < x.length; i++) { const t = i / SR; const e = i < a ? i / a : Math.exp(-(t - attack) / decay); x[i] *= power === 1 ? e : Math.pow(e, power); }
  return x;
}
function noiseBuf(sec) { const x = N(sec); for (let i = 0; i < x.length; i++) x[i] = white(); return x; }
function sine(sec, f0, f1 = f0, decay = 1e9, phase = 0) {
  const x = N(sec); let ph = phase;
  for (let i = 0; i < x.length; i++) { const t = i / SR; const f = f1 + (f0 - f1) * Math.exp(-t * 18); ph += 2 * Math.PI * f / SR; x[i] = Math.sin(ph) * Math.exp(-t / decay); }
  return x;
}
function norm(x, peak = 0.95) { let m = 0; for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i])); if (m > 0) for (let i = 0; i < x.length; i++) x[i] *= peak / m; return x; }
function softclip(x, d = 2) { for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * d) / Math.tanh(d); return x; }
function loopify(x, fade = 0.4) {
  const f = Math.floor(fade * SR);
  const out = x.slice(0, x.length - f);
  for (let i = 0; i < f; i++) { const k = i / f; out[i] = out[i] * k + x[x.length - f + i] * (1 - k); }
  return out;
}

// ---------- recipes ----------
function gunshot({ body = 2200, bodyDecay = 0.06, thump = 70, thumpDecay = 0.08, crack = 1, mech = 0.3, len = 0.7, sup = false }) {
  const x = N(len);
  const transient = noiseBuf(0.004); env(transient, 0.0001, 0.0012); add(x, hp(transient, 2500), 0, 1.6 * crack);
  const b = noiseBuf(len); lp(b, body); env(b, 0.0005, bodyDecay); add(x, b, 0, sup ? 0.6 : 1.4);
  const b2 = noiseBuf(len); lp(b2, body * 0.4); env(b2, 0.002, bodyDecay * 2.6); add(x, b2, 0, sup ? 0.35 : 0.7);
  const t = sine(0.3, thump * 1.8, thump, thumpDecay); add(x, t, 0, sup ? 0.4 : 1.1);
  if (mech > 0) { const m = noiseBuf(0.02); bp(m, 3800, 4); env(m, 0.0003, 0.004); add(x, m, 0.035, mech); }
  return norm(softclip(x, sup ? 1.2 : 2.6), 0.95);
}
function click(f = 3000, q = 6, decay = 0.006, len = 0.05) { const x = noiseBuf(len); bp(x, f, q); env(x, 0.0002, decay); return norm(x); }
function metal(freqs, decay = 0.15, len = 0.5) { const x = N(len); freqs.forEach((f, i) => add(x, sine(len, f, f, decay / (1 + i * 0.4), rnd() * 6), 0, 1 / (1 + i * 0.6))); const c = click(5000, 3, 0.002, 0.01); add(x, c, 0, 0.6); return norm(x, 0.8); }

// Player gunfire is layered the way AAA shooters build it (Battlefield / CoD): the recorded take is the BODY,
// re-EQ'd and saturated per weapon; a synthesized supersonic CRACK (an N-wave plus a split-second of bright
// blast) gives it presence; a SUB punch (pitch-dropping sine) gives it chest; a stereo SLAPBACK off the nearby
// trees and the valley TAIL place it; and an HDR-style DUCK dips the rest of the world for a moment, so the
// shot is loud *relative* to everything else without clipping. Levels in dB.
// Every gun shares the full chain. On top of the layers above:
//   mech:  [gain, delay s, pan] the gun's own working parts heard at the cheek weld (bolt carrier and buffer-spring
//          twang on the AR-15s, the M249's open-bolt slam with belt links chinking, the Benelli's inertia bolt,
//          the pistol slide), panned toward the ejection port. Synthesized, four variants each.
//   shape: [hold s, decay s, floor] a transient shaper on the body: the recorded takes hold near peak for 100-200 ms,
//          which at 750 rpm smears a burst into one long roar. The shaper keeps the blast and lets the tail carry
//          the space. Semi-autos keep most of their body (a single shot should ring); auto: the tighter shape for
//          every shot after the first of a burst.
//   choke: s, how fast a shot's body is released when the next one fires (voice stealing with a release).
//   room:  extra gain (dB) inside a building, where the blast is trapped and the sub pressure builds.
export const SHOT_PROFILES = {
  sniper:     { vol: 1.0,  low: [95, 4], pres: [3200, 5], air: [5000, 9], drive: 2.0, crack: 1.0, sub: [62, 36, 0.2, 0.4], slap: 0.34, duck: 9, release: 0.55, tail: 1.15,
                mech: null, shape: [0.04, 0.3, 0.65], auto: null, choke: 0.06, room: 3 },
  rifle:      { vol: 0.92, low: [110, 2.5], pres: [2800, 3], air: [6000, 5], drive: 1.4, crack: 0.55, sub: [78, 48, 0.1, 0.25], slap: 0.2, duck: 3.5, release: 0.22, tail: 1,
                mech: [0.3, 0.004, 0.35], shape: [0.012, 0.07, 0.35], auto: [0.008, 0.034, 0.15], choke: 0.022, room: 2.5 },
  lmg:        { vol: 0.95, low: [100, 3.5], pres: [2600, 3], air: [6000, 4.5], drive: 1.6, crack: 0.62, sub: [70, 42, 0.11, 0.34], slap: 0.22, duck: 4.5, release: 0.25, tail: 1,
                mech: [0.36, 0.003, 0.3], shape: [0.012, 0.075, 0.35], auto: [0.008, 0.032, 0.14], choke: 0.022, room: 2.5 },
  shotgun:    { vol: 1.0,  low: [85, 4], pres: [2400, 3], air: [6000, 4], drive: 1.7, crack: 0.5, sub: [58, 34, 0.18, 0.45], slap: 0.3, duck: 6.5, release: 0.4, tail: 1,
                mech: [0.42, 0.038, 0.3], shape: [0.035, 0.24, 0.62], auto: null, choke: 0.05, room: 3 },
  pistol:     { vol: 0.9,  low: [120, 2], pres: [3000, 3.5], air: [6500, 4], drive: 1.3, crack: 0.45, sub: [90, 55, 0.08, 0.2], slap: 0.2, duck: 3, release: 0.18, tail: 1,
                mech: [0.34, 0.002, 0.25], shape: [0.04, 0.2, 0.62], auto: null, choke: 0.04, room: 3 },
  carbineSup: { vol: 0.6,  low: [120, 2.5], pres: [2000, 0], air: [6000, -3], drive: 1.0, crack: 0, sub: [85, 55, 0.06, 0.15], slap: 0.08, duck: 1, release: 0.12, tail: 0.25,
                mech: [0.6, 0.003, 0.35], shape: [0.01, 0.05, 0.3], auto: [0.006, 0.03, 0.15], choke: 0.022, room: 2 },
};
// which synthesized action each gun's mech layer uses
const MECH = { rifle: 'mechAR', carbineSup: 'mechAR', lmg: 'mechLMG', shotgun: 'mechShotgun', pistol: 'mechPistol' };
function shotCrack(level) {
  const x = N(0.1);
  // supersonic N-wave: instant rise, linear fall through zero, instant return (~0.7 ms)
  const n = Math.floor(0.0007 * SR);
  for (let i = 0; i < n; i++) x[i] = 1 - 2 * i / n;
  const blast = noiseBuf(0.08); hp(blast, 1800); env(blast, 0.0001, 0.006); add(x, blast, 0.0002, 0.9);
  const body = noiseBuf(0.08); bp(body, 1200, 0.7); env(body, 0.0003, 0.014); add(x, body, 0, 0.6);
  const hiss = noiseBuf(0.08); bp(hiss, 6000, 0.6); env(hiss, 0.0002, 0.03); add(x, hiss, 0.0005, 0.35);   // bright muzzle-blast air
  return norm(x, 0.95 * Math.min(1, level + 0.2));
}
function shotSub([f0, f1, decay]) {
  const len = decay * 4 + 0.05;
  const x = N(len);
  let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / SR, f = f1 + (f0 - f1) * Math.exp(-t * 22);
    ph += 2 * Math.PI * f / SR;
    x[i] = Math.sin(ph) * Math.min(1, t / 0.0015) * Math.exp(-t / decay);
  }
  return norm(softclip(x, 1.6), 0.95);
}

/** the synthesized sounds, a generator for the loading screen: src/boot/turns.js */
function* buildSounds() {
  const S = {};
  for (const [k, p] of Object.entries(SHOT_PROFILES)) { if (p.crack) S['crack_' + k] = shotCrack(p.crack); S['sub_' + k] = shotSub(p.sub); }
  yield;
  S.rifle = gunshot({ body: 2600, bodyDecay: 0.055, thump: 75, crack: 1.1 });
  yield;
  S.carbineSup = gunshot({ body: 1300, bodyDecay: 0.035, thump: 90, thumpDecay: 0.04, crack: 0.25, mech: 0.6, len: 0.4, sup: true });
  yield;
  S.sniper = gunshot({ body: 2000, bodyDecay: 0.1, thump: 55, thumpDecay: 0.14, crack: 1.4, len: 1.0 });
  yield;
  S.lmg = gunshot({ body: 2300, bodyDecay: 0.06, thump: 68, crack: 1.0, mech: 0.4 });
  yield;
  S.shotgun = gunshot({ body: 1500, bodyDecay: 0.12, thump: 50, thumpDecay: 0.15, crack: 0.8, len: 0.9 });
  yield;
  S.pistol = gunshot({ body: 3000, bodyDecay: 0.04, thump: 95, thumpDecay: 0.05, crack: 1.0, len: 0.5, mech: 0.5 });
  yield;
  S.enemyRifle = gunshot({ body: 2400, bodyDecay: 0.06, thump: 72, crack: 1.0 });
  // mechanical action layers (see SHOT_PROFILES.mech), four variants each so a burst never repeats a rattle
  const ring = (f, decay, len) => sine(len, f, f * 0.985, decay, rnd() * 6);
  const vars = (fn) => [0, 1, 2, 3].map(fn);
  yield;
  S.mechAR = vars(() => { // direct impingement: carrier unlocks and slams back into the buffer, spring twangs, returns to battery
    const x = N(0.12);
    add(x, click(2600 + rnd() * 500, 3, 0.004, 0.03), 0, 0.9);
    add(x, click(1150 + rnd() * 200, 2, 0.008, 0.04), 0.004, 0.6);
    for (const f of [1650, 2750, 3900]) add(x, ring(f * (0.97 + rnd() * 0.06), 0.03, 0.1), 0.007, 0.16);
    add(x, click(3400 + rnd() * 600, 5, 0.003, 0.02), 0.042 + rnd() * 0.008, 0.7);
    return norm(x, 0.8);
  });
  yield;
  S.mechLMG = vars(() => { // open bolt: a heavy bolt group slams, the receiver rings, the feed pawl indexes, links chink away
    const x = N(0.16);
    add(x, click(820 + rnd() * 160, 1.6, 0.012, 0.06), 0, 1);
    add(x, metal([1350 + rnd() * 120, 2280, 3650], 0.028, 0.1), 0.003, 0.34);
    add(x, click(2100 + rnd() * 300, 3, 0.006, 0.03), 0.026 + rnd() * 0.01, 0.55);
    for (let k = 0; k < 5; k++) add(x, metal([4200 + rnd() * 2500, 6800 + rnd() * 1500], 0.012, 0.04), 0.014 + rnd() * 0.08, 0.14 + rnd() * 0.12);
    return norm(x, 0.85);
  });
  yield;
  S.mechShotgun = vars(() => { // inertia-driven bolt: ka-CHUNK, the hull kicked out, the carrier latch
    const x = N(0.14);
    add(x, click(760 + rnd() * 120, 2, 0.016, 0.06), 0, 1);
    add(x, metal([980 + rnd() * 80, 1900, 3100], 0.03, 0.1), 0.002, 0.3);
    add(x, click(1700 + rnd() * 300, 2.5, 0.01, 0.05), 0.034 + rnd() * 0.008, 0.85);
    return norm(x, 0.85);
  });
  yield;
  S.mechPistol = vars(() => { // slide snaps back and forward
    const x = N(0.08);
    add(x, click(3800 + rnd() * 600, 4, 0.004, 0.02), 0, 0.9);
    add(x, click(2200 + rnd() * 300, 3, 0.006, 0.03), 0.012 + rnd() * 0.004, 0.7);
    add(x, ring(5200 + rnd() * 600, 0.015, 0.05), 0.013, 0.12);
    return norm(x, 0.75);
  });
  // supersonic snap + whizz for near misses
  yield;
  { const x = N(0.35); const s = noiseBuf(0.003); hp(s, 3000); add(x, s, 0, 1.5); const w = noiseBuf(0.3); bp(w, 2600, 2); env(w, 0.01, 0.06); add(x, w, 0.004, 0.5); S.snap = norm(x); }
  yield;
  { const x = sine(0.35, 3200, 1100, 0.12); const n = noiseBuf(0.35); bp(n, 2000, 3); env(n, 0.002, 0.08); add(x, n, 0, 0.4); S.ricochet = norm(x, 0.6); }
  // hit feedback
  yield;
  { const x = add(sine(0.06, 2300, 2300, 0.012), click(6000, 2, 0.002, 0.01), 0, 0.5); S.hit = norm(x, 0.8); }
  yield;
  S.headshot = metal([3100, 4650, 6200], 0.12, 0.35);
  yield;
  { const x = N(0.9); add(x, sine(0.9, 880, 880, 0.25), 0, 0.6); add(x, sine(0.8, 1318, 1318, 0.22), 0.07, 0.5); add(x, sine(0.7, 1760, 1760, 0.15), 0.07, 0.25); S.kill = norm(x, 0.7); }
  // impacts
  yield;
  { const x = noiseBuf(0.15); lp(x, 600); env(x, 0.001, 0.03); S.impDirt = norm(x); }
  yield;
  { const x = noiseBuf(0.15); lp(x, 900); env(x, 0.001, 0.04); const s = noiseBuf(0.12); bp(s, 400, 1); env(s, 0.01, 0.05); add(x, s, 0, 0.6); S.impMud = norm(x); }
  yield;
  { const x = noiseBuf(0.12); hp(x, 1500); env(x, 0.0005, 0.012); S.impRock = norm(x); }
  yield;
  S.impMetal = metal([1850, 2730, 4400, 5900], 0.09, 0.4);
  yield;
  { const x = noiseBuf(0.15); bp(x, 650, 2.5); env(x, 0.0008, 0.03); S.impWood = norm(x); }
  yield;
  { const x = noiseBuf(0.2); lp(x, 500); env(x, 0.001, 0.05); add(x, sine(0.2, 120, 70, 0.04), 0, 0.8); S.impFlesh = norm(x); }
  yield;
  { const x = noiseBuf(0.3); bp(x, 1600, 0.8); env(x, 0.003, 0.08); S.impWater = norm(x); }
  yield;
  { const x = noiseBuf(0.2); bp(x, 2200, 1.2); env(x, 0.001, 0.02); S.impFoliage = norm(x, 0.5); }
  // casings
  yield;
  S.casingHard = [0, 1, 2].map(i => metal([4200 + i * 600, 6100 + i * 400, 8400], 0.05, 0.18));
  yield;
  S.casingSoft = [0, 1].map(() => { const x = noiseBuf(0.06); lp(x, 900); env(x, 0.001, 0.008); return norm(x, 0.4); });
  yield;
  S.shellHard = [0, 1].map(() => { const x = click(2200, 3, 0.01, 0.08); return norm(x, 0.6); });
  // footsteps
  const step = (f, q, decay, extra) => [0, 1, 2, 3].map(() => {
    const x = N(0.25); const n = noiseBuf(0.2); bp(n, f * (0.85 + rnd() * 0.3), q); env(n, 0.006, decay); add(x, n, 0, 1);
    if (extra) extra(x);
    return norm(x, 0.8);
  });
  yield;
  S.stepMud = step(420, 1.2, 0.05, x => { const s = noiseBuf(0.12); bp(s, 900, 3); env(s, 0.03, 0.03); add(x, s, 0.04, 0.5); });
  yield;
  S.stepGravel = step(2400, 0.8, 0.03, x => { for (let k = 0; k < 9; k++) add(x, click(2500 + rnd() * 3000, 4, 0.002, 0.01), 0.005 + rnd() * 0.07, 0.4); });
  yield;
  S.stepForest = step(1600, 0.9, 0.035, x => { for (let k = 0; k < 4; k++) add(x, click(1800 + rnd() * 1500, 3, 0.003, 0.02), rnd() * 0.06, 0.35); });
  yield;
  S.stepGrass = step(3000, 0.6, 0.05);
  yield;
  S.stepDirt = step(800, 1.0, 0.03);
  yield;
  S.stepRock = step(1200, 2, 0.015);
  yield;
  S.stepConcrete = step(1500, 1.6, 0.02);
  yield;
  S.stepWood = step(500, 3, 0.04);
  yield;
  S.stepMetal = step(900, 1, 0.02, x => add(x, metal([620 + rnd() * 80, 1450, 2380], 0.06, 0.2), 0, 0.5));
  yield;
  S.stepWater = step(1200, 0.7, 0.09, x => { const s = noiseBuf(0.2); bp(s, 500, 1); env(s, 0.02, 0.06); add(x, s, 0.02, 0.7); });
  // weapon handling
  yield;
  S.magOut = norm(add(click(2200, 5, 0.01, 0.12), click(900, 2, 0.03, 0.12), 0.03, 0.6));
  yield;
  S.magIn = norm(add(click(1600, 4, 0.012, 0.12), click(3400, 6, 0.005, 0.05), 0.012, 0.8));
  yield;
  S.boltRelease = norm(add(metal([1900, 3200], 0.04, 0.15), click(4200, 3, 0.004, 0.02), 0, 1));
  yield;
  S.boltCycle = norm(add(click(1400, 4, 0.02, 0.3), click(2600, 5, 0.01, 0.1), 0.18, 1));
  yield;
  S.shellLoad = norm(add(click(1200, 3, 0.015, 0.12), click(3000, 5, 0.006, 0.05), 0.03, 0.6));
  yield;
  S.lmgCover = norm(add(metal([700, 1300, 2100], 0.06, 0.3), click(800, 2, 0.04, 0.2), 0.05, 0.7));
  yield;
  S.dryFire = click(3500, 8, 0.003, 0.04);
  // pouch / webbing rustle while fetching a fresh magazine
  yield;
  { const x = N(0.32); for (let k = 0; k < 3; k++) { const n = noiseBuf(0.16); bp(n, 900 + k * 700, 0.9); env(n, 0.02, 0.05); add(x, n, k * 0.06, 0.7 - k * 0.15); } add(x, click(1100, 3, 0.01, 0.05), 0.2, 0.5); S.rustle = norm(x, 0.6); }
  // charging handle / slide drawn back: a rising metallic scrape
  yield;
  { const x = N(0.16); const n = noiseBuf(0.12); bp(n, 2600, 2.5); env(n, 0.03, 0.04); add(x, n, 0, 0.8); add(x, click(1800, 4, 0.006, 0.03), 0, 0.7); add(x, click(3600, 6, 0.004, 0.02), 0.1, 0.6); S.chargePull = norm(x, 0.7); }
  yield;
  S.switchWpn = norm(add(noiseBuf(0.2).map((v, i) => v * Math.exp(-i / SR / 0.06) * 0.3), click(2000, 4, 0.01, 0.05), 0.1, 1));
  yield;
  S.pin = metal([3800, 5200], 0.05, 0.2);
  yield;
  { const x = noiseBuf(0.35); bp(x, 700, 0.7); env(x, 0.08, 0.08); S.throw = norm(x, 0.5); }
  yield;
  S.bounce = metal([1200, 2100], 0.03, 0.12);
  // explosion
  {
    const x = N(3.2);
    add(x, sine(3.0, 90, 32, 0.6), 0, 1.4);
    const n = noiseBuf(3.0); lp(n, 1400); env(n, 0.002, 0.35); add(x, n, 0, 1.2);
    const n2 = noiseBuf(3.0); lp(n2, 300); env(n2, 0.01, 0.9); add(x, n2, 0, 1.0);
    for (let k = 0; k < 40; k++) add(x, click(1500 + rnd() * 3000, 2, 0.004, 0.03), 0.1 + rnd() * 1.6, 0.15 * (1 - k / 40));
    S.explosion = norm(softclip(x, 3), 1);
  }
  yield;
  { const x = N(0.6); const n = noiseBuf(0.05); lp(n, 2000); env(n, 0.001, 0.01); add(x, n, 0, 1); const h = noiseBuf(0.6); hp(h, 3000); env(h, 0.05, 0.3); add(x, h, 0.02, 0.4); S.smokePop = norm(x, 0.7); }
  // body
  yield;
  { const x = N(0.9); add(x, sine(0.15, 60, 45, 0.05), 0, 1); add(x, sine(0.15, 55, 40, 0.04), 0.16, 0.7); S.heartbeat = norm(lp(x, 200), 1); }
  yield;
  { const x = noiseBuf(1.6); bp(x, 900, 0.6); for (let i = 0; i < x.length; i++) { const t = i / SR; x[i] *= Math.sin(Math.PI * Math.min(1, t / 0.7)) ** 2 * (t < 0.7 ? 1 : 0) + (t > 0.85 ? Math.sin(Math.PI * Math.min(1, (t - 0.85) / 0.7)) ** 2 * 0.7 : 0); } S.breath = norm(x, 0.5); }
  yield;
  { const x = noiseBuf(0.5); bp(x, 2500, 1.5); for (let i = 0; i < x.length; i++) x[i] *= (Math.sin(i / SR * 90) > 0 ? 1 : 0.3) * Math.exp(-i / SR / 0.25); S.velcro = norm(x, 0.6); }
  yield;
  { const x = noiseBuf(0.6); lp(x, 400); env(x, 0.005, 0.1); add(x, sine(0.3, 70, 50, 0.06), 0, 1); S.land = norm(x, 0.8); }
  yield;
  { const x = noiseBuf(0.7); bp(x, 800, 0.7); env(x, 0.02, 0.25); S.slide = norm(x, 0.5); }
  yield;
  { const x = noiseBuf(0.6); lp(x, 350); env(x, 0.004, 0.12); add(x, noiseBuf(0.4).map((v, i) => v * Math.exp(-i / SR / 0.05) * 0.3), 0.1, 1); S.bodyfall = norm(x, 0.9); }
  yield;
  { const x = noiseBuf(0.8); hp(x, 2500); env(x, 0.001, 0.12); for (let k = 0; k < 14; k++) add(x, metal([3000 + rnd() * 5000], 0.05, 0.15), rnd() * 0.4, 0.3); S.glassBreak = norm(x); }
  // UI / radio
  yield;
  S.uiClick = click(2800, 4, 0.004, 0.04);
  yield;
  { const x = noiseBuf(0.18); bp(x, 1800, 1.4); env(x, 0.002, 0.05); S.squelch = norm(x, 0.5); }
  yield;
  { const x = N(0.5); add(x, sine(0.25, 660, 660, 0.1), 0, 0.5); add(x, sine(0.3, 990, 990, 0.12), 0.12, 0.5); S.objective = norm(x, 0.6); }
  yield;
  S.beep = norm(sine(0.1, 1800, 1800, 0.05), 0.5);
  yield;
  S.deny = norm(sine(0.15, 300, 300, 0.08), 0.5);
  // loops
  yield;
  { const x = noiseBuf(6.4); hp(x, 900); lp(x, 7000); for (let k = 0; k < 2400; k++) add(x, click(2500 + rnd() * 5000, 3, 0.002, 0.01), rnd() * 6.3, 0.15 + rnd() * 0.25); S.rainLoop = loopify(norm(x, 0.6)); }
  yield;
  { const x = noiseBuf(8.4); lp(x, 380); lp(x, 380); for (let i = 0; i < x.length; i++) x[i] *= 0.7 + 0.3 * Math.sin(i / SR * 0.9) * Math.sin(i / SR * 0.37 + 1); S.windLoop = loopify(norm(x, 0.7)); }
  yield;
  { const x = N(8.4); for (let k = 0; k < 90; k++) { const t0 = rnd() * 8; const f = 4200 + rnd() * 900; for (let c = 0; c < 3; c++) add(x, sine(0.03, f, f, 0.01), t0 + c * 0.045, 0.05 + rnd() * 0.05); } for (let k = 0; k < 3; k++) { const t0 = 1 + rnd() * 6; add(x, sine(0.5, 380, 360, 0.25), t0, 0.06); add(x, sine(0.6, 380, 350, 0.3), t0 + 0.6, 0.05); } S.forestLoop = loopify(x); }
  yield;
  { const x = noiseBuf(5.4); bp(x, 700, 0.5); for (let k = 0; k < 400; k++) add(x, sine(0.05, 300 + rnd() * 900, 200 + rnd() * 400, 0.015), rnd() * 5.3, 0.2); S.creekLoop = loopify(norm(x, 0.6)); }
  yield;
  { const x = N(2.4); for (let k = 0; k < 2.4 * 18; k++) { const n = noiseBuf(0.05); lp(n, 160); env(n, 0.004, 0.02); add(x, n, k / 18, 1); } const w = sine(2.4, 5800, 5800, 1e9); add(x, w, 0, 0.02); const r = noiseBuf(2.4); lp(r, 900); add(r, r, 0, 0); add(x, r, 0, 0.15); S.heliLoop = loopify(norm(x, 0.9), 0.2); }
  yield;
  { const x = N(2.0); let ph = 0; for (let i = 0; i < x.length; i++) { const t = i / SR; const f = 750 + 380 * Math.sin(t * Math.PI * 2 / 1.6 * 1.25); ph += 2 * Math.PI * f / SR; x[i] = Math.sign(Math.sin(ph)) * 0.25 + Math.sin(ph) * 0.4; } lp(x, 2500); S.alarmLoop = loopify(norm(x, 0.6), 0.1); }
  yield;
  { const x = N(2.2); let ph = 0; for (let i = 0; i < x.length; i++) { const t = i / SR; ph += 2 * Math.PI * (38 + 3 * Math.sin(t * 9)) / SR; x[i] = Math.sin(ph) * 0.6 + Math.sin(ph * 2.02) * 0.3 + Math.sin(ph * 3.1) * 0.15; } const n = noiseBuf(2.2); lp(n, 300); add(x, n, 0, 0.3); S.truckLoop = loopify(norm(x, 0.7), 0.2); }
  yield;
  { const x = noiseBuf(4.4); lp(x, 900); for (let k = 0; k < 220; k++) add(x, click(800 + rnd() * 2500, 2, 0.004, 0.02), rnd() * 4.3, 0.4); S.fireLoop = loopify(norm(x, 0.6)); }
  yield;
  { const x = noiseBuf(3.2); hp(x, 2000); for (let i = 0; i < x.length; i++) x[i] *= 0.6 + 0.4 * Math.sin(i / SR * 37); S.hissLoop = loopify(norm(x, 0.4)); }
  // thunder
  yield;
  { const x = N(5); const n = noiseBuf(5); lp(n, 220); for (let i = 0; i < n.length; i++) { const t = i / SR; n[i] *= Math.exp(-t / 1.6) * (0.6 + 0.4 * Math.sin(t * 3.1) * Math.sin(t * 1.3)); } add(x, n, 0, 1); const c = noiseBuf(0.3); lp(c, 1500); env(c, 0.01, 0.08); add(x, c, 0.05, 0.6); S.thunder = norm(x, 1); }
  return S;
}

// MP3 encoders pad the start with silence; a gunshot must start on the trigger pull
function trimLead(ctx, b) {
  const chans = Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i));
  let i = 0;
  while (i < b.length && chans.every((d) => Math.abs(d[i]) < 0.0015)) i++;
  i = Math.max(0, i - 8);
  if (i < 16) return b;
  const out = ctx.createBuffer(b.numberOfChannels, b.length - i, b.sampleRate);
  chans.forEach((d, ch) => out.copyToChannel(d.subarray(i), ch));
  return out;
}
// a seamless loop: drop trailing padding, then crossfade the tail into the head (equal power)
function loopSeam(ctx, b, fade = 0.35) {
  const chans = Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i));
  let end = b.length;
  while (end > 1 && chans.every((d) => Math.abs(d[end - 1]) < 0.0015)) end--;
  const F = Math.min(Math.floor(fade * b.sampleRate), Math.floor(end / 4));
  const out = ctx.createBuffer(b.numberOfChannels, end - F, b.sampleRate);
  chans.forEach((d, ch) => {
    const o = d.slice(0, end - F);
    for (let i = 0; i < F; i++) { const k = i / F; o[i] = d[i] * Math.sin(k * Math.PI / 2) + d[end - F + i] * Math.cos(k * Math.PI / 2); }
    out.copyToChannel(o, ch);
  });
  return out;
}

function makeIR(ctx) {
  const len = 3.2, sr = ctx.sampleRate;
  const ir = ctx.createBuffer(2, Math.floor(len * sr), sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    let lpState = 0;
    for (let i = 0; i < d.length; i++) {
      const t = i / sr;
      const k = Math.exp(-2.0 * t / 0.9 * 1.4);
      const cutoff = Math.exp(-t * 1.3);
      const v = (Math.random() * 2 - 1) * k;
      lpState = lpState + (v - lpState) * (0.08 + 0.9 * cutoff);
      d[i] = lpState * 0.6;
    }
    // early reflections & ridge echoes (slapback off the valley walls)
    const echoes = ch ? [[0.017, 0.35], [0.13, 0.22], [0.41, 0.16], [0.96, 0.1], [1.55, 0.06]] : [[0.023, 0.33], [0.17, 0.2], [0.36, 0.17], [1.08, 0.09], [1.8, 0.05]];
    for (const [tt, g] of echoes) {
      const o = Math.floor(tt * sr);
      for (let j = 0; j < 900 && o + j < d.length; j++) d[o + j] += (Math.random() * 2 - 1) * g * Math.exp(-j / 200);
    }
  }
  return ir;
}

// A small concrete room (the TOC bunker, about 5 x 8 x 2.7 m, plywood-lined): dense early reflections from the
// first-order image sources, a flutter echo between the long walls, and a ~0.55 s darkening decay.
function makeRoomIR(ctx) {
  const len = 0.9, sr = ctx.sampleRate;
  const ir = ctx.createBuffer(2, Math.floor(len * sr), sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    let lpState = 0;
    for (let i = 0; i < d.length; i++) {
      const t = i / sr;
      const k = Math.exp(-6.9 * t / 0.55) * Math.min(1, t / 0.004);
      lpState += ((Math.random() * 2 - 1) * k - lpState) * (0.12 + 0.75 * Math.exp(-t * 7));
      d[i] = lpState * 0.5;
    }
    const er = ch ? [[0.0042, 0.5], [0.0071, 0.42], [0.0115, 0.36], [0.0158, 0.3], [0.0236, 0.22]] : [[0.0051, 0.48], [0.0083, 0.4], [0.0102, 0.37], [0.0171, 0.28], [0.0264, 0.2]];
    for (const [tt, g] of er) { const o = Math.floor(tt * sr); for (let j = 0; j < 240 && o + j < d.length; j++) d[o + j] += (Math.random() * 2 - 1) * g * Math.exp(-j / 50); }
    for (let n = 1; n < 9; n++) { const o = Math.floor((0.029 * n + (ch ? 0.0013 : 0)) * sr); for (let j = 0; j < 200 && o + j < d.length; j++) d[o + j] += (Math.random() * 2 - 1) * 0.12 * Math.exp(-n / 3) * Math.exp(-j / 60); }
  }
  return ir;
}

// A steel ship's hold (about 25 x 16 x 8 m): sparse, hard early echoes, then a long ringing decay that keeps its brightness
// and hums on the plates' own low modes.
function makeHallIR(ctx) {
  const sr = ctx.sampleRate, ir = ctx.createBuffer(2, Math.floor(2.4 * sr), sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch); let y = 0;
    for (let i = 0; i < d.length; i++) {
      const t = i / sr, k = Math.exp(-6.9 * t / 1.9) * Math.min(1, t / 0.03);
      y += ((Math.random() * 2 - 1) * k - y) * (0.16 + 0.6 * Math.exp(-t * 2.2)); d[i] = y * 0.42;
      for (const [f, g] of [[87, 0.05], [143, 0.035], [231, 0.02]]) d[i] += Math.sin(2 * Math.PI * f * (1 + ch * 0.004) * t) * g * k;
    }
    for (const [tt, g] of ch ? [[0.021, 0.4], [0.047, 0.32], [0.071, 0.26], [0.118, 0.2], [0.166, 0.14]] : [[0.024, 0.4], [0.043, 0.34], [0.079, 0.25], [0.109, 0.2], [0.173, 0.13]]) {
      const o = Math.floor(tt * sr); for (let j = 0; j < 500 && o + j < d.length; j++) d[o + j] += (Math.random() * 2 - 1) * g * Math.exp(-j / 110);
    }
  }
  return ir;
}

const SOUND = 343, MAX_VOICES = 56, ROUTES = 3; // m/s; world voices alive at once; lasting voices re-routed per frame
const HRTF_VOICES = { low: 10, medium: 16, high: 24, ultra: 32 };
// seconds a lasting sound takes to follow a new route: quick for a small change, slower when a way opens or shuts altogether
export const glide = (from, to) => 0.09 + 0.2 * Math.min(1, Math.abs(Math.log2(Math.max(0.03, to) / Math.max(0.03, from))) / 4);
const step01 = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Audio {
  constructor() {
    this.ready = false;
    this.listener = { pos: new THREE.Vector3(), fwd: new THREE.Vector3(0, 0, -1) };
    this.world = null;           // Propagation: set once the level's colliders exist; without it sound is free-field
    this.live = new Set();       // world voices playing now
    this.output = 'headphones';  // 'headphones': binaural (HRTF); 'speakers': level panning, which is all speakers can use
    this.maxHrtf = HRTF_VOICES.high; this.hrtf = 0; this._next = 0;
    this.volume = 0.8;
    this.loops = {};
  }

  // Builds the graph and the synth fallbacks, then decodes the ElevenLabs recordings in public/audio
  // (scripts/audio) over them by name, then starts the ambience beds. Missing files just keep the synth.
  /** onProgress(done, total) counts recordings; get(path): where a file's bytes come from (src/boot/downloads.js, which counts them) */
  async init({ base = import.meta.env.BASE_URL, onProgress, get, beds = true, recordings = true, context } = {}) {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    // Linux browsers mix on an ordinary-priority thread with the smallest buffer the device allows, and any busy moment is a gap in the
    // sound. A few more milliseconds in hand there; macOS and Windows give the thread real-time priority
    const linux = /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);
    this.ctx = context ?? new AC({ latencyHint: linux ? 'balanced' : 'interactive' }); // (an OfflineAudioContext in scripts/checks/sound.js)
    SR = this.ctx.sampleRate;
    const c = this.ctx;
    this.master = c.createGain(); this.master.gain.value = this.volume;
    this.comp = c.createDynamicsCompressor();
    this.comp.threshold.value = -14; this.comp.knee.value = 8; this.comp.ratio.value = 4; this.comp.attack.value = 0.003; this.comp.release.value = 0.2;
    this.master.connect(this.comp).connect(c.destination);
    // world sound (sfx, ambience, reverb) runs through `duck`, which dips under radio traffic
    this.duck = c.createGain(); this.duck.connect(this.master);
    this.sfx = c.createGain();
    // HDR duck: loud player shots briefly dip the whole world (ambience, other sfx, reverb) beneath them
    this.hdr = c.createGain(); this.hdr.connect(this.duck);
    this.amb = c.createGain(); this.amb.connect(this.hdr);
    this.ui = c.createGain(); this.ui.connect(this.master);
    this.radioBus = c.createGain(); this.radioBus.connect(this.master);
    this.musicBus = c.createGain(); this.musicBus.gain.value = 0.55; this.musicBus.connect(this.master);
    this.reverb = c.createConvolver(); await breathe(); this.reverb.buffer = makeIR(c); await breathe();
    this.revGain = c.createGain(); this.revGain.gain.value = 0.55;
    this.reverb.connect(this.revGain).connect(this.hdr);
    // muffled "dulled hearing" low-pass on everything except UI (explosions / low health)
    this.muffle = c.createBiquadFilter(); this.muffle.type = 'lowpass'; this.muffle.frequency.value = 20000;
    this.sfx.connect(this.muffle).connect(this.hdr);
    // the player's own gun: its own bus (not ducked by itself), still dulled by hearing loss, then a gentle
    // look-ahead-free limiter so stacked layers never clip
    this.gunMuffle = c.createBiquadFilter(); this.gunMuffle.type = 'lowpass'; this.gunMuffle.frequency.value = 20000;
    this.gunLim = c.createDynamicsCompressor();
    this.gunLim.threshold.value = -3; this.gunLim.knee.value = 2; this.gunLim.ratio.value = 12; this.gunLim.attack.value = 0.001; this.gunLim.release.value = 0.08;
    this.gunBus = c.createGain(); this.gunBus.connect(this.gunMuffle).connect(this.gunLim).connect(this.duck);
    // indoor acoustics: inside a building the shot fills a small room instead of rolling off the valley walls
    this.room = 0;
    this.roomVerb = c.createConvolver(); this.roomVerb.buffer = makeRoomIR(c); await breathe();
    this.roomOut = c.createGain(); this.roomOut.gain.value = 0;
    this.roomVerb.connect(this.roomOut).connect(this.gunMuffle);
    this.hallVerb = c.createConvolver(); this.hallVerb.buffer = makeHallIR(c); await breathe(); // the same, for big steel spaces
    this.hallOut = c.createGain(); this.hallOut.gain.value = 0;
    this.hallVerb.connect(this.hallOut).connect(this.gunMuffle);
    this.sfxRoom = c.createGain(); this.sfxRoom.gain.value = 0; this.sfx.connect(this.sfxRoom).connect(this.roomVerb); this.sfxRoom.connect(this.hallVerb); // footsteps, brass, voices
    { const warm = c.createPanner(); warm.panningModel = 'HRTF'; warm.connect(this.sfx); setTimeout(() => warm.disconnect(), 3000); } // the browser fetches its ear model on first use: have it ready
    this.tailFilt = c.createBiquadFilter(); this.tailFilt.type = 'lowpass'; this.tailFilt.frequency.value = 20000;
    this.tailGain = c.createGain(); this.tailFilt.connect(this.tailGain).connect(this.gunBus);
    this.shapers = {};
    const raw = await inTurns(buildSounds());
    this.buffers = {}; this.gains = {}; this.voices = {}; this.music = {}; this._last = {};
    const toBuf = (arr) => { const b = c.createBuffer(1, arr.length, SR); b.copyToChannel(arr, 0); return b; };
    for (const [k, v] of Object.entries(raw)) this.buffers[k] = Array.isArray(v) ? v.map(toBuf) : toBuf(v);
    this.ready = true;
    if (recordings) try { await this._loadRecorded(new URL('audio/', new URL(base, location.href)).href, onProgress, get); } catch (e) { console.warn('[audio] recordings unavailable, using synth', e); }
    if (beds) this._startBeds();
  }

  async _loadRecorded(root, onProgress, get = path => fetch(new URL('../' + path, root)).then(r => (r.ok ? r.arrayBuffer() : null))) {
    const json = (f) => fetch(root + f).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
    const [sfx, voice, music] = await Promise.all([json('sfx.json'), json('voice.json'), json('music.json')]);
    const jobs = [];
    for (const [name, e] of Object.entries(sfx)) {
      if (!e.files?.length) continue;
      const takes = new Array(e.files.length);
      e.files.forEach((f, i) => jobs.push(['sfx/' + f, (b) => { takes[i] = e.loop ? loopSeam(this.ctx, b) : b; }]));
      jobs.push([null, () => { const ok = takes.filter(Boolean); if (ok.length) { this.buffers[name] = ok.length === 1 && e.loop ? ok[0] : ok; this.gains[name] = e.gain ?? 1; } }]);
    }
    for (const [id, e] of Object.entries(voice)) jobs.push(['voice/' + e.file, (b) => { this.voices[id] = b; }]);
    for (const [id, e] of Object.entries(music)) jobs.push(['music/' + e.file, (b) => { this.music[id] = { ...e, buffer: e.loop ? loopSeam(this.ctx, b, 2) : b }; }]);
    const fetches = jobs.filter((j) => j[0]).length;
    let done = 0, next = 0;
    const worker = async () => {
      for (let j; (j = jobs[next++]);) {
        const [path, use] = j;
        if (!path) continue; // assembly entries run once every take is decoded
        try {
          const bytes = await get('audio/' + path);
          if (bytes) { const b = await this.ctx.decodeAudioData(bytes); await breathe(); use(trimLead(this.ctx, b)); }
        } catch (e) { /* keep the synth for this one */ }
        onProgress?.(++done, fetches);
      }
    };
    await Promise.all(Array.from({ length: 10 }, worker));
    for (const j of jobs) if (!j[0]) j[1]();
    await inTurns(this._analyzeShots());
    await inTurns(this._levelTakes());
    this.recorded = { sfx: Object.keys(sfx).length, voice: Object.keys(this.voices).length, music: Object.keys(this.music).length };
  }

  // Clean every recorded gunshot take the way a sound designer would by hand (src/audio/takeAnalysis.js): start
  // on the blast, cut before a second shot, and match each take's tone to its family's median.
  *_analyzeShots() {
    this.takeMeta = new Map();
    for (const name of Object.keys(SHOT_PROFILES)) {
      yield;
      const b = this.buffers[name];
      const takes = Array.isArray(b) ? b : b ? [b] : [];
      const metas = takes.map((buf) => ({ buf, ...analyzeTake(buf.getChannelData(0), buf.sampleRate) }));
      if (metas.length > 1) toneMatch(metas, 4.5); else metas.forEach((m) => { m.lowFix = 0; m.highFix = 0; });
      for (const m of metas) this.takeMeta.set(m.buf, m);
    }
  }

  // Loudness-match the takes of each gunfire family: variations should differ in character, never in level
  // (a 6 dB quieter take is what made some sniper shots sound muffled). Gain per take = family max / take,
  // measured as the loudest 40 ms RMS window, capped at +9 dB.
  *_levelTakes() {
    this.takeGain = new Map();
    for (const name of Object.keys(SHOT_PROFILES).concat(['enemyRifle', 'enemyRifleFar', 'tailSniper', 'tailRifle', 'tailShotgun', 'tailPistol'])) {
      yield;
      const b = this.buffers[name];
      if (!Array.isArray(b) || b.length < 2) continue;
      const lv = b.map(buf => {
        const d = buf.getChannelData(0), w = Math.floor(0.04 * buf.sampleRate), n = Math.min(d.length, Math.floor(0.6 * buf.sampleRate));
        let best = 0, acc = 0;
        for (let i = 0; i < n; i++) { acc += d[i] * d[i]; if (i >= w) acc -= d[i - w] * d[i - w]; if (i >= w) best = Math.max(best, acc / w); }
        return Math.sqrt(best) || 1e-6;
      });
      const top = Math.max(...lv);
      b.forEach((buf, i) => this.takeGain.set(buf, Math.min(2.8, top / lv[i])));
    }
  }

  now() { return this.ctx?.currentTime ?? 0; }

  // The player's own shot, layered (see SHOT_PROFILES). `when` is an audio-clock time: full-auto fire is scheduled
  // on the weapon's exact cyclic-rate grid rather than on frame boundaries (see WeaponSystem._fire), so each gun
  // keeps its own rhythm at any frame rate. `n` is the shot's index in the current burst.
  playerShot(name, { when = 0, n = 0 } = {}) {
    const P = SHOT_PROFILES[name];
    if (!this.ready || !P || !this.buffers[name]) return this.play(name, { volume: 0.95 });
    const c = this.ctx, t = Math.max(c.currentTime, when || 0);
    const room = this.room, out = 1 - room;
    const buf = this._buf(name), M = this.takeMeta?.get(buf) ?? { off: 0, end: null, lowFix: 0, highFix: 0 };
    const bq = (type, f, gain, q = 0.8) => { const nd = c.createBiquadFilter(); nd.type = type; nd.frequency.value = f; nd.gain.value = gain; nd.Q.value = q; return nd; };
    // choke the previous shot's body so a stream of fire articulates shot by shot
    const prev = this._shot;
    if (prev && prev.until > t) { prev.choke.gain.setTargetAtTime(0, t, P.choke / 3); try { prev.src.stop(t + P.choke * 4); } catch (e) { /* stopped */ } }
    const src = c.createBufferSource(); src.buffer = buf;
    src.playbackRate.value = 1 + 0.03 * (Math.random() * 2 - 1);
    const tiltL = bq('lowshelf', 160, M.lowFix), tiltH = bq('highshelf', 2800, M.highFix);
    const low = bq('lowshelf', P.low[0], P.low[1] + room * 2.5), pres = bq('peaking', P.pres[0], P.pres[1] - room * 1.5, 0.9), air = bq('highshelf', P.air[0], P.air[1]);
    const sat = c.createWaveShaper(); sat.curve = this._shaper(P.drive); sat.oversample = '4x';
    // transient shaper: hold the blast, then fall to a floor the tail and reflections fill
    const [hold, decay, floor] = (n > 0 && P.auto) || P.shape;
    const shape = c.createGain();
    shape.gain.setValueAtTime(1, t); shape.gain.setValueAtTime(1, t + hold); shape.gain.setTargetAtTime(floor + room * 0.15, t + hold, decay);
    const len = (M.end ?? buf.duration) - M.off;
    if (M.end != null) shape.gain.setTargetAtTime(0, t + len - 0.012, 0.006); // the take's second shot never plays
    const choke = c.createGain();
    const g = c.createGain(); g.gain.value = P.vol * (this.gains[name] ?? 1) * (this.takeGain?.get(buf) ?? 1) / Math.tanh(P.drive * 0.7) * Math.pow(10, room * P.room / 20);
    src.connect(tiltL).connect(tiltH).connect(low).connect(pres).connect(air).connect(sat).connect(shape).connect(choke).connect(g).connect(this.gunBus);
    src.start(t, M.off);
    src.stop(t + len + 0.05);
    this._shot = { src, choke, until: t + len };
    // transient crack, sub punch and the action, sample-aligned with the body
    const layer = (bufName, vol, delay = 0, pan = 0, rate = 1) => {
      const b = this.buffers[bufName]; if (!b) return null;
      const s2 = c.createBufferSource(); s2.buffer = Array.isArray(b) ? this._buf(bufName) : b; s2.playbackRate.value = rate * (1 + 0.04 * (Math.random() * 2 - 1));
      const g2 = c.createGain(); g2.gain.value = vol;
      let head = s2.connect(g2);
      if (pan) { const pn = c.createStereoPanner(); pn.pan.value = pan; head = head.connect(pn); }
      head.connect(this.gunBus); s2.start(t + delay); return g2;
    };
    if (P.crack) layer('crack_' + name, P.crack * 0.8 * (1 - room * 0.25));
    layer('sub_' + name, P.sub[3] * 0.8 * (1 + room * 0.6));
    if (P.mech && MECH[name]) layer(MECH[name], P.mech[0] * (1 + room * 0.3), P.mech[1], P.mech[2]);
    // stereo slapback: the treeline throws the blast back a few tens of ms later, darker, split left / right
    if (P.slap > 0 && out > 0.05) {
      // where there is a real wall, hull or hillside to answer, it answers: from its side, as late as it is far and as bright
      // as it is hard (Modern Warfare 2019 traces its weapon reflections the same way). Otherwise the treeline does.
      const real = this.world?.reflections(this.listener.yaw ?? 0) ?? [];
      for (const side of [-1, 1]) {
        const R = real.find(q => q.side === side);
        const dt = R ? 0.004 + 2 * R.dist / SOUND : side < 0 ? 0.024 + Math.random() * 0.01 : 0.037 + Math.random() * 0.015;
        const lpF = bq('lowpass', R ? 1300 + 4200 * R.bright : 2400, 0, 0.7);
        const d = c.createDelay(0.25); d.delayTime.value = dt;
        const pn = c.createStereoPanner(); pn.pan.value = R ? R.pan * 0.9 : side * 0.8;
        const sg = c.createGain(); sg.gain.value = P.slap * out * (R ? 0.5 + 1.6 * R.gain : 1);
        g.connect(lpF).connect(d).connect(pn).connect(sg).connect(this.gunBus);
      }
      // a little of it feeds the valley reverb too
      const rv = c.createGain(); rv.gain.value = 0.3 * P.tail * out; g.connect(rv).connect(this.reverb);
    }
    // indoors: the room's own reflections
    if (room > 0.05) { const rs = c.createGain(); rs.gain.value = 0.55 * room; g.connect(rs).connect(this.roomVerb); rs.connect(this.hallVerb); }
    // HDR duck of the world (deeper indoors, where the shot is louder still)
    const duck = P.duck + room * 3;
    if (duck > 0.5) {
      const h = this.hdr.gain, to = Math.pow(10, -duck / 20);
      h.cancelScheduledValues(t); h.setValueAtTime(Math.min(h.value, 1), t);
      h.linearRampToValueAtTime(to, t + 0.01);
      h.setTargetAtTime(1, t + 0.06, P.release / 3);
    }
    return src;
  }

  // a burst just ended: the valley answers it, swelling with the number of rounds (a long burst wakes the ridge)
  burstEnd(n) {
    const tl = this._tail; if (!tl || n < 3) return;
    const t = this.ctx.currentTime, k = Math.min(1.6, 1 + (n - 2) * 0.07);
    tl.g.gain.setTargetAtTime(tl.base * k, t, 0.05);
  }

  // inside (1) or out (0): eased, so stepping through the bunker door opens the sound up rather than switching it
  setRoom(target, dt) {
    if (!this.ready) return;
    // the fan knows how closed in this spot is and how big: an alley between containers rings a little, a hold rings long
    const S = this.world && !this.bypass ? this.world.space : { closed: 0, size: 6 };
    target = Math.max(target, 0.5 * step01(0.6, 0.95, S.closed));
    this.hall = (this.hall ?? 0) + (step01(4.5, 9.5, S.size) - (this.hall ?? 0)) * (1 - Math.exp(-3 * dt));
    this.room += (target - this.room) * (1 - Math.exp(-6 * dt));
    if (Math.abs(this.room - target) < 0.002) this.room = target;
    const t = this.ctx.currentTime, r = this.room;
    this.roomOut.gain.setTargetAtTime(r * 0.9 * (1 - 0.85 * this.hall), t, 0.05);
    this.hallOut.gain.setTargetAtTime(r * 0.8 * this.hall, t, 0.05);
    this.sfxRoom.gain.setTargetAtTime(r * 0.22, t, 0.05);
    this.tailGain.gain.setTargetAtTime(1 - r * 0.8, t, 0.05);
    this.tailFilt.frequency.setTargetAtTime(20000 * Math.pow(0.09, r), t, 0.05);
  }

  _shaper(drive) {
    const key = drive.toFixed(2);
    if (this.shapers[key]) return this.shapers[key];
    const n = 2048, curve = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curve[i] = Math.tanh(x * drive * 0.7); }
    return (this.shapers[key] = curve);
  }

  resume() { if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); }
  setVolume(v) { this.volume = v; if (this.master) this.master.gain.value = v; }
  has(name) { return !!this.buffers?.[name]; }

  // random take, never the same one twice running
  _buf(name) {
    const b = this.buffers[name];
    if (!Array.isArray(b)) return b;
    if (b.length === 1) return b[0];
    let i = Math.floor(Math.random() * (b.length - 1));
    if (i >= (this._last[name] ?? -1)) i++;
    this._last[name] = i;
    return b[i];
  }

  play(name, opts = {}) {
    if (!this.ready || !this.buffers[name]) return null;
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this._buf(name);
    src.playbackRate.value = (opts.rate ?? 1) * (1 + (opts.vary ?? 0.04) * (Math.random() * 2 - 1));
    const g = c.createGain(); g.gain.value = (opts.volume ?? 1) * (this.gains[name] ?? 1) * (this.takeGain?.get(src.buffer) ?? 1);
    src.connect(g).connect(opts.bus === 'ui' ? this.ui : this.sfx);
    if (opts.reverb) { const s = c.createGain(); s.gain.value = opts.reverb; g.connect(s).connect(this.reverb); }
    src.start(c.currentTime + (opts.delay ?? 0));
    return src;
  }

  // ---------------- sound in the world ----------------
  /** 'headphones' or 'speakers'; what is already playing changes over too */
  setOutput(mode, quality) {
    this.output = mode; if (quality) this.maxHrtf = Math.min(this._hrtfCap ?? 99, HRTF_VOICES[quality] ?? this.maxHrtf);
    if (mode === 'speakers') for (const v of this.live) if (v.hrtf) { v.pan.panningModel = 'equalpower'; v.hrtf = false; this.hrtf--; }
    if (mode === 'headphones') for (const v of this.live) if (v.loop && !v.hrtf && v.opts.route !== false) { v.pan.panningModel = 'HRTF'; v.hrtf = true; this.hrtf++; }
  }

  // Where a sound seems to come from and what is left of it: the way it takes round the level, the air it crosses, the ears it meets
  _hear(pos, opts, out) {
    if (this.world && !this.bypass && opts.route !== false) this.world.route(pos, out);
    else { out.pos.copy(pos); out.dist = pos.distanceTo(this.listener.pos); out.gain = 1; out.cutoff = 20000; out.open = 1; }
    const L = this.listener, dx = out.pos.x - L.pos.x, dy = out.pos.y - L.pos.y, dz = out.pos.z - L.pos.z, d = Math.hypot(dx, dy, dz) || 1;
    out.up = dy / d;
    out.front = (dx * L.fwd.x + dy * L.fwd.y + dz * L.fwd.z) / d;
    // Someone else's ears never quite fit: with a generic ear model, front and back are what get confused. Real ears shade what
    // is behind them, so shade it a little more than the model does.
    const shade = 1 - 0.55 * step01(0.1, 0.9, -out.front) * step01(0.5, 3, d);
    out.cutoff = Math.max(320, Math.min(20000, out.cutoff, 20000 * Math.exp(-out.dist / (opts.absorb ?? 90))) * shade);
    return out;
  }

  // The nodes of one world voice: input → dulling → panner → level → bus, plus a share to the valley reverb, which walls
  // hold back less than they hold back the direct sound (that is what makes a sound next door sound next door)
  _place(pos, opts, loop) {
    const c = this.ctx, t = c.currentTime;
    const v = { pos: pos.clone(), opts, loop, heard: this._hear(pos, opts, { pos: new THREE.Vector3() }), t0: t, last: t };
    v.filt = c.createBiquadFilter(); v.filt.type = 'lowpass'; v.filt.Q.value = 0.5; v.filt.frequency.value = v.heard.cutoff;
    // energy around 8 kHz is heard as height, wherever it comes from (Blauert's directional bands): a cue the generic ears lack
    v.high = c.createBiquadFilter(); v.high.type = 'peaking'; v.high.frequency.value = 8000; v.high.Q.value = 0.8; v.high.gain.value = this._lift(v.heard);
    v.near = c.createGain(); v.near.gain.value = v.heard.gain;
    v.pan = c.createPanner();
    v.hrtf = this.output === 'headphones' && !opts.plain && (loop || this.hrtf < this.maxHrtf);
    if (v.hrtf) this.hrtf++;
    v.pan.panningModel = v.hrtf ? 'HRTF' : 'equalpower';
    v.pan.distanceModel = 'inverse'; v.pan.refDistance = opts.ref ?? 4; v.pan.rolloffFactor = opts.rolloff ?? 1.1; v.pan.maxDistance = 10000;
    const q = v.heard.pos; v.pan.positionX.value = q.x; v.pan.positionY.value = q.y; v.pan.positionZ.value = q.z;
    v.in = v.filt; v.filt.connect(v.high).connect(v.near).connect(v.pan); v.out = v.pan;
    if (opts.size) { // something big and close is all around you, not a point: part of it leaves the panner as you come up to it
      v.wide = c.createGain(); v.wide.gain.value = 0; v.near.connect(v.wide); this._spread(v, 0);
    }
    this.live.add(v);
    return v;
  }
  _lift(h) { return h.up > 0 ? 9 * step01(0.12, 0.8, h.up) : -9 * step01(0.12, 0.7, -h.up); }
  _spread(v, tau) {
    const d = v.heard.dist, k = 1 - step01(0.35 * v.opts.size, 1.3 * v.opts.size, d), ref = v.pan.refDistance;
    const g = Math.sin(k * Math.PI / 2) * 0.7 * ref / (ref + v.pan.rolloffFactor * Math.max(0, d - ref)), t = this.ctx.currentTime;
    if (tau) v.wide.gain.setTargetAtTime(g, t, tau); else v.wide.gain.value = g;
    v.k = Math.cos(k * Math.PI / 2 * 0.8);
  }
  _drop(v) {
    if (!this.live.delete(v)) return;
    if (v.hrtf) this.hrtf--;
    for (const n of [v.filt, v.high, v.near, v.pan, v.wide, v.level, v.wet]) try { n?.disconnect(); } catch (e) { /* gone */ }
  }

  // Re-route what lasts longer than a moment, a few a frame: a shout follows the man running with it, an engine comes out from
  // behind the hill, and a siren opens up as you step through the door.
  _updateVoices() {
    const list = this._lasting ??= []; list.length = 0;
    for (const v of this.live) if (v.lasting) list.push(v);
    if (!list.length) return;
    const t = this.ctx.currentTime;
    for (let k = 0; k < Math.min(ROUTES, list.length); k++) {
      const v = list[this._next++ % list.length], el = t - v.last; if (el < 0.03) continue;
      if (v.opts.follow) { v.pos.copy(v.opts.follow); v.pos.y += v.opts.lift ?? 0; }
      const was = v.heard.gain, h = this._hear(v.pos, v.opts, v.heard), tau = glide(v.glided ?? was, h.gain);
      v.glided = (v.glided ?? was) + (h.gain - (v.glided ?? was)) * (1 - Math.exp(-el / tau)); // where the level really is by now
      v.filt.frequency.setTargetAtTime(h.cutoff, t, tau); v.pan.positionX.setTargetAtTime(h.pos.x, t, tau); v.pan.positionY.setTargetAtTime(h.pos.y, t, tau); v.pan.positionZ.setTargetAtTime(h.pos.z, t, tau);
      if (v.wide) this._spread(v, tau);
      v.high.gain.setTargetAtTime(this._lift(h), t, tau);
      v.near.gain.setTargetAtTime(h.gain * (v.k ?? 1), t, tau);
      // Doppler, from how fast the path itself grows or shrinks. A jump (a new way round, a checkpoint) is not a speed
      const real = v.pos.distanceTo(this.listener.pos), vr = el > 0 ? (real - (v.real ?? real)) / el : 0; v.real = real;
      if (v.loop && v.src.detune) v.src.detune.setTargetAtTime(Math.abs(vr) < 90 ? 1200 * Math.log2(SOUND / (SOUND + vr)) : 0, t, 0.15);
      v.last = t;
    }
  }

  // The audio clock only runs while sound is being made. If it falls behind the wall clock the mixer isn't keeping up, and what the
  // player hears is a gap: do less from then on. One-shots go first (level panning instead of binaural), and never come back this session.
  _watchClock(now = performance.now() / 1000, audio = this.ctx.currentTime, running = this.ctx.state === 'running' && !document.hidden) {
    const w = this._watch;
    if (!running || !w) { this._watch = running ? { now, audio } : null; return; }
    const el = now - w.now; if (el < 1) return;
    const lost = el - (audio - w.audio); this._watch = { now, audio };
    if (lost < 0.1 + 2 * (this.ctx?.baseLatency ?? 0) || el > 3) return; // (the clock moves a buffer at a time; a long gap between looks is the page stalling, or waking up)
    this.dropouts = (this.dropouts ?? 0) + 1;
    if (this.dropouts > 1 && this.maxHrtf > 4) { this._hrtfCap = this.maxHrtf = Math.max(4, this.maxHrtf >> 1); console.info(`[audio] fell behind by ${Math.round(lost * 1000)} ms: ${this.maxHrtf} binaural voices from now on`); }
  }

  // Too many at once is mud, and more than a small machine can mix: the faintest gives way, or the newcomer if that is it
  _makeRoom(loud) {
    if (this.live.size < MAX_VOICES) return true;
    let low = null; for (const v of this.live) if (!v.loop && (!low || v.loud < low.loud)) low = v;
    if (!low || low.loud >= loud) return false;
    try { low.src.stop(); } catch (e) { /* not started */ } this._drop(low); return true;
  }

  /**
   * A one-shot in the world: binaural direction, distance, air, speed-of-sound delay, reverb, and the way round whatever is between.
   * opts: volume, rate, vary, delay, noDelay, reverb, maxDist, ref, rolloff, absorb (m), far: [name, beyond m], buffer, chain,
   *   follow: a live Vector3 to stay on (+ lift, m up)     move: { to, dur } fly somewhere, for a bullet going past
   *   threat: 0..1, how much this matters to staying alive  plain: true for small change (brass): no ear model, no routing
   */
  play3D(name, pos, opts = {}) {
    if (!this.ready) return null;
    const c = this.ctx;
    const dist = pos.distanceTo(this.listener.pos);
    if (dist > (opts.maxDist ?? 300)) return null;
    // far variant: a recording made at range (rolling valley echo) beats filtering a close one
    if (opts.far && dist > opts.far[1] && this.buffers[opts.far[0]]) { name = opts.far[0]; opts = { ...opts, absorb: (opts.absorb ?? 90) * 2.5, reverb: (opts.reverb ?? 0.3) * 0.5 }; }
    if (!opts.buffer && !this.buffers[name]) return null;
    if (opts.plain) opts = { ...opts, route: false };
    const threat = opts.threat ?? 0, ref = opts.ref ?? 4;
    const buffer = opts.buffer ?? this._buf(name);
    const vol = (opts.volume ?? 1) * (this.gains[name] ?? 1) * (this.takeGain?.get(buffer) ?? 1) * (1 + 0.6 * threat);
    const loud = vol * (1 + threat) * ref / Math.max(ref, dist);
    if (!this._makeRoom(loud)) return null;
    const src = c.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = (opts.rate ?? 1) * (1 + (opts.vary ?? 0.05) * (Math.random() * 2 - 1));
    const v = this._place(pos, opts, false), h = v.heard;
    v.src = src; v.loud = loud;
    const g = v.level = c.createGain(); g.gain.value = vol;
    let head = src;
    if (opts.chain) head = opts.chain(src); // e.g. a hostile's handheld radio
    head.connect(v.in); v.out.connect(g).connect(this.sfx);
    const wet = (opts.reverb ?? 0.3) * Math.min(1, 0.25 + dist / 60);
    if (wet > 0.01) { const s = v.wet = c.createGain(); s.gain.value = wet * vol * Math.sqrt(h.gain) * Math.min(1, 12 / Math.max(4, h.dist) + 0.15); v.filt.connect(s).connect(this.reverb); }
    const at = c.currentTime + (opts.noDelay ? 0 : h.dist / SOUND) + (opts.delay ?? 0);
    src.start(at);
    if (opts.move) for (const [k, p] of [['x', v.pan.positionX], ['y', v.pan.positionY], ['z', v.pan.positionZ]]) { p.setValueAtTime(h.pos[k], at); p.linearRampToValueAtTime(opts.move.to[k], at + opts.move.dur); }
    else v.lasting = opts.route !== false && buffer.duration + (opts.delay ?? 0) > 0.7;
    src.onended = () => this._drop(v);
    // Overwatch's lesson ("The Elusive Goal: Play by Sound", GDC 2016): what can kill you is mixed over what can't
    if (threat > 0.1) { const a = this.amb.gain; a.cancelScheduledValues(at); a.setTargetAtTime(1 - 0.4 * threat, at, 0.03); a.setTargetAtTime(1, at + 0.3, 0.35); }
    return src;
  }

  /** a looped sound. With opts.pos it stands in the world like play3D's (move it with setPos); size (m) is how big the thing is */
  loop(name, opts = {}) {
    if (!this.ready || !this.buffers[name]) return null;
    const c = this.ctx;
    const src = c.createBufferSource(); src.buffer = this._buf(name); src.loop = true;
    src.playbackRate.value = opts.rate ?? 1;
    const filt = c.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = opts.cutoff ?? 20000;
    const k = this.gains[name] ?? 1;
    const g = c.createGain(); g.gain.value = (opts.volume ?? 0) * k;
    const bus = opts.bus === 'amb' ? this.amb : this.sfx;
    src.connect(filt).connect(g);
    let out = g, v = null;
    if (opts.pos) {
      v = this._place(opts.pos, { ref: 6, rolloff: 1, absorb: 260, ...opts }, true);
      v.src = src; v.lasting = true; g.connect(v.in); out = v.out; v.wide?.connect(bus);
    }
    out.connect(bus);
    if (opts.reverb) { const s = c.createGain(); s.gain.value = opts.reverb; out.connect(s).connect(this.reverb); if (v) v.wet = s; }
    src.start(c.currentTime + Math.random() * 0.1);
    const h = {
      src, gain: g, filt, pan: v?.pan, voice: v,
      set: (x, t = 0.2) => g.gain.setTargetAtTime(x * k, c.currentTime, t),
      setPos: (p) => { v?.pos.copy(p); },
      stop: () => { g.gain.setTargetAtTime(0, c.currentTime, 0.3); setTimeout(() => { try { src.stop(); } catch (e) { /* already stopped */ } if (v) this._drop(v); }, 1500); },
    };
    return h;
  }

  _startBeds() {
    this.recordedBeds = !!this.gains.windLoop;
    this.loops.rain = this.loop('rainLoop', { bus: 'amb', volume: 0 });
    this.loops.rain2 = this.gains.rainHeavy ? this.loop('rainHeavy', { bus: 'amb', volume: 0 }) : this.loop('rainLoop', { bus: 'amb', volume: 0, rate: 0.77, cutoff: 2500 });
    this.loops.wind = this.loop('windLoop', { bus: 'amb', volume: 0.1, cutoff: 900 });
    this.loops.forest = this.loop('forestLoop', { bus: 'amb', volume: 0.12 });
    this.loops.fog = this.gains.fogLoop ? this.loop('fogLoop', { bus: 'amb', volume: 0 }) : null;
  }

  // Gunfire tail: the dry shot is followed by the valley echo. Each shot restarts the echo, fading the
  // previous one, so a burst rings into one rolling wash and the last shot's echo is heard in full.
  gunTail(name, volume = 1, when = 0) {
    if (!this.ready || !this.buffers[name]) return;
    const c = this.ctx, now = Math.max(c.currentTime, when);
    if (this._tail) { const { src, g } = this._tail; g.gain.cancelScheduledValues(now); g.gain.setTargetAtTime(0, now, 0.06); try { src.stop(now + 0.4); } catch (e) { /* stopped */ } }
    const src = c.createBufferSource(); src.buffer = this._buf(name);
    src.playbackRate.value = 0.94 + Math.random() * 0.12;
    const base = volume * (this.gains[name] ?? 1) * (this.takeGain?.get(src.buffer) ?? 1);
    const g = c.createGain(); g.gain.value = base;
    src.connect(g).connect(this.tailFilt || this.sfx);
    src.start(now + 0.05);
    this._tail = { src, g, base };
  }

  /** a recorded line (src/audio/dialogue.js id) heard in the world at pos: a hostile shouting */
  voice3D(id, pos, opts = {}) {
    const b = this.voices?.[id];
    if (!b) return null;
    return this.play3D('__voice', pos, { ...opts, buffer: b, vary: opts.vary ?? 0.02 });
  }

  /** a recorded line in the listener's own head (Wraith's grunts): dry, close, not through the radio */
  playVoice(id, { volume = 0.75 } = {}) {
    const b = this.voices?.[id];
    if (!b) return null;
    const src = this.ctx.createBufferSource(); src.buffer = b;
    src.playbackRate.value = 0.97 + Math.random() * 0.06;
    const g = this.ctx.createGain(); g.gain.value = volume;
    src.connect(g).connect(this.radioBus);
    src.start();
    return src;
  }

  /** dip the world under radio traffic: amount 0..1 */
  setDuck(amount, t = 0.08) { if (this.duck) this.duck.gain.setTargetAtTime(1 - amount, this.ctx.currentTime, t); }

  // ---- music: one track at a time, crossfaded
  playMusic(id, { volume = 1, fade = 2, loop } = {}) {
    const m = this.music?.[id];
    if (!m || this.musicNow?.id === id) return;
    this.stopMusic(fade);
    const c = this.ctx, src = c.createBufferSource(), g = c.createGain();
    src.buffer = m.buffer; src.loop = loop ?? !!m.loop;
    g.gain.value = 0; g.gain.setTargetAtTime(volume * (m.gain ?? 1), c.currentTime, fade / 3);
    src.connect(g).connect(this.musicBus);
    src.start();
    this.musicNow = { id, src, g };
  }
  stopMusic(fade = 2) {
    const m = this.musicNow; if (!m) return;
    const now = this.ctx.currentTime;
    m.g.gain.cancelScheduledValues(now); m.g.gain.setTargetAtTime(0, now, fade / 3);
    try { m.src.stop(now + fade * 2); } catch (e) { /* stopped */ }
    this.musicNow = null;
  }

  attachCreek(points) {
    this.creekSrc = this.loop('creekLoop', { bus: 'amb', volume: 0.0, pos: new THREE.Vector3(), ref: 3, rolloff: 2, cutoff: 4500, route: false, size: 4 });
    this.creekPts = points;
  }

  /** ambience for the place: { forest: insects and birds, wind: how loud it blows } (defaults are the Cascades') */
  setBiome({ forest = 0.12, wind = 0.32 } = {}) { this.biome = { forest, wind }; }

  updateListener(camera, weather, extra = {}) {
    if (!this.ready) return;
    const l = this.ctx.listener;
    const p = camera.position, f = camera.getWorldDirection(this._f || (this._f = new THREE.Vector3()));
    const L = this.listener, t = this.ctx.currentTime, up = (this._up ??= new THREE.Vector3()).set(0, 1, 0).applyQuaternion(camera.quaternion);
    L.pos.copy(p); L.fwd.copy(f); if (Math.hypot(f.x, f.z) > 0.01) L.yaw = Math.atan2(-f.x, -f.z);
    this.bypass = !!extra.bypass; // in a cabin nothing is routed: the airframe's own walls would swallow the engines
    if (this.world && !this.bypass) this.world.update(p, Math.min(0.1, Math.max(0, t - (this._heardAt ?? t)) || 0.016));
    this._heardAt = t;
    this._watchClock();
    this._updateVoices();
    if (l.positionX) {
      l.positionX.setTargetAtTime(p.x, t, 0.02); l.positionY.setTargetAtTime(p.y, t, 0.02); l.positionZ.setTargetAtTime(p.z, t, 0.02);
      l.forwardX.setTargetAtTime(f.x, t, 0.02); l.forwardY.setTargetAtTime(f.y, t, 0.02); l.forwardZ.setTargetAtTime(f.z, t, 0.02);
      l.upX.setTargetAtTime(up.x, t, 0.02); l.upY.setTargetAtTime(up.y, t, 0.02); l.upZ.setTargetAtTime(up.z, t, 0.02); // ears tilt with a lean
    } else { l.setPosition(p.x, p.y, p.z); l.setOrientation(f.x, f.y, f.z, up.x, up.y, up.z); }
    if (weather) {
      const rain = weather.rainAmount, wind = weather.windStrength + weather.gustLevel * 0.6;
      const shelter = extra.sheltered ? 0.35 : 1;
      this.loops.rain?.set(rain * 0.55 * shelter, 0.5);
      this.loops.rain2?.set(rain * 0.4, 0.5);
      const B = this.biome ?? { forest: 0.12, wind: 0.32 };
      this.loops.wind?.set(0.06 + wind * B.wind * shelter, 0.3);
      // the synth wind is shaped by its filter; the recorded one only gets darker in a lull
      if (this.loops.wind) this.loops.wind.filt.frequency.setTargetAtTime(this.recordedBeds ? 1500 + wind * 9000 : 400 + wind * 1400, t, 0.4);
      const fog = weather.state === 'fog' ? 1 : 0;
      this.loops.forest?.set(B.forest * (1 - rain * 0.85) * (fog ? 0.35 : 1), 1.0);
      this.loops.fog?.set(fog * 0.2 * (1 - rain * 0.7), 2.0);
    }
    if (this.creekSrc && this.creekPts) {
      let best = null, bd = 1e9;
      for (let i = 0; i < this.creekPts.length; i += 2) { const q = this.creekPts[i]; const d = (q[0] - p.x) ** 2 + (q[1] - p.z) ** 2; if (d < bd) { bd = d; best = q; } }
      if (best) { this.creekSrc.setPos({ x: best[0], y: extra.creekY ?? p.y - 2, z: best[1] }); this.creekSrc.set(0.18, 0.3); }
    }
    const muf = extra.muffle ?? 0;
    this.muffle.frequency.setTargetAtTime(20000 * Math.pow(1 - muf, 3) + 250, t, 0.08);
    this.gunMuffle.frequency.setTargetAtTime(20000 * Math.pow(1 - muf, 3) + 400, t, 0.08);
  }

  thunder(delay, intensity) {
    const close = intensity > 0.62 && this.has('thunderClose');
    this.play(close ? 'thunderClose' : 'thunder', { volume: 0.4 + Math.max(0, intensity) * 0.8, delay, rate: 0.9 + Math.random() * 0.2, reverb: 0.35 });
    this.onThunder?.(delay, intensity);
  }

  casing(pos, surface, shell, n) {
    const hard = surface === 'rock' || surface === 'concrete' || surface === 'metal' || surface === 'gravel' || surface === 'wood';
    const name = shell ? (hard ? 'shellHard' : 'casingSoft') : (hard ? 'casingHard' : 'casingSoft');
    this.play3D(name, pos, { volume: (hard ? 0.35 : 0.5) * (n ? 0.5 : 1), maxDist: 30, ref: 1, reverb: 0.05, plain: true });
  }
}

export const audio = new Audio();
