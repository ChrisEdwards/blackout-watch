// Front light on the glove seams, then look across the grip for floating digits.
p.deploy({ cls: 'recon', primary: 'MK18' });
ctx.ai.clear();
g.player.yaw += Math.PI;
const w = g.weapons, view = w.root;
for (const id of ['MK18', 'G19']) {
  if (id === 'G19') p.step(1/60, { tap: ['sidearm'] });
  p.step(1.2);
  const m = w.w.model, hand = m.userData.leftHand;
  for (const [name, angle] of [['wrist', 0.25], ['support', 1.45], ['trigger', -1.45]]) {
    view.rotation.y = angle;
    const target = hand.position.clone().applyMatrix4(m.matrix).applyQuaternion(view.quaternion);
    view.position.set(0,0,-0.18).sub(target);
    await shot(id+' '+name);
    view.rotation.y = 0;
    view.position.set(0,0,0);
  }
}
