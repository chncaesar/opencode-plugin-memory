import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import { extractWorkspaceDir, runSessionStartHook } from "./hook.js";
import { resolveStandaloneConfig } from "./standaloneConfig.js";
import { resolveStores } from "./stores.js";
import { resetProjectStoreCache, withProjectStoreAccess } from "./projectStore.js";
import { writeMemoryFile, activeDir } from "./storage.js";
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
function makeMemory(id, title, body) {
    return { id, title, body, approvedAt: "2026-01-01T00:00:00Z" };
}
describe("extractWorkspaceDir", () => {
    it("prefers cwd and falls back to workspacePaths[0]", () => {
        assert.equal(extractWorkspaceDir({ cwd: "/repo/a", workspacePaths: ["/repo/b"] }), "/repo/a");
        assert.equal(extractWorkspaceDir({ cwd: "  ", workspacePaths: ["/repo/b", "/repo/c"] }), "/repo/b");
        assert.equal(extractWorkspaceDir({ workspacePaths: [] }), undefined);
        assert.equal(extractWorkspaceDir(null), undefined);
    });
});
describe("resolveStandaloneConfig", () => {
    it("uses defaults and honours environment overrides", () => {
        const def = resolveStandaloneConfig({});
        assert.equal(def.globalMemoryPath, DEFAULT_CONFIG.globalMemoryPath);
        assert.equal(def.maxSummaryChars, DEFAULT_CONFIG.maxSummaryChars);
        assert.equal(def.globalMemoryEnabled, true);
        const custom = resolveStandaloneConfig({
            OPENCODE_MEMORY_GLOBAL_PATH: "/custom/global",
            OPENCODE_MEMORY_GLOBAL_ENABLED: "false",
            OPENCODE_MEMORY_MAX_SUMMARY_CHARS: "4000",
            OPENCODE_MEMORY_GLOBAL_INDEX_SHARE: "0.5",
            OPENCODE_MEMORY_ENABLE_LOG: "0",
        });
        assert.equal(custom.globalMemoryPath, "/custom/global");
        assert.equal(custom.globalMemoryEnabled, false);
        assert.equal(custom.maxSummaryChars, 4000);
        assert.equal(custom.globalIndexShare, 0.5);
        assert.equal(custom.enableLog, false);
    });
});
describe("runSessionStartHook", () => {
    it("injects read-only global + project indices and omits OpenCode write instructions", async () => {
        const tmp = await makeTempDir("agy-hook-both-");
        try {
            const globalRoot = path.join(tmp, "global");
            const projectRoot = path.join(tmp, "project");
            await fs.mkdir(activeDir(globalRoot), { recursive: true });
            await fs.mkdir(activeDir(projectRoot), { recursive: true });
            await writeMemoryFile(activeDir(globalRoot), makeMemory("mem-glob0001", "Global rule one", "Global secret body"));
            await writeMemoryFile(activeDir(projectRoot), makeMemory("mem-proj0001", "Project rule one", "Project secret body"));
            const config = { ...DEFAULT_CONFIG, globalMemoryPath: globalRoot };
            const refreshed = [];
            const out = await runSessionStartHook(JSON.stringify({ cwd: projectRoot, workspacePaths: [projectRoot], hookEventName: "SessionStart" }), {
                config,
                resolveStoresLocal: (dir, cfg) => resolveStores(dir, cfg, { localOnly: true }),
                spawnRefresh: (dir) => refreshed.push(dir),
            });
            assert.equal(refreshed.length, 1);
            assert.equal(refreshed[0], projectRoot);
            assert.ok("injectSteps" in out);
            assert.equal(out.injectSteps.length, 1);
            const msg = out.injectSteps[0].systemMessage.systemMessage;
            assert.match(msg, /\[mem-glob0001\] Global rule one/);
            assert.match(msg, /\[mem-proj0001\] Project rule one/);
            assert.match(msg, /memory_read/);
            assert.ok(msg.includes(projectRoot), "should include workspace path for project memory_read routing");
            // Never dump full bodies
            assert.ok(!msg.includes("Global secret body"));
            assert.ok(!msg.includes("Project secret body"));
            // Never include OpenCode write tools or staging workflow
            assert.ok(!msg.includes("memory_propose"));
            assert.ok(!msg.includes("memory_update"));
            assert.ok(!msg.includes("memory_delete"));
            assert.ok(!msg.includes("memory_publish"));
            assert.ok(!msg.includes("memory_review"));
            assert.ok(!msg.includes(".memory/staging"));
        }
        finally {
            await fs.rm(tmp, { recursive: true, force: true });
        }
    });
    it("returns an empty JSON object when neither store has active memories", async () => {
        const tmp = await makeTempDir("agy-hook-empty-");
        try {
            const globalRoot = path.join(tmp, "global");
            const projectRoot = path.join(tmp, "project");
            await fs.mkdir(globalRoot, { recursive: true });
            await fs.mkdir(projectRoot, { recursive: true });
            const config = { ...DEFAULT_CONFIG, globalMemoryPath: globalRoot };
            let spawned = false;
            const out = await runSessionStartHook(JSON.stringify({ cwd: projectRoot }), {
                config,
                resolveStoresLocal: (dir, cfg) => resolveStores(dir, cfg, { localOnly: true }),
                spawnRefresh: () => {
                    spawned = true;
                },
            });
            assert.deepEqual(out, {});
            assert.equal(spawned, true);
        }
        finally {
            await fs.rm(tmp, { recursive: true, force: true });
        }
    });
    it("degrades gracefully when the global store is missing and keeps project memories", async () => {
        const tmp = await makeTempDir("agy-hook-missing-global-");
        try {
            const missingGlobal = path.join(tmp, "does-not-exist");
            const projectRoot = path.join(tmp, "project");
            await fs.mkdir(activeDir(projectRoot), { recursive: true });
            await writeMemoryFile(activeDir(projectRoot), makeMemory("mem-proj0002", "Only project rule", "Body"));
            const config = { ...DEFAULT_CONFIG, globalMemoryPath: missingGlobal };
            const out = await runSessionStartHook(JSON.stringify({ workspacePaths: [projectRoot] }), {
                config,
                resolveStoresLocal: (dir, cfg) => resolveStores(dir, cfg, { localOnly: true }),
                spawnRefresh: () => undefined,
            });
            assert.ok("injectSteps" in out);
            const msg = out.injectSteps[0].systemMessage.systemMessage;
            assert.match(msg, /\[mem-proj0002\] Only project rule/);
            assert.match(msg, /Global memory is not configured/);
            assert.ok(!msg.includes(missingGlobal), "system prompt notice must stay path-free");
        }
        finally {
            await fs.rm(tmp, { recursive: true, force: true });
        }
    });
    it("fails open on malformed stdin, empty stdin, or store resolution errors", async () => {
        assert.deepEqual(await runSessionStartHook(""), {});
        assert.deepEqual(await runSessionStartHook("{not-valid-json"), {});
        assert.deepEqual(await runSessionStartHook(JSON.stringify({ cwd: "/tmp" }), {
            resolveStoresLocal: async () => {
                throw new Error("boom");
            },
            spawnRefresh: () => undefined,
        }), {});
    });
    it("is non-blocking for an uninitialized Git repo and reads an initialized managed sparse worktree without remote fetch", async () => {
        resetProjectStoreCache();
        const tmp = await makeTempDir("agy-hook-git-");
        try {
            const home = path.join(tmp, "home");
            const remote = path.join(tmp, "remote.git");
            const repo = path.join(tmp, "repo");
            const globalRoot = path.join(tmp, "global");
            await fs.mkdir(home, { recursive: true });
            await fs.mkdir(remote, { recursive: true });
            await fs.mkdir(activeDir(globalRoot), { recursive: true });
            await writeMemoryFile(activeDir(globalRoot), makeMemory("mem-glob9999", "Global entry", "Global body"));
            // Set up bare remote + clone with one committed project memory
            await git(["init", "--bare", "-b", "main"], remote);
            await git(["clone", remote, repo], tmp);
            await fs.mkdir(activeDir(repo), { recursive: true });
            await writeMemoryFile(activeDir(repo), makeMemory("mem-proj9999", "Committed project rule", "Project body"));
            await git(["add", "."], repo);
            await git(["commit", "-m", "add project memory"], repo);
            await git(["push", "-u", "origin", "main"], repo);
            // Add an uncommitted memory in the developer working tree that must NEVER be read
            await writeMemoryFile(activeDir(repo), makeMemory("mem-dirty001", "Uncommitted dirty rule", "Dirty body"));
            const config = { ...DEFAULT_CONFIG, globalMemoryPath: globalRoot };
            // 1) Before managed worktree exists: localOnly must not call fetch/ls-remote/worktree add
            const gitCalls = [];
            const uninit = await resolveStores(repo, config, {
                home,
                localOnly: true,
                project: {
                    git: async (args, cwd) => {
                        gitCalls.push(args);
                        assert.notEqual(args[0], "fetch", "localOnly must never run git fetch");
                        assert.notEqual(args[0], "ls-remote", "localOnly must never run git ls-remote");
                        assert.notEqual(args[0], "worktree", "localOnly must not run git worktree when uninitialized");
                        return git(args, cwd);
                    },
                },
            });
            assert.equal(uninit.projectProblem, "unavailable");
            assert.ok(uninit.global);
            // Hook still injects global memories and triggers background refresh
            const spawnedDirs = [];
            const firstOut = await runSessionStartHook(JSON.stringify({ cwd: repo }), {
                config,
                resolveStoresLocal: (dir, cfg) => resolveStores(dir, cfg, { home, localOnly: true }),
                spawnRefresh: (dir) => spawnedDirs.push(dir),
            });
            assert.equal(spawnedDirs.length, 1);
            assert.ok("injectSteps" in firstOut);
            const firstMsg = firstOut.injectSteps[0].systemMessage.systemMessage;
            assert.match(firstMsg, /\[mem-glob9999\] Global entry/);
            assert.ok(!firstMsg.includes("mem-dirty001"), "must never read developer working tree");
            // 2) Simulate background refresh initializing the managed sparse worktree
            await resolveStores(repo, config, { home });
            // 3) Next SessionStart localOnly read sees the committed memory from the managed worktree without fetching
            const secondOut = await runSessionStartHook(JSON.stringify({ cwd: repo }), {
                config,
                resolveStoresLocal: (dir, cfg) => resolveStores(dir, cfg, {
                    home,
                    localOnly: true,
                    project: {
                        git: async (args, cwd) => {
                            assert.notEqual(args[0], "fetch", "localOnly must never run git fetch");
                            assert.notEqual(args[0], "ls-remote", "localOnly must never run git ls-remote");
                            return git(args, cwd);
                        },
                    },
                }),
                spawnRefresh: () => undefined,
            });
            assert.ok("injectSteps" in secondOut);
            const secondMsg = secondOut.injectSteps[0].systemMessage.systemMessage;
            assert.match(secondMsg, /\[mem-glob9999\] Global entry/);
            assert.match(secondMsg, /\[mem-proj9999\] Committed project rule/);
            assert.ok(!secondMsg.includes("mem-dirty001"), "must read managed worktree, never developer working tree");
        }
        finally {
            await fs.rm(tmp, { recursive: true, force: true });
        }
    });
    it("degrades quickly on lease contention and surfaces the global busy notice", async () => {
        resetProjectStoreCache();
        const tmp = await makeTempDir("agy-hook-busy-");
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
            await writeMemoryFile(activeDir(globalRepo), makeMemory("mem-globbusy", "Global busy entry", "Global body"));
            await git(["add", "."], globalRepo);
            await git(["commit", "-m", "init global"], globalRepo);
            await git(["push", "-u", "origin", "main"], globalRepo);
            await writeMemoryFile(activeDir(projectDir), makeMemory("mem-projok01", "Project ok entry", "Project body"));
            const config = { ...DEFAULT_CONFIG, globalMemoryPath: globalRepo };
            const initial = await resolveStores(projectDir, config, { home, localOnly: true });
            assert.ok(initial.global?.access, "git global store should carry an access lease");
            // Hold the global store lease while SessionStart runs
            const started = Date.now();
            const out = await withProjectStoreAccess(initial.global.access, async () => runSessionStartHook(JSON.stringify({ cwd: projectDir }), {
                config,
                resolveStoresLocal: (dir, cfg) => resolveStores(dir, cfg, { home, localOnly: true }),
                spawnRefresh: () => undefined,
            }));
            const elapsed = Date.now() - started;
            assert.ok(elapsed < 2000, `SessionStart should degrade quickly under lock contention (took ${elapsed}ms)`);
            assert.ok("injectSteps" in out);
            const msg = out.injectSteps[0].systemMessage.systemMessage;
            assert.match(msg, /\[mem-projok01\] Project ok entry/);
            assert.match(msg, /Global memory is being refreshed right now, so the global index is unavailable at startup\./);
        }
        finally {
            await fs.rm(tmp, { recursive: true, force: true });
        }
    });
    it("throttles background refreshes across processes using the persisted timestamp", async () => {
        resetProjectStoreCache();
        const tmp = await makeTempDir("agy-hook-throttle-");
        try {
            const home = path.join(tmp, "home");
            const projRemote = path.join(tmp, "proj-remote.git");
            const projRepo = path.join(tmp, "proj");
            const globRemote = path.join(tmp, "glob-remote.git");
            const globRepo = path.join(tmp, "glob");
            await fs.mkdir(home, { recursive: true });
            await fs.mkdir(projRemote, { recursive: true });
            await fs.mkdir(globRemote, { recursive: true });
            await git(["init", "--bare", "-b", "main"], projRemote);
            await git(["clone", projRemote, projRepo], tmp);
            await fs.mkdir(activeDir(projRepo), { recursive: true });
            await writeMemoryFile(activeDir(projRepo), makeMemory("mem-pthr0001", "Project throttled", "Body"));
            await git(["add", "."], projRepo);
            await git(["commit", "-m", "init proj"], projRepo);
            await git(["push", "-u", "origin", "main"], projRepo);
            await git(["init", "--bare", "-b", "main"], globRemote);
            await git(["clone", globRemote, globRepo], tmp);
            await fs.mkdir(activeDir(globRepo), { recursive: true });
            await writeMemoryFile(activeDir(globRepo), makeMemory("mem-gthr0001", "Global throttled", "Body"));
            await git(["add", "."], globRepo);
            await git(["commit", "-m", "init glob"], globRepo);
            await git(["push", "-u", "origin", "main"], globRepo);
            const config = { ...DEFAULT_CONFIG, globalMemoryPath: globRepo };
            // First refresh populates managed worktree and writes persisted refresh timestamps
            await resolveStores(projRepo, config, { home, crossProcessThrottle: true });
            // Clear in-memory cache to simulate a brand-new detached `--refresh-bg` process
            resetProjectStoreCache();
            const networkGitCalls = [];
            const spyGit = async (args, cwd) => {
                if (args[0] === "fetch" || args[0] === "ls-remote")
                    networkGitCalls.push(args);
                return git(args, cwd);
            };
            const second = await resolveStores(projRepo, config, {
                home,
                crossProcessThrottle: true,
                project: { git: spyGit },
                global: { git: spyGit },
            });
            assert.equal(networkGitCalls.length, 0, "cross-process throttle must skip redundant remote git fetches");
            assert.equal(second.projectProblem, undefined);
            assert.ok(second.global);
        }
        finally {
            await fs.rm(tmp, { recursive: true, force: true });
        }
    });
});
//# sourceMappingURL=hook.test.js.map