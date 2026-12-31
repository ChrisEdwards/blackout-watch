// Minimal-clutter tactical HUD: compass strip (objectives + tower beacon), vitals, ammo/gadgets,
// world markers, hit/kill markers, damage + detection indicators, radio subtitles, scope, prompts, map.
import * as THREE from 'three';
import { LEVELS } from '../levels/index.js';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const h = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

export class HUD {
  constructor(ctx) {
    this.ctx = ctx;
    const root = this.root = $('#hud');
    root.innerHTML = `
      <canvas id="compass" width="1120" height="88"></canvas>
      <div id="objectives"><div id="phaseTitle"></div><div id="objList"></div></div>
      <div id="weatherBox"><div class="wname"></div><div class="wvis"></div><div class="wwind"><svg id="windArrow" viewBox="0 0 16 16"><path d="M8 1 L13 13 L8 10 L3 13 Z" fill="#8fe3ff"/></svg><span></span></div></div>
      <div id="progress" class="hidden"><div class="lbl"></div><div class="bar"><i></i></div></div>
      <div id="crosshair"><i class="dot"></i><i class="l"></i><i class="r"></i><i class="t"></i><i class="b"></i></div>
      <div id="hitmarker"><i style="transform:rotate(45deg) translateY(-9px)"></i><i style="transform:rotate(135deg) translateY(-9px)"></i><i style="transform:rotate(225deg) translateY(-9px)"></i><i style="transform:rotate(315deg) translateY(-9px)"></i></div>
      <div id="markers"></div>
      <div id="dmgs"></div>
      <div id="detects"></div>
      <div id="prompt" class="hidden"><span class="key">F</span><span class="txt"></span><div class="ring"><i></i></div></div>
      <div id="healBar" class="hidden">APPLYING TOURNIQUET<div class="bar"><i></i></div></div>
      <div id="radio" style="opacity:0"><span class="who"></span><span class="txt"></span></div>
      <div id="toasts"></div>
      <div id="oob" class="hidden">RETURN TO THE MISSION AREA</div>
      <div id="vitals"><svg id="stance" viewBox="0 0 48 48" aria-hidden="true"><g class="lean">
        <g class="stand"><circle cx="24" cy="7" r="4"/><path d="M24 12 V28 M24 28 L19 44 M24 28 L29 44 M24 16 L33 21 M24 16 L18 25"/></g>
        <g class="crouch"><circle cx="25" cy="17" r="4"/><path d="M24 22 L20 34 M20 34 L31 33 L29 44 M20 34 L14 44 M24 25 L34 28"/></g>
        <g class="prone"><circle cx="37" cy="31" r="4"/><path d="M32 35 L18 39 L4 42 M31 36 L36 43 L43 41"/></g></g></svg><div id="classTag"></div><div id="hpRow"><div id="hpNum">100</div><div id="hpBar"></div></div><div id="stam"><i></i></div><div id="meds"></div></div>
      <div id="weapon"><div id="wMode"></div><div id="wName"></div><div id="wCal"></div><div id="ammo"></div><div id="gadgets"></div></div>
      <div id="fps" class="hidden"></div>
    `;
    this.scopeEl = h('div', 'hidden'); this.scopeEl.id = 'scope';
    this.scopeEl.innerHTML = `<div class="glint"></div><div class="h"></div><div class="v"></div><div class="dot"></div><div class="zoom"></div>`;
    root.prepend(this.scopeEl);
    const bar = $('#hpBar');
    for (let i = 0; i < 20; i++) bar.appendChild(h('i'));
    this.hpSegs = [...bar.children];
    this.compass = $('#compass').getContext('2d');
    this.markersEl = $('#markers');
    this.markerPool = [];
    this.dmgList = [];
    this.detectPool = [];
    this.toastEl = $('#toasts');
    this.hit = { t: 0, kill: false };
    this.radioT = 0; this.radioQueue = [];
    this.objectives = [];
    this.progress = null;
    this.grenades = [];
    this.pulses = [];
    this.fpsAcc = 0; this.fpsN = 0;
    this._v = new THREE.Vector3();
    ctx.events.on('playerHitEnemy', ({ kill, zone }) => {
      this.hit = { t: kill ? 0.45 : 0.2, kill };
      ctx.audio.play(kill ? 'kill' : zone === 'head' ? 'headshot' : 'hit', { bus: 'ui', volume: kill ? 0.55 : zone === 'head' ? 0.5 : 0.45, vary: 0.02 });
      if (kill && zone === 'head') this.toast('HEADSHOT', 1.2);
    });
  }

