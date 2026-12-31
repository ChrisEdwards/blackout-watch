// Nothing may be drawn for the first time in play. A first draw makes the driver build the shader, the pipeline and the texture on the
// spot: measured on a cold cache that was one 11 s frame after "Ready", another 11 s at Deploy, and a stall when the helicopter came.
// So behind the loading bar: compile everything together (KHR_parallel_shader_compile), then really draw one object per kind of draw,
// a slice at a time, so the page never stops answering. How to keep it true: .claude/skills/gpu-cost/SKILL.md ("First draws").
//
// Two things make a compile worthless, and both happened here:
// - it must run with the target it will be drawn to bound, because three.js keys programs by output colour space;
// - every light must be in the scene already: a program is built for an exact number of lights.
import * as THREE from 'three';

const LAYER = 31, SLICE = 40; // ms of work between breaths
const breathe = () => new Promise(r => setTimeout(r, 0)); // (not requestAnimationFrame: that stops in a background tab)
const shown = o => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };

/** what makes one draw different from another to the driver */
function kind(o) {
  const mats = [o.material].flat().map(m => m.uuid).join();
  return [o.type, mats, o.customDepthMaterial?.uuid, o.castShadow, o.isInstancedMesh, !!o.instanceColor, o.isSkinnedMesh, Object.keys(o.geometry?.attributes ?? {}).join(), !!o.geometry?.index].join('|');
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

/**
 * @param {THREE.WebGLRenderer} r
 * @param {THREE.WebGLRenderTarget} target what these scenes are drawn into in play
 * @param {[THREE.Scene, THREE.Camera][]} views
 * @param {(k: number) => void} progress 0..1
 */
export async function warmUp(r, target, views, progress = () => {}) {
  const gl = r.getContext(), px = new Uint8Array(4);
  const undo = views.map(([scene]) => reveal(scene)), stats = { draws: 0, longest: 0 };
  const started = performance.now();
  try {
    const ready = views.map(([scene, cam]) => { r.setRenderTarget(target); const p = r.compileAsync(scene, cam); r.setRenderTarget(null); return p; });
    stats.sync = performance.now() - started; // building the shader text: the one part that can't be sliced
    let live = true, k = 0;
    const tick = () => { if (!live) return; k += (0.3 - k) * 0.06; progress(k); setTimeout(tick, 120); };
    tick();
    try { await Promise.all(ready); } finally { live = false; }
    const jobs = [];
    views.forEach(([scene, cam]) => {
      const seen = new Set(), c = cam.clone(); c.layers.set(LAYER);
      scene.traverse(o => { if (!o.material) return; const id = kind(o); if (!seen.has(id)) { seen.add(id); jobs.push([scene, c, o]); } });
    });
    const auto = r.autoClear; r.autoClear = false;
    let t0 = performance.now();
    for (let i = 0; i < jobs.length; i++) {
      const [scene, c, o] = jobs[i], t = performance.now();
      o.layers.enable(LAYER);
      try { r.setRenderTarget(target); r.render(scene, c); } finally { o.layers.disable(LAYER); r.setRenderTarget(null); }
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); // wait for the card here, not all at once later
      const now = performance.now(); stats.draws++; if (now - t > stats.longest) { stats.longest = now - t; stats.who = `${o.name || o.type} ${[o.material].flat().map(m => m.type).join()}`; }
      if (now - t0 > SLICE) { progress(0.3 + 0.7 * (i + 1) / jobs.length); r.autoClear = auto; await breathe(); r.autoClear = false; t0 = performance.now(); }
    }
    r.autoClear = auto;
  } finally { for (const f of undo) f(); }
  progress(1);
  return stats;
}
