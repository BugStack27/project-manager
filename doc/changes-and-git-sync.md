---
date: 2026-11-11
description: 修改记录页（提交树 / 右面板 / 本地提交）、远程位置与拉取推送、嵌套仓库口径、路径与凭据失效、启动自动拉取、分支记录与删除、分支新建与远程检出、无上游分支首次发布、标签徽标与按版本查看、标签创建与删除、当前改动文件行操作
status: accepted
---

# 修改记录与 git 同步 — 决策记录

> 状态：✅ 已验收（2026-11-01）；提交详情布局（2026-11-11）、分支能力（2026-11-30）、分支新建 / 远程检出 / 首次发布与标签能力（2026-12-18）后续迭代，待真机回归

## 1. 目标与范围

修改记录页是项目内视图：中区提交树（当前改动 / 分支 / 提交历史 / 加载更多），右面板承接提交详情与单文件 diff，信息条给出工作区状态、远程位置与本地提交入口。本文只记本页自身与 git 同步、分支能力、当前改动文件行操作；三栏壳层与布局记忆见 `doc/app-shell-and-navigation.md`。

- 读：当前改动、提交历史、单文件 diff、远程位置与远程列表、本地 / 远程分支、提交上的标签。
- 写：`pull --ff-only`、无参 `push`（当前分支 → 已配置上游）、项目目录范围的本地提交（只落本地不推送）、分支新建 / 检出 / 切换 / 删除、无上游分支的首次发布（`push -u`）、标签的本地创建与本地 / 远程删除，以及文件行的写 `.gitignore` / 撤销 / 删除。
- 不做：部分暂存与按文件提交、全量回滚与提交回滚（`revert` / `reset`）、`push --force` / `push --all`、提交两两对比、多仓库聚合、gitk 式 lane 图、冲突解决界面、定时拉取、重命名分支、界面推送标签（推 `v*` 会触发发布流水线）。
- 应用内不提供交互式 git 登录，凭据失效降级为界面提示。

## 2. 关键决策

