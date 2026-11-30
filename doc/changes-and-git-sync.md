---
date: 2026-11-11
description: 修改记录页（提交树 / 右面板内容 / 本地提交）、远程位置与拉取推送、嵌套仓库口径、路径失效与 git 凭据失效呈现、启动自动拉取与改路径联动
status: accepted
---

# 修改记录与 git 同步 — 决策记录

> 状态：✅ 已验收（2026-11-01）；提交详情布局调整于 2026-11-11，待验证

## 1. 目标与范围

修改记录页是当前选中项目的项目内视图：中区是提交树（当前改动 + 提交历史 + 加载更多），右面板承接提交详情（markdown 说明 + 本次改动的文件清单）与当前改动的单文件 diff，信息条给出工作区状态、远程位置与本地提交入口。三栏壳层与布局记忆见 `doc/app-shell-and-navigation.md`，本文只记修改记录页自身与 git 同步。

- 读：当前改动、提交历史、单文件 diff、远程位置与远程列表。
- 写：仅三种——`git pull --ff-only`、无参数 `git push`（当前分支 → 已配置上游）、项目目录范围的本地提交；提交只落本地，不推送。
- 不做：部分暂存 / 回滚 / 切分支 / `push --force` / `push --all`、提交间两两对比、多仓库聚合、gitk 式 lane 图、冲突解决界面、定时拉取。
- 应用内不提供交互式 git 登录，凭据失效降级为界面提示（见 2.5）。

## 2. 关键决策

### 2.1 数据读取与提交树

| 决策点 | 结论 | 理由 |
|---|---|---|
| 导航定位与树形态 | 与需求中心 / 启动台并列的项目内视图，入口在中区标题处的紧凑页签；平铺列表 + 缩进连线，无日期分组、无 lane 图 | 与既有页面同构，同时降低渲染与状态复杂度 |
| 当前改动 | 文件清单 + 点开看 diff（路径、状态、增删行数，含未跟踪） | 概览与细节兼顾 |
| 未跟踪文件 | 已跟踪走 `git diff HEAD`；未跟踪（`??`）无 diff，直接返回文件正文（截断） | 让新文件也有内容可看 |
| 提交历史 | 默认最近 30 条，「加载更多」每次追加 30 条 | 首屏快、可续拉 |
| 增删口径 | 全走 `--numstat`；二进制与合并提交不计、不渲染数字；未跟踪文件自己数行（≤20 个、单文件 ≤1MB） | 不补未跟踪会把「全是新文件」算成 `+0` |
| 合计位置 | 未提交合计压在「当前改动」标题行，仅 `counts.total > 0` 出现；单次提交改动量压在自己那一行 | 数字要挂在被描述对象上，给历史求和没有对照物 |
| 中区 / 右面板 | 中区只列提交信息，不内联展开；点提交在右面板看说明（markdown）与文件清单，点文件行在该行下展开 diff，同一时刻只展开一个 | 中区保持一眼可扫，长文本与文件清单都进右面板，避免两处各有一份文件清单 |
| 选中态 | `{kind:'working'|'commit-info', sha, path}` 单一来源存 App，两侧共同消费；提交内展开的文件是右面板局部状态 | 高亮与来源一致 |
| 请求竞态 | 当前改动以 `working|path` 作请求 key，丢弃过期响应；提交内 diff 按文件缓存，切换提交即重置 | 连续点文件时旧响应会覆盖 |
| 执行方式 | `execFile` + 参数数组 + `cwd`，不经 shell；sha 白名单；diff / 正文超 512KB 截断标 `truncated` | 无注入风险、输出可控 |
| 信息条 | 显示未提交文件数（有改动=琥珀、干净=绿、异常=灰），不复用需求页计数 | 信息条回答当前页关心的问题 |
| 侧栏状态灯 | 项目行有未提交改动时亮橙点，点击直达修改记录；按汇总首屏 + 30s + 手动刷新，不跟 5s 轮询 | 常驻提示不能按 5s 频次起 git 进程 |

### 2.2 远程位置与拉取推送

| 决策点 | 结论 | 理由 |
|---|---|---|
| 远程位置 | 上游分支 + `↑ahead` / `↓behind`；提交树前置远程独有提交（置灰）并标「远程在此」 | 只从 HEAD 回溯看不到远程领先的提交 |
| 首屏与缓存 | 先用本地已知跟踪引用渲染，静默 `fetch --prune --no-tags --quiet`（15s 超时）回来后异步校准；后台巡检刚抓过且未过期时直接采信（`remoteFresh`），手动刷新走 `force` 再联网；失败降级旧引用并标「可能不是最新」 | 联网不能拖住首屏，同一数字不重复付网络代价 |
| 拉取 | 仅 `pull --ff-only`；工作区脏、无上游、分叉均 409；不 stash、不 rebase | 不产生合并提交 |
| 推送 | 仅当前分支 → 已配置上游，无参数 `git push`；不 force、不 `--all`；两步确认（确认态按钮变蓝） | 覆盖远程历史风险高 |
| 方向语义 | 落后给拉取、领先给推送、分叉两者都灰、一致时无动作；不可点原因写 title | 不给注定失败的按钮 |
| 按钮形态 | 拉取 / 推送常驻、纯图标 + 差量徽标（仅在对应方向 >0 挂数字） | 能不能点就是状态，用户否决过胶囊与文字按钮 |
| 访问远程 | 信息条行尾图标按钮；单远程直接打开，多远程展开菜单；地址在主进程由 `git remote -v` 转网页地址 | 渲染端拿不到任意协议与本地文件能力 |
| 超时与进程 | 静默 fetch 15s，拉取 / 推送 60s；超时杀进程树（win32 `taskkill /T /F`） | 防残留 `git-remote-*` 进程 |
| 子目录项目 | 远程差量是仓库口径，列表按项目目录过滤时可能「远程领先但不在本项目范围内」，界面需提示 | 两种口径同时存在 |

