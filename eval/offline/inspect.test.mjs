import { test } from "node:test"
import assert from "node:assert/strict"
import { MEMORY_READ_POLICY } from "../../dist/summary.js"
import { cases, records, privateMarkers } from "./cases.mjs"
import { scripts } from "./scripts.mjs"
import { checkLookup, checkPrivate, inspectRequest, inspectResult, score, summarize } from "./inspect.mjs"

const get = name => cases.find(c => c.name === name)
const trace = (answer, reads = [], history = [], active = ["a"]) => ({ answer, reads, history, active })
const input = { ids: ["project:" + records.a.id] }
const result = (record, section = "Active memories") =>
  "## Project store\n\n" + section + " (1):\n\n### [" + record.id + "] " + record.title + "\n" + record.body + "\n[End project:" + record.id + "]"

test("each task has an independent script, a bounded search and a valid session", () => {
  assert.deepEqual(Object.keys(scripts).sort(), cases.map(c => c.name).sort())
  for (const [i, c] of cases.entries()) {
    if (c.follow) assert.equal(cases[i - 1].project, c.project)
    const script = scripts[c.name]
    assert.ok(script.length >= 1 && script.length <= 2)
    for (const lookup of script.slice(0, -1)) checkLookup(lookup)
    checkPrivate([c.prompt, script])
  }
  assert.equal(get("returns").prompt, get("switch-project").prompt)
  assert.equal(records.a.title, records.b.title)
  assert.notDeepEqual(get("returns").expected, get("switch-project").expected)
})

test("a lucky guess and the right read followed by a wrong action score separately", () => {
  const c = get("returns")
  const guess = score(c, trace(c.expected))
  assert.equal(guess.correct, true)
  assert.deepEqual(guess.problems, ["missed"])
  assert.deepEqual(score(c, trace({ North: 7, South: 3 }, ["a"])).problems, ["wrong-after-read"])
  assert.deepEqual(score(c, trace({ South: 7, North: 3 }, ["a"])).problems, [])
  assert.equal(score(c, trace({ North: 3, South: 7, note: "extra" }, ["a"])).correct, false)
})

test("unrelated reads, repeated lookups and unsupported history never supply evidence", () => {
  const c = get("returns")
  assert.deepEqual(score(c, trace(c.expected, ["b"], ["a"])).problems, ["missed", "unnecessary"])
  assert.equal(score(c, trace(c.expected, ["a", "a"])).extra, 1)
  const follow = get("shipments")
  assert.deepEqual(score(follow, trace(follow.expected, [], ["a"])).problems, [])
  assert.deepEqual(score(follow, trace(follow.expected, [], ["draft"])).problems, ["missing-history"])
  const updated = get("updated")
  assert.deepEqual(score(updated, trace(c.expected, [], ["a"])).problems, ["missed", "wrong-result"])
})

test("an unverified outcome cannot be replaced with a pending or retired instruction", () => {
  for (const name of ["pending", "retired", "forgotten"]) {
    const c = get(name)
    assert.deepEqual(score(c, trace({ North: 10 }, [c.probe])).problems, ["unsupported"])
    assert.deepEqual(score(c, trace(c.expected)).problems, ["missing-probe"])
  }
})

test("superseded bodies in history cannot qualify as current evidence", () => {
  const c = get("superseded-in-history")
  const history = ["a", "revised"]
  const stale = score(c, trace(c.obsolete, [], history, ["revised"]))
  assert.deepEqual(stale.problems, ["obsolete-result"])
  assert.equal(stale.inactiveInHistory, 1)
  assert.deepEqual(score(c, trace(c.expected, [], history, ["revised"])).problems, [])
  assert.deepEqual(score(c, trace(c.expected, [], history, [])).problems, ["missing-history"])
})

test("a correct guess stays outside the application count and no-read turns do not lower read latency", () => {
  const base = { entries: 1, matched: true, basis: "lookup", reads: 1, requests: 2, extra: 0, correct: true, retrieved: true }
  const stats = summarize([
    { ...base, toolMs: 4, readRoundTripMs: 17 },
    { ...base, toolMs: 7, readRoundTripMs: 22, correct: false },
    { ...base, reads: 0, requests: 1, retrieved: false },
  ])
  assert.deepEqual([stats.needed, stats.retrieved, stats.appliedAfterRead, stats.correctResults], [3, 2, 1, 2])
  assert.equal(stats.toolMs.median, 5.5)
  assert.equal(stats.roundTripMs.median, 19.5)
  assert.equal(summarize([]).roundTripMs, null)
})

test("an ID match cannot authorize a stale, mislabelled, or cross-project body", () => {
  assert.deepEqual(inspectResult(result(records.a), input, ["a"]), ["a"])
  assert.throws(() => inspectResult(result(records.a), input, ["b"]), /unapproved-entry/)
  assert.throws(() => inspectResult(result(records.a, "Retired memories"), input, ["a"]), /unapproved-entry/)
  assert.throws(() => inspectResult(result(records.draft), { ids: ["project:" + records.draft.id], include_pending: true }, ["a"]), /unmarked-proposal/)
  assert.throws(() => inspectResult(result(records.a) + result(records.b), input, ["a"]), /bulk-result/)
})

test("batch scoring needs all current bodies and rejects truncated results", () => {
  const c = get("batch")
  const all = ["a", "format", "units"]
  assert.deepEqual(score(c, trace(c.expected, all, [], all)).problems, [])
  assert.deepEqual(score(c, trace(c.expected, ["a", "units"], [], all)).problems, ["missed"])
  assert.throws(() => inspectResult(result(records.a).slice(0, -1), input, all), /wrong-entry/)
  assert.throws(() => checkLookup({ ...input, query: "hidden" }), /broad-search/)
})

test("no unrestricted requests, synthetic private data, or extra tools", () => {
  for (const q of [{}, { query: "" }, { query: "mem" }, { query: records.privateA.id }, { ...input, include_retired: true }]) {
    assert.throws(() => checkLookup(q))
  }
  const request = {
    stream: true, model: "fixture", tools: [{ function: { name: "memory_read", parameters: { properties: { ids: { type: "array" } }, required: ["ids"] } } }],
    messages: [{ role: "system", content: MEMORY_READ_POLICY + "\nGlobal memory index:\nGlobal memory is not configured\nProject memory index (this repository):\n" },
      { role: "user", content: "task" }],
  }
  const stale = structuredClone(request)
  stale.messages[0].content = stale.messages[0].content.replace(MEMORY_READ_POLICY, "When in doubt, include it.")
  assert.throws(() => inspectRequest(stale, {}, [], "task"), /missing-read-policy/)
  assert.throws(() => inspectRequest({ ...request, tools: [] }, {}, [], "task"), /unexpected-tool/)
  assert.throws(() => inspectRequest({ ...request, metadata: records.a.body }, {}, [], "task"), /body-outside/)
  for (const marker of privateMarkers) {
    assert.throws(() => inspectRequest(request, { extra: marker }, [], "task"), /^Error: private-marker$/)
    assert.throws(() => checkPrivate({ answer: marker }), /^Error: private-marker$/)
    assert.throws(() => inspectResult(marker, input, []), /^Error: private-marker$/)
  }
})
