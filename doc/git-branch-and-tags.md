---
date: 2026-12-18
description: 分支创建与远程检出、无上游分支首次推送、提交 tag 徽标与按版本查看、界面创建/删除 tag
task_type: feature
risk_level: L2
complete: true
---

# 分支创建与 tag 能力 - 任务规划

## 需求概述

修改记录页目前读得全、写得少：提交树能看提交 / 分支 / 改动 / 远程位置，写操作只有提交、拉取快进、推送、切分支、删分支、忽略、撤销、删文件。两处断层让用户被迫回终端：**分支能切能删但不能建**（远程独有分支也没有任何检出入口），**新分支建出来没有上游、推送直接 409**；另外 `git log` 已经带了 `%D` 引用装饰，但标签混在分支徽标里，界面上看不出哪个提交是发版点。本次补齐「建分支 → 立刻能推」这条闭环，并把 tag 做成可见、可筛选、可创建删除的一等对象。

范围：`doc/changes-and-git-sync.md` 第 1 节「不做」清单里的「新建分支」正式解禁；「提交回滚（revert / reset）」用户明确本次不做，仅在后续候选里保留「从该提交新建分支」。

## 需求澄清记录

| 问题 | 用户选择 |
|---|---|
| 新建分支入口与交互 | 标题行 + 弹窗，建完即切换；远程分支走「检出到本地」（不弹窗） |
| 提交详情的回退/回滚语义 | **本次不做**（revert 与「从提交新建分支」都不进范围） |
| tag 做到什么程度 | 三项全要：提交行显示 tag 徽标、点徽标筛选该版本提交范围、界面创建 / 删除 tag |

## 交互设计（用户体验优先）

1. **入口在视线内，一步直达**：新建分支给分支分组标题行一个 `+`（与「当前改动」标题行按钮同构），远程分支不弹窗、点了就检出；tag 在提交行就是实体徽标，点即有反馈（菜单 / 筛选），不藏在详情里。
2. **不制造第二个「改动去哪了」**：建分支并切换允许脏工作区（git 本来就会带走未提交改动），但弹窗里先说明一句「未提交改动会跟着到新分支，不会丢失」；不 stash、不自动提交，与拉取/切换的既有口径一致。
3. **失败留在原地**：弹窗内校验（空名 / 非法字符 / 重名）与后端 409 都显示在弹窗红字里，不关弹窗、不清输入；只有成功才关闭并刷新整页。
4. **不可逆动作都两步确认**：首次发布分支、删除标签（尤其「同时删除远程标签」）沿用现有「第一下变蓝、几秒内再点」的确认模式，不新增确认弹窗。
5. **不替用户发版**：界面创建的 tag 只在本地，绝不自动推送；以 `v` 开头时给一行中性提示（推送到 GitHub 会触发发布流水线），不阻止。
6. **筛选是临时视图，不是新页面**：按 tag 查看只在提交历史组内生效，标题行出现「tag 名 ×」筛选条，一键清除；切项目 / 切分支自动清除，刷新保留。

## Requirements

### 1. 分支创建、远程检出与首次推送

| 属性 | 值 |
|------|-----|
| **目标** | ① 分支分组标题行 `+` → 弹窗填名 + 选起点（默认当前分支）→ 创建并切换；② 远程分支行右键 / 右面板「检出到本地」→ `switch -c <name> --track <remote>/<name>`，不弹窗；③ 信息条在「无上游且有本地提交」时把「未跟踪远程」换成「发布分支」按钮，走 `push -u <remote> <branch>` |
| **涉及文件** | `electron/services/git.js`（新增 `createBranch` / `pushSetUpstream`）、`electron/services/domain/changes.js`（`gitBranchCreate` / `gitPushUpstream`）、`web/src/api.js`、`web/src/hooks/useGit.js`（`createBranch` / `checkoutRemote` / `pushUpstream` + 创建锁与联动）、`web/src/GitPanel.jsx`（标题行 `+`、远程行右键菜单项）、`web/src/ChangeDiff.jsx`（`BranchDetail` 远程态主按钮）、`web/src/components/BranchCreateModal.jsx`（新建）、`web/src/ChangesPage.jsx`（`RemoteSync` 无上游分支态 + 发布按钮）、`web/src/assets/icons/ui/tag.svg`（本期唯一图标缺口，`plus.svg` 已存在）、`web/src/styles/changes.css` |
| **可观察行为** | 分支分组出现新建分支并置顶带「当前」徽标，提交历史 HEAD 跟着变；远程分区里的分支点「检出到本地」后从远程分区消失、出现在本地分区并成为当前；刚建的空/新分支信息条出现「发布分支」按钮，成功后按钮回到常规推送态且远程出现该分支 |
| **验证层级** | A 纯逻辑探针 + B UI 状态探针（人工） |
| **验证入口** | `npm run check` 退出码 0；`npm run build` 退出码 0；临时探针 `node %TEMP%\pm-git-probe.js` 首行 `PASS`/`FAIL` + 失败项 |
| **反事实要求** | n/a（新行为，无旧实现可对照） |
| **不够格的情形** | 只通过 `npm run build` 不算通过；探针里 `createBranch` 后 `branch()` 仍返回旧名、`pushSetUpstream` 后 `hasUpstream` 仍为 false、重复建同名分支没抛 409 `branch_exists`，均视为失败 |
| **依赖** | 无 |

