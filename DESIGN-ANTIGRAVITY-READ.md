# Design: Antigravity Read-Only Memory Integration (Hook + MCP)

## 1. Goal & Scope

Enable Google Antigravity (AGY) sessions to automatically load active memory indices and lazily read full memory bodies from the exact same stores managed by `@chncaesar/opencode-plugin-memory` — without duplicating storage logic, without blocking session startup on network Git fetches, and without touching the user's working tree.

### In Scope (Phase 1 — Read-Only)

- Inject active memory indices (`global` + `project` managed sparse worktree) at Antigravity session start via a `SessionStart` lifecycle hook.
- Trigger store refreshes asynchronously in a detached background process so session startup stays non-blocking.
- Expose a read-only `memory_read` tool over Stdio MCP so Antigravity can lazily fetch full memory bodies across both the global store and the plugin-managed project sparse worktree.

### Out of Scope (Deferred)

- Write/proposal tools (`memory_propose`, `memory_retire`, `memory_review`) over MCP.
- Background semantic audit triggered from Antigravity sessions.
- Changing any existing OpenCode plugin behavior or store layout.

## 2. Core Design Principles

- **Single source of truth**: Reuse the existing store resolution, managed sparse worktree access lease (`withStoreAccess`), frontmatter parsing, and index budget/rendering modules inside `@chncaesar/opencode-plugin-memory`. Never duplicate store paths or parsing rules in external scripts.
- **Zero intrusion on OpenCode**: New Antigravity entrypoints must remain decoupled from `@opencode-ai/plugin` so they run cleanly as standalone Node.js processes and do not alter OpenCode's plugin export surface.
- **Non-blocking startup**: Antigravity `SessionStart` hooks execute synchronously and block the first turn. The hook must read local state immediately and offload any remote Git refresh to a detached background worker.
- **Managed sparse worktree as project source**: Project memory reads must target the plugin-managed sparse worktree (consistent with OpenCode's PR-merged remote truth), never silently substituting the developer's working tree for a Git repository.
- **Fail-open safety**: Any store error, missing store, or lock contention during `SessionStart` must degrade gracefully (returning an empty injection or path-free unavailable notice) and never prevent an Antigravity session from starting.

## 3. Architecture & Components

The integration adds two thin standalone entrypoints inside `@chncaesar/opencode-plugin-memory`, both exposed via `package.json` `bin` entries:

### 3.1 `SessionStart` Hook Entrypoint (`opencode-memory-hook`)

- **Invocation**: Configured globally in `~/.gemini/config/hooks.json` under `SessionStart`.
- **Input**: Reads Antigravity's `SessionStart` JSON payload from `stdin`, extracting the active workspace directory (`cwd`, falling back to the first entry of `workspacePaths`).
- **Fast local read**:
  - Resolves the global store (if enabled and present on disk) and the managed project sparse worktree **without** performing synchronous remote Git fetches.
  - Acquires the existing cross-process store access lease when reading the managed project worktree so reads remain safe alongside concurrent OpenCode sessions or background refreshes.
  - Builds the `[mem-XXXX] Title` index for both stores using the existing character budget and project-share guarantees.
- **Read-only prompt framing**:
  - Uses a dedicated read-only prompt header tailored for Antigravity: states that the listed entries are PR-approved active memories from the global and project stores, and instructs the agent to call the `memory_read` MCP tool when a memory's full body is needed.
  - Deliberately omits OpenCode-specific write instructions (`memory_propose`, `memory_retire`, staging workflow) so the model does not attempt to call unavailable tools.
- **Output**: Writes the Antigravity hook JSON response (`injectSteps` containing a single `systemMessage`) to `stdout` and exits immediately. If neither store has active memories (or both are unavailable), outputs an empty JSON object.
- **Asynchronous background refresh**:
  - Before exiting, spawns a detached background child process (with ignored stdio and unreferenced handle) to run the standard global-store and managed-project-worktree refresh logic under existing refresh interval throttling and cross-process locks.
  - Newly merged remote memories become available to subsequent `memory_read` calls and the next session without delaying the current session start.

### 3.2 Read-Only Stdio MCP Server (`opencode-memory-mcp`)

- **Invocation**: Configured globally in `~/.gemini/config/mcp_config.json` as a local Stdio MCP server.
- **Protocol**: Speaks MCP over `stdin`/`stdout` (keeping all logs off `stdout` or routed to `.memory/plugin.log` / `stderr`).
- **Exposed Tool**: `memory_read` (read-only).
  - Accepts target memory identifier(s) or listing parameters, optional `scope` (`global` or `project`), and workspace path (`cwd`) when needed to locate the managed project store for the active repository.
  - Delegates directly to the existing `memory_read` core logic and `withStoreAccess` lease mechanism.
- **Why MCP for `memory_read`**:
  - The managed project sparse worktree and global memory clone live outside the active project workspace. Exposing `memory_read` via MCP avoids workspace sandbox file-read prompts, enforces the plugin's exact store access boundary and cross-process locking, and gives Antigravity the same lazy-loading ergonomics as OpenCode.

## 4. Configuration & User Setup

- **Global configuration reuse**: Both entrypoints resolve configuration consistently (supporting default global memory path and optional overrides via environment variables or shared config file, without requiring OpenCode's host runtime).
- **Antigravity wiring** (machine-local, one-time setup):
  - `~/.gemini/config/hooks.json`: registers `opencode-memory-hook` on `SessionStart` with a short timeout (e.g., 5–10 seconds).
  - `~/.gemini/config/mcp_config.json`: registers `opencode-memory-mcp` under `mcpServers`.

## 5. Key Edge Cases & Constraints

- **Workspace outside Git**: Non-Git directories fall back to reading `<cwd>/memory/active/` directly, matching `stores.ts` behavior.
- **Uninitialized managed project store**: If a Git repository has never been opened in OpenCode yet and has no managed sparse worktree on disk, the first `SessionStart` hook triggers the background initializer/refresh and returns immediately without blocking; once initialized, subsequent `memory_read` calls and sessions see the managed store.
- **Concurrent refresh safety**: Multiple Antigravity windows opening simultaneously must rely on the existing refresh-interval throttle and cross-process store lock so detached refreshes serialize safely and never corrupt the sparse worktree or global clone.
- **Multi-workspace MCP routing**: Because a global Stdio MCP server serves multiple Antigravity conversations across different repositories, `memory_read` for `project` scope must accept an explicit workspace/repository path parameter (which the `SessionStart` system message provides as context for the current session) rather than assuming a single process-wide `cwd`.
- **Clean stdout**: Neither entrypoint may print diagnostic logs to `stdout` (which would corrupt hook JSON or MCP JSON-RPC framing).

## 6. Verification Plan

- **Unit tests (Node built-in test runner)**:
  - Hook `stdin` → `stdout` contract: valid workspace with active global + project memories, empty stores, missing global store, unreadable store, malformed `stdin`.
  - Non-blocking behavior: verify hook returns immediately without awaiting slow Git fetches and spawns background refresh with detached semantics.
  - Prompt framing: verify read-only header references `memory_read` and does not include `memory_propose` / write-policy instructions.
  - MCP `memory_read`: verify reading by ID and listing from both global store and managed project sparse worktree across multiple workspace paths, plus invalid ID / missing store error handling.
- **End-to-end smoke check**:
  - Wire `~/.gemini/config/hooks.json` and `~/.gemini/config/mcp_config.json` locally against `dist/hook.js` and `dist/mcp.js`, open a new Antigravity session in a repository with `memory/active/`, confirm index injection at startup, and confirm `memory_read` retrieves full content from both stores.
