// Fire through the live weapon system. Show the usually hidden ejection side,
// while measuring actual poses, spent cases, magazine state and return to rest.
const rows = [];
for (const [cls, primary, secondary] of [
  ['recon', 'MK18', 'G19'], ['recon', 'M24'], ['assault', 'M4A1', 'M17'],
  ['support', 'M249', 'M9A3'], ['support', 'BENELLI'],
]) {
  p.deploy({ cls, primary });
  ctx.ai.clear();
  g.player.yaw += Math.PI; // light the port from behind the camera in Dead Water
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
      const flash = u.flash?.visible, intensity = W.flashLight.intensity;
      if (u.flash) u.flash.visible = false;
      W.flashLight.intensity = 0;
      await shot(id+' '+label);
      W.flashLight.intensity = intensity;
      if (u.flash) u.flash.visible = flash;
      view.rotation.y = 0; view.position.set(0,0,0);
    };
    const fire = () => p.step(1/60, { hold:['fire'], tap:['fire'] });
    w.mag = u.feed ? 7 : 2;
    p.step(1/60);
    if (u.hammer) check(u.hammer.rotation.x === 0, 'initial hammer');
    await frame('ready');
    fire();
    check(count === 0, 'premature ejection');
    check(u.trigger.rotation.x < 0 && u.rightHand.userData.index.rotation.y > 0, 'trigger');
    check(u.flash.visible === !w.def.suppressed, 'flash');
    if (['G19','M4A1','BENELLI'].includes(id)) await shot(id+' firing');
    if (id === 'M24') {
      p.step(.51, {dt:.005});
      check(u.spentCase.visible && !count, 'case on bolt');
      await frame('extracting');
    }
    p.step(id==='M24' ? .10 : u.feed ? .03 : id==='BENELLI' ? .04 : .025, {dt: .005});
    const travel = Math.round(Math.abs(u.bolt.position.z-start)*1000);
    check(travel >= (u.feed ? 1 : 29), 'stroke '+travel);
    if(u.barrel) check(u.hammer ? u.barrel.rotation.x === 0 : u.barrel.rotation.x > .035,'barrel');
    if(u.charge) check(u.charge.position.z === .115, 'charging handle followed bolt');
    if(id==='M24') check(u.rightHand.position.distanceTo(hand)>.05, 'hand missed knob');
    check(count === 1,'extraction '+count);
    await frame('cycling');
    p.step(id==='M24' ? 1 : .32);
    check(Math.abs(u.bolt.position.z-start)<1e-6,'return');
    if (u.hammer) check(u.hammer.rotation.x > .9, 'hammer did not cock');
    check(u.trigger.rotation.x === 0 && !u.flash.visible, 'trigger or flash stuck');
    if(u.feed) {
      check(u.belt.children[0].count===6, 'feed');
      p.step(.07, {hold:['fire'],tap:['fire'],dt:.005});
      check(u.bolt.position.z < .04, 'burst forward stroke');
      p.step(.58, {hold:['fire']});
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
    if (id === 'M24') {
      const aim = { hold:['aim'] };
      p.step(.5, aim);
      check(W.scoped, 'scope');
      p.step(1/60, {hold:['aim','fire'], tap:['fire']});
      p.step(.55, aim);
      check(!W.scoped && m.visible, 'bolt hidden');
      await shot('M24 working bolt');
      p.step(.85, aim);
      check(W.scoped && count === 3, 'scope return');
      fire();
      p.step(1/60, {tap:['sidearm']});
      p.step(.7);
      p.step(1/60, {tap:['primary']});
      p.step(2);
      check(W.w === w && w.chambered && count === 4 && !w.spent, 'interrupted bolt');
    }
    cases.spawn=spawn;
    rows.push([id, travel, count]);
  }
}
const actor = ctx.ai.spawn({x:g.player.pos.x, z:g.player.pos.z, post:true}).model;
actor.setDetail(0);
const pose = () => actor.animate(1/60, {yaw:0, aim:1});
for (let i=0; i<90; i++) pose();
actor.root.updateMatrixWorld(true);
const rifle = actor.b.rifle;
const at = rifle.localToWorld(new V(0,.04,-.07));
const eye = rifle.localToWorld(new V(.72,.14,-.18));
p.camera(eye.toArray(), at.toArray(), 30);
await shot('AK ready');
actor.fire = 1;
pose(); pose();
await shot('AK cycling');
const stroke = actor.b.carrier.position.z;
if (stroke < .078) throw Error('AK carrier');
for (let i=0; i<6; i++) pose();
if (actor.b.carrier.position.z !== 0) throw Error('AK return');
rows.push(['AK', Math.round(stroke*1000)]);
return rows;
