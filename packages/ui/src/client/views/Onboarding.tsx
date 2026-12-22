import { useState } from 'react'
import { t, type PodSettings } from 'pod-domain'
import { api } from '../api/endpoints.ts'
import { errorText } from '../api/http.ts'
import { Button } from '../components/common.tsx'
import { useApp } from '../state/app.ts'

const STEPS = ['认识 Agent Pod', '三条工作线', '协作规则', '通知'] as const

/** 首次引导：讲清 Super-agent、方案核验和执行 Bot 的分工、任务隔离、共享边界和通知。 */
export function Onboarding(props: { readonly settings: PodSettings }) {
  const app = useApp()
  const [step, setStep] = useState(0)
  const [problem, setProblem] = useState<string | undefined>(undefined)
  const finish = (): void => {
    api
      .updateSettings({ onboarded: true })
      .then((next) => {
        app.cache.update<PodSettings>('settings', () => next)
        app.navigate({ roomId: null, panel: null })
      })
      .catch((reason: unknown) => setProblem(errorText(reason)))
  }
  return (
    <div className="pod-onboarding-backdrop">
      <section className="pod-onboarding" aria-label={t('首次引导')}>
        <ol className="pod-onboarding-steps">
          {STEPS.map((label, index) => (
            <li key={label} className={index === step ? 'pod-onboarding-current' : index < step ? 'pod-onboarding-done' : ''}>
              {t(label)}
            </li>
          ))}
        </ol>
        {step === 0 ? (
          <div className="pod-stack">
            <h2>{t('欢迎使用 Agent Pod')}</h2>
            <p>{t('Agent Pod 是一个固定入口、多个独立工作单元的协作台。你只需要向 Super-agent 提出目标，不必自己决定每一步应该找哪个模型。')}</p>
            <p>{t('Super-agent 负责理解目标、分派、记忆边界和最终转述；方案核验 Bot 负责高难方案与独立核验；执行 Bot 负责本机操作、测试和在授权范围内的工作。不同 Bot 保持独立身份，不把彼此的输出冒充成自己的。')}</p>
            <p>{t('每个新任务或专用页面都会开独立上下文。只有同一任务的后续才继续原线程，避免所有事情挤进一条越来越贵的长对话。')}</p>
          </div>
        ) : null}
        {step === 1 ? (
          <div className="pod-stack">
            <h2>{t('三条工作线')}</h2>
            <div className="pod-grid">
              <article className="pod-card">
                <strong>{t('Super-agent · 调度与汇总')}</strong>
                <p className="pod-muted">{t('接收你的目标，判断优先级与参与角色，维护长期连续性，并把真实结果整理成最终回答。私人上下文只留在这一层。')}</p>
              </article>
              <article className="pod-card">
                <strong>{t('GPT 方案核验 Bot')}</strong>
                <p className="pod-muted">{t('处理架构、关键代码路线和疑难判断，也负责独立挑错。核验时先看原始证据，不因为别人说完成就放行。')}</p>
              </article>
              <article className="pod-card">
                <strong>{t('DSH 执行 Bot')}</strong>
                <p className="pod-muted">{t('负责本机操作、代码修改、自动化和授权范围内的红队实验。真实运行了什么、哪里失败、还剩什么风险，都要明确回报。')}</p>
              </article>
            </div>
          </div>
        ) : null}
        {step === 2 ? (
          <div className="pod-stack">
            <h2>{t('任务与共享边界')}</h2>
            <p>{t('新任务开新线程；同一任务补充要求时才续聊。不同任务之间靠项目摘要和明确交接传递结果，不靠复制整段聊天记录。')}</p>
            <p>{t('公共记忆只放项目目标、决定、任务状态、产物和证据。家庭、个人画像、健康、财务、私聊原文和凭据不会进入共用记忆或任务包。')}</p>
            <p>{t('默认串行执行，避免多个 Bot 同时改同一处。需要并行时，先复制出独立 Bot 和专用窗口，再分别授予工作范围。')}</p>
          </div>
        ) : null}
        {step === 3 ? (
          <div className="pod-stack">
            <h2>{t('通知')}</h2>
            <p>{t('任务完成、失败、需要你决定，以及群聊里的协作消息都会进入通知中心。标签页不在前台时，也可以弹浏览器系统通知。')}</p>
            <div>
              <Button
                small
                onClick={() => {
                  if (typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission()
                  api
                    .updateSettings({ browserNotifications: true })
                    .then((next) => app.cache.update<PodSettings>('settings', () => next))
                    .catch((reason: unknown) => setProblem(errorText(reason)))
                }}
              >
                {props.settings.browserNotifications ? t('已打开浏览器通知') : t('打开浏览器通知')}
              </Button>
            </div>
            <p className="pod-hint">{t('自动任务、勿扰时段和工作方式都在“设置”里。')}</p>
          </div>
        ) : null}
        {problem === undefined ? null : <p className="pod-form-error">{problem}</p>}
        <div className="pod-row pod-onboarding-actions">
          {step > 0 ? (
            <Button kind="quiet" onClick={() => setStep((value) => value - 1)}>
              {t('上一步')}
            </Button>
          ) : (
            <Button kind="quiet" onClick={finish}>
              {t('跳过')}
            </Button>
          )}
          {step < STEPS.length - 1 ? (
            <Button kind="primary" onClick={() => setStep((value) => value + 1)}>
              {t('下一步')}
            </Button>
          ) : (
            <Button kind="primary" onClick={finish}>
              {t('开始使用')}
            </Button>
          )}
        </div>
      </section>
    </div>
  )
}
