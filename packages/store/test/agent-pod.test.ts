import { setCore } from '../src/memory.ts'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import {
  acquireProjectLock,
  appendAuditChain,
  bindBotRuntime,
  createProject,
  getExternalAgentSession,
  getBotRuntime,
  listMemoryProposals,
  listPublicMemory,
  proposeMemoryChange,
  releaseProjectLock,
  resolveMemoryProposal,
  setBotRuntimeStatus,
  setExternalAgentSession,
  upsertAgentProfile,
  verifyAuditChain,
} from '../src/agent-pod.ts'
import { backupPublicMemory, listPublicMemoryBackups } from '../src/backup.ts'
import { insertBot } from '../src/bots.ts'
import { migrate } from '../src/migrations.ts'

function freshDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db)
  return db
}

const botConfig = {
  name: 'worker',
  title: 'worker',
  persona: 'responsible worker',
  avatar: '',
  capabilities: [],
  card: { duties: '', strengths: '', notResponsible: '', askWho: '' },
  model: null,
  toolProfile: 'exec' as const,
  temporary: false,
}

function seedBots(db: DatabaseSync): void {
  insertBot(db, { id: 'bot_owner', role: 'member', config: botConfig, personaSource: 'user', now: 1 })
  insertBot(db, { id: 'bot_reviewer', role: 'member', config: botConfig, personaSource: 'user', now: 2 })
}

test('agent profile、bot window 绑定可持久化', () => {
  const db = freshDb()
  seedBots(db)
  const profile = upsertAgentProfile(db, {
    id: 'agent_gpt',
    name: 'GPT Codex',
    kind: 'codex-gpt',
    command: 'codex',
    home: 'C:\\Users\\example\\.codex-gpt',
    config: { sandbox: 'read-only' },
    capabilities: ['architecture', 'review'],
    now: 10,
  })
  assert.equal(profile.kind, 'codex-gpt')
  const binding = bindBotRuntime(db, {
    botId: 'bot_reviewer',
    profileId: profile.id,
    windowKey: 'gpt-reviewer-window',
    sessionRef: 'session-a',
    now: 11,
  })
  assert.equal(binding.windowKey, 'gpt-reviewer-window')
  assert.equal(setBotRuntimeStatus(db, 'bot_reviewer', 'running', 12), true)
  assert.equal(getBotRuntime(db, 'bot_reviewer')?.status, 'running')
  setExternalAgentSession(db, {
    botId: 'bot_reviewer',
    agentKind: 'codex-gpt',
    scopeId: 'task:task_1',
    taskId: 'task_1',
    sessionRef: 'gpt-thread-1',
    now: 13,
  })
  assert.equal(
    getExternalAgentSession(db, { botId: 'bot_reviewer', agentKind: 'codex-gpt', scopeId: 'task:task_1' }),
    'gpt-thread-1',
  )
  assert.equal(
    getExternalAgentSession(db, { botId: 'bot_reviewer', agentKind: 'codex-gpt', scopeId: 'task:task_2' }),
    undefined,
  )
})

test('项目只有负责人能拿写锁，锁冲突被拒绝', () => {
  const db = freshDb()
  seedBots(db)
  const project = createProject(db, {
    id: 'project_a',
    slug: 'project-a',
    title: 'Project A',
    rootPath: 'C:\\work\\project-a',
    ownerBotId: 'bot_owner',
    createdBy: 'bot_owner',
    now: 20,
  })
  assert.equal(
    acquireProjectLock(db, {
      projectId: project.id,
      botId: 'bot_owner',
      taskId: 'task_1',
      now: 21,
      leaseMs: 10_000,
    }),
    true,
  )
  assert.throws(() =>
    acquireProjectLock(db, {
      projectId: project.id,
      botId: 'bot_reviewer',
      taskId: 'task_2',
      now: 22,
      leaseMs: 10_000,
    }),
  )
  assert.equal(releaseProjectLock(db, project.id, 'bot_owner', 23), true)
})

