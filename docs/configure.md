---
title: Configure
layout: default
parent: Getting started
nav_order: 3
---

OpenCode uses the defaults below unless you override them. Put changes inside the plugin entry and restart OpenCode.

This example keeps an operation log, limits audits to once every 30 minutes per store and uses a smaller audit batch.

```json
{
  "plugins": [
    {
      "package": "@chncaesar/opencode-plugin-memory",
      "options": {
        "enableLog": true,
        "auditIntervalMinutes": 30,
        "auditBatchChars": 100000
      }
    }
  ]
}
```

If you already have other OpenCode settings or plugins, add the entry to your existing configuration instead of replacing it.

| Option | Default | Purpose |
| --- | --- | --- |
| `maxSummaryChars` | `10000` | Character budget shared by the global and project title directories. Reading and writing instructions are separate. |
| `enableLog` | `true` | Write an operation log to `.memory/plugin.log` inside the active project store root (the plugin-managed project checkout for Git repositories). Set to `false` to disable it. |
| `staleDays` | `90` | Age in days after which `memory_review` lists an active memory as aging. This is informational; it does not retire memories. |
| `backgroundAudit` | `true` | Allow [background audits]({{ '/audit.html' | relative_url }}) to send active memory text to the audit model when a session becomes idle. |
| `auditIntervalMinutes` | `1` | Minimum number of minutes between background audit attempts. Increase it to run audits less frequently. |
| `auditBatchChars` | `400000` | Maximum characters of memory text per audit batch. Lower it when the audit model has a smaller context window. |
| `auditModel` | Host default | Select the host model for audits as `providerID/modelID`. Ignored when `auditProvider` is set. |
| `auditProvider` | Not configured | Use a separate OpenAI-compatible endpoint and credentials for audits instead of the host's model call. See [Use a separate audit provider](#use-a-separate-audit-provider). |
| `globalMemoryEnabled` | `true` | Enable the global store. Set to `false` to keep memory inside each project, as earlier versions did. |
| `globalMemoryPath` | `~/.local/share/opencode/memory` | Where the global store is cloned on this machine. A leading `~` is expanded. |
| `defaultScope` | `global` | Destination for proposals that omit the store. Check the [project fallback]({{ '/global-store.html' | relative_url }}#check-where-a-proposal-will-go) if the global store is missing. |
| `globalIndexShare` | `0.7` | Share of `maxSummaryChars` the global index may use. The project index keeps at least the rest reserved, so a large global store cannot push project entries out of the prompt. Unused budget is shared back. |

The interval sets the minimum time between audit attempts. The plugin also checks whether active memories have changed. The batch size counts characters. Leave room for the instructions and reply when choosing a size for your model. A single long memory can exceed this budget because the plugin keeps each entry intact.

To choose a different host model for audits, set `"auditModel": "providerID/modelID"` in `options` using a provider and model available in your OpenCode setup.

## Turn off background audits

To keep memory reading, proposals and manual review available without automatic audits, use this setting and restart OpenCode.

```json
{
  "plugins": [
    {
      "package": "@chncaesar/opencode-plugin-memory",
      "options": { "backgroundAudit": false }
    }
  ]
}
```

## Use a separate audit provider

The audit can call an OpenAI-compatible endpoint with its own credentials instead of using the host's model call. This can help if the host's account credential is rejected by the audit endpoint, or if you want to separate audit usage from the main model's quota.

Add an `auditProvider` object to `options` in OpenCode.

```json
{
  "plugins": [
    {
      "package": "@chncaesar/opencode-plugin-memory",
      "options": {
        "auditProvider": {
          "baseUrl": "https://api.example.com",
          "apiKey": "{env:MEMORY_AUDIT_API_KEY}",
          "model": "your-model"
        }
      }
    }
  ]
}
```

Replace the endpoint and model with your provider's values, set the environment variable, and restart OpenCode. The endpoint must support OpenAI-compatible chat completions. A `{file:path}` key reference is also supported. Keep actual API keys out of committed configuration.

### Provider settings

| Field | Required | Purpose |
| --- | --- | --- |
| `baseUrl` | Yes | Provider's base URL. Use the base appropriate for its OpenAI-compatible chat completions API, such as a URL ending in `/v1` if required by that provider. |
| `apiKey` | Yes | API key, or a reference such as `{env:MEMORY_AUDIT_API_KEY}` or `{file:~/.secrets/audit-key}`. |
| `model` | Yes | Model identifier accepted by that provider. |
| `headers` | No | Object of additional HTTP request headers, for providers that require them. |
| `maxTokens` | No | Maximum reply length for each audit request. The default is 2048 tokens. Set it to 0 to let the provider choose the limit. |
| `thinking` | No | Set to `true` or `false` on providers that support thinking mode. By default the plugin disables it on official DeepSeek endpoints and leaves other providers unchanged. |
| `reasoningEffort` | No | Optional reasoning level for providers that support it. Choose `none`, `minimal`, `low`, `medium` or `high`. The plugin omits this setting by default. |

For example, add `"headers": { "X-Provider-Header": "value" }` inside `auditProvider` only when your provider requires it. A custom `Authorization` header replaces the bearer authorization generated from `apiKey`. Treat authentication headers as secrets and do not commit them.

An explicit `auditProvider` takes precedence over `auditModel`. If the provider configuration is incomplete, the audit reports an error rather than silently switching credentials. For a model with a smaller context window, lower `auditBatchChars`.
