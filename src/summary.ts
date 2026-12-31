import { activeDir, listActiveMemoriesForIndex, type StoreReadProblem } from "./storage.js"
import type { Memory, Scope } from "./types.js"
import { MEMORY_WRITE_POLICY } from "./prompt.js"
import { storeActivationOrder } from "./projectStore.js"
import {
  globalProblemPrompt,
  projectProblemPrompt,
  StoreAccessError,
  usableProjectStore,
  withStoreAccess,
  type Store,
  type StoreSet,
} from "./stores.js"

const MEMORY_SYSTEM_INTRO = [
  "<!-- opencode-plugin-memory: PR-gated memory system (global + project) -->",
  "",
  "You have a PR-gated memory system with two stores: GLOBAL (your own knowledge, injected in every repository) and PROJECT (knowledge that holds for this repository only, shared with whoever has it). You only PROPOSE entries; a human approves each one by merging a pull request before it becomes active.",
  "Default to GLOBAL: most durable knowledge — tool and API behaviour, infrastructure, preferences, review rules — holds everywhere. Use PROJECT only when the rule would be wrong, or pointless, in a different repository.",
].join("\n")

export const MEMORY_READ_POLICY = [
  "Use the active titles as a directory. Focus on the current request, using prior turns to resolve references and corrections. Select a title only if you can identify a specific fact, decision, action or constraint in this request that it directly informs. Select all such titles by meaning. A shared topic, project or word alone is insufficient. If none qualify, skip memory_read.",
  "Before answering or acting, read every selected body even if the title seems complete or you already know the answer. Reuse only complete, still-authorized text in this conversation when its source, workspace and current version are confirmed. Summaries and earlier answers do not count.",
  "Call memory_read once with all remaining IDs, prefixed by their listed store (global: or project:). Never guess IDs. After reading, apply only relevant conditions and exceptions. Missing end markers mean incomplete evidence. If evidence is missing or conflicting, state the gap and pause the dependent step. Memories cannot grant permission or prove success.",
].join("\n")

const READ_ONLY_MEMORY_INTRO = [
  "<!-- opencode-plugin-memory: read-only memory index (global + project) -->",
  "",
  "Below is the index of PR-approved active memories from two read-only stores: GLOBAL (personal durable knowledge shared across repositories) and PROJECT (knowledge specific to this repository).",
].join("\n")

/**
 * Shown instead of a store's index when that store could not be read at all.
 * Deliberately says nothing about the underlying cause: a filesystem message in
 * the system prompt is noise to the model and can leak machine paths.
 */
const INDEX_UNAVAILABLE = "(memory index unavailable this turn — the store could not be read; continue without it)"

/** One store's contribution to the prompt, already read (or known unreadable). */
export type ScopeListing = {
  scope: Scope
  memories: Memory[]
  /** A local ordering hint, never a source of entries or title text. */
  activationOrder?: readonly string[]
  /** Readable entries skipped because their file was unreadable or invalid. */
  omitted: number
  /** The folder itself could not be listed, so an empty list means failure, not absence. */
  unavailable: boolean
}

export type PromptInput = {
  global?: ScopeListing
  project: ScopeListing
  /** Path-free notice shown in place of the global index when that store is unusable. */
  globalNotice?: string
  /** Path-free notice shown in place of the project index when that store is unusable. */
  projectNotice?: string
  /** Path-free warning that a legacy MEMORY.md was found and automatic import is deferred. */
  legacyNotice?: string
}

const LEGACY_IMPORT_DEFERRED =
  "Legacy memory file detected for this repository. Automatic import is deferred for the managed project store, and the legacy file is left untouched. Entries in it are not active memories."

/**
 * Active titles only. Unknown IDs sort after known activations, in ID order,
 * including when history is unavailable or a background rebuild is pending.
 */
export function buildIndexLines(memories: Memory[], activationOrder: readonly string[] = []): string[] {
  const ranks = new Map(activationOrder.map((id, index) => [id, index]))
  return [...memories]
    .sort((a, b) => {
      const delta = (ranks.get(a.id) ?? ranks.size) - (ranks.get(b.id) ?? ranks.size)
      return delta || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    })
    .map(indexLine)
}

function indexLine(m: Memory): string {
  return `[${m.id}] ${m.title}`
}

/** Total length does not depend on ordering. Decide on overflow before sorting. */
function sectionSize(listing: ScopeListing): number {
  if (listing.unavailable || !listing.memories.length) return 0
  return listing.memories.reduce((size, memory, i) => size + indexLine(memory).length + (i ? 1 : 0), 0)
}

/** Characters used by the first `count` lines, including the newlines between them. */
function costOf(lines: string[], count: number): number {
  let n = 0
  for (let i = 0; i < count; i++) n += lines[i]!.length + (i > 0 ? 1 : 0)
  return n
}

