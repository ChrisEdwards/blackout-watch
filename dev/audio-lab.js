// Audio Lab: every recorded sound, line and track, played through the game's own engine — one-shots and
// barks in 3D at the chosen distance (air absorption, valley reverb, far variants), radio lines through
// the earpiece chain with squelch and subtitles. Dev only (npm run dev -> /dev/audio-lab.html).
import * as THREE from 'three';
import { audio, SHOT_PROFILES } from '../src/audio/audio.js';
import { Radio } from '../src/audio/radio.js';
import { Barks } from '../src/ai/barks.js';
import { LINES, BARKS, MERCS, SPEAKERS, barkId, stripTags } from '../src/audio/dialogue.js';
import { FireClock } from '../src/weapons/fireClock.js';
import { WEAPONS } from '../src/rules/rules.js';

const $ = (s) => document.querySelector(s);
const sub = $('#sub');
let subT = 0;
const ctx = {
  audio, time: 0, ai: null, weather: { rainAmount: 0 },
  hud: { radio: (who, text, dur) => { sub.querySelector('.who').textContent = who; sub.querySelector('.txt').textContent = text; subT = dur; } },
};
const radio = ctx.radio = new Radio(ctx);
const barks = new Barks(ctx);

const where = () => {
  const d = +$('#dist').value, az = +$('#az').value * Math.PI / 180;
  return new THREE.Vector3(Math.sin(az) * d, 1.6, -Math.cos(az) * d);
};
$('#dist').oninput = () => { $('#distV').textContent = $('#dist').value + ' m'; };
$('#stop').onclick = () => audio.stopMusic(1);

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const btn = (label, fn) => { const b = el('button', null, label); b.onclick = () => { audio.resume(); fn(b); }; return b; };
const row = (name, txt, buttons) => { const r = el('div', 'row'); r.append(el('span', 'name', name), ...buttons, el('span', 'txt', txt ?? '')); return r; };

