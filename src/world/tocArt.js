// Canvas art for the Forward Outpost's tactical operations centre (TOC): a laminated topographic map of the real
// valley (contoured from the terrain itself), the comm-plan whiteboard, stencilled signs, keyboard and equipment
// faces, plus the live screens (relay terminal, ISR feed, spectrum waterfall, tactical chat, rack activity LEDs).
import * as THREE from 'three';
import { SITES } from './layout.js';

const HAND = '"Bradley Hand", "Segoe Print", "Chalkboard SE", "Comic Sans MS", cursive';
const MONO = 'Menlo, Consolas, "DejaVu Sans Mono", monospace';
const STENCIL = '"Stencil", "Stencil Std", Impact, "Arial Black", sans-serif';
const SANS = '"Helvetica Neue", Arial, sans-serif';

const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
export function canvasTex(c, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
}
// seeded jitter so the hand-drawn marks are the same every load
let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const jit = a => (rnd() - 0.5) * 2 * a;

// a hand-drawn stroke through points (grease pencil / marker): wobbles, varies pressure
function handLine(g, pts, color, width, wobble = 1.2) {
  g.strokeStyle = color; g.lineCap = 'round'; g.lineJoin = 'round';
  for (let pass = 0; pass < 2; pass++) {
    g.globalAlpha = pass ? 0.35 : 0.9; g.lineWidth = width * (pass ? 1.6 : 1);
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x + jit(wobble), y + jit(wobble)) : g.moveTo(x + jit(wobble), y + jit(wobble))));
    g.stroke();
  }
  g.globalAlpha = 1;
}
function handText(g, text, x, y, size, color, rot = 0) {
  g.save(); g.translate(x, y); g.rotate(rot + jit(0.015));
  g.font = `${size}px ${HAND}`; g.fillStyle = color; g.globalAlpha = 0.92;
  // marker ink pools at stroke ends: draw twice, slightly offset
  g.fillText(text, 0, 0); g.globalAlpha = 0.25; g.fillText(text, 0.8, 0.6);
  g.restore(); g.globalAlpha = 1;
}
function arrowHead(g, x, y, ang, s, color, w) {
  handLine(g, [[x - Math.cos(ang - 0.45) * s, y - Math.sin(ang - 0.45) * s], [x, y], [x - Math.cos(ang + 0.45) * s, y - Math.sin(ang + 0.45) * s]], color, w, 0.6);
}

// ------------------------------------------------------------------------------------------------------------------
// Topographic map of the valley: 4 m contours (20 m index contours), relief shading, vegetation tint, creek, road and
// trails, an MGRS-style 50 m grid, NATO symbols and grease-pencil planning marks. Returns the 1024 map canvas too,
// so the ISR screen can reuse it.
export function drawTopoMap(terrain, sitesExclusion) {
  seed = 4242;
  const N = 512, W = 420, X0 = -210;
  const h = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) h[j * N + i] = terrain.heightAt(X0 + (i + 0.5) / N * W, X0 + (j + 0.5) / N * W);
  const base = canvas(N, N), bg = base.getContext('2d'), im = bg.createImageData(N, N);
  const px = W / N;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i, x = X0 + (i + 0.5) * px, z = X0 + (j + 0.5) * px;
    const hc = h[k], hr = h[j * N + Math.min(N - 1, i + 1)], hd = h[Math.min(N - 1, j + 1) * N + i];
    // contours: band changes against the right or lower neighbour
    const band = Math.floor(hc / 4), idx = Math.floor(hc / 20);
    const line = band !== Math.floor(hr / 4) || band !== Math.floor(hd / 4);
    const iline = idx !== Math.floor(hr / 20) || idx !== Math.floor(hd / 20);
    // hillshade from the NW (cartographic convention)
    const sx = (hr - hc) / px, sz = (hd - hc) / px;
    const shade = Math.max(-0.6, Math.min(0.6, (sx + sz) * -0.35));
    const clearing = sitesExclusion(x, z) || terrain.roadDist(x, z) < 6;
    let r = 232, g = 228, b = 208;                                            // paper
    if (!clearing) { r = 205; g = 222; b = 188; }                             // woodland tint
    r += shade * 40; g += shade * 40; b += shade * 34;
    if (line) { r = 176; g = 128; b = 84; }                                  // brown contour
    if (iline) { r = 132; g = 86; b = 48; }
    const cd = terrain.creekDist(x, z);
    if (cd < 2.6) { r = 92; g = 150; b = 205; if (cd < 1.0) { r = 60; g = 110; b = 190; } }
    const tr = terrain.trailDist ? terrain.trailDist(x, z) : 99;
    if (tr < 0.9 && (Math.floor((x + z) / 3) & 1)) { r = 40; g = 40; b = 38; }
    const rd = terrain.roadDist(x, z);
    if (rd < 3.2) { r = 40; g = 36; b = 30; if (rd < 2.2) { r = 214; g = 106; b = 52; } }
    im.data.set([r, g, b, 255], k * 4);
  }
  bg.putImageData(im, 0, 0);
  const M = canvas(1024, 1024), g = M.getContext('2d');
  g.imageSmoothingEnabled = true; g.drawImage(base, 0, 0, 1024, 1024);
  const toM = (x, z) => [(x - X0) / W * 1024, (z - X0) / W * 1024];
  // grid (50 m) with easting / northing labels
  g.strokeStyle = 'rgba(30,40,70,0.55)'; g.lineWidth = 1.4;
  g.font = `bold 15px ${SANS}`; g.fillStyle = 'rgba(30,40,70,0.85)';
  for (let v = -200; v <= 200; v += 50) {
    const [a] = toM(v, 0);
    g.beginPath(); g.moveTo(a, 0); g.lineTo(a, 1024); g.stroke();
    g.beginPath(); g.moveTo(0, a); g.lineTo(1024, a); g.stroke();
    const lab = String(41 + (v + 200) / 50 | 0).padStart(2, '0');
    g.fillText(lab, a + 3, 16); g.fillText(String(78 - (v + 200) / 50 | 0), 4, a - 4);
  }
  // spot heights and contour labels
  g.font = `italic 13px ${SANS}`; g.fillStyle = 'rgba(110,70,40,0.95)';
  for (let k = 0; k < 26; k++) {
    const x = X0 + 20 + rnd() * (W - 40), z = X0 + 20 + rnd() * (W - 40);
    const [mx, my] = toM(x, z);
    g.fillText('·' + Math.round(terrain.heightAt(x, z) * 3.28 + 1200), mx, my);
  }
  // sites: NATO-ish symbology (hostile = red diamond, friendly = blue rectangle, objective = OBJ name)
  const sym = (x, z, kind, label) => {
    const [mx, my] = toM(x, z);
    g.lineWidth = 3;
    if (kind === 'hostile') {
      g.strokeStyle = '#c0141a'; g.fillStyle = 'rgba(255,120,120,0.35)';
      g.beginPath(); g.moveTo(mx, my - 16); g.lineTo(mx + 16, my); g.lineTo(mx, my + 16); g.lineTo(mx - 16, my); g.closePath(); g.fill(); g.stroke();
    } else if (kind === 'friendly') {
      g.strokeStyle = '#1a3aa8'; g.fillStyle = 'rgba(120,170,255,0.4)';
      g.fillRect(mx - 18, my - 11, 36, 22); g.strokeRect(mx - 18, my - 11, 36, 22);
    } else if (kind === 'lz') {
      g.strokeStyle = '#1a3aa8'; g.beginPath(); g.arc(mx, my, 16, 0, Math.PI * 2); g.stroke();
      g.font = `bold 18px ${SANS}`; g.fillStyle = '#1a3aa8'; g.fillText('H', mx - 6, my + 6);
    }
    g.font = `bold 14px ${SANS}`; g.fillStyle = kind === 'hostile' ? '#9a1015' : '#1a2f80';
    g.fillText(label, mx + 20, my + 5);
  };
  sym(SITES.outpost.x, SITES.outpost.z, 'hostile', 'FWD OP');
  sym(SITES.mill.x, SITES.mill.z, 'hostile', 'MILL');
  sym(SITES.tower.x, SITES.tower.z, 'hostile', 'TWR 120ft');
  sym(SITES.helipad.x, SITES.helipad.z, 'lz', 'LZ HAWK');
  if (SITES.insertion) sym(SITES.insertion.x, SITES.insertion.z, 'friendly', 'OP 1');
  // grease-pencil planning: route in, objective circle, phase line, notes
  const red = '#c4161c', blk = '#1b1b1b', blu = '#1a3aa8';
  const [ox, oy] = toM(SITES.outpost.x, SITES.outpost.z);
  g.save(); g.strokeStyle = red; g.lineWidth = 4; g.globalAlpha = 0.85;
  g.beginPath(); g.ellipse(ox, oy, 74, 62, 0.2, 0, Math.PI * 2); g.stroke(); g.restore();
  handText(g, 'OBJ ANVIL', ox - 60, oy - 74, 30, red, -0.05);
  if (SITES.insertion) {
    const [ix, iy] = toM(SITES.insertion.x, SITES.insertion.z);
    const pts = []; for (let t = 0; t <= 1.0001; t += 0.1) pts.push([ix + (ox - ix) * t + Math.sin(t * 7) * 18, iy + (oy - iy) * t + Math.cos(t * 5) * 14]);
    handLine(g, pts.slice(0, -2), blu, 4);
    const a = pts[pts.length - 3], b = pts[pts.length - 4];
    arrowHead(g, a[0], a[1], Math.atan2(a[1] - b[1], a[0] - b[0]), 18, blu, 4);
    handText(g, 'RTE WRAITH', (ix + ox) / 2 + 14, (iy + oy) / 2, 24, blu, 0.1);
  }
  const [hx, hy] = toM(SITES.helipad.x, SITES.helipad.z);
  handLine(g, [[ox + 40, oy - 40], [(ox + hx) / 2 + 30, (oy + hy) / 2], [hx - 20, hy + 22]], blk, 3);
  arrowHead(g, hx - 20, hy + 22, Math.atan2(hy + 22 - (oy + hy) / 2, hx - 20 - (ox + hx) / 2 - 30), 16, blk, 3);
  handText(g, 'EXFIL', (ox + hx) / 2 + 40, (oy + hy) / 2 + 10, 24, blk);
  handLine(g, [[60, 640], [300, 610], [520, 630], [760, 590], [980, 620]], blk, 2.5, 2);
  handText(g, 'PL COPPER', 820, 580, 22, blk);
  return M;
}