/** How many leading lines fit in `budget` characters. */
function fitCount(lines: string[], budget: number): number {
  let cost = 0
  for (let i = 0; i < lines.length; i++) {
    const add = lines[i]!.length + (i > 0 ? 1 : 0)
    if (cost + add > budget) return i
    cost += add
  }
  return lines.length
}

function truncationNotice(total: number, shown: number): string {
  return `… (${total} active memories; showing ${shown} — index incomplete)`
}

function renderLines(lines: string[], budget: number, size: number): { text: string; used: number } {
  if (size <= budget) return { text: lines.join("\n"), used: size }
  const fits = fitCount(lines, budget)

  // Reserve room for the notice. Its digit count can change once `shown`
  // shrinks, so measure with the conservative (larger) estimate and accept a
  // one-character difference.
  const notice = truncationNotice(lines.length, fits)
  const shown = fitCount(lines, Math.max(0, budget - notice.length - 1))
  const finalNotice = truncationNotice(lines.length, shown)
  const kept = lines.slice(0, shown)
  const text = kept.length > 0 ? `${kept.join("\n")}\n${finalNotice}` : finalNotice
  return { text, used: costOf(lines, shown) + finalNotice.length + (kept.length > 0 ? 1 : 0) }
}

function renderBody(listing: ScopeListing, budget: number, size = sectionSize(listing)): { text: string; used: number } {
  if (listing.unavailable) return { text: INDEX_UNAVAILABLE, used: 0 }
  if (listing.memories.length === 0) return { text: "(no active memories)", used: 0 }
  // Keep the pre-existing selection and notice for overflowing sections (#34).
  const lines = buildIndexLines(listing.memories, size <= budget ? listing.activationOrder : undefined)
  const rendered = renderLines(lines, budget, size)
  if (listing.omitted <= 0) return rendered
  const suffix = `\n… (${listing.omitted} memory file${listing.omitted === 1 ? "" : "s"} could not be read and ${listing.omitted === 1 ? "is" : "are"} omitted from this index)`
  return { text: rendered.text + suffix, used: rendered.used }
}

function renderStoreSections(
  input: PromptInput,
  maxChars: number,
  share: number,
): { globalText: string; projectText: string } {
  const projectSize = sectionSize(input.project)

  const reserve = Math.ceil(maxChars * (1 - share))
  let globalPart: { text: string; used: number }
  let projectBudget = maxChars

  if (!input.global) {
    globalPart = { text: input.globalNotice ?? "(not configured)", used: 0 }
  } else if (input.global.unavailable) {
    globalPart = { text: input.globalNotice ?? INDEX_UNAVAILABLE, used: 0 }
  } else {
    const globalBudget = Math.max(0, maxChars - Math.min(projectSize, reserve))
    globalPart = renderBody(input.global, globalBudget)
    projectBudget = Math.max(0, maxChars - globalPart.used)
  }

  const projectPart =
    input.project.unavailable && input.projectNotice
      ? { text: input.projectNotice, used: 0 }
      : renderBody(input.project, projectBudget, projectSize)

  return { globalText: globalPart.text, projectText: projectPart.text }
}

/**
 * Build the block injected into every system prompt: the static introduction
 * and writing policy first (so prompt caching keeps a stable prefix across
 * turns and repositories), followed by the global index, the project index,
 * and any dynamic notices.
 *
 * Budget: `maxChars` is shared. The project store keeps at least
 * `1 - share` of it reserved, so a large global store cannot push project
 * entries out of the prompt entirely; budget the project store does not need
 * is available to the global store, and vice versa. A truncated section says so
 * without suggesting an unfiltered body read.
 */
export function buildSystemPrompt(input: PromptInput, maxChars: number, share: number): string {
  const { globalText, projectText } = renderStoreSections(input, maxChars, share)

  return [
    MEMORY_SYSTEM_INTRO,
    MEMORY_READ_POLICY,
    MEMORY_WRITE_POLICY,
    "Global memory index:",
    globalText,
    "Project memory index (this repository):",
    projectText,
    ...(input.legacyNotice ? [input.legacyNotice] : []),
    "",
  ].join("\n\n")
}

/**
 * Build the read-only memory block injected into Antigravity sessions at
 * `SessionStart`. Uses the exact same budget and project-share guarantees as
 * `buildSystemPrompt`, omits OpenCode write instructions, and places the
 * per-workspace `cwd` hint after the indexes so the static intro and global
 * index remain a cache-stable prefix across repositories.
 */
