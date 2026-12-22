# Agent Pod Write Policy

## Direct writes

A bot may directly write:

- Its own window journal and run logs.
- Its assigned task result and artifact directory.
- A project file only while holding that project's write lock.

## Proposals

A bot must create a proposal instead of writing canonical memory when:

- It does not own the project.
- It wants to change a shared decision or project record.
- It wants to delete or archive any public memory or project record.

Every proposal includes actor, project, operation, target, content, evidence, and base version.

## Approval

Only the project owner can accept or reject a project-memory proposal.

Deletion is a tombstone operation. Physical purge happens only after the retention window and a second explicit confirmation.

## Audit

Every accepted or rejected proposal, project lock, backup, and canonical write creates an append-only chained audit record.
