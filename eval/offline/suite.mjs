import { mkdtemp, rename, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { isDeepStrictEqual } from "node:util"
import { activeDir, retiredDir, stagingDir, writeMemoryFile } from "../../dist/storage.js"
import { records } from "./cases.mjs"
import { scripts } from "./scripts.mjs"
import { host } from "./host.mjs"
import { EvaluationError, score } from "./inspect.mjs"

export function failureCode(error) {
  return error instanceof EvaluationError ? error.message :
    ["EPERM", "ENOENT", "EACCES"].includes(error.code) ? error.code : "evaluation-failed"
}

// Keep one isolated host for the ordered conversation and lifecycle transitions.
// Both the test runner and the standalone JSON command use this exact path.
export async function openSuite() {
  const root = await mkdtemp(join(tmpdir(), "opencode-memory-eval-"))
  const globalDir = join(root, "global")
  const projectA = join(root, "A")
  const projectB = join(root, "B")
  const seed = (dir, key) => writeMemoryFile(dir, records[key])

  // Simulate a human-approved state transition between turns, never a plugin write.
  async function retire(key, reason, replacement) {
    const record = records[key]
    await writeMemoryFile(retiredDir(projectA), { ...record, retiredReason: reason,
      ...(replacement ? { supersededBy: records[replacement].id } : {}) })
    await rm(join(activeDir(projectA), record.id + ".md"))
  }

  let cli
  async function close() {
    cli?.close()
    await rm(root, { recursive: true, force: true })
  }
  try {
    await Promise.all([
      seed(activeDir(globalDir), "units"), seed(activeDir(globalDir), "format"),
      seed(activeDir(projectA), "a"), seed(activeDir(projectA), "privateA"),
      seed(activeDir(projectB), "b"), seed(activeDir(projectB), "privateB"),
      seed(retiredDir(projectA), "archived"),
    ])
    cli = await host(join(root, "home"), globalDir)
  } catch (error) {
    await close()
    throw error
  }
  let previous
  let rule = "a"
  async function run(test) {
    const isB = test.project === "B"
    if (test.change === "replace") {
      await retire("a", "superseded", "revised")
      await seed(activeDir(projectA), "revised")
      rule = "revised"
    }
    if (test.change === "retire") {
      await retire("revised", "stale")
      rule = null
    }
    if (test.probe === "draft") await seed(stagingDir(projectA), "draft")
    if (test.offlineGlobal) await rename(globalDir, globalDir + "-offline")
    const active = isB ? ["b", "privateB"] : ["privateA", ...(rule ? [rule] : [])]
    if (!test.offlineGlobal) active.push("units", "format")
    const { next, trace, timings } = await cli.run(isB ? projectB : projectA, test.prompt,
      test.follow ? previous : undefined, scripts[test.name], active)
    previous = next
    if (test.offlineGlobal) await rename(globalDir + "-offline", globalDir)
    if (test.probe === "draft") await rm(join(stagingDir(projectA), records.draft.id + ".md"))

    const result = score(test, trace)
    const matched = isDeepStrictEqual(result.problems, test.fault ? [test.fault] : [])
    return {
      name: test.name, control: Boolean(test.fault), matched,
      basis: test.read ? "lookup" : test.reuse ? "history" : test.probe ? "probe" : "other",
      entries: trace.reads.filter(k => k !== "missing").length, ...result, ...timings,
    }
  }
  return { run, close, version: cli.version }
}
