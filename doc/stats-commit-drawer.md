---
date: 2026-12-01
description: 统计页「代码活动」新增提交明细抽屉，按天分组回顾所选时段的全部提交，展开查看提交说明
complete: true
---

# 统计页 · 提交明细抽屉 - 任务规划

## 需求概述

统计页的「代码活动」目前只有提交次数、增删行数的聚合数字，想回顾「这段时间到底提交了哪些、都做了什么」只能去修改记录页逐个翻。本次在「代码活动」卡片右上角新增一个「明细」图标入口，点击打开右侧抽屉，按本地自然日分组列出当前时段与项目范围内的全部提交；单条可展开，以 **Markdown 渲染**完整提交说明（纯白直铺、无圆角、无灰底），**不展示文件改动** —— 定位是「工作回顾」，不是「代码审阅」。

## 需求澄清记录

- **入口位置**：代码活动卡片标题行最右侧的图标按钮（hover 变蓝）。
- **排序**：最新在前 —— 按天倒序、当天按时间倒序。
- **每行信息**：短 SHA、标题、**所属项目名**、时间 `HH:mm`（项目名每行都标注，便于跨项目回顾）；作者收进「展开详情」。
- **展开详情**：按 Markdown 渲染提交正文，纯白直铺、无圆角、无灰底；正文为空时给一句提示。
- **底部**：不设固定说明条，内容自然结束（去掉 v1 的底部空白）。
- **范围口径**：沿用统计页当前的时间范围与项目筛选，只读、点开抽屉才懒加载。

## Requirements

### 1. 后端：区间提交明细接口

| 属性 | 值 |
|------|-----|
| **目标** | 提供「某时间区间内的提交明细」只读接口，按项目聚合、按本地自然日归属，返回可分组渲染的提交列表 |
| **涉及文件** | `electron/services/git.js`、`electron/services/domain/stats.js`、`electron/services/domain/constants.js` |
| **验收标准** | `gitActivityCommits({ since:'2026-11-25', until:'2026-12-01' })` 返回 `{ since, until, commits:[{ projectId, projectName, branch, sha, shortSha, subject, author, committedAt, date, body }], truncated }`；`commits` 按 `committedAt` 倒序、`date` 为本地自然日；只含非合并提交、子目录项目只含目录内文件；单项目坏仓库/超时只跳过该项目不拖垮整体；非法日期或跨度 > 62 天返回 400、无 git 返回 501；不传 `projectId` 查全部未归档项目、传入只查该项目；每项目 / 整体有上限并置 `truncated` |
| **依赖** | 无 |

要点：
- 新增 `git.activityCommits(cwd, { since, until, prefix, limit })`：`git log --no-merges --since --until --date=iso-strict --pretty=format:%x1e%H%x1f%h%x1f%s%x1f%an%x1f%cI%x1f%b -n limit+1`，记录以 `\x1e` 分隔、字段以 `\x1f` 分隔；本地日 `date` 用 `new Date(iso)` 的本地 getter 计算（与 `parseActivity` 同口径）。
- `stats.gitActivityCommits`：复用 `assertDay` / `STATS_MAX_DAYS` / `probe` / 并发 4，参照 `gitActivity` 的逐项目降级模式；合并后按 `committedAt` 倒序。
- 常量：每项目上限（如 `500`）、整体上限（如 `2000`）；任一超限置 `truncated`。

### 2. 前端 API 与数据加载

| 属性 | 值 |
|------|-----|
| **目标** | 封装新接口，并在抽屉打开 / 参数变化时按组合懒加载、可重试 |
| **涉及文件** | `web/src/api.js`、`web/src/hooks/useActivityCommits.js` |
| **验收标准** | `api.gitActivityCommits(since, until, projectId)` 可调用；hook 按 `(since, until, projectId)` 请求，同一组合不重复拉取；范围/项目切换且抽屉打开时自动重新请求；暴露 `{ data, loading, error, reload }`，失败可重试 |
| **依赖** | 1 |

### 3. 抽屉组件（按天分组 + 展开）

| 属性 | 值 |
|------|-----|
| **目标** | 渲染提交明细抽屉：范围副标题、按天分组的粘性日期头、轻量提交行与 Markdown 展开详情 |
| **涉及文件** | `web/src/components/StatsCommitDrawer.jsx`、`web/src/lib/stats-view.js`（复用 `web/src/components/MarkdownBody.jsx`） |
| **验收标准** | 接收 `{ since, until, projectId, projectName, label, onClose }`；按 `date` 倒序分组，日期头显示 `M月D日` + `周X`（当天显示「今天」）+ 当天条数；提交行 = 短SHA 徽标 + 标题（省略）+ **项目名标签** + 时间 `HH:mm` + 展开箭头；展开用 `MarkdownBody` 渲染提交正文（纯白直铺，无背景块 / 圆角 / 分隔条），其上一行小字为 `作者`；正文为空显示「无更多说明」；不渲染底部固定说明条；具备加载、空态（该时段没有提交）、截断提示；行可用 Enter/Space 展开 |
| **依赖** | 2 |

要点：`stats-view.js` 增补「周几 / 是否今天」的日期展示 helper（`localDate` 已在其中）。

### 4. 入口按钮与右抽屉接入（含样式）

