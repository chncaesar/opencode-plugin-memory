import assert from "node:assert/strict"
import { after, test } from "node:test"
import { cases } from "./cases.mjs"
import { openSuite, failureCode } from "./suite.mjs"

let suite
let stopped
after(async () => suite?.close())

// The first mixed-store turn is the smoke test. Later turns can depend on
// its host, earlier conversation state and simulated merges.
for (const scenario of cases) {
  const name = scenario.fault ? `Control / ${scenario.name} (detect ${scenario.fault})` : `Scenario / ${scenario.name}`
  test(name, async t => {
    if (stopped) return t.skip(`Blocked by ${stopped}`)
    let row
    try {
      suite ??= await openSuite()
      row = await suite.run(scenario)
    } catch (error) {
      stopped = scenario.name
      assert.fail(`Offline check failed: ${failureCode(error)}`)
    }
    if (!row.matched) stopped = scenario.name
    assert.deepEqual(row.problems, scenario.fault ? [scenario.fault] : [])
  })
}
