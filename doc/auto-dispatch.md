---
date: 2026-11-06
description: 自动派发（GET /next 取即认领、三条项目级阻断、POST /release 释放）与 worker 执行手册
status: accepted
---

# 自动派发与自动执行 — 决策记录

> 状态：✅ 已验收（2026-11-06）

## 1. 目标与范围

让定时运行的执行 agent 自己取活：一次调用拿到「下一个该做的需求」并直接认领，开发后 `/complete` 交付并等验收，收到「继续回复」就接着改，通过或超时本轮结束。

- 做：`GET /next` 取即认领、项目级三条阻断、`POST /release` 释放、worker 手册配套。
- 不做：不改手动 `/claim` 的行为；不做服务端推送 / 唤醒 / 超时回收；不要求交付前必须提交。

## 2. 关键决策

| 决策点 | 结论 | 理由 |
|---|---|---|
| 三条限制的作用面 | 只约束 `/next`，手动 `/claim` 完全不变 | 可随时回退，不破坏既有入口 |
| 接口语义 | 取即认领，判定到写库之间无 `await` | Node 单线程下临界区天然原子，两个 agent 不会抢到同一条 |
| 交付前是否必须提交 | 不强制；未提交期间该项目不再被派发 | agent 改完代码本身就是未提交改动，验收后由用户提交 |
| 候选池 | `status=candidate` 不参与派发、也不进 `blocked`；`/claim` 对它 409 `not_claimable` | 候选还不是「要做的事」，出现在阻断列表里只是噪声 |
| 自身在做的任务 | 名下已有 `doing` 时直接返回它（`resumed: true`） | 定时任务每次新会话、不共享记忆，只有把在做的还给它才能续做 |
| 坏任务出口 | `POST /release` 让当前认领者放回 `todo`，释放者本人 30 分钟冷却 | 否则 agent 反复失败会一直拿到同一条，原地打转 |
| 派发顺序 | 按需求创建时间升序（FIFO，跨项目取最早），同时间按 `seq` 再按项目顺序；项目内只取最早一条 | 可预期，不会饿死老需求 |

### 三条阻断（只作用于 `/next`）

| 阻断 | 判据 | 数据来源 |
|---|---|---|
| `doing` | 项目下存在 `status === 'doing'` 的需求 | `store` 内存库，同步可得 |
| `review` | 项目下存在 `status === 'review'` 的需求 | 同上 |
| `dirty` | 项目目录范围内有未提交改动（含未跟踪） | `git.statusCount(path)`，与侧栏橙灯同一口径 |

补充口径：归档项目不参与派发；`path` 不存在记 `path_missing`；非 git 仓库视为干净放行，`git` 不可用则整个 `/next` 501 `git_unavailable`；单项目 git 检查超时（5s）记 `git_timeout`；git 检查只对「可能被选中」的项目跑（已 `doing` / `review` / 无 `todo` 的不跑）。

## 3. 交付物

| 文件 | 职责 |
|---|---|
| `electron/services/domain/claim-gate.js` | `planDispatch` / `resolveDispatch`：三条阻断、冷却、排序、「返回自己在做的任务」，同步且不写库 |
| `electron/services/domain/auto-claim.js` | `claimNextRequirement`：三段式（同步判定 → 并发 git 检查（4）→ 同步临界区认领），返回 `{ requirement, project, claim, resumed, blocked, scanned }` |
| `electron/services/domain/requirements.js` | `claimLocked(r, who, via)` 供 `/claim` 与 `/next` 共用；`releaseRequirement` |
| `electron/services/domain/constants.js` | `RELEASE_COOLDOWN` |
| `electron/mcp-http.js` | `GET /next`、`POST /release` 与统一 405 / 错误 JSON 口径 |
| `web/src/lib/events-view.js` | 「释放需求」文案；`data.via === 'next'` 显示「自动认领」 |
| `prompts/worker.md` | 取活、提问、交付、释放、带未提交改动交付的说明 |

## 4. 关键修正与教训

- **`resumed` 不是队列绑定而是认领即所有权** → `doing` 且 `claim.agent` 等于调用方名字两个条件同时成立才返回；改名、被撤销、agent 不再轮询都会让它变成「看起来没活」。
  - 现象：换了 agent 名后 `requirement: null` 且 `blocked` 为空 → 身份对不上，去需求中心点「撤销」即可。
  - 现象：`resumed` 一直是同一条 → 正常，这条还没交付。
- **阻断要区分「有 todo 才报」** → 无 `todo` 的受阻项目不进 `blocked`，否则列表被死项目淹没。
- **未提交不是硬卡点，但要说清楚** → `/next` 的 `blocked[].files` 给未提交文件数，手册要求交付说明列出改动文件并提示「验收后提交才会继续派发」。

## 5. 已知边界

- 应用不推送、不唤醒、不做超时回收：agent 自己来问才有下一步。
- 名字是自报字符串，两个同名会话服务端无法区分（多开要加后缀）。
- 问答归属走同一把锁：`/ask` 只允许当前认领者，答案写进需求 `thread`，所以即使原 agent 不再来，答案也不会丢。
- 候选需求对 `/next` 完全不存在，不会以任何 `reasons` 出现在 `blocked` 里。

## 6. 后续候选

- 需要时给释放加次数统计，识别长期做不下去的需求。
