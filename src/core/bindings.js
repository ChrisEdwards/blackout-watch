// Rebindable controls. Gameplay code asks for an action ("reload"), never a physical key.
// A binding token is a KeyboardEvent.code ("KeyW", "ShiftLeft") or a mouse button ("Mouse0".."Mouse4").
// Codes are physical positions, so a binding survives layout changes; labels follow the player's
// actual layout (AZERTY shows Z where QWERTY shows W) via navigator.keyboard.getLayoutMap().

const STORE = 'blackoutwatch.controls';
const VERSION = 3; // 2: Interact moved from F to E. 3: Q and E lean, so Interact is F again and the gadget is T

// id, short tag (keyboard map), label, category, default [primary, alternate], optional hint
export const ACTIONS = [
  { id: 'moveForward', short: 'FWD', label: 'Move forward', cat: 'movement', def: ['KeyW', 'ArrowUp'] },
  { id: 'moveBack', short: 'BACK', label: 'Move back', cat: 'movement', def: ['KeyS', 'ArrowDown'] },
  { id: 'moveLeft', short: 'LEFT', label: 'Strafe left', cat: 'movement', def: ['KeyA', 'ArrowLeft'] },
  { id: 'moveRight', short: 'RIGHT', label: 'Strafe right', cat: 'movement', def: ['KeyD', 'ArrowRight'] },
  { id: 'sprint', short: 'SPRINT', label: 'Tactical sprint', cat: 'movement', def: ['ShiftLeft', null] },
  { id: 'crouch', short: 'CROUCH', label: 'Crouch / slide', cat: 'movement', def: ['KeyC', 'ControlLeft'], hint: 'Press while sprinting to slide' },
  { id: 'prone', short: 'PRONE', label: 'Go prone / dive', cat: 'movement', def: ['KeyZ', null], hint: 'Press while sprinting to dive. Crouch rises to a crouch' },
  { id: 'leanLeft', short: 'LEAN L', label: 'Lean left', cat: 'movement', def: ['KeyQ', null] },
  { id: 'leanRight', short: 'LEAN R', label: 'Lean right', cat: 'movement', def: ['KeyE', null] },
  { id: 'jump', short: 'JUMP', label: 'Jump', cat: 'movement', def: ['Space', null] },
  { id: 'fire', short: 'FIRE', label: 'Fire', cat: 'combat', def: ['Mouse0', null] },
  { id: 'aim', short: 'ADS', label: 'Aim down sights', cat: 'combat', def: ['Mouse2', null] },
  { id: 'holdBreath', short: 'BREATH', label: 'Hold breath', cat: 'combat', def: ['ShiftLeft', null], hint: 'Steadies scoped rifles while aiming' },
  { id: 'reload', short: 'RELOAD', label: 'Reload', cat: 'combat', def: ['KeyR', null] },
  { id: 'fireMode', short: 'MODE', label: 'Fire mode', cat: 'combat', def: ['KeyB', null] },
  { id: 'primary', short: 'PRIM', label: 'Primary weapon', cat: 'combat', def: ['Digit1', null] },
  { id: 'sidearm', short: 'SIDE', label: 'Sidearm', cat: 'combat', def: ['Digit2', null] },
  { id: 'swapWeapon', short: 'SWAP', label: 'Swap weapon', cat: 'combat', def: [null, null], hint: 'Toggles primary / sidearm (mouse wheel also swaps)' },
  { id: 'grenade', short: 'NADE', label: 'Throw grenade', cat: 'gear', def: ['KeyG', null] },
  { id: 'gadget', short: 'GADGET', label: 'Class gadget', cat: 'gear', def: ['KeyT', null], hint: 'Pulse dart (Recon) · claymore (Support)' },
  { id: 'ammoCrate', short: 'CRATE', label: 'Deploy ammo crate', cat: 'gear', def: ['KeyX', null] },
  { id: 'heal', short: 'MED', label: 'Apply med-pouch', cat: 'gear', def: ['KeyH', null] },
  { id: 'interact', short: 'USE', label: 'Interact (hold)', cat: 'gear', def: ['KeyF', null], hint: 'Plant, loot crates, board' },
  { id: 'map', short: 'MAP', label: 'Tactical map', cat: 'interface', def: ['KeyM', 'Tab'] },
];
export const ACTION = Object.fromEntries(ACTIONS.map(a => [a.id, a]));
export const CATEGORIES = [['movement', 'Movement'], ['combat', 'Combat'], ['gear', 'Equipment'], ['interface', 'Interface']];

