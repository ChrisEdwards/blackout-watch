// Check contact on the far side of the handguard, then sample a held prop.
const report = [];
for (const [cls, primary, secondary] of [
  ['recon', 'MK18', 'G19'], ['recon', 'M24'], ['assault', 'M4A1', 'M17'],
  ['support', 'M249', 'M9A3'], ['support', 'BENELLI'],
]) {
  p.deploy({cls, primary});
  ctx.ai.clear();
  g.player.yaw += Math.PI;
  const w = g.weapons, view = w.root;
  for (const id of [primary, secondary].filter(Boolean)) {
    if (id === secondary) p.step(1/60, { tap: ['sidearm'] });
    p.step(1.2);
    const m = w.w.model, hand = m.userData.leftHand;
    async function detail(label, angle, distance) {
      view.rotation.y = angle;
      const at = hand.position.clone().applyMatrix4(m.matrix).applyQuaternion(view.quaternion);
      view.position.set(0,0,-distance).sub(at);
      await shot(id+' '+label);
      view.rotation.y = 0;
      view.position.set(0,0,0);
    }
    await detail('far', -1.32, .19);
    await detail('near', .48, .22);
    w.w.mag = 0;
    w.reload();
    const s = w.w.reloadScript, hold = s.holds.find(h => h.name === 'mag') ?? s.holds[0];
    const flex = hand.userData.flex;
    const at = (hold.t0 + (hold.t1-hold.t0)*.65)*s.dur;
    p.step(0.1);
    if (!(flex[0] > 0.3)) throw Error(id+' fingers never opened');
    await detail('reach', -.7, .22);
    p.step(at-0.1);
    if (!(flex[1] > 0.95)) throw Error(id+' did not grasp '+hold.name);
    await detail('held', .22, .22);
    const center = m.userData[hold.name].position.clone().sub(hand.position).applyQuaternion(hand.quaternion.clone().invert());
    report.push([id, ...center.toArray().map(v => Math.round(v*1000))]);
    if (id === 'BENELLI') {
      p.step(s.dur);
      if (!(w.w.reloadChain && flex[1] > .9)) throw Error('chained shell');
      p.step(1/60, { tap: ['fire'], hold: ['fire'] });
      p.step(.55);
    } else if (id === 'M24') {
      p.step(1/60, { tap: ['sidearm'] });
      p.step(.75);
      p.step(1/60, { tap: ['primary'] });
      p.step(.75);
    } else p.step(s.dur-at+.4);
    if (w.w.model !== m || flex.some(v => v !== 0)) throw Error(id+' grip failed to reset');
  }
}
return report;
