import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";

// Parse LCOV file
const lcov = readFileSync("packages/api/coverage/test/lcov.info", "utf8");
const sections = [];
let current = null;

for (const line of lcov.split("\n")) {
  if (line.startsWith("SF:")) {
    if (current) sections.push(current);
    current = { file: line.slice(3), lines: {}, branches: {} };
  } else if (current && line.startsWith("DA:")) {
    const [, lineNum, hits] = line.match(/^DA:(\d+),(\d+)$/) || [];
    if (lineNum) current.lines[lineNum] = parseInt(hits, 10);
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

const service = sections.find(s => s.file.includes("dogruadres-quote") && s.file.includes("service.ts"));
const route = sections.find(s => s.file.includes("organization") && s.file.includes("quotes") && s.file.includes("route.ts"));

console.log("=== service.ts uncovered executable lines ===");
const svcUncovered = Object.entries(service.lines)
  .filter(([_, hits]) => hits === 0)
  .map(([ln]) => parseInt(ln, 10))
  .sort((a, b) => a - b);
console.log(svcUncovered.join(", "));

console.log("\n=== route.ts uncovered executable lines ===");
const routeUncovered = Object.entries(route.lines)
  .filter(([_, hits]) => hits === 0)
  .map(([ln]) => parseInt(ln, 10))
  .sort((a, b) => a - b);
console.log(routeUncovered.join(", "));

// Get changed lines from git diff
const diffOutput = execSync(
  `git diff --unified=0 --no-ext-diff 387f9fbf65fa195e061eaa2f95a8cfaa9260222f...f4188b6b4674d9a768b7eb9ebe6aea18f910ddf9 -- packages/api/src/modules/dogruadres-quote/service.ts packages/api/src/api/organization/quotes/route.ts`,
  { cwd: "D:/DogruAdres", encoding: "utf8" }
);

console.log("\n=== Changed lines in service.ts ===");
const svcChanged = new Set();
const routeChanged = new Set();
let currentFile = null;
for (const line of diffOutput.split("\n")) {
  const m = line.match(/^\+\+\+\ b\/(.+)$/);
  if (m) {
    currentFile = m[1];
    continue;
  }
  const h = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
  if (h) {
    let start = parseInt(h[1], 10);
    const count = h[2] ? parseInt(h[2], 10) : 1;
    if (currentFile.includes("service.ts")) {
      for (let i = 0; i < count; i++) svcChanged.add(start + i);
    } else if (currentFile.includes("route.ts")) {
      for (let i = 0; i < count; i++) routeChanged.add(start + i);
    }
  }
}

console.log("service.ts changed lines:", [...svcChanged].sort((a, b) => a - b).join(", "));
console.log("route.ts changed lines:", [...routeChanged].sort((a, b) => a - b).join(", "));

// Find uncovered changed lines
console.log("\n=== UNCOVERED CHANGED LINES (service.ts) ===");
const svcUncoveredChanged = [...svcChanged].filter(ln => svcUncovered.includes(ln));
console.log(svcUncoveredChanged.join(", ") || "NONE");

console.log("\n=== UNCOVERED CHANGED LINES (route.ts) ===");
const routeUncoveredChanged = [...routeChanged].filter(ln => routeUncovered.includes(ln));
console.log(routeUncoveredChanged.join(", ") || "NONE");

// Also show branch coverage for changed lines
console.log("\n=== service.ts branch coverage ===");
const svcBranches = Object.values(service.branches);
const uncoveredBranches = svcBranches.filter(b => b.hits === 0);
console.log("Total branches:", svcBranches.length);
console.log("Uncovered branches:", uncoveredBranches.length);
uncoveredBranches.forEach(b => console.log(`  Line ${b.line}, block ${b.block}, branch ${b.branch}: hits=${b.hits}`));

console.log("\n=== route.ts branch coverage ===");
const routeBranches = Object.values(route.branches);
const uncoveredRouteBranches = routeBranches.filter(b => b.hits === 0);
console.log("Total branches:", routeBranches.length);
console.log("Uncovered branches:", uncoveredRouteBranches.length);
uncoveredRouteBranches.forEach(b => console.log(`  Line ${b.line}, block ${b.block}, branch ${b.branch}: hits=${b.hits}`));
