---
date: 2026-11-04
description: 暗色主题三态与 token 分层、三套浅色皮肤、项目身份色 24 色板按 id 稳定分配，含对比度与无障碍口径
status: accepted
---

# 主题与项目身份色 — 决策记录

> 状态：✅ 已验收（2026-11-04）

## 1. 目标与范围
在既有亮色界面（项目既定界面风格）之上引入暗色主题，覆盖 Web 全部页面、覆盖层与 Electron 壳层；支持「跟随系统 / 浅色 / 深色」三态切换并持久化，亮色渲染结果必须与改造前像素一致，暗色靠重定义整套 token 获得。亮色另有三套可选皮肤（清透 `crisp` / 暖纸 `warm` / 活力 `vivid`，默认活力），只作用浅色；项目身份色由 5 色扩为 24 色板，按项目 id 稳定分配，拖拽排序与跨主题都不换色。
- **不做**：身份色随主题翻色；OS 原生绘制物（系统对话框、托盘、窗口控制按钮悬停）的非常规态；ANSI 与状态灯换色（只做同色相提亮，语义对应关系一字不改）。

## 2. 关键决策
| 决策点 | 结论 | 理由 |
|---|---|---|
| 主题模式与存储 | 三态 `system / light / dark`，单一真源 `lib/theme.js`；偏好存 `localStorage['pm.ui.theme']` 裸字符串，不走 `db.settings`；非法值、读写失败静默回落 `system` | 三态无结构、无需序列化；只有主窗口用该主题，不需要跨窗口广播 |
| 首帧防闪 | `web/index.html` 在 `#root` 前用内联 IIFE 读 `localStorage` + `matchMedia` 定 `data-theme`；键名与三态规则在内联脚本与 `lib/theme.js` 各写一次，改动必须同步 | 否则暗色下每次启动白闪一帧；内联脚本无法 import |
| 分层与叠色 | 浅色值只在 `tokens.css` 的 `:root`，暗色只在 `theme-dark.css` 重定义全部 token；链路 index.html → `lib/theme.js` → `useTheme` → `data-theme` → 域样式 → `pm:appearance`，组件只消费 token；中性叠色统一走 RGB 三元组（`rgba(60,60,67,.06)` → `rgb(var(--ink-rgb) / .06)`），饱和色相的半透明彩底保留字面值；`[data-theme="dark"]{color-scheme:dark}`；`theme-dark.css` 位于 `palette.css` 之后、`responsive.css` 之前；阴影 `--sh-card < --sh-hover < --sh-sheet` 单调递增；滚动条暗色补丁只写 `theme-dark.css` | 新增组件只要用 token 就自动双主题；alpha 不变则明暗落差一致；否则原生下拉、日期选择、滚动条仍是浅色 |
| 切换入口 | 侧栏「设置与数据 → 界面 → 外观」一行 + 向右二级菜单；三种皮肤与暗色并排一排、跟随系统单列下方；皮肤项带「仅浅色生效」脚注，选皮肤同时切到浅色（2026-11-23 合并原「外观」「皮肤」两行） | 两行各带二级菜单入口重复；三行平铺让浮层过长 |
| 浅色皮肤 | 只作用浅色：`html[data-theme="light"][data-skin=…]`，与暗色选择器互斥；只覆盖去灰杠杆（表面 / 文字 / 强调 / 阴影），语义色、ANSI、代码高亮、commit 类型色共用 `:root`；强调走 `--accent-rgb` 通道，`--blue-tint` / `--selection` 由它派生 | 暗色有自己一套取值，皮肤不应跨界；暖纸转琥珀时全局联动 |
| 切换一致性 | 只换色不动布局（切换前后 `getBoundingClientRect()` 逐值相等，禁改尺寸 / 圆角 / 间距 / 字号 / 字重）；瞬时切换，`<html>` 加 `theme-switching` 令 `transition:none !important`，两帧后移除；无条件启用、不挂 `prefers-reduced-motion`；不做交叉淡入 | 渐变会让 `backdrop-filter` 与半透明叠层出现错位中间态 |
| 对比度与文字层级 | 正文 / 标题 `--label` ≥ 7:1；次要文字 `--label-2` / `--label-3`、提示 `--label-4`、语义文字 `--*-text` ≥ 4.5:1；图标描边 `--ink-icon`、焦点环 `--blue`、边框 `--edge` ≥ 3:1；强调色换 iOS 暗色版（色相 ±5° 内）。`--edge` 暗色约 2.5:1，靠底色差 + `--edge-strong` + 阴影环复合保证可识别；亮色 `--label-4` 小字号不达 AA 属既有债，因像素基线约束不修。文字层级：正文与列表标题 `400` + `--ink-body`，字段标签 / 小节标题 `500`，只有按钮与状态徽标保留 `600` | 两主题下「哪个是成功、哪个是危险」认知一致；`--edge` 推到 3:1 会把按钮描成刺眼亮线 |
| 无障碍 | 外观项 `role="menuitemradio"` + `aria-checked`，容器 `role="group"`；选中态靠 `IC.check` 图标 + 文字加重，颜色仅辅助；`→` 开子菜单并聚焦首项，↑↓ / Home / End 移动、Enter / Space 确认，`Esc` / `←` 只收子菜单（`stopPropagation` 挡住外层 Esc）；焦点环用 `--blue` | 灰度截图仍可分辨、键盘可达；胶囊会被读成「第三个按钮」 |
| 身份色与品牌图标 | `PROJECT_COLORS` 24 色：第 1–12 中深（白字）、第 13–24 同色相浅色（深字），顺序蓝 / 红 / 绿 / 橙 / 紫 / 青 / 粉 / 橄榄 / 靛 / 品红 / 棕 / 灰，不取高亮黄；按**项目 id 排序后的序号**取色；`avatarInk()` 按底色亮度选字色（阈值 0.62）；`lib/project-color.js` 的 `projectColorMap` 唯一分配处并单槽缓存，`format.js` 的 `avatarColor` 只查表；有专属品牌图标时显示真实图标，否则回退首字母 + 身份色头像，类型 / 技术栈改为项目名后的小图标 | 拖拽不换色、跨主题稳定，色板不依赖页底色 |

