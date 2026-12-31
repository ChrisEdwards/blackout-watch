// Game controller, read through the Gamepad API's "standard" mapping (https://www.w3.org/TR/gamepad/#remapping).
// It produces the same action ids as the keyboard, so gameplay code never asks which device is in use.
// The layout is Call of Duty's default for PlayStation: L2 aim, R2 fire, L3 sprint / steady aim, square use + reload,
// circle crouch (held: prone), L1 tactical, R1 lethal, D-pad left fire mode (or optic zoom while aiming), touchpad map.
// https://blog.activision.com/call-of-duty/2019-10/Getting-Started-in-Modern-Warfare-Controls-and-Settings

export const PAD = {
  cross: 0, circle: 1, square: 2, triangle: 3, l1: 4, r1: 5, l2: 6, r2: 7, share: 8, options: 9, l3: 10, r3: 11,
  up: 12, down: 13, left: 14, right: 15, home: 16, touch: 17,
};
const NAMES = Object.keys(PAD);

// action -> buttons, the first one is what prompts show. (Not every browser reports the touchpad, so Share opens the map too.)
// Prone, lean and hold breath share a button with something else, so _actions works them out: they are listed for their prompts.
export const PAD_BINDS = {
  sprint: ['l3'], holdBreath: ['l3'], crouch: ['circle'], prone: ['circle'], leanLeft: ['l3'], leanRight: ['r3'], jump: ['cross'],
  fire: ['r2'], aim: ['l2'], reload: ['square'], interact: ['square'], swapWeapon: ['triangle'],
  grenade: ['r1'], gadget: ['l1'], ammoCrate: ['right'], heal: ['up'], fireMode: ['left'], zoom: ['left'], map: ['touch', 'share'],
};
// how a thumb expects these to behave, whatever the player chose for their keyboard
export const PAD_MODES = { aim: 'hold', crouch: 'toggle', sprint: 'toggle', prone: 'toggle', lean: 'toggle' };

const GLYPHS = {
  ps: { cross: '✕', circle: '○', square: '□', triangle: '△', l1: 'L1', r1: 'R1', l2: 'L2', r2: 'R2', share: 'SHARE', options: 'OPTIONS', l3: 'L3', r3: 'R3', touch: 'TOUCHPAD' },
  xbox: { cross: 'A', circle: 'B', square: 'X', triangle: 'Y', l1: 'LB', r1: 'RB', l2: 'LT', r2: 'RT', share: 'VIEW', options: 'MENU', l3: 'LS', r3: 'RS', touch: 'VIEW' },
};
const DPAD = { up: 'D-PAD ↑', down: 'D-PAD ↓', left: 'D-PAD ←', right: 'D-PAD →' };

const TAP = 0.22;                        // s: a square press this short beside something usable is a reload, longer uses it
const LIE = 0.3;                         // s: circle held this long goes on down to prone
const TRIGGER_ON = 0.3, TRIGGER_OFF = 0.15; // hysteresis, so a finger resting on a trigger can't stutter
const OUTER = 0.95;                      // worn sticks never quite reach 1

// radial dead zone, rescaled so movement starts from zero at its edge (a per-axis one would snap to the cardinals)
function stick(out, x, y, inner) {
  const m = Math.hypot(x, y), k = Math.min(1, Math.max(0, (m - inner) / (OUTER - inner)));
  out.x = k ? x / m * k : 0; out.y = k ? y / m * k : 0; out.m = k;
}

export class Gamepad {
  constructor() {
    this.pad = null;             // the live Gamepad snapshot
    this.kind = 'ps';
    this.deadzone = 0.12;
    this.left = { x: 0, y: 0, m: 0 }; this.right = { x: 0, y: 0, m: 0 };
    this.raw = new Set(); this.muted = new Set(); // names physically down; names ignored until let go
    this.downs = new Set(); this.hits = new Set(); this.ups = new Set();
    this.acts = new Set(); this.actHits = new Set();
    this.heldFor = 0; this.useArmed = false;      // the square button's tap / hold
    this.circleFor = 0; this.circleArmed = null;  // the circle button's: 'down' (crouched on the press) or 'wait' (a tap stands up)
    this.l3For = 0;
    this.active = false;         // something was touched this frame
    this.lost = false;           // the pad in use went away this frame
  }

