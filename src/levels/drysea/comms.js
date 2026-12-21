// Overwatch reacting to how Dead Water is being played. The reactive kill / wound / spotted lines are Mission 01's.
import { Comms } from '../../mission/comms.js';
import { SITES } from './layout.js';

export class DryComms extends Comms {
  constructor(ctx, mission) { super(ctx, mission); this.chatter = [['k.netA1', 'k.netA2'], ['k.netB1', 'k.netB2'], ['k.netC1', 'k.netC2']]; this.chatterT = 40; }
  update(dt) {
    const P = this.ctx.player, m = this.m; if (!P?.alive || m.phase !== 'insertion') return;
    if (this.spotted && m.t > 1) { this.spotted = false; this.say1('ow.spotted', { next: true }); }
    const near = (s, r) => Math.hypot(P.pos.x - s.x, P.pos.z - s.z) < r;
    if (!m.flags.radar && near(SITES.radar, 48)) this.say1('k.radarNear');
    if (P.pos.z < -18 && P.pos.y < 4) this.say1('k.shipNear');
    if (P.pos.x < -16 && P.pos.x > -33 && P.pos.z < -61 && P.pos.z > -79 && P.pos.y < 7) this.say1('k.servers');
    this.chatterT -= dt; if (this.chatterT <= 0 && this.chatter.length) { if (this.radio.chatter(this.chatter[0])) { this.chatter.shift(); this.chatterT = 55 + Math.random() * 25; } else this.chatterT = 8; }
  }
}
