// Do patrols get through? One soldier at a time (radar net, breach net), 16 starts 0.5 m apart, dice seeded so two trees can be compared.
//   npm run -s playtest -- drysea --timeout 500 --run scripts/checks/soldier-routes.js
const mk=s=>()=>{s|=0;s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
p.place([64,166],[64,100]); const out={net:[],breach:[]};
for(let i=0;i<16;i++){ p.clearEnemies(); Math.random=mk(100+i); const o=((i%8)-3.5)*0.5;
 const R={net:[[104+o,0],[104,14],[104+o,0]], breach:[[12.5+o,-50],[11,-70],[12.5+o,-50]]}, es={};
 for(const n in R){ const r=R[n]; ctx.ai.squad([{x:r[0][0],z:r[0][1],route:r,state:'patrol'}],{tag:n}); es[n]=ctx.ai.enemies[ctx.ai.enemies.length-1]; }
 const best={net:99,breach:99}, t={net:0,breach:0}; for(let k=0;k<90;k++){ p.step(0.5,{dt:1/30}); for(const n in R){ const d=Math.hypot(es[n].pos.x-R[n][1][0],es[n].pos.z-R[n][1][1]); if(d<best[n]) best[n]=d; if(!t[n]&&d<1) t[n]=(k+1)/2; } }
 for(const n in R) out[n].push(t[n]?'ok '+t[n]+'s':'short '+best[n].toFixed(1)); }
for(const n in out) out[n]=[out[n].filter(s=>s[0]=='o').length+'/16', out[n].join(', ')]; return out
