import { type StoreReadProblem } from "./storage.js";
import type { Memory, Scope } from "./types.js";
import { type StoreSet } from "./stores.js";
export declare const MEMORY_READ_POLICY: string;
/** One store's contribution to the prompt, already read (or known unreadable). */
export type ScopeListing = {
    scope: Scope;
    memories: Memory[];
    /** A local ordering hint, never a source of entries or title text. */
    activationOrder?: readonly string[];
    /** Readable entries skipped because their file was unreadable or invalid. */
    omitted: number;
    /** The folder itself could not be listed, so an empty list means failure, not absence. */
    unavailable: boolean;
};
export type PromptInput = {
    global?: ScopeListing;
    project: ScopeListing;
    /** Path-free notice shown in place of the global index when that store is unusable. */
    globalNotice?: string;
    /** Path-free notice shown in place of the project index when that store is unusable. */
    projectNotice?: string;
    /** Path-free warning that a legacy MEMORY.md was found and automatic import is deferred. */
    legacyNotice?: string;
};
/**
 * Active titles only. Unknown IDs sort after known activations, in ID order,
 * including when history is unavailable or a background rebuild is pending.
 */
export declare function buildIndexLines(memories: Memory[], activationOrder?: readonly string[]): string[];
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
export declare function buildSystemPrompt(input: PromptInput, maxChars: number, share: number): string;
/**
 * Build the read-only memory block injected into Antigravity sessions at
 * `SessionStart`. Uses the exact same budget and project-share guarantees as
 * `buildSystemPrompt`, omits OpenCode write instructions, and places the
 * per-workspace `cwd` hint after the indexes so the static intro and global
 * index remain a cache-stable prefix across repositories.
 */
export declare function buildReadOnlySystemPrompt(input: PromptInput, maxChars: number, share: number, opts?: {
    workspacePath?: string;
}): string;
/**
 * Called once per prompt build with the entries that were skipped, so the host
 * can log them without putting a filesystem message in the prompt. The callback
 * must not throw; a failing reporter never fails the prompt.
 */
export type IndexProblemReporter = (problems: StoreReadProblem[]) => void | Promise<void>;
/**
 * Prompt block for a session, derived from both stores on every call.
 *
 * Reading is tolerant by design: a normal conversation must not fail because a
 * store is unreadable, one entry file is corrupt, or a folder is a file.
 * Unreadable entries are skipped and reported through `onProblems`; a store
 * that cannot be listed falls back to an unavailable notice. Raw filesystem
 * errors never reach the prompt.
 */
export declare function loadPromptBlock(stores: StoreSet, maxChars: number, share: number, onProblems?: IndexProblemReporter, opts?: {
    legacyImportDeferred?: boolean;
    lockWaitMs?: number;
}): Promise<string>;
/**
 * Default lease wait cap for latency-sensitive `SessionStart` reads.
 * When a background refresh holds the lease, startup degrades immediately
 * rather than blocking for the standard 10s tool lease timeout.
 */
export declare const READ_ONLY_HOOK_LOCK_WAIT_MS = 100;
/**
 * Load the read-only memory index block for Antigravity `SessionStart`.
 * Returns `null` when neither store has any active memories (or both are
 * unavailable), so the hook can emit an empty JSON object `{}`.
 */
export declare function loadReadOnlyPromptBlock(stores: StoreSet, maxChars: number, share: number, opts?: {
    workspacePath?: string;
    onProblems?: IndexProblemReporter;
    lockWaitMs?: number;
}): Promise<string | null>;
//# sourceMappingURL=summary.d.ts.map