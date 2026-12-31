#!/usr/bin/env node
import { type StoreSet } from "./stores.js";
import type { PluginConfig } from "./types.js";
export declare const MEMORY_READ_TOOL: {
    readonly name: "memory_read";
    readonly description: string;
    readonly inputSchema: {
        readonly type: "object";
        readonly required: readonly ["ids"];
        readonly properties: {
            readonly ids: {
                readonly type: "array";
                readonly minItems: 1;
                readonly items: {
                    readonly type: "string";
                };
                readonly description: "Use IDs from the index, preferably global:mem-XXXXXXXX or project:mem-XXXXXXXX. Mix both stores in one list. Bare IDs must be unambiguous.";
            };
            readonly scope: {
                readonly type: "string";
                readonly enum: readonly ["global", "project"];
                readonly description: "Optionally restrict the entire list to one store.";
            };
            readonly cwd: {
                readonly type: "string";
                readonly description: string;
            };
            readonly include_retired: {
                readonly type: "boolean";
                readonly description: "Only for explicit history checks, also return retired entries for the requested IDs.";
            };
        };
        readonly additionalProperties: false;
    };
};
type JsonRpcId = string | number | null;
export type JsonRpcRequest = {
    jsonrpc?: unknown;
    id?: JsonRpcId;
    method?: unknown;
    params?: unknown;
};
export type JsonRpcResponse = {
    jsonrpc: "2.0";
    id: JsonRpcId;
    result?: unknown;
    error?: {
        code: number;
        message: string;
        data?: unknown;
    };
};
export type McpDeps = {
    config?: PluginConfig;
    resolveStoresLocal?: (cwd: string | undefined, config: PluginConfig) => Promise<StoreSet>;
    lockWaitMs?: number;
};
/**
 * Process a single decoded JSON-RPC message and return the response object,
 * or `null` for notifications that expect no reply.
 */
export declare function handleMcpMessage(raw: unknown, deps?: McpDeps): Promise<JsonRpcResponse | null>;
/**
 * Handle one raw newline-delimited JSON-RPC line. Returns the serialized JSON
 * response line (without trailing newline) or `null` when no reply should be sent.
 */
export declare function handleMcpLine(line: string, deps?: McpDeps): Promise<string | null>;
export {};
//# sourceMappingURL=mcp.d.ts.map