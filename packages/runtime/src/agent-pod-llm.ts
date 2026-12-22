import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import {
  bindBotRuntime,
  getBot,
  getBotRuntime,
  getSession,
  openDatabase,
  setBotRuntimeStatus,
  upsertAgentProfile,
  type AgentKind,
} from 'pod-store'
import { runCodexCli, type CodexCliSandbox } from './agent-adapters/codex-cli.ts'
import type { HostContext } from './dsh.ts'

export const name = 'agent-pod-llm'
export const inject = ['llm']

interface AdapterConfig {
  readonly dataRoot?: string
  readonly workspaceRoot?: string
  readonly dsHome?: string
  readonly gptHome?: string
  readonly proxy?: string
  readonly codexCommand?: string
}

interface RequestBlock {
  readonly type: string
  readonly text?: string
}

interface RequestMessage {
  readonly role: string
  readonly content: readonly RequestBlock[]
}

interface GenerateOptions {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
  readonly messages: readonly RequestMessage[]
  readonly system?: string
  readonly sessionId?: string
  readonly signal?: AbortSignal
}

interface ModelInfo {
  readonly provider: 'agent-pod-deepseek' | 'agent-pod-gpt'
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly inputModalities?: readonly string[]
  readonly context?: { readonly contextWindow: number }
  readonly defaultMaxTokens?: number
  readonly reasoning?: {
    readonly efforts: readonly { readonly id: string; readonly name: string }[]
    readonly defaultEffort?: string
  }
}

interface StreamChunk {
  readonly type: string
  readonly [key: string]: unknown
}

interface LlmRegistry {
  registerAdapter(
    providers: readonly string[],
    adapter: AgentPodLlmAdapter,
  ): (() => void) & { replace(providers: readonly string[]): void }
}

type ProviderId = 'agent-pod-deepseek' | 'agent-pod-gpt'

const PROVIDERS: Readonly<Record<ProviderId, { readonly kind: AgentKind; readonly name: string; readonly model: string }>> = {
  'agent-pod-deepseek': {
    kind: 'codex-deepseek',
    name: 'Agent Pod · DeepSeek Codex',
    model: 'deepseek-flash',
  },
  'agent-pod-gpt': {
    kind: 'codex-gpt',
    name: 'Agent Pod · GPT Codex',
    model: 'gpt-native',
  },
}

function isProviderId(value: string): value is ProviderId {
  return value === 'agent-pod-deepseek' || value === 'agent-pod-gpt'
}

function textOf(message: RequestMessage): string {
  return message.content
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim()
}

export function buildAgentPrompt(options: GenerateOptions, hasSession: boolean): string {
  const current: string[] = []
  let lastAssistant = -1
  options.messages.forEach((message, index) => {
    if (message.role === 'assistant') lastAssistant = index
  })
  const relevant = options.messages.slice(lastAssistant + 1)
  for (const message of relevant) {
    if (message.role !== 'user' && message.role !== 'developer') continue
    const text = textOf(message)
    if (text) current.push(`[${message.role}]\n${text}`)
  }
  if (current.length === 0) {
    const latest = [...options.messages].reverse().find((message) => message.role === 'user' && textOf(message))
    if (latest) current.push(`[user]\n${textOf(latest)}`)
  }
  const parts = [
    '# Persistent Agent Pod context',
    options.system?.trim() || '(none)',
    '',
    hasSession ? '# Current turn' : '# Initial handoff and current turn',
  ]
  if (!hasSession) {
    const transcript = options.messages
      .slice(-16)
      .map((message) => {
        const text = textOf(message)
        return text ? `${message.role}: ${text.slice(0, 1600)}` : ''
      })
      .filter(Boolean)
    if (transcript.length) parts.push(transcript.join('\n\n'))
  }
  parts.push(current.join('\n\n') || '(empty request)')
  return parts.join('\n')
}

