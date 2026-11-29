---
date: 2026-11-06
description: 需求往返对话（agent 提问 / 用户回答、多轮打回与再交付的完整记录）、需求与提交关联以及 agent 名称口径
status: accepted
---

# 需求往返对话 — 决策记录

> 状态：✅ 已验收（2026-11-06 起，后续 4.1–4.7 追加均已落地）

## 1. 目标与范围

自动派发打通后 agent 长时间无人值守，暴露两个断层：agent 有疑问没有出口（只能硬猜或丢回未开始）；多轮验收往返会丢（`completion` / `feedback` 只留最新一次，打回三轮后前两轮说了什么查不到）。

- 做：每条需求一条消息流（交付 / 打回 / 通过 / 拒绝 / 释放 / 提问 / 回答按时间追加），详情按对话展示；`POST /ask` 提问、应用内 IPC 回答；手册里的 agent 示例名改成真实客户端名。
- 不做：不改状态机、不给 agent 新增「选项 id」语义、不把提交信息写进往返记录。

## 2. 关键决策

| 决策点 | 结论 | 理由 |
|---|---|---|
| 提问是否改状态 | 不改，只加 `question` 字段，需求仍 `doing`、认领保留 | 项目仍被「有进行中任务」挡住，不会同时开新活；回答后原 agent 续做，与 `resumed` 同义 |
| 往返记录存哪 | `requirement.thread` 消息流，上限 50 条（丢最早） | 一句一条按时间可读；`/next` 每次回传也不会膨胀 |
| `completion` / `feedback` | 保留为「最新一条」快照，`feedback.kind` 区分打回 / 撤销 | agent 契约不变，旧需求无 thread 也能照常工作 |
| 提问通道 | `POST /ask`（JSON body：`taskId` / `agent` / `text` / `options` / `default` / 可选 `wait`） | 正文与候选走 body，不必 percent-encode；回答方只有用户，不对外暴露 |
| 一条需求几个提问 | `questions` 数组，上限 5 条，各自 `questionId` / `expiresAt` / 默认回答；等待表按 qid 建 | 每条要独立等待与超时，共用一个等待位会让第二条顶掉第一条 |
| 等待时长与收尾 | `/ask` 长请求：回答 `source=user`、超时取 `default`（`source=default`、thread 记 `fallback`）、超时无 default 作废（`timeout`） | 无人值守时「问完就结束下一轮再看」会让需求白等；默认值只能由 agent 给 |
| 超时参数 | ASK 1 小时、验收 2 小时（TTL 70 分钟，服务端 `requestTimeout` 按最长等待算） | 早期 5 分钟 / 30 分钟对真实无人值守太短 |
| 待回答的寿命 | 跟着认领走：撤销 / 释放 / 进待审核 / 终态时清；迟到回答 409 `no_question` | 任务换人还挂着「等你回答」会让下一位 agent 空等 |
| 回答缺 qid | 多条并存时不带 `qid` 直接 409 `need_question_id` | 猜一条答错比让调用方补 id 贵得多 |
| 提醒层次 | 需求行徽标 + 详情回复框 + 侧栏需求灯 + 总览分布 + 右下角悬浮球 | 不加系统通知：提问天然停在「进行中」，不会丢 |
| 气泡配色 | 底色只分「谁说的」（agent 青 / 我蓝），类型差异放图标与标签 | 同一气泡叠两套颜色会花 |
| 往返消息渲染 | 每条消息按 Markdown 渲染并各自解析 `{UseSkill:x}` | 把整条 thread 并进 `requirement.skills` 会让作废技能一直挂着 |

## 3. 交付物

