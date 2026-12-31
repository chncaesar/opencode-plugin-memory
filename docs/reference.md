---
title: Reference
layout: default
nav_order: 5
has_children: true
---

Where files live, what to check when something looks wrong, and where to go next.

## Reading selected memories

OpenCode and Antigravity use the same `memory_read` tool. Ask a normal question. The assistant is instructed to use prior turns to understand references and corrections. It selects titles that directly inform a specific part of the current request and reads those bodies together. Sharing a topic, project or word alone is insufficient. If no title qualifies, the assistant should skip the read. Even a title that appears to answer the question requires its body. A follow-up can reuse a complete, authorized body still in the same conversation when its source and current version can be confirmed.

### Migrating a custom instruction or script

**Breaking change in 0.10.0.** Update the plugin and restart the host before sending new arguments. Check that the tool requires `ids`. An older OpenCode tool may ignore unknown arguments and return every entry. Replace instructions asking for a keyword search or a list of all bodies. Empty requests, keywords, incomplete IDs, a scope alone or a history flag alone are no longer accepted. There is no compatibility switch or data migration.

To select a global preference and a project rule together, send one request with the exact IDs from the two sections of the index. For example:

```json
{ "ids": ["global:mem-aaa00001", "project:mem-bbb00002"] }
```

- Keep the case of each ID. A list can contain one or more IDs. Repeated selections from the same store return one copy. For a single store, you may also specify `scope` as `global` or `project` with an array of bare IDs. A matching bare ID in both stores requires an explicit source.
- Antigravity also needs the current workspace directory in `cwd` for project entries, including a batch spanning both stores. Without a workspace only the global store is available.
- Only active bodies are returned by default. Explicit checks of selected IDs can use `include_retired` for history, or `include_pending` for local proposals in OpenCode only. These sections are labelled and cannot establish current rules.
- Check the source, ID, status and end marker of each response. Missing, ambiguous, busy or truncated results leave the affected rule unverified. A successful response can contain only part of the selection.
- If the title index is incomplete, OpenCode's `memory_review` can show an overview when permitted. You can increase the configured index budget in either host. No pages are fetched automatically. If a title omits a topic, the assistant might miss it.

The first use of a simple preference can take an extra round trip. A broader selection can also send more text to the model configured in your host. Only use the integration with stores and a provider authorized for that workspace and purpose. Replacing a memory does not remove previous tool results from conversation history.