// The board: map on the right two thirds of a 2:1 laminated sheet, a printed title block and legend on the left,
// sticky notes and a recon photo strip.
export function drawMapBoard(map) {
  seed = 99;
  const c = canvas(2048, 1024), g = c.getContext('2d');
  g.fillStyle = '#e9e5d6'; g.fillRect(0, 0, 2048, 1024);
  g.drawImage(map, 1024 - 40, 0, 1024, 1024);
  g.strokeStyle = '#222'; g.lineWidth = 4; g.strokeRect(984, 2, 1024, 1020);
  // title block
  g.fillStyle = '#1b1b1b'; g.font = `bold 54px ${SANS}`; g.fillText('TIMBERLINE VALLEY', 48, 92);
  g.font = `28px ${SANS}`; g.fillText('SHEET 1:2,000  ·  CONTOUR INTERVAL 4 m  ·  GRID 50 m', 48, 140);
  g.fillStyle = '#9a1015'; g.font = `bold 34px ${SANS}`; g.fillText('SECRET // REL TO WRAITH', 48, 196);
  g.fillStyle = '#1b1b1b'; g.fillRect(48, 214, 880, 4);
  // legend
  const leg = [['#d66a34', 'Logging road'], ['#3c6ebe', 'Creek'], ['#282826', 'Foot trail'], ['#844e2c', 'Index contour 20 m'], ['#cddebc', 'Woodland']];
  g.font = `26px ${SANS}`;
  leg.forEach(([col, lab], i) => { g.fillStyle = col; g.fillRect(60, 252 + i * 44, 60, 22); g.fillStyle = '#222'; g.fillText(lab, 140, 272 + i * 44); });
  // recon photo strip (grainy prints)
  const photo = (x, y, w, h, label, draw) => {
    g.save(); g.translate(x, y); g.rotate(jit(0.04));
    g.fillStyle = '#f4f2ec'; g.fillRect(-10, -10, w + 20, h + 46);
    const ph = canvas(w, h), pg = ph.getContext('2d');
    draw(pg, w, h);
    const d = pg.getImageData(0, 0, w, h);
    for (let i = 0; i < d.data.length; i += 4) { const n = (rnd() - 0.5) * 40; const l = (d.data[i] + d.data[i + 1] + d.data[i + 2]) / 3 + n; d.data[i] = l * 1.02; d.data[i + 1] = l; d.data[i + 2] = l * 0.92; }
    pg.putImageData(d, 0, 0);
    g.drawImage(ph, 0, 0);
    g.fillStyle = '#222'; g.font = `22px ${HAND}`; g.fillText(label, 6, h + 28);
    g.fillStyle = 'rgba(200,200,190,0.7)'; g.fillRect(w / 2 - 30, -22, 60, 26); // tape
    g.restore();
  };
  photo(64, 520, 250, 170, 'tanker — mill yard', (p, w, h) => {
    p.fillStyle = '#5a5e58'; p.fillRect(0, 0, w, h); p.fillStyle = '#2c302c'; p.fillRect(0, h * 0.62, w, h);
    p.fillStyle = '#b8b8b0'; p.beginPath(); p.ellipse(w * 0.55, h * 0.52, w * 0.32, h * 0.13, 0, 0, Math.PI * 2); p.fill();
    p.fillStyle = '#3a3a36'; p.fillRect(w * 0.1, h * 0.38, w * 0.14, h * 0.26);
    for (const wx of [0.16, 0.42, 0.72, 0.8]) { p.fillStyle = '#111'; p.beginPath(); p.arc(w * wx, h * 0.66, h * 0.07, 0, 7); p.fill(); }
    for (let i = 0; i < 9; i++) { p.fillStyle = '#1c221c'; p.beginPath(); p.moveTo(i * 30, h * 0.6); p.lineTo(i * 30 + 12, 4); p.lineTo(i * 30 + 24, h * 0.6); p.fill(); }
  });
  photo(360, 540, 250, 170, 'relay tower', (p, w, h) => {
    p.fillStyle = '#6a6e70'; p.fillRect(0, 0, w, h);
    p.fillStyle = '#c8c8c2'; p.beginPath(); p.moveTo(w * 0.44, h); p.lineTo(w * 0.48, h * 0.18); p.lineTo(w * 0.52, h * 0.18); p.lineTo(w * 0.56, h); p.fill();
    p.strokeStyle = '#222'; p.lineWidth = 2; p.beginPath(); p.moveTo(w * 0.5, h * 0.18); p.lineTo(w * 0.5, 0); p.stroke();
    for (let i = 0; i < 12; i++) { p.fillStyle = '#20261f'; p.beginPath(); p.moveTo(i * 24, h); p.lineTo(i * 24 + 11, h * 0.5 + (i % 3) * 10); p.lineTo(i * 24 + 22, h); p.fill(); }
  });
  photo(660, 520, 250, 170, 'OP bunker — S door', (p, w, h) => {
    p.fillStyle = '#4c524c'; p.fillRect(0, 0, w, h); p.fillStyle = '#8e8c84'; p.fillRect(w * 0.12, h * 0.3, w * 0.76, h * 0.5);
    p.fillStyle = '#26261f'; p.fillRect(w * 0.5, h * 0.44, w * 0.14, h * 0.36);
    p.fillStyle = '#8a7a5a'; for (let i = 0; i < 9; i++) p.fillRect(w * 0.12 + i * 22, h * 0.24, 20, 10);
  });
  // sticky notes
  const sticky = (x, y, col, lines, rot) => {
    g.save(); g.translate(x, y); g.rotate(rot);
    g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(6, 8, 190, 170);
    g.fillStyle = col; g.fillRect(0, 0, 190, 170);
    lines.forEach((l, i) => handText(g, l, 14, 44 + i * 40, 30, '#1b1b1b'));
    g.restore();
  };
  sticky(70, 790, '#f6e46a', ['H-HOUR 2140', 'MOONRISE 2312'], -0.05);
  sticky(300, 800, '#9fe3a8', ['FREQ 41.250', 'ALT 8.120 HF'], 0.04);
  sticky(540, 790, '#f6a0b4', ['2x HOSTILE', 'TWR — overwatch?'], -0.02);
  handText(g, 'priority: RELAY TERMINAL !!', 380, 300, 40, '#c4161c', -0.04);
  return c;
}

