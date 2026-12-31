// Controls menu: rebind every action (primary + alternate), keys or mouse buttons, hold / toggle
// behaviour, presets, conflict swaps with undo, and a live keyboard + mouse map that lights up
// whatever you hover. Labels follow the player's keyboard layout when the browser exposes it.
import { PAD } from '../core/gamepad.js';
import { ACTIONS, ACTION, CATEGORIES, MODE_ACTIONS, PRESETS, RESERVED, sharesKey } from '../core/bindings.js';

const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

// ANSI board in key units; [code, width] with null codes as spacers
const K = (s) => s.split(' ').map(c => ['Key' + c, 1]);
const D = (s) => s.split(' ').map(c => ['Digit' + c, 1]);
const MODS = isMac
  ? [['ControlLeft', 1.25], ['AltLeft', 1.25], ['MetaLeft', 1.5], ['Space', 6], ['MetaRight', 1.5], ['AltRight', 1.25], [null, 1], ['ControlRight', 1.25]]
  : [['ControlLeft', 1.25], ['MetaLeft', 1.25], ['AltLeft', 1.25], ['Space', 6.25], ['AltRight', 1.25], ['MetaRight', 1.25], ['ContextMenu', 1.25], ['ControlRight', 1.25]];
const BOARD = [
  [['Escape', 1], [null, 1], ['F1', 1], ['F2', 1], ['F3', 1], ['F4', 1], [null, 0.5], ['F5', 1], ['F6', 1], ['F7', 1], ['F8', 1], [null, 0.5], ['F9', 1], ['F10', 1], ['F11', 1], ['F12', 1]],
  [['Backquote', 1], ...D('1 2 3 4 5 6 7 8 9 0'), ['Minus', 1], ['Equal', 1], ['Backspace', 2]],
  [['Tab', 1.5], ...K('Q W E R T Y U I O P'), ['BracketLeft', 1], ['BracketRight', 1], ['Backslash', 1.5]],
  [['CapsLock', 1.75], ...K('A S D F G H J K L'), ['Semicolon', 1], ['Quote', 1], ['Enter', 2.25]],
  [['ShiftLeft', 2.25], ...K('Z X C V B N M'), ['Comma', 1], ['Period', 1], ['Slash', 1], ['ShiftRight', 2.75]],
  MODS,
];
const ARROWS = [[[null, 1], ['ArrowUp', 1], [null, 1]], [['ArrowLeft', 1], ['ArrowDown', 1], ['ArrowRight', 1]]];
const CAP = {
  Escape: 'ESC', Backspace: '⌫', Tab: 'TAB', CapsLock: 'CAPS', Enter: 'ENTER', ShiftLeft: 'SHIFT', ShiftRight: 'SHIFT', Space: '',
  ControlLeft: 'CTRL', ControlRight: 'CTRL', AltLeft: isMac ? 'OPT' : 'ALT', AltRight: isMac ? 'OPT' : 'ALT',
  MetaLeft: isMac ? 'CMD' : 'WIN', MetaRight: isMac ? 'CMD' : 'WIN', ContextMenu: 'MENU',
};
// the controller page: [button, what it does, note]
const PAD_ROWS = [
  ['Sticks', [['LEFT STICK', 'Move', 'Push gently to walk slowly'], ['RIGHT STICK', 'Look'], ['l3', 'Sprint · lean left while aiming', 'With a scope, hold it to steady the rifle'], ['r3', 'Lean right while aiming', 'Click again to straighten up']]],
  ['Shoulders', [['l2', 'Aim down sights'], ['r2', 'Fire'], ['l1', 'Class gadget', 'Pulse dart (Recon) · claymore (Support)'], ['r1', 'Throw grenade']]],
  ['Buttons', [['cross', 'Jump'], ['circle', 'Crouch / slide · hold to go prone', 'Press while sprinting to slide'], ['square', 'Reload · hold to interact'], ['triangle', 'Swap weapon']]],
  ['D-pad and centre', [['up', 'Apply med-pouch'], ['right', 'Deploy ammo crate'], ['left', 'Fire mode · optic zoom', 'Changes magnification while aiming'], ['touch', 'Tactical map', 'Share opens it too'], ['options', 'Pause']]],
];
const CAT_OF = Object.fromEntries(ACTIONS.map(a => [a.id, a.cat]));

