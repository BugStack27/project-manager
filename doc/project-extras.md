---
date: 2026-11-24
description: 项目设置升级为带左侧分区导航的大弹窗：基础 / 关联项目 / 环境 / 规则；条目型配置即时保存，并下发给启动命令与 Agent
status: accepted
---

# 项目扩展信息配置 — 决策记录

> 状态：✅ 已验收（2026-11-24）

## 1. 目标与范围

「项目设置」原来是 500px 小弹窗，只有名称、路径、AI 巡检、自动拉取四项。本次升级为带左栏导航的大弹窗，并新增三类条目型配置，给 Agent 提供项目上下文：

- **关联项目**：单向关联其他项目，每条可写备注。
- **环境**：`KEY=VALUE` 条目，启动台命令默认注入，单条命令可关闭；Agent 通过 `/next` 读取。
- **规则**：标题 + 自然语言正文；启用的规则随 `/next` 下发，`pm_get_project` 也可读取。

不做：规则结构化条件、双向关联、按命令勾选部分变量、注入到「在终端打开」、移动端界面。

## 2. 关键决策

| 决策点 | 结论 | 理由 |
|---|---|---|
| 存储 | 项目记录 `p.extras = { links, env, rules }`，不建表、不改 `db.version`，旧库读时按空数组兜底 | 只在单项目上下文用，无需独立表与迁移 |
| 载荷边界 | 扩展信息只随 `project` 动作、`/next`、`updateProject` 返回，**不进 5 秒项目列表轮询** | 规则正文长，轮询载荷不能膨胀（与 `projectIcon` 同一取舍） |
| 关联方向 | 单向关联 + 单条备注 | 只在当前项目看到「关联到 B，备注…」，B 不自动出现 A，不互相污染 |
| 孤儿处理 | 视图解析时标记 `exists / archived`，界面显示「已归档 / 已失效」并允许移除，不做级联删除 | 关联是参考信息，删项目不该连锁改别人的配置 |
| 环境注入 | 并入宿主进程 `spawn env` 透传给子进程；`noProjectEnv` 的命令跳过；不打印变量值，日志只记 key 数 | 不走 argv，避开 Windows 命令行长度上限；IDE 与「在终端打开」不受影响 |
| 环境校验 | key 正则 `^[A-Za-z_][A-Za-z0-9_]*$`，按 Windows 语义忽略大小写去重 | 与系统环境变量行为一致 |
| 规则下发 | 只发 `enabled !== false` 的条目；正文 Markdown 渲染，`/` 插入 `{UseSkill:id}`；`skills` 由 `resolveSkills(body)` 派生、不落库 | 规则是给 Agent 的操作手册；派生数据不存副本 |
| 保存语义 | 基础区手动保存（含归档）；条目区即改即存；两类保存走不同字段，`updateProject` 只更新传入的分区 | 基础字段要一起校验（改路径要同步命令 cwd），条目编辑失败不该连累基础字段 |
| 浏览方式 | 连续滚动 + 左栏锚点（不用分区页签） | 配置类内容需要通读；页签会把「环境 / 规则」藏起来 |
| 关闭保护 | 基础区有未保存改动时，Esc / 遮罩 / × / 关闭都在底栏就地二次确认（继续编辑 / 放弃并关闭） | 路径改动丢了要重填并重新同步命令与 git 视图；沿用内联确认，不叠第二层弹窗 |
| 上限 | 关联 20 条（备注 ≤300 字）、环境 50 条（key ≤64、value ≤1000）、规则 30 条（标题 ≤80、正文 ≤4000） | 与 `EXTRA_CAPS` 一处定义，前后端共用 |

## 3. 交付物

| 文件（相对路径） | 职责 |
|---|---|
| `electron/services/domain/views.js` | `projectExtras(p)` 解析关联目标（name / path / archived / exists），`cmdView` 返回 `noProjectEnv` |
| `electron/services/domain/projects.js` | `updateProject` 接受 `patch.extras`：`normalizeLinks / normalizeEnv / normalizeRules` 先整体校验再落库，失败不留半改数据；审计 `changes` 增加 `links / env / rules` |
| `electron/services/domain/commands.js` | `createCommand` / `updateCommand` 接受 `noProjectEnv` |
| `electron/services/runner.js` | `start()` 把项目 `extras.env` 并入宿主 spawn env（`noProjectEnv` 时跳过），`command.started` 审计只记 `envCount` |
| `electron/services/domain/auto-claim.js` | `/next` 的 `project` 下发 `links / env / rules`（规则只含启用项） |
| `web/src/components/ProjectSettingsModal.jsx` | 大弹窗骨架 + `LinksSection` / `EnvSection` / `RulesSection`：左栏锚点、即改即存、失焦保存、就地校验、`draft ref` 防连续操作丢改动 |
| `web/src/components/AppModals.jsx`、`web/src/forms.jsx` | 编辑态路由到新弹窗（新建仍用 `ProjectForm`）；导出 `FolderField` 复用 |
| `web/src/styles/modal.css` | `.pset` 布局（760×640、窄窗口自适应）与各分区行样式 |
| `prompts/worker.md`、`electron/mcp-http.js` | Agent 手册补「开工前读规则 / 执行前设环境变量 / 关联项目只读」；`pm_get_project` 描述补扩展信息 |

## 4. 关键修正与教训

- **规则正文可能很长** → 一律不进列表轮询；扩展信息只走单项目详情与 `/next`。
- **两类保存会互相覆盖** → 只更新传入的分区，基础保存成功即关弹窗。
- **环境变量可覆盖系统值**（`PATH` / `ELECTRON_RUN_AS_NODE`）→ 注入时在项目变量之后强制写 `ELECTRON_RUN_AS_NODE: '1'`，界面给提示但不禁用。
- **旧库没有 `extras`** → 读时 `Array.isArray` 兜底为空数组，不写回、不迁移。
- **关联目标被删/归档会成孤儿** → 视图解析标记状态、条目保留可移除，不做级联。
- **派生数据不落库**：规则的 `skills` 每读每算，避免与正文版本不一致。

## 5. 已知边界

- 规则条件仍由 Agent 理解，没有结构化字段与自动判定。
- 只注入启动台命令；IDE、「在终端打开」、系统环境不变。
- 关联不做双向、不会通知对方项目。
- 单条命令只能整体关闭项目环境，不能只挑几个变量。

## 6. 后续候选

- 规则条件结构化（文件变化、命令白名单）。
- 环境变量分组与按命令勾选子集。
- 关联双向化与项目关系图。