// Comm plan / ops whiteboard (dry-erase): ghosts of erased writing under fresh marker in three colours.
export function drawWhiteboard() {
  seed = 777;
  const c = canvas(1536, 1024), g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 1536, 1024);
  grd.addColorStop(0, '#f3f4f2'); grd.addColorStop(1, '#e6e8e6');
  g.fillStyle = grd; g.fillRect(0, 0, 1536, 1024);
  // ghosting from old, badly erased notes
  g.globalAlpha = 0.08;
  for (let i = 0; i < 14; i++) handText(g, ['RANGE CARD', 'GEN FUEL 0600', 'RESUPPLY', 'SITREP 1800', 'PERSONNEL 14', 'QRF ON CALL'][i % 6], 60 + rnd() * 1200, 100 + rnd() * 860, 40 + rnd() * 20, '#333');
  g.globalAlpha = 1;
  for (let i = 0; i < 5; i++) { g.fillStyle = 'rgba(150,160,170,0.08)'; g.beginPath(); g.ellipse(200 + rnd() * 1100, 150 + rnd() * 700, 220, 60, jit(0.3), 0, 7); g.fill(); }
  const blk = '#16181c', blu = '#1d3fa8', red = '#c3161c', grn = '#167a2e';
  handText(g, 'OP TIMBERLINE — PH II', 60, 92, 66, blk);
  handLine(g, [[56, 112], [760, 106]], blk, 4);
  handText(g, 'COMM PLAN (PACE)', 60, 190, 46, blu);
  [['P', 'SATCOM  243.000 / 317.950'], ['A', 'FM  41.250  (CH 3)'], ['C', 'HF  8.120 USB'], ['E', 'IRIDIUM  — see TOC binder']].forEach(([k, v], i) => {
    handText(g, k + ' —', 80, 252 + i * 58, 42, red); handText(g, v, 170, 252 + i * 58, 42, blk);
  });
  handText(g, 'CALLSIGNS', 860, 190, 46, blu);
  ['WRAITH-1 ........ recon', 'OVERWATCH ...... TOC fwd', 'SHADOW 2-1 ...... MH-60M', 'ANVIL .......... objective'].forEach((l, i) => handText(g, l, 870, 252 + i * 54, 36, blk));
  handText(g, 'RELAY UPLOAD', 60, 560, 50, red);
  handText(g, '~60 s  —  HOLD THE ROOM', 80, 626, 42, blk);
  handText(g, 'do NOT pull the spike', 80, 682, 38, red, 0.02);
  handLine(g, [[60, 700], [520, 704]], red, 3);
  handText(g, 'EXFIL: LZ HAWK — green smoke', 860, 560, 40, grn);
  handText(g, 'sunset 1647 / EENT 1721', 860, 620, 36, blk);
  handText(g, 'wx: rain → fog after 2200', 860, 674, 36, blk);
  // a quick sketch of the room: rack, desk, door
  g.save(); g.translate(860, 760); g.strokeStyle = blk;
  handLine(g, [[0, 0], [420, 0], [420, 200], [260, 200]], blk, 3); handLine(g, [[180, 200], [0, 200], [0, 0]], blk, 3);
  handLine(g, [[20, 10], [300, 10], [300, 50], [20, 50], [20, 10]], blu, 2.5);
  handLine(g, [[360, 10], [410, 10], [410, 70], [360, 70], [360, 10]], blu, 2.5);
  handText(g, 'rack', 352, 98, 26, blu); handText(g, 'ops desk', 110, 82, 26, blu); handText(g, 'door', 192, 236, 26, blk);
  g.restore();
  // magnets and a printed duty roster held by them
  g.save(); g.translate(1230, 40); g.rotate(0.03);
  g.fillStyle = '#fbfbf7'; g.fillRect(0, 0, 250, 330);
  g.fillStyle = '#222'; g.font = `bold 20px ${SANS}`; g.fillText('TOC DUTY ROSTER', 18, 34);
  g.font = `15px ${MONO}`;
  for (let i = 0; i < 12; i++) { g.fillText(`${String(i * 2).padStart(2, '0')}00  ${['SGT HALE', 'SPC ORTIZ', 'CPL NAKA', 'PFC REED'][i % 4]}`, 18, 70 + i * 21); }
  g.restore();
  for (const [x, y, col] of [[1355, 46, '#d22'], [60, 40, '#22a'], [700, 38, '#2a2']]) { g.fillStyle = col; g.beginPath(); g.arc(x, y, 14, 0, 7); g.fill(); g.fillStyle = 'rgba(255,255,255,0.4)'; g.beginPath(); g.arc(x - 4, y - 4, 4, 0, 7); g.fill(); }
  return c;
}

