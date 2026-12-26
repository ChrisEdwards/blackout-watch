// Can you see through a sandbag wall? Random sight lines from both sides of three walls at Dead Water's radar site; leaks must be 0.
const R=new p.THREE.Raycaster(), meshes=[]; g.structures.group.traverse(o=>{if(o.name==='sandbags')meshes.push(o)}); g.structures.group.updateMatrixWorld(true);
const H=(x,z)=>ctx.terrain.heightAt(x,z); let n=0, leak=[]; 
for (const [a,b,d,e] of [[-13,-7,-10,-10],[-3,-12,2,-12.4],[2,13,6,12]]) { const A=[112+a,b],B=[112+d,e],L=Math.hypot(B[0]-A[0],B[1]-A[1]),u=[(B[0]-A[0])/L,(B[1]-A[1])/L],w=[-u[1],u[0]];
 for (let i=0;i<160;i++) for (const s of [-1,1]) { const t=0.15+Math.random()*(L-0.3), y=0.06+Math.random()*0.78, f=t+(Math.random()-0.5)*3, P=[A[0]+u[0]*t,A[1]+u[1]*t], O=[A[0]+u[0]*f+w[0]*s*2.2,A[1]+u[1]*f+w[1]*s*2.2];
  const o=new V(O[0],H(...P)+0.3+Math.random()*1.3,O[1]), q=new V(P[0],H(...P)+y,P[1]); if(q.y>o.y+0.4)continue; R.set(o,q.clone().sub(o).normalize()); R.far=o.distanceTo(q)+0.6; n++; if(!R.intersectObjects(meshes,false).length) leak.push([+(t).toFixed(2),+y.toFixed(2),s]); } }
return { sightLines: n, leaks:leak.length, some:leak.slice(0,6)}
