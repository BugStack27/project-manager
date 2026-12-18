---
date: 2026-11-11
description: 三栏壳层与导航契约：栏宽收起与尺寸记忆、中区扁平化、五页共用状态栏、视图页签与返回、侧栏排序与设置浮层、滚动条自动隐藏
status: accepted
---

# 壳层与导航 — 决策记录

> 状态：✅ 已验收（2026-10-21 ~ 2026-11-11）

## 1. 目标与范围
三栏壳层（左栏导航与项目 / 中区内容 / 右面板上下文）是所有页面的共同容器，本篇只约定壳层与导航层。
- **做**：三栏宽度与收起、尺寸记忆、中区扁平化、五页共用状态栏、项目内视图页签与返回导航、侧栏排序与「设置与数据」浮层、前端源码分模块、全局滚动条自动隐藏。
- **不做**：页面内部内容与数据模型、右面板与弹窗的卡片样式（保持浮层语义）、CSS Modules 迁移、effect 时序重排、组件级单元测试（拖拽换算纯函数除外）。

## 2. 关键决策
| 决策点 | 结论 | 理由 |
|---|---|---|
| 三栏宽度与收起 | 左栏收起成约 48px 图标窄栏（`RAIL_W`），只隐藏品牌文字、保留 logo，导航与项目项补 `title`；`localStorage.pm.ui.layout` 存 `{leftW,leftCollapsed,rightW,rightCollapsed}`，左 180–360、右 380–720（再按视口 60% 夹、最多 720），抽屉不挤压中区、窄屏不默认收起，旧存档右宽 < 380 视为挤压时代数据并复位收起态；选中态 `{kind, sha, path}` 单一来源存 App，`kind` 取 `working` / `commit-info` | 保留导航可点性；刷新后保持，但不存展开态与选中态；中区列表与右面板高亮同源 |
| 右面板 | 覆盖式抽屉，内容随页面变化（需求详情 / 运行日志 / 提交说明与改动）；点内容、进启动台或深链就地展开，关闭用内容首行 ×、Esc 或点抽屉外，状态栏不放面板开关（2026-11-11 移除 chevron）；换内容的点击（列表行 / 日志 / 改动 / 深链 / 悬浮球）、弹窗与命令面板盖在上面的点击、拖拽松手合成的 click 均豁免收起 | 页面内容不感知面板宽度；开关与「点内容即展开」重复，豁免避免换内容先关再开地闪 |
| 中区扁平化与视觉基线 | 中区信息条、列表、diff、空态去卡片，右面板与弹窗保持卡片；`.wrap` 取消 `max-width` 与居中，内边距 `20px 16px 100px`；内容卡 / 面板卡 / 浮层卡统一收紧（控件圆角不动），中区背景提亮趋近纯白、左栏与右面板保持浅灰，描边与文字同步加深；状态色为「深色文字 + 同色浅底」，反馈用 hover 提亮 + 按钮 `scale(.98)` | 消除中区卡片孤岛；**亮色系是项目既定界面风格**，只收内容卡会不统一 |
| 状态栏 | App 渲染一条 44px 栏，位于中区滚动容器内、`.wrap` 之外；标题 13px / 600 + `PageBar` 的 `icon` 插槽（与左栏同套图标）+ 右侧全局动作（IDE）；页面级操作留在各自工具栏；需求中心 / 启动台 / 修改记录 / 总览 / 统计五页共用，统计页隐藏页签与 IDE 并自动收起右面板 | 跨页共用一处结构，页栏只放共用动作 |
| 角标与状态灯 | 侧栏导航只剩「总览」「统计」，总览显示全部项目未完成需求数；项目行三类灯（需求 / 未提交改动 / 运行中）点灯直达对应视图；候选池只挂**纯数字**角标（仅 > 0、折叠侧栏隐藏）且不点灯；未提交改动统计口径为未归档项目中「工作区脏」的项目数，首屏 + 每 30s 轮询 + 修改记录页手动刷新，不跟随 5s 项目轮询 | 灯表达「有没有事」（含待审核），角标只表达规模；每项目起一次 git 进程，开销高于项目列表 |
| 视图页签 | 项目内三视图用紧凑图标页签（三项合计约 270px），仅当前项展开名称、其余靠 tooltip 与 `aria-label`；计数恒显、灯只在有事时亮；当前项再点不重复导航；`cycleView` 为第 5 条快捷键动作，默认 Ctrl / ⌘ + Tab，可改键、可恢复、参与冲突校验，按 `VIEWS` 顺序循环 | 顶栏最省宽，不与 IDE 按钮抢空间；不新增硬编码监听 |
| 返回历史 | 元素 `{ page, pid }`，仅 page 变化入栈（返回本身不入栈），最多 50 条；`navStack` 非空才向 `PageBar` 传 `onBack`；`Alt+←` 由 `useShortcuts` 统一分发，输入控件 / 可编辑区 / 弹窗打开时不处理；恢复页面与项目，右面板选中项不恢复；目标项目已归档或删除时退回总览、清空历史并当场复位 `navBacking` | 「返回上一页」而非「返回上一个项目」；避免吞掉下一次正常入栈 |
| 项目分组 | 单归属：成员挂 `project.groupId`；`db.sidebarOrder` 是顶层混排序列 `[{groupId} | {projectId}]`，未分组项目与分组完全同级，分组可插在两个未分组项目之间；组头与项目行同一套渲染（描边文件夹图标 + 名称 + 计数 + 行尾 `···`），整行可拖改组序、可折叠；展开后成员整体缩进并由一条竖向导轨连回组头，独立项目保持原层级；新建走弹窗（名称 + 勾选项目一次落库）；组名忽略大小写唯一、≤20 字，最多 20 组；删除分组时组条目原地拆回成员项目条目；折叠状态存 `localStorage.pm.ui.groupCollapse`；已归档固定在底部、不参与分组；左栏收起成窄栏后隐藏新建项目 / 分组按钮 | 顶层是一条混排序列，避免「分组永远在未分组之上／之下」的额外规则；层级用缩进 + 导轨表达，不依赖颜色，窄栏与亮色风格下都成立；顺序数组只作提示，按当前项目与分组清洗后补齐 |
| 侧栏拖拽排序 | 项目行只有左侧头像可拖，分组头整行可拖；只重排未归档项目，收起态禁用；按分区内行纵向中点判落点、按组头中线判组序，拖回原位不发请求；`arrangeProjects({groups, ungrouped})` 一次写入组序 / 归属 / 组内顺序，分组数量或项目集合不符返回 409 `order_conflict`；不改 `updatedAt`、不写审计 | 排列不是项目内容变更，宁可拒绝也不覆盖并发变更；组序与归属同批落库，避免半截状态 |
| 「设置与数据」浮层 | 分组为数据 / 通知与集成 / 界面 / 关于；`position: fixed` 按触发按钮 rect 夹在视口内；点外部 / Esc / resize 关闭，侧栏收起时一并关闭；`available` / `downloaded` 时入口与「检查更新」行都显红点；`role="menu"` + `menuitem`，触发按钮 `aria-haspopup` / `aria-expanded` | 放进滚动容器会被裁切；展开面板会把项目列表挤上去 |
| 前端源码结构 | 只做物理搬移、行为零变化；按角色建 `components/`、`lib/`、`styles/`，页面级文件平铺；每域一个样式文件，`index.css` 只放 `@import`、`responsive.css` 必须最后引入；图标与常量直接改 import 来源、不留兼容 re-export；`RightPanel` 迁移保留 `key`；抽 `useProjects` / `useUpdater` 后 effect 时序与轮询必须零变化 | 避免两个真源；抽 hook 会打散既有 effect 顺序契约 |
| 滚动条自动隐藏 | 捕获阶段的 `document` scroll 监听给滚动目标挂 `.scrolling`，停手 800ms 摘除、幂等安装；thumb 默认透明、显隐瞬间切换（原生 thumb 不吃 `transition`）；保留 6px 透明轨道槽，显隐不改变内容宽度；日志区沿用更淡一档，暗色补丁只写 `theme-dark.css` | 全局统一 macOS 观感，成本与观感最均衡 |

