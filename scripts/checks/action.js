// Fire through the live weapon system. Show the usually hidden ejection side,
// while measuring actual poses, spent cases, magazine state and return to rest.
const rows = [];
for (const [cls, primary, secondary] of [
  ['recon', 'MK18', 'G19'], ['recon', 'M24'], ['assault', 'M4A1', 'M17'],
  ['support', 'M249', 'M9A3'], ['support', 'BENELLI'],
]) {
  p.deploy({ cls, primary });
  ctx.ai.clear();
  const W = g.weapons;
  for (const id of [primary, secondary].filter(Boolean)) {
    if (id === secondary) p.step(1/60, { tap:['sidearm'] });
    p.step(1);
    const w = W.w, m = w.model, u = m.userData;
    const check = (v, msg) => { if (!v) throw Error(id+' '+msg); };
    check(id === w.def.id, 'selection');
    const start = u.bolt.position.z, hand = u.rightHand.position.clone();
    const cases = ctx.fx.casings, spawn = cases.spawn;
    let count = 0;
    cases.spawn = function(...args) { count++; return spawn.apply(this,args); };
    const frame = async label => {
      const view = W.root;
      view.rotation.y = u.feed ? 1.05 : -1.17;
      const at = new V(0, u.barrel ? .063 : .045, 0).applyQuaternion(m.quaternion).add(m.position).applyQuaternion(view.quaternion);
      view.position.set(0,0,u.barrel ? -.19 : -.35).sub(at);
      await shot(id+' '+label);
      view.rotation.y = 0; view.position.set(0,0,0);
    };
    const fire = () => p.step(1/60, { hold:['fire'], tap:['fire'] });
    w.mag = u.feed ? 7 : 2;
    p.step(1/60);
    await frame('ready');
    fire();
    check(count === 0, 'premature ejection');
    p.step(id==='M24' ? .61 : u.feed ? .03 : id==='BENELLI' ? .04 : .025, {dt: .005});
    const travel = Math.round(Math.abs(u.bolt.position.z-start)*1000);
    check(travel >= (u.feed ? 1 : 29), 'stroke '+travel);
    if(u.barrel) check(u.hammer ? u.barrel.rotation.x === 0 : u.barrel.rotation.x > .035,'barrel');
    if(u.charge) check(u.charge.position.z === .115, 'charging handle followed bolt');
    if(id==='M24') check(u.rightHand.position.distanceTo(hand)>.05, 'hand missed knob');
    check(count === 1,'extraction '+count);
    await frame('cycling');
    p.step(id==='M24' ? 1 : .32);
    check(Math.abs(u.bolt.position.z-start)<1e-6,'return');
    if(u.feed) {
      check(u.belt.children[0].count===6, 'feed');
      p.step(.65,{hold:['fire'],tap:['fire']});
    } else fire();
    p.step(id==='M24'?1.5:.3);
    check(w.mag===0 && count===(u.feed?7:2),'last round or duplicate ejection '+count);
    if(u.feed) check(!u.belt.children[0].count,'belt tail');
    if(u.travel) check(Math.abs(u.bolt.position.z-u.travel)<1e-6,'lock back');
    await frame('empty');
    W.reload();
    p.step(w.def.perShell ? 4 : w.def.reloadEmpty+.5);
    check(w.mag===w.def.mag && Math.abs(u.bolt.position.z-start)<1e-6,'reload');
    if(u.feed) check(u.belt.children[0].count===10,'new belt');
    cases.spawn=spawn;
    rows.push([id, travel, count]);
  }
}
return rows;
