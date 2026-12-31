import path from "node:path";
import { activeDir, isMemoryId, readMemoryFileNoFollow, retiredDir, stagingDir } from "./storage.js";
import { availableStores, INTERACTIVE_LOCK_WAIT_MS, StoreAccessError, withStoreAccess } from "./stores.js";
export const READ_DESCRIPTION = "Read one or more exact memory IDs in one call. Returns full entries grouped by store. Only active entries are current evidence.";
export const IDS_DESCRIPTION = "Use IDs from the index, preferably global:mem-XXXXXXXX or project:mem-XXXXXXXX. Mix both stores in one list. Bare IDs must be unambiguous.";
export const SCOPE_DESCRIPTION = "Optionally restrict the entire list to one store.";
export const HISTORY_DESCRIPTION = "Only for explicit history checks, also return retired entries for the requested IDs.";
function invalid(output) {
    return { title: "Memory read", output, isError: true };
}
// The MCP server and direct tool calls also reach this boundary without Zod.
// Validate the entire request before resolving any store. Never broaden a bad selection.
function parseRequest(raw, opts) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
        return invalid("请从目录选择完整的记忆编号。");
    const args = raw;
    const allowed = ["ids", "scope", "include_retired"];
    if (!opts.readOnly)
        allowed.push("include_pending");
    if (Object.keys(args).some(k => !allowed.includes(k)))
        return invalid("不支持此读取方式，请按目录中的完整编号读取。");
    const { ids, scope, include_pending, include_retired } = args;
    if (!Array.isArray(ids) || ids.length === 0)
        return invalid("请选择至少一个完整的记忆编号。");
    if (scope !== undefined && scope !== "global" && scope !== "project")
        return invalid("请选择全局或当前项目。");
    if ([include_pending, include_retired].some(v => v !== undefined && typeof v !== "boolean")) {
        return invalid("请明确是否查看历史或待批记录。");
    }
    const selections = [];
    for (const entry of ids) {
        if (typeof entry !== "string")
            return invalid("记忆编号无效，请从目录重新选择。");
        const text = entry.trim();
        const source = text.startsWith("global:") ? "global" : text.startsWith("project:") ? "project" : undefined;
        const id = source ? text.slice(source.length + 1) : text;
        if (!isMemoryId(id))
            return invalid("记忆编号不完整，请使用目录中的完整编号并保留大小写。");
        if (scope && source && scope !== source)
            return invalid("记忆来源冲突，请核对目录中的来源。");
        if (opts.globalOnly && (source ?? scope) === "project")
            return invalid("读取项目记忆需要当前工作目录（cwd）。");
        selections.push({ id, scope: source ?? scope ?? (opts.globalOnly ? "global" : undefined) });
    }
    return { selections, retired: include_retired === true, pending: include_pending === true };
}
async function readSelected(store, ids, request) {
    const entries = new Map();
    const failed = new Set();
    // Never scan unrelated files or follow a substituted entry outside its store.
    for (const id of ids) {
        const found = {};
        const load = async (dir, kind) => {
            const entry = await readMemoryFileNoFollow(path.join(dir, id + ".md"));
            if (entry?.id === id)
                found[kind] = entry;
        };
        try {
            await load(activeDir(store.root), "active");
            if (request.pending)
                await load(stagingDir(store.root), "pending");
            if (request.retired)
                await load(retiredDir(store.root), "retired");
            if (found.active || found.pending || found.retired)
                entries.set(id, found);
        }
        catch {
            failed.add(id);
        }
    }
    return { entries, failed };
}
function formatStore(scope, selected) {
    const lines = [scope === "global" ? "## Global store" : "## Project store"];
    const groups = { active: "Active memories", pending: "Pending proposals — not yet merged", retired: "Retired memories" };
    for (const state of ["active", "pending", "retired"]) {
        const items = [...selected.values()].flatMap(entry => entry[state] ?? []);
        if (!items.length)
            continue;
        lines.push("", `${groups[state]} (${items.length}):`, "");
        for (const m of items) {
            const tags = m.tags?.length ? ` [${m.tags.join(", ")}]` : "";
            lines.push(`### [${m.id}]${tags} ${m.title}`);
            if (state === "active" && m.approvedAt)
                lines.push(`approved ${m.approvedAt}`);
            if (state === "pending")
                lines.push(`Pending ${m.intent ?? "propose"}`);
            if (state === "retired" && m.retiredAt)
                lines.push(`retired ${m.retiredAt}`);
            if (m.retiredReason)
                lines.push(`reason: ${m.retiredReason}`);
            if (m.supersededBy)
                lines.push(`superseded by ${m.supersededBy}`);
            if (state !== "pending" || m.intent !== "retire")
                lines.push(m.body);
            lines.push(`[End ${scope}:${m.id}]`, "");
        }
    }
    return lines.join("\n");
}
/** Resolve only after validation. One short lease per selected store, in parallel. */
export async function readMemories(resolve, raw, opts = {}) {
    const request = parseRequest(raw, opts);
    if ("output" in request)
        return request;
    let stores;
    try {
        stores = await resolve();
    }
    catch {
        return invalid("暂时无法读取记忆，请检查当前项目和记忆库。");
    }
    const notes = [];
    const sources = availableStores(stores);
    const scopes = ["global", "project"];
    const access = { lockWaitMs: opts.lockWaitMs ?? INTERACTIVE_LOCK_WAIT_MS };
    const results = await Promise.all(scopes.map(async (scope) => {
        const ids = new Set(request.selections.filter(s => !s.scope || s.scope === scope).map(s => s.id));
        if (!ids.size)
            return;
        const label = scope === "global" ? "Global" : "Project";
        const store = sources.find(s => s.scope === scope);
        if (!store) {
            if (scope === "global" && stores.globalProblem === "disabled" && !request.selections.some(s => s.scope === scope))
                return;
            return { note: `${label} store: unavailable. 当前无法读取该记忆库。` };
        }
        try {
            const result = await withStoreAccess(store, () => readSelected(store, ids, request), access);
            return { scope, ...result, selected: new Map() };
        }
        catch (err) {
            return { note: err instanceof StoreAccessError
                    ? `${label} store: busy. 记忆库正在刷新，请稍后重试。`
                    : `${label} store: unavailable. 读取失败，请检查记忆库。` };
        }
    }));
    const readable = results.filter(r => r !== undefined && "entries" in r);
    for (const res of results)
        if (res?.note)
            notes.push(res.note);
    const missing = new Set();
    for (const { scope, id } of request.selections) {
        const candidates = readable.filter(r => !scope || r.scope === scope);
        const hits = candidates.filter(r => r.entries.has(id));
        if (candidates.some(r => r.failed.has(id))) {
            missing.add(`无法读取记忆 ${scope ? scope + ":" : ""}${id}，请检查该条目。`);
        }
        else if (!scope && notes.length && hits.length) {
            missing.add(`无法核实编号 ${id} 的唯一来源，请指定记忆库。`);
        }
        else if (hits.length > 1) {
            missing.add(`编号 ${id} 在两个库中重复，请指定来源。`);
        }
        else if (hits.length === 1) {
            const hit = hits[0];
            hit.selected.set(id, hit.entries.get(id));
        }
        else if (candidates.length && (scope || !notes.length)) {
            missing.add(`未找到记忆：${scope ? scope + ":" : ""}${id}。`);
        }
    }
    const sections = readable.filter(r => r.selected.size).map(r => formatStore(r.scope, r.selected));
    const output = [...notes, ...missing, ...sections].join("\n\n");
    if (!sections.length && notes.length)
        return invalid(output);
    return { title: "Memory read", output };
}
//# sourceMappingURL=readMemory.js.map