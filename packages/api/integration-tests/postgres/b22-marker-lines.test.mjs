import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

const read = name => readFileSync(new URL(name, import.meta.url), "utf8")
const runner = read("./store-ui.exec.ts")
const journeys = read("./b22-personal-journeys.accept.ts")
const consumer = read("./foundation-medusa-cli.pg16.test.ts")

// Source-contract test: decode the actual fixed string literals without
// executing the Medusa task, evaluating source, or creating any fake CI proof.
function messages(source) {
  return Array.from(source.matchAll(/process\.stdout\.write\(\s*("(?:[^"\\\r\n]|\\.)*")\s*\)/g),
    match => JSON.parse(match[1]))
}

test("B22 direct literal stdout records terminate in real LF, not backslash-n", () => {
  const main = messages(runner)
  const helper = messages(journeys)
  assert.ok(main.length > 100, "B22 literal producer inventory unexpectedly missing")
  assert.ok(helper.length >= 2, "F17 literal producer inventory unexpectedly missing")
  for (const message of [...main, ...helper]) {
    assert.ok(message.endsWith("\n"), "Missing LF on fixed output record: " + message.slice(0, 120))
    assert.ok(!message.endsWith("\\n\n"), "Literal backslash-n preceding LF")
  }
})

test("F17 mandatory records remain exact standalone lines without intervening logs", () => {
  const start = consumer.indexOf("        for(const marker of [\n")
  const end = consumer.indexOf("Required F17 browser journey missing:", start)
  assert.ok(start >= 0 && end > start, "F17 exact-line consumer not found")
  const contract = consumer.slice(start, end)
  assert.ok(contract.includes('result.split("\\n").includes(marker)'))
  const required = Array.from(contract.matchAll(/^\s*("(?:[^"\\\r\n]|\\.)*"),?\s*$/gm),
    match => JSON.parse(match[1]))
  assert.equal(required.length, 3)
  assert.equal(new Set(required).size, 3)
  const all = [...messages(runner), ...messages(journeys)]
  for (const marker of required) {
    const matches = all.filter(message => message.trim() === marker)
    assert.equal(matches.length, 1, "Expected single real producer: " + marker)
    assert.equal(matches[0], "\n" + marker + "\n", "F17 marker requires both line boundaries")
    const output = "previous incomplete diagnostic" + matches[0] + "next diagnostic"
    assert.ok(output.split("\n").includes(marker))
  }
  const previous = messages(runner).filter(message =>
    message.includes("explicit buyer.purchase remains mandatory for Alpha Member;") ||
    message.includes("Owner grants and revokes Alpha Member buyer.purchase with real audit/outbox"))
  assert.equal(previous.length, 2)
  const unlink = all.find(message => message.trim() === required[2])
  const joined = previous.join("") + unlink
  for (const message of previous) assert.ok(joined.split("\n").includes(message.trim()))
  assert.ok(joined.split("\n").includes(required[2]))
})
