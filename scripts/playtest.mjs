// Check the running game without driving a browser by hand. One call boots its own dev server and headless Chrome,
// runs the commands, prints a short report and saves small images. How to use it: .claude/skills/playtest/SKILL.md.
// (It talks to Chrome over the DevTools protocol, so it needs no extra packages.)
//
//   npm run -s playtest -- <level> [info] [shots[=a,b]] [walk[=a,b]] [profile=a,b] [-e 'js'] [--run file.js]
//
// Spots and routes: src/levels/<level>/playtest.json
import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import { readFileSync, writeFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname, relative, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const USAGE = `usage: npm run -s playtest -- <level> [info] [shots[=a,b]] [walk[=a,b]] [profile=a,b] [-e 'js'] [--run file.js]
  info           spots, routes and where the player starts
  shots[=names]  one contact sheet of spots (one name: full size)
  walk[=names]   routes there, back, off-centre and strafing (--quick: there and back)
  profile=names  median draws, triangles and GPU-finished frame time at each spot
  -e, --run      js in the loaded level: p=__play, g=game, m=mission, ctx, V=Vector3, await shot('name')
  --size 480x270 size of each shot         --out playtest-out   where images go (gitignored)
  --sheet        put every shot('name') of a script into one labelled picture
  --hud          keep the HUD in shots     --title              stay on the title screen (no deploy)
  --quality low  graphics preset (default high)   --headed      show the window   --timeout 120`;

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    eval: { type: 'string', short: 'e' }, run: { type: 'string' }, size: { type: 'string' }, out: { type: 'string', default: 'playtest-out' }, quality: { type: 'string', default: 'high' },
    hud: { type: 'boolean' }, title: { type: 'boolean' }, headed: { type: 'boolean' }, sheet: { type: 'boolean' }, quick: { type: 'boolean' },
    timeout: { type: 'string', default: '120' }, help: { type: 'boolean', short: 'h' },
  },
});
const [level, ...words] = positionals;
if (!level || opt.help) { console.log(USAGE); process.exit(level || opt.help ? 0 : 1); }
const commands = new Map();
for (const w of words) {
  const [name, list] = w.split('=');
  if (!['info', 'shots', 'walk', 'profile'].includes(name)) { console.error(`unknown command "${w}"\n${USAGE}`); process.exit(1); }
  commands.set(name, list?.split(',').filter(Boolean) ?? []);
}
const code = opt.eval ?? (opt.run ? readFileSync(opt.run, 'utf8') : undefined);
if (!commands.size && code === undefined) commands.set('info', []);

const configFile = join(ROOT, 'src/levels', level, 'playtest.json');
const config = existsSync(configFile) ? JSON.parse(readFileSync(configFile, 'utf8')) : {};
const out = resolve(ROOT, opt.out);
const one = commands.get('shots')?.length === 1;
const [width, height] = (opt.size ?? (one || (code && !opt.sheet) ? '960x540' : '480x270')).split('x').map(Number);

const t0 = Date.now(), lap = label => { if (process.env.PLAYTEST_TIMES) console.log(`  ${((Date.now() - t0) / 1000).toFixed(1)}s ${label}`); };
let stepSeen = '';
const profile = mkdtempSync(join(tmpdir(), 'bw-playtest-'));
let chrome, server, failed = false;
const cleanup = async () => { chrome?.kill('SIGKILL'); await server?.close().catch(() => {}); try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* Chrome still letting go */ } };
// a hung level must not hang the caller
setTimeout(async () => { console.error(`FAIL: gave up after ${opt.timeout}s (a frozen game loop? try a smaller command)`); await cleanup(); process.exit(1); }, Number(opt.timeout) * 1000).unref();

const errors = new Map();
const fail = line => { failed = true; console.log(`FAIL ${line}`); };
const note = (k) => errors.set(k, (errors.get(k) ?? 0) + 1);

