// Where lying down lets you go that crouching doesn't: npm run -s playtest -- <level> --run scripts/checks/crawlspaces.js
// Walks a grid at the terrain and on every floor, marks spots a prone body fits and a crouched one doesn't, and groups them.
// Every group must be somewhere a player may be: under a truck or a raised hut, never inside a sealed room or under the world.
const phys = ctx.physics, T = ctx.terrain, S = 0.5, found = [];
const fits = (x, y, z, h, step) => { const v = new V(x, y, z); phys.resolve(v, 0.34, h, step, true); return Math.hypot(v.x - x, v.z - z) < 0.02; };
const seen = new Set();
for (const c of phys.colliders) {
  if (!c.enabled || c.type !== 2 || c.noBlock || c.slope) continue;
  const bot = c.y - c.hy, r = c.bound; if (r > 60) continue;
  for (let x = Math.ceil((c.x - r) / S) * S; x <= c.x + r; x += S) for (let z = Math.ceil((c.z - r) / S) * S; z <= c.z + r; z += S) {
    const y = phys.groundAt(x, z, bot, 0, 0.34).y, k = `${x},${z},${Math.round(y * 2)}`; if (seen.has(k)) continue; seen.add(k);
    const gap = bot - y; if (gap < 0.46 || gap > 1.3) continue;
    if (fits(x, y, z, 0.46, 0.3) && (!fits(x, y, z, 1.23, 0.55) || phys.ceilingAt(x, z, y + 0.4, y + 1.28, 0.34))) found.push([x, y, z]);
  }
}
const groups = [];
for (const q of found) { const hit = groups.filter(gr => gr.some(o => Math.hypot(o[0] - q[0], o[2] - q[2]) < 0.8 && Math.abs(o[1] - q[1]) < 0.6)); const n = [q]; for (const h of hit) { n.push(...h); groups.splice(groups.indexOf(h), 1); } groups.push(n); }
return `${found.length} spots in ${groups.length} crawl spaces\n` + groups.sort((a, b) => b.length - a.length).slice(0, 40).map(gr => { const m = [0, 1, 2].map(i => gr.reduce((a, q) => a + q[i], 0) / gr.length); return `${(gr.length * S * S).toFixed(1)} m² at ${m[0].toFixed(1)}, ${m[2].toFixed(1)} height ${m[1].toFixed(1)}`; }).join('\n');
