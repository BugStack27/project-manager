---
date: 2026-11-25
description: 截图工具化成项目级 skill：注入虚构数据、无头 Chromium 按真实前端逐页截图，产物落 doc/screenshots 与 .screenshots
status: accepted
---

# 应用截图（app-screenshots）— 决策记录

> 状态：✅ 已验收（2026-11-25）

## 1. 目标与范围

把「截一套图」固化成可重跑的项目级 skill。入口 `.agent/skills/app-screenshots/SKILL.md`（说「截一套图」即触发），场景步骤与选择器见同目录 `references/shot-plan.md`；`--suite readme`（默认）出 `doc/screenshots/` 九张整窗图，`--suite note` 出 `.screenshots/note/` 七张局部特写。默认亮色、1280×860、2x 导出，`--theme dark` 与 `--width` / `--height` 可覆盖。

## 2. 关键决策

- **数据**：全部虚构且刻意收敛（10 个可见项目、约 39 条需求、16 条命令、2 个有改动项目），不读本机 `db.json`；认领人只用主流 Agent 名字（Cursor / Claude Code / Work Buddy / Copilot Agent），只剩 id 的旧记录映射成 Qoder；左栏状态灯按「谁真的需要你动手」点亮，橙点只留给有未提交改动或未拉取提交的项目，候选池角标与「AI 停」各只出现一两次。
- **驱动**：复用真实前端构建并注入 `window.pm` 演示桥，用 Playwright 缓存里的 Chromium 经 CDP 操作截图，不新增 npm 依赖。

## 3. 交付物

- 全部在 `.agent/skills/app-screenshots/` 下：`SKILL.md`（入口与参数）、`references/shot-plan.md`（场景与选择器）、`scripts/capture.cjs`（构建 / 服务 / CDP / 截图）、`scripts/gen-mock.cjs`（虚构数据合成）、`assets/mock-base.js`（演示桥底座）。

## 4. 关键修正与教训

- **构建产物是 ES module** → `file://` 打不开，必须起本地 HTTP；菜单要点击展开（`.pmenu-parent` / `.datapop-item`），用悬停会被项目悬停卡弄花截图。
- **提问卡片是 sticky** → 切需求后先复位 `rpanel-body.scrollTop` 再定位，否则截到半张卡片；时间线必须按当前需求生成，固定输出会串台。
- **目录悬停走 `projectDir`**（不是 `fileSnippet`），mock 需补 `{entries,total,truncated}`；SVG 预览的 `gitDiff.diff` 必须是字符串，数组会让 `DiffText` 抛 `split is not a function` 整屏报错。
- **日期按运行时刻生成** → 隔几天重截仍是「今天 / 昨天」；想让某行安静就清空该项目的 `changes`、去掉 `behindMap` 条目。