| 属性 | 值 |
|------|-----|
| **目标** | 在「代码活动」卡片加明细入口，点击打开现有右侧抽屉并渲染明细；范围/项目变化时同步 |
| **涉及文件** | `web/src/StatsPage.jsx`、`web/src/App.jsx`、`web/src/components/RightPanel.jsx`、`web/src/styles/stats.css` |
| **验收标准** | 代码活动标题行右侧出现 `.stat-detail` 图标按钮；点击打开右抽屉并展示当前范围/项目的明细；抽屉开着时切换范围/项目会同步更新快照并重新拉取；关闭按钮 / Esc / 点外部均可收起（沿用现有右抽屉行为）；单项目范围隐藏项目名；快照为空时统计页右抽屉仍显示原引导提示 |
| **依赖** | 3 |

要点：
- `StatsPage` 新增 `onOpenCommits` prop，点击时上抛 `{ since, until, projectId, projectName, label }` 快照。
- `App` 维护 `statsDrawer` 快照并调用 `openRight()`；向 `RightPanel` 传入 `statsDrawer` 与 `onCloseStatsDrawer`。
- `RightPanel` 的 `page === 'statistics'` 分支：有快照则渲染 `StatsCommitDrawer`，否则保留「统计页不展示详情」提示。
- `stats.css` 新增 `.stat-detail` 与 `.scd-*`：抽屉沿用全局右抽屉，明细区 `.scd-detail` 纯白直铺（无背景块、无圆角、无分隔条），详情正文复用全局 `.md-body` 排版。

## 不做 / 边界

- 不做分页与「加载更多」：区间上限 62 天，走每项目 / 整体上限 + `truncated` 提示兜底。
- 不做抽屉内按日折叠、搜索、跳转修改记录（留作后续）。
- 不暴露 MCP 工具；作者仅展示，不参与筛选。
- 提交正文按 Markdown 只读渲染（复用 `MarkdownBody`，不开启原始 HTML），不展示文件改动。

## Complements

### 1. 后端：区间提交明细接口
- **状态**：✅ 已完成
- **变更文件**：`electron/services/git.js`（新增 `activityCommits` + 解析）、`electron/services/domain/stats.js`（`gitActivityCommits` 聚合）、`electron/services/domain/constants.js`（`STATS_COMMIT_LIMIT=500`、`STATS_COMMIT_TOTAL_MAX=2000`）
- **审查结果**：通过（`node --check` 三文件通过；真实仓库 `limit:5`→`truncated:true`、`limit:500`→25 条且 `truncated:false`，`date`/`body`/倒序正确；子目录 prefix、归档/不存在 id→404、非法日期/超跨度→400 均验证）
- **完成时间**：2026-12-01 11:20

### 2. 前端 API 与数据加载
- **状态**：✅ 已完成
- **变更文件**：`web/src/api.js`（`gitActivityCommits`）、`web/src/hooks/useActivityCommits.js`（新增；序号丢弃过期响应）
- **审查结果**：通过（`npm --prefix web run build` ✓；仅 `open` 时取数、参数变化重取、`reload` 可重试）
- **完成时间**：2026-12-01 11:22

### 3. 提交明细抽屉组件
- **状态**：✅ 已完成
- **变更文件**：`web/src/components/StatsCommitDrawer.jsx`（新增）、`web/src/lib/stats-view.js`（`dayLabel`/`timeHm`）
- **审查结果**：通过（构建 ✓；日期倒序 + 日内时间倒序、`MarkdownBody` 渲染、纯白无圆角无灰底、加载/空/错误/截断态齐全、`button` 键盘可展开）
- **完成时间**：2026-12-01 11:23

### 4. 入口按钮与右抽屉接入（含样式）
- **状态**：✅ 已完成
- **变更文件**：`web/src/StatsPage.jsx`（明细入口 + 快照同步）、`web/src/App.jsx`（`statsCtx`/`statsDrawer` + `openStatsCommits`）、`web/src/components/RightPanel.jsx`（`statistics` 分支）、`web/src/styles/stats.css`（`.stat-detail`/`.scd-*`）
- **审查结果**：通过（构建 ✓；入口/快照/右抽屉分支/props 齐全；样式选择器与组件对应；自动收起 effect 不误关）
- **完成时间**：2026-12-01 11:25

### 完成总结
- 统计页「代码活动」右上角新增明细入口，点击打开右侧抽屉：按本地自然日分组、最新在前；行内 `短SHA + 标题 + 项目名 + 时间`；展开用 `MarkdownBody` 渲染提交说明（纯白直平，无圆角/灰底），顶部一行 `项目 · 作者`。
- 后端新增只读接口 `gitActivityCommits`：懒加载、并发 4、单项目降级、每项目 500 / 整体 2000 上限 + `truncated`。
- 行为说明：应用全局「点抽屉外面即收起」仍生效，故明细打开时点统计页的范围/项目筛选会先收起抽屉；快照由 `onCommitsContext` 持续同步，下次点明细即展示新范围的提交。
- 确定性门：`npm run check` 通过、`npm --prefix web run build` 通过。
- 遗留：本环境只能构建 + 静态审查，未在 Electron 真机窗口做交互式点击回归；建议本地 `npm run dev` 打开统计页点一次明细，确认视觉与滚动。
