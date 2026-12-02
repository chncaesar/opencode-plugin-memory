import { type PluginConfig } from "./types.js";
/**
 * Resolve plugin configuration for standalone entrypoints (Antigravity hook
 * and read-only MCP server) without depending on OpenCode's host runtime.
 *
 * Defaults match `DEFAULT_CONFIG` and may be overridden via environment
 * variables:
 * - `OPENCODE_MEMORY_GLOBAL_PATH`
 * - `OPENCODE_MEMORY_GLOBAL_ENABLED` (`true`/`false`/`1`/`0`)
 * - `OPENCODE_MEMORY_MAX_SUMMARY_CHARS` (positive integer)
 * - `OPENCODE_MEMORY_GLOBAL_INDEX_SHARE` (number in `(0, 1)`)
 * - `OPENCODE_MEMORY_ENABLE_LOG` (`true`/`false`/`1`/`0`)
 */
export declare function resolveStandaloneConfig(env?: NodeJS.ProcessEnv): PluginConfig;
//# sourceMappingURL=standaloneConfig.d.ts.map