async function main() {
  await audio.init({ base: '/', beds: false, onProgress: (n, of) => { $('#status').textContent = `loading ${Math.round(n / of * 100)}%`; } });
  const [sfx, music] = await Promise.all(['/audio/sfx.json', '/audio/music.json'].map((u) => fetch(u).then((r) => (r.ok ? r.json() : {})).catch(() => ({}))));
  const R = audio.recorded;
  $('#status').textContent = `${R.sfx} sounds · ${R.voice} voice takes · ${R.music} tracks`;
  const list = $('#list');
  // ---- the player's own guns, through the layered shot chain (body + crack + sub + slapback + HDR duck + tail)
  list.append(el('h2', null, "PLAYER GUNS — layered first-person shot vs the raw take"));
  const TAILS = { rifle: 'tailRifle', lmg: 'tailRifle', carbineSup: 'tailRifle', sniper: 'tailSniper', shotgun: 'tailShotgun', pistol: 'tailPistol' };
  const room = el('label', null); const rc = el('input'); rc.type = 'checkbox'; rc.onchange = () => { roomTarget = rc.checked ? 1 : 0; };
  room.append(rc, ' inside the TOC bunker'); list.append(room);
  for (const name of Object.keys(SHOT_PROFILES)) {
    const P = SHOT_PROFILES[name];
    const def = Object.values(WEAPONS).find((w) => w.sound === name);
    const hold = el('button', null, 'hold: burst');
    hold.onpointerdown = () => { audio.resume(); trigger = { name, def }; };
    hold.onpointerup = hold.onpointerleave = () => { if (trigger?.name === name) trigger = null; };
    list.append(row(name, `${def?.rpm ?? '?'} rpm · duck ${P.duck} dB · crack ${P.crack} · sub ${P.sub[0]}→${P.sub[1]} Hz · mech ${P.mech ? P.mech[0] : '-'}`, [
      btn('layered', () => { audio.playerShot(name); audio.gunTail(TAILS[name], name === 'carbineSup' ? 0.25 : P.tail); }),
      ...(def?.modes.includes('auto') ? [hold] : []),
      btn('raw', () => audio.play(name, { volume: 0.95, reverb: 0.3 })),
    ]));
  }
  // ---- sound effects
  list.append(el('h2', null, 'SOUND EFFECTS — one-shots play in 3D at the slider distance'));
  const loops = {};
  for (const [name, e] of Object.entries(sfx)) {
    const takes = Array.isArray(audio.buffers[name]) ? audio.buffers[name] : [audio.buffers[name]];
    if (e.loop) {
      list.append(row(name, 'loop', [btn('▶ loop', (b) => {
        if (loops[name]) { loops[name].stop(); loops[name] = null; b.textContent = '▶ loop'; return; }
        loops[name] = audio.loop(name, { volume: 0.7, bus: 'amb' }); b.textContent = '■ stop';
      })]));
    } else {
      list.append(row(name, `${takes.length} takes`, [
        btn('random', () => audio.play3D(name, where(), { maxDist: 2000, far: name === 'enemyRifle' ? ['enemyRifleFar', 130] : undefined })),
        ...takes.map((b, i) => btn(String(i + 1), () => audio.play3D(name, where(), { buffer: b, maxDist: 2000, vary: 0 }))),
      ]));
    }
  }
  // ---- radio
  list.append(el('h2', null, 'RADIO — through the earpiece chain (squelch, band-limit, rotor bed for Shadow 2-1)'));
  for (const [id, [who, text]] of Object.entries(LINES)) {
    const ch = SPEAKERS[who].channel;
    const play = ch === 'enemyRadio' ? () => barks.radio({ pos: where().setY(0), dead: false }, id) : () => radio.say(id, { priority: true });
    list.append(row(id, `${SPEAKERS[who].callsign}: ${text}`, [btn('▶', play)]));
  }
  // ---- hostile callouts
  list.append(el('h2', null, 'HOSTILE CALLOUTS — five voices, shouted in 3D'));
  for (const [cat, texts] of Object.entries(BARKS)) texts.forEach((t, i) => {
    list.append(row(`${cat}.${i}`, stripTags(t), MERCS.map((v) => btn(v.replace('merc', 'v'), () => audio.voice3D(barkId(v, cat, i), where(), { maxDist: 2000, reverb: 0.4, ref: 6 })))));
  });
  // ---- music
  list.append(el('h2', null, 'SCORE'));
  for (const [id, m] of Object.entries(music)) list.append(row(id, `${m.dur}s${m.loop ? ' · loops' : ''}`, [btn('▶', () => audio.playMusic(id, { fade: 0.5 }))]));
}

// the trigger, run through the game's own FireClock on the frame loop (frame jitter and all)
let trigger = null, roomTarget = 0;
const clock = new FireClock();
const TAILS2 = { rifle: 'tailRifle', lmg: 'tailRifle', carbineSup: 'tailRifle', sniper: 'tailSniper', shotgun: 'tailShotgun', pistol: 'tailPistol' };
function fireTick(dt) {
  clock.tick(dt);
  if (trigger && clock.ready) {
    const { name, def } = trigger;
    const { when, n } = clock.fire(def.rpm, true, audio.now());
    audio.playerShot(name, { when, n });
    audio.gunTail(TAILS2[name], name === 'carbineSup' ? 0.25 : SHOT_PROFILES[name].tail, when);
    shotLog?.push(when);
  } else if (!trigger && clock.n) audio.burstEnd(clock.release());
}

