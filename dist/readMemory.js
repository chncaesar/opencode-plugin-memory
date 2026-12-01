import { listActiveMemories, listRetiredMemories, listStagedProposals } from "./storage.js";
import { availableStores, globalProblemToolMessage, projectProblemToolMessage, StoreAccessError, withStoreAccess, } from "./stores.js";
function formatMemory(m) {
    const tags = m.tags && m.tags.length > 0 ? ` [${m.tags.join(", ")}]` : "";
    const lines = [`### [${m.id}]${tags} ${m.title}`];
    const meta = [m.approvedAt ? `approved ${m.approvedAt}` : ""].filter(Boolean);
    if (meta.length)
        lines.push(meta.join(" | "));
    lines.push(m.body, "");
    return lines;
}
async function withStoreLeases(targets, fn) {
    const run = targets.reduceRight((next, store) => () => withStoreAccess(store, next), fn);
    return run();
}
/**
 * Shared `memory_read` implementation used by both OpenCode's tool and the
 * standalone Antigravity read-only MCP server.
 */
export async function readMemories(stores, opts = {}) {
    const includeRetired = opts.includeRetired ?? false;
    const includeStaged = opts.includeStaged ?? true;
    const readOnly = opts.readOnly ?? false;
    const scopeFilter = opts.scope;
    const targets = availableStores(stores).filter((s) => !scopeFilter || s.scope === scopeFilter);
    try {
        return await withStoreLeases(targets, async () => {
            const q = opts.query?.trim().toLowerCase();
            const idSet = opts.ids && opts.ids.length > 0
                ? new Set(opts.ids.map((id) => id.trim()).filter(Boolean))
                : null;
            const matches = (m) => {
                if (idSet && !idSet.has(m.id))
                    return false;
                if (!q)
                    return true;
                return (m.id.toLowerCase().includes(q) ||
                    m.title.toLowerCase().includes(q) ||
                    m.body.toLowerCase().includes(q) ||
                    (m.tags ?? []).some((t) => t.toLowerCase().includes(q)));
            };
            const sections = [];
            const foundIds = new Set();
            let totalActive = 0;
            let totalStaged = 0;
            for (const store of targets) {
                const label = store.scope === "global" ? "Global" : "Project";
                const active = (await listActiveMemories(store.root)).filter(matches);
                const staged = includeStaged ? (await listStagedProposals(store.root)).filter(matches) : [];
                const retired = includeRetired ? (await listRetiredMemories(store.root)).filter(matches) : [];
                for (const m of active)
                    foundIds.add(m.id);
                for (const m of staged)
                    foundIds.add(m.id);
                for (const m of retired)
                    foundIds.add(m.id);
                totalActive += active.length;
                totalStaged += staged.length;
                if (active.length === 0 && staged.length === 0 && retired.length === 0)
                    continue;
                const lines = [`## ${label} store`, ""];
                lines.push(`Active memories (${active.length}):`, "");
                for (const m of active)
                    lines.push(...formatMemory(m));
                if (includeStaged) {
                    lines.push(`Pending proposals — not yet merged (${staged.length}):`, "");
                    for (const m of staged) {
                        const kind = m.intent === "retire" ? "retire" : "propose";
                        lines.push(`### [${m.id}] ${m.title} (${kind})`);
                        if (m.intent === "retire") {
                            lines.push(`Retirement proposal (reason: ${m.retiredReason ?? "stale"}) — no body.`);
                        }
                        else if (m.body) {
                            lines.push(m.body);
                        }
                        lines.push("");
                    }
                }
                if (includeRetired) {
                    lines.push(`Retired memories (${retired.length}):`, "");
                    for (const m of retired) {
                        const meta = [
                            m.retiredAt ? `retired ${m.retiredAt}` : "",
                            m.retiredReason ? `reason: ${m.retiredReason}` : "",
                            m.supersededBy ? `superseded by ${m.supersededBy}` : "",
                        ].filter(Boolean);
                        lines.push(`### [${m.id}] ${m.title}`);
                        if (meta.length)
                            lines.push(meta.join(" | "));
                        lines.push(m.body, "");
                    }
                }
                sections.push(lines.join("\n"));
            }
            const availabilityNotes = [];
            if ((!scopeFilter || scopeFilter === "global") && !stores.global && stores.globalProblem !== "disabled") {
                availabilityNotes.push(`Global store: unavailable. ${globalProblemToolMessage(stores.globalProblem ?? "missing", stores.globalPath)}`);
            }
            if ((!scopeFilter || scopeFilter === "project") && stores.projectProblem) {
                const projectMsg = projectProblemToolMessage(stores.projectProblem, stores.project.root);
                availabilityNotes.push(`Project store: unavailable. ${projectMsg}`);
            }
            const missingIds = idSet ? [...idSet].filter((id) => !foundIds.has(id)) : [];
            if (sections.length === 0) {
                let msg;
                if (idSet && idSet.size > 0) {
                    msg = `No memories found for ID${missingIds.length === 1 ? "" : "s"}: ${missingIds.join(", ")}.`;
                }
                else if (q) {
                    msg = `No memories matching "${opts.query}" in the available stores.`;
                }
                else if (readOnly) {
                    msg = "No active memories in the available stores.";
                }
                else {
                    msg = "No active memories in the available stores. Use memory_propose to propose knowledge.";
                }
                return { title: "Memory read", output: [msg, ...availabilityNotes].join("\n\n") };
            }
            const header = [];
            for (const note of availabilityNotes)
                header.push(note, "");
            if (missingIds.length > 0) {
                header.push(`Not found: ${missingIds.join(", ")}.`, "");
            }
            return {
                title: `Memory read (${totalActive}${totalStaged ? ` + ${totalStaged} pending` : ""})`,
                output: [...header, ...sections].join("\n\n"),
            };
        });
    }
    catch (err) {
        if (err instanceof StoreAccessError) {
            return { title: "Project memory busy", output: err.message, isError: true };
        }
        throw err;
    }
}
//# sourceMappingURL=readMemory.js.map