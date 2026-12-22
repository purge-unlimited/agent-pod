import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { listPublicMemoryBackups, verifyAuditChain } from 'pod-store'
import { migrate } from '../../store/src/migrations.ts'
import { PublicMemoryMaintenance } from '../src/core/public-memory-maintenance.ts'

const due = Date.parse('2026-11-27T19:00:00Z') // November 28, 03:00 in Shanghai

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'public-memory-maintenance-'))
  const db = new DatabaseSync(':memory:')
  t.after(() => {
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  migrate(db)
  return { root, db, maintenance: new PublicMemoryMaintenance(db, root) }
}

test('runs once per Shanghai day at or after 03:00 and audits the verified snapshot', async (t) => {
  const { root, db, maintenance } = fixture(t)
  const second = new PublicMemoryMaintenance(db, root)
  const dir = join(root, 'backups')

  assert.equal(await maintenance.tick(due - 1), false)
  assert.deepEqual(listPublicMemoryBackups(dir), [])
  assert.deepEqual(await Promise.all([maintenance.tick(due), second.tick(due)]), [true, false])
  assert.equal(await new PublicMemoryMaintenance(db, root).tick(due + 60_000), false)
  assert.equal(maintenance.lastBackupAt(), due)
  assert.deepEqual(listPublicMemoryBackups(dir), ['public-memory-2026-11-28.db'])

  const [run] = db.prepare('SELECT kind, file, sha256, integrity FROM backup_runs').all()
  const file = join(dir, 'public-memory-2026-11-28.db')
  const sha256 = createHash('sha256').update(readFileSync(file)).digest('hex')
  assert.equal(run?.file, file)
  assert.equal(run?.kind, 'public-memory')
  assert.equal(run?.integrity, 'ok')
  assert.equal(run?.sha256, sha256)
  assert.deepEqual(verifyAuditChain(db), { ok: true, checked: 1, brokenAt: null })
  const event = db.prepare('SELECT kind, subject, detail FROM audit_chain').get()
  assert.equal(event?.kind, 'public-memory.backup')
  assert.equal(event?.subject, '2026-11-28')
  assert.equal(JSON.parse(String(event?.detail)).sha256, sha256)
})

test('retains five snapshots while preserving the append-only audit history', async (t) => {
  const { root, db, maintenance } = fixture(t)
  for (let day = 0; day < 6; day++) {
    assert.equal(await maintenance.tick(due + day * 86_400_000 + 60_000), true)
  }
  assert.deepEqual(listPublicMemoryBackups(join(root, 'backups')), [
    'public-memory-2026-12-03.db',
    'public-memory-2026-12-02.db',
    'public-memory-2026-12-01.db',
    'public-memory-2026-11-30.db',
    'public-memory-2026-11-29.db',
  ])
  assert.deepEqual(verifyAuditChain(db), { ok: true, checked: 6, brokenAt: null })
})

test('retries a failed backup on the same day', async (t) => {
  const { root, db, maintenance } = fixture(t)
  const dir = join(root, 'backups')
  writeFileSync(dir, '')
  await assert.rejects(maintenance.tick(due))
  assert.equal(verifyAuditChain(db).checked, 0)

  rmSync(dir)
  assert.equal(await maintenance.tick(due + 60_000), true)
  assert.equal(await maintenance.tick(due + 120_000), false)
  assert.equal(verifyAuditChain(db).checked, 1)
})
