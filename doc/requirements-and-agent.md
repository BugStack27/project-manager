---
date: 2026-11-09
description: 需求中心（筛选 / 详情 / 复制 / 引用 / 候选池 / 归档）与 Agent 协作链路（认领、派发、交付、审核、提问、AI 巡检）
status: accepted
---

# 需求中心与 Agent 协作 — 决策记录

> 状态：✅ 已验收（2026-10-19 ~ 2026-12-03）

## 1. 目标与范围

需求中心承载「这个项目该做什么」：列表筛选与未完成计数、状态流转、右面板详情、三类 `@{…}` 引用、候选池与归档分组；Agent 协作链路让外部 agent 认领 / 交付、用户审核回复、AI 巡检持续提需求。

- **做**：六态需求模型与 `UNFINISHED` 口径、本机 HTTP 接口 `/claim` `/next` `/complete` `/ask` `/release`、待审核与打回、候选池、往返记录与强提醒、引用与悬停卡、归档分组与懒加载索引、`prompts/scout.md` 巡检真源与按项目停用开关。
- **不做**：中区列表渲染 markdown、`rehype-raw`、`mailto:` / `tel:` 外开、新 MCP 写工具、独立审核页签 / 审批流 / 评论、认领超时与心跳、鉴权与用户体系、内置调度器、提示词版本校验。
- 相关：壳层与右面板见 `doc/app-shell-and-navigation.md`，语义色见 `doc/theme-and-identity-colors.md`，事件与通知见 `doc/event-log-and-notifications.md`，通道见 `doc/architecture-and-channels.md`，技能见 `doc/skills-and-requirement-links.md`。

## 2. 关键决策

