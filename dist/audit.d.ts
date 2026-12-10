import type { AuditProvider, Memory, PluginConfig, RetiredReason } from "./types.js";
import type { Logger } from "./logging.js";
export declare const AUDIT_SYSTEM_PROMPT: string;
export declare function buildAuditPrompt(memories: Memory[]): string;
/**
 * Order entries so related ones sit next to each other (greedy nearest
 * neighbour on title/tag/body similarity, starting from the lowest id). Pure and
 * deterministic, so repeated audits of the same store batch it the same way.
 */
export declare function orderBySimilarity(memories: Memory[]): Memory[];
/**
 * Split entries into batches of at most `maxChars` prompt characters. A store
 * that fits is returned as one batch unchanged. Otherwise entries are ordered by
 * similarity, filled greedily, and each batch repeats the last `overlap` entries
 * of the previous one. An entry larger than the budget gets a batch of its own.
 * Pairs that land in different batches can still be missed; ordering and overlap
 * make that unlikely, not impossible.
 */
export declare function splitIntoBatches(memories: Memory[], maxChars: number, overlap?: number): Memory[][];
export type AuditFinding = {
    relation: "duplicate" | "refinement" | "contradiction";
    /** ID of the active memory the audit proposes retiring. */
    retire: string;
    /** For a refinement, the broader active memory that subsumes the retired one. */
    supersededBy?: string;
    reason: string;
};
/**
 * Turn a model reply into validated findings. Anything malformed or referring
 * to unknown IDs is dropped. Returns null when the reply is not a usable audit
 * result at all (so the caller can treat it as a failed run).
 */
export declare function parseAuditResponse(text: string, active: Memory[]): AuditFinding[] | null;
/** Map a finding relation onto the fixed retirement vocabulary. */
export declare function relationToReason(relation: AuditFinding["relation"]): RetiredReason;
/** Stable hash of the active memories' text (order-independent). */
export declare function activeHash(memories: Memory[]): string;
/** Sends system + user text to a model and returns the reply text. Throws on failure. */
export type ModelCall = (system: string, prompt: string) => Promise<string>;
/**
 * The previous model request has not settled yet, so starting another would
 * overlap it — a timed-out request whose host keeps running after the abort.
 * This is the single-flight guard speaking, not the provider: callers must treat
 * it as "wait and retry", never as a failed audit.
 */
export declare class AuditBusyError extends Error {
    constructor();
}
/**
 * Serialize model calls through one channel.
 *
 * The global and project audits run on independent schedulers, so both can
 * reach the same `ModelCall` at the same moment. Untreated, the second call
 * meets the single-flight guard and the store it belongs to records a provider
 * failure it never had — a warning that then follows the user around. Queueing
 * turns that race into a wait instead.
 *
 * The queue is a promise chain that never rejects, so a failed or timed-out call
 * releases the next one rather than wedging the channel.
 */
export declare function serializeModelCall(call: ModelCall): ModelCall;
export type AuditOutcome = "disabled" | "skipped-unchanged" | "skipped-interval" | "skipped-too-few"
/** Another model request is still unsettled; this run did not start. Not a failure. */
 | "skipped-busy" | "discarded-changed" | "failed" | "done";
export type AuditDeps = {
    directory: string;
    config: PluginConfig;
    logger: Logger;
    call: ModelCall;
    /**
     * Cross-process access wrapper for this store's filesystem phases. Snapshot
     * and proposal writes run inside it; the model call runs outside it. Defaults
     * to running directly (global / plain-directory stores).
     */
    withAccess?: <T>(fn: () => Promise<T>) => Promise<T>;
    /** Show a short message to the user (e.g. a TUI toast). Called when a failure is new, never repeated for the same error. */
    notify?: (message: string) => Promise<void> | void;
    now?: () => Date;
    /** Bypass the minimum interval (explicit refresh). Unchanged entries are still skipped. */
    force?: boolean;
};
/**
 * Run one audit if the guards allow it. Never throws. Guards, in order:
 * enabled, at least two active entries, entries changed
 * since the last completed audit, minimum interval since the last attempt.
 *
 * On success, each finding becomes an `intent: retire` staging proposal (with
 * `superseded_by` for refinements) so the bot can open a PR for it.
 */