// Measure a burst through the whole mix: record the master bus with an AudioWorklet, then report the cadence
// (inter-shot interval error), articulation (how far the level falls between shots), peak and shot-to-shot spread.
let shotLog = null;
async function measure(name, { shots = 20, jitter = 0 } = {}) {
  const c = audio.ctx;
  if (!measure.node) {
    const code = `registerProcessor('rec', class extends AudioWorkletProcessor { constructor() { super(); this.on = false; this.port.onmessage = (e) => { this.on = e.data; }; }
      process(i) { if (this.on && i[0] && i[0][0]) this.port.postMessage(i[0][0].slice(0)); return true; } });`;
    await c.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'application/javascript' })));
    measure.node = new AudioWorkletNode(c, 'rec');
    const z = c.createGain(); z.gain.value = 0; audio.comp.connect(measure.node).connect(z).connect(c.destination);
  }
  const chunks = []; measure.node.port.onmessage = (e) => chunks.push(e.data);
  const def = Object.values(WEAPONS).find((w) => w.sound === name);
  measure.node.port.postMessage(true);
  const rec0 = c.currentTime;
  shotLog = []; jitterMs = jitter; trigger = { name, def };
  await new Promise((r) => setTimeout(r, (shots * 60 / def.rpm) * 1000 - 10));
  trigger = null;
  await new Promise((r) => setTimeout(r, 900));
  measure.node.port.postMessage(false); jitterMs = 0;
  const x = new Float32Array(chunks.reduce((a, b) => a + b.length, 0)); let o = 0; for (const ch of chunks) { x.set(ch, o); o += ch.length; }
  // 1 ms peak envelope, read against the schedule: each shot's onset is the first millisecond within 6 dB of its
  // local peak; articulation is how far the level falls in the second half of the gap before the next shot
  const w = Math.round(c.sampleRate / 1000), env = [];
  for (let s = 0; s + w <= x.length; s += w) { let a = 0; for (let k = 0; k < w; k++) a = Math.max(a, Math.abs(x[s + k])); env.push(a); }
  const pk = Math.max(...env), db = env.map((e) => 20 * Math.log10(e / pk + 1e-9));
  const I = 60 / def.rpm * 1000, at = shotLog.map((v) => Math.round((v - rec0) * 1000));
  const onsets = [], peaks = [], dips = [];
  at.forEach((s0, k) => {
    const win = db.slice(Math.max(0, s0 - 5), s0 + 30), lp = Math.max(...win);
    onsets.push(Math.max(0, s0 - 5) + win.findIndex((d) => d >= lp - 6)); peaks.push(lp);
    if (k < at.length - 1) dips.push(lp - Math.min(...db.slice(s0 + Math.round(I * 0.5), at[k + 1])));
  });
  const iv = onsets.slice(1).map((v, i) => v - onsets[i]).slice(1); // skip the deliberate first-gap lag
  const mean = iv.reduce((a, b) => a + b, 0) / iv.length, sd = Math.sqrt(iv.reduce((a, b) => a + (b - mean) ** 2, 0) / iv.length);
  const r = {
    name, rpm: def.rpm, shots: shotLog.length, room: roomTarget,
    intervalMs: +mean.toFixed(1), targetMs: +I.toFixed(1), intervalSdMs: +sd.toFixed(2),
    articulationDb: +(dips.reduce((a, b) => a + b, 0) / dips.length).toFixed(1), minArticulationDb: +Math.min(...dips).toFixed(1),
    peakSpreadDb: +(Math.max(...peaks.slice(1)) - Math.min(...peaks.slice(1))).toFixed(1), clipped: x.some((v) => Math.abs(v) >= 0.999),

    onsetLagMs: onsets.map((o, k) => o - at[k]).join(' '),
    ringMs: db.length - [...db].reverse().findIndex((d) => d > -24) - onsets.at(-1), // last shot to -24 dB
  };
  shotLog = null;
  return r;
}
let jitterMs = 0;

let last = performance.now();
(function tick(now) {
  if (jitterMs) { const until = performance.now() + Math.random() * jitterMs; while (performance.now() < until) { /* simulate an uneven frame */ } }
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  ctx.time += dt;
  if (audio.ready) { fireTick(dt); audio.setRoom?.(roomTarget, dt); }
  if (audio.ready) radio.update(dt);
  subT -= dt; sub.style.opacity = subT > 0 ? 1 : 0;
  requestAnimationFrame(tick);
})(last);

main().catch((e) => { $('#status').textContent = 'error: ' + e.message; console.error(e); });
window.lab = { audio, radio, measure, setRoom: (v) => { roomTarget = v; } };
