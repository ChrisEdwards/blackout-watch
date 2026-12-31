// Nothing may be drawn for the first time in play. A first draw makes the driver build the shader, the pipeline and the texture on the
// spot: measured on a cold cache that was one 11 s frame after "Ready", another 11 s at Deploy, and a stall when the helicopter came.
// So behind the loading bar: ask for every shader a few at a time (they compile side by side), wait without asking anything of one that
// isn't ready, then really draw one object per kind of draw, and count it when a fence says the card has done it. Nothing here holds the
// page: not a read-back, not a link status. How to keep it true: .claude/skills/gpu-cost/SKILL.md ("First draws").
//
// Three things make a compile worthless, and all happened here:
// - it must run with the target it will be drawn to bound, because three.js keys programs by output colour space;
// - every light must be in the scene already: a program is built for an exact number of lights;
// - `compile` leaves out shadow materials, so each held the page at its first draw. They are asked for here too.
import * as THREE from 'three';
import { breathe } from '../boot/turns.js';
import { ShaderWatch, cardDone, nameOf } from '../boot/shaders.js';

const LAYER = 31, FEW = 6; // meshes compiled between breaths
const shown = o => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };

/** what makes one draw different from another to the driver */
function kind(o) {
  const mats = [o.material].flat().map(m => m.uuid).join();
  return [o.type, mats, o.customDepthMaterial?.uuid, o.castShadow, o.isInstancedMesh, !!o.instanceColor, o.isSkinnedMesh, Object.keys(o.geometry?.attributes ?? {}).join(), Object.entries(o.geometry?.morphAttributes ?? {}).map(([k, v]) => k + v.length).join(), !!o.geometry?.index].join('|');
}

/** Show everything that is hidden (but keep the number of lights), and give empty instance pools one instance. Returns the undo. */
function reveal(scene) {
  const undo = [], set = (o, k, v) => { const was = o[k]; undo.push(() => { o[k] = was; }); o[k] = v; };
  const lights = [], all = [];
  scene.traverse(o => { all.push(o); if (o.isLight) lights.push([o, shown(o)]); });
  for (const o of all) if (!o.visible && !o.isLight) set(o, 'visible', true);
  for (const [l, on] of lights) { if (l.visible !== on) set(l, 'visible', on); l.layers.enable(LAYER); undo.push(() => l.layers.disable(LAYER)); }
  for (const o of all) {
    if (!o.isMesh && !o.isPoints && !o.isLine && !o.isSprite) continue;
    if (o.frustumCulled) set(o, 'frustumCulled', false);
    if (o.isInstancedMesh && o.count === 0) set(o, 'count', 1);
    if (o.geometry?.isInstancedBufferGeometry && o.geometry.instanceCount === 0) set(o.geometry, 'instanceCount', 1);
  }
  return () => { for (const f of undo.reverse()) f(); };
}

/** an object as the shadow pass sees it: three.js dresses the shadow material like this just before it draws (WebGLShadowMap, getDepthMaterial) */
const BACK = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide };
function shadowOf(o) {
  const m = [o.material].flat()[0], d = o.customDepthMaterial;
  Object.assign(d, { side: m.shadowSide ?? BACK[m.side], alphaMap: m.alphaMap, alphaTest: m.alphaToCoverage ? 0.5 : m.alphaTest, map: m.map });
  return Object.create(o, { material: { value: d } });
}

/** ask for the shaders of some meshes as they will be drawn: into `target`, in the light of `scene` */
async function ask(r, target, scene, cam, meshes, tell = () => {}) {
  for (let i = 0; i < meshes.length; i += FEW) {
    const some = meshes.slice(i, i + FEW), few = { traverse: f => some.forEach(f), traverseVisible() {} }; // as much of an Object3D as `compile` looks at
    r.setRenderTarget(target); try { tell(r.compile(few, cam, scene)); } finally { r.setRenderTarget(null); }
    await breathe();
  }
}

/** the shaders of something that is about to be drawn, without holding the page for them */
export async function compileAhead(r, target, scene, cam, meshes) {
  const watch = new ShaderWatch(r); await ask(r, target, scene, cam, meshes); await watch.settle(); await watch.introduce();
}

/**
 * @param {THREE.WebGLRenderer} r
 * @param {THREE.WebGLRenderTarget} target what these scenes are drawn into in play
 * @param {[THREE.Scene, THREE.Camera][]} views
 * @param {{ passes?: [THREE.Mesh, THREE.WebGLRenderTarget | null][], shaders?: (done: number, total: number, name: string, open: boolean) => void, draws?: (done: number, total: number, name: string) => void }} o
 *   passes: full-screen effects, with where each is drawn; shaders, draws: hear how far it is
 */
export async function warmUp(r, target, views, { passes = [], shaders = () => {}, draws = () => {} } = {}) {
  const gl = r.getContext(), undo = views.map(([scene]) => reveal(scene)), stats = { draws: 0, longest: 0 }, started = performance.now();
  // the same kind of target, but tiny: the driver looks at its formats, and a weak card needn't fill a screen for each
  r.setRenderTarget(target); r.setRenderTarget(null); const small = target.clone(); small.setSize(16, 16);
  try {
    const watch = new ShaderWatch(r), jobs = [];
    for (const [scene, cam] of views) {
      const seen = new Set(), c = cam.clone(), list = []; c.layers.set(LAYER);
      scene.traverse(o => { if (!o.material) return; const id = kind(o); if (!seen.has(id)) { seen.add(id); list.push(o); jobs.push([scene, c, o]); } });
      const all = [...list, ...list.filter(o => o.castShadow && o.customDepthMaterial).map(shadowOf)];
      await ask(r, target, scene, cam, all, made => { watch.look(); watch.name(made); shaders(watch.done, watch.total, watch.on, true); });
    }
    for (const [mesh, to] of passes) await ask(r, to, new THREE.Scene(), views[0][1], [mesh], () => watch.look());
    await watch.settle(() => shaders(watch.done, watch.total, watch.on, false));
    await watch.introduce();
    stats.compiled = performance.now() - started;
    for (const [scene, c, o] of jobs) {
      const t = performance.now(), auto = r.autoClear; stats.on = nameOf([o.material].flat()[0]) || o.name || o.parent?.name || '';
      o.layers.enable(LAYER); r.autoClear = false;
      try { r.setRenderTarget(small); r.render(scene, c); } finally { o.layers.disable(LAYER); r.setRenderTarget(null); r.autoClear = auto; }
      const ms = performance.now() - t; if (ms > stats.longest) { stats.longest = ms; stats.who = `${o.name || o.type} ${[o.material].flat().map(m => m.type).join()}`; }
      await cardDone(gl); draws(++stats.draws, jobs.length, stats.on); await breathe(); // one at a time: whatever the next draw asks would wait behind this one
    }
  } finally { for (const f of undo) f(); small.dispose(); }
  return stats;
}
