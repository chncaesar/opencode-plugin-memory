---
title: Install
layout: default
parent: Getting started
nav_order: 2
---

Run this command to add the plugin to your global OpenCode configuration.

```bash
opencode plugin add @chncaesar/opencode-plugin-memory@latest
```

You can also add the package to the `plugins` array in your project or global `opencode.json`.

```json
{
  "plugins": ["@chncaesar/opencode-plugin-memory"]
}
```

The plugin works with its default settings. Before using private memories, review [what the background audit sends]({{ '/audit.html' | relative_url }}#what-the-model-receives). You can [turn it off]({{ '/configure.html' | relative_url }}#turn-off-background-audits) before your first session.

## Install the bot (optional)

The agent can open proposal pull requests without a separate bot installation. Check the [GitHub requirements]({{ '/before-you-begin.html' | relative_url }}) first. You approve each change by merging it.

Use the command-line bot if you want to retry a stuck proposal yourself or keep a watcher running.

### Recommended: use the current version with `npx`

Run the latest published bot without installing it globally.

```bash
npx -p @chncaesar/opencode-plugin-memory@latest opencode-memory-bot once
```

### Alternative: install the bot globally

To keep the bot available in your terminal, install it globally.

```bash
npm install -g @chncaesar/opencode-plugin-memory@latest
```

### Keep the bot and plugin versions aligned

An older bot may check your working folder and report nothing staged even when proposals are waiting in the plugin’s separate checkout. Keep a globally installed bot aligned with the plugin. If you pin the plugin version, use that version for the bot too.

## Upgrading

Version 0.10.0 changes how custom instructions and scripts request memories. Follow the [migration instructions]({{ '/reference.html' | relative_url }}#migrating-a-custom-instruction-or-script) before enabling updated scripts. Stored memories and pending proposals require no conversion.

The plugin and the bot are two separate installations, and each is upgraded on its own. Do it in this order.

**1. Update the plugin.** These commands check for updates and update all outdated plugins.

```bash
opencode plugin check
opencode plugin update
```

`update` places the new version in the host's cache alongside the old one and leaves your configuration entry and its options untouched. Omit the target to update every outdated plugin, or name the package to update only this one. Restart OpenCode afterwards so new sessions load the updated plugin.

**2. Update the bot if installed globally.** The following command matches the latest plugin release.

```bash
npm install -g @chncaesar/opencode-plugin-memory@latest
```

OpenCode updates its own copy. Skip the global install if you only use the bot through `npx`.

If you also use Antigravity, follow its [upgrade steps]({{ '/antigravity.html' | relative_url }}#upgrading) to keep your custom settings.
