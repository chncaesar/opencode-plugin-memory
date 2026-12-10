#!/usr/bin/env node
export declare const ENTRY_NAME = "opencode-memory";
export type SetupOptions = {
    /** Absolute path of the node binary to run the entrypoints with. */
    nodePath: string;
    /** Directory holding the compiled `hook.js` and `mcp.js`. */
    distDir: string;
    /** Home directory; the config lives in `<home>/.gemini/config`. */
    home: string;
    /** Environment variables to bake into both entries. */
    env?: Record<string, string>;
    /** Report what would change without writing anything. */
    dryRun?: boolean;
    platform?: NodeJS.Platform;
};
export type FileChange = {
    file: string;
    action: "created" | "updated" | "unchanged";
    backup?: string;
};
export type SetupResult = {
    changes: FileChange[];
    dryRun: boolean;
};
export declare class SetupError extends Error {
}
/** Quote a value for a POSIX shell command line, only when it needs it. */
export declare function shellQuote(value: string): string;
export declare function parseEnvPairs(pairs: string[]): Record<string, string>;
export declare function buildHookCommand(nodePath: string, hookJs: string, env?: Record<string, string>): string;
export declare function setupAntigravity(opts: SetupOptions): SetupResult;
export declare function runCli(argv: string[], out: (line: string) => void, defaults?: Partial<SetupOptions>): number;
//# sourceMappingURL=setup.d.ts.map