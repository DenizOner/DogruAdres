'use strict';
const crypto = require('node:crypto');
const path = require('node:path');
const CACHE_VERSION = 'dogruadres-jest-source-transform-v2';
function createTransformSourceCache(transform, options = {}) {
  if (typeof transform !== 'function') throw new TypeError('createTransformSourceCache requires a transform function');
  const maxEntries = Number.isSafeInteger(options.maxEntries) && options.maxEntries >= 0 ? options.maxEntries : 96;
  const maxBytes = Number.isSafeInteger(options.maxBytes) && options.maxBytes >= 0 ? options.maxBytes : 24 * 1024 * 1024;
  const entries = new Map();
  let retainedBytes = 0;
  function transformSource(source, filename) {
    const sourceText = String(source);
    const absoluteFilename = filename ? path.resolve(filename) : '(unknown-source)';
    const key = crypto.createHash('sha256').update(CACHE_VERSION).update('\0')
      .update(absoluteFilename).update('\0').update(sourceText).digest('hex');
    const hit = entries.get(key);
    if (hit) { entries.delete(key); entries.set(key, hit); return hit.code; }
    const output = transform(sourceText, filename);
    if (typeof output !== 'string') throw new TypeError('Jest source transform cache expects a string result');
    const size = Buffer.byteLength(sourceText) + Buffer.byteLength(output);
    if (maxEntries === 0 || size > maxBytes) return output;
    entries.set(key, { code: output, size });
    retainedBytes += size;
    while (entries.size > maxEntries || retainedBytes > maxBytes) {
      const oldestKey = entries.keys().next().value;
      const oldest = entries.get(oldestKey);
      entries.delete(oldestKey);
      retainedBytes -= oldest.size;
    }
    return output;
  }
  transformSource.clear = () => { entries.clear(); retainedBytes = 0; };
  transformSource.stats = () => ({ entries: entries.size, retainedBytes, maxEntries, maxBytes });
  return transformSource;
}
module.exports = { createTransformSourceCache };
