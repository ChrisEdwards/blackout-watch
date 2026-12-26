// Does a weapon look right and shoot where its sights point? Hip, aiming, firing, reloading and empty on one sheet:
//   npm run -s playtest -- timberline --sheet --size 640x400 --out playtest-out/shooting --run scripts/checks/sights.js
// sightOff: how far (pixels at 1080p) the sight point drawn by the viewmodel camera is from the screen centre, over a second
// of aiming; shotOff: how far a round left the screen centre (mrad). Both should be under 1. close-up: the gun at 3x zoom.
const CLS = 'recon', PRIMARY = 'MK18', SIDEARM = true;   // which gun: change these
p.deploy({ cls: CLS, primary: PRIMARY }); const P = g.player, W = g.weapons, T = p.THREE; ctx.ai.clear();
const s = g.level.id === 'timberline' ? [[4, 0], [-3, -46]] : null; if (s) p.pose(...s); P.pitch = 0.02;
if (SIDEARM) { p.step(1 / 60, { tap: ['sidearm'] }); p.step(1.2); }
const aim = t => p.step(t, { hold: ['aim'] }), v = new V();
const off = () => { const m = W.w.model; m.updateMatrixWorld(true); W.cam.updateMatrixWorld(); m.localToWorld(v.copy(m.userData.sight)).project(W.cam); return Math.hypot(v.x * 540 * W.cam.aspect, v.y * 540); };
const zoom = async (name, k, x = 0, y = 0) => { const c = W.cam; c.setViewOffset(innerWidth * k, innerHeight * k, innerWidth * ((k - 1) / 2 + x), innerHeight * ((k - 1) / 2 + y), innerWidth, innerHeight); await shot(name); c.clearViewOffset(); };
await shot('hip'); await zoom('hip x2.5', 2.5, 0.55, 0.75);
aim(0.6); let worst = 0; for (let i = 0; i < 60; i++) { aim(1 / 60); worst = Math.max(worst, off()); }
await shot('aim'); await zoom('aim x4', 4, 0, 0.2);
let shotOff = null; const fire = ctx.ballistics.fire.bind(ctx.ballistics);
ctx.ballistics.fire = a => { shotOff ??= 1000 * a.dir.angleTo(new V(0, 0, -1).applyQuaternion(P.camera.quaternion)); return fire(a); };
p.step(1 / 60, { hold: ['aim', 'fire'], tap: ['fire'] }); aim(2 / 60); await zoom('fired x2.5', 2.5, 0, 0.2);
p.step(0.8); W.w.mag = 3; p.step(1 / 60, { tap: ['reload'] }); p.step(0.45); await shot('mid-reload'); await zoom('mid-reload x2', 2, 0.12, 0); p.step(0.35); await zoom('reload x1.6', 1.6, 0.1, 0.1);
p.step(2.5); W.w.mag = 0; aim(0.6); await zoom('empty, slide back x2.5', 2.5, 0, 0.2);
return `${W.def.name}: sightOff ${worst.toFixed(2)} px · shotOff ${shotOff?.toFixed(2)} mrad`;
