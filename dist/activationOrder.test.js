import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { computeActivationOrder } from "./activationOrder.js";
import { runSessionStartHook } from "./hook.js";
import { defaultGitRun as git, resetProjectStoreCache, storeActivationOrder, } from "./projectStore.js";
import { activeDir, retiredDir, writeMemoryFile, writeProposal } from "./storage.js";
import { resolveGlobalOnlyStore, resolveStores } from "./stores.js";
import { loadPromptBlock } from "./summary.js";
import { DEFAULT_CONFIG } from "./types.js";
const A = "mem-aaaaaaaa";
const B = "mem-bbbbbbbb";
const C = "mem-cccccccc";
const D = "mem-dddddddd";
const E = "mem-eeeeeeee";
async function scratch(run) {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "mem-order-"));
    const repo = path.join(tmp, "main");
    try {
        await git(["init", "-q", "-b", "main", repo], tmp);
        await git(["config", "user.name", "Fixture"], repo);
        await git(["config", "user.email", "fixture@example.invalid"], repo);
        await run(tmp, repo);
    }
    finally {
        resetProjectStoreCache();
        await fs.rm(tmp, { recursive: true, force: true });
    }
}
async function commit(repo, ...ids) {
    for (const id of ids) {
        await writeMemoryFile(activeDir(repo), {
            id, title: "Rule " + id, body: "PRIVATE BODY",
            ...(id === B ? {} : { proposedAt: "2000-01-01", approvedAt: "2000-01-01" }),
        });
    }
    if (ids.length)
        await git(["add", "--", ...ids.map(id => path.join(activeDir(repo), id + ".md"))], repo);
    await git(["commit", "-qm", "fixture"], repo);
    return git(["rev-parse", "HEAD"], repo);
}
async function retire(repo, id) {
    await fs.mkdir(retiredDir(repo), { recursive: true });
    await git(["mv", path.join(activeDir(repo), id + ".md"), path.join(retiredDir(repo), id + ".md")], repo);
}
async function delayedMerge(repo) {
    await commit(repo, B);
    await git(["checkout", "-qb", "early"], repo);
    await commit(repo, C);
    await commit(repo, A);
    await git(["checkout", "-q", "main"], repo);
    await commit(repo, D);
    await git(["merge", "--no-ff", "-qm", "late approval", "early"], repo);
}
async function prompts(stores) {
    const hook = await runSessionStartHook("{}", {
        resolveStoresLocal: async () => stores,
        spawnRefresh: () => undefined,
    });
    assert.ok("injectSteps" in hook);
    return [await loadPromptBlock(stores, 10000, 0.7), hook.injectSteps[0].systemMessage.systemMessage];
}
describe("activation order in Git stores", () => {
    it("uses first-parent merges, ID ties and incremental history, including removals and re-activation", async () => {
        await scratch(async (_tmp, repo) => {
            await delayedMerge(repo);
            const first = await computeActivationOrder(repo, await git(["rev-parse", "HEAD"], repo), undefined, git);
            assert.deepEqual(first.ids, [B, D, A, C]);
            await retire(repo, B);
            await commit(repo, E);
            const tip = await commit(repo, B);
            const logs = [];
            const next = await computeActivationOrder(repo, tip, first, async (args, cwd) => {
                if (args[0] === "log")
                    logs.push(args);
                return git(args, cwd);
            });
            assert.equal(logs.length, 1);
            assert.ok(logs[0].includes(first.tip + ".." + tip));
            assert.deepEqual(next.ids, [D, A, C, E, B]);
            assert.deepEqual(next, await computeActivationOrder(repo, tip, undefined, git));
            // Switching the default branch to a history where the cached tip is a
            // side parent must not reuse that branch's ordering.
            await git(["checkout", "-qb", "alternative", "early"], repo);
            await git(["merge", "--no-ff", "-qm", "other direction", "main"], repo);
            const switched = await computeActivationOrder(repo, await git(["rev-parse", "HEAD"], repo), next, git);
            assert.deepEqual(switched.ids, [B, C, A, D, E]);
        });
    });
    it("reuses isolated local ranks in both hosts after restart and rebuilds them on a fresh clone", async () => {
        await scratch(async (tmp, repo) => {
            await delayedMerge(repo);
            const global = path.join(tmp, "global");
            await git(["init", "-q", "-b", "main", global], tmp);
            await git(["config", "user.name", "Fixture"], global);
            await git(["config", "user.email", "fixture@example.invalid"], global);
            await commit(global, E);
            await commit(global, A);
            const home = path.join(tmp, "home");
            const config = { ...DEFAULT_CONFIG, globalMemoryPath: global };
            const stores = await resolveStores(repo, config, { home });
            assert.deepEqual(await storeActivationOrder(stores.global.access), [E, A]);
            assert.deepEqual(await storeActivationOrder(stores.project.access), [B, D, A, C]);
            await writeProposal(stores.project.root, { id: "mem-staged01", title: "PENDING", body: "PRIVATE" });
            await writeMemoryFile(activeDir(repo), { id: "mem-dirty001", title: "DEVELOPER", body: "PRIVATE" });
            const first = await prompts(stores);
            for (const text of first) {
                assert.deepEqual([...text.matchAll(/^\[(mem-\w{8})\] Rule /gm)].map(m => m[1]), [E, A, B, D, A, C]);
                assert.doesNotMatch(text, /PRIVATE BODY|PENDING|DEVELOPER/);
            }
            resetProjectStoreCache();
            const commands = [];
            const localGit = async (args, cwd) => {
                commands.push(args[0]);
                return git(args, cwd);
            };
            const restarted = await resolveStores(repo, config, { home, localOnly: true, project: { git: localGit } });
            assert.deepEqual(await prompts(restarted), first);
            assert.ok(commands.every(c => !["log", "rev-list", "fetch", "ls-remote"].includes(c)));
            const clone = path.join(tmp, "clone");
            const globalClone = path.join(tmp, "global-clone");
            await git(["clone", "-q", repo, clone], tmp);
            await git(["clone", "-q", global, globalClone], tmp);
            const fresh = await resolveStores(clone, { ...config, globalMemoryPath: globalClone }, { home: path.join(tmp, "new") });
            assert.deepEqual(await prompts(fresh), first);
            await retire(repo, D);
            await commit(repo, "mem-00000000");
            await retire(global, E);
            await commit(global);
            const updated = await resolveStores(repo, config, { home, project: { forceRefresh: true } });
            for (const text of await prompts(updated)) {
                assert.deepEqual([...text.matchAll(/^\[(mem-\w{8})\] Rule /gm)].map(m => m[1]), [A, B, A, C, "mem-00000000"]);
                assert.doesNotMatch(text, /PRIVATE BODY|PENDING|DEVELOPER/);
            }
        });
    });
    it("falls back without failing a session when history is shallow or unreadable", async () => {
        await scratch(async (tmp, repo) => {
            await commit(repo, D);
            await commit(repo, A);
            const home = path.join(tmp, "home");
            const config = { ...DEFAULT_CONFIG, globalMemoryEnabled: false };
            const shallow = path.join(tmp, "shallow");
            await git(["clone", "-q", "--depth=1", "file://" + repo, shallow], tmp);
            const brokenGit = async (args, cwd) => {
                if (args[0] === "log")
                    throw new Error("PRIVATE HISTORY");
                return git(args, cwd);
            };
            for (const stores of [
                await resolveStores(shallow, config, { home }),
                await resolveStores(repo, config, { home, project: { git: brokenGit } }),
            ]) {
                assert.equal(stores.projectProblem, undefined);
                assert.equal(await storeActivationOrder(stores.project.access), undefined);
                for (const text of await prompts(stores)) {
                    assert.ok(text.indexOf(A) >= 0 && text.indexOf(A) < text.indexOf(D));
                    assert.doesNotMatch(text, /PRIVATE HISTORY/);
                }
            }
        });
    });
    it("keeps prompts readable during a history walk and discards a late result for a previous revision", async () => {
        await scratch(async (home, repo) => {
            await commit(repo, D);
            await commit(repo, B);
            const config = { ...DEFAULT_CONFIG, globalMemoryPath: repo };
            let resume;
            let started;
            const pause = new Promise(resolve => { resume = resolve; });
            const walking = new Promise(resolve => { started = resolve; });
            const slowGit = async (args, cwd) => {
                if (args[0] === "log") {
                    started();
                    await pause;
                }
                return git(args, cwd);
            };
            const refresh = resolveGlobalOnlyStore(config, { home, global: { git: slowGit } });
            try {
                await walking;
                const local = await resolveGlobalOnlyStore(config, { home, localOnly: true });
                for (const text of await prompts(local)) {
                    assert.ok(text.includes(B) && text.includes(D));
                }
                await retire(repo, D);
                await commit(repo, A);
            }
            finally {
                resume();
            }
            const stale = await refresh;
            assert.equal(await storeActivationOrder(stale.global.access), undefined);
            const current = await resolveGlobalOnlyStore(config, { home, global: { forceRefresh: true } });
            assert.deepEqual(await storeActivationOrder(current.global.access), [B, A]);
            for (const text of await prompts(current)) {
                assert.ok(!text.includes(D) && text.indexOf(B) >= 0 && text.indexOf(B) < text.indexOf(A));
            }
        });
    });
});
//# sourceMappingURL=activationOrder.test.js.map