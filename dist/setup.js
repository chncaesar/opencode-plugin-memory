#!/usr/bin/env node
/**
 * One-step Antigravity configuration (`opencode-memory-setup antigravity`).
 *
 * Writes the `opencode-memory` entries into Antigravity's global
 * `hooks.json` and `mcp_config.json`, using absolute paths to the running
 * node binary and to this package's `hook.js` / `mcp.js`. Absolute paths are
 * required because Antigravity started from a desktop launcher does not
 * inherit the shell PATH, so bare command names fail to resolve.
 *
 * Only the `opencode-memory` entry is touched; other configuration in both
 * files is preserved. Re-running is idempotent and repairs stale paths.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "fs";
import { homedir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
export const ENTRY_NAME = "opencode-memory";
const HOOK_TIMEOUT_SECONDS = 10;
export class SetupError extends Error {
}
/** Quote a value for a POSIX shell command line, only when it needs it. */
export function shellQuote(value) {
    if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value))
        return value;
    return `'${value.replace(/'/g, `'\\''`)}'`;
}
export function parseEnvPairs(pairs) {
    const env = {};
    for (const pair of pairs) {
        const i = pair.indexOf("=");
        if (i <= 0 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(pair.slice(0, i))) {
            throw new SetupError(`Invalid --env value "${pair}". Use KEY=VALUE.`);
        }
        env[pair.slice(0, i)] = pair.slice(i + 1);
    }
    return env;
}
export function buildHookCommand(nodePath, hookJs, env = {}) {
    const prefix = Object.entries(env).map(([k, v]) => `${k}=${shellQuote(v)}`);
    return [...prefix, shellQuote(nodePath), shellQuote(hookJs)].join(" ");
}
function readJsonObject(file) {
    if (!existsSync(file))
        return {};
    const raw = readFileSync(file, "utf8");
    if (raw.trim() === "")
        return {};
    let parsed;
    try {
        parsed = JSON.parse(raw);
    }
    catch {
        throw new SetupError(`${file} is not valid JSON. Fix or remove it, then run setup again. Nothing was changed.`);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new SetupError(`${file} must contain a JSON object. Nothing was changed.`);
    }
    return parsed;
}
function backupPath(file) {
    const first = `${file}.bak`;
    return existsSync(first) ? `${file}.bak-${Date.now()}` : first;
}
function applyFile(file, next, dryRun) {
    const existed = existsSync(file);
    const serialized = JSON.stringify(next, null, 2) + "\n";
    if (existed && readFileSync(file, "utf8") === serialized)
        return { file, action: "unchanged" };
    // Semantically identical content in different formatting still counts as unchanged.
    if (existed) {
        try {
            if (JSON.stringify(JSON.parse(readFileSync(file, "utf8"))) === JSON.stringify(next)) {
                return { file, action: "unchanged" };
            }
        }
        catch {
            /* readJsonObject already validated */
        }
    }
    const change = { file, action: existed ? "updated" : "created" };
    if (dryRun)
        return change;
    mkdirSync(dirname(file), { recursive: true });
    if (existed) {
        const backup = backupPath(file);
        copyFileSync(file, backup);
        change.backup = backup;
    }
    writeFileSync(file, serialized, "utf8");
    return change;
}
export function setupAntigravity(opts) {
    const platform = opts.platform ?? process.platform;
    if (platform === "win32") {
        throw new SetupError("Windows is not supported by this command yet.");
    }
    const distDir = opts.distDir;
    if (/[\\/]_npx[\\/]/.test(distDir)) {
        throw new SetupError("This copy was started through npx and lives in a temporary cache that npm will delete. " +
            "Install it first with `npm install -g @chncaesar/opencode-plugin-memory`, then run `opencode-memory-setup antigravity`.");
    }
    const hookJs = join(distDir, "hook.js");
    const mcpJs = join(distDir, "mcp.js");
    for (const f of [hookJs, mcpJs]) {
        if (!existsSync(f))
            throw new SetupError(`Expected file not found: ${f}. Reinstall the package.`);
    }
    const dir = join(opts.home, ".gemini", "config");
    const hooksFile = join(dir, "hooks.json");
    const mcpFile = join(dir, "mcp_config.json");
    const env = opts.env ?? {};
    const dryRun = opts.dryRun === true;
    // Read and validate both files before writing either one.
    const hooks = readJsonObject(hooksFile);
    const mcp = readJsonObject(mcpFile);
    const servers = mcp["mcpServers"];
    if (servers !== undefined && (!servers || typeof servers !== "object" || Array.isArray(servers))) {
        throw new SetupError(`"mcpServers" in ${mcpFile} must be an object. Nothing was changed.`);
    }
    const nextHooks = {
        ...hooks,
        [ENTRY_NAME]: {
            SessionStart: [
                { type: "command", command: buildHookCommand(opts.nodePath, hookJs, env), timeout: HOOK_TIMEOUT_SECONDS },
            ],
        },
    };
    const server = { command: opts.nodePath, args: [mcpJs] };
    if (Object.keys(env).length > 0)
        server["env"] = env;
    const nextMcp = {
        ...mcp,
        mcpServers: { ...(servers ?? {}), [ENTRY_NAME]: server },
    };
    return {
        changes: [applyFile(hooksFile, nextHooks, dryRun), applyFile(mcpFile, nextMcp, dryRun)],
        dryRun,
    };
}
function usage() {
    return "Usage: opencode-memory-setup antigravity [--dry-run] [--env KEY=VALUE]...";
}
export function runCli(argv, out, defaults) {
    const [target, ...rest] = argv;
    if (target !== "antigravity") {
        out(usage());
        return 2;
    }
    const pairs = [];
    let dryRun = false;
    for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a === "--dry-run")
            dryRun = true;
        else if (a === "--env") {
            const v = rest[++i];
            if (v === undefined) {
                out(usage());
                return 2;
            }
            pairs.push(v);
        }
        else {
            out(usage());
            return 2;
        }
    }
    try {
        const result = setupAntigravity({
            nodePath: process.execPath,
            distDir: dirname(realpathSync(fileURLToPath(import.meta.url))),
            home: homedir(),
            env: parseEnvPairs(pairs),
            dryRun,
            ...defaults,
        });
        for (const c of result.changes) {
            const verb = result.dryRun && c.action !== "unchanged" ? `would be ${c.action}` : c.action;
            out(`${c.file}: ${verb}${c.backup ? ` (backup: ${c.backup})` : ""}`);
        }
        if (!result.dryRun)
            out("Done. Fully quit and reopen Antigravity, then start a new session.");
        return 0;
    }
    catch (e) {
        out(e instanceof SetupError ? e.message : `Setup failed: ${e.message}`);
        return 1;
    }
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
    process.exitCode = runCli(process.argv.slice(2), (l) => process.stdout.write(l + "\n"));
}
//# sourceMappingURL=setup.js.map