| 决策点 | 结论 | 理由 |
|---|---|---|
| 提交树 · 形态 | 中区平铺列表 + 缩进连线，无日期分组、无 lane 图；默认最近 30 条，「加载更多」每次追加 30 | 与既有页面同构，同时降低渲染与状态复杂度 |
| 提交树 · 当前改动 | 文件清单 + 点开看 diff（路径 / 状态 / 增删行数，含未跟踪）；已跟踪走 `git diff HEAD`，未跟踪直接返回文件正文（截断） | 让新文件也有内容可看 |
| 提交树 · 增删口径 | 全走 `--numstat`，二进制与合并提交不出数字；未跟踪文件自行数行（≤20 个、单文件 ≤1MB） | 不补未跟踪会把「全是新文件」算成 `+0` 且拖慢列表 |
| 提交树 · 合计与展开 | 未提交合计压在「当前改动」标题行（仅 `counts.total > 0` 出现），单次提交改动量压在自己那行；中区只列提交信息不内联展开，点提交在右面板看 markdown 说明 + 文件清单，点文件行在该行下展开 diff 且同时只展开一个 | 数字要挂在被描述对象上（历史累计合计被用户否决）；树与详情各有一份文件清单会被否 |
| 提交树 · 选中态与竞态 | `{ kind, sha, path }` 单一来源存 App、两侧共同消费（`kind` 为 `working` 或 `commit-info`），提交内展开的文件是右面板局部状态；当前改动以「working + path」作请求 key 丢弃过期响应，提交内 diff 按文件缓存、切换提交即重置 | 高亮与来源一致；连续点文件时旧响应会覆盖新选择 |
| 提交树 · 执行方式 | `execFile` + 参数数组 + `cwd`，不经 shell；sha 白名单；diff / 正文超 512KB 截断并标 `truncated` | 无注入风险、输出可控 |
| 状态提示 | 信息条显示未提交文件数（有改动琥珀 / 干净绿 / 异常灰），不复用需求页计数；侧栏项目行亮橙点直达本页，按汇总首屏 + 30s + 手动刷新，不跟 5s 轮询 | 信息条回答本页关心的问题；常驻提示不能按 5s 频次起 git 进程 |
| 远程 · 位置与口径 | 上游分支 + `↑ahead` / `↓behind`，提交树前置远程独有提交（置灰）并标「远程在此」；差量是仓库口径，子目录项目按项目过滤后可能「远程领先但本项目无对应提交」，界面需提示 | 只从 HEAD 回溯看不到远程领先的提交；两种口径同时存在 |
| 远程 · 首屏与缓存 | 先用本地已知跟踪引用渲染，静默 `fetch --prune --no-tags --quiet`（15s 超时）后异步校准；巡检刚抓过且未过期时直接采信（`remoteFresh`），手动刷新走 `force`；失败降级旧引用并标「可能不是最新」 | 联网不能拖住首屏，同一数字不重复付网络代价 |
| 远程 · 拉取 | 仅 `pull --ff-only`；工作区脏 / 无上游 / 分叉均 409，不 stash、不 rebase | 不产生合并提交 |
| 远程 · 推送 | 仅当前分支 → 已配置上游，无参数 `git push`，不 force、不 `--all`；两步确认（确认态按钮变蓝） | 覆盖远程历史风险高 |
| 远程 · 方向与按钮 | 落后给拉取、领先给推送、分叉两者都灰、一致时无动作，不可点原因写 title；按钮常驻、纯图标 + 差量徽标（仅对应方向 >0 挂数字） | 不给注定失败的按钮；用户否决过胶囊与文字按钮 |
| 远程 · 访问与超时 | 信息条行尾图标按钮，单远程直接打开、多远程展开菜单，地址在主进程由 `git remote -v` 转网页地址；拉 / 推 60s 超时后杀进程树（win32 `taskkill /T /F`） | 渲染端拿不到任意协议与本地文件能力；防残留 `git-remote-*` 进程 |
| 提交 · 入口与范围 | 信息条「提交」→ 弹窗确认 → 自动暂存项目目录内全部改动并提交到本地仓库；`add -A -- .` + `commit -- .` 锁定项目目录 | 只提交不推送，与远程动作解耦；与 diff / 历史口径一致，不带走父仓库其他目录 |
| 提交 · 需求预填 | 仅 `review` 需求，打开弹窗时实时查 `pendingRequirements`，原样预填 `completion.commitMessage`（带标准类型前缀则预选对应类型、提交时补回）；升级前的老交付没有该字段时回落 `#序号 标题`；会话回复 `note` 绝不进提交正文 | 修改记录页不轮询需求，App 内快照可能过期 |
| 提交 · 自动审核 | 默认勾选；提交成功后把需求置为已完成并清空备注，审核失败只提示不回滚 | 代码已落盘时打回会造成状态与仓库不一致（备注口径见 `doc/requirements-and-agent.md`） |
| 提交 · 验收时提交推送 | 桌面（弹窗 / 验收区）与手机端 `answerRemote` 同一口径：`review → done` 且有未提交改动时默认勾选「提交并推送当前 N 个文件」（桌面另给「查看改动」链接，关弹窗跳本页），信息沿用 `completion.commitMessage`，先提交再推送；手机端无仓库 / 路径失效 / 无改动跳过，提交失败不落库可重试，推送失败只提示 / 记日志不阻断验收 | 待审核交付的代码大概率就是工作区那批改动；同一验收语义不能因入口不同让代码留在工作区（见 `doc/pushgo-endpoint-only.md`） |
| 提交 · 信息结构与校验 | 标题与补充说明分开，类型前缀只作用于标题；11 种标准类型 +「无前缀」，标题行内嵌下拉、向上弹出、按列对齐并逐类型配色；空改动 / 空信息前后端双重校验，git 身份缺失单独提示 `git config user.name / user.email` | 符合 Conventional Commits 并降低误选；环境性失败给可操作指令 |
| 仓库口径 · 范围基准 | 所有读取以项目目录为范围、项目相对路径为基准；项目是仓库根时行为不变 | 原实现把仓库根相对路径当项目相对路径，表现为列出项目外文件 + diff 为空 |
| 仓库口径 · 读取参数 | 改动用 `status --porcelain=v1 -z -- .` + `rev-parse --show-prefix` 剥前缀；numstat / diff / show 与提交文件加 `--relative`；`git log` 末尾加 `-- .`，`hasMore` 按过滤后结果算 | `git status` 输出恒为仓库根相对且不支持 `--relative`；用户确认「按项目过滤」 |
| 仓库口径 · 角标与大小写 | `statusCount` / `gitSummary` 限定项目子树并剥前缀；前缀匹配以 git 输出为准，win32 大小写不敏感，匹配失败丢弃该条目 | 项目外改动不应把项目算成脏；Windows 路径大小写会让前缀匹配失败 |
| 失效 · 探测与统一码 | 探测仓库前先 `dirUsable`，目录不可用直接返回 `missing` 不 spawn；`probeRepo` 统一抛 409 `path_missing`（消息带完整路径），其余 git 接口不再各自含糊成「非 git 仓库」 | 目录被移动 / 删除后 spawn 报 ENOENT，会被误判成「未安装 git」；一个根因对应一个可修复提示 |
| 失效 · 三态分开 | 「路径失效」（改路径）/「不是 git 仓库」（换目录或忽略）/「没装 git」（装环境）分别呈现；总览「改动与同步」列显示「路径失效」，点击直接开改路径弹窗且不沉入空闲组 | 合成一句「读取失败」会把用户引向错误动作；路径失效要修，不能跟着「干净」项目沉底 |
| 失效 · 关闭交互凭据 | 所有 git 子进程带 `GIT_TERMINAL_PROMPT=0` + `GCM_INTERACTIVE=never` + `-c credential.interactive=false` | Windows 上 GCM 不认 `GIT_TERMINAL_PROMPT`，会反复弹登录框 |
| 失效 · 标记与提示条 | `fetchRemote` 返回 `auth`、`pullFastForward` 抛 `auth_failed`、`pushCurrent` 抛 `push_auth`（均 409）；巡检缓存新增 `auth`，`gitSummary` 透出 `remoteAuth`；`GitAuthBanner` 给项目名 + 报错与三个选择：打开终端登录 / 重新检查（强制一轮远程检查并刷新汇总）/ 关闭（按「项目 + 报错」签名忽略，换问题再提示） | 后台巡检、进页 fetch、启动自动拉取与拉推失败写同一份缓存，提示只亮一处；一律「界面提示 + 用户自行处置」，绝不由后台弹窗 |
| 自动拉取 · 配置与触发 | 全局 `settings.git.autoPullOnLaunch`（默认关）+ 项目 `autoPull`（true / false / null 跟随全局）；`createWindow()` 之后延时 2.5s 后台执行，3 个仓库并发 | 拉取是逐仓库行为，全局一刀切会误伤本地开发中的项目；不挡 splash 与首帧，串行会拖到几十秒 |
| 自动拉取 · 跳过与判定 | 归档 / 有命令在运行 / 路径不存在 / 非 git 仓库 / 工作区脏 / 无上游 / 已分叉均算跳过，不算失败；拉取前后比 HEAD sha，用 `rev-list --count` 算真实拉下的提交数，已是最新记「跳过」 | 都是「本就不该自动拉」的正常情况；`remoteStatus` 的 behind 基于本地已知引用、拉取前不可信，否则每次启动都写一条审计 |
| 自动拉取 · 进度与一键范围 | 领域层维护逐项目进度（等待 / 正在同步 / 已完成 + 结果），代码同步弹窗每 700ms 轮询 `autoPullStatus`，结束后用最终结果覆盖并清空；`autoPullNow` 只收巡检判定「有更新」的 `projectIds`，待拉列表为空或尚未巡检时按钮禁用并提示先「检查更新」，拉完用 `notePulled` 刷新落后数 | 多仓库一键拉取等待时间长，需要看到正在同步哪个；用户预期「只拉有更新的那两个仓库」，且列表全绿后「完成」必须立刻可点 |
| 自动拉取 · 失败与改路径联动 | 失败不弹窗、不重试，只记审计 `git.pulled` / `git.pull_failed` 并把结果推给界面（凭据失效写 `noteAuthError`）；改路径时迁移旧路径本身及其子目录的命令 `cwd`（规整后按分隔符边界比较，盘符根保留根形态），运行中的命令不阻断、只改登记值下次启动生效；`updateProject` 返回 `{ project, syncedCommands }`，同步条数 >0 时提示「已同步 N 条命令的工作目录」；路径确实变化才刷新侧栏角标，仅当前页是修改记录页时重拉并保留展开 / 选中态 | 后台动作不该打断用户，细节留在代码同步设置与审计日志；只改 `p.path` 会留下旧 `cwd` 静默跑旧目录；否则用户无法判断联动是否发生 |
| 缓存 · 刷新与预取 | 进页 / 切项目加载 + 信息条「刷新」，不轮询；已有数据时旧内容保持可见、仅按钮转圈且不可点；按项目缓存最近快照（提交 / 改动 / 远程），切回看过的项目先渲染自己的旧数据再后台刷新；应用打开后串行静默预取所有项目（只拉本地信息、不联网）；`window focus` 校准一次（距上次 <5s 跳过，加载 / 刷新 / 拉推进行中不打断） | git 命令较重，刷新属本页动作；不缓存就整页 loading，且必须避免跨项目串数据；在 IDE 提交完切回来能看到新状态，又不每次聚焦都跑 git |
| 缓存 · 远程与写后失效 | 远程位置由后台巡检（10 分钟，可在代码同步设置关闭）与进页 fetch 共同维护，`gitSummary` 只读缓存不联网，fetch 失败仍用陈旧引用算 behind 并在 tooltip 标注可能过期；拉取成功清提交文件缓存与右面板选中，推送后后台重查该项目，提交后刷新工作区与汇总 | 侧栏 30s 轮询不能被网络拖住，灭灯会假装一切正常；旧 diff 与选中在新 HEAD 下失效 |
| 分支 · 位置与形态 | 提交树顶部「分支」分组，夹在「当前改动」与「提交历史」之间，默认折叠；标题行只做分组与计数（分支 / 未填 / 本地分支数），名字与用途都在展开后的行里；远程独有分支单列「远程分支」二级分组（默认折叠），用途按去掉 `origin/` 的名字复用，有本地同名的不重复列、只给「仅远程」标签 | 十几个分支全展开会把提交历史推出屏幕，与另外两组保持同一形态；避免同一件事两行 |
| 分支 · 用途存储与口径 | `db.branchNotes = [{ projectId, name, note, updatedAt }]`，主键 `projectId + name`，不写进仓库；删除分支后记录保留，同名重建自动复用；单行语义（换行与连续空白压成一个空格），trim 后 ≤200 字，空串删除记录；未填只在标题行统计「N 个未填用途」，单分支不提醒、不逐行标红 | 这段文字是「我的记忆」不是代码事实，写仓库要引入提交 / 冲突 / 多机同步；列表行只放得下一句，逐行告警会让人放弃看列表 |
| 分支 · 列表交互与用途编辑 | 当前分支置顶、其余按最近提交倒序；「当前 / 已合并 / 差量 / 最近提交」贴行尾、时间固定宽度右对齐，悬浮「切换」插在描述与标签之间不盖时间；中区只读，点行 = 右面板看详情，只有行尾「切换」才切分支；用途只在右面板「用途」区编辑（Enter 保存、Esc 取消、右下角计数），失败留在编辑态不清输入 | 误触代价不对称：看详情零成本、切分支要重载整页；同一句话只留一个编辑入口 |
| 分支 · 读取与切换 | 2 次进程：`for-each-ref`（`%(upstream:track)` 给差量、`%(HEAD)` 给当前分支）+ `--merged=HEAD`，只在游离 HEAD 时多跑一次 `rev-parse --short`；脏工作区直接 409 `dirty_worktree`，不 stash、不自动提交；切换后重载提交 / 改动 / 远程 / 角标，清空提交文件缓存、分支提交缓存与右面板选中，唤醒 `/next` | 十几个分支逐个 `rev-list` / `merge-base` 要多花 20 多个进程；与拉取「不 stash / 不 rebase」同一口径，不制造第二个「改动去哪了」 |
| 删除分支 | 入口为分支行右键菜单 + 右面板详情「删除」区，两处均两步确认（第一下变红、4 秒内再点才发请求）；本地由 `merged` 决定 `-d` 还是 `-D`，`not_merged` 只作缓存过期的兜底、前端重拉清单校准；远程走 `push <remote> --delete` 独立操作不加 `--force`，右键只对「仅远程」分组、详情页额外对「上游即同名分支」且非 `gone` 的本地分支；当前分支只给原因不给入口；删除前用 `for-each-ref refs/heads` 换规范名，远程名由 `git remote` 名单最长前缀匹配；前端全局单锁；不唤醒 `/next`，远程删除后 `recheck` 校准巡检 | 大小写变体（`-d MAIN` 删 `main`）会绕过当前分支与 worktree 保护；删分支不改工作区脏净；远程名可含 `/`，按第一个斜杠切会切错 |
| 分支 · 新建与检出 | 标题行 `+` → 弹窗（分支名 + 起点，默认当前分支）→ `switch -c` 并直接切过去；远程分支走行尾「检出」/ 右键「检出到本地」/ 详情主按钮 → `switch -c <name> --track <remote>/<base>`，不弹窗；本地起点显式 `--no-track`，防 `branch.autoSetupMerge` 误挂同名 `origin/x`；脏工作区不拦截（git 会把改动带走），起点与脏文件冲突才 409 `dirty_worktree`；只传 `remote` 不传 `base` 直接 400 | 能切能删不能建是本页唯一「被迫回终端」的缺口；不 stash、不自动提交的既有口径不变，弹窗里明说改动会跟着走 |
| 分支 · 首次发布 | 信息条 `!hasUpstream` 时把「未跟踪远程」换成「发布」→ `push -u <remote> <branch>`；单远程两步确认（第一下变蓝），多远程点开菜单选远程（选择即确认）；只允许发布当前分支（`not_current_branch`），不 force | 新分支没有上游就永远推不出去，发布是「新建分支」的闭环；`-u` 对非检出分支不生效，必须挡掉 |
| 标签 · 徽标与版本视图 | `%D` 的 `tag:` 拆成独立 `tags` 字段（`refs` 保持原样，引用位跳过 tag 避免重复显示）；提交行琥珀徽标最多 2 个 + `+N`；点徽标进入独立 `git log <tag>` 视图（标题行「tag ×」筛选条），切项目 / 切分支自动清除，后台刷新保留；Tag 视图与当前分支列表各持一份快照，互不覆盖缓存 | 发版点要一眼可见；筛选是临时视图而非新页面，不能污染项目缓存与当前分支历史 |
| 标签 · 创建与删除 | 提交详情头部「打标签」→ 内联输入 → `git tag <sha>`，只落本地、绝不自动推送；`v` 开头给发布流水线提示；删除走标签 × → 两步确认条，可勾选「同时删除远程标签」（默认不勾）→ 先删本地再删远程；本地不存在不算错，远程失败时提示「本地已删除，远程失败」；远程「本就不存在」按 `tag_not_found` 透出 | 推 `v*` 会触发 GitHub 流水线，顺手创建不能替用户按发布；两步删除 + 默认不删远程，避免协作者受影响 |
| 文件行 · 添加到 .gitignore | 文件行右键唯一一项；候选「已存在的 `.gitignore` 优先、离文件最近在前」，没有既有文件则列出所在目录到项目根每一级由用户选（默认最近一级）；已跟踪文件菜单置灰；规则相对目标 `.gitignore` 所在目录、用 `/` 锚定；只写项目目录内文件，判重按「去掉开头 `/` 后文本相同」，换行沿用目标文件；写入后刷新改动与角标 | 最近一级规则作用范围最小；`.gitignore` 只对未跟踪文件生效，写进去也不会让已跟踪改动消失，不能给假承诺 |
| 文件行 · 撤销单文件 | 文件路径之后、增删行数之前的纯图标按钮，只在悬浮 / 行内有焦点时露出；已跟踪先 `reset -q HEAD -- <path>` 再 `checkout`，未跟踪直接删（新增目录整个递归删）；新增 / 重命名目标用 `cat-file -e HEAD:./x` 判定，HEAD 里没有的直接删、重命名的原路径一并 checkout；状态判定用整仓 `status --porcelain -z -uall` 再按前缀截取；目录行先确认 `ls-files` 为空再递归删，混合目录拒绝；无 HEAD 直接 409 `no_head`；4 秒内二次确认，撤销期间切项目按 pid 丢弃结果 | 只 checkout 会还原到「已暂存」那份、等于没撤；限定 pathspec 时 git 不把重命名识别成 `R`，旧名字回不来；删除未跟踪文件不可恢复 |
| 文件行 · 右键删除 | 复用右键菜单新增「删除文件」（目录显示「删除文件夹」并递归删，确认文案写明「含其中全部内容」）；只删磁盘，不 `git rm`、不暂存；删前 `ls-files` 校验，含已跟踪文件返回 409 `mixed_dir` 并提示逐个删，项目根 400 `bad_path`；4 秒内二次确认；删除中禁用撤销按钮 | 已跟踪文件删除后自然表现为未提交删除，是否提交由用户决定；混合目录删除会产生多条无法逐条找回的记录 |
| 文件行 · 写后联动与接口边界 | 撤销 / 删除后清右面板选中与 diff、后台重拉改动与角标、唤醒 `/next`；删除类写操作只加领域方法（`gitDiscard` / `gitDelete`），不进 MCP 只读端点；文件被其它进程占用时 409 `delete_failed` 转成中文原因 | 文件已消失旧 diff 失效，工作区可能变干净、项目不该继续被 dirty 阻断；删除类写操作不暴露给 agent |