### 2.3 本地提交

| 决策点 | 结论 | 理由 |
|---|---|---|
| 入口 | 信息条「提交」→ 弹窗确认 → 自动暂存项目目录内全部改动并提交到本地仓库 | 只提交不推送，与远程动作解耦 |
| 需求预填 | 仅 `review` 需求，打开弹窗时实时查 `pendingRequirements`，原样预填 agent 单独提供的 `completion.commitMessage`（带标准类型前缀时预选对应类型、提交时补回）；升级前的老交付没有该字段时回落 `#序号 标题` | 修改记录页不轮询需求，App 内快照可能过期；会话回复 `note` 绝不进提交正文 |
| 自动审核 | 默认勾选；提交成功后把需求置为已完成并清空备注，审核失败只提示不回滚 | 代码已落盘时打回会造成状态与仓库不一致；备注口径与需求中心一致（见 `doc/requirements-and-agent.md`） |
| 验收时提交推送 | 验收通过（`review → done`）且有未提交改动时，弹窗 / 详情验收区多一个默认勾选的「提交并推送当前 N 个文件的改动」，后面跟「查看改动」文字链接（关弹窗、跳到该项目的修改记录）；提交信息沿用 `completion.commitMessage`（与提交弹窗同一真源），先提交再推送，推送失败只提示、不阻断验收 | 待审核交付的代码大概率就是工作区里那批改动；与「提交后自动审核」互为反向，省掉两次操作 |
| 手机端验收 | 手机端没有勾选框可点，`answerRemote` 处理通过（`review → done`）时按同一口径在落库前自动提交并推送（提交信息同上）；没有仓库 / 路径失效 / 无改动则跳过提交，提交失败不落库、手机端可重试，推送失败只记日志不阻断验收 | 同一套验收语义不能因为入口不同而让代码留在工作区（见 `doc/pushgo-endpoint-only.md`） |
| 提交范围 | `add -A -- .` + `commit -- .`，锁定项目目录 | 与 diff / 历史口径一致，不带走父仓库其他目录 |
| 信息结构 | 标题与补充说明分开；类型前缀只作用于标题，正文换行不受影响 | 符合 Conventional Commits |
| 类型选择 | 11 种标准类型 + 「无前缀」，标题行内嵌下拉、向上弹出、按列对齐并逐类型配色 | 选择时直接看到含义，降低误选 |
| 校验 | 空改动 / 空信息前后端双重校验；git 身份缺失单独提示 `git config user.name / user.email` | 环境性失败给可操作指令 |

### 2.4 嵌套仓库口径

| 决策点 | 结论 | 理由 |
|---|---|---|
| 范围基准 | 所有读取以项目目录为范围、项目相对路径为基准；项目是仓库根时行为不变 | 原实现会把仓库根相对路径当项目相对路径，表现为列出项目外文件 + diff 为空 |
| 当前改动 | `status --porcelain=v1 -z -- .`，用 `rev-parse --show-prefix` 剥仓库前缀；numstat 加 `--relative HEAD -- .` | `git status` 输出恒为仓库根相对且不支持 `--relative` |
| diff / 提交内容 | `git diff` / `git show` 加 `--relative`，pathspec 用项目相对路径 | pathspec 本就相对 `cwd` 解释，不必切到仓库根 |
| 提交历史 | `git log` 末尾加 `-- .`，只保留影响项目目录的提交，`hasMore` 按过滤后结果算 | 用户确认「按项目过滤」 |
| 提交文件 | `--relative` + `-- .`，只列项目内文件 | 避免出现点开即空的空提交 |
| 角标统计 | `statusCount` 限定项目子树并剥前缀，`gitSummary` 随之变化 | 项目外改动不应把项目算成脏 |
| 大小写 | 前缀匹配以 git 输出为准，win32 下大小写不敏感；匹配失败丢弃该条目 | Windows 路径大小写会让前缀匹配失败 |

### 2.5 路径失效与登录失效