// Actions that may share a key because they can never fight over it
// (you cannot sprint while aiming, and hold breath only works while aiming).
const SHARED = [['sprint', 'holdBreath']];
export const sharesKey = (a, b) => SHARED.some(g => g.includes(a) && g.includes(b));

// Keys the player can never take: Escape releases the pointer lock in every browser.
export const RESERVED = new Set(['Escape']);

// Hold vs toggle for the actions where modern shooters offer the choice.
export const MODE_ACTIONS = [
  { id: 'aim', label: 'Aim down sights', def: 'hold' },
  { id: 'crouch', label: 'Crouch', def: 'toggle' },
  { id: 'prone', label: 'Prone', def: 'toggle' },
  { id: 'lean', label: 'Lean', def: 'hold' },
  { id: 'sprint', label: 'Sprint', def: 'hold' },
];

const P = (o) => Object.fromEntries(ACTIONS.map(a => [a.id, o[a.id] ?? [null, null]]));
const DEFAULT_BINDS = Object.fromEntries(ACTIONS.map(a => [a.id, [...a.def]]));
export const PRESETS = {
  default: { name: 'Default · WASD', binds: DEFAULT_BINDS },
  esdf: {
    name: 'ESDF · more keys under the fingers',
    binds: P({
      moveForward: ['KeyE', 'ArrowUp'], moveBack: ['KeyD', 'ArrowDown'], moveLeft: ['KeyS', 'ArrowLeft'], moveRight: ['KeyF', 'ArrowRight'],
      sprint: ['ShiftLeft', null], crouch: ['KeyA', 'KeyV'], prone: ['KeyX', null], leanLeft: ['KeyW', null], leanRight: ['KeyR', null], jump: ['Space', null],
      fire: ['Mouse0', null], aim: ['Mouse2', null], holdBreath: ['ShiftLeft', null],
      reload: ['KeyT', null], fireMode: ['KeyB', null], primary: ['Digit2', null], sidearm: ['Digit3', null], swapWeapon: ['Digit1', null],
      grenade: ['KeyH', null], gadget: ['KeyY', null], ammoCrate: ['KeyC', null], heal: ['KeyJ', null], interact: ['KeyG', null], map: ['KeyM', 'Tab'],
    }),
  },
  southpaw: {
    name: 'Left-handed · IJKL, mouse on the left',
    binds: P({
      moveForward: ['KeyI', 'ArrowUp'], moveBack: ['KeyK', 'ArrowDown'], moveLeft: ['KeyJ', 'ArrowLeft'], moveRight: ['KeyL', 'ArrowRight'],
      sprint: ['ShiftRight', null], crouch: ['KeyN', 'ControlRight'], prone: ['Slash', null], leanLeft: ['KeyU', null], leanRight: ['KeyO', null], jump: ['Space', null],
      fire: ['Mouse0', null], aim: ['Mouse2', null], holdBreath: ['ShiftRight', null],
      reload: ['KeyY', null], fireMode: ['KeyB', null], primary: ['Digit7', null], sidearm: ['Digit8', null], swapWeapon: [null, null],
      grenade: ['KeyG', null], gadget: ['KeyT', null], ammoCrate: ['Period', null], heal: ['KeyP', null], interact: ['KeyH', null], map: ['KeyM', 'Backslash'],
    }),
  },
};

/** Bring controls saved by an older version up to date: whoever kept a default moves with it, and nobody's own choice is overruled. */
function migrate(B, v) {
  const at = (id, code) => B[id][0] === code && !B[id][1], used = code => Object.values(B).some(p => p.includes(code));
  // a whole preset, as it was, becomes that preset as it is now (told apart by the keys that had to move)
  if (B.moveForward[0] === 'KeyE' && B.moveBack[0] === 'KeyD') {
    if (B.gadget[0] === 'KeyW' && B.reload[0] === 'KeyR' && B.grenade[0] === 'KeyT') { Object.assign(B, structuredClone(PRESETS.esdf.binds)); return; }
  } else if (B.moveForward[0] === 'KeyI' && B.moveBack[0] === 'KeyK') {
    if (B.gadget[0] === 'KeyO' && B.reload[0] === 'KeyU' && B.grenade[0] === 'KeyY') { Object.assign(B, structuredClone(PRESETS.southpaw.binds)); return; }
  }
  // the lean keys push out only the two actions that sat on Q and E by default
  for (const id of ['prone', 'leanLeft', 'leanRight']) B[id] = [null, null];
  if (at('interact', v === 1 ? 'KeyF' : 'KeyE') && (v === 1 || !used('KeyF'))) B.interact[0] = 'KeyF';
  if (at('gadget', 'KeyQ') && !used('KeyT')) B.gadget[0] = 'KeyT';
  // a new action takes its default key only if that is free; otherwise the menu flags it as unbound
  for (const [id, code] of [['leanLeft', 'KeyQ'], ['leanRight', 'KeyE'], ['prone', 'KeyZ']]) if (!used(code)) B[id][0] = code;
}