**错误码约定**（沿用现有分类，不新增顶层语义）：`bad_branch` 400、`branch_exists` 409、`branch_not_found` 404、`no_head` 409、`dirty_worktree` 409（起点与脏文件冲突）、`checkout_failed` 409 / 504、`bad_remote` 400、`remote_not_found` 404、`not_current_branch` 409、`push_rejected` / `push_auth` / `push_failed` 409、`push_timeout` 504。

**实现要点**：
- `createBranch` 不做脏工作区拦截（与「不 stash」口径一致，git 会把改动带走）；起点必须是已存在的本地分支或远程分支，否则 404；起点等于 HEAD 之外且与脏文件冲突时，如实把 git 的 `.stderr` 转成 409 `dirty_worktree`（与 `checkoutBranch` / `pullFastForward` 同一码）。
- 只传 `remote` 不传 `base` 直接 400：静默退化成「从 HEAD 建分支」会让用户以为检出了远程分支。
- 建分支不加 `--no-track`：从远程检出必须建立跟踪；从本地分支创建时显式 `--no-track`，避免 `branch.autoSetupMerge` 把新分支挂到 `origin/<同名>` 上造成误跟踪。
- `pushSetUpstream` 只接受 `git remote` 名单里的远程名（复用 `assertRemoteName` + 名单命中），永不带 `--force`；`branch` 必须等于当前 HEAD 所在分支（`-u` 对非检出分支不生效，会骗人）；成功后走 `recheck(p)`，让侧栏落后数不必等下一轮巡检。
- 前端创建 / 检出 / 发布共用一把锁（新建 `gitBranchCreating`），与 `gitBranchSwitching` / `gitBranchDeleting` 互斥；成功后与 `switchBranch` 同一套联动：清 `gitCommitFiles`、`gitBranchCommits`、`sel`、`content`，`loadGit(background)` + `loadGitSummary()`。
- `RemoteSync` 的无上游分支态判定：`remote.isRepo && !remote.hasUpstream`；单远程走两步确认（第一下变蓝）；多远程点开菜单选远程，菜单选择即确认（再点一次会因为已经选定而变成发布，避免两次点击串味），菜单项文案写明会建远程分支并建立跟踪。

### 2. tag 徽标与按版本查看

| 属性 | 值 |
|------|-----|
| **目标** | ① 提交行与提交详情把 tag 从「分支引用」里拆出来，用独立徽标显示；② 点徽标进入「按该 tag 查看」筛选态，提交历史改为该 tag 可达的历史，标题行给筛选条与清除 |
| **涉及文件** | `electron/services/git.js`（`parseCommit` 增 `tags` 派生字段、`commits` 支持 `ref`、`assertTagName` + `refs/tags` 存在性校验）、`electron/services/domain/changes.js`（`gitCommits` 透传 `ref`）、`web/src/api.js`、`web/src/hooks/useGit.js`（筛选态 `gitTagFilter`、`loadMoreGit` 带 ref、切项目/切分支清除）、`web/src/GitPanel.jsx`（`CommitNode` 徽标 + `CommitTagMenu`、提交历史标题行筛选条）、`web/src/styles/changes.css`、`web/src/assets/icons/ui/tag.svg` |
| **可观察行为** | 打了 tag 的提交行出现琥珀色 tag 徽标（多个时最多 2 个 + `+N`，title 给全量）；点 `v1.5.0` 徽标后提交历史第一条就是该 tag 指向的提交，标题行出现「tag v1.5.0 ×」，远程独有提交区块隐藏；点 `×`、切项目或切分支后回到当前分支历史 |
| **验证层级** | A 纯逻辑探针（`commits({ref})` 与 `tags` 派生）+ B UI 状态探针（人工） |
| **验证入口** | 同变更集 1 的统一入口；探针对 temp 仓库打 `v1` 后断言 `commits({ref:'v1'})` 首条 sha 等于该 tag 指向的 sha、`tags` 含 `v1`；传不存在的 tag 应抛 `tag_not_found` |
| **反事实要求** | n/a |
| **不够格的情形** | 徽标渲染出来但点开后列表为空或仍是当前分支历史 → 失败（说明 ref 没透传）；`parseCommit` 改动后 `refs` 顺序或内容变化导致既有分支徽标消失 → 失败 |
| **依赖** | 无（变更集 3 依赖本集） |

