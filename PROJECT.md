# Agent Pod

## Purpose

Agent Pod is a local multi-bot collaboration plugin for DeepSeek Harness (DSH). Bots have stable identities and windows; project rooms coordinate work; DSH, DeepSeek Codex and GPT Codex can serve as execution engines.

## Compatibility baseline

- Target DSH: `0.3.0-rc.4`.
- Package compatibility range: `>=0.3.0-rc.4 <0.3.0`.
- Node.js 24 or newer.
- Independent data root: `$DSH_HOME/agent-pod`.
- Upstream origin: `aibot-fans/dsh-bot` under Apache-2.0.

## Architecture

- `packages/domain`: pure rules, prompt protocols and tests.
- `packages/store`: SQLite migrations, public memory, audit chain and snapshots.
- `packages/runtime`: DSH host plugin, adapters, APIs and task-scoped external-agent tools.
- `packages/ui`: sidebar entry and Agent Pod pages.
- `packages/bundle`: DSH bundle and agent presets.

## DSH 0.3 compatibility

- Model discovery uses `modelController.catalog()` on DSH 0.3 while retaining a legacy `sessionController.modelCatalog()` fallback.
- Host version detection handles the packaged DSH executable layout.
- The bundle explicitly admits the `0.3.0-rc.4` pre-release line.
- An isolated DSH `0.3.0-rc.4` smoke profile loads the bundle, creates the database at schema v25 and returns a healthy Agent Pod status response.

## Data and security

- Public memory writes require the project owner lock; non-owners submit proposals.
- Audit records are append-only and hash-chained.
- Public memory snapshots are integrity-checked and retained for five days.
- Passwords, keys, tokens and verification codes are excluded from memory, shared task packets and logs.
- Browser automation blocks password, OTP, secret, card-number and ID-number autofill.
- Workspaces and databases remain local.

## Verification

```powershell
pnpm typecheck
pnpm test
pnpm build
```

The test suite currently contains 90 tests. The isolated load smoke is documented in `README.md`.

## Next work

1. Re-run the compatibility suite on a stable DSH `0.3.x` release.
2. Exercise a full multi-bot collaboration flow in a clean profile.
3. Expand cross-platform smoke coverage for macOS and Linux.
