'use strict';
const path = require('node:path');
const crypto = require('node:crypto');

const RELEVANT_BINDING = /(mock|fake|stub|fixture|state|input|payload|request|response|user|person|org|organization|store|vehicle|service|repo|client|db|event|token|auth|session|cart|order|result|expected|actual|body|data|scenario|context|actor|record|item|row|account|member|product|quote|offer|permission|policy|role|status|seller|buyer|supplier|company|contact|business|tax|branch|price|payment|catalog|sku|oem|stock|shipment|delivery|invoice|workflow|gate|schema|config|credential|identity|subscription|membership|role|currency|address|warehouse|ledger|policy|settings|metadata|fixture|seed|payload|params|query)/i;

function maskNonCode(source) {
  const chars = String(source).split('');
  let state = 'code';
  let quote = '';
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i], n = chars[i + 1];
    if (state === 'code') {
      if (c === '/' && n === '/') { chars[i] = chars[i + 1] = ' '; i++; state = 'line'; }
      else if (c === '/' && n === '*') { chars[i] = chars[i + 1] = ' '; i++; state = 'block'; }
      else if (c === '"' || c === "'" || c.charCodeAt(0) === 96) { quote = c; chars[i] = ' '; state = 'string'; }
    } else if (state === 'line') {
      if (c === '\n') state = 'code'; else chars[i] = ' ';
    } else if (state === 'block') {
      if (c === '*' && n === '/') { chars[i] = chars[i + 1] = ' '; i++; state = 'code'; }
      else if (c !== '\n') chars[i] = ' ';
    } else if (state === 'string') {
      if (c === '\\') { chars[i] = ' '; if (n !== undefined && n !== '\n') chars[++i] = ' '; }
      else if (c === quote) { chars[i] = ' '; state = 'code'; }
      else if (c !== '\n') chars[i] = ' ';
    }
  }
  return chars.join('');
}

