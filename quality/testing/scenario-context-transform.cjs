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

function findTopLevelArrow(masked,start,end) {
  let parentheses=0,brackets=0,braces=0;
  for(let index=start;index<end-1;index++){
    const character=masked[index];
    if(character==='(')parentheses++;
    else if(character===')')parentheses--;
    else if(character==='[')brackets++;
    else if(character===']')brackets--;
    else if(character==='{')braces++;
    else if(character==='}')braces--;
    else if(character==='='&&masked[index+1]==='>'&&parentheses===0&&brackets===0&&braces===0)return index;
  }
  return -1;
}

function callbackBodyAtArgument(masked,open,close,argumentIndex,allowExpression=false) {
  const args = splitTopLevel(masked, open + 1, close);
  const selected = args[argumentIndex];
  if (!selected) return null;
  const [segmentStart, segmentEnd] = selected;
  const callbackText = masked.slice(segmentStart, segmentEnd);
  // Select the outer callback arrow only; a nested mapper/predicate inside
  // the callback body must not replace the setup hook's own callback.
  const absoluteArrow = findTopLevelArrow(masked, segmentStart, segmentEnd);
  const arrow = absoluteArrow >= 0 ? absoluteArrow - segmentStart : -1;
  let bodyStart = -1, parameterStart = -1, parameterEnd = -1;
  if (arrow >= 0) {
    const beforeArrow = callbackText.slice(0, arrow).trimEnd();
    const openParen = beforeArrow.lastIndexOf('(');
    if (openParen >= 0 && beforeArrow.endsWith(')')) {
      parameterStart = segmentStart + openParen + 1;
      parameterEnd = segmentStart + beforeArrow.length - 1;
    } else {
      const simple = beforeArrow.match(/(?:^|\s)([A-Za-z_$][\w$]*)$/);
      if (simple) {
        parameterStart = segmentStart + beforeArrow.length - simple[1].length;
        parameterEnd = parameterStart + simple[1].length;
      }
    }
    bodyStart = segmentStart + arrow + 2;
    while (bodyStart < segmentEnd && /\s/.test(masked[bodyStart])) bodyStart++;
    if (masked[bodyStart] !== '{') {
      // Expression-bodied test callbacks need the same entry snapshot as
      // block-bodied callbacks. The instrumentation wrapper below turns
      // the expression into a block that returns the exact original value.
      if (!allowExpression || bodyStart >= segmentEnd) return null;
      return {
        start: bodyStart,
        end: segmentEnd,
        // Compute before returning: expression-bodied callbacks exit before
        // the block-body path declares its parameter list below.
        parameters: parameterStart >= 0 && parameterEnd >= parameterStart
          ? patternBindingNames(masked, parameterStart, parameterEnd)
          : [],
        expressionBody: true,
        usesOwnThis: false
      };
    }
  } else {
    const functionIndex = callbackText.indexOf('function');
    if (functionIndex < 0) return null;
    const functionOpen = masked.indexOf('(', segmentStart + functionIndex);
    if (functionOpen < 0 || functionOpen >= segmentEnd) return null;
    const functionClose = findMatching(masked, functionOpen, '(', ')');
    if (functionClose < 0 || functionClose >= segmentEnd) return null;
    parameterStart = functionOpen + 1;
    parameterEnd = functionClose;
    bodyStart = masked.indexOf('{', functionClose + 1);
  }
  const bodyEnd = findMatching(masked, bodyStart, '{', '}');
  if (bodyStart < 0 || bodyEnd < 0 || bodyEnd > segmentEnd) return null;
  const parameters = parameterStart >= 0 && parameterEnd >= parameterStart
    ? patternBindingNames(masked, parameterStart, parameterEnd)
    : [];
  return { start: bodyStart, end: bodyEnd, parameters };
}

