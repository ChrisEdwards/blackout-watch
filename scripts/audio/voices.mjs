// Records every line in src/audio/dialogue.js with the ElevenLabs CLI (text-to-speech), then checks each
// take with speech-to-text and re-records any that don't say what the script says.
//
//   node scripts/audio/voices.mjs list                    every line and whether it is recorded / verified
//   node scripts/audio/voices.mjs audition [role]         each role's line read by the cast voice and its alts -> audio-raw/auditions/
//   node scripts/audio/voices.mjs cast <role> <voiceId>   recast a role (its lines re-record on the next `record`)
//   node scripts/audio/voices.mjs record [--only role] [--force]
//
// Cast: scripts/audio/cast.json. Takes are mono, trimmed and loudness-normalised (-18 LUFS); the game adds
// the radio / 3D processing at runtime, so the files stay clean.
import { el, ff, duration, hash, pool, readJson, writeJson, existsSync, mkdirSync, rmSync, join, ROOT, PUB, RAW } from './lib.mjs';
import { LINES, BARKS, MERCS, NONVERBAL, SPOKEN, barkId, stripTags } from '../../src/audio/dialogue.js';

const CAST = join(ROOT, 'scripts/audio/cast.json');
const OUT = join(PUB, 'voice');
const MANIFEST = join(PUB, 'voice.json');
const RAWDIR = join(RAW, 'voice');
const cast = () => readJson(CAST);

/** every recording: { id, role, say (spoken, with direction), text (what STT should hear), nv (skip STT) } */
function takes() {
  const out = [];
  for (const [id, [role, text, dir]] of Object.entries(LINES)) {
    let say = text; for (const [re, s] of SPOKEN) say = say.replace(re, s);
    out.push({ id, role, say: dir ? `${dir} ${say}` : say, text, nv: /^wr\.hurt/.test(id) });
  }
  for (const role of MERCS) for (const [cat, list] of Object.entries(BARKS)) list.forEach((t, i) => out.push({ id: barkId(role, cat, i), role, say: t, text: stripTags(t), nv: NONVERBAL.has(cat) }));
  return out;
}
const sigOf = (c, t) => { const r = c.roles[t.role]; return hash(c.model, r.voiceId, r.settings, t.say); };

