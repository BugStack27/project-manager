---
date: 2026-11-23
description: 文件引用支持文件夹：@ 候选补全能选目录，悬停目录显示一级条目清单
status: accepted
---

# 文件引用支持文件夹 — 决策记录

> 状态：✅ 已验收（2026-11-23）

## 1. 目标与范围

`@{file:相对路径}` 本来就能解析目录（`refs.js#resolveFileRefs` 回 `directory` + `absPath`，清单标「目录」，点击用资源管理器打开），缺的是入口与预览：输入 `@` 时候选里只有文件、选不到目录；悬停目录 chip 只有一句原生提示。

- 做：候选面板能选目录；悬停目录出信息卡，列一级条目（名称 / 类型 / 大小）。
- 不做：新增 `@{dir:…}` 语法、两级目录树、递归内容预览、目录内搜索、给 agent 扩载荷。

## 2. 关键决策

| 决策点 | 结论 | 理由 |
|---|---|---|
| 「引用文件夹」做到哪一步 | 候选面板 + 悬停一级条目预览 | 需求两次回答不一致，以追问后的合并口径为准 |
| 目录候选从哪来 | 从已收集的文件路径反推父目录 | git 模式天然尊重 `.gitignore`，无需再走一次遍历 |
| 目录清单缓存 | 出卡时读一次，不缓存 | 目录会变，缓存会说旧话（与文件内容窗同一纪律） |
| agent 侧是否给目录条目 | 不给，`fileRefs` 仍只带 `directory` 标记 | 扩载荷会拖慢 `/next`，agent 按 `absPath` 自己读 |
| 点击目录 chip | 维持 `shell.openPath` 打开文件夹 | 与文件 chip 的「打开」语义一致 |
| 条目上限 | 一级条目 200 条并标 `truncated`，候选与文件共用 4000 项上限 | 大仓库下如实截断，不静默丢数据 |

## 3. 交付物

| 文件 | 职责 |
|---|---|
| `electron/services/files.js` | `list` 返回 `{path, directory}`（git 模式 `ancestorsOf` 反推父目录，walk 模式收下目录项，`DENY_RE` / 4000 上限不变）；新增 `readDir` 读一级条目（目录在前、名称升序、跳过 `SKIP_DIRS`、限 200） |
| `electron/services/domain/system.js` | 新增 `projectDir`：与 `fileSnippet` / `revealFile` 同一套路径校验（越界 400、密钥目录 403、不存在 404、非目录 400） |
| `web/src/api.js` | `projectDir` 通道 |
| `web/src/lib/req-refs.js` | `fileCandidates` 识别 `directory`，同分与空查询时目录在前 |
| `web/src/components/ProjectRefInput.jsx` | 目录行「目录」角标，分组标题与底部提示同步 |
| `web/src/components/HoverCardLayer.jsx`、`FileHoverCard.jsx`、`web/src/styles/sidebar.css` | 目录 chip 出卡分支、一级条目渲染、`.fhover-dir*` 样式 |
| `doc/requirements-and-agent.md`、`README.md`、`web/claim-test.html` | 口径同步与演示数据补目录引用 |

## 4. 关键修正与教训

- **目录项的 `exists` 判定** → 引用清单里目录曾被当失效处理，口径改为「目录不判失效」，只按 `exists` 判断真实缺失。
- **悬停卡要能接鼠标** → 目录卡与文件卡共用 `HoverCardLayer` 的延时收起逻辑，新增分支不要再自建点击层。

## 5. 已知边界

- git 模式下空目录不出现（没有文件可反推）；walk 模式会包含空目录。
- 不做两级目录树、递归预览、目录内搜索。
- Windows 路径分隔符统一按 `/` 返回，与 `projectFiles` 一致。

## 6. 后续候选

- 需要时给目录候选取 `SKIP_DIRS` 之外的自定义忽略规则。