// small printed / stencilled signage
export function drawSign(kind) {
  if (kind === 'door') {
    const c = canvas(512, 256), g = c.getContext('2d');
    g.fillStyle = '#d9c64a'; g.fillRect(0, 0, 512, 256);
    for (let i = -4; i < 20; i++) { g.fillStyle = '#111'; g.beginPath(); g.moveTo(i * 40, 0); g.lineTo(i * 40 + 20, 0); g.lineTo(i * 40 - 20, 40); g.lineTo(i * 40 - 40, 40); g.fill(); }
    g.fillStyle = '#111'; g.font = `bold 92px ${STENCIL}`; g.fillText('T O C', 120, 150);
    g.font = `bold 28px ${SANS}`; g.fillText('AUTHORIZED PERSONNEL ONLY', 52, 214);
    grime(g, 512, 256, 0.35);
    return c;
  }
  if (kind === 'stencil') {
    const c = canvas(512, 256), g = c.getContext('2d');
    g.clearRect(0, 0, 512, 256);
    g.fillStyle = 'rgba(28,28,26,0.85)'; g.font = `bold 120px ${STENCIL}`; g.fillText('BLDG 01', 20, 150);
    g.font = `bold 46px ${STENCIL}`; g.fillText('TOC  ·  NO SMOKING', 22, 222);
    // overspray and stencil bridges
    const d = g.getImageData(0, 0, 512, 256);
    for (let i = 3; i < d.data.length; i += 4) { const x = (i >> 2) % 512; if (x % 64 < 4) d.data[i] = 0; d.data[i] *= 0.75 + Math.random() * 0.25; }
    g.putImageData(d, 0, 0);
    return c;
  }
  if (kind === 'opsec') {
    const c = canvas(256, 360), g = c.getContext('2d');
    g.fillStyle = '#1d2a44'; g.fillRect(0, 0, 256, 360);
    g.fillStyle = '#f2c230'; g.font = `bold 46px ${SANS}`; g.fillText('OPSEC', 52, 70);
    g.fillStyle = '#fff'; g.font = `bold 20px ${SANS}`;
    ['LOOSE LIPS', 'GET', 'PEOPLE KILLED'].forEach((l, i) => g.fillText(l, 128 - g.measureText(l).width / 2, 300 + i * 22 - 44));
    g.strokeStyle = '#f2c230'; g.lineWidth = 6; g.beginPath(); g.arc(128, 165, 60, 0, 7); g.stroke();
    g.beginPath(); g.moveTo(85, 122); g.lineTo(171, 208); g.stroke();
    g.fillStyle = '#ddd'; g.font = `bold 34px ${SANS}`; g.fillText('📡', 108, 178);
    grime(g, 256, 360, 0.25);
    return c;
  }
  if (kind === 'checklist') {
    const c = canvas(256, 340), g = c.getContext('2d');
    g.fillStyle = '#fafaf5'; g.fillRect(0, 0, 256, 340);
    g.fillStyle = '#9a1015'; g.fillRect(0, 0, 256, 44); g.fillStyle = '#fff'; g.font = `bold 20px ${SANS}`; g.fillText('RELAY NODE 7 — SOP', 14, 30);
    g.fillStyle = '#222'; g.font = `14px ${MONO}`;
    ['1. Verify GPS time sync', '2. Key crypto (SKL)', '3. Confirm SATCOM look', '4. Start uplink svc', '5. Log in DTG book', '6. Report to OVERWATCH', '', 'ZEROIZE IF OVERRUN', '  > SKL: menu 4-2', '  > rack: red switch'].forEach((l, i) => g.fillText(l, 14, 74 + i * 25));
    return c;
  }
  if (kind === 'clock') {
    const c = canvas(256, 256), g = c.getContext('2d');
    g.fillStyle = '#f4f4f0'; g.beginPath(); g.arc(128, 128, 124, 0, 7); g.fill();
    g.strokeStyle = '#222'; g.lineWidth = 8; g.stroke();
    for (let i = 0; i < 60; i++) { const a = i / 60 * Math.PI * 2; const r0 = i % 5 ? 108 : 96; g.lineWidth = i % 5 ? 2 : 6; g.beginPath(); g.moveTo(128 + Math.sin(a) * r0, 128 - Math.cos(a) * r0); g.lineTo(128 + Math.sin(a) * 116, 128 - Math.cos(a) * 116); g.stroke(); }
    g.fillStyle = '#222'; g.font = `bold 18px ${SANS}`; g.fillText('ZULU', 104, 92);
    return c;
  }
  if (kind === 'apa' || kind === 'apa2') {
    // APA grade trademark as it's ink-stamped on sheathing: faded, uneven ink, slightly rotated
    const c = canvas(512, 256), g = c.getContext('2d');
    g.clearRect(0, 0, 512, 256);
    const ink = kind === 'apa' ? 'rgba(150,30,40,0.8)' : 'rgba(30,50,140,0.75)';
    g.strokeStyle = ink; g.fillStyle = ink; g.lineWidth = 6;
    g.beginPath(); g.ellipse(110, 128, 90, 66, 0, 0, Math.PI * 2); g.stroke();
    g.font = `bold 64px ${SANS}`; g.fillText('APA', 50, 150);
    g.font = `bold 15px ${SANS}`; g.fillText('THE ENGINEERED', 52, 92); g.fillText('WOOD ASSOCIATION', 46, 180);
    g.font = `bold 30px ${SANS}`; g.fillText('RATED SHEATHING', 214, 70);
    g.font = `bold 46px ${SANS}`; g.fillText('32/16', 222, 124);
    g.font = `bold 24px ${SANS}`; g.fillText('15/32 INCH', 344, 118);
    g.font = `bold 22px ${SANS}`; g.fillText('SIZED FOR SPACING', 214, 158); g.fillText('EXPOSURE 1', 214, 186);
    g.font = `bold 20px ${SANS}`; g.fillText('000   PS 1-19   C-D', 214, 214);
    const d = g.getImageData(0, 0, 512, 256);
    for (let i = 3; i < d.data.length; i += 4) { const x = (i >> 2) % 512, y = (i >> 2) / 512 | 0; const n = Math.sin(x * 0.09 + y * 0.03) * Math.sin(y * 0.11) * 0.5 + 0.5; d.data[i] *= 0.35 + 0.65 * n * (0.6 + Math.random() * 0.4); }
    g.putImageData(d, 0, 0);
    return c;
  }
  if (kind === 'pencil') {
    // carpenter's marks: a cut line, layout math, a stud mark, initials
    const c = canvas(512, 512), g = c.getContext('2d');
    g.clearRect(0, 0, 512, 512); seed = 55;
    const lead = 'rgba(60,60,64,0.75)';
    handLine(g, [[20, 300], [490, 296]], lead, 2, 0.6);
    handText(g, '47 3/4', 60, 120, 44, lead, -0.05); handText(g, '- 1 1/2', 70, 170, 40, lead, -0.04);
    handLine(g, [[60, 186], [230, 184]], lead, 2, 0.4); handText(g, '46 1/4', 80, 236, 44, lead, -0.05);
    handText(g, 'X', 380, 200, 60, lead); handText(g, 'J.R.', 340, 420, 36, lead, 0.08);
    return c;
  }
  if (kind === 'spray') {
    const c = canvas(512, 256), g = c.getContext('2d');
    g.clearRect(0, 0, 512, 256); seed = 66;
    g.filter = 'blur(2px)';
    handLine(g, [[40, 180], [180, 60]], 'rgba(220,90,20,0.8)', 14, 3); handLine(g, [[40, 60], [180, 180]], 'rgba(220,90,20,0.8)', 14, 3);
    handText(g, 'B-12', 240, 150, 96, 'rgba(220,90,20,0.85)');
    g.filter = 'none';
    return c;
  }
  return canvas(4, 4);
}

