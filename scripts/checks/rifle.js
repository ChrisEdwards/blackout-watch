// Third-person rifle, identical pose and framing for both material and silhouette checks.
const actor = ctx.ai.spawn({ x: g.player.pos.x, z: g.player.pos.z, post: true, yaw: 0 }).model;
actor.setDetail(0);
for (let i = 0; i < 130; i++) actor.animate(1 / 60, { yaw: 0, aim: 1 });
actor.root.updateMatrixWorld(true);
const rifle = actor.b.rifle;
for (const [label, side, z, fov] of [
  ['left', -1, -.10, 29], ['right', 1, -.10, 29],
  ['receiver', 1, -.075, 15], ['furniture', -1, -.346, 15],
]) {
  const target = rifle.localToWorld(new V(0, .005, z));
  const eye = rifle.localToWorld(new V(side * .98, .13, z - .05));
  p.camera(eye.toArray(), target.toArray(), fov);
  await shot(label);
}
let tris = 0;
actor.root.traverseVisible(o => { if (o.isMesh) tris += (o.geometry.index ?? o.geometry.attributes.position).count / 3; });
return { tris };
