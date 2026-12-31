// Orchestrates world construction, the title cinematic, deployment, the frame loop and menus.
import * as THREE from 'three';
import { updatePickupHighlight, Beacon, buildPickup } from './world/pickups.js';
import { Events } from './core/events.js';
import { Input, Settings, QUALITY } from './core/input.js';
import { Bindings } from './core/bindings.js';
import { PadMenu } from './ui/padMenu.js';
import { ControlsMenu } from './ui/controlsMenu.js';
import { U } from './render/shared.js';
import { TexGen } from './render/texgen.js';
import { Sky, SKY_U } from './render/sky.js';
import { Post } from './render/post.js';
import { AmbientOcclusion } from './render/ao.js';
import { compileAhead, warmUp } from './render/warmup.js';
import { cardDone } from './boot/shaders.js';
import { atOnce, breathe, inTurns, wait } from './boot/turns.js';
import { buildHeliModel } from './mission/heliModel.js';
import { Weather, createRain } from './world/weather.js';
import { FX } from './fx/fx.js';
import { audio } from './audio/audio.js';
import { Propagation } from './audio/propagation.js';
import { Radio } from './audio/radio.js';
import { Player } from './player/player.js';
import { WeaponSystem, Throwables, viewmodelStandIn, loadoutModels } from './weapons/weapons.js';
import { Ballistics } from './weapons/ballistics.js';
import { AIManager } from './ai/ai.js';
import { prewarmSoldiers, SOLDIER_TEXTURES } from './ai/soldier.js';
import { loadLocomotion } from './ai/locomotion.js';
import { Briefing } from './mission/briefing.js';
import { HUD, buildMapCanvas } from './ui/hud.js';
import { Armory } from './ui/armory.js';
import { CLASSES, WEAPONS, DIFFICULTY } from './rules/rules.js';


// what every mission paints, on top of its own list: guns, hands, soldiers
const EVERYWHERE = ['polymer', 'phosphate@1024', 'fde', 'sleeve@1024', 'checkering', 'tacticalGlove@1024', SOLDIER_TEXTURES];
/** the stages of a level's load, and of the screen after Deploy (src/boot/progress.js) */
export const LOAD_STAGES = ['download', 'engine', 'surfaces', 'world', 'sound', 'teams', 'shaders', 'frame'];
const TEAM_PIECES = 64; // how many pieces 'Equip both sides' comes in (scripts/checks/loading.js)
const LAUNCH_STAGES = ['kit', 'enemy', 'flyover', 'views'];
const $ = s => document.querySelector(s);

export class Game {
  /** level: a descriptor from src/levels/<id>/index.js; manual: no frame loop, src/dev/playtest.js steps it by hand */
  constructor(canvas, level, { manual = false, screen = null } = {}) {
    this.screen = screen; // src/boot/screen.js
    this.canvas = canvas; this.level = level; this.manual = manual;
    this.settings = new Settings();
    this.quality = QUALITY[this.settings.quality] || QUALITY.high;
    this.events = new Events();
    this.bindings = new Bindings();
    this.input = new Input(canvas, this.bindings); this.input.raw = this.settings.rawInput;
    this._padSettings();
    this.mode = 'loading';
    this.time = 0;
    this.ctx = {
      settings: this.settings, level, bindings: this.bindings, input: this.input, quality: this.quality, events: this.events, cover: [], interactables: [], uniforms: U, audio,
      time: 0, hearingLoss: 0,
      noGrass: [], // [cx, cz, hx, hz] footprints (slabs, floors) the grass field must stay out of
    };
    this.ctx.sitesExclusion = level.exclusion; // (x, z, margin) => keep scattered nature out of built sites
  }