| 决策点 | 结论 | 理由 |
|---|---|---|
| 先判目录 | 探测仓库前先 `dirUsable`：目录不可用时 `probe` 直接返回 `missing`，不 spawn | 目录被移动 / 删除后 spawn 报 ENOENT，会被误判成「未安装 git」 |
| 统一失效码 | 领域层 `probeRepo` 统一抛 409 `path_missing`（消息带完整路径）；其余 git 接口不再各自含糊成「非 git 仓库」 | 一个根因只对应一个可修复的提示 |
| 读汇总 | `statusCount` / `gitSummary` 返回 `pathMissing`；总览「改动与同步」列显示「路径失效」，点击直接开改路径弹窗，且不沉入空闲组 | 路径失效要修，不能跟着「干净」项目沉底 |
| 修改记录页 | 信息条显示「路径不存在」，空态给「修改路径」按钮直达项目设置；提交 / 拉取 / 推送的不可点原因同步改写 | 三种失效对应的修复动作不同，不能混为一条 |
| 三态分开 | 「路径失效」（改路径）、「不是 git 仓库」（换目录或忽略）、「没装 git」（装环境）必须分别呈现 | 合成一句「读取失败」会把用户引向错误动作 |
| 关闭交互凭据 | 所有 git 子进程带 `GIT_TERMINAL_PROMPT=0` + `GCM_INTERACTIVE=never` + `-c credential.interactive=false` | Windows 上 GCM 不认 `GIT_TERMINAL_PROMPT`，会反复弹登录框，这正是弹窗来源 |
| 失效标记 | `fetchRemote` 返回 `auth`；`pullFastForward` 抛 `auth_failed`、`pushCurrent` 抛 `push_auth`（均 409）；巡检缓存新增 `auth`，`gitSummary` 透出 `remoteAuth` | 后台巡检、进页 fetch、启动自动拉取与拉 / 推失败都写同一份缓存，提示只亮一处 |
| 顶部提示条 | `components/GitAuthBanner.jsx`：项目名 + 报错，三个选择——打开终端登录（在项目目录开终端，用户自行完成）/ 重新检查（强制一轮远程检查并刷新汇总）/ 关闭（按「项目 + 报错」签名忽略，换问题再提示） | 应用内不再支持交互式登录，一律「界面提示 + 用户自行处置」，绝不由后台弹窗 |

### 2.6 启动自动拉取与改路径联动

| 决策点 | 结论 | 理由 |
|---|---|---|
| 配置层级 | 全局 `settings.git.autoPullOnLaunch`（默认关）+ 项目 `autoPull`（true / false / null 跟随全局） | 拉取是逐仓库行为，全局一刀切会误伤本地开发中的项目；与 `aiScout` 同一模式 |
| 触发时机 | 主进程 `createWindow()` 之后延时 2.5s 后台执行 | 不挡 splash 与首帧，避开启动时的 git 预热 |
| 并发 | 3 个仓库同时跑 | 串行拖到几十秒，全并发打满网络 |
| 跳过条件 | 归档、有命令在运行、路径不存在、非 git 仓库、工作区脏、无上游、已分叉 | 都是「本就不该自动拉」的正常情况，不算失败 |
| 结果判定 | 拉取前后比 HEAD sha，用 `rev-list --count` 算真实拉下的提交数；已是最新记为「跳过」 | `remoteStatus` 的 behind 基于本地已知引用，拉取前不可信；否则每次启动都写一条审计 |
| 进度反馈 | 运行期间领域层维护逐项目进度（等待 / 正在同步 / 已完成 + 结果），代码同步弹窗每 700ms 轮询 `autoPullStatus` 渲染列表与「已完成 x/y」，结束后用最终结果覆盖并清空 | 多仓库一键拉取等待时间长，需要看到正在同步哪个、哪些已完成 |
| 一键拉取范围 | 只同步远程巡检判定「有更新」的项目（`autoPullNow` 收 `projectIds`）；待拉取列表为空或尚未巡检时按钮禁用并提示先「检查更新」；拉完用本地巡检缓存刷新落后数（`notePulled`），不再额外等一轮全量联网检查 | 用户预期是「只拉有更新的那两个仓库」，且列表全绿后「完成」必须立刻可点，不能被收尾巡检继续禁用 |
| 失败处理 | 不弹窗、不重试；只记审计 `git.pulled` / `git.pull_failed` 并把结果推给界面；凭据失效写 `noteAuthError` | 后台动作不该打断用户，细节留在代码同步设置与审计日志（见 `doc/event-log-and-notifications.md`） |
| 命令工作目录 | 改路径时迁移旧路径本身及其子目录的命令登记 `cwd`；路径规整后比较，边界必须是分隔符，盘符根保留根形态 | 命令可能登记在子目录，且要防误伤兄弟目录 |
| 运行中命令 | 不阻断改路径，只改登记值，下次启动生效 | 与项目设置「正在运行的命令不受影响」一致（见 `doc/launch-and-runs.md`） |
| 返回契约 | `updateProject` 返回 `{ project, syncedCommands }`；同步条数 >0 时提示「已同步 N 条命令的工作目录」 | 否则用户无法判断联动是否发生 |
| git 重载 | 路径确实变化才刷新侧栏角标；仅当前页是修改记录页时重拉，保留展开 / 选中态 | 改路径不改提交内容，避免在总览页白起进程 |

### 2.7 缓存与刷新策略