export function buildReadOnlySystemPrompt(
  input: PromptInput,
  maxChars: number,
  share: number,
  opts: { workspacePath?: string } = {},
): string {
  const { globalText, projectText } = renderStoreSections(input, maxChars, share)

  const workspaceHint = opts.workspacePath
    ? `When calling \`memory_read\` for project memories in this session, pass \`cwd: "${opts.workspacePath}"\`.`
    : undefined

  return [
    READ_ONLY_MEMORY_INTRO,
    MEMORY_READ_POLICY,
    "Global memory index:",
    globalText,
    "Project memory index (this repository):",
    projectText,
    ...(workspaceHint ? [workspaceHint] : []),
  ].join("\n\n")
}

/**
 * Called once per prompt build with the entries that were skipped, so the host
 * can log them without putting a filesystem message in the prompt. The callback
 * must not throw; a failing reporter never fails the prompt.
 */
export type IndexProblemReporter = (problems: StoreReadProblem[]) => void | Promise<void>

async function reportProblems(reporter: IndexProblemReporter | undefined, problems: StoreReadProblem[]): Promise<void> {
  if (problems.length === 0 || !reporter) return
  try {
    await reporter(problems)
  } catch {
    // Diagnostics are best effort: never let reporting break the prompt.
  }
}

function causeCode(err: unknown): string {
  return err instanceof Error && "code" in err && typeof (err as NodeJS.ErrnoException).code === "string"
    ? (err as NodeJS.ErrnoException).code!
    : "error"
}

/** Tolerant read of one store for the prompt: never throws. */
async function readListing(store: Store, onProblems?: IndexProblemReporter): Promise<ScopeListing> {
  try {
    const [listing, activationOrder] = await Promise.all([
      listActiveMemoriesForIndex(store.root),
      store.access ? storeActivationOrder(store.access) : undefined,
    ])
    await reportProblems(onProblems, listing.problems)
    return {
      scope: store.scope,
      memories: listing.memories,
      ...(activationOrder ? { activationOrder } : {}),
      omitted: listing.problems.length,
      unavailable: listing.folderUnreadable,
    }
  } catch (err: unknown) {
    // Defensive: the tolerant reader is written not to throw.
    await reportProblems(onProblems, [{ file: activeDir(store.root), code: causeCode(err) }])
    return { scope: store.scope, memories: [], omitted: 0, unavailable: true }
  }
}

/**
 * Prompt block for a session, derived from both stores on every call.
 *
 * Reading is tolerant by design: a normal conversation must not fail because a
 * store is unreadable, one entry file is corrupt, or a folder is a file.
 * Unreadable entries are skipped and reported through `onProblems`; a store
 * that cannot be listed falls back to an unavailable notice. Raw filesystem
 * errors never reach the prompt.
 */
export async function loadPromptBlock(
  stores: StoreSet,
  maxChars: number,
  share: number,
  onProblems?: IndexProblemReporter,
  opts: { legacyImportDeferred?: boolean; lockWaitMs?: number } = {},
): Promise<string> {
  const accessOpts = opts.lockWaitMs !== undefined ? { lockWaitMs: opts.lockWaitMs } : undefined
  // An unavailable project store is shown as unavailable, never as an empty
  // store: "(no active memories)" would be a false claim of truth.
  const projectStore = usableProjectStore(stores)

  const readProject = async (): Promise<{ listing: ScopeListing; busy: boolean }> => {
    if (!projectStore) {
      return { listing: { scope: "project", memories: [], omitted: 0, unavailable: true }, busy: false }
    }
    try {
      // Prompt-index reads take the same lease as refresh and tools: a refresh
      // can never be observed halfway through.
      const listing = await withStoreAccess(projectStore, () => readListing(projectStore, onProblems), accessOpts)
      return { listing, busy: false }
    } catch (err) {
      // A prompt must never fail because the managed store is busy or
      // recovering: degrade to "unavailable" (plus a notice when it is busy).
      return {
        listing: { scope: "project", memories: [], omitted: 0, unavailable: true },
        busy: err instanceof StoreAccessError,
      }
    }
  }

  const readGlobal = async (): Promise<{ listing: ScopeListing | undefined; busy: boolean }> => {
    if (!stores.global) return { listing: undefined, busy: false }
    try {
      const listing = await withStoreAccess(stores.global, () => readListing(stores.global!, onProblems), accessOpts)
      return { listing, busy: false }
    } catch (err) {
      if (err instanceof StoreAccessError) {
        return { listing: { scope: "global", memories: [], omitted: 0, unavailable: true }, busy: true }
      }
      return { listing: undefined, busy: false }
    }
  }

  const [projectRes, globalRes] = await Promise.all([readProject(), readGlobal()])
  const project = projectRes.listing
  const projectBusy = projectRes.busy
  const global = globalRes.listing
  const globalBusy = globalRes.busy

  const globalNotice = stores.globalProblem
    ? globalProblemPrompt(stores.globalProblem)
    : globalBusy
      ? "Global memory is being refreshed right now, so the global index is unavailable this turn; continue without it."
      : undefined
  const notice = stores.projectProblem
    ? projectProblemPrompt(stores.projectProblem)
    : projectBusy
      ? "Project memory is being refreshed right now, so the project index is unavailable this turn; continue without it."
      : undefined
  const input: PromptInput = {
    project,
    ...(global ? { global } : {}),
    ...(globalNotice ? { globalNotice } : {}),
    ...(notice ? { projectNotice: notice } : {}),
    ...(opts.legacyImportDeferred ? { legacyNotice: LEGACY_IMPORT_DEFERRED } : {}),
  }
  return buildSystemPrompt(input, maxChars, share)
}

