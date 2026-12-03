---
date: 2026-10-28
description: v2 纯 Electron 架构的通道契约：IPC 与本地 HTTP MCP 双通道、userData 数据边界、domain 分层与 dispatch 零变更、MCP 入口与提示词下发
status: accepted
---

# 架构与通道 — 决策记录

> 状态：✅ 已验收（2026-10-19 ~ 2026-10-28；MCP 启动失败提示补于 2026-11-02；端口绑定修正于 2026-11-16）

## 1. 目标与范围

v2 去掉 v1 的「Express + React」服务端：界面与后端同进程，渲染端走 IPC，外部 AI 助手走应用内本地 HTTP MCP。本篇只记进程 / 数据边界与通道契约，不含页面内容。

- **做**：IPC 通道与错误形状、本地 HTTP MCP（固定端口 7318）、数据目录迁到 userData、领域层按业务域分层并保持 dispatch 契约、MCP 入口与提示词下发。
- **不做**：对外 REST、SSE、stdio 传输、按客户端分 tab、鉴权、自动写入客户端配置文件、借拆分重构行为；远程面（`/remote/*`）另见 `doc/remote-access.md`。
- 关联：需求认领与提示词真源见 `doc/requirements-and-agent.md`，命令执行见 `doc/launch-and-runs.md`，git 同步见 `doc/changes-and-git-sync.md`，数据存储与恢复见 `doc/system-runtime-and-release.md`。

## 2. 关键决策

| 决策点 | 结论 | 理由 |
|---|---|---|
| 单一写入者 | GUI、IPC、MCP 同进程，全部经 `dispatch` 落库；应用加单实例锁；迁移先立后破（新通道全量可用且确认无旧调用残留后再删旧传输） | 多进程同时写 `db.json` 会丢更新；命名管道方案随之退役；双轨期可回退 |
| 数据目录 | 运行时数据放 `app.getPath('userData')/data`；首启自动复制仓库内 `data/`，之后仓库目录只作迁移源 | 安装目录与仓库目录都不可写 / 会被替换 |
| IPC 唯一入口 | `preload.js` 经 `contextBridge` 暴露 `window.pm.invoke` / `platform`；`ipc.js` 注册 `pm:invoke` 转 `dispatch`；页面层只改 `web/src/api.js` | 渲染端不接触 node 与 ipc 原始对象；通道替换不外溢到页面组件 |
| 响应形状 | 成功 `{ok:true,data}`；失败由分发层序列化为 `{ok:false,status,code,message}`，`api.js` 还原成带 `status` 的 Error | 前端只认一种形状，`e.status === 501` 等降级判断继续有效 |
| 传输方式 | 仅 HTTP（streamable 无状态），客户端一条 URL；删除 stdio | 开发 / 打包路径一致；Windows GUI 进程的 stdio 不可靠 |
| 端口与绑定 | 固定 `7318`、绑 `0.0.0.0`（2026-11-16 起，让同局域网手机直连 `/remote/*`）；**不顺延**；非回环来源只放行 `/remote/*`，其余 `403 remote_forbidden` | 顺延会让客户端写死的 URL 静默失联，比启动失败更糟；绑定放开后必须靠来源判定收口 |
| 协议实现 | 手写 JSON-RPC（`initialize` / `tools/list` / `tools/call` / `ping`），不引 SDK；`POST /mcp` 直回 `application/json`，`GET` / `DELETE` 回 405，校验 `Origin` 与 `Content-Type`，body 上限 1MB | 避免 ESM 依赖与打包体积；入口集中做内容与来源校验（非法请求 415 / 403） |
| 工具面 | 只暴露 `pm_list_projects` / `pm_get_project` / `pm_list_requirements` / `pm_create_requirement` 与提示词资源；另留 `/prompt/<id>.txt` 与 `/claim`、`/complete`、`/next`、`/release`、`/ask`（`AGENT_ROUTES` 一张表） | 2026-11-06 收窄：命令类工具与 `pm_set_requirement_status` 无合法调用方，删掉后写面只剩「提需求」 |
| 长请求 | `GET /next` 最多挂 5 分钟（广播信号 + 30 秒兜底重查，`wait=秒` 可调）；`POST /ask` 最多 1 小时（按 `questionId` 独立等待）；`POST /complete` 最多 2 小时；服务端 `requestTimeout` 抬到 2 小时 + 10 分钟 | 把等待放服务端而不是让 agent 空转；写操作通过 `bump` / `settle` 直接唤醒对应等待 |
| 失败快照 | `startMcpHttp` 失败时错误带 `port`，主进程存 `mcpFail = {code,port,message}`；`mcpInfo` / `mcpRetry` 同形状返回 `{port,url,error}` | `url` 非空即可用，`error` 只在没起来时给，界面无需猜，也不从文案里抠端口 |
| 领域层分层与契约边界 | `services/domain.js` 拆为 `services/domain/`（`index.js` 组装，旧单文件删除）：一枚 core（constants / errors / validators / dates / paths / lookups / views）+ 按业务域切分的域文件 + 入口；每域导出工厂，仅 system / backups 注入 `native`，组装期重名抛错；依赖方向域 → core → 基础服务；方法名、入参、返回字段与顺序、错误 `code/status/message`、`store.save()` 时机、常量值逐字保留 | 与 `domain/index.js` 并存时 Node 优先解析 `domain.js`，拆分等于没生效；MCP 直接透传返回体，字段或顺序变化即破坏性变更 |
| MCP 入口 | 左栏「设置与数据」浮层 →「通知与集成」→「AI 接入」（自动提需求 / 自动认领 / MCP 页签）；弹窗只做复制 `mcpServers` 配置与提示词；`info.url` 缺失时回落 `http://127.0.0.1:7318/mcp` | 接入是全局配置动作，不该散落在业务页栏；配置需要有界面出口 |
| 未运行提示 | 弹窗内一行 `.mcp-err`（配置仍可复制）+ 启动失败顶部 `.warnbar`（端口、按 `code` 分叉、`EADDRINUSE` 单独措辞、「重试」与「本次不再提示」）；文案单源 `mcp-view.js` 的 `mcpFailTitle` / `mcpFailDesc`；提示词走 IPC、服务走 HTTP，两条通道各自降级 | 只留 `console.error` 等于没提示；提示不能挡住用户唯一操作；提示词就绪 ≠ 服务存活 |

