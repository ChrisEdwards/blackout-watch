// Armory: the weapon inspector on the loadout screen, modelled on the gunsmith / armory screens of modern shooters.
// - a blueprint schematic drawn from the real in-game 3D model (an orthographic right elevation, edge-detected line
//   art with dimension lines and labelled parts), generated once per weapon and cached;
// - stat bars normalised across the player's arsenal, with Call of Duty-style green / red deltas against your pick;
// - a spec sheet and a shots-to-kill-by-range table computed from the same damage, falloff and ballistics rules
//   the game uses, so what it says is what you get.
import * as THREE from 'three';
import { WEAPONS, computeDamage, HP_MAX, GRAVITY, HITSCAN_RANGE } from '../rules/rules.js';
import { buildWeaponModel, initWeaponMaterials } from '../weapons/models.js';

const ARSENAL = ['MK18', 'M24', 'M4A1', 'M249', 'BENELLI', 'G19', 'M17', 'M9A3'];
const RANGES = [10, 25, 50, 100, 150, 250];
const TORSO_R = 0.24;  // m: rough torso radius used for shotgun pellet hit fraction

const clamp01 = x => Math.max(0, Math.min(1, x));

// shots for a kill at distance d (torso / head, unarmored or heavy). Shotguns count expected pellet hits.
export function shotsToKill(w, d, zone = 'torso', armor = 0) {
  let per = computeDamage(w, zone, d, armor);
  if (w.pellets) {
    const cone = d * Math.tan(THREE.MathUtils.degToRad(w.pelletSpread / 2));
    const frac = cone <= 0 ? 1 : Math.min(1, (TORSO_R / cone) ** 2);
    per *= w.pellets * (zone === 'head' ? Math.min(frac, 0.35) : frac);
  }
  return per <= 0 ? Infinity : Math.ceil((HP_MAX - 1e-6) / per);
}
const ttkMs = (w, n) => (n - 1) * 60000 / w.rpm;

// 0..1 bars, normalised over the player's weapons
export function weaponBars(w) {
  const per = w.damage * (w.pellets || 1);
  const maxZoom = Math.max(...w.zoom);
  return {
    DAMAGE: clamp01(Math.sqrt(Math.min(1, per / 90))),
    'FIRE RATE': clamp01(w.rpm / 900),
    RANGE: clamp01(Math.sqrt(w.falloff[1] / 400)),
    ACCURACY: clamp01(0.55 * (1 - w.hipSpread / 6.5) + 0.45 * Math.min(1, (maxZoom - 1) / 5)),
    CONTROL: clamp01(1 - (w.recoil.v + w.recoil.h * 1.5) / 3.7),
    HANDLING: clamp01(1 - (w.adsTime - 0.1) / 0.28),
    MOBILITY: clamp01(1 - w.weight / 8.2),
  };
}

const opticName = w => ({ holo: 'Holographic 1×', lpvo: `LPVO ${w.zoom.join('–')}×`, scope: `Rifle scope ${w.zoom.join('–')}×`, iron: 'Iron sights' })[w.optic] || 'Iron sights';
const actionName = w => (w.modes.includes('bolt') ? 'Bolt action' : w.modes.includes('auto') ? (w.modes.includes('semi') ? 'Auto / semi' : 'Full auto') : 'Semi-auto');
const feedName = w => (w.perShell ? `${w.mag}-shell tube` : w.kind === 'lmg' ? `${w.mag}-round belt` : `${w.mag}-round mag`);
const dropAt = (w, d) => 0.5 * GRAVITY * (d / w.velocity) ** 2;

export class Armory {
  constructor(renderer, tex) {
    this.renderer = renderer;
    this.tex = tex;
    this.cache = {};
  }

  // ---------------- blueprint schematic ----------------
  schematic(id) {
    if (this.cache[id]) return this.cache[id];
    if (!this._matsReady) { initWeaponMaterials(this.tex); this._matsReady = true; }
    const w = WEAPONS[id];
    const model = buildWeaponModel(w.model);
    const ud = model.userData;
    for (const k of ['leftHand', 'rightHand']) if (ud[k]) { ud[k].visible = false; if (ud[k].userData.arm) ud[k].userData.arm.visible = false; }
    if (ud.flash) ud.flash.visible = false;
    for (const r of ud.reticle || []) r.visible = false;
    model.traverse(o => { if (o.isMesh && o.material && o.material.transparent) o.visible = false; });
    model.updateMatrixWorld(true);
    const box = new THREE.Box3();
    model.traverseVisible(o => { if (o.isMesh) box.expandByObject(o); });
    const size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());

