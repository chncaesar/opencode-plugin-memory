---
title: Use memories in Antigravity
layout: default
parent: Getting started
nav_order: 5
---

If you also use Google Antigravity, you can read the exact same PR-approved memories there — both your global store and each repository's project store — without duplicating files or changing how OpenCode manages them.

Antigravity integration is **read-only**. Antigravity can see active memory titles at session start and load full memory bodies on demand, but it cannot propose, update, retire, or publish memories. Continue using OpenCode (or a normal Git pull request) whenever you want to add or change a memory.

## Set up Antigravity (one-time)

1. Install the package globally so the setup command is available in your terminal:

```bash
npm install -g @chncaesar/opencode-plugin-memory@latest
```

2. Run the setup command:

```bash
opencode-memory-setup antigravity
```

3. Fully quit and reopen Antigravity, then start a new session.

The command adds an `opencode-memory` entry to `~/.gemini/config/hooks.json` (the session-start index) and to `~/.gemini/config/mcp_config.json` (on-demand reading of full memories). It leaves every other entry in those files untouched and saves the previous file as `.bak` before changing it. Running it again is safe.

Use `--dry-run` to see what would change without writing anything. If you moved the global store, add `--env OPENCODE_MEMORY_GLOBAL_PATH=/your/path` (repeat `--env` for other [optional settings](#optional-settings)).

The command writes the full path of the `node` that runs it and of the installed package, because Antigravity opened from the Dock or a launcher does not see your terminal's `PATH` and cannot find bare command names such as `opencode-memory-hook`. If you switch Node versions (for example with nvm) or reinstall the package, run the command again.

## What happens automatically

- **Instant index at session start**: When a new Antigravity session opens, the hook reads your local global store and the current repository's managed project store and injects only active memory IDs and titles. Startup never waits for remote Git fetches.
- **Background refresh**: After emitting the index, the hook triggers a background refresh (throttled across concurrent windows) so newly merged pull requests appear in later reads and future sessions.
- **On-demand full reading**: The startup instructions ask Antigravity to fetch relevant entries together using [exact IDs]({% link reference.md %}). Project reads require the current workspace path. Keyword and unfiltered reads are no longer available. The startup index remains a snapshot. Start a new session after a refresh to see newly added titles.
- **Graceful degradation**: If a repository is opened for the first time (before its managed project store is ready) or one store is busy refreshing, startup still proceeds immediately and the other store remains readable.

## Optional settings

Both commands use the same defaults as OpenCode (see [Configure]({% link configure.md %})). If you changed defaults in OpenCode — for example, a custom global store location — pass the matching environment variables in your hook or MCP server configuration:

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `OPENCODE_MEMORY_GLOBAL_PATH` | `~/.local/share/opencode/memory` | Path to your global memory repository clone. |
| `OPENCODE_MEMORY_GLOBAL_ENABLED` | `true` | Set to `false` to disable the global store and read project memories only. |
| `OPENCODE_MEMORY_MAX_SUMMARY_CHARS` | `10000` | Maximum characters shared by the global and project title indexes at session start. |
| `OPENCODE_MEMORY_GLOBAL_INDEX_SHARE` | `0.7` | Share of the index budget the global store may use (the project store keeps at least the remainder). |
| `OPENCODE_MEMORY_ENABLE_LOG` | `true` | Set to `false` to disable operation logging. |

## What Antigravity does not see or do

- **No unmerged drafts**: Staged proposals and open pull requests are never shown in Antigravity. Only merged active memories (and retired memories when explicitly requested) are returned.
- **No working-tree edits**: Project memories always come from the plugin-managed checkout of the remote default branch, never from uncommitted files in your working directory.
- **No write tools**: Antigravity does not expose `memory_propose`, `memory_update`, `memory_delete`, or `memory_publish`, and does not run background semantic audits.

## Upgrading

Because the hook and the MCP server come from the global npm install, upgrade them with the same command you use for the bot, then run setup again and restart Antigravity:

```bash
npm install -g @chncaesar/opencode-plugin-memory@latest
opencode-memory-setup antigravity
```

## Known limitations

- The setup command supports macOS and Linux. On Windows, configure the two files by hand.
- On Linux the configuration location (`~/.gemini/config/`) comes from Antigravity's documentation and has not been tested on a Linux machine.
- Setup refuses to run from a temporary `npx` copy, because npm deletes that copy later. Install the package globally first.
