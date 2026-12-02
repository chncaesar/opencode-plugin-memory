#!/usr/bin/env node
/**
 * Standalone read-only Stdio MCP server (`opencode-memory-mcp`) for Antigravity.
 *
 * Exposes a single read-only `memory_read` tool backed by the exact same store
 * resolution, managed sparse worktree access lease (`withStoreAccess`), and
 * reader logic as `@chncaesar/opencode-plugin-memory`.
 *
 * Protocol: newline-delimited JSON-RPC 2.0 over stdin/stdout (MCP stdio
 * transport). Diagnostic output is never written to stdout.
 */
import { readFileSync, realpathSync } from "fs"
import { createInterface } from "readline"
import { fileURLToPath } from "url"
import { readMemories } from "./readMemory.js"
import { resolveStandaloneConfig } from "./standaloneConfig.js"
import { resolveGlobalOnlyStore, resolveStores, type StoreSet } from "./stores.js"
import type { PluginConfig, Scope } from "./types.js"

const SERVER_NAME = "opencode-memory"
const DEFAULT_PROTOCOL_VERSION = "2024-11-05"

function loadServerVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      version?: unknown
    }
    if (typeof pkg.version === "string" && pkg.version.trim().length > 0) {
      return pkg.version.trim()
    }
  } catch {
    // Fallback if package.json is unavailable in an unusual bundle layout.
  }
  return "0.0.0"
}

const SERVER_VERSION = loadServerVersion()

export const MEMORY_READ_TOOL = {
  name: "memory_read",
  description:
    "Read PR-approved active memories from the global and/or project memory stores (read-only). " +
    "Pass `ids` to fetch specific entries from the SessionStart index, `query` to search by keyword, " +
    "or omit both to list active memories. Pass `cwd` (the current workspace path) to read project memories.",
  inputSchema: {
    type: "object",
    properties: {
      ids: {
        type: "array",
        items: { type: "string" },
        description: "Optional list of exact memory IDs to fetch (e.g. ['mem-abc12345']).",
      },
      query: {
        type: "string",
        description: "Optional keyword to filter entries (matches id, title, content, and tags).",
      },
      scope: {
        type: "string",
        enum: ["global", "project"],
        description: "Optional store filter: 'global' or 'project'. Omit to search both.",
      },
      cwd: {
        type: "string",
        description:
          "Active workspace/repository directory path used to locate the plugin-managed project memory store. " +
          "Required when scope is 'project'; omit to read only the global store.",
      },
      include_retired: {
        type: "boolean",
        description: "Also include retired memories with their retirement reason. Default false.",
      },
    },
    additionalProperties: false,
  },
} as const

type JsonRpcId = string | number | null

export type JsonRpcRequest = {
  jsonrpc?: unknown
  id?: JsonRpcId
  method?: unknown
  params?: unknown
}

export type JsonRpcResponse = {
  jsonrpc: "2.0"
  id: JsonRpcId
  result?: unknown
  error?: {
    code: number
    message: string
    data?: unknown
  }
}

export type McpDeps = {
  config?: PluginConfig
  resolveStoresLocal?: (cwd: string | undefined, config: PluginConfig) => Promise<StoreSet>
  lockWaitMs?: number
}

function okResponse(id: JsonRpcId, result: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result }
}

function errorResponse(id: JsonRpcId, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } }
}

function toolTextResult(text: string, isError = false): {
  content: Array<{ type: "text"; text: string }>
  isError?: boolean
} {
  return {
    content: [{ type: "text", text }],
    ...(isError ? { isError: true } : {}),
  }
}

