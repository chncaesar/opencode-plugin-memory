#!/usr/bin/env node
import { type StoreSet } from "./stores.js";
import type { PluginConfig } from "./types.js";
export type HookOutput = Record<string, never> | {
    injectSteps: Array<{
        systemMessage: {
            systemMessage: string;
        };
    }>;
};
export type HookDeps = {
    config?: PluginConfig;
    resolveStoresLocal?: (cwd: string | undefined, config: PluginConfig) => Promise<StoreSet>;
    spawnRefresh?: (cwd: string | undefined) => void;
    lockWaitMs?: number;
};
/**
 * Extract the active workspace directory from Antigravity's `SessionStart`
 * payload: prefers `cwd`, falling back to the first entry of `workspacePaths`.
 */
export declare function extractWorkspaceDir(payload: unknown): string | undefined;
/**
 * Spawn a detached background child process to refresh the global store and
 * managed project sparse worktree without delaying `SessionStart`.
 */
export declare function spawnBackgroundRefresh(cwd: string | undefined): void;
/**
 * Execute the detached background refresh using the standard throttled,
 * cross-process locked store resolution logic.
 */
export declare function runBackgroundRefresh(cwd: string | undefined, config?: PluginConfig): Promise<void>;
/**
 * Core `SessionStart` hook logic. Purely fail-open: never throws and never
 * writes diagnostic output to stdout.
 */
export declare function runSessionStartHook(rawStdin: string, deps?: HookDeps): Promise<HookOutput>;
//# sourceMappingURL=hook.d.ts.map