// A weapon's cyclic-rate clock. Two jobs:
// 1. The cooldown runs below zero, so a late frame's lateness is carried into the next shot and the gun fires at
//    its real rate at any frame rate. (Clamping it to zero rounded every automatic up to whole frames: the M4, the
//    MK18 and the M249 all fired at 720 rpm at 60 fps, with an uneven rhythm when frame times wobbled.)
// 2. It gives each shot an audio-clock time. The first shot of a burst plays at once; the rest land on an exact
//    grid one smoothed frame behind, so frame-time jitter never reaches the ear. This is how engines schedule
//    automatic fire sample-accurately instead of on the game tick.
export class FireClock {
  constructor() { this.cooldown = 0; this.n = 0; this.at = 0; this.dtAvg = 1 / 60; }

  tick(dt) {
    this.cooldown = Math.max(-0.25, this.cooldown - dt);
    this.dtAvg += (dt - this.dtAvg) * 0.1;
  }

  get ready() { return this.cooldown <= 0; }

  /** a shot fires now (audio clock `now`); returns its scheduled audio time and its index in the burst */
  fire(rpm, auto, now) {
    const I = 60 / rpm;
    const inBurst = auto && this.n > 0 && this.cooldown > -0.05;
    this.cooldown = inBurst ? Math.max(I * 0.3, this.cooldown + I) : I;
    let when = now;
    if (inBurst) { when = this.at + I; if (when < now || when > now + 0.06) when = now + Math.min(0.025, this.dtAvg); }
    this.at = when;
    this.n = inBurst ? this.n + 1 : 1;
    return { when, n: this.n - 1 };
  }

  /** the trigger came up (or the gun stopped): returns how many rounds the burst was */
  release() { const n = this.n; this.n = 0; return n; }

  /** set a fixed wait (bolt cycling, a state change) */
  hold(sec) { this.cooldown = sec; }
}