    const DPR = 2, CW = 640, CH = 330;              // logical canvas size (CSS px)
    const W = CW * DPR, H = CH * DPR;
    const pxPerM = Math.min((CW - 90) / size.z, (CH - 150) / size.y) * DPR;
    const side = this._lineArt(model, box, 'side', pxPerM);

    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    // blueprint ground + grid (minor 1 cm, major 10 cm, at true scale)
    const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#0a1a2b'); bg.addColorStop(1, '#071321');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    const cm = pxPerM * 0.01;
    for (let k = 0, x = 0; x < W; k++, x += cm) { g.fillStyle = k % 10 ? 'rgba(143,227,255,0.035)' : 'rgba(143,227,255,0.09)'; g.fillRect(Math.round(x), 0, 1, H); }
    for (let k = 0, y = 0; y < H; k++, y += cm) { g.fillStyle = k % 10 ? 'rgba(143,227,255,0.035)' : 'rgba(143,227,255,0.09)'; g.fillRect(0, Math.round(y), W, 1); }

    const sideX = (W - side.w) / 2 + 8 * DPR, sideY = 62 * DPR + ((CH - 150) * DPR - side.h) / 2;
    g.drawImage(side.canvas, sideX, sideY);

    // projection: x = -z (muzzle to the right), y = -y
    const sp = v => [sideX + (box.max.z - v.z) * pxPerM + side.pad, sideY + (box.max.y - v.y) * pxPerM + side.pad];
    const ink = 'rgba(207,239,255,0.9)', faint = 'rgba(143,227,255,0.55)';
    g.lineWidth = DPR; g.strokeStyle = faint; g.fillStyle = ink;
    g.font = `600 ${10 * DPR}px "JetBrains Mono", ui-monospace, monospace`;
    g.textBaseline = 'middle';

    // ---- part callouts ----
    const wp = o => o.getWorldPosition(new THREE.Vector3());
    const pts = [];
    if (ud.muzzle) pts.push([w.suppressed ? 'SUPPRESSOR' : 'MUZZLE', wp(ud.muzzle).add(new THREE.Vector3(0, 0, w.suppressed ? 0.09 : 0.02))]);
    if (ud.sight) pts.push([opticName(w).toUpperCase(), model.localToWorld(ud.sight.clone()).add(new THREE.Vector3(0, 0, -0.06))]);
    if (ud.mag) pts.push([w.kind === 'lmg' ? 'AMMO POUCH · 100 RD' : w.perShell ? `TUBE · ${w.mag} SHELLS` : `MAGAZINE · ${w.mag} RD`, wp(ud.mag).add(new THREE.Vector3(0, w.kind === 'pistol' ? 0.03 : -0.03, 0))]);
    if (ud.eject) pts.push(['EJECTION PORT', wp(ud.eject)]);
    if (ud.cover) pts.push(['FEED COVER', wp(ud.cover).add(new THREE.Vector3(0, 0, 0.1))]);
    if (ud.bolt && w.kind === 'sniper') pts.push(['BOLT', wp(ud.bolt)]);
    if (w.kind === 'pistol' && ud.bolt) pts.push(['SLIDE', wp(ud.bolt).add(new THREE.Vector3(0, 0.01, -0.04))]);
    if (w.bipod) pts.push(['BIPOD (FOLDED)', new THREE.Vector3(0, 0.012, -0.45)]);
    const proj = pts.map(([label, v]) => { const [x, y] = sp(v); return { label, x, y }; }).sort((a, b) => a.x - b.x);
    // alternate rows above the side view; push labels apart so they never overlap
    const rows = [[], []];
    proj.forEach((p, i) => {
      const row = i % 2, tw = g.measureText(p.label).width + 14 * DPR;
      let lx = Math.min(W - tw - 8 * DPR, Math.max(8 * DPR, p.x - tw / 2));
      const prev = rows[row][rows[row].length - 1];
      if (prev && lx < prev.r + 10 * DPR) lx = prev.r + 10 * DPR;
      rows[row].push({ ...p, lx, r: lx + tw, ly: (row ? 34 : 16) * DPR });
    });
    for (const r of rows.flat()) {
      g.strokeStyle = faint;
      g.beginPath(); g.moveTo(r.x, r.y); g.lineTo(r.x, r.ly + 7 * DPR); g.lineTo(Math.min(Math.max(r.x, r.lx), r.r), r.ly + 7 * DPR); g.stroke();
      g.beginPath(); g.arc(r.x, r.y, 2.2 * DPR, 0, Math.PI * 2); g.fillStyle = '#ffb347'; g.fill();
      g.fillStyle = ink; g.fillText(r.label, r.lx + 7 * DPR, r.ly);
    }

