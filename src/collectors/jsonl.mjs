import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export function missingStatus(db, id) {
  return db.db.prepare('SELECT 1 FROM file_checkpoints WHERE collector = ? LIMIT 1').get(id)
    ? 'partial' : 'ok';
}

// This sidecar is disposable. Never store raw transcript lines or prompts.
// Verify the entire previously parsed prefix before using any saved counters:
// even growing logs may actually be replacements or rewrites.
export function readJsonl(db, id, file, stat, cp) {
  const cache = path.join(db.dbPath + '.offsets', id + '-' +
    createHash('sha256').update(file).digest('hex') + '.json');
  let prior;
  if (cp && cp.file_size > 0 && cp.file_size < stat.size) {
    try {
      const envelope = JSON.parse(fs.readFileSync(cache, 'utf8'));
      const checksum = createHash('sha256').update(envelope.payload).digest('hex');
      const saved = checksum === envelope.checksum ? JSON.parse(envelope.payload) : {};
      if (saved.version === 1 && saved.size === cp.file_size && saved.mtime === cp.mtime_ms &&
          Number.isSafeInteger(saved.lines) && saved.lines > 0) prior = saved;
    } catch { /* Cold start, deleted cache, or interrupted cache write. */ }
  }
  const fd = fs.openSync(file, 'r');
  try {
    let hash = createHash('sha256');
    let offset = 0;
    if (prior) {
      const chunk = Buffer.allocUnsafe(Math.min(prior.size, 256 * 1024));
      while (offset < prior.size) {
        const n = fs.readSync(fd, chunk, 0, Math.min(chunk.length, prior.size - offset), offset);
        if (!n) throw new Error('Log truncated during read');
        hash.update(chunk.subarray(0, n));
        offset += n;
      }
      if (hash.copy().digest('hex') !== prior.sha) {
        prior = undefined;
        hash = createHash('sha256');
        offset = 0;
      }
    }
    const tail = Buffer.allocUnsafe(stat.size - offset);
    for (let pos = 0; pos < tail.length;) {
      const n = fs.readSync(fd, tail, pos, tail.length - pos, offset + pos);
      if (!n) throw new Error('Log truncated during read');
      pos += n;
    }
    const text = tail.toString('utf8');
    const lineOffset = prior?.lines ?? 0;
    return {
      text, lineOffset, state: prior?.state,
      save(lineCount, state) {
        if (tail.at(-1) !== 10 || db.dbPath === ':memory:') return;
        try {
          fs.mkdirSync(path.dirname(cache), { recursive: true });
          const payload = JSON.stringify({
            version: 1, size: stat.size, mtime: Math.floor(stat.mtimeMs),
            sha: hash.update(tail).digest('hex'), lines: lineOffset + lineCount - 1, state,
          });
          const checksum = createHash('sha256').update(payload).digest('hex');
          fs.writeFileSync(cache, JSON.stringify({ checksum, payload }));
        } catch { /* Optional acceleration only. The next sync can parse the full file. */ }
      },
    };
  } finally {
    fs.closeSync(fd);
  }
}
