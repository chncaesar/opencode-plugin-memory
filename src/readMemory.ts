import type { Memory, Scope } from "./types.js"
import { listActiveMemories, listRetiredMemories, listStagedProposals } from "./storage.js"
import {
  availableStores,
  globalProblemToolMessage,
  projectProblemToolMessage,
  StoreAccessError,
  withStoreAccess,
  type GlobalProblem,
  type StoreSet,
} from "./stores.js"

export type ReadMemoryOptions = {
  /** Optional keyword to filter entries (matches id, title, content, and tags). */
  query?: string
  /** Optional list of exact memory IDs to retrieve. */
  ids?: string[]
  /** Optional store scope filter (`global` or `project`). Omit to read both. */
  scope?: Scope
  /** Also list retired memories with their retirement reason. Default false. */
  includeRetired?: boolean
  /** Also list staged proposals. Default true (false for read-only MCP). */
  includeStaged?: boolean
  /** Suppress OpenCode write-tool hints in empty-result and availability messages. Default false. */
  readOnly?: boolean
  /** Optional lease wait cap in milliseconds (used by latency-sensitive callers and tests). */
  lockWaitMs?: number
}

export type ReadMemoryResult = {
  title: string
  output: string
  isError?: boolean
}

function formatMemory(m: Memory): string[] {
  const tags = m.tags && m.tags.length > 0 ? ` [${m.tags.join(", ")}]` : ""
  const lines = [`### [${m.id}]${tags} ${m.title}`]
  const meta = [m.approvedAt ? `approved ${m.approvedAt}` : ""].filter(Boolean)
  if (meta.length) lines.push(meta.join(" | "))
  lines.push(m.body, "")
  return lines
}

function readOnlyGlobalToolMessage(problem: GlobalProblem, globalPath: string): string {
  switch (problem) {
    case "disabled":
      return "The global memory store is disabled by configuration."
    case "missing":
      return `The global memory store is not configured: nothing exists at ${globalPath}. Clone the private memory repository to that path (or set OPENCODE_MEMORY_GLOBAL_PATH).`
    case "not-directory":
      return `The global memory store is unusable: ${globalPath} is not a folder.`
    case "unreadable":
      return `The global memory store is unreadable: ${globalPath} could not be inspected. Check its permissions.`
  }
}

function readOnlyProjectToolMessage(problem: NonNullable<StoreSet["projectProblem"]>, root: string): string {
  switch (problem) {
    case "unavailable":
      return `The project memory store is not ready yet for this repository (${root}). It may still be initializing or refreshing in the background; try again in a moment.`
    case "unproven":
      return `The project memory store at ${root} could not be verified as this repository's and was not read.`
  }
}

/**
 * Shared `memory_read` implementation used by both OpenCode's tool and the
 * standalone Antigravity read-only MCP server.
 */