  /** where: { canInteract, zoomable, stance, aiming, steady } decides what the contextual buttons mean right now */
  poll(dt, where = {}) {
    const had = !!this.pad, before = new Set(this.downs);
    this.pad = this._pick();
    this.lost = had && !this.pad;
    const p = this.pad;
    const raw = new Set();
    if (p) {
      this.kind = /xbox|xinput|045e|microsoft/i.test(p.id) ? 'xbox' : 'ps';
      for (const n of NAMES) {
        const b = p.buttons[PAD[n]]; if (!b) continue;
        const analog = n === 'l2' || n === 'r2';
        if (analog && b.value > 0 && b.value < 1 ? b.value > (this.raw.has(n) ? TRIGGER_OFF : TRIGGER_ON) : b.pressed) raw.add(n);
      }
      stick(this.left, p.axes[0] || 0, p.axes[1] || 0, this.deadzone);
      stick(this.right, p.axes[2] || 0, p.axes[3] || 0, this.deadzone);
    } else { stick(this.left, 0, 0, 1e-3); stick(this.right, 0, 0, 1e-3); }
    this.raw = raw;
    for (const n of this.muted) if (!raw.has(n)) this.muted.delete(n);
    this.downs = new Set([...raw].filter(n => !this.muted.has(n)));
    this.hits = new Set([...this.downs].filter(n => !before.has(n)));
    this.ups = new Set([...before].filter(n => !raw.has(n)));
    this.active = this.hits.size > 0 || this.left.m > 0.25 || this.right.m > 0.25;
    this._actions(dt, where);
  }

  // one standard-mapped pad: stay with the current one unless another has a button down
  _pick() {
    let all = [];
    try { all = [...(navigator.getGamepads?.() ?? [])].filter(g => g && g.connected && g.mapping === 'standard'); } catch (e) { /* blocked by permissions policy */ }
    const cur = all.find(g => g.index === this.pad?.index);
    if (cur && this.raw.size) return cur;
    return all.find(g => g !== cur && g.buttons.some(b => b.pressed)) || cur || all[0] || null;
  }

  _actions(dt, { canInteract = false, zoomable = false, stance = 'stand', aiming = false, steady = false }) {
    this.acts.clear(); this.actHits.clear();
    for (const [id, names] of Object.entries(PAD_BINDS)) {
      if (names.some(n => this.downs.has(n))) this.acts.add(id);
      if (names.some(n => this.hits.has(n))) this.actHits.add(id);
    }
    const off = zoomable ? 'fireMode' : 'zoom';
    this.acts.delete(off); this.actHits.delete(off);
    // square reloads at once in the open; beside something usable it starts using it, and only a quick tap reloads
    this.acts.delete('reload');
    if (this.hits.has('square')) { this.useArmed = canInteract; this.heldFor = 0; if (canInteract) this.actHits.delete('reload'); }
    else if (this.downs.has('square')) this.heldFor += dt;
    if (this.ups.has('square') && this.useArmed) { this.useArmed = false; if (this.heldFor < TAP) this.actHits.add('reload'); }
    // circle: a tap crouches at once, and holding it carries on down to prone. Already crouched, the two part ways, so the
    // tap (stand up) waits for the thumb to lift. From prone a press is a crouch.
    this.acts.delete('prone'); this.actHits.delete('prone');
    if (this.hits.has('circle')) {
      this.circleFor = 0; this.circleArmed = stance === 'prone' ? null : stance === 'crouch' ? 'wait' : 'down';
      if (this.circleArmed === 'wait') this.actHits.delete('crouch');
    } else if (this.circleArmed && this.downs.has('circle') && (this.circleFor += dt) >= LIE) { this.circleArmed = null; this.actHits.add('prone'); }
    if (this.ups.has('circle')) { if (this.circleArmed === 'wait') this.actHits.add('crouch'); this.circleArmed = null; }
    // stick clicks lean while aiming (Rainbow Six Siege). With a scope L3 also holds your breath: a tap leans, a hold steadies
    for (const id of ['leanLeft', 'leanRight']) this.acts.delete(id);
    if (!aiming) { this.actHits.delete('leanLeft'); this.actHits.delete('leanRight'); this.l3For = TAP; }
    else {
      this.actHits.delete('sprint');
      if (steady) {
        this.actHits.delete('leanLeft');
        if (this.hits.has('l3')) this.l3For = 0; else if (this.downs.has('l3')) this.l3For += dt;
        if (this.ups.has('l3') && this.l3For < TAP) { this.l3For = TAP; this.actHits.add('leanLeft'); }
      }
    }
  }

  /** ignore everything held now until it is let go, so the press that closes a menu isn't also a jump */
  swallow() {
    for (const n of this.raw) this.muted.add(n);
    this.downs.clear(); this.useArmed = false; this.circleArmed = null;
    this.mute();
  }
  /** no gameplay actions this frame (a menu is reading the pad) */
  mute() { this.acts.clear(); this.actHits.clear(); }

  glyph(name) { return DPAD[name] || GLYPHS[this.kind][name] || name.toUpperCase(); }
  labelFor(id) { const b = PAD_BINDS[id]; return b ? this.glyph(b[0]) : '—'; }

  rumble(strong, weak, ms) {
    const a = this.pad?.vibrationActuator;
    try { a?.playEffect?.('dual-rumble', { startDelay: 0, duration: ms, strongMagnitude: Math.min(1, strong), weakMagnitude: Math.min(1, weak) })?.catch?.(() => {}); } catch (e) { /* no motors */ }
  }
}