## 3. 交付物
| 文件（相对路径） | 职责 |
|---|---|
| `web/src/layout.js` / `web/src/Sidebar.jsx` | `useLayout` / `clampW` / `RAIL_W` / `startDrag`（`pm.ui.layout` 读写、pointer capture 拖拽）；左栏宽度与收起、窄栏图标与 `title`、导航与项目行状态灯、候选池角标、分组头（折叠 / 重命名 / 删除）与跨组拖拽、`···` 悬浮菜单、拖拽排序、「设置与数据」浮层与更新红点 |
| `web/src/App.jsx` / `web/src/ui.jsx` | 三栏组装与拖拽接线、状态栏渲染与按页按钮分发、`onBack` / `cycleView` 接线、`gitSummary` 拉取；`PageBar`（`icon` 插槽、可选 `onBack` 与返回按钮）、`PanelIcon` / `Modal` / `Toast` / `ContextBar` / `Empty` |
| `web/src/components/PageMenu.jsx` / `hooks/useNavigation.js` | 紧凑视图页签与 `countOf`（计数与灯的口径）；`navStack` / `goBack` / `navBacking` 守卫与项目失效退回总览 |
| `web/src/hooks/useProjects.js` / `useUpdater.js` / `lib/`（`page-meta` / `paths` / `log-target` / `git-view` / `constants` / `icons` / `format` / `project-groups`） | 项目列表与排序 / 分组状态与排列动作 / 归档恢复删除联动、版本与更新动作；页面元信息、路径判等、默认日志目标、筛选与 diff 可用性、状态常量与格式化、分组切段与排列载荷 |
| `web/src/lib/shortcuts.js` / `hooks/useShortcuts.js` / `styles/index.css` 及 17 个域文件 | `back` / `cycleView` 动作定义与统一分发；tokens / sidebar / shell / pagebar / controls / context / requirements / launch / empty / modal / scroll / panel / changes / overview / responsive / warnbar / evidence |
| `web/src/lib/scroll-reveal.js` / `styles/scroll.css` / `electron/services/domain/projects.js` / `system.js` | `installScrollReveal()` 与滚动条显隐；`arrangeProjects`（分组数量与未归档集合校验、不符 409、不改 `updatedAt`）、分组 CRUD 与 `revealProject` 定位项目目录 |

