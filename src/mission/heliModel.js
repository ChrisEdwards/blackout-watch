// Shadow 2-1: an MH-60M Black Hawk of the kind the 160th SOAR flies for special-operations insertion and
// extraction, built entirely in code on real UH-60 proportions (16.4 m rotor, 2.4 m wide cabin, forward main
// gear, tail wheel, canted tail rotor, bifilar rotor head, IR-suppressed exhausts). MH-60M specifics: the
// air-refuelling probe on the starboard nose, the chin FLIR turret, M134 miniguns in the gunner windows, and
// the Night Stalkers' near-black paint with low-visibility markings. The fuselage is lofted from superellipse
// cross-sections, with real openings for the windshield, chin bubbles, cockpit and gunner windows and the
// two sliding cabin doors. The paint is drawn on a canvas in the loft's (length, around) space: panel seams,
// rivet lines, access panels, exhaust soot, rain streaks and stencils, plus a matching normal map. Inside:
// a quilted, insulated cabin with troop seats, ribs and cable runs; a lit cockpit with four MFDs; two pilots
// and a crew chief on the minigun. Frame: local -Z is the nose, +X the right (starboard) side, y = 0 the
// ground under the wheels.
import * as THREE from 'three';
import { patchMaterial } from '../render/shared.js';

// ---------------------------------------------------------------- fuselage shape
// z: station, y: centre height, w / h: half width / half height, n: superellipse exponent (2 = round, 5 = boxy)
// Proportions follow the UH-60 general-arrangement drawing (fuselage 15.4 m nose to pylon, mast 4.7 m
// behind the nose, 8.8 m wheelbase, cabin 2.36 m wide): a short blunt nose, a boxy cabin, and a slim tail
// cone that hangs low off the cabin and rises only at the tall swept pylon.
const SECTIONS = [
  { z: -5.62, y: 1.12, w: 0.08, h: 0.08, n: 2 },
  { z: -5.5, y: 1.16, w: 0.46, h: 0.44, n: 2.2 },
  { z: -5.05, y: 1.28, w: 0.82, h: 0.72, n: 2.6 },
  { z: -4.45, y: 1.4, w: 1.04, h: 0.88, n: 3.2 },
  { z: -3.6, y: 1.46, w: 1.16, h: 0.94, n: 4.0 },
  { z: -2.6, y: 1.47, w: 1.19, h: 0.93, n: 4.6 },
  { z: 1.2, y: 1.47, w: 1.19, h: 0.93, n: 4.6 },
  { z: 2.2, y: 1.45, w: 1.0, h: 0.84, n: 3.8 },
  { z: 3.4, y: 1.42, w: 0.62, h: 0.6, n: 3 },
  { z: 5.0, y: 1.36, w: 0.42, h: 0.45, n: 2.6 },
  { z: 6.9, y: 1.32, w: 0.32, h: 0.36, n: 2.4 },
  { z: 7.8, y: 1.33, w: 0.26, h: 0.3, n: 2.3 },
  { z: 8.3, y: 1.34, w: 0.1, h: 0.12, n: 2 },
];
const Z0 = SECTIONS[0].z, Z1 = SECTIONS[SECTIONS.length - 1].z;

const cr = (p0, p1, p2, p3, t) => 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
function sectionAt(z, secs = SECTIONS) {
  let i = 0;
  while (i < secs.length - 2 && z > secs[i + 1].z) i++;
  const a = secs[Math.max(0, i - 1)], b = secs[i], c = secs[i + 1], d = secs[Math.min(secs.length - 1, i + 2)];
  const t = THREE.MathUtils.clamp((z - b.z) / (c.z - b.z), 0, 1);
  const o = {};
  for (const k of ['y', 'w', 'h', 'n']) o[k] = cr(a[k], b[k], c[k], d[k], t);
  o.w = Math.max(0.02, o.w); o.h = Math.max(0.02, o.h); o.n = Math.max(2, o.n);
  return o;
}
const sp = (t, n) => Math.sign(t) * Math.pow(Math.abs(t), 2 / n);

/**
 * Loft a shell along z. theta = PI + 2PI*v, so v = 0 is the belly seam, 0.25 the left side, 0.5 the top
 * and 0.75 the right side. uv = (along length, around). keep(cx, cy, cz) drops quads (openings).
 */
