---
date: 2026-11-16
description: 远程访问面 /remote/*：公网隧道后的窄接口与令牌门禁，供手机端取项目、需求、diff、命令输出与待办
status: accepted
---

# 远程访问面（/remote/*）— 决策记录

> 状态：✅ 已验收（2026-11-16）；接入点通道协议见 `doc/pushgo-endpoint-only.md`

## 1. 目标与范围

给手机端一条能出公网的窄通道：读项目、需求、改动、命令输出，答复提问与验收，并靠长轮询拿待办。**做** `/remote/*` 独立接口集与四层门禁、cloudflared quick tunnel 托管、接入点随心跳下发、待办长轮询；**不做** 把远程面接进 MCP 工具表、对远程放开 `/claim` / `/next` / `/complete` 等长轮询端点、远程端增删改项目与命令、独立的「远程访问」或「隧道」开关、手机端配置界面。本机 MCP 与端口见 `doc/architecture-and-channels.md`。

## 2. 关键决策

| 决策点 | 结论 | 理由 |
|---|---|---|
| 为什么不复用 MCP 工具表 | 单独在 `/remote/` 下收口，`/claim`、`/next`、`/ask`、`/complete` 只服务本机 agent | 本地链路整条无鉴权，经隧道暴露后域名本身就是能力：拿到 URL 就能读全量数据、提需求，还能经 `/complete` 触发 `git commit + push`；且公网边缘 100 秒就断，长轮询放出去只在服务端留挂死的等待器，客户端拿 524 |
| 门禁四层 | ① 来源：回环地址（127.0.0.1 / ::1）才算「本机」，局域网与隧道来源一律按远程处理，隧道在本机反代只能看代理注入的头；② 路径：非本机只放行 `/remote/*`，其余 `403 remote_forbidden`；③ 令牌：除 `/remote/hello` 外都要 `X-PM-Token`（或 `?token=`）；④ 开关：关掉时连令牌都不认。顺序是「先认证、再解析参数」。服务绑 `0.0.0.0:7318` 而非回环 | 没令牌的扫描流量拿不到任何关于数据形状的反馈，连「项目 id 存不存在」都问不出来；绑 `0.0.0.0` 是为了手机在同一局域网直连，代价是端口可见，但非回环来源碰不到 `/mcp`、`/claim`、`/next`、`/complete` |
| 唯一开关与令牌 | 只看「手机端通信」（`settings.mobile.enabled`）：开着远程面可用、隧道自动起、地址随心跳下发，关着整条链路关闭；令牌 24 字节随机 → base64url 32 字符，存 `db.settings.remote.token`，首次读取自动生成，比较用 `crypto.timingSafeEqual`，与隧道地址解耦，怀疑泄漏用 `remoteRotateToken` 单独轮换 | 两个开关必然被调成互相矛盾的状态，而它们真正的含义永远是同一件事；换隧道、换地址都不用重发令牌，长度不等直接失败 |
| 隧道托管与 cloudflared | `tunnel.js` 管一个 quick tunnel（`127.0.0.1:7318` → `https://xxx.trycloudflare.com`），扫输出取第一个匹配地址；每 30 秒打一次 `<公网地址>/remote/hello`，连续 2 次失败判死；进程退出按 1s→2s→5s→10s→30s→60s 退避重开并重新广播；MCP 没起来直接拒绝启动；`shutdown()` 先停隧道再停 MCP。可执行文件来源：安装包自带（`resources/cloudflared`，发版由 `npm run prep:cloudflared` 准备）→ `<userData>/bin` → PATH → 自动下载（约 50MB，不询问）；下载通道 Electron `net.fetch` → https + 系统证书 → Node `fetch`，全失败等 2 秒重试首选一次；失败 `cloudflared_download_failed` 并逐通道列真实原因、弹窗给「重试」；`PM_CLOUDFLARED` / `PM_CLOUDFLARED_URL` 可覆盖 | 临时隧道无 SLA（连断 5 分钟被回收、地址每次重建都变），「地址会变」是常态，不给连不通的空壳地址；系统代理与中间人证书都要能过 |
| 地址下发 | 地址变化立刻 `forceKeepalive()` 推一轮，未变化也每 60 秒重发；心跳 `payload.endpoint = {v,url,token}` 复用 `keepaliveMessage` 的 `extra`，不新增消息类型；手机端收到即落盘、无配置界面；开关关着时 `endpoint` 整个字段不出现 | 老客户端读到不认识的字段只会忽略；给一个必然 401 的地址比不给更糟 |
| 长轮询而非 SSE / WebSocket | 每轮都是一条普通 HTTP 请求；`/remote/wait` 最多挂 30 秒 | 公网边缘对单条请求限 100 秒，SSE 与 WS 都会被周期性掐断且要另做补偿；长轮询穿 Cloudflare / Tailscale / nginx 都安全，天然自带重连 |
| 写面收窄与待办 | 状态只接受 `todo`（采纳）与 `rejected`；验收统一走 `answerRemote`（`answer` / `approve` / `feedback` / `reject`），它先 `commitAndPushApproved` 再落库；`/remote/pending` + `/remote/wait` 是唯一待办来源；`key` 为消息 id 集合 sha1 前 12 位，客户端回传上一轮 key；手机端 `RemoteWatcher` 常驻前台服务循环 `/remote/wait`，拿到先写本地库（`connId="remote"`）再弹通知，已提醒 id 落盘 `StoreSnapshot.remoteNotified` | 不放 `done`：远程直接置 done 会让改动停在未提交状态；不放 `doing` / `candidate` 会破坏认领与项目锁，`review` 只能由 `/complete` 进入；指纹让服务端不必比对内容，进程被杀后重开只补一次通知 |

### 2.1 对外接口（契约）

响应统一 `{ok:true, ...data}`；失败 `{ok:false, code, message}`，状态码沿用领域层抛出的 `status`。除 `/remote/wait` 最多挂 30 秒外全是毫秒级短请求。

| 方法 | 路径 → 领域方法 | 说明 |
|---|---|---|
| GET | `/remote/hello` | 健康检查，回 `{name,version,remote:true}`，**不需要令牌**、不含业务数据 |
| GET | `/remote/projects?includeArchived=1` → `projects`；`/remote/project/:id/requirements?status=todo,doing&pending=1` → `allRequirements` | 项目列表；需求列表（不传 `status` 时不含候选池） |
| GET | `/remote/project/:id/{changes,diff,commits,commit-diff,commands}` → `gitChanges` / `gitDiff` / `gitCommits` / `gitCommitDiff` / `commands` | 未提交改动清单；单文件 diff（`path=`，`untracked=1` 取新文件内容）；提交历史（`limit` / `skip`）；提交内单文件 diff（`sha=` + `path=`）；命令清单 |
| GET | `/remote/command/:cid/{runs,logs}` → `commandRuns` / `logs` | 最近若干次运行；日志不传 `runId` 取最近一次 |
| POST | `/remote/requirement/:rid/status` → `setRequirementStatus`；`/remote/requirement/:rid/answer` → `answerRemote` | 体 `{status,note?}` 只接受 `todo` / `rejected`；体 `{decision,text?,questionId?}`，`answer` 需 `questionId` + `text`，`feedback` 需 `text` |
| GET | `/remote/pending` / `/remote/wait?key=&wait=20` → `remotePendingTickets` | 待办快照（待审核 + 待回答）/ 长轮询，有变化立即返回 |

另有两个 IPC 领域方法：`remoteInfo`（读 `{token,createdAt,rotatedAt}`）与 `remoteRotateToken()`（旧令牌立即失效，手机端下一轮心跳自动更新）。

## 3. 交付物

| 文件（相对路径） | 职责 |
|---|---|
| `electron/mcp-http.js` | `serveRemote` 入口、`REMOTE_ROUTES` 路由表、`isLoopback` 来源判定、`remote_forbidden` 收口、`remoteAuth` 令牌校验 |
| `electron/services/domain/remote.js` / `domain/mobile.js` / `tunnel.js` / `cloudflared.js` / `mobile-link.js` | 令牌生成 / 补齐 / `remoteAuth` / `remoteInfo` / `remoteRotateToken`；`answerRemote` 与 `remotePendingTickets`；quick tunnel 启停、地址解析、30 秒探活、退避重开与地址广播；可执行文件定位与三通道下载失败归集；心跳携带 `endpoint` 与 60 秒重发 |

## 4. 关键修正与教训

- **这层是「防误用」不是防恶意** → 任何在本机有 shell 权限的 agent 都能读 `db` 里的令牌或直接调 IPC，远程面拦不住也不打算拦；它真正的作用是挡住公网扫描器与误配客户端。
- **AI 侧不该拿到令牌，开关也不能拆成两个** → 令牌只随配对信息发到手机，agent 走本机 `/mcp` 与本机路由；远程面、隧道、地址下发永远是同一件事，拆开必然互相矛盾。

## 5. 已知边界

- 隧道重连期间手机列表会报连接失败，恢复后由长轮询自动接上；老安装包首次下载 cloudflared 失败只给原因与「重试」，不自动换镜像源；手机端「项目」页没有下拉刷新；异常退出可能遗留 cloudflared 子进程（公网请求 502），当前只记录不自动清理。

## 6. 后续候选

- 残余 cloudflared 子进程随进程组终止。