  show(v) { this.root.classList.toggle('hidden', !v); }

  /** letterboxed ride-out: everything but the radio subtitles steps aside */
  cinematic(on, caption = '') {
    let lb = document.getElementById('letterbox');
    if (!lb) { lb = h('div'); lb.id = 'letterbox'; lb.innerHTML = '<i class="top"></i><i class="bot"></i><div class="cap"></div><div class="skip"></div>'; document.body.appendChild(lb); }
    lb.classList.toggle('on', on);
    this.root.classList.toggle('ride', on);
    lb.querySelector('.cap').textContent = caption;
    lb.querySelector('.skip').textContent = ''; this._skip = null;
  }
  /** text: a function, so the prompt can be reworded when the player changes between keyboard and controller */
  cinematicSkip(text) { this._skip = text; this.refreshSkip(); }
  refreshSkip() { const e = document.querySelector('#letterbox .skip'); if (e?.closest('.on') && this._skip) e.textContent = this._skip(); }

  toast(text, dur = 2.2) {
    const e = h('div', 'toast', text);
    this.toastEl.appendChild(e);
    setTimeout(() => { e.style.opacity = 0; }, dur * 1000);
    setTimeout(() => e.remove(), dur * 1000 + 600);
    while (this.toastEl.children.length > 4) this.toastEl.firstChild.remove();
  }

  // priority: drop anything queued/showing so this message appears immediately
  // channel: radio (earpiece), net (background chatter, dimmer), self (Wraith's own voice)
  radio(who, text, dur = 5, priority = false, channel = 'radio') {
    if (priority) { this.radioQueue.length = 0; this.radioT = 0; }
    this.radioQueue.push({ who, text, dur, channel });
  }

  setObjectives(list) {
    this.objectives = list;
    const el = $('#objList');
    el.innerHTML = '';
    for (const o of list) {
      const d = h('div', 'obj ' + (o.state === 'done' ? 'done' : o.state === 'optional' ? 'optional' : ''));
      d.innerHTML = `<div class="tick"></div><div>${o.text}<span class="dist"></span></div>`;
      o._el = d.querySelector('.dist');
      el.appendChild(d);
    }
    const m = this.ctx.mission;
    const L = this.ctx.level;
    $('#phaseTitle').textContent = m ? `MISSION ${LEVELS[L.id].num} · ${L.phases[m.phase] || ''}` : '';
  }

  setProgress(k, label, blocked) {
    const el = $('#progress');
    if (k == null) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    el.classList.toggle('blocked', !!blocked);
    el.querySelector('.lbl').textContent = label;
    el.querySelector('i').style.width = (k * 100).toFixed(1) + '%';
  }

  damageIndicator(from) { this.dmgList.push({ pos: from.clone(), t: 1.6 }); }
  grenadeWarning(pos) { this.grenades.push({ pos: pos.clone(), t: 3.6 }); }
  pulse(pos) { this.pulses.push({ t: 0.6 }); }
  // the counter that just went up flashes in the pickup's colour
  pickupFlash(kind) {
    const el = document.getElementById(kind === 'med' ? 'meds' : 'ammo'), c = kind === 'med' ? '#5dff95' : '#ffc040';
    el?.animate?.([{ color: c, textShadow: `0 0 14px ${c}`, transform: 'scale(1.15)' }, { transform: 'scale(1)' }], { duration: 600, easing: 'ease-out' });
  }