function findMatching(masked, start, open, close) {
  let depth = 0;
  for (let i = start; i < masked.length; i++) {
    if (masked[i] === open) depth++;
    else if (masked[i] === close) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function callbackBody(masked, open, close) {
  let depth = 0, callbackStart = -1;
  for (let i = open + 1; i < close; i++) {
    const c = masked[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) { callbackStart = i + 1; break; }
  }
  if (callbackStart < 0) return null;
  const args = masked.slice(callbackStart, close);
  const arrow = args.lastIndexOf('=>');
  let bodyStart = -1;
  if (arrow >= 0) {
    bodyStart = callbackStart + arrow + 2;
    while (bodyStart < close && /\s/.test(masked[bodyStart])) bodyStart++;
    if (masked[bodyStart] !== '{') return null;
  } else {
    const functionIndex = args.indexOf('function');
    if (functionIndex < 0) return null;
    bodyStart = masked.indexOf('{', callbackStart + functionIndex);
  }
  const bodyEnd = findMatching(masked, bodyStart, '{', '}');
  return bodyStart < 0 || bodyEnd < 0 || bodyEnd > close ? null : { start: bodyStart, end: bodyEnd };
}

function findTestCalls(masked) {
  const calls = [];
  const seen = new Set();
  const pattern = /(?<![\w$.])(?:test|it)(?:\.[A-Za-z_$][\w$]*)*\s*\(/g;
  for (const match of masked.matchAll(pattern)) {
    const open = masked.indexOf('(', match.index);
    const close = findMatching(masked, open, '(', ')');
    if (close < 0) continue;
    let callOpen = open, callClose = close;
    if (/\.(?:each|for)\s*$/.test(masked.slice(match.index, open))) {
      let next = close + 1;
      while (next < masked.length && /\s/.test(masked[next])) next++;
      if (masked[next] === '(') {
        callOpen = next;
        callClose = findMatching(masked, next, '(', ')');
      }
    }
    if (callClose < 0 || seen.has(callOpen)) continue;
    const body = callbackBody(masked, callOpen, callClose);
    if (!body) continue;
    calls.push({ index: match.index, body });
    seen.add(callOpen);
  }
  return calls;
}

function nearbyBindings(source, offset) {
  const line = source.slice(0, offset).split(/\r?\n/).length - 1;
  const lines = source.split(/\r?\n/);
  const windowText = lines.slice(Math.max(0, line - 90), Math.min(lines.length, line + 120)).join('\n');
  const names = [];
  for (const match of windowText.matchAll(/\b(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/g)) {
    const name = match[1];
    if (RELEVANT_BINDING.test(name) && !names.includes(name)) names.push(name);
    if (names.length >= 30) break;
  }
  return names;
}

function statementEnd(masked, start, limit) {
  let parens = 0, brackets = 0, braces = 0;
  for (let i = start; i < limit; i++) {
    const c = masked[i];
    if (c === '(') parens++;
    else if (c === ')') parens = Math.max(0, parens - 1);
    else if (c === '[') brackets++;
    else if (c === ']') brackets = Math.max(0, brackets - 1);
    else if (c === '{') braces++;
    else if (c === '}') {
      if (parens === 0 && brackets === 0 && braces === 0) return i;
      braces = Math.max(0, braces - 1);
    } else if (c === ';' && parens === 0 && brackets === 0 && braces === 0) return i + 1;
    else if (c === '\n' && parens === 0 && brackets === 0 && braces === 0) {
      const previous = masked.slice(start, i).trimEnd().slice(-1);
      if (!/[=,.?+\-&|:]$/.test(previous)) return i;
    }
  }
  return limit;
}

function localDeclarations(masked, body) {
  const output = [];
  const pattern = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/g;
  for (const match of masked.slice(0, body.end).matchAll(pattern)) {
    const start = match.index;
    if (start <= body.start || start >= body.end) continue;
    const end = statementEnd(masked, start, body.end);
    output.push({ end, name: match[1] });
    pattern.lastIndex = end;
  }
  return output;
}

function captureCall(names, metadata, phase, index) {
  const getters = names.map(name => JSON.stringify(name) + ': () => ' + name).join(',');
  const captureId = crypto.createHash('sha1')
    .update(metadata.testFile + ':' + metadata.sourceLine + ':' + phase + ':' + index)
    .digest('hex').slice(0, 10);
  const details = JSON.stringify({ ...metadata, phase, captureId });
  return '\n;globalThis.__DA_TEST_DIAGNOSTICS__?.captureScenarioBindings(' + details + ',{' + getters + '});\n';
}

function instrumentTestSource(sourceText, testFile = 'unknown.test.js') {
  const source = String(sourceText);
  if (!/\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(testFile)) {
    return { code: source, changed: false, callbacks: 0, localCaptures: 0 };
  }
  const masked = maskNonCode(source);
  const calls = findTestCalls(masked);
  const insertions = [];
  let localCaptures = 0;
  for (let i = 0; i < calls.length; i++) {
    const call = calls[i];
    const metadata = {
      testFile: path.resolve(testFile),
      sourceLine: source.slice(0, call.index).split(/\r?\n/).length,
      registrationOffset: call.index
    };
    const outer = nearbyBindings(source, call.index);
    insertions.push({
      offset: call.body.start + 1,
      code: captureCall(outer, metadata, 'CALLBACK_ENTRY', i)
    });
    const locals = localDeclarations(masked, call.body);
    for (let j = 0; j < locals.length; j++) {
      insertions.push({
        offset: locals[j].end,
        code: captureCall([locals[j].name], metadata, 'CALLBACK_LOCAL_DECLARATION', j)
      });
      localCaptures++;
    }
  }
  if (!insertions.length) return { code: source, changed: false, callbacks: calls.length, localCaptures: 0 };
  let code = source;
  for (const item of insertions.sort((a, b) => b.offset - a.offset)) {
    code = code.slice(0, item.offset) + item.code + code.slice(item.offset);
  }
  return { code, changed: true, callbacks: calls.length, localCaptures };
}

module.exports = { instrumentTestSource, maskNonCode, findMatching, findTestCalls };
