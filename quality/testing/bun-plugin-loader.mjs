export function bunLoaderForPath(path) {
  const extension = String(path).match(/\.([cm]?[jt]sx?)$/i)?.[1]?.toLowerCase() || 'ts';
  return extension.endsWith('tsx') ? 'tsx' :
    extension.endsWith('jsx') ? 'jsx' :
    extension.endsWith('ts') ? 'ts' : 'js';
}

export function createBunTestOnLoadHandler({ readFile, transform, onInstrumented }) {
  if (typeof readFile !== 'function' || typeof transform !== 'function') {
    throw new TypeError('Bun test onLoad handler requires readFile and transform functions');
  }

  return async ({ path }) => {
    const sourcePath = String(path).split('?')[0];
    const original = await readFile(sourcePath);
    if (typeof original !== 'string') {
      throw new TypeError('Bun test onLoad readFile must return source text');
    }

    const loader = bunLoaderForPath(sourcePath);
    const isExcluded = /[\\/]node_modules[\\/]/.test(sourcePath) ||
      sourcePath.endsWith('/quality/testing/bun-test.mjs') ||
      sourcePath.endsWith('/quality/testing/scenario-context-transform.cjs');

    // Bun 1.4.2 runtime plugins require an object from every matching onLoad
    // callback. Returning undefined for "skip" causes a runtime TypeError.
    if (isExcluded) return { contents: original, loader };

    const transformed = transform(original, sourcePath);
    if (!transformed || typeof transformed.changed !== 'boolean') {
      throw new TypeError('Bun test transform must report a boolean changed flag');
    }
    if (!transformed.changed) return { contents: original, loader };
    if (typeof transformed.code !== 'string') {
      throw new TypeError('Changed Bun test source must include transformed code');
    }

    onInstrumented?.({
      testFile: sourcePath,
      callbacks: transformed.callbacks,
      localBindingCheckpoints: transformed.localCaptures,
      scriptFixtureCapturePoints: transformed.scriptFixtureCaptures || 0
    });
    return { contents: transformed.code, loader };
  };
}