  _project(p, cam, w, hgt) {
    const v = this._v.copy(p).project(cam);
    const behind = v.z > 1 || cam.getWorldDirection(new THREE.Vector3()).dot(new THREE.Vector3().subVectors(p, cam.position)) < 0;
    return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * hgt, behind };
  }

  _marker(i) {
    let m = this.markerPool[i];
    if (!m) { m = h('div', 'marker'); m.innerHTML = '<div class="dia"></div><div class="sil"></div><div class="g"></div><div class="lbl"></div>'; this.markersEl.appendChild(m); this.markerPool[i] = m; }
    m.style.display = '';
    return m;
  }

  update(dt) {
    const ctx = this.ctx, P = ctx.player, W = ctx.weapons, cam = P.camera;
    const w = innerWidth, hh = innerHeight;
    // vitals
    const hp = Math.ceil(P.hp);
    $('#hpNum').textContent = hp;
    const on = Math.ceil(P.hp / 5);
    this.hpSegs.forEach((s, i) => s.classList.toggle('off', i >= on));
    $('#hpBar').classList.toggle('low', P.hp < 35);
    $('#stam i').style.width = (P.stamina / P.staminaMax * 100) + '%';
    $('#stam').classList.toggle('winded', !!P.winded);
    const st = this._stanceEl ??= $('#stance'), pose = P.stance === 'slide' ? 'crouch' : P.stance;
    if (st.dataset.pose !== pose) st.dataset.pose = pose;
    st.firstElementChild.style.transform = `rotate(${(P.lean * (pose === 'prone' ? 9 : 20)).toFixed(1)}deg)`;
    $('#classTag').textContent = `${P.cls.name} · ${P.cls.tier}`;
    // weapon
    const wp = W.w, def = wp.def;
    $('#wName').textContent = def.name.toUpperCase();
    $('#wCal').textContent = def.cal || '';
    const ammo = $('#ammo');
    ammo.innerHTML = `${wp.mag}<small> / ${wp.reserve}</small>`;
    ammo.classList.toggle('low', wp.mag <= Math.ceil(def.mag * 0.2));
    const mode = def.modes[wp.mode];
    const zoom = def.zoom.length > 1 ? ` · ${W.adsZoom.toFixed(W.adsZoom % 1 ? 1 : 0)}X` : '';
    $('#wMode').textContent = (W.state === 'reload' ? 'RELOADING' : mode.toUpperCase()) + zoom;
    const g = W.gadgets, B = ctx.bindings;
    const k = id => `<span class="k">${esc(B ? B.labelFor(id) : '?')}</span>`;
    const parts = [];
    if (g.frag !== undefined) parts.push(`<span>${k('grenade')}FRAG <b>${g.frag}</b></span>`);
    if (g.smoke !== undefined) parts.push(`<span>${k('grenade')}SMOKE <b>${g.smoke}</b></span>`);
    if (g.pulse !== undefined) parts.push(`<span>${k('gadget')}PULSE <b>${g.pulse}</b></span>`);
    if (g.claymore !== undefined) parts.push(`<span>${k('gadget')}CLAYMORE <b>${g.claymore}</b></span>`);
    if (g.ammoCrate !== undefined) parts.push(`<span>${k('ammoCrate')}AMMO CRATE <b>${g.ammoCrate}</b></span>`);
    const gh = parts.join('');
    if (gh !== this._gh) { this._gh = gh; $('#gadgets').innerHTML = gh; }
    $('#meds').innerHTML = `MED-POUCH <b>${P.meds}</b><span class="k">${esc(B ? B.labelFor('heal') : 'H')}</span>`;
    // crosshair: dynamic gap, hidden in ADS / sprint
    const ch = $('#crosshair');
    const gap = (P.stance === 'prone' ? 4 : 6) + P.speed * 1.4 + W.spreadBloom * 4 + (P.onGround ? 0 : 10);
    ch.style.opacity = W.ads > 0.4 || P.sprinting || W.scoped || P.shifting ? 0 : 0.85;
    const [, l, r, t, b] = ch.children;
    l.style.cssText = `width:7px;height:2px;left:${-gap - 7}px;top:-1px`; r.style.cssText = `width:7px;height:2px;left:${gap}px;top:-1px`;
    t.style.cssText = `width:2px;height:7px;left:-1px;top:${-gap - 7}px`; b.style.cssText = `width:2px;height:7px;left:-1px;top:${gap}px`;
    // hitmarker
    this.hit.t -= dt;
    const hm = $('#hitmarker');
    hm.style.opacity = Math.max(0, this.hit.t * 5);
    hm.classList.toggle('kill', this.hit.kill);
    hm.style.transform = `scale(${1 + Math.max(0, this.hit.t) * 1.2})`;
    // scope
    this.scopeEl.classList.toggle('hidden', !W.scoped);
    if (W.scoped) this.scopeEl.querySelector('.zoom').textContent = `${W.adsZoom}X  ·  WIND ${ctx.weather.windSpeed().toFixed(0)} M/S`;
    // weather
    const wb = $('#weatherBox');
    wb.querySelector('.wname').textContent = ctx.weather.name.toUpperCase();
    wb.querySelector('.wvis').textContent = `VISIBILITY ${Math.round(ctx.weather.visibility)}M`;
    const wd = ctx.weather.windDir;
    const rel = Math.atan2(wd.x, -wd.y) + P.yaw; // screen-relative arrow
    $("#windArrow").style.transform = `rotate(${rel}rad)`;
    wb.querySelector('.wwind span').textContent = `WIND ${ctx.weather.windSpeed().toFixed(0)} M/S`;
    // radio
    this.radioT -= dt;
    const re = $('#radio');
    if (this.radioT <= 0 && this.radioQueue.length) {
      const r0 = this.radioQueue.shift();
      re.querySelector('.who').textContent = r0.who; re.querySelector('.txt').textContent = r0.text;
      re.dataset.channel = r0.channel || 'radio';
      this.radioT = r0.dur;
    }
    re.style.opacity = this.radioT > 0 ? 1 : 0;
    // objectives distances + markers
    let mi = 0;
    for (const o of this.objectives) {
      if (!o.pos || o.state === 'done') continue;
      const d = o.pos.distanceTo(P.pos);
      if (o._el) o._el.textContent = ` ${Math.round(d)}m`;
      const pr = this._project(o.pos.clone().add(new THREE.Vector3(0, 1.2, 0)), cam, w, hh);
      if (pr.behind || d < 4) continue;
      const m = this._marker(mi++);
      m.className = 'marker' + (o.state === 'optional' ? ' opt' : '');
      m.style.left = Math.max(30, Math.min(w - 30, pr.x)) + 'px'; m.style.top = Math.max(30, Math.min(hh - 30, pr.y)) + 'px';
      m.querySelector('.lbl').textContent = `${Math.round(d)}m`;
      m.style.opacity = W.ads > 0.5 ? 0.35 : 0.9;
    }
    // pickups: a colour-coded icon over each in line of sight, fading in from 30 m
    const picks = this._picks || (this._picks = []); picks.length = 0;
    for (const l of ctx.ai.loot) if (!l.pull) picks.push(l.kind, l.pos, 0.4);
    for (const it of ctx.interactables) if (it.pickup && it.uses > 0) picks.push(it.pickup, it.pos, 0.55);
    for (let k = 0; k < picks.length; k += 3) {
      const kind = picks[k], pos = picks[k + 1], d = pos.distanceTo(cam.position);
      if (d > 30) continue;
      const at = (this._pp || (this._pp = new THREE.Vector3())).copy(pos); at.y += picks[k + 2];
      if (d > 2.5 && ctx.physics.segmentBlocked(cam.position, at)) continue;
      const pr = this._project(at, cam, w, hh);
      if (pr.behind) continue;
      const m = this._marker(mi++);
      m.className = 'marker pick ' + kind;
      m.style.left = pr.x + 'px'; m.style.top = pr.y + 'px';
      m.querySelector('.lbl').textContent = d > 3.5 ? `${Math.round(d)}m` : '';
      m.style.opacity = (1 - THREE.MathUtils.smoothstep(d, 22, 30)) * (W.ads > 0.5 ? 0.25 : 0.95);
    }
    // revealed enemies (pulse sensor)
    const fireMarkers = ctx.settings.fireMarkers;
    for (const e of ctx.ai.alive) {
      const fireT = fireMarkers ? (e.markT || 0) : 0;
      if (e.revealed <= 0 && fireT <= 0) continue;
      if (e.revealed <= 0) {
        // small chevron just above the head of an enemy that is shooting (never over the body)
        const pf = this._project(e.pos.clone().add(new THREE.Vector3(0, (e.crouch > 0.5 ? 1.5 : 2.0) + 0.3, 0)), cam, w, hh);
        if (pf.behind) continue;
        const mf = this._marker(mi++);
        mf.className = 'marker fire';
        mf.style.left = pf.x + 'px'; mf.style.top = pf.y + 'px';
        mf.querySelector('.lbl').textContent = '';
        mf.style.opacity = Math.min(1, fireT * 1.5) * (W.ads > 0.5 ? 0.35 : 1);
        continue;
      }
      const pr = this._project(e.pos.clone().add(new THREE.Vector3(0, 2.1, 0)), cam, w, hh);
      if (pr.behind) continue;
      const m = this._marker(mi++);
      m.className = 'marker enemy';
      m.style.left = pr.x + 'px'; m.style.top = pr.y + 'px';
      m.querySelector('.lbl').textContent = '';
      m.style.opacity = Math.min(1, e.revealed * 2);
    }
    // grenade warnings
    for (let i = 0; i < this.grenades.length; i++) {
      const gr = this.grenades[i]; gr.t -= dt;
      if (gr.t <= 0) { this.grenades.splice(i--, 1); continue; }
      const live = ctx.throwables.items.find(it => it.kind === 'frag' && it.owner !== 'player' && it.pos.distanceTo(gr.pos) < 12);
      if (!live || live.pos.distanceTo(P.pos) > 14) continue;
      const pr = this._project(live.pos, cam, w, hh);
      if (pr.behind) continue;
      const m = this._marker(mi++);
      m.className = 'marker grenade';
      m.style.left = pr.x + 'px'; m.style.top = pr.y + 'px';
      m.querySelector('.lbl').textContent = `${live.pos.distanceTo(P.pos).toFixed(0)}m`;
      m.style.opacity = 1;
    }
    for (let i = mi; i < this.markerPool.length; i++) this.markerPool[i].style.display = 'none';
    // damage direction
    const dmgs = $('#dmgs');
    while (dmgs.children.length < this.dmgList.length) dmgs.appendChild(h('div', 'dmg'));
    [...dmgs.children].forEach((el, i) => {
      const d = this.dmgList[i];
      if (!d) { el.remove(); return; }
      d.t -= dt;
      const a = Math.atan2(d.pos.x - P.pos.x, d.pos.z - P.pos.z);
      const rel2 = -(a - (P.yaw + Math.PI));
      el.style.transform = `rotate(${rel2}rad)`;
      el.style.opacity = Math.max(0, d.t / 1.6);
    });
    this.dmgList = this.dmgList.filter(d => d.t > 0);
    // detection indicators
    const det = $('#detects');
    let di = 0;
    for (const e of ctx.ai.alive) {
      const show = (fireMarkers && e.markT > 0) || (e.state !== 'combat' && e.alert > 0.15) || (e.state === 'combat' && e.know.visible && e.pos.distanceTo(P.pos) < ctx.weather.visibility);
      if (!show) continue;
      let el = this.detectPool[di];
      if (!el) { el = h('div', 'detect', '<i><b></b></i>'); det.appendChild(el); this.detectPool[di] = el; }
      el.style.display = '';
      const a = Math.atan2(e.pos.x - P.pos.x, e.pos.z - P.pos.z);
      el.style.transform = `rotate(${-(a - (P.yaw + Math.PI))}rad)`;
      el.classList.toggle('combat', e.state === 'combat');
      el.querySelector('b').style.transform = `scaleY(${e.state === 'combat' ? 1 : Math.min(1, e.alert)})`;
      di++;
      if (di > 8) break;
    }
    for (let i = di; i < this.detectPool.length; i++) this.detectPool[i].style.display = 'none';
    // interaction prompt
    const it = ctx.interaction;
    const pe = $('#prompt');
    if (it && it.target) {
      pe.classList.remove('hidden');
      pe.querySelector('.txt').textContent = (it.note ?? it.target.prompt).toUpperCase();
      pe.querySelector('.key').classList.toggle('hidden', !!it.note); pe.querySelector('.ring').classList.toggle('hidden', !!it.note);
      pe.querySelector('.key').textContent = ctx.bindings ? ctx.bindings.labelFor('interact') : 'F';
      pe.querySelector('.ring i').style.width = (it.progress * 100) + '%';
    } else pe.classList.add('hidden');
    // healing
    const hb = $('#healBar');
    hb.classList.toggle('hidden', P.healing <= 0);
    if (P.healing > 0) hb.querySelector('i').style.width = (P.healing / 3 * 100) + '%';
    // out of bounds
    $('#oob').classList.toggle('hidden', !(Math.abs(P.pos.x) > 196 || Math.abs(P.pos.z) > 196));
    this._drawCompass();
    // fps
    if (ctx.settings.showFps) {
      this.fpsAcc += dt; this.fpsN++;
      if (this.fpsAcc > 0.5) { $('#fps').textContent = `${Math.round(this.fpsN / this.fpsAcc)} FPS`; this.fpsAcc = 0; this.fpsN = 0; }
    }
    $('#fps').classList.toggle('hidden', !ctx.settings.showFps);
  }

  _drawCompass() {
    const c = this.compass, W = 1120, H = 88, P = this.ctx.player;
    c.clearRect(0, 0, W, H);
    const heading = ((-P.yaw * 180 / Math.PI) % 360 + 360) % 360; // 0 = north (-z)
    const span = 150;
    const px = d => W / 2 + (d / span) * W;
    const grad = c.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, 'rgba(255,255,255,0)'); grad.addColorStop(0.2, 'rgba(255,255,255,1)'); grad.addColorStop(0.8, 'rgba(255,255,255,1)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
    c.save();
    c.font = '600 26px Rajdhani, sans-serif'; c.textAlign = 'center';
    for (let a = Math.floor((heading - span / 2) / 5) * 5; a <= heading + span / 2; a += 5) {
      let d = a - heading;
      const x = px(d);
      const norm = ((a % 360) + 360) % 360;
      const alpha = 1 - Math.abs(d) / (span / 2);
      c.globalAlpha = Math.max(0, alpha) * 0.9;
      c.fillStyle = '#e9eef2';
      if (norm % 45 === 0) {
        const lbl = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][norm / 45];
        c.fillStyle = lbl === 'N' ? '#ffb347' : '#e9eef2';
        c.fillText(lbl, x, 30);
        c.fillRect(x - 1, 38, 2, 14);
      } else if (norm % 15 === 0) { c.font = '500 18px "JetBrains Mono", monospace'; c.fillStyle = 'rgba(233,238,242,0.6)'; c.fillText(norm, x, 28); c.font = '600 26px Rajdhani, sans-serif'; c.fillRect(x - 1, 40, 2, 10); }
      else c.fillRect(x - 1, 44, 2, 6);
    }
    // markers: objectives + tower beacon
    const mark = (pos, color, shape, fade = 1) => {
      const bearing = (Math.atan2(pos.x - P.pos.x, -(pos.z - P.pos.z)) * 180 / Math.PI + 360) % 360;
      let d = bearing - heading; while (d > 180) d -= 360; while (d < -180) d += 360;
      if (Math.abs(d) > span / 2) return;
      const x = px(d);
      c.globalAlpha = (1 - Math.abs(d) / (span / 2) * 0.6) * fade;
      c.fillStyle = color;
      if (shape === 'tick') { c.beginPath(); c.moveTo(x - 8, 58); c.lineTo(x + 8, 58); c.lineTo(x, 74); c.closePath(); c.fill(); }
      else if (shape === 'dot') { c.beginPath(); c.arc(x, 70, 6, 0, Math.PI * 2); c.fill(); }
      else { c.save(); c.translate(x, 70); c.rotate(Math.PI / 4); c.fillRect(-7, -7, 14, 14); c.restore(); }
    };
    mark(this.ctx.level.landmark, '#ff3a2a', 'dot');
    if (this.ctx.settings.fireMarkers) for (const e of this.ctx.ai.alive) if (e.markT > 0) mark(e.pos, '#ff5a2a', 'tick', Math.min(1, e.markT * 1.5));
    for (const o of this.objectives) if (o.pos && o.state !== 'done') mark(o.pos, o.state === 'optional' ? '#8fe3ff' : '#ffb347', 'dia');
    c.restore();
    c.fillStyle = '#ffb347'; c.beginPath(); c.moveTo(W / 2 - 8, 0); c.lineTo(W / 2 + 8, 0); c.lineTo(W / 2, 10); c.fill();
  }
}

