import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { recordBackupRun } from './agent-pod.ts'
import { transaction } from './json.ts'

const BACKUP_PATTERN = /^pod-(\d{4}-\d{2}-\d{2})\.db$/
const PUBLIC_MEMORY_PATTERN = /^public-memory-(\d{4}-\d{2}-\d{2})\.db$/

export const PUBLIC_MEMORY_BACKUP_KEEP = 5

/**
 * 用 SQLite 的在线备份接口把库复制一份，再只保留最近 keep 份。
 * 同一天重复调用会覆盖当天那份。
 * @param day - 本地日期 YYYY-MM-DD，决定文件名。
 * @returns 备份文件的绝对路径。
 */
export async function backupDatabase(db: DatabaseSync, dir: string, day: string, keep: number): Promise<string> {
  return backupDatabaseAs(db, dir, 'pod', day, keep)
}

async function backupDatabaseAs(
  db: DatabaseSync,
  dir: string,
  prefix: string,
  day: string,
  keep: number,
): Promise<string> {
  mkdirSync(dir, { recursive: true })
  const target = join(dir, `${prefix}-${day}.db`)
  rmSync(target, { force: true })
  await backup(db, target)
  const pattern = prefix === 'pod' ? BACKUP_PATTERN : PUBLIC_MEMORY_PATTERN
  const stale = readdirSync(dir)
    .filter((name) => pattern.test(name))
    .sort()
    .reverse()
    .slice(keep)
  for (const name of stale) rmSync(join(dir, name), { force: true })
  return target
}

export function listBackups(dir: string): readonly string[] {
  try {
    return readdirSync(dir)
      .filter((name) => BACKUP_PATTERN.test(name))
      .sort()
      .reverse()
  } catch {
    return []
  }
}

/**
 * 公共记忆每天一份一致快照，保留最近 5 份。
 * 备份后校验 SHA-256 和 SQLite integrity_check，并把结果记入 backup_runs。
 */