## 3. 交付物

| 文件（相对路径） | 职责 |
|---|---|
| `electron/services/git.js` | `runGit`（受控环境 / 超时杀进程树）、`dirUsable` / `probe` / `repoPrefix` / `stripPrefix`、`commits`（含 `ref` 按 tag 查看）/ `changes` / `fileDiff` / `commitFiles` / `statusCount`、`remoteStatus` / `remotes` / `fetchRemote` / `pullFastForward` / `pushCurrent` / `pushSetUpstream` / `commitAll` / `behindCount` / `headSha`、`ignoreTargets` / `addIgnore`、`discardChange` / `deleteChange`、`branches` / `branchCommits` / `checkoutBranch` / `createBranch` / `deleteBranch` / `deleteRemoteBranch` / `assertBranchName` / `parseTrack`、`splitRefs` / `requireTag` / `createTag` / `deleteTag` / `deleteRemoteTag` / `assertTagName` |
| `electron/services/domain/changes.js` | `probeRepo`（路径失效 / 无 git 统一出口）、`gitCommits` / `gitChanges` / `gitRemote` / `gitDiff` / `gitPull` / `gitPush` / `gitPushUpstream` / `gitCommit`、`gitIgnoreTargets` / `gitAddIgnore`、`gitDiscard` / `gitDelete`、`gitBranches` / `gitSetBranchNote` / `gitBranchCommits` / `gitBranchCreate` / `gitCheckout` / `gitDeleteBranch` / `gitDeleteRemoteBranch`、`gitTagCreate` / `gitTagDelete`、`withNotes` |
| `electron/services/domain/{stats,remote-check,autopull}.js` | `gitSummary`（`pathMissing` / `behind` / `remoteAuth` 只读巡检缓存）；巡检与 `readRemoteCache` / `isRemoteFresh` / `noteRemote` / `noteAuthError` / `notePulled` / `recheck`；`autoPullNow`（限并发、逐项目判定）、`autoPullStatus`（`last` + 运行期 `progress`） |
| `electron/services/domain/{settings,projects,paths}.js`、`electron/services/store.js` | `gitSettings` / `saveGitSettings`；项目 `autoPull` 三态写入；`rebaseCwd` 与 `updateProject` 的 `syncedCommands`；`branchNotes` 默认空数组（老库补齐） |
| `electron/main.js` / `electron/preload.js` | `scheduleStartupAutoPull` + `pm:auto-pull` 推送；`onAutoPull` 订阅（启动结果可能早于 React 挂载，留最近一份补发） |
| `web/src/hooks/useGit.js` | 加载 / 后台刷新 / 按项目缓存 / 预取 / 聚焦校准 / 拉推提交 / 验收时提交推送（`commitAndPushPending`）/ 请求序号与 pid 守卫；分支快照随多路并行加载、描述乐观更新与回滚、切换后整页重载、重建 / 检出 / 删除共用单锁；`gitTagView` 独立快照与 `tagSeq` 守卫、`openTagView` / `closeTagView` / `loadMoreTagView`、`createTag` / `deleteTag`（就地同步 `sel.tags`） |
| `web/src/{ChangesPage,GitPanel,ChangeDiff}.jsx` | 信息条与四态空态、`RemoteSync`（含无上游时的「发布」按钮与多远程菜单）、路径失效入口；提交树两组行 + 提交行 + `TotalStat` + 加载更多 + 远程独有提交区块、`BranchGroup`（标题行 `+`）/ `BranchRow`（远程行「检出」）/ `BranchContextMenu`、`CommitNode` 的 tag 徽标与版本筛选条、文件行撤销按钮与 `FileContextMenu`；右面板提交详情、`CommitDetail` 打标签与删除确认条、`BranchDetail`（远程检出主按钮）、单文件手风琴 diff |
| `web/src/components/{CommitModal,GitAuthBanner,GitIgnoreModal,GitSettingsModal,BranchCreateModal,MarkdownText}.jsx` | 本地提交弹窗、凭据失效提示条、`.gitignore` 选择弹窗、代码同步设置（总开关 / 巡检 / 一键拉取与逐项目进度 / 最近结果）、新建分支弹窗（前端 ref 校验 + 起点选择 + 脏工作区说明）、markdown 唯一入口（`.md-body`，链接只放行 http(s)） |
| `web/src/{App,OverviewPage}.jsx`、`web/src/api.js` | 选中态与右面板分发（`sel.kind = 'branch'`）、改路径联动与重载、凭据提示装配；总览「路径失效」列与分组；IPC 通道 |
| `web/src/styles/changes.css`、`web/src/{icons,constants,forms}.jsx` | 树 / diff / 远程块 / 分支组 / 右键菜单 / 确认态样式；`IC.git` / `IC.pull` / `IC.push` / `IC.lock`；`CHG` 状态徽标映射；项目三态选择与提示文案 |

