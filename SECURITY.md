# Agent Pod 0.2.1 · 安全与隐私

请在本人接管浏览器后登录。不要把凭据、证件或私人记录放进对话、网页演示、任务、图片或附件。共享浏览器的登录状态可能供其他 Bot 使用。请为敏感业务使用独立的浏览器环境。

文本快照隐藏输入框的值。可识别的敏感表单与可见内嵌页面会阻止自动截图。页面正文、图片、画布、自定义控件及跳转后的页面仍可能显示私人内容。请先确认页面安全再交还控制。

记忆和任务写入检查及审计脱敏使用规则匹配，可能漏检或误判。升级不会改写历史数据库、备份、日志或截图。模型和外部工具可能收到任务上下文。请限制数据目录权限并核对服务提供方的数据策略。

发布前运行 `node scripts/privacy-check.mjs`，检查实际提交差异、图片、打包文件和历史记录。扫描器只检查当前非忽略文件中的部分文本特征与文件名，不覆盖历史记录和图片内容。

如发现泄露，请立即停止相关共享、撤销受影响的凭据，并通过私密渠道报告受影响的版本、模块和使用虚构数据的复现步骤。不要在公开 Issue 中粘贴个人资料或原始日志。

## English

Sign in under human control. Shared browser sessions may reuse sign-in state across bots. Keep private work in a separate browser. Do not submit credentials or personal records to chat, tools or attachments.

Snapshots omit input values. Recognized sensitive forms and visible frames block automatic screenshots. Text, custom widgets, images and rendered pages can still reveal private content. Review the page before handing control back.

Detection is heuristic. Existing databases, logs, backups and screenshots are unchanged. Models and external tools may receive task context. Restrict access to local data and check provider policies.

Run `node scripts/privacy-check.mjs` before release. Review the diff, images, packages and Git history separately. The scanner checks selected text patterns and filenames in the current working tree.

If exposure is suspected, stop sharing, revoke affected credentials and report privately with the version and synthetic reproduction steps. Never post raw logs or personal data in public issues.
