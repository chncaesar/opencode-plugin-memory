---
title: Use a memory in a later session
layout: default
parent: Daily use
nav_order: 4
---

After you merge a memory into the remote default branch, OpenCode refreshes its local copy automatically. A request can still use the previous copy while a refresh runs. If you just merged a change, allow the refresh to finish and ask again.

- **Project memory** refreshes in a separate checkout. You can leave local edits on your current branch.
- **Global memory** updates when your clone is on its default branch, tracked files are clean and Git can fast-forward. If any of these conditions fails, the plugin keeps using the local copy.

## What the assistant reads

The directory lists titles and IDs. The assistant can read several full entries together when they apply to your request. For instance, a single rule might say to group returns by the receiving warehouse and shipments by the dispatch warehouse. After asking about returns, you can ask “And shipments?” The assistant can reuse the complete rule if it can verify that the same version still applies in this conversation and workspace.

If a rule seems to be missing, [check whether the assistant can find it]({{ '/troubleshooting.html' | relative_url }}#a-merged-memory-was-missed). In [Antigravity]({{ '/antigravity.html' | relative_url }}), start a new session after the refresh to see new titles.

## How titles are ordered

When a section fits, new titles appear at the end of that section in the order they entered the default branch. A proposal made on Monday and merged on Friday follows one merged on Tuesday. Entries added together in one commit are ordered by ID. Global titles still precede project titles, so a global addition can change where the project section begins.

The plugin rebuilds this order from local Git history during refresh. It keeps only the revision and ordered IDs on the machine. While the order is incomplete, entries without a known position follow the known ones in ID order. A plain folder, a fresh shallow clone or a section that exceeds its budget uses ID order.

If the directory is incomplete, OpenCode can use the [memory overview]({{ '/reference.html' | relative_url }}#reading-selected-memories) to locate more IDs when permitted.