const MOUSE_LABEL = ['LMB', 'MMB', 'RMB', 'MOUSE 4', 'MOUSE 5'];
const NAMED = {
  Space: 'SPACE', ShiftLeft: 'L-SHIFT', ShiftRight: 'R-SHIFT', ControlLeft: 'L-CTRL', ControlRight: 'R-CTRL', AltLeft: 'L-ALT', AltRight: 'R-ALT',
  MetaLeft: 'L-CMD', MetaRight: 'R-CMD', Tab: 'TAB', CapsLock: 'CAPS', Enter: 'ENTER', Backspace: 'BKSP', Escape: 'ESC',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
  Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Insert: 'INS', Delete: 'DEL', Home: 'HOME', End: 'END',
  PageUp: 'PGUP', PageDown: 'PGDN', ContextMenu: 'MENU', NumpadEnter: 'NUM ENT', NumpadAdd: 'NUM +', NumpadSubtract: 'NUM -',
  NumpadMultiply: 'NUM *', NumpadDivide: 'NUM /', NumpadDecimal: 'NUM .',
};
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
if (!isMac) { NAMED.MetaLeft = 'L-WIN'; NAMED.MetaRight = 'R-WIN'; }

export class Bindings {
  constructor() {
    this.listeners = new Set();
    this.layout = null; // Map<code, character> from the browser's keyboard layout, when available
    this.load();
    this._readLayout();
  }

