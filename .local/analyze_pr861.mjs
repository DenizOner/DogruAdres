import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";

const lcov = readFileSync("packages/api/coverage/pr861v4/lcov.info", "utf8");
const sections = [];
let current = null;

for (const line of lcov.split("\n")) {
  if (line.startsWith("SF:")) {
    if (current) sections.push(current);
    current = { file: line.slice(3), lines: {}, branches: {} };
  } else if (current && line.startsWith("DA:")) {
    const m = line.match(/^DA:(\d+),(\d+)$/);
    if (m) current.lines[m[1]] = parseInt(m[2], 10);
  } else if (current && line.startsWith("BRDA:")) {
    const parts = line.slice(5).split(",");
    const key = `${parts[0]}:${parts[1]}`;
    current.branches[key] = { line: parseInt(parts[0], 10), block: parseInt(parts[1], 10), branch: parseInt(parts[2], 10), hits: parseInt(parts[3], 10) };
  } else if (line === "end_of_record") {
    if (current) sections.push(current);
    current = null;
  }
}
if (current) sections.push(current);

const fileMap = {
  "src\\api\\personal\\appearance\\route.ts": "packages/api/src/api/personal/appearance/route.ts",
  "src\\modules\\dogruadres-access\\platform\\appearance-preferences.ts": "packages/api/src/modules/dogruadres-access/platform/appearance-preferences.ts",
  "src\\modules\\dogruadres-access\\service.ts": "packages/api/src/modules/dogruadres-access/service.ts",
  "src\\modules\\dogruadres-access\\models\\person-appearance.ts": "packages/api/src/modules/dogruadres-access/models/person-appearance.ts",
  "src\\modules\\dogruadres-access\\models\\index.ts": "packages/api/src/modules/dogruadres-access/models/index.ts",
  "src\\infrastructure\\http\\security.ts": "packages/api/src/infrastructure/http/security.ts",
};

for (const [lcovPath, repoPath] of Object.entries(fileMap)) {
  const sec = sections.find(s => s.file === lcovPath);
  if (!sec) {
    console.log(`\n=== ${repoPath}: NOT FOUND IN LCOV ===`);
    continue;
  }

  const diffOutput = execSync(
    `git diff --unified=0 --no-ext-diff 387f9fbf65fa195e061eaa2f95a8cfaa9260222f...16cbb2d8091112c950c5f0fc10056ccbbdb2026d -- ${repoPath}`,
    { cwd: "D:/DogruAdres", encoding: "utf8" }
  );

  const changed = new Set();
  for (const line of diffOutput.split("\n")) {
    const h = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (h) {
      let start = parseInt(h[1], 10);
      const count = h[2] ? parseInt(h[2], 10) : 1;
      for (let i = 0; i < count; i++) changed.add(start + i);
    }
  }

  const uncoveredLines = [...changed].filter(ln => sec.lines[ln] === 0);
  const uncoveredBranches = Object.values(sec.branches).filter(b => changed.has(b.line) && b.hits === 0);

  console.log(`\n=== ${repoPath} ===`);
  console.log(`Changed lines: ${[...changed].sort((a,b)=>a-b).join(", ") || "NONE"}`);
  console.log(`Uncovered changed lines: ${uncoveredLines.join(", ") || "NONE"}`);
  console.log(`Uncovered branches on changed lines: ${uncoveredBranches.length}`);
  uncoveredBranches.forEach(b => console.log(`  Line ${b.line}, block ${b.block}, branch ${b.branch}: hits=${b.hits}`));
}
