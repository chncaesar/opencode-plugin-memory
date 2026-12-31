import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { createMemoryTools, mapRetireReason } from "./tools.js";
import { MEMORY_WRITE_POLICY } from "./prompt.js";
import { runAudit } from "./audit.js";
import { recordPublishFailure } from "./publishState.js";
import { activeDir, retiredDir, listActiveMemories, listStagedProposals, writeMemoryFile } from "./storage.js";
import { DEFAULT_CONFIG } from "./types.js";
const lines = [];
const logger = {
    async info(a, d = "") { lines.push(`${a} ${d}`); },
    async error(a, e) { lines.push(`ERR ${a} ${String(e)}`); },
};
/**
 * Project-only tools: these tests must never read or write the machine's real
 * global store, so the global store is disabled unless a test opts in.
 */
const PROJECT_ONLY = { ...DEFAULT_CONFIG, globalMemoryEnabled: false };
const tools = createMemoryTools(PROJECT_ONLY, logger);
async function run(tool, args, dir) {
    const t = tool;
    const r = await t.execute(args, { directory: dir });
    return typeof r === "string" ? { title: "", output: r } : r;
}
async function withDir(fn) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mem-tools-"));
    try {
        return await fn(dir);
    }
    finally {
        await fs.rm(dir, { recursive: true, force: true });
    }
}
function activeMemory(id, title, body, approvedAt = "2026-01-01") {
    return { id, title, body, proposedAt: "2026-01-01", approvedAt };
}
async function seed(dir, ...memories) {
    for (const m of memories)
        await writeMemoryFile(activeDir(dir), m);
}
describe("mapRetireReason", () => {
    it("maps free text onto the fixed vocabulary, defaulting to stale", () => {
        assert.equal(mapRetireReason("this is wrong now"), "wrong");
        assert.equal(mapRetireReason("a duplicate of another"), "duplicate");
        assert.equal(mapRetireReason("useless"), "useless");
        assert.equal(mapRetireReason("replaced by X"), "superseded");
        assert.equal(mapRetireReason("outdated"), "stale");
        assert.equal(mapRetireReason(undefined), "stale");
        assert.equal(mapRetireReason("random words"), "stale");
    });
    it("treats a landed rule as graduated, not as superseded by another memory", () => {
        assert.equal(mapRetireReason("implemented in the UI"), "implemented");
        assert.equal(mapRetireReason("superseded by the code"), "implemented");
        assert.equal(mapRetireReason("shipped last week"), "implemented");
        assert.equal(mapRetireReason("已实现，界面里就是这个行为"), "implemented");
        assert.equal(mapRetireReason("landed"), "implemented");
    });
});
describe("memory_propose", () => {
    it("keeps its tool description concise without duplicating the full system-prompt writing policy", () => {
        assert.ok(!tools.memory_propose.description.includes(MEMORY_WRITE_POLICY));
        assert.ok(tools.memory_propose.description.length < 1500, `description too long: ${tools.memory_propose.description.length}`);
        assert.match(tools.memory_propose.description, /memory-writing policy in the system prompt/i);
    });
    it("writes a staging proposal and does not touch active", async () => {
        await withDir(async (dir) => {
            const r = await run(tools.memory_propose, { title: "New rule", content: "Body text." }, dir);
            assert.match(r.title, /Memory proposed/);
            assert.match(r.output, /Proposed \[mem-/);
            assert.match(r.output, /proposal only/);
            const staged = await listStagedProposals(dir);
            assert.equal(staged.length, 1);
            assert.equal(staged[0].title, "New rule");
            assert.equal(staged[0].intent, "propose");
            assert.equal(staged[0].body, "Body text.");
            assert.equal((await listActiveMemories(dir)).length, 0);
        });
    });
    it("rejects content containing a credential and writes nothing", async () => {
        await withDir(async (dir) => {
            const token = `ghp_${"a".repeat(36)}`;
            const r = await run(tools.memory_propose, { title: "leak", content: `my token is ${token}` }, dir);
            assert.equal(r.title, "Memory not proposed");
            assert.match(r.output, /GitHub token/);
            assert.doesNotMatch(r.output, new RegExp(token));
            assert.equal((await listStagedProposals(dir)).length, 0);
        });
    });
    it("skips when a duplicate title already exists in active", async () => {
        await withDir(async (dir) => {
            await seed(dir, activeMemory("mem-aaaa0001", "Use int for money", "cents"));
            const r = await run(tools.memory_propose, { title: "Use int for money", content: "different body" }, dir);
            assert.equal(r.title, "Memory not proposed");
            assert.match(r.output, /duplicate/);
            assert.equal((await listStagedProposals(dir)).length, 0);
        });
    });
    it("skips when a duplicate content already exists in staging", async () => {
        await withDir(async (dir) => {
            await seed(dir, activeMemory("mem-aaaa0001", "Other title", "same body text"));
            const r = await run(tools.memory_propose, { title: "Another title", content: "same body text" }, dir);
            assert.equal(r.title, "Memory not proposed");
            assert.equal((await listStagedProposals(dir)).length, 0);
        });
    });
    it("rejects supersedes ids that are not active", async () => {
        await withDir(async (dir) => {
            await seed(dir, activeMemory("mem-aaaa0001", "A", "a"));
            const r = await run(tools.memory_propose, { title: "New", content: "n", supersedes: ["mem-bbbb0002"] }, dir);
            assert.equal(r.title, "Memory not proposed");
            assert.match(r.output, /mem-bbbb0002/);
            assert.equal((await listStagedProposals(dir)).length, 0);
        });
    });
    it("records supersedes on a proposal when the ids are active", async () => {
        await withDir(async (dir) => {
            await seed(dir, activeMemory("mem-aaaa0001", "Old", "old"));
            await run(tools.memory_propose, { title: "New", content: "n", supersedes: ["mem-aaaa0001"] }, dir);
            const staged = await listStagedProposals(dir);
            assert.deepEqual(staged[0].supersedes, ["mem-aaaa0001"]);
        });
    });
    it("returns a clean message when staging is not writable", async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mem-tool-ro-"));
        try {
            await fs.chmod(dir, 0o555);
            const r = await run(tools.memory_propose, { title: "t", content: "c" }, dir);
            assert.equal(r.title, "Memory not proposed");
            assert.match(r.output, /not writable/);
        }
        finally {
            await fs.chmod(dir, 0o755);
            await fs.rm(dir, { recursive: true, force: true });
        }
    });
});
describe("memory_update", () => {
    it("proposes a supersession and leaves the target active", async () => {
        await withDir(async (dir) => {
            await seed(dir, activeMemory("mem-aaaa0001", "Old title", "old body"));
            const r = await run(tools.memory_update, { id: "mem-aaaa0001", content: "new body" }, dir);
            assert.match(r.title, /Memory update proposed/);
            const staged = await listStagedProposals(dir);
            assert.equal(staged.length, 1);
            assert.deepEqual(staged[0].supersedes, ["mem-aaaa0001"]);
            assert.equal(staged[0].body, "new body");
            assert.equal(staged[0].title, "Old title");
            // target is untouched
            const active = await listActiveMemories(dir);
            assert.equal(active.length, 1);
            assert.equal(active[0].body, "old body");
        });
    });
    it("reports an unknown id", async () => {
        await withDir(async (dir) => {
            const r = await run(tools.memory_update, { id: "mem-zzzz0009", content: "x" }, dir);
            assert.equal(r.title, "Memory not found");
        });
    });
});
describe("memory_delete", () => {
    it("proposes a retirement and leaves the target active", async () => {
        await withDir(async (dir) => {
            await seed(dir, activeMemory("mem-aaaa0001", "To remove", "body"));
            const r = await run(tools.memory_delete, { id: "mem-aaaa0001", reason: "this is wrong now" }, dir);
            assert.match(r.title, /retirement proposed/);
            const staged = await listStagedProposals(dir);
            assert.equal(staged.length, 1);
            assert.equal(staged[0].intent, "retire");
            assert.equal(staged[0].id, "mem-aaaa0001");
            assert.equal(staged[0].retiredReason, "wrong");
            assert.equal(staged[0].body, "");
            assert.equal((await listActiveMemories(dir)).length, 1);
        });
    });
    it("reports an unknown id", async () => {
        await withDir(async (dir) => {
            assert.equal((await run(tools.memory_delete, { id: "mem-zzzz0009" }, dir)).title, "Memory not found");
        });
    });
});
describe("memory_read", () => {
    it("rejects broad and malformed requests before touching a store", async () => {
        let calls = 0;
        const t = createMemoryTools(PROJECT_ONLY, logger, async () => { calls++; throw new Error("unexpected resolution"); });
        const ids = ["mem-aaaa0001"];
        for (const input of [
            {}, { scope: "project" }, { query: "alpha" }, { query: "", ids }, { bogus: true, ids },
            { ids: [] }, { ids: "mem-aaaa0001" }, { ids: [...ids, "   "] }, { ids: [1] },
            { ids: [...ids, "mem-*"] }, { ids: ["../mem-aaaa0001"] }, { ids: ["mem-a"] },
            { ids: ["project:mem-aaaa0001"], scope: "global" }, { ids, include_retired: "true" },
            { include_pending: true }, { include_retired: true },
        ]) {
            const out = await run(t.memory_read, input, "/unused");
            assert.doesNotMatch(out.output, /### \[/);
            assert.ok(out.output.length);
        }
        assert.equal(calls, 0);
        assert.ok(!("query" in t.memory_read.args));
    });
    it("requires explicit IDs and explicit maintenance flags to view pending and historical records", async () => {
        await withDir(async (dir) => {
            await seed(dir, activeMemory("mem-aaaa0001", "Active one", "active body"));
            await run(tools.memory_propose, { title: "Pending", content: "pending body" }, dir);
            const pending = (await listStagedProposals(dir))[0];
            await run(tools.memory_delete, { id: "mem-aaaa0001" }, dir);
            await writeMemoryFile(retiredDir(dir), activeMemory("mem-arch0001", "History", "old body"));
            const ids = ["mem-aaaa0001", pending.id, "mem-arch0001"];
            const ordinary = await run(tools.memory_read, { ids }, dir);
            assert.match(ordinary.output, /active body/);
            assert.doesNotMatch(ordinary.output, /Pending|old body|pending body/);
            const review = await run(tools.memory_read, { ids: [pending.id], include_pending: true }, dir);
            assert.match(review.output, /not yet merged/);
            assert.match(review.output, /pending body/);
            assert.doesNotMatch(review.output, /active body|old body/);
            const retired = await run(tools.memory_read, { ids: ["mem-arch0001"], include_retired: true }, dir);
            assert.match(retired.output, /Retired memories/);
            assert.match(retired.output, /old body/);
            assert.doesNotMatch(retired.output, /pending body/);
        });
    });
    it("deduplicates by scope, preserves case, and returns exactly four selected bodies", async () => {
        await withDir(async (dir) => {
            const ids = ["mem-AbCd_001", "mem-bbbb0002", "mem-cccc0003", "mem-dddd0004"];
            await seed(dir, ...ids.map((id, n) => activeMemory(id, "Rule " + n, "body " + n)), activeMemory("mem-link0001", "Related", "See mem-AbCd_001"));
            const r = await run(tools.memory_read, {
                ids: [...ids, "  project:mem-AbCd_001  ", "mem-nope0000", "mem-AbCd_001"],
            }, dir);
            assert.match(r.output, /Active memories \(4\)/);
            assert.equal(r.output.match(/\[End project:/g)?.length, 4);
            for (const id of ids)
                assert.ok(r.output.includes("[End project:" + id + "]"));
            assert.doesNotMatch(r.output, /Related|See mem-/);
            assert.match(r.output, /mem-nope0000/);
            const lower = await run(tools.memory_read, { ids: ["mem-abcd_001"] }, dir);
            assert.doesNotMatch(lower.output, /body 0/);
            assert.match(lower.output, /未找到记忆/);
        });
    });
    it("uses local stores, preserves readable siblings on per-entry failure, and hides system errors", async () => {
        await withDir(async (dir) => {
            await seed(dir, activeMemory("mem-good0001", "Good", "available body"));
            await fs.mkdir(path.join(activeDir(dir), "mem-bad00001.md"));
            let local;
            const t = createMemoryTools(PROJECT_ONLY, logger, async (root, options) => {
                local = options?.localOnly;
                return { project: { scope: "project", root }, globalProblem: "disabled", globalPath: "", defaultScope: "project" };
            });
            const args = { ids: ["project:mem-good0001", "project:mem-bad00001"] };
            const out = await run(t.memory_read, args, dir);
            assert.equal(local, true);
            assert.match(out.output, /available body/);
            assert.match(out.output, /无法读取记忆 project:mem-bad00001/);
            assert.ok(!out.output.includes(dir));
            const failed = createMemoryTools(PROJECT_ONLY, logger, async () => { throw new Error(dir); });
            const r = await run(failed.memory_read, args, dir);
            assert.match(r.output, /无法读取/);
            assert.ok(!r.output.includes(dir));
        });
    });
    it("never follows a symlink or returns a different ID stored under the requested file name", async () => {
        await withDir(async (dir) => {
            await seed(dir, activeMemory("mem-secret01", "Different ID", "hidden content"));
            const file = (id) => path.join(activeDir(dir), id + ".md");
            await fs.copyFile(file("mem-secret01"), file("mem-aaaa0001"));
            await fs.symlink(file("mem-secret01"), file("mem-aaaa0002"));
            const r = await run(tools.memory_read, { ids: ["mem-aaaa0001", "mem-aaaa0002"] }, dir);
            assert.doesNotMatch(r.output, /hidden content|Different ID/);
        });
    });
});
describe("memory_review", () => {
    it("lists active, pending, and aging entries, read-only", async () => {
        await withDir(async (dir) => {
            await seed(dir, activeMemory("mem-aaaa0001", "Fresh", "f", "2026-11-01"), activeMemory("mem-bbbb0002", "Ancient", "a", "2020-01-01"));
            await run(tools.memory_propose, { title: "Pending", content: "p" }, dir);
            const r = await run(tools.memory_review, {}, dir);
            assert.match(r.output, /Active memories/);
            assert.match(r.output, /\[mem-aaaa0001\] Fresh/);
            assert.match(r.output, /Pending proposals — not yet merged/);
            assert.match(r.output, /Aging memories/);
            assert.match(r.output, /Ancient/);
        });
    });
    it("lists retired entries on request", async () => {
        await withDir(async (dir) => {
            await seed(dir, activeMemory("mem-aaaa0001", "Active", "a"));
            await run(tools.memory_delete, { id: "mem-aaaa0001", reason: "stale" }, dir);
            const r = await run(tools.memory_review, { include_retired: true }, dir);
            // nothing has actually moved to retired/ yet (it is a proposal)
            assert.match(r.output, /Retired memories/);
            assert.doesNotMatch(r.output, /Active \(retired\)/);
        });
    });
});
describe("memory_review shows the background audit", () => {
    it("reports an audit failure with the fix for a context-window error", async () => {
        await withDir(async (dir) => {
            await writeMemoryFile(activeDir(dir), { id: "mem-aaaa0001", title: "A", body: "a", proposedAt: "2026-01-01" });
            await writeMemoryFile(activeDir(dir), { id: "mem-bbbb0002", title: "B", body: "b", proposedAt: "2026-01-01" });
            await runAudit({
                directory: dir, config: DEFAULT_CONFIG, logger,
                call: async () => { throw new Error("This model's maximum context length is 65536 tokens"); },
            });
            const r = await run(tools.memory_review, {}, dir);
            assert.match(r.output, /## Background audit/);
            assert.match(r.output, /FAILED/);
            assert.match(r.output, /maximum context length/);
            assert.match(r.output, /auditBatchChars/);
        });
    });
    it("says the audit has not run yet in a fresh project", async () => {
        await withDir(async (dir) => {
            const r = await run(tools.memory_review, {}, dir);
            assert.match(r.output, /## Background audit\nNot run yet/);
        });
    });
});
describe("memory_review shows publishing status", () => {
    it("exposes a failed publish with its stored reason", async () => {
        await withDir(async (dir) => {
            await recordPublishFailure(dir, "gh: not authenticated");
            const r = await run(tools.memory_review, {}, dir);
            assert.match(r.output, /### Publishing/);
            assert.match(r.output, /Last publish: .* — FAILED/);
            assert.match(r.output, /not authenticated/);
            assert.match(r.output, /did not open a pull request for every proposal/);
            assert.match(r.output, /memory_publish/);
        });
    });
    it("says no publish has been recorded for the store yet", async () => {
        await withDir(async (dir) => {
            const r = await run(tools.memory_review, {}, dir);
            assert.match(r.output, /### Publishing\nNo publish recorded yet for this store\./);
        });
    });
});
// ─── Global + project stores ─────────────────────────────────────────────────
//
// Every test here builds its own tools bound to a temporary global store, so
// the machine's real one is never read or written.
function globalTools(globalDir) {
    return createMemoryTools({ ...DEFAULT_CONFIG, globalMemoryPath: globalDir, defaultScope: "global" }, logger);
}
/** A configured global path that deliberately does not exist. */
const MISSING_GLOBAL = path.join(os.tmpdir(), "mem-tools-no-global-store");
describe("scope routing", () => {
    it("defaults to the global store when it is available", async () => {
        await withDir(async (projectDir) => {
            await withDir(async (globalDir) => {
                const t = globalTools(globalDir);
                const r = await run(t.memory_propose, { title: "Portable rule", content: "body" }, projectDir);
                assert.match(r.output, /global store/);
                assert.equal((await listStagedProposals(globalDir)).length, 1);
                assert.equal((await listStagedProposals(projectDir)).length, 0);
            });
        });
    });
    it("writes to the project store when asked explicitly", async () => {
        await withDir(async (projectDir) => {
            await withDir(async (globalDir) => {
                const t = globalTools(globalDir);
                const r = await run(t.memory_propose, { title: "Repo rule", content: "body", scope: "project" }, projectDir);
                assert.match(r.output, /project store/);
                assert.equal((await listStagedProposals(globalDir)).length, 0);
                assert.equal((await listStagedProposals(projectDir)).length, 1);
            });
        });
    });
    it("refuses scope=global with a path and a next step when the store is missing", async () => {
        await withDir(async (dir) => {
            const t = createMemoryTools({ ...DEFAULT_CONFIG, globalMemoryPath: MISSING_GLOBAL, defaultScope: "global" }, logger);
            // An omitted scope falls back to project rather than failing.
            const fallback = await run(t.memory_propose, { title: "Falls back", content: "body" }, dir);
            assert.match(fallback.output, /project store/);
            const r = await run(t.memory_propose, { title: "Global attempt", content: "body", scope: "global" }, dir);
            assert.equal(r.title, "Memory not proposed");
            assert.match(r.output, /not configured/);
            assert.ok(r.output.includes(MISSING_GLOBAL));
            assert.match(r.output, /scope "project"/);
        });
    });
    it("finds an entry in the global store for update and delete", async () => {
        await withDir(async (projectDir) => {
            await withDir(async (globalDir) => {
                await seed(globalDir, activeMemory("mem-gggg0001", "Global old", "old body"));
                const t = globalTools(globalDir);
                const updated = await run(t.memory_update, { id: "mem-gggg0001", content: "new body" }, projectDir);
                assert.match(updated.title, /Memory update proposed/);
                const stagedGlobal = await listStagedProposals(globalDir);
                assert.equal(stagedGlobal.length, 1);
                assert.deepEqual(stagedGlobal[0].supersedes, ["mem-gggg0001"]);
                assert.equal((await listStagedProposals(projectDir)).length, 0);
                const deleted = await run(t.memory_delete, { id: "mem-gggg0001", reason: "stale" }, projectDir);
                assert.match(deleted.title, /retirement proposed/);
                assert.equal((await listStagedProposals(globalDir)).length, 2);
            });
        });
    });
    it("refuses a duplicate that already exists in the other store", async () => {
        await withDir(async (projectDir) => {
            await withDir(async (globalDir) => {
                await seed(globalDir, activeMemory("mem-gggg0001", "Use int for money", "cents"));
                const t = globalTools(globalDir);
                const r = await run(t.memory_propose, { title: "Use int for money", content: "different", scope: "project" }, projectDir);
                assert.equal(r.title, "Memory not proposed");
                assert.match(r.output, /global store \(mem-gggg0001\)/);
                assert.equal((await listStagedProposals(projectDir)).length, 0);
            });
        });
    });
    it("refuses a replacement whose target lives in another store", async () => {
        await withDir(async (projectDir) => {
            await withDir(async (globalDir) => {
                await seed(globalDir, activeMemory("mem-gggg0001", "Global rule", "body"));
                const t = globalTools(globalDir);
                const r = await run(t.memory_propose, { title: "Project replacement", content: "body", scope: "project", supersedes: ["mem-gggg0001"] }, projectDir);
                assert.equal(r.title, "Memory not proposed");
                assert.match(r.output, /another store|global store/);
                assert.equal((await listStagedProposals(projectDir)).length, 0);
            });
        });
    });
    it("disambiguates identical IDs and does not cross-join two stores in a mixed batch", async () => {
        await withDir(async (project) => withDir(async (global) => {
            for (const [dir, label] of [[project, "project"], [global, "global"]]) {
                await seed(dir, activeMemory("mem-same0001", "First", label + " first"), activeMemory("mem-same0002", "Second", label + " second"));
            }
            const t = globalTools(global);
            const ambiguous = await run(t.memory_read, { ids: ["mem-same0001"] }, project);
            assert.doesNotMatch(ambiguous.output, / first/);
            assert.match(ambiguous.output, /指定来源/);
            const mixed = await run(t.memory_read, { ids: ["global:mem-same0001", "project:mem-same0002"] }, project);
            assert.match(mixed.output, /global first/);
            assert.match(mixed.output, /project second/);
            assert.doesNotMatch(mixed.output, /project first|global second/);
            const both = await run(t.memory_read, { ids: ["global:mem-same0001", "project:mem-same0001"] }, project);
            assert.match(both.output, /global first/);
            assert.match(both.output, /project first/);
        }));
    });
    it("shows both stores in memory_read and names where each entry lives", async () => {
        await withDir(async (projectDir) => {
            await withDir(async (globalDir) => {
                await seed(projectDir, activeMemory("mem-pppp0001", "Project fact", "p"));
                await seed(globalDir, activeMemory("mem-gggg0001", "Global fact", "g"));
                const t = globalTools(globalDir);
                const out = await run(t.memory_read, { ids: ["project:mem-pppp0001", "global:mem-gggg0001"] }, projectDir);
                assert.match(out.output, /## Global store/);
                assert.match(out.output, /Global fact/);
                assert.match(out.output, /## Project store/);
                assert.match(out.output, /Project fact/);
            });
        });
    });
});
//# sourceMappingURL=tools.test.js.map