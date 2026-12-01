// Records the game's sound effects with the ElevenLabs CLI (text-to-sound-effects).
//
//   node scripts/audio/sfx.mjs list                      every sound and what still needs recording
//   node scripts/audio/sfx.mjs record [names…] [--force]   record new / changed sounds into public/audio/sfx/
//   node scripts/audio/sfx.mjs drop <name> <take…>        reject takes (1-based) without re-recording
//   node scripts/audio/sfx.mjs sheet [names…]             spectrogram contact sheets -> audio-raw/sheets/
//
// Brief: scripts/audio/sfx-brief.json. One-shots get several takes (the game never plays the same take
// twice running); "split" generations are cut into single hits (footsteps, casings). One-shots are mono,
// trimmed and peak-normalised; loops keep their length and stereo image (the engine crossfades the seam).
import { spawnSync } from 'node:child_process';
import { renameSync } from 'node:fs';
import { el, ff, duration, peakDb, meanDb, segments, hash, pool, readJson, writeJson, existsSync, mkdirSync, rmSync, readdirSync, join, ROOT, PUB, RAW } from './lib.mjs';

const BRIEF = join(ROOT, 'scripts/audio/sfx-brief.json');
const OUT = join(PUB, 'sfx');
const MANIFEST = join(PUB, 'sfx.json');
const RAWDIR = join(RAW, 'sfx');
const STEREO = new Set(['rainLoop', 'rainHeavy', 'windLoop', 'forestLoop', 'fogLoop', 'thunder', 'thunderClose', 'explosionBig']);

const brief = () => readJson(BRIEF);
const manifest = () => readJson(MANIFEST, {});
const sigOf = (b, spec) => hash(b.model, b.style, spec);
// what the API call depends on; anything else in the spec (gain, shape, reject…) only re-finishes the cached raws
const genSigOf = (b, { p, s, n, pi, loop }) => hash(b.model, b.style, p, s, n, pi, loop);
const prompts = (spec) => (Array.isArray(spec.p) ? spec.p : [spec.p]);

async function generate(b, spec, i, rawFile) {
  const text = `${prompts(spec)[i % prompts(spec).length]}. ${b.style}`;
  await el(['text-to-sound-effects', 'convert', '--text', text, '--duration-seconds', String(spec.s), '--model-id', b.model,
    '--prompt-influence', String(spec.pi ?? 0.45), '--loop', String(!!spec.loop), '--output-format', 'mp3_44100_192', '-o', rawFile]);
}

/** mono, silence trimmed both ends, short fades, peak -1 dBFS */
/** shape = [hold, tau]: full level for `hold` s, then an exponential decay (turns a sustained take into a hit) */
function finishOneShot(src, out, { ss, to, fadeIn = 0.004, stereo = false, shape } = {}) {
  const tmp = out + '.tmp.wav';
  const cut = ss != null ? ['-ss', ss.toFixed(3), '-to', to.toFixed(3)] : [];
  const env = shape ? `,volume='if(lt(t,${shape[0]}),1,exp(-(t-${shape[0]})/${shape[1]}))':eval=frame` : '';
  ff([...cut, '-i', src, '-ac', stereo ? '2' : '1', '-af', `silenceremove=start_periods=1:start_threshold=-48dB${env},areverse,silenceremove=start_periods=1:start_threshold=-62dB,areverse`, tmp]);
  const d = duration(tmp);
  if (!(d > 0.03)) { rmSync(tmp, { force: true }); return false; }
  const gain = -1 - peakDb(tmp);
  const fo = Math.min(0.06, d * 0.2);
  ff(['-i', tmp, '-af', `volume=${gain.toFixed(2)}dB,afade=t=in:d=${fadeIn},afade=t=out:st=${(d - fo).toFixed(3)}:d=${fo.toFixed(3)}`, '-ar', '44100', '-b:a', stereo ? '192k' : '128k', out]);
  rmSync(tmp);
  return true;
}
function finishLoop(src, out, stereo) {
  const gain = -1 - peakDb(src);
  ff(['-i', src, '-ac', stereo ? '2' : '1', '-af', `volume=${gain.toFixed(2)}dB`, '-ar', '44100', '-b:a', stereo ? '160k' : '128k', out]);
}

function list() {
  const b = brief(), m = manifest();
  let secs = 0;
  for (const [n, spec] of Object.entries(b.sounds)) {
    const e = m[n], st = !e ? 'MISSING' : e.sig !== sigOf(b, spec) ? 'STALE  ' : 'ok     ';
    if (st !== 'ok     ') secs += spec.s * (spec.n ?? 1);
    console.log(`${st} ${n.padEnd(15)} ${e ? `${e.files.length} take(s)` : ''}`);
  }
  console.log(`\nto record: ${secs.toFixed(0)} s of audio`);
}

