// Drives the HTML menus with a controller: D-pad or left stick moves a highlight to the nearest control in that direction,
// cross presses it, circle goes back, left / right change sliders and lists. It works on whatever buttons, sliders and
// selects a screen contains, so new menu items need nothing here.
const $ = s => document.querySelector(s);

// topmost first. first: where the highlight starts; back / start: what circle and Options press
const SCREENS = [
  { id: 'controls', first: '[data-act=close]', back: '[data-act=close]' },
  { id: 'settings', back: '[data-act=close]' },
  { id: 'clickToPlay' },
  { id: 'pause', first: '[data-act=resume]', back: '[data-act=resume]', start: '[data-act=resume]' },
  { id: 'death' },
  { id: 'debrief' },
  { id: 'weaponInspect', first: '#weaponList .on', back: '[data-act=close]' },
  { id: 'classSelect', first: '.card.sel [data-p].on', back: '[data-act=back]', start: '[data-act=go]' },
  { id: 'title', first: '[data-act=deploy]', start: '[data-act=deploy]' },
];
const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const REPEAT_WAIT = 0.4, REPEAT = 0.09;

const visible = el => !el.disabled && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
const keyOf = el => el.tagName + JSON.stringify(el.dataset);

export class PadMenu {
  constructor(input, controlsMenu) {
    this.input = input; this.pad = input.pad; this.controlsMenu = controlsMenu;
    this.screen = null; this.el = null; this.key = '';
    this.dir = null; this.wait = 0;
    this.places = new Map(); // screen id -> the control last highlighted there, until the menus close
    this.hints = document.createElement('div'); this.hints.id = 'padHints'; this.hints.className = 'hidden';
    document.body.appendChild(this.hints);
  }

  _top() { return SCREENS.find(s => !$('#' + s.id).classList.contains('hidden')) || null; }
  _items() { return [...$('#' + this.screen.id).querySelectorAll('button, select, input')].filter(visible); }

  /** once a frame, after the pad is polled; wasPad: the pad was already the device in use before this frame */
  update(dt, wasPad) {
    const top = this._top();
    if (top !== this.screen) {
      // a screen that just appeared must not take a press meant for whatever was there before
      if (this.screen || top) this.pad.swallow();
      this._enter(top);
    }
    const on = !!top && this.input.device === 'pad';
    this.hints.classList.toggle('hidden', !on);
    if (!top) return;
    if (!on) { this._focus(null); this.pad.mute(); return; }
    this._refocus();
    this._hint();
    // coming from the mouse, the first press only shows where the highlight is
    if (wasPad || top.id === 'clickToPlay') this._act(dt);
    this.pad.mute();
    const now = this._top();
    if (now !== this.screen) { this.pad.swallow(); this._enter(now); if (!now) this.hints.classList.add('hidden'); }
  }

  // backing out of a screen returns to the item that opened it; a freshly opened menu starts at the top
  _enter(screen) {
    this._focus(null);
    this.screen = screen; this.dir = null;
    if (!screen) this.places.clear();
    this.key = screen?.id === 'weaponInspect' ? '' : this.places.get(screen?.id) || '';
  }

  _act(dt) {
    const { hits, downs, left } = this.pad, root = $('#' + this.screen.id);
    if (this.screen.id === 'clickToPlay') { if (hits.has('cross') || hits.has('options')) root.click(); return; }
    // a key capture in the controls menu waits for the keyboard; circle gives up on it
    if (this.controlsMenu.listening) { if (hits.has('circle')) this.controlsMenu.cancelListening(); return; }
    if (this.screen.id === 'classSelect' && hits.has('triangle')) return this._press(root.querySelector('[data-act=inspect]'));
    if (hits.has('cross')) return this._press(this.el);
    if (hits.has('circle') && this.screen.back) return this._press(root.querySelector(this.screen.back));
    if (hits.has('options') && this.screen.start) return this._press(root.querySelector(this.screen.start));
    if (hits.has('l1') || hits.has('r1')) {
      const tabs = [...root.querySelectorAll('[data-tab]')], i = tabs.findIndex(t => t.classList.contains('on'));
      const to = tabs[i + (hits.has('r1') ? 1 : -1)];
      if (to) return this._press(to);
    }
    let dir = Object.keys(DIRS).find(d => downs.has(d)) || null;
    if (!dir && left.m > 0.55) dir = Math.abs(left.x) > Math.abs(left.y) ? (left.x > 0 ? 'right' : 'left') : (left.y > 0 ? 'down' : 'up');
    if (dir !== this.dir) { this.dir = dir; this.wait = REPEAT_WAIT; if (dir) this._step(dir); }
    else if (dir && (this.wait -= dt) <= 0) { this.wait = REPEAT; this._step(dir); }
  }

