---
date: 2026-10-25
description: 项目登记后的打开、归档恢复与图标识别；IDE / 终端只按项目 id 打开，归档可逆且仅归档可彻底删除
status: accepted
---

# 项目登记与打开 — 决策记录

> 状态：✅ 已验收（2026-10-25）

## 1. 目标与范围

- **项目打开**：IDE 按钮在中区状态栏，用当前 IDE 打开当前项目，可切换 IDE 与重新扫描；终端入口在侧栏项目行 `···` 菜单，以项目目录启动系统终端。
- **归档与恢复**：归档必须可逆，侧栏底部「已归档」折叠分组逐项恢复；后续追加仅对归档项目开放的彻底删除。
- **项目图标**：有专属图标就显示（Android launcher / IntelliJ 插件 / Electron exe / 浏览器插件的 manifest 图标 / JavaFX 资源），否则回退首字母 + 身份色头像；项目名后用技术栈图标补充架构信息。
- **不做**：任意路径执行、打开类 MCP 工具、终端类型选择、手动指定 IDE 路径或图标；批量恢复 / 删除、归档时间与原因展示、跨项目数据迁移。

## 2. 关键决策

| 决策点 | 结论 | 理由 |
|---|---|---|
| 路径安全 | 只接受项目 id，主进程 `assertProjectDir` 校验后启动（与 `revealProject` 共用） | 渲染层能传路径等于开放任意进程执行 |
| 入口粒度 | IDE 在状态栏（跨页，对象是当前项目）；终端在项目行菜单（对象是这一个项目）；不新增打开类 MCP 方法 | 动作的作用对象不同，入口跟着对象走；也不让 AI 侧随意拉起本地进程 |
| IDE 发现 | 开始菜单 `.lnk` + `readShortcutLink` 为主来源，常见安装路径 / JetBrains 目录树（含 Toolbox）/ PATH 白名单 exe 兜底；exe 文件名 → `{id,name}` 白名单映射，按 id 去重先扫先得；启动器型 IDE 沿快捷方式 `cwd` 及上 3 层找本体；结果进程内缓存，仅「重新扫描」重扫 | PATH 与注册表覆盖不足，快捷方式一次能捞出多个，但目标未必是本体；每次点按钮扫盘明显卡顿 |
| 默认与切换 | 项目偏好记 `project.ideId`，没选过的项目才退回 `db.settings.lastIdeId`；切换只改选中态并关菜单，不立即打开 | 不同技术栈习惯不同 IDE；拉起外部窗口不该被「切工具」顺带触发 |
| 终端优先级 | Windows Terminal → PowerShell → cmd；macOS Terminal；Linux 尝试常见模拟器；`spawn(exe, [dir], {shell:false})` 成功后 `unref()`，失败换下一个 | 用系统默认终端无需配置；`wt.exe` 缺失必须可靠回退 |
| 图标来源与成本 | 自行解析 exe 的 PE 资源（`RT_GROUP_ICON` + `RT_ICON`）转 PNG，以 dataURL 从 48px 起下发；`projectIcon` 按需取，不进列表轮询 | `app.getFileIcon()` 在无窗口进程返回同一张占位图；dataURL 体积大，不能每 5 秒随列表下发 |
| 归档数据拆分 | `loadProjects` 一次取回后拆成未归档 / 已归档两份，`projects` 只含未归档；有归档才显示分组、默认收起、展开态仅本会话 | 总览、侧栏、`pid` 兜底等既有消费者语义不变 |
| 归档入口与指引 | 项目设置弹窗底部或项目行「更多操作」菜单，两处共用 `archiveProject`，菜单项就地两步确认（5 秒撤销）；提示「归档后可在侧栏『已归档』恢复；需求、命令与日志会保留」 | 归档不必先开设置弹窗，又不降低防误点门槛；归档前要知道退路 |
| 恢复行为 | `updateProject(id, {archived:false})`；不切当前项目、不切页，只弹 Toast | 恢复是找回动作，不该打断当前工作 |
| 彻底删除 | 仅归档项目、两步确认；只删登记、需求、命令与日志文件，不碰代码目录；有命令运行中拒绝（409） | 与「删除项目」区分，绝不误删源码；运行中退出会把内存旧库写回 |
| 主图标优先级 | 有专属图标就显示，否则首字母 + 身份色头像，不再用类型图标顶替主图标 | 三个同类项目（如三个 Obsidian 插件）共用同一标志时，收起侧栏完全分不出来 |
| 类型识别口径 | 只看根目录与一级模块：`AndroidManifest.xml` / `manifest.json` 的 `minAppVersion`（Obsidian）或 `manifest_version`（Chrome / Edge / Firefox 浏览器插件）/ `.obsidian` / IntelliJ 插件标记 / electron 依赖 / JavaFX / Spring Boot；技术栈从 `pom.xml`、`build.gradle(.kts)`、`src/main/*`、`package.json`、`Cargo.toml`、`go.mod`、Python 工程文件、compose 文件识别；根目录认不出时才兜底扫一级子目录（只看特征文件是否存在，最多 30 个目录） | 与命令推荐共用「只认根目录特征」，零配置、不误判普通 Node 项目；兜底为兜底而非合并，避免结论被模块噪声覆盖 |
| 技术栈图标 | 项目名后一个 12px 图标，优先级：平台 / 框架 > 语言 > 构建工具 > npm > Docker；完整列表写进 tooltip 与行提示；收起侧栏只留主图标 | 图标在名称扫读路径上、不遮首字母；收起态只承担区分项目 |
| 悬停信息卡 | 行上停留 240ms 出现，`fixed` 定位优先右侧、空间不足翻左；行与卡片各留 160ms 过路时间且卡片可接鼠标；`HoverCardLayer` 统一持有开关与定位、portal 到 `body`（右面板 `transform` 会让 `fixed` 相对面板定位）；项目 / 需求 / 文件 / 技能四类 chip 共用同一层 | 原生 `title` 给不了分层信息；早期 `pointer-events:none` 导致鼠标一移向卡片就收起，实测很反直觉 |
| 复制路径 | 项目行菜单一级只留一个「复制路径」，绝对 / 相对路径收进二级飞出层；相对路径以项目所在父目录为基准，只取文件夹名 | 复制是低频动作，平铺会把一级菜单撑长；父目录相对定位最直接 |

