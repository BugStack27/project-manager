---
date: 2026-10-31
description: 托盘驻留与退出清理、启动窗与白屏消除、打包版自动更新、tag 发布流水线、崩溃留痕与诊断包；含数据备份 / 恢复与损坏引导
status: accepted
---

# 系统运行与发布 — 决策记录

> 状态：✅ 已验收（2026-10-31）

## 1. 目标与范围

记录「从启动到退出、从打包到发版」的既定契约：托盘驻留、启动窗与首屏时机、恢复白屏、自动更新、发版流水线、崩溃留痕与诊断包。

- **做**：托盘驻留与恢复、退出询问与清理链路、启动窗与 `pm:renderer-ready`、恢复白屏的三项 Chromium 开关、`electron-updater` 状态机、`v*` 标签发布与版本一致性校验、崩溃落盘与诊断包导出、备份恢复与损坏库引导。
- **不做**：开机自启与托盘状态提示、静默下载 / 强制升级 / 灰度渠道、macOS 与 Linux 的 CI 构建、崩溃自动上传与聚合、把业务内容写进诊断包。分离进程运行态见 `doc/launch-and-runs.md`，IPC 分层见 `doc/architecture-and-channels.md`。

## 2. 关键决策

| 决策点 | 结论 | 理由 |
|---|---|---|
| 关闭语义与退出链路 | 非退出流程拦截主窗口 `close`，隐藏窗口驻留托盘不弹确认；左键恢复并聚焦，右键「显示主窗口 / 退出」；`showMainWindow` 统一显示 / 聚焦 / 重建，`second-instance` 复用；托盘「退出」走 `app.quit()` → `before-quit` → `shutdown()` → `app.exit(0)`，退出前 `tray.destroy()`；`window-all-closed` 仅在 `quitting` 为真时退出 | 后台任务与 MCP HTTP 需继续运行；所有退出路径都要由 `quitting` 区分「隐藏」与「真退出」，否则兜底逻辑会破坏隐藏语义 |
| 退出询问 | 有活动命令先 `showMainWindow()` 再问「分离 / 停止 / 取消」，默认分离、`Esc` 取消；`pm:quit-ask` 由 `QuitPrompt.jsx` 自绘动作卡片，回话走独立通道 `pm:quit-answer`；渲染端不可用或 8 秒无回话回落系统框并补发 `dismiss`；`quitPending` 挡连点 | 退出是关键时刻，宁可不美观也不能卡住；活动口径统一用 `runner.isActive`（含分离存活） |
| 图标资源 | 托盘 `tray-{16..48}.png` 每尺寸独立原生栅格化（4×4 超采样），按主屏 `scaleFactor` 取最接近并随 `display-metrics-changed` 换图；`build/icon.ico`（16~256）由 `make-app-icon.js` 生成，`win.icon` 与 NSIS 安装 / 卸载图标都指向它 | 重采样与写死 16×16 都会被 shell 二次拉伸而糊；不显式配置时 electron-builder 静默沿用默认图标 |
| 启动窗 | 独立无边框窗口加载 `splash.html`（320×220、`alwaysOnTop`、`skipTaskbar`、不抢焦点）；不挂 `ready-to-show`，等 App `booted` 后双 rAF 发 `pm:renderer-ready` 才 show；至少展示 300ms，`reveal` 带 3s 兜底；`whenReady` 先建启动窗并等其上屏再读库 / 建 IPC / 起 MCP | 首帧 ≠ 完整首屏，主线程忙反而让窗口晚出现；透明窗的 `ready-to-show` 可能不派发 |
| 恢复白屏 | 仅 win32 关 `CalculateNativeWinOcclusion`，追加 `disable-renderer-backgrounding`、`disable-backgrounding-occluded-windows`，并设 `backgroundThrottling: false` | 遮挡判定拦截出帧与隐藏窗口图块回收是两条独立成因，只修一层仍会白 |
| 更新权限与节奏 | 只对打包版启用，开发态短路为 `unsupported`；启动 8 秒后首检、之后每 6 小时；九相位 `idle / checking / available / downloading / downloaded / up-to-date / error / unsupported / unconfigured`，界面只吃主进程推送 `pm:update` | 开发机没有 `app-update.yml`，检查只会产出无意义错误；`available` 与 `downloaded` 是两个停点，界面不本地推断 |
| 下载与安装 | `autoDownload = false`、`autoInstallOnAppQuit = false`，由用户点击；`install()` 先跑 `beforeInstall`（`shutdown('stop')`、关 MCP、存库）再 `quitAndInstall(false, true)` 绕开退出询问；`PM_UPDATE_URL` + generic provider 仅临时换源且只认 http(s) | 机器上可能在跑安装或容器，静默拉包与静默重启不可接受；`quitAndInstall` 会撞上退出询问 |
| 发布流水线 | 推 `v*` 标签触发 `release.yml`：`npm ci` → 前端构建 → `electron-builder --publish always`；构建前校验标签去 `v` 与 `package.json.version` 一致，不一致直接失败；权限用 `permissions.contents: write` + `GITHUB_TOKEN` | 只有 `--publish always` 才挂 exe / blockmap / `latest.yml`；`latest.yml` 版本取自 `package.json`，对不上会发出装不上的更新 |
| 崩溃留痕与诊断包 | `uncaughtException` / `unhandledRejection` / `render-process-gone` / `child-process-gone` / `ErrorBoundary` 上报统一写 `<数据目录>/crash/<时间戳>-<kind>.json`；`crashDumps` 指向 `crash/dumps` 且 `setPath` 必须在 ready 之前；同步写、全 `try/catch` 静默、同类最多 20 条按 kind 分桶；诊断包 = 应用与系统信息 + 崩溃记录 + 转储文件名 + 运行时计数，不含项目内容、需求正文与 diff | 分文件便于排查；GPU 噪声不该挤掉主进程异常；诊断包最容易顺手带上业务数据 |
| 备份、恢复与损坏库 | 侧栏「设置与数据 → 数据」列最近 7 天快照与手动安全备份；恢复前把当前库复制为 `backups/manual-*`（不参与 7 天清理），覆盖后 `app.relaunch()` + `app.exit(0)` 跳过 before-quit 保存；有活跃命令时 409 `commands_running` 并就地给「全部停止并重试」；启动时读取失败 / JSON 解析失败 / 根节点不是对象（含数组）都算损坏：保留原文件、另存 `db.json.broken-<时间戳>`、本次运行只读，顶部不可关闭提示条只给「数据文件」与「备份与恢复」 | 跳过保存避免内存旧库写回，恢复后必须锁写让 `save()` 短路；静默换空库会让用户误以为数据丢了 |