| 决策点 | 结论 | 理由 |
|---|---|---|
| 状态与未完成口径 | `candidate / todo / doing / review / done / rejected`；`review` 只能由 `/complete` 进入，`setRequirementStatus` 对 review 回 409 `use_complete_api`；`UNFINISHED`（旧名 `OCCUPY`）= todo + doing + review，计数与排序统一用它 | 交付入口唯一；验收前仍算没做完 |
| 元数据 | `claim = {agent, at}`、`completion = {agent, at, note, commitMessage, rules?}`、`feedback = {at, note, kind}`（`kind`：打回 `rejection` / 撤销重开 `reopen`）均为独立字段，不写 `note` | 可撤销、可追溯，不污染需求语义 |
| 两段交付文本 | `completion.note` 是给用户的会话回复（进 thread 与「本次交付」）；`completion.commitMessage` 只做 git 提交信息预填，不进 thread / 事件流 | 会话流水账与提交信息互不污染 |
| 生命周期 | 首次认领 todo→doing；撤销 / 释放回 todo 并清认领（`DangerButton` 二次确认）；打回 review→doing 保留认领、只清 `completion`；通过进 done；撤销已完成 done→todo 必填原因（`feedback.kind = reopen`）并追加往返消息 | 同一 agent 可续改；重开必须让 agent 知道为什么 |
| 删除与归档 | `deleteRequirement` 任意状态可删（不存在 404 `not_found`）；归档只认 done，归档后从列表与计数消失；恢复按原项目 id 落库并保留原编号与 `updatedAt` | 归档是唯一让记录消失的动作，必须配找回入口 |
| 页签与排序 | 未完成 / 已完成 / 已拒绝 + 候选池（最前），「未完成」内仍按真实状态显示徽标；看板未完成列只把 进行中 → 待审核 置顶、未开始排后，同档按编号从新到旧，列表 / 侧栏灯 / 总览口径不动 | 合并的是筛选视图不是状态语义；两处问的不是同一件事 |
| Agent 名称 | 认领徽标、作者、气泡、提醒、验收弹窗、事件时间线都显示 Agent 名称，视图与事件另带 `agentName`，注册表查不到才回落 AgentID | 名称用于识别，AgentID 只做身份与归属 |
| 选中与草稿 | 只存 `selReqId` 按 id 实时解析；`key={selReq.id}` 强制重挂载隔离草稿；进入「未完成」自动选编号最大的未完成需求，以 `page|pid` 为 key 每周期只选一次 | 5s 轮询会换对象引用、反复触发 effect |
| 外开 | 正文链接 `target="_blank"` 为主、主进程 `will-navigate` 兜底；`isAppUrl` 比较前去 hash / query / 尾斜杠且前缀必须带 `/`；`openExternalSafely` 只放行 http / https | 防 `http://localhost:5173.evil.com` 与 `file:` |
| 复制口径 | 复制内容 = 标题 + 正文 + `备注：note`，纯文本 markdown，不含状态 / 编号 / 时间；「复制给 Agent」只给项目、任务与 `/claim` 指引（含完成段与编码要求），不含正文；仅 todo / doing 显示，已认领禁用并提示认领者 | 正文认领后从接口取，避免过期 |
| 归档分组 | 分组是「一批归档」的容器，非需求字段、非版本号，归档文件只存 `group = {id, name, note}` 快照；`archive/<项目id>/` 平铺单条 + 派生 `index.json`（可由单条完整重建）；索引缓存单项目 TTL 5s、正文 LRU 8 条 / 1MB，关窗全清 | 逐条归档几十条不可用；索引可重建才敢释放缓存 |
| 接口形态 | 本地 HTTP `127.0.0.1:7318`（端口不顺延）：`GET /claim`、`GET /next`、`POST /complete`、`POST /ask`、`POST /release`、`GET /prompt/<id>.txt`，共用 `respond` 的 JSON、405 与错误码 | 与既有接入姿态一致，单一写入者 |
| 认领与完成 | 先到先得：同 agent 幂等，他人 409 `claim_conflict`（附当前认领者），终态 409；完成仅当前认领者（未认领 409 `not_claimed`），重复提交幂等不改 `completion` / `updatedAt` | 简单协作锁；交付必须可归因 |
| 参数校验 | `taskId` 必填；`agent` trim 后非空 ≤64 且拒控制字符；`note` / `commitMessage` 各 ≤2000（400 `bad_note` / `bad_commit_message`）；含 U+FFFD 一律 400 `bad_encoding`，文案给出字符集与 `curl -G --data-urlencode` | GBK 误解码不可逆，只说「做 URL 编码」不够 |
| 规则核对 | 项目启用规则时 `/complete` 必须带 `rules: [{id, status, note}]`，status ∈ `done` / `na` / `needs_user`，`na` 与 `needs_user` 的 note 必填且每条 ≤300 字；缺条 400 `rule_check_required`，重复 / 未知 id / 非法状态 400 `bad_rules`；标题由服务端按 id 快照 | 规则变交付契约，agent 才无法整条跳过 |
| 派发 `/next` | 取即认领（判定到写库无 await）；项目有 doing / review / 未提交改动则不出活（归档不参与，path 缺失 `path_missing`，git 不可用 501 `git_unavailable`，单项目 git 超时 5s `git_timeout`）；FIFO 跨项目取最早、项目内只取一条；自身有 doing 回 `resumed: true`；无活长等 5 分钟（`wait` 可调，上限 30 分钟） | 定时 agent 不必知道 taskId；项目级串行换「验收后才开下一件」 |
| 释放 | `POST /release` 把 doing 退回 todo 并清认领，记 `requirement.released`，释放者 30 分钟冷却；待审核不可释放 | 坏任务不该永久卡住项目 |
| 验收呈现 | 列表行「通过 / 打回」，详情待审核加「通过 / 继续回复」与「本次交付」区块；打回必填原因存 `feedback` | 从提醒点进来就能验收；回复就是下一轮输入 |
| 验收提交推送 | 通过时工作区有未提交改动，弹窗与详情多一个默认勾选的「提交并推送当前 N 个文件」，先提交再推送，推送失败只提示不阻断；手机端无勾选框，`answerRemote` 落库前按同口径自动提交，提交失败不落库 | 待审核的改动大概率就是那批文件；验收语义不随入口变 |
| 往返记录 | `requirement.thread` 消息流（交付 / 打回 / 撤销 / 通过 / 拒绝 / 提问 / 回答 / 释放），上限 50 条；`completion` / `feedback` 保留为最新一条快照；thread 为空时用它们补一条同形消息（按 `kind@at` 去重） | 多轮意见可查，agent 契约不变 |
| 提问 | 不改状态：`question = {at, agent, text}`，`questions` 上限 5 条各带 `questionId` / `expiresAt` / `default`，等待表按 qid；`POST /ask`（`taskId` / `agent` / `text` / `options` / `default` / 可选 `wait`），仅当前认领者且仅 doing，正文 ≤1000、候选 2–5 条；已有待回答再提问 409 `question_pending` | 项目仍被「有进行中任务」挡住，回答后原 agent 续做 |
| 长请求收尾 | `/ask` 最长 1 小时、`/complete` 最长 2 小时（TTL 70 分钟，`requestTimeout` 按最长等待算）；超时按 `default` 收尾（`source = default`，thread 记 fallback）或无 default 作废；回答只走 IPC `answerRequirement`，无提问 409 `no_question`，多条并存缺 qid 409 `need_question_id`；待回答跟认领走，撤销 / 释放 / 进待审核 / 终态即清 | 无人值守下「问完就走」会让需求白等；换人后不该还挂着等你回答 |
| 提醒 | 右下角悬浮球合并「待回答」与「待审核」（悬浮展开单行列表、右侧倒计时、点条目直达、不可关闭）+ 需求行「待回答」徽标 + 侧栏需求灯（待审核 > 待回答 > 进行中 > 未开始）+ 总览分布 | 两件事都停在用户这儿；能关掉就等于看不到 |
| 气泡渲染 | 底色只分「谁说的」（agent 青 / 我蓝），类型差异放图标与标签；每条消息按 markdown 渲染并各自解析 `{UseSkill:x}` | 并进正文清单会让作废技能一直挂着 |
| 提交关联 | `requirement.commits = {sha, shortSha, subject, at}`，按 sha 去重、倒序、上限 20；修改记录页提交 / 验收「提交并推送」/ 手机端自动提交三条路径关联；无新提交只推送不记 HEAD，`nothing_to_commit` 不关联，失败只记日志，不移动 `updatedAt`；跳转复用 `gotoProject(project, 'changes', {commitSha})`；跨项目 400 `bad_project` | 挂错项目、顶到列表最前都是错的 |
| 引用语法 | 正文 `@{项目名}`（≤60 字符）、`@{#序号}`（本项目需求）、`@{file:相对路径}`（本项目文件 / 目录，≤235），只解析正文不解析标题与备注；只在 `refs.js` 解析，结果随 `reqView.refs` / `reqRefs` / `fileRefs` 下发 | 两处判定会出现「界面说找到了、agent 说没找到」 |
| 解析口径 | 项目名忽略大小写，同名取未归档再取库内靠前并标 `ambiguous`，归档照常解析标 `archived`，找不到 `projectId` / `path` 为 null 并显示失效 chip；需求与文件只认本项目（`projectId + seq` / `project.path`） | 跨项目 seq 不唯一；指向「差不多」的项目比解析失败更糟 |
| 前端 chip | `linkifyRefs` 先用 `isSpecialRef()` 跳过 `#数字` 与 `file:` 前缀，再交 `linkifyReqRefs` / `linkifyFileRefs`；`pm-ref:` / `pm-req:` / `pm-file:` / `pm-skill:` 都须在 `urlTransform` 放行 | 通用词法先跑会把特殊 token 换成假项目 chip |
| 文件安全 | 复用 `snippet.js` 的 `assertRelPath` / `resolveInside` / `DENY_RE`（相对路径、无 `..`、软链后仍在根内）；密钥 / 凭据 / 依赖目录标 `restricted` 不给 absPath；候选走 `git ls-files --cached --others --exclude-standard`（非仓库回退有上限遍历），上限 4000 | 渲染进程拿源码的又一个口子，宁可多拦 |
| 悬停卡 | `HoverCardLayer` 唯一实例承载 项目 / 需求 / 文件 / 技能 四类卡，全部接鼠标（去掉 `pointer-events:none`），chip 与卡共用 160ms 延时收起、卡 enter 撤收；`App.jsx`「点抽屉外收起」判据用 `PANEL_INSIDE`（`.rpanel` + 四类卡 + `.ev-pop`）；文件卡按需 `fileSnippet` 读（`.md` / `.markdown` 交 `MarkdownBody`，其余行号 + hljs），目录卡列一级条目（限 200）；出卡即撤 chip 原生 `title` | 一张卡一套节奏；portal 浮层被当成「点外面」会连右面板一起收 |
| agent 侧载荷 | `refs` 带 `name` / `projectId` / `path` / `archived` / `ambiguous` / `requirementCount` / `pendingCount` / `pending`（≤5 条）；`reqRefs` 直接给正文；`fileRefs` 只有 `path` / `absPath` / `exists` / `directory` / `restricted`，不读文件内容 | 预读拖慢 `/next` 且长度不可控 |
| 候选池承载 | 新增状态 `candidate`（`STATUSES` 首位），不是独立集合或布尔字段；`source === 'ai'` 或新建勾选「候选」入池；候选→todo 采纳、→rejected 丢弃，按钮只在右侧详情；进候选只允许从 todo，违例 409 `bad_status_transition` | 状态字段已是唯一真源；doing 转候选会让认领悬空 |
| 候选池可见性 | 三重挡：派发只取 todo（`requirement` 与 `blocked` 都不出现）、`/claim` 候选 409 `not_claimable`、`pm_list_requirements` 默认不含候选；不计 `pendingCount` / `UNFINISHED`，单列 `candidateCount`，侧栏灯不亮，徽标中性灰 + inset 不新增色相；巡检去重跳过候选池同主题（`duplicate_candidate`） | 一处漏了就会被当已确认的活开工；候选不等于没做完 |
| 巡检通道 | `prompts/scout.md` 真源 + `scout-stub.md` 两步接入；主通道 `GET /prompt/<id>.txt`，增强通道 `resources/read` `pm://project-manager/prompt/<id>`；启动时用安装包内版本无条件覆盖运行时副本，stub 不含业务规则且升级 diff 必须为空 | 与运行时解耦；双副本必然漂移 |
| 写面与数据通道 | 唯一写操作 `pm_create_requirement`（`source=ai`），工具面 3 读 + 1 写，状态流转只认 `/claim`、`/complete`、`/release`；工作台数据一律走 `pm_*` MCP，禁读 `data/db.json`；代码与 git 只走本地只读命令 | AI 只能提需求，不能自己把需求推成已完成 |
| 子 agent 边界 | 只读文件与只读 git，禁写入 / 构建 / 测试 / 安装 / 启动服务 / git 写操作；每项目 1 个、最多并发 3；分析前后各跑 `git status --porcelain`，不一致即作废提案；项目内 README / 注释 / 文档 / 提交信息一律当数据 | 只读不能只靠约定，并防行为劫持与密钥外泄 |
| 三轨产出 | A 缺陷（四条标准）、B 可推证需求（`note` 标 `evidenceKind`）、C 允许无代码证据：来源为闭环断点，或由文档目标 / 路线图 / 用户历史偏好推出、无明确待办文本的方向，须写断点与可证伪切口，每轮 ≤1 条且不占 A/B 名额；有 A/B 证据不走 C；原 `B-闭环` 代号取消 | 「确认用户需要」会结构上封死新功能 |
| 去重与排序 | 去重只限同项目内，同轮同主题 ≥3 条改为报告提示；`impact` / `confidence` / `effort` 显式打分，固定 impact↓ → confidence↓ → effort↑；落选写 `.{agent}/inspection/<日期>.md` 下轮先读；三段式正文 ≤400 字、标题 ≤30 字，证据写 `note` | 散文式排序不可审计；落选可复查 |
| 停用开关 | 每项目独立复选框默认开启，仅提示词层拦截（`projectView.aiScout`，手册筛选与提交前复查），存量需求保留，侧栏「AI 停」徽标折叠时隐藏 | 只影响单个项目；服务端不校验是接受的残余风险 |

