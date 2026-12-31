// How long does a player wait, and does the page answer meanwhile? Builds the game as it is published, opens it in a fresh Chrome
// with every shader made new (macOS keeps compiled ones between runs), waits for the title, clicks Deploy twice, and reports each
// step: its seconds and the longest the page was held in it. How to use it: .claude/skills/playtest/SKILL.md.
//
//   npm run -s load-time -- <level> [--why] [--shots] [--warm] [--restart] [--lose main] [--slow 4] [--root path/to/another/tree]
import { spawn } from 'node:child_process';
import { build, preview } from 'vite';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = join(dirname(fileURLToPath(import.meta.url)), '..');
const { values: opt, positionals: [level] } = parseArgs({ allowPositionals: true, options: {
  why: { type: 'boolean' }, shots: { type: 'boolean' }, warm: { type: 'boolean' }, restart: { type: 'boolean' }, lose: { type: 'string' }, slow: { type: 'string', default: '1' }, root: { type: 'string', default: HERE },
  size: { type: 'string', default: '1280x720' }, timeout: { type: 'string', default: '240' },
} });
if (!level) { console.log(`usage: npm run -s load-time -- <level> [options]
  --why     name what held the page (a CPU profile; the build isn't minified)
  --shots   a picture of every step, in playtest-out/load/
  --warm    leave the shaders alone: a later visit
  --restart the way back in after "Restart mission"      --lose main  a script that never arrives: does the screen say so?
  --slow 4  a processor four times slower
  --root    another tree to measure, such as a worktree of the last commit`); process.exit(1); }
const root = resolve(opt.root), out = join(HERE, 'playtest-out/load'), [width, height] = opt.size.split('x').map(Number);
const tmp = mkdtempSync(join(tmpdir(), 'bw-load-')), sleep = ms => new Promise(r => setTimeout(r, ms));
let chrome, server, failed = false;
const cleanup = async () => { chrome?.kill('SIGKILL'); await server?.close().catch(() => {}); try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* Chrome still letting go */ } };
setTimeout(async () => { console.error(`FAIL: gave up after ${opt.timeout} s`); await cleanup(); process.exit(1); }, opt.timeout * 1000).unref();

/** in the page, before anything else: note every change of step and every time the page was held */
function watch(salted) {
  if (salted) { // a different harmless constant in every shader: each run is a first visit
    const salt = (Date.now() % 1e7) / 1e3, P = WebGL2RenderingContext.prototype, source = P.shaderSource;
    P.shaderSource = function (sh, src) { return source.call(this, sh, src.replace(/void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/, m => m + (this.getShaderParameter(sh, this.SHADER_TYPE) === this.VERTEX_SHADER ? ` gl_PointSize = ${salt.toFixed(4)};` : ` if (gl_FragCoord.x < -${salt.toFixed(4)}) discard;`))); };
  }
  const L = window.__load = { steps: [], holds: [], frames: [], bars: [] }, text = id => document.getElementById(id)?.textContent ?? '';
  const up = id => { const e = document.getElementById(id); return !!e && !e.classList.contains('hidden') && !e.classList.contains('off'); };
  L.where = () => up('loading') ? text('l-now') || text('loadStep').replace(/\s*\d+%$/, '') || '(blank)' : up('title') ? '[title]' : up('classSelect') ? '[loadout]' : up('clickToPlay') ? '[click]' : '[play]';
  const look = () => {
    const w = L.where(), t = performance.now(); if (L.steps.at(-1)?.[1] !== w) L.steps.push([t, w]);
    const pct = up('loading') ? parseFloat(text('l-percent') || document.getElementById('loadBar')?.style.width) : NaN; if (pct >= 0 && L.bars.at(-1)?.[1] !== pct) L.bars.push([t, pct]);
  };
  new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'style'] });
  new PerformanceObserver(l => { for (const e of l.getEntries()) L.holds.push([e.startTime, e.duration]); }).observe({ type: 'longtask', buffered: true });
  let last = 0; const frame = t => { if (last && t - last > 100) L.frames.push([last, t - last]); last = t; requestAnimationFrame(frame); }; requestAnimationFrame(frame);
}

