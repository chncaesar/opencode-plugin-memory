import { DEFAULT_CONFIG } from "./types.js";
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
export function resolveStandaloneConfig(env = process.env) {
    const config = { ...DEFAULT_CONFIG };
    const globalPath = env["OPENCODE_MEMORY_GLOBAL_PATH"]?.trim();
    if (globalPath)
        config.globalMemoryPath = globalPath;
    const globalEnabled = parseBool(env["OPENCODE_MEMORY_GLOBAL_ENABLED"]);
    if (globalEnabled !== undefined)
        config.globalMemoryEnabled = globalEnabled;
    const maxSummary = parsePositiveNumber(env["OPENCODE_MEMORY_MAX_SUMMARY_CHARS"]);
    if (maxSummary !== undefined)
        config.maxSummaryChars = Math.floor(maxSummary);
    const share = parsePositiveNumber(env["OPENCODE_MEMORY_GLOBAL_INDEX_SHARE"]);
    if (share !== undefined && share < 1)
        config.globalIndexShare = share;
    const enableLog = parseBool(env["OPENCODE_MEMORY_ENABLE_LOG"]);
    if (enableLog !== undefined)
        config.enableLog = enableLog;
    return config;
}
function parseBool(value) {
    if (!value)
        return undefined;
    const normalized = value.trim().toLowerCase();
    if (normalized === "true" || normalized === "1")
        return true;
    if (normalized === "false" || normalized === "0")
        return false;
    return undefined;
}
function parsePositiveNumber(value) {
    if (!value)
        return undefined;
    const num = Number(value.trim());
    if (!Number.isFinite(num) || num <= 0)
        return undefined;
    return num;
}
//# sourceMappingURL=standaloneConfig.js.map