test('非负责人只能提案，负责人审批后才能更新或删除公共记忆', () => {
  const db = freshDb()
  seedBots(db)
  createProject(db, {
    id: 'project_a',
    slug: 'project-a',
    title: 'Project A',
    rootPath: 'C:\\work\\project-a',
    ownerBotId: 'bot_owner',
    createdBy: 'bot_owner',
    now: 30,
  })
  proposeMemoryChange(db, {
    id: 'proposal_insert',
    actorBotId: 'bot_reviewer',
    projectId: 'project_a',
    operation: 'insert',
    kind: 'decision',
    title: 'Use SQLite',
    content: 'Use SQLite with WAL.',
    evidence: ['test:a'],
    now: 31,
  })
  assert.throws(() =>
    resolveMemoryProposal(db, {
      proposalId: 'proposal_insert',
      resolverBotId: 'bot_reviewer',
      accept: true,
      now: 32,
    }),
  )
  resolveMemoryProposal(db, {
    proposalId: 'proposal_insert',
    resolverBotId: 'bot_owner',
    accept: true,
    now: 33,
  })
  const [memory] = listPublicMemory(db, { projectId: 'project_a' })
  assert.ok(memory)
  assert.equal(memory.title, 'Use SQLite')
  assert.equal(memory.version, 1)

  proposeMemoryChange(db, {
    id: 'proposal_update',
    actorBotId: 'bot_reviewer',
    projectId: 'project_a',
    operation: 'update',
    targetMemoryId: memory.id,
    kind: 'decision',
    title: 'Use SQLite WAL',
    content: 'Use SQLite with WAL and a five-day backup policy.',
    evidence: ['test:b'],
    now: 34,
  })
  resolveMemoryProposal(db, {
    proposalId: 'proposal_update',
    resolverBotId: 'bot_owner',
    accept: true,
    now: 35,
  })
  const updated = listPublicMemory(db, { projectId: 'project_a' })[0]
  assert.ok(updated)
  assert.equal(updated.version, 2)

  proposeMemoryChange(db, {
    id: 'proposal_delete',
    actorBotId: 'bot_reviewer',
    projectId: 'project_a',
    operation: 'delete',
    targetMemoryId: memory.id,
    kind: 'decision',
    title: 'Remove decision',
    now: 36,
  })
  resolveMemoryProposal(db, {
    proposalId: 'proposal_delete',
    resolverBotId: 'bot_owner',
    accept: true,
    now: 37,
  })
  assert.equal(listPublicMemory(db, { projectId: 'project_a' }).length, 0)
  const deleted = listPublicMemory(db, { projectId: 'project_a', includeDeleted: true })[0]
  assert.ok(deleted)
  assert.equal(deleted.status, 'tombstone')
  assert.equal(listMemoryProposals(db).length, 3)
})

test('公共记忆提案拒绝密钥和证件类内容', () => {
  const db = freshDb()
  seedBots(db)
  createProject(db, {
    id: 'project_a',
    slug: 'project-a',
    title: 'Project A',
    rootPath: 'C:\\work\\project-a',
    ownerBotId: 'bot_owner',
    createdBy: 'bot_owner',
    now: 40,
  })
  assert.throws(() =>
    proposeMemoryChange(db, {
      id: 'proposal_secret',
      actorBotId: 'bot_reviewer',
      projectId: 'project_a',
      operation: 'insert',
      kind: 'fact',
      title: 'Credential',
      content: 'api_key=sk-1234567890abcdefghijkl',
      now: 41,
    }),
  )
})

test('链式审计可校验，记录不可修改或删除', () => {
  const db = freshDb()
  appendAuditChain(db, { kind: 'one', actor: 'a', detail: { value: 1 }, now: 1 })
  appendAuditChain(db, { kind: 'two', actor: 'b', detail: { value: 2 }, now: 2 })
  assert.deepEqual(verifyAuditChain(db), { ok: true, checked: 2, brokenAt: null })
  assert.throws(() => db.exec("UPDATE audit_chain SET actor = 'x'"))
  assert.throws(() => db.exec('DELETE FROM audit_chain'))
})

test('公共记忆备份保留最近五份并做完整性校验', async () => {
  const db = freshDb()
  const dir = mkdtempSync(join(tmpdir(), 'agent-pod-backup-'))
  try {
    for (let day = 1; day <= 6; day += 1) {
      const date = `2026-11-${String(day).padStart(2, '0')}`
      const result = await backupPublicMemory(db, dir, date, day * 1000)
      assert.equal(result.integrity, 'ok')
      assert.equal(existsSync(result.file), true)
    }
    const backups = listPublicMemoryBackups(dir)
    assert.equal(backups.length, 5)
    assert.equal(backups.includes('public-memory-2026-11-01.db'), false)
    assert.equal(backups.includes('public-memory-2026-11-06.db'), true)
    const snapshot = new DatabaseSync(join(dir, 'public-memory-2026-11-06.db'))
    try {
      const tables = (
        snapshot.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as unknown as readonly {
          readonly name: string
        }[]
      ).map((row) => row.name)
      assert.equal(tables.includes('public_memory'), true)
      assert.equal(tables.includes('messages'), false)
      assert.equal(tables.includes('memories'), false)
      const meta = snapshot.prepare("SELECT value FROM backup_meta WHERE key = 'created_at'").get() as
        | { readonly value: string }
        | undefined
      assert.equal(meta?.value, '6000')
    } finally {
      snapshot.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('audit chain keeps structured redaction and valid JSON for large details', () => {
  const db = freshDb()
  try {
    const base = { actor: 'test', kind: 'test', now: 1 }
    const row = appendAuditChain(db, { ...base, detail: { nested: { otp: 'PUBLIC_TEST_MARKER' }, count: 2 } })
    assert.equal(row.detail.count, 2)
    assert.ok(!JSON.stringify(row.detail).includes('PUBLIC_TEST_MARKER'))
    const large = appendAuditChain(db, { ...base, detail: { text: 'a'.repeat(6001) } })
    assert.deepEqual(large.detail, { truncated: true })
    assert.equal(verifyAuditChain(db).ok, true)
  } finally {
    db.close()
  }
})

test('core memory blocks sensitive text before SQLite persistence', () => {
  const db = freshDb()
  try {
    assert.throws(() => setCore(db, { scopeKind: 'bot', scopeId: 'demo', text: '验证码为' + '0'.repeat(6), userEdited: true, updatedAt: 1 }), /敏感/)
  } finally {
    db.close()
  }
})