## 4. 关键修正与教训

- **目录不存在时的 ENOENT 被 `runGit` 判成「没装 git」** → 探测前必须先单独判目录；两种失效对应的修复动作完全不同。
- **Windows 弹登录框的元凶是 GCM** → `GIT_TERMINAL_PROMPT=0` 对它无效，必须同时带 `GCM_INTERACTIVE=never` 与 `-c credential.interactive=false`；GCM 关交互后的鉴权文案要进共用 `AUTH_RE`，否则无凭据被误报成普通失败、顶部提示不亮。
- **`git diff-tree` 不支持 `--first-parent`、`git status` 不支持 `--relative`** → 分别改用 `git show --first-parent` 与按 `--show-prefix` 自剥前缀；嵌套仓库「列出项目外文件 + diff 为空」是同一根因，范围与路径基准必须同时修。
- **未跟踪文件不在 `git diff --numstat` 里** → 必须自己数行并设上限，否则新项目显示 `+0` 且拖慢列表。
- **数字要挂在被描述对象上**；提交说明与文件清单塞进提交树都被用户否掉 → 树只留提交信息，其余进右面板。
- **滚动条可见性取决于容器** → diff 正文用 `width:max-content` 撑宽、外层 `.diff-scroll` 滚动，否则长行底色断在半截。
- **拉取前的 behind 不可信** → 真实拉取数用前后 HEAD 区间计数；「已是最新」记跳过而非拉取，否则审计被噪声淹没。
- **进页同步 fetch 会拖住首屏** → 先渲染本地引用再异步校准；`%D` 多引用会挤掉上游名，要用 sha 匹配远程引用。
- **撤销只 checkout 会还原到「已暂存」那份** → 先 `reset -q HEAD -- <path>`；限定 pathspec 时 git 不把重命名识别成 `R`，须整仓 status 再按前缀截取。
- **大小写变体绕过保护**：`git branch -d MAIN` 能删掉 `main`，且 git 不认为它是被检出分支 → 删除路径先换规范名，后续命令与判断都用规范名。
- **`%(refname:short)` 会把 `refs/remotes/origin/HEAD` 缩成 `origin`**；全局类名 `.empty` / `.bdot` 会把分支行撑成 72px 居中块 → 符号引用按全名过滤，分支行改用 `bnote-blank` / `bead`。
- **确认态不能复用转圈标志**：点确认会立刻清 `armed`，转圈条件永不成立 → 用独立 `firing` 状态，可用性跟全局单锁走；同节点 `stopPropagation` 拦不住 window 上的 Esc，菜单要用捕获阶段 + `stopImmediatePropagation`；`aria-disabled` 优于 `disabled`（禁用按钮收不到鼠标事件，`title` 永远看不到）。
- **`%D` 里 tag 混在分支引用里** → 拆出 `tags` 字段后，提交行的引用位必须跳过 `tag: x`，否则同一个标签会同时出现琥珀徽标与灰色引用徽标。
- **「同时删除远程标签」是两步，不是二选一** → 先本地后远程；本地不存在（只在远程有）不算错继续删远程，远程失败必须回「本地已删除，远程失败」的中间状态，失败路径也要刷新列表。
- **新分支没有上游 ⇒ 无参 `push` 永远 409** → 必须有 `push -u` 入口才闭环，且只能对当前分支执行（`-u` 对非检出分支不生效，会假装建立了跟踪）。
- **「远程本来没有这条 ref」不一定算失败** → GitHub 回 `remote ref does not exist`，本地 / 部分服务器只回 `remote: warning: deleting a non-existent ref` 且退出码 0，两种都要按 `tag_not_found` 透出。

