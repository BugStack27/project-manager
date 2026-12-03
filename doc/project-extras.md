---
date: 2026-11-24
description: 项目设置升级为带左侧分区导航的大弹窗：基础 / 关联项目 / 环境 / 规则；条目型配置即时保存并下发给启动命令与 Agent，规则可批量应用到其他项目
status: accepted
---

# 项目扩展信息配置 — 决策记录

> 状态：✅ 已验收（2026-11-24；规则批量应用 2026-11-25）

## 1. 目标与范围

「项目设置」从 500px 小弹窗（名称 / 路径 / AI 巡检 / 自动拉取）升级为带左栏锚点的大弹窗，新增三类条目型配置给 Agent 提供项目上下文：**关联项目**（单向 + 单条备注）、**环境**（`KEY=VALUE`，启动台命令默认注入，Agent 经 `/next` 读取）、**规则**（标题 + 自然语言正文，启用的随 `/next` 下发）。规则另可一次应用到多个其他项目。
**不做**：规则结构化条件、双向关联与持续同步、按命令勾选部分变量、注入到「在终端打开」、目标覆盖与定时同步、移动端界面。

## 2. 关键决策

| 决策点 | 结论 | 理由 |
|---|---|---|
| 存储 | `project.extras = { links, env, rules }`，不建表、不改 `db.version`，旧库读时按空数组兜底、不写迁移 | 只在单项目上下文用，无需独立表 |
| 载荷边界 | 扩展信息只随 `project` 动作、`/next`、`updateProject` 返回，**不进 5 秒项目列表轮询** | 规则正文长，轮询载荷不能膨胀 |
| 关联方向与孤儿 | 单向 + 单条备注；视图解析标记 `exists / archived`，界面显示「已归档 / 已失效」并允许移除，不级联删除 | 删项目不该连锁改别人的配置 |
| 环境注入与校验 | 并入宿主进程 `spawn env` 透传，`noProjectEnv` 的命令跳过，日志只记 key 数；key 按 `^[A-Za-z_][A-Za-z0-9_]*$` 校验，按 Windows 语义忽略大小写去重 | 不走 argv，避开 Windows 命令行长度上限；与系统环境变量行为一致 |
| 规则下发 | 只发 `enabled !== false` 的条目；正文 Markdown 渲染，`/` 插入 `{UseSkill:id}`，`skills` 由 `resolveSkills(body)` 派生、不落库 | 规则是给 Agent 的操作手册；派生数据不存副本 |
| 保存与浏览 | 基础区手动保存（含归档），条目区即改即存，`updateProject` 只更新传入的分区；基础区有未保存改动时关闭弹窗就地二次确认；分区用连续滚动 + 左栏锚点，不用页签 | 基础字段要一起校验（改路径要同步命令 cwd），条目失败不连累基础区；配置类内容需要通读 |
| 上限 | `EXTRA_CAPS`：关联 20（备注 ≤300）、环境 50（key ≤64、value ≤1000）、规则 30（标题 ≤80、正文 ≤4000） | 防误粘贴撑大库与下发载荷；前后端共用一处定义 |
| 规则批量应用 | 一次把多条规则追加到多个项目并保留标题 / 正文 / 启用态；标题与正文都相同才跳过；沿用 30 条上限，写满即停并回报跳过数；源与目标都要未归档；提交前按现存规则求交集 | 追加不覆盖，避免静默丢目标已有配置；一次落库不会留下半套结果 |
| 批量入口形态 | 规则分区内的内联面板（与「批量粘贴」同构），默认勾选启用中的规则，目标项目默认为空 | 设置弹窗本身是 modal，再叠一层要处理 Esc 与层级；停用规则通常不该扩散 |

## 3. 交付物

| 文件（相对路径） | 职责 |
|---|---|
| `electron/services/domain/views.js` | `projectExtras(p)` 解析关联目标（name / path / archived / exists）；`cmdView` 返回 `noProjectEnv` |
| `electron/services/domain/projects.js` | `updateProject` 接受 `patch.extras`，`normalizeLinks / normalizeEnv / normalizeRules` 整体校验后落库；`sameRule` 去重与 `applyRules` 批量写入（先落库再写含 `appliedFrom` 的审计） |
| `electron/services/domain/commands.js`、`electron/services/runner.js` | 命令接受 `noProjectEnv`；`start()` 把 `extras.env` 并入宿主 spawn env，`command.started` 审计只记 `envCount` |
| `electron/services/domain/auto-claim.js` | `/next` 的 `project` 下发 `links / env / rules`（规则只含启用项） |
| `web/src/components/ProjectSettingsModal.jsx` | 大弹窗骨架与 `LinksSection` / `EnvSection` / `RulesSection` / `RulesApplyPanel`：左栏锚点、即改即存、失焦保存、就地校验 |
| `web/src/api.js`、`web/src/components/AppModals.jsx`、`web/src/forms.jsx` | `applyRules` 通道；编辑态路由到新弹窗（新建仍用 `ProjectForm`）；复用 `FolderField` |
| `prompts/worker.md`、`electron/mcp-http.js`、`web/src/styles/modal.css` | Agent 手册补「开工前读规则 / 执行前设环境变量 / 关联项目只读」；`pm_get_project` 描述补扩展信息；`.pset*` 布局样式 |

## 4. 关键修正与教训

- **规则正文可能很长** → 一律不进列表轮询，扩展信息只走单项目详情与 `/next`。
- **两类保存会互相覆盖** → 只更新传入的分区，基础保存成功即关弹窗。
- **环境变量可覆盖系统值**（`PATH` / `ELECTRON_RUN_AS_NODE`）→ 注入时在项目变量之后强制写 `ELECTRON_RUN_AS_NODE: '1'`，界面给提示但不禁用。
- **批量应用曾先写审计后落库** → `store.save()` 失败会留下「审计说有、库里有没」，顺序固定为落库成功后再写审计；源项目也要校验未归档。
- **面板打开期间规则被删** → 提交前按现存规则求交集，不用面板里的旧勾选。

## 5. 已知边界

- 规则条件仍由 Agent 理解，无结构化字段与自动判定；只注入启动台命令，IDE 与「在终端打开」不受影响。
- 关联不做双向、不通知对方项目；单条命令只能整体关闭项目环境。
- 批量应用去重只认「标题 + 正文」完全相同，同名不同内容会各留一条；副本来源只进审计，源规则变更不通知目标；只有设置弹窗内入口，无 MCP / 命令行入口。

## 6. 后续候选

- 规则条件结构化（文件变化、命令白名单）；环境变量分组与按命令勾选子集；关联双向化与项目关系图。
- 副本溯源（目标项目显示「来自 X 项目」）与按标题覆盖模式。
