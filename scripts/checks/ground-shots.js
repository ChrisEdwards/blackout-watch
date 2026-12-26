// Fire down at an exposed, stationary soldier. Keep the same aim points across the 40 m projectile handoff.
p.clearEnemies();
const e = ctx.ai.spawn({ x: 0, z: 0, yaw: 0, post: true });
const model = e.model, B = model.b, results = [];
// Isolate from scenery, with a floor just under the boots.
e.pos.set(0, 200, 0);
model.root.position.copy(e.pos);
ctx.physics.addBox(0, 199, 0, 10, 1, 10, 0, 'concrete');
const def = g.weapons.w.def;
let hit;
e.damage = () => { hit = true; };
for (const crouch of [0, 1]) {
  for (let i = 0; i < 130; i++) model.animate(1 / 60, { yaw: 0, aim: 1, crouch });
  const points = {
    head: B.head.localToWorld(new V(0, 0.07, 0)), chest: B.chest.localToWorld(new V()),
    hips: B.hips.localToWorld(new V()), knee: B.shinR.localToWorld(new V()),
    glove: B.handL.localToWorld(new V(0, -0.08, 0)), boot: B.toeR.localToWorld(new V(0, 0.012, -0.06)),
  };
  for (const assist of [0, 0.5]) {
    ctx.settings.aimAssist = assist;
    const misses = {};
    let shots = 0;
    for (const dist of [3, 20, 39.95, 40.1, 50, 85]) for (const angle of [0, 1.57, 3.14]) for (const [key, target] of Object.entries(points)) {
      const dy = Math.min(0.8, 12 / dist), dx = Math.sqrt(1 - dy * dy);
      const dir = new V(Math.sin(angle) * dx, -dy, Math.cos(angle) * dx);
      const origin = target.clone().addScaledVector(dir, -dist);
      hit = false;
      ctx.ballistics.fire({ origin, dir, def, shooter: 'player' });
      for (let i = 0; i < 20 && ctx.ballistics.projectiles.length; i++) ctx.ballistics.update(1 / 60);
      shots++;
      if (!hit) misses[key] = (misses[key] ?? 0) + 1;
    }
    results.push({ crouch, assist, shots, misses });
  }
}
// A concrete wall between the same shooter and target must still win, including in projectile flight.
ctx.physics.addBox(0, 201, -3, 2, 1.5, 0.1, 0, 'concrete');
const blocked = [];
for (const dist of [20, 85]) {
  const origin = new V(0, 208, -dist), dir = B.chest.localToWorld(new V()).sub(origin).normalize();
  hit = false;
  ctx.ballistics.fire({ origin, dir, def, shooter: 'player' });
  for (let i = 0; i < 20 && ctx.ballistics.projectiles.length; i++) ctx.ballistics.update(1 / 60);
  if (!hit) blocked.push(dist);
}
return { results, blocked };