## 5. 已知边界

- 拉取只有 `pull --ff-only`，推送不 force、不 `--all`：`dirty_worktree` / `no_upstream` / `not_fast_forward` / `pull_failed` / `push_rejected` / `push_auth` / `push_failed` 均 409，超时 504，不 stash / rebase / merge；分叉时不给按钮。
- 错误码：非法 / 缺失 sha → 400 `bad_sha`；未知 sha → 404 `commit_not_found`；缺失 / 越界 path → 400 `bad_path`；路径失效 → 409 `path_missing`；无 git → 501 `git_unavailable`；分支与删除 400 `bad_branch` / `bad_remote`、404 `branch_not_found` / `remote_not_found`、409 `current_branch` / `not_merged` / `auth_failed` / `delete_failed` / `no_head` / `mixed_dir`、504 远程 `delete_timeout`。
- 应用内不支持交互式登录，提示条关闭只对「同一项目 + 同一报错」生效且仅限本次运行；远程位置来自缓存（最长滞后一个巡检间隔），静默 fetch 与手动拉取可能撞 git 锁并以 `pull_failed` 透出；远程地址只识别 http / https / ssh / git / scp，本地路径、`file://`、UNC 不可浏览，全部不可浏览时按钮不渲染。
- 行数统计缺口：合并提交与二进制不出数字；未跟踪超过 20 个或单文件超过 1MB 不计行数；不做跨提交累计。
- 提交弹窗只处理编号最大的那条 `review`，其余仍需在需求中心逐条验收；只识别标准类型前缀；不支持部分文件提交与自动推送。
- 改路径不校验新目录存在，后果留给启动与 git 探测暴露；运行中的进程不迁移；POSIX 根路径 `/` 不做迁移；「立即执行一次」仍受全局与项目开关约束，并发固定 3。
- 分支：改名视为新分支（旧描述保留但不再命中，不做迁移）；不显示 lane 图；删除后不自动 `fetch --prune` 其它远程；未合并提交数不显示；本机描述跨机器不同步；只有本地分支可切换；新建分支允许脏工作区（未提交改动跟着走），起点与脏文件冲突时才拒绝；远程检出要求本地没有同名分支。
- 标签：只支持轻量标签（不支持附注 / 签名）；界面只创建本地标签、不提供推送入口（推 `v*` 会触发发布流水线，仍需终端执行）；`tags` 由 `%D` 派生，同一提交挂多个标签时徽标最多显示 2 个；右面板标签区只在创建 / 删除时就地同步，终端新增的标签要重新点开该提交；按 tag 查看只列该 tag 可达、且在本项目路径内的提交。
- 撤销 / 删除粒度是「整个文件」，不做行级 / 区块级；冲突态 `UU` 下 checkout 失败如实报错，不自动解决冲突；重命名条目只删当前路径，原路径恢复交给撤销。
- 中区只持久化分组展开态；提交选中态与右面板内展开的文件不持久化；侧栏角标最长 30s 过期。

## 6. 后续候选

- 真实提交图（lane 分支连线）与提交间两两对比。
- 「提交并推送」开关、按文件勾选提交；自动拉取并发数可配；按项目查看上次拉取结果与远程检查历史；重命名分支、批量清理已合并分支、按「未填用途 / 未合并」过滤分支、分支详情显示「未合并提交 N 个」、描述跨机同步。
- 从某条提交新建分支、提交回滚（`revert`）、附注标签与界面推送标签（推 `v*` 前需二次确认并说明会触发发布流水线）。
