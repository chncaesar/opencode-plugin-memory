---
title: Use memories in Antigravity
layout: default
parent: Getting started
nav_order: 5
---

Antigravity can read the same approved global and project memories as OpenCode. Use OpenCode to propose, update, retire or publish memories. Antigravity only reads them.

## Set up Antigravity (one-time)

If you have already run setup, follow [Upgrading](#upgrading) to keep your custom settings.

1. Install the package globally with `npm install -g @chncaesar/opencode-plugin-memory@latest`.
2. Run `opencode-memory-setup antigravity` for the defaults. For a custom store, add `--env OPENCODE_MEMORY_GLOBAL_PATH=/your/path`. Repeat `--env` for each additional [setting](#optional-settings).
3. Fully quit and reopen Antigravity, then start a new session.

Setup writes an `opencode-memory` entry in each of two files.

- `~/.gemini/config/hooks.json` loads the title directory at startup.
- `~/.gemini/config/mcp_config.json` lets the assistant read selected memories.

Add `--dry-run` to see which files would change. Setup backs up existing files before changing them, using a `.bak` suffix or a timestamped variant. It leaves other integrations alone.

Setup records the full paths to Node and the installed package so the desktop app can find them. If you switch Node versions or reinstall the package, follow the [upgrade steps](#upgrading) to refresh those paths.

## What happens automatically

- **At startup**, Antigravity reads the active titles and IDs already available on this machine. The session can start even if a store is unavailable.
- **In the background**, the plugin checks for merged changes. On a first visit to a repository, project memory titles may be missing until the refresh finishes. Start a new session afterwards to see them.
- **When you ask a question**, the assistant can fetch relevant entries together using [exact IDs]({{ '/reference.html' | relative_url }}#reading-selected-memories). Project reads require the current workspace path. Keyword and unfiltered reads are no longer available.

## Optional settings

Antigravity uses the same defaults as [OpenCode]({{ '/configure.html' | relative_url }}). It does not inherit changes you make in OpenCode. Pass each setting to setup with `--env` so the startup hook and the read tool use the same stores.

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `OPENCODE_MEMORY_GLOBAL_PATH` | `~/.local/share/opencode/memory` | Path to your global memory repository clone. |
| `OPENCODE_MEMORY_GLOBAL_ENABLED` | `true` | Set to `false` to disable the global store and read project memories only. |
| `OPENCODE_MEMORY_MAX_SUMMARY_CHARS` | `10000` | Maximum characters shared by the global and project title indexes at session start. |
| `OPENCODE_MEMORY_GLOBAL_INDEX_SHARE` | `0.7` | Share of the index budget the global store may use (the project store keeps at least the remainder). |
| `OPENCODE_MEMORY_ENABLE_LOG` | `true` | Set to `false` to disable operation logging. |

## Read-only access

Antigravity cannot see pending proposals. It reads active memories by default and can fetch retired entries for an explicit history check. In Git repositories it reads the plugin’s separate checkout of the remote default branch. Local edits on your branch stay out of the directory.

Antigravity does not run background audits.

## Upgrading

**Keep your custom settings when you upgrade.** Running setup without your previous `--env` options drops those overrides. For example, if you previously disabled global memory, setup with no options can make it available again.

1. Before upgrading, check the `opencode-memory` entries in both configuration files above. Save the settings you want to keep, including a custom store location, a disabled store or a larger title budget.
2. Update the global package with `npm install -g @chncaesar/opencode-plugin-memory@latest`.
3. Run setup again with **all** your saved options. If you use defaults, run `opencode-memory-setup antigravity`. The example below shows a custom setup.
4. Check both entries, fully quit and reopen Antigravity, then start a new session.

For example, if you previously disabled global memory and set a 15,000-character title budget, use this command in step 3.

```bash
opencode-memory-setup antigravity \
  --env OPENCODE_MEMORY_GLOBAL_ENABLED=false \
  --env OPENCODE_MEMORY_MAX_SUMMARY_CHARS=15000
```

If you already ran setup without your options, check the backups for the previous values and repeat steps 3 and 4. Keep any unrelated changes in the current files.

## Known limitations

- The setup command supports macOS and Linux. On Windows, configure the two files by hand.
- On Linux the configuration location (`~/.gemini/config/`) comes from Antigravity's documentation and has not been tested on a Linux machine.
- Setup refuses to run from a temporary `npx` copy, because npm deletes that copy later. Install the package globally first.
