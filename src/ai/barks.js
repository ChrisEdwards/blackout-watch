// Hostile voices: tactical callouts shouted in the world (spatial, with the valley reverb), and their
// command net heard from a soldier's handheld radio. Each soldier keeps one of five voices; squad leaders
// get the command voice. Rate limits keep a firefight readable: one shout at a time across the map,
// a cooldown per soldier, and per-squad cooldowns so a squad calls "contact" once, not five times.
import { BARKS, LINES, MERCS, barkId } from '../audio/dialogue.js';

const QUIET = new Set(['suspicious', 'clear']);

export class Barks {
  constructor(ctx) {
    this.ctx = ctx;
    this.nextAny = 0;
    this.last = {};
    this.squadT = new Map();
  }

  voiceOf(e) { return (e.voice ??= e.role === 'leader' ? MERCS[0] : MERCS[1 + ((e.id * 7) % (MERCS.length - 1))]); }

  /** opts: chance, cd (per soldier), squadCD (per squad + category), force (skip the global queue), delay */
  say(e, cat, opts = {}) {
    const ctx = this.ctx, a = ctx.audio, now = ctx.time;
    const list = BARKS[cat];
    if (!list || !a.voices || !ctx.player) return false;
    if (Math.random() > (opts.chance ?? 1)) return false;
    if (e.dead && cat !== 'death') return false;
    if (!opts.force && now < this.nextAny) return false;
    if ((e.barkT ?? -99) + (opts.cd ?? 3.5) > now && !opts.force) return false;
    if (opts.squadCD && e.squad) { const k = e.squad.id + cat; if ((this.squadT.get(k) ?? -99) > now) return false; this.squadT.set(k, now + opts.squadCD); }
    if (e.pos.distanceTo(ctx.player.pos) > 90) return false;
    const voice = this.voiceOf(e);
    const skip = ctx.level?.barkSkip?.[cat] ?? []; // lines that make no sense here ("in the trees!" on a seabed)
    let i = Math.floor(Math.random() * list.length);
    while (skip.includes(i)) i = (i + 1) % list.length;
    if (list.length - skip.length > 1 && i === this.last[cat]) do i = (i + 1) % list.length; while (skip.includes(i));
    const id = barkId(voice, cat, i), buf = a.voices[id];
    if (!buf) return false;
    this.last[cat] = i;
    const head = e.pos.clone(); head.y += e.crouch > 0.5 ? 1.1 : 1.6;
    const vol = (QUIET.has(cat) ? 0.5 : 1) * (1 - ctx.weather.rainAmount * 0.3);
    a.voice3D(id, head, { volume: vol, ref: QUIET.has(cat) ? 3 : 6, rolloff: 1.15, maxDist: QUIET.has(cat) ? 40 : 90, reverb: QUIET.has(cat) ? 0.15 : 0.4, absorb: 160, delay: opts.delay ?? 0, follow: e.pos, lift: head.y - e.pos.y });
    e.barkT = now;
    this.nextAny = now + (opts.delay ?? 0) + buf.duration * 0.7 + 0.25;
    return true;
  }

  /** a line from the hostiles' own net, played through soldier e's handheld radio */
  radio(e, id, delay = 0) {
    const a = this.ctx.audio, c = a.ctx, buf = a.voices?.[id];
    if (!e || e.dead) return false;
    if (!buf) { // not recorded yet: a subtitle, if you're close enough to have heard the handset
      const line = LINES[id]; if (!line || e.pos.distanceTo(this.ctx.player.pos) > 45) return false;
      this.ctx.hud?.radio('HOSTILE NET', line[1], Math.max(2.4, line[1].length * 0.062), false, 'net'); return true;
    }
    const pos = e.pos.clone(); pos.y += 1.3;
    const chain = (src) => {
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 600;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600;
      const sh = c.createWaveShaper(), n = 512, curve = new Float32Array(n);
      for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; curve[i] = Math.tanh(x * 4) / Math.tanh(4); }
      sh.curve = curve;
      src.connect(hp).connect(sh).connect(lp);
      return lp;
    };
    a.play3D('squelchOpen', pos, { volume: 0.5, ref: 2, maxDist: 45, delay, noDelay: true, reverb: 0.05 }) || a.play3D('squelch', pos, { volume: 0.4, maxDist: 45, delay });
    a.play3D('__voice', pos, { buffer: buf, chain, volume: 0.85, ref: 2.5, rolloff: 1.3, maxDist: 50, reverb: 0.1, delay: delay + 0.12, noDelay: true, vary: 0, follow: e.pos, lift: 1.3 });
    a.play3D('squelchClose', pos, { volume: 0.45, ref: 2, maxDist: 45, delay: delay + 0.15 + buf.duration, noDelay: true, reverb: 0.05 });
    return true;
  }

  /** the nearest living hostile to pos (within r), optionally only those not yet fighting */
  nearest(pos, r = 60, filter = () => true) {
    let best = null, bd = r;
    for (const e of this.ctx.ai.alive) { const d = e.pos.distanceTo(pos); if (d < bd && filter(e)) { bd = d; best = e; } }
    return best;
  }
}