function contentCwd(workspaceRoot: string, sessionId: string | undefined, db: DatabaseSync): string {
  if (!sessionId) return workspaceRoot
  const session = getSession(db, sessionId)
  if (!session) return workspaceRoot
  const cwd = resolve(workspaceRoot, session.folder || '.')
  const rel = relative(workspaceRoot, cwd)
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('Bot 会话目录超出 Agent Pod 工作区')
  return cwd
}

export class AgentPodLlmAdapter {
  private readonly db: DatabaseSync
  private readonly workspaceRoot: string
  private readonly profiles: Readonly<Record<ProviderId, { readonly id: string; readonly home: string }>>
  private readonly command: string
  private readonly proxy: string
  private readonly queues = new Map<string, Promise<void>>()

  constructor(input: {
    readonly db: DatabaseSync
    readonly workspaceRoot: string
    readonly dsHome: string
    readonly gptHome: string
    readonly command: string
    readonly proxy: string
  }) {
    this.db = input.db
    this.workspaceRoot = input.workspaceRoot
    this.command = input.command
    this.proxy = input.proxy
    this.profiles = {
      'agent-pod-deepseek': { id: 'agent-codex-deepseek', home: input.dsHome },
      'agent-pod-gpt': { id: 'agent-codex-gpt', home: input.gptHome },
    }
  }

  providerInfo(provider: string): { readonly id: string; readonly name: string } {
    if (!isProviderId(provider)) throw new Error(`未知 Agent Pod 模型路由：${provider}`)
    return { id: provider, name: PROVIDERS[provider].name }
  }

  providerRetryPolicy(): undefined {
    return undefined
  }

  imageRequestPricing(): undefined {
    return undefined
  }

  imageRequestTarget(_provider: string, _model: string, image: { readonly width: number; readonly height: number }): {
    readonly width: number
    readonly height: number
    readonly maxBytes: number
  } {
    return { width: image.width, height: image.height, maxBytes: 20 * 1024 * 1024 }
  }

  async listModels(provider: string): Promise<readonly ModelInfo[]> {
    return [await this.resolveModel(provider, PROVIDERS[this.provider(provider)].model)]
  }

  async resolveModel(provider: string, model: string): Promise<ModelInfo> {
    const id = this.provider(provider)
    const expected = PROVIDERS[id].model
    if (model !== expected) throw new Error(`模型 ${model} 不属于路由 ${provider}`)
    return {
      provider: id,
      id: model,
      name: id === 'agent-pod-gpt' ? 'GPT Codex' : 'DeepSeek Codex',
      description: 'Codex CLI with an Agent Pod fixed bot window',
      inputModalities: ['text'],
      context: { contextWindow: id === 'agent-pod-gpt' ? 258_400 : 996_147 },
      defaultMaxTokens: 32_000,
      reasoning: {
        efforts: [
          { id: 'low', name: 'Low' },
          { id: 'high', name: 'High' },
          { id: 'max', name: 'Max' },
        ],
        defaultEffort: 'high',
      },
    }
  }

  async prepareCall(provider: string, model: string): Promise<{
    readonly model: ModelInfo
    stream(options: GenerateOptions): AsyncIterable<StreamChunk>
  }> {
    this.provider(provider)
    const resolved = await this.resolveModel(provider, model)
    return {
      model: resolved,
      stream: (options) => this.stream(options),
    }
  }

  async *stream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
    const provider = this.provider(options.provider)
    const meta = PROVIDERS[provider]
    const sessionId = options.sessionId === undefined ? undefined : String(options.sessionId)
    const session = sessionId ? getSession(this.db, sessionId) : undefined
    const botId = session?.botId ?? `session:${sessionId ?? 'unknown'}`
    const bot = session ? getBot(this.db, session.botId) : undefined
    if (!bot) throw new Error('外部 Agent 只能用于已登记的 Agent Pod Bot 会话')

