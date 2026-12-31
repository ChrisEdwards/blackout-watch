// Everything a level fetches, with every byte counted. The page carries the list and the sizes (scripts/load-files.js writes it), so
// the loading screen knows the megabytes from the first moment. While developing, the list has no code in it: Vite serves that.

/** { code: { file: [bytes over the wire, bytes unpacked] }, engine: [files], levels: { id: [files] }, media: bytes of sound and motion } */
export function fileList() { try { return JSON.parse(document.getElementById('files').textContent); } catch { return { code: {}, engine: [], levels: {}, media: 0 }; } }

export class Downloads {
  /** tell(done, total, file) in bytes. media: count the sound and motion files too */
  constructor(list, level, tell, { media = true } = {}) {
    this.list = list; this.tell = tell; this.come = new Map(); this.sum = 0;
    this.code = [...new Set([...list.engine, ...(list.levels[level] ?? [])])].filter(f => list.code[f]);
    this.total = this.code.reduce((n, f) => n + list.code[f][0], media ? list.media : 0);
  }
  _got(file, bytes) { this.sum += bytes - (this.come.get(file) ?? 0); this.come.set(file, bytes); this.tell(Math.min(this.sum, this.total), this.total, file.split('/').pop().replace(/-[\w-]{8}\.js$/, '.js')); }
  async _read(file, url, options, size) {
    const r = await fetch(url, options); if (!r.ok || !r.body) throw new Error(`${r.status} ${file}`);
    const parts = [], reader = r.body.getReader(); let read = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); read += value.length; this._got(file, size(read)); }
    return { parts, read };
  }
  /** The scripts, into the browser's cache, where import() finds them. A packed file's progress is judged by how much of it is unpacked */
  fetchCode() {
    return Promise.all(this.code.map(async f => {
      const [wire, full] = this.list.code[f];
      try { await this._read(f, new URL(f, document.baseURI).href, { priority: 'high' }, n => Math.min(wire, wire * n / full)); } catch (e) { console.warn('[load] not fetched ahead:', e); } // import() asks again, and says so if it can't
    }));
  }
  /** One sound or motion file as an ArrayBuffer, or null */
  media = async path => {
    try {
      const { parts, read } = await this._read(path, new URL(path, document.baseURI).href, { priority: 'low' }, n => n), all = new Uint8Array(read); let at = 0;
      for (const p of parts) { all.set(p, at); at += p.length; }
      return all.buffer;
    } catch { return null; }
  };
}
