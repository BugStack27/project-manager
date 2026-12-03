---
date: 2026-10-28
description: 启动台命令经中转宿主托管、右面板日志与 ANSI 着色、Ctrl+P 跨项目命令面板、退出分离；含恢复备份前一键全停
status: accepted
---

# 启动台与命令运行 — 决策记录

> 状态：✅ 已验收（2026-10-19 ~ 2026-11-25）

## 1. 目标与范围

命令不再由主进程直接 spawn，改由独立中转宿主持有，使应用退出时可选择「分离」而命令继续运行；`Ctrl + P` 把跨项目启停收敛到一个输入框。

- **做**：启停与运行状态（含「已分离」）、日志写入与右面板查看（ANSI + 搜索）、跨项目命令面板、退出时进程处置、恢复备份前的全停重试。
- **不做**：命令增删改（仍在启动台表单）、PTY 与终端模拟、重启后重新接管分离进程、记住退出选择、日志虚拟列表与后端全文搜索。壳层见 `doc/app-shell-and-navigation.md`，IPC / MCP 见 `doc/architecture-and-channels.md`。

## 2. 关键决策

| 决策点 | 结论 | 理由 |
|---|---|---|
| 托管方式 | 独立宿主 `run-host.js`（`process.execPath` + `ELECTRON_RUN_AS_NODE=1`、detached、unref）代持真实命令管道；入参 base64 JSON `{text,cwd,logFile,stateFile}`，stdout 只回一行 `PID <n>`，结束时 tmp + rename 写 `state.json`（`hostPid`/`pid`/`status`/`exitCode`/`endedAt`）并以子进程退出码退出；env 去掉 `ELECTRON_RUN_AS_NODE`，win32 前缀 `chcp 65001` | 父进程退出会关掉管道读端，写 stdout 的 Node / Vite 类服务因 EPIPE 自杀，「不杀」不足以分离；宿主存活期即命令存活期 |
| runner 语义与活跃判据 | `start` 拉起宿主并解析 PID；`stop` 结束进程树（win32 `taskkill /T /F`，POSIX 进程组 `SIGTERM`）；`detachAll` 只置 `detached`；`recover` 按宿主存活分流 `detached` / `interrupted`；`isActive` = 本应用托管，或已分离且宿主存活，退出提示、退出停止、命令编辑删除、项目归档、恢复备份全部改走它；命令活跃时行内只给「停止」，但 domain 不拦（IPC 直接调用仍可再启一个） | 对上层保持 `start`/`stop`/`isRunning`/`recover`/`readLog` 不变；分离进程一样占端口、一样把内存旧库写回，只看 `isRunning` 会漏；按钮层约束只为避免第二个实例抢端口 |
| 日志写入 | 宿主逐行 `appendFileSync`；应用只补手动停止行与强杀退出行，finalize 前先读 state | 同步写保证强杀不丢缓冲；先读 state 避免自然退出时写两条退出行 |
| 日志承载与自动选 | 右面板内嵌（`drawerId` → `logCmdId`），删掉浮层抽屉；仅进入页面 / 切项目选一次（运行中优先，其次最近一次运行），用户关闭后保持空态；点启动时在 `await startCommand` 之前就设 `logCmdId` 并展开 | 浮层遮罩与右面板职责重叠；2s 轮询会换新数组，消费型 effect 不能反复抢回选择；失败后仍要看这次输出 |
| 日志渲染与搜索 | 行 `white-space: pre` + `flex:none`，横向滚动交给外层；`Ctrl/⌘+F` 搜索、命中包 `<mark>` 并 `scrollIntoView`；全程 React 节点 | 折行破坏缩进与堆栈对齐；日志来自外部进程，不能用 `dangerouslySetInnerHTML` |
| ANSI 着色 | 前端解析 SGR（16 / 256 / 真彩、前背景、粗斜下划线反色删除线），宿主注入 `FORCE_COLOR`/`CLICOLOR_FORCE`/`COLORTERM`/`TERM`（用户同名变量优先）；文件保留原始码，纯文本场景用 `stripAnsi`；非 SGR 的 CSI / OSC / DCS / APC 连载荷剥离 | 不引 PTY 也兼容 chalk / vite；512KB 尾部截断可能切在转义序列中间，残缺序列丢弃不抛错 |
| 命令面板 | 直接读 `projects[].commands`（已带 `status` / `lastRun`），不新增接口；按 `lastRun.startedAt` 倒序、运行中置顶；执行后保持打开、光标回输入框、立刻 `loadProjects()`；选中记命令 id 不记下标；与搜索面板互斥 | 侧栏本就 5s 拉全量，复用即零额外请求；状态一变就重排，记下标会让第二次回车打到别的命令 |
| 退出询问与分离 | 有活跃命令时先 `showMainWindow()`，渲染端 `QuitPrompt` 自绘「分离 / 停止 / 取消」，默认分离、`Esc` 取消；渲染端不可用或 8 秒无回话回落系统框并补发 `dismiss`；分离后下次启动显示「已分离」，`alive` 按 `hostPid` 现算，停分离进程按库里的 `hostPid` 结束并补写 state | 系统 `question` 框在 Windows 上视觉语义都不对；退出不能卡住；宿主被强杀不触发 close，没有别的路径能改记录 |
| 项目环境变量 | 项目设置「环境」的 `project.extras.env` 并入宿主 `spawn` 的 env，只影响启动台命令子进程；命令可 `noProjectEnv` 跳过（仍继承系统环境）；审计只记 `envCount`；`/next` 的 `project.env` 带同一清单 | 走 env 而非命令行参数，避开 Windows 长度上限；值是本机路径不进日志 |
| 全停（恢复备份） | 恢复被 409 拒绝时就地给「全部停止并重试」：`runner.stopAll(waitMs)` 与退出清理共用一份实现，单条失败不打断其余并回报 `failed`，分离命令按 `hostPid` 轮询确认，`remaining` 为 0 才自动重试 | 两处口径必须一致，否则退出能停干净、恢复却漏掉分离进程；有残留则保留按钮并明确提示，避免 409 变死循环 |

