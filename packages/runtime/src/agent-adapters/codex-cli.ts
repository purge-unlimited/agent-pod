import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

export type CodexCliKind = 'codex-deepseek' | 'codex-gpt'
export type CodexCliSandbox = 'read-only' | 'workspace-write' | 'danger-full-access'

export interface CodexCliProfile {
  readonly kind: CodexCliKind
  readonly command: string
  readonly home: string
  readonly proxy?: string
}

export interface CodexCliRequest {
  readonly profile: CodexCliProfile
  readonly prompt: string
  readonly cwd: string
  readonly sandbox: CodexCliSandbox
  readonly sessionRef?: string
  readonly reasoningEffort?: string
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
}

export interface CodexCliResult {
  readonly sessionRef: string
  readonly content: string
  readonly tokens: number
  readonly exitCode: number
  readonly stderr: string
}

export function buildCodexArgs(
  request: Pick<CodexCliRequest, 'prompt' | 'cwd' | 'sandbox' | 'sessionRef' | 'reasoningEffort'>,
  outputFile: string,
): readonly string[] {
  const common = ['--json', '--skip-git-repo-check', '--output-last-message', outputFile]
  if (request.reasoningEffort) common.push('-c', `model_reasoning_effort=${request.reasoningEffort}`)
  if (request.sessionRef) {
    return ['exec', 'resume', request.sessionRef, ...common, request.prompt]
  }
  return ['exec', ...common, '--color=never', `--sandbox=${request.sandbox}`, '-C', request.cwd, request.prompt]
}

function parseEvents(stdout: string): {
  readonly threadId?: string
  readonly message: string
  readonly tokens: number
} {
  let threadId: string | undefined
  let message = ''
  let tokens = 0
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.startsWith('{')) continue
    let event: Record<string, unknown>
    try {
      event = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    if (event.type === 'thread.started' && typeof event.thread_id === 'string') threadId = event.thread_id
    if (event.type === 'item.completed') {
      const item = event.item
      if (item && typeof item === 'object' && (item as Record<string, unknown>).type === 'agent_message') {
        const text = (item as Record<string, unknown>).text
        if (typeof text === 'string') message = text
      }
    }
    if (event.type === 'turn.completed' && event.usage && typeof event.usage === 'object') {
      const usage = event.usage as Record<string, unknown>
      const input = Number(usage.input_tokens ?? 0)
      const output = Number(usage.output_tokens ?? 0)
      tokens = input + output
    }
  }
  return { threadId, message, tokens }
}

function codexEnvironment(profile: CodexCliProfile): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, CODEX_HOME: profile.home }
  if (profile.kind === 'codex-gpt' && profile.proxy) {
    env.HTTP_PROXY = profile.proxy
    env.HTTPS_PROXY = profile.proxy
    env.ALL_PROXY = profile.proxy
    env.http_proxy = profile.proxy
    env.https_proxy = profile.proxy
    env.all_proxy = profile.proxy
    env.NO_PROXY = 'localhost,127.0.0.1,::1'
    env.no_proxy = env.NO_PROXY
  } else {
    for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) {
      env[key] = ''
    }
  }
  return env
}

/** 一个 Bot 一轮调用对应一个固定 Codex Session；传 sessionRef 时续用同一逻辑窗口。 */
export function runCodexCli(request: CodexCliRequest): Promise<CodexCliResult> {
  return new Promise((resolve, reject) => {
    const temporary = mkdtempSync(join(tmpdir(), 'agent-pod-codex-'))
    const outputFile = join(temporary, `${randomUUID()}.txt`)
    const args = buildCodexArgs(request, outputFile)
    const child = spawn(request.profile.command, args, {
      cwd: request.cwd,
      env: codexEnvironment(request.profile),
      windowsHide: true,
      shell: false,
    })
    child.stdin?.end()

    let stdout = ''
    let stderr = ''
    let settled = false
    const timeoutMs = request.timeoutMs ?? 15 * 60_000
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill()
      cleanup()
      reject(new Error(`Codex 执行超时（${timeoutMs}ms）`))
    }, timeoutMs)
    const onAbort = (): void => {
      if (settled) return
      settled = true
      child.kill()
      cleanup()
      reject(new Error('Codex 任务已取消'))
    }
    const cleanup = (): void => {
      clearTimeout(timer)
      request.signal?.removeEventListener('abort', onAbort)
      try {
        rmSync(temporary, { recursive: true, force: true })
      } catch {
        // 临时输出清不掉不影响最终结果。
      }
    }
    if (request.signal?.aborted) {
      onAbort()
      return
    }
    request.signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString()
      if (stdout.length > 1_000_000) stdout = stdout.slice(0, 1_000_000)
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString()
      if (stderr.length > 80_000) stderr = stderr.slice(0, 80_000)
    })
    child.on('error', (error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      const parsed = parseEvents(stdout)
      let content = parsed.message
      if (!content) {
        try {
          content = readFileSync(outputFile, 'utf8').trim()
        } catch {
          content = ''
        }
      }
      cleanup()
      const exitCode = code ?? 1
      if (exitCode !== 0) {
        reject(new Error(`Codex 退出码 ${exitCode}: ${stderr.trim().slice(0, 800)}`))
        return
      }
      resolve({
        sessionRef: parsed.threadId ?? request.sessionRef ?? '',
        content,
        tokens: parsed.tokens,
        exitCode,
        stderr,
      })
    })
  })
}