| 决策点 | 结论 | 理由 |
|---|---|---|
| 刷新方式 | 进页 / 切项目加载 + 信息条「刷新」按钮；不轮询 | git 命令较重，刷新属本页动作 |
| 后台模式 | 已有数据时旧内容保持可见，仅按钮转圈且不可点，返回后直接替换；拉取 / 推送 / 提交成功后的重载同走 | 不闪空态，不打断浏览 |
| 快照缓存 | 按项目缓存最近一次快照（提交 / 改动 / 远程位置），切回看过的项目先渲染自己的旧数据再后台刷新 | 不缓存就整页 loading，且必须避免跨项目串数据 |
| 预取 | 应用打开后串行静默预取所有项目（只拉本地信息、不联网）；之后选中本次运行未预取过的项目再补一次 | 进页直接命中缓存；串行避免抢占 |
| 回到窗口 | `window focus` 做一次校准：距上次 <5s 跳过；加载 / 刷新 / 拉取 / 推送进行中不打断 | 在 IDE 提交完切回来能看到新状态，又不每次聚焦都跑 git |
| 远程缓存与降级 | 远程位置由后台巡检（10 分钟、可在代码同步设置关闭）与进页 fetch 共同维护；`gitSummary` 只读缓存、不联网；fetch 失败仍用陈旧引用算 behind 并在 tooltip 标注可能过期 | 侧栏 30s 轮询不能被网络拖住，灭灯会假装一切正常 |
| 写后失效 | 拉取成功清提交文件缓存与右面板选中；推送后后台重查该项目；提交后刷新工作区与汇总 | 旧 diff 与选中在新 HEAD 下失效 |

## 3. 交付物

| 文件（相对路径） | 职责 |
|---|---|
| `electron/services/git.js` | `runGit`（受控环境 / 超时杀进程树）、`dirUsable` / `probe` / `repoPrefix` / `stripPrefix`、`commits` / `changes` / `fileDiff` / `commitFiles` / `commitFileDiff` / `statusCount`、`sumNumstat` / `countFileLines`、`remoteStatus` / `remotes` / `fetchRemote` / `pullFastForward` / `pushCurrent` / `commitAll` / `behindCount` / `headSha` / `countCommits` |
| `electron/services/domain/changes.js` | `probeRepo`（路径失效 / 无 git 统一出口）、`gitCommits` / `gitChanges` / `gitRemote` / `gitDiff` / `gitCommitFiles` / `gitCommitDiff` / `gitPull` / `gitPush` / `gitCommit` |
| `electron/services/domain/stats.js` | `gitSummary`（`pathMissing` / `behind` / `remoteAuth` 只读巡检缓存） |
| `electron/services/domain/remote-check.js` | 远程巡检、`readRemoteCache` / `isRemoteFresh` / `noteRemote` / `noteAuthError` / `notePulled` / `recheck` |
| `electron/services/domain/autopull.js` | `autoPullNow`（限并发、逐项目判定与跳过）、`autoPullStatus`（`last` + 运行期 `progress`） |
| `electron/services/domain/{settings,projects,paths}.js` | `gitSettings` / `saveGitSettings`；项目 `autoPull` 三态写入；`rebaseCwd` 与 `updateProject` 的 `syncedCommands` |
| `electron/main.js` / `electron/preload.js` | `scheduleStartupAutoPull` + `pm:auto-pull` 推送；`onAutoPull` 订阅（启动结果可能早于 React 挂载，留最近一份补发） |
| `web/src/hooks/useGit.js` | 加载 / 后台刷新 / 按项目缓存 / 预取 / 聚焦校准 / 拉取推送提交 / 验收时提交推送（`commitAndPushPending`）/ 请求序号与 pid 守卫 |
| `web/src/ChangesPage.jsx` | 项目信息条与四态空态、`RemoteSync`、`VisitButton`、提交按钮、路径失效入口 |
| `web/src/GitPanel.jsx` | 提交树：两组行 + 提交行 + 当前改动文件行、`TotalStat`、缩进连线、加载更多、远程独有提交区块 |
| `web/src/ChangeDiff.jsx` | 右面板：提交详情（markdown 说明 + 文件清单 + 单文件手风琴 diff）、当前改动文件 diff、窄栏 hint 空态 |
| `web/src/components/{CommitModal,GitAuthBanner,GitSettingsModal,MarkdownText}.jsx` | 本地提交弹窗、凭据失效提示条、代码同步设置（总开关 / 巡检 / 一键拉取与逐项目进度 / 最近结果）、markdown 唯一入口（`.md-body`，链接只放行 http(s)） |
| `web/src/App.jsx` / `web/src/OverviewPage.jsx` | 选中态与右面板分发、改路径联动与重载、凭据提示装配；总览「路径失效」列与分组 |
| `web/src/{api.js,forms.jsx,icons.jsx,constants.js}` 与 `web/src/styles/{changes,context,modal}.css` | IPC 通道；项目三态选择与提示文案；`IC.git` / `IC.pull` / `IC.push` / `IC.lock`；`CHG` 状态徽标映射；树 / diff / 远程块 / 提示条 / 提交弹窗样式 |

## 4. 关键修正与教训

