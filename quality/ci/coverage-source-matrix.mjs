import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"

const MATRIX = JSON.parse(readFileSync(new URL("./coverage-source-matrix.json", import.meta.url), "utf8"))

export function classifyCoverageSource(relativePath) {
  const normalized = String(relativePath).replace(/\\/g, "/").replace(/^\.\//, "")
  for (const rule of MATRIX.rules) if (new RegExp(rule.match).test(normalized)) return { ...rule, normalizedPath: normalized }
  return null
}

export function validateCoverageEvidence(relativePath, repositoryRoot = process.cwd()) {
  const classification = classifyCoverageSource(relativePath)
  if (!classification) return ["UNCLASSIFIED:" + relativePath]
  const failures = []
  for (const requiredFile of classification.requiredFiles ?? []) {
    if (!existsSync(resolve(repositoryRoot, requiredFile))) failures.push("MISSING_REQUIRED_TEST_FILE:" + requiredFile + " (source " + relativePath + ")")
  }
  const workflowPath = resolve(repositoryRoot, MATRIX.workflow)
  if ((classification.requiredWorkflowText ?? []).length) {
    if (!existsSync(workflowPath)) failures.push("MISSING_REQUIRED_WORKFLOW:" + MATRIX.workflow + " (source " + relativePath + ")")
    else { const workflow = readFileSync(workflowPath, "utf8");
      for (const requiredText of classification.requiredWorkflowText) if (!workflow.includes(requiredText)) failures.push(
        "MISSING_REQUIRED_WORKFLOW_EVIDENCE:" + requiredText + " (source " + relativePath + ")")
    }
  }
  return failures
}

export function getCoverageSourceMatrix() { return MATRIX }
