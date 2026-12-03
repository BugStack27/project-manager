---
date: 2026-11-10
description: 技能支持：技能是 Agent 的目录属性，需求正文用 {UseSkill:id} 关联，/skill 端点把目录下发给认领的 agent
status: accepted
---

# 技能关联 — 决策记录

> 状态：✅ 已验收（2026-11-10 ~ 2026-12-03）

## 1. 目标与范围

让需求能指名要求某个技能，并保证**认领的那条 agent 一定拿得到技能目录**，不依赖「服务端事先知道谁会什么」。技能来源只有目录：Agent 登记的技能目录 + 未归档项目自带的 `.agent/skills`。不做：Agent 能力集、按技能过滤派发、`no_skill` 原因码、扫描未添加的客户端、扫插件市场缓存。

## 2. 关键决策

| 决策点 | 结论 | 理由 |
|---|---|---|
| Agent 与技能 | 技能目录是 Agent 的可选属性（`agent.skillDirs`），不是身份 | 身份只能是 AgentID；同机多开时几个 AgentID 共享同一目录，把目录当身份会立刻说错话 |
| 扫描范围 | 只扫已添加 Agent 配的目录 + 未归档项目的 `<项目路径>/.agent/skills`；没添加的客户端一个字节都不读 | 用户明确要求；也让「补全里为什么有别人的技能」这类困惑消失 |
| 客户端检测与扫盘纪律 | `GET /clients` 只判目录是否存在、不自动建 Agent、不统计技能数；表外兜底发现 `~/.<名字>/skills`，只认隐藏目录且里面至少有 `SKILL.md` 即算候选，`label` 取目录名；扫描必须跟随软链（`kindOf` 用 `statSync`），不扫插件市场缓存（`~/.workbuddy/plugins/cache` 之类） | `where claude` 平台差异大且慢；硬编码表必然漏（Trae CN 在 `~/.trae-cn`）；`Dirent.isDirectory()` 对软链返回 false，实测 18 项只剩 1；「可安装池」不是「已启用集」 |
| 目录改动 | Agent 卡片里直接编辑（原生目录选择器），`setAgentSkillDirs` 整表替换并当场重扫 | 加了目录却要重启才生效，用户会当成 bug |
| 解析位置与缓存 | 只在服务端 `domain/skill-refs.js` 一处解析；清单存 `userData/cache/skills.json`，不进 `db.json`；需求只存正文 token，每次 `reqView` 重新解析 | 前端与 agent 读同一份结论；`db.json` 会被备份与整份拷贝，绝对路径换机器即失效 |
| token 与匹配 | 正文 `{UseSkill:source/名字}`，落库仍是正文文本；`SKILL_RE = /\{UseSkill:([^{}\n]{1,60})\}/gi`，围栏代码块内不解析；触发符 `/` 只认行首或空白后；含 `/` 按限定 id 精确匹配，裸名全局唯一才命中，重名取第一个并 `ambiguous: true` + `candidates` | 结构化只在视图层，正文保持可读可复制；`web/src`、`D:/job`、`http://` 的斜杠被排掉；冲突要显式暴露而非静默二选一 |
| 解析源 | 正文 + 最近一次打回 / 继续回复意见（`views.js` 的 `skillText`），不并整条 thread | 打回时用户会用 `/` 在回复框点名技能；并入历史会让早已作废的技能一直挂在「使用技能」里 |
| 视图 | `reqView.skills[] = {name, skillId, source, dir, entry, description, exists, ambiguous, candidates, reason}`，`reason` 仅 `not_found` / null；`thread[]` / `question` / `completion` 各自解析 | 每条往返消息用自己那份结果，历史轮次里的技能也能渲染 chip |
| 端点 | `AGENT_ROUTES` 一张表 + `SKILL_ROUTE_RE`：`GET /skills`、`GET /skills/rescan`、`GET /skill/<id>`（查不到也 200 + `found: false`）、`GET /clients`；`/next` 与 `/claim` 已内联 `requirement.skills` | agent 端只需要一条 URL；查不到与出错要能区分 |
| 归属与派发 | **不按 Agent 归属过滤**：技能是目录，路径给到谁都能读（2026-11-11 按反馈取消 `not_owned` / `candidateOwners`）；也不做按技能派发——需求自带目录，拿到任务就拿到手册 | 归属过滤会让 agent 收到 `not_owned` 而不敢读；按技能过滤只在「技能必须由特定环境执行」时才必要，而 AgentID 与机器 / 客户端没有稳定映射（`client` 是用户声明）；真要做增量是 `POST /caps` 自报 + `claim-gate` 一条同步过滤 |
| 项目技能坐标 | 条目 `scope: 'project'`、`source: 项目名`、id = `项目名/技能名`、带 `projectId`；目录不存在不记 root（安静跳过） | 与 `客户端家族/技能名` 同形，解析 / chip / `/skill/<id>` 都不用开新分支；多数项目本来没有自带技能 |
| 同名优先级 | `resolveSkills` 接受 `ctx.projectId`，同名优先本项目那份，`candidates` 仍列全部重名 | 需求与规则写的是「本项目要用的技能」 |
| `/` 候选与计数 | 项目技能只在 `projectId` 与本项目一致的输入框出现；AI 接入页技能总数与 Agent 卡片计数只算 `scope !== 'project'`，没有 Agent 时「重新扫描」仍可点 | 别的项目的技能写进这条需求 agent 也用不上；项目技能不挂在任何 Agent 名下 |
| 重扫与清单缓存 | 启动、`/skills/rescan`、Agent 目录变更、项目新建 / 改名 / 改路径 / 归档 / 删除共 9 处入口都带 `projects`，5 处解析调用都带 `projectId`；前端清单由「进程内只取一次」改为「按次取、在途共享」 | 登记值变了就当场重扫，漏传某处只会静默解析不到；新建项目自带技能后补全不该停在旧快照 |

