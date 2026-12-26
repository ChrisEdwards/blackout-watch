// Overwatch reacting to the fight: getting spotted, kills, wounds, landmarks, net chatter in quiet spells.
// Scripted mission beats stay in mission01.js; this is everything that depends on how the player plays.
import { SITES } from '../world/layout.js';

const pick = (a) => a[Math.floor(Math.random() * a.length)];

export class Comms {
  constructor(ctx, mission) {
    this.ctx = ctx; this.m = mission;
    this.once = new Set();
    this.killT = -99; this.kills = []; this.hurtT = -99; this.gruntT = -99;
    this.chatter = [['net.a1', 'net.a2'], ['net.c1'], ['net.b1', 'net.b2'], ['net.d1', 'net.d2']];
    this.chatterT = 45;
    const ev = ctx.events;
    // Overwatch calls "you've been made" when an enemy actually opens fire on Wraith with eyes on, not when one merely notices
    ev.on('enemyFiredOnPlayer', () => { if (this.m.phase === 'insertion') this.spotted = true; });
    ev.on('enemyKilled', ({ shooter }) => { if (shooter === 'player') this.onKill(); });
    ev.on('playerDamaged', ({ amount, zone }) => this.onHurt(amount, zone));
  }

  get radio() { return this.ctx.radio; }
  say1(id, opts) { if (this.once.has(id)) return false; this.once.add(id); this.radio.say(id, opts); return true; }

  onKill() {
    const t = this.ctx.time;
    this.kills = this.kills.filter((k) => t - k < 7); this.kills.push(t);
    if (this.kills.length >= 3 && t - (this.streakT ?? -99) > 60) { this.streakT = t; this.killT = t; this.radio.say('ow.streak', { delay: 1 }); return; }
    if (t - this.killT > 22 && Math.random() < 0.4 && !this.radio.busy) { this.killT = t; this.radio.say(pick(['ow.kill1', 'ow.kill2', 'ow.kill3', 'ow.kill4']), { delay: 0.8 }); }
  }

  onHurt(amount, zone) {
    const P = this.ctx.player, t = this.ctx.time;
    if (!P.alive) return;
    // Wraith's own grunts: not every hit, never a machine gun of them. A bad landing hurts, but nobody has been hit
    const fell = zone === 'fall';
    if (amount > 6 && t - this.gruntT > 2.5 && (fell || Math.random() < 0.6)) { this.gruntT = t; this.ctx.audio.playVoice?.(amount > 30 && !fell ? 'wr.hurt4' : pick(['wr.hurt1', 'wr.hurt2', 'wr.hurt3'])); }
    if (P.hp < 35 && P.hp > 0 && t - this.hurtT > 50) { this.hurtT = t; this.radio.say(fell ? 'ow.hurt1' : pick(['ow.hurt1', 'ow.hurt2', 'ow.hurt3']), { delay: 1.2 }); }
  }

  update(dt) {
    const ctx = this.ctx, P = ctx.player, m = this.m;
    if (!P?.alive) return;
    if (m.phase === 'insertion') {
      if (this.spotted && m.t > 1) { this.spotted = false; this.say1('ow.spotted', { next: true }); }
      const M = SITES.mill, T = ctx.structures.terminal.pos;
      if (!m.flags.tanker && Math.hypot(P.pos.x - M.x, P.pos.z - M.z) < 55) this.say1('ow.mill');
      if (P.pos.distanceTo(T) < 48) this.say1('ow.outpost');
      // net chatter in the quiet stretches of the infiltration
      this.chatterT -= dt;
      if (this.chatterT <= 0 && this.chatter.length) {
        if (this.radio.chatter(this.chatter[0])) { this.chatter.shift(); this.chatterT = 50 + Math.random() * 25; } else this.chatterT = 8;
      }
    }
  }
}
