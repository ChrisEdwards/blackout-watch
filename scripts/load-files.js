// Vite's part in src/boot/downloads.js: the page carries a list of what it will fetch, with the sizes, so that the loading screen
// knows the megabytes from the first moment. (GitHub Pages sends scripts packed with gzip; sound and motion go as they are.)
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

export function loadFiles() {
  let pub;
  return {
    name: 'load-files',
    configResolved(c) { pub = c.publicDir; },
    transformIndexHtml: { order: 'post', handler(html, { bundle }) {
      const audio = readdirSync(join(pub, 'audio'), { recursive: true, withFileTypes: true }).filter(f => f.isFile() && !f.name.endsWith('.json'));
      const list = { code: {}, engine: [], levels: {}, media: audio.reduce((n, f) => n + statSync(join(f.parentPath, f.name)).size, statSync(join(pub, 'anim/loco.bin')).size) };
      if (bundle) {
        const chunks = Object.values(bundle).filter(c => c.type === 'chunk'), by = name => chunks.find(c => c.fileName === name), first = new Set(chunks.filter(c => c.isEntry).map(c => c.fileName));
        const withImports = (c, seen = new Set()) => { if (c && !seen.has(c.fileName) && !first.has(c.fileName)) { seen.add(c.fileName); for (const i of c.imports) withImports(by(i), seen); } return [...seen]; };
        const of = end => chunks.find(c => c.facadeModuleId?.replaceAll('\\', '/').endsWith(end));
        list.engine = withImports(of('/src/main.js'));
        for (const c of chunks) { const id = c.facadeModuleId?.match(/src[\\/]levels[\\/](\w+)[\\/]index\.js$/)?.[1]; if (id) list.levels[id] = withImports(c); }
        if (!list.engine.length || !Object.keys(list.levels).length) throw new Error('load-files: the engine or the levels are not chunks of their own any more');
        for (const f of new Set([...list.engine, ...Object.values(list.levels).flat()])) { const code = by(f).code; list.code[f] = [gzipSync(code).length, Buffer.byteLength(code)]; }
      }
      return html.replace('</body>', `<script type="application/json" id="files">${JSON.stringify(list)}</script>\n</body>`);
    } },
  };
}