function loft({ secs = SECTIONS, z0 = secs[0].z, z1 = secs[secs.length - 1].z, dz = 0.1, seg = 64, scale = 1, inward = false, keep = null, uvZ = [Z0, Z1] }) {
  const rings = Math.max(2, Math.ceil((z1 - z0) / dz) + 1);
  const pos = [], uv = [], idx = [];
  const P = (i, j) => {
    const z = z0 + (z1 - z0) * i / (rings - 1), s = sectionAt(z, secs);
    const th = Math.PI + 2 * Math.PI * j / seg;
    return [s.w * scale * sp(Math.sin(th), s.n), s.y + s.h * scale * sp(Math.cos(th), s.n), z];
  };
  for (let i = 0; i < rings; i++) for (let j = 0; j <= seg; j++) {
    const p = P(i, j); pos.push(...p);
    uv.push((p[2] - uvZ[0]) / (uvZ[1] - uvZ[0]), j / seg);
  }
  const V = (i, j) => i * (seg + 1) + j;
  for (let i = 0; i < rings - 1; i++) for (let j = 0; j < seg; j++) {
    if (keep) {
      const a = pos.slice(V(i, j) * 3, V(i, j) * 3 + 3), b = pos.slice(V(i + 1, j + 1) * 3, V(i + 1, j + 1) * 3 + 3);
      if (!keep((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2)) continue;
    }
    const q = [V(i, j), V(i + 1, j), V(i + 1, j + 1), V(i, j + 1)];
    if (inward) idx.push(q[0], q[2], q[1], q[0], q[3], q[2]);
    else idx.push(q[0], q[1], q[2], q[0], q[2], q[3]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------- openings
const ax = x => Math.abs(x);
const OPEN = {
  windshield: (x, y, z) => z > -5.18 && z < -3.78 && y > 1.72 && !(ax(x) < 0.05),
  chin: (x, y, z) => z > -5.3 && z < -4.45 && y > 0.78 && y < 1.3 && ax(x) > 0.2 && ax(x) < 0.95,
  cockpitDoor: (x, y, z) => z > -4.3 && z < -3.0 && y > 1.5 && y < 2.28 && ax(x) > 0.85,
  gunner: (x, y, z) => z > -2.78 && z < -2.12 && y > 1.42 && y < 2.12 && ax(x) > 0.85,
  cabinDoor: (x, y, z) => z > -1.95 && z < 0.05 && y > 0.6 && y < 2.18 && ax(x) > 0.8,
};
const isGlass = (x, y, z) => OPEN.windshield(x, y, z) || OPEN.chin(x, y, z) || OPEN.cockpitDoor(x, y, z);
const isOpen = (x, y, z) => isGlass(x, y, z) || OPEN.gunner(x, y, z) || OPEN.cabinDoor(x, y, z);

// ---------------------------------------------------------------- paint
const TW = 2048, TH = 1024;
const zx = z => (z - Z0) / (Z1 - Z0) * TW;
/** canvas row for a height y on the left (-1) or right (+1) flank at station z */
function vOf(side, y, z) {
  const s = sectionAt(z), t = THREE.MathUtils.clamp((y - s.y) / s.h, -1, 1);
  const c = Math.sign(t) * Math.pow(Math.abs(t), s.n / 2);
  return (side > 0 ? 0.75 - Math.asin(c) / (2 * Math.PI) : 0.25 + Math.asin(c) / (2 * Math.PI)) * TH;
}
function yOfV(side, v, z) {
  const s = sectionAt(z);
  const c = side > 0 ? Math.sin((0.75 - v / TH) * 2 * Math.PI) : Math.sin((v / TH - 0.25) * 2 * Math.PI);
  return s.y + s.h * sp(c, s.n);
}
const rnd = (() => { let s = 1234567; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();

/** Paint a flat image onto a flank, undoing the loft's curvature and orientation so it reads true. */
function stamp(dst, img, side, z0, z1, y0, y1) {
  const W = img.width, H = img.height;
  const src = img.getContext('2d').getImageData(0, 0, W, H).data;
  const xa = Math.floor(zx(z0)), xb = Math.ceil(zx(z1));
  const va = Math.floor(Math.min(vOf(side, y0, (z0 + z1) / 2), vOf(side, y1, (z0 + z1) / 2))) - 2;
  const vb = Math.ceil(Math.max(vOf(side, y0, (z0 + z1) / 2), vOf(side, y1, (z0 + z1) / 2))) + 2;
  const out = dst.getImageData(xa, va, xb - xa, vb - va), d = out.data;
  for (let px = xa; px < xb; px++) {
    const z = Z0 + (px + 0.5) / TW * (Z1 - Z0);
    const u = side > 0 ? (z1 - z) / (z1 - z0) : (z - z0) / (z1 - z0);
    if (u < 0 || u >= 1) continue;
    for (let py = va; py < vb; py++) {
      const y = yOfV(side, py + 0.5, z), r = (y1 - y) / (y1 - y0);
      if (r < 0 || r >= 1) continue;
      const si = (Math.floor(r * H) * W + Math.floor(u * W)) * 4, a = src[si + 3] / 255;
      if (a <= 0) continue;
      const di = ((py - va) * (xb - xa) + (px - xa)) * 4;
      for (let k = 0; k < 3; k++) d[di + k] = d[di + k] * (1 - a) + src[si + k] * a;
    }
  }
  dst.putImageData(out, xa, va);
}
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
function textImg(text, { size = 120, color = '#111', font = '700 {s}px Rajdhani, Arial Narrow, sans-serif', pad = 8, spacing = 0 } = {}) {
  const c = mk(10, 10), g = c.getContext('2d');
  const f = font.replace('{s}', size);
  g.font = f; const w = Math.ceil(g.measureText(text).width + pad * 2 + spacing * text.length);
  c.width = w; c.height = Math.ceil(size * 1.05);
  const g2 = c.getContext('2d'); g2.font = f; g2.fillStyle = color; g2.textBaseline = 'middle';
  if (spacing) { let x = pad; for (const ch of text) { g2.fillText(ch, x, c.height / 2); x += g2.measureText(ch).width + spacing; } } else g2.fillText(text, pad, c.height / 2);
  return c;
}
function buildLivery() {
  const col = mk(TW, TH), c = col.getContext('2d');
  const hgt = mk(TW, TH), h = hgt.getContext('2d');
  const rough = mk(TW / 2, TH / 2), r = rough.getContext('2d');
  // faded CARC olive drab, mottled where the sun and the washdowns hit it
  c.fillStyle = '#1d201e'; c.fillRect(0, 0, TW, TH);
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * TW, y = rnd() * TH, s = 8 + rnd() * 60;
    c.fillStyle = rnd() < 0.5 ? `rgba(58,62,58,${0.04 + rnd() * 0.06})` : `rgba(8,9,8,${0.05 + rnd() * 0.06})`;
    c.beginPath(); c.ellipse(x, y, s, s * (0.3 + rnd() * 0.7), rnd() * 3, 0, 7); c.fill();
  }
  // the top is sun-bleached, the belly grimy
  let gr = c.createLinearGradient(0, 0, 0, TH);
  gr.addColorStop(0, 'rgba(20,18,12,0.45)'); gr.addColorStop(0.16, 'rgba(20,18,12,0)'); gr.addColorStop(0.42, 'rgba(120,120,100,0)');
  gr.addColorStop(0.5, 'rgba(120,122,100,0.14)'); gr.addColorStop(0.58, 'rgba(120,120,100,0)'); gr.addColorStop(0.84, 'rgba(20,18,12,0)'); gr.addColorStop(1, 'rgba(20,18,12,0.45)');
  c.fillStyle = gr; c.fillRect(0, 0, TW, TH);
  h.fillStyle = '#808080'; h.fillRect(0, 0, TW, TH);
  r.fillStyle = '#c4c4c4'; r.fillRect(0, 0, TW / 2, TH / 2);

  const seamV = (z, va = 0, vb = TH, w = 2) => { const x = zx(z); c.fillStyle = 'rgba(14,15,10,0.7)'; c.fillRect(x, va, w, vb - va); h.fillStyle = '#3a3a3a'; h.fillRect(x - 1, va, w + 1, vb - va); };
  const seamH = (v, za, zb, w = 2) => { const xa = zx(za), xb = zx(zb); c.fillStyle = 'rgba(14,15,10,0.6)'; c.fillRect(xa, v, xb - xa, w); h.fillStyle = '#3a3a3a'; h.fillRect(xa, v - 1, xb - xa, w + 1); };
  const rivetsV = (z, va, vb) => { const x = zx(z); for (let v = va; v < vb; v += 7) { h.fillStyle = '#b0b0b0'; h.fillRect(x - 5, v, 2, 2); h.fillRect(x + 5, v, 2, 2); c.fillStyle = 'rgba(90,94,72,0.5)'; c.fillRect(x - 5, v, 2, 2); } };
  const rivetsH = (v, za, zb) => { for (let x = zx(za); x < zx(zb); x += 7) { h.fillStyle = '#b0b0b0'; h.fillRect(x, v - 4, 2, 2); c.fillStyle = 'rgba(90,94,72,0.5)'; c.fillRect(x, v - 4, 2, 2); } };
  // frame stations and stringers
  for (const z of [-5.05, -4.45, -4.32, -3.0, -2.78, -2.0, 0.08, 1.2, 2.2, 3.0, 3.8, 4.9, 6.0, 7.0, 7.8]) { seamV(z); rivetsV(z, 0, TH); }
  for (const v of [TH * 0.06, TH * 0.18, TH * 0.32, TH * 0.4, TH * 0.6, TH * 0.68, TH * 0.82, TH * 0.94]) { seamH(v, -5.05, 8.2); rivetsH(v, -5.05, 8.2); }
  // access panels with screw rows, on both flanks
  const panel = (side, za, zb, ya, yb) => {
    const zm = (za + zb) / 2, v0 = vOf(side, yb, zm), v1 = vOf(side, ya, zm), x0 = zx(za), x1 = zx(zb);
    const top = Math.min(v0, v1), bot = Math.max(v0, v1);
    c.strokeStyle = 'rgba(12,13,9,0.75)'; c.lineWidth = 2; c.strokeRect(x0, top, x1 - x0, bot - top);
    h.strokeStyle = '#404040'; h.lineWidth = 3; h.strokeRect(x0, top, x1 - x0, bot - top);
    for (let x = x0 + 6; x < x1 - 4; x += 12) { h.fillStyle = '#a8a8a8'; h.fillRect(x, top + 4, 2, 2); h.fillRect(x, bot - 6, 2, 2); }
    c.fillStyle = `rgba(${rnd() < 0.5 ? '70,74,56' : '34,36,26'},0.25)`; c.fillRect(x0 + 2, top + 2, x1 - x0 - 4, bot - top - 4);
  };
  for (const s of [-1, 1]) {
    panel(s, -5.0, -4.6, 1.3, 1.6); panel(s, 0.35, 1.15, 0.75, 1.25); panel(s, 1.4, 2.1, 1.0, 1.8);
    panel(s, 3.9, 4.8, 1.2, 1.6); panel(s, 6.0, 6.7, 1.2, 1.45); panel(s, -2.7, -2.1, 0.7, 1.3);
    // cabin door outline (the door itself is slid back), cockpit door seams
    for (const z of [-1.97, 0.07]) seamV(z, vOf(s, 2.2, z), vOf(s, 0.6, z), 3);
    seamV(-4.33, Math.min(vOf(s, 2.3, -4.3), vOf(s, 0.8, -4.3)), Math.max(vOf(s, 2.3, -4.3), vOf(s, 0.8, -4.3)), 3);
  }
  // walkway (non-slip) strip on the roof, exhaust soot streaming back along the boom
  c.fillStyle = 'rgba(22,22,18,0.6)'; c.fillRect(zx(-2.9), TH * 0.46, zx(2.0) - zx(-2.9), TH * 0.08);
  for (let i = 0; i < 900; i++) { c.fillStyle = `rgba(10,10,8,${rnd() * 0.5})`; c.fillRect(zx(-2.9) + rnd() * (zx(2) - zx(-2.9)), TH * 0.46 + rnd() * TH * 0.08, 2, 2); }
  for (const vc of [0.36, 0.64]) {
    const g2 = c.createLinearGradient(zx(1.6), 0, zx(6.5), 0);
    g2.addColorStop(0, 'rgba(8,7,5,0.85)'); g2.addColorStop(0.35, 'rgba(8,7,5,0.45)'); g2.addColorStop(1, 'rgba(8,7,5,0)');
    c.fillStyle = g2;
    for (let i = 0; i < 40; i++) { const v = TH * (vc + (rnd() - 0.5) * 0.12); c.fillRect(zx(1.6), v, (zx(6.5) - zx(1.6)) * (0.5 + rnd() * 0.5), 3 + rnd() * 6); }
    r.fillStyle = 'rgba(255,255,255,0.35)'; r.fillRect(zx(1.8) / 2, TH * (vc - 0.08) / 2, (zx(6.5) - zx(1.8)) / 2, TH * 0.16 / 2);
  }
  // rain and oil streaks running down the flanks
  for (let i = 0; i < 520; i++) {
    const x = rnd() * TW, side = rnd() < 0.5 ? 0.25 : 0.75, v = TH * (side + (rnd() - 0.5) * 0.18), L = 20 + rnd() * 90;
    const dir = side < 0.5 ? -1 : 1; // "down" the flank is -v on the left, +v on the right
    const g3 = c.createLinearGradient(0, v, 0, v + dir * L);
    const dark = rnd() < 0.7;
    g3.addColorStop(0, dark ? 'rgba(18,16,10,0.22)' : 'rgba(120,120,100,0.12)'); g3.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g3; c.fillRect(x, Math.min(v, v + dir * L), 1 + rnd() * 2, L);
  }
  // chipped paint on edges and around the doors
  for (let i = 0; i < 1400; i++) {
    const zs = [-1.97, 0.07, -4.33, -3.0, -5.05][Math.floor(rnd() * 5)];
    const x = zx(zs) + (rnd() - 0.5) * 30, y = rnd() * TH;
    c.fillStyle = `rgba(110,108,92,${0.15 + rnd() * 0.3})`; c.fillRect(x, y, 1 + rnd() * 3, 1 + rnd() * 2);
  }
  // no unit or national markings on a Night Stalker airframe: only a faint maintenance stencil
  for (const s of [-1, 1]) stamp(c, textImg('NO STEP', { size: 40, color: '#3e413d' }), s, 2.3, 2.9, 1.55, 1.67);

  // height -> tangent-space normal map
  const W = TW, H = TH, hd = h.getImageData(0, 0, W, H).data;
  const nrm = mk(W, H), ng = nrm.getContext('2d'), nd = ng.createImageData(W, H), o = nd.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const l = hd[(y * W + Math.max(0, x - 1)) * 4], rr = hd[(y * W + Math.min(W - 1, x + 1)) * 4];
    const u = hd[(Math.max(0, y - 1) * W + x) * 4], dd = hd[(Math.min(H - 1, y + 1) * W + x) * 4];
    let nx = (l - rr) / 255 * 2.2, ny = (u - dd) / 255 * 2.2, nz = 1; const L = Math.hypot(nx, ny, nz); nx /= L; ny /= L; nz /= L;
    o[i] = (nx * 0.5 + 0.5) * 255; o[i + 1] = (ny * 0.5 + 0.5) * 255; o[i + 2] = (nz * 0.5 + 0.5) * 255; o[i + 3] = 255;
  }
  ng.putImageData(nd, 0, 0);
  const tex = (cv, srgb) => { const t = new THREE.CanvasTexture(cv); t.flipY = false; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  return { map: tex(col, true), normalMap: tex(nrm, false), roughnessMap: tex(rough, false) };
}

// quilted sound-proofing blanket that lines the cabin
function quiltTex() {
  const c = mk(256, 256), g = c.getContext('2d');
  g.fillStyle = '#6b6f64'; g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 32) for (let x = 0; x < 256; x += 32) {
    const gr = g.createRadialGradient(x + 16, y + 16, 2, x + 16, y + 16, 22);
    gr.addColorStop(0, 'rgba(255,255,240,0.12)'); gr.addColorStop(1, 'rgba(0,0,0,0.28)');
    g.fillStyle = gr; g.fillRect(x, y, 32, 32);
  }
  g.strokeStyle = 'rgba(20,22,16,0.7)'; g.lineWidth = 1.5;
  for (let i = 0; i <= 256; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.moveTo(0, i); g.lineTo(256, i); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.repeat.set(10, 3);
  return t;
}

// a multi-function display: attitude, moving map, engine page or FLIR
function mfdTex(kind) {
  const c = mk(256, 256), g = c.getContext('2d');
  g.fillStyle = '#020403'; g.fillRect(0, 0, 256, 256);
  const G = '#3dff7a', A = '#ffc24a', C = '#5ee8ff';
  g.lineWidth = 3; g.font = '20px monospace';
  if (kind === 'adi') {
    g.fillStyle = '#0d3a6a'; g.fillRect(16, 16, 224, 112); g.fillStyle = '#4a2c12'; g.fillRect(16, 128, 224, 112);
    g.strokeStyle = '#fff'; g.beginPath(); g.moveTo(16, 128); g.lineTo(240, 128); g.stroke();
    for (let i = -3; i <= 3; i++) { if (!i) continue; g.beginPath(); g.moveTo(98, 128 - i * 22); g.lineTo(158, 128 - i * 22); g.stroke(); }
    g.strokeStyle = A; g.lineWidth = 5; g.beginPath(); g.moveTo(70, 132); g.lineTo(110, 132); g.lineTo(118, 142); g.moveTo(186, 132); g.lineTo(146, 132); g.lineTo(138, 142); g.stroke();
    g.fillStyle = G; g.fillText('120', 20, 40); g.fillText('2450', 190, 40);
  } else if (kind === 'map') {
    g.strokeStyle = 'rgba(61,255,122,0.35)'; g.lineWidth = 1;
    for (let i = 0; i < 14; i++) { g.beginPath(); for (let x = 0; x <= 256; x += 8) g.lineTo(x, 40 + i * 16 + Math.sin(x * 0.03 + i) * 10); g.stroke(); }
    g.strokeStyle = C; g.lineWidth = 3; g.beginPath(); g.moveTo(128, 230); g.lineTo(150, 150); g.lineTo(120, 60); g.stroke();
    g.fillStyle = A; g.beginPath(); g.moveTo(128, 186); g.lineTo(118, 206); g.lineTo(138, 206); g.fill();
    g.fillStyle = G; g.fillText('LZ TIMBER', 12, 26); g.fillText('ETE 04:20', 140, 246);
  } else if (kind === 'eng') {
    for (let i = 0; i < 4; i++) {
      const x = 40 + i * 58;
      g.strokeStyle = '#2a4a32'; g.strokeRect(x - 12, 40, 24, 170);
      const k = [0.82, 0.78, 0.64, 0.7][i];
      g.fillStyle = i < 2 ? G : C; g.fillRect(x - 10, 208 - 166 * k, 20, 166 * k);
    }
    g.fillStyle = G; g.fillText('TGT  TRQ  NG  NR', 18, 26); g.fillText('100%', 100, 240);
  } else {
    const gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, '#2a2a2a'); gr.addColorStop(1, '#8a8a8a');
    g.fillStyle = gr; g.fillRect(8, 8, 240, 240);
    for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(255,255,255,${rnd() * 0.5})`; g.fillRect(rnd() * 240, 120 + rnd() * 120, 6 + rnd() * 30, 4 + rnd() * 30); }
    g.strokeStyle = '#fff'; g.lineWidth = 2; g.strokeRect(108, 108, 40, 40); g.fillStyle = '#fff'; g.fillText('FLIR WHT', 14, 30);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function rotorDiscTex(blades) {
  const S = 512, c = mk(S, S), g = c.getContext('2d'), img = g.createImageData(S, S), d = img.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (x + 0.5) / S * 2 - 1, dy = (y + 0.5) / S * 2 - 1, r = Math.hypot(dx, dy);
    const i = (y * S + x) * 4;
    if (r > 1 || r < 0.07) { d[i + 3] = 0; continue; }
    const a = Math.atan2(dy, dx), f = ((a / (2 * Math.PI) * blades) % 1 + 1) % 1;
    const trail = Math.exp(-f * 4) * 0.36 + 0.08;
    const edge = (1 - THREE.MathUtils.smoothstep(r, 0.96, 1)) * THREE.MathUtils.smoothstep(r, 0.07, 0.16);
    const tip = r > 0.91 && r < 0.95 ? 0.18 * (0.4 + Math.exp(-f * 3)) : 0;
    d[i] = d[i + 1] = d[i + 2] = 200 + tip * 300; d[i + 3] = Math.min(255, (trail + tip) * edge * 255);
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------- crew
/** A seated or standing aircrewman: flight suit, survival vest, HGU-56 helmet with visor, boom mic and NVG mount. */
export function makeCrewman(mats, { pose = 'seated' } = {}) {
  const root = new THREE.Group();
  const add = (geo, mat, parent, x, y, z, rx = 0, ry = 0, rz = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = true; parent.add(m); return m; };
  const hips = new THREE.Group(); root.add(hips);
  hips.position.y = 0.5;
  const torso = new THREE.Group(); hips.add(torso);
  add(new THREE.CapsuleGeometry(0.17, 0.36, 4, 10), mats.suit, torso, 0, 0.3, 0);
  add(new THREE.BoxGeometry(0.4, 0.4, 0.27), mats.vest, torso, 0, 0.34, 0);
  add(new THREE.BoxGeometry(0.12, 0.1, 0.06), mats.vest, torso, -0.1, 0.22, -0.15);
  add(new THREE.BoxGeometry(0.12, 0.1, 0.06), mats.vest, torso, 0.1, 0.22, -0.15);
  const neck = new THREE.Group(); neck.position.y = 0.62; torso.add(neck);
  const head = new THREE.Group(); head.position.y = 0.12; neck.add(head);
  add(new THREE.SphereGeometry(0.1, 12, 10), mats.skin, head, 0, -0.02, -0.01);
  const helm = add(new THREE.SphereGeometry(0.145, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), mats.helmet, head, 0, 0.0, 0.01);
  helm.scale.set(1, 1.05, 1.12);
  add(new THREE.SphereGeometry(0.15, 16, 8, Math.PI * 1.12, Math.PI * 0.76, Math.PI * 0.3, Math.PI * 0.28), mats.visor, head, 0, 0.0, 0.0);
  add(new THREE.BoxGeometry(0.06, 0.05, 0.04), mats.dark, head, 0, 0.1, -0.15); // NVG mount
  add(new THREE.CylinderGeometry(0.008, 0.008, 0.16, 5), mats.dark, head, 0.08, -0.08, -0.08, 1.2, 0, 0.4); // boom mic
  const arms = [];
  for (const s of [-1, 1]) {
    const sh = new THREE.Group(); sh.position.set(s * 0.22, 0.52, 0); torso.add(sh);
    add(new THREE.CapsuleGeometry(0.055, 0.24, 4, 8), mats.suit, sh, 0, -0.15, 0);
    const el = new THREE.Group(); el.position.y = -0.3; sh.add(el);
    add(new THREE.CapsuleGeometry(0.05, 0.22, 4, 8), mats.suit, el, 0, -0.13, 0);
    add(new THREE.SphereGeometry(0.05, 8, 6), mats.glove, el, 0, -0.29, 0);
    arms.push({ sh, el });
  }
  for (const s of [-1, 1]) {
    const hp = new THREE.Group(); hp.position.set(s * 0.1, 0, 0); hips.add(hp);
    const thigh = add(new THREE.CapsuleGeometry(0.075, 0.34, 4, 8), mats.suit, hp, 0, -0.2, 0);
    const knee = new THREE.Group(); knee.position.y = -0.42; hp.add(knee);
    add(new THREE.CapsuleGeometry(0.065, 0.34, 4, 8), mats.suit, knee, 0, -0.2, 0);
    add(new THREE.BoxGeometry(0.11, 0.09, 0.26), mats.dark, knee, 0, -0.44, -0.05);
    if (pose === 'seated') { hp.rotation.x = Math.PI / 2 - 0.1; knee.rotation.x = -(Math.PI / 2 - 0.15); }
    void thigh;
  }
  return { root, torso, head, neck, arms };
}

// ---------------------------------------------------------------- the aircraft
export function buildHeliModel(ctx) {
  const g = new THREE.Group();
  const liv = buildLivery();
  const P = (m, key, wet = 1) => patchMaterial(m, { key, wet });
  const M = {
    skin: P(new THREE.MeshStandardMaterial({ map: liv.map, normalMap: liv.normalMap, roughnessMap: liv.roughnessMap, roughness: 0.78, metalness: 0.18, side: THREE.DoubleSide }), 'heliSkin'),
    paint: P(new THREE.MeshStandardMaterial({ color: 0x1e211f, roughness: 0.72, metalness: 0.22 }), 'heliPaint'),
    dark: P(new THREE.MeshStandardMaterial({ color: 0x1a1c1d, roughness: 0.5, metalness: 0.65 }), 'heliDark'),
    steel: P(new THREE.MeshStandardMaterial({ color: 0x6a6e70, roughness: 0.35, metalness: 0.9 }), 'heliSteel'),
    soot: P(new THREE.MeshStandardMaterial({ color: 0x141210, roughness: 0.95, metalness: 0.3, side: THREE.DoubleSide }), 'heliSoot'),
    blade: P(new THREE.MeshStandardMaterial({ color: 0x202224, roughness: 0.55, metalness: 0.35, side: THREE.DoubleSide }), 'heliBlade'),
    tip: P(new THREE.MeshStandardMaterial({ color: 0x8a8a7c, roughness: 0.4, metalness: 0.7 }), 'heliTip'),
    rubber: P(new THREE.MeshStandardMaterial({ color: 0x0f0f0f, roughness: 0.92, metalness: 0 }), 'heliRubber'),
    glass: P(new THREE.MeshStandardMaterial({ color: 0x1a2a30, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.32, depthWrite: false, envMapIntensity: 2.2, side: THREE.DoubleSide }), 'heliGlass', 0.6),
    lining: P(new THREE.MeshStandardMaterial({ map: quiltTex(), roughness: 0.92, metalness: 0, color: 0xa9ada2 }), 'heliLining', 0),
    floor: P(new THREE.MeshStandardMaterial({ color: 0x2c2e2a, roughness: 0.8, metalness: 0.5 }), 'heliFloor', 0),
    seat: P(new THREE.MeshStandardMaterial({ color: 0x4f5240, roughness: 0.92, metalness: 0 }), 'heliSeat', 0), // olive nylon troop-seat webbing
    strap: P(new THREE.MeshStandardMaterial({ color: 0x6e6a58, roughness: 0.85, metalness: 0 }), 'heliStrap', 0),
    bag: P(new THREE.MeshStandardMaterial({ color: 0x4a4c34, roughness: 0.9, metalness: 0 }), 'heliBag', 0),
    panel: P(new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.7, metalness: 0.3 }), 'heliPanel', 0),
    suit: P(new THREE.MeshStandardMaterial({ color: 0x5f5c46, roughness: 0.92, metalness: 0 }), 'crewSuit', 0.5),
    vest: P(new THREE.MeshStandardMaterial({ color: 0x48492f, roughness: 0.9, metalness: 0 }), 'crewVest', 0.5),
    helmet: P(new THREE.MeshStandardMaterial({ color: 0x40433a, roughness: 0.55, metalness: 0.1 }), 'crewHelm', 0.5),
    visor: P(new THREE.MeshStandardMaterial({ color: 0x080a0c, roughness: 0.05, metalness: 0.6, envMapIntensity: 2 }), 'crewVisor', 0.5),
    skin2: P(new THREE.MeshStandardMaterial({ color: 0x8a6a55, roughness: 0.7, metalness: 0 }), 'crewSkin', 0.5),
    glove: P(new THREE.MeshStandardMaterial({ color: 0x3a3426, roughness: 0.9, metalness: 0 }), 'crewGlove', 0.5),
    redLamp: new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 0.35, 0.2) }), // exterior anti-collision beacons only
    cabinLamp: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.35, 0.9, 0.75) }), // NVG-compatible blue-green
    whiteLamp: new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 3.8, 3.4) }),
    slime: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.1, 0.75, 0.22) }),
  };
  M.skin.name = 'heliSkin';
  const meshes = [];
  const add = (geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, parent = g) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
    m.castShadow = mat !== M.glass; m.receiveShadow = true; parent.add(m); meshes.push(m); return m;
  };
  const both = fn => { fn(-1); fn(1); };
  // the spinning rotor reads as a lit, translucent blur, picking up the sky like the real thing
  const discTex = rotorDiscTex(4);
  const discMat = grey => P(new THREE.MeshStandardMaterial({ map: discTex, color: new THREE.Color(grey, grey, grey * 1.04), transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: 0, roughness: 0.55, metalness: 0.2 }), 'heliDisc', 0);

  // ---- shell, glazing, lining
  add(loft({ keep: (x, y, z) => !isOpen(x, y, z) }), M.skin);
  add(loft({ keep: isGlass, scale: 0.995 }), M.glass);
  add(loft({ z0: -5.0, z1: 1.9, scale: 0.955, inward: true, keep: (x, y, z) => !isOpen(x, y, z) && y > 0.84 }), M.lining);
  // door frames: posts and sills join the skin to the lining so no opening shows a paper-thin edge
  const frame = (side, za, zb, ya, yb, t = 0.06) => {
    const zm = (za + zb) / 2;
    const xAt = (y, z) => { const s = sectionAt(z); return side * s.w * Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, Math.abs((y - s.y) / s.h)), s.n)), 1 / s.n); };
    const xm = xAt((ya + yb) / 2, zm) - side * 0.03;
    add(new THREE.BoxGeometry(0.07, yb - ya + t, t), M.dark, xm, (ya + yb) / 2, za);
    add(new THREE.BoxGeometry(0.07, yb - ya + t, t), M.dark, xm, (ya + yb) / 2, zb);
    add(new THREE.BoxGeometry(0.07, t, zb - za), M.dark, xAt(yb, zm) - side * 0.03, yb, zm);
    add(new THREE.BoxGeometry(0.07, t, zb - za), M.dark, xAt(ya, zm) - side * 0.03, ya, zm);
  };
  both(s => { frame(s, -1.95, 0.05, 0.62, 2.17, 0.08); frame(s, -2.78, -2.12, 1.43, 2.11); frame(s, -4.3, -3.0, 1.5, 2.27, 0.05); });
  // windshield frame: centre post, side posts, the brow
  add(new THREE.BoxGeometry(0.06, 0.06, 1.55), M.dark, 0, 2.05, -4.47, -0.42, 0, 0); // centre post
  add(new THREE.BoxGeometry(1.7, 0.07, 0.07), M.dark, 0, 2.36, -3.8); // brow
  both(s => {
    add(new THREE.BoxGeometry(0.05, 0.85, 0.06), M.dark, s * 0.9, 1.98, -4.5, -0.5, 0, s * 0.3); // side posts
    // windshield wipers, parked
    add(new THREE.BoxGeometry(0.02, 0.015, 0.62), M.dark, s * 0.42, 1.88, -4.86, -0.75, s * 0.35, 0);
  });
  // sliding cabin doors, slid back along their rails, each with a window
  both(s => {
    const door = new THREE.Group(); door.position.set(s * 1.235, 1.4, 1.08); g.add(door);
    add(new THREE.BoxGeometry(0.05, 1.55, 2.0), M.paint, 0, 0, 0, 0, 0, 0, door);
    for (const wz of [-0.55, 0.2]) add(new THREE.BoxGeometry(0.06, 0.5, 0.56), M.glass, 0, 0.32, wz, 0, 0, 0, door); // the door's two windows
    add(new THREE.BoxGeometry(0.07, 0.05, 2.1), M.dark, 0, 0.8, 0, 0, 0, 0, door); // upper rail
    add(new THREE.BoxGeometry(0.07, 0.05, 2.1), M.dark, 0, -0.8, 0, 0, 0, 0, door); // lower rail
    add(new THREE.BoxGeometry(0.04, 0.08, 0.2), M.steel, s * 0.04, 0, -0.85, 0, 0, 0, door); // handle
    // step and grab handles under and beside the door opening
    add(new THREE.BoxGeometry(0.28, 0.04, 0.5), M.steel, s * 1.28, 0.42, -0.95);
    add(new THREE.CylinderGeometry(0.015, 0.015, 0.6, 6), M.steel, s * 1.17, 1.45, -2.0);
  });

  // ---- upper deck: transmission fairing, engines, exhaust suppressors, mast
  add(loft({ secs: [
    { z: -3.05, y: 2.36, w: 0.2, h: 0.05, n: 2.5 }, { z: -2.7, y: 2.42, w: 0.72, h: 0.22, n: 3 }, { z: -1.6, y: 2.5, w: 0.82, h: 0.36, n: 3.5 },
    { z: 0.8, y: 2.5, w: 0.82, h: 0.36, n: 3.5 }, { z: 2.2, y: 2.36, w: 0.55, h: 0.22, n: 3 }, { z: 2.9, y: 2.12, w: 0.2, h: 0.08, n: 2.5 },
  ], seg: 40, dz: 0.12, uvZ: [-3.05, 2.9] }), M.paint);
  both(s => {
    add(loft({ secs: [
      { z: -2.35, y: 2.72, w: 0.2, h: 0.2, n: 2 }, { z: -2.1, y: 2.72, w: 0.34, h: 0.34, n: 2.2 }, { z: 0.6, y: 2.72, w: 0.36, h: 0.36, n: 2.4 },
      { z: 1.3, y: 2.72, w: 0.3, h: 0.3, n: 2.2 },
    ], seg: 32, uvZ: [-2.35, 1.3] }), M.paint, s * 0.72, 0, 0);
    add(new THREE.CircleGeometry(0.22, 20), M.dark, s * 0.72, 2.72, -2.36, 0, Math.PI, 0);
    add(new THREE.TorusGeometry(0.23, 0.025, 6, 20), M.steel, s * 0.72, 2.72, -2.35); // engine inlet with its FOD screen
    // IR-suppressing exhaust ducts: short, turned outboard and up, away from the tail boom
    const duct = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.21, 0.75, 14, 1, true), M.soot);
    duct.position.set(s * 0.98, 2.78, 1.45);
    duct.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(s * 0.75, 0.3, 0.6).normalize());
    duct.castShadow = true; g.add(duct); meshes.push(duct);
  });
  // the "doghouse" and rotor mast
  add(new THREE.CylinderGeometry(0.42, 0.62, 0.42, 16), M.paint, 0, 2.98, -0.9);
  add(new THREE.CylinderGeometry(0.15, 0.17, 0.62, 12), M.steel, 0, 3.42, -0.9);
  add(new THREE.CylinderGeometry(0.3, 0.3, 0.06, 18), M.steel, 0, 3.24, -0.9); // swashplate
  // anti-collision beacon, IR formation strips ("slime lights"), nav lights
  const beacon = add(new THREE.SphereGeometry(0.07, 10, 8), M.redLamp, 0, 4.12, 9.35); // top of the pylon
  const belly = add(new THREE.SphereGeometry(0.06, 10, 8), M.redLamp, 0, 0.5, -1.0);
  both(s => {
    add(new THREE.BoxGeometry(0.02, 0.05, 0.8), M.slime, s * 1.13, 1.75, -3.65, 0, s * 0.05, 0);
    add(new THREE.BoxGeometry(0.02, 0.05, 1.2), M.slime, s * 0.42, 1.42, 4.6);
  });
  const navR = add(new THREE.SphereGeometry(0.05, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 0.2, 0.15) }), -1.22, 1.05, -2.6);
  const navG = add(new THREE.SphereGeometry(0.05, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 6, 0.6) }), 1.22, 1.05, -2.6);
  void navR; void navG;

  // ---- nose: the MH-60M's stacked sensor turrets (a ball on the nose cone, the FLIR turret hung beneath
  // it), pitot tubes, wire-strike cutters above and below the cockpit, landing / search lights
  add(new THREE.SphereGeometry(0.17, 16, 12), M.dark, 0, 1.1, -5.58);
  add(new THREE.CylinderGeometry(0.06, 0.08, 0.16, 10), M.dark, 0, 0.84, -5.38);
  add(new THREE.SphereGeometry(0.21, 18, 14), M.dark, 0, 0.66, -5.36);
  add(new THREE.CircleGeometry(0.085, 14), M.glass, 0, 0.66, -5.575, 0, Math.PI, 0);
  add(new THREE.CircleGeometry(0.04, 10), M.glass, 0.1, 0.6, -5.56, 0, Math.PI, 0);
  both(s => add(new THREE.CylinderGeometry(0.012, 0.012, 0.55, 6), M.steel, s * 0.3, 1.58, -5.25, Math.PI / 2 - 0.2, 0, 0));
  add(new THREE.BoxGeometry(0.03, 0.4, 0.32), M.steel, 0, 2.55, -3.75, -0.6, 0, 0);
  add(new THREE.BoxGeometry(0.03, 0.3, 0.3), M.steel, 0, 0.45, -3.4, 0.6, 0, 0);
  add(new THREE.CylinderGeometry(0.13, 0.11, 0.12, 14), M.dark, 0, 0.55, -4.2);
  const lamp = add(new THREE.CircleGeometry(0.1, 14), M.whiteLamp, 0, 0.49, -4.2, Math.PI / 2, 0, 0);
  // antennas: whips on the cabin roof and tail cone, blades on the belly
  add(new THREE.CylinderGeometry(0.006, 0.01, 1.1, 5), M.dark, -0.5, 2.85, 1.9, -0.35, 0, 0);
  add(new THREE.CylinderGeometry(0.006, 0.01, 0.9, 5), M.dark, 0, 2.05, 5.2, -0.5, 0, 0);
  for (const z of [-1.2, 0.6]) add(new THREE.BoxGeometry(0.02, 0.18, 0.3), M.dark, 0, 0.46, z);

  // air-refuelling probe: long and straight, from the starboard nose out past the rotor disc
  // (retracted: its nozzle sits about a metre ahead of the nose, as on the ramp and in transit)
  add(new THREE.CylinderGeometry(0.075, 0.085, 3.6, 12), M.paint, 1.02, 1.0, -4.65, Math.PI / 2 - 0.03, 0, 0.06);
  add(new THREE.CylinderGeometry(0.1, 0.075, 0.28, 12), M.dark, 0.92, 1.05, -6.55, Math.PI / 2 - 0.03, 0, 0.06); // nozzle
  add(new THREE.BoxGeometry(0.22, 0.32, 0.9), M.paint, 1.12, 0.98, -2.95); // telescoping housing on the cabin side
  add(new THREE.CylinderGeometry(0.025, 0.025, 0.5, 6), M.dark, 1.05, 0.82, -4.4, 0.4, 0, 0.3); // brace

  // ---- landing gear: main gear with drag beams and shock struts, tail wheel
  both(s => {
    add(new THREE.CylinderGeometry(0.38, 0.38, 0.24, 22), M.rubber, s * 1.38, 0.38, -2.1, 0, 0, Math.PI / 2);
    add(new THREE.CylinderGeometry(0.2, 0.2, 0.26, 14), M.dark, s * 1.38, 0.38, -2.1, 0, 0, Math.PI / 2);
    add(new THREE.CylinderGeometry(0.06, 0.06, 0.95, 8), M.dark, s * 1.12, 0.58, -2.2, 0.15, 0, s * 1.1); // drag beam
    add(new THREE.CylinderGeometry(0.075, 0.075, 0.9, 8), M.steel, s * 1.3, 0.92, -2.15, 0, 0, -s * 0.18); // shock strut
    add(new THREE.BoxGeometry(0.3, 0.25, 0.5), M.paint, s * 1.18, 1.25, -2.15); // strut fairing
  });
  add(new THREE.CylinderGeometry(0.2, 0.2, 0.14, 16), M.rubber, 0, 0.2, 6.75, 0, 0, Math.PI / 2);
  add(new THREE.CylinderGeometry(0.045, 0.055, 0.85, 8), M.dark, 0, 0.6, 6.62, 0.3, 0, 0);
  add(new THREE.BoxGeometry(0.12, 0.08, 0.5), M.dark, 0, 0.98, 6.45, 0.2, 0, 0);

  // ---- tail: swept pylon, stabilator, canted tail rotor
  const fin = new THREE.Shape();
  fin.moveTo(6.3, 1.62); fin.quadraticCurveTo(7.4, 1.75, 7.9, 2.3); fin.lineTo(9.05, 4.08); fin.lineTo(9.6, 4.1); fin.lineTo(9.85, 3.7); fin.lineTo(8.75, 1.28); fin.lineTo(7.6, 1.08); fin.lineTo(6.3, 1.4);
  const finGeo = new THREE.ExtrudeGeometry(fin, { depth: 0.18, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.04, bevelSegments: 2 });
  finGeo.translate(0, 0, -0.09);
  add(finGeo, M.paint, 0, 0, 0, 0, -Math.PI / 2, 0); // shape x runs along +z, the extrusion across x
  // stabilator
  const stab = new THREE.Shape(); stab.moveTo(-2.2, 0); stab.lineTo(2.2, 0); stab.lineTo(2.2, 1.0); stab.lineTo(-2.2, 1.0);
  const stabGeo = new THREE.ExtrudeGeometry(stab, { depth: 0.06, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2 });
  add(stabGeo, M.paint, 0, 1.32, 8.55, Math.PI / 2, 0, 0);
  const tailHub = new THREE.Group(); tailHub.position.set(0.3, 3.6, 9.15); tailHub.rotation.z = -0.35; // canted 20 degrees g.add(tailHub);
  const tailRotor = new THREE.Group(); tailHub.add(tailRotor);
  add(new THREE.CylinderGeometry(0.1, 0.1, 0.22, 10), M.dark, 0, 0, 0, 0, 0, Math.PI / 2, tailHub);
  const tailBlades = [];
  for (let i = 0; i < 4; i++) {
    const piv = new THREE.Group(); piv.rotation.x = i * Math.PI / 2 + (i % 2) * 0.25; tailRotor.add(piv);
    tailBlades.push(add(new THREE.BoxGeometry(0.03, 1.6, 0.24), M.blade, 0.12, 0.85, 0, 0, 0, 0, piv));
  }
  const tailDisc = add(new THREE.CircleGeometry(1.68, 40), discMat(0.5), 0.13, 0, 0, 0, Math.PI / 2, 0, tailHub);

  // ---- main rotor: hub, bifilar absorber, four swept-tip blades with droop and cone, and a blur disc
  const rotor = new THREE.Group(); rotor.position.set(0, 3.78, -0.9); g.add(rotor);
  add(new THREE.CylinderGeometry(0.3, 0.32, 0.2, 16), M.steel, 0, 0, 0, 0, 0, 0, rotor);
  add(new THREE.CylinderGeometry(0.07, 0.07, 0.3, 8), M.dark, 0, 0.22, 0, 0, 0, 0, rotor);
  for (let i = 0; i < 4; i++) { // bifilar: four arms with pendulum weights
    const a = i * Math.PI / 2 + Math.PI / 4;
    add(new THREE.BoxGeometry(0.42, 0.04, 0.06), M.dark, Math.cos(a) * 0.2, 0.34, -Math.sin(a) * 0.2, 0, a, 0, rotor);
    add(new THREE.CylinderGeometry(0.06, 0.06, 0.1, 10), M.steel, Math.cos(a) * 0.42, 0.34, -Math.sin(a) * 0.42, 0, 0, 0, rotor);
  }
  const L = 7.6, bladeGeo = new THREE.BoxGeometry(L, 0.06, 0.53, 24, 1, 1);
  { // radial along +x from the cuff; tip swept 20 deg aft, a little twist and a thinner trailing edge
    const p = bladeGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i) + L / 2, y = p.getY(i), z = p.getZ(i);
      const tipK = Math.max(0, x - (L - 0.55));
      z += tipK * 0.36; if (tipK > 0) z = THREE.MathUtils.lerp(z, 0.12, tipK / 0.55 * 0.5);
      if (z > 0.1) y *= 0.45; // trailing edge
      y += z * -0.05 * (1 - x / L); // washout
      p.setXYZ(i, x + 0.55, y, z);
    }
    bladeGeo.computeVertexNormals();
  }
  const blades = [];
  for (let i = 0; i < 4; i++) {
    const piv = new THREE.Group(); piv.rotation.y = i * Math.PI / 2; rotor.add(piv);
    const flap = new THREE.Group(); piv.add(flap);
    add(new THREE.BoxGeometry(0.6, 0.12, 0.2), M.steel, 0.4, 0, 0, 0, 0, 0, flap); // grip / cuff
    add(bladeGeo, M.blade, 0, 0, 0, 0, 0, 0, flap);
    add(new THREE.BoxGeometry(0.4, 0.065, 0.54), M.tip, 0.55 + L - 0.5, 0, 0.2, 0, 0, 0, flap);
    blades.push(flap);
  }
  const disc = add(new THREE.CircleGeometry(8.2, 72), discMat(0.42), 0, 0.02, 0, -Math.PI / 2, 0, 0, rotor);
  disc.castShadow = false;

  // ---- cabin interior
  add(new THREE.BoxGeometry(2.22, 0.06, 6.6), M.floor, 0, 0.83, -1.65);
  for (let z = -1.6; z < 1.6; z += 0.4) add(new THREE.BoxGeometry(2.1, 0.012, 0.03), M.steel, 0, 0.865, z); // tie-down tracks
  for (let z = -2.6; z <= 1.6; z += 0.55) { // ceiling ribs
    add(new THREE.BoxGeometry(2.0, 0.06, 0.06), M.dark, 0, 2.26, z);
  }
  add(new THREE.CylinderGeometry(0.03, 0.03, 4.4, 6), M.dark, 0.45, 2.22, -0.5, Math.PI / 2, 0, 0); // cable bundles
  add(new THREE.CylinderGeometry(0.025, 0.025, 4.4, 6), new THREE.MeshStandardMaterial({ color: 0x6a5a20 }), -0.45, 2.22, -0.5, Math.PI / 2, 0, 0);
  // rear bulkhead + troop seats facing forward
  const bulk = new THREE.Shape(); { const s = sectionAt(1.6); for (let j = 0; j <= 48; j++) { const th = Math.PI + 2 * Math.PI * j / 48; const x = s.w * 0.95 * sp(Math.sin(th), s.n), y = s.y + s.h * 0.95 * sp(Math.cos(th), s.n); j ? bulk.lineTo(x, y) : bulk.moveTo(x, y); } }
  add(new THREE.ShapeGeometry(bulk, 4), M.lining, 0, 0, 1.6, 0, Math.PI, 0);
  const seats = [];
  for (const sx of [-0.78, -0.26, 0.26, 0.78]) {
    add(new THREE.BoxGeometry(0.46, 0.05, 0.42), M.seat, sx, 1.27, 1.32);
    add(new THREE.BoxGeometry(0.46, 0.62, 0.04), M.seat, sx, 1.62, 1.55);
    add(new THREE.CylinderGeometry(0.015, 0.015, 0.45, 6), M.steel, sx - 0.22, 1.05, 1.18);
    add(new THREE.CylinderGeometry(0.015, 0.015, 0.45, 6), M.steel, sx + 0.22, 1.05, 1.18);
    for (const k of [-1, 1]) add(new THREE.BoxGeometry(0.04, 0.6, 0.012), M.strap, sx + k * 0.1, 1.6, 1.52);
    seats.push(new THREE.Vector3(sx, 1.29, 1.3));
  }
  // forward-facing gunner seats and a litter rack along the left wall, medical bags
  both(s => { // gunner seats, facing out of the gunner windows
    add(new THREE.BoxGeometry(0.4, 0.05, 0.42), M.seat, s * 0.62, 1.26, -2.45);
    add(new THREE.BoxGeometry(0.04, 0.55, 0.42), M.seat, s * 0.4, 1.55, -2.45);
  });
  // centre-facing-out troop seats, back to back down the middle of the cabin, looking out of both doors
  const outSeats = [];
  both(s => {
    for (const z of [-1.5, -0.95, -0.4]) {
      add(new THREE.BoxGeometry(0.42, 0.05, 0.46), M.seat, s * 0.3, 1.27, z);
      add(new THREE.BoxGeometry(0.04, 0.6, 0.46), M.seat, s * 0.08, 1.6, z);
      add(new THREE.CylinderGeometry(0.015, 0.015, 0.42, 6), M.steel, s * 0.48, 1.05, z);
      for (const k of [-1, 1]) add(new THREE.BoxGeometry(0.012, 0.58, 0.04), M.strap, s * 0.105, 1.6, z + k * 0.1);
    }
    outSeats.push(new THREE.Vector3(s * 0.32, 1.29, -0.95));
  });
  add(new THREE.BoxGeometry(0.06, 0.9, 1.6), M.dark, 0, 1.55, -0.95); // seat-back frame
  // kit bags, ammo cans and the fast-rope coiled by the rear bench
  for (const [x, z] of [[-0.75, 0.6], [0.62, 0.9], [-0.2, 1.0]]) add(new THREE.BoxGeometry(0.42, 0.24, 0.3), M.bag, x, 0.98, z);
  for (const x of [0.2, 0.45]) add(new THREE.BoxGeometry(0.2, 0.18, 0.32), M.paint, x, 0.95, 0.75);
  add(new THREE.TorusGeometry(0.22, 0.07, 8, 18), new THREE.MeshStandardMaterial({ color: 0x2a2a24, roughness: 0.95 }), -0.6, 0.93, 1.1, Math.PI / 2, 0, 0);
  add(new THREE.CylinderGeometry(0.07, 0.07, 0.42, 10), new THREE.MeshStandardMaterial({ color: 0x8a1a12, roughness: 0.5 }), 0.98, 1.1, 1.3); // extinguisher (the one red thing aboard)
  add(new THREE.BoxGeometry(0.3, 0.22, 0.12), M.panel, -0.95, 1.85, 0.6); // cabin comms / mission display
  add(new THREE.PlaneGeometry(0.24, 0.15), new THREE.MeshBasicMaterial({ map: mfdTex('map') }), -0.88, 1.86, 0.6, 0, Math.PI / 2, 0);
  // cabin dome lamps: dim, NVG-compatible blue-green
  const domes = [add(new THREE.BoxGeometry(0.16, 0.03, 0.08), M.cabinLamp, 0, 2.24, -0.4), add(new THREE.BoxGeometry(0.16, 0.03, 0.08), M.cabinLamp, 0, 2.24, 1.1)];
  const cabinLight = new THREE.PointLight(0x9fd8c4, 0, 4.5, 1.6); cabinLight.position.set(0, 2.05, -0.2); g.add(cabinLight);

  // ---- cockpit: pilot seats, instrument panel with MFDs, glareshield, consoles, controls
  add(new THREE.BoxGeometry(1.8, 0.5, 0.25), M.panel, 0, 1.6, -4.6, -0.25, 0, 0);
  add(new THREE.BoxGeometry(1.85, 0.06, 0.4), M.panel, 0, 1.88, -4.57);
  ['adi', 'map', 'eng', 'flir'].forEach((k, i) => add(new THREE.PlaneGeometry(0.28, 0.28), new THREE.MeshBasicMaterial({ map: mfdTex(k), toneMapped: true }), -0.6 + i * 0.4, 1.62, -4.46, -0.25, 0, 0));
  add(new THREE.BoxGeometry(0.36, 0.42, 0.8), M.panel, 0, 1.1, -3.95);
  add(new THREE.BoxGeometry(0.7, 0.08, 0.7), M.panel, 0, 2.3, -3.6);
  both(s => {
    add(new THREE.BoxGeometry(0.55, 0.1, 0.55), M.dark, s * 0.6, 1.38, -3.57);
    add(new THREE.BoxGeometry(0.55, 0.8, 0.12), M.dark, s * 0.6, 1.62, -3.27, 0.12, 0, 0);
    add(new THREE.CylinderGeometry(0.018, 0.022, 0.55, 6), M.dark, s * 0.6, 1.15, -4.02, -0.15, 0, 0); // cyclic
    add(new THREE.CylinderGeometry(0.02, 0.02, 0.55, 6), M.dark, s * 0.32, 1.12, -3.62, 0.9, 0, 0); // collective
  });
  // pilots and crew chief
  const crewMats = { suit: M.suit, vest: M.vest, helmet: M.helmet, visor: M.visor, skin: M.skin2, dark: M.dark, glove: M.glove };
  const pilots = [-1, 1].map(s => {
    const p = makeCrewman(crewMats, { pose: 'seated' });
    p.root.position.set(s * 0.6, 0.95, -3.55); g.add(p.root);
    p.arms[0].sh.rotation.x = 0.9; p.arms[0].el.rotation.x = 0.6; p.arms[1].sh.rotation.x = 0.7; p.arms[1].el.rotation.x = 0.9;
    p.root.traverse(o => { if (o.isMesh) meshes.push(o); });
    return p;
  });
  const chief = makeCrewman(crewMats, { pose: 'seated' });
  chief.root.position.set(0.66, 0.8, -2.45); chief.root.rotation.y = -Math.PI / 2; g.add(chief.root);
  chief.root.traverse(o => { if (o.isMesh) meshes.push(o); });

  // ---- M134 miniguns on pintle mounts in the gunner windows: six-barrel cluster, motor housing, feed chute
  const guns = [];
  both(s => {
    const mount = new THREE.Group(); mount.position.set(s * 1.12, 1.42, -2.45); g.add(mount);
    add(new THREE.CylinderGeometry(0.025, 0.025, 0.45, 8), M.dark, 0, -0.22, 0, 0, 0, 0, mount);
    const gun = new THREE.Group(); mount.add(gun); gun.rotation.y = s > 0 ? -Math.PI / 2 : Math.PI / 2;
    add(new THREE.CylinderGeometry(0.075, 0.075, 0.34, 14), M.dark, 0, 0.05, -0.02, Math.PI / 2, 0, 0, gun); // receiver
    add(new THREE.BoxGeometry(0.1, 0.1, 0.18), M.dark, 0.08, 0.02, 0.08, 0, 0, 0, gun); // drive motor
    add(new THREE.BoxGeometry(0.2, 0.05, 0.05), M.dark, 0, -0.06, 0.22, 0, 0, 0, gun); // spade grips
    for (const k of [-1, 1]) add(new THREE.CylinderGeometry(0.016, 0.016, 0.14, 6), M.rubber, k * 0.1, -0.02, 0.24, 0, 0, 0, gun);
    const barrels = new THREE.Group(); barrels.position.set(0, 0.05, -0.2); gun.add(barrels);
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; add(new THREE.CylinderGeometry(0.011, 0.011, 0.56, 6), M.dark, Math.cos(a) * 0.035, Math.sin(a) * 0.035, -0.28, Math.PI / 2, 0, 0, barrels); }
    for (const z of [-0.12, -0.5]) add(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 12), M.dark, 0, 0, z, Math.PI / 2, 0, 0, barrels); // barrel clamps
    add(new THREE.CylinderGeometry(0.03, 0.03, 0.5, 8), M.bag, s * -0.12, -0.12, 0.05, 0.9, 0, 0, gun); // flexible feed chute
    add(new THREE.BoxGeometry(0.3, 0.26, 0.36), M.paint, -s * 0.0, -0.5, 0.35, 0, 0, 0, mount); // ammo can
    const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0.05, -0.8); gun.add(muzzle);
    guns.push({ side: s, mount, gun, muzzle, barrels });
  });

  return {
    group: g, meshes, rotor, blades, disc, tailRotor, tailBlades, tailDisc, beacon, belly, lamp, cabinLight, domes, pilots, chief, guns, seats, outSeats,
    // where boarding happens and where Wraith ends up sitting (local space)
    doors: [-1, 1].map(s => ({ side: s, outside: new THREE.Vector3(s * 2.3, 0, -0.95), sill: new THREE.Vector3(s * 1.05, 0.88, -0.95) })),
  };
}
