import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const dshHome = join(homedir(), '.dsh')
const database = join(dshHome, 'agent-pod', 'pod.db')
if (!existsSync(database)) throw new Error(`Agent Pod database not found: ${database}`)

const db = new DatabaseSync(database, { readOnly: true })
try {
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name))
  const bots = db.prepare(`
    SELECT id, name, title, role, executor, model, tool_profile, archived_at
    FROM bots
    WHERE purged_at IS NULL
    ORDER BY role = 'lead' DESC, created_at
  `).all()
  const rooms = db.prepare(`
    SELECT room.id, room.kind, room.title, room.topic, room.lead_bot_id, room.archived_at,
      group_concat(member.bot_id, ',') AS member_ids
    FROM rooms room
    LEFT JOIN room_members member ON member.room_id = room.id
    WHERE room.archived_at IS NULL
    GROUP BY room.id
    ORDER BY room.created_at
  `).all()
  const sessions = db.prepare(`
    SELECT id, bot_id, kind, room_id, task_id, preset, status, segment,
      input_tokens, output_tokens, cache_tokens, context_tokens
    FROM sessions
    WHERE status = 'active'
    ORDER BY created_at DESC
  `).all()
  const problems = tables.has('system_problems')
    ? db.prepare(`
      SELECT id, kind, detail, failures, started_at, updated_at
      FROM system_problems
      WHERE resolved_at IS NULL
      ORDER BY started_at DESC
    `).all()
    : []
  const integrity = db.prepare('PRAGMA integrity_check').get()

  let processes = ''
  try {
    const output = execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8' })
    processes = output.split(/\r?\n/).filter((line) => /DeepSeek Harness\.exe/i.test(line)).join('\n')
  } catch (error) {
    processes = error instanceof Error ? error.message : String(error)
  }

  const logsDir = join(dshHome, 'logs')
  const logs = existsSync(logsDir)
    ? readdirSync(logsDir)
      .filter((name) => name.endsWith('.log'))
      .sort()
      .slice(-3)
      .map((name) => {
        const text = readFileSync(join(logsDir, name), 'utf8')
        return {
          name,
          errors: text.split(/\r?\n/).filter((line) => /error|failed|exception/i.test(line)).slice(-20),
        }
      })
    : []

  console.log(JSON.stringify({ database, integrity, bots, rooms, sessions, problems, processes, logs }, null, 2))
} finally {
  db.close()
}
