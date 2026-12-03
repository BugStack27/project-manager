---
date: 2026-12-01
description: 统计页「代码活动」新增提交明细抽屉，按本地自然日分组回顾所选时段的全部提交，展开以 Markdown 查看提交说明
status: accepted
---

# 统计页 · 提交明细抽屉 — 决策记录

> 状态：✅ 已验收（2026-12-01）

## 1. 目标与范围

「代码活动」原来只有提交次数与增删行数的聚合数字，想回顾「这段时间提交了哪些、都做了什么」只能去修改记录页逐个翻。本次在卡片右上角加「明细」入口，打开右抽屉按本地自然日分组列出当前时段、当前项目范围的提交，单条可展开看完整说明。定位是「工作回顾」而非「代码审阅」，因此只读、不展示文件改动，既不影响统计页首屏也不多做一次取数。

不做：分页 / 加载更多、按日折叠、搜索、跳转修改记录、文件改动展示、MCP 工具暴露。

## 2. 关键决策

| 决策点 | 结论 | 理由 |
|---|---|---|
| 入口与快照 | 代码活动标题行最右侧图标按钮（hover 变蓝），点击打开右抽屉并上抛 `{ since, until, projectId, projectName, label }` 快照；抽屉开着时切换范围 / 项目会同步快照并重新拉取；单项目范围隐藏项目名 | 沿用全局右抽屉（关闭按钮 / Esc / 点外部）；快照让抽屉与统计页筛选始终同源 |
| 排序与分组 | 按本地自然日倒序分组，当天按时间倒序；日期头 `M月D日` + 周X（当天显示「今天」）+ 当天条数，粘性 | 最新在前，符合回顾习惯 |
| 行信息 | 短 SHA 徽标 + 标题（省略）+ 项目名标签 + 时间 `HH:mm` + 展开箭头；作者收进展开详情 | 项目名每行都标注，便于跨项目回顾 |
| 展开详情 | 用 `MarkdownBody` 渲染提交正文，纯白直铺（无背景块 / 圆角 / 分隔条），上一行小字为作者；正文为空显示「无更多说明」；不设底部固定说明条；行可用 Enter / Space 展开 | 定位是回顾，不开启原始 HTML、不带文件改动 |
| 加载口径 | `api.gitActivityCommits(since, until, projectIds)` 只在抽屉打开时取数，同一 `(since, until, projectIds)` 组合不重复拉取，序号丢弃过期响应，暴露 `{ data, loading, error, reload }` | 懒加载避免白跑；切范围 / 项目要能重试 |
| 后端口径 | `git.activityCommits` 走 `git log --no-merges`（`\x1e` 分隔记录、`\x1f` 分隔字段），`date` 用本地 getter 计算；`stats.gitActivityCommits` 复用 `assertDay` / `STATS_MAX_DAYS` / `probe`，并发 4，单项目坏仓库或超时只跳过该项目；排除归档与 `ignoreGitStats` 项目；子目录项目只含目录内文件 | 与 `gitActivity` 同口径；一个坏仓库不能拖垮整体 |
| 上限与契约 | 返回 `{ since, until, commits:[{ projectId, projectName, branch, sha, shortSha, subject, author, committedAt, date, body }], truncated }`，跨项目按时间戳倒序；每项目 500 / 整体 2000，任一超限置 `truncated`；非法日期、起始晚于结束、跨度 > 62 天 → 400（`bad_range` / `range_too_large`），无 git → 501 `git_unavailable`，超时 504 | 跨度本身有上限，故不再做分页 |
| 抽屉空态 | 快照为空时统计页右抽屉仍显示原引导提示 | 统计页原本不展示详情，不能被明细入口抢占 |

## 3. 交付物

| 文件（相对路径） | 职责 |
|---|---|
| `electron/services/git.js` | `activityCommits`：log 取数与解析、`prefix` 限定项目目录、多取一条判 `truncated` |
| `electron/services/domain/stats.js`、`electron/services/domain/constants.js` | `gitActivityCommits`（区间校验、并发 4、逐项目降级、跨项目按时间倒序、整体截断）；`STATS_COMMIT_LIMIT` / `STATS_COMMIT_TOTAL_MAX` |
| `web/src/api.js`、`web/src/hooks/useActivityCommits.js` | IPC 通道；按 `(since, until, projectIds)` 懒加载、序号丢弃过期响应、`reload` 重试 |
| `web/src/components/StatsCommitDrawer.jsx`、`web/src/lib/stats-view.js` | 抽屉渲染（分组、粘性日期头、提交行、展开详情、加载 / 空 / 错误 / 截断态、键盘可展开）；`dayLabel` / `timeHm` 日期展示 helper |
| `web/src/{StatsPage,App}.jsx`、`web/src/components/RightPanel.jsx`、`web/src/styles/stats.css` | `onOpenCommits` 快照上抛、`statsDrawer` 状态与打开右抽屉、`statistics` 分支渲染；`.stat-detail` 与 `.scd-*` 样式 |

## 4. 关键修正与教训

- **跨项目合并要按时间戳比较** → 带时区偏移的 ISO 串按字符串序会排错。
- **全局「点抽屉外面即收起」与筛选点击冲突** → 明细打开时点范围 / 项目筛选会先收起抽屉，靠持续同步快照兜住，下次点明细即展示新范围。
- **空仓库 / 无提交时 `git log` 退出码非 0** → 必须按空列表处理，不能报成失败。

## 5. 已知边界

- 不分页、不做「加载更多」：区间上限 62 天，靠每项目 500 / 整体 2000 上限 + `truncated` 提示兜底。
- 作者仅展示，不参与筛选；不暴露 MCP 工具；不展示文件改动。
- 提交正文按 Markdown 只读渲染（复用 `MarkdownBody`，不开启原始 HTML）。
- 提交时只做构建与静态审查，未在 Electron 真机窗口做交互式点击回归。

## 6. 后续候选

- 抽屉内按日折叠、搜索，跳转到对应提交的修改记录页；按作者 / 分支筛选提交明细。
