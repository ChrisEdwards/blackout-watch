// Audio Lab: every recorded sound, line and track, played through the game's own engine — one-shots and
// barks in 3D at the chosen distance (air absorption, valley reverb, far variants), radio lines through
// the earpiece chain with squelch and subtitles. Dev only (npm run dev -> /dev/audio-lab.html).
import * as THREE from 'three';
import { audio, SHOT_PROFILES } from '../src/audio/audio.js';
import { Radio } from '../src/audio/radio.js';
import { Barks } from '../src/ai/barks.js';
import { LINES, BARKS, MERCS, SPEAKERS, barkId, stripTags } from '../src/audio/dialogue.js';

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
  await audio.init({ base: '/', beds: false, onProgress: (k) => { $('#status').textContent = `loading ${Math.round(k * 100)}%`; } });
  const [sfx, music] = await Promise.all(['/audio/sfx.json', '/audio/music.json'].map((u) => fetch(u).then((r) => (r.ok ? r.json() : {})).catch(() => ({}))));
  const R = audio.recorded;
  $('#status').textContent = `${R.sfx} sounds · ${R.voice} voice takes · ${R.music} tracks`;
  const list = $('#list');
  // ---- the player's own guns, through the layered shot chain (body + crack + sub + slapback + HDR duck + tail)
  list.append(el('h2', null, "PLAYER GUNS — layered first-person shot vs the raw take"));
  const TAILS = { rifle: 'tailRifle', lmg: 'tailRifle', carbineSup: 'tailRifle', sniper: 'tailSniper', shotgun: 'tailShotgun', pistol: 'tailPistol' };
  for (const name of Object.keys(SHOT_PROFILES)) {
    const P = SHOT_PROFILES[name];
    list.append(row(name, `duck ${P.duck} dB · crack ${P.crack} · sub ${P.sub[0]}→${P.sub[1]} Hz`, [
      btn('layered', () => { audio.playerShot(name); audio.gunTail(TAILS[name], name === 'carbineSup' ? 0.25 : P.tail); }),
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

let last = performance.now();
(function tick(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  ctx.time += dt;
  if (audio.ready) radio.update(dt);
  subT -= dt; sub.style.opacity = subT > 0 ? 1 : 0;
  requestAnimationFrame(tick);
})(last);

main().catch((e) => { $('#status').textContent = 'error: ' + e.message; console.error(e); });
window.lab = { audio, radio };
