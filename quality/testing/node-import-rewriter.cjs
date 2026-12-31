'use strict';

/**
 * Rewrite only executable static default imports from node:test.
 *
 * A raw-source regular expression also rewrites examples inside strings and
 * comments. The lexical mask is same-length, so original-source offsets remain
 * valid when the module specifier is inspected.
 */
function readModuleLiteral(source, offset) {
  let index = offset;
  while (index < source.length && /\s/.test(source[index])) index++;
  const quote = source[index];
  if (quote !== "'" && quote !== '"') return null;

  let value = '';
  for (index++; index < source.length; index++) {
    const character = source[index];
    if (character === '\\') {
      index++;
      if (index >= source.length) return null;
      value += source[index];
    } else if (character === quote) {
      return { value, end: index + 1 };
    } else {
      value += character;
    }
  }
  return null;
}

function rewriteDefaultNodeTestImports(source, maskNonCode) {
  const original = String(source);
  if (typeof maskNonCode !== 'function') {
    throw new TypeError('A same-length source mask function is required.');
  }

  const masked = maskNonCode(original);
  if (masked.length !== original.length) {
    throw new Error('Source mask must preserve the original character offsets.');
  }

  // Match the executable import clause only. The literal module name is masked,
  // so recover it from the original source immediately after the "from" token.
  const pattern = /\bimport\s+([A-Za-z_$][\w$]*)(?:\s*,\s*\{([^}]*)\})?\s*from\b/g;
  const replacements = [];

  for (const match of masked.matchAll(pattern)) {
    const fromEnd = match.index + match[0].length;
    const module = readModuleLiteral(original, fromEnd);
    if (module?.value !== 'node:test') continue;

    const localName = match[1];
    const namedImports = String(match[2] || '').trim();
    const importedNames = namedImports ? ', ' + namedImports : '';
    replacements.push({
      start: match.index,
      end: fromEnd,
      value: 'import { test as ' + localName + importedNames + ' } from'
    });
  }

  let code = original;
  for (const item of replacements.sort((left, right) => right.start - left.start)) {
    code = code.slice(0, item.start) + item.value + code.slice(item.end);
  }

  return { code, rewrittenImports: replacements.length };
}

module.exports = { rewriteDefaultNodeTestImports };