export async function readMemories(stores: StoreSet, opts: ReadMemoryOptions = {}): Promise<ReadMemoryResult> {
  const includeRetired = opts.includeRetired ?? false
  const includeStaged = opts.includeStaged ?? true
  const readOnly = opts.readOnly ?? false
  const scopeFilter = opts.scope
  const accessOpts = opts.lockWaitMs !== undefined ? { lockWaitMs: opts.lockWaitMs } : undefined

  let idSet: Set<string> | null = null
  if (opts.ids !== undefined) {
    const cleaned = opts.ids.map((id) => id.trim()).filter(Boolean)
    if (cleaned.length === 0) {
      return {
        title: "Memory read",
        output: "Invalid argument 'ids': must contain at least one non-empty memory ID.",
        isError: true,
      }
    }
    idSet = new Set(cleaned)
  }

  const targets = availableStores(stores).filter((s) => !scopeFilter || s.scope === scopeFilter)
  const q = opts.query?.trim().toLowerCase()

  const matches = (m: Memory): boolean => {
    if (idSet && !idSet.has(m.id)) return false
    if (!q) return true
    return (
      m.id.toLowerCase().includes(q) ||
      m.title.toLowerCase().includes(q) ||
      m.body.toLowerCase().includes(q) ||
      (m.tags ?? []).some((t) => t.toLowerCase().includes(q))
    )
  }

  const sections: string[] = []
  const availabilityNotes: string[] = []
  const busyScopes: Scope[] = []
  const foundIds = new Set<string>()
  let totalActive = 0
  let totalStaged = 0
  let readableStores = 0

  const perStore = await Promise.all(
    targets.map(async (store) => {
      const label = store.scope === "global" ? "Global" : "Project"
      try {
        const read = await withStoreAccess(
          store,
          async () => {
            const [a, s, r] = await Promise.all([
              listActiveMemories(store.root),
              includeStaged ? listStagedProposals(store.root) : Promise.resolve([]),
              includeRetired ? listRetiredMemories(store.root) : Promise.resolve([]),
            ])
            return { active: a.filter(matches), staged: s.filter(matches), retired: r.filter(matches) }
          },
          accessOpts,
        )
        return { ok: true as const, label, scope: store.scope, ...read }
      } catch (err) {
        if (err instanceof StoreAccessError) {
          return { ok: false as const, label, scope: store.scope, errorMessage: err.message }
        }
        throw err
      }
    }),
  )

  for (const res of perStore) {
    if (!res.ok) {
      busyScopes.push(res.scope)
      availabilityNotes.push(`${res.label} store: busy. ${res.errorMessage}`)
      continue
    }
    const { label, active, staged, retired } = res
    readableStores++
    for (const m of active) foundIds.add(m.id)
    for (const m of staged) foundIds.add(m.id)
    for (const m of retired) foundIds.add(m.id)
    totalActive += active.length
    totalStaged += staged.length

    if (active.length === 0 && staged.length === 0 && retired.length === 0) continue

    const lines: string[] = [`## ${label} store`, ""]
    lines.push(`Active memories (${active.length}):`, "")
    for (const m of active) lines.push(...formatMemory(m))

    if (includeStaged) {
      lines.push(`Pending proposals — not yet merged (${staged.length}):`, "")
      for (const m of staged) {
        const kind = m.intent === "retire" ? "retire" : "propose"
        lines.push(`### [${m.id}] ${m.title} (${kind})`)
        if (m.intent === "retire") {
          lines.push(`Retirement proposal (reason: ${m.retiredReason ?? "stale"}) — no body.`)
        } else if (m.body) {
          lines.push(m.body)
        }
        lines.push("")
      }
    }

    if (includeRetired) {
      lines.push(`Retired memories (${retired.length}):`, "")
      for (const m of retired) {
        const meta = [
          m.retiredAt ? `retired ${m.retiredAt}` : "",
          m.retiredReason ? `reason: ${m.retiredReason}` : "",
          m.supersededBy ? `superseded by ${m.supersededBy}` : "",
        ].filter(Boolean)
        lines.push(`### [${m.id}] ${m.title}`)
        if (meta.length) lines.push(meta.join(" | "))
        lines.push(m.body, "")
      }
    }
    sections.push(lines.join("\n"))
  }

  if ((!scopeFilter || scopeFilter === "global") && !stores.global && stores.globalProblem !== "disabled") {
    const problem = stores.globalProblem ?? "missing"
    const globalMsg = readOnly
      ? readOnlyGlobalToolMessage(problem, stores.globalPath)
      : globalProblemToolMessage(problem, stores.globalPath)
    availabilityNotes.push(`Global store: unavailable. ${globalMsg}`)
  }
  if ((!scopeFilter || scopeFilter === "project") && stores.projectProblem) {
    const projectMsg = readOnly
      ? readOnlyProjectToolMessage(stores.projectProblem, stores.project.root)
      : projectProblemToolMessage(stores.projectProblem, stores.project.root)
    availabilityNotes.push(`Project store: unavailable. ${projectMsg}`)
  }

  if (targets.length > 0 && readableStores === 0 && busyScopes.length > 0) {
    const title =
      busyScopes.length === 1
        ? `${busyScopes[0] === "global" ? "Global" : "Project"} memory busy`
        : "Memory stores busy"
    return { title, output: availabilityNotes.join("\n\n"), isError: true }
  }

  const missingIds = idSet ? [...idSet].filter((id) => !foundIds.has(id)) : []

  if (sections.length === 0) {
    let msg: string
    if (idSet && idSet.size > 0) {
      msg = `No memories found for ID${missingIds.length === 1 ? "" : "s"}: ${missingIds.join(", ")}.`
    } else if (q) {
      msg = `No memories matching "${opts.query}" in the available stores.`
    } else if (readOnly) {
      msg = "No active memories in the available stores."
    } else {
      msg = "No active memories in the available stores. Use memory_propose to propose knowledge."
    }
    return { title: "Memory read", output: [msg, ...availabilityNotes].join("\n\n") }
  }

  const header: string[] = []
  for (const note of availabilityNotes) header.push(note, "")
  if (missingIds.length > 0) {
    header.push(`Not found: ${missingIds.join(", ")}.`, "")
  }
  return {
    title: `Memory read (${totalActive}${totalStaged ? ` + ${totalStaged} pending` : ""})`,
    output: [...header, ...sections].join("\n\n"),
  }
}
