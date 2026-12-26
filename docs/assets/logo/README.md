# IRIS 视觉资产

悬浮泡泡目前采用 `iris-bubble.svg` 曲线鸢尾花（2026-09-30 概念替换）。2026-09-15 的像素块（cell）Logo 与图标集保留作为历史设计资产。旧 `docs/assets/iris-wordmark.svg` 已不再使用，源码文件暂留作历史兼容。

**0.3.0 的中英文 README 使用居中的深浅色自适应英雄组合标志 `iris-wordmark.svg` / `iris-wordmark-dark.svg`**：左侧为对称光学环抱弧、多层透明渐变鸢尾花瓣与暖金色花心，右侧为纯矢量贝塞尔路径绘制的 `Iris.` 定制字标（星芒 `i` 点与尾点呼应工作台暖色点缀）。整套组合画布为 `310×138`（README 中推荐显示宽度 `340px`），不依赖任何外部字体、脚本或位图，由 `README.md` 与 `README.en.md` 通过 `<picture>` 的 `prefers-color-scheme` 自动切换浅色/深色版本（不支持 `<picture>` 的预览环境回退到 `iris-wordmark.svg`）。单独复现可运行 `node scripts/gen-logo.mjs --wordmark-only`，不重写历史像素资产。

此前的 `iris-interim-flower.png`（2026-09-17）保留为历史素材：维护者自生成素材裁剪的灰度线稿鸢尾花，仅取花形、已去除源图中的第三方字标。README 组合标志、悬浮泡泡和历史像素资产分别管理，应用内泡泡与历史 `/iris-mark.svg` 图标保持不变。

主题配色沿用 `lib/web/styles.css` 的工作台六色光谱（`#45317D`、`#6F69B8`、`#BB78AD`、`#E59B76`、`#ED9C91`、`#F0D09C`）与叶片青绿；深色版本提亮花瓣与字标以保证暗底对比度。下方原像素鸢尾配色继续适用于历史像素资产。

## 0.4 预发布视觉横幅（Optical Studio）

- **Beta 阶段横幅（当前预发布展示）**：[浅色版](iris-0.4-beta-banner.svg) / [深色版](iris-0.4-beta-banner-dark.svg)（`1000×216`），用于中英文 README（推荐宽度 `760px`）与 `0.4.0-beta.1` 预发布说明主横幅。采用「暗房合焦」阶段语言：闭合双锁点对焦环 + 38 面尺规多三角显影紫兰晶面鸢尾花 + 5 实 1 显影 6 通道棱镜光谱折射桥 + 3D 倒角像素立体 `IRIS` 字标 + 右上角实线胶囊 `0.4 · BETA`。
- **Alpha 历史横幅（保留外链）**：[浅色版](iris-0.4-alpha-banner.svg) / [深色版](iris-0.4-alpha-banner-dark.svg)（`1000×216`），保留作为 `0.4.0-alpha.1` / `0.4.0-alpha.2` 历史发行说明的固定外链资产（不删除），0.3.x `iris-wordmark*.svg` 同样保留作为稳定版与紧凑场景资产。
- 配色严格限定在工作台官方 6 色鸢尾光谱（`#45317D`、`#6F69B8`、`#BB78AD`、`#E59B76`、`#ED9C91`、`#F0D09C`）及其明暗变体，不含额外绿/蓝色。
- 复现与后续阶段：由零外部依赖脚本 `scripts/gen-brand-0.4.mjs` 确定性生成（`--stage alpha` / `--stage beta` / `--stage ga` / `--all`）。

## 11.28 纪念日特别版徽标（限定）

- [浅色版](iris-anniversary-1128.svg) / [深色版](iris-anniversary-1128-dark.svg)：仅限 **2026-11-28 与 Iris 0.3.3** 的 11.28 纪念日限定小徽标，以 `M` 与三瓣鸢尾花构成（源自站点头标造型），采用工作台五色鸢尾光谱，透明底 `36×36` 逻辑画布（`viewBox="3 -1 34 34"`），在 `README.md` 与 `README.en.md` 中以 `28×28` 尺寸自适应深浅色展示，不替代常规主标志 `iris-wordmark*.svg`。

## 悬浮泡泡概念

- [矢量图标](iris-bubble.svg)：64×64 逻辑画布，透明背景、曲线花瓣、紫色层次、金色花心与青绿叶片；推荐以 26px 图元放入现有 44px 按钮。
- [概念展示](iris-bubble-concept.svg)：放大花形、实际按钮尺寸与四种健康状态的并列预览。
- `lib/client.js` 的 `IRIS_MARK_PARTS` 保持相同的路径顺序与实色；内联 SVG 没有外部资源、字体、滤镜或 ID 引用。
- 本次只替换按钮图元；Android 浏览器的实际渲染仍需目视确认。