| 文件 | 职责 |
|---|---|
| `electron/services/domain/requirements.js` | `pushMessage` 追加七类消息；`askRequirement` / `answerRequirement`；交付 / 撤销 / 释放清 `question` |
| `electron/services/domain/questions.js`、`ask-waiter.js`、`review-waiter.js` | 提问集合与按 qid 的等待表、`/ask` 与 `/complete` 长请求等待器；`settleAll` 随交付 / 释放 / 改状态 / 删除立刻唤醒 |
| `electron/services/domain/views.js` | `question`（兼容字段，取最早一条）/ `questions` / `thread` / `questionCount` / `projectView.questions` 摘要 |
| `electron/mcp-http.js` | `/ask`、`/complete`、`/release` 改 POST + JSON body |
| `web/src/RequirementDetail.jsx`、`components/{AskCard,QuestionBall,RightPanel}.jsx` | 按轮次分组的往返记录、吸顶回复区、多提问卡、强提醒球 |
| `web/src/{RequirementsPage,Sidebar,OverviewPage}.jsx`、`lib/events-view.js` | 待回答徽标、需求灯优先级（待审核 > 待回答 > 进行中 > 未开始）、事件文案 |
| `prompts/worker.md` | 真实客户端名示例、`/ask` 用法、续做先读 thread |

## 4. 关键修正与教训

- **交付进待审核时必须清 `question`** → 否则徽标与 `questionCount` 一直挂着已无归属的提问。
- **多条提问卡的样式** → 单个 `.rd-ask` 用 `sticky top:0` 会互相压住，改为外层 `.rd-asks` 吸顶 + 限高滚动。
- **旧数据合并** → thread 为空时用 `completion` / `feedback` 补一条同形消息（按 `kind@at` 去重），升级后再交付也不丢旧打回原因。
- **悬浮球不做关闭** → 能关掉就又回到「不进项目就看不到」。

## 5. 已知边界

- 提问不改状态：项目在等你回答时不会开新活，这是刻意的串行取舍。
- thread 上限 50 条，长生命周期需求的早期对话会消失（事件流仍留审计痕迹）。
- `/ask` 是最慢的一次调用，agent 客户端不能给它设短超时；连接被掐断时提问仍在库里，等下一轮 `/next` 的 TTL 清理或用户回答。
- 候选只是省打字：存的是一条纯文本回答，agent 分不清「点了第 2 项」还是「自己写了同样的话」。
- 只有「待审核 → 已完成」记 `approval`；「进行中」直接标记完成不写消息。
- 同名 agent 无法区分；提交信息只进 `completion`，不进往返记录。

## 6. 后续候选

- 需要时给候选加稳定 id，让 agent 能识别用户选了哪一项。

## 需求与提交关联（决策记录）

> 并入自原 `doc/requirement-commits.md`（该文件已删除；2026-11-23 已验收）。

- **目标**：带着需求上下文发生的提交成功后，自动把新提交 hash 记到该需求上；需求详情列出关联提交并可跳到当时的 diff。**不做**从提交找需求的独立入口，不为「只推送已有提交」补记 hash。
- **关键决策**：
  - 记录形态 `requirement.commits`（sha / shortSha / subject / at），按 sha 去重、倒序、上限 20——同一需求可能多轮交付。
  - 三条路径自动关联：修改记录页提交弹窗、验收时「提交并推送」、手机端验收自动提交。
  - 无新提交只推送时不记 HEAD，避免把无关提交挂到需求上；关联失败只记日志，不影响提交结果。
  - 不移动 `updatedAt`：关联不是需求内容变更，不该把需求顶到列表最前。
  - 跳转复用既有深链 `gotoProject(project, 'changes', { commitSha })` 打开修改记录并选中该提交。
- **交付物**：`electron/services/domain/requirements.js`（`linkRequirementCommit`：校验 sha 形状与需求归属、去重、倒序上限 20，审计 `requirement.commit_linked`）、`electron/services/domain/views.js`（`reqView.commits`）、`electron/services/changes.js`（`gitCommit` 接受可选 `requirementId`，拿到 sha 后关联）、`web/src/components/RequirementDetail.jsx` + `web/src/styles/panel.css`（「关联提交」区，无提交时不占位）、桌面端提交弹窗 / 验收入口 / `electron/services/domain/mobile.js`（把需求 id 传进 `gitCommit`）。
- **边界 / 教训**：跨项目关联必须 400 `bad_project`，否则需求会挂上别的项目的提交；`nothing_to_commit` 时不调用关联，判据在 `gitCommit` 返回值上。改 hash（rebase / amend）后旧记录不会自动失效；命令行手工提交不会关联。
