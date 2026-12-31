---
title: Use a memory in a later session
layout: default
parent: Daily use
nav_order: 4
---

After a memory pull request is merged into the remote default branch, the plugin refreshes both stores automatically:

- **Project memory** refreshes inside its isolated plugin-managed checkout, so you do not need to pull or rebase your working branch first, and uncommitted changes in your checkout are not touched.
- **Global memory** fetches and fast-forwards your local clone at `globalMemoryPath` when its tracked files are clean.

The next session derives an index of active memory titles and IDs from both stores. The agent reads entries that directly inform the current request in one batch. See [reading selected memories]({% link reference.md %}).

When a section fits, new titles appear at the end of that section in the order they entered the default branch. A proposal made on Monday and merged on Friday follows one merged on Tuesday. Entries added together in one commit are ordered by ID. Global titles still precede project titles, so a global addition can change where the project section begins.

The plugin rebuilds this order from local Git history during refresh. It keeps only the revision and ordered IDs on the machine. While the order is incomplete, entries without a known position follow the known ones in ID order. A plain folder, a fresh shallow clone or a section that exceeds its budget uses ID order.

The index contains titles and IDs only. If it is incomplete, OpenCode can use the permitted `memory_review` overview to locate additional IDs.

For example, after the inventory lesson is merged into the project repository, a later session working on another inventory report can find and read the lesson automatically — even while your current branch still has local edits.

If you have set up the optional [Antigravity integration]({% link antigravity.md %}), Antigravity sessions read the same merged global and project memories automatically in read-only mode.
