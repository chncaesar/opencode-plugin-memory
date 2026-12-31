---
title: Background audit
layout: default
parent: Maintenance
nav_order: 2
---

**Background audit is on by default in OpenCode.** When a session becomes idle, the plugin can check active memories for duplicates, refinements and contradictions. Antigravity does not run background audits.

## What the model receives

An audit can send the ID, title, tags and **full text** of each active memory in a store to the audit model. This can include entries you never asked the assistant to read in your conversation. The plugin checks the global and project stores separately.

OpenCode uses its default model unless you choose another audit model or [configure a separate provider]({{ '/configure.html' | relative_url }}#use-a-separate-audit-provider). Calls may count against your quota or incur charges. Before using private memories, check that you have permission to share the contents of each store with the audit provider.

To [turn off background audits]({{ '/configure.html' | relative_url }}#turn-off-background-audits), set `backgroundAudit` to `false` and restart OpenCode. You can still use memories and review proposals manually.

## How to review findings

The audit skips stores with fewer than two active entries and skips unchanged collections. It can split a large collection into overlapping batches, so it may miss relationships between batches.

Findings can lead to retirement proposals. Review the affected entries before merging a pull request. A finding alone never changes which rules are active.
