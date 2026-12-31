---
title: Troubleshooting
layout: default
parent: Reference
nav_order: 2
---

## A merged memory was missed

1. **Check approval and location.** Confirm the pull request was merged into the correct repository’s default branch. A draft or open pull request is still pending. Check that you are working in the right project.
2. **Check the refresh.** Allow time for the [automatic refresh]({{ '/later-sessions.html' | relative_url }}). For a global memory, verify that the clone is on its default branch, has no tracked changes and can fast-forward. In Antigravity, start a new session after refresh.
3. **Check whether the title is visible.** In OpenCode, ask for an overview of active memories. If a section is incomplete, the overview can show more titles when permitted. You can also [increase the title budget]({{ '/configure.html' | relative_url }}) in OpenCode or adjust the [Antigravity settings]({{ '/antigravity.html' | relative_url }}#optional-settings). Neither host automatically loads another page of titles.
4. **Check what the title tells the assistant.** Ask it to read the specific entry and explain which rule applies. If the title says “Inventory notes” but the body explains how to group returns, [propose a clearer title]({{ '/propose.html' | relative_url }}#choose-a-title-you-can-find-later).
5. **Check the answer against the rule.** If the assistant read the right entry and still used the wrong warehouse, point out the conflicting instruction. If you recently changed the rule, [check for old conversation context]({{ '/update-retire.html' | relative_url }}#if-an-open-conversation-still-uses-the-old-rule).

## Global memory is unavailable

Check that `globalMemoryEnabled` is enabled and `globalMemoryPath` points to your private clone. Existing global proposals stay there. Before proposing another memory, [check which repository will receive it]({{ '/global-store.html' | relative_url }}#check-where-a-proposal-will-go).

## A proposal has no pull request

Confirm that the repository has an `origin` remote, your account can push to it, and GitHub CLI is installed and authenticated. The bot retains failed proposals for [a later retry]({{ '/publish.html' | relative_url }}).

If the bot reports nothing staged, an older installation may be checking the working folder. [Upgrade the bot]({{ '/install.html' | relative_url }}#upgrading) to match the plugin, or use the [one-time command]({{ '/install.html' | relative_url }}#install-the-bot-optional).

## A custom reader stopped working after upgrading

Version 0.10.0 requires exact memory IDs. If your script still asks for a keyword search or all entries, follow the [migration steps]({{ '/reference.html' | relative_url }}#migrating-a-custom-instruction-or-script). Check that the host has restarted with the new plugin before using the new arguments.

## A background audit fails

- **Missing API key.** Check the configured provider, environment variable or key file. Restart OpenCode after updating the configuration. A partially configured provider blocks the audit.
- **Large collection.** Check that the model can accept the request size. Reduce `auditBatchChars` if necessary. Smaller batches can miss relationships between entries in different batches.

## I want to inspect or change memories directly

Ask OpenCode for a memory overview or inspect the [stored files]({{ '/where-information-lives.html' | relative_url }}). Your working branch shows new project files after you pull them. Use a proposal and a pull request for changes you want to share.

## Antigravity cannot see the expected memories

For a new repository, the first session may start before the project store is ready. Allow the background refresh to finish, then open a new session.

If settings changed after an upgrade, check both `opencode-memory` entries for the correct paths and overrides. Follow the [Antigravity upgrade instructions]({{ '/antigravity.html' | relative_url }}#upgrading) to restore your settings.
