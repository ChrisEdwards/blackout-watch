// The loading screen: a level's load and the one after Deploy. It shows what Progress counts, and says so when something takes
// unusually long. No three.js here: it is up before the game has been downloaded. (After cryo-break's src/boot/screen.ts.)
import { counted, Progress } from './progress.js';

const $ = id => document.getElementById(id);

/** seconds without any movement before a stage says so, and what it says */
const SHADERS = 'The graphics driver is still translating shaders. The first visit can take a few minutes on some machines; after that they are kept.';
const SLOW = {
  download: [10, 'Nothing has arrived for a while. Check the connection; it goes on by itself.'], engine: [10, 'The browser is slow to start the game’s code.'],
  shaders: [10, SHADERS], frame: [8, SHADERS], views: [8, 'The graphics card is taking long over its first pictures.'],
};
const ANY = [12, 'This is taking longer than it should on this machine. It is still working.'];

export class LoadingScreen {
  constructor() {
    this.el = $('loading'); this.progress = new Progress([]); this.rows = new Map(); this.failed = false; this.longest = 0;
    $('l-reload').onclick = () => location.reload();
  }
  get up() { return !this.el.classList.contains('hidden'); }

  /** a load begins. card: { id: whose picture, kicker, name, blurb, tip }; names: a level's own names for stages */
  begin(card, stages, names) {
    const p = this.progress = new Progress(stages, names);
    for (const k of ['kicker', 'name', 'blurb', 'tip']) if (card[k] !== undefined) $('l-' + k).textContent = card[k];
    clearTimeout(this.leaving); this.el.classList.remove('hidden', 'off', 'failed');
    if (card.id) this.picture(card.id);
    this.tell(''); $('l-reload').hidden = true; this.rows.clear();
    $('l-stages').replaceChildren(...p.stages.map(s => {
      const row = document.createElement('li'), name = document.createElement('span'), count = document.createElement('em');
      name.textContent = s.name; row.append(document.createElement('i'), name, count); this.rows.set(s, [row, count]); return row;
    }));
    // a new bar starts at nothing: it doesn't run back from the last one
    const fill = $('l-fill'); fill.style.transition = 'none'; this.shown = -1; p.onChange = () => { this.dirty = true; if (!this.queued) { this.queued = true; requestAnimationFrame(() => { this.queued = false; this.draw(); }); } };
    this.draw(); void fill.offsetWidth; fill.style.transition = '';
    clearInterval(this.timer); this.beat = performance.now(); this.longest = 0; this.timer = setInterval(() => this.watch(), 250);
    return p;
  }

  /** a view of the place, once it is there and decoded: whole or not at all */
  async picture(id) {
    const img = new Image(); img.fetchPriority = 'high'; img.src = `${import.meta.env.BASE_URL}loading/${id}.jpg`;
    try { await img.decode(); } catch { return; }
    $('l-shot').style.backgroundImage = `url("${img.src}")`; $('l-shot').classList.add('on');
  }

  /** a stage has got its proper name */
  relabel() { for (const [s, [row]] of this.rows) row.children[1].textContent = s.name; }

  draw() {
    const p = this.progress, percent = p.percent; if (this.failed) return;
    if (percent !== this.shown) { this.shown = percent; $('l-percent').textContent = percent; $('l-bar').setAttribute('aria-valuenow', percent); }
    $('l-fill').style.transform = `scaleX(${p.finished ? 1 : p.whole.toFixed(4)})`;
    for (const [s, [row, count]] of this.rows) {
      if (row.className !== s.state) row.className = s.state;
      const text = s.state !== 'done' ? counted(s) : s.id === 'world' || s.id === 'teams' ? '' : counted(s).split(' of ').pop();
      if (count.textContent !== text) count.textContent = text;
    }
    const c = p.current; $('l-now').textContent = c ? c.name : 'Ready';
    $('l-note').textContent = c ? [counted(c), c.note].filter(Boolean).join(' · ') : '';
  }
  tell(text) { if (this.said === text) return; this.said = text; $('l-warn').textContent = text; $('l-warn').hidden = !text; }
  /** four times a second: did the page miss its turn, is a stage stuck? */
  watch() {
    const now = performance.now(), late = now - this.beat - 250; this.beat = now; if (document.hidden) return;
    this.longest = Math.max(this.longest, late);
    const p = this.progress, c = p.current; if (!c) return this.tell('');
    const [after, text] = SLOW[c.id] ?? ANY;
    if (p.still > after * 1000) this.tell(text); else if (p.still < 1000 && this.said) this.tell('');
  }

  /** down with it: the game is on the screen behind */
  end() {
    if (this.failed) return;
    clearInterval(this.timer); this.draw();
    const s = t => (t / 1000).toFixed(1);
    console.info(`[load] ${s(performance.now() - this.progress.began)} s: ${this.progress.stages.map(q => `${q.name} ${s(q.ended - q.began)}`).join(', ')}. The page was held for at most ${Math.round(Math.max(0, this.longest))} ms`);
    this.el.classList.add('off'); this.leaving = setTimeout(() => this.el.classList.add('hidden'), 450);
  }
  /** it can't go on */
  fail(why) {
    this.failed = true; clearInterval(this.timer); clearTimeout(this.leaving); if (document.pointerLockElement) document.exitPointerLock();
    this.el.classList.remove('hidden', 'off'); this.el.classList.add('failed');
    $('l-now').textContent = 'Stopped'; $('l-note').textContent = ''; this.tell(why); $('l-reload').hidden = false;
  }
}
