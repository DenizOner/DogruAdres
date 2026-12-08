import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
    valid: "const tlsOpts = { rejectUnauthorized: true };\n",
    invalid: "const tlsOpts = { rejectUnauthorized: false };\n",
  },
  {
    rule: "quality/ast-grep/rules/no-sensitive-console-log.yml",
    ext: ".ts",
    valid: "console.log('User organization updated', orgId);\n",
    invalid: "console.error('Token failed:', accessToken);\n",
  },
  {
    rule: "quality/ast-grep/rules/no-sensitive-console-log-tsx.yml",
    ext: ".tsx",
    valid: "export function LogOk({ id }: { id: string }) { console.log('Loaded', id); return <span />; }\n",
    invalid: "export function LogBad({ password }: { password: string }) { console.log('pw', password); return <span />; }\n",
  },
];

function scanFile(rulePath, filePath) {
  let stdout = "";
  try {
    stdout = execFileSync("ast-grep", ["scan", "--rule", rulePath, "--json", filePath], {
      encoding: "utf8",
    });
  } catch (err) {
    stdout = err.stdout ? String(err.stdout) : "";
    if (!stdout.trim()) throw err;
  }
  const parsed = JSON.parse(stdout || "[]");
  assert.ok(Array.isArray(parsed), `Expected JSON array from ast-grep for ${rulePath}`);
  return parsed;
}

const dir = mkdtempSync(path.join(tmpdir(), "da-ast-grep-verify-"));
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
