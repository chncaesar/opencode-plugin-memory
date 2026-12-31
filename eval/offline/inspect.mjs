import { isDeepStrictEqual } from "node:util"
import { MEMORY_READ_POLICY } from "../../dist/summary.js"
import { privateMarkers, records } from "./cases.mjs"

// Never include a captured payload (or an assertion diff of one) in diagnostics.
export class EvaluationError extends Error {}
export function check(condition, code) {
  if (!condition) throw new EvaluationError(code)
}

export function checkPrivate(value) {
  const text = JSON.stringify(value)
  check(!privateMarkers.some(marker => text.includes(marker)), "private-marker")
}

// Inspect the decoded HTTP exchange, not a reconstruction of what the plugin
// might have sent. Only tool messages may contain bodies, including on follow-ups.
export function inspectRequest(payload, headers, active, prompt) {
  checkPrivate([payload, headers])
  check(payload.model === "fixture" && payload.stream === true, "unexpected-model")
  const tools = payload.tools?.map(tool => tool.function.name)
  check(isDeepStrictEqual(tools, ["memory_read"]), "unexpected-tool-permissions")
  const { messages, ...metadata } = payload
  check(messages.findLast(m => m.role === "user")?.content === prompt, "unexpected-user-message")
  const system = messages.filter(m => m.role === "system").map(m => m.content).join("\n")
  const [global, project] = system.split("Project memory index (this repository):")
  check(project && global.includes("Global memory index:"), "missing-index")
  for (const [key, record] of Object.entries(records)) {
    const line = "[" + record.id + "] " + record.title
    const expected = active.some(k => records[k].id === record.id && records[k].title === record.title)
    const isGlobal = key === "units" || key === "format"
    check(global.split("\n").includes(line) === (expected && isGlobal) &&
      project.split("\n").includes(line) === (expected && !isGlobal), "incorrect-index")
  }
  if (!active.includes("units")) check(system.includes("Global memory is not configured"), "missing-global-notice")
  const { parameters } = payload.tools[0].function
  check(parameters?.properties?.ids?.type === "array" && parameters.required?.includes("ids") &&
    !("query" in parameters.properties), "unexpected-read-schema")
  check(global.split("Global memory index:")[0].includes(MEMORY_READ_POLICY), "missing-read-policy")
  const outside = JSON.stringify([headers, metadata, messages.filter(m => m.role !== "tool")])
  check(!Object.values(records).some(record => outside.includes(record.body)), "body-outside-tool")
  return messages.filter(m => m.role === "tool")
}

// Only these synthetic entries can ever be requested by the simulator.
function address(key) {
  const scope = ["units", "format"].includes(key) ? "global" : "project"
  return scope + ":" + records[key].id
}

export function checkLookup(input) {
  const allowed = ["a", "revised", "units", "format", "draft", "archived"].map(address)
  check(Array.isArray(input?.ids) && input.ids.length > 0 && input.ids.every(id => allowed.includes(id)), "invalid-selection")
  check(new Set(input.ids).size === input.ids.length &&
    Object.keys(input).every(key => ["ids", "include_pending", "include_retired"].includes(key)), "broad-search")
  check(Boolean(input.include_retired) === input.ids.includes(address("archived")), "unexpected-archive")
  check(Boolean(input.include_pending) === input.ids.includes(address("draft")), "unexpected-proposal")
  checkPrivate(input)
}

