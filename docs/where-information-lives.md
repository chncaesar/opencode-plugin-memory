---
title: Where the information lives
layout: default
parent: Reference
nav_order: 1
---

| Store | Location | Purpose |
| --- | --- | --- |
| Global | Your private repository, cloned at `globalMemoryPath` | `.memory/staging/` holds local, Git-ignored proposals. `memory/active/` supplies titles and IDs for the directory. `memory/retired/` keeps history. |
| Project | A plugin-managed checkout under `~/.local/share/opencode/project-memory/` | Mirrors the project repository's `memory/active/` and `memory/retired/` from its remote default branch, and holds that project's `.memory/` staging, audit state, and log outside your working copy |

The plugin builds the directory from active titles and IDs in both stores. You do not need to commit an index. See [how each store refreshes]({{ '/later-sessions.html' | relative_url }}) and [what the audit model receives]({{ '/audit.html' | relative_url }}#what-the-model-receives).
