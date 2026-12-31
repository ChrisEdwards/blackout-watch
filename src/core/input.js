// Keyboard / mouse input with pointer lock, edge detection and wheel accumulation, plus a controller (gamepad.js).
// Gameplay reads actions (act / actHit / actUp) resolved through the player's Bindings.
import { Gamepad, PAD_MODES } from './gamepad.js';

export class Input {
  constructor(canvas, bindings = null) {
    this.canvas = canvas;
    this.bindings = bindings;
    this.keys = new Set();
    this.pressed = new Set();
    this.released = new Set();
    this.mouse = { dx: 0, dy: 0, buttons: 0, wheel: 0 };
    this.mousePressed = new Set();
    this.mouseReleased = new Set();
    this.locked = false;
    this.enabled = true;
    this.pad = new Gamepad();
    this.device = 'kbm'; // 'kbm' | 'pad': whichever was touched last; prompts and menus follow it
    if (bindings) bindings.deviceLabel = id => (this.device === 'pad' ? this.pad.labelFor(id) : null);
    this.raw = false; // true = bypass macOS pointer speed/acceleration (unadjustedMovement)
    window.addEventListener('keydown', e => {
      if (e.repeat) return;
      this.setDevice('kbm');
      // in play, any key the player has bound must not also scroll, focus, or open browser find
      if (this.locked && (this.bindings?.isBound(e.code) || ['Tab', 'Space', 'AltLeft', 'ControlLeft', 'Quote', 'Slash'].includes(e.code))) e.preventDefault();
      this.keys.add(e.code); this.pressed.add(e.code);
    });
    window.addEventListener('keyup', e => { this.keys.delete(e.code); this.released.add(e.code); });
    window.addEventListener('blur', () => { this.keys.clear(); this.mouse.buttons = 0; });
    document.addEventListener('mousemove', e => {
      if (Math.abs(e.movementX) + Math.abs(e.movementY) > 4) this.setDevice('kbm'); // not a nudged desk
      if (!this.locked) return;
      // Chromium on macOS occasionally reports absurd deltas under pointer lock; drop only those
      if (Math.abs(e.movementX) > 2000 || Math.abs(e.movementY) > 2000) return;
      this.mouse.dx += e.movementX; this.mouse.dy += e.movementY;
    });
    // side buttons (Mouse 4 / 5) are bindable: stop them from navigating the page back / forward
    const side = e => { if (e.button > 2) e.preventDefault(); };
    document.addEventListener('mousedown', e => {
      side(e); this.setDevice('kbm');
      if (!this.locked) return;
      this.mouse.buttons |= (1 << e.button); this.mousePressed.add(e.button);
    });
    document.addEventListener('auxclick', side);
    document.addEventListener('mouseup', e => { side(e); this.mouse.buttons &= ~(1 << e.button); this.mouseReleased.add(e.button); });
    document.addEventListener('wheel', e => { if (this.locked) this.mouse.wheel += Math.sign(e.deltaY); }, { passive: true });
    document.addEventListener('contextmenu', e => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) { this.keys.clear(); this.mouse.buttons = 0; }
      this.onLockChange?.(this.locked);
    });
  }
  lock() {
    const c = this.canvas, plain = () => { try { c.requestPointerLock()?.catch?.(() => {}); } catch (e) { /* needs a user gesture */ } };
    if (!this.raw) return plain();
    try { c.requestPointerLock({ unadjustedMovement: true })?.catch?.(plain); } catch (e) { plain(); }
  }
  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }
  setDevice(d) {
    if (d === this.device) return;
    this.device = d;
    document.documentElement.classList.toggle('pad', d === 'pad');
    this.onDevice?.(d);
  }
  /** read the controller; once a frame, before anything asks for an action */
  poll(dt, where) {
    this.pad.poll(dt, where);
    if (this.pad.active) this.setDevice('pad');
    else if (this.pad.lost) this.setDevice('kbm');
  }
  /** controller vibration: heavy motor, light motor (0..1), milliseconds */
  rumble(strong, weak, ms) { if (this.device === 'pad' && this.vibration !== false) this.pad.rumble(strong, weak, ms); }
  /** hold or toggle, for the actions that offer it */
  mode(id) { return this.device === 'pad' ? PAD_MODES[id] : this.bindings?.mode(id) ?? 'hold'; }
  down(code) { return this.enabled && this.keys.has(code); }
  hit(code) { return this.enabled && this.pressed.has(code); }
  up(code) { return this.released.has(code); }
  mouseDown(b) { return this.enabled && (this.mouse.buttons & (1 << b)) !== 0; }
  mouseHit(b) { return this.enabled && this.mousePressed.has(b); }
  // ---- actions: any of the action's bound keys / mouse buttons ----
  _codes(id) { return this.bindings ? this.bindings.codes(id) : []; }
  _down(c) { return c.startsWith('Mouse') ? (this.mouse.buttons & (1 << +c.slice(5))) !== 0 : this.keys.has(c); }
  _hit(c) { return c.startsWith('Mouse') ? this.mousePressed.has(+c.slice(5)) : this.pressed.has(c); }
  _up(c) { return c.startsWith('Mouse') ? this.mouseReleased.has(+c.slice(5)) : this.released.has(c); }
  act(id) { return this.enabled && (this.pad.acts.has(id) || this._codes(id).some(c => c && this._down(c))); }
  actHit(id) { return this.enabled && (this.pad.actHits.has(id) || this._codes(id).some(c => c && this._hit(c))); }
  /** released this frame, and no other binding of the action is still held */
  actUp(id) { const cs = this._codes(id); return cs.some(c => c && this._up(c)) && !cs.some(c => c && this._down(c)); }
  consumeMouse() { const d = { dx: this.mouse.dx, dy: this.mouse.dy, wheel: this.mouse.wheel }; this.mouse.dx = this.mouse.dy = 0; this.mouse.wheel = 0; return d; }
  endFrame() { this.pressed.clear(); this.released.clear(); this.mousePressed.clear(); this.mouseReleased.clear(); }
}

