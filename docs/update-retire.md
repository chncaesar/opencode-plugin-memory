---
title: Update or retire a memory
layout: default
parent: Maintenance
nav_order: 1
---

When a convention changes, tell the agent what changed and ask it to update the old memory. The agent proposes a replacement in the same store. To stop using a rule without replacing it, ask the agent to retire it.

Review and merge the pull request. Once the store refreshes, the old entry leaves the active directory. The repository keeps a copy in its history.

## If an open conversation still uses the old rule

An earlier answer or memory read can remain in the conversation after a replacement or retirement. For example, changing which warehouse handles returns leaves the old warehouse name in the previous messages. Start a new session after the refresh and ask the assistant to check the current rule before relying on it.

Retiring a memory does not erase earlier conversations or copies already sent to a model provider.

## Review the collection

Ask OpenCode for an overview of active, pending or aging entries. Age alone never retires a memory.
