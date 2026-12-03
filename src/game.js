// Orchestrates world construction, the title cinematic, deployment, the frame loop and menus.
import * as THREE from 'three';
import { updatePickupHighlight, Beacon } from './world/pickups.js';
import { Events } from './core/events.js';
import { Input, Settings, QUALITY } from './core/input.js';
import { Bindings } from './core/bindings.js';
import { ControlsMenu } from './ui/controlsMenu.js';
import { U } from './render/shared.js';
import { TexGen } from './render/texgen.js';
import { Sky, SKY_U } from './render/sky.js';
import { Post } from './render/post.js';
import { Terrain } from './world/terrain.js';
import { createTerrainMesh, makeDataTextures, TERRAIN_LAYERS } from './world/terrainMesh.js';
import { PhysicsWorld } from './world/physics.js';
import { Forest, createGrass } from './world/vegetation.js';
import { Props } from './world/props.js';
import { Structures } from './world/structures.js';
import { createCreek } from './world/water.js';
import { Weather, createRain } from './world/weather.js';
import { SITES } from './world/layout.js';
import { FX } from './fx/fx.js';
import { audio } from './audio/audio.js';
import { Radio } from './audio/radio.js';
import { Player } from './player/player.js';
import { WeaponSystem, Throwables } from './weapons/weapons.js';
import { Ballistics } from './weapons/ballistics.js';
import { AIManager } from './ai/ai.js';
import { prewarmSoldiers } from './ai/soldier.js';
import { loadLocomotion } from './ai/locomotion.js';
import { Mission01 } from './mission/mission01.js';
import { Briefing } from './mission/briefing.js';
import { HUD, buildMapCanvas } from './ui/hud.js';
import { Armory } from './ui/armory.js';
import { CLASSES, WEAPONS, DIFFICULTY } from './rules/rules.js';