**实现要点**：
- 只增不改：`refs` 保持原样（现有 `CommitNode` 的 `refs[0]` 与 `remoteUpstream` 匹配逻辑不动），新增 `tags` 数组（去掉 `tag: ` 前缀）；`parseCommit` 是四条日志格式共用的，改动必须对无 tag 的仓库完全无感。
- 筛选走 `git log <tag> -n <limit> --skip=<skip> -- <prefix>`，与现有列表同一套 numstat 缓存（key 已含 prefix + sha，天然复用）；`hasMore` 口径不变。
- 筛选态下隐藏「远程在此」区块与远程提交，避免两种口径混在一起；标题行计数改为已加载条数。
- 筛选条点击区域只包 `×`，徽标本身不承担「清除」职责。

### 3. 界面创建 / 删除 tag

| 属性 | 值 |
|------|-----|
| **目标** | ① 提交详情头部「打标签」→ 就地输入 tag 名 → `git tag <name> <sha>`，只落本地；② 详情里的标签徽标内嵌 `×` → 两步确认条，可勾选「同时删除远程标签」（默认不勾，勾选后先删本地再删远程） |
| **涉及文件** | `electron/services/git.js`（`requireTag` / `createTag` / `deleteTag` / `deleteRemoteTag`）、`electron/services/domain/changes.js`（三个对应方法）、`web/src/api.js`、`web/src/hooks/useGit.js`（`createTag` / `deleteTag` 与选中对象的 tags 同步）、`web/src/ChangeDiff.jsx`（`CommitDetail` 头部输入区与标签区）、`web/src/styles/changes.css` |
| **可观察行为** | 在提交详情输入 `v1.5.1` 并确认后，该提交行与详情里的标签区立刻出现 `v1.5.1`（无需手动刷新）；点标签 × 进入确认条，确认后本地标签消失、`git tag` 输出不再包含它；勾选「同时删除远程标签」并确认后，本地与远程都不再有该标签 |
| **验证层级** | A 纯逻辑探针 + D 用户人工验收（文案与两步确认手感） |
| **验证入口** | 同变更集 1 的统一入口；探针断言 `createTag` 后 `commits()` 的首条 tags 含新名、重复创建抛 `tag_exists`、`deleteTag` 后消失、`deleteRemoteTag` 后裸仓库 `git tag` 不再含该名、远程已无该标签时再删抛 `tag_not_found` |
| **反事实要求** | n/a |
| **不够格的情形** | 创建成功但提交列表未刷新（用户以为没生效）→ 失败；以 `v` 开头时没有任何提示 → 失败；勾选「同时删除远程」后本地标签仍在 → 失败；删除远程标签不需要二次确认 → 失败 |
| **依赖** | 变更集 2（徽标与标签区载体） |

**实现要点**：
- 名称校验复用 `assertBranchName` 同一套 ref 规则，错误码单独给 `bad_tag`（界面上提示落在标签输入框而不是分支弹窗）。
- `tag_exists` 由 `show-ref --verify refs/tags/<name>` 前置判定，不靠解析 `git tag` 的 stderr；打标签前用 `cat-file -e <sha>^{commit}` 确认对象仍是提交。
- 创建后不重载整页：`loadGit(background)` 局部刷新提交列表，同时把 `sel.tags` 就地补上，右面板标签区立刻可见；`statCache` 无需失效（key 是 sha）。
- 「同时删除」= 先本地后远程：本地不存在（只在远程有）不算错，继续删远程；远程失败时错误信息带上「本地标签已删除，但远程删除失败」，不让人误以为白点一次。
- 远程删除判定要覆盖两种真实返回：GitHub 的 `remote ref does not exist`，与本地 / 部分服务器的 `remote: warning: deleting a non-existent ref`（退出码 0），两者都算 `tag_not_found`。
- `v` 前缀提示只判定首字符（`/^v\d/`），文案说明「本次只创建本地标签，不会触发流水线」。

## 交付物补充