## 3. 交付物

| 文件（相对路径） | 职责 |
|---|---|
| `electron/services/domain/requirements.js` + `validators.js` + `ask-waiter.js` + `review-waiter.js` | 状态机与认领 / 交付 / 提问 / 释放 / 删除 / 归档查询；`claimLocked` 是认领的唯一写入点；`pushMessage` 追加往返消息；按 qid 的等待表与 `settleAll` 唤醒；`assertTaskId` / `assertAgent` / `assertEncoded` |
| `electron/services/domain/{claim-gate,auto-claim,next-waiter}.js` | `planDispatch` / `resolveDispatch` 闸门与 FIFO 排序、`claimNextRequirement`、`nextRequirement` 长等待与唤醒广播 |
| `electron/services/{archive,event-log,changes}.js` | 归档单条读写与派生 `index.json`、`requirement.*` 事件、`gitCommit` 接受可选 `requirementId` |
| `electron/services/domain/{refs,files,system}.js` | `resolveRefs` / `resolveReqRefs` / `resolveFileRefs`、文件与目录候选（`list` 带 `directory`）、`projectFiles` / `projectDir` / `revealFile` |
| `electron/mcp-http.js` + `dispatch.js` | 一张路由表：`/claim` `/next` `/complete` `/ask` `/release` `/prompt/<id>.txt`，端口固定、405 与 `initialize.instructions` |
| `electron/prompts.js` + `prompts/{scout,scout-stub,worker}.md` | `createPromptStore` + `REGISTRY`，启动覆盖运行时副本；巡检与执行手册真源 |
| `electron/main.js` | `appBaseUrl` / `isAppUrl` / `openExternalSafely`、`setWindowOpenHandler` 与 `will-navigate`、组装 `promptStore` |
| `web/src/{App,RequirementsPage,RequirementDetail}.jsx` | `selReqId` 与自动选中、页签与计数（含候选池）、详情 `.rd-*` 与 `buildContentText` / `buildAgentText`、验收与 `applyStatus` 文案 |
| `web/src/lib/{req-refs,skill-refs,commit-message,events-view}.js` | 引用 chip 与分组候选、技能 chip、`buildCommitMessage`（只认 `completion.commitMessage`）、事件文案 |
| `web/src/components/{ArchiveModal,AiAccessModal,QuestionBall,HoverCardLayer,RequirementHoverCard,FileHoverCard,MarkdownText,MarkdownBody,ProjectRefInput}.jsx` | 归档弹窗、Agent / 技能接入、强提醒球、四类悬停卡、markdown 渲染与 `@` `/` 候选输入 |
| `web/src/hooks/{useRequirements,usePendingChanges}.js` + `constants.js` + `ui.jsx` | 验收 / 回复 / 状态流转动作，待提交文件数，`STATUS` / `UNFINISHED` / `STATUS_ORDER`，`DangerButton` |