## 3. 交付物

| 文件（相对路径） | 职责 |
|---|---|
| `electron/services/run-host.js` | 中转宿主：代持命令管道、注入颜色 env 与 `chcp 65001`、逐行写日志、回传 pid、结束写 state |
| `electron/services/runner.js` | 经宿主启动 / 停止；`detachAll`、`isAlivePid`、`stopDetached`、`writeState`、`isActive`、`stopAll`、recover 三态分流 |
| `electron/main.js` / `ipc.js` / `preload.js` / `web/src/api.js` | `before-quit` 询问、`beginShutdown(mode)` / `shutdown(mode)`、`pm:quit-ask` / `pm:quit-answer`（退出不是领域方法，不走 dispatch） |
| `web/src/LogDrawer.jsx` / `web/src/lib/ansi.js` / `electron/services/ansi.js` | 轮询、贴底、运行切换、启停、`find` 搜索、ANSI 渲染与命中切分；`parseAnsi` / `stripAnsi` |
| `web/src/App.jsx` / `LaunchPage.jsx` / `components/{RunPalette,QuitPrompt,BackupModal}.jsx` / `lib/run-palette.js` | `logCmdId` 与右面板条件渲染、`defaultLogCmd` / `autoPick` / `logNonce`、启动前置切面板；`collectRuns` 扁平化与分组、`matchRuns` 匹配（文字 / 拼音）；退出询问与全停重试状态机 |
| `web/src/format.js` / `electron/services/domain/{commands,views,backups}.js` | `fmtAgo` / `fmtDuration` / `isCommandActive` 统一口径；`runView` 增 `hostPid` / `detachedAt` / `alive`，`runningCount` 含分离存活，`stopAllCommands` 返回 `stopped / remaining / failed` |

## 4. 关键修正与教训

- **宿主生命周期的两个坑** → 「退出时不杀」不足以分离，必须由常驻宿主持管道并对宿主 stdout 的 EPIPE 一律静默；宿主被 `/F` 强杀不触发 close，停分离进程后必须主动补写 `state.json` 与运行状态。
- **手动停止恰逢自然退出会写两条退出行** → finalize 补行前先读 state，只有缺失或仍 running 才补。
- **分离进程仍占端口、仍在写库** → 所有「是否在跑」必须走 `isActive`；退出提示、退出停止与恢复备份漏算分离进程正是此后修正的重点。
- **`LogDrawer` 的 `runId` 是组件内 state** → 换命令不重置会永远显示「这次运行还没有输出」，右面板渲染必须加 `key={logCommand.id}`；点了历史运行再点底部「启动」不自愈，用 `logNonce` + `resetToken` 置空（不能用 `key` 重挂载，会清掉 `busy` 又打出 409）；命令启动即失败时 `status` 直接 stopped，需另按 `latestId` 变化补拉一次。
- **搜索与面板的几处静默失效** → `setFind({open:true})` 不改变依赖值要加 `focusTick`；↑↓ 后输入框失焦，操作按钮加 `onMouseDown preventDefault`；残缺扩展色（`38;5` 缺参数）按 0 上色会整行变黑，参数不全一律视为无色；`autoPick` 依赖两个 effect 声明顺序，代码里注释固化。

## 5. 已知边界

- 没有 PTY：`\r`、清行与光标移动被丢弃，进度条类输出与终端观感不同；真彩色在浅背景可能对比度不足。
- 搜索是纯前端、只在已加载日志里找（后端只回最后 512KB），大小写不敏感、不支持正则；超大日志配高频词可能渲染上万 `<mark>`。
- 分离进程无法重新纳管，只能看日志、看状态、停止；探活只校验 pid 存在，极端情况会被复用 pid 骗到，不做进程名校验。

## 6. 后续候选

- 日志虚拟列表与搜索正则 / 全词匹配；可选 PTY 模式（明确需要进度条时再评估）；一个快捷键停掉全部运行命令；分离进程端口占用提示或退出弹窗「记住我的选择」。
