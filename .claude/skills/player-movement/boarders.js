// Dead Water's boarders on the hold's own timetable, both doors open, player far away: how many reach the bridge. Two hold phases, 14 men each.
// npm run -s playtest -- drysea --run .claude/skills/player-movement/boarders.js
p.clearEnemies();const st=ctx.structures,out=[];st.doors.adeck.set(true);st.doors.wing.set(true);p.place([64,160]);
const R=(await import('/src/levels/drysea/mission.js')).ROUTES;
const W=[[3,'below'],[12,'wing'],[20,'deck'],[29,'wing'],[33,'below'],[41,'deck'],[45,'wing']];let ok=0;const n={below:0,deck:0,wing:0};
for(let rep=0;rep<2;rep++){p.clearEnemies();const q=[],w=[...W];let t=0;while(t<80){while(w.length&&w[0][0]<=t){const [,r]=w.shift(),s=r==='below'?[-35.6,1,-72.4]:[-28.2,5,-63.9],path=R[r];
  for(const e of ctx.ai.squad([0,1].map(i=>({x:s[0]-(r==='below'?0:i*1.3),y:s[1],z:s[2]+(r==='below'?i*1.3:0),yaw:0})),{tag:'wave',path}).members){e.path??=path;q.push({r,e,L:path.length});}}p.step(.2,{dt:1/30});t+=.2;}
 for(const o of q)if(o.e.pathI>=o.L){ok++;n[o.r]++;}else out.push(`${o.r} stuck at point ${o.e.pathI} ${o.e.pos.toArray().map(v=>v.toFixed(1))}`);}
return `boarders on the bridge: ${ok}/28 ${JSON.stringify(n)}\n`+out.join('\n');
