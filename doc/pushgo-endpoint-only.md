---
date: 2026-11-16
description: 把 PushGo 收窄成「只下发接入点」，审批与提问全部改走 /remote 长轮询，并把长轮询搬进前台服务保证后台通知
status: accepted
---

# PushGo 只做地址通道 — 决策记录

> 状态：✅ 已验收（2026-11-16）

## 1. 目标与范围

待审核原本有两条路：PushGo 推送（前台服务里拉）与 `/remote/wait` 长轮询（界面 ViewModel 里跑）。后者绑在 Activity 上，退到后台被回收就断，于是「后台收不到通知」。

- 做：PushGo 只负责把隧道地址与令牌送到手机，一条业务消息都不承载；审批 / 提问 / 回答只走 HTTP 远程面；长轮询搬进前台服务，与 PushGo 同生命周期常驻。
- 不做：不加 WorkManager、不加精确闹钟；不承诺 force-stop 后能自拉起。

## 2. 关键决策

| 决策点 | 结论 | 理由 |
|---|---|---|
| PushGo 保留到哪一步 | 只下发地址与令牌：心跳只带 `endpoint`，去掉 review / question / answer / pending / resolvedIds | 网关抖动与业务可靠性解耦，业务只认 HTTP 一条路 |
| 业务落库口径 | `remotePendingTickets()` 取待办、`answerRemote()` 作答，`mobilePending` / `mobileAnswer` / `pendingMessages` 删除 | 两套口径并存必然出现「网关有、界面没有」的声音 |
| 通过即提交推送 | `commitAndPushApproved` 原样迁进 `answerRemote` | 验收行为的对外语义不能变 |
| 后台保活 | 前台服务 + 唤醒锁，`RemoteWatcher` 与服务同生命周期 | 只解决「切后台还能收」，不做系统级保活 |
| 被划掉 / 强杀 | 承认无法自拉起，重开时按持久化的已提醒集合补发 | 与其加 WorkManager，不如把「漏提醒」变成「补提醒」 |
| 去重 | `StoreSnapshot.remoteNotified` 落盘，按 messageId 继承本地答复状态 | 重启后同一条不重复提醒 |
| 待办来源 | 远程票据映射成 `PendingItem`（`connId="remote"`） | 手机端待办页无需区分来源 |

## 3. 交付物

| 文件 | 职责 |
|---|---|
| `electron/services/domain/mobile.js` | `remotePendingTickets` / `answerRemote`（含 approve 先提交推送再落库）；删除 `mobilePending` / `mobileAnswer` / `pendingMessages` |
| `electron/services/mobile-link.js` | 只剩设备注册 / 订阅 / 心跳；心跳地址变化立即发、未变化每 60 秒重发；不再 pull 业务消息 |
| `electron/services/mobile-protocol.js` | 删 `reviewMessage` / `questionMessage` / `normalizeAnswer` / `newAnswerId` / `openMessage`，保留连接信息、信封、keepalive |
| `electron/mcp-http.js` | `requirementAnswer` / `pending` / `wait` 改调领域方法；对手机仍返回 `messages` 字段（沿用旧命名省一次客户端改造） |
| `web/src/components/MobileLinkModal.jsx` | 状态改为「已下发接入点 / 等待隧道地址」，去掉待办数量与上次推送 |
| 手机端 `link/PushGoSession.kt`、`LinkManager.kt` | 只解析 `endpoint`；答案发送删除（`sendAnswer` 留抛错桩，避免老代码静默走老路）；ntfy 遗留通道整体删除 |
| 手机端 `data/Models.kt`、`AppRepository.kt`、`link/RemoteWatcher.kt`、`service/MobileLinkService.kt` | `remoteNotified` 持久去重、票据映射成 `PendingItem`、长轮询常驻前台服务 + 唤醒锁 |
| 手机端 `ui/AppViewModel.kt`、`ui/ItemScreen.kt` | 通过 / 打回 / 回答改调 `/remote/requirement/:rid/answer`，回执带提交短哈希，通知点击深链进详情 |

## 4. 关键修正与教训

- **同一件事不能有两条通道** → 只要 PushGo 还承载业务消息，就会出现「网关收到但界面没变」；收窄成纯地址通道后问题面直接减半。
- **地址等待时间要压到分钟级** → 心跳未变化也从 10 分钟重发改为 60 秒，新配对 ≤60 秒可用；`hasEndpoint` 只在最近一次发送成功后才为真。
- **长轮询的宿主决定后台可靠性** → 放在 ViewModel 退后台必断，放进前台服务才与服务同寿命。

## 5. 已知边界

- force-stop（用户划掉或系统强杀）后无法自拉起，只能重开补发。
- 手机端「在线」按「远程面可达或心跳新鲜」判定，桌面端退出后约 150 秒翻为「等待桌面端」。
- 异常退出（崩溃 / 强杀）可能遗留 cloudflared 子进程，隧道指向已关闭端口；公网请求 502，影响有限，当前只记录不自动清理。

## 6. 后续候选

- 残余 cloudflared 子进程随进程组终止的方案（需要确认不会误杀同组其它进程）。