// ---- speech-to-text check
const NUM = { 0: 'zero', 1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'nine', 10: 'ten', 20: 'twenty', 50: 'fifty', 60: 'sixty', 150: 'one fifty', 200: 'two hundred' };
const words = (s) => s.toLowerCase().replace(/dust off/g, 'dustoff').replace(/sabre/g, 'saber').replace(/\bl\.?\s?z\b/g, 'lz').replace(/\b\d+\b/g, (n) => NUM[n] ?? n).replace(/%/g, ' percent').replace(/[^a-z' ]+/g, ' ').replace(/'/g, '').split(/\s+/).filter(Boolean);
/** word-level similarity 0..1 (1 - edit distance / length) */
export function similarity(a, b) {
  const x = words(a), y = words(b);
  const d = Array.from({ length: x.length + 1 }, (_, i) => [i, ...Array(y.length).fill(0)]);
  for (let j = 1; j <= y.length; j++) d[0][j] = j;
  for (let i = 1; i <= x.length; i++) for (let j = 1; j <= y.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
  return 1 - d[x.length][y.length] / Math.max(1, x.length, y.length);
}
async function transcribe(file) {
  const r = await el(['speech-to-text', 'convert', '--file', file, '--model-id', 'scribe_v2', '--language-code', 'en', '--tag-audio-events', 'false', '--query', 'text']);
  return typeof r === 'string' ? r : String(r ?? '');
}

/** mono, silence trimmed, -18 LUFS, peak -1.5 dBTP */
function finish(raw, out) {
  ff(['-i', raw, '-ac', '1', '-af', 'silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-55dB,areverse,afade=t=in:d=0.01,loudnorm=I=-18:TP=-1.5:LRA=11', '-ar', '44100', '-b:a', '128k', out]);
}

// eleven_v4 takes no seed: every call is a fresh performance, which is what the retry loop wants
async function tts(c, role, text, file) {
  const r = c.roles[role];
  await el(['text-to-speech', 'convert', '--voice-id', r.voiceId, '--model-id', c.model, '--text', text, '--voice-settings', JSON.stringify(r.settings),
    '--output-format', 'mp3_44100_128', '-o', file]);
}

function list() {
  const c = cast(), m = readJson(MANIFEST, {});
  let chars = 0;
  for (const t of takes()) {
    const e = m[t.id], st = !e ? 'MISSING' : e.sig !== sigOf(c, t) ? 'STALE  ' : e.score < 0.75 && !t.nv ? 'SUSPECT' : 'ok     ';
    if (st === 'MISSING' || st === 'STALE  ') chars += t.say.length;
    if (st !== 'ok     ' || !t.id.startsWith('merc')) console.log(`${st} ${t.id.padEnd(20)} ${t.text}${e?.heard && st === 'SUSPECT' ? `   (heard: ${e.heard})` : ''}`);
  }
  console.log(`\n${takes().length} recordings; ~${chars} characters to record`);
}

async function audition(only) {
  const c = cast(), dir = join(RAW, 'auditions');
  mkdirSync(dir, { recursive: true });
  const jobs = [];
  for (const [role, r] of Object.entries(c.roles)) {
    if (only && role !== only) continue;
    for (const [id, name] of [[r.voiceId, r.name], ...Object.entries(r.alts ?? {})]) jobs.push(async () => {
      const f = join(dir, `${role}--${id}.mp3`);
      await tts({ ...c, roles: { [role]: { ...r, voiceId: id } } }, role, r.audition, f);
      const heard = await transcribe(f);
      console.log(`${role.padEnd(10)} ${name.padEnd(42)} ${duration(f).toFixed(1)}s  ${similarity(stripTags(r.audition), heard).toFixed(2)}  "${heard}"`);
    });
  }
  await pool(jobs, 4);
  console.log(`\nlisten: ${dir}`);
}

function recast(role, voiceId) {
  const c = cast();
  if (!c.roles[role]) throw new Error(`no role '${role}'`);
  c.roles[role].voiceId = voiceId;
  writeJson(CAST, c);
  console.log(`${role} -> ${voiceId}. Now: node scripts/audio/voices.mjs record --only ${role}`);
}

async function record(force, only) {
  const c = cast(), m = readJson(MANIFEST, {});
  mkdirSync(OUT, { recursive: true }); mkdirSync(RAWDIR, { recursive: true });
  const all = takes();
  const todo = all.filter((t) => (!only || t.role === only) && (force || m[t.id]?.sig !== sigOf(c, t)));
  console.log(`${todo.length} line(s) to record`);
  let flagged = 0;
  const failed = await pool(todo.map((t) => async () => {
    const raw = join(RAWDIR, `${t.id}.mp3`), file = `${t.id}.mp3`;
    let best = null;
    // up to 3 performances; keep the take whose transcript best matches the script
    for (let attempt = 0; attempt < 3; attempt++) {
      const f = attempt ? raw.replace('.mp3', `.${attempt}.mp3`) : raw;
      await tts(c, t.role, t.say, f);
      if (t.nv) { best = { f, score: 1, heard: '' }; break; }
      const heard = (await transcribe(f)).trim();
      const score = similarity(t.text, heard);
      if (!best || score > best.score) best = { f, score, heard };
      if (score >= 0.8) break;
    }
    finish(best.f, join(OUT, file));
    if (best.score < 0.8) { flagged++; console.log(`  ? ${t.id}: "${t.text}"  heard "${best.heard}" (${best.score.toFixed(2)})`); }
    m[t.id] = { file, role: t.role, dur: +duration(join(OUT, file)).toFixed(2), sig: sigOf(c, t), score: +best.score.toFixed(2), heard: best.heard };
  }), 4);
  // drop recordings for lines that no longer exist
  const live = new Set(all.map((t) => t.id));
  for (const [id, e] of Object.entries(m)) if (!live.has(id)) { rmSync(join(OUT, e.file), { force: true }); delete m[id]; }
  writeJson(MANIFEST, Object.fromEntries(Object.entries(m).sort(([a], [b]) => a.localeCompare(b))));
  console.log(`done. ${flagged} take(s) below 0.8 transcript match${failed.length ? `, ${failed.length} failed (run again)` : ''}`);
  if (failed.length) process.exitCode = 1;
}

const [cmd, ...rest] = process.argv.slice(2);
const onlyArg = rest.includes('--only') ? rest[rest.indexOf('--only') + 1] : undefined;
const main = async () => {
  if (!cmd || cmd === 'list') return list();
  if (cmd === 'audition') return audition(rest[0]);
  if (cmd === 'cast') return recast(rest[0], rest[1]);
  if (cmd === 'record') return record(rest.includes('--force'), onlyArg);
  console.log('usage: node scripts/audio/voices.mjs list | audition [role] | cast <role> <voiceId> | record [--only role] [--force]');
};
main().catch((e) => { console.error(String(e.message ?? e)); process.exit(1); });
