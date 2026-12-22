import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  getExternalAgentSession,
  setExternalAgentSession,
} from 'pod-store'
import type { Bot, PodSession } from 'pod-domain'
import type { PodRuntime } from '../pod.ts'
import {
  runCodexCli,
  type CodexCliKind,
  type CodexCliRequest,
  type CodexCliResult,
  type CodexCliSandbox,
} from '../agent-adapters/codex-cli.ts'
import type { ToolDefinition } from '../dsh.ts'

const queues = new Map<string, Promise<void>>()
export type ExternalAgentRunner = (request: CodexCliRequest) => Promise<CodexCliResult>

const RESULT_SCHEMA = {
  type: 'object',
  properties: {
    text: { type: 'string' },
    sessionRef: { type: 'string' },
    tokens: { type: 'number' },
    worker: { type: 'string' },
    continued: { type: 'boolean' },
  },
  required: ['text', 'sessionRef', 'tokens', 'worker', 'continued'],
  additionalProperties: false,
} as const

function toolName(kind: CodexCliKind): 'codex_gpt' | 'codex_deepseek' {
  return kind === 'codex-gpt' ? 'codex_gpt' : 'codex_deepseek'
}

function usableTask(value: unknown, context: unknown): string {
  if (!value || typeof value !== 'object') throw new Error('任务参数必须是对象')
  const task = (value as Record<string, unknown>).task
  if (typeof task !== 'string' || task.trim() === '') throw new Error('task 不能为空')
  const extra = typeof context === 'string' ? context.trim() : ''
  return extra ? `${extra}\n\n${task.trim()}` : task.trim()
}

export function buildExternalPrompt(bot: Bot, task: string, session: PodSession): string {
  return [
    `You are the external ${bot.name} worker for Agent Pod. This conversation belongs to exactly one task.`,
    `Role: ${bot.title || bot.name}`,
    `Duties: ${bot.card.duties || bot.persona}`,
    bot.card.strengths ? `Strengths: ${bot.card.strengths}` : '',
    bot.card.notResponsible ? `Not responsible for: ${bot.card.notResponsible}` : '',
    `Task folder: ${join('@WORKSPACE@', session.folder)}`,
    'Work directly on the assigned task. Return a concrete result, changed files or commands when applicable, and evidence.',
    'The Agent Pod bot is the coordinator. Report facts and evidence it can relay without inventing or filling gaps.',
    'Do not claim a test or command ran unless it actually ran. Do not expose secrets in the answer.',
    '',
    'TASK:',
    task,
  ].filter(Boolean).join('\n')
}

export function buildExternalFollowUp(kind: CodexCliKind, task: string): string {
  const worker = kind === 'codex-gpt' ? 'GPT Codex' : 'DeepSeek Codex'
  return [
    `Continue only the assigned task in this external ${worker} conversation.`,
    'Do not repeat completed work. Inspect the current files and state before changing them.',
    'Return the updated concrete result and evidence for the Agent Pod coordinator to relay.',
    '',
    'TASK UPDATE:',
    task,
  ].join('\n')
}

/** Each task/page gets its own external context; follow-ups for that task resume only that context. */
export function externalScopeId(session: PodSession): string {
  return session.taskId ? `task:${session.taskId}` : `session:${session.id}`
}

function serialKey(botId: string, kind: CodexCliKind): string {
  return `${botId}:${kind}`
}

async function exclusive<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve()
  let release = (): void => undefined
  const current = new Promise<void>((done) => {
    release = done
  })
  const tail = previous.then(() => current)
  queues.set(key, tail)
  await previous.catch(() => undefined)
  try {
    return await work()
  } finally {
    release()
    if (queues.get(key) === tail) queues.delete(key)
  }
}