const DEFAULTS = {
  fov: 85, sensitivity: 1.0, rawInput: false, aimAssist: 0.5, difficulty: 'normal', fireMarkers: true, adsSensitivity: 0.85, invertY: false, headBob: 1.0, shake: 1.0,
  quality: 'high', volume: 0.8, audioOutput: 'headphones', showFps: false,
  padSensitivity: 1.0, padAdsSensitivity: 1.0, padDeadzone: 0.12, padInvertY: false, vibration: true,
};

export class Settings {
  constructor() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem('blackoutwatch.settings') || '{}'); } catch (e) { saved = {}; }
    Object.assign(this, DEFAULTS, saved);
  }
  save() {
    const o = {};
    for (const k of Object.keys(DEFAULTS)) o[k] = this[k];
    localStorage.setItem('blackoutwatch.settings', JSON.stringify(o));
  }
}

export const QUALITY = {
  low: { pixelRatio: 0.75, msaa: false, shadow: 1024, treeSpacing: 8.2, ferns: 2200, grass: 30000, farTrees: 2500, twigs: 700, boulders: 90, logs: 40, stumps: 50, rain: 5000, bloom: true, godrays: false, spotShadow: false, shadowRange: 60 },
  medium: { pixelRatio: 1.0, msaa: true, shadow: 2048, treeSpacing: 7.2, ferns: 3600, grass: 55000, farTrees: 4500, twigs: 1200, boulders: 130, logs: 60, stumps: 80, rain: 9000, bloom: true, godrays: true, spotShadow: false, shadowRange: 75 },
  high: { pixelRatio: 1.25, msaa: true, shadow: 4096, treeSpacing: 6.6, ferns: 5200, grass: 80000, farTrees: 6500, twigs: 1800, boulders: 160, logs: 75, stumps: 100, rain: 13000, bloom: true, godrays: true, spotShadow: true, shadowRange: 85 },
  ultra: { pixelRatio: 1.75, msaa: true, shadow: 4096, treeSpacing: 6.0, ferns: 7000, grass: 110000, farTrees: 8000, twigs: 2400, boulders: 190, logs: 90, stumps: 120, rain: 16000, bloom: true, godrays: true, spotShadow: true, shadowRange: 95 },
};