async function record(only, force) {
  const b = brief(), m = manifest();
  mkdirSync(OUT, { recursive: true }); mkdirSync(RAWDIR, { recursive: true });
  const jobs = [];
  for (const [n, spec] of Object.entries(b.sounds)) {
    const sig = sigOf(b, spec);
    if (only.length && !only.includes(n)) continue;
    if (!force && m[n]?.sig === sig) continue;
    const gens = spec.loop ? 1 : (spec.n ?? 1);
    const raws = Array.from({ length: gens }, (_, i) => join(RAWDIR, `${n}-${i + 1}.mp3`));
    const genSig = genSigOf(b, spec);
    const cached = !force && m[n]?.gen === genSig && raws.every(existsSync);
    // one job per generation so the pool spreads them; the last one to finish assembles the takes
    let left = gens;
    const assemble = () => {
      for (const f of m[n]?.files ?? []) rmSync(join(OUT, f), { force: true });
      const files = [];
      const stereo = STEREO.has(n);
      if (spec.loop) { const f = `${n}.mp3`; finishLoop(raws[0], join(OUT, f), stereo); files.push(f); }
      else for (const raw of raws) {
        if (spec.split) {
          // the loudest separate hits, in time order
          // single hits only: drop slivers, cap merged hits at their first 0.5 s
          const segs = segments(raw).filter(([a, z]) => z - a > 0.1).map(([a, z]) => [Math.max(0, a - 0.012), Math.min(z + 0.06, a + 0.5)]);
          for (const [a, z] of segs.slice(0, spec.split)) { const f = `${n}-${files.length + 1}.mp3`; if (finishOneShot(raw, join(OUT, f), { ss: a, to: z, shape: spec.shape })) files.push(f); }
        } else {
          const f = `${n}-${files.length + 1}.mp3`;
          const cut = spec.skip ? { ss: spec.skip, to: spec.s } : {};
          if (finishOneShot(raw, join(OUT, f), { ...cut, fadeIn: spec.fadeIn ?? 0.004, stereo, shape: spec.shape })) files.push(f);
        }
      }
      // rejected takes (by number) are removed and the rest renumbered
      const reject = new Set(spec.reject ?? []);
      const kept = files.filter((_, i) => !reject.has(i + 1)).map((f, i) => { const g = spec.loop ? f : `${n}-${i + 1}.mp3`; if (g !== f) renameSync(join(OUT, f), join(OUT, g + '.tmp')); return g; });
      for (const f of files.filter((_, i) => reject.has(i + 1))) rmSync(join(OUT, f), { force: true });
      for (const g of kept) if (existsSync(join(OUT, g + '.tmp'))) renameSync(join(OUT, g + '.tmp'), join(OUT, g));
      m[n] = { files: kept, gain: spec.g ?? 1, loop: !!spec.loop, sig, gen: genSig };
      writeJson(MANIFEST, m);
      console.log(`  ✓ ${n} (${kept.length} take${kept.length === 1 ? '' : 's'}${cached ? ', re-finished' : ''})`);
    };
    if (cached) { assemble(); continue; }
    for (let i = 0; i < gens; i++) jobs.push(async () => { await generate(b, spec, i, raws[i]); if (--left === 0) assemble(); });
  }
  console.log(`${jobs.length} generation(s) to record`);
  const failed = await pool(jobs, 6);
  for (const n of Object.keys(m)) if (!b.sounds[n]) delete m[n];
  writeJson(MANIFEST, m);
  if (failed.length) { console.log(`${failed.length} failed; run again to retry`); process.exitCode = 1; }
}

function drop(name, takes) {
  const b = brief(), spec = b.sounds[name];
  if (!spec) throw new Error(`no sound '${name}' in the brief`);
  // take numbers refer to the current (already-filtered) list; map them back to the unfiltered numbering
  const prev = [...(spec.reject ?? [])].sort((x, y) => x - y), all = [];
  for (let i = 1, k = 0; k < 64; i++) if (!prev.includes(i)) { all.push(i); k++; }
  spec.reject = [...new Set([...prev, ...takes.map((t) => all[t - 1])])].sort((x, y) => x - y);
  writeJson(BRIEF, b);
  console.log(`${name}: rejecting raw takes ${spec.reject.join(', ')}; run record ${name} to re-finish`);
}

/** spectrogram contact sheets: one labelled tile per take, a row per sound, 10 sounds per sheet (ImageMagick) */
function sheet(only) {
  const m = manifest(), dir = join(RAW, 'sheets'), tmp = join(dir, 'tiles');
  rmSync(dir, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
  const rows = [];
  for (const n of Object.keys(m).filter((k) => !only.length || only.includes(k))) {
    const tiles = m[n].files.slice(0, 8).map((f, i) => {
      const png = join(tmp, `${n}-${i + 1}.png`), src = join(OUT, f);
      ff(['-i', src, '-lavfi', 'showspectrumpic=s=200x64:legend=0:scale=log', png]);
      return ['-label', `${n} #${i + 1}  ${duration(src).toFixed(2)}s  ${meanDb(src).toFixed(0)}dB`, png];
    });
    if (!tiles.length) continue;
    const row = join(tmp, `row-${n}.png`);
    spawnSync('montage', [...tiles.flat(), '-tile', '8x1', '-geometry', '+2+2', '-font', '/System/Library/Fonts/Supplemental/Arial.ttf', '-pointsize', '10', '-background', '#222', '-fill', '#ffd060', row]);
    rows.push(row);
  }
  const out = [];
  for (let i = 0; i < rows.length; i += 10) {
    const f = join(dir, `sheet-${out.length + 1}.png`);
    spawnSync('magick', [...rows.slice(i, i + 10), '-background', '#222', '-append', f]);
    out.push(f);
  }
  console.log(out.join('\n'));
}

const [cmd, ...rest] = process.argv.slice(2);
const args = rest.filter((a) => !a.startsWith('--'));
const main = async () => {
  if (!cmd || cmd === 'list') return list();
  if (cmd === 'record') return record(args, rest.includes('--force'));
  if (cmd === 'drop') return drop(args[0], args.slice(1).map(Number));
  if (cmd === 'sheet') return sheet(args);
  console.log('usage: node scripts/audio/sfx.mjs list | record [names…] [--force] | drop <name> <take…> | sheet [names…]');
};
main().catch((e) => { console.error(String(e.message ?? e)); process.exit(1); });
