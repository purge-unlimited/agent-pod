import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { botConfig, type Bot, type PodSession } from 'pod-domain'
import type { CodexCliRequest } from '../src/agent-adapters/codex-cli.ts'
import type { PodRuntime } from '../src/pod.ts'
import { externalAgentTools, externalScopeId, type ExternalAgentRunner } from '../src/tools/external-agent.ts'
import { insertBot } from '../../store/src/bots.ts'
import { migrate } from '../../store/src/migrations.ts'

function bot(): Bot {
  return {
    id: 'bot_ds',
    name: 'DS 编程',
    role: 'member',
    title: '工程师',
    persona: '执行代码修改和测试。',
    personaSource: 'user',
    avatar: 'icon:coder',
    capabilities: ['代码实现'],
    card: { duties: '执行代码修改和测试', strengths: '', notResponsible: '', askWho: '' },
    model: null,
    executor: 'codex-deepseek',
    toolProfile: 'exec',
    temporary: false,
    createdAt: 1,
    updatedAt: 1,
    archivedAt: null,
  }
}

function session(taskId: string): PodSession {
  return {
    id: `session_${taskId}`,
    botId: 'bot_ds',
    kind: 'task',
    roomId: 'room_one',
    taskId,
    segment: 1,
    preset: 'agent-pod',
    folder: `tasks/${taskId}`,
    status: 'active',
    inputTokens: 0,
    outputTokens: 0,
    cacheTokens: 0,
    contextTokens: 0,
    cost: 0,
    steps: 0,
    tainted: false,
    createdAt: 1,
    lastActiveAt: null,
    retiredAt: null,
  }
}

test('each task gets a fresh external Codex thread and only its follow-up resumes it', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    migrate(db)
    const dsBot = bot()
    insertBot(db, {
      id: dsBot.id,
      role: 'member',
      config: botConfig(dsBot),
      personaSource: 'user',
      now: 1,
    })
    const requests: CodexCliRequest[] = []
    const runner: ExternalAgentRunner = async (request) => {
      requests.push(request)
      return {
        sessionRef: request.sessionRef || `thread-${requests.length}`,
        content: `result-${requests.length}`,
        tokens: 100 + requests.length,
        exitCode: 0,
        stderr: '',
      }
    }
    const pod = {
      db,
      bots: { get: (id: string) => (id === dsBot.id ? dsBot : undefined) },
      sessions: { workspaceRoot: 'C:\\workspace' },
      now: () => 1_000,
      audit: { record: () => undefined },
    } as unknown as PodRuntime
    const first = session('task_one')
    const second = session('task_two')
    assert.equal(externalScopeId(first), 'task:task_one')
    assert.equal(externalScopeId(second), 'task:task_two')

    const firstTools = externalAgentTools(pod, first, runner)
    const secondTools = externalAgentTools(pod, second, runner)
    assert.deepEqual(firstTools.map((tool) => tool.name), ['codex_deepseek'])
    const firstTool = firstTools.find((tool) => tool.name === 'codex_deepseek')
    const secondTool = secondTools.find((tool) => tool.name === 'codex_deepseek')
    assert.ok(firstTool && secondTool)
    const exec = {
      signal: new AbortController().signal,
      concludeTurn: () => undefined,
      deferContext: () => undefined,
    }

    const initial = await firstTool.execute({ task: 'implement the change' }, exec) as Record<string, unknown>
    assert.equal(initial.sessionRef, 'thread-1')
    assert.equal(initial.continued, false)
    assert.match(requests[0]?.prompt ?? '', /Role: 工程师/)
    assert.equal(requests[0]?.sessionRef, '')

    const otherTask = await secondTool.execute({ task: 'review another task' }, exec) as Record<string, unknown>
    assert.equal(otherTask.sessionRef, 'thread-2')
    assert.equal(requests[1]?.sessionRef, '')
    assert.match(requests[1]?.prompt ?? '', /review another task/)

    const followUp = await firstTool.execute({ task: 'add the missing test' }, exec) as Record<string, unknown>
    assert.equal(followUp.sessionRef, 'thread-1')
    assert.equal(followUp.continued, true)
    assert.equal(requests[2]?.sessionRef, 'thread-1')
    assert.match(requests[2]?.prompt ?? '', /TASK UPDATE:\nadd the missing test/)
    assert.doesNotMatch(requests[2]?.prompt ?? '', /Role: 工程师/)
  } finally {
    db.close()
  }
})
