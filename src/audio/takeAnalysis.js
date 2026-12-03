// Gunshot take analysis (pure: runs in the browser at load and in node for offline checks).
// Generated "single shot" takes are messy: some have a quiet lead-in of up to 60 ms before the real blast, some
// hold a second shot, and their tone varies by several dB from take to take. A sound designer cleans each
// take by hand (trim to the transient, cut at the next shot, match the EQ); this does the same, measured:
//   off:    where the blast starts (the first 2.5 ms window within 6 dB of peak, minus 2 ms of pre-roll), so the body
//           lines up with the synthesized crack instead of with whatever rustle precedes it
//   end:    where a second shot begins (from below -13 dB back to within 6 dB of peak, at least 100 ms after a first blast
//           that itself reached within 4 dB of peak), or null
//   lowDb / highDb: band energy (<160 Hz, >2.8 kHz) relative to the full band over the first 140 ms
export function analyzeTake(x, sr) {
  const w = Math.max(1, Math.round(0.0025 * sr));
  const env = [];
  for (let s = 0; s + w <= x.length; s += w) { let a = 0; for (let k = 0; k < w; k++) a = Math.max(a, Math.abs(x[s + k])); env.push(a); }
  const pk = Math.max(1e-9, ...env);
  let on = env.findIndex((e) => e >= pk * 0.5);
  if (on < 0) on = 0;
  const off = Math.max(0, on * w - Math.round(0.002 * sr)) / sr;
  // a second shot: a sharp rise back to near the peak after the first blast has decayed a little
  const db = env.map((e) => 20 * Math.log10(e / pk + 1e-9));
  let end = null;
  const minGap = Math.round(0.1 * sr / w), look = Math.round(0.02 * sr / w);
  for (let j = on + minGap; j < db.length; j++) {
    let m = 0; for (let k = 1; k <= look; k++) m = Math.min(m, db[j - k]);
    if (db[j] > -6 && m < -13 && db[j] - m > 10) { // a real gap, then a blast near peak: not the body's own flutter
      let first = -99; for (let k = on; k < j - look; k++) first = Math.max(first, db[k]);
      if (first > -4) end = Math.max(off + 0.03, (j - look * 0.5) * w / sr); // only if the first shot was the full blast
      break;
    }
  }
  // tone over the shot's first 140 ms
  const a0 = Math.floor(off * sr), a1 = Math.min(x.length, a0 + Math.floor(0.14 * sr));
  const kl = Math.exp(-2 * Math.PI * 160 / sr), kh = Math.exp(-2 * Math.PI * 2800 / sr);
  let yl = 0, yh = 0, el = 0, eh = 0, et = 0;
  for (let i = a0; i < a1; i++) {
    yl = (1 - kl) * x[i] + kl * yl; yh = (1 - kh) * x[i] + kh * yh;
    const hi = x[i] - yh;
    el += yl * yl; eh += hi * hi; et += x[i] * x[i];
  }
  const rel = (e) => 10 * Math.log10((e + 1e-12) / (et + 1e-12));
  return { off, end, lowDb: rel(el), highDb: rel(eh) };
}

// Per-take corrective shelves that pull every take of a family to the family's median tone (clamped).
export function toneMatch(metas, clampDb = 5) {
  const med = (a) => { const s = [...a].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
  const lo = med(metas.map((m) => m.lowDb)), hi = med(metas.map((m) => m.highDb));
  const c = (v) => Math.max(-clampDb, Math.min(clampDb, v));
  for (const m of metas) { m.lowFix = c(lo - m.lowDb); m.highFix = c(hi - m.highDb); }
  return metas;
}