  _press(el) {
    if (!el) return;
    if (el.tagName === 'SELECT') return this._pick(el, 1, true);
    if (el.type !== 'range') el.click();
  }

  _step(dir) {
    const el = this.el, dx = DIRS[dir][0];
    if (dx && el?.type === 'range') { dx > 0 ? el.stepUp() : el.stepDown(); el.dispatchEvent(new Event('input', { bubbles: true })); return; }
    if (dx && el?.tagName === 'SELECT') return this._pick(el, dx, false);
    const to = this._nearest(dir);
    if (to) this._focus(to);
  }

  _pick(el, by, wrap) {
    const n = el.options.length, i = el.selectedIndex + by;
    if (!wrap && (i < 0 || i >= n)) return;
    el.selectedIndex = (i + n) % n;
    for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }));
  }

  // nearest control that way; one in the same row or column beats a closer diagonal
  _nearest(dir) {
    if (!this.el) return null;
    const [dx, dy] = DIRS[dir], a = this.el.getBoundingClientRect();
    const gap = (a0, a1, b0, b1) => Math.max(0, b0 - a1, a0 - b1);
    let best = null, bs = Infinity;
    for (const el of this._items()) {
      if (el === this.el) continue;
      const b = el.getBoundingClientRect();
      const cx = (b.left + b.right - a.left - a.right) / 2, cy = (b.top + b.bottom - a.top - a.bottom) / 2;
      const along = cx * dx + cy * dy;
      if (along < 4 || (dx ? b.left < a.right - 2 && b.right > a.left + 2 : b.top < a.bottom - 2 && b.bottom > a.top + 2)) continue;
      const reach = dx ? gap(a.left, a.right, b.left, b.right) : gap(a.top, a.bottom, b.top, b.bottom);
      const side = dx ? gap(a.top, a.bottom, b.top, b.bottom) : gap(a.left, a.right, b.left, b.right);
      const score = reach + side * 2.5 + Math.abs(dx ? cy : cx) * 0.15;
      if (score < bs) { bs = score; best = el; }
    }
    return best;
  }

  // menus rebuild their HTML after most clicks: find the same control again
  _refocus() {
    if (this.el?.isConnected && visible(this.el)) return;
    const items = this._items();
    this._focus(items.find(e => keyOf(e) === this.key) || (this.screen.first && items.find(e => e.matches(`#${this.screen.id} ${this.screen.first}`))) || items[0] || null);
  }

  _focus(el) {
    if (el === this.el) return;
    this.el?.classList.remove('pad-focus');
    this.el = el;
    if (!el) return;
    this.key = keyOf(el); this.places.set(this.screen.id, this.key);
    el.classList.add('pad-focus');
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); // the armory shows whatever weapon is pointed at
  }

  _hint() {
    const s = this.screen, g = n => { const t = this.pad.glyph(n); return `<kbd${t.length === 1 ? ' class="face"' : ''}>${t}</kbd>`; };
    const parts = [`${g('cross')}SELECT`];
    if (s.back) parts.push(`${g('circle')}BACK`);
    if (s.id === 'classSelect') parts.push(`${g('triangle')}ARMORY`, `${g('options')}DEPLOY`);
    if (s.id === 'controls') parts.push(`${g('l1')}${g('r1')}SWITCH TAB`);
    const html = this.screen.id === 'clickToPlay' ? `${g('cross')}ENGAGE` : parts.map(p => `<span>${p}</span>`).join('');
    if (html !== this._html) { this._html = html; this.hints.innerHTML = html; }
  }
}
