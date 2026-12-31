import { readFile } from "node:fs/promises"
import { cases } from "./cases.mjs"
import { check, summarize } from "./inspect.mjs"
import { openSuite, failureCode } from "./suite.mjs"

const smoke = process.argv.includes("--smoke")
const plan = smoke ? cases.slice(0, 1) : cases
const pkg = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"))
const report = {
  mode: "offline-scripted", policy: "title-selection-v2", liveQuality: null, liveLatency: null, plugin: pkg.version, node: process.version,
  started: new Date().toISOString(), planned: plan.length, rows: [],
}
let suite
let current = "setup"
try {
  suite = await openSuite()
  report.opencode = suite.version
  for (const test of plan) {
    current = test.name
    const row = await suite.run(test)
    report.rows.push(row)
    check(row.matched, "unexpected-verdict")
    console.error("Verified", current)
  }
} catch (error) {
  report.failure = { stage: current, reason: failureCode(error) }
  process.exitCode = 1
} finally {
  await suite?.close()
}

report.remaining = plan.length - report.rows.length
report.scenarios = summarize(report.rows.filter(r => !r.control))
report.counterexamples = summarize(report.rows.filter(r => r.control))
console.log(JSON.stringify(report, null, 2))