export declare function runAudit(deps: AuditDeps): Promise<AuditOutcome>;
/** Does a model/transport error message look like the prompt was too large for the model? */
export declare function looksLikeContextOverflow(message: string): boolean;
/** What the user can do about a failure, or null when there is no specific advice. */
export declare function auditFailureHint(message: string, config: PluginConfig): string | null;
/** Does an error look like a rejected or unusable credential (not a quota or context problem)? */
export declare function looksLikeCredentialProblem(message: string): boolean;
/**
 * A short warning for the system prompt when the last audit failed, or null.
 * This reaches the user on every host (OpenCode 2.x has no plugin toast), through
 * the model, until a later audit succeeds.
 */
export declare function auditWarning(directory: string, config: PluginConfig): Promise<string | null>;
/** Lines for `memory_review`: how the background audit last went. */
export declare function describeAuditStatus(directory: string, config: PluginConfig): Promise<string[]>;
/** The slice of the OpenCode SDK client the audit uses. */
export type AuditClient = {
    session: {
        create(options: {
            body?: {
                title?: string;
            };
            query?: {
                directory?: string;
            };
        }): Promise<{
            data?: {
                id: string;
            } | undefined;
            error?: unknown;
        }>;
        prompt(options: {
            path: {
                id: string;
            };
            query?: {
                directory?: string;
            };
            body: {
                agent?: string;
                system?: string;
                parts: Array<{
                    type: "text";
                    text: string;
                }>;
            };
        }): Promise<{
            data?: {
                info?: {
                    error?: {
                        name?: string;
                        data?: {
                            message?: string;
                        };
                    };
                };
                parts: Array<{
                    type: string;
                    text?: string;
                }>;
            } | undefined;
            error?: unknown;
        }>;
        delete(options: {
            path: {
                id: string;
            };
            query?: {
                directory?: string;
            };
        }): Promise<unknown>;
    };
};
/**
 * Build a ModelCall that runs in a throwaway session under the restricted audit
 * agent. The session is registered in `auditSessions` (so event and
 * system-prompt hooks ignore it) and always deleted afterwards.
 */
export declare function createSdkModelCall(client: AuditClient, directory: string, auditSessions: Set<string>, agentName?: string): ModelCall;
/**
 * Resolve a value that may be a `{file:path}` or `{env:NAME}` reference. Plain
 * values are returned unchanged. An unresolvable reference throws, so a broken
 * key path fails the audit loudly instead of authenticating as nobody.
 */
export declare function resolveSecretValue(raw: string, home?: string): Promise<string>;
/** `<baseUrl>/chat/completions`, tolerating a base URL that already ends in it. */
export declare function chatCompletionsUrl(baseUrl: string): string;
/**
 * Scrub known secret values out of text that is about to be logged, persisted in
 * `audit-state.json` (and from there injected into the model's system prompt), or
 * thrown as an error. Providers normally mask keys, but a proxy or a validation
 * error may echo the whole value.
 */
export declare function redactSecrets(text: string, secrets: Array<string | undefined>): string;
/** Default output cap for direct audit completions (JSON findings list). */
export declare const DEFAULT_AUDIT_MAX_TOKENS = 2048;
export type AuditUsage = {
    durationMs: number;
    promptTokens?: number;
    completionTokens?: number;
    cachedTokens?: number;
};
/** Format token usage, cache hit rate, and latency into one concise log line. */
export declare function formatAuditUsage(usage: AuditUsage): string;
/**
 * Build a ModelCall that talks to an OpenAI-compatible provider directly, using
 * the plugin's own credential. Same timeout and single-flight guard as the
 * host-mediated call: while one request is unsettled, the next call fails fast
 * instead of piling a second request on top of a slow provider.
 *
 * Every error path is redacted: the resolved key (and any custom header value)
 * never reaches an error message, the audit log, or the audit state file.
 */
export declare function createHttpModelCall(provider: AuditProvider, timeoutMs?: number, opts?: {
    onUsage?: (usage: AuditUsage) => void | Promise<void>;
}): ModelCall;
export type AuditScheduler = {
    /** Call when any session goes idle. Fire-and-forget; safe to call often. */
    onSessionIdle(sessionID: string): void;
    /** Run an audit now, bypassing the interval. Waits for an in-flight audit first. */
    runNow(): Promise<AuditOutcome>;
    /** Resolves when no audit is running (for tests). */
    settled(): Promise<void>;
};
/** Serializes audits in this process and ignores idle events from audit sessions. */
export declare function createAuditScheduler(deps: AuditDeps, auditSessions: Set<string>): AuditScheduler;
//# sourceMappingURL=audit.d.ts.map