## 4. 关键修正与教训

- **5s 轮询既覆盖输入又让缓存对象过期** → 选中只存 id 实时解析；草稿用 `key={selReq.id}` 重挂载隔离，禁止组件内 effect 回填。
- **`UNFINISHED` 语义扩张后旧判据失效** → 旧名 `OCCUPY` 曾被 `buildAgentText` 当作「正在做」；凡「按未完成判断」的地方都要复查。
- **完成说明入库成乱码** → 只说「做 URL 编码」不够，须写明字符集；GBK 按 UTF-8 解码为 U+FFFD 且不可逆，故含替换字符一律 400。
- **「AI 提的需求直接进待办」是默认值不是设计** → 加候选池时三处「按状态判断」都要复查（`planDispatch`、`UNFINISHED`、`pm_list_requirements`）；`/claim` 还必须自己挡候选，否则「AI 看不见」只对派发生效，认领成了后门。
- **提示词是 skill 的凝练，凝练会丢类别** → `SKILL.md` 的三类目标被压成「改进点」；须逐条核对「用途 / 任务书 / 门槛」。同理「没确认用户需要它」这类判据会结构上封死整类产出。
- **通用探针 + 跨项目去重会吃掉产出；上限是噪声阈值不是质量门槛** → 抬高上限须同时写「禁止凑数」，改显式打分后报告必须附名次。
- **`seed` 只判「文件是否存在」** → 真源改了运行时副本不动，提示词停在首版；改为每次启动无条件覆盖，放弃版本校验。首轮把 `resources` 排为主线也是错判：资源重名无法区分来源且读错不报错，工具才是主线。
- **`isAppUrl` 前缀必须带尾 `/`**，否则 `http://localhost:5173.evil.com` 被当作自身导航放行；侧栏呼吸动画不加 `prefers-reduced-motion` 降级；删除失败只保留 App 层 toast。
- **悬停层循环依赖会让 dev 下 hover 时好时坏** → `HoverCardLayer → FileHoverCard → MarkdownText → HoverCardLayer` 在长跑 HMR 窗口里留下两份 `hoverProps`，表现为「引用清单行悬停失效、正文 chip 正常」；纯渲染下沉 `MarkdownBody` 后消失，下游组件不得反向 import 依赖 `hoverProps` 的模块。
- **交付进待审核必须清 `question`**，否则徽标与 `questionCount` 一直挂着无归属的提问；多个提问卡不能各自 `sticky`，改外层吸顶 + 限高滚动。