## 3. 交付物

| 文件（相对路径） | 职责 |
|---|---|
| `electron/services/{ide,icon,terminal}.js` | 多来源 IDE 发现 / 打开 / 重扫缓存；PE 图标解析；终端按平台尝试与回退 |
| `electron/services/domain/{system,projects}.js` | `ides` / `openInIde` / `setProjectIde` / `openInTerminal` 与 `assertProjectDir`；`deleteProject` 仅归档项目、拒绝运行中、清理子资源 |
| `electron/services/project-detect.js`、`electron/services/domain/views.js` | `detectProfile(path)` 识别类型与技术栈（含一级子目录兜底）并缓存；`projectView` 下发 `kind` + `stacks` |
| `electron/services/android-icon.js`、`project-icon.js` | 各类型专属图标解析；`projectIcon` 按需下发 |
| `web/src/ui.jsx`、`web/src/icons.jsx`、`web/src/constants.js` | `ProjectIcon` 选专属图标 / 首字母；`ProjectStackIcon` 跟在项目名后；`PROJECT_STACK_LABELS` 文案 |
| `web/src/components/{ProjectMenu,ProjectHoverCard,HoverCardLayer}.jsx`、`web/src/{Sidebar,OverviewPage}.jsx` | 项目菜单（复制路径 / 归档）、悬停卡唯一实例与四类引用 chip、归档分组与恢复 |

## 4. 关键修正与教训

- **只靠 PATH 与注册表会漏掉一大半 IDE，且快捷方式目标不一定是本体** → 以开始菜单为主来源，启动器型产品沿 `cwd` 向上找安装目录。
- **`shell: true` 拼串遇空格 / 中文路径即挂** → 必须传参数数组；单实例 IDE spawn 后立刻退出，不能按退出码判成败。
- **`app.getFileIcon()` 与手工拼 ICO 都不可用** → 自行读 PE 资源转标准 PNG，并从 48px 起（小图标高分屏糊、大图标体积暴涨）。
- **状态栏整体是窗口拖拽区** → 入口外层容器必须整块 `-webkit-app-region:no-drag`，只给 `button` 加不够。
- **能归档、不能找回；恢复连点会重复请求，归档分组还会被筛选一并隐藏** → 「隐藏 / 移除」必须与找回入口同时交付，用进行中 id 禁用该行，归档数据走独立数据源。
- **卡片能点之后点击会被当成「点抽屉外」** → `App.jsx` 的 `PANEL_INSIDE` 判据必须扩到这些 portal 浮层（含 `.ev-pop`）。
- **标签只承担筛选、长期无人使用** → 2026-11-11 整体移除，旧数据 `tags` 保留不读、不做迁移。

## 5. 已知边界

- 只识别白名单内 IDE，不支持手动指定路径；`devenv.exe` 传目录是尽力而为；图标仅 Windows PE，8/4/1bpp 调色板不处理；macOS / Linux 的 IDE 与终端分支未真机复测。
- 彻底删除不可撤销且仅归档项目可用，需求与命令日志随登记一并删除；恢复不拦截同名，无归档时间与批量操作。
- 类型识别覆盖 Android / Obsidian / 浏览器插件 / IntelliJ 插件 / Electron / JavaFX / Spring Boot，技术栈另覆盖 Maven / Gradle / Kotlin / Java / npm / Rust / Go / Python / Docker；新增类型需在 `detectProfile`、`project-icon.js`、前端 `ProjectIcon` 各加一处映射。
- 子目录兜底只影响技术栈角标，不影响主图标与命令推荐；需读内容的类型仍只认根目录；改服务端需重启主进程，图标与模块改名在重启后生效。
- 第二批（Tauri、React / Vue、POI、多端主图标）未实现，多端主图标展示策略未定。

## 6. 后续候选

- 手动添加 / 覆盖扫不到的 IDE 路径；记住或自选终端；批量恢复 / 删除与归档时间展示；第二批类型识别与手动覆盖项目图标。