function definition(
  pod: PodRuntime,
  session: PodSession,
  kind: CodexCliKind,
  runner: ExternalAgentRunner,
): ToolDefinition {
  const bot = pod.bots.get(session.botId)
  if (!bot) throw new Error('外部 Agent 工具找不到当前 Bot')
  const name = toolName(kind)
  return {
    name,
    description:
      kind === 'codex-gpt'
        ? '调用独立的 GPT Codex 工作线程。用于高难编程、架构判断和只读核验。每个任务新开线程，同一任务的后续只续自己的线程；返回真实输出和证据，本 Bot 再用 reply/report 交给用户。'
        : '调用独立的 DeepSeek Codex 工作线程。用于日常代码修改、调试和测试。每个任务新开线程，同一任务的后续只续自己的线程；返回真实输出和证据，本 Bot 再用 reply/report 交给用户。',
    parameters: {
      type: 'object',
      properties: {
        task: { type: 'string', description: '自包含的任务、背景、约束和期望输出。' },
        context: { type: 'string', description: '可选的当前任务补充背景。' },
      },
      required: ['task'],
      additionalProperties: false,
    },
    output: {
      schema: RESULT_SCHEMA,
      render(_args, value) {
        const text = value && typeof value === 'object' && typeof (value as Record<string, unknown>).text === 'string'
          ? String((value as Record<string, unknown>).text)
          : ''
        return [{ type: 'text', text }]
      },
    },
    timeoutMs: 20 * 60_000,
    async execute(args, exec) {
      return exclusive(serialKey(bot.id, kind), async () => {
        const task = usableTask(args, args && typeof args === 'object' ? (args as Record<string, unknown>).context : '')
        const workspace = resolve(pod.sessions.workspaceRoot, session.folder || '.')
        const scopeId = externalScopeId(session)
        const sessionRef = getExternalAgentSession(pod.db, {
          botId: bot.id,
          agentKind: kind,
          scopeId,
        }) ?? ''
        const continued = sessionRef !== ''
        const prompt = (continued ? buildExternalFollowUp(kind, task) : buildExternalPrompt(bot, task, session))
          .replaceAll('@WORKSPACE@', pod.sessions.workspaceRoot)
        const home = kind === 'codex-gpt' ? join(homedir(), '.codex-gpt') : join(homedir(), '.codex')
        const result = await runner({
          profile: {
            kind,
            command: process.env.CODEX_CLI_PATH || 'codex',
            home,
            proxy: process.env.HTTPS_PROXY || process.env.https_proxy || '',
          },
          prompt,
          cwd: workspace,
          sandbox: (bot.toolProfile === 'exec' ? 'workspace-write' : 'read-only') satisfies CodexCliSandbox,
          sessionRef,
          signal: exec.signal,
        })
        if (result.sessionRef && result.sessionRef !== sessionRef) {
          setExternalAgentSession(pod.db, {
            botId: bot.id,
            agentKind: kind,
            scopeId,
            taskId: session.taskId,
            roomId: session.roomId,
            sessionRef: result.sessionRef,
            now: pod.now(),
          })
        }
        pod.audit.record('external-agent.run', bot.id, session.id, {
          agent: kind,
          ok: true,
          tokens: result.tokens,
          continued,
          scopeId,
        })
        return {
          text: result.content,
          sessionRef: result.sessionRef,
          tokens: result.tokens,
          worker: kind,
          continued,
        }
      })
    },
  }
}

export function externalAgentTools(
  pod: PodRuntime,
  session: PodSession,
  runner: ExternalAgentRunner = runCodexCli,
): readonly ToolDefinition[] {
  if (session.kind !== 'task' && session.kind !== 'coord') return []
  const bot = pod.bots.get(session.botId)
  if (!bot) throw new Error('外部 Agent 工具找不到当前 Bot')
  if (bot.executor === 'codex-gpt') return [definition(pod, session, 'codex-gpt', runner)]
  if (bot.executor === 'codex-deepseek') return [definition(pod, session, 'codex-deepseek', runner)]
  return []
}
