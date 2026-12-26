// Sun getting into Dead Water's closed rooms: pixels that go dark when only the sun is switched off. Closed rooms should read under 10.
// npm run -s playtest -- drysea --run scripts/checks/sun-leaks.js      (engine room and bridge have real openings: judge by eye)
p.clearEnemies(); g.post.finalU.uTime = { value: 1 }; // film grain moves with time and would drown the count
const gl = g.renderer.getContext(), light = g._applyLighting.bind(g), out = [];
const lum = () => { p.render(); const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, b = new Uint8Array(w * h * 4), l = new Float32Array(w * h); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, b); for (let i = 0; i < l.length; i++) l[i] = 0.3 * b[i * 4] + 0.6 * b[i * 4 + 1] + 0.1 * b[i * 4 + 2]; return l; };
const rooms = { 'stairwell low N': [[-51, 6.6, -64.6], [-54, 5.2, -74]], 'stairwell A N': [[-51, 10.6, -64.4], [-54.5, 9.2, -73]], 'stairwell A S': [[-51, 10.6, -75.8], [-54.5, 9.2, -66]], 'stairwell B N': [[-51, 13.8, -64.4], [-54.5, 12.2, -73]], 'stairwell B S': [[-51, 13.8, -75.8], [-54.5, 12.2, -66]],
  'mess N': [[-37, 10.6, -64.6], [-46, 9.2, -76]], 'mess S': [[-48.6, 10.6, -75.6], [-38, 9.2, -64]], 'engine room': [[-35, 2.6, -66], [-49, 1, -77]], bridge: [[-37, 17, -64.5], [-49, 15.4, -76]] };
for (const w of ['golden', 'gusts', 'storm']) {
  ctx.weather.set(w, 0.01, true); p.step(1.2); const row = [];
  for (const [n, [a, b]] of Object.entries(rooms)) {
    p.camera(); p.place([a[0], a[2], a[1] - 1.6]); p.step(0.05); p.camera(a, b, 75); p.step(0.02);
    const on = lum(); g._applyLighting = () => { light(); g.sun.intensity = 0; }; const off = lum(); g._applyLighting = light;
    let k = 0; for (let i = 0; i < on.length; i++) if (on[i] - off[i] > 25) k++; row.push(`${n} ${k}`);
  }
  out.push(`${w}: ${row.join(' | ')}`);
}
return out.join('\n');