    // ---- dimension lines ----
    const dimH = (x0, x1, y, text) => {
      g.strokeStyle = faint; g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke();
      for (const [x, s] of [[x0, 1], [x1, -1]]) {
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + s * 7 * DPR, y - 3 * DPR); g.lineTo(x + s * 7 * DPR, y + 3 * DPR); g.closePath(); g.fillStyle = faint; g.fill();
        g.beginPath(); g.moveTo(x, y - 6 * DPR); g.lineTo(x, y + 6 * DPR); g.stroke();
      }
      const tw = g.measureText(text).width + 12 * DPR, mx = (x0 + x1) / 2;
      g.fillStyle = '#0a1a2b'; g.fillRect(mx - tw / 2, y - 7 * DPR, tw, 14 * DPR);
      g.fillStyle = ink; g.textAlign = 'center'; g.fillText(text, mx, y); g.textAlign = 'left';
    };
    const dimV = (x, y0, y1, text) => {
      g.strokeStyle = faint; g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y1); g.stroke();
      for (const y of [y0, y1]) { g.beginPath(); g.moveTo(x - 6 * DPR, y); g.lineTo(x + 6 * DPR, y); g.stroke(); }
      g.save(); g.translate(x - 10 * DPR, (y0 + y1) / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.fillStyle = ink; g.fillText(text, 0, 0); g.restore();
    };
    // dimensions are the real weapon's published figures; the drawing keeps the model's proportions at that scale
    const k = w.dims ? w.dims.oal / 1000 / size.z : 1;
    const mm = m => `${Math.round(m * k * 1000)} mm`;
    const x0 = sideX + side.pad, x1 = sideX + side.pad + size.z * pxPerM;
    dimH(x0, x1, sideY + side.h + 18 * DPR, `OAL ${mm(size.z)}`);
    dimV(x0 - 16 * DPR, sideY + side.pad, sideY + side.pad + size.y * pxPerM, mm(size.y));
    // barrel length: muzzle to the chamber (≈ receiver face)
    if (ud.muzzle) {
      const mz = wp(ud.muzzle).z + (w.suppressed ? 0.17 : 0), chamber = w.kind === 'pistol' ? mz + (w.dims ? w.dims.barrel / 1000 / k : 0.1) : w.kind === 'sniper' ? -0.06 : w.kind === 'lmg' ? -0.12 : w.kind === 'shotgun' ? -0.08 : -0.07;
      const bx0 = sp(new THREE.Vector3(0, 0, chamber))[0], bx1 = sp(new THREE.Vector3(0, 0, mz))[0];
      const by = sideY + side.h + 44 * DPR;
      g.globalAlpha = 0.8; dimH(bx0, bx1, by, `BBL ${w.dims ? w.dims.barrel + ' mm' : mm(chamber - mz)}`); g.globalAlpha = 1;
    }
    // view labels + title block
    g.font = `600 ${9 * DPR}px "JetBrains Mono", ui-monospace, monospace`;
    g.fillStyle = 'rgba(143,227,255,0.6)';
    g.fillText('RIGHT ELEVATION', 12 * DPR, H - 12 * DPR);
    const scale = Math.round(k / ((pxPerM / DPR) * 0.000264583));
    const tb = `BW-ARMORY  ·  DWG ${id}-01  ·  ${w.cal}  ·  SCALE 1:${scale}`;
    g.textAlign = 'right'; g.fillText(tb, W - 12 * DPR, H - 12 * DPR); g.textAlign = 'left';
    g.strokeStyle = 'rgba(143,227,255,0.3)'; g.strokeRect(DPR * 4, DPR * 4, W - DPR * 8, H - DPR * 8);

    model.traverse(o => { if (o.isMesh) o.geometry.dispose(); });
    this.cache[id] = cv;
    return cv;
  }

  // Orthographic normal + depth render of the model, turned into technical line art on the CPU:
  // silhouette, depth steps between overlapping parts, and creases between faces become lines; the fill is a faint
  // lambert wash so parts read as solid.
  _lineArt(model, box, view, pxPerM) {
    const size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
    const pad = 6;
    const wM = size.z, hM = view === 'side' ? size.y : size.x;
    const w = Math.ceil(wM * pxPerM) + pad * 2, h = Math.ceil(hM * pxPerM) + pad * 2;
    const hw = w / pxPerM / 2, hh = h / pxPerM / 2;
    const cam = new THREE.OrthographicCamera(-hw, hw, hh, -hh, 0.01, 4);
    if (view === 'side') { cam.position.set(ctr.x + 2, ctr.y, ctr.z); cam.up.set(0, 1, 0); }
    else { cam.position.set(ctr.x, ctr.y + 2, ctr.z); cam.up.set(-1, 0, 0); }
    cam.near = 2 - 0.4; cam.far = 2 + 0.4;
    cam.lookAt(ctr); cam.updateProjectionMatrix(); cam.updateMatrixWorld();

    const scene = new THREE.Scene();
    const parent = model.parent; scene.add(model);
    scene.overrideMaterial = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      vertexShader: 'varying vec3 vN; void main(){ vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec3 vN; void main(){ vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n; gl_FragColor = vec4(n * 0.5 + 0.5, max(gl_FragCoord.z, 0.004)); }',
    });
    const r = this.renderer;
    const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, depthBuffer: true });
    const prevRT = r.getRenderTarget(), prevCol = r.getClearColor(new THREE.Color()), prevA = r.getClearAlpha();
    r.setRenderTarget(rt); r.setClearColor(0x000000, 0); r.clear(); r.render(scene, cam);
    const buf = new Uint8Array(w * h * 4);
    r.readRenderTargetPixels(rt, 0, 0, w, h, buf);
    r.setRenderTarget(prevRT); r.setClearColor(prevCol, prevA);
    rt.dispose(); scene.overrideMaterial.dispose();
    scene.remove(model); if (parent) parent.add(model);

    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d'), im = g.createImageData(w, h), out = im.data;
    const at = (x, y) => ((h - 1 - y) * w + x) * 4;   // GL rows are bottom-up
    const L = new THREE.Vector3(-0.3, 0.8, 0.5).normalize();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = at(x, y), a = buf[i + 3];
      let e = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const j = at(xx, yy), b = buf[j + 3];
        if ((a > 0) !== (b > 0)) { e = 1; break; }
        if (!a) continue;
        if (Math.abs(a - b) > 3) e = Math.max(e, b < a ? 0.95 : 0.6);   // depth step (the nearer side draws strongest)
        const nd = ((buf[i] - 128) * (buf[j] - 128) + (buf[i + 1] - 128) * (buf[j + 1] - 128) + (buf[i + 2] - 128) * (buf[j + 2] - 128)) / (127 * 127);
        if (nd < 0.8) e = Math.max(e, 0.55);
      }
      const o = (y * w + x) * 4;
      if (e > 0 && (a > 0 || e === 1)) { out[o] = 214; out[o + 1] = 242; out[o + 2] = 255; out[o + 3] = Math.round(255 * e); }
      else if (a > 0) {
        const nx = buf[i] / 127.5 - 1, ny = buf[i + 1] / 127.5 - 1, nz = buf[i + 2] / 127.5 - 1;
        const lam = Math.max(0, nx * L.x + ny * L.y + nz * L.z);
        out[o] = 120; out[o + 1] = 200; out[o + 2] = 255; out[o + 3] = Math.round(18 + 34 * lam);
      }
    }
    g.putImageData(im, 0, 0);
    return { canvas: cv, w, h, pad };
  }

  // ---------------- panel ----------------
  // id: the weapon to show; base: the weapon it is compared against (your current pick), or null.
  html(id, base) {
    const w = WEAPONS[id], b = base && base !== id ? WEAPONS[base] : null;
    const bars = weaponBars(w), bb = b ? weaponBars(b) : null;
    const barHtml = Object.entries(bars).map(([k, v]) => {
      const o = bb ? bb[k] : v, lo = Math.min(v, o), hi = Math.max(v, o);
      const delta = bb && Math.abs(v - o) > 0.01 ? (v > o ? 'up' : 'down') : '';
      return `<div class="ab"><span>${k}</span><i><b style="width:${lo * 100}%"></b>${delta ? `<em class="${delta}" style="left:${lo * 100}%;width:${(hi - lo) * 100}%"></em>` : ''}</i><u class="${delta}">${delta ? (v > o ? '+' : '−') + Math.round(Math.abs(v - o) * 100) : ''}</u></div>`;
    }).join('');
    const spec = [
      ['Calibre', w.cal], ['Action', actionName(w)], ['Rate of fire', w.modes.includes('bolt') ? `${w.rpm} rpm (cycled)` : `${w.rpm} rpm`],
      ['Feed', `${feedName(w)} · ${w.reserve} spare`], ['Optic', opticName(w)], ['Muzzle velocity', `${w.velocity} m/s`],
      ['Reload', w.perShell ? `${w.reload.toFixed(1)} s / shell` : `${w.reload.toFixed(1)} s · empty ${w.reloadEmpty.toFixed(1)} s`],
      ['Drop @ 200 m', `${Math.round(dropAt(w, 200) * 100)} cm`], ['Weight', `${w.weight.toFixed(1)} kg`],
      ['Signature', w.suppressed ? 'Suppressed · no tracers' : w.tracerEvery ? `Tracer every ${w.tracerEvery === 1 ? 'round' : w.tracerEvery + ' rounds'}` : 'Unsuppressed'],
    ].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
    const cell = (n, ms) => (n > 12 || !isFinite(n) ? '<td class="x">—</td>' : `<td class="s${Math.min(n, 6)}">${n}<small>${n > 1 ? Math.round(ms) + ' ms' : 'one shot'}</small></td>`);
    const rows = [['BODY', 'torso', 0], ['HEAD', 'head', 0], ['HEAVY', 'torso', 0.15]].map(([lab, zone, arm]) =>
      `<tr><th>${lab}</th>${RANGES.map(d => { const n = shotsToKill(w, d, zone, arm); return cell(n, ttkMs(w, n)); }).join('')}</tr>`).join('');
    return `
      <div class="arm-head"><div><div class="arm-kicker">${w.slot === 'secondary' ? 'SIDEARM' : 'PRIMARY'} · ${w.tags}</div><div class="arm-name">${w.name}</div></div>
        ${b ? `<div class="arm-vs">VS <b>${b.name}</b></div>` : ''}</div>
      <div class="arm-body">
        <div class="arm-print"><canvas></canvas><div class="arm-scan"></div></div>
        <div class="arm-side"><p class="arm-desc">${w.desc}</p><div class="arm-bars">${barHtml}</div></div>
      </div>
      <div class="arm-foot">
        <dl class="arm-spec">${spec}</dl>
        <div class="arm-stk"><div class="arm-cap">SHOTS TO KILL · TIME TO KILL <span>(HEAVY = PLATE CARRIER, ${HITSCAN_RANGE} m+ IS PROJECTILE)</span></div>
          <table><tr><th></th>${RANGES.map(d => `<th>${d} m</th>`).join('')}</tr>${rows}</table></div>
      </div>`;
  }

  // Fill a container; keeps the previous schematic in place until the new one is drawn.
  show(el, id, base) {
    if (el.dataset.id === id && el.dataset.base === String(base)) return;
    el.dataset.id = id; el.dataset.base = String(base);
    el.innerHTML = this.html(id, base);
    const src = this.schematic(id), cv = el.querySelector('canvas');
    cv.width = src.width; cv.height = src.height; cv.getContext('2d').drawImage(src, 0, 0);
    el.classList.remove('swap'); void el.offsetWidth; el.classList.add('swap');
  }

  // build every schematic up front so hovering is instant, letting the page breathe between them
  async prewarm() { for (const id of ARSENAL) { this.schematic(id); await new Promise(r => setTimeout(r, 0)); } }
}
