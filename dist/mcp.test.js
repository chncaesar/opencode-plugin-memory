import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import { handleMcpLine, handleMcpMessage } from "./mcp.js";
import { resolveGlobalOnlyStore, resolveStores } from "./stores.js";
import { resetProjectStoreCache } from "./projectStore.js";
import { activeDir, retiredDir, stagingDir, writeMemoryFile } from "./storage.js";
import { DEFAULT_CONFIG } from "./types.js";
const execFileAsync = promisify(execFile);
async function makeTempDir(prefix) {
    return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}
async function git(args, cwd) {
    const { stdout } = await execFileAsync("git", args, {
        cwd,
        env: {
            ...process.env,
            GIT_AUTHOR_NAME: "Test",
            GIT_AUTHOR_EMAIL: "test@example.com",
            GIT_COMMITTER_NAME: "Test",
            GIT_COMMITTER_EMAIL: "test@example.com",
            GIT_TERMINAL_PROMPT: "0",
        },
    });
    return stdout.trim();
}
function makeMemory(id, title, body, extra = {}) {
    return { id, title, body, approvedAt: "2026-01-01T00:00:00Z", ...extra };
}
function callResultText(res) {
    assert.ok(res && res.result && typeof res.result === "object");
    const r = res.result;
    assert.equal(r.content[0]?.type, "text");
    return { text: r.content[0].text, isError: r.isError === true };
}
describe("MCP protocol lifecycle", () => {
    it("handles initialize, notifications, ping, tools/list, unknown methods, and parse errors", async () => {
        const init = await handleMcpMessage({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: { protocolVersion: "2025-03-26" },
        });
        assert.ok(init && !init.error);
        const initRes = init.result;
        assert.equal(initRes.protocolVersion, "2025-03-26");
        assert.equal(initRes.serverInfo.name, "opencode-memory");
        // Notifications produce no response
        assert.equal(await handleMcpMessage({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
        const ping = await handleMcpMessage({ jsonrpc: "2.0", id: 2, method: "ping" });
        assert.deepEqual(ping, { jsonrpc: "2.0", id: 2, result: {} });
        const list = await handleMcpMessage({ jsonrpc: "2.0", id: 3, method: "tools/list" });
        assert.ok(list && list.result);
        const tools = list.result.tools;
        assert.deepEqual(tools.map((t) => t.name), ["memory_read"]);
        const unknown = await handleMcpMessage({ jsonrpc: "2.0", id: 4, method: "resources/list" });
        assert.equal(unknown?.error?.code, -32601);
        const parseErrLine = await handleMcpLine("{broken json");
        assert.ok(parseErrLine);
        const parseErr = JSON.parse(parseErrLine);
        assert.equal(parseErr.error.code, -32700);
        const unknownTool = await handleMcpMessage({
            jsonrpc: "2.0",
            id: 5,
            method: "tools/call",
            params: { name: "memory_propose", arguments: {} },
        });
        const { text, isError } = callResultText(unknownTool);
        assert.equal(isError, true);
        assert.match(text, /Unknown tool: memory_propose/);
    });
});
describe("MCP memory_read", () => {
    it("reads by ID, filters by query, isolates multi-workspace cwd, and omits staged/write hints", async () => {
        const tmp = await makeTempDir("agy-mcp-multi-");
        try {
            const globalRoot = path.join(tmp, "global");
            const repoA = path.join(tmp, "repo-a");
            const repoB = path.join(tmp, "repo-b");
            await fs.mkdir(activeDir(globalRoot), { recursive: true });
            await fs.mkdir(stagingDir(globalRoot), { recursive: true });
            await fs.mkdir(retiredDir(globalRoot), { recursive: true });
            await fs.mkdir(activeDir(repoA), { recursive: true });
            await fs.mkdir(activeDir(repoB), { recursive: true });
            await writeMemoryFile(activeDir(globalRoot), makeMemory("mem-glob0001", "Global proxy rule", "Always use port 8118.", { tags: ["network"] }));
            await writeMemoryFile(stagingDir(globalRoot), makeMemory("mem-stag0001", "Unmerged draft", "Must not appear in read-only MCP"));
            await writeMemoryFile(retiredDir(globalRoot), makeMemory("mem-retd0001", "Old proxy rule", "Legacy port 7890.", {
                retiredAt: "2026-01-02T00:00:00Z",
                retiredReason: "stale",
            }));
            await writeMemoryFile(activeDir(repoA), makeMemory("mem-repoa001", "Repo A rule", "Body specific to repo A."));
            await writeMemoryFile(activeDir(repoB), makeMemory("mem-repob001", "Repo B rule", "Body specific to repo B."));
            const config = { ...DEFAULT_CONFIG, globalMemoryPath: globalRoot };
            const deps = {
                config,
                resolveStoresLocal: (dir, cfg) => dir ? resolveStores(dir, cfg, { localOnly: true }) : resolveGlobalOnlyStore(cfg, { localOnly: true }),
            };
            // 1) Read by exact ID across global + repoA
            const byId = await handleMcpMessage({
                jsonrpc: "2.0",
                id: 10,
                method: "tools/call",
                params: { name: "memory_read", arguments: { ids: ["mem-glob0001", "mem-repoa001"], cwd: repoA } },
            }, deps);
            const byIdRes = callResultText(byId);
            assert.equal(byIdRes.isError, false);
            assert.match(byIdRes.text, /Always use port 8118\./);
            assert.match(byIdRes.text, /Body specific to repo A\./);
            assert.ok(!byIdRes.text.includes("Body specific to repo B."));
            assert.ok(!byIdRes.text.includes("Unmerged draft"));
            // 2) Same MCP server process switches to repoB via cwd
            const forB = await handleMcpMessage({
                jsonrpc: "2.0",
                id: 11,
                method: "tools/call",
                params: { name: "memory_read", arguments: { scope: "project", cwd: repoB } },
            }, deps);
            const forBRes = callResultText(forB);
            assert.equal(forBRes.isError, false);
            assert.match(forBRes.text, /Body specific to repo B\./);
            assert.ok(!forBRes.text.includes("Body specific to repo A."));
            assert.ok(!forBRes.text.includes("Always use port 8118."));
            // 3) scope='project' without cwd returns clear error
            const missingCwd = await handleMcpMessage({
                jsonrpc: "2.0",
                id: 12,
                method: "tools/call",
                params: { name: "memory_read", arguments: { scope: "project" } },
            }, deps);
            const missingCwdRes = callResultText(missingCwd);
            assert.equal(missingCwdRes.isError, true);
            assert.match(missingCwdRes.text, /'cwd'/);
            // 4) Invalid/unknown ID reports clean not-found message without memory_propose hint
            const unknownId = await handleMcpMessage({
                jsonrpc: "2.0",
                id: 13,
                method: "tools/call",
                params: { name: "memory_read", arguments: { ids: ["mem-nope0000"], cwd: repoA } },
            }, deps);
            const unknownIdRes = callResultText(unknownId);
            assert.equal(unknownIdRes.isError, false);
            assert.match(unknownIdRes.text, /No memories found for ID: mem-nope0000/);
            assert.ok(!unknownIdRes.text.includes("memory_propose"));
            // 5) include_retired includes retired memories only when requested
            const withRetired = await handleMcpMessage({
                jsonrpc: "2.0",
                id: 14,
                method: "tools/call",
                params: { name: "memory_read", arguments: { scope: "global", query: "7890", include_retired: true } },
            }, deps);
            const withRetiredRes = callResultText(withRetired);
            assert.equal(withRetiredRes.isError, false);
            assert.match(withRetiredRes.text, /mem-retd0001/);
            assert.match(withRetiredRes.text, /reason: stale/);
        }
        finally {
            await fs.rm(tmp, { recursive: true, force: true });
        }
    });
    it("reads project memories from the managed sparse worktree, never the developer working tree", async () => {
        resetProjectStoreCache();
        const tmp = await makeTempDir("agy-mcp-git-");
        try {
            const home = path.join(tmp, "home");
            const remote = path.join(tmp, "remote.git");
            const repo = path.join(tmp, "repo");
            const globalRoot = path.join(tmp, "global");
            await fs.mkdir(home, { recursive: true });
            await fs.mkdir(remote, { recursive: true });
            await fs.mkdir(activeDir(globalRoot), { recursive: true });
            await git(["init", "--bare", "-b", "main"], remote);
            await git(["clone", remote, repo], tmp);
            await fs.mkdir(activeDir(repo), { recursive: true });
            await writeMemoryFile(activeDir(repo), makeMemory("mem-comm0001", "Merged truth", "Approved body from remote."));
            await git(["add", "."], repo);
            await git(["commit", "-m", "commit memory"], repo);
            await git(["push", "-u", "origin", "main"], repo);
            // Initialize the managed sparse worktree
            const config = { ...DEFAULT_CONFIG, globalMemoryPath: globalRoot };
            await resolveStores(repo, config, { home });
            // Write an uncommitted entry into developer checkout — MCP must NOT read it
            await writeMemoryFile(activeDir(repo), makeMemory("mem-unco0001", "Uncommitted draft", "Should never be read"));
            const deps = {
                config,
                resolveStoresLocal: (dir, cfg) => dir ? resolveStores(dir, cfg, { home, localOnly: true }) : resolveGlobalOnlyStore(cfg, { home, localOnly: true }),
            };
            const res = await handleMcpMessage({
                jsonrpc: "2.0",
                id: 20,
                method: "tools/call",
                params: { name: "memory_read", arguments: { scope: "project", cwd: repo } },
            }, deps);
            const { text, isError } = callResultText(res);
            assert.equal(isError, false);
            assert.match(text, /Approved body from remote\./);
            assert.ok(!text.includes("Should never be read"));
        }
        finally {
            await fs.rm(tmp, { recursive: true, force: true });
        }
    });
});
//# sourceMappingURL=mcp.test.js.map