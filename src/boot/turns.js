// A load is seconds of work on the page's one thread. Between two pieces of it, let the page draw and answer. The long builders
// are generators: each `yield` is a place where the page may have its turn, and a yielded string says what comes next.
let since = 0, waiting = [], channel = null;

/** after whatever the browser has to do now, a frame included if one is due. (Timers cost 4 ms each, and a second in a hidden tab.) */
export const turn = () => new Promise(r => {
  if (!channel) { channel = new MessageChannel(); channel.port1.onmessage = () => { for (const go of waiting.splice(0)) go(); }; }
  waiting.push(r); if (waiting.length === 1) channel.port2.postMessage(0);
});
/** the same, but only if the page has been held for `most` ms since the last time */
export async function breathe(most = 12) { if (performance.now() - since < most) return; await turn(); since = performance.now(); }
export const wait = ms => new Promise(r => setTimeout(r, ms));

/** run a builder a slice at a time. tell(note) hears of every piece. Returns what the builder returns */
export async function inTurns(steps, tell = () => {}) {
  for (;;) { const { done, value } = steps.next(); if (done) return value; tell(value); await breathe(); }
}
/** run a builder in one go: labs, checks, anything that isn't behind a loading screen */
export function atOnce(steps) { for (;;) { const { done, value } = steps.next(); if (done) return value; } }
