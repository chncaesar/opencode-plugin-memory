#!/usr/bin/env node
/**
 * Antigravity `SessionStart` hook entrypoint (`opencode-memory-hook`).
 *
 * Reads the hook JSON payload from stdin, loads local active memory indices
 * (global + plugin-managed project sparse worktree) without blocking on remote
 * Git fetches, spawns a detached background worker to refresh the stores, and
 * emits the Antigravity `injectSteps` JSON response on stdout.
 *
 * Fail-open: any parse error, missing store, or lock contention degrades
 * gracefully and never blocks an Antigravity session from starting.
 */
import { spawn } from "child_process"
import { realpathSync } from "fs"
import { fileURLToPath } from "url"
import { resolveStandaloneConfig } from "./standaloneConfig.js"
import { resolveGlobalOnlyStore, resolveStores, type StoreSet } from "./stores.js"
import { loadReadOnlyPromptBlock } from "./summary.js"
import type { PluginConfig } from "./types.js"

export type HookOutput =
  | Record<string, never>
  | {
      injectSteps: Array<{
        systemMessage: {
          systemMessage: string
        }
      }>
    }

export type HookDeps = {
  config?: PluginConfig
  resolveStoresLocal?: (cwd: string | undefined, config: PluginConfig) => Promise<StoreSet>
  spawnRefresh?: (cwd: string | undefined) => void
  lockWaitMs?: number
}

/**
 * Extract the active workspace directory from Antigravity's `SessionStart`
 * payload: prefers `cwd`, falling back to the first entry of `workspacePaths`.
 */
export function extractWorkspaceDir(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object") return undefined
  const o = payload as Record<string, unknown>
  if (typeof o["cwd"] === "string" && o["cwd"].trim().length > 0) {
    return o["cwd"].trim()
  }
  const paths = o["workspacePaths"]
  if (Array.isArray(paths)) {
    for (const entry of paths) {
      if (typeof entry === "string" && entry.trim().length > 0) {
        return entry.trim()
      }
    }
  }
  return undefined
}

/**
 * Spawn a detached background child process to refresh the global store and
 * managed project sparse worktree without delaying `SessionStart`.
 */
export function spawnBackgroundRefresh(cwd: string | undefined): void {
  try {
    const script = fileURLToPath(import.meta.url)
    const child = spawn(process.execPath, [script, "--refresh-bg", cwd ?? ""], {
      detached: true,
      stdio: "ignore",
      env: process.env,
    })
    child.unref()
  } catch {
    // Best effort: never fail session startup if spawning fails.
  }
}

/**
 * Execute the detached background refresh using the standard throttled,
 * cross-process locked store resolution logic.
 */
export async function runBackgroundRefresh(
  cwd: string | undefined,
  config: PluginConfig = resolveStandaloneConfig(),
): Promise<void> {
  try {
    if (cwd) {
      await resolveStores(cwd, config, { crossProcessThrottle: true })
    } else {
      await resolveGlobalOnlyStore(config, { crossProcessThrottle: true })
    }
  } catch {
    // Background refresh is best effort and silent.
  }
}

/**
 * Core `SessionStart` hook logic. Purely fail-open: never throws and never
 * writes diagnostic output to stdout.
 */
export async function runSessionStartHook(rawStdin: string, deps: HookDeps = {}): Promise<HookOutput> {
  let payload: unknown
  try {
    const trimmed = rawStdin.trim()
    if (!trimmed) return {}
    payload = JSON.parse(trimmed)
  } catch {
    return {}
  }

  const cwd = extractWorkspaceDir(payload)
  const config = deps.config ?? resolveStandaloneConfig()
  const resolveLocal =
    deps.resolveStoresLocal ??
    (async (dir: string | undefined, cfg: PluginConfig): Promise<StoreSet> =>
      dir
        ? resolveStores(dir, cfg, { localOnly: true })
        : resolveGlobalOnlyStore(cfg, { localOnly: true }))

  try {
    const stores = await resolveLocal(cwd, config)
    const block = await loadReadOnlyPromptBlock(stores, config.maxSummaryChars, config.globalIndexShare, {
      ...(cwd ? { workspacePath: cwd } : {}),
      ...(deps.lockWaitMs !== undefined ? { lockWaitMs: deps.lockWaitMs } : {}),
    })

    // Trigger remote refresh in the background after reading local state.
    const triggerRefresh = deps.spawnRefresh ?? spawnBackgroundRefresh
    try {
      triggerRefresh(cwd)
    } catch {
      // Never fail startup if refresh trigger fails.
    }

    if (!block) return {}
    return {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: block,
          },
        },
      ],
    }
  } catch {
    return {}
  }
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk)
  }
  return Buffer.concat(chunks).toString("utf8")
}

async function main(): Promise<void> {
  if (process.argv[2] === "--refresh-bg") {
    const cwd = process.argv[3]?.trim() || undefined
    await runBackgroundRefresh(cwd)
    return
  }

  const raw = await readStdin()
  const output = await runSessionStartHook(raw)
  process.stdout.write(JSON.stringify(output) + "\n")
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
  void main().catch(() => {
    process.stdout.write("{}\n")
  })
}