- **目录不存在时的 ENOENT 会被 `runGit` 判成「没装 git」** → 探测前必须先单独判目录；两种失效对应的修复动作完全不同。
- **Windows 弹登录框的元凶是 GCM** → `GIT_TERMINAL_PROMPT=0` 对它无效，必须同时带 `GCM_INTERACTIVE=never` 与 `-c credential.interactive=false`，否则后台每轮 fetch 都弹窗。
- **`git diff-tree` 不支持 `--first-parent`** → 合并提交会列出两个父的并集；改用 `git show --no-color --format= -M --first-parent`。
- **`git status` 不支持 `--relative`** → 子目录场景只能按 `--show-prefix` 自己剥前缀；嵌套仓库的「列出项目外文件 + 点开 diff 为空」是同一根因，范围与路径基准必须同时修。
- **未跟踪文件不在 `git diff --numstat` 里** → 必须自己数行并设上限，否则新项目会显示 `+0` 且拖慢列表。
- **数字要挂在被描述对象上** → 「提交历史累计合计」被用户否掉；合计属于分组标题，单次改动量属于提交行。
- **提交说明塞进提交树会被否** → 树只留提交信息，说明进右面板并按 markdown 渲染。
- **提交行内联展开文件清单也被否** → 文件清单跟着提交详情进右面板；右面板内同一时刻只展开一个文件的 diff，避免树与详情各有一份清单。
- **滚动条可见性取决于容器** → diff 正文用 `width:max-content` 撑宽、外层 `.diff-scroll` 滚动，两层分工，否则长行底色断在半截。
- **点文件要以 `kind|sha|path` 作请求 key** → 否则后到的旧响应覆盖新选择。
- **拉取前的 behind 不可信** → 真实拉取数必须用前后 HEAD 区间计数；「已是最新」记为跳过而非拉取，否则审计被噪声淹没。
- **改路径必须联动所有派生引用** → 只改 `p.path` 会留下旧 `cwd` 静默跑旧目录；git 重载条件绑定「当前页是修改记录页」，且不清展开 / 选中态。
- **进页同步 fetch 会拖住首屏** → 先渲染本地引用再异步校准；`%D` 多引用会挤掉上游名，用 sha 匹配远程引用。
- **按钮契约要带 `isRepo`** → 否则非仓库出现置灰提交按钮；用户手改类型前缀后选择态必须同步退出。

## 5. 已知边界

- 拉取只有 `pull --ff-only`：脏工作区、无上游、分叉直接失败（`dirty_worktree` / `no_upstream` / `not_fast_forward` / `pull_failed` 均 409，超时 504），不 stash / rebase / merge。
- 推送不 force、不 `--all`：无上游 `no_upstream`、远程已前进 `push_rejected`、需凭据 `push_auth`、其余 `push_failed` 均 409，超时 504；分叉时不给按钮。
- 应用内不支持交互式登录，提示条关闭只对「同一项目 + 同一报错」生效且仅限本次运行；远程位置来自缓存（最长滞后一个巡检间隔），静默 fetch 与手动拉取可能撞 git 锁，以 `pull_failed` 透出。
- 远程地址只识别 http / https / ssh / git / scp；本地路径、`file://`、UNC 不可浏览，全部不可浏览时按钮不渲染；地址解析在主进程完成。
- 子目录项目的 behind 是整仓口径，按项目过滤后可能出现「远程领先但本项目无对应提交」。
- 行数统计缺口：合并提交与二进制不出数字；未跟踪超过 20 个或单文件超过 1MB 不计行数；不做跨提交累计。
- 提交弹窗只处理编号最大的那条 `review`，其余仍需在需求中心逐条验收；只识别标准类型前缀；不支持部分文件提交与自动推送。
- 改路径不校验新目录存在，后果留给启动与 git 探测暴露；运行中的进程不迁移；POSIX 根路径 `/` 不做迁移。
- 「立即执行一次」自动拉取仍受全局与项目开关约束，不会绕过配置；并发数固定 3。
- 错误码：非法 / 缺失 sha → 400 `bad_sha`；未知 sha → 404 `commit_not_found`；缺失 / 越界 path → 400 `bad_path`；路径失效 → 409 `path_missing`；无 git → 501 `git_unavailable`。
- 中区只持久化分组展开态；提交选中态与右面板内展开的文件不持久化；侧栏角标最长 30s 过期。

## 6. 后续候选

- 真实提交图（lane 分支连线）与提交间两两对比。
- 「提交并推送」开关、按文件勾选提交；自动拉取并发数可配；按项目查看上次拉取结果与远程检查历史。

## 添加到 .gitignore（决策记录）

> 并入自 `doc/gitignore-context-menu.md`（该文件已删除）。

**目标**：在「当前改动」的文件行右键就能把文件写进 `.gitignore`，不必离开软件去 IDE 里手改。

**关键决策**：

| 决策点 | 结论 | 理由 |
|---|---|---|
| 入口 | 文件行右键菜单，唯一一项「添加到 .gitignore」 | 复用项目「更多操作」菜单的视觉，不额外占位 |
| 候选优先级 | 已存在的 `.gitignore` 优先，离文件最近的排在前面 | 需求原文；最近的规则作用范围最小、副作用最少 |
| 没有既有文件 | 列出文件所在目录到项目根的每一级，由用户选新建位置（默认最近一级） | 用户澄清「让用户自己选择」，不写死项目根 |
| 已跟踪文件 | 菜单项置灰，提示 `.gitignore` 只对未跟踪文件生效 | 写进去也不会让改动消失，不能给假承诺 |
| 规则写法 | 相对目标 `.gitignore` 所在目录、用 `/` 锚定 | 避免命中其它目录下的同名文件 |
| 写入范围 | 只写项目目录内的 `.gitignore` | 项目外文件不属于本项目，越界一律拒绝 |

**交付物**：

