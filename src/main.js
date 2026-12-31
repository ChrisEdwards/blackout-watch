// The game itself, once src/start.js has fetched it: the mission's code, then the world, then the title.
import * as THREE from 'three';
import { Game } from './game.js';

let game;
const $ = id => document.getElementById(id);
const paint = o => { for (const [k, v] of Object.entries(o)) for (const el of document.querySelectorAll(`[data-lvl="${k}"]`)) el.textContent = v; };

/** screen: src/boot/screen.js, showing the load; meta: an entry of LEVELS; media: src/boot/downloads.js */
export async function boot(screen, meta, media, manual) {
  const { progress } = screen;
  const { default: level } = await meta.load();
  paint({ endsub: level.endsub, mapCaption: level.mapCaption });
  progress.count('engine', 2, 3);
  progress.stage('world').name = level.building; screen.relabel();
  // ?playtest: no frame loop and no recordings; scripts/playtest.mjs steps the game by hand (src/dev/playtest.js)
  game = window.__game = new Game($('game'), level, { manual, screen });
  $('game').addEventListener('webglcontextlost', e => { e.preventDefault(); screen.fail('The graphics card stopped answering, and the browser took it away from the game. Reload the page to try again; a lower graphics quality under Settings can help.'); });
  await game.load(progress, media);
  if (manual) { const { installPlaytest } = await import('./dev/playtest.js'); window.__play = installPlaytest(game); return; }
  await new Promise(r => setTimeout(r, 350)); // let the full bar and "Ready" be seen before the title
  const auto = sessionStorage.getItem('bw.autodeploy');
  if (!auto) return game.showTitle();
  // a full restart: straight back in, but the browser wants a click before it locks the mouse
  sessionStorage.removeItem('bw.autodeploy');
  const sel = game.sel = JSON.parse(auto), cp = $('clickToPlay');
  game.mode = 'title'; screen.end();
  cp.classList.remove('hidden');
  cp.addEventListener('click', () => { cp.classList.add('hidden'); game.launch(sel.cls, sel.primary, { briefing: false }); }, { once: true });
}