  /** Build it all behind the loading screen. progress: src/boot/progress.js; media: src/boot/downloads.js. Nothing in here may hold the page
   *  for long: big builders are generators run by inTurns, and what the graphics card does is waited for, not asked for. */
  async load(progress, media) {
    const ctx = this.ctx, q = this.quality;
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
    progress.finish('engine'); await breathe(0);

    // sound comes down and is decoded while the world is built. (The playtest harness has no recordings, and keeps to one order of events.)
    const sound = () => audio.init({ recordings: !this.manual, get: media, onProgress: (n, of) => progress.count('sound', n, of, 'recordings and radio traffic') });
    const motion = loadLocomotion(media), sounds = this.manual ? null : Promise.all([sound(), motion]).then(() => { progress.finish('download'); progress.finish('sound'); });
    sounds?.catch(() => {}); // it is awaited below, and fails there

    const tex = ctx.tex = new TexGen(r);
    await tex.prepare([...new Set([...EVERYWHERE, ...this.level.textures(q)])], (n, of, name) => progress.count('surfaces', n, of, name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()));
    progress.finish('surfaces');
    let pieces = 0;
    await inTurns(this.level.build(this), name => progress.count('world', ++pieces, this.level.pieces, name)); // terrain, physics, structures, vegetation: ctx.terrain, ctx.physics, ctx.structures, this.roofs
    this.pieces = pieces; // (scripts/checks/loading.js compares it with what the level says)
    const terrain = ctx.terrain;
    ctx.noGrass.slice(0, U.uNoGrass.value.length).forEach((r, i) => U.uNoGrass.value[i].set(...r));
    this.sky = new Sky(r, scene);
    this.weather = ctx.weather = new Weather(ctx, this.level.weather);
    const rain = (this.level.createPrecipitation ?? createRain)(q.rain);
    this.rain = rain;
    this.fxScene.add(rain.mesh, rain.splash);
    const roofs = rain.mesh.userData.roofs;
    if (roofs) this.roofs.forEach((rf, i) => roofs[i].set(...rf));
    this._setupLights();
    await breathe();
    this.fx = ctx.fx = new FX(ctx, scene, this.fxScene);
    this.post = new Post(r, { msaa: q.msaa, bloom: q.bloom, godrays: q.godrays });
    if (this.level.ao && q.msaa) this.post.ao = new AmbientOcclusion(this.level.ao);
    this.post.setSize(innerWidth, innerHeight);
    this.fx.setDepth(this.post.depthTexture, this.post.samples > 0, 0.08, 4500);
    progress.finish('world'); await breathe();

    await (sounds ?? Promise.all([sound(), motion]));
    progress.finish('download'); progress.finish('sound');
    audio.setVolume(this.settings.volume);
    audio.setOutput(this.settings.audioOutput, this.settings.quality);
    audio.world = new Propagation(ctx.physics);
    if (terrain.creekPts) audio.attachCreek(terrain.creekPts);
    audio.setBiome(this.level.beds);
    await breathe();
    this.ballistics = ctx.ballistics = new Ballistics(ctx);
    this.throwables = ctx.throwables = new Throwables(ctx);
    this.ai = ctx.ai = new AIManager(ctx);
    this.hud = ctx.hud = new HUD(ctx);
    this.radio = ctx.radio = new Radio(ctx);
    await breathe();
    this.map = buildMapCanvas(terrain, this.level.map);
    // cinematic camera for the title screen
    this.cineCam = ctx.camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 4500);
    await breathe();
    let things = 0; const team = what => () => progress.count('teams', ++things, TEAM_PIECES, what);
    ctx.heliModel = await inTurns(buildHeliModel(ctx), team('Shadow 2-1 and her crew'));
    team('the enemy’s gun truck')(); await breathe(0);
    this._nextMission = this.level.createMission(ctx); // its helicopter and truck bring lamps, and shaders are built for an exact number of lamps
    await breathe();
    this.weather.update(0.016, 0);
    this._applyLighting();
    await compileAhead(r, this.post.hdrRT, this.sky.envScene, this.cineCam, [this.sky.envMesh]);
    this.sky.updateEnvironment(scene, true, 0);
    this.cineCam.position.set(0, 30, 120); this.cineCam.lookAt(0, 10, 0);
    await breathe();
    this.armory = new Armory(r, tex);
    if (!this.manual) { // (the playtest harness draws little and would rather start at once; scripts/checks/hitches.js calls warmUp itself)
      await inTurns(this.armory.prewarm(), team('armory drawings'));
      await this._makeStandIns(team('soldiers and weapons'));
      progress.finish('teams');
      await this.warmUp({ shaders: (n, of, name, open) => progress.count('shaders', n, of, name, open), draws: (n, of, name) => { progress.finish('shaders'); progress.count('frame', n, of, name); } });
    }
    this.teamPieces = things;
    this._bindUI();
    addEventListener('resize', () => this._resize());
    this.input.onLockChange = locked => this._onLock(locked);
    this.input.onDevice = () => this.hud?.refreshSkip();
    this.padMenu = new PadMenu(this.input, this.controlsMenu);
    // with a controller the pointer may never be locked, so losing focus and Esc have to pause by themselves
    addEventListener('blur', () => { if (!this.manual && this.input.device === 'pad' && !this.input.locked) this._pause(); });
    addEventListener('keydown', e => { if (e.code === 'Escape' && !this.input.locked && !this.paused) this._pause(); });
    document.addEventListener('wheel', e => { if (this.mode === 'play' && this.input.locked && this.weapons) this.weapons.onWheel(Math.sign(e.deltaY)); }, { passive: true });
    this.clock = new THREE.Clock();
    if (!this.manual) { this._frame(); await cardDone(r.getContext()); r.setAnimationLoop(() => this._frame()); }
    for (const st of LOAD_STAGES) progress.finish(st);
  }

  /** things first made in play, to be drawn once. The materials are kept: a shader lives only as long as some material uses it */
  async _makeStandIns(tell) {
    const { ctx } = this, extra = this._standIns = new THREE.Group();
    extra.add((await inTurns(prewarmSoldiers(ctx.tex), tell)).root, this.throwables.standIns(), buildPickup('med'), buildPickup('ammo'));
    for (const k of ['med', 'ammo']) new Beacon(k, extra);
    this._vmStandIn = await inTurns(viewmodelStandIn(ctx.tex), tell);
  }

  /** draw everything the mission can show once, behind the loading bar (src/render/warmup.js). tell: { shaders, draws } hear how far it is */
  async warmUp(tell = {}) {
    const { scene, renderer: r, post } = this;
    if (!this._standIns) await this._makeStandIns();
    const extra = this._standIns, vm = this._vmStandIn; vm.scene.environment = scene.environment;
    scene.add(extra);
    this._updateShadowCam(this.cineCam.position);
    const stats = await warmUp(r, post.sceneRT, [[scene, this.cineCam], [this.fxScene, this.cineCam], [vm.scene, vm.cam]], { ...tell, passes: post.passes });
    scene.remove(extra);
    // the post chain with every effect it has: into the sun, with rain on the lens
    const c = this.cineCam.clone(); c.lookAt(c.position.clone().add(U.uSunDir.value)); c.updateMatrixWorld();
    const lens = post.finalU.uRainLens, was = lens.value; lens.value = 0.01;
    post.render(new THREE.Scene(), c, null, null, null, U.uSunDir.value);
    lens.value = was;
    await cardDone(r.getContext());
    return stats;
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
    // a level's weather may carry its own ambient colours (dust turns the whole sky amber); the default is a cool dusk
    if (w.hemiSky) this.hemi.color.copy(w.hemiSky); else this.hemi.color.setRGB(0.42, 0.52, 0.74).lerp(new THREE.Color(0.25, 0.27, 0.3), w.cloud * 0.5);
    this.hemi.color.multiplyScalar(1 + flash * 6);
    if (w.hemiGround) this.hemi.groundColor.copy(w.hemiGround); else this.hemi.groundColor.setRGB(0.1, 0.085, 0.065);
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
      onMouseSetting: k => { if (k === 'rawInput') this.input.raw = this.settings.rawInput; this._padSettings(); },
      input: this.input,
    });
    $('#settings').addEventListener('click', e => { if (e.target.dataset.act === 'close') { show('#settings', false); this.settings.save(); } });
    $('#classSelect').addEventListener('click', e => {
      const a = e.target.dataset.act;
      if (a === 'back') { show('#classSelect', false); show('#title', true); }
      if (a === 'inspect') this.showArmory($('#cards .pad-focus')?.dataset.p);
      if (a === 'go') { audio.play('objective', { bus: 'ui' }); this.launch(this.sel.cls, this.sel.primary); }
    });
    $('#weaponInspect [data-act=close]').onclick = () => {
      show('#weaponInspect', false);
      show('#classSelect', true);
    };
    $('#pause').addEventListener('click', e => {
      const a = e.target.dataset.act; if (!a) return;
      audio.play('uiClick', { bus: 'ui' });
      if (a === 'resume') this._capture();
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
    this.screen?.end();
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
        if (e.target.dataset.w) return this.showArmory(e.target.dataset.w);
        const p = e.target.dataset.p;
        this.sel.cls = c.id;
        this.sel.primary = p || (this.sel.cls === c.id && c.primaries.includes(this.sel.primary) ? this.sel.primary : c.primaries[0]);
        audio.play('uiClick', { bus: 'ui' });
        this.showClassSelect();
      });
      el.appendChild(card);
    }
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

  // Browsing never changes the kit. Compare each weapon with the equipped one in its slot.
  showArmory(initial = this.sel.primary) {
    const list = $('#weaponList');
    const classes = Object.values(CLASSES);
    const row = (label, ids) => `<div class="opt"><span>${label}</span>${ids.map(id =>
      `<button data-w="${id}">${WEAPONS[id].name}</button>`).join('')}</div>`;
    list.innerHTML = row('PRIMARY', classes.flatMap(c => c.primaries)) + row('SIDEARM', classes.map(c => c.secondary));
    const preview = id => {
      const base = WEAPONS[id].slot === 'secondary' ? CLASSES[this.sel.cls].secondary : this.sel.primary;
      for (const b of list.querySelectorAll('button')) b.classList.toggle('on', b.dataset.w === id);
      this.armory.show($('#armory'), id, base === id ? null : base);
    };
    list.onmouseover = list.onclick = list.onfocusin = e => {
      if (e.target.dataset.w) preview(e.target.dataset.w);
    };
    $('#classSelect').classList.add('hidden');
    $('#weaponInspect').classList.remove('hidden');
    preview(initial);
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
      + `<div class="row"><label>Sound output (headphones place enemies all around you, above and below)</label><select data-k="audioOutput">${[['headphones', 'Headphones · 3D'], ['speakers', 'Speakers']].map(([v, l]) => `<option value="${v}" ${s.audioOutput === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`
      + `<div class="row"><label>Enemy fire markers (show where shots come from)</label><input type="checkbox" data-k="fireMarkers" ${s.fireMarkers ? 'checked' : ''}></div>`
      + `<div class="row"><label>Mouse, keyboard and controller</label><button class="btn small" data-act="toControls">Controls ▸</button></div>`
      + `<div class="row"><label>Show FPS</label><input type="checkbox" data-k="showFps" ${s.showFps ? 'checked' : ''}></div>`
      + `<div class="row"><label>Graphics quality</label><select data-k="quality">${['low', 'medium', 'high', 'ultra'].map(qq => `<option ${s.quality === qq ? 'selected' : ''}>${qq}</option>`).join('')}</select></div>`
      + `<div class="row"><label style="color:var(--amber)">Quality changes apply after reload</label><button class="btn small" data-act="reload">Reload</button></div>`;
    el.querySelectorAll('input,select').forEach(inp => inp.addEventListener('input', () => {
      const k = inp.dataset.k;
      if (inp.type === 'checkbox') s[k] = inp.checked;
      else if (inp.tagName === 'SELECT') s[k] = inp.value;
      else { s[k] = parseFloat(inp.value); inp.nextElementSibling.textContent = s[k].toFixed(inp.step < 1 ? 2 : 0); }
      if (k === 'volume') audio.setVolume(s.volume);
      if (k === 'audioOutput') audio.setOutput(s.audioOutput);
      if (k === 'rawInput') this.input.raw = s.rawInput;
      s.save();
    }));
    el.querySelector('[data-act=reload]').addEventListener('click', () => { s.save(); location.reload(); });
    el.querySelector('[data-act=toControls]').addEventListener('click', () => { s.save(); $('#settings').classList.add('hidden'); this.controlsMenu.open(); });
    $('#settings').classList.remove('hidden');
  }

  // ---------------- deployment ----------------
  /** Deploy as the player meets it: behind the loading screen, a slice at a time, with the first views on the card before it lifts */
  async launch(clsId, primaryId, { briefing = true } = {}) {
    if (this.launching) return;
    this.launching = true; // the frame loop rests: nobody sees the title now
    const { screen } = this, stages = LAUNCH_STAGES.filter(s => briefing || s !== 'flyover');
    this._capture(); // now, while the click still counts as the player's wish to lock the mouse
    const p = screen.begin({ blurb: `${CLASSES[clsId].name} · ${WEAPONS[primaryId].name}` }, stages);
    $('#classSelect').classList.add('hidden');
    try {
      await breathe(0);
      await inTurns(this._muster(clsId, primaryId, briefing), step => { if (step) p.count(...step); });
      p.finish('kit'); p.finish('enemy'); p.finish('flyover');
      await this._firstViews(briefing ? this.briefing.planned : [], (n, of, name) => p.count('views', n, of, name));
      p.finish('views');
      await wait(250); // let the full bar be seen
    } catch (e) { console.error(e); screen.fail(`The mission could not start: ${e.message}. Reload the page to try again.`); return; }
    this._begin(briefing); this.launching = false; this.clock.getDelta();
    screen.end();
  }

  /** the same in one go: the playtest harness and the console */
  deploy(clsId, primaryId, { briefing = true } = {}) {
    $('#classSelect').classList.add('hidden');
    atOnce(this._muster(clsId, primaryId, briefing));
    this._capture();
    this._begin(briefing);
  }

  /** the player, the guns, the enemy and the flyover. A generator; it yields [stage, done, of, what comes next] */
  *_muster(clsId, primaryId, briefing) {
    const ctx = this.ctx, cls = CLASSES[clsId];
    yield ['kit', 0, 4, cls.name];
    this.player = ctx.player = new Player(ctx, cls);
    ctx.camera = this.player.camera;
    this.player.camera.aspect = innerWidth / innerHeight;
    let n = 0; const guns = loadoutModels(ctx.tex, cls, primaryId); let g; while (!(g = guns.next()).done) yield ['kit', ++n, 4, g.value];
    yield ['kit', 3, 4, 'gadgets'];
    this.weapons = ctx.weapons = new WeaponSystem(ctx, this.player, cls, primaryId, g.value);
    // returns whether any reserve took ammo (a full loadout leaves the can on the ground)
    this.weapons.addAmmo = (frac) => { let took = false; for (const w of this.weapons.weapons) { const r = Math.min(w.def.reserve * 1.5, w.reserve + Math.ceil(w.def.mag * frac * 2)); if (r > w.reserve) took = true; w.reserve = Math.max(w.reserve, r); } return took; };
    this.weapons.resize(innerWidth / innerHeight);
    yield ['kit', 4, 4]; yield ['enemy', 0, 2, 'patrols and sentries'];
    this.mission = ctx.mission = this._nextMission ?? this.level.createMission(ctx); this._nextMission = null;
    yield ['enemy', 1, 2, 'patrols and sentries'];
    this.mission.start();
    yield ['enemy', 2, 2];
    if (!briefing) return;
    let k = 0; const of = this.level.briefing.beats.length;
    for (const what of (this.briefing ||= new Briefing(this)).plan()) yield what === null ? null : ['flyover', k++, of, what.toLowerCase()];
    yield ['flyover', of, of];
  }

  /** Draw what the flyover and the first steps will show, small, so that every mesh and texture in them is on the card before anyone looks */
  async _firstViews(beats, tell) {
    const { renderer: r, scene, post } = this, gl = r.getContext(), small = post.sceneRT.clone(), views = []; small.setSize(64, 36);
    const from = (p, at, name) => { const c = this.cineCam.clone(); c.fov = 55; c.updateProjectionMatrix(); c.position.copy(p); c.lookAt(at); c.updateMatrixWorld(true); views.push([c, name]); };
    for (const b of beats) { const name = (b.labels?.[0]?.[0] ?? '').toLowerCase(); from(b.A, b.L, name); from(b.B, b.L, name); }
    this.player.update(0, this.input, true); // seats the camera at the spawn
    const eye = this.player.camera; eye.updateMatrixWorld(true);
    for (let i = 0; i < 4; i++) { const c = eye.clone(); c.rotation.order = 'YXZ'; c.quaternion.copy(eye.quaternion).premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), i * Math.PI / 2)); c.updateMatrixWorld(true); views.push([c, 'the insertion point']); }
    let n = 0; tell(0, views.length, views[0][1]);
    try {
      for (const [c, name] of views) {
        this._updateShadowCam(c.position); this.forest?.updateLod(c.position);
        try { r.setRenderTarget(small); r.render(scene, c); r.render(this.fxScene, c); } finally { r.setRenderTarget(null); }
        await cardDone(gl); tell(++n, views.length, name); await breathe();
      }
      this.weapons.scene.environment = scene.environment; // (without it these would be other shaders)
      r.setRenderTarget(small); r.render(this.weapons.scene, this.weapons.cam); r.setRenderTarget(null); await cardDone(gl);
    } finally { small.dispose(); }
  }

  /** everything is in place: the briefing flyover first (skippable); restarts go straight in */
  _begin(briefing) {
    this.hud.show(true);
    this.paused = false;
    const begin = () => { this.mode = 'play'; this.mission.beginInsertion(); };
    if (briefing) { this.mode = 'briefing'; this.briefing.start(begin); }
    else { this.radio.say(this.level.briefing.line, { delay: 1 }); begin(); }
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
      this._capture();
      return;
    }
    // full restart: reload keeps state clean
    sessionStorage.setItem('bw.autodeploy', JSON.stringify(this.sel || { cls: 'assault', primary: 'M4A1' }));
    location.reload();
  }

  // take the controls: the mouse needs the pointer locked, a controller doesn't (and can't always ask for it)
  _capture() { if (this.input.device === 'pad') this._onLock(true); else this.input.lock(); }
  _pause() {
    if (this.mode !== 'play' || this.paused || !this.player?.alive || this.mission?.phase === 'complete') return;
    if (this.input.locked) this.input.unlock(); else this._onLock(false); // unlocking comes back through _onLock
  }
  _padSettings() { this.input.pad.deadzone = this.settings.padDeadzone; this.input.vibration = this.settings.vibration; }

  // controller first: menus read it before the game does
  _pollPad(dt) {
    const input = this.input, pad = input.pad, wasPad = input.device === 'pad';
    input.poll(dt, { canInteract: this.mode === 'play' && !!this.ctx.interaction?.target, zoomable: !!this.weapons?.zoomable, stance: this.player?.stance, aiming: (this.weapons?.ads ?? 0) > 0.3, steady: !!this.weapons?.def.holdBreath });
    if (pad.hits.size) audio.resume(); // browsers that count a button press as a user gesture let sound start here
    if (pad.lost && wasPad) this._pause();
    const inMenu = !!this.padMenu.screen;
    this.padMenu.update(dt, wasPad);
    if (inMenu || this.padMenu.screen) return;
    if (pad.hits.has('options')) { this._pause(); return; }
    if (pad.hits.has('circle') && this.mode === 'play' && !$('#map').classList.contains('hidden')) { this._toggleMap(); pad.swallow(); }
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
    this.radio.say(this.level.radio.boarded, { priority: true, delay: 1.2 });
  }

  _onLiftoff() {
    const [crew, tower] = this.level.radio.liftoff;
    this.radio.say(crew, { delay: 0.6 }).say(tower, { delay: 2.5 });
    audio.playMusic('debrief', { fade: 6, loop: false });
    this.hud.cinematicSkip(() => `PRESS ${this.bindings.labelFor('jump').toUpperCase()} TO SKIP`);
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
      const bonus = this.level.bonus(s);
      let score = s.kills * 10 + s.headshots * 8 + s.accuracy * 120 - s.damage * 0.4 + bonus.score - s.time * 0.05;
      const grade = score > 260 ? 'S' : score > 190 ? 'A' : score > 130 ? 'B' : score > 70 ? 'C' : 'D';
      $('#grade').textContent = grade;
      $('#stats').innerHTML = [
        [`${mm}:${String(ss).padStart(2, '0')}`, 'MISSION TIME'], [s.kills, 'HOSTILES NEUTRALIZED'], [s.headshots, 'HEADSHOTS'],
        [`${Math.round(s.accuracy * 100)}%`, 'ACCURACY'], [Math.round(s.damage), 'DAMAGE TAKEN'], bonus.stat,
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
  /** one frame; the playtest harness passes its own dt, and draw = false to simulate without rendering */
  _frame(fixedDt, draw = true) {
    if (this.launching) return;
    let dt = fixedDt ?? Math.min(0.05, this.clock.getDelta());
    const ctx = this.ctx;
    const input = this.input;
    this._pollPad(dt);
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
    this.level.update?.(this, dt);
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
      audio.updateListener(cam, this.weather, { sheltered, bypass: !!P.ride, muffle: Math.max(ctx.hearingLoss, P.alive ? low * 0.35 : 0.8) });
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
    this.forest?.updateLod(cam.position);
    updatePickupHighlight(cam.position);
    // supply crates carry a beacon while they still hold stock, so resupply points read across the compound
    for (const it of this.ctx.interactables) {
      if (!it.pickup) continue;
      it.beacon ??= new Beacon(it.pickup, this.scene);
      it.beacon.group.visible = it.uses > 0;
      if (it.uses > 0) it.beacon.update(dt || 0.016, it.pos, cam.position, this.time);
    }
    const vm = !this.debugView && this.player && this.mode === 'play' && this.player.alive && !this.player.ride ? this.weapons : null;
    if (draw) this.post.render(this.scene, cam, this.fxScene, vm ? vm.scene : null, vm ? vm.cam : null, U.uSunDir.value);
    input.endFrame();
  }

  // how enclosed the acoustic space is, 0 (open air) to 1 (a closed concrete room): src/audio/audio.js setRoom
  _enclosure(p) {
    if (this.level.enclosure) return this.level.enclosure(p);
    const k = this.level.roofRooms;
    for (let i = 0; i < this.roofs.length; i++) { const [x, z, hx, hz] = this.roofs[i]; if (Math.abs(p.x - x) < hx && Math.abs(p.z - z) < hz) return k[i] ?? 0.5; }
    return 0;
  }

  _sheltered(p) {
    if (this.level.sheltered) return this.level.sheltered(p);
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
    if (input.device === 'pad' && (!blocked || (riding && P.ride.stage === 'seated'))) {
      const d = P.lookStick(input.pad.right, input.pad.left, dt, blocked ? null : this.ai.assistTarget);
      if (!blocked) this.weapons.feedMouse(d.dx, d.dy);
    }
    P.litByFlood = this._floodAt(P.pos) > 0.2;
    P.update(dt, input, blocked);
    P.camera.updateMatrixWorld();
    this.weapons.update(dt, input, blocked || (this._interacting && input.act('interact')));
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
      if (d < bd && this._inReach(it)) { bd = d; best = it; }
    }
    const I = ctx.interaction || (ctx.interaction = { target: null, progress: 0 });
    if (best !== I.target) { I.target = best; I.progress = 0; }
    this._interacting = false;
    const full = best?.kind === 'ammoCrate' && this.weapons.full; // nothing to take: say so, and leave the stock alone
    I.note = full ? 'Ammo full' : null;
    if (best && !full && !blocked && input.act('interact') && P.alive) {
      this._interacting = true;
      I.progress += dt / best.time;
      if (I.progress >= 1) {
        I.progress = 0;
        this._useInteractable(best);
      }
    } else I.progress = Math.max(0, I.progress - dt * 2);
  }

  // hands don't go through walls: a straight line from the eye to the thing, stopped by anything solid that isn't the thing's own box
  _inReach(it) {
    if (it.radius >= 5) return true; // a place to stand in, not an object
    const q = it.pos, own = c => c.noBlock || (c.type === 2 && this._holds(c, q));
    return !this.ctx.physics.segmentBlocked(this.player.camera.position, q, { noTerrain: true, ignore: own });
  }
  /** is a point in this box, or within a hand's breadth of it? */
  _holds(c, q, m = 0.12) {
    const px = q.x - c.x, pz = q.z - c.z;
    return Math.abs(q.y - c.y) < c.hy + m && Math.abs(px * c.c - pz * c.s) < c.hx + m && Math.abs(px * c.s + pz * c.c) < c.hz + m;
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
    const shots = this.level.shots; // slow dolly moves, heights relative to the ground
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