async function executeMemoryRead(
  rawArgs: unknown,
  deps: McpDeps,
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  if (rawArgs !== undefined && (typeof rawArgs !== "object" || rawArgs === null || Array.isArray(rawArgs))) {
    return toolTextResult("Invalid arguments: expected an object.", true)
  }
  const args = (rawArgs ?? {}) as Record<string, unknown>

  const query = typeof args["query"] === "string" ? args["query"] : undefined
  if (args["query"] !== undefined && typeof args["query"] !== "string") {
    return toolTextResult("Invalid argument 'query': expected a string.", true)
  }

  let ids: string[] | undefined
  if (args["ids"] !== undefined) {
    if (!Array.isArray(args["ids"]) || !args["ids"].every((v) => typeof v === "string")) {
      return toolTextResult("Invalid argument 'ids': expected an array of strings.", true)
    }
    ids = args["ids"].map((v) => v.trim()).filter(Boolean)
    if (ids.length === 0) {
      return toolTextResult("Invalid argument 'ids': must contain at least one non-empty memory ID.", true)
    }
  }

  let scope: Scope | undefined
  if (args["scope"] !== undefined) {
    if (args["scope"] !== "global" && args["scope"] !== "project") {
      return toolTextResult("Invalid argument 'scope': must be 'global' or 'project'.", true)
    }
    scope = args["scope"]
  }

  let cwd: string | undefined
  if (args["cwd"] !== undefined) {
    if (typeof args["cwd"] !== "string") {
      return toolTextResult("Invalid argument 'cwd': expected a string path.", true)
    }
    const trimmed = args["cwd"].trim()
    if (trimmed.length > 0) cwd = trimmed
  }

  if (args["include_retired"] !== undefined && typeof args["include_retired"] !== "boolean") {
    return toolTextResult("Invalid argument 'include_retired': expected a boolean.", true)
  }
  const includeRetired = args["include_retired"] === true

  if (scope === "project" && !cwd) {
    return toolTextResult("Parameter 'cwd' (workspace/repository path) is required when scope is 'project'.", true)
  }

  const config = deps.config ?? resolveStandaloneConfig()
  const resolveLocal =
    deps.resolveStoresLocal ??
    (async (dir: string | undefined, cfg: PluginConfig): Promise<StoreSet> =>
      dir
        ? resolveStores(dir, cfg, { localOnly: true })
        : resolveGlobalOnlyStore(cfg, { localOnly: true }))

  try {
    const stores = await resolveLocal(cwd, config)
    const effectiveScope: Scope | undefined = scope ?? (cwd ? undefined : "global")
    const result = await readMemories(stores, {
      ...(query !== undefined ? { query } : {}),
      ...(ids !== undefined ? { ids } : {}),
      ...(effectiveScope !== undefined ? { scope: effectiveScope } : {}),
      ...(deps.lockWaitMs !== undefined ? { lockWaitMs: deps.lockWaitMs } : {}),
      includeRetired,
      includeStaged: false,
      readOnly: true,
    })

    let output = result.output
    if (!cwd && !scope) {
      output += "\n\n(Searched global store only; pass `cwd` to also search a repository's project store.)"
    }
    return toolTextResult(output, result.isError === true)
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    return toolTextResult(`Failed to read memories: ${detail}`, true)
  }
}

/**
 * Process a single decoded JSON-RPC message and return the response object,
 * or `null` for notifications that expect no reply.
 */
export async function handleMcpMessage(
  raw: unknown,
  deps: McpDeps = {},
): Promise<JsonRpcResponse | null> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return errorResponse(null, -32600, "Invalid Request")
  }
  const req = raw as JsonRpcRequest
  const hasId = req.id !== undefined
  const id: JsonRpcId = hasId ? (req.id ?? null) : null
  const method = typeof req.method === "string" ? req.method : ""

  if (!method) {
    return hasId ? errorResponse(id, -32600, "Invalid Request: missing method") : null
  }

  // Notifications have no `id` and must not elicit a response.
  if (!hasId) {
    return null
  }

  switch (method) {
    case "initialize": {
      const params = (req.params && typeof req.params === "object" ? req.params : {}) as Record<string, unknown>
      const requestedVersion =
        typeof params["protocolVersion"] === "string" && params["protocolVersion"].trim().length > 0
          ? params["protocolVersion"].trim()
          : DEFAULT_PROTOCOL_VERSION
      return okResponse(id, {
        protocolVersion: requestedVersion,
        capabilities: { tools: {} },
        serverInfo: {
          name: SERVER_NAME,
          version: SERVER_VERSION,
        },
      })
    }

    case "ping":
      return okResponse(id, {})

    case "tools/list":
      return okResponse(id, {
        tools: [MEMORY_READ_TOOL],
      })

    case "tools/call": {
      const params = (req.params && typeof req.params === "object" ? req.params : {}) as Record<string, unknown>
      const name = typeof params["name"] === "string" ? params["name"] : ""
      if (name !== "memory_read") {
        return okResponse(id, toolTextResult(`Unknown tool: ${name || "(empty)"}`, true))
      }
      const result = await executeMemoryRead(params["arguments"], deps)
      return okResponse(id, result)
    }

    default:
      return errorResponse(id, -32601, `Method not found: ${method}`)
  }
}

/**
 * Handle one raw newline-delimited JSON-RPC line. Returns the serialized JSON
 * response line (without trailing newline) or `null` when no reply should be sent.
 */
export async function handleMcpLine(line: string, deps: McpDeps = {}): Promise<string | null> {
  const trimmed = line.trim()
  if (!trimmed) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return JSON.stringify(errorResponse(null, -32700, "Parse error"))
  }
  const response = await handleMcpMessage(parsed, deps)
  return response ? JSON.stringify(response) : null
}

function startStdioServer(): void {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
  // Serialize line handling so responses stay ordered and stdout writes never interleave.
  let chain: Promise<void> = Promise.resolve()

  rl.on("line", (line) => {
    chain = chain.then(async () => {
      try {
        const reply = await handleMcpLine(line)
        if (reply !== null) {
          process.stdout.write(reply + "\n")
        }
      } catch {
        // Never crash the stdio transport on an unexpected error.
      }
    })
  })
}

function isMainModule(): boolean {
  const entry = process.argv[1]
  if (!entry) return false
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isMainModule()) {
  startStdioServer()
}