    const profileId = this.profiles[provider].id
    upsertAgentProfile(this.db, {
      id: profileId,
      name: meta.name,
      kind: meta.kind,
      command: this.command,
      home: this.profiles[provider].home,
      config: { sandbox: bot.toolProfile === 'exec' ? 'workspace-write' : 'read-only' },
      capabilities: ['chat', 'code', 'review'],
      now: Date.now(),
    })
    const existing = getBotRuntime(this.db, bot.id)
    if (existing && existing.profileId !== profileId) {
      throw new Error(`Bot「${bot.name}」已绑定到 ${existing.profileId}，不能在同一窗口偷换 Agent`)
    }
    const binding = existing ?? bindBotRuntime(this.db, {
      botId: bot.id,
      profileId,
      windowKey: `bot:${bot.id}`,
      now: Date.now(),
    })

    const result = await this.exclusive(bot.id, async () => {
      setBotRuntimeStatus(this.db, bot.id, 'running', Date.now())
      try {
        const turn = await runCodexCli({
          profile: {
            kind: meta.kind === 'codex-gpt' ? 'codex-gpt' : 'codex-deepseek',
            command: this.command,
            home: this.profiles[provider].home,
            proxy: this.proxy,
          },
          prompt: buildAgentPrompt(options, binding.sessionRef !== ''),
          cwd: contentCwd(this.workspaceRoot, sessionId, this.db),
          sandbox: (bot.toolProfile === 'exec' ? 'workspace-write' : 'read-only') satisfies CodexCliSandbox,
          sessionRef: binding.sessionRef,
          reasoningEffort: options.reasoningEffort,
          signal: options.signal,
        })
        if (turn.sessionRef && turn.sessionRef !== binding.sessionRef) {
          bindBotRuntime(this.db, {
            botId: bot.id,
            profileId,
            windowKey: binding.windowKey,
            sessionRef: turn.sessionRef,
            now: Date.now(),
          })
        }
        setBotRuntimeStatus(this.db, bot.id, 'idle', Date.now())
        return turn
      } catch (error) {
        setBotRuntimeStatus(this.db, bot.id, 'blocked', Date.now())
        throw error
      }
    })
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: result.content }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: result.content } }
    yield {
      type: 'usage',
      usage: {
        inputTokens: 0,
        outputTokens: result.tokens,
        totalTokens: result.tokens,
      },
    }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }

  private provider(provider: string): ProviderId {
    if (!isProviderId(provider)) throw new Error(`未知 Agent Pod 模型路由：${provider}`)
    return provider
  }

  private async exclusive<T>(key: string, work: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(key) ?? Promise.resolve()
    let release = (): void => undefined
    const current = new Promise<void>((resolve) => {
      release = resolve
    })
    const tail = previous.then(() => current)
    this.queues.set(key, tail)
    await previous.catch(() => undefined)
    try {
      return await work()
    } finally {
      release()
      if (this.queues.get(key) === tail) this.queues.delete(key)
    }
  }
}

export function apply(ctx: HostContext, rawConfig: unknown): void {
  const config = (rawConfig && typeof rawConfig === 'object' ? rawConfig : {}) as AdapterConfig
  const dshHome = join(homedir(), '.dsh')
  const dataRoot = config.dataRoot || join(dshHome, 'agent-pod', 'data')
  const workspaceRoot = resolve(config.workspaceRoot || join(homedir(), 'Pod'))
  const dsHome = config.dsHome || join(homedir(), '.codex')
  const gptHome = config.gptHome || join(homedir(), '.codex-gpt')
  const command = config.codexCommand || process.env.CODEX_CLI_PATH || 'codex'
  const proxy = config.proxy || process.env.HTTPS_PROXY || process.env.https_proxy || ''
  const db = openDatabase(join(dataRoot, 'pod.db'))
  ctx.effect(() => () => db.close(), 'agent-pod: adapter database')
  const llm = ctx.get('llm') as LlmRegistry | undefined
  if (!llm || typeof llm.registerAdapter !== 'function') throw new Error('Agent Pod 需要 DSH llm 服务')
  const adapter = new AgentPodLlmAdapter({ db, workspaceRoot, dsHome, gptHome, command, proxy })
  ctx.effect(
    () => llm.registerAdapter(['agent-pod-deepseek', 'agent-pod-gpt'], adapter),
    'agent-pod: llm routes',
  )
}