## 3. 交付物

| 文件（相对路径） | 职责 |
|---|---|
| `electron/main.js` | 应用入口：单实例、窗口、原生桥、生命周期、启动 MCP；维护 `mcpFail` 快照，`shutdown` 关服务 |
| `electron/preload.js` / `electron/ipc.js` / `electron/dispatch.js` | `contextBridge` 暴露 `invoke` / `platform`；`ipcMain.handle('pm:invoke')` 与 `mcpInfo`；方法分发与未捕获异常序列化 |
| `electron/mcp-http.js` | `startMcpHttp(dispatch, log)`：绑定 `0.0.0.0:7318`、工具表与 JSON-RPC 处理、`REMOTE_ROUTES` 收口与安全校验；失败把 `port` 挂到 error |
| `electron/services/store.js` | 数据目录可注入（`configure`）+ 原子写 |
| `electron/services/domain/index.js` | `createDomain(deps)` 组装各业务域 + 重名守卫；导出 `STATUSES` / `UNFINISHED` |
| `electron/services/domain/{constants,errors,validators,dates,paths,lookups,views}.js` | 跨域共用的常量、错误助手、校验、日期、路径、查找与视图投影 |
| `electron/services/domain/{projects,requirements,agents,commands,changes,stats,backups,system,mobile,remote}.js` | 按业务域落地的方法；agents 负责 Agent 注册表与 AgentID；system / backups 接收 `native`；mobile / remote 承载手机端票据与令牌门禁 |
| `web/src/api.js` | 唯一通道改动点：`fetch` → `window.pm.invoke`，失败还原为带 `status` 的 Error |
| `web/src/components/AiAccessModal.jsx` / `McpFailBanner.jsx` / `TopWarn.jsx` / `web/src/lib/mcp-view.js` | 四个页签（Agent 管理 / 自动提需求 / 自动认领 / MCP）、失败提示条、顶部提示条骨架、失败文案单源 |
| `web/src/App.jsx` / `web/src/components/AppModals.jsx` / `web/src/Sidebar.jsx` | 打开弹窗时并行取 `mcpInfo` / 提示词 / `agents` 并各自降级、首屏自检挂提示条、`retryMcp`；「AI 接入」入口 |

## 4. 关键修正与教训

- **旧 `domain.js` 必须删除** → 与 `domain/index.js` 并存时 Node 先加载旧文件，拆分不生效且实现会漂移；子目录引用基础服务要走父级路径（`require('../git')`）。
- **`native` 注入遗漏会变成运行期 501** → 由组装入口统一兜底，不能靠调用方补。
- **重名守卫不能用 `in`** → 会命中原型链键造成误报，改用 `Object.hasOwn`。
- **HTTP 入口必须做内容校验** → 缺 `Content-Type` 校验时非 JSON 会被当正常请求；安全校验集中在入口一次覆盖。
- **端口顺延与「配置一次永久有效」互斥**；端口号不能从文案里抠 → 失败信息结构化 `{code,port,message}`。
- **两条提示条各自 sticky 会在同一 `top` 重合** → 粘性挂到容器 `.warnstack`，条本身只负责内容排布。

## 5. 已知边界

- HTTP 端点无鉴权；本机形态下能连回环就能用 IPC，因此 MCP **应用未运行时不可用**，非回环来源只到 `/remote/*`（见 `doc/remote-access.md`）。
- 启动失败提示只覆盖「启动时」与「手动重试」；运行中意外中断不补提示，需用户自己发现 agent 连不上。
- 不自动写入客户端配置文件；侧栏收起为窄栏时入口不可达；macOS / Linux 未实测。
- 受限环境（远程桌面 / 沙箱 / GPU 异常）启动需加 `--no-sandbox --disable-gpu-sandbox`。

## 6. 后续候选

- macOS / Linux 实测；自动写入常见客户端配置。