| 文件 | 职责 |
|---|---|
| `electron/services/git.js` | `ignoreTargets` 列候选、`addIgnore` 校验目标并幂等追加（转义通配字符、沿用现有换行） |
| `electron/services/domain/changes.js` | `gitIgnoreTargets` / `gitAddIgnore` 两个领域方法 |
| `web/src/GitPanel.jsx` | `FileRow` 的右键入口与 `FileContextMenu` |
| `web/src/components/GitIgnoreModal.jsx` | 既有文件选择 / 新建位置选择弹窗 |
| `web/src/api.js`、`web/src/App.jsx`、`web/src/components/AppModals.jsx` | 通道方法、`gitignore` 弹窗接线、写入后刷新改动与角标 |
| `web/src/styles/changes.css` | 右键菜单禁用态、候选列表样式 |

**边界与教训**：

- 只有未跟踪文件能靠 `.gitignore` 从改动列表消失；已跟踪文件的改动仍需 `git rm --cached`，本轮不做。
- 判重按「去掉开头 `/` 后文本相同」比较，同一文件的两种写法不会重复追加；换行沿用目标文件的 CRLF / LF。
- 新建要求父目录真实存在（文件被删后其目录可能也没了），这类目录不列为候选。

## 撤销单个文件的修改（决策记录）

**目标**：在「当前改动」的每个文件行末尾放一个撤销按钮，鼠标悬浮该行才出现，点击后把这个文件的改动恢复原状。

**关键决策**：

| 决策点 | 结论 | 理由 |
|---|---|---|
| 入口 | 文件路径之后、增删行数之前的一个纯图标按钮，只在悬浮该行 / 行内有焦点时露出 | 需求原文；按钮放在增删行数之后会多占一段行尾空间，隐藏时显得空，放在统计前则让 +N/-N 始终贴右 |
| 已跟踪文件 | 先 `reset -q HEAD -- <path>` 取消暂存，再从 HEAD `checkout` 覆盖工作区 | 只 checkout 会还原到「已暂存」那份内容，暂存的改动等于没撤 |
| 未跟踪文件 | 直接从磁盘删除（新增目录整个递归删除） | HEAD 里没有版本可回退，撤销新增只能是删除；用户确认此口径 |
| 新增 / 重命名目标 | 取消暂存后 `cat-file -e HEAD:./x` 判定：HEAD 里没有的路径直接删除，重命名的原路径一并 checkout 回来 | 否则会留下「新名字被删、旧名字没回来」的反向改动 |
| 状态判定范围 | 整仓 `status --porcelain -z -uall` 再按前缀截取，不用 pathspec 限定 | 限定 pathspec 时 git 不把重命名识别成 `R`，只报「新增一个文件」，旧名字就回不来了 |
| 整个未跟踪目录 | 目录行（`dir/`）先确认 `ls-files` 为空再递归删除，混合目录拒绝 | status 会把整目录未跟踪折叠成一条，逐个文件撤销无法覆盖 |
| 二次确认 | 第一下只把按钮变红（4 秒内有效），再点一次才执行 | 删除未跟踪文件不可恢复，与推送按钮的确认态同一模式 |
| 空仓库 | 没有 HEAD 时直接 409 `no_head`，不猜「撤回暂存」 | 没有基准版本，「恢复到 HEAD」无定义 |
| 写后联动 | 清掉该文件的右面板选中与 diff，后台重拉改动与侧栏角标，并唤醒挂起的 `/next` | 文件已从列表消失，旧 diff 失效；工作区可能变干净，项目不该继续被 dirty 阻断 |
| 接口边界 | 只加领域方法 `gitDiscard`，不进 MCP 只读端点 | 删除类写操作不暴露给 agent |

**交付物**：

| 文件 | 职责 |
|---|---|
| `electron/services/git.js` | `discardChange`：状态判定、取消暂存、按 HEAD 还原或删除、重命名双路径处理 |
| `electron/services/domain/changes.js` | `gitDiscard` 领域方法（仓库探测 + 唤醒 `/next`） |
| `web/src/api.js`、`web/src/hooks/useGit.js` | 通道方法；`discardFile`（撤销中状态、清选中、重拉改动与角标） |
| `web/src/GitPanel.jsx` | `FileRow` 的撤销按钮（增删行数之前）与二次确认态 |
| `web/src/assets/icons/ui/undo.svg`、`web/src/styles/changes.css` | 撤销图标；悬浮才显示的样式与确认 / 进行中态 |

**边界与教训**：

- 撤销的粒度是「整个文件」，不做行级 / 区块级撤销；冲突态（`UU`）下 checkout 失败如实报错，不自动解决冲突。
- 撤销期间切项目：结果按 pid 丢弃，不写回新项目的界面。
- 二进制文件、图片同样是整文件还原，不看内容类型。

## 右键删除文件（决策记录）

**目标**：在「当前改动」的行右键菜单里新增删除项，选中后直接把整个文件（或整目录）从磁盘删除，不必离开软件去文件管理器处理。

### Requirements

#### 1. 改动清单右键删除文件

| 属性 | 值 |
|------|-----|
| **目标** | 行右键菜单新增删除项，直接把该文件或整目录从磁盘移除 |
| **涉及文件** | `electron/services/git.js`、`electron/services/domain/changes.js`、`web/src/api.js`、`web/src/hooks/useGit.js`、`web/src/GitPanel.jsx`、`web/src/App.jsx`、`web/src/styles/changes.css` |
| **验收标准** | 右键任意改动条目出现「添加到 .gitignore」与删除项；文件与文件夹都需二次确认，确认后从磁盘与改动清单消失；已跟踪文件删除后仍可用撤销按钮恢复到 HEAD |
| **依赖** | 无 |

