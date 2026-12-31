import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test, reportTestContext } from "../testing/node-test.mjs"

const workflowPath = ".github/workflows/identity-organization-foundation.yml"
const workflow = readFileSync(workflowPath, "utf8")

function jobSection(jobName) {
  // Top-level workflow jobs have exactly two leading spaces.
  const headers = [...workflow.matchAll(/^  ([A-Za-z0-9_-]+):\s*$/gm)]
  const index = headers.findIndex(match => match[1] === jobName)
  assert.notEqual(index, -1, "missing workflow job: " + jobName)
  const start = headers[index].index
  const end = headers[index + 1]?.index ?? workflow.length
  return workflow.slice(start, end)
}

test("B22 Admin/Vehicle browser producer waits for successful Foundation dashboard assets", (t) => {
  const adminJob = jobSection("b22-browser-admin-vehicle-verify")
  const staticBuildJob = jobSection("static-app-build")
  const condition = adminJob.split(/\r?\n/).find(line => /^    if:/.test(line)) ?? ""
  const dashboardArtifact = "foundation-dashboards-${{ github.sha }}"

  reportTestContext(t, {
    initialState: {
      workflow: workflowPath,
      producer: "static-app-build",
      consumer: "b22-browser-admin-vehicle-verify",
      dependency: "exact-SHA dashboard artifact"
    },
    inputData: {
      decisionValues: ["RUN", "FULL_FALLBACK"],
      failureScenario: "Foundation static/planning fails and cannot upload dashboards"
    },
    intermediateGateResults: [
      {
        gate: "Foundation static must succeed before dashboard consumer starts",
        expected: "needs.static.result == 'success'",
        actual: condition.includes("needs.static.result == 'success'") ? "PASS" : "FAIL",
        status: condition.includes("needs.static.result == 'success'") ? "PASS" : "FAIL"
      },
      {
        gate: "Full browser acceptance executes for both applicable decisions",
        expected: ["RUN", "FULL_FALLBACK"],
        actual: ["RUN", "FULL_FALLBACK"].filter(value => condition.includes("decision_b22_browser == '" + value + "'")),
        status: ["RUN", "FULL_FALLBACK"].every(value => condition.includes("decision_b22_browser == '" + value + "'")) ? "PASS" : "FAIL"
      }
    ],
    expected: {
      staticPrerequisiteRequired: true,
      acceptedDecisions: ["RUN", "FULL_FALLBACK"],
      failedPrerequisiteCannotStartConsumer: true,
      producerAndConsumerUseSameExactShaArtifact: true
    },
    actual: {
      staticPrerequisiteRequired: condition.includes("needs.static.result == 'success'") &&
        !condition.includes("needs.static.result != 'success'"),
      acceptedDecisions: ["RUN", "FULL_FALLBACK"].filter(value => condition.includes("decision_b22_browser == '" + value + "'")),
      producerArtifactPresent: staticBuildJob.includes("name: " + dashboardArtifact),
      consumerArtifactPresent: adminJob.includes("name: " + dashboardArtifact)
    }
  })

  assert.match(adminJob, /^  b22-browser-admin-vehicle-verify:/)
  assert.match(adminJob, /^    needs: static$/m)
  assert.ok(condition.includes("needs.static.result == 'success'"))
  assert.ok(condition.includes("decision_b22_browser == 'RUN'"))
  assert.ok(condition.includes("decision_b22_browser == 'FULL_FALLBACK'"))
  assert.ok(!condition.includes("needs.static.result != 'success'"),
    "a failed Foundation prerequisite must not launch a job that downloads its missing dashboard artifact")
  assert.ok(staticBuildJob.includes("name: " + dashboardArtifact),
    "the build job must upload dashboards using the exact SHA artifact name")
  assert.ok(adminJob.includes("name: " + dashboardArtifact),
    "the Chrome job must download the same exact SHA artifact name")
})