## 3. 交付物
| 文件（相对路径） | 职责 |
|---|---|
| `web/index.html` / `web/src/lib/theme.js` / `lib/skin.js` | 内联 IIFE 首帧定 `data-theme` 与 `data-skin`；`THEME_KEY` / `THEMES` / `normalizePref` / `readPref` / `writePref` / `resolveApplied`；`SKIN_KEY` / `SKINS` / `DEFAULT_SKIN` / `SKIN_BG`（均无 React 依赖） |
| `web/src/hooks/useTheme.js` / `web/src/Sidebar.jsx` / `icons.jsx` / `App.jsx` | `pref` / `applied` / `setPref`，`matchMedia` 监听、`theme-switching`，同管 `data-skin` 并通知主进程窗口底色；「外观」行与皮肤 / 暗色并排二级菜单（`menuitemradio`、键盘导航、140ms 延迟收起、fixed 定位）、`sun` / `moon` / `auto` 图标与透传 |
| `web/src/styles/tokens.css` / `skins.css` / `theme-dark.css` / `index.css` | 浅色 `:root` 与新增中性 token；三套浅色皮肤令牌；暗色唯一定义处（含 `color-scheme`、滚动条补丁）；`index.css` 保证 `skins.css` 在 tokens 之后、`theme-dark.css` 在 `responsive.css` 之前 |
| `web/src/styles/*.css` 域文件 / `scripts/theme-audit.js` | 各域改用 `var()` 与 RGB 三元组，`--hl-*` 收为单一来源供 diff 与证据浮层共用；审计脚本解析 `theme-dark.css` 逐对计算 WCAG 对比度，FAIL 时退出码 1 |
| `electron/{ipc,preload,main}.js` / `electron/splash.html` | `pm:appearance` 单向通道、`setAppearance`（含 `lightBg`）、`applyAppearance` / `syncChromeOnShow`；启动卡片双主题配色 |
| `web/src/constants.js` / `format.js` / `ui.jsx` / `components/RunPalette.jsx` | `PROJECT_COLORS` 24 色；`avatarColor` 查表、`avatarInk`、`Avatar` 字色跟随底色；命令面板用同源色标 + 加粗项目名做归属标识 |

## 4. 关键修正与教训
- **ANSI 背景不逐条手抄** → 暗色 16 个 `--ansi-bg-*` 由 `color-mix(in srgb, var(--ansi-fg-*) 22%, var(--ansi-default-bg))` 派生，`--ansi-bg-white` 例外保留浅色值（白底块是语义）；暗色「按下态」要更亮，`--red-press` 与浅色不是同一条推导。
- **Windows 忽略对隐藏窗口设置的标题栏覆盖色** → 主进程记住最近一次生效主题，在 `reveal()` 之后与窗口 `show` / 托盘恢复时补刷 `syncChromeOnShow()`，建窗初值仍按 `nativeTheme.shouldUseDarkColors`。
- **子菜单在 wrapper 盒子之外** → `mouseleave` 判的是布局几何而非 DOM 包含，需 140ms 延迟收起并由子菜单 `mouseenter` 取消；`position:fixed` 又会在浮层滚动或窗口缩放时脱离锚点，这两种情况直接收起。
- **「浅色像素基线不变」是硬约束** → token 解析值必须与替换前字面量逐项相等，验收用构建 + 计算样式逐项比对，截图像素 diff 只做人工复核；审计脚本不进 `npm run check`（验收工具与语法检查不是一类）。

## 5. 已知边界
- 暗色 `--edge` 约 2.5:1、亮色 `--label-4` 小字号不达 AA，均为有意取舍而非遗漏。
- 启动窗「系统暗 + 用户手选浅色」约有 300ms 配色不一致（`splash.html` 读不到 `localStorage`），不为这 300ms 增加偏好双写。
- 身份色超过 24 个项目后从第一个复用；删除项目会让 id 序在其后的项目前移换色；侧栏「已归档」分组可能与其他集合同色；不支持手工指定颜色；浅色圈色块在白底上边界感较弱。

## 6. 后续候选
- 项目设置里允许手动选色：需给 `projects` 加 `color` 字段并补齐旧数据，24 色板退化为「推荐色」。
- 24 色以上可加第三圈中间明度，但可读性与辨识度都会明显下降；若启动窗配色错位被视为问题，可把偏好同步落盘给主进程。