/** a page over the DevTools protocol */
async function openPage(port) {
  const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pending = new Map();
  ws.onmessage = ({ data }) => {
    const d = JSON.parse(data);
    if (d.id) { pending.get(d.id)?.(d); pending.delete(d.id); return; }
    if (d.method === 'Runtime.exceptionThrown') note((d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text).split('\n').slice(0, 2).join(' '));
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') note(d.params.args.map(a => a.value ?? a.description ?? '').join(' '));
    if (d.method === 'Network.responseReceived' && d.params.response.status >= 400 && !d.params.response.url.endsWith('favicon.ico')) note(`${d.params.response.status} ${new URL(d.params.response.url).pathname}`);
  };
  const cdp = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await Promise.all([cdp('Runtime.enable'), cdp('Page.enable'), cdp('Network.enable')]);
  const page = {
    cdp,
    size: (w, h) => cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }),
    async run(expression) {
      const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      const e = r.result?.exceptionDetails;
      if (r.error || e) throw new Error(r.error?.message ?? (e.exception?.description ?? e.text).split('\n').slice(0, 3).join(' '));
      return r.result.result.value;
    },
    call: (fn, ...args) => page.run(`(${fn})(${args.map(a => JSON.stringify(a)).join(',')})`),
    async grab(full) { const r = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 78, captureBeyondViewport: !!full }); return Buffer.from(r.result.data, 'base64'); },
  };
  return page;
}
const save = (name, jpeg) => { mkdirSync(out, { recursive: true }); const f = join(out, `${level}-${name.replace(/[^\w.-]+/g, '_')}.jpg`); writeFileSync(f, jpeg); return relative(ROOT, f); };