export class ControlsMenu {
  constructor({ root, bindings, settings, audio, onMouseSetting, input }) {
    this.root = root; this.input = input; this.tab = 'kbm'; this.B = bindings; this.S = settings; this.audio = audio; this.onMouseSetting = onMouseSetting;
    this.listening = null; // { id, slot }
    this.notice = null;
    this.hover = null;     // { actions: Set, codes: Set }
    this._onKey = e => this._key(e);
    this._onDown = e => this._mouse(e);
    root.innerHTML = '<div class="panel ctl"></div>';
    this.panel = root.firstChild;
    bindings.onChange(() => { if (this.isOpen) this.render(); });
    // Esc closes the menu (when not capturing a key)
    window.addEventListener('keydown', e => { if (e.code === 'Escape' && this.isOpen && !this.listening) { e.preventDefault(); this.close(); } });
  }

  get isOpen() { return !this.root.classList.contains('hidden'); }
  open() { this.tab = this.input.device; this.root.classList.remove('hidden'); this.render(); }
  close() { this._stopListening(); this.root.classList.add('hidden'); this.S.save(); this.onClose?.(); }
  _click() { this.audio?.play('uiClick', { bus: 'ui' }); }

  // ---------------- render ----------------
  _tabs() { return `<div class="seg tabs">${[['kbm', 'KEYBOARD &amp; MOUSE'], ['pad', 'CONTROLLER']].map(([t, n]) => `<button data-tab="${t}" class="${this.tab === t ? 'on' : ''}">${n}</button>`).join('')}</div>`; }
  _wireTabs() { this.panel.querySelectorAll('[data-tab]').forEach(x => x.addEventListener('click', () => { if (this.listening || this.tab === x.dataset.tab) return; this._click(); this.tab = x.dataset.tab; this.render(); })); }
  _range(k, l, a, b, st) { return `<div class="mset"><label>${l}</label><input type="range" min="${a}" max="${b}" step="${st}" value="${this.S[k]}" data-set="${k}"><span class="val">${(+this.S[k]).toFixed(2)}</span></div>`; }
  _check(k, l) { return `<label class="mset chk"><input type="checkbox" data-set="${k}" ${this.S[k] ? 'checked' : ''}><span>${l}</span></label>`; }
  _wireSettings() {
    this.panel.querySelectorAll('[data-set]').forEach(inp => inp.addEventListener('input', () => {
      const k = inp.dataset.set;
      if (inp.type === 'checkbox') this.S[k] = inp.checked;
      else { this.S[k] = parseFloat(inp.value); inp.nextElementSibling.textContent = this.S[k].toFixed(2); }
      this.S.save(); this.onMouseSetting?.(k);
    }));
  }

  _renderPad() {
    const P = this.panel, pad = this.input.pad;
    const name = b => (b in PAD ? pad.glyph(b) : b);
    P.innerHTML = `
      <div class="ctl-head"><div><h2>CONTROLS</h2><h3>${pad.pad ? 'CONTROLLER CONNECTED' : 'CONNECT A CONTROLLER AND PRESS ANY BUTTON'}</h3></div><div class="ctl-top">${this._tabs()}</div></div>
      <div class="ctl-body padview">
        <div class="pad-list">${PAD_ROWS.map(([title, rows]) => `<div><div class="ctl-cat">${title}</div>${rows.map(([b, l, n]) => `<div class="pad-row"><kbd${name(b).length === 1 ? ' class="face"' : ''}>${esc(name(b))}</kbd><div class="lbl">${esc(l)}${n ? `<small>${esc(n)}</small>` : ''}</div></div>`).join('')}</div>`).join('')}</div>
        <div class="ctl-side">
          <div class="ctl-sub">STICKS</div>
          <div class="msets one">${this._range('padSensitivity', 'Look sensitivity', 0.2, 3, 0.05)}${this._range('padAdsSensitivity', 'Aiming sensitivity', 0.3, 2, 0.05)}${this._range('padDeadzone', 'Dead zone · raise it if the view drifts', 0.02, 0.4, 0.01)}${this._check('padInvertY', 'Invert vertical look')}${this._check('vibration', 'Vibration')}</div>
          <div class="ctl-note">Aim assist strength is under Settings and applies to both mouse and controller.</div>
        </div>
      </div>
      <div class="ctl-foot"><div class="notice"></div><div class="foot-r"><button class="btn small" data-act="close">Done</button></div></div>`;
    this._wireTabs(); this._wireSettings();
    P.querySelector('[data-act=close]').addEventListener('click', () => { this._click(); this.close(); });
  }

