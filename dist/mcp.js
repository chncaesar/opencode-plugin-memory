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
import { readFileSync, realpathSync } from "fs";
import { createInterface } from "readline";
import { fileURLToPath } from "url";
import { HISTORY_DESCRIPTION, IDS_DESCRIPTION, READ_DESCRIPTION, SCOPE_DESCRIPTION, readMemories } from "./readMemory.js";
import { resolveStandaloneConfig } from "./standaloneConfig.js";
import { resolveGlobalOnlyStore, resolveStores } from "./stores.js";
const SERVER_NAME = "opencode-memory";
const DEFAULT_PROTOCOL_VERSION = "2024-11-05";
function loadServerVersion() {
    try {
        const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
        if (typeof pkg.version === "string" && pkg.version.trim().length > 0) {
            return pkg.version.trim();
        }
    }
    catch {
        // Fallback if package.json is unavailable in an unusual bundle layout.
    }
    return "0.0.0";
}
const SERVER_VERSION = loadServerVersion();
export const MEMORY_READ_TOOL = {
    name: "memory_read",
    description: READ_DESCRIPTION + " Read-only. Include cwd for project entries.",
    inputSchema: {
        type: "object",
        required: ["ids"],
        properties: {
            ids: {
                type: "array",
                minItems: 1,
                items: { type: "string" },
                description: IDS_DESCRIPTION,
            },
            scope: {
                type: "string",
                enum: ["global", "project"],
                description: SCOPE_DESCRIPTION,
            },
            cwd: {
                type: "string",
                description: "Active workspace/repository directory path used to locate the plugin-managed project memory store. " +
                    "Required when scope is 'project'; omit to read only the global store.",
            },
            include_retired: {
                type: "boolean",
                description: HISTORY_DESCRIPTION,
            },
        },
        additionalProperties: false,
    },
};
function okResponse(id, result) {
    return { jsonrpc: "2.0", id, result };
}
function errorResponse(id, code, message) {
    return { jsonrpc: "2.0", id, error: { code, message } };
}
function toolTextResult(text, isError = false) {
    return {
        content: [{ type: "text", text }],
        ...(isError ? { isError: true } : {}),
    };
}
async function executeMemoryRead(rawArgs, deps) {
    if (rawArgs !== undefined && (typeof rawArgs !== "object" || rawArgs === null || Array.isArray(rawArgs))) {
        return toolTextResult("读取请求无效，请从目录选择完整的记忆编号。", true);
    }
    const { cwd: workspace, ...selection } = (rawArgs ?? {});
    if (workspace !== undefined && typeof workspace !== "string") {
        return toolTextResult("工作目录无效，请选择当前项目。", true);
    }
    const cwd = workspace?.trim() || undefined;
    const config = deps.config ?? resolveStandaloneConfig();
    const resolveLocal = deps.resolveStoresLocal ?? ((dir, cfg) => dir ? resolveStores(dir, cfg, { localOnly: true }) : resolveGlobalOnlyStore(cfg, { localOnly: true }));
    const result = await readMemories(() => resolveLocal(cwd, config), selection, {
        globalOnly: !cwd,
        readOnly: true,
        ...(deps.lockWaitMs !== undefined ? { lockWaitMs: deps.lockWaitMs } : {}),
    });
    return toolTextResult(result.output, result.isError === true);
}
/**
 * Process a single decoded JSON-RPC message and return the response object,
 * or `null` for notifications that expect no reply.
 */
export async function handleMcpMessage(raw, deps = {}) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return errorResponse(null, -32600, "Invalid Request");
    }
    const req = raw;
    const hasId = req.id !== undefined;
    const id = hasId ? (req.id ?? null) : null;
    const method = typeof req.method === "string" ? req.method : "";
    if (!method) {
        return hasId ? errorResponse(id, -32600, "Invalid Request: missing method") : null;
    }
    // Notifications have no `id` and must not elicit a response.
    if (!hasId) {
        return null;
    }
    switch (method) {
        case "initialize": {
            const params = (req.params && typeof req.params === "object" ? req.params : {});
            const requestedVersion = typeof params["protocolVersion"] === "string" && params["protocolVersion"].trim().length > 0
                ? params["protocolVersion"].trim()
                : DEFAULT_PROTOCOL_VERSION;
            return okResponse(id, {
                protocolVersion: requestedVersion,
                capabilities: { tools: {} },
                serverInfo: {
                    name: SERVER_NAME,
                    version: SERVER_VERSION,
                },
            });
        }
        case "ping":
            return okResponse(id, {});
        case "tools/list":
            return okResponse(id, {
                tools: [MEMORY_READ_TOOL],
            });
        case "tools/call": {
            const params = (req.params && typeof req.params === "object" ? req.params : {});
            const name = typeof params["name"] === "string" ? params["name"] : "";
            if (name !== "memory_read") {
                return okResponse(id, toolTextResult(`Unknown tool: ${name || "(empty)"}`, true));
            }
            const result = await executeMemoryRead(params["arguments"], deps);
            return okResponse(id, result);
        }
        default:
            return errorResponse(id, -32601, `Method not found: ${method}`);
    }
}
/**
 * Handle one raw newline-delimited JSON-RPC line. Returns the serialized JSON
 * response line (without trailing newline) or `null` when no reply should be sent.
 */
export async function handleMcpLine(line, deps = {}) {
    const trimmed = line.trim();
    if (!trimmed)
        return null;
    let parsed;
    try {
        parsed = JSON.parse(trimmed);
    }
    catch {
        return JSON.stringify(errorResponse(null, -32700, "Parse error"));
    }
    const response = await handleMcpMessage(parsed, deps);
    return response ? JSON.stringify(response) : null;
}
function startStdioServer() {
    const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
    // Serialize line handling so responses stay ordered and stdout writes never interleave.
    let chain = Promise.resolve();
    rl.on("line", (line) => {
        chain = chain.then(async () => {
            try {
                const reply = await handleMcpLine(line);
                if (reply !== null) {
                    process.stdout.write(reply + "\n");
                }
            }
            catch {
                // Never crash the stdio transport on an unexpected error.
            }
        });
    });
}
function isMainModule() {
    const entry = process.argv[1];
    if (!entry)
        return false;
    try {
        return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
    }
    catch {
        return false;
    }
}
if (isMainModule()) {
    startStdioServer();
}
//# sourceMappingURL=mcp.js.map