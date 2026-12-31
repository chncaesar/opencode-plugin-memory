import { type StoreSet } from "./stores.js";
export declare const READ_DESCRIPTION = "Read one or more exact memory IDs in one call. Returns full entries grouped by store. Only active entries are current evidence.";
export declare const IDS_DESCRIPTION = "Use IDs from the index, preferably global:mem-XXXXXXXX or project:mem-XXXXXXXX. Mix both stores in one list. Bare IDs must be unambiguous.";
export declare const SCOPE_DESCRIPTION = "Optionally restrict the entire list to one store.";
export declare const HISTORY_DESCRIPTION = "Only for explicit history checks, also return retired entries for the requested IDs.";
type ReadOptions = {
    /** Standalone calls cannot request pending entries or infer a workspace. */
    globalOnly?: boolean;
    readOnly?: boolean;
    lockWaitMs?: number;
};
export type ReadMemoryResult = {
    title: string;
    output: string;
    isError?: boolean;
};
/** Resolve only after validation. One short lease per selected store, in parallel. */
export declare function readMemories(resolve: () => Promise<StoreSet>, raw: unknown, opts?: ReadOptions): Promise<ReadMemoryResult>;
export {};
//# sourceMappingURL=readMemory.d.ts.map