  render() {
    if (this.tab === 'pad') return this._renderPad();
    const B = this.B, P = this.panel;
    const scroll = P.querySelector('.ctl-list')?.scrollTop ?? 0;
    const preset = B.presetId();
    const unbound = B.unbound();
    const rows = CATEGORIES.map(([cat, name]) => `<div class="ctl-cat">${name}</div>` + ACTIONS.filter(a => a.cat === cat).map(a => {
      const [p, s] = B.codes(a.id);
      const changed = (p ?? null) !== (a.def[0] ?? null) || (s ?? null) !== (a.def[1] ?? null);
      const slot = (i, c) => {
        const live = this.listening && this.listening.id === a.id && this.listening.slot === i;
        return `<button class="slot${c ? '' : ' empty'}${live ? ' live' : ''}" data-id="${a.id}" data-slot="${i}" title="${live ? '' : 'Click to rebind'}">${live ? 'PRESS A KEY…' : esc(c ? B.label(c) : '—')}${c && !live ? `<i class="x" data-clear="${a.id}:${i}" title="Clear">×</i>` : ''}</button>`;
      };
      const unb = !B.bound(a.id) && a.def.some(Boolean);
      return `<div class="ctl-row${unb ? ' unbound' : ''}" data-row="${a.id}"><div class="lbl">${esc(a.label)}${unb ? '<em>UNBOUND</em>' : ''}${a.hint ? `<small>${esc(a.hint)}</small>` : ''}</div>${slot(0, p)}${slot(1, s)}<button class="rst${changed ? '' : ' off'}" data-reset="${a.id}" title="Restore default">↺</button></div>`;
    }).join('')).join('');
    const modes = MODE_ACTIONS.map(m => `<div class="mode"><span>${m.label}</span><div class="seg">${['hold', 'toggle'].map(v => `<button data-mode="${m.id}:${v}" class="${B.mode(m.id) === v ? 'on' : ''}">${v.toUpperCase()}</button>`).join('')}</div></div>`).join('');
    P.innerHTML = `
      <div class="ctl-head">
        <div><h2>CONTROLS</h2><h3>CLICK ANY BINDING TO CHANGE IT</h3></div>
        <div class="ctl-top">
          ${this._tabs()}
          <label>PRESET</label>
          <select data-preset>${preset ? '' : '<option value="" selected>Custom</option>'}${Object.entries(PRESETS).map(([k, v]) => `<option value="${k}" ${preset === k ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select>
          <button class="btn small" data-act="resetAll" ${B.isDefault() ? 'disabled' : ''}>Reset all</button>
        </div>
      </div>
      <div class="ctl-body">
        <div class="ctl-list">
          <div class="ctl-colhead"><span>ACTION</span><span>PRIMARY</span><span>ALTERNATE</span><span></span></div>
          ${rows}
        </div>
        <div class="ctl-side">
          <div class="kb">${this._board()}</div>
          <div class="kb-foot"><div class="legend">${CATEGORIES.map(([c, n]) => `<span class="c-${c}"><i></i>${n}</span>`).join('')}</div>${this._mouseSvg()}</div>
          <div class="ctl-sub">BEHAVIOUR</div>
          <div class="modes">${modes}</div>
          <div class="ctl-sub">MOUSE</div>
          <div class="msets">${this._range('sensitivity', 'Sensitivity', 0.05, 6, 0.05)}${this._range('adsSensitivity', 'Aiming sensitivity', 0.3, 1.5, 0.05)}${this._check('invertY', 'Invert vertical look')}${this._check('rawInput', 'Raw input · ignore OS acceleration')}</div>
          <div class="ctl-note">${B.layout ? 'Key names follow your keyboard layout.' : 'Bindings are physical key positions, so they work on any keyboard layout.'} Esc always pauses and can't be rebound.</div>
        </div>
      </div>
      <div class="ctl-foot">
        <div class="notice${this.notice ? ' show' : ''}${this.notice?.warn ? ' warn' : ''}">${this.notice ? `<span>${this.notice.html}</span>${this.notice.snap ? '<button data-act="undo">UNDO</button>' : ''}` : ''}</div>
        <div class="foot-r">${unbound.length ? `<span class="warn">${unbound.length} action${unbound.length > 1 ? 's' : ''} unbound</span>` : ''}<button class="btn small" data-act="close">Done</button></div>
      </div>
      ${this.listening ? `<div class="capture"><b>${esc(ACTION[this.listening.id].label)}</b> · ${this.listening.slot ? 'ALTERNATE' : 'PRIMARY'}<span>Press any key or mouse button, or click a key on the map · Esc to cancel</span></div>` : ''}`;
    P.querySelector('.ctl-list').scrollTop = scroll;
    this._wire();
    this._paintHover();
  }

  _board() {
    const B = this.B;
    const key = ([code, w]) => {
      if (!code) return `<div class="k sp" style="--w:${w}"></div>`;
      const acts = B.actionsFor(code);
      const cap = CAP[code] ?? B.label(code);
      const tag = acts.length ? ACTION[acts[0]].short + (acts.length > 1 ? '+' : '') : '';
      const cls = ['k', acts.length ? 'bound c-' + CAT_OF[acts[0]] : '', RESERVED.has(code) ? 'rsv' : '', code.startsWith('F') && code.length <= 3 ? 'fn' : ''].join(' ');
      const tip = RESERVED.has(code) ? 'Pause (fixed)' : acts.map(a => ACTION[a].label).join(' · ');
      return `<div class="${cls}" style="--w:${w}" data-code="${code}" title="${esc(tip)}"><span class="cap">${esc(cap)}</span>${tag ? `<span class="tag">${tag}</span>` : ''}</div>`;
    };
    const rows = BOARD.map((r, i) => `<div class="kr${i === 0 ? ' fnrow' : ''}">${r.map(key).join('')}</div>`).join('');
    const arrows = `<div class="arrows">${ARROWS.map(r => `<div class="kr">${r.map(key).join('')}</div>`).join('')}</div>`;
    return `<div class="main">${rows}</div>${arrows}`;
  }

  _mouseSvg() {
    const B = this.B;
    const part = (code, d, lbl, lx, ly) => {
      const acts = B.actionsFor(code);
      const cls = `mb${acts.length ? ' bound c-' + CAT_OF[acts[0]] : ''}`;
      return `<g class="${cls}" data-code="${code}"><title>${esc(acts.map(a => ACTION[a].label).join(' · ') || B.label(code))}</title><path d="${d}"/><text x="${lx}" y="${ly}">${acts.length ? ACTION[acts[0]].short : lbl}</text></g>`;
    };
    return `<svg class="mouse" viewBox="0 0 96 120">
      ${part('Mouse0', 'M46 6 C26 7 14 20 13 44 L46 44 Z', 'L', 30, 34)}
      ${part('Mouse2', 'M50 6 C70 7 82 20 83 44 L50 44 Z', 'R', 66, 34)}
      ${part('Mouse1', 'M43 14 h10 v22 h-10 Z', '', 48, 30)}
      <path class="body" d="M13 48 L83 48 L83 76 C83 102 68 116 48 116 C28 116 13 102 13 76 Z"/>
      ${part('Mouse4', 'M7 52 h5 v14 h-5 Z', 'M5', 3, 62)}
      ${part('Mouse3', 'M7 70 h5 v14 h-5 Z', 'M4', 3, 80)}
    </svg>`;
  }

  // ---------------- interaction ----------------
  _wire() {
    const P = this.panel, B = this.B;
    P.querySelectorAll('.slot').forEach(b => b.addEventListener('click', e => {
      if (e.target.dataset.clear) return;
      if (this.listening) return; // the click that ends a capture is handled by the capture itself
      this._click();
      this._listen(b.dataset.id, +b.dataset.slot);
    }));
    P.querySelectorAll('[data-clear]').forEach(x => x.addEventListener('click', e => {
      e.stopPropagation();
      if (this.listening) return;
      const [id, slot] = x.dataset.clear.split(':');
      const snap = B.snapshot(); B.clear(id, +slot);
      this._say(`Cleared <b>${esc(ACTION[id].label)}</b> ${+slot ? 'alternate' : 'primary'}.`, snap);
    }));
    P.querySelectorAll('[data-reset]').forEach(x => x.addEventListener('click', () => {
      if (this.listening) return;
      const snap = B.snapshot(); const r = B.resetAction(x.dataset.reset);
      if (r.changes.length) this._explain(x.dataset.reset, r.changes, snap, 'restored to default');
    }));
    P.querySelectorAll('[data-mode]').forEach(x => x.addEventListener('click', () => {
      const [id, v] = x.dataset.mode.split(':');
      if (B.mode(id) === v) return;
      this._click(); B.setMode(id, v);
    }));
    P.querySelector('[data-preset]').addEventListener('change', e => {
      if (!e.target.value) return;
      const snap = B.snapshot(); B.applyPreset(e.target.value);
      this._say(`Applied preset <b>${esc(PRESETS[e.target.value].name)}</b>.`, snap);
    });
    this._wireTabs(); this._wireSettings();
    P.querySelector('[data-act=resetAll]').addEventListener('click', () => { const snap = B.snapshot(); B.resetAll(); this._say('All controls restored to default.', snap); });
    P.querySelector('[data-act=close]').addEventListener('click', () => { this._click(); this.close(); });
    P.querySelector('[data-act=undo]')?.addEventListener('click', () => { const s = this.notice.snap; this.notice = null; B.restore(s); this._click(); });
    // hover: an action lights its keys, a key lights its actions
    P.querySelectorAll('.ctl-row').forEach(r => {
      r.addEventListener('mouseenter', () => { const id = r.dataset.row; this.hover = { actions: new Set([id]), codes: new Set(B.codes(id).filter(Boolean)) }; this._paintHover(); });
      r.addEventListener('mouseleave', () => { this.hover = null; this._paintHover(); });
    });
    P.querySelectorAll('[data-code]').forEach(k => {
      k.addEventListener('mouseenter', () => { const c = k.dataset.code; this.hover = { actions: new Set(B.actionsFor(c)), codes: new Set([c]) }; this._paintHover(); });
      k.addEventListener('mouseleave', () => { this.hover = null; this._paintHover(); });
    });
  }

  _paintHover() {
    const h = this.hover, P = this.panel;
    P.classList.toggle('hovering', !!h);
    P.querySelectorAll('.ctl-row').forEach(r => r.classList.toggle('hot', !!h && h.actions.has(r.dataset.row)));
    P.querySelectorAll('[data-code]').forEach(k => k.classList.toggle('hot', !!h && h.codes.has(k.dataset.code)));
  }

  _listen(id, slot) {
    this.listening = { id, slot };
    this.render();
    // attach on the next tick so the click that opened the capture isn't captured as Mouse0
    setTimeout(() => {
      if (!this.listening) return;
      window.addEventListener('keydown', this._onKey, true);
      window.addEventListener('mousedown', this._onDown, true);
    }, 0);
  }
  cancelListening() { if (this._stopListening()) this.render(); }
  _stopListening() {
    window.removeEventListener('keydown', this._onKey, true);
    window.removeEventListener('mousedown', this._onDown, true);
    if (this.listening) { this.listening = null; return true; }
    return false;
  }

  _key(e) {
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.repeat) return;
    if (e.code === 'Escape') { this._stopListening(); this.render(); return; }
    if (!e.code || e.code === 'Unidentified') return;
    this._commit(e.code);
  }
  _mouse(e) {
    e.preventDefault(); e.stopImmediatePropagation();
    // clicking a key on the map binds that key (handy for keys the OS swallows)
    const k = e.target.closest?.('.kb [data-code]');
    if (k && e.button === 0) return this._commit(k.dataset.code);
    // swallow the click that follows so it doesn't land on whatever is under the cursor
    window.addEventListener('click', ev => { ev.stopImmediatePropagation(); ev.preventDefault(); }, { capture: true, once: true });
    this._commit('Mouse' + e.button);
  }

  _commit(code) {
    const { id, slot } = this.listening;
    this._stopListening();
    if (RESERVED.has(code)) { this._say('Esc is reserved for the pause menu.', null, true); this.render(); return; }
    const snap = this.B.snapshot();
    const r = this.B.assign(id, slot, code);
    this.audio?.play('magIn', { bus: 'ui', volume: 0.35 });
    if (!r.changes.length) { this.render(); return; }
    this._explain(id, r.changes, snap);
  }

  // Say what changed in plain words, with undo when another action was affected.
  _explain(id, changes, snap, verb) {
    const B = this.B, L = c => `<kbd>${esc(B.label(c))}</kbd>`;
    const others = changes.filter(c => c.id !== id && !sharesKey(c.id, id));
    const mine = changes.find(c => c.id === id && c.to);
    let html = mine ? `${L(mine.to)} → <b>${esc(ACTION[id].label)}</b>${verb ? ` ${verb}` : ''}.` : `<b>${esc(ACTION[id].label)}</b> ${verb || 'updated'}.`;
    for (const c of others) html += c.to ? ` <b>${esc(ACTION[c.id].label)}</b> moved to ${L(c.to)}.` : ` <b>${esc(ACTION[c.id].label)}</b> lost ${L(c.from)}${B.bound(c.id) ? '' : ' and is now unbound'}.`;
    const warn = others.some(c => !c.to && !B.bound(c.id));
    this._say(html, others.length || verb ? snap : null, warn);
  }

  _say(html, snap, warn = false) {
    this.notice = { html, snap, warn };
    clearTimeout(this._nt);
    this._nt = setTimeout(() => { this.notice = null; if (this.isOpen && !this.listening) this.render(); }, 9000);
    this.render();
  }
}
