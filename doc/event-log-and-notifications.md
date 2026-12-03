---
date: 2026-10-29
description: 事件日志、需求时间线与全局只读审计；三类关键事件的系统通知与托盘待审核角标
status: accepted
---

# 事件日志、时间线与通知 — 决策记录

> 状态：✅ 已验收（2026-10-29）

## 1. 目标与范围

补上三条信息链：关键写操作与命令生命周期留痕（append-only 事件日志）、需求详情时间线、全局可查的只读审计；待审核交付 / 命令异常 / AI 新增需求发系统通知，托盘显示待审核角标。
**不做**：收件箱 / 未读 / 红点聚合、MCP 新工具与 agent 鉴权、云同步、事件导出与自动清理、普通需求状态变更 / 命令正常启停 / git 提交的通知、读操作记录。

## 2. 关键决策

事件类型全集（22 类）：项目 `created/updated/archived/restored/deleted`；需求 `created/updated/claimed/completed/status_changed/deleted`；命令 `created/updated/deleted/started/exited/spawn_failed/stopped/detached/recovered`；系统 `data.restored`、`settings.changed`。校验失败与幂等路径不记。

| 决策点 | 结论 | 理由 |
|---|---|---|
| 事件存储 | 按项目写 `data/events/{projectId}.events.jsonl`，系统事件写 `_system.events.jsonl`；只追加不改写、永久保留 | 与 `db.json` 解耦，恢复备份不抹掉历史；单项目查询只扫自己的文件 |
| 事件结构 | `id / at / type / projectId / requirementId / commandId / actor / data`；`data` ≤2 KB（按 UTF-8 字节截断），备注 ≤200、命令文本 ≤300；必带项目名 / 需求序号标题 / 命令名快照 | 实体删除后审计仍可读；不存正文、diff、完整日志 |
| 写入顺序 | 改内存 → `store.save()` → 事件 append → emit；不做跨文件事务；append 失败记 `[event-log] append failed` 并在 `dataStatus` 暴露 | 先有业务事实再留痕，不产生幽灵事件 |
| Actor | 界面写操作 `user/我`；`/claim`、`/complete` 为 `agent/<AgentID>`；AI 提需求 `agent/AI`；命令、恢复、备份为 `system/*`；展示时按 Agent 注册表把 ID 换成名称 | MCP 非认领写操作无法区分通道，统一记 `user` 并在审计标注；事件文件存 ID 不改写 |
| 恢复备份 | 恢复只覆盖 `db.json`，成功后向 `_system` 追加 `data.restored`；每日快照不含事件 | 恢复不丢事件，也不产生重复历史 |
| 需求时间线 | 详情展示最近 6 条、按天倒序，交付 / 打回 / 拒绝带备注摘要，老需求用 `createdAt` 合成「创建」行；已有往返记录（交付 / 打回 / 问答）时不再重复列时间线，只留「事件记录 · 查看全部」入口 | 不翻页即可看到最近上下文；两段列表说的是同一批事件，对话留详情、明细归审计 |
| 全局审计 | 项目（含已删除）/ 类型 / 操作者 / 时间四维筛选；首屏 50 条 + `before` 游标；结果补 `deleted` 标记，已删除实体只显示快照不可点，归档但存活的可直达；只读 | 错过的通知靠审计找回，不引入收件箱状态 |
| 通知范围与降级 | 只通知待审核交付、命令异常退出 / 启动失败、AI 新增需求；设置键 `enabled / reviewReady / commandFailed / aiRequirement`；AI 60 秒合并、同命令 5 分钟冷却；归档项目、正常退出、手动停止、启动恢复不通知；`Notification.isSupported()` 为假、权限被拒或免打扰时静默跳过，角标与审计不受影响 | 只提醒需要人处理的关键闭环；系统能力不可用不能拖垮主流程 |
| 托盘角标 | 非归档项目 `status='review'` 计数：0 不显示、1–9 原数、>9 显示 `9+`；Windows 图标变体 + tooltip + 任务栏 overlay，macOS Dock + tray title，菜单可按项目直达 | 待审核是唯一卡在用户这儿的环节，忘了验收会一直留在未完成列表 |
| 统一跳转 | 主进程 `navigateTo({page, projectId, requirementId\|commandId\|runId})`：恢复 / 重建窗口，加载完成再推 `pm:navigate`；preload 缓存首条消息 | 通知点击与审计点击共用一套逻辑，避免两份实现 |

入口：审计在侧栏「设置与数据 → 数据」，通知设置在「通知与集成」；时间线「查看全部」直接打开审计并预置项目 / 需求过滤。

## 3. 交付物

| 文件（相对路径） | 职责 |
|---|---|
| `electron/services/event-log.js` | JSONL 扫描 / 追加、半截行跳过、项目与全局内存索引、`append/query/timeline`、截断与游标 |
| `electron/services/domain/{events,settings}.js` | `events` / `requirementTimeline` IPC 方法与已删除实体标记；通知设置默认值、读写与 `settings.changed` |
| `electron/services/{notify,review-badge}.js`、`scripts/make-tray-icons.js` | 三类通知、开关、合并冷却、点击跳转与平台降级；待审核计数、平台化角标、托盘菜单数据与角标资源 |
| `electron/services/runner.js`、`electron/services/domain/{projects,requirements,commands,backups}.js` | 业务事件埋点与命令生命周期事件 |
| `electron/main.js`、`electron/{preload,ipc}.js` | 初始化顺序、`navigateTo`、`pm:navigate` 与退出清理 |
| `web/src/RequirementDetail.jsx`、`web/src/components/{AuditModal,NotificationModal}.jsx`、`web/src/lib/events-view.js` | 时间线、全局审计、通知设置；22 类事件的文案 / 图标 / 摘要 / 按天分组 |

## 4. 关键修正与教训

- **半截事件行会让后续追加粘连；`data` 按字符算会超 2 KB** → 启动跳过坏行且不改写文件、追加前补换行；上限按 UTF-8 字节（`Buffer.byteLength`）截断，省略号也计入。
- **恢复备份会顺手把事件写回旧状态，启动恢复又被误报为命令失败** → 事件不进 `db.json`，恢复只覆盖库并追加 `data.restored`；`command.recovered` 由通知服务忽略。
- **通知对象被回收后点击无反应** → 通知实例必须保留引用到 `close` / 超时。
- **工具名 / 事件名按关键字一刀切会漏** → 事件记录点按「领域方法 → 事件」逐条核对，失败与幂等路径必须为 0 条。

## 5. 已知边界

- 单项目事件文件永久增长；全局审计启动时全量加载并建内存索引，事件量大需分片或按需加载；项目删除后事件文件保留且无清理入口。
- 事件不在每日快照内，磁盘损坏会丢事件，只能靠手工备份；业务保存成功而事件追加失败时审计缺一条，只有诊断标记，不做补偿 / 对账；无收件箱，错过的通知只能从时间线与审计回溯；窗口聚焦时仍弹系统通知，未做应用内降级。

## 6. 后续候选

- 收件箱 / 未读聚合；MCP token、agent 身份与调用审计；事件文件按月分片、按需加载与导出清理；交付证据（commit SHA / PR / 测试结果）写入 `requirement.completed`；基于事件计算 lead time / cycle time 与周报。