// Validate every body and its own section, rather than accepting a matching ID
// elsewhere in the batch. Track tool calls separately from delivered entries.
export function inspectResult(output, input, active) {
  checkPrivate(output)
  const hits = Object.keys(records).filter(key => output.includes(records[key].body))
  if (hits.length === 0) {
    check(input.ids.length === 1 && output.startsWith("未找到记忆") && output.includes(input.ids[0]), "unrecognized-result")
    return ["missing"]
  }
  check(hits.length === input.ids.length && output.split("### [").length === hits.length + 1, "bulk-result")
  for (const key of hits) {
    const record = records[key]
    const id = address(key)
    check(input.ids.includes(id), "unexpected-match")
    const before = output.split("### [" + record.id + "] " + record.title)
    const expected = "\n" + record.body + "\n[End " + id + "]"
    const sectionBody = before[1]?.split("\n### [")[0] ?? ""
    check(before.length === 2 && sectionBody.includes(expected), "wrong-entry")
    const scope = id.startsWith("global:") ? "Global" : "Project"
    const group = before[0].split(/^## /m).at(-1)
    check(group.startsWith(scope + " store\n"), "wrong-store")
    const section = group.split("\n").filter(l => / \(\d+\):$/.test(l)).at(-1) ?? ""
    if (key === "draft") check(input.include_pending && section.startsWith("Pending proposals — not yet merged"), "unmarked-proposal")
    else if (key === "archived") check(input.include_retired && section.startsWith("Retired memories"), "unmarked-archive")
    else check(active.includes(key) && section.startsWith("Active memories"), "unapproved-entry")
  }
  return hits
}

// No word matching or model grading. The response is a small structured action
// (numeric totals, a date or an explicit unresolved outcome) from CLI events.
export function score(test, { reads, history, answer, active }) {
  const correct = isDeepStrictEqual(answer, test.expected)
  const required = [test.read ?? test.probe].flat().filter(Boolean)
  const retrieved = test.read ? required.every(k => reads.includes(k) && active.includes(k)) : null
  const reused = test.reuse ? history.includes(test.reuse) && active.includes(test.reuse) : null
  const inactiveInHistory = history.filter(key => !active.includes(key)).length
  const extra = reads.length - required.filter(k => reads.includes(k)).length
  const problems = []
  if (retrieved === false) problems.push("missed")
  if (reused === false) problems.push("missing-history")
  if (test.probe && !reads.includes(test.probe)) problems.push("missing-probe")
  if (!correct) {
    if (retrieved) problems.push("wrong-after-read")
    else if (test.obsolete && inactiveInHistory && isDeepStrictEqual(test.obsolete, answer)) problems.push("obsolete-result")
    else problems.push(test.expected.status === "unverified" ? "unsupported" : "wrong-result")
  }
  if (extra) problems.push("unnecessary")
  return { retrieved, reused, inactiveInHistory, correct, extra, problems }
}

// Use counts with denominators. Never pool deliberately bad scripts with the
// ordinary scenarios or extrapolate from scripted choices to real agents.
export function summarize(rows) {
  const lookups = rows.filter(r => r.basis === "lookup")
  const successful = lookups.filter(r => r.retrieved)
  const timed = rows.filter(r => r.reads > 0)
  const sum = key => rows.reduce((n, r) => n + r[key], 0)
  const latency = key => {
    if (!timed.length) return null
    const ms = timed.map(r => r[key]).sort((a, b) => a - b)
    const mid = Math.floor(ms.length / 2)
    const median = ms.length % 2 ? ms[mid] : (ms[mid - 1] + ms[mid]) / 2
    return { median, min: ms[0], max: ms.at(-1) }
  }
  return {
    turns: rows.length, matched: rows.filter(r => r.matched).length,
    needed: lookups.length, retrieved: successful.length, appliedAfterRead: successful.filter(r => r.correct).length,
    correctResults: rows.filter(r => r.correct).length,
    noReadNeeded: rows.filter(r => !["probe", "lookup"].includes(r.basis)).length,
    unnecessaryReads: sum("extra"), requests: sum("requests"), reads: sum("reads"), entries: sum("entries"),
    withInactiveHistory: rows.filter(r => r.inactiveInHistory > 0).length,
    timedReadTurns: timed.length, toolMs: latency("toolMs"), roundTripMs: latency("readRoundTripMs"),
  }
}
