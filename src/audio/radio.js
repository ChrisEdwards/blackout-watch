// Wraith's earpiece. Plays the recorded lines in src/audio/dialogue.js through a tactical-radio chain
// (band-limited, presence peak, saturation, compression) with a squelch key-up and tail, a hiss bed that
// opens with each transmission, the pilot's rotor noise bleeding through their mic, lightning static,
// world ducking, and subtitles timed to the actual clip. Lines without a recording fall back to a subtitle.
import { LINES, SPEAKERS } from './dialogue.js';

const GAP = 0.3;

export class Radio {
  constructor(ctx) {
    this.ctx = ctx;
    this.queue = [];
    this.cur = null;
    this.wait = 0;
    this.lastCombat = -100;
  }

  get audio() { return this.ctx.audio; }
  get busy() { return !!this.cur || this.queue.length > 0; }

  _build() {
    const a = this.audio, c = a.ctx;
    if (this.chains || !c) return;
    const shaper = (drive) => {
      const s = c.createWaveShaper(), n = 1024, curve = new Float32Array(n);
      for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; curve[i] = Math.tanh(x * drive) / Math.tanh(drive); }
      s.curve = curve; s.oversample = '2x';
      return s;
    };
    const chain = (lo, hi, drive, out) => {
      const input = c.createGain();
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = lo; hp.Q.value = 0.8;
      const pk = c.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = 1800; pk.Q.value = 0.9; pk.gain.value = 6;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = hi; lp.Q.value = 0.9;
      const comp = c.createDynamicsCompressor(); comp.threshold.value = -26; comp.ratio.value = 6; comp.attack.value = 0.002; comp.release.value = 0.12;
      const g = c.createGain(); g.gain.value = out;
      input.connect(hp).connect(pk).connect(shaper(drive)).connect(lp).connect(comp).connect(g).connect(a.radioBus);
      // hiss bed: keyed open only while transmitting
      const hiss = c.createBufferSource(), hb = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = hb.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      hiss.buffer = hb; hiss.loop = true;
      const hg = c.createGain(); hg.gain.value = 0;
      hiss.connect(hg).connect(input); hiss.start();
      return { input, hiss: hg };
    };
    this.chains = { radio: chain(320, 3400, 2.6, 1.15), net: chain(450, 2600, 3.4, 0.42) };
    // Wraith's own voice: dry and close, a touch of the valley
    const self = c.createGain(); self.gain.value = 0.9;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 110;
    self.connect(hp).connect(a.radioBus);
    const send = c.createGain(); send.gain.value = 0.12; hp.connect(send).connect(a.reverb);
    this.chains.self = { input: self };
    a.onThunder = (delay, k) => this.lightning(k);
  }

  /** queue a line by id. opts: delay (s), priority (interrupt now), next (front of the queue), then (callback when it ends) */
  say(id, opts = {}) {
    this._build();
    const item = { id, delay: opts.delay ?? 0, then: opts.then };
    if (opts.priority) { this.queue = [item, ...this.queue.filter((q) => !q.chatter)]; this._cut(); }
    else if (opts.next) this.queue.unshift(item); // jumps the queue but lets the current sentence finish
    else this.queue.push(item);
    return this;
  }
  /** a short exchange, back to back */
  sequence(ids, opts = {}) { ids.forEach((id, i) => this.say(id, { ...opts, delay: i ? 0 : opts.delay, priority: i ? false : opts.priority })); return this; }
  /** background chatter: only when the net is quiet and nobody has been shooting for a while */
  chatter(ids) {
    if (this.busy || this.ctx.time - this.lastCombat < 12) return false;
    ids.forEach((id) => this.queue.push({ id, delay: 0, chatter: true }));
    return true;
  }

  _cut() {
    const cur = this.cur;
    if (!cur) return;
    const now = this.audio.ctx.currentTime;
    cur.g?.gain.setTargetAtTime(0, now, 0.03);
    try { cur.src?.stop(now + 0.15); } catch (e) { /* not started */ }
    this._close(cur);
    this.cur = null; this.wait = 0.15;
  }

  _channel(who) { return SPEAKERS[who]?.channel === 'net' ? 'net' : SPEAKERS[who]?.channel === 'self' ? 'self' : 'radio'; }

  _start(item) {
    const a = this.audio, c = a.ctx, line = LINES[item.id];
    if (!line) { console.warn('[radio] unknown line', item.id); return; }
    const [who, text] = line;
    const chanName = item.chatter && who !== 'wraith' ? 'net' : this._channel(who);
    const chan = this.chains?.[chanName];
    const buf = a.voices?.[item.id];
    const now = c?.currentTime ?? 0;
    const keyed = chanName !== 'self';
    const lead = keyed ? 0.14 : 0;
    const dur = buf ? buf.duration : Math.max(2.2, text.length * 0.062);
    const cur = { item, who, chanName, end: now + lead + dur, keyed };
    if (c && chan) {
      if (keyed) {
        this._sfx('squelchOpen', chan.input, now, 0.8) || a.play('squelch', { bus: 'ui', volume: 0.5 });
        chan.hiss.gain.setTargetAtTime(chanName === 'net' ? 0.012 : 0.02, now, 0.02);
        // the pilot keys up from inside a helicopter
        if (SPEAKERS[who]?.bed === 'rotor' && a.has('heliLoop')) {
          const bed = c.createBufferSource(); bed.buffer = a._buf('heliLoop'); bed.loop = true;
          const bg = c.createGain(); bg.gain.value = 0; bg.gain.setTargetAtTime(0.32, now, 0.05);
          bed.connect(bg).connect(chan.input); bed.start(now, Math.random() * 4);
          cur.bed = bed; cur.bedGain = bg;
        }
      }
      if (buf) {
        const src = c.createBufferSource(); src.buffer = buf;
        const g = c.createGain(); g.gain.value = 1;
        src.connect(g).connect(chan.input);
        src.start(now + lead);
        cur.src = src; cur.g = g;
      }
      if (chanName !== 'net') a.setDuck(chanName === 'self' ? 0.2 : 0.38);
    }
    const sp = SPEAKERS[who];
    this.ctx.hud?.radio(sp?.callsign ?? who.toUpperCase(), text, dur + lead + 0.5, true, chanName);
    this.cur = cur;
  }

  _sfx(name, dest, when, vol) {
    const a = this.audio;
    if (!a.buffers?.[name] || !a.gains?.[name]) return false; // recorded only; synth squelch is played on the ui bus
    const s = a.ctx.createBufferSource(); s.buffer = a._buf(name);
    const g = a.ctx.createGain(); g.gain.value = vol * a.gains[name];
    s.connect(g).connect(dest); s.start(when);
    return true;
  }

  _close(cur) {
    const a = this.audio, c = a.ctx, chan = this.chains?.[cur.chanName];
    if (!c || !chan) return;
    const now = c.currentTime;
    if (cur.keyed) {
      this._sfx('squelchClose', chan.input, now, 0.75);
      chan.hiss.gain.setTargetAtTime(0, now + 0.12, 0.03);
    }
    if (cur.bed) { cur.bedGain.gain.setTargetAtTime(0, now + 0.1, 0.04); try { cur.bed.stop(now + 0.5); } catch (e) { /* stopped */ } }
    a.setDuck(0, 0.25);
  }

  /** lightning: static through an open channel, or a crack on the quiet net */
  lightning(k) {
    const a = this.audio, c = a.ctx;
    if (!c || !this.chains) return;
    const chan = this.cur && this.cur.keyed ? this.chains[this.cur.chanName] : Math.random() < 0.45 ? this.chains.net : null;
    if (chan) this._sfx('radioStatic', chan.input, c.currentTime, 0.25 + 0.5 * Math.max(0, k));
  }

  update(dt) {
    const a = this.audio;
    if (!a.ready) return;
    if (this.ctx.ai?.alive?.some((e) => e.state === 'combat')) this.lastCombat = this.ctx.time;
    if (this.cur) {
      // rain on the antenna: the odd crackle mid-transmission
      if (this.cur.keyed && this.ctx.weather?.rainAmount > 0.6 && Math.random() < dt * 0.35) this._sfx('radioStatic', this.chains[this.cur.chanName].input, a.ctx.currentTime, 0.12);
      if (a.ctx.currentTime >= this.cur.end) {
        const done = this.cur; this.cur = null;
        this._close(done);
        this.wait = GAP;
        done.item.then?.();
      }
      return;
    }
    if (this.wait > 0) { this.wait -= dt; return; }
    const next = this.queue[0];
    if (!next) return;
    if (next.delay > 0) { next.delay -= dt; return; }
    this.queue.shift();
    this._start(next);
  }

  clear() { this.queue = []; this._cut(); }
}
