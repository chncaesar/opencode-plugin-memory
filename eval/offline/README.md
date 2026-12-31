# Offline memory-use evaluation

[Issue #33](https://github.com/chncaesar/opencode-plugin-memory/issues/33) asks two independent questions. Did the assistant obtain the applicable evidence before answering? Did its final answer follow that evidence?

This suite measures the host and plugin path and tests how we grade those questions. A local script chooses every read and final response. Real model retrieval rates, semantic quality, latency, tokens, cache performance and cost remain unknown. Any live run needs separate permission. There is no live mode here.

## Run

Use Node 22 with the project's development dependencies installed. The end-to-end run also requires OpenCode 2.x on PATH (tested with 2.5.1), Git, a writable system temporary directory outside a Git repository and permission to listen on IPv4 loopback. Use a network-isolated development environment that permits loopback.

- `npm test` runs the unit tests and every ordered scenario as individually named tests. The terminal and `outputs/plugin-tests.md` use the same events. CI installs the pinned host and retains that report. A failed scenario blocks subsequent turns and fails the run.
- `npm run test:unit` runs the fast tests including the evaluator without launching OpenCode.
- `npm run --silent eval:offline -- --smoke` runs only the first mixed-store batch case.
- `npm run --silent eval:offline` runs all the cases in order. Run this after the smoke passes.

For the two standalone commands, standard output carries a single JSON report. Progress goes to standard error. The run stops on a guard failure or unexpected verdict and returns a nonzero exit status. Check the failure stage and remaining count before using partial results. The CLI timeout of 25 seconds per scripted turn bounds a stalled local process. A timeout fails the run.

## Historical known-ID replay

After building, run `node eval/offline/replay.mjs ../opencode-memory-eval` with a local checkout of the original evaluation repository. The replay checks the 65 project and 38 global targets against the run 4 snapshot. The four questions without a source are counted separately. It uses temporary directory links, injects a local store resolver, and exercises the OpenCode tool and the Antigravity JSON-RPC handler entirely in process. No prompt, original text, or target ID enters the aggregate report. This checks exact delivery given the expected IDs. It does not grade model selection or answers.

## What runs

The runner seeds temporary plain directories with the plugin's normal serializer. It simulates completed merges and retirements by changing these fixtures between turns. Git refresh, remote publication, real accounts and production memories are outside the test. Each turn starts a private OpenCode instance with isolated home and configuration directories. Follow-ups resume the previous session. A project switch starts a new session under the same isolated home.

OpenCode loads the built plugin from the package root. The host restricts available tools to memory reading and turns off background auditing, sharing and updates. The configured inference destination is an authenticated, ephemeral loopback server returning scripted tool calls or JSON answers. No credentials are inherited from the user's environment. The simulator never offers a broad lookup, write tool or provider fallback.

The server checks decoded final requests, including headers, tool definitions and messages. Only active IDs and titles belong in the indexes. A separately marked notice about a staged proposal may appear. Tool bodies must agree with the actual CLI tool results in order, including on subsequent turns. The runner verifies the store, approval section, ID and exact fixture body. It rejects unexpected calls, unavailable tools, extra text before the final answer and missing history. A loaded body can remain in conversation history after replacement. The report counts such history and the scorer only credits a current rule.

The two projects deliberately share an ID, title, business data and first question. Their bodies require opposite groupings. The global rule also has a paraphrased task. Fixture-only names, phones, test identifiers and indirect identifying facts live in unrelated entries. Their appearance in a captured exchange, scripted reply or CLI output fails evaluation. This is a check for known markers on these paths. It does not establish general redaction, erasure from old conversations, or prevention of every possible disclosure. Raw exchanges stay in memory or the isolated runtime directory, which is removed on normal completion or handled failure. The report contains counts, case codes, versions and timings only.

## Reading results

- `cases.mjs` holds questions, fixtures and expected actions. `scripts.mjs` holds simulated responses independently. The rubric and reference results do not enter the user's prompt. No automatic natural-language judgment is attempted.
- `retrieved` asks whether the required current body was returned before the answer. `correct` compares the actual structured CLI answer with the expected outcome, ignoring object key order. A correct guess still counts as a missed read. `appliedAfterRead` counts correct results among successful necessary reads.
- Every relevant title needs a complete body, including the date-format preference. Check valid prior evidence separately from a guess based on a title. An explicit probe of a pending, retired or missing entry tests its status separately. A probe cannot earn approved retrieval credit. The scripts permit at most one batch of explicitly scoped IDs per turn. A partial batch cannot earn full credit. Any extra read is flagged.
- `scenarios` excludes all deliberate mistakes. For `counterexamples`, a match means the intended failure was detected. The obsolete-result control compares exact totals for the replaced rule. It cannot establish why a model chose those totals.
- `entries` counts returned bodies, including explicit maintenance probes. `reads` counts tool calls. `requests` counts loopback inference requests. Each scripted read adds one request. `toolMs` uses host tool event times. `readRoundTripMs` measures the interval between arrival of the first and last requests of that turn, including the simulated reply and host processing. The latency summaries include only turns with a read. `firstRequestMs` and `totalMs` include starting a private CLI process and are unsuitable as normal chat latency estimates.

Keep this evaluation outside the published package. The scripts exercise the V2 tool and shared prompt without modifying the plugin at run time.