## 3. 交付物

| 文件（相对路径） | 职责 |
|---|---|
| `electron/services/skill-scan.js` + `domain/skill-refs.js` / `skills.js` | 探测表 / 扫描 / 缓存、`detectClients`、`projectDirList`、`rescan`（含 `projects`）、`publicOf` / `viewOne`、`sourceForDir` / `agentsForDir`；`SKILL_RE` / `resolveSkills`（`ctx.projectId` 本项目优先）；`skills` / `clients` / `skill` / `rescanSkills` |
| `electron/services/domain/{agents,views,projects}.js` | `skillDirs` + `client` 视图、`setAgentSkillDirs`，加 / 改 / 删后同步重扫；`reqView.skills` 与逐条消息解析；项目增删改归档的重扫入口 |
| `electron/mcp-http.js` + `electron/main.js` | `SKILL_ROUTE_RE` 与 `/skills`、`/skills/rescan`、`/clients`；`cacheDir()` 与启动扫描 |
| `web/src/lib/skill-refs.js` + `components/ProjectRefInput.jsx` | `activeSkillQuery` / `applySkill` / `skillCandidates`（按项目过滤）/ `loadSkills`（在途共享）/ `linkifySkills` / `skillMissing` / `skillTip`；同一 textarea 支持 `@` 与 `/` 两套候选 |
| `web/src/components/{AiAccessModal,MarkdownText,SkillChip,SkillHoverCard}.jsx` + `RequirementDetail.jsx` | Agent 卡片与添加弹窗（`createPortal`）、`pm-skill:` chip、悬停信息窗（名字 / 描述 / 所属 Agent）、详情只读 chip 与打回回复框 |

## 4. 关键修正与教训

- **软链不跟随会静默丢技能** → `Dirent.isDirectory()` 对软链返回 false，实测 18 项只剩 1 项；类型判断统一用 `statSync`。
- **`{UseSkill:x}` 是硬编码词法** → 正文真想写这个字面量时会被解析成关联（`@{x}` 同样），围栏代码块可规避，不做转义。
- **打回意见只能并当前一条** → `feedback` 每次打回都会替换；并入历史会让早已作废的技能一直挂在「使用技能」里。
- **清单「进程内只取一次」会让新项目技能补全不到** → 改按次取 + 在途共享，`inflight` 竞态需按审查意见修正。

## 5. 已知边界

- 跨机器运行时本机扫描出的路径对另一台机器无效（`exists: false` 就是为这个场景准备的）；一个客户端多开成多个 AgentID 时卡片各自显示同一目录的技能数（共享，刻意不假装它们不同）；`/skill/<id>` 返回本机绝对路径，端口无鉴权（见 `doc/architecture-and-channels.md`），仅本机可达。
- 技能改名 / 删除后旧 token 解析为 `skillId: null` 或 `exists: false`，详情标红但不自动改正文；项目改名后 `{UseSkill:旧名/技能}` 同样失效（与 `@{项目名}` 同口径）。
- 打回意见里的 token 随 `feedback` 留在 `requirement.skills` 直到下一次打回替换；通过验收后仍显示，它就是这一轮改动的记录。
- 一个 Agent 都没添加、项目也没有 `.agent/skills` 时 `/` 补全为空，界面靠「添加 Agent」引导；往 `.agent/skills` 新放技能仍需「重新扫描」或重启；兜底发现会带出表外客户端（如 `~/.dsh/skills`，`label: dsh`），不添加就不扫描。

## 6. 后续候选

- 需要时给 `/skills` 增加「按 Agent 归属过滤」的显式开关（当前刻意不做）；为「技能必须由特定环境执行」引入 `POST /caps` 自报。