## 3. 交付物

| 文件（相对路径） | 职责 |
|---|---|
| `electron/main.js` | `createTray` / `refreshTrayIcon` / `showMainWindow`、`close` 拦截；`createSplashWindow` / `closeSplash` 与 reveal 兜底；`quitting` 门槛；白屏三项开关；`updater.init`、最外层 `crash.init`、`buildNativeBridge().relaunch` |
| `electron/splash.html` / `preload.js` / `ipc.js` | 启动窗卡片与版本号注入；`pm.signalReady` → `pm:renderer-ready`、`pm:update` / `pm:crash` / `pm:quit-answer` 包装；更新动作与崩溃 list / record / export 通道 |
| `electron/services/updater.js` / `electron/services/crash.js` | 更新状态机、首检与周期检查、错误翻译、安装前清理；崩溃记录、转储初始化、按 kind 剪枝、诊断包导出 |
| `scripts/make-tray-icons.js` / `make-app-icon.js` / `electron/assets/{tray,app-icon.png}` / `build/icon.ico` | 托盘字形定义与逐尺寸栅格化（零依赖）；复用字形生成多尺寸 ICO 与窗口 PNG；随包资源 |
| `package.json` / `.github/workflows/release.yml` | `icons:tray` / `icons:app` 脚本、`win.icon` / `nsis` 图标、`electron-updater` 依赖、`build.publish` 与版本号；tag 触发、版本校验、构建与发布 |
| `web/src/{main.jsx,App.jsx}` / `web/src/hooks/{useUpdater,useGit}.js` | `ErrorBoundary` 包住 `App`；`booted` 后双 rAF 通知主进程；更新状态只吃主进程推送、诊断包导出；focus 静默刷新延后 300ms |
| `web/src/components/{QuitPrompt,UpdateModal,ErrorBoundary,BackupModal,DataCorruptBanner}.jsx` | 退出询问自绘、更新弹窗、渲染异常兜底（重新加载 / 导出诊断包）、备份列表与「全部停止并重试」、损坏提示条 |

## 4. 关键修正与教训

- **`window-all-closed` 缺 `quitting` 门槛** → 所有退出路径都由 `quitting` 区分「正常关闭」与「真正退出」。
- **托盘图标模糊是三个原因叠加** → 无 alpha 呈灰砖、1024px 压到 16px 丢细节、写死尺寸被 shell 二次拉伸，只修一个都还糊；先定「目标尺寸上还能剩几个可辨识元素」再画。
- **同一白屏有两条独立成因** → 开关是否真生效要拿进程命令行核对；定性先用窗口底色染色实验区分合成器空档与 DOM 问题。
- **打包与恢复各自有「静默失败」** → 没有 `build.publish` 就没有 `app-update.yml`（能装但永远 `unconfigured`），发布缺 `latest.yml` 则客户端永远 `up-to-date`；恢复是整库覆盖，只恢复 `db.json`、不恢复 `runs/` 日志也不合并，危险按钮的确认态必须随选中对象重置，坏快照要列表禁用 + 后端拒绝双层拦截。

## 5. 已知边界

- 按 Windows 行为实现；多屏缩放不同时托盘只按主屏取；`backgroundThrottling: false` 让隐藏时仍在渲染，接受这点后台开销。
- 只有打包安装版走更新通道，更新源默认 GitHub Release，自建目录只能 `PM_UPDATE_URL` 临时覆盖；CI 只构建 Windows NSIS，安装包未签名可能有未知发布者提示；真实升级链路与真实崩溃路径（渲染进程 / GPU）依赖发版后回归。
- 崩溃记录不打包 `.dmp` 内容，被 `try/catch` 吞掉的错误不留痕；诊断包只能由用户手动发出。

## 6. 后续候选

- 开机自启、托盘状态提示；stable / beta 渠道与代码签名；macOS / Linux 构建；若白屏仍在，转向降低重页面首屏光栅化成本（虚拟化 / `content-visibility`）而不是继续加 Chromium 开关；可选诊断包上传端点（明确同意后）。