// dev-only console helpers for testing late-mission beats: __dev.lz() jumps to the LZ and pops smoke
if (import.meta.env.DEV) window.__dev = {
  ready: () => new Promise(r => { const f = () => (game.mode === 'title' ? r() : setTimeout(f, 200)); f(); }),
  lz(killFrac = 0.85) {
    document.getElementById('title').classList.add('hidden');
    game.deploy('assault', 'M4A1');
    const m = game.mission, P = game.player; P.hp = 1e6;
    game.ai.enemies.forEach(e => { if (Math.random() < killFrac) e.kill(); });
    P.spawn(-66, 104, 0.6); m.phase = 'lz'; m.setObjectives(); m._popSmoke();
    m.heli.t = m.heli.dur - 0.5;
    return m.heli;
  },
  // ride out with Shadow 2-1: jump to the LZ, wait for the landing and board (the crew: src/mission/heliCrew.js)
  async ride(side = 1) {
    const h = this.lz();
    await this.door(side);
    h.board(side);
    return h;
  },
  async door(side = 1) {
    const h = game.mission.heli;
    await new Promise(r => { const f = () => (h.state === 'landed' ? r() : setTimeout(f, 200)); f(); });
    const P = game.player, d = h.doorPos[side];
    P.spawn(d.x + (d.x - h.group.position.x) * 0.6, d.z + (d.z - h.group.position.z) * 0.6, 0);
    P.yaw = Math.atan2(-(d.x - P.pos.x), -(d.z - P.pos.z)); P.pitch = -0.05;
  },
  // ground height: __dev.h(x, z); free look from ground level: __dev.lookG([x,dy,z], [tx,dy,tz]) (dy added to terrain height)
  h: (x, z) => game.ctx.terrain.heightAt(x, z),
  wires: () => game.ctx.structures.wireVerts,
  lookG(f, t, fov) { const h = this.h; return this.look([f[0], h(f[0], f[2]) + f[1], f[2]], [t[0], h(t[0], t[2]) + t[1], t[2]], fov); },
  // free camera: __dev.look([x,y,z], [tx,ty,tz]); __dev.tree(i, dist, eyeH, lookH) frames a forest tree; __dev.look() resets
  look(from, to, fov = 50) {
    if (!from) { game.debugView = null; return; }
    let c; ['title', 'hud'].forEach(id => document.getElementById(id)?.classList.add('hidden'));
    game.cineFocus = new THREE.Vector3(...to);
    game.debugView = cam => {
      c = c || cam.clone(); c.fov = fov; c.aspect = cam.aspect; c.near = 0.05; c.updateProjectionMatrix();
      c.position.set(...from); c.lookAt(...to); c.updateMatrixWorld(); return c;
    };
  },
  tree(i = 0, dist = 3, eyeH = 1.6, lookH = 2, az = 0.6, kind) {
    const T = game.forest.trees.filter(t => (!kind || t.kind === kind) && t.s > 0.7 && Math.hypot(t.x, t.z) < 150);
    const t = T[i % T.length];
    this.look([t.x + Math.sin(az) * dist, t.y + eyeH, t.z + Math.cos(az) * dist], [t.x, t.y + lookH, t.z]);
    return { kind: t.kind, s: t.s, vi: t.vi };
  },
  // show a generated texture set (albedo | normal | ORM | height) as an overlay: __dev.tex('barkFir', 1024); __dev.tex() hides it
  tex(name, size = 512, px = 340) {
    document.getElementById('devTex')?.remove();
    if (!name) return;
    const set = game.ctx.tex.get(name, size), { alb, nor, orm, h } = set.raw;
    const wrap = document.createElement('div'); wrap.id = 'devTex';
    wrap.style.cssText = 'position:fixed;left:0;top:0;z-index:9999;display:flex;gap:4px;background:#000;padding:4px';
    const views = [[alb, 0], [nor, 0], [orm, 0], [alb, 3]];
    for (const [buf, ch] of views) {
      const c = document.createElement('canvas'); c.width = size; c.height = h;
      c.style.width = px + 'px'; c.style.height = (px * h / size) + 'px'; c.style.transform = 'scaleY(-1)'; // v up
      const g = c.getContext('2d'), im = g.createImageData(size, h);
      for (let i = 0; i < size * h; i++) for (let k = 0; k < 4; k++) im.data[i * 4 + k] = k === 3 ? 255 : ch ? buf[i * 4 + ch] : buf[i * 4 + k];
      g.putImageData(im, 0, 0); wrap.appendChild(c);
    }
    document.body.appendChild(wrap);
  },
  weather(state, dur = 1) { game.weather.set(state, dur, true); },
  // frame a vehicle: __dev.veh('convoy' | 'tanker' | 'wreck', azimuth, elevation, dist, lookH); 'convoy' follows it
  veh(which = 'convoy', az = 0.8, el = 0.25, dist = 9, ty = 1.2, fov = 50) {
    const m = game.mission, st = game.structures;
    const obj = which === 'tanker' ? st.tanker.group : which === 'wreck' ? st.wreck.root : m.convoy.truck.root;
    ['title', 'hud'].forEach(id => document.getElementById(id)?.classList.add('hidden'));
    let c;
    game.debugView = cam => {
      c = c || cam.clone(); const p = obj.position.clone(), yaw = obj.rotation.y + az;
      if (which === 'convoy') p.y = m.convoy.truck.rig.y;
      c.fov = fov; c.aspect = cam.aspect; c.near = 0.05; c.updateProjectionMatrix();
      c.position.set(p.x + Math.cos(yaw) * Math.cos(el) * dist, p.y + ty + Math.sin(el) * dist, p.z - Math.sin(yaw) * Math.cos(el) * dist);
      c.lookAt(p.x, p.y + ty, p.z); c.updateMatrixWorld(); return c;
    };
  },
  get game() { return game; },
  deploy() { document.getElementById('title').classList.add('hidden'); game.deploy('assault', 'M4A1'); game.player.hp = 1e6; game.briefing?.skip?.(); },
  convoy() { const m = game.mission; m.convoy.reset(); m.convoy.start(); return m.convoy; },
  orbit(az, el, dist, ty = 2, fov = 50) {
    const h = game.mission.heli; let c;
    game.debugView = cam => {
      c = c || cam.clone(); const p = h.group.position;
      c.fov = fov; c.aspect = cam.aspect; c.updateProjectionMatrix();
      c.position.set(p.x + Math.sin(az) * Math.cos(el) * dist, p.y + ty + Math.sin(el) * dist, p.z + Math.cos(az) * Math.cos(el) * dist);
      c.lookAt(p.x, p.y + ty, p.z); c.updateMatrixWorld(); return c;
    };
  },
};
