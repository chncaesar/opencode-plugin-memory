// Local known-ID replay against the original run 4 snapshots. No model, Git,
// or user configuration. Only aggregate counts leave this process.
import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises"
import { join, resolve, dirname } from "node:path"
import { tmpdir } from "node:os"
import { createMemoryTools } from "../../dist/tools.js"
import { handleMcpLine } from "../../dist/mcp.js"
import { activeDir, isMemoryId, readMemoryFileNoFollow } from "../../dist/storage.js"
import { DEFAULT_CONFIG } from "../../dist/types.js"
import { check, EvaluationError } from "./inspect.mjs"

async function replay(archive, root) {
  const snapshots = join(archive, "results", "run4")
  const sources = {
    global: join(snapshots, "global_memory_snapshot", "active"),
    project: join(snapshots, "memory_snapshot_active"),
  }
  const stores = { defaultScope: "global", globalPath: join(root, "global") }
  // Private temporary directory aliases. Never copy snapshot data or write to it.
  for (const [scope, dir] of Object.entries(sources)) {
    const target = join(root, scope)
    const alias = activeDir(target)
    await mkdir(dirname(alias), { recursive: true })
    await symlink(dir, alias, "dir")
    stores[scope] = { scope, root: target }
  }
  const resolveLocal = async () => stores
  const tools = createMemoryTools(DEFAULT_CONFIG, { info: async () => {}, error: async () => {} }, resolveLocal)
  const opencode = async args => (await tools.memory_read.execute(args, { directory: stores.project.root })).output
  const antigravity = async args => {
    const line = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "memory_read", arguments: { ...args, cwd: stores.project.root } } })
    const reply = await handleMcpLine(line, { config: DEFAULT_CONFIG, resolveStoresLocal: resolveLocal })
    return JSON.parse(reply).result.content[0].text
  }
  const questions = (await readFile(join(archive, "questions.jsonl"), "utf8")).trim().split("\n")
  const counts = { questions: questions.length, noTarget: 0, project: 0, global: 0,
    opencode: 0, antigravity: 0, extraBodies: 0 }
  const seen = new Set()
  for (const line of questions) {
    const { source_memory: id, category } = JSON.parse(line)
    if (category === "unanswerable" && id === null) {
      counts.noTarget++
      continue
    }
    const scope = category === "global_memory" ? "global" : "project"
    check(category === scope + "_memory" && typeof id === "string" && isMemoryId(id), "invalid-source")
    const address = scope + ":" + id
    const record = await readMemoryFileNoFollow(join(sources[scope], id + ".md"))
    check(record?.id === id && record.body && !seen.has(address), "invalid-fixture")
    seen.add(address)
    counts[scope]++
    for (const [name, read] of Object.entries({ opencode, antigravity })) {
      const output = await read({ ids: [address] })
      const headers = output.match(/^### \[mem-[\w-]{8}\]/gm) ?? []
      counts.extraBodies += Math.max(0, headers.length - 1)
      check(headers.length === 1 && headers[0] === "### [" + id + "]" &&
        output.startsWith(scope === "global" ? "## Global store" : "## Project store") &&
        output.includes("Active memories (1):") && output.includes("\n" + record.body + "\n[End " + address + "]"),
      "unexpected-delivery")
      counts[name]++
    }
  }
  check(counts.project === 65 && counts.global === 38 && counts.noTarget === 4, "wrong-archive")
  return counts
}

const root = await mkdtemp(join(tmpdir(), "memory-known-ids-"))
try {
  check(process.argv.length === 3, "supply-evaluation-repository")
  const counts = await replay(resolve(process.argv[2]), root)
  console.log(JSON.stringify({ mode: "known-ids-only", modelCalls: 0, ...counts }))
} catch (err) {
  console.error(err instanceof EvaluationError ? err.message : "local-replay-failed")
  process.exitCode = 1
} finally {
  await rm(root, { recursive: true, force: true })
}
