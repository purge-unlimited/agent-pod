<div align="center">

# Agent Pod

[English](README.en.md) | 中文

面向 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的本地多 Bot 协作插件。

![DSH](https://img.shields.io/badge/DeepSeek%20Harness-0.3.0--rc.4-5150d8)
![Node](https://img.shields.io/badge/Node.js-24%2B-1c9a4f)
![License](https://img.shields.io/badge/license-Apache--2.0-0f766e)
![Local](https://img.shields.io/badge/data-local--first-6b7280)

[功能](#功能) · [安装](#安装) · [开发与验证](#开发与验证) · [数据与隐私](#数据与隐私) · [许可与来源](#许可与来源)

</div>

## 功能

Agent Pod 把多个具有固定身份和执行引擎的 Bot 放进同一个本地工作区：

- **固定 Bot 与固定窗口**：每个 Bot 有自己的角色卡、模型、工具档案、工作目录和会话窗口。
- **群聊协作**：项目群、单聊、任务队列和上下文交接都在 DSH 内完成。
- **异构执行引擎**：DSH Bot 直接使用本机工具；DeepSeek Codex 与 GPT Codex Bot 通过任务隔离的外部线程执行。
- **任务隔离**：每个任务或专用页面拥有独立外部上下文；只有同一任务的后续消息才会续用对应线程。
- **公共记忆治理**：项目只有一个负责人能取得写锁；其他 Bot 只能提交提案，由负责人审批后写入。
- **可审计存储**：项目写入、记忆变更、备份和提案进入链式审计；公共记忆快照带完整性校验。
- **本地优先**：数据库、工作区和日备份留在本机，不要求把运行数据同步到云端。
- **中英文界面**：跟随 DSH 语言设置，也可在 Agent Pod 中单独切换。

> 当前版本是面向 DSH `0.3.0-rc.4` 预发布线的适配版。DSH 稳定版发布后需要重新验证兼容范围。

## 兼容性

| 项目 | 要求 |
|---|---|
| DeepSeek Harness | `0.3.0-rc.4`（当前仅开放 `0.3.0-rc.4` 至 `<0.3.0`） |
| Node.js | 24 或更高 |
| 包管理器 | pnpm 11 |
| 已实测平台 | Windows 11、DSH Desktop/Web profile |
| 其他平台 | 代码按跨平台编写，但本次发布未在 macOS/Linux 实测 |

## 安装

从源码安装：

```powershell
git clone https://github.com/purge-unlimited/agent-pod.git
cd agent-pod
pnpm install --frozen-lockfile
pnpm build

$bundle = (Resolve-Path .\packages\bundle).Path
dsh plugin --profile web add "link:$bundle"
```

重启对应的 DSH 实例后，在侧栏打开 **Agent Pod**。桌面 profile 把命令里的 `web` 换成 `desktop`。

Agent Pod 使用独立数据根 `$DSH_HOME/agent-pod`，不会接管旧版 `~/.dsh/pod` 数据。需要从旧数据迁移时，先停掉 DSH 并备份数据库，再复制到新数据根。

## 开发与验证

```powershell
pnpm typecheck
pnpm test
pnpm build
```

用隔离的 DSH home 做加载冒烟，不碰当前正在使用的 profile：

```powershell
$env:POD_DEV_ROOT = "$PWD\work\smoke"
node scripts\dev-home.mjs install
node scripts\dev-home.mjs web
```

`dev-home.mjs` 会创建临时 `DSH_HOME`、安装本地 bundle 和脚本化模型。可以通过 `DSH_CLI` 指定 `dsh` 可执行文件。

## 数据与隐私

| 路径 | 内容 |
|---|---|
| `$DSH_HOME/agent-pod/pod.db` | Bot、群聊、任务、公共记忆与审计 |
| `$DSH_HOME/agent-pod/backups/` | 公共记忆日备份 |
| `~/Agent Pod/` 或配置项 `workspaceRoot` | Bot 工作区 |

默认安全边界：

- 0.2.1 在记忆和任务写入时检查敏感内容，对审计详情脱敏。识别存在局限，详见[隐私说明](SECURITY.md)。
- 浏览器自动填写会拒绝密码、验证码、密钥、银行卡号和身份证号字段。
- 本机、局域网、带账号密码的 URL 默认不可被 Bot 浏览器访问。
- 非项目负责人只能提交公共记忆提案，不能直接改正式记忆。
- 发布或共享前应自行检查 DSH profile、数据库、工作区和日志，不要把个人资料提交到仓库。

## 项目结构

| 路径 | 作用 |
|---|---|
| `packages/domain` | 纯 TypeScript 领域规则、提示词协议与测试 |
| `packages/store` | SQLite 表结构、迁移、公共记忆与审计 |
| `packages/runtime` | DSH 宿主插件、会话适配、API 与工具桥 |
| `packages/ui` | Agent Pod 页面和侧栏入口 |
| `packages/bundle` | DSH 组合包、预设与依赖注入 |
| `scripts` | 隔离启动、维护和发布辅助脚本 |

## 许可与来源

Agent Pod 基于 [aibot-fans/dsh-bot](https://github.com/aibot-fans/dsh-bot) 的 Apache-2.0 代码继续开发，保留原许可证与 NOTICE。Agent Pod 是独立分支和独立品牌，不代表上游项目。

本项目采用 [Apache License 2.0](LICENSE)。第三方许可见 [NOTICE](NOTICE)。