## 4. 关键修正与教训
- **构建通过不等于行为等价** → `vite build` 不报错但首屏 `ReferenceError`；迁出符号必须逐项运行期冒烟。
- **CSS 层叠顺序是隐式契约** → `@import` 之前的规则会让后续 import 被丢弃；base 在前、媒体查询统一放最后一个 import，`index.css` 只允许 import 与注释；组件迁移漏掉 `key` 会让切换对象时草稿与滚动状态串。
- **整行拖拽破坏点击选中、拖到自身下半区不等于移动、浮层放进侧栏容器会被裁切** → 把手只留在头像上；插入位置按 `insertAt === from + 1` 扣掉自身；浮层 fixed 并夹在视口内、收起时一并关闭。
- **宽度内联值与残留常驻边框 / 固定宽度打架，收起时曾把 logo 一并隐藏** → 移除常驻边框改由分隔条画线，收起时只隐藏品牌文字并保留 logo。

## 5. 已知边界
- 拖拽调宽走 pointer 事件 + capture，浏览器自动化无法模拟，端到端拖拽未验证；状态栏 sticky 与配色观感由用户自测。
- 页签仅覆盖项目内三视图，不支持反向循环（Shift + Ctrl + Tab），宽度随当前项伸缩带来轻微跳动（已接受）；返回历史仅存内存，重启 / 刷新清空，只记页面切换。
- 侧栏排序不支持键盘与触屏长按，隐藏项不参与但保留槽位；收起时不能排序、不能打开浮层，浮层展开态不持久化；未提交改动统计每项目起一次 git 进程，数据最长 30s 可能过期。

## 6. 后续候选
- 前进导航（`Alt+→`）与页签反向循环、页签 tooltip 补充随改键变化的快捷键提示。
- 键盘可操作的侧栏排序（上移 / 下移 / 置顶）、分组的键盘入口（新建 / 移动到分组已有菜单，拖拽无键盘等价物）；`App.jsx` 继续把加载器与轮询下沉到 hook；右面板需求详情单独扁平化；总览页按分组筛选。
