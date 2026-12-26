// All eight viewmodels in the same light. Use --sheet --size 640x400.
const report = [];
for (const [cls, primary, secondary] of [
  ['recon', 'MK18', 'G19'],
  ['recon', 'M24'],
  ['assault', 'M4A1', 'M17'],
  ['support', 'M249', 'M9A3'],
  ['support', 'BENELLI'],
]) {
  p.deploy({ cls, primary });
  ctx.ai.clear();
  const w = g.weapons;
  for (const id of [primary, secondary].filter(Boolean)) {
    if (id === secondary) p.step(1 / 60, { tap: ['sidearm'] });
    p.step(1.2);
    const model = w.w.model,
      u = model.userData;
    let draws = 0,
      tris = 0;
    model.traverseVisible((o) => {
      if (!o.isMesh) return;
      draws++;
      tris += (o.geometry.index ?? o.geometry.attributes.position).count / 3;
    });
    const c = w.cam;
    c.setViewOffset(innerWidth * 2, innerHeight * 2, innerWidth * 0.94, innerHeight * 0.99, innerWidth, innerHeight);
    await shot(id + ' hip');
    c.clearViewOffset();
    p.step(0.75, { hold: ['aim'] });
    model.updateMatrixWorld(true);
    c.updateMatrixWorld();
    const v = model.localToWorld(u.sight.clone()).project(c);
    const offset = Math.hypot(v.x * c.aspect, v.y) * 540;
    if (w.def.id !== id || !(offset < 1) || !draws) throw Error(id + ' viewmodel or sight alignment');
    report.push([w.def.id, draws, tris, offset]);
    await shot(id + ' ADS');
    p.step(0.05, { hold: ['aim', 'fire'], tap: ['fire'] });
    p.step(0.9);
    w.w.mag = 0;
    p.step(1 / 60, { tap: ['reload'] });
    p.step(w.def.reloadEmpty * 0.38);
    await shot(id + ' reload');
  }
}
return report;
