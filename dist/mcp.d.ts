#!/usr/bin/env node
import { type StoreSet } from "./stores.js";
import type { PluginConfig } from "./types.js";
export declare const MEMORY_READ_TOOL: {
    readonly name: "memory_read";
    readonly description: string;
    readonly inputSchema: {
        readonly type: "object";
        readonly properties: {
            readonly ids: {
                readonly type: "array";
                readonly items: {
                    readonly type: "string";
                };
                readonly description: "Optional list of exact memory IDs to fetch (e.g. ['mem-abc12345']).";
            };
            readonly query: {
                readonly type: "string";
                readonly description: "Optional keyword to filter entries (matches id, title, content, and tags).";
            };
            readonly scope: {
                readonly type: "string";
                readonly enum: readonly ["global", "project"];
                readonly description: "Optional store filter: 'global' or 'project'. Omit to search both.";
            };
            readonly cwd: {
                readonly type: "string";
                readonly description: string;
            };
            readonly include_retired: {
                readonly type: "boolean";
                readonly description: "Also include retired memories with their retirement reason. Default false.";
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