export async function backupPublicMemory(
  db: DatabaseSync,
  dir: string,
  day: string,
  now: number,
  keep = PUBLIC_MEMORY_BACKUP_KEEP,
): Promise<{ readonly file: string; readonly sha256: string; readonly bytes: number; readonly integrity: string }> {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `public-memory-${day}.db`)
  rmSync(file, { force: true })
  const snapshot = new DatabaseSync(file)
  try {
    snapshot.exec(`
      PRAGMA journal_mode = DELETE;
      CREATE TABLE backup_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE agent_profiles (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, command TEXT NOT NULL,
        home TEXT NOT NULL, config TEXT NOT NULL, capabilities TEXT NOT NULL,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE projects (
        id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
        root_path TEXT NOT NULL UNIQUE, owner_bot_id TEXT NOT NULL, status TEXT NOT NULL,
        version INTEGER NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL, deleted_at INTEGER, purge_after INTEGER
      );
      CREATE TABLE public_memory (
        id TEXT PRIMARY KEY, project_id TEXT, kind TEXT NOT NULL, title TEXT NOT NULL,
        content TEXT NOT NULL, owner_bot_id TEXT NOT NULL, author_bot_id TEXT NOT NULL,
        version INTEGER NOT NULL, evidence TEXT NOT NULL, status TEXT NOT NULL,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        deleted_at INTEGER, deleted_by TEXT
      );
      CREATE TABLE memory_proposals (
        id TEXT PRIMARY KEY, actor_bot_id TEXT NOT NULL, project_id TEXT,
        operation TEXT NOT NULL, target_memory_id TEXT, kind TEXT NOT NULL,
        title TEXT NOT NULL, content TEXT NOT NULL, evidence TEXT NOT NULL,
        base_version INTEGER, status TEXT NOT NULL, resolver_bot_id TEXT,
        resolution_note TEXT NOT NULL, created_at INTEGER NOT NULL, resolved_at INTEGER
      );
      CREATE TABLE audit_chain (
        seq INTEGER PRIMARY KEY, event_id TEXT NOT NULL UNIQUE, kind TEXT NOT NULL,
        actor TEXT NOT NULL, subject TEXT NOT NULL, detail TEXT NOT NULL,
        prev_hash TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL
      );
      CREATE TRIGGER audit_chain_append_only_update BEFORE UPDATE ON audit_chain
        BEGIN SELECT RAISE(ABORT, 'audit_chain is append-only'); END;
      CREATE TRIGGER audit_chain_append_only_delete BEFORE DELETE ON audit_chain
        BEGIN SELECT RAISE(ABORT, 'audit_chain is append-only'); END;
    `)
    const copy = transaction(db, () => {
      copyRows(db, snapshot, 'agent_profiles', [
        'id', 'name', 'kind', 'command', 'home', 'config', 'capabilities', 'created_at', 'updated_at',
      ])
      copyRows(db, snapshot, 'projects', [
        'id', 'slug', 'title', 'root_path', 'owner_bot_id', 'status', 'version', 'created_by',
        'created_at', 'updated_at', 'deleted_at', 'purge_after',
      ])
      copyRows(db, snapshot, 'public_memory', [
        'id', 'project_id', 'kind', 'title', 'content', 'owner_bot_id', 'author_bot_id', 'version',
        'evidence', 'status', 'created_at', 'updated_at', 'deleted_at', 'deleted_by',
      ])
      copyRows(db, snapshot, 'memory_proposals', [
        'id', 'actor_bot_id', 'project_id', 'operation', 'target_memory_id', 'kind', 'title',
        'content', 'evidence', 'base_version', 'status', 'resolver_bot_id', 'resolution_note',
        'created_at', 'resolved_at',
      ])
      copyRows(db, snapshot, 'audit_chain', [
        'seq', 'event_id', 'kind', 'actor', 'subject', 'detail', 'prev_hash', 'hash', 'created_at',
      ])
      const version = db.prepare('PRAGMA user_version').get() as { readonly user_version?: number } | undefined
      snapshot.prepare('INSERT INTO backup_meta (key, value) VALUES (?, ?)').run('schema_version', String(version?.user_version ?? 0))
      snapshot.prepare('INSERT INTO backup_meta (key, value) VALUES (?, ?)').run('created_at', String(now))
      return true
    })
    void copy
  } finally {
    snapshot.close()
  }
  const stale = readdirSync(dir)
    .filter((name) => PUBLIC_MEMORY_PATTERN.test(name))
    .sort()
    .reverse()
    .slice(keep)
  for (const name of stale) rmSync(join(dir, name), { force: true })
  const bytes = statSync(file).size
  const sha256 = createHash('sha256').update(readFileSync(file)).digest('hex')
  const check = new DatabaseSync(file)
  let integrity = 'unknown'
  try {
    const row = check.prepare('PRAGMA integrity_check').get() as { readonly integrity_check?: string } | undefined
    integrity = row?.integrity_check ?? 'unknown'
  } finally {
    check.close()
  }
  if (integrity !== 'ok') throw new Error(`公共记忆备份完整性检查失败：${integrity}`)
  const expiresAt = now + keep * 86_400_000
  recordBackupRun(db, {
    kind: 'public-memory',
    file,
    sha256,
    bytes,
    integrity,
    now,
    expiresAt,
  })
  return { file, sha256, bytes, integrity }
}

function copyRows(
  source: DatabaseSync,
  target: DatabaseSync,
  table: string,
  columns: readonly string[],
): void {
  const rows = source.prepare(`SELECT ${columns.join(', ')} FROM ${table}`).all()
  if (rows.length === 0) return
  const insert = target.prepare(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
  )
  for (const row of rows) insert.run(...columns.map((column) => row[column] as string | number | null))
}

export function listPublicMemoryBackups(dir: string): readonly string[] {
  try {
    return readdirSync(dir)
      .filter((name) => PUBLIC_MEMORY_PATTERN.test(name))
      .sort()
      .reverse()
  } catch {
    return []
  }
}