- 本文件为任务规划；实现完成后把结论收敛进 `doc/changes-and-git-sync.md`：第 1 节「不做」清单移除「新建分支」、补「tag 只建本地不自动推送」；决策表补分支创建 / 检出 / 首次推送 / tag 四行；第 6 节候选划掉已完成项。
- 「从该提交新建分支」与「提交回滚（revert）」留在第 6 节候选，本次不实现。

## Complements

### 1. 分支创建、远程检出与首次推送
- **状态**：✅ 已完成
- **变更文件**：`electron/services/git.js`（`createBranch` / `pushSetUpstream`）、`electron/services/domain/changes.js`（`gitBranchCreate` / `gitPushUpstream`）、`web/src/api.js`、`web/src/hooks/useGit.js`（`createBranch` / `publishBranch` / `gitBranchCreating` 锁）、`web/src/GitPanel.jsx`（标题行 `+`、远程行「检出」、右键「检出到本地」）、`web/src/ChangeDiff.jsx`（`BranchDetail` 检出主按钮）、`web/src/ChangesPage.jsx`（`RemoteSync` 发布态）、`web/src/components/BranchCreateModal.jsx`、`web/src/components/AppModals.jsx`、`web/src/App.jsx`、`web/src/components/RightPanel.jsx`、`web/src/styles/changes.css`
- **验证证据**：`verify-summary.txt` → `LOGIC: PASS (probe 31 项断言全过…远程检出与跟踪、push -u 建上游…)`；`verify-full.log` → `PASS (0 失败)`
- **反事实对照**：n/a（新行为）
- **审查方式**：独立审查（第二轮 PASS）
- **已知妥协**：多远程发布用「菜单选择即确认」，未再要第二次点击 ｜ 触发条件：用户反馈误发布时补确认态；`pushSetUpstream` 只允许发布当前分支，非当前分支的发布需求目前不成立
- **完成时间**：2026-12-18 16:20

### 2. tag 徽标与按版本查看
- **状态**：✅ 已完成
- **变更文件**：`electron/services/git.js`（`splitRefs` / `parseCommit.tags` / `requireTag` / `commits({ref})`）、`electron/services/domain/changes.js`（`gitCommits` 透传 ref）、`web/src/api.js`、`web/src/hooks/useGit.js`（`gitTagView` / `tagSeq` / `openTagView` / `closeTagView` / `loadMoreTagView`）、`web/src/GitPanel.jsx`（`CommitNode` 徽标与筛选条）、`web/src/styles/changes.css`、`web/src/assets/icons/ui/tag.svg`
- **验证证据**：`verify-summary.txt` → `LOGIC: PASS (…tag 派生与按 tag 查看…)`；probe 断言「按 tag 查看首条=该 tag 指向的提交」「refs 仍保留原样」
- **反事实对照**：n/a
- **审查方式**：独立审查（第二轮 PASS）
- **已知妥协**：右面板 `sel.tags` 只在创建 / 删除时就地同步，外部（终端）新增标签要等重新点开该提交 ｜ 触发条件：用户反馈标签不同步时改从 `commitFiles` 一并返回
- **完成时间**：2026-12-18 16:20

### 3. 界面创建 / 删除 tag
- **状态**：✅ 已完成
- **变更文件**：`electron/services/git.js`（`createTag` / `deleteTag` / `deleteRemoteTag`）、`electron/services/domain/changes.js`（`gitTagCreate` / `gitTagDelete`，本集修复「同时删除」只删远程）、`web/src/api.js`、`web/src/hooks/useGit.js`（`createTag` / `deleteTag` 与失败后刷新）、`web/src/ChangeDiff.jsx`（`CommitDetail` 打标签输入与确认条）、`web/src/styles/changes.css`
- **验证证据**：`verify-summary.txt` → `LOGIC: PASS (…tag 创建/重复/非法/悬空提交、本地与远程删除、远程缺失识别…)`；`REVIEW: PASS`
- **反事实对照**：n/a
- **审查方式**：独立审查（第一轮 FAIL：勾选「同时删除远程」只删远程 → 改为先本地后远程；第二轮 PASS）
- **已知妥协**：界面只创建轻量标签（不支持附注标签 / 签名） ｜ 触发条件：需要写发布说明时补 `-a -m` 表单
- **完成时间**：2026-12-18 16:20

### 收口
- 最终构建：`npm run check`、`npm run build`、`node %TEMP%\pm-git-probe.js` 均退出码 0（详见 `target/review/git-branch-and-tags/`）。
- 文档收敛：结论已并入 `doc/changes-and-git-sync.md`（第 1 节写操作与「不做」清单、决策表新增分支创建 / 发布 / tag 四行、第 6 节候选划项）。
- 本次不做（留候选）：「从该提交新建分支」、提交回滚（revert）、重命名分支。