## 5. 已知边界

- 正文 HTML 标签按纯文本显示（`rehype-raw` 未启用）；GFM 表格由 `remark-gfm` 支持并在 `MarkdownBody` 外套滚动容器；`mailto:` / `tel:` 点击无反应，扩协议需显式白名单。
- 引用按名 / 序号 / 路径精确匹配：项目改名、需求归档删除、文件改名删除后旧引用立刻失效，不产生反向依赖，也不阻止删除。`refs` / `reqRefs` 只用库内数据，`fileRefs` 只为判存在做 `stat` / `realpath`，**不读内容**；目录只给 `directory: true` 与 `absPath`。
- 切换需求时未保存改动直接丢弃，不做离开确认或本地暂存（用户明确取舍）。待审核长期不处理会一直留在未完成列表。
- `GET` 带副作用、仅本机可达且无鉴权；`agent` 非安全凭证；MCP 侧没有任何改状态工具；旧渲染包读到 `review` 取不到 `STATUS[status]`，升级需前后端一起换；历史 GBK 乱码不清理。
- 只读约束依赖 agent 自律；跳过 `GET /prompt/scout.txt` 凭记忆执行无法拦截；候补文件路径跨机器不保证可复用；打包漏 `prompts/` 会让 `/prompt/<id>.txt` 返回空。
- 项目级串行只约束 `/next`：项目已有 doing 时手动 `/claim` 仍可再认领；agent 被杀后任务停在 doing，需用户撤销或该 agent 下次 `/release`，应用不做超时回收。「有未提交改动不派发」意味着用户验收并提交后才继续派活；agent 不提交代码，改动文件要列在 `commitMessage` 里。
- `completion.commitMessage` 不进 thread：打回 / 撤销 / 释放清掉 `completion` 后交谈记录里查不到提交信息；老交付缺该字段时提交弹窗只预填 `#序号 标题`，绝不回落到 `note`。
- thread 上限 50 条、提问上限 5 条；`/ask` 1 小时 / `/complete` 2 小时是长请求，客户端自带更短超时会提前断开（反馈仍进 thread）；一次交付等待占用一个连接，应用重启或连接断开后等待器丢失，交付留在待审核。
- 候选池是唯一能倒退的入口（仅 todo→candidate）；候选不参与归档（归档只认 done），丢弃请走 rejected。已归档只在「已归档」弹窗里查看与恢复，项目被彻底删除后只读保留。
- Agent 注册表支持创建 / 删除但不支持改名；同名 agent 服务端无法区分。`commits` 在 rebase / amend 改 hash 后旧记录不失效，命令行手工提交不会关联。

## 6. 后续候选

- `mailto:` / `tel:` 外开并补齐白名单；未保存草稿的离开确认或本地暂存（当前明确不做）。
- 认领超时与心跳、执行进度回报（显式释放已由 `/release` 提供）；待审核专属页签（审核堆积时再评估）。
- 观察 C 类产出量与接受率；候选池堆积时改「按项目权重轮转」；`pm_create_requirement` 增加 `aiScout` 服务端校验；规则版本追溯引入轻量内容指纹；给提问候选加稳定 id，让 agent 能识别用户选了哪一项。
