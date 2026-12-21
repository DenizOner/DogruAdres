import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";

// Parse LCOV file
const lcov = readFileSync("packages/api/coverage/v4/lcov.info", "utf8");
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

const svc = sections.find(s => s.file.includes("dogruadres-quote") && s.file.includes("service.ts"));
const rt = sections.find(s => s.file.includes("organization") && s.file.includes("quotes") && s.file.includes("route.ts"));

// Get changed lines from git diff
const diffOutput = execSync(
  `git diff --unified=0 --no-ext-diff 387f9fbf65fa195e061eaa2f95a8cfaa9260222f...f4188b6b4674d9a768b7eb9ebe6aea18f910ddf9 -- packages/api/src/modules/dogruadres-quote/service.ts packages/api/src/api/organization/quotes/route.ts`,
  { cwd: "D:/DogruAdres", encoding: "utf8" }
);

const svcChanged = new Set();
const rtChanged = new Set();
let currentFile = null;
for (const line of diffOutput.split("\n")) {
  const m = line.match(/^\+\+\+\ b\/(.+)$/);
  if (m) { currentFile = m[1]; continue; }
  const h = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
  if (h) {
    let start = parseInt(h[1], 10);
    const count = h[2] ? parseInt(h[2], 10) : 1;
    if (currentFile.includes("service.ts")) {
      for (let i = 0; i < count; i++) svcChanged.add(start + i);
    } else if (currentFile.includes("route.ts")) {
      for (let i = 0; i < count; i++) rtChanged.add(start + i);
    }
  }
}

// Check branch coverage on changed lines
console.log("=== service.ts: Branch coverage on changed lines ===");
for (const [key, b] of Object.entries(svc.branches)) {
  if (svcChanged.has(b.line) && b.hits === 0) {
    console.log(`  UNCOVERED: Line ${b.line}, block ${b.block}, branch ${b.branch}`);
  }
}
const svcUncoveredBranches = Object.values(svc.branches).filter(b => svcChanged.has(b.line) && b.hits === 0);
console.log(`Total uncovered branches on changed lines: ${svcUncoveredBranches.length}`);

console.log("\n=== route.ts: Branch coverage on changed lines ===");
for (const [key, b] of Object.entries(rt.branches)) {
  if (rtChanged.has(b.line) && b.hits === 0) {
    console.log(`  UNCOVERED: Line ${b.line}, block ${b.block}, branch ${b.branch}`);
  }
}
const rtUncoveredBranches = Object.values(rt.branches).filter(b => rtChanged.has(b.line) && b.hits === 0);
console.log(`Total uncovered branches on changed lines: ${rtUncoveredBranches.length}`);

// Also check line coverage on changed lines
console.log("\n=== service.ts: Line coverage on changed lines ===");
const svcUncoveredLines = [...svcChanged].filter(ln => svc.lines[ln] === 0);
console.log(`Uncovered changed lines: ${svcUncoveredLines.join(", ") || "NONE"}`);

console.log("\n=== route.ts: Line coverage on changed lines ===");
const rtUncoveredLines = [...rtChanged].filter(ln => rt.lines[ln] === 0);
console.log(`Uncovered changed lines: ${rtUncoveredLines.join(", ") || "NONE"}`);
