import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { test } from "node:test"

const read = name => readFileSync(new URL(name, import.meta.url), "utf8")
const fixturesDir = new URL("./fixtures/", import.meta.url)
const fixtureSources = readdirSync(fixturesDir)
  .filter(name => name.endsWith(".ts"))
  .sort()
  .map(name => read("./fixtures/" + name))
const runner = [read("./store-ui.exec.ts"), ...fixtureSources].join("\n")
const journeys = read("./personal-journeys.accept.ts")
const consumer = read("./foundation-medusa-cli.pg16.test.ts")

// Source-contract test: decode the actual fixed string literals without
// executing the Medusa task, evaluating source, or creating any fake CI proof.
function messages(source) {
  return Array.from(source.matchAll(/process\.stdout\.write\(\s*("(?:[^"\\\r\n]|\\.)*")\s*\)/g),
    match => JSON.parse(match[1]))
}

test("direct literal stdout records terminate in real LF, not backslash-n", () => {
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
  const firstRequired = consumer.indexOf(
    '"PASS B22 Chrome: Organization notification settings real keyboard activation'
  )
  const start = consumer.lastIndexOf('        for(const marker of [', firstRequired)
  const end = consumer.indexOf("Required F17 browser journey missing:", firstRequired)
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


test("B20 position proof is an exact allowlisted mandatory line, not a prefix allowance", () => {
  const producer = read("./company-launcher.accept.ts")
  const declaration = /^        const companyPositionMarker=("(?:[^"\\\r\n]|\\.)*")$/m.exec(consumer)
  const aggregate = /^        const companyLauncherMarker=("(?:[^"\\\r\n]|\\.)*")$/m.exec(consumer)
  assert.ok(declaration && aggregate, "Both B20 marker declarations are required")
  const marker = JSON.parse(declaration[1])
  const oldMarker = JSON.parse(aggregate[1])
  assert.notEqual(marker, oldMarker)
  assert.ok(marker.startsWith("PASS B20 Chrome/HTTPS/PG16: discrete mouse and touch position choice without drag,"))
  const matching = messages(producer).filter(message => message.trim() === marker)
  assert.deepEqual(matching, ["\n" + marker + "\n"], "Exact producer and real LF boundaries required")
  const start = consumer.indexOf('const valid=String(child.stdout??"").split("\\n")')
  const end = consumer.indexOf('.join("\\n")', start)
  assert.ok(start >= 0 && end > start, "Actual child stdout filter not found")
  const filter = consumer.slice(start, end)
  assert.match(filter, /\bx===companyLauncherMarker\s*\|\|\s*x===companyPositionMarker\b/)
  assert.doesNotMatch(filter, /\^PASS B20|startsWith\s*\(\s*["']PASS B20/)
  const gate = consumer.indexOf('if(process.env.B22_ADMIN_SMTP==="true"){', end)
  const oldAssert = consumer.indexOf('assert.ok(result.split("\\n").includes(companyLauncherMarker),', gate)
  const newAssert = consumer.indexOf('assert.ok(result.split("\\n").includes(companyPositionMarker),', gate)
  assert.ok(gate > end && oldAssert > gate && newAssert > oldAssert,
    "Both exact-line assertions must remain in the full B22 path after the SMTP-only early return")
  assert.ok(consumer.slice(gate, oldAssert).includes("return"))
  // Exercise the exact equality and line-inclusion contract, not the real
  // child process or its success evidence. Neither record substitutes for the other.
  const exactB20 = output => output.split("\n").filter(line => line === oldMarker || line === marker)
  const requireBoth = lines => {
    assert.ok(lines.includes(oldMarker))
    assert.ok(lines.includes(marker))
  }
  const output = "unfinished diagnostic" + matching[0] + oldMarker + "\n"
  assert.deepEqual(exactB20(output), [marker, oldMarker])
  requireBoth(exactB20(output))
  for (const invalid of ["", marker + " extra", "prefix " + marker, marker + "\\n", marker + "\r"]) {
    assert.throws(() => requireBoth(exactB20(oldMarker + "\n" + invalid + "\n")))
  }
  assert.throws(() => requireBoth(exactB20(matching[0])), "Aggregate marker remains mandatory")
})

test("Vehicle/Quote E2E proof is an exact allowlisted mandatory line, not a prefix allowance", () => {
  const producer = read("./vehicle-quote-e2e.accept.ts")
  const declaration = /^        const vehicleQuoteE2EMarker=("(?:[^"\\\r\n]|\\.)*")$/m.exec(consumer)
  assert.ok(declaration, "Vehicle/Quote E2E marker declaration is required")
  const marker = JSON.parse(declaration[1])
  const matching = messages(producer).filter(message => message.trim() === marker)
  assert.deepEqual(matching, ["\n" + marker + "\n"], "Exact producer and real LF boundaries required")
  const start = consumer.indexOf('const valid=String(child.stdout??"").split("\\n")')
  const end = consumer.indexOf('.join("\\n")', start)
  assert.ok(start >= 0 && end > start, "Actual child stdout filter not found")
  const filter = consumer.slice(start, end)
  assert.match(filter, /\bx===vehicleQuoteE2EMarker\b/)
  const gate = consumer.indexOf('if(process.env.B22_ADMIN_SMTP==="true"){', end)
  const reqAssert = consumer.indexOf('assert.ok(result.split("\\n").includes(vehicleQuoteE2EMarker),', gate)
  assert.ok(gate > end && reqAssert > gate, "Vehicle/Quote E2E marker assertion must remain in mandatory B22 path")
})


test("child output relay and timing evidence use real LF boundaries", () => {
  const realDelimiter = 'pending.indexOf("\\n")'
  const escapedDelimiter = 'pending.indexOf("\\\\n")'
  const realRelay = 'process.stdout.write(line+"\\n")'
  const escapedRelay = 'process.stdout.write(line+"\\\\n")'
  const realTiming = '})+"\\n")'
  const escapedTiming = '})+"\\\\n")'

  assert.ok(consumer.includes(realDelimiter), "Child stdout must split on actual LF")
  assert.ok(!consumer.includes(escapedDelimiter), "Child stdout must not split on literal backslash-n")
  assert.ok(consumer.includes(realRelay), "Relayed PASS records must terminate with actual LF")
  assert.ok(!consumer.includes(escapedRelay), "Relayed PASS records must not contain literal backslash-n")
  assert.equal(consumer.split(realTiming).length - 1, 2,
    "Both B22 timing events and timing summary must terminate with actual LF")
  assert.equal(consumer.split(escapedTiming).length - 1, 0,
    "Timing evidence must never use literal backslash-n")
})
