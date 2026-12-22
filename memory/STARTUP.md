# Agent Pod Startup Contract

At the start of every Agent Pod window:

1. Read `SHARED-CONTEXT.md`.
2. Read the bot's role card and fixed window binding.
3. If a project is named, read only that project's public memory and `PROJECT.md`.
4. Read the current task packet and assigned artifacts.
5. Treat private memory as unavailable unless the window is the secretary's private window.
6. Never read or include credentials, cookies, tokens, 2FA data, private keys, family data, personal biography, health, finance, or private chat transcripts in GPT/DSH task context.

The canonical public-memory reader is:

```text
bin/agent-pod-memory.cmd read
```

For a project:

```text
bin/agent-pod-memory.cmd read --project PROJECT_SLUG
```

## Canonical writes

- Do not edit canonical public memory directly.
- Submit a memory proposal with evidence.
- The project owner accepts or rejects it.
- Every write must pass project-lock, privacy, version, and audit checks.
