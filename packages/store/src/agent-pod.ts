import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { containsSecret, maskSecrets, maskedJson, hasPrivateData } from 'pod-domain'
import { readJson, transaction, writeJson } from './json.ts'

export const AGENT_KINDS = ['codex-deepseek', 'codex-gpt', 'dsh'] as const
export type AgentKind = (typeof AGENT_KINDS)[number]

export type PublicMemoryKind = 'fact' | 'decision' | 'task' | 'artifact' | 'workflow'
export type MemoryOperation = 'insert' | 'update' | 'delete'

export interface AgentProfile {
  readonly id: string
  readonly name: string
  readonly kind: AgentKind
  readonly command: string
  readonly home: string
  readonly config: Readonly<Record<string, unknown>>
  readonly capabilities: readonly string[]
  readonly createdAt: number
  readonly updatedAt: number
}

export interface BotRuntimeBinding {
  readonly botId: string
  readonly profileId: string
  readonly windowKey: string
  readonly sessionRef: string
  readonly status: 'idle' | 'queued' | 'running' | 'paused' | 'blocked' | 'offline'
  readonly createdAt: number
  readonly lastActiveAt: number | null
}

export interface Project {
  readonly id: string
  readonly slug: string
  readonly title: string
  readonly rootPath: string
  readonly ownerBotId: string
  readonly status: 'active' | 'archived' | 'tombstone'
  readonly version: number
  readonly createdBy: string
  readonly createdAt: number
  readonly updatedAt: number
  readonly deletedAt: number | null
  readonly purgeAfter: number | null
}

export interface PublicMemoryItem {
  readonly id: string
  readonly projectId: string | null
  readonly kind: PublicMemoryKind
  readonly title: string
  readonly content: string
  readonly ownerBotId: string
  readonly authorBotId: string
  readonly version: number
  readonly evidence: readonly unknown[]
  readonly status: 'active' | 'tombstone'
  readonly createdAt: number
  readonly updatedAt: number
  readonly deletedAt: number | null
  readonly deletedBy: string | null
}

export interface MemoryProposal {
  readonly id: string
  readonly actorBotId: string
  readonly projectId: string | null
  readonly operation: MemoryOperation
  readonly targetMemoryId: string | null
  readonly kind: PublicMemoryKind
  readonly title: string
  readonly content: string
  readonly evidence: readonly unknown[]
  readonly baseVersion: number | null
  readonly status: 'pending' | 'accepted' | 'rejected'
  readonly resolverBotId: string | null
  readonly resolutionNote: string
  readonly createdAt: number
  readonly resolvedAt: number | null
}

export interface AuditChainEntry {
  readonly seq: number
  readonly eventId: string
  readonly kind: string
  readonly actor: string
  readonly subject: string
  readonly detail: Readonly<Record<string, unknown>>
  readonly prevHash: string
  readonly hash: string
  readonly createdAt: number
}

interface AgentProfileRow {
  readonly id: string
  readonly name: string
  readonly kind: string
  readonly command: string
  readonly home: string
  readonly config: string
  readonly capabilities: string
  readonly created_at: number
  readonly updated_at: number
}

interface BindingRow {
  readonly bot_id: string
  readonly profile_id: string
  readonly window_key: string
  readonly session_ref: string
  readonly status: BotRuntimeBinding['status']
  readonly created_at: number
  readonly last_active_at: number | null
}

interface ProjectRow {
  readonly id: string
  readonly slug: string
  readonly title: string
  readonly root_path: string
  readonly owner_bot_id: string
  readonly status: Project['status']
  readonly version: number
  readonly created_by: string
  readonly created_at: number
  readonly updated_at: number
  readonly deleted_at: number | null
  readonly purge_after: number | null
}

interface PublicMemoryRow {
  readonly id: string
  readonly project_id: string | null
  readonly kind: PublicMemoryKind
  readonly title: string
  readonly content: string
  readonly owner_bot_id: string
  readonly author_bot_id: string
  readonly version: number
  readonly evidence: string
  readonly status: PublicMemoryItem['status']
  readonly created_at: number
  readonly updated_at: number
  readonly deleted_at: number | null
  readonly deleted_by: string | null
}

