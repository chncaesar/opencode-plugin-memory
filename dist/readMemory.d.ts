import type { Scope } from "./types.js";
import { type StoreSet } from "./stores.js";
export type ReadMemoryOptions = {
    /** Optional keyword to filter entries (matches id, title, content, and tags). */
    query?: string;
    /** Optional list of exact memory IDs to retrieve. */
    ids?: string[];
    /** Optional store scope filter (`global` or `project`). Omit to read both. */
    scope?: Scope;
    /** Also list retired memories with their retirement reason. Default false. */
    includeRetired?: boolean;
    /** Also list staged proposals. Default true (false for read-only MCP). */
    includeStaged?: boolean;
    /** Suppress OpenCode write-tool hints in empty-result and availability messages. Default false. */
    readOnly?: boolean;
    /** Optional lease wait cap in milliseconds (used by latency-sensitive callers and tests). */
    lockWaitMs?: number;
};
export type ReadMemoryResult = {
    title: string;
    output: string;
    isError?: boolean;
};
/**
 * Shared `memory_read` implementation used by both OpenCode's tool and the
 * standalone Antigravity read-only MCP server.
 */
export declare function readMemories(stores: StoreSet, opts?: ReadMemoryOptions): Promise<ReadMemoryResult>;
//# sourceMappingURL=readMemory.d.ts.map