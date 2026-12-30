import crypto from "node:crypto";
import fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { activeDir, isMemoryId } from "./storage.js";
const commitId = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const directory = activeDir("").split(path.sep).join("/") + "/";
export async function readActivationOrder(file) {
    try {
        const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
            if (!(await handle.stat()).isFile())
                return undefined;
            const { tip, ids } = JSON.parse(await handle.readFile("utf8"));
            if (typeof tip !== "string" || !commitId.test(tip) || !Array.isArray(ids))
                return undefined;
            if (!ids.every((id) => typeof id === "string" && isMemoryId(id)) || new Set(ids).size !== ids.length) {
                return undefined;
            }
            return { tip, ids };
        }
        finally {
            await handle.close();
        }
    }
    catch {
        return undefined;
    }
}
/** Publish only the latest snapshot, outside both checkouts, under the store lease. */
export async function writeActivationOrder(file, order) {
    const tmp = `${file}.${crypto.randomUUID()}.tmp`;
    try {
        await fs.writeFile(tmp, JSON.stringify(order), { flag: "wx", mode: 0o600 });
        await fs.rename(tmp, file);
    }
    finally {
        await fs.rm(tmp, { force: true }).catch(() => undefined);
    }
}
/**
 * Follow the default branch's own sequence of trees. A side branch can contain
 * several commits written long before they become visible in one merge. Only
 * changes against the first parent count, including removals and re-additions.
 * No author data, dates, commit messages or blob contents are requested.
 */
export async function computeActivationOrder(root, tip, previous, git) {
    if (!commitId.test(tip))
        throw new Error("Invalid store revision");
    // A shallow boundary looks like a root commit adding every file at once.
    // Do not persist that approximation: a later full fetch can restore order.
    if (await git(["rev-parse", "--is-shallow-repository"], root) !== "false") {
        throw new Error("Incomplete store history");
    }
    let base;
    if (previous) {
        // An ancestor through a side parent is insufficient after a branch switch.
        // Check where the first-parent walk stopped before reusing any old ranks.
        const chain = await git(["rev-list", "--first-parent", "--parents", `${previous.tip}..${tip}`], root)
            .catch(() => "");
        if (chain.split("\n").at(-1)?.split(" ")[1] === previous.tip)
            base = previous;
    }
    const changes = await git([
        "log", "--first-parent", "--diff-merges=first-parent", "--root", "--reverse",
        "--no-renames", "--no-ext-diff", "--no-textconv", "--no-show-signature", "--no-color",
        "--format=%H", "--name-status", "--diff-filter=AD",
        base ? `${base.tip}..${tip}` : tip, "--", directory,
    ], root);
    const ids = new Set(base?.ids);
    for (const commit of changes.split(/^[0-9a-f]{40,64}$/m)) {
        const additions = [];
        for (const line of commit.split("\n")) {
            const [status, file] = line.split("\t");
            if (!file?.startsWith(directory) || !file.endsWith(".md"))
                continue;
            const id = file.slice(directory.length, -3);
            if (!isMemoryId(id))
                continue;
            if (status === "D")
                ids.delete(id);
            if (status === "A")
                additions.push(id);
        }
        // Git's diff order can be customized independently on each machine.
        for (const id of additions.sort())
            ids.add(id);
    }
    return { tip, ids: [...ids] };
}
//# sourceMappingURL=activationOrder.js.map