function grime(g, w, h, amt) {
  const d = g.getImageData(0, 0, w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const n = Math.sin(x * 0.05 + Math.sin(y * 0.03) * 3) * Math.sin(y * 0.07) * 0.5 + 0.5;
    const k = 1 - amt * (0.4 * n + 0.6 * (y / h) * Math.random());
    d.data[i] *= k; d.data[i + 1] *= k; d.data[i + 2] *= k;
  }
  g.putImageData(d, 0, 0);
}

// Keyboard face (albedo) for a 104-key board: rows of keycaps with legends.
export function drawKeyboard() {
  const c = canvas(512, 160), g = c.getContext('2d');
  g.fillStyle = '#1b1c1e'; g.fillRect(0, 0, 512, 160);
  const rows = [['Esc', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12'], '`1234567890-='.split(''), 'QWERTYUIOP[]'.split(''), 'ASDFGHJKL;\''.split(''), 'ZXCVBNM,./'.split('')];
  const ku = 27;
  rows.forEach((r, ri) => {
    const off = [6, 6, 46, 54, 70][ri];
    r.forEach((k, i) => {
      const x = off + i * (ku + 3) + (ri === 0 && i > 0 ? 10 + Math.floor((i - 1) / 4) * 8 : 0), y = 8 + ri * 29 + (ri > 0 ? 6 : 0);
      g.fillStyle = '#2d2f33'; g.fillRect(x, y, ku, ku - 3);
      g.fillStyle = '#3b3e43'; g.fillRect(x + 2, y + 1, ku - 4, ku - 8);
      g.fillStyle = '#c9cdd2'; g.font = `${k.length > 1 ? 9 : 12}px ${SANS}`; g.fillText(k, x + 5, y + 14);
    });
  });
  g.fillStyle = '#3b3e43'; g.fillRect(110, 8 + 5 * 29 + 6 - 3, 200, 20); // space bar
  // numpad
  for (let r = 0; r < 5; r++) for (let i = 0; i < 4; i++) { g.fillStyle = '#2d2f33'; g.fillRect(400 + i * 27, 40 + r * 24, 24, 21); g.fillStyle = '#3b3e43'; g.fillRect(402 + i * 27, 41 + r * 24, 20, 16); }
  // finger shine on home row / WASD
  const sh = g.createRadialGradient(150, 100, 0, 150, 100, 90); sh.addColorStop(0, 'rgba(255,255,255,0.08)'); sh.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = sh; g.fillRect(0, 0, 512, 160);
  return c;
}

// 42U rack front (albedo): patch panel, two switches, firewall, KVM drawer, 2U servers with drive caddies, a UPS.
// Returns the panel plus the list of LED positions the live emissive map animates.
export function drawRackFront() {
  seed = 31;
  const W = 256, H = 768, u = H / 42, c = canvas(W, H), g = c.getContext('2d'), leds = [];
  g.fillStyle = '#0c0d0e'; g.fillRect(0, 0, W, H);
  // rails with holes
  for (const x of [0, W - 12]) { g.fillStyle = '#2a2c2e'; g.fillRect(x, 0, 12, H); for (let i = 0; i < 126; i++) { g.fillStyle = '#060606'; g.fillRect(x + 4, i * u / 3 + 2, 4, 3); } }
  let y = 1;
  const unit = (n, draw) => { const y0 = (42 - y - n + 1) * u; draw(y0, n * u); y += n; };
  const blank = n => unit(n, (y0, h) => { g.fillStyle = '#16181a'; g.fillRect(14, y0 + 1, W - 28, h - 2); for (let i = 0; i < 6; i++) { g.fillStyle = '#0e0f10'; g.fillRect(30 + i * 34, y0 + h / 2 - 1, 22, 2); } });
  // UPS (bottom, 3U)
  unit(3, (y0, h) => {
    g.fillStyle = '#1f2123'; g.fillRect(14, y0 + 1, W - 28, h - 2);
    g.fillStyle = '#0a0a0a'; g.fillRect(30, y0 + 8, 70, h - 16);
    for (let i = 0; i < 16; i++) { g.fillStyle = '#2b2d30'; g.fillRect(120 + (i % 8) * 13, y0 + 10 + Math.floor(i / 8) * 14, 9, 9); }
    g.fillStyle = '#7fb0ff'; g.fillRect(34, y0 + 12, 62, h - 24); leds.push({ x: 34, y: y0 + 12, w: 62, h: h - 24, col: '#5fa0ff', kind: 'lcd' });
  });
  blank(1);
  // 2U servers x 4 with drive caddies
  for (let s = 0; s < 4; s++) unit(2, (y0, h) => {
    g.fillStyle = '#25282b'; g.fillRect(14, y0 + 1, W - 28, h - 2);
    for (let d = 0; d < 8; d++) { g.fillStyle = '#121416'; g.fillRect(24 + d * 22, y0 + 4, 20, h - 8); g.fillStyle = '#3a3e42'; g.fillRect(26 + d * 22, y0 + h - 10, 16, 3); leds.push({ x: 38 + d * 22, y: y0 + 6, w: 3, h: 3, col: '#3cff6a', kind: 'disk' }); }
    g.fillStyle = '#1a1c1e'; g.fillRect(206, y0 + 4, 30, h - 8);
    leds.push({ x: 212, y: y0 + 8, w: 5, h: 5, col: '#3c9cff', kind: 'power' });
    leds.push({ x: 222, y: y0 + 8, w: 5, h: 5, col: '#ffb020', kind: 'warn' });
  });
  blank(2);
  // KVM drawer (1U) with handle
  unit(1, (y0, h) => { g.fillStyle = '#2b2e31'; g.fillRect(14, y0 + 1, W - 28, h - 2); g.fillStyle = '#4a4e52'; g.fillRect(100, y0 + h / 2 - 2, 56, 4); });
  blank(1);
  // firewall (1U) and two 48-port switches
  unit(1, (y0, h) => { g.fillStyle = '#7a1b1b'; g.fillRect(14, y0 + 1, W - 28, h - 2); for (let i = 0; i < 8; i++) { g.fillStyle = '#0d0d0d'; g.fillRect(100 + i * 16, y0 + 4, 12, h - 8); leds.push({ x: 102 + i * 16, y: y0 + 3, w: 3, h: 2, col: '#3cff6a', kind: 'port' }); } leds.push({ x: 24, y: y0 + h / 2 - 2, w: 5, h: 4, col: '#3cff6a', kind: 'power' }); });
  for (let s = 0; s < 2; s++) unit(1, (y0, h) => {
    g.fillStyle = '#2e3236'; g.fillRect(14, y0 + 1, W - 28, h - 2);
    for (let i = 0; i < 24; i++) for (let r = 0; r < 2; r++) {
      const x = 22 + i * 9, yy = y0 + 2 + r * (h / 2 - 1);
      g.fillStyle = '#0a0a0a'; g.fillRect(x, yy, 7, h / 2 - 3);
      leds.push({ x: x + 1, y: yy, w: 2, h: 2, col: r ? '#ffb020' : '#3cff6a', kind: 'port' });
    }
  });
  // patch panel with cables
  unit(1, (y0, h) => {
    g.fillStyle = '#1a1b1c'; g.fillRect(14, y0 + 1, W - 28, h - 2);
    for (let i = 0; i < 24; i++) { g.fillStyle = '#050505'; g.fillRect(22 + i * 9, y0 + 3, 7, h - 6); g.fillStyle = ['#2a6ad8', '#e8d23a', '#e0e0e0', '#d8332a'][i % 4]; g.fillRect(23 + i * 9, y0 + 4, 5, h - 8); }
  });
  blank(1);
  // crypto unit / SATCOM modem (2U) with a small display
  unit(2, (y0, h) => {
    g.fillStyle = '#3a3f2e'; g.fillRect(14, y0 + 1, W - 28, h - 2);
    g.fillStyle = '#050805'; g.fillRect(30, y0 + 6, 90, h - 12);
    leds.push({ x: 32, y: y0 + 8, w: 86, h: h - 16, col: '#8cff6a', kind: 'modem' });
    for (let i = 0; i < 4; i++) leds.push({ x: 140 + i * 14, y: y0 + h / 2 - 3, w: 6, h: 6, col: i === 3 ? '#ff3030' : '#3cff6a', kind: 'status' });
    g.fillStyle = '#c8c8b8'; g.font = `9px ${MONO}`; g.fillText('SAT MODEM', 140, y0 + h - 6);
  });
  while (y <= 42) blank(1);
  return { canvas: c, leds, W, H };
}

// ------------------------------------------------------------------------------------------------------------------
// Live screens. Each draws into its own canvas at ~12 Hz while the player is close; the material reads it as an
// emissive map behind glossy glass.
export class TocScreens {
  constructor(map) {
    this.map = map;
    this.t = 0; this.acc = 0;
    this.term = canvas(512, 320); this.isr = canvas(512, 320); this.spec = canvas(512, 320); this.chat = canvas(384, 240);
    this.tex = { term: canvasTex(this.term), isr: canvasTex(this.isr), spec: canvasTex(this.spec), chat: canvasTex(this.chat) };
    this.log = []; this.nextLog = 0; this.blocks = 0;
    this.water = canvas(512, 200); this.waterG = this.water.getContext('2d');
    this.waterG.fillStyle = '#000'; this.waterG.fillRect(0, 0, 512, 200);
    this.blips = []; this.sweepT = 0;
    // thermal-look ISR base: the topo map, desaturated, inverted and green-graded
    const b = canvas(512, 512), bg = b.getContext('2d');
    bg.filter = 'grayscale(1) contrast(1.4) brightness(0.55)'; bg.drawImage(map, 0, 0, 512, 512); bg.filter = 'none';
    this.isrBase = b;
    this.chatLines = [
      ['2131', 'OVERWATCH', 'Wraith-1 inserted, OP 1'], ['2134', 'SHADOW 2-1', 'holding at IP, 8 min'], ['2138', 'OVERWATCH', 'tower has eyes on the road'],
      ['2141', 'S2', 'relay node 7 still keyed'], ['2142', 'OVERWATCH', 'need that upload, Wraith'], ['2146', 'S6', 'SATCOM look angle 31°'],
      ['2149', 'SHADOW 2-1', 'fuel 1+40, standing by'], ['2151', 'OVERWATCH', 'QRF negative, you are it'],
    ];
  }

  update(dt, s) {
    this.t += dt; this.acc += dt;
    if (this.acc < 1 / 12) return;
    const step = this.acc; this.acc = 0;
    this._term(s, step); this._isr(s, step); this._spec(s); this._chat(s);
    for (const k in this.tex) this.tex[k].needsUpdate = true;
  }

  _term(s, step) {
    const g = this.term.getContext('2d'), W = 512, H = 320, t = this.t;
    g.fillStyle = '#03080a'; g.fillRect(0, 0, W, H);
    // header bar
    g.fillStyle = '#0d2a33'; g.fillRect(0, 0, W, 26);
    g.fillStyle = '#7ef0ff'; g.font = `bold 13px ${MONO}`; g.fillText('RELAY NODE 7  //  TIMBERLINE  //  UPLINK SVC', 8, 18);
    g.fillStyle = '#ff5a4a'; g.fillText('SECRET', W - 64, 18);
    const phase = s.phase;
    g.font = `12px ${MONO}`;
    if (phase === 'insertion') {
      g.fillStyle = '#ffb347'; g.font = `bold 20px ${MONO}`; g.fillText('LINK: ENCRYPTED', 24, 72);
      g.fillStyle = '#9fb8c0'; g.font = `13px ${MONO}`; g.fillText('awaiting decryption key ...', 24, 98);
      // scrolling cipher text
      g.fillStyle = 'rgba(126,240,255,0.35)'; g.font = `11px ${MONO}`;
      for (let r = 0; r < 12; r++) {
        let line = ''; const k = Math.floor(t * 6) + r;
        for (let i = 0; i < 22; i++) line += ((k * 7919 + i * 104729) % 65536).toString(16).padStart(4, '0').slice(0, 2) + ' ';
        g.fillText(line, 24, 130 + r * 14);
      }
      g.fillStyle = '#7ef0ff'; g.font = `14px ${MONO}`; g.fillText('> insert spike_' + ((t * 2 | 0) % 2 ? '█' : ''), 24, 304);
    } else if (phase === 'hold') {
      const blocked = s.blocked, p = s.upload;
      this.nextLog -= step;
      if (this.nextLog <= 0 && !blocked) {
        this.nextLog = 0.12 + Math.random() * 0.3;
        this.blocks++;
        const tags = ['ok', 'ok', 'ok', 'ok', 'crc', 'ok', 'ack'];
        const tg = tags[Math.random() * tags.length | 0];
        this.log.push(`[${tg.padEnd(3)}] blk 0x${(0x3f00 + this.blocks * 37).toString(16)}  ${4096 + (Math.random() * 512 | 0)} B  ${(38 + Math.random() * 6).toFixed(1)} kb/s`);
        if (this.log.length > 9) this.log.shift();
      }
      g.fillStyle = blocked ? '#ff4a3a' : '#5dff9a'; g.font = `bold 18px ${MONO}`;
      g.fillText(blocked ? 'UPLINK STALLED' : 'SPIKE CONNECTED — DECRYPTING', 20, 62);
      // progress bar
      g.strokeStyle = '#7ef0ff'; g.lineWidth = 2; g.strokeRect(20, 80, W - 40, 30);
      const fill = (W - 44) * p;
      const bar = g.createLinearGradient(22, 0, 22 + fill, 0); bar.addColorStop(0, blocked ? '#7a1a12' : '#0f7a55'); bar.addColorStop(1, blocked ? '#ff4a3a' : '#5dff9a');
      g.fillStyle = bar; g.fillRect(22, 82, fill, 26);
      for (let i = 0; i < 40; i++) { g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(22 + i * (W - 44) / 40, 82, 1, 26); }
      g.fillStyle = '#e8fbff'; g.font = `bold 16px ${MONO}`; g.fillText(`${(p * 100).toFixed(1)} %`, W / 2 - 30, 101);
      g.fillStyle = '#9fb8c0'; g.font = `12px ${MONO}`;
      g.fillText(`ETA ${Math.max(0, Math.ceil(s.left))} s    blocks ${this.blocks}    sat look 31.2° az 162°`, 20, 130);
      g.fillStyle = '#7ef0ff'; g.font = `11px ${MONO}`;
      this.log.forEach((l, i) => { g.globalAlpha = 0.45 + 0.55 * (i / this.log.length); g.fillText(l, 20, 154 + i * 15); });
      g.globalAlpha = 1;
      if (blocked && (t * 3 | 0) % 2) {
        g.fillStyle = 'rgba(180,20,10,0.85)'; g.fillRect(0, H - 52, W, 40);
        g.fillStyle = '#fff'; g.font = `bold 17px ${MONO}`; g.fillText('!! HOSTILE AT TERMINAL — LINK INTERRUPTED', 18, H - 26);
      }
    } else {
      g.fillStyle = '#5dff9a'; g.font = `bold 22px ${MONO}`; g.fillText('UPLOAD COMPLETE', 24, 80);
      g.fillStyle = '#5dff9a'; g.fillRect(24, 96, W - 48, 22);
      g.fillStyle = '#03080a'; g.font = `bold 14px ${MONO}`; g.fillText('100 %   ·   OVERWATCH ACK  ·  HASH VERIFIED', 34, 112);
      g.fillStyle = '#9fb8c0'; g.font = `13px ${MONO}`;
      ['relay archive  1.84 GB  → OVERWATCH', 'node 7 crypto zeroized', 'uplink svc stopped', '', 'get to the LZ, Wraith.'].forEach((l, i) => g.fillText(l, 24, 152 + i * 20));
    }
    this._glass(g, W, H);
  }

  _isr(s, step) {
    const g = this.isr.getContext('2d'), W = 512, H = 320, t = this.t;
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    // a slowly orbiting 'drone' view centred on the outpost: crop of the thermal map
    const cx = (SITES.outpost.x + 210) / 420 * 512, cz = (SITES.outpost.z + 210) / 420 * 512;
    const zoom = 2.2, a = t * 0.02;
    g.save(); g.translate(W / 2, H / 2); g.rotate(a); g.scale(zoom, zoom); g.translate(-cx, -cz);
    g.drawImage(this.isrBase, 0, 0);
    // blips refresh on a 1.5 s sweep (track updates, not live positions)
    this.sweepT -= step;
    if (this.sweepT <= 0) { this.sweepT = 1.5; this.blips = s.enemies.map(e => [(e.x + 210) / 420 * 512 + (Math.random() - 0.5) * 1.5, (e.z + 210) / 420 * 512 + (Math.random() - 0.5) * 1.5]); }
    for (const [x, z] of this.blips) { g.fillStyle = 'rgba(255,255,255,0.95)'; g.beginPath(); g.arc(x, z, 1.2, 0, 7); g.fill(); g.strokeStyle = 'rgba(255,80,60,0.9)'; g.lineWidth = 0.5; g.strokeRect(x - 3, z - 3, 6, 6); }
    if (s.player) { const px = (s.player.x + 210) / 420 * 512, pz = (s.player.z + 210) / 420 * 512; g.strokeStyle = '#59a8ff'; g.lineWidth = 0.6; g.beginPath(); g.arc(px, pz, 3, 0, 7); g.stroke(); }
    g.restore();
    // HUD overlay
    g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(W / 2 - 20, H / 2); g.lineTo(W / 2 - 6, H / 2); g.moveTo(W / 2 + 6, H / 2); g.lineTo(W / 2 + 20, H / 2);
    g.moveTo(W / 2, H / 2 - 20); g.lineTo(W / 2, H / 2 - 6); g.moveTo(W / 2, H / 2 + 6); g.lineTo(W / 2, H / 2 + 20); g.stroke();
    for (const [x, y, dx, dy] of [[40, 30, 1, 1], [W - 40, 30, -1, 1], [40, H - 30, 1, -1], [W - 40, H - 30, -1, -1]]) { g.beginPath(); g.moveTo(x, y + dy * 18); g.lineTo(x, y); g.lineTo(x + dx * 18, y); g.stroke(); }
    g.fillStyle = 'rgba(255,255,255,0.85)'; g.font = `11px ${MONO}`;
    g.fillText('ISR  WHT-HOT  NFOV', 12, 16); g.fillText(`ALT 1650 ft  SLR 0.9 km  TRK ${s.enemies.length}`, 12, H - 8);
    g.fillText(`10U EU ${41 + (SITES.outpost.x + 200) / 50 | 0}${String(Math.round(SITES.outpost.x + 210)).padStart(3, '0')} ${String(Math.round(-SITES.outpost.z + 210)).padStart(3, '0')}`, W - 180, 16);
    g.fillText(new Date(Date.UTC(2026, 9, 14, 21, 40) + t * 1000).toISOString().slice(11, 19) + 'Z', W - 84, H - 8);
    this._glass(g, W, H, 0.2);
  }

  _spec(s) {
    const g = this.spec.getContext('2d'), W = 512, H = 320, t = this.t;
    // scroll the waterfall down one row and add the current spectrum line
    const wg = this.waterG;
    wg.drawImage(this.water, 0, 2);
    const up = s.phase === 'hold' && !s.blocked ? 1 : s.phase === 'hold' ? 0.25 : 0;
    const line = wg.createImageData(512, 2);
    const spectrum = new Float32Array(512);
    for (let i = 0; i < 512; i++) {
      let v = 0.12 + Math.random() * 0.12 + 0.05 * Math.sin(i * 0.05 + t);
      v += 0.7 * Math.exp(-((i - 140) ** 2) / 30);                                 // FM net carrier
      v += 0.45 * Math.exp(-((i - 330) ** 2) / 12) * (0.6 + 0.4 * Math.sin(t * 3));  // HF burst
      v += up * (0.9 * Math.exp(-((i - 250) ** 2) / 900) + 0.15 * Math.random());     // wideband uplink
      spectrum[i] = v;
      const c = Math.min(1, v);
      const r = Math.min(255, c * 2.5 * 255 - 200), gg = Math.min(255, Math.max(0, c * 2.2 * 255 - 60)), b = Math.min(255, 120 + c * 200);
      for (let k = 0; k < 2; k++) line.data.set([Math.max(0, r), gg * 0.8, b * (1 - c * 0.5), 255], (k * 512 + i) * 4);
    }
    wg.putImageData(line, 0, 0);
    g.fillStyle = '#020406'; g.fillRect(0, 0, W, H);
    // spectrum trace
    g.strokeStyle = 'rgba(80,140,160,0.35)'; g.lineWidth = 1;
    for (let y = 30; y < 120; y += 18) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
    g.strokeStyle = '#8ef7ff'; g.lineWidth = 1.5; g.beginPath();
    for (let i = 0; i < 512; i++) { const y = 118 - Math.min(1.1, spectrum[i]) * 80; i ? g.lineTo(i, y) : g.moveTo(i, y); }
    g.stroke();
    g.drawImage(this.water, 0, 120, W, H - 120);
    g.fillStyle = '#8ef7ff'; g.font = `11px ${MONO}`;
    g.fillText('SPECTRUM  225–400 MHz   RBW 25 kHz', 8, 14);
    g.fillText(up ? 'UPLINK 317.950  ▲ TX' : 'UPLINK idle', W - 150, 14);
    this._glass(g, W, H, 0.15);
  }

  _chat(s) {
    const g = this.chat.getContext('2d'), W = 384, H = 240;
    g.fillStyle = '#e9ecef'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#2e5f8a'; g.fillRect(0, 0, W, 20);
    g.fillStyle = '#fff'; g.font = `bold 11px ${SANS}`; g.fillText('#timberline-ops  —  TacChat', 6, 14);
    const extra = s.phase === 'hold' ? [['2158', 'OVERWATCH', 'upload running, hold the room']] : s.phase === 'insertion' ? [] : [['2203', 'OVERWATCH', 'upload good. move to LZ HAWK'], ['2204', 'SHADOW 2-1', 'inbound, 4 min']];
    const lines = this.chatLines.concat(extra).slice(-12);
    g.font = `11px ${MONO}`;
    lines.forEach(([tm, who, msg], i) => {
      const y = 36 + i * 17;
      g.fillStyle = '#666'; g.fillText(tm, 6, y);
      g.fillStyle = who === 'OVERWATCH' ? '#a01818' : who.startsWith('SHADOW') ? '#1a5a1a' : '#1d3f8a'; g.fillText(who + ':', 42, y);
      g.fillStyle = '#111'; g.fillText(msg, 52 + who.length * 6.6, y);
    });
    g.fillStyle = '#fff'; g.fillRect(0, H - 22, W, 22); g.strokeStyle = '#aaa'; g.strokeRect(0.5, H - 21.5, W - 1, 21);
    g.fillStyle = '#333'; g.fillText('>' + ((this.t * 2 | 0) % 2 ? '|' : ''), 6, H - 7);
  }

  // LCD look: faint scanlines and a vignette so the screens don't read as flat stickers
  _glass(g, W, H, k = 0.25) {
    g.fillStyle = `rgba(0,0,0,${k * 0.5})`;
    for (let y = 0; y < H; y += 3) g.fillRect(0, y, W, 1);
    const v = g.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, W * 0.7);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, `rgba(0,0,0,${k * 1.6})`);
    g.fillStyle = v; g.fillRect(0, 0, W, H);
  }
}

// Rack activity: redraw only the LEDs into an emissive canvas.
export class RackLeds {
  constructor(rack) {
    this.rack = rack;
    this.c = canvas(rack.W, rack.H); this.g = this.c.getContext('2d');
    this.tex = canvasTex(this.c);
    this.acc = 0; this.t = 0;
  }
  update(dt, busy) {
    this.t += dt; this.acc += dt;
    if (this.acc < 1 / 15) return;
    this.acc = 0;
    const g = this.g; g.fillStyle = '#000'; g.fillRect(0, 0, this.rack.W, this.rack.H);
    for (const L of this.rack.leds) {
      let on = 1;
      if (L.kind === 'disk') on = Math.random() < 0.25 + busy * 0.6 ? 1 : 0.08;
      else if (L.kind === 'port') on = Math.random() < 0.55 + busy * 0.35 ? 1 : 0.1;
      else if (L.kind === 'warn') on = 0.05;
      else if (L.kind === 'status') on = L.col === '#ff3030' ? ((this.t * 2 | 0) % 2 ? 1 : 0.1) * (busy ? 0 : 1) + 0.04 : 1;
      if (L.kind === 'lcd' || L.kind === 'modem') {
        g.fillStyle = L.col; g.globalAlpha = 0.55; g.fillRect(L.x, L.y, L.w, L.h); g.globalAlpha = 1;
        g.fillStyle = '#000'; g.font = `8px ${MONO}`;
        g.fillText(L.kind === 'lcd' ? `LOAD ${30 + busy * 40 | 0}%` : busy ? 'TX 317.950 LOCK' : 'RX ONLY  LOCK', L.x + 3, L.y + L.h / 2 + 3);
        continue;
      }
      g.globalAlpha = on; g.fillStyle = L.col; g.fillRect(L.x, L.y, L.w, L.h);
    }
    g.globalAlpha = 1;
    this.tex.needsUpdate = true;
  }
}