## 历史像素资产

设计语言：质朴、纯矩形像素块、无渐变无圆角；母题为鸢尾花（浅色旗瓣、深色垂瓣、橙色髯毛、细茎）+ 3×5 像素字 IRIS。全部资产由 `scripts/gen-logo.mjs` 从像素矩阵生成——**矩阵即设计源**，修改请先改矩阵再重新生成，保证可编辑可复现。

## 文件

| 文件 | 用途 |
|---|---|
| `iris-0.4-beta-banner.svg`（1000×216） | `0.4.0-beta` 预发布浅色底「暗房合焦」横幅：闭合双锁对焦环 + 38 面显影紫兰鸢尾花 + 6 通道棱镜折射 + 3D 倒角像素 `IRIS`，用于 README 与 Beta 预发布说明 |
| `iris-0.4-beta-banner-dark.svg`（1000×216） | `0.4.0-beta` 预发布深色底「暗房合焦」横幅（适配 GitHub Dark Mode） |
| `iris-0.4-alpha-banner.svg`（1000×216） | `0.4.0-alpha` 历史预发布浅色底光学蓝图横幅（保留供 `v0.4.0-alpha.1` / `alpha.2` 外链使用） |
| `iris-0.4-alpha-banner-dark.svg`（1000×216） | `0.4.0-alpha` 历史预发布深色底光学蓝图横幅（适配 GitHub Dark Mode） |
| `iris-wordmark.svg`（310×138） | 0.3.0 README 浅色底及通用回退主组合标志：矢量鸢尾徽记 + 定制 `Iris.` 路径字标，透明底，推荐宽度 `340px` |
| `iris-wordmark-dark.svg`（310×138） | 0.3.0 README 深色底自适应主组合标志：提亮花瓣与亮薰衣草紫字标，用于 GitHub Dark Mode |
| `iris-anniversary-1128.svg`（36×36） | 11.28 纪念日特别版浅色小徽标（M 与三瓣鸢尾花，仅限 2026-11-28 与 Iris 0.3.3） |
| `iris-anniversary-1128-dark.svg`（36×36） | 11.28 纪念日特别版深色小徽标（提亮光谱以适配暗底，仅限 2026-11-28 与 Iris 0.3.3） |
| `iris-logo.svg`（208×80） | 主锁定标志：彩色图形标 + 字标，浅色底适用（README、文档头） |
| `iris-logo-mono.svg` | 单色墨（`#1E1E24`），浅底单色场景 |
| `iris-logo-mono-inverse.svg` | 单色反白（`#F5F3FF`），深色底场景 |
| `iris-mark.svg`（88×96） | 历史紧凑型像素图形标，含 1 cell 留白 |
| `iris-mark-mono.svg` / `iris-mark-mono-inverse.svg` | 图形标的单色与反白版 |

## 几何

- 基准单元 cell = 8 逻辑像素；`shape-rendering="crispEdges"`，缩放时保持锐利像素边缘。
- 图形标 9 列 × 10 行；字标每字 3×5 cell、字间距 1 cell；图形标与字标之间 2 cell；字标垂直居中于图形标。
- 旧 UI 内联版本曾采用同一剪影的反白像素块；当前泡泡使用上方曲线图标。

## 最小尺寸与留白

- 锁定标志最小宽度 **104px（13 cell）**；再小请改用图形标。
- 图形标最小 **16px**（cell ≥ 1.6px），低于此尺寸仅保留剪影亦可辨识。
- 四周留白 ≥ 1 cell（图形标文件已内置 1 cell，锁定标志需自行留出）。
- 不要拉伸、旋转、加渐变/阴影/描边，不要改配色（深浅色场景请换用对应版本，不要叠滤色变）。

## 配色

| 角色 | 色值 |
|---|---|
| 旗瓣 | `#8C77EE` |
| 垂瓣 | `#3F32A8` |
| 花心（髯毛） | `#F0B23E` |
| 茎 | `#4A9E6F` |
| 字标 | `#26204F` |
| 单色墨 | `#1E1E24` |
| 反白 | `#F5F3FF` |

## 许可证

原创美术资产，随仓库以 MIT License 发布；像素资产的来源矩阵在 `scripts/gen-logo.mjs`，新泡泡图标的矢量源在 `iris-bubble.svg`。再分发请保留来源与许可证。
