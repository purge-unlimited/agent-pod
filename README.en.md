<div align="center">

# Agent Pod

English | [中文](README.md)

A local multi-bot collaboration plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).

![DSH](https://img.shields.io/badge/DeepSeek%20Harness-0.3.0--rc.4-5150d8)
![Node](https://img.shields.io/badge/Node.js-24%2B-1c9a4f)
![License](https://img.shields.io/badge/license-Apache--2.0-0f766e)
![Local](https://img.shields.io/badge/data-local--first-6b7280)

[Features](#features) · [Install](#install) · [Development](#development-and-verification) · [Data and privacy](#data-and-privacy) · [License and origin](#license-and-origin)

</div>

## Features

Agent Pod gives multiple bots stable identities and execution engines inside one local workspace:

- **Stable bots and windows**: every bot has its own role card, model, tool profile, workspace and conversation window.
- **Group collaboration**: project rooms, direct chats, task queues and handoffs stay inside DSH.
- **Heterogeneous execution**: DSH bots use local tools directly; DeepSeek Codex and GPT Codex bots run through isolated external task threads.
- **Task isolation**: each task or dedicated page gets its own external context. Follow-ups resume a thread only within the same task.
- **Public-memory governance**: only the project owner can take the write lock. Other bots submit proposals for owner approval.
- **Auditable storage**: project writes, memory changes, backups and proposals feed an append-only hash chain; snapshots are integrity-checked.
- **Local-first**: databases, workspaces and daily backups stay on your machine.
- **Chinese and English**: the interface follows DSH's language setting and can also be switched inside Agent Pod.

> This release targets the pre-release DSH `0.3.0-rc.4` line. Revalidate compatibility after a stable DSH release.

## Compatibility

| Item | Requirement |
|---|---|
| DeepSeek Harness | `0.3.0-rc.4` (currently restricted to `>=0.3.0-rc.4 <0.3.0`) |
| Node.js | 24 or newer |
| Package manager | pnpm 11 |
| Verified platform | Windows 11 with the DSH Desktop/Web profile |
| Other platforms | The code is cross-platform, but this release was not tested on macOS or Linux |

## Install

Install from source:

```powershell
git clone https://github.com/purge-unlimited/agent-pod.git
cd agent-pod
pnpm install --frozen-lockfile
pnpm build

$bundle = (Resolve-Path .\packages\bundle).Path
dsh plugin --profile web add "link:$bundle"
```

Restart DSH and open **Agent Pod** in the sidebar. For a desktop profile, replace `web` with `desktop`.

Agent Pod uses its own data root at `$DSH_HOME/agent-pod` and does not take over the legacy `~/.dsh/pod` data. Back up both databases before attempting a migration.

## Development and verification

```powershell
pnpm typecheck
pnpm test
pnpm build
```

Run a load smoke test in an isolated DSH home without touching the active profile:

```powershell
$env:POD_DEV_ROOT = "$PWD\work\smoke"
node scripts\dev-home.mjs install
node scripts\dev-home.mjs web
```

`dev-home.mjs` creates a temporary `DSH_HOME`, installs the local bundle and adds a scripted model. Set `DSH_CLI` if `dsh` is not on `PATH`.

## Data and privacy

| Path | Contents |
|---|---|
| `$DSH_HOME/agent-pod/pod.db` | Bots, rooms, tasks, public memory and audit records |
| `$DSH_HOME/agent-pod/backups/` | Daily public-memory backups |
| `~/Agent Pod/` or `workspaceRoot` | Bot workspaces |

Default safeguards:

- Passwords, keys, tokens and verification codes are not written to long-term memory, public memory, shared task packets or logs.
- Browser autofill rejects password, verification-code, secret, card-number and ID-number fields.
- Localhost, LAN hosts and URLs containing credentials are blocked for bot browsing by default.
- Non-owners can submit public-memory proposals but cannot directly modify canonical memory.
- Before publishing or sharing, inspect your DSH profile, databases, workspaces and logs for personal data.

## Repository layout

| Path | Purpose |
|---|---|
| `packages/domain` | Pure TypeScript domain rules, prompt protocols and tests |
| `packages/store` | SQLite schema, migrations, public memory and audit |
| `packages/runtime` | DSH host plugin, session adapters, APIs and tool bridges |
| `packages/ui` | Agent Pod page and sidebar entry |
| `packages/bundle` | DSH bundle, presets and dependency wiring |
| `scripts` | Isolated startup, maintenance and release helpers |

## License and origin

Agent Pod continues development from the Apache-2.0 licensed [aibot-fans/dsh-bot](https://github.com/aibot-fans/dsh-bot) project and retains its license and NOTICE. Agent Pod is an independent fork and brand, not an official upstream project.

This project is licensed under the [Apache License 2.0](LICENSE). Third-party notices are in [NOTICE](NOTICE).
