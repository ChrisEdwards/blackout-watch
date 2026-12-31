// How far a load has come. Every stage counts something real (bytes, textures, pieces of the world, shaders); the whole is their
// weighted sum. Nothing here ever goes back, and it isn't 100 % before the last stage says it is done. (From cryo-break.)
// The weights are each stage's share of the seconds on a first visit: npm run -s load-time prints them.
const STAGES = {
  download: ['Download', 16], engine: ['Start the engine', 2], surfaces: ['Paint surfaces', 10], world: ['Build the world', 8], sound: ['Ready the sound', 4],
  teams: ['Equip both sides', 7], shaders: ['Compile shaders', 13], frame: ['Draw the first frames', 40],
  kit: ['Pack your kit', 20], enemy: ['Place the enemy', 15], flyover: ['Plan the flyover', 15], views: ['Draw your first views', 50],
};

export class Progress {
  /** ids: the stages of this load, in order; names: other names for some of them */
  constructor(ids, names = {}, clock = () => performance.now()) {
    this.clock = clock; this.began = clock(); this.top = 0; this.onChange = () => {};
    this.stages = ids.map(id => ({ id, name: names[id] ?? STAGES[id][0], weight: STAGES[id][1], state: 'waiting', done: 0, total: 0, open: false, share: 0, note: '', began: 0, ended: 0, moved: 0 }));
  }
  /** null for a stage this load doesn't have */
  stage(id) { return this.stages.find(s => s.id === id) ?? null; }
  /** So much of a stage is done; the first count starts it. open: more may turn up, so the total isn't shown and the bar keeps room for it */
  count(id, done, total, note, open = false) {
    const s = this.stage(id); if (!s || s.state === 'done') return;
    if (s.state === 'waiting') { s.state = 'running'; s.began = s.moved = this.clock(); }
    const next = Math.max(s.done, Math.min(done, total)), share = total > 0 ? Math.min(1, next / total) * (open ? 0.6 : 1) : 0;
    if (next !== s.done || total !== s.total) s.moved = this.clock();
    s.done = next; s.total = total; s.open = open; s.share = Math.max(s.share, share); if (note !== undefined) s.note = note;
    this.onChange(s);
  }
  finish(id) {
    const s = this.stage(id); if (!s || s.state === 'done') return;
    s.ended = s.moved = this.clock(); if (s.state === 'waiting') s.began = s.ended;
    s.state = 'done'; s.done = s.total; s.open = false; s.share = 1; this.onChange(s);
  }
  get finished() { return this.stages.every(s => s.state === 'done'); }
  /** 0..1 */
  get whole() { let sum = 0, all = 0; for (const s of this.stages) { sum += s.share * s.weight; all += s.weight; } return this.top = Math.max(this.top, all ? sum / all : 0); }
  /** what to print: whole numbers, and 100 only when every stage is done */
  get percent() { return this.finished ? 100 : Math.min(99, Math.floor(this.whole * 100)); }
  /** what everything is waiting for. The download runs beside the rest, so it is named only when nothing else is going on */
  get current() { const run = this.stages.filter(s => s.state === 'running'); return run.find(s => s.id !== 'download') ?? run[0] ?? this.stages.find(s => s.state === 'waiting') ?? null; }
  /** ms since anything moved */
  get still() { return this.clock() - Math.max(this.began, ...this.stages.map(s => s.moved)); }
}

const mb = bytes => (bytes / 1048576).toFixed(1);
/** "7.4 of 13.3 MB", "61 of 118", "42%", or "61" while nobody knows of how many */
export function counted(s) {
  if (!s.total || s.id === 'engine') return '';
  if (s.id === 'world' || s.id === 'teams') return `${Math.floor(s.share * 100)}%`;
  if (s.open) return `${Math.floor(s.done)}`;
  return s.id === 'download' ? `${mb(s.done)} of ${mb(s.total)} MB` : `${Math.floor(s.done)} of ${s.total}`;
}
