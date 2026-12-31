---
title: Set up a global store
layout: default
parent: Getting started
nav_order: 4
---

A global store lets you reuse preferences and lessons across different repositories. Project rules already travel with their project repository.

1. Create a **private** repository for your own memories.
2. Clone it to `globalMemoryPath` (default `~/.local/share/opencode/memory`). Keep the clone outside any project directory.
3. Use the same layout as a project store. Keep approved entries in `memory/active/` and history in `memory/retired/`. Add `.memory/` to `.gitignore` so local proposals, locks and logs stay off GitHub.

## Check where a proposal will go

By default, new proposals go to the global store when it is available. Choose the project store for rules that depend on that repository, such as its inventory reporting conventions. You can [change the default]({{ '/configure.html' | relative_url }}) in OpenCode.

**If the global store is missing or disabled**, a proposal with no store specified defaults to the project store when available. A proposal explicitly addressed to the missing global store fails. Before saving a personal preference, check that your private store is available. Otherwise the proposal could appear in a project pull request.

## When the directory fills up

The global and project directories share a character budget. The plugin reserves space for project titles and shares unused space between stores. A shortened section reports how many titles are visible. See [reading selected memories]({{ '/reference.html' | relative_url }}#reading-selected-memories) for ways to find an omitted entry.
