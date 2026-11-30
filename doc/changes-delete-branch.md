---
date: 2026-11-30
description: 修改记录页「分支」支持删除：本地分支安全删 / 强删、远程分支单独删；入口为分支行右键菜单与右面板分支详情
status: accepted
---

# 删除分支 — 决策记录

> 状态：✅ 已验收（2026-11-30）

## 1. 目标与范围

「分支」分组原来只能看和切换，清理只能去终端。本次补删除：本地分支走 `git branch -d`（未合并则二次确认后 `-D`），远程分支走 `git push <remote> --delete`，两者是各自独立的一次操作。

不做：本地与远程联动删除、批量删除、远程 `--force`、绕过 protected branch、重命名分支。

## 2. 关键决策

| 决策点 | 结论 | 理由 |
|---|---|---|
| 入口 | 分支行右键菜单 + 右面板分支详情「删除」区 | 中区不常驻按钮（与切换一致）；右键是清理时的自然动作，详情页能先看清元信息 |
| 两步确认 | 两处都是第一下变红、4 秒内第二下才发请求 | 删除不可逆，与「撤销改动」「删除文件」同一口径 |
| 本地删什么 | 非当前分支；`merged` 决定提交时用 `-d` 还是 `-D` | 安全删兜住误删；强删必须过用户第二下 |
| `not_merged` | 只作 `merged` 缓存过期的兜底：后端 `-d` 被拒即返回，前端重拉清单校准后再点就变 `-D` | `merged` 按当前 HEAD 算，期间可能在终端提交 / 回退 |
| 远程入口差异 | 右键只对「仅远程」分组给；详情页额外对「上游即同名分支」且非 `gone` 的本地分支给 | 清已合入主干的特性分支时常停在本地那条的详情里；限制同名避免 `feat` 跟踪 `origin/main` 时误删主干 |
| 当前分支 | 右键项 `aria-disabled` + 原因；详情页直接不渲染按钮、只留一句说明 | git 也会拒，但报错是「无法删除被检出的分支」，不如给一句能照做的话 |
| 名称归一 | 删除前用 `for-each-ref refs/heads` 换成规范名，Windows / macOS 大小写不敏感匹配 | `git branch -d MAIN` 能删掉 `main`，且绕过 git 自带的当前分支 / worktree 保护 |
| 并发 | 前端全局单锁：任一分支在删，所有删除入口禁用 | 否则点击被静默丢弃，表现为「点了没反应」 |
| 本机描述记录 | 删除分支不删 `db.branchNotes` 里那条 | 同名分支重建时自动复用，与既有口径一致 |
| 派发联动 | 不唤醒 `/next`；远程删除成功后 `recheck(p)` 校准巡检缓存 | 删分支不改工作区脏净；远程删除会让上游变 `gone`，落后数得跟着变 |
| 清单字段 | 远程项补 `remote`（远程名），由 `git remote` 名单最长前缀匹配 | 前端按第一个斜杠切，`foo/bar` 这类远程名会切错 |
| 错误码 | 400 `bad_branch` / `bad_remote`；404 `branch_not_found` / `remote_not_found`；409 `current_branch` / `not_merged` / `auth_failed` / `delete_failed`；504 远程 `delete_timeout`（本地超时复用 `delete_failed` + 504） | 每种失败对应不同修复动作：切换、确认强删、去登录、刷新清单 |

## 3. 交付物

| 文件（相对路径） | 职责 |
|---|---|
| `electron/services/git.js` | `deleteBranch`（`-d` / `-D`）、`deleteRemoteBranch`（`push --delete`）、`assertRemoteName`、`remoteNames`、`resolveLocalRef`、`matchRemote`、`branchMergedSomewhere`；`branches()` 下发 `remote`；`AUTH_RE` 覆盖 GCM 关交互的文案 |
| `electron/services/domain/changes.js` | `gitDeleteBranch` / `gitDeleteRemoteBranch`；远程删除后 `recheck(p)`，鉴权失败落巡检缓存 |
| `web/src/api.js` | 两个通道调用 |
| `web/src/hooks/useGit.js` | `gitBranchDeleting` 单锁 + `deleteBranch` / `deleteRemoteBranch`；成功后清选中与分支提交缓存并重载快照、角标；`not_merged` 时重拉清单 |
| `web/src/GitPanel.jsx` | `BranchContextMenu`：右键菜单、两步确认、当前分支 `aria-disabled`、删除中 spinner |
| `web/src/ChangeDiff.jsx` | `BranchDetail` 删除区：`armed`（两步确认）与 `firing`（转圈）两态、远程入口的同名上游判定 |
| `web/src/App.jsx`、`web/src/components/RightPanel.jsx`、`web/src/styles/changes.css` | 接线；`.bdanger` 与 `[aria-disabled]` 样式 |
| `doc/changes-and-git-sync.md`、`README.md` | 修改记录决策补删除章节；功能清单补一句 |

## 4. 关键修正与教训

- **大小写变体绕过保护**：`git branch -d MAIN` 会删掉 `main`，且 git 不认为它是「被检出的分支」，当前分支判断与 worktree 保护一起失效 → 删除路径必须先换成规范名，后续命令与判断都用规范名。
- **GCM 关交互后的鉴权报错不被识别**：`Cannot prompt because user interactivity has been disabled` / `unable to get password from user` 不在原 `AUTH_RE` 里，无凭据会被误报成普通失败、顶部「需要登录」提示也不亮 → 补进共用的鉴权正则。
- **远程名可以含 `/`**：前端按第一个斜杠切会把 `foo/bar` 切成 `foo` + `bar/...` → 后端用 `git remote` 名单最长前缀匹配；删除时还会把切错的前缀拼回去。
- **`not fully merged` 依赖英文文案**：本地化 git 可能对不上 → 文案认不出时用 `merge-base --is-ancestor`（HEAD 与 `@{u}`）反查一次兜底。
- **删除是全局单锁**：只按本分支判禁用，会让点击被 `if (busy) return` 静默吞掉 → 可用性跟全局忙闲走。
- **转圈标志不能复用 `armed`**：点确认时会立刻清 `armed`，转圈条件永不成立 → 单独的 `firing` 状态，以 `deleting` 回落收尾；给 1.5s 宽限只为识别「请求被锁挡掉」，不能短于 60s 网络超时。
- **同节点 `stopPropagation` 拦不住全局 Esc**：菜单与 App 的 Esc 都注册在 window 上，冒泡阶段互相无效 → 菜单用捕获阶段 + `stopImmediatePropagation`，按 Esc 只关菜单、不收起右抽屉。
- **`aria-disabled` 优于 `disabled`**：禁用的按钮在 Chromium 里收不到鼠标事件，`title` 就永远看不到。

## 5. 已知边界

- 右键菜单的远程删除只对「仅远程」分组开放；清本地分支的上游要走详情页。
- 删除后不自动 `fetch --prune` 其它远程，远程分组靠重新加载刷新。
- 远程删除最长 60s（`NET_TIMEOUT`）；超时/失败不改本地任何 ref。
- 本机描述记录保留，同名重建复用，跨机器不同步。
- 未合并提交数不显示（需要按分支跑 `rev-list`），文案只写「会丢失未合并提交」。

## 6. 后续候选

- 批量清理已合并分支。
- 删除远程分支后自动 `fetch --prune`。
- 分支详情显示「未合并提交 N 个」。
