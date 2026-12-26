// Probe the actual planking at player height, including the raked bow and both sides of each listing hull.
const { boatFrame, boatLines, TRAWLERS } = await import('/src/levels/drysea/fleet.js');
let probes = 0, missed = 0;
for (const spec of TRAWLERS) {
  const frame = boatFrame(g.structures, spec), { h, half, rake, sheer } = boatLines(spec[5]);
  for (let i = 0; i <= 32; i++) for (const side of [-1, 1]) for (let j = 1; j <= 10; j++) {
    const u = h * (i / 16 - 1), t = j / 10;
    const pos = new V(rake(u, t), sheer(u) * t, side * half(u, t)).applyMatrix4(frame);
    const ground = ctx.terrain.heightAt(pos.x, pos.z);
    if (pos.y < ground + 0.55 || pos.y > ground + 1.72) continue;
    pos.y = ground;
    probes++;
    if (!ctx.physics.resolve(pos, g.player.radius, 1.72, 0.55, true)) missed++;
  }
}
// Sprint into each end and each broadside. Sliding past the narrow bow is legal.
p.clearEnemies();
let approaches = 0;
const inside = [];
for (const spec of TRAWLERS) {
  const [x, z, yaw] = spec, { h, B, half, sheer, rake } = boatLines(spec[5]), c = Math.cos(yaw), s = Math.sin(yaw);
  const inverse = boatFrame(g.structures, spec).invert();
  for (const [u, v] of [[h + 3, 0], [-h - 3, 0], [0, B + 3], [0, -B - 3]]) {
    p.place([x + u * c + v * s, z - u * s + v * c], [x, z]);
    p.step(1.2, { hold: ['moveForward', 'sprint'] });
    // A dune covers one stern. Walking down onto the boat from above is legal.
    for (const height of [0.1, 0.55, 1.1, 1.62]) {
      const q = g.player.pos.clone().add(new V(0, height, 0)).applyMatrix4(inverse);
      let station = Math.min(q.x, h);
      for (let j = 0; j < 8; j++) station = Math.min(h, station + q.x - rake(station, q.y / sheer(station)));
      const t = q.y / sheer(station);
      if (Math.abs(station) < h && t > 0 && t < 1 && Math.abs(q.z) < half(station, t)) {
        inside.push({ x, z, u, v, height });
        break;
      }
    }
    approaches++;
  }
}
return { probes, missed, approaches, inside };
