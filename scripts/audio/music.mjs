// Composes the score with the ElevenLabs CLI (music compose).
//
//   node scripts/audio/music.mjs list | record [ids…] [--force]
//
// Brief: scripts/audio/music-brief.json. Tracks are stereo, loudness-normalised to -16 LUFS; loops get
// their seam crossfaded by the engine.
import { el, ff, duration, hash, pool, readJson, writeJson, mkdirSync, join, ROOT, PUB, RAW } from './lib.mjs';

const BRIEF = join(ROOT, 'scripts/audio/music-brief.json');
const OUT = join(PUB, 'music');
const MANIFEST = join(PUB, 'music.json');
const sigOf = (b, t) => hash(b.style, t.prompt, t.seconds);

async function record(only, force) {
  const b = readJson(BRIEF), m = readJson(MANIFEST, {});
  mkdirSync(OUT, { recursive: true }); mkdirSync(join(RAW, 'music'), { recursive: true });
  const todo = Object.entries(b.tracks).filter(([id, t]) => (!only.length || only.includes(id)) && (force || m[id]?.sig !== sigOf(b, t)));
  console.log(`${todo.length} track(s) to compose`);
  const failed = await pool(todo.map(([id, t]) => async () => {
    const raw = join(RAW, 'music', `${id}.mp3`), file = `${id}.mp3`;
    // the request goes as --json: the CLI's flag validation insists on the structured music_prompt otherwise
    const body = { prompt: `${t.prompt}. ${b.style}`, music_length_ms: t.seconds * 1000, force_instrumental: true };
    await el(['music', 'compose', '--json', JSON.stringify(body), '--output-format', 'mp3_44100_128', '-o', raw]);
    ff(['-i', raw, '-ac', '2', '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-ar', '44100', '-b:a', '128k', join(OUT, file)]);
    m[id] = { file, loop: !!t.loop, gain: t.gain ?? 1, dur: +duration(join(OUT, file)).toFixed(1), sig: sigOf(b, t) };
    writeJson(MANIFEST, m);
    console.log(`  ✓ ${id} (${m[id].dur}s)`);
  }), 3);
  if (failed.length) process.exitCode = 1;
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'record') record(rest.filter((a) => !a.startsWith('--')), rest.includes('--force')).catch((e) => { console.error(e.message); process.exit(1); });
else { const b = readJson(BRIEF), m = readJson(MANIFEST, {}); for (const [id, t] of Object.entries(b.tracks)) console.log(`${m[id]?.sig === sigOf(b, t) ? 'ok     ' : 'MISSING'} ${id.padEnd(8)} ${t.seconds}s`); }
