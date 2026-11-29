---
date: 2026-11-23
description: 技术栈识别兜底扫一级子目录，并把 Go / Rust / Python / Docker 纳入技术栈
status: accepted
---

# 识别子目录的技术栈 — 决策记录

> 状态：✅ 已验收（2026-11-23）

## 1. 目标与范围

多模块仓库把构建标记放在一级模块里（如 `web/package.json`）时，项目根目录一个技术栈都认不出来，`stacks` 为空、角标与工具提示空白。

- 做：根目录认不出任何技术栈时兜底扫一级子目录（最多一层）；技术栈集合补 Go / Rust / Python / Docker。
- 不做：`kind`（主图标）与启动命令推荐（`detect`）的子目录扫描；不递归第二层；不读子目录构建文件内容。

## 2. 关键决策

| 决策点 | 结论 | 理由 |
|---|---|---|
| 子目录是兜底还是合并 | 兜底：根目录命中后不再往下看 | 避免根目录已有结论时被模块噪声覆盖 |
| 命令推荐是否也扫子目录 | 不扫，只扩技术栈角标 / tooltip | 命令推荐按项目整体跑，模块级命令由用户自建 |
| 子目录判定深度 | 只看特征文件 / 源码目录是否存在，不读 `package.json` / `pom.xml` 内容 | 防止过度分析；缓存只需目录 mtime |
| 新增类型图标 | 自绘简化标记（品牌色 + 简单几何），不复制官方 logo | 避免品牌资源授权与体积 |
| 跳过目录 | 依赖 / 产物 / 版本库目录（`node_modules`、`dist`、`build`、`target`、`out`、`bin`、`obj`、`vendor`、`coverage`、`venv`、`__pycache__`、所有 `.` 开头目录），最多 30 个一级目录 | 扫描成本与误判两头控 |

## 3. 交付物

| 文件 | 职责 |
|---|---|
| `electron/services/project-detect.js` | `buildStackIds(dir)` / `languageIdsIn(dir)` 抽出共用；`detectProfile` 在根目录空栈时扫一级子目录；`PROFILE_CACHE` 增加 `subSig`（候选目录名 + 目录 mtime） |
| `web/src/constants.js` | `PROJECT_STACK_LABELS` 补四个新类型文案 |
| `web/src/assets/icons/brand/*.svg`、`web/src/icons.jsx` | 四个新图标注册 |
| `web/src/ui.jsx` | `STACK_ICONS` / `STACK_ORDER` 注册（语言在 npm 前，Docker 最后） |
| `doc/projects.md` | 识别口径与已知边界同步 |

## 4. 关键修正与教训

- **缓存失效条件要独立** → 只有根目录空栈的项目才在 5 秒轮询里多一次 `readdir`，并把候选目录名与目录 mtime 一起进缓存签名；新增 / 改名一级目录后能重新识别。
- **服务端改动需重启主进程才生效** → 沿用 `doc/projects.md`「运行期改动」的教训，验证前先重启。

## 5. 已知边界

- 第二层及更深的模块不参与识别。
- 需要读内容或根上下文的类型（electron / spring-boot / javafx / intellij）仍只在根目录判定。
- 子目录只影响技术栈角标，不影响主图标与命令推荐。

## 6. 后续候选

- 需要时把「模块级启动命令」做成子目录探测后的推荐项。
