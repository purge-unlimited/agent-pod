import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { localDate, wallClock } from 'pod-domain'
import { appendAuditChain, backupPublicMemory } from 'pod-store'

const TIMEZONE = 'Asia/Shanghai'
const BACKUP_HOUR = 3
const running = new WeakSet<DatabaseSync>()

/** Tick independently of whole-database maintenance. */
export class PublicMemoryMaintenance {
  private readonly db: DatabaseSync
  private readonly backupDir: string

  constructor(db: DatabaseSync, dataRoot: string) {
    this.db = db
    this.backupDir = join(dataRoot, 'backups')
  }

  lastBackupAt(): number | null {
    const row = this.db
      .prepare("SELECT created_at FROM backup_runs WHERE kind = 'public-memory' ORDER BY created_at DESC, id DESC LIMIT 1")
      .get() as { readonly created_at?: number } | undefined
    return row?.created_at ?? null
  }

  /** Run today's backup if due. A failed attempt rejects and can be retried. */
  async tick(now: number): Promise<boolean> {
    if (wallClock(now, TIMEZONE).hour < BACKUP_HOUR || running.has(this.db)) return false

    const day = localDate(now, TIMEZONE)
    const eventId = `public-memory.backup:${day}`
    if (this.db.prepare('SELECT 1 FROM audit_chain WHERE event_id = ?').get(eventId) !== undefined) return false

    running.add(this.db)
    try {
      const result = await backupPublicMemory(this.db, this.backupDir, day, now)
      appendAuditChain(this.db, {
        eventId,
        kind: 'public-memory.backup',
        actor: 'system',
        subject: day,
        detail: { sha256: result.sha256, bytes: result.bytes, integrity: result.integrity },
        now,
      })
      return true
    } finally {
      running.delete(this.db)
    }
  }
}
