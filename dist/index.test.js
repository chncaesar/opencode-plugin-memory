import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { createV2ModelCall, pendingPublishNotice, resolveAuditCall, resolveConfig, server, setup } from "./plugin.js";
import defaultExport from "./index.js";
import { activeDir, listActiveMemories, stagingDir, writeMemoryFile, writeProposal } from "./storage.js";
import { recordPublishFailure, recordPublishSuccess } from "./publishState.js";
import { auditWarning, AuditBusyError, createAuditScheduler, serializeModelCall } from "./audit.js";
import { defaultGitRun, resetProjectStoreCache } from "./projectStore.js";
import { resolveStores } from "./stores.js";
async function withDir(fn) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mem-index-"));
    try {
        return await fn(dir);
    }
    finally {
        await fs.rm(dir, { recursive: true, force: true });
    }
}
function fakeInput(directory) {
    return { directory, project: {}, worktree: directory, serverUrl: new URL("http://localhost"), $: {} };
}
/**
 * These tests must never read or write the real global store on the machine
 * running them, so every V1 server is created with the global store disabled.
 */
const PROJECT_ONLY = { globalMemoryEnabled: false };
function createServer(directory) {
    return server(fakeInput(directory), PROJECT_ONLY);
}
async function seedStale(dir) {
    await writeMemoryFile(activeDir(dir), {
        id: "mem-aaaa0001",
        title: "Ancient rule",
        body: "old",
        proposedAt: "2020-01-01",
        approvedAt: "2020-01-01",
    });
}
describe("resolveConfig", () => {
    it("auditBatchChars defaults to 400000 and can be overridden", () => {
        assert.equal(resolveConfig().auditBatchChars, 400_000);
        assert.equal(resolveConfig({ auditBatchChars: 50_000 }).auditBatchChars, 50_000);
        assert.equal(resolveConfig({ auditBatchChars: -1 }).auditBatchChars, 400_000);
    });
    it("accepts overrides and ignores junk", () => {
        const c = resolveConfig({ maxSummaryChars: 3000, staleDays: 7, backgroundAudit: false, enableLog: false });
        assert.equal(c.maxSummaryChars, 3000);
        assert.equal(c.staleDays, 7);
        assert.equal(c.backgroundAudit, false);
        assert.equal(c.enableLog, false);
        assert.equal(resolveConfig({ staleDays: -5 }).staleDays, 90);
    });
    it("defaults the global store on, and rejects out-of-range values", () => {
        const c = resolveConfig();
        assert.equal(c.globalMemoryEnabled, true);
        assert.equal(c.globalMemoryPath, "~/.local/share/opencode/memory");
        assert.equal(c.defaultScope, "global");
        assert.equal(c.globalIndexShare, 0.7);
        assert.equal(resolveConfig({ globalMemoryEnabled: false }).globalMemoryEnabled, false);
        assert.equal(resolveConfig({ globalMemoryPath: "  " }).globalMemoryPath, "~/.local/share/opencode/memory");
        assert.equal(resolveConfig({ globalMemoryPath: "/tmp/mem" }).globalMemoryPath, "/tmp/mem");
        assert.equal(resolveConfig({ defaultScope: "project" }).defaultScope, "project");
        assert.equal(resolveConfig({ defaultScope: "nonsense" }).defaultScope, "global");
        assert.equal(resolveConfig({ globalIndexShare: 0 }).globalIndexShare, 0.7);
        assert.equal(resolveConfig({ globalIndexShare: 1 }).globalIndexShare, 0.7);
        assert.equal(resolveConfig({ globalIndexShare: 0.5 }).globalIndexShare, 0.5);
    });
    it("parses an auditProvider and its optional headers and tuning options", () => {
        const c = resolveConfig({
            auditProvider: {
                baseUrl: " https://api.deepseek.com ",
                apiKey: "{file:~/.secrets/opencode/deepseek-api-key}",
                model: "deepseek-flash",
                headers: { "x-extra": "1", junk: 2 },
                maxTokens: 1500,
                thinking: false,
                reasoningEffort: "low",
            },
        });
        assert.deepEqual(c.auditProvider, {
            baseUrl: "https://api.deepseek.com",
            apiKey: "{file:~/.secrets/opencode/deepseek-api-key}",
            model: "deepseek-flash",
            headers: { "x-extra": "1" },
            maxTokens: 1500,
            thinking: false,
            reasoningEffort: "low",
        });
        assert.equal(c.auditProviderError, undefined);
        assert.equal(resolveConfig().auditProvider, undefined);
        const uncapped = resolveConfig({
            auditProvider: { baseUrl: "https://api.openai.com/v1", apiKey: "sk-test", model: "gpt-4o-mini", maxTokens: 0 },
        });
        assert.equal(uncapped.auditProvider?.maxTokens, 0);
        const fractional = resolveConfig({
            auditProvider: { baseUrl: "https://api.openai.com/v1", apiKey: "sk-test", model: "gpt-4o-mini", maxTokens: 0.5 },
        });
        assert.equal(fractional.auditProvider?.maxTokens, undefined);
    });
    it("records an unusable auditProvider instead of silently using the host credential", () => {
        const c = resolveConfig({ auditProvider: { baseUrl: "https://api.deepseek.com" } });
        assert.equal(c.auditProvider, undefined);
        assert.match(c.auditProviderError ?? "", /missing apiKey, model/);
        const notObject = resolveConfig({ auditProvider: "deepseek" });
        assert.match(notObject.auditProviderError ?? "", /must be an object/);
    });
});
describe("resolveAuditCall", () => {
    const hostCall = (async () => "host");
    it("uses the host call when no auditProvider is configured", async () => {
        const call = resolveAuditCall(resolveConfig(), hostCall);
        assert.equal(await call("s", "p"), "host");
        assert.equal(await resolveAuditCall(resolveConfig({ auditProvider: undefined }), hostCall)("s", "p"), "host");
    });
    it("fails with the configuration error rather than falling back to the host", async () => {
        const call = resolveAuditCall(resolveConfig({ auditProvider: { baseUrl: "https://x.test" } }), hostCall);
        await assert.rejects(() => call("s", "p"), /missing apiKey, model/);
    });
});
describe("shared audit model channel (global + project store)", () => {
    it("two store audits sharing one call run one at a time and neither records a busy failure", async () => {
        const roots = [
            await fs.mkdtemp(path.join(os.tmpdir(), "mem-channel-a-")),
            await fs.mkdtemp(path.join(os.tmpdir(), "mem-channel-b-")),
        ];
        try {
            for (const root of roots) {
                await writeMemoryFile(activeDir(root), { id: "mem-aaaa0001", title: "Rule A", body: "a", proposedAt: "2026-01-01" });
                await writeMemoryFile(activeDir(root), { id: "mem-bbbb0002", title: "Rule B", body: "b", proposedAt: "2026-01-01" });
            }
            let running = 0;
            let maxRunning = 0;
            let launches = 0;
            let signalFirstStart;
            const firstStarted = new Promise((resolve) => {
                signalFirstStart = resolve;
            });
            const config = resolveConfig(PROJECT_ONLY);
            const call = resolveAuditCall(config, createV2ModelCall(async () => {
                launches++;
                if (launches === 1)
                    signalFirstStart();
                running++;
                maxRunning = Math.max(maxRunning, running);
                try {
                    await new Promise((r) => setTimeout(r, 20));
                    return { text: JSON.stringify({ findings: [] }) };
                }
                finally {
                    running--;
                }
            }, undefined, 5000));
            const quiet = { async info() { }, async error() { } };
            const schedulers = roots.map((root) => createAuditScheduler({ directory: root, config, logger: quiet, call, now: () => new Date("2026-11-01T00:00:00Z") }, new Set()));
            schedulers[0].onSessionIdle("s1");
            await firstStarted;
            schedulers[1].onSessionIdle("s1");
            await Promise.all(schedulers.map((s) => s.settled()));
            assert.equal(maxRunning, 1, "the two stores must never call the model at the same time");
            for (const root of roots) {
                const state = JSON.parse(await fs.readFile(path.join(root, ".memory", "audit-state.json"), "utf8"));
                assert.equal(state.lastOutcome, "done");
                assert.equal(await auditWarning(root, config), null);
            }
        }
        finally {
            await Promise.all(roots.map((root) => fs.rm(root, { recursive: true, force: true })));
        }
    });
    it("keeps the single-flight guard after a timeout, then lets the queued work run", async () => {
        let launches = 0;
        let releaseFirst;
        const firstRequest = new Promise((resolve) => {
            releaseFirst = () => resolve({ text: JSON.stringify({ findings: [] }) });
        });
        const call = serializeModelCall(createV2ModelCall(() => {
            launches++;
            return launches === 1 ? firstRequest : Promise.resolve({ text: JSON.stringify({ findings: [] }) });
        }, undefined, 20));
        // The timeout is still a real failure for the caller that hit it.
        await assert.rejects(() => call("s", "p"), /timed out/);
        // The timed-out request is unsettled on the host: a queued call must not start
        // a second request, and it must say so in a way the audit can classify.
        await assert.rejects(() => call("s", "p"), (err) => err instanceof AuditBusyError);
        assert.equal(launches, 1);
        // Once the host request settles, the channel resumes instead of staying wedged.
        releaseFirst();
        await new Promise((r) => setTimeout(r, 10));
        assert.equal(await call("s", "p"), JSON.stringify({ findings: [] }));
        assert.equal(launches, 2);
    });
});
describe("V2 model call (timeout, abort signal and the no-overlap guard)", () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    it("passes the prompt, the model and an AbortSignal, and returns the text", async () => {
        let seen = {};
        const call = createV2ModelCall(async (input, opts) => {
            seen = { prompt: input.prompt, model: input.model, signal: opts?.signal };
            return { text: "ok" };
        }, { providerID: "deepseek", id: "deepseek-flash" }, 1000);
        assert.equal(await call("SYS", "USER"), "ok");
        assert.equal(seen.prompt, "SYS\n\nUSER");
        assert.deepEqual(seen.model, { providerID: "deepseek", id: "deepseek-flash" });
        assert.ok(seen.signal && !seen.signal.aborted);
    });
    it("on timeout it rejects and signals abort; a host that honours the signal settles and the next call proceeds", async () => {
        let signal;
        let first = true;
        const call = createV2ModelCall((_input, opts) => {
            signal = opts?.signal;
            if (!first)
                return Promise.resolve({ text: "second" });
            first = false;
            return new Promise((_res, rej) => opts?.signal?.addEventListener("abort", () => rej(new Error("aborted"))));
        }, undefined, 20);
        await assert.rejects(call("s", "p"), /timed out after/);
        assert.equal(signal?.aborted, true);
        await wait(5); // let the aborted request settle
        assert.equal(await call("s", "p"), "second");
    });
    it("if the host ignores the signal (as OpenCode 2.2.7 does), the next call fails fast instead of starting a concurrent request", async () => {
        let started = 0;
        const call = createV2ModelCall(() => {
            started++;
            return new Promise(() => { }); // never settles, ignores the signal
        }, undefined, 20);
        await assert.rejects(call("s", "p"), /timed out/);
        await assert.rejects(call("s", "p"), /still running/);
        assert.equal(started, 1);
    });
    it("a request that fails after the timeout does not raise an unhandled rejection", async () => {
        const call = createV2ModelCall((_i, opts) => new Promise((_r, rej) => opts?.signal?.addEventListener("abort", () => setTimeout(() => rej(new Error("late")), 5))), undefined, 10);
        await assert.rejects(call("s", "p"), /timed out/);
        await wait(30); // would crash the test process on an unhandled rejection
    });
});
describe("pending publish notice", () => {
    it("is null with nothing staged, and lists staged proposals with the memory_publish instruction", async () => {
        await withDir(async (dir) => {
            assert.equal(await pendingPublishNotice(dir), null);
            await writeProposal(dir, { id: "mem-aaaa0001", title: "Retire me", body: "", proposedAt: "2026-11-12", intent: "retire", retiredReason: "duplicate" });
            await writeProposal(dir, { id: "mem-bbbb0002", title: "New rule", body: "b", proposedAt: "2026-11-12", intent: "propose" });
            const n = (await pendingPublishNotice(dir)) ?? "";
            assert.match(n, /2 staged memory proposals have no pull request yet/);
            assert.match(n, /\[mem-aaaa0001\] Retire me \(retire\)/);
            assert.match(n, /memory_publish/);
        });
    });
    it("reaches the system prompt, and is gone once nothing is staged", async () => {
        await withDir(async (dir) => {
            await writeProposal(dir, { id: "mem-aaaa0001", title: "Retire me", body: "", proposedAt: "2026-11-12", intent: "retire", retiredReason: "stale" });
            const hooks = await createServer(dir);
            const out = { system: [] };
            await hooks["experimental.chat.system.transform"]({ sessionID: "ses_x" }, out);
            assert.match(out.system.join("\n"), /Call memory_publish/);
            await fs.rm(stagingDir(dir), { recursive: true, force: true });
            const out2 = { system: [] };
            await hooks["experimental.chat.system.transform"]({ sessionID: "ses_x" }, out2);
            assert.ok(!/Call memory_publish/.test(out2.system.join("\n")));
        });
    });
});
describe("plugin entry", () => {
    it("injects a publish-failure warning until a later run clears it", async () => {
        await withDir(async (dir) => {
            await recordPublishFailure(dir, "gh: not authenticated");
            const hooks = await createServer(dir);
            const out = { system: [] };
            await hooks["experimental.chat.system.transform"]({ sessionID: "ses_x" }, out);
            const text = out.system.join("\n");
            assert.match(text, /last memory publish FAILED/i);
            assert.match(text, /not authenticated/);
            assert.match(text, /did not open a pull request for every proposal/);
            assert.match(text, /retry memory_publish/i);
            await recordPublishSuccess(dir);
            const after = { system: [] };
            await hooks["experimental.chat.system.transform"]({ sessionID: "ses_x" }, after);
            assert.ok(!/publish FAILED/i.test(after.system.join("\n")));
        });
    });
    it("injecting the index in a directory without memories creates no memory/ folder", async () => {
        await withDir(async (dir) => {
            const hooks = await createServer(dir);
            const out = { system: [] };
            await hooks["experimental.chat.system.transform"]({ sessionID: "ses_x" }, out);
            assert.match(out.system.join("\n"), /no active memories/);
            await assert.rejects(fs.access(path.join(dir, "memory")));
        });
    });
    it("registers six tools, the event hook and the system transform hook", async () => {
        await withDir(async (dir) => {
            const hooks = await createServer(dir);
            assert.deepEqual(Object.keys(hooks.tool ?? {}).sort(), [
                "memory_delete",
                "memory_propose",
                "memory_publish",
                "memory_read",
                "memory_review",
                "memory_update",
            ]);
            assert.equal(typeof hooks.event, "function");
            assert.equal(typeof hooks["experimental.chat.system.transform"], "function");
            assert.equal(typeof hooks.config, "function");
        });
    });
    it("system transform bootstraps the summary and injects the index plus policy", async () => {
        await withDir(async (dir) => {
            await seedStale(dir);
            const hooks = await createServer(dir);
            const out = { system: [] };
            await hooks["experimental.chat.system.transform"]({ sessionID: "s1", model: {} }, out);
            const text = out.system.join("\n");
            assert.match(text, /Ancient rule/);
            assert.match(text, /PR-gated memory system/);
            assert.match(text, /memory_propose/);
        });
    });
    it("config hook registers the restricted audit agent", async () => {
        await withDir(async (dir) => {
            const hooks = await createServer(dir);
            const cfg = { agent: {} };
            await hooks.config(cfg);
            assert.ok(cfg.agent["memory-audit"]);
        });
    });
    it("migrates a legacy store on startup", async () => {
        await withDir(async (dir) => {
            await fs.mkdir(path.join(dir, ".opencode/memory"), { recursive: true });
            await fs.writeFile(path.join(dir, ".opencode/memory/MEMORY.md"), "# OpenCode Memory\n<!-- nextSeq: 2 -->\n\n## Active\n\n### [MEM-001] Legacy rule\n- added: 2026-01-01\nOld body.\n\n## Archived\n", "utf8");
            await createServer(dir);
            const migrated = await listActiveMemories(dir);
            assert.ok(migrated.some((m) => m.title === "Legacy rule"));
        });
    });
});
describe("normal conversation survives memory-store read failures", () => {
    async function transformText(hooks) {
        const out = { system: [] };
        await hooks["experimental.chat.system.transform"]({ sessionID: "ses_x", model: {} }, out);
        return out.system.join("\n");
    }
    async function logText(dir) {
        return fs.readFile(path.join(dir, ".memory", "plugin.log"), "utf8").catch(() => "");
    }
    it("keeps the policy when memory/active cannot be listed, logging the cause instead of prompting it", async () => {
        await withDir(async (dir) => {
            await fs.mkdir(path.dirname(activeDir(dir)), { recursive: true });
            await fs.writeFile(activeDir(dir), "not a directory", "utf8");
            const hooks = await createServer(dir);
            const text = await transformText(hooks);
            assert.match(text, /PR-gated memory system/);
            assert.match(text, /memory index unavailable/);
            assert.ok(!/ENOTDIR|EACCES|no such file/i.test(text));
            assert.match(await logText(dir), /ERROR.*\bENOTDIR\b/);
        });
    });
    it("keeps the readable entries when one entry file is unreadable", async () => {
        await withDir(async (dir) => {
            await seedStale(dir);
            await fs.mkdir(path.join(activeDir(dir), "mem-bbbbbbbb.md"));
            const hooks = await createServer(dir);
            const text = await transformText(hooks);
            assert.match(text, /Ancient rule/);
            assert.match(text, /1 memory file could not be read/);
            assert.ok(!/EISDIR/.test(text));
            assert.match(await logText(dir), /ERROR.*\bEISDIR\b/);
        });
    });
    it("still injects the policy when the staging folder is unreadable", async () => {
        await withDir(async (dir) => {
            await seedStale(dir);
            await fs.mkdir(path.dirname(stagingDir(dir)), { recursive: true });
            await fs.writeFile(stagingDir(dir), "not a directory", "utf8");
            const hooks = await createServer(dir);
            const text = await transformText(hooks);
            assert.match(text, /Ancient rule/);
            assert.match(text, /PR-gated memory system/);
            assert.ok(!/Call memory_publish/.test(text));
        });
    });
});
describe("V2 entry", () => {
    function mockCtx(dir, options = {}) {
        const tools = {};
        const hooks = {};
        const disposed = [];
        const ctx = {
            location: { directory: dir },
            // Never touch the machine's real global store from a test.
            options: { globalMemoryEnabled: false, ...options },
            tool: {
                async transform(fn) {
                    fn({ add: (t) => { tools[t.name] = t; } });
                    return { dispose: async () => { disposed.push("tool"); } };
                },
            },
            session: {
                async hook(name, cb) {
                    hooks[name] = cb;
                    return { dispose: async () => { disposed.push(name); } };
                },
            },
        };
        return { ctx, tools, hooks, disposed };
    }
    it("default export is { id, setup } and keeps server for V1", () => {
        assert.equal(typeof defaultExport.id, "string");
        assert.equal(typeof defaultExport.setup, "function");
        assert.equal(typeof defaultExport.server, "function");
    });
    it("setup registers six tools that execute, injects context, and disposes", async () => {
        await withDir(async (dir) => {
            await seedStale(dir);
            const m = mockCtx(dir);
            const cleanup = await setup(m.ctx);
            assert.deepEqual(Object.keys(m.tools).sort(), [
                "memory_delete", "memory_propose", "memory_publish", "memory_read", "memory_review", "memory_update",
            ]);
            const reader = m.tools["memory_read"];
            const ids = ["project:mem-aaaa0001"];
            assert.equal(reader.input.safeParse({}).success, false);
            assert.equal(reader.input.safeParse({ ids: [] }).success, false);
            assert.equal(reader.input.safeParse({ ids, query: "ignored?" }).success, false);
            assert.equal(reader.input.safeParse({ ids }).success, true);
            assert.match((await reader.execute({ ids })).content, /Ancient rule/);
            const added = await m.tools["memory_propose"].execute({ title: "Rule three", content: "three" });
            assert.match(added.content, /Proposed \[mem-/);
            const event = { sessionID: "s1", system: [] };
            await m.hooks["context"](event);
            assert.equal(event.system.length, 1);
            assert.equal(event.system[0].type, "text");
            assert.match(event.system[0].text, /Ancient rule/);
            await cleanup();
            assert.deepEqual(m.disposed.sort(), ["context", "experimental.idle", "tool"]);
        });
    });
    it("does not register the idle hook when the audit is disabled", async () => {
        await withDir(async (dir) => {
            const m = mockCtx(dir, { backgroundAudit: false });
            await setup(m.ctx);
            assert.equal(m.hooks["experimental.idle"], undefined);
        });
    });
    it("captures the V2 context in merge order without disclosing private bodies or other projects", async (t) => {
        await withDir(async (dir) => {
            const home = path.join(dir, "isolated-home");
            t.mock.method(os, "homedir", () => home);
            const repo = path.join(dir, "repo");
            await defaultGitRun(["init", "-q", "-b", "main", repo], dir);
            for (const id of ["mem-zzzzzzzz", "mem-aaaaaaaa"]) {
                await writeMemoryFile(activeDir(repo), { id, title: "Rule " + id, body: "SYNTHETIC-PRIVATE-BODY" });
                await defaultGitRun(["add", "memory"], repo);
                await defaultGitRun(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", id], repo);
            }
            const other = path.join(dir, "other");
            await writeMemoryFile(activeDir(other), { id: "mem-zzzzzzzz", title: "OTHER-PROJECT", body: "Other" });
            const config = resolveConfig({ ...PROJECT_ONLY, backgroundAudit: false });
            await resolveStores(repo, config, { home });
            for (const directory of [repo, other]) {
                const m = mockCtx(directory, { backgroundAudit: false });
                const cleanup = await setup(m.ctx);
                try {
                    const request = { system: [{ type: "text", text: "Host instructions" }] };
                    await m.hooks["context"](request);
                    const captured = JSON.parse(JSON.stringify(request));
                    assert.equal(captured.system.length, 2);
                    assert.equal(captured.system[0].text, "Host instructions");
                    const text = captured.system[1].text;
                    assert.ok(!text.includes("SYNTHETIC-PRIVATE-BODY"));
                    assert.equal(text.includes("OTHER-PROJECT"), directory === other);
                    const titles = [...text.matchAll(/^\[(mem-\w{8})\] Rule /gm)].map(match => match[1]);
                    assert.deepEqual(titles, directory === repo ? ["mem-zzzzzzzz", "mem-aaaaaaaa"] : []);
                }
                finally {
                    await cleanup();
                }
            }
            resetProjectStoreCache();
        });
    });
    it("keeps the memory context working when the active store cannot be read", async () => {
        await withDir(async (dir) => {
            await fs.mkdir(path.dirname(activeDir(dir)), { recursive: true });
            await fs.writeFile(activeDir(dir), "not a directory", "utf8");
            const m = mockCtx(dir);
            const cleanup = await setup(m.ctx);
            const event = { sessionID: "s1", system: [] };
            await m.hooks["context"](event);
            assert.equal(event.system.length, 1);
            assert.match(event.system[0].text, /memory index unavailable/);
            assert.ok(!/ENOTDIR|EACCES/.test(event.system[0].text));
            await cleanup();
        });
    });
});
//# sourceMappingURL=index.test.js.map