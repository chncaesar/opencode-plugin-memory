import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { execFile, spawnSync } from "child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "util";
import { handleMcpLine, handleMcpMessage } from "./mcp.js";
import { resolveGlobalOnlyStore, resolveStores } from "./stores.js";
import { resetProjectStoreCache, withProjectStoreAccess } from "./projectStore.js";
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
        const pkg = JSON.parse(await fs.readFile(new URL("../package.json", import.meta.url), "utf8"));
        assert.equal(initRes.serverInfo.version, pkg.version);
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
    it("serves exactly the selected bodies over real stdio and refuses old unfiltered calls", async () => {
        const root = await makeTempDir("agy-mcp-stdio-");
        try {
            const global = path.join(root, "global");
            const project = path.join(root, "project");
            await writeMemoryFile(activeDir(global), makeMemory("mem-glob0001", "Shared", "Global body"));
            await writeMemoryFile(activeDir(project), makeMemory("mem-proj0001", "Local", "Project body"));
            await writeMemoryFile(activeDir(project), makeMemory("mem-skip0001", "Other", "Unselected private fixture"));
            const requests = [
                { ids: ["global:mem-glob0001", "project:mem-proj0001"], cwd: project },
                { query: "Other", cwd: project },
                { cwd: project },
                { ids: ["mem-skip0001"], scope: "project" },
            ].map((args, id) => JSON.stringify({
                jsonrpc: "2.0", id, method: "tools/call", params: { name: "memory_read", arguments: args },
            }));
            const run = spawnSync(process.execPath, [fileURLToPath(new URL("./mcp.js", import.meta.url))], {
                cwd: root, input: requests.join("\n") + "\n", encoding: "utf8", timeout: 10000,
                env: { HOME: root, PATH: process.env.PATH, GIT_ALLOW_PROTOCOL: "file", OPENCODE_MEMORY_GLOBAL_PATH: global },
            });
            assert.equal(run.status, 0);
            assert.equal(run.stderr, "");
            assert.ok(!run.stdout.includes("Unselected private fixture"));
            const replies = run.stdout.trim().split("\n").map(line => callResultText(JSON.parse(line)));
            assert.deepEqual(replies.map(r => r.isError), [false, true, true, true]);
            assert.match(replies[0].text, /Global body/);
            assert.match(replies[0].text, /Project body/);
            for (const reply of replies.slice(1))
                assert.doesNotMatch(reply.text, /### \[/);
        }
        finally {
            await fs.rm(root, { recursive: true, force: true });
        }
    });
    it("publishes an exact-only schema and blocks invalid calls before workspace resolution", async () => {
        const listing = await handleMcpMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" });
        const { tools } = listing.result;
        assert.deepEqual(tools[0].inputSchema.required, ["ids"]);
        assert.ok(!("query" in tools[0].inputSchema.properties));
        let resolutions = 0;
        const ids = ["mem-aaaa0001"];
        for (const args of [{}, { query: "a" }, { query: "a", ids }, { scope: "global" }, { include_retired: true },
            { ids, include_pending: true }, { ids: [...ids, "*"] }, { ids: ["project:mem-aaaa0001"] },
            { ids, scope: "unexpected" }, { ids: ["mem-short"] }, { ids, include_retired: "false" }]) {
            const result = await handleMcpMessage({
                jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "memory_read", arguments: args },
            }, { resolveStoresLocal: async () => { resolutions++; throw new Error("unexpected resolution"); } });
            assert.equal(callResultText(result).isError, true);
        }
        assert.equal(resolutions, 0);
    });
    it("reads by ID, isolates multi-workspace cwd, and omits staged/write hints", async () => {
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
            const precise = await handleMcpMessage({
                jsonrpc: "2.0", id: 15, method: "tools/call",
                params: { name: "memory_read", arguments: {
                        ids: ["project:mem-repoa001", "global:mem-glob0001", "global:mem-stag0001", "global:mem-retd0001"],
                        cwd: repoA,
                    } },
            }, deps);
            const batch = callResultText(precise);
            assert.equal(batch.isError, false);
            assert.match(batch.text, /Always use port 8118/);
            assert.match(batch.text, /Body specific to repo A/);
            assert.doesNotMatch(batch.text, /Unmerged draft|Legacy port|Must not appear/);
            // 2) Same MCP server process switches to repoB via cwd
            const forB = await handleMcpMessage({
                jsonrpc: "2.0",
                id: 11,
                method: "tools/call",
                params: { name: "memory_read", arguments: { ids: ["mem-repob001"], scope: "project", cwd: repoB } },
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
                params: { name: "memory_read", arguments: { ids: ["mem-repob001"], scope: "project" } },
            }, deps);
            const missingCwdRes = callResultText(missingCwd);
            assert.equal(missingCwdRes.isError, true);
            assert.match(missingCwdRes.text, /cwd/);
            // 4) Invalid/unknown ID reports clean not-found message without memory_propose hint
            const unknownId = await handleMcpMessage({
                jsonrpc: "2.0",
                id: 13,
                method: "tools/call",
                params: { name: "memory_read", arguments: { ids: ["mem-nope0000"], cwd: repoA } },
            }, deps);
            const unknownIdRes = callResultText(unknownId);
            assert.equal(unknownIdRes.isError, false);
            assert.match(unknownIdRes.text, /未找到记忆：mem-nope0000/);
            assert.ok(!unknownIdRes.text.includes("memory_propose"));
            // 5) include_retired includes retired memories only when requested
            const withRetired = await handleMcpMessage({
                jsonrpc: "2.0",
                id: 14,
                method: "tools/call",
                params: { name: "memory_read", arguments: { scope: "global", ids: ["mem-retd0001"], include_retired: true } },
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
                params: { name: "memory_read", arguments: { scope: "project", ids: ["mem-comm0001", "mem-unco0001"], cwd: repo } },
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
    it("rejects empty or whitespace-only ids and omits write hints in read-only unavailability notes", async () => {
        const tmp = await makeTempDir("agy-mcp-validation-");
        try {
            const missingGlobal = path.join(tmp, "does-not-exist");
            const config = { ...DEFAULT_CONFIG, globalMemoryPath: missingGlobal };
            const deps = {
                config,
                resolveStoresLocal: (dir, cfg) => dir ? resolveStores(dir, cfg, { localOnly: true }) : resolveGlobalOnlyStore(cfg, { localOnly: true }),
            };
            const emptyIds = await handleMcpMessage({
                jsonrpc: "2.0",
                id: 30,
                method: "tools/call",
                params: { name: "memory_read", arguments: { ids: [] } },
            }, deps);
            assert.equal(callResultText(emptyIds).isError, true);
            const blankIds = await handleMcpMessage({
                jsonrpc: "2.0",
                id: 31,
                method: "tools/call",
                params: { name: "memory_read", arguments: { ids: ["   "] } },
            }, deps);
            assert.equal(callResultText(blankIds).isError, true);
            const unavail = await handleMcpMessage({
                jsonrpc: "2.0",
                id: 32,
                method: "tools/call",
                params: { name: "memory_read", arguments: { scope: "global", ids: ["mem-gb000001"] } },
            }, deps);
            const unavailRes = callResultText(unavail);
            assert.equal(unavailRes.isError, true);
            assert.match(unavailRes.text, /Global store: unavailable\./);
            assert.ok(!unavailRes.text.includes("Propose with scope"), "read-only note must not mention proposing");
            assert.ok(!unavailRes.text.includes("memory_propose"), "read-only note must not mention memory_propose");
            assert.ok(!unavailRes.text.includes("Nothing was written"), "read-only note must not mention writing");
        }
        finally {
            await fs.rm(tmp, { recursive: true, force: true });
        }
    });
    it("isolates store leases so a busy global store does not block reading project memories", async () => {
        resetProjectStoreCache();
        const tmp = await makeTempDir("agy-mcp-busy-");
        try {
            const home = path.join(tmp, "home");
            const globalRemote = path.join(tmp, "global-remote.git");
            const globalRepo = path.join(tmp, "global");
            const projectDir = path.join(tmp, "plain-project");
            await fs.mkdir(home, { recursive: true });
            await fs.mkdir(globalRemote, { recursive: true });
            await fs.mkdir(activeDir(projectDir), { recursive: true });
            await git(["init", "--bare", "-b", "main"], globalRemote);
            await git(["clone", globalRemote, globalRepo], tmp);
            await fs.mkdir(activeDir(globalRepo), { recursive: true });
            await writeMemoryFile(activeDir(globalRepo), makeMemory("mem-gb000001", "Global entry", "Global body"));
            await git(["add", "."], globalRepo);
            await git(["commit", "-m", "init global"], globalRepo);
            await git(["push", "-u", "origin", "main"], globalRepo);
            await writeMemoryFile(activeDir(projectDir), makeMemory("mem-pb000001", "Project entry", "Readable project body"));
            const config = { ...DEFAULT_CONFIG, globalMemoryPath: globalRepo };
            const initial = await resolveStores(projectDir, config, { home, localOnly: true });
            assert.ok(initial.global?.access);
            const deps = {
                config,
                lockWaitMs: 0,
                resolveStoresLocal: (dir, cfg) => dir ? resolveStores(dir, cfg, { home, localOnly: true }) : resolveGlobalOnlyStore(cfg, { home, localOnly: true }),
            };
            // While global lease is held, reading both stores still returns project memories
            await withProjectStoreAccess(initial.global.access, async () => {
                const both = await handleMcpMessage({
                    jsonrpc: "2.0",
                    id: 40,
                    method: "tools/call",
                    params: { name: "memory_read", arguments: { ids: ["global:mem-gb000001", "project:mem-pb000001"], cwd: projectDir } },
                }, deps);
                const bothRes = callResultText(both);
                assert.equal(bothRes.isError, false);
                assert.match(bothRes.text, /Readable project body/);
                assert.match(bothRes.text, /Global store: busy\./);
                // Reading only the busy global store reports an error naming the global store
                const globalOnly = await handleMcpMessage({
                    jsonrpc: "2.0",
                    id: 41,
                    method: "tools/call",
                    params: { name: "memory_read", arguments: { scope: "global", ids: ["mem-gb000001"] } },
                }, deps);
                const globalOnlyRes = callResultText(globalOnly);
                assert.equal(globalOnlyRes.isError, true);
                assert.match(globalOnlyRes.text, /Global store: busy/);
            });
        }
        finally {
            await fs.rm(tmp, { recursive: true, force: true });
        }
    });
});
//# sourceMappingURL=mcp.test.js.map