const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
const $ = s => document.querySelector(s);

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.settings = new Settings();
    this.quality = QUALITY[this.settings.quality] || QUALITY.high;
    this.events = new Events();
    this.bindings = new Bindings();
    this.input = new Input(canvas, this.bindings); this.input.raw = this.settings.rawInput;
    this.mode = 'loading';
    this.time = 0;
    this.ctx = {
      settings: this.settings, bindings: this.bindings, quality: this.quality, events: this.events, cover: [], interactables: [], uniforms: U, audio,
      time: 0, hearingLoss: 0,
      noGrass: [], // [cx, cz, hx, hz] footprints (slabs, floors) the grass field must stay out of
    };
    this.ctx.sitesExclusion = (x, z, m = 0) => {
      const S = SITES;
      const near = (s, r) => (x - s.x) ** 2 + (z - s.z) ** 2 < (r + m) ** 2;
      return near(S.outpost, 40) || near(S.mill, 34) || near(S.helipad, 23) || near(S.tower, 12) || near(S.insertion, 10);
    };
  }

  async load(progress) {
    const ctx = this.ctx, q = this.quality;
    const step = async (k, label) => { progress(k, label); await nextFrame(); };
    await step(0.02, 'Initializing renderer');
    const r = this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    r.setPixelRatio(Math.min(devicePixelRatio, q.pixelRatio));
    r.setSize(innerWidth, innerHeight);
    r.toneMapping = THREE.NoToneMapping;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    ctx.renderer = r;
    const scene = this.scene = ctx.scene = new THREE.Scene();
    this.fxScene = new THREE.Scene();

    await step(0.06, 'Synthesizing PBR materials');
    const tex = ctx.tex = new TexGen(r);
    for (const n of ['bark', 'firBranch', 'fernFrond', 'granite', 'moss', 'concrete', 'paintedMetal', 'rustSteel', 'container', 'hesco', 'sandbag', 'planks', 'grating', 'camo', 'polymer', 'gunmetal', 'fde']) tex.get(n, n === 'granite' ? 1024 : n === 'fernFrond' ? 256 : 512);
    await step(0.16, 'Sculpting Timberline valley');
    const terrain = ctx.terrain = new Terrain();
    terrain.build();
    const physics = ctx.physics = new PhysicsWorld(terrain);
    await step(0.3, 'Growing Douglas firs and western red cedars');
    const forest = this.forest = new Forest(ctx);
    scene.add(forest.build());
    await step(0.42, 'Placing granite boulders and deadfall');
    const props = new Props(ctx);
    scene.add(props.build());
    await step(0.5, 'Raising the forward outpost and comms tower');
    const st = this.structures = ctx.structures = new Structures(ctx);
    scene.add(st.build());
    ctx.interactables.push(...st.interactables); // the outpost's supply crates (they were built but never registered)
    await step(0.58, 'Blending terrain layers');
    const dt = makeDataTextures(terrain);
    U.uHeightTex.value = dt.height; U.uMaskTex.value = dt.mask; U.uMask2Tex.value = dt.mask2;
    const arrays = tex.getArray(TERRAIN_LAYERS, 1024);
    scene.add(createTerrainMesh(terrain, arrays));
    scene.add(createCreek(terrain));
    await step(0.66, 'Seeding grass and ground mist');
    this.grass = createGrass(ctx);
    scene.add(this.grass);
    {
      const M = SITES.mill, T = SITES.tower;
      ctx.noGrass.push([M.x - 12, M.z - 2, 10.2, 6.2], [M.x + 12, M.z + 10, 3.1, 2.6], [T.x + 4.5, T.z + 3, 2.3, 2.1]);
      ctx.noGrass.slice(0, U.uNoGrass.value.length).forEach((r, i) => U.uNoGrass.value[i].set(...r));
    }
    await step(0.72, 'Painting the dusk sky');
    this.sky = new Sky(r, scene);
    this.weather = ctx.weather = new Weather(ctx);
    const rain = createRain(q.rain);
    this.rain = rain;
    this.fxScene.add(rain.mesh, rain.splash);
    const roofs = rain.mesh.userData.roofs;
    const O = SITES.outpost, M = SITES.mill;
    this.roofs = [[O.x - 3, O.z - 6, 5.3, 3.8], [M.x - 12, M.z - 2, 11, 7], [M.x + 12, M.z + 10, 3.4, 2.9]];
    this.roofs.forEach((rf, i) => roofs[i].set(...rf));
    await step(0.78, 'Lighting');
    this._setupLights();
    await step(0.84, 'Building effects');
    this.fx = ctx.fx = new FX(ctx, scene, this.fxScene);
    this.post = new Post(r, { msaa: q.msaa, bloom: q.bloom, godrays: q.godrays });
    this.post.setSize(innerWidth, innerHeight);
    this.fx.setDepth(this.post.depthTexture, this.post.samples > 0, 0.08, 4500);
    await step(0.88, 'Loading field recordings and radio traffic');
    await audio.init({ onProgress: (k) => progress(0.88 + k * 0.06, `Loading field recordings and radio traffic  ${Math.round(k * 100)}%`) });
    audio.setVolume(this.settings.volume);
    audio.attachCreek(terrain.creekPts);
    this.ballistics = ctx.ballistics = new Ballistics(ctx);
    this.throwables = ctx.throwables = new Throwables(ctx);
    this.ai = ctx.ai = new AIManager(ctx);
    this.hud = ctx.hud = new HUD(ctx);
    this.radio = ctx.radio = new Radio(ctx);
    this.map = buildMapCanvas(terrain);
    // cinematic camera for the title screen
    this.cineCam = ctx.camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 4500);
    await step(0.95, 'Compiling shaders');
    this.weather.update(0.016, 0);
    this._applyLighting();
    this.sky.updateEnvironment(scene, true, 0);
    this.cineCam.position.set(0, 30, 120); this.cineCam.lookAt(0, 10, 0);
    // soldiers: build the kit pool + texture array now and compile their shader with everything else
    await loadLocomotion();
    const warm = prewarmSoldiers(tex);
    warm.root.position.set(this.cineCam.position.x, this.cineCam.position.y - 1, this.cineCam.position.z - 5);
    scene.add(warm.root);
    // compile in parallel (KHR_parallel_shader_compile) so the page stays live and the bar keeps moving: it eases
    // toward 99 % while the driver works, and only "Ready" ever shows 100 %
    {
      let k = 0.95, live = true;
      const tick = () => { if (!live) return; k += (0.99 - k) * 0.08; progress(k, 'Compiling shaders'); setTimeout(tick, 120); };
      tick();
      try { if (r.compileAsync) await r.compileAsync(scene, this.cineCam); else r.compile(scene, this.cineCam); } finally { live = false; }
    }
    this.armory = new Armory(r, tex);
    this.armory.prewarm();
    scene.remove(warm.root);
    this._bindUI();
    addEventListener('resize', () => this._resize());
    this.input.onLockChange = locked => this._onLock(locked);
    document.addEventListener('wheel', e => { if (this.mode === 'play' && this.input.locked && this.weapons) this.weapons.onWheel(Math.sign(e.deltaY)); }, { passive: true });
    progress(1, 'Ready');
    await new Promise((res) => setTimeout(res, 350)); // let the full bar and "Ready" be seen before the title
    this.clock = new THREE.Clock();
    r.setAnimationLoop(() => this._frame());
  }

  _setupLights() {
    const scene = this.scene, q = this.quality;
    const sun = this.sun = new THREE.DirectionalLight(0xffa860, 3);
    sun.castShadow = true;
    sun.shadow.mapSize.set(q.shadow, q.shadow);
    const R = q.shadowRange;
    Object.assign(sun.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: 1, far: 900 });
    sun.shadow.bias = -0.00025;
    sun.shadow.normalBias = 0.05;
    sun.shadow.radius = 2;
    scene.add(sun, sun.target);
    this.hemi = new THREE.HemisphereLight(0x5a6c90, 0x1c1812, 0.5);
    scene.add(this.hemi);
    this._lightQ = new THREE.Quaternion();
  }

  _applyLighting() {
    const w = this.weather.cur, sd = U.uSunDir.value;
    const flash = this.weather.flash;
    this.sun.color.copy(w.sunColor);
    this.sun.intensity = w.sun;
    this.hemi.color.setRGB(0.42, 0.52, 0.74).lerp(new THREE.Color(0.25, 0.27, 0.3), w.cloud * 0.5).multiplyScalar(1 + flash * 6);
    this.hemi.groundColor.setRGB(0.1, 0.085, 0.065);
    this.hemi.intensity = w.hemi * (1 + flash * 3);
    this.scene.environmentIntensity = w.env * (1 + flash * 2);
    this.post.finalU.uExposure.value = w.exposure;
    this.post.rayStrength = w.rays;
    this.fx.setLighting(new THREE.Color().copy(this.hemi.color).multiplyScalar(this.hemi.intensity * 0.35), new THREE.Color().copy(this.sun.color).multiplyScalar(this.sun.intensity * 0.12));
    void sd;
  }

  _updateShadowCam(focus) {
    const sun = this.sun, sd = U.uSunDir.value, R = this.quality.shadowRange;
    // stable texel snapping in light space
    const m = new THREE.Matrix4().lookAt(sd, new THREE.Vector3(), new THREE.Vector3(0, 1, 0));
    const inv = m.clone().invert();
    const p = focus.clone().applyMatrix4(inv);
    const texel = (2 * R) / this.quality.shadow;
    p.x = Math.round(p.x / texel) * texel; p.y = Math.round(p.y / texel) * texel;
    const f = p.applyMatrix4(m);
    sun.target.position.copy(f);
    sun.position.copy(f).addScaledVector(sd, 420);
    sun.target.updateMatrixWorld();
  }

  // ---------------- UI ----------------
  _bindUI() {
    const show = (id, v) => $(id).classList.toggle('hidden', !v);
    $('#title').addEventListener('click', e => {
      const a = e.target.dataset.act; if (!a) return;
      audio.resume(); audio.play('uiClick', { bus: 'ui' });
      if (a === 'deploy') this.showClassSelect();
      if (a === 'settings') this._openSettings();
      if (a === 'controls') this.controlsMenu.open();
    });
    this.controlsMenu = new ControlsMenu({
      root: $('#controls'), bindings: this.bindings, settings: this.settings, audio,
      onMouseSetting: k => { if (k === 'rawInput') this.input.raw = this.settings.rawInput; },
    });
    $('#settings').addEventListener('click', e => { if (e.target.dataset.act === 'close') { show('#settings', false); this.settings.save(); } });
    $('#classSelect').addEventListener('click', e => {
      const a = e.target.dataset.act;
      if (a === 'back') { show('#classSelect', false); show('#title', true); }
      if (a === 'go') { audio.play('objective', { bus: 'ui' }); this.deploy(this.sel.cls, this.sel.primary); }
    });
    $('#pause').addEventListener('click', e => {
      const a = e.target.dataset.act; if (!a) return;
      audio.play('uiClick', { bus: 'ui' });
      if (a === 'resume') this.input.lock();
      if (a === 'settings') this._openSettings();
      if (a === 'controls') this.controlsMenu.open();
      if (a === 'checkpoint') this._retry(true);
      if (a === 'restart') this._retry(false);
      if (a === 'quit') location.reload();
    });
    for (const id of ['#death', '#debrief']) $(id).addEventListener('click', e => {
      const a = e.target.dataset.act; if (!a) return;
      if (a === 'checkpoint') this._retry(true);
      if (a === 'restart') this._retry(false);
      if (a === 'quit') location.reload();
    });
    $('#clickToPlay').addEventListener('click', () => this.input.lock());
    this.canvas.addEventListener('click', () => { if (this.mode === 'play' && !this.input.locked && !this.paused) this.input.lock(); });
    this.events.on('playerDied', () => this._onDeath());
    this.events.on('missionComplete', s => this._onComplete(s));
    this.events.on('heliBoarded', () => this._onLiftoff());
    this.events.on('extractionDone', () => this._onExtracted());
  }

  showTitle() {
    this.mode = 'title';
    audio.playMusic('title', { fade: 4, loop: true });
    $('#loading').classList.add('hidden');
    $('#title').classList.remove('hidden');
  }

  showClassSelect() {
    $('#title').classList.add('hidden');
    const el = $('#cards');
    el.innerHTML = '';
    this.sel = this.sel || { cls: 'assault', primary: 'M4A1' };
    const gearText = c => {
      const g = c.gadgets, out = [];
      if (g.smoke) out.push(`${g.smoke}× Smoke Grenades`); if (g.pulse) out.push(`${g.pulse}× Pulse Sensor Darts`);
      if (g.frag) out.push(`${g.frag}× Frag Grenades`); if (g.claymore) out.push('Claymore Mine'); if (g.ammoCrate) out.push('Ammo Crate');
      out.push(`${c.meds}× Med-Pouches`);
      if (c.torsoArmor) out.push(`+${c.torsoArmor * 100}% torso armor`);
      return `<span class="sec" data-w="${c.secondary}">${WEAPONS[c.secondary].name}</span> · ` + out.join(' · ');
    };
    for (const c of Object.values(CLASSES)) {
      const card = document.createElement('div');
      card.className = 'card' + (this.sel.cls === c.id ? ' sel' : '');
      const bars = Object.entries(c.stats).map(([k, v]) => `<div class="stat"><span>${k.toUpperCase()}</span><i><b style="width:${v * 100}%"></b></i></div>`).join('');
      card.innerHTML = `<div class="tier">${c.tier} · WEIGHT</div><div class="name">${c.name}</div><div class="role">${c.role}</div>${bars}
        <div class="loadout"><div class="opt">${c.primaries.map(p => `<button data-p="${p}" class="${(this.sel.cls === c.id ? this.sel.primary : c.primaries[0]) === p ? 'on' : ''}">${WEAPONS[p].name}</button>`).join('')}</div>
        <div class="gear">${gearText(c)}</div></div>`;
      card.addEventListener('click', e => {
        const p = e.target.dataset.p;
        this.sel.cls = c.id;
        this.sel.primary = p || (this.sel.cls === c.id && c.primaries.includes(this.sel.primary) ? this.sel.primary : c.primaries[0]);
        audio.play('uiClick', { bus: 'ui' });
        this.showClassSelect();
      });
      el.appendChild(card);
    }
    // armory inspector: shows whatever weapon you point at, compared with what you'd deploy with
    const arm = $('#armory');
    const pickFor = id => (WEAPONS[id].slot === 'secondary' ? CLASSES[this.sel.cls].secondary : this.sel.primary);
    const showSel = () => this.armory.show(arm, this.sel.primary, null);
    showSel();
    el.onmouseover = e => {
      const t = e.target.closest('[data-p],[data-w]');
      if (!t) return;
      const id = t.dataset.p || t.dataset.w, base = pickFor(id);
      this.armory.show(arm, id, base === id ? null : base);
    };
    el.onmouseleave = showSel;
    // difficulty, chosen alongside the loadout (also under Settings)
    const dp = $('#diffPick');
    dp.innerHTML = '<div class="lbl">DIFFICULTY</div>' + Object.entries(DIFFICULTY).map(([id, d]) => `<button data-d="${id}" class="${this.settings.difficulty === id ? 'on' : ''}"><b>${d.label.toUpperCase()}</b><span>${d.blurb}</span></button>`).join('');
    dp.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      this.settings.difficulty = b.dataset.d; this.settings.save();
      audio.play('uiClick', { bus: 'ui' });
      dp.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    };
    $('#classSelect').classList.remove('hidden');
  }

  _openSettings() {
    const s = this.settings;
    const rows = [
      ['fov', 'Field of view', 70, 110, 1], ['aimAssist', 'Aim assist (slows view over enemies, forgiving hits)', 0, 1, 0.05],
      ['headBob', 'Head-bob / camera roll', 0, 1.5, 0.05], ['shake', 'Camera shake', 0, 1.5, 0.05], ['volume', 'Master volume', 0, 1, 0.01],
    ];
    const el = $('#settingsRows');
    el.innerHTML = rows.map(([k, l, a, b, st]) => `<div class="row"><label>${l}</label><input type="range" min="${a}" max="${b}" step="${st}" value="${s[k]}" data-k="${k}"><span class="val">${(+s[k]).toFixed(st < 1 ? 2 : 0)}</span></div>`).join('')
      + `<div class="row"><label>Difficulty (applies from the next deploy or checkpoint)</label><select data-k="difficulty">${Object.entries(DIFFICULTY).map(([v, d]) => `<option value="${v}" ${s.difficulty === v ? 'selected' : ''}>${d.label}</option>`).join('')}</select></div>`
      + `<div class="row"><label>Enemy fire markers (show where shots come from)</label><input type="checkbox" data-k="fireMarkers" ${s.fireMarkers ? 'checked' : ''}></div>`
      + `<div class="row"><label>Mouse sensitivity, invert Y and key bindings</label><button class="btn small" data-act="toControls">Controls ▸</button></div>`
      + `<div class="row"><label>Show FPS</label><input type="checkbox" data-k="showFps" ${s.showFps ? 'checked' : ''}></div>`
      + `<div class="row"><label>Graphics quality</label><select data-k="quality">${['low', 'medium', 'high', 'ultra'].map(qq => `<option ${s.quality === qq ? 'selected' : ''}>${qq}</option>`).join('')}</select></div>`
      + `<div class="row"><label style="color:var(--amber)">Quality changes apply after reload</label><button class="btn small" data-act="reload">Reload</button></div>`;
    el.querySelectorAll('input,select').forEach(inp => inp.addEventListener('input', () => {
      const k = inp.dataset.k;
      if (inp.type === 'checkbox') s[k] = inp.checked;
      else if (inp.tagName === 'SELECT') s[k] = inp.value;
      else { s[k] = parseFloat(inp.value); inp.nextElementSibling.textContent = s[k].toFixed(inp.step < 1 ? 2 : 0); }
      if (k === 'volume') audio.setVolume(s.volume);
      if (k === 'rawInput') this.input.raw = s.rawInput;
      s.save();
    }));
    el.querySelector('[data-act=reload]').addEventListener('click', () => { s.save(); location.reload(); });
    el.querySelector('[data-act=toControls]').addEventListener('click', () => { s.save(); $('#settings').classList.add('hidden'); this.controlsMenu.open(); });
    $('#settings').classList.remove('hidden');
  }

  // ---------------- deployment ----------------
  deploy(clsId, primaryId, { briefing = true } = {}) {
    const ctx = this.ctx;
    const cls = CLASSES[clsId];
    $('#classSelect').classList.add('hidden');
    this.player = ctx.player = new Player(ctx, cls);
    ctx.camera = this.player.camera;
    this.player.camera.aspect = innerWidth / innerHeight;
    this.weapons = ctx.weapons = new WeaponSystem(ctx, this.player, cls, primaryId);
    // returns whether any reserve took ammo (a full loadout leaves the can on the ground)
    this.weapons.addAmmo = (frac) => { let took = false; for (const w of this.weapons.weapons) { const r = Math.min(w.def.reserve * 1.5, w.reserve + Math.ceil(w.def.mag * frac * 2)); if (r > w.reserve) took = true; w.reserve = Math.max(w.reserve, r); } return took; };
    this.weapons.resize(innerWidth / innerHeight);
    this.mission = ctx.mission = new Mission01(ctx);
    this.mission.start();
    this.hud.show(true);
    this.paused = false;
    this.input.lock();
    // the briefing flyover plays first (skippable); restarts go straight in
    const begin = () => { this.mode = 'play'; this.mission.beginInsertion(); };
    if (briefing) { this.mode = 'briefing'; (this.briefing ||= new Briefing(this)).start(begin); }
    else { this.radio.say('wr.insert', { delay: 1 }); begin(); }
    this.renderer.compile(this.scene, this.player.camera);
    this.renderer.compile(this.weapons.scene, this.weapons.cam);
    $('#fade').style.opacity = 1;
    setTimeout(() => { $('#fade').style.opacity = 0; }, 100);
  }

  _retry(fromCheckpoint) {
    this.radio.clear();
    audio.stopMusic(1); // a checkpoint restart brings its phase's music back
    $('#death').classList.add('hidden'); $('#debrief').classList.add('hidden'); $('#pause').classList.add('hidden');
    if (fromCheckpoint && this.mission.checkpoint) {
      this.mission.restoreCheckpoint();
      this.mode = 'play'; this.paused = false; this.deathT = null; this.completing = false;
      this.input.lock();
      return;
    }
    // full restart: reload keeps state clean
    sessionStorage.setItem('bw.autodeploy', JSON.stringify(this.sel || { cls: 'assault', primary: 'M4A1' }));
    location.reload();
  }

  _onLock(locked) {
    if (this.mode !== 'play') return;
    if (!locked && this.player?.alive && this.mission?.phase !== 'complete') {
      this.paused = true;
      $('#pause').classList.remove('hidden');
      $('#map').classList.add('hidden');
    } else if (locked) {
      this.paused = false;
      $('#pause').classList.add('hidden');
      $('#settings').classList.add('hidden');
      if (this.controlsMenu.isOpen) this.controlsMenu.close();
      $('#clickToPlay').classList.add('hidden');
    }
  }

  _onDeath() {
    if (this.completing || this.mission?.phase === 'complete') return; // already extracted: no KIA over the debrief
    this.deathT = 0;
    this.radio.clear();
    // one short line, different every death (and sometimes just the open channel's hiss)
    const pool = ['ow.kia.a', 'ow.kia.b', 'ow.kia.c', 'ow.kia.d', 'ow.kia.e', 'ow.kia.f'].filter(id => id !== this._lastKia);
    if (this._lastKia === undefined || Math.random() < 0.85) { this._lastKia = pool[Math.floor(Math.random() * pool.length)]; this.radio.say(this._lastKia, { delay: 1.4 }); }
    else this._lastKia = null;
    audio.playMusic('kia', { fade: 1.5, volume: 0.9, loop: false });
    const sub = this.mission.checkpoint ? 'WRAITH-ONE IS DOWN · CHECKPOINT AVAILABLE' : 'WRAITH-ONE IS DOWN';
    $('#deathSub').textContent = sub;
    setTimeout(() => {
      if (this.completing) return;
      this.mode = 'dead';
      this.input.unlock();
      $('#death').classList.remove('hidden');
    }, 2600);
  }

  // Wraith climbs aboard Shadow 2-1: the ride out is played from the cabin, the debrief waits for the fade
  _onComplete(s) {
    this.completing = true;
    this.summaryStats = s;
    this.radio.say('wr.board', { priority: true, delay: 1.2 });
  }

  _onLiftoff() {
    this.radio.say('df.board', { delay: 0.6 }).say('ow.complete', { delay: 2.5 });
    audio.playMusic('debrief', { fade: 6, loop: false });
    this.hud.cinematicSkip(`PRESS ${this.bindings.labelFor('jump').toUpperCase()} TO SKIP`);
  }

  _onExtracted() {
    const s = this.summaryStats;
    $('#fade').style.transition = 'opacity 1.6s';
    $('#fade').style.opacity = 1;
    setTimeout(() => {
      this.hud.cinematic(false);
      this.mode = 'debrief';
      this.input.unlock();
      const mm = Math.floor(s.time / 60), ss = Math.floor(s.time % 60);
      let score = s.kills * 10 + s.headshots * 8 + s.accuracy * 120 - s.damage * 0.4 + (s.tanker ? 60 : 0) - s.time * 0.05;
      const grade = score > 260 ? 'S' : score > 190 ? 'A' : score > 130 ? 'B' : score > 70 ? 'C' : 'D';
      $('#grade').textContent = grade;
      $('#stats').innerHTML = [
        [`${mm}:${String(ss).padStart(2, '0')}`, 'MISSION TIME'], [s.kills, 'HOSTILES NEUTRALIZED'], [s.headshots, 'HEADSHOTS'],
        [`${Math.round(s.accuracy * 100)}%`, 'ACCURACY'], [Math.round(s.damage), 'DAMAGE TAKEN'], [s.tanker ? 'DESTROYED' : 'INTACT', 'FUEL CACHE'],
      ].map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join('');
      $('#debrief').classList.remove('hidden');
      $('#fade').style.opacity = 0;
      this.hud.show(false);
    }, 1900);
  }

  _resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h);
    this.post.setSize(w, h);
    this.cineCam.aspect = w / h; this.cineCam.updateProjectionMatrix();
    if (this.player) { this.player.camera.aspect = w / h; this.player.camera.updateProjectionMatrix(); this.weapons.resize(w / h); }
  }

  // ---------------- frame ----------------
  _frame() {
    let dt = Math.min(0.05, this.clock.getDelta());
    const ctx = this.ctx;
    const input = this.input;
    const playing = this.mode === 'play' && !this.paused;
    if (this.mode === 'play' && this.paused) dt = 0;
    const radioDt = dt; // comms keep real time through the death slow-motion
    if (this.deathT != null) { this.deathT += dt; dt *= 0.35; }
    this.time += dt; ctx.time = this.time;
    U.uTime.value = this.time;
    let cam;
    if (this.mode === 'briefing') {
      cam = this.cineCam;
      this.briefing.update(dt); this.ai.update(dt); this.fx.update(dt, this.time); this.hud.update(dt); // hud: radio subtitles
    } else if (this.player && (this.mode === 'play' || this.mode === 'dead' || this.mode === 'debrief')) {
      cam = this.player.camera;
      if (playing) this._updatePlay(dt);
      else if (this.mode !== 'play') { this.player.update(dt, input, true); this.ai.update(dt); this.mission.update(dt); this.fx.update(dt, this.time); }
    } else {
      cam = this.cineCam;
      this._updateCinematic(dt);
    }
    // world systems
    this.radio.update(radioDt);
    this.weather.update(dt, this.time);
    this._applyLighting();
    this.structures.update(dt, this.time);
    this.sky.update(cam);
    if (this.weather.t < 1 || this.weather.flash > 0.01 || !this._envInit) { this.sky.updateEnvironment(this.scene, false, this.time); this._envInit = true; }
    const focus = this.player && this.mode !== 'briefing' ? this.player.pos : this.cineFocus || new THREE.Vector3();
    this._updateShadowCam(focus);
    if (!playing && this.mode === 'title') this.fx.update(dt, this.time);
    // post uniforms
    const F = this.post.finalU;
    if (this.player) {
      const P = this.player;
      const low = THREE.MathUtils.smoothstep(35 - P.hp, 0, 25);
      F.uLowHealth.value = P.alive ? low : 1;
      F.uDamage.value = P.damageFlash;
      F.uSuppress.value = P.suppression;
      const sheltered = this._sheltered(P.pos);
      // lens rain: how hard rain is hitting the lens right now (more looking up into it or sprinting through it,
      // less under the canopy, none under a roof), and the water it leaves (builds fast, dries slowly drop by drop)
      const LU = this.post.lensU;
      const facing = THREE.MathUtils.clamp(0.55 + P.pitch * 0.9, 0.15, 1.2);
      const canopy = 1 - Math.min(0.5, ctx.terrain.canopyAt(P.pos.x, P.pos.z) * 0.6);
      const hit = sheltered || !P.alive ? 0 : this.weather.rainAmount * facing * canopy * (P.sprinting ? 1.25 : 1);
      LU.uRain.value = THREE.MathUtils.damp(LU.uRain.value, hit, 3, dt);
      const wetK = hit > LU.uWet.value ? 0.9 : 0.07;
      LU.uWet.value = THREE.MathUtils.clamp(LU.uWet.value + (Math.min(1, hit) - LU.uWet.value) * (1 - Math.exp(-wetK * dt)), 0, 1);
      if (LU.uWet.value < 0.003 && hit === 0) LU.uWet.value = 0;
      LU.uPhase.value += dt * (0.5 + 1.8 * LU.uRain.value + (P.sprinting ? 0.6 : 0));
      F.uRainLens.value = Math.min(1, LU.uWet.value * 1.5);
      F.uSkyTint.value.copy(this.hemi.color).multiplyScalar(0.35 * this.hemi.intensity / 2);
      F.uHeal.value = P.healing > 0 ? 1 : 0;
      ctx.hearingLoss = Math.max(0, (ctx.hearingLoss || 0) - dt * 0.25);
      audio.updateListener(cam, this.weather, { sheltered, muffle: Math.max(ctx.hearingLoss, P.alive ? low * 0.35 : 0.8) });
      audio.setRoom(P.ride ? 0 : this._enclosure(P.pos), dt || 0.016);
      // ease the gun's lighting so crossing a roof edge, canopy patch or floodlight cone never pops the brightness
      const shelterT = Math.max(sheltered ? 1 : 0, ctx.terrain.canopyAt(P.pos.x, P.pos.z) * 0.8);
      this._vmShelter = this._vmShelter == null ? shelterT : THREE.MathUtils.damp(this._vmShelter, shelterT, 6, dt || 0.016);
      this._vmFill = this._vmFill == null ? 0 : THREE.MathUtils.damp(this._vmFill, this._floodAt(P.camera.position) * 1.5, 8, dt || 0.016);
      this.weapons.syncLighting(U.uSunDir.value, this.sun.color, this.sun.intensity, this.hemi.color, this.hemi.groundColor, this.hemi.intensity, 1, this.scene.environment, this._vmShelter);
      this.weapons.fill.intensity = this._vmFill;
      F.uScopeMask.value.copy(this.mode === 'play' && P.alive && !P.ride ? this.weapons.scopeMask : this._noMask || (this._noMask = new THREE.Vector4(0, 0, 0, 0)));
    } else {
      audio.updateListener(cam, this.weather, {});
    }
    if (import.meta.env.DEV && this.debugView) cam = this.debugView(cam) || cam; // dev: look at anything from anywhere
    this.forest.updateLod(cam.position);
    updatePickupHighlight(cam.position);
    // supply crates carry a beacon while they still hold stock, so resupply points read across the compound
    for (const it of this.ctx.interactables) {
      if (!it.pickup) continue;
      it.beacon ??= new Beacon(it.pickup, this.scene);
      it.beacon.group.visible = it.uses > 0;
      if (it.uses > 0) it.beacon.update(dt || 0.016, it.pos, cam.position, this.time);
    }
    const vm = this.player && this.mode === 'play' && this.player.alive && !this.player.ride ? this.weapons : null;
    this.post.render(this.scene, cam, this.fxScene, vm ? vm.scene : null, vm ? vm.cam : null, U.uSunDir.value);
    input.endFrame();
  }

  // how enclosed the acoustic space is: the concrete TOC is a closed room, the site office nearly so, and the mill
  // is an open-sided shed (src/audio/audio.js setRoom)
  _enclosure(p) {
    const k = [1, 0.4, 0.85];
    for (let i = 0; i < this.roofs.length; i++) { const [x, z, hx, hz] = this.roofs[i]; if (Math.abs(p.x - x) < hx && Math.abs(p.z - z) < hz) return k[i] ?? 0.5; }
    return 0;
  }

  _sheltered(p) {
    for (const [x, z, hx, hz] of this.roofs) if (Math.abs(p.x - x) < hx && Math.abs(p.z - z) < hz) return true;
    return false;
  }

  _floodAt(p) {
    let k = 0;
    for (const f of this.structures.floodlights) {
      if (!f.alive) continue;
      const lp = f.light.position, d = lp.distanceTo(p);
      if (d > 32) continue;
      const dir = new THREE.Vector3().subVectors(f.light.target.position, lp).normalize();
      const to = new THREE.Vector3().subVectors(p, lp).normalize();
      if (to.dot(dir) > Math.cos(0.6)) k = Math.max(k, 1 - d / 32);
    }
    return k;
  }

  _updatePlay(dt) {
    const ctx = this.ctx, input = this.input, P = this.player;
    const mouse = input.consumeMouse();
    const mapOpen = !$('#map').classList.contains('hidden');
    if (input.actHit('map')) this._toggleMap();
    const riding = !!P.ride;
    if (riding && P.ride.stage === 'seated' && (input.actHit('jump') || input.actHit('interact'))) this.mission.heli.skip();
    const blocked = mapOpen || riding;
    P.assistNear = THREE.MathUtils.damp(P.assistNear, this.settings.aimAssist > 0 && !blocked ? this.ai.aimAssistAt(P.camera.position, P.forward, 200) : 0, 18, dt);
    if (!blocked) { P.look(mouse.dx, mouse.dy); this.weapons.feedMouse(mouse.dx, mouse.dy); }
    else if (riding && P.ride.stage === 'seated') P.look(mouse.dx, mouse.dy);
    P.litByFlood = this._floodAt(P.pos) > 0.2;
    P.update(dt, input, blocked);
    P.camera.updateMatrixWorld();
    this.weapons.update(dt, input, blocked || this._interacting);
    this._updateInteraction(dt, input, blocked);
    this.ai.update(dt);
    this.ballistics.update(dt);
    this.throwables.update(dt);
    this.fx.update(dt, this.time);
    this.mission.update(dt);
    this.hud.update(dt);
    // low-health heartbeat & breathing
    if (P.alive && P.hp < 35) {
      this._hb = (this._hb ?? 0) - dt;
      if (this._hb <= 0) { this._hb = 0.55 + P.hp / 60; audio.play('heartbeat', { bus: 'ui', volume: 0.9 * (1 - P.hp / 40) + 0.2 }); }
      this._br = (this._br ?? 3) - dt;
      if (this._br <= 0) { this._br = 3.2; audio.play('breath', { bus: 'ui', volume: 0.35 }); }
    }
  }

  _toggleMap() {
    const m = $('#map');
    const open = m.classList.contains('hidden');
    m.classList.toggle('hidden', !open);
    if (open) {
      const c = $('#mapCanvas').getContext('2d');
      c.putImageData(this.map.base, 0, 0);
      const P = this.player;
      const [x, y] = this.map.tp(P.pos.x, P.pos.z);
      c.save(); c.translate(x, y); c.rotate(-P.yaw);
      c.fillStyle = '#ffb347'; c.beginPath(); c.moveTo(0, -10); c.lineTo(6, 7); c.lineTo(0, 3); c.lineTo(-6, 7); c.fill();
      c.restore();
      for (const o of this.mission.objectives) if (o.pos && o.state !== 'done') {
        const [a, b] = this.map.tp(o.pos.x, o.pos.z);
        c.strokeStyle = o.state === 'optional' ? '#8fe3ff' : '#ffb347'; c.lineWidth = 2;
        c.save(); c.translate(a, b); c.rotate(Math.PI / 4); c.strokeRect(-7, -7, 14, 14); c.restore();
      }
      audio.play('uiClick', { bus: 'ui' });
    }
  }

  _updateInteraction(dt, input, blocked) {
    const ctx = this.ctx, P = this.player;
    let best = null, bd = 1e9;
    const fwd = P.forward;
    for (const it of ctx.interactables) {
      if (it.enabled && !it.enabled()) continue;
      if (it.uses !== undefined && it.uses <= 0) continue;
      const d = it.pos.distanceTo(P.camera.position);
      if (d > it.radius) continue;
      const to = it.pos.clone().sub(P.camera.position).normalize();
      if (to.dot(fwd) < 0.35 && d > 1.6 && it.radius < 5) continue;
      if (d < bd) { bd = d; best = it; }
    }
    const I = ctx.interaction || (ctx.interaction = { target: null, progress: 0 });
    if (best !== I.target) { I.target = best; I.progress = 0; }
    this._interacting = false;
    if (best && !blocked && input.act('interact') && P.alive) {
      this._interacting = true;
      I.progress += dt / best.time;
      if (I.progress >= 1) {
        I.progress = 0;
        this._useInteractable(best);
      }
    } else I.progress = Math.max(0, I.progress - dt * 2);
  }

  _useInteractable(it) {
    const ctx = this.ctx, P = this.player;
    if (it.kind === 'medCrate') { P.meds++; it.uses--; this.hud.toast('+1 MED-POUCH'); audio.play('velcro', { volume: 0.6 }); this.hud.pickupFlash('med'); }
    else if (it.kind === 'ammoCrate') { this.weapons.refill(); if (it.uses < 90) it.uses--; this.hud.toast('AMMO RESUPPLIED'); audio.play('magIn', { volume: 0.7 }); this.hud.pickupFlash('ammo'); }
    if (it.stock && it.uses < 90) while (it.stock.length > Math.max(0, it.uses)) it.stock.shift().removeFromParent(); // the pile shrinks as it's used
    else if (it.onUse) it.onUse();
    if (it.uses !== undefined && it.uses <= 0 && it.stripe) it.stripe.material.color.setRGB(0.1, 0.1, 0.1);
    ctx.interaction.target = null;
  }

  // ---------------- title cinematic ----------------
  _updateCinematic(dt) {
    if (this.debugCam) {
      const d = this.debugCam;
      this.cineCam.position.set(d.pos[0], d.ground ? this.ctx.terrain.heightAt(d.pos[0], d.pos[2]) + d.pos[1] : d.pos[1], d.pos[2]);
      this.cineCam.lookAt(d.look[0], d.ground ? this.ctx.terrain.heightAt(d.look[0], d.look[2]) + d.look[1] : d.look[1], d.look[2]);
      this.cineCam.updateMatrixWorld();
      this.cineFocus = this.cineCam.position.clone();
      return;
    }
    // curated, slow dolly shots across the valley (heights are relative to the ground)
    const shots = this._shots || (this._shots = [
      { a: [-46, 2.0, -47], b: [-58, 2.4, -47], look: [-140, 8, -36] },     // logging road into the sunset
      { a: [12, 1.5, 42], b: [15, 1.9, 30], look: [34, 0.2, -60] },        // creek mirror
      { a: [-31, 1.7, -6], b: [-25, 2.6, -13], look: [-6, 2.5, -40] },      // outpost floodlights
      { a: [-112, 1.7, 44], b: [-116, 2.2, 34], look: [-104, 2.5, 2] },     // lumber mill
      { a: [24, 1.8, -128], b: [20, 1.6, -138], look: [14, 30, -168] },     // comms tower beacon
      { a: [44, 2.4, 162], b: [40, 2.8, 158], look: [0, 12, -40] },         // insertion overlook
    ]);
    const DUR = 11;
    const idx = Math.floor(this.time / DUR) % shots.length;
    const f = (this.time % DUR) / DUR;
    const sh = shots[idx];
    const T = this.ctx.terrain;
    const ax = sh.a[0] + (sh.b[0] - sh.a[0]) * f, az = sh.a[2] + (sh.b[2] - sh.a[2]) * f;
    const ay = T.heightAt(ax, az) + sh.a[1] + (sh.b[1] - sh.a[1]) * f;
    this.cineCam.position.set(ax, ay, az);
    this.cineCam.lookAt(sh.look[0], T.heightAt(sh.look[0], sh.look[2]) + sh.look[1], sh.look[2]);
    this.cineCam.updateMatrixWorld();
    const fade = document.getElementById('fade');
    const titleUp = this.mode === 'title' && !document.getElementById('title').classList.contains('hidden');
    fade.style.transition = 'opacity 0.5s';
    if (titleUp) fade.style.opacity = f > 0.955 || f < 0.03 ? 1 : 0;
    else if (this.mode === 'title') fade.style.opacity = 0;
    this.cineFocus = this.cineCam.position.clone().add(new THREE.Vector3(0, 0, 0));
    U.uPlayerPos.value.set(0, -1000, 0);
  }
}
