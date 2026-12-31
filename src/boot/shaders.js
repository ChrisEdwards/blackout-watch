// Which shaders the graphics driver has finished. A program that is asked anything before then (its status, a uniform, a draw) holds the
// page until it is: seconds each on some machines. So nothing here asks but `isReady`, which never waits. (From cryo-break.)
import { breathe, turn, wait } from './turns.js';

/** what a material is called on the loading screen: its own name, the key it was patched with ('bark|barkFirOld' -> 'bark fir old'), or nothing */
export function nameOf(m) {
  const key = m.name || (Object.hasOwn(m, 'customProgramCacheKey') ? m.customProgramCacheKey() : '');
  return key.length > 40 ? '' : key.split('|').filter(k => k.length > 2).pop()?.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase() ?? '';
}

export class ShaderWatch {
  constructor(renderer) { this.r = renderer; this.seen = new Set(); this.pending = new Set(); this.names = new Map(); this.look(); this.had = this.seen.size; }
  /** take in what was made since the last look, and see what has been finished */
  look() {
    for (const p of this.r.info.programs ?? []) if (!this.seen.has(p)) { this.seen.add(p); this.pending.add(p); }
    for (const p of this.pending) if (!p.program || p.isReady()) this.pending.delete(p);
  }
  get total() { return this.seen.size - this.had; }
  get done() { return Math.max(0, this.total - this.pending.size); }
  /** these materials have been asked for: remember which shader is whose */
  name(materials) { for (const m of materials) { const p = this.r.properties.get(m).currentProgram, n = nameOf(m); if (p && n) this.names.set(p, n); } }
  /** one the driver is still at */
  get on() { for (const p of this.pending) if (this.names.has(p)) return this.names.get(p); return ''; }
  /** when all that were asked for are done */
  async settle(tell = () => {}) { for (;;) { this.look(); tell(); if (!this.pending.size) return; await wait(8); } }
  /** Ask each finished shader for its uniforms, as its first draw would. An answer waits behind every draw already sent to the card, so do this
   *  while the card has nothing to do: 20 to 180 ms each behind other first draws, 1 ms here */
  async introduce() { for (const p of this.seen) if (p.program && !this.met?.has(p)) { (this.met ??= new Set()).add(p); p.getUniforms(); p.getAttributes(); await breathe(); } }
}

/** resolves when the card has done everything asked of it so far, without holding the page */
export async function cardDone(gl) {
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush(); if (!sync) return;
  // most draws are done within a few ms, and a timer costs 4: look at every turn first, then now and then
  for (const t = performance.now(); gl.clientWaitSync(sync, 0, 0) === gl.TIMEOUT_EXPIRED;) await (performance.now() - t < 12 ? turn() : wait(4));
  gl.deleteSync(sync);
}

