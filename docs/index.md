---
title: Overview
layout: default
nav_order: 1
---

OpenCode can reuse project rules and personal preferences across sessions. You decide which memories become active by reviewing and merging pull requests.

## How a memory helps

Suppose your team records which warehouse to use for shipments and returns. Later you ask, “Break down last month’s returns by warehouse.” The assistant sees a directory of active titles and IDs. It can select the warehouse rule and read its full text before grouping returns by the receiving warehouse. You can ask in your own words.

When several rules apply, the assistant can read them together. A clear title helps it find the right entry. See [how the assistant selects memories]({{ '/reference.html' | relative_url }}#reading-selected-memories).

## Where memories live

- **Project memory** holds rules specific to one repository. The plugin reads a separate checkout so your working files stay untouched.
- **Global memory** is an optional private repository for knowledge you want to reuse across projects.

Both stores use Markdown in Git. The agent stages a proposal locally and opens a pull request for review. Only a merge makes it active.

## Where to start

- [Install the plugin]({{ '/install.html' | relative_url }}) and [configure it]({{ '/configure.html' | relative_url }}). Before using private material, check [what the background audit sends to your model]({{ '/audit.html' | relative_url }}).
- [Set up a global store]({{ '/global-store.html' | relative_url }}) to reuse preferences across projects.
- [Use memories in Antigravity]({{ '/antigravity.html' | relative_url }}) for read-only access.
- [Propose a memory]({{ '/propose.html' | relative_url }}), then [review and merge it]({{ '/publish.html' | relative_url }}).

This guide covers version 0.10.0. If you use custom instructions or scripts, see [how to upgrade your reader]({{ '/reference.html' | relative_url }}#migrating-a-custom-instruction-or-script).
