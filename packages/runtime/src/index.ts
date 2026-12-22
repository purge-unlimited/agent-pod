import { join } from 'node:path'
import { addEnglish } from 'pod-domain'
import { openDatabase, verifyAuditChain } from 'pod-store'
import { browserMediaRoutes, browserRoutes } from './api/browser.ts'
import { evolutionRoutes } from './api/evolution.ts'
import { fileRoute } from './api/files.ts'
import { pageRoutes, pageViewRoutes } from './api/pages.ts'
import { botIconRoute } from './api/icons.ts'
import { baseRoutes, workRoutes } from './api/routes.ts'
import { toFetchRoutes, type RouteSpec } from './api/router.ts'
import { sidebarRoutes } from './api/sidebar.ts'
import { eventStreamRoute } from './api/stream.ts'
import { avatarRoute, v2Routes } from './api/v2.ts'
import { aibotRoutes } from './api/aibot.ts'
import { xRoutes } from './api/x.ts'
import { computerMediaRoutes, computerRoutes } from './api/computer.ts'
import { updateRoutes } from './api/update.ts'
import { checkCompat } from './core/compat.ts'
import { acquireLock } from './core/lock.ts'
import { every } from './core/timers.ts'
import { PublicMemoryMaintenance } from './core/public-memory-maintenance.ts'
import { resolveConfig } from './config.ts'
import type { HostContext } from './dsh.ts'
import { PodRuntime } from './pod.ts'
import { RUNTIME_EN } from './locales/en.ts'

addEnglish(RUNTIME_EN)

/**
 * dsh-bot 的宿主插件（代码里叫 Pod）。
 * 打开 Pod 的数据库，建好各个服务，作为 `pod` 服务提供出去（agent 预设靠它取人设），
 * 并在 /api/agent-pod 下注册页面用的接口和实时事件流。
 */
export const name = 'pod-runtime'

export const inject = ['connection', 'sessionController', 'workspaceRegistry', 'agents']

const HOUR = 3_600_000

export function apply(ctx: HostContext, rawConfig: unknown): void {
  const config = resolveConfig(rawConfig)
  const db = openDatabase(join(config.dataRoot, 'pod.db'))
  ctx.effect(() => () => db.close(), 'pod: database')

  const compat = checkCompat(ctx)
  if (compat.readOnly) ctx.logger.warn(`dsh-bot 进入只读模式，缺少接口：${compat.problems.join('、')}`)
  // 同一份数据只让一个进程写：被另一个还在跑的 dsh-bot 占着就只读启动。
  const lock = acquireLock(join(config.dataRoot, 'lock'), Date.now())
  ctx.effect(() => () => lock.release(), 'pod: process lock')
  if (!lock.held) ctx.logger.warn(`dsh-bot 进入只读模式：数据正被进程 ${lock.holder?.pid ?? '?'} 使用`)
  const writable = !compat.readOnly && lock.held

  const pod = new PodRuntime({ ctx, db, dataRoot: config.dataRoot, workspaceRoot: config.workspaceRoot, dshHome: config.dshHome, compat, lockedBy: lock.holder })
  const publicMemoryMaintenance = new PublicMemoryMaintenance(db, config.dataRoot)
  ctx.effect(() => ctx.provide('agentPod', pod), 'agent-pod: service')
  if (writable) ctx.effect(() => pod.start(), 'pod: runtime')
  // 只读模式下也查新版本：多半就是 dsh-bot 太旧、跟不上 dsh 了。
  ctx.effect(() => pod.updates.start(), 'pod: update check')

  const gate = { readOnly: () => pod.readOnlyReason }
  const routes: readonly RouteSpec[] = [...baseRoutes(pod), ...workRoutes(pod), ...browserRoutes(pod), ...evolutionRoutes(pod), ...v2Routes(pod), ...sidebarRoutes(pod), ...pageRoutes(pod), ...aibotRoutes(pod), ...xRoutes(pod), ...computerRoutes(pod), ...updateRoutes(pod)]
  for (const route of toFetchRoutes(routes, ctx.logger, gate)) {
    ctx.effect(() => ctx.connection.fetch.register(route), `pod: route ${route.path}`)
  }
  ctx.effect(() => ctx.connection.fetch.register(eventStreamRoute(pod.bus)), 'pod: event stream')
  for (const route of [...browserMediaRoutes(pod), ...computerMediaRoutes(pod), fileRoute(pod), ...pageViewRoutes(pod), avatarRoute(pod), botIconRoute()]) {
    ctx.effect(() => ctx.connection.fetch.register(route), `pod: route ${route.path}`)
  }

  if (!writable) {
    ctx.logger.info(`dsh-bot 已启动（只读）：数据在 ${config.dataRoot}`)
    return
  }
  const warn = (error: unknown): void => ctx.logger.warn('dsh-bot 每日维护出错', error)
  every(ctx, 'pod: daily maintenance', HOUR, () => pod.maintenance.tick(pod.now()).then(() => undefined), warn)
  every(ctx, 'agent-pod: public memory backup', HOUR, () => publicMemoryMaintenance.tick(pod.now()).then(() => undefined), warn)
  every(
    ctx,
    'agent-pod: audit chain monitor',
    HOUR,
    () => {
      const result = verifyAuditChain(db)
      if (!result.ok) {
        ctx.logger.warn(`公共记忆审计链校验失败：第 ${String(result.brokenAt)} 条`)
      }
    },
    warn,
  )
  // 启动后稍等再做第一次检查，避开 dsh 启动时的忙碌期。
  ctx.effect(() => {
    const timer = setTimeout(() => void pod.maintenance.tick(pod.now()).catch(warn), 60_000)
    timer.unref()
    return () => clearTimeout(timer)
  }, 'pod: first maintenance')
  ctx.effect(() => {
    const timer = setTimeout(() => {
      void publicMemoryMaintenance.tick(pod.now()).catch(warn)
      const audit = verifyAuditChain(db)
      if (!audit.ok) ctx.logger.warn(`公共记忆审计链校验失败：第 ${String(audit.brokenAt)} 条`)
    }, 60_000)
    timer.unref()
    return () => clearTimeout(timer)
  }, 'agent-pod: first public memory maintenance')

  ctx.logger.info(`dsh-bot 已启动：数据在 ${config.dataRoot}，工作区在 ${config.workspaceRoot}`)
}