// Tactical map (M): shaded relief + contours + lanes + objectives.
/** def: the level's { lines: [points, colour, width, dash], sites: [site, label, colour], ground(shade, x, z) } */
export function buildMapCanvas(terrain, def) {
  const S = 640, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const c = cv.getContext('2d');
  const img = c.createImageData(S, S);
  const half = 210;
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const x = -half + (i / S) * half * 2, z = -half + (j / S) * half * 2;
    const hgt = terrain.heightAt(x, z);
    const hx = terrain.heightAt(x + 1, z) - hgt, hz = terrain.heightAt(x, z + 1) - hgt;
    const shade = Math.max(0, Math.min(1, 0.6 - hx * 0.5 - hz * 0.35));
    const canopy = terrain.canopyAt(x, z);
    let [r, g, b] = def.ground ? def.ground(shade, x, z) : [22 + shade * 40, 30 + shade * 50 + (1 - canopy) * 10, 26 + shade * 30];
    const contour = Math.abs((hgt % 5 + 5) % 5) < 0.35 ? 1 : 0;
    if (contour) { r += 22; g += 22; b += 22; }
    if (terrain.waterLevelAt(x, z) > hgt) { r = 40; g = 80; b = 110; }
    const o = (j * S + i) * 4;
    img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  const tp = (x, z) => [((x + half) / (half * 2)) * S, ((z + half) / (half * 2)) * S];
  const line = (pts, col, w, dash) => { c.strokeStyle = col; c.lineWidth = w; c.setLineDash(dash || []); c.beginPath(); pts.forEach(([x, z], i) => { const [a, b] = tp(x, z); i ? c.lineTo(a, b) : c.moveTo(a, b); }); c.stroke(); c.setLineDash([]); };
  for (const l of def.lines) line(...l);
  c.font = '600 13px Rajdhani, sans-serif'; c.textAlign = 'center';
  const site = (s, label, col) => { const [a, b] = tp(s.x, s.z); c.fillStyle = col; c.beginPath(); c.arc(a, b, 5, 0, Math.PI * 2); c.fill(); c.fillStyle = '#e9eef2'; c.fillText(label, a, b - 10); };
  for (const a of def.sites) site(...a);
  c.strokeStyle = 'rgba(255,75,58,0.5)'; c.lineWidth = 2; c.strokeRect(tp(-200, -200)[0], tp(-200, -200)[1], tp(200, 200)[0] - tp(-200, -200)[0], tp(200, 200)[1] - tp(-200, -200)[1]);
  return { canvas: cv, tp, base: c.getImageData(0, 0, S, S) };
}