try {
  const dist = join(tmp, 'dist');
  await build({ root, logLevel: 'silent', build: { outDir: dist, emptyOutDir: true, minify: !opt.why } });
  server = await preview({ root, logLevel: 'silent', build: { outDir: dist }, preview: { port: 5900 + Math.floor(Math.random() * 90) } });
  const bin = process.env.CHROME_BIN ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
  chrome = spawn(bin, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${join(tmp, 'chrome')}`, '--mute-audio', '--no-first-run', '--no-default-browser-check', '--ignore-gpu-blocklist',
    ...(process.platform === 'darwin' ? ['--use-angle=metal'] : []), `--window-size=${width},${height}`, 'about:blank'], { stdio: 'ignore' });
  const portFile = join(tmp, 'chrome/DevToolsActivePort'); for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  const port = readFileSync(portFile, 'utf8').split('\n')[0], t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pending = new Map(), errors = [];
  ws.onmessage = ({ data }) => {
    const d = JSON.parse(data); if (d.id) { pending.get(d.id)?.(d); pending.delete(d.id); return; }
    if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push(d.params.args.map(a => a.value ?? a.description ?? '').join(' '));
  };
  const cdp = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const run = async (expression, userGesture = false) => (await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture })).result?.result?.value;
  await Promise.all([cdp('Runtime.enable'), cdp('Page.enable'), cdp('Profiler.enable'), cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })]);
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `(${watch})(${!opt.warm})` });
  if (opt.restart) await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `sessionStorage.setItem('bw.autodeploy', '{"cls":"recon","primary":"MK18"}')` });
  if (opt.lose) { await cdp('Network.enable'); await cdp('Network.setBlockedURLs', { urls: [`*/assets/${opt.lose}-*`] }); }
  if (+opt.slow > 1) await cdp('Emulation.setCPUThrottlingRate', { rate: +opt.slow });
  if (opt.why) { await cdp('Profiler.setSamplingInterval', { interval: 1000 }); await cdp('Profiler.start'); }
  await cdp('Page.navigate', { url: `${server.resolvedUrls.local[0]}?level=${encodeURIComponent(level)}` });

  let seen = '', shot = 0; if (opt.shots) mkdirSync(out, { recursive: true });
  const until = async (...ends) => { for (;;) {
    const w = await run('window.__load?.where()') ?? '';
    if (opt.shots && w !== seen) { await sleep(120); const r = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 80 }); writeFileSync(join(out, `${level}-${String(shot++).padStart(2, '0')}-${w.replace(/\W+/g, '_')}.jpg`), Buffer.from(r.result.data, 'base64')); }
    seen = w; if (ends.includes(w)) return w;
    if (/^ERROR|^Stopped/.test(w)) throw new Error(w); await sleep(60);
  } };
  if (opt.lose) {
    for (let i = 0; i < 100 && await run('window.__load?.where()') !== 'Stopped'; i++) await sleep(100);
    console.log(`without ${opt.lose}: "${await run(`document.getElementById('l-now').textContent + ': ' + document.getElementById('l-warn').textContent`)}"; reload button ${await run(`document.getElementById('l-reload').hidden ? 'MISSING' : 'shown'`)}`);
    if (opt.shots) { mkdirSync(out, { recursive: true }); writeFileSync(join(out, `${level}-lost.jpg`), Buffer.from((await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 80 })).result.data, 'base64')); }
    await cleanup(); process.exit(0);
  }
  await until('[title]', '[click]'); await sleep(1000);
  if (!opt.restart) { await run(`document.querySelector('#title [data-act=deploy]').click()`, true); await until('[loadout]'); await sleep(300); }
  await run(`window.__load.go = performance.now(); document.querySelector('${opt.restart ? '#clickToPlay' : '#classSelect [data-act=go]'}').click()`, true);
  await until('[play]'); await sleep(2500);
  const { steps, holds, frames, bars, go } = JSON.parse(await run('JSON.stringify(window.__load)')), end = await run('performance.now()');
  const profile = opt.why ? (await cdp('Profiler.stop')).result.profile : null, origin = opt.why ? await run('performance.now()') : 0;

  const within = (list, a, b) => list.filter(([t]) => t >= a && t < b), most = l => Math.max(0, ...l.map(x => x[1])), pad = (v, n) => String(v).padStart(n);
  console.log(`${level}, ${opt.warm ? 'a later visit' : 'first visit'}${+opt.slow > 1 ? `, processor ${opt.slow}x slower` : ''}\n${pad('at', 7)}${pad('for', 8)}${pad('held', 9)}${pad('no frame', 10)}  step`);
  steps.forEach(([a, w], i) => { const b = steps[i + 1]?.[0] ?? end; console.log(`${pad((a / 1000).toFixed(1), 6)}s${pad(((b - a) / 1000).toFixed(2), 7)}s${pad(most(within(holds, a - 1, b)).toFixed(0), 6)} ms${pad(most(within(frames, a - 1, b)).toFixed(0), 7)} ms  ${w}`); });
  const title = steps.find(s => /title|click/.test(s[1]))[0], play = steps.findLast(s => s[1] === '[play]')[0];
  const sum = (a, b) => `page held at most ${most(within(holds, a, b)).toFixed(0)} ms, no new frame for at most ${most(within(frames, a, b)).toFixed(0)} ms`;
  console.log(`load ${(title / 1000).toFixed(1)} s: ${sum(0, title)}; the bar moved ${bars.filter(b => b[0] < title).length} times${bars.some((b, i) => i && b[0] < go && b[1] < bars[i - 1][1]) ? ', and went BACK' : ''}`);
  console.log(`title and loadout: ${sum(title, go)}\nDeploy to play ${((play - go) / 1000).toFixed(2)} s, and the first 2.5 s: ${sum(go - 1, end)}`);
  if (profile) why(profile, origin, holds);
  if (errors.length) { failed = true; console.log('page errors:\n  ' + [...new Set(errors)].slice(0, 6).map(e => e.slice(0, 300)).join('\n  ')); }
} catch (e) { failed = true; console.log(`FAIL ${e.stack ?? e}`); } finally { await cleanup(); }
process.exit(failed ? 1 : 0);

/** for each long hold: the functions that hold most of it, outermost first */
function why({ nodes, samples, timeDeltas, startTime, endTime }, origin, holds) {
  const byId = new Map(nodes.map(n => [n.id, n])), parent = new Map(); for (const n of nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const shift = endTime / 1000 - origin, at = []; let t = startTime; for (const d of timeDeltas) at.push((t += d) / 1000 - shift);
  for (const [a, d] of holds.filter(h => h[1] > 60).sort((x, y) => y[1] - x[1]).slice(0, 25).sort((x, y) => x[0] - y[0])) {
    const inside = new Map(); let n = 0;
    samples.forEach((s, i) => { if (at[i] < a || at[i] > a + d) return; n++; const names = new Set(); for (let q = s; q; q = parent.get(q)) { const f = byId.get(q).callFrame; if (f.functionName && !f.functionName.startsWith('(')) names.add(f.functionName); } for (const x of names) inside.set(x, (inside.get(x) ?? 0) + 1); });
    console.log(`  ${(a / 1000).toFixed(2)} s, ${d.toFixed(0)} ms: ${[...inside].sort((x, y) => y[1] - x[1]).filter(x => x[1] > n * 0.07).slice(0, 14).map(([f, c]) => `${f} ${(c / n * 100).toFixed(0)}%`).join(', ')}`);
  }
}
