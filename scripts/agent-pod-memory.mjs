#!/usr/bin/env node

import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  backupPublicMemory,
  findProjectBySlug,
  listProjects,
  listPublicMemory,
  openDatabase,
  proposeMemoryChange,
  resolveMemoryProposal,
  verifyAuditChain,
} from '../packages/store/src/index.ts'

const [command, ...raw] = process.argv.slice(2)

function args(argv) {
  const result = {}
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token?.startsWith('--')) throw new Error(`无法识别的参数：${token}`)
    const key = token.slice(2)
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) result[key] = true
    else {
      result[key] = value
      index += 1
    }
  }
  return result
}

function required(options, key) {
  const value = options[key]
  if (typeof value !== 'string' || value === '') throw new Error(`缺少 --${key}`)
  return value
}

function dataRoot() {
  return process.env.AGENT_POD_DATA || join(homedir(), '.dsh', 'agent-pod', 'data')
}

function database() {
  return openDatabase(process.env.AGENT_POD_DB || join(dataRoot(), 'agent-pod.db'))
}

function localDay(now = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(now))
}

function printMemory(items) {
  if (items.length === 0) {
    process.stdout.write('（无公共记忆）\n')
    return
  }
  for (const item of items) {
    process.stdout.write(`## ${item.title}\n`)
    process.stdout.write(`- id: ${item.id}\n`)
    process.stdout.write(`- project: ${item.projectId ?? 'global'}\n`)
    process.stdout.write(`- kind: ${item.kind}; version: ${item.version}\n`)
    process.stdout.write(`${item.content}\n`)
    if (item.evidence.length > 0) process.stdout.write(`- evidence: ${JSON.stringify(item.evidence)}\n`)
    process.stdout.write('\n')
  }
}

const options = args(raw)

if (command === 'read') {
  const db = database()
  try {
    let projectId
    if (typeof options.project === 'string') {
      const project = findProjectBySlug(db, options.project)
      if (!project) throw new Error(`找不到项目：${options.project}`)
      projectId = project.id
    }
    printMemory(listPublicMemory(db, { projectId }))
  } finally {
    db.close()
  }
} else if (command === 'projects') {
  const db = database()
  try {
    for (const project of listProjects(db, options.all === true)) {
      process.stdout.write(`${project.slug}\t${project.status}\t${project.ownerBotId}\t${project.title}\n`)
    }
  } finally {
    db.close()
  }
} else if (command === 'propose') {
  const db = database()
  try {
    const project = findProjectBySlug(db, required(options, 'project'))
    if (!project) throw new Error(`找不到项目：${options.project}`)
    const proposal = proposeMemoryChange(db, {
      id: `proposal_${randomUUID()}`,
      actorBotId: required(options, 'actor'),
      projectId: project.id,
      operation: String(options.operation || 'insert'),
      targetMemoryId: typeof options.target === 'string' ? options.target : null,
      kind: String(options.kind || 'fact'),
      title: required(options, 'title'),
      content: typeof options.content === 'string' ? options.content : '',
      evidence: typeof options.evidence === 'string' ? [options.evidence] : [],
      now: Date.now(),
    })
    process.stdout.write(`${JSON.stringify(proposal)}\n`)
  } finally {
    db.close()
  }
} else if (command === 'resolve') {
  const db = database()
  try {
    const proposal = resolveMemoryProposal(db, {
      proposalId: required(options, 'proposal'),
      resolverBotId: required(options, 'actor'),
      accept: options.reject !== true,
      note: typeof options.note === 'string' ? options.note : '',
      now: Date.now(),
    })
    process.stdout.write(`${JSON.stringify(proposal)}\n`)
  } finally {
    db.close()
  }
} else if (command === 'audit') {
  const db = database()
  try {
    process.stdout.write(`${JSON.stringify(verifyAuditChain(db))}\n`)
  } finally {
    db.close()
  }
} else if (command === 'backup') {
  const db = database()
  try {
    const day = typeof options.day === 'string' ? options.day : localDay()
    const result = await backupPublicMemory(db, join(dataRoot(), '..', 'backups'), day, Date.now())
    process.stdout.write(`${JSON.stringify(result)}\n`)
  } finally {
    db.close()
  }
} else {
  process.stderr.write([
    '用法：',
    '  agent-pod-memory.mjs read [--project SLUG]',
    '  agent-pod-memory.mjs projects [--all]',
    '  agent-pod-memory.mjs propose --project SLUG --actor BOT --kind KIND --title TITLE --content TEXT [--evidence TEXT]',
    '  agent-pod-memory.mjs resolve --proposal ID --actor OWNER_BOT [--reject] [--note TEXT]',
    '  agent-pod-memory.mjs audit',
    '  agent-pod-memory.mjs backup [--day YYYY-MM-DD]',
    '',
  ].join('\n'))
  process.exitCode = 1
}