**关键决策**：

| 决策点 | 结论 | 理由 |
|---|---|---|
| 入口 | 复用文件行右键菜单，新增「删除文件」一项 | 需求原文；菜单已存在，不另找入口 |
| 删除语义 | 只删磁盘上的这一个文件，不 `git rm`、不暂存 | 需求「直接支持删除文件」；已跟踪文件删除后自然表现为未提交的删除，是否提交由用户决定 |
| 未跟踪文件 | 同样直接从磁盘删除，不可恢复 | 没有 HEAD 版本可回退，与撤销按钮的口径一致 |
| 目录条目 | 可删除：菜单显示「删除文件夹」，确认后连同其中内容递归删除；删前 `ls-files` 校验，含已跟踪文件则 409 `mixed_dir` | 需求更新为「文件夹也应能删除」。目录行只对应整目录未跟踪；有已跟踪文件时删除会产生多条删除记录且无法逐条找回，故拒绝并提示逐个删除 |
| 二次确认 | 第一下只把菜单项变红（4 秒内有效），再点一次才执行 | 删除不可恢复，与撤销 / 推送 / 归档同一确认模式 |
| 写后联动 | 清右面板选中与 diff、刷新改动与角标、唤醒 `/next` | 与撤销一致：文件已消失，旧 diff 失效；工作区可能变干净 |

**交付物**：

| 文件 | 职责 |
|---|---|
| `electron/services/git.js` | `deleteChange`：路径校验、文件直删、未跟踪目录递归删除（含已跟踪文件与项目根拒绝） |
| `electron/services/domain/changes.js` | `gitDelete` 领域方法（仓库探测 + 唤醒 `/next`） |
| `web/src/api.js`、`web/src/hooks/useGit.js` | 通道方法；`deleteFile`（删除中状态、清选中、重拉改动与角标） |
| `web/src/GitPanel.jsx` | `FileContextMenu` 的删除项（文件 / 文件夹文案）与二次确认态；`FileRow` 删除中禁用撤销按钮 |
| `web/src/App.jsx`、`web/src/styles/changes.css` | 删除动作接线；确认态红色样式 |

**边界与教训**：

- 重命名条目只删当前路径，不处理原路径；原路径是否恢复交给撤销能力。
- 已跟踪文件的删除在工作区表现为未提交删除，撤销按钮可恢复到 HEAD；未跟踪文件删除即不可恢复，菜单文案按此区分。
- 文件被其它进程占用时返回 409 `delete_failed`，转成中文原因，不落成 500 内部错误。
- 文件夹删除不可恢复（未跟踪内容没有 HEAD 版本），两步确认文案必须写明「含其中全部内容」。
- 含已跟踪文件的目录返回 409 `mixed_dir` 并提示逐个删除；项目根目录直接 400 `bad_path`。
- 删除类写操作只加领域方法 `gitDelete`，不进 MCP 只读端点。

### Complements

#### 1. 改动清单右键删除文件

- **状态**：✅ 已完成
- **修改文件**：
  - `electron/services/git.js` — 新增 `deleteChange`：文件直删、未跟踪目录递归删除；路径越界 / 项目根 400、含已跟踪文件的目录 409 `mixed_dir`、不存在 404、被占用 409 `delete_failed`
  - `electron/services/domain/changes.js` — 新增 `gitDelete` 领域方法（仓库探测 + 唤醒 `/next`）
  - `web/src/api.js`、`web/src/hooks/useGit.js` — `gitDelete` 通道；`deleteFile`（删除中状态、清选中、刷新改动与角标、切项目重置）
  - `web/src/GitPanel.jsx` — 右键菜单新增删除项与两步确认；文件 / 文件夹分别措辞；删除中禁用撤销按钮并转圈
  - `web/src/App.jsx`、`web/src/styles/changes.css` — 删除动作接线；确认态红色样式
  - `doc/changes-and-git-sync.md` — 本决策记录
- **审查结果**：独立审查 ✅ 通过；按其意见补了已跟踪 / 未跟踪文案区分、删除失败错误码；后续需求放开了文件夹删除（见上表「目录条目」）
- **完成时间**：2026-11-30 12:08


## 分支与分支用途描述（决策记录）

**目标**：修改记录页列出本地与远程分支，给每个分支写一句用途（只存本机），并能直接切换。解决的是「分支一多，隔几周就不知道每个分支是干嘛的、能不能删」。

**关键决策**：

