// The sound thread has under 3 ms to make each slice of sound, and a slice made late is a gap you hear. On Linux (a Steam machine)
// browsers run that thread like any other, behind whatever else is busy. So: ask for more time there, and do less.

/** s of sound the browser keeps in hand. Only an exact number gets a longer buffer out of Chrome on Linux: 'balanced' means 10 ms
 *  there, often less than the card's own. macOS and Windows put the sound thread first, and keep the short one. */
export const latencyFor = agent => (/Linux|X11|CrOS/.test(agent) && !/Android/.test(agent) ? 0.045 : 'interactive');

const PLACE = ['positionX', 'positionY', 'positionZ', 'orientationX', 'orientationY', 'orientationZ'], FACE = ['forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ'];
/** work these out once a slice (375 times a second), not for every sample */
const bySlice = (node, names) => { for (const n of names) if (node[n] && 'automationRate' in node[n]) node[n].automationRate = 'k-rate'; };

/** Every filter and panner made in this context, and its listener, moves by the slice. Nobody can hear the difference. */
export function thrifty(ctx) {
  const filter = ctx.createBiquadFilter.bind(ctx), panner = ctx.createPanner.bind(ctx);
  ctx.createBiquadFilter = () => { const f = filter(); bySlice(f, ['frequency', 'Q', 'gain', 'detune']); return f; };
  ctx.createPanner = () => { const p = panner(); bySlice(p, PLACE); return p; };
  bySlice(ctx.listener, [...PLACE.slice(0, 3), ...FACE]);
  return ctx;
}

/** A reverb that is worked out only while it can be heard: one convolver costs as much as several moving sounds. Connect to `in`. */
export class SometimesVerb {
  constructor(ctx, buffer) { this.in = ctx.createGain(); this.verb = ctx.createConvolver(); this.verb.buffer = buffer; this.fed = false; }
  connect(node) { return this.verb.connect(node); }
  /** level: how loud it is in the mix now, 0 to 1. Cut off, it rings out by itself */
  hear(level) {
    if (!this.fed && level > 0.004) { this.fed = true; this.in.connect(this.verb); }
    else if (this.fed && level < 0.002) { this.fed = false; this.in.disconnect(this.verb); }
  }
}
