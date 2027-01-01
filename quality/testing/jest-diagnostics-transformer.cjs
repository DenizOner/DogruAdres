'use strict';

const path = require('node:path');
const crypto = require('node:crypto');
const { createRequire } = require('node:module');
const { instrumentTestSource } = require('./scenario-context-transform.cjs');
const { createTransformSourceCache } = require('./jest-transform-source-cache.cjs');

function workspaceRequire() {
  const candidates = [
    path.join(process.cwd(), 'packages', 'api', 'package.json'),
    path.join(process.cwd(), 'package.json'),
    path.join(__dirname, '..', '..', 'packages', 'api', 'package.json')
  ];
  for (const candidate of candidates) {
    try {
      const localRequire = createRequire(candidate);
      localRequire.resolve('@swc/jest');
      return localRequire;
    } catch {
      // Try the next known workspace package location.
    }
  }
  throw new Error('Unable to resolve @swc/jest from the API workspace.');
}

function hashCacheKey(value) {
  return crypto.createHash('sha256')
    .update(String(value))
    .update('\\0scenario-context-capture-v2')
    .digest('hex');
}

function createTransformer(options = {}) {
  const localRequire = workspaceRequire();
  const swcModule = localRequire('@swc/jest');
  if (typeof swcModule.createTransformer !== 'function') {
    throw new TypeError('@swc/jest does not expose createTransformer().');
  }
  const delegate = swcModule.createTransformer(options);

  // Jest requests a cache key and then processes the same source. Reuse the
  // instrumented output across both phases and cap retained worker memory.
  const transformedSource = createTransformSourceCache(
    (source, filename) => instrumentTestSource(source, filename).code,
    { maxEntries: 96, maxBytes: 24 * 1024 * 1024 }
  );

  return {
    canInstrument: delegate.canInstrument,
    getCacheKey(source, filename, configString, transformOptions) {
      const code = transformedSource(source, filename);
      const delegateKey = typeof delegate.getCacheKey === 'function'
        ? delegate.getCacheKey(code, filename, configString, transformOptions)
        : code + filename;
      return hashCacheKey(delegateKey);
    },
    async getCacheKeyAsync(source, filename, configString, transformOptions) {
      const code = transformedSource(source, filename);
      const delegateKey = typeof delegate.getCacheKeyAsync === 'function'
        ? await delegate.getCacheKeyAsync(code, filename, configString, transformOptions)
        : (typeof delegate.getCacheKey === 'function'
          ? delegate.getCacheKey(code, filename, configString, transformOptions)
          : code + filename);
      return hashCacheKey(delegateKey);
    },
    process(source, filename, config, transformOptions) {
      return delegate.process(
        transformedSource(source, filename),
        filename,
        config,
        transformOptions
      );
    },
    async processAsync(source, filename, config, transformOptions) {
      const code = transformedSource(source, filename);
      return typeof delegate.processAsync === 'function'
        ? delegate.processAsync(code, filename, config, transformOptions)
        : delegate.process(code, filename, config, transformOptions);
    }
  };
}

module.exports = { createTransformer };
