import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdir, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { once } from "node:events"
import { join } from "node:path"
import { promisify } from "node:util"
import { check, checkLookup, checkPrivate, EvaluationError, inspectRequest, inspectResult } from "./inspect.mjs"

const exec = promisify(execFile)
const model = "fixture"
const plugin = new URL("../../", import.meta.url).href

// A private CLI instance with no inherited accounts, user settings, or remote stores.
export async function host(home, globalMemoryPath) {
  const token = randomUUID()
  const env = {
    PATH: process.env.PATH, HOME: home, TMPDIR: home, USER: "fixture", LOGNAME: "fixture",
    XDG_CONFIG_HOME: join(home, "config"), XDG_CACHE_HOME: join(home, "cache"),
    XDG_DATA_HOME: join(home, "data"), XDG_STATE_HOME: join(home, "state"),
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_ALLOW_PROTOCOL: "file",
    OPENCODE_DISABLE_AUTOUPDATE: "true", OPENCODE_DISABLE_MODELS_FETCH: "true",
    OPENCODE_EXPERIMENTAL_DISABLE_FILEWATCHER: "true", DO_NOT_TRACK: "1",
    OPENCODE_CONFIG: join(home, "opencode.json"),
    HTTP_PROXY: "http://127.0.0.1:1", HTTPS_PROXY: "http://127.0.0.1:1", NO_PROXY: "127.0.0.1,localhost",
  }
  await mkdir(home, { recursive: true })
  const { stdout } = await exec("opencode", ["--version"], { env, cwd: home, timeout: 10000 })
  const version = stdout.trim().match(/^opencode v(2\.\d+\.\d+)$/)?.[1]
  check(version, "unsupported-host")
  let respond
  let error
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer " + token) return res.writeHead(403).end()
    try {
      check(req.method === "POST" && req.url === "/v1/chat/completions" && respond && !error, "unexpected-request")
      let data = ""
      for await (const chunk of req) data += chunk
      const output = respond(JSON.parse(data), req.headers)
      const tool = typeof output !== "string"
      const delta = tool
        ? { tool_calls: [{ index: 0, id: "call_" + randomUUID(), type: "function",
            function: { name: "memory_read", arguments: JSON.stringify(output) } }] }
        : { content: output }
      res.writeHead(200, { "Content-Type": "text/event-stream" })
      for (const choice of [{ delta: { role: "assistant", ...delta }, finish_reason: null },
        { delta: {}, finish_reason: tool ? "tool_calls" : "stop" }]) {
        res.write("data: " + JSON.stringify({ model, choices: [{ index: 0, ...choice }] }) + "\n\n")
      }
      res.end("data: [DONE]\n\n")
    } catch (err) {
      error ??= err
      res.writeHead(400).end()
    }
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const config = {
    model: "offline/" + model, autoupdate: false, share: "disabled", snapshots: false,
    permissions: [{ action: "*", resource: "*", effect: "deny" },
      { action: "memory_read", resource: "*", effect: "allow" }],
    plugins: [{ package: plugin, options: { globalMemoryPath, backgroundAudit: false, enableLog: false } }],
    provider: {
      offline: {
        name: "Offline", npm: "@ai-sdk/openai-compatible",
        options: { apiKey: token, baseURL: "http://127.0.0.1:" + server.address().port + "/v1" },
        models: { [model]: { name: model, limit: { context: 64000, output: 2048 } } },
      },
    },
  }
  try {
    await writeFile(env.OPENCODE_CONFIG, JSON.stringify(config), { mode: 0o600 })
  } catch (err) {
    server.close()
    throw err
  }
  return {
    version,
    close: () => server.close(),
    async run(cwd, prompt, previous, script, active) {
      const captures = []
      const start = performance.now()
      respond = (payload, headers) => {
        const index = captures.length
        check(index < script.length, "extra-call")
        const tools = inspectRequest(payload, headers, active, prompt)
        captures.push({ tools, time: performance.now() })
        const reply = script[index]
        checkPrivate(reply)
        if (index === script.length - 1) return JSON.stringify(reply)
        checkLookup(reply)
        return reply
      }
      let result
      try {
        result = await exec("opencode", ["run", "--standalone", "--format", "json",
          "--model", config.model, "--title", "Offline", ...(previous ? ["--session", previous.id] : []), prompt],
          { env, cwd, timeout: 25000 })
      } catch {
        throw error ?? new EvaluationError("host-execution-failed")
      } finally {
        respond = undefined
      }
      if (error) throw error
      checkPrivate(result)
      check(captures.length === script.length, "incomplete-request")
      const events = result.stdout.trim().split("\n").map(line => JSON.parse(line))
      const session = events[0].sessionID
      check(session && (!previous || previous.id === session), "unexpected-session")
      check(events.every(e => e.sessionID === session && e.type !== "error"), "host-event-failed")
      const steps = events.filter(e => e.type === "tool_use" || e.type === "text")
      const final = steps.pop()
      check(final?.type === "text" && steps.length === captures.length - 1, "wrong-action-order")
      const history = previous?.results ?? []
      const results = [...history]
      const reads = []
      let toolMs = 0
      for (const [i, capture] of captures.entries()) {
        // Match every prior tool event to its actual serialized result, in order.
        check(capture.tools.length === results.length && capture.tools.every((m, j) =>
          m.tool_call_id === results[j].id && m.content === results[j].output), "changed-tool-history")
        if (i === steps.length) break
        const { tool, id, state } = steps[i].part
        check(tool === "memory_read" && state.status === "completed", "read-failed")
        checkLookup(state.input)
        check(JSON.stringify(state.input.ids) === JSON.stringify(script[i].ids), "changed-selection")
        const keys = inspectResult(state.output, state.input, active)
        reads.push(...keys)
        results.push({ id, keys, output: state.output })
        toolMs += state.time.end - state.time.start
      }
      return {
        next: { id: session, results },
        trace: { history: history.flatMap(item => item.keys), active, reads, answer: JSON.parse(final.part.text) },
        timings: {
          requests: captures.length, reads: steps.length, toolMs, firstRequestMs: Math.round(captures[0].time - start),
          readRoundTripMs: Math.round(captures.at(-1).time - captures[0].time),
          totalMs: Math.round(performance.now() - start),
        },
      }
    },
  }
}
