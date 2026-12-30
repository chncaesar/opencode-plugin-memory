import type { GitRun } from "./projectStore.js";
/** A refresh hint only. The current active files always decide membership and titles. */
type Order = {
    tip: string;
    ids: string[];
};
export declare function readActivationOrder(file: string): Promise<Order | undefined>;
/** Publish only the latest snapshot, outside both checkouts, under the store lease. */
export declare function writeActivationOrder(file: string, order: Order): Promise<void>;
/**
 * Follow the default branch's own sequence of trees. A side branch can contain
 * several commits written long before they become visible in one merge. Only
 * changes against the first parent count, including removals and re-additions.
 * No author data, dates, commit messages or blob contents are requested.
 */
export declare function computeActivationOrder(root: string, tip: string, previous: Order | undefined, git: GitRun): Promise<Order>;
export {};
//# sourceMappingURL=activationOrder.d.ts.map