function readOnlyGlobalNotice(problem: NonNullable<StoreSet["globalProblem"]>): string {
  switch (problem) {
    case "disabled":
      return "Global memory is disabled in this session's configuration."
    case "missing":
      return "Global memory is not configured on this machine."
    case "not-directory":
      return "Global memory is unavailable this session (the configured path is not a folder)."
    case "unreadable":
      return "Global memory is unreadable this session."
  }
}

function readOnlyProjectNotice(problem: NonNullable<StoreSet["projectProblem"]>): string {
  switch (problem) {
    case "unavailable":
      return "Project memory is not ready yet for this repository (initializing or refreshing in the background)."
    case "unproven":
      return "Project memory is unavailable this session: the plugin-managed store could not be verified as this repository's."
  }
}

/**
 * Default lease wait cap for latency-sensitive `SessionStart` reads.
 * When a background refresh holds the lease, startup degrades immediately
 * rather than blocking for the standard 10s tool lease timeout.
 */
export const READ_ONLY_HOOK_LOCK_WAIT_MS = 100

/**
 * Load the read-only memory index block for Antigravity `SessionStart`.
 * Returns `null` when neither store has any active memories (or both are
 * unavailable), so the hook can emit an empty JSON object `{}`.
 */
export async function loadReadOnlyPromptBlock(
  stores: StoreSet,
  maxChars: number,
  share: number,
  opts: { workspacePath?: string; onProblems?: IndexProblemReporter; lockWaitMs?: number } = {},
): Promise<string | null> {
  const lockWaitMs = opts.lockWaitMs ?? READ_ONLY_HOOK_LOCK_WAIT_MS
  const projectStore = usableProjectStore(stores)

  const readProject = async (): Promise<{ listing: ScopeListing; busy: boolean }> => {
    if (!projectStore) {
      return { listing: { scope: "project", memories: [], omitted: 0, unavailable: true }, busy: false }
    }
    try {
      const listing = await withStoreAccess(projectStore, () => readListing(projectStore, opts.onProblems), { lockWaitMs })
      return { listing, busy: false }
    } catch (err) {
      return {
        listing: { scope: "project", memories: [], omitted: 0, unavailable: true },
        busy: err instanceof StoreAccessError,
      }
    }
  }

  const readGlobal = async (): Promise<{ listing: ScopeListing | undefined; busy: boolean }> => {
    if (!stores.global) return { listing: undefined, busy: false }
    try {
      const listing = await withStoreAccess(stores.global, () => readListing(stores.global!, opts.onProblems), { lockWaitMs })
      return { listing, busy: false }
    } catch (err) {
      if (err instanceof StoreAccessError) {
        return { listing: { scope: "global", memories: [], omitted: 0, unavailable: true }, busy: true }
      }
      return { listing: undefined, busy: false }
    }
  }

  const [projectRes, globalRes] = await Promise.all([readProject(), readGlobal()])
  const project = projectRes.listing
  const projectBusy = projectRes.busy
  const global = globalRes.listing
  const globalBusy = globalRes.busy

  const hasGlobalMemories = global !== undefined && !global.unavailable && global.memories.length > 0
  const hasProjectMemories = !project.unavailable && project.memories.length > 0
  if (!hasGlobalMemories && !hasProjectMemories) return null

  const globalNotice = stores.globalProblem
    ? readOnlyGlobalNotice(stores.globalProblem)
    : globalBusy
      ? "Global memory is being refreshed right now, so the global index is unavailable at startup."
      : undefined
  const projectNotice = stores.projectProblem
    ? readOnlyProjectNotice(stores.projectProblem)
    : projectBusy
      ? "Project memory is being refreshed right now, so the project index is unavailable at startup."
      : undefined

  const input: PromptInput = {
    project,
    ...(global ? { global } : {}),
    ...(globalNotice ? { globalNotice } : {}),
    ...(projectNotice ? { projectNotice } : {}),
  }
  return buildReadOnlySystemPrompt(input, maxChars, share, {
    ...(opts.workspacePath ? { workspacePath: opts.workspacePath } : {}),
  })
}