function literalCallTitle(source, open, close) {
  const args = splitTopLevel(maskNonCode(source), open + 1, close);
  const first = args[0];
  if (!first) return null;
  const raw = source.slice(first[0], first[1]).trim();
  const match = raw.match(/^(['"])([\s\S]*)\1$/);
  return match ? match[2] : null;
}

function findTestCalls(masked, source) {
  const calls = [], seen = new Set();
  const pattern = /(?<![\w$])(?:(?:t|ctx|context|testContext)\.)?(?:test|it)(?:\.[A-Za-z_$][\w$]*)*\s*\(/g;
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
    const argumentCount = splitTopLevel(masked, callOpen + 1, callClose).length;
    let body = null;
    for (let argumentIndex = argumentCount - 1; argumentIndex >= 1 && !body; argumentIndex--) {
      body = callbackBodyAtArgument(masked, callOpen, callClose, argumentIndex, true);
    }
    if (!body) continue;
    calls.push({
      index: match.index, open: callOpen, close: callClose, body,
      line: masked.slice(0, match.index).split(/\r?\n/).length,
      title: literalCallTitle(source, callOpen, callClose),
      name: match[0].slice(0, match[0].lastIndexOf('(')).trim()
    });
    seen.add(callOpen);
  }
  return calls;
}

function findSuiteCalls(masked, source) {
  const calls = [];
  const pattern = /(?<![\w$.])(?:describe|suite)(?:\.[A-Za-z_$][\w$]*)*\s*\(/g;
  for (const match of masked.matchAll(pattern)) {
    const open = masked.indexOf('(', match.index);
    const close = findMatching(masked, open, '(', ')');
    if (close < 0) continue;
    const body = callbackBodyAtArgument(masked, open, close, 1);
    if (!body) continue;
    calls.push({
      index: match.index, open, close, body,
      line: masked.slice(0, match.index).split(/\r?\n/).length,
      title: literalCallTitle(source, open, close)
    });
  }
  return calls;
}

function findHookCalls(masked, source) {
  const calls = [];
    const pattern = /(?<![\w$.])(?:(?:t|ctx|context|testContext)\.)?(?:beforeEach|beforeAll|afterEach|afterAll)\s*\(/g;
  for (const match of masked.matchAll(pattern)) {
    const open = masked.indexOf('(', match.index);
    const close = findMatching(masked, open, '(', ')');
    if (close < 0) continue;
    let afterCall = close + 1;
    while (afterCall < masked.length && /\s/.test(masked[afterCall])) afterCall++;
    // A method declaration has a body block immediately after its parameters.
    if (masked[afterCall] === '{') continue;
    const methodTail = masked.slice(afterCall, Math.min(masked.length, afterCall + 120));
    if (/^:\s*[\w$.[\]<>|&?, ]+\s*\{/.test(methodTail)) continue;
    let body = callbackBodyAtArgument(masked, open, close, 0);
    let expressionBody = false, expressionStart = -1, expressionEnd = -1;
    let parameters = body?.parameters || [];
    if (!body) {
      // Inline expression-bodied hooks are rewritten into a block that
      // captures fixtures after the expression has completed. If it returns
      // a Promise/thenable, capture runs after resolution, not before setup.
      const selected = splitTopLevel(masked, open + 1, close)[0];
      if (!selected) continue;
      const [segmentStart, segmentEnd] = selected;
      const arrow = findTopLevelArrow(masked, segmentStart, segmentEnd);
      if (arrow < 0) continue;
      let signatureEnd = arrow;
      while (signatureEnd > segmentStart && /\s/.test(masked[signatureEnd - 1])) signatureEnd--;
      let parameterStart = -1, parameterEnd = -1;
      if (masked[signatureEnd - 1] === ')') {
        let depth = 0;
        for (let cursor = signatureEnd - 1; cursor >= segmentStart; cursor--) {
          if (masked[cursor] === ')') depth++;
          else if (masked[cursor] === '(' && --depth === 0) {
            parameterStart = cursor + 1;
            parameterEnd = signatureEnd - 1;
            break;
          }
        }
      } else {
        const simple = masked.slice(segmentStart, signatureEnd).match(/([A-Za-z_$][\w$]*)$/);
        if (simple) {
          parameterStart = signatureEnd - simple[1].length;
          parameterEnd = signatureEnd;
        }
      }
      parameters = parameterStart >= 0 ? patternBindingNames(masked, parameterStart, parameterEnd) : [];
      expressionStart = arrow + 2;
      while (expressionStart < segmentEnd && /\s/.test(masked[expressionStart])) expressionStart++;
      expressionEnd = segmentEnd;
      while (expressionEnd > expressionStart && /\s/.test(masked[expressionEnd - 1])) expressionEnd--;
      if (expressionStart >= expressionEnd || masked[expressionStart] === '{') continue;
      expressionBody = true;
      body = { start: expressionStart, end: expressionEnd, parameters, expressionBody: true };
    }
    calls.push({
      index: match.index, open, close, body, expressionBody, expressionStart, expressionEnd,
      name: match[0].slice(0, match[0].lastIndexOf('(')).trim(),
      line: masked.slice(0, match.index).split(/\r?\n/).length
    });
  }
  return calls;
}

function suiteScopeIds(suites, offset) {
  const ancestors = suites
    .filter(suite => suite.body.start < offset && suite.body.end > offset)
    .sort((left, right) => left.body.start - right.body.start);
  const scopes = ['__root__'];
  for (let index = 0; index < ancestors.length; index++) {
    const scope = ancestors.slice(0, index + 1)
      .map(item => String(item.line) + ':' + String(item.title || 'unnamed-suite'))
      .join('>');
    scopes.push(scope);
  }
  return scopes;
}

function isTopLevelDeclaration(masked, body, offset) {
  // Measure lexical nesting relative to the current source/function scope.
  // The body's opening brace is excluded; declarations in nested callbacks,
  // branches, object members, loops and sibling tests are therefore ignored.
  const start = body.start >= 0 ? body.start + 1 : 0;
  let parentheses = 0, brackets = 0, braces = 0;
  for (let index = start; index < offset; index++) {
    const character = masked[index];
    if (character === '(') parentheses++;
    else if (character === ')') parentheses = Math.max(0, parentheses - 1);
    else if (character === '[') brackets++;
    else if (character === ']') brackets = Math.max(0, brackets - 1);
    else if (character === '{') braces++;
    else if (character === '}') braces = Math.max(0, braces - 1);
  }
  return parentheses === 0 && brackets === 0 && braces === 0;
}

function declarationBindingNames(masked, body, includeAll = false) {
  const names = new Set();
  const pattern = /\b(?:const|let|var)\b/g;
  for (const match of masked.slice(0, body.end).matchAll(pattern)) {
    const start = match.index;
    if (start <= body.start || start >= body.end) continue;
    const patternStart = start + match[0].length;
    const declarationEnd = statementEnd(masked, start, body.end);
    if (!isTopLevelDeclaration(masked, body, start)) {
      pattern.lastIndex = Math.max(patternStart, declarationEnd);
      continue;
    }
    const assignment = findTopLevelAssignment(masked, patternStart, declarationEnd);
    const patternEnd = assignment >= 0 ? assignment : declarationEnd;
    for (const name of patternBindingNames(masked, patternStart, patternEnd)) {
      if (includeAll || RELEVANT_BINDING.test(name)) names.add(name);
    }
    pattern.lastIndex = Math.max(patternStart, declarationEnd);
  }
  return [...names].slice(0, 80);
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
      let nextIndex = i + 1;
      while (nextIndex < limit && /\s/.test(masked[nextIndex])) nextIndex++;
      const nextToken = masked.slice(nextIndex, Math.min(limit, nextIndex + 16));
      // Preserve multiline initializers, ternary branches, and arrow expressions.
      const currentExpression = masked.slice(start, i).trimEnd();
      const nextContinuesExpression =
        nextToken.startsWith(':') ||
        currentExpression.endsWith('=>') ||
        nextToken.startsWith('?.') ||
        ['&&', '||', '??', '**'].some(operator => nextToken.startsWith(operator)) ||
        '.([+-*/%&|?,'.includes(nextToken[0]) ||
        nextToken[0] === String.fromCharCode(96) ||
        /^(?:in|instanceof|as|satisfies)\b/.test(nextToken);
      if (!/[=,.?+\-&|:]$/.test(previous) && !nextContinuesExpression) return i;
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

function forLoopHeaderRanges(masked) {
  const ranges = [];
  const pattern = /\bfor\s*(?:await\s*)?\(/g;
  for (const match of masked.matchAll(pattern)) {
    const open = masked.indexOf('(', match.index);
    const close = findMatching(masked, open, '(', ')');
    if (close > open) ranges.push([open + 1, close]);
  }
  return ranges;
}

function localDeclarations(masked, body, { topLevelOnly = false } = {}) {
  const forHeaders = forLoopHeaderRanges(masked);
  const output = [];
  const pattern = /\b(?:const|let|var)\b/g;
  for (const match of masked.slice(0, body.end).matchAll(pattern)) {
    const start = match.index;
    // Do not insert executable statements into a for-loop declaration header.
    if (forHeaders.some(([headerStart, headerEnd]) => start >= headerStart && start < headerEnd)) {
      continue;
    }
    if (start <= body.start || start >= body.end) continue;
    // A standalone command is one script-level scenario. Do not capture
    // helper, callback, branch or loop locals as repeated fixture records.
    if (topLevelOnly && !isTopLevelDeclaration(masked, body, start)) continue;
    const patternStart = start + match[0].length;
    const end = statementEnd(masked, start, body.end);
    const names = [];
    for (const [segmentStart, segmentEnd] of splitTopLevel(masked, patternStart, end)) {
      const assignment = findTopLevelAssignment(masked, segmentStart, segmentEnd);
      if (assignment < 0) continue;
      names.push(...patternBindingNames(masked, segmentStart, assignment));
    }
    const uniqueNames = [...new Set(names)]
      .filter(name => /^[A-Za-z_$][\w$]*$/.test(name) && !name.startsWith('__daScenario'));
    if (uniqueNames.length) output.push({ start, end, names: uniqueNames });
    pattern.lastIndex = end;
  }
  return output;
}

function standaloneEntryBodies(masked) {
  const topLevel = { start: -1, end: masked.length };
  const findFunctions = pattern => {
    const results = [];
    for (const match of masked.matchAll(pattern)) {
      const declarationStart = match.index;
      if (!isTopLevelDeclaration(masked, topLevel, declarationStart)) continue;
      const open = masked.indexOf('(', declarationStart + match[0].lastIndexOf('function'));
      if (open < 0) continue;
      const close = findMatching(masked, open, '(', ')');
      if (close < 0) continue;
      // TypeScript return annotations may appear between ')' and the body.
      // The first following code block is the function body; signatures are
      // still guarded by matching braces and top-level declaration identity.
      const bodyStart = masked.indexOf('{', close + 1);
      if (bodyStart < 0) continue;
      const bodyEnd = findMatching(masked, bodyStart, '{', '}');
      if (bodyEnd < 0) continue;
      const parameters = [];
      for (const [parameterStart, parameterEnd] of splitTopLevel(masked, open + 1, close)) {
        const assignment = findTopLevelAssignment(masked, parameterStart, parameterEnd);
        const initializedEnd = assignment >= 0 ? assignment : parameterEnd;
        const typeAnnotation = topLevelColon(masked, parameterStart, initializedEnd);
        const bindingEnd = typeAnnotation >= 0 ? typeAnnotation : initializedEnd;
        parameters.push(...patternBindingNames(masked, parameterStart, bindingEnd));
      }
      results.push({
        name: match[1] || 'anonymous',
        declarationStart,
        parameters: [...new Set(parameters)],
        body: { start: bodyStart, end: bodyEnd }
      });
    }
    return results;
  };

  // Prefer a single exported function: test harnesses often import and call it
  // from an outer script, so it is the actual one-shot scenario entry point.
  const exported = findFunctions(/\bexport\s+(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g);
  if (exported.length === 1) return exported;

  // Conventional standalone scripts may instead declare a single main().
  if (exported.length === 0) {
    const mains = findFunctions(/\b(?:async\s+)?function\s+(main)\s*\(/g);
    if (mains.length === 1) return mains;
  }

  // Multiple exported entry points are ambiguous. Do not guess which function
  // represents the executed scenario; module-scope captures remain available.
  return [];
}

function captureCall(names, metadata, phase, index) {
  const getters = names.map(name => JSON.stringify(name) + ': () => ' + name).join(',');
  const captureId = crypto.createHash('sha1')
    .update(metadata.testFile + ':' + metadata.sourceLine + ':' + phase + ':' + index)
    .digest('hex').slice(0, 10);
  const details = JSON.stringify({ ...metadata, phase, captureId });
  return ';globalThis.__DA_TEST_DIAGNOSTICS__?.captureScenarioBindings(' + details + ',{' + getters + '});';
}

function instrumentTestSource(sourceText, testFile = 'unknown.test.js', options = {}) {
  const source = String(sourceText);
  if (!/\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(testFile)) {
    return { code: source, changed: false, callbacks: 0, hooks: 0, localCaptures: 0, hookCaptures: 0, scriptFixtureCaptures: 0 };
  }
  const masked = maskNonCode(source);
  const calls = findTestCalls(masked, source);
  const suites = findSuiteCalls(masked, source);
  const hooks = findHookCalls(masked, source);
  const standaloneScript = options?.standaloneScript === true && calls.length === 0 && hooks.length === 0;
  const insertions = [];
  let localCaptures = 0, hookCaptures = 0, scriptFixtureCaptures = 0;

  const moduleBindings = declarationBindingNames(masked, { start: -1, end: masked.length }, true);
  const scopeNames = (offset) => {
    const names = new Set(moduleBindings);
    for (const suite of suites.filter(item => item.body.start < offset && item.body.end > offset)) {
      for (const parameter of suite.body.parameters || []) names.add(parameter);
      for (const name of declarationBindingNames(masked, suite.body, true)) names.add(name);
    }
    return [...names].slice(0, 80);
  };

  const hookScopes = hooks.map(hook => ({
    ...hook,
    suiteScopeIds: suiteScopeIds(suites, hook.index)
  }));
  const testsWithScopes = calls.map(call => ({
    ...call,
    suiteScopeIds: suiteScopeIds(suites, call.index)
  }));
  const beforeEachCounts = new Map();
  for (const hook of hookScopes) {
    const hookType = String(hook.name).split('.').findLast(part => /^(?:beforeEach|beforeAll|afterEach|afterAll)$/.test(part));
    if (hookType !== 'beforeEach') continue;
    const scopeId = hook.suiteScopeIds.at(-1) || '__root__';
    beforeEachCounts.set(scopeId, (beforeEachCounts.get(scopeId) || 0) + 1);
  }

  for (let i = 0; i < testsWithScopes.length; i++) {
    const call = testsWithScopes[i];
    const metadata = {
      testFile: path.resolve(testFile),
      sourceLine: call.line,
      registrationOffset: call.index,
      suiteScopeIds: call.suiteScopeIds,
      expectedBeforeEachHookCountByScope: Object.fromEntries(
        call.suiteScopeIds.map(scopeId => [scopeId, beforeEachCounts.get(scopeId) || 0])
      )
    };
    const outer = scopeNames(call.index);
    const callbackParameters = call.body.parameters || [];
    const callbackThis = call.body.usesOwnThis ? ['this'] : [];
    metadata.outerBindingNames = [...new Set([...outer, ...callbackThis])];
    metadata.callbackParameterNames = callbackParameters;
    if (call.body.expressionBody) {
      // Preserve synchronous values and returned Promises while making the
      // callback entry observable before its original expression executes.
      insertions.push({
        offset: call.body.start,
        code: '{' + captureCall([...new Set([...outer, ...callbackParameters])], metadata, 'CALLBACK_ENTRY', i) + 'return ('
      });
      insertions.push({
        offset: call.body.end,
        code: ');}'
      });
      continue;
    }
    insertions.push({
      offset: call.body.start + 1,
      code: captureCall([...new Set([...outer, ...callbackParameters, ...callbackThis])], metadata, 'CALLBACK_ENTRY', i)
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

  for (let i = 0; i < hookScopes.length; i++) {
    const hook = hookScopes[i];
    const metadata = {
      testFile: path.resolve(testFile),
      sourceLine: hook.line,
      registrationOffset: hook.index,
      hookName: hook.name,
      hookScopeId: hook.suiteScopeIds.at(-1) || '__root__',
      suiteScopeIds: hook.suiteScopeIds,
      callbackParameterNames: hook.body.parameters || []
    };
    // Setup hooks must capture all declared outer fixtures, including names
    // such as "shared" or "perTest" that do not match the legacy relevance heuristic.
    const outer = scopeNames(hook.index);
    const localNames = [];
    const entryNames = [...new Set([...outer, ...metadata.callbackParameterNames])];
    const capturesHookCompletion = /^before(?:Each|All)$/.test(String(hook.name).split('.').at(-1));
    if (hook.expressionBody) {
      const resultName = '__daScenarioHookResult_' + i;
      const valueName = '__daScenarioHookValue_' + i;
      const entryCapture = captureCall(entryNames, metadata, 'HOOK_ENTRY', i);
      const exitCapture = capturesHookCompletion
        ? captureCall(entryNames, metadata, 'HOOK_EXIT', i)
        : '';
      insertions.push({
        offset: hook.expressionStart,
        code: '{' + entryCapture + 'const ' + resultName + ' = ('
      });
      insertions.push({
        offset: hook.expressionEnd,
        code: ');if (' + resultName + ' && typeof ' + resultName + '.then === "function") {' +
          'return ' + resultName + '.then(' + valueName + ' => {' + exitCapture + 'return ' + valueName + ';});}' +
          exitCapture + 'return ' + resultName + ';}'
      });
      hookCaptures += capturesHookCompletion ? 2 : 1;
      continue;
    }
    insertions.push({
      offset: hook.body.start + 1,
      code: captureCall(entryNames, metadata, 'HOOK_ENTRY', i)
    });
    const locals = localDeclarations(masked, hook.body);
    for (let j = 0; j < locals.length; j++) {
      localNames.push(...locals[j].names);
      insertions.push({
        offset: locals[j].end,
        code: captureCall([...new Set([...locals[j].names, ...metadata.callbackParameterNames])], metadata, 'HOOK_LOCAL_DECLARATION', j)
      });
      hookCaptures++;
    }
    if (capturesHookCompletion) {
      insertions.push({
        offset: hook.body.end,
        code: captureCall([...new Set([...outer, ...metadata.callbackParameterNames, ...localNames])], metadata, 'HOOK_EXIT', locals.length)
      });
      hookCaptures++;
    }
  }

  if (standaloneScript) {
    // Standalone acceptance scripts have no test() callback to instrument.
    // Capture module-level fixtures plus the one unambiguous scenario entry
    // function when a harness imports and executes that function separately.
    // All captures are limited to that scope's direct declarations: nested
    // helpers, loop variables and branch-local temporaries are never repeated.
    const moduleBody = { start: -1, end: masked.length };
    const scopes = [
      { body: moduleBody, name: '__standalone_script__', source: 'standalone-script-runtime-fixture' },
      ...standaloneEntryBodies(masked).map(entry => ({
        body: entry.body,
        name: entry.name,
        parameters: entry.parameters,
        source: 'standalone-entry-function-fixture'
      }))
    ];
    const declarations = scopes.flatMap(scope => [
      ...(scope.parameters?.length ? [{
        start: scope.body.start,
        end: scope.body.start + 1,
        names: scope.parameters,
        scope: { ...scope, source: 'standalone-entry-function-parameters' }
      }] : []),
      ...localDeclarations(masked, scope.body, { topLevelOnly: true })
        .map(declaration => ({ ...declaration, scope }))
    ]).sort((left, right) => left.start - right.start);

    for (let index = 0; index < declarations.length; index++) {
      const declaration = declarations[index];
      const metadata = {
        testFile: path.resolve(testFile),
        sourceLine: masked.slice(0, declaration.start).split(String.fromCharCode(10)).length,
        registrationOffset: declaration.start,
        suiteScopeIds: [declaration.scope.name],
        callbackParameterNames: declaration.scope.parameters || [],
        scriptDeclarationIndex: index,
        captureSource: declaration.scope.source
      };
      insertions.push({
        offset: declaration.end,
        code: captureCall(declaration.names, metadata, 'SCRIPT_FIXTURE_DECLARATION', index)
      });
      scriptFixtureCaptures++;
    }
  }

  if (!insertions.length) {
    return { code: source, changed: false, callbacks: calls.length, hooks: hooks.length, localCaptures, hookCaptures, scriptFixtureCaptures };
  }
  let code = source;
  for (const item of insertions.sort((a, b) => b.offset - a.offset)) {
    code = code.slice(0, item.offset) + item.code + code.slice(item.offset);
  }
  return { code, changed: true, callbacks: calls.length, hooks: hooks.length, localCaptures, hookCaptures, scriptFixtureCaptures };
}

module.exports = { instrumentTestSource, maskNonCode, findMatching, findTestCalls, findHookCalls, findSuiteCalls };