| 决策点 | 结论 | 理由 |
|---|---|---|
| 位置与默认形态 | 提交树顶部新增「分支」分组，夹在「当前改动」与「提交历史」之间，**默认折叠**；标题行只做分组与计数（分支 + 未填数 + 本地分支数），名字与用途都在展开后的行里 | 12 个分支全展开会把提交历史推出屏幕；标题行与「当前改动」「提交历史」保持同一形态，不在两处重复当前分支的信息 |
| 描述存储 | `db.branchNotes = [{ projectId, name, note, updatedAt }]`，主键 `projectId + name`，不写进仓库 | 这段文字是「我的记忆」不是代码事实；写仓库要引入提交 / 冲突 / 多机同步 |
| 描述口径 | 单行语义：换行与连续空白压成一个空格，trim 后 ≤200 字；空串删除记录 | 列表行只放得下一句，长文该进需求或提交正文 |
| 删除后再建 | 描述记录保留，同名分支回来自动复用 | 「删了又拉回来」是最常见的场景 |
| 未填提醒 | 只在分组标题行统计「N 个未填用途」，不逐行标红 | 逐行告警会让人放弃看列表；描述是自愿维护的元数据 |
| 排序与行尾 | 当前分支置顶，其余按最近提交倒序；「当前 / 已合并 / 差量 / 最近提交」贴行尾，时间给固定宽度右对齐；悬浮的「切换」插在描述与标签之间 | 十几行扫下来要能对着读；按钮不占常驻宽度，也不遮住时间 |
| 行交互 | 中区只读：点行 = 右面板看详情并编辑用途，只有行尾「切换」才切分支 | 误触代价不对称：看详情零成本，切分支要重载整页；编辑入口只留一处，避免同一句话两个地方都能改 |
| 编辑入口 | 只在右面板分支详情的「用途」区：文本框 + 保存 / 取消，Enter 保存、Esc 取消，右下角计数 | 用户明确要求中区不允许修改；面板里一次只编一条，失败留在编辑态、不清输入 |
| 切换边界 | 工作区脏直接 409 `dirty_worktree`，不 stash、不自动提交 | 与拉取「不 stash / 不 rebase」同一口径，不制造第二个「改动去哪了」 |
| 切换后联动 | 重载提交 / 改动 / 远程 / 角标，清空提交文件缓存、分支提交缓存与右面板选中，唤醒 `/next` | HEAD 变了，旧 diff 与选中都失效；工作区脏净变化影响派发 |
| 读取口径 | 2 次进程：`for-each-ref`（`%(upstream:track)` 给差量、`%(HEAD)` 给当前分支）+ `--merged=HEAD`；只在游离 HEAD 时多跑一次 `rev-parse --short` | 十几个分支逐个 `rev-list` / `merge-base` 要多花 20 多个进程；当前分支也不另外问一次 HEAD |
| 远程独有分支 | 单列在「远程分支」二级分组（默认折叠），描述按去掉 `origin/` 的名字复用 | 有本地同名的远程分支不重复列，避免同一件事两行 |
| 错误码 | 非法分支名 400 `bad_branch`；不存在 404 `branch_not_found`；脏工作区 / 切换失败 409 `dirty_worktree` / `checkout_failed`；超时 504 | 每种失败对应不同修复动作，不能糊成一句「切换失败」 |

**交付物**：

| 文件 | 职责 |
|---|---|
| `electron/services/git.js` | `branches`（全量 ref + 差量 + 已合并 + 游离 HEAD）、`branchCommits`、`checkoutBranch`、`assertBranchName` / `parseTrack` |
| `electron/services/domain/changes.js` | `gitBranches` / `gitSetBranchNote` / `gitBranchCommits` / `gitCheckout`；`withNotes` 把本机描述贴到清单 |
| `electron/services/store.js` | `branchNotes` 默认空数组（老库补齐） |
| `web/src/hooks/useGit.js` | 分支快照随三路并行加载、按项目缓存、描述乐观更新与回滚、切换后整页重载、分支提交按名缓存 |
| `web/src/GitPanel.jsx` | `BranchGroup` / `BranchRow` / `BranchMeta`：折叠摘要、展开列表、行尾标签与时间、切换按钮、脏工作区提示（中区只读） |
| `web/src/ChangeDiff.jsx` | `BranchDetail`：描述全文与面板内编辑、上游 / 差量 / 合并状态、最近 5 条提交 |
| `web/src/App.jsx`、`web/src/components/RightPanel.jsx`、`web/src/api.js` | 通道与接线；`sel.kind = 'branch'` 分发 |
| `web/src/styles/changes.css`、`web/src/assets/icons/ui/branch.svg` | 分支分组 / 编辑态 / 分支详情样式；分支图标 |

**边界与教训**：

- `.empty`（空态）与 `.bdot`（需求看板）是全局类名，分支行改用 `bnote-blank` / `bead`，否则空态样式会把占位撑成 72px 高的居中块。
- 空描述的占位只写「未填写用途」、不做下划线与可点样式：中区不给编辑暗示，点行去侧边栏写。
- `%(refname:short)` 会把 `refs/remotes/origin/HEAD` 缩成 `origin`，符号引用必须按全名过滤，否则清单里凭空多一个叫 origin 的分支。
- 行尾的时间要给固定宽度并右对齐，否则「3 分钟前」与「11-21 14:40」参差不齐，差量标签也跟着漂。
- 悬浮按钮不要盖时间：第一版让它占时间那一格，鼠标一上去「2 小时前」就消失，被用户直接点名。改成插入在描述与标签之间，悬停只让描述变窄。
- 没写用途的行不能沿用定宽名字列，否则「未填写用途」离名字隔着一大段空白；用 `no-note` 让名字列回到内容宽度。
- 切换分支只对本地分支开放，远程独有分支给「仅远程」标签；描述仍可按去前缀的名字先写好，本地建好后自动接上。
- 描述不随仓库同步，换机器 / 换人看不到 —— 这一点写在右面板描述区与编辑计数行，不做隐式承诺。