interface ProposalRow {
  readonly id: string
  readonly actor_bot_id: string
  readonly project_id: string | null
  readonly operation: MemoryOperation
  readonly target_memory_id: string | null
  readonly kind: PublicMemoryKind
  readonly title: string
  readonly content: string
  readonly evidence: string
  readonly base_version: number | null
  readonly status: MemoryProposal['status']
  readonly resolver_bot_id: string | null
  readonly resolution_note: string
  readonly created_at: number
  readonly resolved_at: number | null
}

interface AuditChainRow {
  readonly seq: number
  readonly event_id: string
  readonly kind: string
  readonly actor: string
  readonly subject: string
  readonly detail: string
  readonly prev_hash: string
  readonly hash: string
  readonly created_at: number
}

function assertAgentKind(kind: string): asserts kind is AgentKind {
  if (!(AGENT_KINDS as readonly string[]).includes(kind)) {
    throw new Error(`不支持的 Agent 类型：${kind}`)
  }
}

function profileFromRow(row: AgentProfileRow): AgentProfile {
  assertAgentKind(row.kind)
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    command: row.command,
    home: row.home,
    config: readJson<Record<string, unknown>>(row.config, {}),
    capabilities: readJson<readonly string[]>(row.capabilities, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function upsertAgentProfile(
  db: DatabaseSync,
  input: Omit<AgentProfile, 'createdAt' | 'updatedAt'> & { readonly now: number },
): AgentProfile {
  assertAgentKind(input.kind)
  db.prepare(
    `INSERT INTO agent_profiles (id, name, kind, command, home, config, capabilities, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET
       name = excluded.name,
       kind = excluded.kind,
       command = excluded.command,
       home = excluded.home,
       config = excluded.config,
       capabilities = excluded.capabilities,
       updated_at = excluded.updated_at`,
  ).run(
    input.id,
    input.name,
    input.kind,
    input.command,
    input.home,
    writeJson(input.config),
    writeJson(input.capabilities),
    input.now,
    input.now,
  )
  const row = db.prepare('SELECT * FROM agent_profiles WHERE id = ?').get(input.id) as unknown as AgentProfileRow
  return profileFromRow(row)
}

export function listAgentProfiles(db: DatabaseSync): readonly AgentProfile[] {
  return (db.prepare('SELECT * FROM agent_profiles ORDER BY created_at, id').all() as unknown as readonly AgentProfileRow[])
    .map(profileFromRow)
}

export function bindBotRuntime(
  db: DatabaseSync,
  input: {
    readonly botId: string
    readonly profileId: string
    readonly windowKey: string
    readonly sessionRef?: string
    readonly now: number
  },
): BotRuntimeBinding {
  db.prepare(
    `INSERT INTO bot_runtime_bindings (bot_id, profile_id, window_key, session_ref, status, created_at, last_active_at)
     VALUES (?, ?, ?, ?, 'idle', ?, ?)
     ON CONFLICT (bot_id) DO UPDATE SET
       profile_id = excluded.profile_id,
       window_key = excluded.window_key,
       session_ref = excluded.session_ref,
       last_active_at = excluded.last_active_at`,
  ).run(input.botId, input.profileId, input.windowKey, input.sessionRef ?? '', input.now, input.now)
  const row = db.prepare('SELECT * FROM bot_runtime_bindings WHERE bot_id = ?').get(input.botId) as unknown as BindingRow
  return {
    botId: row.bot_id,
    profileId: row.profile_id,
    windowKey: row.window_key,
    sessionRef: row.session_ref,
    status: row.status,
    createdAt: row.created_at,
    lastActiveAt: row.last_active_at,
  }
}

export function getBotRuntime(db: DatabaseSync, botId: string): BotRuntimeBinding | undefined {
  const row = db.prepare('SELECT * FROM bot_runtime_bindings WHERE bot_id = ?').get(botId) as BindingRow | undefined
  if (row === undefined) return undefined
  return {
    botId: row.bot_id,
    profileId: row.profile_id,
    windowKey: row.window_key,
    sessionRef: row.session_ref,
    status: row.status,
    createdAt: row.created_at,
    lastActiveAt: row.last_active_at,
  }
}

export function setBotRuntimeStatus(
  db: DatabaseSync,
  botId: string,
  status: BotRuntimeBinding['status'],
  now: number,
): boolean {
  const result = db
    .prepare('UPDATE bot_runtime_bindings SET status = ?, last_active_at = ? WHERE bot_id = ?')
    .run(status, now, botId)
  return Number(result.changes) > 0
}

export function getExternalAgentSession(
  db: DatabaseSync,
  input: {
    readonly botId: string
    readonly agentKind: 'codex-deepseek' | 'codex-gpt'
    readonly scopeId: string
  },
): string | undefined {
  const row = db
    .prepare(
      `SELECT session_ref FROM external_agent_conversations
       WHERE bot_id = ? AND agent_kind = ? AND scope_id = ? AND status = 'active'`,
    )
    .get(input.botId, input.agentKind, input.scopeId) as { readonly session_ref?: string } | undefined
  return row?.session_ref
}

export function setExternalAgentSession(
  db: DatabaseSync,
  input: {
    readonly botId: string
    readonly agentKind: 'codex-deepseek' | 'codex-gpt'
    readonly scopeId: string
    readonly taskId?: string | null
    readonly roomId?: string | null
    readonly sessionRef: string
    readonly now: number
  },
): void {
  db.prepare(
    `INSERT INTO external_agent_conversations
       (bot_id, agent_kind, scope_id, task_id, room_id, session_ref, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (bot_id, agent_kind, scope_id) DO UPDATE SET
       session_ref = excluded.session_ref,
       task_id = excluded.task_id,
       room_id = excluded.room_id,
       status = 'active',
       updated_at = excluded.updated_at`,
  ).run(
    input.botId,
    input.agentKind,
    input.scopeId,
    input.taskId ?? null,
    input.roomId ?? null,
    input.sessionRef,
    input.now,
    input.now,
  )
}

function projectFromRow(row: ProjectRow): Project {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    rootPath: row.root_path,
    ownerBotId: row.owner_bot_id,
    status: row.status,
    version: row.version,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    purgeAfter: row.purge_after,
  }
}

export function createProject(
  db: DatabaseSync,
  input: {
    readonly id: string
    readonly slug: string
    readonly title: string
    readonly rootPath: string
    readonly ownerBotId: string
    readonly createdBy: string
    readonly now: number
  },
): Project {
  db.prepare(
    `INSERT INTO projects (id, slug, title, root_path, owner_bot_id, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(input.id, input.slug, input.title, input.rootPath, input.ownerBotId, input.createdBy, input.now, input.now)
  const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(input.id) as unknown as ProjectRow
  return projectFromRow(row)
}

export function getProject(db: DatabaseSync, id: string): Project | undefined {
  const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as ProjectRow | undefined
  return row === undefined ? undefined : projectFromRow(row)
}

export function findProjectBySlug(db: DatabaseSync, slug: string): Project | undefined {
  const row = db.prepare('SELECT * FROM projects WHERE slug = ?').get(slug) as unknown as ProjectRow | undefined
  return row === undefined ? undefined : projectFromRow(row)
}

export function listProjects(db: DatabaseSync, includeTombstone = false): readonly Project[] {
  const sql = includeTombstone
    ? 'SELECT * FROM projects ORDER BY updated_at DESC, id'
    : "SELECT * FROM projects WHERE status != 'tombstone' ORDER BY updated_at DESC, id"
  return (db.prepare(sql).all() as unknown as readonly ProjectRow[]).map(projectFromRow)
}

export function acquireProjectLock(
  db: DatabaseSync,
  input: {
    readonly projectId: string
    readonly botId: string
    readonly taskId: string | null
    readonly now: number
    readonly leaseMs: number
  },
): boolean {
  return transaction(db, () => {
    const project = getProject(db, input.projectId)
    if (project === undefined || project.status !== 'active') throw new Error('项目不存在或不可写')
    if (project.ownerBotId !== input.botId) throw new Error('只有项目负责人可以获取项目写锁')
    const lock = db.prepare('SELECT bot_id, lease_expires_at FROM project_locks WHERE project_id = ?').get(input.projectId) as
      | { readonly bot_id: string; readonly lease_expires_at: number }
      | undefined
    if (lock !== undefined && lock.bot_id !== input.botId && lock.lease_expires_at > input.now) return false
    const expiresAt = input.now + Math.max(1000, input.leaseMs)
    db.prepare(
      `INSERT INTO project_locks (project_id, bot_id, task_id, lease_expires_at, acquired_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (project_id) DO UPDATE SET
         bot_id = excluded.bot_id,
         task_id = excluded.task_id,
         lease_expires_at = excluded.lease_expires_at,
         acquired_at = excluded.acquired_at`,
    ).run(input.projectId, input.botId, input.taskId, expiresAt, input.now)
    appendAuditChain(db, {
      kind: 'project.lock.acquired',
      actor: input.botId,
      subject: input.projectId,
      detail: { taskId: input.taskId, leaseExpiresAt: expiresAt },
      now: input.now,
    })
    return true
  })
}

export function releaseProjectLock(db: DatabaseSync, projectId: string, botId: string, now: number): boolean {
  return transaction(db, () => {
    const result = db.prepare('DELETE FROM project_locks WHERE project_id = ? AND bot_id = ?').run(projectId, botId)
    const released = Number(result.changes) > 0
    if (released) {
      appendAuditChain(db, {
        kind: 'project.lock.released',
        actor: botId,
        subject: projectId,
        now,
      })
    }
    return released
  })
}

function publicMemoryFromRow(row: PublicMemoryRow): PublicMemoryItem {
  return {
    id: row.id,
    projectId: row.project_id,
    kind: row.kind,
    title: row.title,
    content: row.content,
    ownerBotId: row.owner_bot_id,
    authorBotId: row.author_bot_id,
    version: row.version,
    evidence: readJson<readonly unknown[]>(row.evidence, []),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    deletedBy: row.deleted_by,
  }
}

function proposalFromRow(row: ProposalRow): MemoryProposal {
  return {
    id: row.id,
    actorBotId: row.actor_bot_id,
    projectId: row.project_id,
    operation: row.operation,
    targetMemoryId: row.target_memory_id,
    kind: row.kind,
    title: row.title,
    content: row.content,
    evidence: readJson<readonly unknown[]>(row.evidence, []),
    baseVersion: row.base_version,
    status: row.status,
    resolverBotId: row.resolver_bot_id,
    resolutionNote: row.resolution_note,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  }
}

export function proposeMemoryChange(
  db: DatabaseSync,
  input: {
    readonly id: string
    readonly actorBotId: string
    readonly projectId: string
    readonly operation: MemoryOperation
    readonly targetMemoryId?: string | null
    readonly kind: PublicMemoryKind
    readonly title: string
    readonly content?: string
    readonly evidence?: readonly unknown[]
    readonly now: number
  },
): MemoryProposal {
  const project = getProject(db, input.projectId)
  if (project === undefined || project.status !== 'active') throw new Error('项目不存在或不可写')
  {
    const text = `${input.title}\n${input.content ?? ''}\n${writeJson(input.evidence ?? [])}`
    if (containsSecret(text) || hasPrivateData(input.evidence)) throw new Error('公共记忆不能包含密码、密钥、令牌或私钥')
    if (/\b\d{13,19}\b/.test(text.replace(/[\s-]/g, ''))) throw new Error('公共记忆不能包含银行卡或证件号码')
  }
  let baseVersion: number | null = null
  if (input.operation !== 'insert') {
    if (!input.targetMemoryId) throw new Error('修改或删除必须指定目标记忆')
    const target = db.prepare('SELECT * FROM public_memory WHERE id = ?').get(input.targetMemoryId) as
      | PublicMemoryRow
      | undefined
    if (target === undefined || target.project_id !== input.projectId || target.status !== 'active') {
      throw new Error('目标记忆不存在、不属于该项目或已删除')
    }
    baseVersion = target.version
  }
  db.prepare(
    `INSERT INTO memory_proposals
      (id, actor_bot_id, project_id, operation, target_memory_id, kind, title, content, evidence, base_version, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    input.id,
    input.actorBotId,
    input.projectId,
    input.operation,
    input.targetMemoryId ?? null,
    input.kind,
    input.title,
    input.content ?? '',
    writeJson(input.evidence ?? []),
    baseVersion,
    input.now,
  )
  appendAuditChain(db, {
    kind: 'memory.proposed',
    actor: input.actorBotId,
    subject: input.id,
    detail: { projectId: input.projectId, operation: input.operation, targetMemoryId: input.targetMemoryId ?? null },
    now: input.now,
  })
  const row = db.prepare('SELECT * FROM memory_proposals WHERE id = ?').get(input.id) as unknown as ProposalRow
  return proposalFromRow(row)
}

export function listMemoryProposals(
  db: DatabaseSync,
  options: { readonly status?: MemoryProposal['status']; readonly limit?: number } = {},
): readonly MemoryProposal[] {
  const limit = Math.max(1, Math.min(500, options.limit ?? 100))
  const rows = (
    options.status
      ? db.prepare('SELECT * FROM memory_proposals WHERE status = ? ORDER BY created_at DESC LIMIT ?').all(options.status, limit)
      : db.prepare('SELECT * FROM memory_proposals ORDER BY created_at DESC LIMIT ?').all(limit)
  ) as unknown as readonly ProposalRow[]
  return rows.map(proposalFromRow)
}

export function resolveMemoryProposal(
  db: DatabaseSync,
  input: {
    readonly proposalId: string
    readonly resolverBotId: string
    readonly accept: boolean
    readonly note?: string
    readonly now: number
  },
): MemoryProposal {
  return transaction(db, () => {
    const row = db.prepare('SELECT * FROM memory_proposals WHERE id = ?').get(input.proposalId) as ProposalRow | undefined
    if (row === undefined) throw new Error('记忆提案不存在')
    if (row.status !== 'pending') throw new Error('记忆提案已经处理过')
    if (row.project_id === null) throw new Error('项目记忆提案缺少项目')
    const project = getProject(db, row.project_id)
    if (project === undefined || project.status !== 'active') throw new Error('项目不存在或不可写')
    if (project.ownerBotId !== input.resolverBotId) throw new Error('只有项目负责人可以处理该项目记忆')

    if (containsSecret(input.note ?? '')) throw new Error('处理说明含敏感信息')
    if (input.accept && hasPrivateData([row.title, row.content, readJson(row.evidence, [])])) throw new Error('旧提案含敏感信息，请拒绝后重新提交')
    if (!input.accept) {
      db.prepare(
        `UPDATE memory_proposals SET status = 'rejected', resolver_bot_id = ?, resolution_note = ?, resolved_at = ?
         WHERE id = ?`,
      ).run(input.resolverBotId, input.note ?? '', input.now, input.proposalId)
    } else {
      if (row.operation === 'insert') {
        db.prepare(
          `INSERT INTO public_memory
            (id, project_id, kind, title, content, owner_bot_id, author_bot_id, evidence, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          `mem_${row.id}`,
          row.project_id,
          row.kind,
          row.title,
          row.content,
          project.ownerBotId,
          row.actor_bot_id,
          row.evidence,
          input.now,
          input.now,
        )
      } else {
        const target = db.prepare('SELECT * FROM public_memory WHERE id = ?').get(row.target_memory_id ?? '') as
          | PublicMemoryRow
          | undefined
        if (target === undefined || target.status !== 'active' || target.project_id !== row.project_id) {
          throw new Error('目标记忆不存在或已变化')
        }
        if (target.version !== row.base_version) throw new Error('目标记忆已被更新，请重新提交')
        if (row.operation === 'update') {
          db.prepare(
            `UPDATE public_memory SET kind = ?, title = ?, content = ?, author_bot_id = ?, evidence = ?,
               version = version + 1, updated_at = ? WHERE id = ?`,
          ).run(row.kind, row.title, row.content, row.actor_bot_id, row.evidence, input.now, target.id)
        } else {
          db.prepare(
            `UPDATE public_memory SET status = 'tombstone', deleted_at = ?, deleted_by = ?, version = version + 1,
               updated_at = ? WHERE id = ?`,
          ).run(input.now, input.resolverBotId, input.now, target.id)
        }
      }
      db.prepare(
        `UPDATE memory_proposals SET status = 'accepted', resolver_bot_id = ?, resolution_note = ?, resolved_at = ?
         WHERE id = ?`,
      ).run(input.resolverBotId, input.note ?? '', input.now, input.proposalId)
    }
    appendAuditChain(db, {
      kind: input.accept ? 'memory.proposal.accepted' : 'memory.proposal.rejected',
      actor: input.resolverBotId,
      subject: input.proposalId,
      detail: { projectId: row.project_id, operation: row.operation },
      now: input.now,
    })
    return proposalFromRow(
      db.prepare('SELECT * FROM memory_proposals WHERE id = ?').get(input.proposalId) as unknown as ProposalRow,
    )
  })
}

export function listPublicMemory(
  db: DatabaseSync,
  options: { readonly projectId?: string; readonly includeDeleted?: boolean; readonly limit?: number } = {},
): readonly PublicMemoryItem[] {
  const limit = Math.max(1, Math.min(1000, options.limit ?? 200))
  const clauses: string[] = []
  const params: (string | number)[] = []
  if (options.projectId !== undefined) {
    clauses.push('project_id = ?')
    params.push(options.projectId)
  }
  if (!options.includeDeleted) clauses.push("status = 'active'")
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  params.push(limit)
  const rows = db
    .prepare(`SELECT * FROM public_memory ${where} ORDER BY updated_at DESC, id LIMIT ?`)
    .all(...params) as unknown as readonly PublicMemoryRow[]
  return rows.map(publicMemoryFromRow)
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function appendAuditChain(
  db: DatabaseSync,
  input: {
    readonly kind: string
    readonly actor: string
    readonly subject?: string
    readonly detail?: Readonly<Record<string, unknown>>
    readonly now: number
    readonly eventId?: string
  },
): AuditChainEntry {
  return transaction(db, () => {
    const previous = db.prepare('SELECT hash FROM audit_chain ORDER BY seq DESC LIMIT 1').get() as
      | { readonly hash: string }
      | undefined
    const prevHash = previous?.hash ?? 'GENESIS'
    const eventId = input.eventId ?? randomUUID()
    const serialized = maskedJson(input.detail ?? {})
    const detailText = serialized.length <= 6000 ? serialized : '{"truncated":true}'
    const subject = maskSecrets(input.subject ?? '').text.slice(0, 500)
    const kind = maskSecrets(input.kind).text
    const actor = maskSecrets(input.actor).text
    const hash = sha256(
      JSON.stringify([prevHash, eventId, kind, actor, subject, detailText, input.now]),
    )
    db.prepare(
      `INSERT INTO audit_chain (event_id, kind, actor, subject, detail, prev_hash, hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(eventId, kind, actor, subject, detailText, prevHash, hash, input.now)
    const row = db.prepare('SELECT * FROM audit_chain WHERE event_id = ?').get(eventId) as unknown as AuditChainRow
    return {
      seq: row.seq,
      eventId: row.event_id,
      kind: row.kind,
      actor: row.actor,
      subject: row.subject,
      detail: readJson<Record<string, unknown>>(row.detail, {}),
      prevHash: row.prev_hash,
      hash: row.hash,
      createdAt: row.created_at,
    }
  })
}

export function verifyAuditChain(db: DatabaseSync): {
  readonly ok: boolean
  readonly checked: number
  readonly brokenAt: number | null
} {
  const rows = db.prepare('SELECT * FROM audit_chain ORDER BY seq').all() as unknown as readonly AuditChainRow[]
  let prevHash = 'GENESIS'
  for (const row of rows) {
    if (row.prev_hash !== prevHash) return { ok: false, checked: rows.length, brokenAt: row.seq }
    const expected = sha256(
      JSON.stringify([row.prev_hash, row.event_id, row.kind, row.actor, row.subject, row.detail, row.created_at]),
    )
    if (row.hash !== expected) return { ok: false, checked: rows.length, brokenAt: row.seq }
    prevHash = row.hash
  }
  return { ok: true, checked: rows.length, brokenAt: null }
}

export function recordBackupRun(
  db: DatabaseSync,
  input: {
    readonly kind: string
    readonly file: string
    readonly sha256: string
    readonly bytes: number
    readonly integrity: string
    readonly now: number
    readonly expiresAt: number
  },
): void {
  db.prepare(
    `INSERT INTO backup_runs (kind, file, sha256, bytes, integrity, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(input.kind, input.file, input.sha256, input.bytes, input.integrity, input.now, input.expiresAt)
}