try {
  // its own cache and no file watching: another dev server or an edit mid-run can't reload the page under us
  server = await createServer({ root: ROOT, logLevel: 'silent', cacheDir: join(profile, 'vite'), server: { port: 5300 + Math.floor(Math.random() * 600), hmr: false, watch: null } });
  await server.listen();
  const bin = process.env.CHROME_BIN ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
  chrome = spawn(bin, [...(opt.headed ? [] : ['--headless=new']), '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--mute-audio', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : []), `--window-size=${width},${height}`, 'about:blank'], { stdio: 'ignore' });
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await new Promise(r => setTimeout(r, 100));
  if (!existsSync(portFile)) throw new Error(`Chrome did not start (${bin}; set CHROME_BIN)`);
  const port = readFileSync(portFile, 'utf8').split('\n')[0];
  const page = await openPage(port);
  await page.size(width, height);
  // the same dice every run, so two runs can be compared; and the graphics preset
  await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: `{ let a = 0x9e3779b9; Math.random = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; window.__quality = ${JSON.stringify(opt.quality)}; }` });
  await page.cdp('Page.navigate', { url: `${server.resolvedUrls.local[0]}?level=${encodeURIComponent(level)}&playtest` });
  for (;;) {
    await new Promise(r => setTimeout(r, 150));
    const s = await page.run(`window.__play ? 'ok' : ([document.getElementById('l-now')?.textContent, document.getElementById('l-warn')?.textContent].filter(Boolean).join(': '))`).catch(() => '');
    if (s !== stepSeen) lap(stepSeen = s);
    if (s === 'ok') break;
    if (s.startsWith('Stopped')) throw new Error(`the level failed to load: ${s}`);
    const bad = [...errors.keys()].find(k => /^5\d\d |SyntaxError|Failed to resolve|does not provide|Failed to fetch dynamically/.test(k)); // a module that will never arrive
    if (bad) throw new Error(`the game did not start: ${bad}`);
  }
  const boot = await page.call(() => {
    const gl = __game.renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
    return { id: __game.level.id, gpu: ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '' };
  });
  if (boot.id !== level) throw new Error(`no level "${level}" (the game opened ${boot.id})`);
  if (!opt.title) await page.run('__play.deploy()');
  else await page.run(`document.getElementById('loading').classList.add('hidden'); document.getElementById('title').classList.remove('hidden'); __game.mode = 'title'; 1`);
  if (!opt.hud && !opt.title) await page.run(`{ const s = document.createElement('style'); s.textContent = '#hud, #fade { display: none !important; }'; document.head.append(s); }`);
  console.log(`${level} ready in ${((Date.now() - t0) / 1000).toFixed(1)}s${/swiftshader/i.test(boot.gpu) ? ' · WARNING: software rendering, shots are not representative' : ''}`);

  /** labelled tiles in one image: one read instead of many */
  const sheet = async tiles => {
    const cols = Math.min(3, Math.ceil(Math.sqrt(tiles.length))), rows = Math.ceil(tiles.length / cols);
    const pg = await openPage(port); await pg.size(cols * width, rows * height);
    await pg.run(`document.body.style.cssText='margin:0;display:grid;grid-template-columns:repeat(${cols},${width}px);background:#000'; document.body.innerHTML=${JSON.stringify(tiles.map(t => `<div style="position:relative;height:${height}px"><img src="data:image/jpeg;base64,${t.jpeg.toString('base64')}"><b style="position:absolute;left:0;top:0;padding:2px 6px;background:#000c;color:#0ff;font:14px monospace">${t.name}</b></div>`).join(''))}; Promise.all([...document.images].map(i => i.decode()))`);
    return pg.grab();
  };
  const spots = config.spots ?? {}, routes = config.routes ?? {};
  const view = async s => {
    if (s.setup) await page.run(`(() => { const p = __play, g = __game, m = g.mission, ctx = g.ctx; ${s.setup} })()`);
    if (s.cam) return page.call((c, a, f) => { __play.camera(c, a, f); __play.step(0.1); return __play.render(); }, s.cam, s.at, s.fov ?? 55);
    return page.call((f, a, w) => { __play.pose(f, a, w); return __play.render(); }, s.from, s.at, s.settle ?? 0.4);
  };

  if (commands.has('info')) {
    console.log(`start ${await page.run(`JSON.stringify(__game.player ? __game.player.pos.toArray().map(n => +n.toFixed(1)) : null)`)}`);
    console.log(`spots: ${Object.keys(spots).join(', ') || '(none)'}\nroutes: ${Object.keys(routes).join(', ') || '(none)'}   (${relative(ROOT, configFile)})`);
  }
  if (commands.has('walk')) {
    const names = commands.get('walk').length ? commands.get('walk') : Object.keys(routes);
    if (!names.length) fail(`walk: no routes in ${relative(ROOT, configFile)}`);
    for (const name of names) {
      const r = routes[name];
      if (!r) { fail(`walk ${name}: not a route here (have: ${Object.keys(routes).join(', ') || 'none'})`); continue; }
      if (r.setup) await page.run(`(() => { const p = __play, g = __game, m = g.mission, ctx = g.ctx; ${r.setup} })()`);
      const results = await page.call((pts, o) => __play.route(pts, o), r.points ?? r, { quick: !!opt.quick || !!r.quick });
      const bad = results.filter(x => !x.ok), air = Math.max(...results.map(x => x.airtime));
      const line = `walk ${name}: ${results[0].metres}m · ${results.map(x => `${x.pass} ${x.ok ? `${x.seconds}s` : 'X'}`).join(', ')}${air > 0.6 ? ` · ${air}s airborne` : ''}`;
      if (!bad.length) { console.log(`ok   ${line}`); continue; }
      fail(line);
      for (const x of bad) console.log(`     ${x.pass}: ${x.problem} at ${JSON.stringify(x.at)} heading to point ${x.waypoint} ${JSON.stringify(x.to)}`);
      await page.call((a, t) => { __play.snagView(a, t); __play.render(); }, bad[0].at, bad[0].to);
      console.log(`     view: ${save(`snag-${name}`, await page.grab())}`);
    }
  }
  if (commands.has('shots')) {
    const names = commands.get('shots').length ? commands.get('shots') : Object.keys(spots), tiles = [];
    for (const name of names) {
      if (!spots[name]) { fail(`shots: no spot "${name}" (have: ${Object.keys(spots).join(', ')})`); continue; }
      const r = await view(spots[name]);
      console.log(`     ${name}: ${r.calls} draws · ${r.triangles.toLocaleString('en-US')} tris`);
      tiles.push({ name, jpeg: await page.grab() });
    }
    if (tiles.length) console.log(`shots: ${save(tiles.length === 1 ? tiles[0].name : 'shots', tiles.length === 1 ? tiles[0].jpeg : await sheet(tiles))}`);
  }
  for (const name of commands.get('profile') ?? []) {
    if (!spots[name]) { fail(`profile: no spot "${name}"`); continue; }
    await view(spots[name]);
    const r = await page.call(() => {
      const gl = __game.renderer.getContext(), px = new Uint8Array(4), ms = []; let last;
      for (let i = 0; i < 40; i++) { const t = performance.now(); __play.step(); last = __play.render(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); ms.push(performance.now() - t); }
      ms.sort((a, b) => a - b); return { ...last, ms: ms[20], p90: ms[36] };
    });
    console.log(`profile ${name}: ${r.ms.toFixed(1)} ms median, ${r.p90.toFixed(1)} ms p90 · ${r.calls} draws · ${r.triangles.toLocaleString('en-US')} tris (${width}x${height}, ${opt.quality})`);
  }
  if (code !== undefined) {
    const strip = [];
    await page.cdp('Runtime.addBinding', { name: '__shotReq' });
    // shots inside a script: the page asks, we grab, the page carries on
    await page.run(`window.__shot = name => new Promise(r => { __play.render(); (window.__shotQ ??= []).push({ name, r }); }); 1`);
    let live = true;
    const pump = (async () => {
      while (live) {
        const name = await page.run(`window.__shotQ?.[0]?.name ?? ''`).catch(() => '');
        if (!name) { await new Promise(r => setTimeout(r, 25)); continue; }
        const jpeg = await page.grab();
        if (opt.sheet) strip.push({ name, jpeg });
        const file = opt.sheet ? name : save(name, jpeg);
        await page.run(`__shotQ.shift().r(${JSON.stringify(file)})`);
      }
    })();
    const result = await page.run(`(async () => {
      const g = __game, p = __play, m = g.mission, ctx = g.ctx, V = p.THREE.Vector3, shot = window.__shot, src = ${JSON.stringify(code)};
      const A = Object.getPrototypeOf(async () => {}).constructor, names = ['g', 'p', 'm', 'ctx', 'V', 'shot'];
      let fn; try { fn = new A(...names, 'return (' + src + '\\n)'); } catch { fn = new A(...names, src); }
      const v = await fn(g, p, m, ctx, V, shot);
      if (typeof v === 'string') return v; // a report: print its lines as they are
      try { return JSON.stringify(v, (_, x) => (typeof x === 'number' ? Math.round(x * 100) / 100 : x)); } catch { return '(result is not serializable: return plain values)'; }
    })()`);
    live = false; await pump;
    if (result?.length > 3000) { mkdirSync(out, { recursive: true }); writeFileSync(join(out, 'result.json'), result); console.log(`${result.slice(0, 1200)}… (${result.length} chars, all of it in ${relative(ROOT, join(out, 'result.json'))})`); }
    else if (result !== undefined) console.log(result);
    if (strip.length) console.log(`sheet: ${save('sheet', await sheet(strip))} (${strip.map(t => t.name).join(', ')})`);
  }
} catch (e) { fail(String(e.message ?? e).slice(0, 600)); } finally {
  if (errors.size) {
    failed = true; console.log('page errors:');
    for (const [m, n] of [...errors].slice(0, 8)) console.log(`  ${n}× ${m.replace(/\s+/g, ' ').slice(0, 420)}`);
    if (errors.size > 8) console.log(`  …and ${errors.size - 8} more`);
  }
  await cleanup();
}
process.exit(failed ? 1 : 0);
