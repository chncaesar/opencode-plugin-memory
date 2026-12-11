/**
 * The fixed vocabulary of retirement reasons. A retired memory carries one of
 * these in its frontmatter so the reason is machine-checkable.
 *
 * `implemented` is the graduation exit: the rule is now enforced by the code,
 * the tests or a design doc, so the artifact states it and the memory would only
 * duplicate it. Use it when a rule lands, not when it merely goes quiet.
 */
export declare const RETIRED_REASONS: readonly ["wrong", "stale", "useless", "superseded", "duplicate", "implemented"];
export type RetiredReason = (typeof RETIRED_REASONS)[number];
/**
 * The intent carried by a staged proposal file, telling the bot what to do.
 * - `propose` — a new memory (optionally carrying `supersedes`).
 * - `retire` — remove an existing active memory (names the target `id`).
 */
export declare const INTENTS: readonly ["propose", "retire"];
export type Intent = (typeof INTENTS)[number];
/**
 * A single memory, self-describing via its frontmatter. State is positional:
 * the folder the file lives in (active / retired / staging) is its status, so
 * a memory object itself does not carry a status field.
 */
export type Memory = {
    /** Short random identifier, e.g. `mem-abc12345`. */
    id: string;
    /** One-line title shown in the index. */
    title: string;
    /** Full markdown body. */
    body: string;
    /** Optional free-form tags for grouping. */
    tags?: string[];
    /** The human whose session proposed the memory. */
    author?: string;
    /** Free text describing the session or change that produced it. */
    source?: string;
    /** ISO timestamp the memory was proposed. */
    proposedAt?: string;
    /** ISO timestamp a human approved (merged) the memory. */
    approvedAt?: string;
    /** Who approved (merged) the memory. */
    approvedBy?: string;
    /** IDs of active memories this one replaces. */
    supersedes?: string[];
    /** ID of the memory that replaced this one (retired memories only). */
    supersededBy?: string;
    /** ISO timestamp the memory was retired (retired memories only). */
    retiredAt?: string;
    /** Reason the memory was retired, from a fixed vocabulary. */
    retiredReason?: RetiredReason;
    /** Optional link to the code change that motivated a change-tied memory. */
    relatedPr?: string;
    /** For staged proposals: what the bot should do with this file. */
    intent?: Intent;
};
/**
 * Where a memory currently lives. Positional status; not stored on the file.
 */
export type MemoryStatus = "active" | "retired" | "staging";
/**
 * Which store a memory belongs to.
 * - `global` — the personal store, read by every session in every repository.
 * - `project` — the store that lives with one repository and is shared with
 *   whoever has that repository.
 *
 * Scope is a property of the store, not of the file: the same layout is used
 * for both, so a memory moved between stores keeps its identity and history.
 */
export type Scope = "global" | "project";
/**
 * An endpoint the audit can call itself, with its own credential.
 *
 * The host-mediated audit asks the host to generate text, so it inherits
 * whatever model and credential the host resolved — including an account token
 * (PAT or OAuth login) that an inference gateway may reject. Configuring this
 * makes the plugin send the request directly (OpenAI-compatible
 * `/chat/completions`) with a key it reads itself.
 */
export type ReasoningEffort = "none" | "minimal" | "low" | "medium" | "high";
export type AuditProvider = {
    /** Base URL, e.g. `https://api.deepseek.com` or `https://api.openai.com/v1`. */
    baseUrl: string;
    /** Literal key, or a `{file:path}` / `{env:NAME}` reference. */
    apiKey: string;
    /** Model id at that provider, e.g. `deepseek-flash`. */
    model: string;
    /** Extra request headers, if the endpoint needs them. */
    headers?: Record<string, string>;
    /** Maximum completion tokens per audit call. Defaults to 2048; set to 0 to omit the limit. */
    maxTokens?: number;
    /**
     * Explicitly enable or disable provider-side thinking mode (`thinking: { type }`).
     * Defaults to disabled automatically for DeepSeek official endpoints
     * (`*.deepseek.com`), and omitted for other endpoints unless configured.
     */
    thinking?: boolean;
    /** Optional OpenAI-compatible `reasoning_effort` value (e.g. `"low"` or `"none"`). */
    reasoningEffort?: ReasoningEffort;
};
/**
 * Plugin configuration (user-provided via opencode.json plugin options).
 */
export type PluginConfig = {
    /**
     * Maximum number of characters used by the injected memory index. Titles
     * beyond the cap are dropped with a notice. The fixed writing policy is
     * injected separately.
     * @default 10000
     */
    maxSummaryChars: number;
    /**
     * Enable writing an operation log to `.memory/plugin.log`.
     * @default true
     */
    enableLog: boolean;
    /**
     * Days after which an active memory (by `approved_at` or `proposed_at`) is
     * listed as "aging" in `memory_review`. Informational only — the background
     * audit is the model-judged semantic check, not an age threshold.
     * @default 90
     */
    staleDays: number;
    /**
     * Run a background semantic audit (a small-model call) after a session goes
     * idle, looking for duplicate / refining / contradicting memories. Each
     * finding becomes a retirement proposal (which the bot turns into a PR).
     * @default true
     */
    backgroundAudit: boolean;
    /**
     * Minimum minutes between two background audits.
     * @default 1
     */
    auditIntervalMinutes: number;
    /**
     * Maximum characters of memory text sent to the audit model in one call. A
     * larger store is audited in several batches (related entries grouped, with a
     * small overlap between batches). Characters, not tokens: budget for roughly
     * one token per character (Chinese text), so 400000 stays within a 1M-token
     * window with room for the reply. Lower it for models with a smaller context.
     * @default 400000
     */
    auditBatchChars: number;
    /**
     * Call this provider directly with its own API key instead of asking the host
     * to generate the audit text. Use it when the host's account credential (a PAT
     * or an OAuth login) is rejected by an inference gateway, or to keep the audit
     * off the main model's quota.
     * @default undefined (host-mediated)
     */
    auditProvider?: AuditProvider;
    /**
     * Set when an `auditProvider` was supplied but is unusable (e.g. a missing
     * field). The audit then fails with this message rather than silently falling
     * back to the host's credential.
     */
    auditProviderError?: string;
    /**
     * Enable the global (personal) memory store, shared by every repository.
     * Disabling it leaves only the project store, which is the behaviour of
     * earlier versions.
     * @default true
     */
    globalMemoryEnabled: boolean;
    /**
     * Where the global store is cloned on this machine. A leading `~` is
     * expanded. The folder must exist and be a git clone of the private memory
     * repository; when it is missing the plugin degrades to project-only memory
     * instead of failing.
     * @default "~/.local/share/opencode/memory"
     */
    globalMemoryPath: string;
    /**
     * Scope used when a proposal does not name one. Falls back to `project` when
     * the global store is unavailable.
     * @default "global"
     */
    defaultScope: Scope;
    /**
     * Share of `maxSummaryChars` the global index may occupy. At least the
     * remainder stays reserved for the project index, so a large global store can
     * never push project entries out of the prompt entirely. Unused budget is
     * available to the other store.
     * @default 0.7
     */
    globalIndexShare: number;
};
export declare const DEFAULT_CONFIG: PluginConfig;
//# sourceMappingURL=types.d.ts.map