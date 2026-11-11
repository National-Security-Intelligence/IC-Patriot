# OpenCode development setup

Installed version: `@opencode/cli@2.2.7`. The selected model is
`openai/gpt-6-astra` through **direct Cloudflare Workers AI**, with no AI Gateway.
The Responses API supports Astra's reasoning and tool calls. A successful `READY`
reply and a read-tool round trip using a fictional fixture were verified through OpenCode itself. The endpoint and account identifier are in the local user configuration,
not the tracked project configuration. This is a separate coding assistant from
the application's Groq GPT-OSS report assistant.

Launch from Terminal:

```sh
cd /Users/tim/Documents/DIA
~/.local/bin/opencode-astra
```

The launcher obtains the existing Wrangler OAuth credential in memory and starts
a standalone OpenCode process. It does not copy the credential into this repo or
the OpenCode JSON file. If sign-in expires, run `wrangler login` and relaunch.
The credential is still accessible to the local process and its child processes;
this launcher is not an operating-system sandbox. Do not approve commands that
dump environment variables, credentials, local databases, or report content.

The global configuration at `~/.config/opencode/opencode.json` asks before edits,
shell commands, searches of file contents, network tools, and external directory
access. Ordinary file reads and filename searches are allowed. Direct read/edit
tools are denied access to credential files, local databases, and report storage.
Shell commands can bypass file-tool restrictions if approved: inspect each command,
including its scripts, and do not use `--auto`. The account's OAuth credential is
broader than a dedicated inference-only token; a narrowly scoped token would be
the next credential-hardening step.

Project `opencode.json` restricts model selection to the configured Cloudflare
provider. Filesystem snapshots are disabled to avoid making another copy of local
files. Conversations and any approved tool results may still be retained in
OpenCode's local data directory and sent to the selected model. Keep real reports
out of coding sessions. Session sharing is disabled. No MCP integration was configured.

`AGENTS.md` provides architecture, test commands, privacy boundaries, and reporting
conventions. A typical task is: describe one change, review the proposed edits,
run `npm run check`, `npm test`, and `npm run build`, then review `git diff` before
committing. The build command is a Worker dry run. Never approve a deployment or
database mutation merely because it is described as a build.

The model output budget is capped at 4,096 tokens per response. Larger reservations
were rejected by Cloudflare for insufficient unified billing balance during setup;
Workers AI credits and this model's billable balance are not necessarily interchangeable.
If Cloudflare rejects a request for balance, check the account's billing settings;
no automatic top-up or fallback provider is configured.

Configuration follows OpenCode's current V2 [permissions](https://opencode.ai/docs/permissions/),
[policies](https://opencode.ai/docs/policies/), [instructions](https://opencode.ai/docs/instructions/),
and [snapshot](https://opencode.ai/docs/snapshots/) documentation. Model endpoint:
[Cloudflare GPT-6 Astra](https://developers.cloudflare.com/ai/models/openai/gpt-6-astra/).
