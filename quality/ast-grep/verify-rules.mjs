import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const cases = [
  {
    rule: "quality/ast-grep/rules/no-eval-or-new-function.yml",
    ext: ".ts",
    valid: "const parsed = JSON.parse(rawInput);\n",
    invalid: "const out = eval('1 + 1');\n",
  },
  {
    rule: "quality/ast-grep/rules/no-eval-or-new-function-tsx.yml",
    ext: ".tsx",
    valid: "export function SafeComp() { return <div>ok</div>; }\n",
    invalid: "export function BadComp() { const x = eval('1'); return <div>{x}</div>; }\n",
  },
  {
    rule: "quality/ast-grep/rules/no-tls-reject-unauthorized-false.yml",
    ext: ".ts",
    valid: "const tlsOpts = { servername: 'x', rejectUnauthorized: true, ca: pem };\n",
    invalid: "const tlsOpts = { servername: 'x', rejectUnauthorized: false, ca: pem };\n",
  },
  {
    rule: "quality/ast-grep/rules/no-sensitive-console-log.yml",
    ext: ".ts",
    valid: "console.log('User organization updated', orgId);\n",
    invalid: "console.error('Token failed:', accessToken);\n",
  },
  {
    rule: "quality/ast-grep/rules/no-tls-reject-unauthorized-false-tsx.yml",
    ext: ".tsx",
    valid: "export function TlsOk() { const tlsOpts = { servername: 'x', rejectUnauthorized: true }; return <span>{String(tlsOpts.rejectUnauthorized)}</span>; }\n",
    invalid: "export function TlsBad() { const tlsOpts = { servername: 'x', rejectUnauthorized: false, ca: pem }; return <span>{String(tlsOpts.rejectUnauthorized)}</span>; }\n",
  },
  {
    rule: "quality/ast-grep/rules/no-sensitive-console-log-tsx.yml",
    ext: ".tsx",
    valid: "export function LogOk({ id }: { id: string }) { console.log('Loaded', id); return <span />; }\n",
    invalid: "export function LogBad({ password }: { password: string }) { console.log('pw', password); return <span />; }\n",
  },
  {
    rule: "quality/ast-grep/rules/no-sensitive-console-log.yml",
    ext: ".ts",
    valid: "console.info('Session loaded', sessionId);\n",
    invalid: "console.info('auth', token);\n",
  },
  {
    rule: "quality/ast-grep/rules/no-sensitive-console-log-tsx.yml",
    ext: ".tsx",
    valid: "export function DebugOk({ id }: { id: string }) { console.debug('Loaded', id); return <span />; }\n",
    invalid: "export function DebugBad({ password }: { password: string }) { console.debug('pw', password); return <span />; }\n",
  },
];

function scanFile(rulePath, filePath) {
  // Rule `files:` globs (e.g. packages/api/src/**) match repo-relative
  // paths only; absolute fixture paths match nothing (verified locally:
  // absolute -> [], relative -> hits). Pass a cwd-relative POSIX path.
  const rel = path.relative(process.cwd(), path.resolve(filePath));
  const scanPath =
    rel && !rel.startsWith(`..${path.sep}`) && rel !== ".."
      ? rel.split(path.sep).join("/")
      : filePath;
  let stdout = "";
  try {
    stdout = execFileSync("ast-grep", ["scan", "--rule", rulePath, "--json", scanPath], {
      encoding: "utf8",
      // Invalid fixtures intentionally trigger error-level diagnostics;
      // capture stderr so expected detections do not pollute verifier logs.
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (err) {
    stdout = err.stdout ? String(err.stdout) : "";
    if (!stdout.trim()) throw err;
  }
  const parsed = JSON.parse(stdout || "[]");
  assert.ok(Array.isArray(parsed), `Expected JSON array from ast-grep for ${rulePath}`);
  return parsed;
}

const dir = path.resolve("packages/api/src/__ast_grep_verify_probe__");
mkdirSync(dir, { recursive: true });
try {
  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    const validFile = path.join(dir, `valid-${i}${c.ext}`);
    const invalidFile = path.join(dir, `invalid-${i}${c.ext}`);
    writeFileSync(validFile, c.valid, "utf8");
    writeFileSync(invalidFile, c.invalid, "utf8");

    const validHits = scanFile(c.rule, validFile);
    assert.equal(validHits.length, 0, `${c.rule} matched valid fixture: ${JSON.stringify(validHits)}`);

    const invalidHits = scanFile(c.rule, invalidFile);
    assert.ok(invalidHits.length >= 1, `${c.rule} failed to match invalid fixture`);
    console.log(`PASS: ${c.rule} (valid=0, invalid=${invalidHits.length})`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
