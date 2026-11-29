---
date: 2026-11-23
description: 需求与提交关联——提交成功后把新提交的 hash 自动记到需求上，需求详情列出关联提交并可跳转查看当时的改动
status: accepted
---

# 关联需求与提交 — 决策记录

> 状态：✅ 已验收（2026-11-23）

## 1. 目标与范围

把「需求」和「提交」连起来：带着需求上下文发生的提交，成功后自动把新提交 hash 记到该需求上；需求详情列出关联提交并可跳到当时的 diff。

- 做：三条提交路径（修改记录页提交弹窗、验收时「提交并推送」、手机端验收自动提交）自动关联；需求详情「关联提交」区 + 「查看改动」跳转。
- 不做：不做反向（从提交找需求）的独立入口；不为「只推送已有提交」补记 hash。

## 2. 关键决策

| 决策点 | 结论 | 理由 |
|---|---|---|
| 无新提交只推送时是否记 HEAD | 不记，只记本次真正产生的提交 | 记 HEAD 会把无关提交挂到需求上 |
| 记录形态 | `requirement.commits` 列表（sha / shortSha / subject / at），按 sha 去重、倒序、上限 20 | 同一需求可能多轮交付 |
| 关联失败是否影响提交 | 只记日志，不影响提交结果 | 关联是附属动作，不能因为写库失败让提交报错 |
| `updatedAt` | 不移动 | 关联不是需求内容变更，不应把需求顶到列表最前 |
| 跳转方式 | `gotoProject(project, 'changes', { commitSha })` 打开修改记录并选中该提交 | 复用既有深链，不新开页面 |

## 3. 交付物

| 文件 | 职责 |
|---|---|
| `electron/services/domain/requirements.js` | `linkRequirementCommit({ rid, projectId, sha, subject })`：校验 sha 形状与需求归属、按 sha 去重、倒序上限 20；审计 `requirement.commit_linked` |
| `electron/services/domain/views.js` | `reqView.commits` 下发 |
| `electron/services/changes.js`（`gitCommit`） | 接受可选 `requirementId`，拿到 sha 后调关联（失败只记日志） |
| `web/src/components/RequirementDetail.jsx`、`web/src/styles/panel.css` | 「关联提交」区（短 hash / 说明 / 时间 / 查看改动），无提交时不占位 |
| 桌面端提交弹窗、验收入口、`electron/services/domain/mobile.js` | 三条路径把需求 id 传进 `gitCommit` |

## 4. 关键修正与教训

- **需求归属要校验** → 跨项目关联必须 400 `bad_project`，否则需求会挂上别的项目的提交。
- **`nothing_to_commit` 不写** → 提交没产生新 sha 时关联逻辑不应被调用，判据在 `gitCommit` 的返回值上。

## 5. 已知边界

- 每需求最多 20 条，超出丢最早；改 hash（rebase / amend）后旧记录不会自动失效。
- 只有经这三条路径的提交才关联，命令行手工提交不会。

## 6. 后续候选

- 需要时按 sha 反查需求，在修改记录页显示「这条提交属于哪个需求」。
