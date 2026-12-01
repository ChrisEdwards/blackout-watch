// Shared plumbing for the ElevenLabs audio scripts: runs the `elevenlabs` CLI, finishes audio with
// ffmpeg, and keeps manifests. Auth is the CLI's own (`elevenlabs auth login`); no key handling here.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
export const PUB = join(ROOT, 'public/audio');
export const RAW = join(ROOT, 'audio-raw');
export const CLI_VERSION = '1.14.2';

// The CLI binary: $ELEVENLABS_BIN, `elevenlabs` on PATH, the npx cache, or npx itself (slow first time).
function findCli() {
  if (process.env.ELEVENLABS_BIN) return [process.env.ELEVENLABS_BIN];
  if (spawnSync('elevenlabs', ['--version']).status === 0) return ['elevenlabs'];
  const npx = join(homedir(), '.npm/_npx');
  if (existsSync(npx)) for (const d of readdirSync(npx)) {
    const bin = join(npx, d, 'node_modules/.bin/elevenlabs');
    if (existsSync(bin) && spawnSync(bin, ['--version'], { encoding: 'utf8' }).stdout?.includes(CLI_VERSION)) return [bin];
  }
  return ['npx', '-y', `@elevenlabs/cli@${CLI_VERSION}`];
}
let CLI;
/** run `elevenlabs <args>`; resolves stdout (JSON-parsed when possible). Retries rate limits / 5xx. */
export async function el(args, { tries = 5 } = {}) {
  CLI ??= findCli();
  for (let attempt = 0; ; attempt++) {
    const r = await new Promise((res) => {
      const p = spawn(CLI[0], [...CLI.slice(1), ...args, '--format', 'json'], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '', err = '';
      p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
      p.on('close', (code) => res({ code, out, err }));
    });
    if (r.code === 0) { try { return JSON.parse(r.out); } catch { return r.out; } }
    const msg = (r.err || r.out).slice(0, 600);
    if (attempt < tries && /429|50\d|rate|timeout|ECONN|overloaded|busy/i.test(msg)) { await sleep(2000 * 2 ** attempt); continue; }
    throw new Error(`elevenlabs ${args.slice(0, 2).join(' ')}: ${msg}`);
  }
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const hash = (...parts) => createHash('sha1').update(JSON.stringify(parts)).digest('hex').slice(0, 10);

export function ff(args) { const r = spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr); }
export function duration(f) { return +spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }).stdout; }
export function peakDb(f, af = '') {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-i', f, '-af', (af ? af + ',' : '') + 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  return +(/max_volume: (-?[\d.]+) dB/.exec(r.stderr)?.[1] ?? 0);
}
export function meanDb(f) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-i', f, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  return +(/mean_volume: (-?[\d.]+) dB/.exec(r.stderr)?.[1] ?? -90);
}
/** [start, end] seconds of each sound separated by >= gap seconds of silence below thresholdDb */
export function segments(f, thresholdDb = -38, gap = 0.08) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-i', f, '-af', `silencedetect=noise=${thresholdDb}dB:d=${gap}`, '-f', 'null', '-'], { encoding: 'utf8' });
  const total = duration(f), out = [];
  let cur = 0;
  for (const line of r.stderr.split('\n')) {
    let m;
    if ((m = /silence_start: (-?[\d.]+)/.exec(line))) { if (+m[1] - cur > 0.04) out.push([cur, +m[1]]); }
    else if ((m = /silence_end: ([\d.]+)/.exec(line))) cur = +m[1];
  }
  if (total - cur > 0.04 && !out.some(([a]) => a === cur)) out.push([cur, total]);
  return out;
}

export const readJson = (f, dflt) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : dflt);
export const writeJson = (f, v) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(v, null, 1) + '\n'); };
export { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, join };

/** run jobs with n workers; failures are collected, not fatal */
export async function pool(jobs, n = 4) {
  let next = 0; const failed = [];
  const worker = async () => { for (let j; (j = jobs[next++]);) { try { await j(); } catch (e) { failed.push(e); console.log(`  ✗ ${String(e.message ?? e).replace(/\s+/g, ' ').slice(0, 300)}`); } } };
  await Promise.all(Array.from({ length: n }, worker));
  return failed;
}

export async function credits() {
  const s = await el(['user', 'subscription', 'get', '--query', '{used:character_count,limit:character_limit}']);
  return s;
}