  // ---------- persistence ----------
  load() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { saved = null; }
    this.binds = structuredClone(DEFAULT_BINDS);
    this.modes = Object.fromEntries(MODE_ACTIONS.map(m => [m.id, m.def]));
    if (saved && saved.v >= 1 && saved.v <= VERSION) {
      // only accept actions that still exist; new actions keep their defaults
      for (const [id, pair] of Object.entries(saved.binds || {})) if (ACTION[id] && Array.isArray(pair)) this.binds[id] = [pair[0] ?? null, pair[1] ?? null];
      for (const m of MODE_ACTIONS) if (saved.modes?.[m.id] === 'hold' || saved.modes?.[m.id] === 'toggle') this.modes[m.id] = saved.modes[m.id];
      if (saved.v < VERSION) migrate(this.binds, saved.v);
    }
    this._index();
  }
  save() {
    try { localStorage.setItem(STORE, JSON.stringify({ v: VERSION, binds: this.binds, modes: this.modes })); } catch (e) { /* private mode */ }
    this._index();
    for (const fn of this.listeners) fn();
  }
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _index() {
    // code -> [action ids], used for fast lookups and the keyboard map
    this.byCode = new Map();
    for (const [id, pair] of Object.entries(this.binds)) for (const c of pair) if (c) { if (!this.byCode.has(c)) this.byCode.set(c, []); this.byCode.get(c).push(id); }
  }

  // ---------- queries ----------
  codes(id) { return this.binds[id] || [null, null]; }
  isBound(code) { return this.byCode.has(code); }
  actionsFor(code) { return this.byCode.get(code) || []; }
  mode(id) { return this.modes[id] || MODE_ACTIONS.find(m => m.id === id)?.def || 'hold'; }
  isDefault() { return JSON.stringify(this.binds) === JSON.stringify(DEFAULT_BINDS) && MODE_ACTIONS.every(m => this.modes[m.id] === m.def); }
  presetId() { return Object.keys(PRESETS).find(k => JSON.stringify(PRESETS[k].binds) === JSON.stringify(this.binds)) || null; }

  // Human label for one token: "LMB", "L-SHIFT", or the character the player's layout prints on that key.
  label(code) {
    if (!code) return '—';
    if (code.startsWith('Mouse')) return MOUSE_LABEL[+code.slice(5)] || `MOUSE ${+code.slice(5) + 1}`;
    if (NAMED[code]) return NAMED[code];
    const ch = this.layout?.get(code);
    if (ch && ch.trim()) return ch.toUpperCase();
    if (code.startsWith('Key')) return code.slice(3);
    if (code.startsWith('Digit')) return code.slice(5);
    if (code.startsWith('Numpad')) return 'NUM ' + code.slice(6);
    return code.toUpperCase();
  }
  // Label for an action's first bound key (what HUD prompts show), or "—" if unbound.
  // On a controller, that is the controller's button (Input sets deviceLabel).
  labelFor(id) { const onPad = this.deviceLabel?.(id); if (onPad) return onPad; const [a, b] = this.codes(id); return this.label(a || b); }
  bound(id) { const [a, b] = this.codes(id); return !!(a || b); }

  // ---------- edits ----------
  /**
   * Bind `code` to slot `slot` (0 primary, 1 alternate) of action `id`. A key can only drive one action
   * (except shared pairs such as sprint / hold breath), so whichever action held it gets this slot's
   * previous key in exchange — a swap, the way modern shooters do it — and loses nothing if possible.
   * Returns { changes: [{ id, slot, from, to }] } so the menu can explain it and undo it.
   */
  assign(id, slot, code) {
    if (RESERVED.has(code)) return { changes: [], refused: true };
    const prev = this.binds[id][slot];
    if (prev === code) return { changes: [] };
    const changes = [];
    const set = (aid, s, to) => { const from = this.binds[aid][s]; if (from === to) return; this.binds[aid][s] = to; changes.push({ id: aid, slot: s, from, to }); };
    // the same key in this action's other slot just moves
    const other = 1 - slot;
    if (this.binds[id][other] === code) set(id, other, prev);
    // other actions holding this key get our old key (unless they share it legitimately)
    for (const a of ACTIONS) {
      if (a.id === id || sharesKey(a.id, id)) continue;
      for (let s = 0; s < 2; s++) if (this.binds[a.id][s] === code) {
        // never hand a key to an action that already owns it in the other slot
        const give = prev && this.binds[a.id][1 - s] !== prev && !this._takenElsewhere(prev, a.id, id) ? prev : null;
        set(a.id, s, give);
      }
    }
    set(id, slot, code);
    this.save();
    return { changes };
  }
  _takenElsewhere(code, a, b) { return ACTIONS.some(x => x.id !== a && x.id !== b && !sharesKey(x.id, a) && this.binds[x.id].includes(code)); }

  clear(id, slot) { const from = this.binds[id][slot]; if (!from) return { changes: [] }; this.binds[id][slot] = null; this.save(); return { changes: [{ id, slot, from, to: null }] }; }
  undo(changes) { for (const c of [...changes].reverse()) this.binds[c.id][c.slot] = c.from; this.save(); }
  resetAction(id) {
    const changes = [];
    ACTION[id].def.forEach((code, slot) => { if (this.binds[id][slot] !== code) { const r = code ? this.assign(id, slot, code) : this.clear(id, slot); changes.push(...r.changes); } });
    return { changes };
  }
  applyPreset(key) {
    const before = structuredClone(this.binds);
    this.binds = structuredClone(PRESETS[key].binds);
    this.save();
    return { changes: ACTIONS.flatMap(a => [0, 1].filter(s => before[a.id][s] !== this.binds[a.id][s]).map(s => ({ id: a.id, slot: s, from: before[a.id][s], to: this.binds[a.id][s] }))) };
  }
  snapshot() { return structuredClone({ binds: this.binds, modes: this.modes }); }
  restore(snap) { this.binds = structuredClone(snap.binds); this.modes = structuredClone(snap.modes); this.save(); }
  setMode(id, m) { this.modes[id] = m; this.save(); }
  resetAll() { this.binds = structuredClone(DEFAULT_BINDS); this.modes = Object.fromEntries(MODE_ACTIONS.map(m => [m.id, m.def])); this.save(); }

  /** Actions with no key at all, which the menu flags. */
  unbound() { return ACTIONS.filter(a => !this.bound(a.id) && a.def.some(Boolean)); }

  async _readLayout() {
    try {
      if (!navigator.keyboard?.getLayoutMap) return;
      this.layout = await navigator.keyboard.getLayoutMap();
      for (const fn of this.listeners) fn();
    } catch (e) { /* not available (Firefox, Safari, insecure context) */ }
  }
}

/** Replace {action} placeholders in a string with the player's current key labels. */
export function withKeys(bindings, text) { return text.replace(/\{(\w+)\}/g, (m, id) => ACTION[id] ? bindings.labelFor(id) : m); }
