import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { migrate } from '../../store/src/migrations.ts'
import { buildCodexArgs } from '../src/agent-adapters/codex-cli.ts'
import { AgentPodLlmAdapter, buildAgentPrompt } from '../src/agent-pod-llm.ts'

test('Codex 新窗口包含固定沙箱和工作目录', () => {
  const args = buildCodexArgs(
    {
      prompt: 'inspect',
      cwd: 'C:\\work',
      sandbox: 'read-only',
      sessionRef: '',
      reasoningEffort: 'high',
    },
    'C:\\tmp\\last.txt',
  )
  assert.equal(args[0], 'exec')
  assert.equal(args.includes('--sandbox=read-only'), true)
  assert.equal(args.includes('model_reasoning_effort=high'), true)
  assert.equal(args.includes('-C'), true)
  assert.equal(args.at(-1), 'inspect')
})

test('Codex 已有窗口用 resume，不偷偷新建', () => {
  const args = buildCodexArgs(
    {
      prompt: 'continue',
      cwd: 'C:\\work',
      sandbox: 'read-only',
      sessionRef: 'thread-123',
    },
    'C:\\tmp\\last.txt',
  )
  assert.deepEqual(args.slice(0, 3), ['exec', 'resume', 'thread-123'])
  assert.equal(args.includes('-C'), false)
  assert.equal(args.at(-1), 'continue')
})

test('外部 Agent 的提示只带当前轮；首次交接才带历史', () => {
  const options = {
    provider: 'agent-pod-gpt',
    model: 'gpt-native',
    system: 'role card',
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'old task' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'old answer' }] },
      { role: 'user', content: [{ type: 'text', text: 'new task' }] },
    ],
  }
  const resumed = buildAgentPrompt(options, true)
  assert.match(resumed, /new task/)
  assert.doesNotMatch(resumed, /old task/)
  const initial = buildAgentPrompt(options, false)
  assert.match(initial, /old task/)
  assert.match(initial, /old answer/)
})

test('Agent Pod 暴露两个独立模型路由', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    migrate(db)
    const adapter = new AgentPodLlmAdapter({
      db,
      workspaceRoot: 'C:\\workspace',
      dsHome: 'C:\\Users\\example\\.codex',
      gptHome: 'C:\\Users\\example\\.codex-gpt',
      command: 'codex',
      proxy: 'http://proxy.example:8080',
    })
    assert.equal(adapter.providerInfo('agent-pod-gpt').name, 'Agent Pod · GPT Codex')
    assert.equal((await adapter.listModels('agent-pod-gpt'))[0]?.id, 'gpt-native')
    assert.equal((await adapter.listModels('agent-pod-deepseek'))[0]?.id, 'deepseek-flash')
  } finally {
    db.close()
  }
})
