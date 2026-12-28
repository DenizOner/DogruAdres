'use strict';
const path = require('node:path');
const crypto = require('node:crypto');

const RELEVANT_BINDING = /(mock|fake|stub|fixture|state|input|payload|request|response|user|person|org|organization|store|vehicle|service|repo|client|db|event|token|auth|session|cart|order|result|expected|actual|body|data|scenario|context|actor|record|item|row|account|member|product|quote|offer|permission|policy|role|status|seller|buyer|supplier|company|contact|business|tax|branch|price|payment|catalog|sku|oem|stock|shipment|delivery|invoice|workflow|gate|schema|config|credential|identity|subscription|membership|role|currency|address|warehouse|ledger|policy|settings|metadata|fixture|seed|payload|params|query)/i;

function regexCanStart(chars, index) {
  const prefix = chars.slice(Math.max(0, index - 16), index).join('');
  if (/\b(?:return|throw|case|delete|void|typeof|instanceof|in|of|yield|await)\s*$/.test(prefix)) return true;
  for (let cursor = index - 1; cursor >= 0; cursor--) {
    const previous = chars[cursor];
    if (/\s/.test(previous)) continue;
    return /[=(:,!&|?{};\[\];\n]/.test(previous) ||
      (cursor >= 1 && chars[cursor - 1] === '=' && previous === '>');
  }
  return true;
}

function maskNonCode(source) {
  const chars = String(source).split('');
  let state = 'code';
  let quote = '';
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i], n = chars[i + 1];
    if (state === 'code') {
      if (c === '/' && n === '/') { chars[i] = chars[i + 1] = ' '; i++; state = 'line'; }
      else if (c === '/' && n === '*') { chars[i] = chars[i + 1] = ' '; i++; state = 'block'; }
      else if (c === '/' && regexCanStart(chars, i)) { chars[i] = ' '; state = 'regex'; }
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
    } else if (state === 'regex' || state === 'regex-class') {
      if (c === '\\') { chars[i] = ' '; if (n !== undefined && n !== '\n') chars[++i] = ' '; }
      else if (state === 'regex' && c === '[') { chars[i] = ' '; state = 'regex-class'; }
      else if (state === 'regex-class' && c === ']') { chars[i] = ' '; state = 'regex'; }
      else if (state === 'regex' && c === '/') { chars[i] = ' '; state = 'code'; }
      else if (c !== '\n') chars[i] = ' ';
      else state = 'code';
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
    const character = masked[i];
    if (character === '(' || character === '[' || character === '{') depth++;
    else if (character === ')' || character === ']' || character === '}') depth--;
    else if (character === ',' && depth === 0) {
      callbackStart = i + 1;
      break;
    }
  }
  if (callbackStart < 0) return null;
  const callbackText = masked.slice(callbackStart, close);
  const arrow = callbackText.lastIndexOf('=>');
  let bodyStart = -1;
  let parameterStart = -1;
  let parameterEnd = -1;
  if (arrow >= 0) {
    const beforeArrow = callbackText.slice(0, arrow).trimEnd();
    const openParen = beforeArrow.lastIndexOf('(');
    if (openParen >= 0 && beforeArrow.endsWith(')')) {
      parameterStart = callbackStart + openParen + 1;
      parameterEnd = callbackStart + beforeArrow.length - 1;
    } else {
      const simple = beforeArrow.match(/(?:^|\s)([A-Za-z_$][\w$]*)$/);
      if (simple) {
        parameterStart = callbackStart + beforeArrow.length - simple[1].length;
        parameterEnd = parameterStart + simple[1].length;
      }
    }
    bodyStart = callbackStart + arrow + 2;
    while (bodyStart < close && /\s/.test(masked[bodyStart])) bodyStart++;
    if (masked[bodyStart] !== '{') return null;
  } else {
    const functionIndex = callbackText.indexOf('function');
    if (functionIndex < 0) return null;
    const functionOpen = masked.indexOf('(', callbackStart + functionIndex);
    if (functionOpen < 0 || functionOpen >= close) return null;
    const functionClose = findMatching(masked, functionOpen, '(', ')');
    if (functionClose < 0 || functionClose >= close) return null;
    parameterStart = functionOpen + 1;
    parameterEnd = functionClose;
    bodyStart = masked.indexOf('{', functionClose + 1);
  }
  const bodyEnd = findMatching(masked, bodyStart, '{', '}');
  if (bodyStart < 0 || bodyEnd < 0 || bodyEnd > close) return null;
  const parameters = parameterStart >= 0 && parameterEnd >= parameterStart
    ? patternBindingNames(masked, parameterStart, parameterEnd)
    : [];
  return { start: bodyStart, end: bodyEnd, parameters };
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

function splitTopLevel(masked, start, end, separator = ',') {
  const parts = [];
  let partStart = start, parentheses = 0, brackets = 0, braces = 0;
  for (let i = start; i <= end; i++) {
    const character = masked[i];
    if (character === '(') parentheses++;
    else if (character === ')') parentheses--;
    else if (character === '[') brackets++;
    else if (character === ']') brackets--;
    else if (character === '{') braces++;
    else if (character === '}') braces--;
    if ((character === separator && parentheses === 0 && brackets === 0 && braces === 0) || i === end) {
      parts.push([partStart, i]);
      partStart = i + 1;
    }
  }
  return parts;
}

function topLevelColon(masked, start, end) {
  let parentheses = 0, brackets = 0, braces = 0;
  for (let i = start; i < end; i++) {
    const character = masked[i];
    if (character === '(') parentheses++;
    else if (character === ')') parentheses--;
    else if (character === '[') brackets++;
    else if (character === ']') brackets--;
    else if (character === '{') braces++;
    else if (character === '}') braces--;
    else if (character === ':' && parentheses === 0 && brackets === 0 && braces === 0) return i;
  }
  return -1;
}

function patternBindingNames(masked, start, end) {
  while (start < end && /\s/.test(masked[start])) start++;
  while (end > start && /\s/.test(masked[end - 1])) end--;
  if (start >= end) return [];
  if (masked[start] === '{' || masked[start] === '[') {
    const opening = masked[start];
    const closing = opening === '{' ? '}' : ']';
    const close = findMatching(masked, start, opening, closing);
    if (close < 0 || close >= end) return [];
    const names = [];
    for (const [segmentStart, segmentEnd] of splitTopLevel(masked, start + 1, close)) {
      let left = segmentStart, right = segmentEnd;
      while (left < right && /\s/.test(masked[left])) left++;
      while (right > left && /\s/.test(masked[right - 1])) right--;
      if (left >= right) continue;
      if (masked.slice(left, left + 3) === '...') {
        names.push(...patternBindingNames(masked, left + 3, right));
        continue;
      }
      const colon = opening === '{' ? topLevelColon(masked, left, right) : -1;
      if (colon >= 0) {
        names.push(...patternBindingNames(masked, colon + 1, right));
      } else {
        // Shorthand object properties and array entries may have a default
        // expression; the binding identifier is the first token.
        const match = masked.slice(left, right).match(/^([A-Za-z_$][\w$]*)/);
        if (match) names.push(match[1]);
      }
    }
    return [...new Set(names)];
  }
  const match = masked.slice(start, end).match(/^([A-Za-z_$][\w$]*)/);
  return match ? [match[1]] : [];
}

function findTopLevelAssignment(masked, start, end) {
  let parentheses = 0, brackets = 0, braces = 0;
  for (let i = start; i < end; i++) {
    const character = masked[i];
    if (character === '(') parentheses++;
    else if (character === ')') parentheses--;
    else if (character === '[') brackets++;
    else if (character === ']') brackets--;
    else if (character === '{') braces++;
    else if (character === '}') braces--;
    else if (character === '=' && parentheses === 0 && brackets === 0 && braces === 0 &&
             masked[i + 1] !== '>' && masked[i + 1] !== '=' &&
             masked[i - 1] !== '=' && masked[i - 1] !== '!' &&
             masked[i - 1] !== '<' && masked[i - 1] !== '>') return i;
  }
  return -1;
}

function localDeclarations(masked, body) {
  const output = [];
  const pattern = /\b(?:const|let|var)\b/g;
  for (const match of masked.slice(0, body.end).matchAll(pattern)) {
    const start = match.index;
    if (start <= body.start || start >= body.end) continue;
    const keyword = match[0];
    const patternStart = start + keyword.length;
    const assignment = findTopLevelAssignment(masked, patternStart, body.end);
    if (assignment < 0) continue;
    const names = patternBindingNames(masked, patternStart, assignment)
      .filter(name => /^[A-Za-z_$][\w$]*$/.test(name) && !name.startsWith('__daScenario'));
    if (!names.length) continue;
    const end = statementEnd(masked, start, body.end);
    output.push({ end, names });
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
    const callbackParameters = call.body.parameters || [];
    metadata.outerBindingNames = outer;
    metadata.callbackParameterNames = callbackParameters;
    insertions.push({
      offset: call.body.start + 1,
      code: captureCall([...new Set([...outer, ...callbackParameters])], metadata, 'CALLBACK_ENTRY', i)
    });
    const locals = localDeclarations(masked, call.body);
    for (let j = 0; j < locals.length; j++) {
      insertions.push({
        offset: locals[j].end,
        code: captureCall(locals[j].names, metadata, 'CALLBACK_LOCAL_DECLARATION', j)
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
