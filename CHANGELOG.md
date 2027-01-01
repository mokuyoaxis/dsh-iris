# 变更记录

本文件记录 dsh-iris 的用户可见变化。

## [Unreleased]

## [0.4.101] - 2027-01-01

**Iris 0.4.0101**（npm `0.4.101`）改进工作台的流程查找、裁剪与预览恢复。沿用 0.4.0 的 Core 数据格式、生产依赖和 DSH 兼容范围。[发行说明](docs/releases/0.4.101.md)

- 在作品库粘贴完整 Run ID，按回车直接打开原流程。用「搜索关联」查找引用该 ID 的记录。
- 在总览的收件目录选择「导入到裁剪」，保留创作草稿。替换草稿前提示受影响的内容，保护未保存的裁剪选区。
- 图片与音频预览可分别重读原作品，预览失败后无需重新入库。减少触摸按钮间隙时的误操作。
- 修复最近流程刷新完成后把用户带回创作页的问题。列表读取期间收到写入通知时，完成读取后再刷新，减少新流程暂时不可见的情况。

## [0.4.0] - 2026-12-30

**Iris 0.4.0** 正式版整合 `0.4.0-alpha.1` 至 `0.4.0-beta.2` 的全部变化，并新增支持 DeepSeek Harness `0.4.0-rc.2`（上游 `latest`）与 `0.4.1-alpha.1`（合计 **37 个准确 DSH 版本**）。本版延续 `contractVersion: 0`，零新增生产依赖、零数据根迁移，支持从 `0.3.10` 就地升级与回退。详见[发行说明](docs/releases/0.4.0.md)与 [0.4 升级指南](docs/UPGRADING_0.4.md)。

- **DSH 0.4 原生集成与 37 版宿主支持**：在 DSH `0.4.0+` 上自动绑定 `iris-prompt-optimize` 与 `iris-vision` 辅助模型槽位，新增零调用只读 Host Doctor `auxiliary-model` 检查项，并完成 `$DSH_HOME` 多目录工作区隔离验收；在 `0.4.0-beta.2` 的 35 版基础上新增支持 DSH `0.4.0-rc.2` 与 `0.4.1-alpha.1`（均要求 Node.js `^24.22.3 || >=26.13.1`，CI 宿主矩阵扩至 9 版）。DSH 会话工作区显式导出后置至 `0.4.1+`，继续保持 `--outbox-dir` 单一出件模型。
- **受限连接来源统一返回 `404 IRIS_API_NOT_FOUND`**：受限 HTTP 与 MCP 连接调用插件业务时，只要任一声明来源不可见或不存在即在入队前拒绝，不创建操作也不占用 `Idempotency-Key`；全部来源可见时保留同步 `400` 校验诊断。
- **扩展业务表单刷新保留有效输入**：「本地工具 → 扩展业务」在执行刷新、切换页签或重载目录时自动保留当前参数与有效作品选择（含首屏 50 条之外已选作品核验），切换业务、断连或重连时自动清空旧快照。
- **插件契约收敛与 `0.4.0` 兼容门禁生效**：持久化 `failureCode` 维持三值枚举不变，明确失败诊断约定与 `/plugins`（第三方插件）和 `/client`（DSH 浏览器及 `import type`）的导出边界；内置对照板与模板已放宽至 `maxExclusive: '0.5.0'`，仍声明 `maxExclusive: '0.4.0'` 的第三方插件在 `0.4.0` 正式版上将被 `IRIS_PLUGIN_INCOMPATIBLE` 拒绝。
- **`0.4` Optical Studio 正式版横幅**：新增深浅双色三档正式版横幅（`docs/assets/logo/iris-0.4-{air,banner,spectrum}{,-dark}.svg`），切换中英文 README 主视觉为正式版横幅，并保留历史 `alpha`/`beta`/`0.3.x` 资产。

## [0.4.0-beta.2] - 2026-12-27

**Iris 0.4.0-beta.2**（npm `beta` 预发布，稳定版 `latest` 继续保持 `0.3.10`）扩充 DeepSeek Harness `0.4` 宿主兼容范围至 35 个准确版本，保持零运行时适配器改动、零新增生产依赖与零数据根迁移。详见[预发布说明](docs/releases/0.4.0-beta.2.md)与 [DSH 兼容矩阵](docs/DSH_COMPATIBILITY.md)。

- 原生插件新增支持 DSH `0.4.0-rc.1`、`0.4.0-alpha.3` 和 `0.4.0-alpha.2`（宿主均要求 Node.js `^24.22.3 || >=26.13.1`），受支持的准确 DSH 版本从 32 个增至 35 个；同步更新 `package.json` / `package-lock.json` 安装声明、Host Doctor（`lib/dsh-compatibility.js`）、单测断言与 CI 宿主兼容矩阵（扩至 7 版宿主）。无需迁移数据。

## [0.4.0-beta.1] - 2026-12-26

**Iris 0.4.0-beta.1**（npm `beta` 预发布，稳定版 `latest` 继续保持 `0.3.10`）正式进入 0.4 契约冻结期：零破坏性变更、零新增生产依赖、零数据根迁移，收口扩展业务表单体验、失败诊断边界、`0.4` 升级指南与 Beta 视觉横幅。详见[预发布说明](docs/releases/0.4.0-beta.1.md)与 [0.4 升级指南](docs/UPGRADING_0.4.md)。

- 扩展业务表单刷新自动保留有效输入（`lib/web/plugin-op-form.js`、`tests/web-plugin-op-form.mjs`、`tests/fixtures/v033-browser-probe.mjs`）：在执行完成刷新作品列表、切换本地工具标签切回或刷新目录前按 `(selectedOp.id, client)` 捕获 DOM 原始控件状态（无损保留非字符串 `enum` / `const`）；对首屏 50 条之外仍有效的已选作品通过 `getArtifactMeta` 核验后追加保留，仅对确认 `404` 或媒体类别不符的作品剔除，非 `404` 核验异常保留原选择并提示确认；切换业务、断连或重新 `connect()` 时彻底清空旧快照与残留控件；`v033` 真实 Chromium 探针同步移除二次重跑前的手动重填并补齐完整 DOM 挂载回归。
- 固化插件失败诊断约定与公开导出边界（`docs/PLUGINS.md`、`docs/LOCAL_API_CONTRACT.md`、`docs/BETA_SCOPE.md`）：保持持久化 `failureCode` 枚举（`dependency_unavailable` / `permission_denied` / `execution_failed`）不变以守住 `0.3.10 ↔ 0.4.0` 就地回退兼容，明确外部工具缺失/超时/协作取消的本机留痕与排查约定，并注明 `@mokuyoaxis/dsh-iris/client` 仅面向 DSH 浏览器 `ModuleLoader` 与 TypeScript `import type`、第三方插件统一使用 `@mokuyoaxis/dsh-iris/plugins`。
- 完成 DSH `0.4.0-alpha.1` 工作区显式导出只读宿主核查，确认宿主尚缺服务端可验证的活跃会话绑定、稳定目录代次及无 `mkdir -p` 副作用的独立导出原语，正式将该需求后置至 `0.4.1+`，`0.4.0` 保持 `--outbox-dir` 单一显式出件模型。
- 新增 [0.4 升级指南](docs/UPGRADING_0.4.md) 写清 `0.3.x → 0.4.0` 零迁移升级与回退边界、第三方插件 `maxExclusive: '0.4.0' → '0.5.0'` 与 `peerDependencies` 升级对照及 DSH `0.4` 新宿主行为；新增深浅双色 `0.4 · BETA` 光学横幅（`docs/assets/logo/iris-0.4-beta-banner{,-dark}.svg`，保留历史 `alpha` 与 `0.3.x` 资产）。

## [0.4.0-alpha.2] - 2026-12-26

**Iris 0.4.0-alpha.2** 修复受限连接提交插件业务时的来源检查。详见[预发布说明](docs/releases/0.4.0-alpha.2.md)。

- HTTP 与 MCP 对不可见和不存在的来源统一返回 `IRIS_API_NOT_FOUND`。新请求在入队前被拒绝，不产生操作记录，也不占用请求 Key。所有来源均可见时保留媒体类型与大小诊断。
- 新增从真实 `0.3.10` 数据根升级及回退的回归测试。生产依赖、数据格式、插件契约版本和 DSH 兼容范围保持不变。

## [0.4.0-alpha.1] - 2026-12-24

**Iris 0.4.0-alpha.1**（npm `alpha` 预发布，稳定版 `latest` 保持 `0.3.10`）在零新增生产依赖、零磁盘格式变更的前提下，接入 DSH `0.4.0-alpha.1` 的按任务辅助模型与多目录工作区隔离验证，并延续 `contractVersion: 0` 插件兼容窗口。详见[预发布说明](docs/releases/0.4.0-alpha.1.md)。

- 接入 DSH `0.4.0+` 按任务辅助模型（`lib/dsh-auxiliary-slots.js`、`lib/dsh-host-adapter.js`、`lib/prompt-optimizer.js`、`lib/dsh-vision-model-adapter.js`、`lib/doctor.js`）：零额外依赖自动绑定 `iris-prompt-optimize`（默认 `auxiliary` / `lowest`）与 `iris-vision`（默认 `primary` / `inherit`）；明确模型选择（`fixed` > 辅助槽位 > 当前会话 > 宿主默认）与推理等级（Iris 显式策略 > 默认下调用宿主 `configure()`）两条优先级，保留视觉 `inputModalities.includes('image')` 硬门禁与失败/取消零模型调用边界；Host Doctor 新增零调用只读 `auxiliary-model` 检查项。
- 完成 DSH `0.4.0+` 多目录工作区隔离与真实服务验收（`scripts/verify-dsh-host.mjs`、`scripts/dsh-host-capabilities.mjs`、`.dsh/skills/iris-use/SKILL.md`、`.dsh/skills/iris-compose-media/SKILL.md`）：保持 Core 数据根与配置严格位于 `$DSH_HOME` 且对工作区主目录及 `otherDirectories` 零写入；在真实 `WorkspaceRegistry` + `session-environment` + `SandboxPolicyService` + `SystemPrompt` 上验证附加目录移除、工作区切换、相对路径校验拒绝与显式绝对路径契约，并将辅助模型与工作区能力探测拆分且改为 fail-closed。
- 延续插件契约 `contractVersion: 0`（`plugins/contact-sheet`、`templates/plugin-starter`、`templates/provider-starter`、`docs/PLUGINS.md`、`tests/plugin-compat-window.mjs`）：将内置对照板与模板上界扩宽至 `maxExclusive: '0.5.0'` 与 `peerDependencies` `>=0.3.0-alpha.1 <0.4.0 || >=0.4.0-alpha.1 <0.5.0`，明确区分运行时 SemVer 区间与 npm `peerDependencies` 解析，并补充离线 `.tgz` peer 解析与模拟 `0.4.0` 正式版加载/拒绝回归。

## [0.3.10] - 2026-12-24

**Iris 0.3.10** 将经实测的 DSH 宿主兼容范围扩充至 32 个准确版本（含 `0.4.0-alpha.1`），并补齐插件渲染器、严格 TypeScript 类型与参数诊断体验。详见[发行说明](docs/releases/0.3.10.md)。

- DSH 新增支持 `0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5` 与 `0.4.0-alpha.1`，共 [32 个准确版本](docs/DSH_COMPATIBILITY.md)；CI 宿主兼容矩阵同步升级覆盖 `0.2.2-rc.5`、`0.3.0-rc.1`、`0.3.0-rc.5` 与 `0.4.0-alpha.1`。
- 工作台「本地工具 → 扩展业务」结果卡在保留默认预览的基础上，支持按产物 MIME 主动切换已启用的插件自定义渲染器，并在切回、重跑、切页或断连时自动中止 `signal` 与清理挂载资源。
- `@mokuyoaxis/dsh-iris/plugins` 为全部 7 项 `PluginCoreCommand` 增加 `core.execute` 命令级入参与返回类型推导，并将 `'mux'` 补齐到 `PluginWebHost.sendToLocalTool`。
- `POST /api/v0/plugin-operations` 参数 Schema 失败返回公开安全的字段路径与界限（不回显用户私有输入值），并对调用方有权读取的已声明来源作品在入队前同步校验媒体类别与大小上限（`400 IRIS_PLUGIN_INPUT_INVALID`），不向受限连接泄露未授权或不存在作品的元信息。

## [0.3.9] - 2026-12-20

**Iris 0.3.9** 让你从流程详情返回作品库后继续浏览，并缩短部分 CLI 命令的启动时间。详见[发行说明](docs/releases/0.3.9.md)。

- 在同一次工作台连接中返回作品库，保留已加载的列表和筛选条件，焦点回到原卡片。若选用后该卡片退出「未选择」列表，焦点回到筛选按钮。
- 窄屏卡片优先显示模型名，时间和供应商可换行显示。完整模型引用仍可搜索。
- CLI 按命令加载所需模块，减少帮助、视觉输入检查和本地作品读取的启动开销。

## [0.3.8] - 2026-12-16

**Iris 0.3.8** 帮助你从多条流程中找到作品的出处。详见[发行说明](docs/releases/0.3.8.md)。

- 作品库按完整作品 ID 搜索时，卡片显示用作来源、本流程产出、对比图、已选用、报告或重试来源。保留原有排序和分页。
- 工作台所有者的列表查询可在命中项上读到 `matchRoles`。普通查询、受限连接和磁盘格式保持不变。
- Chromium 验收在页面重载后等待新文档挂载，再检查主题与登录状态。

## [0.3.7] - 2026-12-13

**Iris 0.3.7** 扩展 DSH 兼容范围，减少操作历史的重复读取，并调整音乐生成的重试默认值。详见[发行说明](docs/releases/0.3.7.md)。

- DSH 新增支持 `0.3.0-alpha.1` 和 `0.3.0-rc.1`，共 [27 个准确版本](docs/DSH_COMPATIBILITY.md)。新宿主上的 API 与媒体路由要求所有者身份，无头渲染保留独立的本地访问限制。
- Core 在启动恢复、调度和历史查询中复用当次扫描结果。历史查询分批让出执行时间，并在连接断开后停止后续批次。
- 实包验收记录 Chromium 启动各阶段耗时，首场允许 20 秒，后续每场仍为 12 秒，计时覆盖首次 CDP 响应。

- CLI `run music` 与 DSH 音乐工具的 `retry_502` 默认值从 `2` 改为 `0`，避免 HTTP 502 后无意重发。仍可显式设置 0–5 次，重发可能重复计费。Core Web 与 MCP 音乐流程保持单次提交。见[升级说明](docs/UPGRADING_0.3.md)。

## [0.3.6] - 2026-12-12

**Iris 0.3.6** 补齐作品库跨类别检索与作品复用。详情见[发行说明](docs/releases/0.3.6.md)。

- 在 Core Web 的「全部」类别跨页查找旧流程，类别内没有结果时可以直接扩大搜索。关联 Task、对比图、OCR 报告与重试来源 ID 均可匹配。
- 流程列表按批次校验记录，让其他读取请求可在扫描期间完成。过容量的目录扫描会复用已有缓存记录，并继续按文件内容校验变更。
- 刷新已打开的流程时直接读回该流程与原操作状态，历史列表仍在读取时也能显示等待原因。
- 将 Local API 按职责拆为内部模块。开发验证中的语法检查使用有界并发，并保留子进程超时与退出诊断。

## [0.3.5] - 2026-12-03

**Iris 0.3.5** 将独立 Core Web 作品库筛选升级为仅限工作台所有者的服务端跨页查找（`GET /api/v0/runs?q=...`），优化流程列表读取并修复移动端图片作品库工具栏换行；零新增生产依赖、零数据根格式变更、零 CLI 参数变更、既有 MCP 连接不扩权（Core 数据根可安全就地回退至 0.3.4）。完整说明见[发行说明](docs/releases/0.3.5.md)，升级参考见[升级指南](docs/UPGRADING_0.3.md)。

- 新增 Core Web 作品库服务端跨页查找（`GET /api/v0/runs?q=...`、`lib/local-api.js`、`lib/web/gallery.js`、`lib/web/index.html`）：仅工作台所有者可用（受限 MCP/桥接连接返回 `403 IRIS_CONNECTION_CAPABILITY_DENIED`，未认证返回 `401`），`q` 上限 128 个 UTF-16 代码单元且拒绝重复参数；在当前类别（`kind`）内按去除首尾空白、不区分大小写的子串匹配流程 ID、配方、模型标识、流程类型与卡片徽标词（含 `T2V`/`I2V`/`S2V`/`VOICE`/`MUSIC`）及摘要关联作品 ID（`source`/`sources`/`output`/`selection`），不搜索私有 Prompt、不打开媒体对象字节、零落盘且零供应商调用；服务端先按可见范围、类别与关键词过滤后计算 `counts`（`all`/`selected`/`unselected`），再应用选择筛选与 `createdAt`+`id` 稳定游标分页；前端采用 200 ms 防抖（清空立即重查）、输入法组合态保护、单调票据 + `AbortController` 迟到响应隔离与详情往返查询保留（断开连接时清空）。
- 优化流程列表扫描与窄屏布局（`lib/flow-store.js`、`lib/web/styles.css`）：`listFlowRuns()` 合并单次扫描中的执行根版本检查并复用已校验的 `runs` 目录路径，减少冗余目录 `lstatSync`（单文件 `lstatSync` 与完整结构/摘要校验保持不变，不建立持久索引）；为 `.gallery-toolbar` 与 `#gallery-filters` 增加 `flex-wrap: wrap` 并调整窄屏 `.gallery-search` 弹性宽度，修复 320 px / 390 px 图片作品库工具栏溢出问题。
- 文档同步与测试维护：同步 [本地 API 契约](docs/LOCAL_API_CONTRACT.md)、[Core 工作台](docs/LOCAL_WEB.md)、[支持范围](docs/BETA_SCOPE.md)、[升级指南](docs/UPGRADING_0.3.md) 与 [DSH 兼容矩阵](docs/DSH_COMPATIBILITY.md) 并清理遗留 `0.3.3` 文案；新增 `tests/gallery-search-api.mjs` 回归并在 Chromium `v033` 浏览器探针补齐 320 px / 390 px 图片页布局与跨页搜索/迟到响应隔离验证；将 `tests/vision-artifacts.mjs` 调整为串行异步 `execFile` 并记录阶段耗时与子进程 PID 诊断。

## [0.3.4] - 2026-11-30

**Iris 0.3.4** 围绕提示词编辑与优化体验完成 DSH 与独立 Core Web 双端升级：默认段落整理下沉为零模型调用、可逐字节还原的本地排版，对照升级为有界 Myers 逐处审阅与单处恢复，DSH 接入原稿直接提建议与 `directions-v1` 方向/细节卡，Core Web 图片草稿补齐本地提示词编辑器及显式 `--prompt-text-config` 独立文本模型路由；零新增生产依赖、零数据根格式变更、既有 MCP 连接不扩权（Core 数据根可安全就地回退至 0.3.3，若启用了文本模型须先从启动命令或服务脚本移除 `--prompt-text-config`）。完整说明见[发行说明](docs/releases/0.3.4.md)，升级参考见[升级指南](docs/UPGRADING_0.3.md)。

- 新增零模型调用的本地排版策略（`editing: "local-format"`、`lib/prompt-local-format.js`）：作为新版 DSH 客户端默认整理入口（`capabilities.localFormat: true`），仅在安全句界/行界插入分隔符并保护代码、引文、括号、网址、版本号、光圈、缩写（含 `Dr.`、`e.g.`/`E.g.`、`i.e.`/`I.e.`）、条件与列表/表格/HTML，英文分段不引入新段前导空格；响应记录 UTF-16 `editing.breaks` 可逐字节还原原稿，短稿、已有空行或仅因新增换行超限时保持原文（`local-format-unchanged`）；显式 `faithful` 与 `rewrite` 协议保持兼容。
- 升级共享逐处对照与单处恢复（`lib/prompt-changes.js` + `scripts/gen-prompt-changes.mjs` 同步守卫）：改用有界 Myers 分词 diff（超预算降级为行/粗粒度对照），识别数字与数量、比例、方位、否定措辞四类约束变化并标注程序组装前后缀，将纯空白/换行差异格式化为可读标记（如 `↵↵ 分段换行`、`空格`），支持每处改动独立「恢复此处原文」。
- 升级 DSH 建议交互与 `directions-v1` 协议：打开泡泡即可点击「对原稿提建议」而无需先生成预览；协商 `capabilities.suggestionFormats: ["directions-v1"]` 区分互斥创意方向（`direction`）与可叠加细节（`detail`）及可选 `effect`（≤120 字符，空值/`null` 归一化为省略），支持原地切换方向、单条移除已采纳细节并撤回、手改范围追踪与完整删除自动解锁，以及切换用途/会话/编辑草稿时的迟到响应隔离。
- 新增 Core Web 图片草稿本地提示词编辑器（零费用）：生图与改图表单开放「编辑提示词」原生对话框（`lib/web/prompt-editor.js`），在浏览器本地执行段落整理、可选前后缀组装、手工预览、逐处恢复与画幅/表单尺寸冲突提醒（对 `1664x928` 等 16px 对齐分辨率保留 4% 容差），严格遵守当前表单长度上限并仅在点击「应用到草稿」时更新描述，切换模式、新建草稿或打开已保存流程自动失效旧预览，零 HTTP 写入与零 Core Run/Task/Artifact 创建。
- 新增 Core Web 显式可选文本模型路由（`--prompt-text-config`）：仅在拥有草稿创建权限（`--allow-local-writes` 或 `--allow-execution`）的 `dsh-iris web serve` 上显式传入私有绝对路径配置（`lstatSync` 普通文件 ≤16 KiB、POSIX `0600`、`version: 1`、`protocol: "openai-chat-completions"`、环境变量 `apiKeyEnv` 或推荐用于本机的 `auth: "none"`、可选 `generation` 预算与 `configId`+`networkPoolId` 故障关闭出口绑定）时向工作台所有者开放 `POST /api/v0/prompt-editor/optimize`（返回普通 JSON；只读工作台可带配置启动但不展示能力，只读会话与 MCP 连接调用端点一律返回 `403 IRIS_PROMPT_TEXT_DENIED`）；上游复用共享 SSE 传输（`createHttpTextModelPort`，严格校验 `finish_reason`，拒绝截断与 `tool_calls`）及按池网络解析（`resolveTextNetwork`，出口池不可用或预检失败时未发送模型生成请求），具备有界请求体、单实例并发上限 2（`429`）、断连与停机取消、凭据脱敏、收/出件目录防重叠及前端「改写表达」「获取建议」「取消请求」「解除方向关联」「解除细节关联」与并发编辑保护。
- 恢复常规 README 标识并扩充发布验收：移除仅限 2026-11-28 与 0.3.3 的 README 特别版徽标（历史 SVG 资产保留在 `docs/assets/logo/`）；`scripts/verify-release-package.mjs` 扩展至 **10 组** Chromium 浏览器场景（新增覆盖多视口的 `creation`，其中 3b 文本模型交互在 320 px 视口验证）。

## [0.3.3] - 2026-11-28

Iris 0.3.3 在 0.3.2 基础上接入核心多模态流程闭环（持久音乐 `music/v0`、图生视频 `video-i2v/v0`、数字人视频 `video-s2v/v0` 与多模态插件自动表单）、零计费本地桥接（视频尾帧提取 `mode: "last"`、本地 `ffmpeg` 音视频合轨 `media mux`、Web 内联受控出件落盘与跨模式一键接续草稿）、DSH 宿主兼容范围扩充至 25 个实测版本，以及工作台多项体验维护与边界修复；零新增生产依赖，旧数据根与既有 MCP 连接不自动迁移或扩权（写入 0.3.3 新配方后回滚须使用升级前备份）。完整说明见[发行说明](docs/releases/0.3.3.md)，升级参考见[升级指南](docs/UPGRADING_0.3.md)。

- 新增持久音乐流程（`music/v0`）、图生视频（`video-i2v/v0`）与数字人视频（`video-s2v/v0`）在 Core Web / HTTP API / CLI / MCP 中的完整闭环（分别对应 `music` / `video-i2v` / `video-s2v` 独立授权分组，支持自定义 Provider 通过 `supportsVideoMode` 声明模式、DashScope 图生视频精确传递 `parameters.resolution` 与 `retried-from` 知情重试血缘）。
- 新增多模态插件扩展与宿主托管自动表单：插件支持声明 `artifactInputTypes`、`artifactOutputKinds` 与 `artifact.lineage`，工作台「本地工具 → 扩展业务」零前端渲染原生控件（保留布尔枚举、必填空数组 `[]`、精确字符串数组与嵌套 JSON 对象，支持轮询暂停后跨业务保留原 Key 核对与血缘/出件联动）。
- 新增零计费本地工作流桥接：
  - 视频抽帧新增 `mode: "uniform" | "last"`（一键提取尾帧，按实际渲染帧 `pts_time` 报告时间戳）与逐帧接续图生视频/改图/数字人/本地裁剪/血缘；
  - 新增本地 `ffmpeg` 音视频合轨（`media.mux`、`POST /api/v0/local-media/mux`、CLI `dsh-iris media mux`、MCP `local-media` 分组 `iris_core_mux_video_audio`、Web「本地工具 → 音视频合轨」），支持 `shortest`/`loop_audio`/`pad_silence`、`replace`/`mix`（短原音轨补静音防截断）与音量调节，保留未裁剪视频流无损直通并自动写入双 `derived-from` 血缘边（≤32 MiB MP4）；
  - 开放 Web 端受控出件落盘（`outbox.export`，复用 `--outbox-dir` 原子硬链接落盘与原 UUID 幂等）并在结果页、本地工具与插件产物中提供内联落盘入口；
  - 打通跨模式一键接续草稿（总览收件目录 → 创作草稿、图片 → 改图/图生视频/数字人/裁剪、音频/音乐 → 数字人/音视频合轨/转写、视频 → 抽帧/合轨）。
- 扩充 DSH 原生插件兼容范围：经官方发布 SDK 实测新增 13 个准确版本（`0.2.1-alpha.5`、`0.2.1-rc.1`–`rc.5`、`0.2.2-alpha.2`–`alpha.3`、`0.2.2-rc.1`–`rc.5`，各 35/35 通过），兼容清单扩展至 25 个准确版本（`0.2.3-alpha.*` 因 WebServer 新增默认 fail-closed Peer 认证模型与更高 Node 要求暂不纳入）；`scripts/verify-dsh-host.mjs` 同步兼容 `0.2.2+` 工具执行器管线。
- 工作台体验维护、文档与 CI 维护：12 项创作模式按图片/视频/音频与音乐/视觉语义分组；已保存 `video-i2v`/`video-s2v` 流程同屏展示首帧缩略图与驱动音频播放器；修复 `video-s2v-create` 双源恢复日志与模式切换保留草稿；作品库视频区分 `T2V`/`I2V`/`S2V` 徽标、延迟加载首帧封面并新增客户端快速筛选框；Run 事实、血缘节点、本地工具与插件产物全面补齐一键「复制 ID」；修复总览出件列表字段错位（`bytes`/`updatedAt`）；中英文 README 增设 11.28 纪念日特别版徽标（仅限 2026-11-28 与 0.3.3）；CI 与发布工作流升级 `actions/upload-artifact@v7`（Node 24 Runner）并加固跨平台测试稳定性。

## [0.3.2] - 2026-11-23

0.3.2 在 0.3.1 基础上补齐 MCP 作品选择与受控出件闭环（`iris_core_select_run`、`--outbox-dir` / `iris_core_export_outbox`）、Web 视频抽帧与 `summarize/v0` 摘要交互创建、零计费本地工具面板（EXIF 对齐裁剪 / 像素对比热力图 / 显式 HTML 沙箱截图）与只读作品/流程血缘视图，并完成 `0.3.1` 长图 OCR 跨块去重（`boundary-overlap/v0`）的 4 次真实视觉 POST 复测；零新增生产依赖，旧数据根与既有 MCP 授权不自动迁移或扩权。完整说明见[发行说明](docs/releases/0.3.2.md)，升级参考见[升级指南](docs/UPGRADING_0.3.md)。

- 新增 MCP 显式作品选择（`iris_core_select_run`）：服务开启 `--allow-selection` 与本地写入后，所有者可为具备 `create` scope 及对应 `image-edit` / `image-generate` 分组的连接显式勾选该工具（默认不勾选，旧版冻结 12 工具名单 `LEGACY_BRIDGE_TOOLS_V0` 不变），按 `{ runId, expectedRevision, choice: 'source' | 'output' }` 校验修订号并保存图片选定态。
- 新增受控出件目录 `--outbox-dir` 与 MCP `outbox` 能力组（`iris_core_export_outbox`）。启动 `api serve` / `web serve` 时配置根外可写目录并开启本地写入，获授权连接可用 `{ key, artifactId, name }` 导出有权读取的作品。`name` 是顶层文件名。Core 在同目录暂存校验过的字节（POSIX 模式 `0600`），再通过硬链接原子创建最终文件。同名冲突返回 `IRIS_OUTBOX_FILE_EXISTS`。中断后可凭原 UUID 查回或接回回执，归属不明时返回 `IRIS_OUTBOX_UNCONFIRMED`。部署目录须支持同目录硬链接。
- 新增 Web 视频抽帧与 `summarize/v0` 多模态摘要交互创建：在已保存视频流程中展开本地零计费抽帧（宿主 `ffmpeg`/`ffprobe`，1–20 帧、目标宽度、JPEG/PNG），支持按时间戳缩略图预览、放大与原字节下载，并在 v5 根勾选所选帧带入摘要草稿（附可选问题与显式字幕/转写，零隐式 ASR 调用）；断线丢失创建响应时按原 UUID 只读查回，刷新不重提，明确执行前零模型调用。
- 新增 Web 零计费「本地工具」面板（`#tools-panel`）及 owner 专用只读几何/目录接口（`GET/HEAD /api/v0/artifacts`、`/artifacts/:id/meta`，非 owner MCP 连接返回 `403`）：
  - **任意矩形裁剪**：基于 `imageGeometry`（含 APNG 与 4000 万像素守卫、EXIF 1–8 方向）在主画布与放大弹窗 `#expanded-overlay` 实时按显示方向投影选区，按原图像素坐标调用 `/api/v0/local-media/crop`，支持预览重试、下载、血缘查验与接续创作草稿；
  - **双图差异热力图**：选取两张静态图片调用 `/api/v0/local-media/diff`（网格 1–64，修复细网格空单元格；最差区域 1–100），展示热力图 PNG、差异占比与非质量评分说明；
  - **HTML / SVG 沙箱截图**：由 `--browser-executable` 与本地写入双门禁（未启用时显示说明且零请求），启用后在无网络/无脚本 CSP 无头沙箱中渲染 PNG，支持送入裁剪或创作草稿，退出登录自动清空源码区。
- 新增只读作品与流程血缘视图：纯 Core 模块 `lib/core-lineage.js`（兼容旧记录元数据读取并严格以 `output/comparison/report` 区分产出角色）与 owner 专用只读 `GET/HEAD /api/v0/artifacts/:id/lineage`、`/runs/:id/lineage`；工作台在流程视图提供默认折叠懒加载的 `#run-lineage` 并在工具页提供内联血缘面板，支持多跳作品钻取（带返回栈）与上下游 Run 跳转，零磁盘格式迁移。
- 补齐真实模型与发布验证记录：使用已发布的 `0.3.1` 归档在冻结重叠长图样本上执行 4 次真实 `qwen3.8-flash` 视觉 POST 复测，去重前原始拼接 CER `12.93%` → `boundary-overlap/v0` 最终保存正文 CER `0%`（3/3 接缝无歧义合并、重启原 UUID 只读查回零新增出站），同步更新 [OCR 场景验证](docs/OCR_VALIDATION.md) 与 [Agent Core 指导](docs/AGENT_CORE_QUICKSTART.md)；发布包 Chromium 回归扩展至 8 组（新增 `--summarize` 与 `--local-tools`），同步加固跨平台 CI 中的 FFmpeg 准备、outbox 故障路径归一化与异步 CLI 测试等待。

## [0.3.1] - 2026-11-22

0.3.1 在 0.3.0 基础上补齐保守 OCR 跨块去重、零计费本地媒体与无头 HTML 截图 MCP 能力组、`--inbox-dir` 只读大文件收件目录、持久视觉定位与多模态摘要，以及 Web 视觉定位 EXIF 精确叠框与一键裁剪闭环；零新增生产依赖，旧数据根与既有 MCP 授权不自动迁移或扩权。完整说明见[发行说明](docs/releases/0.3.1.md)，升级参考见[升级指南](docs/UPGRADING_0.3.md)。

- 新增 Web 视觉定位框叠加、交互创建与一键零计费本地裁剪：创作页与总览新增 `视觉定位` 入口（严格遵守两步提交与身份恢复日志，`sessionStorage` 绝不保存目标文本）；主画布与放大弹窗采用严格符合 `style-src 'self'` CSP 的纯 SVG `viewBox` 叠框并支持 EXIF 1–8 显示方向投影、框/压暗切换、窄屏 200 字长目标换行；画布与任务状态栏文案同源，远端受理未知时提示可能已计费并隐藏重定位快捷入口；支持原图像素微调（紫色虚线实时预览）、零计费裁剪与预览失败同产物重试（工具栏刷新保留回执与微调选区），以及一键送入改图/看图/OCR/再定位；补充 5 项真实 Chromium `--locate` 专项检查并接入实际发布包验收。
- 新增 MCP `html-render` 无头 HTML/SVG 截图能力组（零外部计费，默认关闭）：通过显式 `--browser-executable <Chromium 绝对路径>`（可选 `--browser-no-sandbox`）启用后，获授权连接可调用 `iris_core_render_html` 在无网络、无脚本的沙箱 CSP 环境下将 ≤1 MiB 自包含 HTML/SVG 渲染为持久 Core PNG Artifact，可配合 `iris_core_image`、`local-media` 与 `vision`/`vision-locate` 完成视觉自检，绝不自动扫描宿主浏览器。
- 新增保守的 OCR 跨块边界重叠去重（`boundary-overlap/v0`）：仅在相邻成功分块存在物理像素重叠且边界匹配唯一无歧义时合并重复内容，遇到周期性/相邻重复行时保守保留原文；逐块原文继续保留在 `chunks` 中，合并明细记于 `deduplication` 并向后兼容旧版 OCR JSON 报告。
- 补齐 v5 视觉/OCR 入口同步：Core 工作台“总览”与“作品”页接入看图问答与 OCR 分类/草稿入口（使用原图缩略预览），“模型服务 → 健康检测”接入 v5 视觉验证草稿，插件 Web 上下文与 TypeScript 类型同步 `session.vision` 与 `api.visionModels`，并补齐 CLI `--capabilities` 帮助文案。
- 打磨通用 MCP 接口（P0）：`iris_core_runs` 支持在已授权范围内按 `kind` / `selection` 筛选；新增 `iris_core_run_operations` 按 `runId` 分页查回历史 Operation（旧版冻结连接清单 `LEGACY_BRIDGE_TOOLS_V0` 保持不扩权，服务端按逐工具授权校验）；收紧 MCP 工具注解 `openWorldHint` 为仅 `execute` 范围；`iris_core_operation` 支持可选有界只读等待 `waitMs`（0–10000 ms，响应取消与实时撤销，不占用 Core 读取并发槽）。
- 新增 MCP `local-media` 本地媒体检视能力组（P1，零外部计费）：支持基于 Core `artifactId` 执行 `iris_core_crop`（局部裁剪）、`iris_core_pixel_diff`（像素对比指标与热力图）及 `iris_core_video_frames`（视频均匀抽帧，需宿主 `ffmpeg`/`ffprobe`），产物沉淀为派生 Core Artifact 并严格继承来源能力授权，不接受任意宿主路径。
- 新增大文件安全入库方案（受控只读收件目录 `--inbox-dir` + MCP `inbox` 分组）：启动 `api serve` / `web serve` 时显式指定根外真实目录 `--inbox-dir` 后，获得 `inbox` 授权的连接可通过 `iris_core_inbox` 与 `iris_core_import_inbox_file` 按顶层文件名与稳定 UUID 将 ≤20 MiB 静态图片及（v3+ 根）音频直接导入 Core Artifact，绕开 MCP Base64 体积与 Token 瓶颈；采用符号链接检查（平台提供时启用 `O_NOFOLLOW`）、`fstat` 体积上限、容器魔数校验、零路径暴露与私有目录防重叠守卫，绝不修改或删除原文件。
- 新增 MCP `vision-locate`（`locate/v0` 视觉定位）与 `media-summarize`（`summarize/v0` 多模态视频/帧摘要）两个 v5 视觉能力组：定位输出含原图像素 `x1/y1/x2/y2` 与 `left/top/width/height`，可直接衔接 `iris_core_crop`；摘要自动将 1–20 张已授权 `video-frame` 或静态图片拼接为带时间戳的接触表并支持可选显式 `transcript`（不隐式触发 ASR 计费），严格保留独立能力授权与多来源引用保护。
- 为 Core Web 工作台补充 `--inbox-dir` 只读收件目录可视化入口（总览页收件目录卡片与创作页收件目录折叠选择器，免浏览器上传且不暴露宿主路径），接入 `locate/v0` 与 `summarize/v0` 历史查看/作品筛选/JSON 下载，并在完整保留鸢尾六色配色与现有布局的前提下微调界面交互质感。
- 加固边界与跨平台测试：修复同源双裁图生成差异热力图时菱形派生链被误判为循环的问题；修复横竖图混排接触表超格高/列间距宽上限与本地准备阶段失败错误归类；修复收件目录扫描被前置无效/空文件截断及前端读取失败重复请求；增强能力目录与收件目录路径跨平台（含 macOS 临时目录符号链接）测试断言。

## [0.3.0] - 2026-11-16

0.3 首个正式版汇总 alpha/beta 的 Core 工作台、通用 MCP、持久媒体流程、显式插件、网络出口和有界调度；保留 DSH 原生插件与独立 CLI。正式发布使用 npm `latest` 与 GitHub 正式发行；本地版本准备不代表已经发布。完整变化见[发行说明](docs/releases/0.3.0.md)，从0.2.7或beta升级见[升级指南](docs/UPGRADING_0.3.md)。

- 提供独立 Core Web 工作台、口令登录、供应商/模型池、作品和连接管理；MCP 支持 stdio/Streamable HTTP 与用户明确选择的媒体、工具及操作权限。
- 持久 Run/Task/Attempt/Operation 串起图片、语音/转写、固定文生视频、看图/OCR与原身份恢复。新v5根支持上述流程，旧根与连接不自动迁移或扩权；受理未知不自动再生成。
- 提供显式凭据环境引用、供应商网络节点/有序池/绑定与Doctor、有界调度，以及插件业务/页面/预览器和Provider独立模板；[最小插件契约](docs/BETA_SCOPE.md)之外的内部实现与完整SDK继续演进。
- 最低Node为22.1.0，沿用12个准确DSH版本声明；平台测试、真实账号及客户端验收按实际证据分别说明。Core音乐、跨块OCR去重、真实ComfyUI GPU和全部宿主认证不在本次完成范围。

相对beta.3的后续维护：

- 中英文README改用居中的六色IRIS像素字标，沿用工作台配色，以多排、多列小颗粒组成饱满笔画，保留透明缝隙、首个I略大；新增可复现SVG，旧线稿及历史图形资产保留。
- 文档补充[四类OCR场景验证](docs/OCR_VALIDATION.md)：密集页面、表格及照片限定区域达到预定判据，重叠长图分块准确但拼接重复；明确`complete`不代表去重后的唯一全文。本次只记录质量结果与现有限制，未修改OCR实现。
- 改善Core拒绝请求时的Agent诊断：DSH错误文本保留安全错误码、HTTP状态和关联ID，DSH/MCP明确区分写者忙、查无Operation及权限拒绝；等待后先按原UUID核对，不自动重发、不透传服务响应中的任意文字。
- 工具目录、MCP服务指引和连接专属Skill补充默认串行顺序、有限Operation与媒体完成的区别，以及只读连接查回Operation所需的Core执行服务配置；双语README、Agent指南和快速开始同步说明，授权、API和执行策略保持。

## [0.3.0-beta.3] - 2026-11-14

本版使用 npm `beta` 与 GitHub prerelease，稳定 `latest` 不更新。新增能力、独立v5工作区及验证边界见[发行说明](docs/releases/0.3.0-beta.3.md)。

- Web新增看图问答与OCR创建入口：复用原图导入、明确视觉模型及原Key恢复，问题/分块预算先保存为任务，核对后另行明确执行；OCR展示实际计划，手机待执行任务保持设置展开。刷新和读取不推理，恢复日志只保存身份，旧根及只读权限保持。
- 修复Core看图/OCR丢失“模型不存在”错误语义的问题：明确404会持久记录该连接的模型阻断，OCR部分成功同样生效，后续分块不再请求已确认不可用的模型。HTTP/MCP为新旧模型不可用Task提供明确安全说明；普通404不会误封，不自动换模型或重试。
- Core/MCP新增看图与OCR持久流程：显式 `execution init --vision` 新v5根、独立vision/ocr授权、单一明确模型与Core网络/调度、原Task文本及OCR报告作品。保留部分结果/缺块和实际调用数，取消不交付部分正文；原UUID查回、重启及交付恢复不重新推理。Web支持状态、纯文本查看与下载；旧根不迁移、旧连接不增权。见[视觉流程](docs/VISION_FLOWS.md)。
- HTTP / MCP 的 Run 详情增加可选安全错误摘要，让 Agent 可识别限流等失败原因；只返回已知类别、阶段、HTTP 状态与固定说明，保留凭据、端点和原始诊断的隔离边界。
- DSH 按 ID 查询任务时明确标注查询成功与历史任务错误，减少将旧任务中断误解为本次查询失败的歧义；原状态、只读行为与生成权限保持。
- 网络配置文件失效、版本降级或身份替换时，及时停止旧路由客户端接纳新操作，并等待已接纳的正文与多跳请求排空；保留合法的多目录上下文及原配置错误。
- 修复最低支持版本 Node 22.1.0 中网络 Doctor 的超时信号可能随 GC 丢失、检测长期不结束的问题；检测仍限 8 秒，取消和结束后清理计时器。
- 维护异步测试：冒烟用例等待明确任务状态，RPS按实际传输派发口检验；调度API与口令CLI补齐阶段记录、请求/子进程等待期限及失败清理。保留原整体测试预算。

## [0.3.0-beta.2] - 2026-11-10

本版使用 npm `beta` 与 GitHub prerelease，稳定 `latest` 不更新。见[发行说明](docs/releases/0.3.0-beta.2.md)。

- 修复已接收的 Operation 在数据根被占用时只显示排队、缺少原因的问题：详情与原 Key 查询返回临时 `root_busy` 阶段，工作台显示“等待数据根写权限”并提供“重试原操作”。取消遇到写者繁忙时，工作台保留待保存的停止意图，释放后可再次停止；刷新不自动派发，原身份、持久格式与单写者语义保持。
- 发布流程拆出独立只读确认任务，在最多10分钟内核对准确版本、归档摘要与渠道；上传前意图与接受回执绑定提交和归档，重跑先核对已有记录。已接受但暂不可见时不重复上传，结果不明时保留草稿与证据并明确失败；认证或摘要错误不伪装成等待。详见[发布流程](docs/RELEASE_PROCESS.md)。

## [0.3.0-beta.1] - 2026-11-05

- 最低Node提高到22.1.0，并对齐包声明、Doctor及CI；隔离复现22.0.0原生fetch正文取消不关闭连接的问题，避免调度名额遗留。Windows Provider模板验收采用受控IPC递送正常关闭事件，保留真实CLI清理和原任务重启检查。

首个0.3 beta：在alpha.1工作台、MCP与插件基础上，新增网络出口池与Doctor、有界并发调度、固定文生视频、环境凭据引用和独立插件模板，并收口主要流程及最小插件契约。使用npm `beta`通道，稳定`latest`保留0.2.7；旧根不自动迁移。见[发行说明](docs/releases/0.3.0-beta.1.md)。

- 修复DSH连接引用可叠加媒体地址的问题，解析出的凭据只发送到宿主提供的端点；引用供应商不再显示媒体地址编辑器。无效来源组合读取时报错并保留文件，null等非法地址/密钥编辑在写入前拒绝。工作流报告同时脱敏属性名和字符串值；目录中包含完整Key的模型ID整份拒绝，不改写为虚构模型，短测试Key重合也适用。
- 视频候选统一区分已知t2v/i2v/s2v/r2v输入家族，固定文生视频流程拒绝已知非t2v模型，未知兼容ID保留既有路径。修复来源转写Task重试误要求改图输入；明确提供新音频URL和费用确认后创建新Task，旧Flow和来源保持。
- 索引重建/刷新失败保留dirty状态；新提交对已索引legacy作品复用已有摘要，不再读取其媒体，缺少摘要时要求显式重建。DSH快照复用元数据目录，单个坏作品不再清空正常作品。坏Task时调度观测返回计数不可用，提交准入继续严格检查，通知等待者的读错误不升级为无关写者释放失败。
- 修正DSH浏览器入口的类型声明：`/client`提供工厂形状的`DshClientPlugin`类型，运行时继续通过宿主ModuleLoader注册，不声明不存在的Node默认导出。总览分别显示音频/视频工作区限制，补旧根、v3/v4及只读/执行状态的浏览器检查。

- DSH HTML截图在保存前确认本次页面已由Iris渲染路由返回，未挂载、错误服务或仅HEAD不再凭PNG记成功；不增加探测请求或浏览器接口。进度区与泡泡共享Core活动快照，区分运行/观察暂停/待处理并遵守提醒处置；早期Core作品单列兼容提示，不自动迁移或哈希整库。旧视觉SSE兼容入口补齐累计2 MiB及取消/超时失败，保留主业务Model Port的严格完成语义。

- MCP HTTP增加实例级4条消息的共享预算，覆盖正文读取到媒体响应排空；兼容路径的批量请求逐条计数，单批最多4条。繁忙返回429与Retry-After，不排队或自动重提；单正文9 MiB、既有媒体限额和Core原任务恢复保持。见[MCP HTTP](docs/MCP.md#http填写-url-和认证)。

- 修复网络配置/代理凭据轮换后旧客户端一直保留到服务关闭的问题：后续解析替换旧缓存，停止旧客户端接收新操作，等完整正文和后续请求结束再释放连接池；实例关闭同时排空正在退役的客户端，清理失败仍报错。

- 修复固定视频流程整读后才检查32 MiB，以及内联/缓存交付绕过媒体限额的问题；超限保留生成成功事实，不重新提交。DSH媒体GET改用流式发送，HEAD保留分块哈希校验且不整读。作品提交不再重哈希整个图库，索引失败/中断明确提示重建，原Task/Artifact和既有持久格式保持。

- 补齐持久供应商的内联/env/DSH来源互斥，非法混存拒绝读取和保存，DSH合法内存解析副本保持可用。工作流检查在JSON编码前递归脱敏，覆盖转义凭据、嵌套选项与检查期间环境轮换。Retry-After及毫秒冷却提示有界处理，避免极端值掩盖原429；不迁移旧配置或任务。

- 修复独立Flow CLI缺少音视频首次候选装配：创建不生成，继续沿原Run/Task执行或观察。转写本地音频在取得写权、保存原Attempt后按实际账号上传，上传取消停止候选链；根忙零上传。视频重试要求明确`video_mode`并重新提供对应媒体，DSH简化入口仅显式创建文生视频，防止旧图生/数字人输入丢失后静默降级；不迁移Task或扩大固定视频Flow范围。

- 修复DSH启动接管旧任务时遗漏连接引用解析：保留原协议和远端ID，连接暂不可用不再把v1任务误判失败；关闭时排空解析，凭据不落盘。Core恢复同时补齐已明确未受理、最终失败尚未落盘的中断状态，沿原Attempt收口，不继续候选或重复生成。

- 修复已接收Operation的写入排队超时/满员会拖垮整个执行服务的问题：单项失败持久保存、其他工作继续，短终态写入安全排空；真实存储/清理故障仍保留租约。内置媒体提交禁止自动跟随重定向，保持原受理未知且不切换候选重发；正常媒体下载继续可用。

- Core原生改图/转写创建统一检查来源作品授权，HTTP/MCP及原Key接回不再借创建绕过来源读取限制；保留已授权的共享图片及无绑定导入规则，创建不上传、不生成。

- 修复显式直连/代理传输中的原生 `FormData` 与 `Request` 互操作：上传保留 multipart 字段、文件和长度，Request 保留覆盖参数、正文、重定向与取消；不修改全局 fetch 或重放失败请求。补充真实本地 CONNECT 与调度回归。

- 修复百炼文生视频尺寸分隔符：Core/工作台常用的 `832x480` 在DashScope传输时转换为厂商要求的 `832*480`，保留原Run输入与身份；已失败的远端任务不自动重提。

- 修复真实百炼TTS暴露的WAV字节被记录为MP3的问题：新音频交付按有限文件头确认MIME和后缀，保留原字节，生成结果可直接作为转写来源；无效响应仅标记交付失败，不重新合成，不改写已有作品。供应商工厂的已知配置错误返回安全400，保留关联诊断；更新网络端口迁移后过期的lint守卫。

- 整理[beta支持范围与兼容约定](docs/BETA_SCOPE.md)，明确最小插件面、主要用户入口、数据门禁和平台/真实账号证据的区别；发行按beta渠道，平台矩阵按同一提交核销。旧万相视频模型的官方参考指向legacy协议页。

- 新增独立[万相 Provider 模板](templates/provider-starter/README.md)与[最小契约审查](docs/PROVIDER_PLUGIN_CONTRACT.md)：统一工厂接收 v1 只读上下文、当次解析的凭据及 Core 借出的 fetch；Core 管理完整正文/多跳、调度和关闭，旧窄扩展用法保留。模板实现公开异步协议，显式确认目录/模型池，经普通媒体 MCP 使用并恢复原任务；已完成受控接口验收及百炼北京 wan2.6-t2i 单账号真实交付，不代表全部账号或已发布 alpha.1 支持。

- 新增显式[有界媒体调度](docs/MEDIA_SCHEDULING.md)：`api/web serve --scheduler-config` 保留单根单写者，媒体网络等待可并行，短写入串行接回；HTTP正文并发、滚动派发RPS与远端未结束Task分控，供应商/模型可进一步限制。模型冷却先等候，逐项取消、原Task恢复与未知受理不重提；Operation短接收不再等待整次网络，Web显示临时等待原因。缺省仍串行，未知插件业务保持独占，无新依赖、自动迁移或日常重启。

- Core新增[网络出口页与Doctor](docs/NETWORK_WORKBENCH.md)：独立owner开关、节点/池/供应商绑定、候选排序、编辑取消与引用保护，沿用私有文件和CAS，不自动迁移旧配置。供应商/功能池显示配置出口，原任务显示已记录路线；静态检查来自实际Core进程，明确点击后才进行一次有界、无Provider Key的GET和可选IP观察，支持取消、区分上游状态与未知TUN。普通MCP不获得资源/环境或检测权限，未修改日常代理、依赖或核心存储格式。

- 新增[供应商出口绑定与HTTP/HTTPS代理](docs/NETWORK_ROUTING.md)：显式新v2网络文件与Provider目录包装、固定/有序出口、未绑定继承环境；实例使用Undici7.30.1，不改全局代理或系统路由。只在业务发送前的连接预检选择备选，收到POST后断线保持受理未知、不换出口/模型重发；Task3与Flow从首次保存记录网络要求和派发路线，Core存储失败停止出站。受控真实代理、原任务跨Node进程换允许出口恢复、CLI/API和实际包验证通过；旧文件/任务不自动迁移，公开网络SDK继续后续。

- 新增[出口节点与池资源管理](docs/NETWORK_RESOURCES.md)：独立显式私有文件及本地owner CLI，HTTP/HTTPS地址、认证环境引用、固定/有序候选与空池草稿、启停/引用删除保护、版本与字节修订门禁、写前备份和原子替换。资源命令不联网、不启用路由；供应商绑定、实际路由和上述Doctor单独显式启用。

- 增加[Provider实例级出站网络基础](docs/PROVIDER_NETWORK.md)：内置媒体适配器、模型目录及共享候选/原Task装配可注入独立客户端，跟踪完整正文、多跳上传和下载后再关闭，保留同步错误映射。未配置保持原联网行为，显式请求失败不隐式回退；上传和转写错误响应释放正文，下载在出站前准备本地目录，避免存储失败留下未读响应。基础端口不切换全局代理，资源与实际路由由上述独立增量提供。

- 修复凭据引用复查发现的摘要脱敏与目录导入遗漏：长 Key 在展示字段中先脱敏再截断；CLI/注册协议/旧目录刷新拒绝把上游直接回显的认证值导入为模型 ID，保持原配置/完整缓存，并按实际请求捕获值处理失败消息。HTTP/CLI提供明确的安全错误码。

- 新增可选[供应商环境凭据引用](docs/PROVIDER_CREDENTIALS.md)：Web/CLI 显式保存 `apiKeyEnv` 名称，区分未就绪/已就绪/值无效，调用内存解析与精确脱敏；保留原内联 Key、owner 管理权限和旧 Task 绑定，轮换后查询原任务，不增加环境读取 MCP 工具、不自动读取 `.env` 或迁移配置。已发布 alpha.1 尚不包含此功能。

- 新增[独立插件模板与开发说明](docs/PLUGIN_DEVELOPMENT.md)：独立身份/版本的真实图片业务复用公开对照板实现，贡献 Web 页面和 PNG 预览器；新目录初始化、明确启用/授权、原 UUID 恢复及包外自检，不新增 Core 接口或生产依赖。模板随beta.1分发，旧alpha.1不包含该目录。

- Core Web/MCP 新增[固定文生视频流程](docs/VIDEO_FLOWS.md)：显式新 v4 根、实际模型候选和尺寸/时长、原 Run/Task/Operation 恢复、本地停止、视频作品分类及 MP4/WebM（≤32 MiB）播放下载；MCP 由用户选择 video-generate，标准资源引用/读取逐次校验授权，连接 Skill 同步生成指导。旧根/旧授权不迁移扩权；受控回归之外，另完成百炼北京 wan2.2-t2v-plus（832×480、5秒）真实单例的原任务重启接回、MCP及Web播放下载验收，不代表其他上游或客户端均已验证。此功能随beta.1分发。

- Core 客户端页串起选择/授权、配置导出和接入核对，增加授权摘要、同/异机提示及草稿保护。配置生成、Iris 端只读配置检查、客户端握手/可选声明分开记录；检查不建立桥或调用模型，工具范围来自实际目录与 scopes，历史和自检不冒充 Agent 接入。切页/退出取消读取并清除私有预览，迟到复制不覆盖新页面；未增加 API、权限或持久格式。见 [MCP 连续接入](docs/MCP.md#工作台连续接入当前源码)。

- 默认 Core 工作台新增只读“插件”页，集中展示加载身份/版本、Core 兼容范围、五类贡献、实际业务与页面启用、准确客户端授权和握手记录；区分缺失版本、权限缩减、未选择调用工具和撤销。目录或授权读取失败分别显示，详情默认折叠；查看和重新读取不执行业务、测试模型或自动授权。启用继续使用[明确启动配置](docs/PLUGIN_STARTUP.md#查看插件状态当前源码)。

## [0.3.0-alpha.1] - 2026-10-30

0.3 首个预发布：独立 Core 工作台、通用 MCP 和显式插件贡献与原 DSH/CLI 共用持久执行和作品。通过 `alpha` 通道获取，稳定 `latest` 保留 0.2.7；现有数据根不自动迁移。范围、入口与限制见 [发布说明](docs/releases/0.3.0-alpha.1.md)。

- 发布工作流区分稳定和 alpha/beta/rc 渠道，预发布明确使用 npm dist-tag 与 GitHub prerelease，验证远端版本及渠道；新增实际 Shell 隔离回归，预发布不占用稳定版入口。

- Windows 短路径与 Core 物理根统一认证记录身份和凭据目录边界检查，保留原默认认证目录映射与严格校验；媒体下载明确等待输出文件关闭后再发布或清理。补充 Windows 测试路径、Python TOML UTF-8 和正常关闭事件的跨平台回归，原强杀与租约恢复保护保持。

- 统一插件图片来源的目录、预览和执行权限：带图片输入的业务共享同一数据根内 ≤8 MiB 的 PNG/JPEG/WebP，其他业务的调用和历史仍分别授权；无图片用途的业务不再默认读取裸图片。图库读取遇到维护提交窗口中的缺失文件时，在确认写者活跃后改报写入繁忙，真实损坏继续报错。CLI 启动测试改用单调时钟，补充超时双时钟与子进程诊断，保留原限额。

- DSH 的 Core 作品、任务和高级诊断刷新只接受最新请求的结果，卸载后的回包不再更新界面；旧错误和结束加载回调也不能覆盖当前请求。

- 修复普通视觉成功改写供应商配置和健康时间导致的设置草稿冲突，保留媒体任务与显式实测证据；补齐 React 测试夹具及路线图守卫。修复租约准备文件中断后的安全初始化、插件原 UUID 重试唤醒、DSH 晚到服务与释放回滚、桥接业务选择及 MCP 可选元数据阻塞。上游 JSON/媒体下载增加累计限额，交付保留错误类别；DSH 展开入口补键盘语义，legacy 视觉不再把截断结果当成功。

- 重组中英文 README，以 Core 工作区和实际入口覆盖为主线，分别说明稳定 0.2.7 的 DSH/CLI 与 alpha Web/MCP/插件能力；新增 [Core 从零启动](docs/CORE_QUICKSTART.md)及英文正文附中文标题的 [Agent 接入指导](docs/AGENT_CORE_QUICKSTART.md)。更新实际候选包的默认背景工作台截图及来源，保留历史真实生成和 DSH 真机证据；本轮媒体为受控回放，不代表新增付费模型/GPU 验收。

- Core [模型服务](docs/PROVIDER_SETTINGS.md)拆分供应商、功能模型池与健康检测：六色浅光谱区分候选、近期成功和受阻原因，全局池独立保存并可手动排序。供应商支持停用/恢复、影响预览与确认删除，当前根的未完成/可恢复依赖阻止删除，作品和历史保留。连接检查只读，保活默认关闭且仅本次服务有效；媒体验证先打开指定模型草稿，点击创作按钮才进入持久任务，真实成功受理记录精确健康证据。两类编辑页补齐返回/取消确认，长页保留退出登录入口；不增加依赖或迁移配置。

- 新增[Core 启动与插件启用](docs/PLUGIN_STARTUP.md)：`plugins list/inspect`、明确 JSON 入口/业务/Panel 选择及 `api/web serve --plugin-config`。`--token-dir` 支持原命令重复启动，每次新建私有会话文件、保留旧文件，固定端口与原连接目录继续使用 MCP 配置。启动失败和信号退出按服务/runner → 插件顺序收尾；加载不授权，不自动安装、扫盘或修改客户端。

- 新增可选[多图对照板](docs/CONTACT_SHEET.md)真实业务：只使用公开插件 SDK 和现有 Sharp，把已有图片排成新 PNG。显式启用后复用 Core 单根 runner、持久 `plugin.execute`、原 UUID/输入门禁及预留输出身份；Web 有制作入口和不依赖插件实现的业务记录页，连接按准确依赖选择后通过通用 MCP 目录/执行工具使用。安装不授权；重启不自动重做，缺失/升级插件和缩权均明确检查，原记录/已入库作品保留。验证包含实际图片、官方 MCP 双传输/协议、Chromium 和两个 SIGKILL 窗口；仍为 alpha 实验契约。

- 默认 Core Panel 支持显式组合插件页面、设置表单与作品预览，共享主题、API 客户端与登录上下文；表单默认折叠，预览按实际媒体类型选择。新增公开 `createCorePluginWorkbench` 与设置贡献类型，有限资源不开放目录；切页/退出释放挂载，错误标注贡献与阶段。整套 Panel 替换保留；设置复用已开启的 Core Provider 管理，持久业务另行显式开启。见 [Web 贡献](docs/PLUGINS.md#web-贡献和生命周期)。

- MCP接入增加通用/Claude Code/Codex/Kimi Code的8个显式预设、原生Codex TOML与Claude JSON导出、只读 `mcp check` 和 `mcp presets`；连接页保留手动/数据模板并下载正确格式，不扫描或自动配置客户端。修复Core客户端、stdio桥和HTTP网关的启动/关闭竞态，错误保留阶段、关联ID和原操作身份。原授权不扩张，Core仍显式启动；见[MCP指南](docs/MCP.md)。

- Core 新增统一能力目录：MCP/DSH 工具、授权选项、Web 会话操作及连接 Skill 同源；插件贡献列出身份、版本与接入边界，连接中心默认折叠展示。服务显式复用插件注册器，注册/发现不授权，旧工具快照不扩张。见 [能力目录](docs/PLUGINS.md#core-能力目录与授权)。

- 新增实验性 [Core 插件贡献 v0](docs/PLUGINS.md)及公开类型：五类贡献共用身份、兼容、生命周期与准确依赖。业务按明确授权进入 Core 队列，新插件 Provider 的 Task/Attempt 保存依赖并阻止跨版本误恢复；旧扩展/绑定保持。装配支持明确 CLI 配置或公开 SDK，不含安装器或市场。

- Core 工作台新增能力总览：六类媒体卡片区分实际入口、保存配置、候选与历史实测，已有功能直达真实草稿；未接入的 Web/MCP 能力说明 CLI/DSH 范围，本地工具与详情默认折叠。只读刷新不调用供应商、不覆盖未保存配置；沿用原 API、授权和存储格式。

- 统一 Core 音乐协议显示为“Chat Completions（内嵌音频）”，保留 `gemini-web-music` 配置标识。区分图片协议沿用默认与音乐必须明确选择，补齐音频流程、只读下载及认证选项的准确说明，同步供应商文档和 CLI 帮助；调用、授权与配置行为保持。

- Core Web/MCP 接入 [语音合成与音频转写](docs/AUDIO_FLOWS.md)：新专用 v3 音频执行根、固定步骤/原 Task、来源音频持久保存和 Attempt 内临时上传；播放器、纯文本转写、原字节下载和作品分类共用单根 runner。MCP 按 tts/transcribe 分组明确授权并生成对应连接 Skill，旧图片授权不扩权；原 Key、未知受理不重提和原交付缓存恢复保持。通过受控 HTTP/stdio 与 Chromium 验证，未调用真实付费模型，不迁移现有根。

- Core 工作台普通 `web serve` 默认使用[访问口令](docs/WORKBENCH_LOGIN.md)：首次设置，之后普通地址登录，默认记住设备30天并跨正常重启；退出撤销当前浏览器会话，再用原口令进入。`web login --data-root` 取地址、`web password reset --data-root` 撤销全部浏览器会话并重新设置，不修改 Core/MCP 数据。根外私有存储、异步 scrypt、独立浏览器凭据与 Host/Origin 边界；显式 Token 模式保留原一次性链接，SDK 可选启用，无新增依赖。

- Core“客户端”“模型服务”改为概览卡片与独立编辑分组，接入帮助、未接入能力和技术详情后置；供应商保留六色极浅识别、ComfyUI彩蛋与未保存草稿保护。明暗统一在“外观”，移除顶栏重复按钮和紫罗兰/玫瑰/杏色点缀选项，固定鸢尾；旧外观设置只归一点缀，背景与布局保留。见 [工作台](docs/LOCAL_WEB.md)与 [外观](docs/PANEL_EXTENSIONS.md)。

- Core 连接页补齐创建授权、导出配置和客户端启用的 MCP 指引，显示当前 HTTP 开关，并区分 stdio 桥接与 HTTP 服务。新增确认后删除连接：持久撤销、从列表移除并保留私有归档，旧凭据与旧创建 Key 不会复活；作品、任务和客户端配置保留。供应商从 ComfyUI 切回自定义时恢复此前 API 连接草稿，预设、实际协议与模式动画保持一致。见 [连接中心](docs/LOCAL_WEB.md#显式开启连接中心)。

- 修复 Core 连接页默认改图草稿夹带生图工具、创建时被拒绝的问题；“新建连接”增加提示与手机定位/聚焦。供应商切换 ComfyUI 增加模式标识和一次鸢尾扫光。旧 Token 模式使用独立标签页会话存储，刷新先只读验证；退出或401清除，浏览器禁止存储时明确提示，不自动生成。普通口令模式另支持记住设备。见 [Core 工作台](docs/LOCAL_WEB.md)。

- 现有 `iris-core` 增加 [ComfyUI 独立参考](skills/iris-core/references/comfyui.md)：先集中确认缺少的工作流/LoRA/参数要求，按真实目录选择，保留原任务恢复；区分普通 API、ComfyUI 和 ComfyUI 出图后交给 API 改图。连接专属 MCP Skill 按实际开放的目录、创建、执行和改图工具生成指导，不扩权；随包安装与自包含引用通过定向验证，DSH 三项 Skill 保持。

- Core 工作台接通 ComfyUI v1 导入、已有标量参数命名与表单预览、LoRA 双权重/种子等控件，以及原 Run 参数查看。草稿只读检查沿用已保存连接和 owner/revision 门禁，检查不保存或入队；切换模型清空覆盖，检查变化失效，生成点击固定参数，未知受理不重提。更多参数默认折叠，窄屏/深浅色与减少动画保持；未接入真实 GPU 或新增 MCP 权限。见 [ComfyUI 入口](docs/IMAGE_GENERATION.md#comfyui-入口)。

- 按 ComfyUI 官网及官方 `fe298e4` 源码复核请求/队列/历史/取图与 LoRA 元数据；更新兼容边界和 SaveImage 测试定义，保留旧版无数据输出的节点兼容。API 图中的越界整数也在模板边界拒绝，避免大种子被 JavaScript 静默舍入；真实 GPU 仍待验收。

- DSH 工作台增加 [ComfyUI 专区](docs/IMAGE_GENERATION.md#dsh-工作台入口03-alpha)：无需密钥的已有服务连接、API 图/Iris 模板导入、明确节点与公开参数、只读检查和同名替换保护；原画图与泡泡卡片接通 LoRA 双权重等参数，额外设置默认折叠，并加入遵循减少动画设置的短暂鸢尾扫光。保留旧模型管理中的工作流字段，更换模板清除图片健康证据；不另起服务、不安装模型、不宣称真实 GPU 已验收。

- ComfyUI 后端增加明确参数槽位（含 LoRA 双权重、负面提示词与种子）、官方节点定义的只读检查，以及首次提交前检查；CLI、Core 创建 API 和所选文生图 MCP 接通参数快照与原 Key 冲突保护。v0 固定模板保持，带参数的新 Run 由旧读取者拒绝；Core 与 DSH 参数界面均已接入，未宣称真实 GPU 验收。见 [参数模板与检查](docs/IMAGE_GENERATION.md#comfyui-参数模板与只读检查后端)。

- 新增 [Core 独立文生图与 ComfyUI 入口](docs/IMAGE_GENERATION.md)：显式新 v2 执行根、固定生成步骤/Task、原 Key 恢复和选择下载；Web 分开生成/修改，MCP 新能力由用户明确选择，旧 12 工具授权不扩张。ComfyUI 通过现有 Provider 扩展框架连接已有服务、导入 API 工作流并绑定输入/输出，使用原任务队列/历史/取图，不发送全局中断、不安装服务。受控 HTTP 与浏览器验证不等于真实 GPU 出图。

- Core 默认 Panel 改用白色主体与六色 105 度鸢尾点缀，新增本地外观/背景、受限主题 JSON 和显式可信 Panel 资源清单，API/CLI/MCP 独立。见 [Panel 与外观](docs/PANEL_EXTENSIONS.md)。
- 新增 C3 [供应商与模型设置](docs/PROVIDER_SETTINGS.md)：独立 owner 开关、非秘密投影、保留/替换/清除 Key、revision 冲突和单次原子保存；目录/手填模型、六类用途及全局自动/手动/停用。设置不生成媒体、不迁移格式、不接管 harness 登录；显式媒体实测沿用 CLI，Web 验证草稿入口见本节模型服务更新。

- 新增[Provider 扩展首版](docs/PROVIDER_EXTENSIONS.md)：实例级协议描述/工厂、版本与重复注册检查、等待在途调用后异步释放；CLI/API 显式加载可信本地模块，内置协议与外部协议共用候选、目录、模型级覆盖、实测及 Task 恢复。实验性窄包入口不等于完整 SDK；保留原 binding/存储格式，不自动安装插件、扩张功能授权或迁移数据，DSH 默认内置行为保持。

- W1c 将 Demo 布局迁入真实 [Core 工作台](docs/LOCAL_WEB.md)：创作画布、右侧固定输入、真实作品筛选和独立连接页，支持深浅、窄屏、并排/叠图与放大。显式启用权限后可选图、改图、观察原任务、本地停止、按版本保存选择及下载；默认仍只读，刷新和回包丢失恢复不自动生成。HTTP 列表增加选择筛选/计数及有限结果摘要，不改变 CLI/MCP 列表或 Core 数据格式。

- 新增 W1b [工作台请求核对与刷新恢复](docs/WEB_RECOVERY.md)：owner 按原上传/创建 Key 只读定位，session 提供稳定根身份；有限媒体客户端合并重复活动动作，显式重试保留原 Key，刷新和换根不自动生成。有界 sessionStorage 只存动作身份，不存 Token、Prompt 或文件；核对面板默认折叠，W1c 已接入真实创作控件。不改 Core 数据格式或 MCP 授权范围。

- 更新源码树的独立 Web Demo：创作画布、作品筛选和连接草稿三个页面，支持浅/深色与窄屏，运行详情和工具预览默认折叠。演示使用标签页内存与内置样图，不调用模型、不写 Core；Demo 与预览脚本不进入 npm 包。见 [交互预览](docs/WEB_PROTOTYPE.md)。

- 新增显式 `api/web serve --allow-selection`：仅 owner 可提交原图/结果及当前 Run 版本，同 writer 核对并原子保存；旧版本冲突，同版本重复选择不重写，不调用 Provider。创建、执行与选择开关不依赖连接管理，仍分别显式启用；默认只读、MCP 权限保持。页面选择遵守同一门禁，见 [持久选择](docs/LOCAL_SELECTION.md)。

- 连接中心新增纯数据模板导入与按有效工具生成的 MCP Skill：模板只选择传输/JSON 格式，不增加权限；英文说明附中文标题，下载后通过 `skills install/status/uninstall --bundle` 显式安装，复用摘要、更新归档与本地修改保护。配置和 Skill 按当前服务权限取交集，原 `iris-core` 及 DSH 三项 Skills 保持。见 [连接专属 Skill](docs/CORE_SKILLS.md#连接专属-mcp-skill03-alpha)。

- 新增显式 Core 连接中心：根外私有档案、稳定创建身份、修订保护、自由命名、媒体/工具/操作权限选择、stdio/HTTP 配置导出及持久撤销；官方 SDK 的客户端名称/版本以自报事实记录，不扫盘判断安装状态。可与同一有限执行服务组合，媒体权限独立启用，DSH 原生配置与 Skills 保持。见 [连接中心](docs/LOCAL_WEB.md#显式开启连接中心)和 [连接契约](docs/CORE_CONNECTIONS.md)。

- MCP 默认采用 generic 连接，新增明确功能/工具选择、`mcp capabilities/config` 和 stdio 配置导出；`api serve --allow-mcp` 提供标准 Streamable HTTP，与 stdio 共用官方 SDK 工具工厂和现有 Core。服务端拒绝未选择的工具，旧连接按固定旧工具集读取，不自动扩权。CLI 的 HTTP 认证配置仅导出到新建私有文件，连接中心须由 owner 明确操作导出；当前媒体范围和待接入项见 [MCP 指南](docs/MCP.md)。
- 增加面向 0.3 的 Operation 存储与版本门禁：新空 Flow 根显式 `execution init`，根内 Key 派生身份、原子接收、revision/活动冲突、有限持久状态和只读 `operation list/inspect`；维护保护引用，v0 不迁移，旧 0.2.7 写者拒绝 v1。见 [Operation 说明](docs/LOCAL_OPERATIONS.md)。
- 新增显式 `api serve --allow-execution`：独立 runner 租约、真实 Provider 装配、单次继续、持久 202/原 Key 接回和本地停止，重启只标记中断，不自动生成或观察。连接身份/根 UUID/scopes 握手、官方 SDK `mcp serve` 与 DSH 可选共享 Flow 工具共用同一 Core 服务；原 DSH 媒体/Skills/UI 保持，页面按独立权限启用。新增依赖官方 MCP Server/Core 2.3.1 与 Zod 4.6.7，见 [Core 服务](docs/CORE_SERVICE.md)和 [连接契约](docs/CORE_CONNECTIONS.md)。

- 增加面向 0.3 的 Core 工作台 `web serve`：显式本地会话、持久图片流程历史、认证原图/结果和已选作品原字节下载；登录按标签页保留，刷新只读验证，详情默认折叠。复用现有 API 的 Bearer/Host/Origin，固定静态资源随候选包分发；默认只读，媒体写入、执行与选择由独立开关明确启用。原 Demo 保留，npm 0.2.7 尚不含新入口。见 [本地工作台](docs/LOCAL_WEB.md)。

## [0.2.7] - 2026-10-22

0.2.7 修复宿主截图集成，并提供宿主无关的图片流程、本地 API 与显式 Core Skill 安装器。DSH 沿用 12 个准确版本；独立 Web 仍是面向 0.3.0 的源码演示，尚未连接真实执行入口。英文发布说明附中文摘要，见 [0.2.7](docs/releases/0.2.7.md)。

- 增加显式 `skills install/status/uninstall`：从当前 npm 包复制 `iris-core` 到 Kimi 或自定义扫描目录，记录版本/摘要并保护本地修改；升级与卸载保留根外备份，状态只读，安装/卸载支持 `--dry-run`。不添加 npm 自动安装钩子，不改 DSH Skill 注册或模型/MCP 配置。见 [Skill 安装](docs/CORE_SKILLS.md#显式安装检查与卸载)。

- 增加宿主无关的 `iris-core` Skill：英文正文附中文标题，指导图片导入、生成、续作、任务查询与作品导出，通过现有 CLI 执行，配套参考随候选包分发。DSH 原有三项 Skill 与注册保持；不代表正式 MCP 或独立 UI 已接入。见 [Core Skill](docs/CORE_SKILLS.md)。

- DSH 的 Core 装配接入实例应用队列：工具、动作和工作台显式使用插件实例，连接解析引用、任务观察与启动接管归实例持有。卸载取消并等待在途操作和租约释放，失败保留现场；原根、数据格式、协议和计费规则保持，legacy 存储另行迁移。见 [DSH 实例运行时](docs/DSH_RUNTIME.md)。
- 增加显式本地创建 API：新空 Flow 根执行 `api init` 后，`api serve --allow-local-writes` 可上传静态图片和创建 Run；同 Key 使用持久意图/预留身份接回原结果，不重复创建。请求/业务提交共用一次 writer，补齐未完成引用与 writer 版本检查，成功作品显式删除后不自动复活。默认只读，未开放生成/取消接口，不迁移原根。见 [本地创建](docs/LOCAL_CREATION.md)。
- 本地 API 拒绝未完成上传时先发送完整错误，再丢弃剩余正文并关闭，避免 Windows 客户端先收到连接重置。大小、鉴权、并发和超时限制保持；拒绝不创建作品或消费 Key，停止服务可关闭尚未结束的正文。
- 增加显式 `api serve` 默认只读本地入口：固定回环监听、独立 Bearer 与 Host/Origin 边界，提供模型/流程白名单投影、受控图片及已选择作品下载。会话 Token 写入新建的根外私有文件，不进入 stdout 或 URL；GET/HEAD 不写 Core、不调用 Provider，执行/取消尚未开放。Demo 保留原样。见 [只读 API](docs/LOCAL_API.md)。
- 源码树保留面向 0.3.0 的独立 Web Demo，展示选图、状态、并排/叠图比较、选择与下载，运行详情默认折叠；界面与交互细节留到 0.3.0 阶段统一润色。当前仅使用内存演示和内置样图，不连接模型、不计费、不写 Core，也未接入只读 API；写操作契约仍待实现。见 [Demo 说明](docs/WEB_PROTOTYPE.md)和 [API 契约](docs/LOCAL_API_CONTRACT.md)。
- 增加显式 CLI 固定改图流程：专用数据根、私有输入、稳定步骤/Task 绑定、继续执行、比较、选择和导出；同步保护 Flow 引用，缓存原任务的完成结果并复用预留作品 ID。未知受理不重新生成，旧根不自动迁移，尚未接入真实 Web 执行入口。见 [图片流程](docs/IMAGE_FLOW.md)。
- 0.3 前置：增加实例级写队列与操作级取消/释放，CLI 图片生成、导入、比较、作品查询/导出和单项任务查询开始共用内部应用运行时；命令参数与既有 Task/Artifact 格式保持。
- 宿主 HTML 截图优先使用显式 `DSH_WEB_BASE`，否则从公开的监听 host/port/protocol 取得实际地址；兼容动态端口和通配监听地址。旧宿主没有可靠地址时仍回落到 3080 并在诊断中提示，公开媒体链接保持原基址约定。
- 宿主诊断区分浏览器接口存在与截图实测，新增主动“截图自检”、取消、错误说明及折叠预览；自检复用 HTML action 生成一张本地作品，不调用模型，默认诊断和刷新仍不打开浏览器。
- 修复 DSH HTML 截图与浏览器保存目录限制的冲突：显式请求 PNG 并接收返回的图片数据，经现有 Core 保存作品，不再要求浏览器写入 Iris 数据根。
- 修正浏览器调用的取消参数，补齐打开会话期间取消后的关闭与临时目录清理；导航、截图失败时保留原始错误。
- 宿主截图返回数据须为有效 PNG/base64，最多 64 MiB；实际尺寸沿用独立 Chromium 后端的单边 16384、4000 万像素上限。HTML 沙箱与资源限制保持。

## [0.2.6] - 2026-10-19

0.2.6 的重点是减少重复配置，并让模型候选与当前连接保持一致：复用 DSH 连接、可选功能自动池、按需目录同步和能力检测。旧名单、空配置及任务恢复边界保持。升级后需重载 DSH 服务端并刷新页面，见 [发布说明](docs/releases/0.2.6.md)。

### Added

- DSH供应商连接引用：工作台可选择已有连接，地址和API Key在操作时由宿主解析，避免重复保存密钥；协议、模型用途及功能策略仍需明确确认。支持公开API Key凭据来源，缺少宿主接口、OAuth或自定义认证时说明限制。见 [连接复用](docs/DSH_PROVIDER_CONNECTIONS.md)。
- 六类功能可选择自动池、仅用所选模型或停用。自动池按稳定顺序使用已确认用途的合格模型，明确未受理时安全切换；显式指定只调用该项，未增加跨请求轮转。旧名单与缺失/空分配保持原行为。见 [功能模型池](docs/FUNCTION_MODEL_POOLS.md)。
- 首次配置可在确认模型用途时同时启用所选功能的自动池，免去二次分配；工作台展示候选数和配置缺口。后续发现条目待确认，不静默扩池；配置与候选预览不发起生成。
- 功能池切换采用页面内确认与逐项保存反馈；慢响应时防止重复提交，保存结果不明时可只读核对。识别尚未加载新策略的服务端并暂停切换，避免旧接口返回成功却未启用自动池。
- 工作台新增“能力状态与检测”：六项能力卡、中文检测直达入口、只读配置检查与单模型实测详情；页面内确认、逐项进度、防重复提交和未知结果提示。视频、音乐、转写引导到真实任务，适配深浅主题及手机布局。见 [能力健康](docs/PROVIDER_HEALTH.md)。
- 工作台统一分区卡片、标题、按钮及表单样式，收紧卡片留白和控件间距，保留手机点击尺寸。能力检测默认折叠保留摘要，功能池、创作工具、偏好、诊断和历史默认收起，入口显示“展开/收起”。检测跳转自动展开目标分区，折叠期间保留正在执行的请求和结果。
- 模型目录采用完整快照，自动请求前按需刷新、成功缓存 10 分钟，失败保留旧目录。工作台新增默认折叠的同步摘要与变更信息；新增模型仍需确认用途，不删除旧模型。见 [目录与候选规则](docs/FUNCTION_MODEL_POOLS.md#目录更新与候选可用性)。

### Fixed

- 工作台折叠提示改为只渲染当前状态的一条文案，关闭显示“展开”、打开显示“收起”；重新加载客户端时原位更新旧样式，修复旧样式残留导致两个提示同时显示的问题。
- TTS 不再把已知实时语音及尚未接入的语音系列当作普通 HTTP 模型检测或自动选用；缺少专用音色的复刻/设计模型跳过空样本检测，保留历史证据。`Model not exist` 提示具体模型、请求域名及地域/协议排查方向；不自动修改个人模型或重试。
- 当前连接明确返回模型不存在后，按模型与能力隔离后续候选，保留历史成功和手工配置，支持单项实测恢复。CLI、DSH 与 Agent 共用判断；目录发现不再把视频混合音频或音频理解误判为独立 TTS/转写能力。

### Security

- 媒体 Provider Adapter 在错误截断前移除本次已知 API Key，覆盖无厂商前缀的密钥及错误码回显，避免进入公开错误与任务记录。
- `sharp` 最低版本升至 `0.35.5` 并同步锁文件，处理预编译 librsvg 的高危公告 [GHSA-wq5f-xc86-pv6w](https://github.com/lovell/sharp/security/advisories/GHSA-wq5f-xc86-pv6w)。自定义系统库的部署仍需单独检查。

## [0.2.5] - 2026-10-16

### Changed

- 恢复当前功能在旧DSH上的支持：准确覆盖0.1.2-rc.1、0.1.5-rc.1/rc.2/rc.3、0.1.7-rc.1/rc.2、0.2.0-rc.1/rc.2及0.2.1-alpha.1/alpha.2/alpha.3/alpha.4；同步engines、可选客户端peers与Doctor。旧宿主共用当前Core、Music、图片导入和原生Qwen改图，Node最低仍为22。见 [兼容矩阵与验证范围](docs/DSH_COMPATIBILITY.md)。

### Fixed

- 默认视觉按宿主接口能力启用精确路由，修复旧SDK已有相同API却被版本号判断送入历史路径、可能返回空结果或忽略失败终态的问题。

## [0.2.4] - 2026-10-15

### Added

- 图片持久导入：工作台“导入图片”、`iris_import_image`及CLI `artifact import`共用本地命令，保存最多20 MiB的静态PNG/JPEG/WebP，保留原字节与源文件。导入ID可继续看图、改图和导出，不调用模型。见 [图片导入](docs/IMAGE_IMPORT.md)。
- DashScope 原生 Qwen 改图：复用生图名单、Core 原图及来源关系，支持 Qwen edit/max/plus、2.0/pro 系列与日期快照；CLI、Agent和工作台均可使用，发送副本遵守账号/模型预算。模型在具体账号及地域是否可用仍以上游响应为准。见 [Artifact 改图](docs/CLI_MANAGEMENT.md#artifact-聊天改图)。

### Changed

- DSH支持范围扩为 `0.2.0-rc.2 || 0.2.1-alpha.4`，顶层engines、现有嵌套声明、五项可选客户端peer和Doctor使用相同范围。Node.js最低22.0.0，未新增生产依赖。见 [版本兼容](docs/DSH_COMPATIBILITY.md)。
- 六类媒体/视觉功能统一为严格有序分配名单；空名单不再自动使用模型池，临时指定也须已分配。升级后依赖自动选型的功能需要明确分配，已有名单及个人配置不自动改写。见 [功能模型分配](docs/FUNCTION_MODEL_ASSIGNMENTS.md)。
- DSH默认视觉改为可排序的显式资源，指定模型失败不再回退到宿主；手动实测与旧任务恢复仍独立于新请求分配。
- 工作台改为“清空分配”，生成与改图选择器只展示所属功能名单。

## [0.2.3] - 2026-10-14

### Added

- 独立音乐生成，支持模型分配、Chat Completions 内嵌MP3/WAV、CLI/Agent工具/API和工作台试听下载；可配置有限502重试，重发保留独立任务关系。见 [音乐生成](docs/MUSIC.md)。
- 随包 `iris-use`，指导单步媒体操作、音乐、任务查询与作品交付；三项Skill共用能力和产物说明。
- 同步媒体结果的私有交付缓存。本地交付失败可沿原任务重新交付，不重新生成；完整字节可离线恢复，多产物中断复用已有作品。见 [同步交付恢复](docs/SYNC_DELIVERY_RECOVERY.md)。

### Changed

- 音乐协议选项采用通用名称“Chat Completions（内嵌音频）”，保留现有配置标识。
- 媒体编排按创作目标选择步骤，配乐保持可选；UI验收补充失败结论，移除固定调用次数限制。宿主诊断包含16工具与三项Skill。
- 用户文档补齐音乐配置、任务恢复与三项Skill，统一安装和升级说明；个人网关实验与审计记录保留在内部资料中。

### Fixed

- 提示词再次优化失败或取消时保留旧预览和手工编辑，成功迟到不覆盖等待期间的新编辑。单片段忠实整理无需模型调用，预览可查看实际指令。
- 改写使用正文交付协议，拒绝可识别的新增JSON外壳、外层围栏或整体序列化字符串，保留原稿中的合法格式。
- 显示文本模型选择原因；无效显式路由、元数据查询失败或明确缺少文本输入能力在生成前拒绝。
- 配置异常与被忽略的字段给出明确反馈。“仅恢复默认指令”保留模型、生成参数和入口开关；恢复全部设置说明完整范围，读取异常时保护原文件。见 [提示词优化](docs/PROMPT_OPTIMIZER.md)。

### Security

- 交付缓存仅保存在私有数据根，签名URL和媒体正文不进入公开Task/Artifact响应或普通日志；缓存随显式任务隔离和恢复管理。

## [0.2.2] - 2026-10-11

0.2.2 的重点是**可控提示词编辑与媒体运行可靠性**：一般功能支持忠实整理、明确改写和独立建议，Core 保留中断恢复证据，生图错误区分本地未受理与网络/正文故障。功能候选来自明确配置或可信能力元数据。Node.js ≥ 22.0.0、DSH `0.2.0-rc.2`、配置版本和生产依赖保持；详见 [0.2.2 发布说明](docs/releases/0.2.2.md)。

### Changed

- 功能候选池只采用明确模型标签、旧能力字段绑定或供应商返回的能力元数据；移除裸 DashScope 账号全能力和默认模型目录兜底，模型名称不再自动赋能。已有明确配置（含空标签）优先，分配顺序、安全 failover、复合模型身份和已受理任务绑定保持。
- 工作台与 CLI 发现保留未标注模型供手动设置，省略能力的手动添加保持未标注；工作台新增“设置功能”入口，将模型明确加入画图、视频、语音、转写或视觉功能池。未来未知能力不会被名称或通用模态推断误归入已有功能。
- Core writer 创建前原子发布 owner 意图，释放时整体退役目录，显式恢复保留可续办的记录链与原始审计证据；强杀中断不再让新租约丢失 PID。普通 writer 不自动抢占，活跃/未知/损坏或旧无 owner 的现场仍拒绝，CLI 参数与业务存储版本保持。
- 视频、音频及文本交付复用 Artifact 文件接收和分块哈希，减少 staging 到落库的整文件内存读入；本地复制失败继续保留远端成功，重交付不重新生成。
- 提示词优化系统的一般功能使用可折叠卡片，提供通用、画图、改图、视频与数字人用途、草稿预览和指令查看；默认 Prompt 按 Skills 的目标/输入/约束/输出组织。新增 `image-edit` 目标，修正 S2V 内置模板误写为首尾帧的语义；旧自定义 v1 配置保留，新目标只在内存补缺，特殊功能后续安排。
- 真实文本模型补测后强化原稿细节/否定条件保留及“只编辑、不执行”的指令；拒绝原稿和明确规则未授权的新链接、媒体 data URL 或 Markdown 媒体输出，不再作为成功预览，原文保留且不自动重试。已有合法引用、含网址的文字指令与原样组装保持。
- 一般功能默认“忠实整理”：原文片段完整、固定顺序分组，由程序拼回；明确选择“改写表达”才执行改写规则。补充建议与待确认项单独获取，默认不进入正文，支持逐条选择、采纳及撤回；手动编辑与迟到/取消保护保持。补齐正文混入媒体链接的拒绝，保留已有合法引用；旧 API 文字协议与 v1 配置兼容，模型路由不变。

### Fixed

- 生图尺寸按当前协议归一分隔符；DashScope 多模态按已确认的总像素范围校验，合法长边尺寸不再被单边上限误拒绝。本地尺寸错误明确为未受理，避免未发 HTTP 却提示受理未知。
- 生图请求和响应正文读取的网络异常保留阶段与可用的底层错误码，区分 DNS、TLS、连接/响应超时和正文中断；原生取消/超时保持原异常类型，HTTP 鉴权/参数/额度保持各自分类，DSH 即时错误显示脱敏原因。受理未知仍禁止自动重提，不凭连接报错推断长连接或擅自建议切换模型。
- 租约强杀和文件交付回归采用对应平台的退出结果与路径分隔符，避免 POSIX 假设导致 Windows CI 误判。
- 修正租约中断夹具以未规范化路径匹配 Runtime 真实路径的问题，覆盖根目录别名并统一 owner 文件名判定，避免 Windows 短路径/分隔符导致断点漏触发。

## [0.2.1] - 2026-10-09

0.2.1 的更新重点是 **完成 OpenAI 兼容图片与视觉工作流**：生成图片 → Core Artifact → 按 ID 看图/OCR → 聊天改图 → 新 Artifact，CLI 与 DSH 工作台共用同一链路。模型发现与能力分类、模型级图片协议、视觉输入和作品管理共同支持这套流程。要求仍为 Node.js ≥ 22.0.0，DSH 插件仅支持 `0.2.0-rc.2`；包名、配置版本和生产依赖保持不变。完整范围见 [0.2.1 发布说明](docs/releases/0.2.1.md)。

### Added

- 生图模型可独立设置 `imageProtocol`，分别选择 DashScope、OpenAI Images、聊天生图或 Responses 生图；省略或 `auto` 时继承账号默认。同账号的模型可使用不同接口，生成、实测和恢复按实际协议绑定，不扫描接口或自动探测。
- 聊天生图兼容非流式 Chat Completions 图片消息；Responses 支持同步单图、已完成的 `image_generation_call` 及网关图片消息。生成结果按真实字节保存为 PNG/JPEG/WebP Core Artifact，MIME、后缀和内容哈希一致。纯文字 200、缺图或未完成响应不会宣称成功或自动重提。
- Artifact ID 聊天改图：DSH `iris_edit_image`、Core 图片卡“改图”与 CLI `run image` 的 `source_artifact_id` 共用 `openai-chat-images`。修改版另存为新 Artifact，记录 `derived-from` 及来源引用，原图保留；编辑池只选择聊天生图模型。详见 [Artifact 聊天改图](docs/CLI_MANAGEMENT.md#artifact-聊天改图)。
- 独立视觉 CLI：`vision look / locate / ocr / summarize`，支持严格显式模型选择、JSON/文本、结果文件和摘要拼图输出；DSH 与 CLI 复用共享视觉业务。纯视觉不创建 Task/Artifact，主动音轨转写使用 Core。
- 看图、定位和 OCR 支持 `artifact_id`；视频摘要支持 `frame_artifact_ids`。只读核验 Core 原字节、MIME 和哈希，不要求原文件或临时导出；已有视频帧无需再次抽帧或 ffmpeg。
- 账号与模型可配置 `visionInput.maxBytes/maxDimension`，模型逐字段覆盖账号，默认发送预算 8 MiB。工作台和 CLI `models vision-input` 可设置或恢复继承；看图、OCR 分块、定位和聊天改图按实际候选准备发送副本，Core 原图、下载与哈希不变。
- 工作台统一 Core/旧版图片、视频、音频和文本，每页 24 项，支持媒体、来源和产物类型过滤、真实匹配计数。Core 图片卡直接看图/OCR/改图，识别结果可取消、复制和下载，并明确 OCR 部分完成。
- 作品详情、显式跨页选择、ID 复制与混合来源 ZIP 下载，单次最多 200 项、下载上限 128 MiB。Core 删除先预览，再确认移入可恢复回收区；恢复不覆盖冲突文件。详见 [工作台作品管理](docs/WORKBENCH_ARTIFACTS.md)。
- CLI 补齐 S2V 数字人视频、HTML 截图、账号/模型/能力分配管理、模型发现与显式实测、有界 `task wait`、分页过滤、批量查询/导出，以及 JSON 文件和 stdin 输入。
- CLI `core delete/cleanup/transactions/restore` 提供默认预览、引用和活跃任务保护、明确选择后的隔离、哈希核对恢复及失败补偿；不提供永久 purge。
- 对话泡泡增加本次改写规则、原样前缀/后缀、“只组装”、可编辑结果和原文/改动对照。规则按次传入，v1 配置保持不变；未扩展后续独立提示词优化系统。

### Changed

- 提示词优化、单图看图/重看、OCR、定位、视频拼图摘要及生成后自述迁入共享 Text/Vision Model Ports。准备与候选共用整体预算，严格检查正常终态；取消、超时、截断或协议错误停止后续生成，超长正文明确失败。
- OCR 整次操作最多 32 块、64 次生成、120 秒；先按转正后的长图切片，再按候选预算处理每块，记录实际发送尺寸与字节数，缩小时提示细字风险，区分完成、部分完成和失败。
- 定位显式要求模型返回 0–1000 归一化坐标，依据实际发送尺寸和 EXIF 方向换算回原图像素，向外取整供裁剪；接受经核验的 DSH 附件规范化，不猜测返回坐标域。
- 模型路由区分短时限流和明确耗尽。短时 429 按 `Retry-After`（默认 60 秒）冷却，以琥珀色显示；到期只恢复候选资格，不自动验证。明确免费额度或预算耗尽以红色持续停用至手动实测成功，重启后仍跳过。DSH、CLI、OCR 共用账号 × 模型规则。
- S2V 首帧与音频迁入共享 Core Attempt 上传链，各候选使用自己的账号；HTML 截图经独立 Chromium Browser Port 或 DSH 宿主保存 Core PNG。配置写入使用私有备份、原子替换和竞争写保护。
- 修改模型图片协议只使对应生图验证失效，不解除限流或耗尽停用；发现保留手工能力、协议覆盖和输入预算。原图引用参与 Core 删除与清理保护。

### Fixed

- 修复 4K 生图响应的 base64 校验触发调用栈溢出，保留原字节交付与字符、padding 校验。
- 修复视觉探针图片过小造成的能力误判，改用 128×128 红色 PNG。
- 修复 OCR 显式 `overlap: 0` 被入口默认值覆盖，以及失败块导致后续原段号丢失。
- 修复视频摘要时间戳标签未绘制、十帧以上按文件名字典序排列造成的时序错乱；交付与模型输入使用同一张拼图。
- 保护提示词写回时的新草稿、忙碌状态和结构化引用，旧请求迟到结果不覆盖新操作；不支持的显式 reasoning effort 在生成前拒绝。
- 修正跨平台 CLI 测试的文件 URL、路径、权限与信号断言；缺少可选 ffmpeg/ffprobe 时只跳过相应视频段。

### 已知限制
- 浏览器/移动端完整作品管理，以及真实异步任务重启后的 CLI 接管尚未完成验收；已有本地测试和 rc.2 服务隔离检查不替代这些验证。
- Responses 当前仅同步单图；聊天改图不支持 mask、多参考图或连续编辑历史。独立 Images 编辑与原生 Gemini/Fal 协议未在本版接入。

### 后续方向

- 继续适配其他协议，并规划 Music 音乐生成功能；均属于后续工作，不纳入 0.2.1。详见 [路线图](docs/ROADMAP.md#后续功能方向)。

## [0.2.0] - 2026-10-01

Iris 0.2.0 要求 Node.js ≥ 22.0.0，DSH 插件仅支持 `0.2.0-rc.2`；旧宿主继续固定安装 `@mokuyoaxis/dsh-iris@0.1.4`。包名与仓库名保留，第二个真实 Host Adapter 完成后再更名。

### Added

- 增加中英文 [Agent 简要 Prompt](docs/AGENT_QUICKSTART.md)，按宿主版本选择固定 npm 0.2.0 或 0.1.4，并明确 CLI、profile 与任务观察的使用边界。
- 增加 [Text/Vision Model Port v0 内部契约](docs/MODEL_PORT_CONTRACT.md)，约定共享输入、完整终态、取消/预算、安全错误与逐项迁移门禁；真实 DSH/CLI 消费者尚未切换。
- 实现 Text/Vision M1 纯契约与调用控制，包含单次/整体预算、显式候选策略、取消与晚到结果处理，并补 test-only Fake Port 和共用离线 conformance；真实适配器、提示词优化及视觉消费者尚未接入，未新增公开 export。
- 增加像素块几何母题的 IRIS 标志与图形标（彩色/单色/反白共 6 个 SVG），由 `scripts/gen-logo.mjs` 从设计矩阵可复现生成，含最小尺寸、留白与配色规范（`docs/assets/logo/`）；初始泡泡采用同源内联像素图形标，后续曲线替换见下方 Changed；0.1.x 渐变临时字标不再使用，源码文件暂留作历史兼容。
- 增加 Core 任务的注意力处置（Host 偏好式，与 legacy 体验对齐）：工作台 attention 行（失败/取回失败/受理未知）提供「不再提醒」与「移除」，已受理行提供「恢复提醒」，高级诊断保留完整记录并标注处置状态、可「恢复显示」。处置存于 `$DSH_HOME/iris/v1/core-attention.json`（0600、原子写、损坏降级为无偏好），**零 Core 写入**——任务与产物记录绝不删除。重试成功自动静默：若某 attention 任务存在 `retriedFrom` 指向它的后继且后者已成功交付，则旧任务从任务区自动静默（纯事实派生，刷新不回归；后继后续失败则静默随之撤销）。CLI 无提醒概念，不受影响。

- 发布 Headless CLI：无需加载 DSH 即可执行本地裁剪、图片 diff、视频抽帧及图片/视频/语音/转写任务，并跨进程观察任务、检查和导出 Artifact。
- Headless CLI 增加只读的 `providers list`、`capabilities list` 与显式数据根 Core Doctor；异常退出后可经 Doctor 核对并回显陈旧 owner PID，使用 `runtime recover` 写私有审计后释放租约。活跃或证据不完整时拒绝恢复，不自动解锁。
- 增加实例化 Core Runtime，提供显式数据根、单写者租约、reader、取消和有序释放。

### Changed

- 0.2.0 的 Node.js 最低要求统一为 22.0.0，npm 元数据、Doctor、README、用户指南与 CI 同步。Node 22 已包含上游退出阶段 FinalizationRegistry 无限循环修复（nodejs/node#51290）；补充确定性退出回归及最低版本重复退出验证，移除临时 GDB 取证步骤。已发布 0.1.4 的历史要求不变。
- 0.2.0 的 DSH engines、五项可选客户端 peers 和 Host Doctor 收敛到准确的 `0.2.0-rc.2`，不再声明旧 DSH 支持；已发布 Iris 0.1.4 的历史范围不变，README 和用户指南补充 `@mokuyoaxis/dsh-iris@0.1.4` 固定安装与 npm tarball 下载方式。
- 悬浮泡泡以曲线鸢尾花 SVG 替换像素块剪影，采用紫色花瓣、金色花心与青绿叶片；提供透明矢量源和按钮概念预览，保留现有健康状态与交互。
- 适配 DSH `0.2.0-rc.2`，通过真实安装服务隔离验收；未推定其他 0.2 版本兼容，已发布 npm 0.1.4 包不包含这些后续修改。验证范围见 [rc.2 适配说明](docs/DSH_RC2_ADAPTATION.md)。
- CLI、DSH 与知情重试共用四类生成的参数规范化：文本修剪、图片数量、视频时长及 size/voice 长度使用同一规则，非法参数在提交前拒绝。DSH 的 diff/抽帧工具和工作台动作消费已有 Core Command，结果保存为 Artifact 并可经 CLI 导出；宿主继续负责附件展示。
- 协议工厂改用内部注册表；媒体协议与视觉类型分别处理。导入和重载保留用户显式配置，未知协议在联网前返回稳定错误；未知端点的自动 OpenAI Images 兼容回退带 `protocolInferred` 标记，并在供应商管理区提示确认。
- CLI 与 DSH 共用配置模型解析，均接受裸模型名与供应商复合引用；运行时不再注入厂商默认模型。旧裸账号的兼容目录改为在配置写入时物化，CLI 读取不迁移配置；显式空模型池仍保持为空。
- 模型发现改为合并更新：手工项优先、保留远端未再返回的旧项、按 ID 去重，编辑已有模型也会标记为手工配置。
- CLI 与 DSH 的供应商可用性及旧分配对象解析共用规则：未声明 `enabled` 时默认启用，缺少端点或必要凭据时不进入候选链；旧 `{providerId, id}` 分配格式在两入口一致生效。
- 临时文件上传统一经过 Provider Adapter 的可选 `prepareInput` 能力；DashScope 由协议闭包持有凭据与端点，OpenAI Images 在上传前明确拒绝。上传错误统一脱敏为未受理分类，但 Core 转写的准备失败不伪造已落盘的 Task/Attempt。

- 精简 README、路线图和 Core/Host 契约，把版本施工记录留在 CHANGELOG 与验收文档。
- DSH 继续加载同一个 npm 插件入口；Core 与 Host Adapter 分离，不引入额外 daemon。
- 阿里云百炼支持独立 Workspace `mediaBaseUrl`、官方模型目录分页与能力元数据；模型池保持有序安全 failover，并保护用户手工能力覆盖。

### Fixed

- 修复 Model Port 使用超大合法 timeout 时，deadline 浮点舍入放大剩余预算而导致端口误判为非法输入的问题；剩余预算不超过原始输入，并补确定性边界回归。
- 修复 DSH 会话附件扫描丢失字节数和尺寸导致真实 `readImage()` 完整性检查失败；rc.2 默认视觉候选明确绑定 Provider/模型并先确认图片能力；客户端支持主视图持有者和无参数快照通知，并随插件卸载释放会话订阅。
- 修复 Core 知情重试直接透传外部字段的问题：转写的 `audio_url` 和图生视频的 `img_data_url` 现在分别转换为 Adapter 所需字段，保留重新提供的音频地址与首帧；未知参数不会静默丢弃。
- 关闭 Runtime 时，已接纳的操作会先收到取消信号并完成收束，避免操作尚未建立上下文就被释放。
- Artifact 导出不覆盖已有文件，检查会拒绝缺失或大小不一致的对象。
- CLI 对可捕获的 SIGINT/SIGTERM 会中止在途请求并释放写者租约；`auth:'none'` 的媒体请求不再发送空的 Bearer 头或沿用旧 Key，缺省 bearer 配置仍要求 Key。
- 修复显式租约恢复在中途 I/O 失败时引用未定义状态变量的问题；失败仍返回稳定的恢复错误码，并尽力保留原租约与审计证据。

- 明确 0.2.0 的 Core 生命周期末端边界：DSH 工作台现有删除、清空与孤儿清理只作用于 legacy `outputs/`，DSH 与 Headless CLI 都不删除 Core Task/Artifact；Doctor 只报告孤立对象、未提交 Manifest 和未解析条目。Core 删除与清理继续列入 0.2.x，不建议手工改动 `core-v0`。

### Security

- 同一物理数据根只允许一个 writer；reader 不创建、修复或迁移数据。
- Headless Command 结果和错误不返回输入文件或数据根的绝对路径。

## [0.1.4] - 2026-09-10

### Added

- 冻结 Host Adapter v0 的命名端口、能力快照、缺能力错误和 Command × Host Port 矩阵，并加入零网络纯契约测试。
- 深化两项随包 Skill：增加显式用户/模型调用策略、DSH `/name` 示例、渐进参考资料和 10 条零费用行为契约。
- 增加 test-only Local Host fixture：在无 DSH、无网络下运行确定性图片动作、Task 查询与提醒确认，并固定缺 Host Port 和未迁移动作的错误边界。
- 增加 DSH Host Adapter：集中探测并映射工具、路由、附件、会话、Browser、文本/视觉模型、Skill 和客户端 Slot 九类能力，区分能力缺失与接口不兼容。
- 增加 Provider Adapter v0 完整生命周期与零网络 conformance runner；DashScope/OpenAI Images 的发现、提交、轮询、下载和错误映射统一声明，未验证的取消能力显式标为 unsupported。
- 增加零网络 Host Doctor 与工作台诊断卡：从安全能力快照、成功注册账本和受限浏览器握手检查 DSH 版本、插件、14 个工具、2 项 Skill、4 组路由、可选 Host 能力及 4 个 UI Slot；不调用 Browser、模型或 Provider。
- 增加 Provider × Model × Capability 持久健康证据与四色 UI：灰色未配置、蓝色待验证、绿色 7 天内成功、暗红色明确认证/权限失败；真实任务与显式实测共用证据，记录脱敏来源和时间且不做后台探测。
- 增加独立作品库 v0：新产物自动入库，升级时接回已有 `outputs/`，支持分页浏览、重新索引和独立删除；清任务历史后工作台与泡泡仍能访问作品。

### Changed

- 将公开路线图切换到 0.1.4：聚焦 Host/Provider 适配边界、Host Doctor、现有两项 Skill 的 Agent 易用性深化与最小作品库；不在本版扩充 Provider、完整 Artifact Manifest 或 standalone 范围。
- 将动作、工作台 API、提示词优化、视觉后端和注册生命周期改为消费 Host Port；非空原始 DSH `ctx` 不能再作为 Command 输入。HTML Browser 渲染同时补齐 `AbortSignal` 取消与清理边界。
- 将图片、视频、转写、TTS、模型发现、能力实测、任务恢复和重新交付的供应商生命周期调用收口到 Provider Adapter；canonical `unknown` 与 `canceled` 分别保持未知事实和远端确认取消，禁止退化为普通失败。
- 健康状态按当前 failover 候选保守汇总：任一近期成功即绿色，有待验证路径即蓝色，只有全部候选明确认证失败才为暗红；429、网络、5xx、内容安全、取消和未知受理不覆盖近期成功。汇总时间只取决定当前颜色的候选证据；模型或能力移除会裁掉旧绿灯，空成功说明不再误写为失败文案。
- 收紧手机端泡泡面板的真实视口宽高与四边约束，补充 `pointercancel` 位置持久化，并加入实际执行工作台、进度条和泡泡组件树的运行级回归测试。
- 分离任务历史与作品生命周期：清历史只移除任务事实和 Prompt；删除单件作品、清空作品库与删除孤儿文件分别确认。作品最小索引不保存 Provider、Model 或任务关系。
- 将 DSH 支持窗口从单一 `>=0.1.2-rc.1 <0.1.3-0` 扩展为同时声明已实测的 `0.1.5-rc.1`；Host Doctor、README、用户指南、公开路线图与市场声明同步，其余预览版继续保持不宣称兼容。

## [0.1.3] - 2026-09-08

### Added

- 新增公开的 Task/Attempt v2 语义契约，以及零网络纯函数真值表；冻结受理、自动 failover、观察、取消、产物交付、旧状态兼容和移动端用户状态的不可违反规则。

- 新增最小 Provider 提交契约、脱敏错误分类、写前持久化 Hook、零网络 Fake Provider 和旧任务纯规范化器；普通提交异常默认归为受理未知，只有明确 `not_accepted` 才能自动切换候选。

- 新增 Task v2 复制落盘与单调 revision 原语，并覆盖图片、视频、转写和 TTS：一次用户请求只创建一个 Task，每次候选在 HTTP 请求前写入 Attempt；视频和转写进一步区分上传与提交 stage。明确 4xx 拒绝才允许 failover，5xx、网络异常及缺失必要响应会以受理未知停止。

- 新增图片故障注入测试，覆盖 429 后异步/同步混合候选安全切换、500/网络失败/缺远端 ID 后零重复提交、API Key 不落任务文件、同步与异步生成成功后交付失败不重新生成、未知取消及提交中断恢复。

- 图片、视频、转写和 TTS Agent 工具开始读取 v2 事实轴：交付失败会明确表述为“生成成功但交付失败”，受理或结果未知会停止等待并要求人工确认。

- 新增 Task v2 运行时故障矩阵，覆盖盯守超时、连续轮询异常、远端明确失败、重启恢复、供应商缺失、交付中断、SSE 慢消费者和人工接管；全部使用本地 Fake/fixture，不发送计费请求。

- 新增无需安装或启动 DSH 的离线 `doctor()`、`dsh-iris doctor` CLI 与 `--json` 输出；检查运行时、依赖、私有存储、配置、模型、任务、临时文件和产物，使用稳定的 0/1/2 退出码。

- 新增公开架构、安全边界和故障注入矩阵文档。

### Changed

- 将 v0.1.3 聚焦为“防重复计费与事实可信”：离线 Doctor v0 与最薄 CLI 保留在本版，完整 Host Adapter、Provider conformance 和依赖 DSH 运行时的 Doctor 扩展顺延到 0.1.4。

- 工作台、泡泡和任务详情开始消费 v2 派生用户态：排队/运行仍属于活动任务，观察暂停、受理或结果未知、生成成功但交付失败进入独立“需要处理”分区；旧任务继续按原四态显示。

- 状态快照新增进程 epoch 与单调 revision，客户端拒绝迟到快照；SSE 对慢消费者只保留最新待发状态。

- 任务详情新增重新观察、重新交付与知情重试：前两者禁止新生成提交；知情重试必须确认可能重复计费，并用新旧 Task 关系保留审计线索。

- 待处理任务新增“标为已读/恢复提醒”；知情重试创建新任务后自动归档原提醒并展示关联，避免同一异常重复占用泡泡角标。只有明确的 Task v1 才显示“旧任务 · 只读”，热更新字段缺失不再误标新任务。

## [0.1.2] - 2026-09-06

### Changed

- 提示词优化器不再默认继承主会话的 High/Low thinking 档位；新增 `generation.reasoningEffort` 策略，默认在模型元数据明确支持时关闭推理，并在面板显示思考策略与输出预算，降低推理 token 挤占正文和意外增费的风险。

- 提示词优化器按 DSH `modelSelection.current` 投影读取当前会话模型，避免界面已有选择时仍误回退为“DSH 默认模型”。

- 对外展示名使用 “Iris Media for DSH”，npm 包名继续保留为 `@mokuyoaxis/dsh-iris`，安装文档始终使用完整 scoped 名称。

### Added

- 新增独立于 Iris 工作台的 DSH 对话框提示词优化器：输入区只保留无边框、无文字的 🫧 入口，进入带背景模糊和柔和光影的半透明玻璃悬浮窗；窄屏自动切换为安全区自适应、可内部滚动的底部面板。支持通用、图片、视频和首尾帧视频目标，默认使用当前会话模型，先预览后写回且绝不自动发送。

- 新增独立的 `prompt-optimizer.json` 配置：面板可导入/导出 JSON、固定其他 DSH provider/model、一键恢复 Iris 默认 Prompt，并可单独关闭对话入口；入口关闭后工作台、Agent 工具和任务后台继续运行。

- 插件启用时通过 DSH Skill registry 自动注册随包的 `iris-verify-ui` 与 `iris-compose-media`；用户无需克隆本仓库或把会话工作目录切到 Iris。

- README 首屏新增一张可追溯到供应商、模型与提示词的真实 Iris 生成图片。

- 新增 Android 16 真机截图画廊，记录通用提示词优化、图片 Prompt 优化、写回、任务成功和实际产物；公开副本统一移除 EXIF/XMP/IPTC 元数据。中英文 README 直接展示三张关键截图，根目录 `screenshots.json` 为插件市场声明四张精选素材。

- README 新增三张示意图：插件架构总览、生成任务生命周期与受理边界，以及「看图 → 重绘 → 自检」组合工作流示例（附 SVG 与可编辑 drawio 源文件）。

- 新增英文版 `README.en.md` 并在两份 README 顶部互设语言切换链接；npm 包清单纳入英文版。

- 新增 `scripts/gen-diagrams.mjs`：README 三张示意图由单一脚本再生成，每次运行同步产出 PNG、SVG 与可编辑 drawio 源文件。

### Fixed

- 泡泡快捷任务不再混入失败、取消或无产物的旧记录，只显示当前运行任务与最近成功产物；完整历史和错误仍保留在 Iris 工作台。

- 常用区与 Iris 工作台的功能状态灯改为挂载后直接读取共享供应商状态：启用的 API 且具备相应能力时常驻绿色，不再要求逐张点开卡片；当前执行报错后立即变暗。

- Cordis 运行时行 ID 改为唯一的 `mokuyoaxis-dsh-iris`，避免与另一款 `dsh-iris` 插件同装时按短 ID 相互覆盖；文档说明手动 profile 覆盖的迁移方式。

### Security

- 随包 Skill 直接从已安装的 Iris 包读取，不扫描额外项目或用户目录，也不改变默认 filesystem Skill provider 配置。

## [0.1.1] - 2026-09-05

### Changed

- 明确 ai-paint 是维护者未公开的本地前身而非用户依赖；插件默认启动不再读取其固定路径，仅在用户显式设置 `IRIS_IMPORT_WORKBENCH_CONFIG` 时由宿主本地一次性导入，已有供应商时跳过。
- `npm test` 使用 Node.js 调度器，移除 POSIX Shell 循环，保留逐文件进程隔离和失败即停。
- 对齐公开路线图与 `v0.1.0` 标签，区分当前 DSH 插件能力和未来宿主无关 Core/CLI/工作台。
- 工作台新增安全的媒体协议自动判断与显式选择；模型实测改为按能力触发，真实调用前确认，视频与转写不再提交空样本探针。
- 测试临时目录改用系统 API 并自动清理；`ffmpeg` 探测不再依赖 POSIX `which`。
- 增加 Linux/Windows × Node.js 20.10/22 CI 矩阵和发布前完整测试钩子。
- 新增标签驱动的 Release 工作流：推送 `vX.Y.Z` 标签即自动跑全量测试、校验标签与 package.json 版本一致、创建附 tarball 的 GitHub Release 并发布 npm（含 provenance；未配置 `NPM_TOKEN` 时仅跳过 npm 发布）。
- Node.js 最低版本调整为 20.10；20.9 无法解析当前图片依赖使用的 JSON import attributes。

### Fixed

- 修复 DSH 0.1.2+ Web 客户端按完整 npm 包名校验时，Iris 仍以旧短名注册而导致整个插件组合包加载失败的问题；同时将客户端依赖声明对齐新版的 Renderer/Session 服务。
- 旧配置为 `null` 或供应商凭据字段类型错误时，跳过无效内容而不使导入崩溃。
- 语法合法但根节点、供应商、模型、任务或分配结构错误的持久化文件现在会被隔离并安全重建，不再静默丢失后续更新。
- 大媒体下载改为流式原子落盘，避免把完整视频一次性载入内存，并清理失败的临时文件。
- Windows CI：Skill 测试先归一化 CRLF 再解析 frontmatter，并新增 `.gitattributes` 强制所有平台以 LF 检出（Windows runner 默认 `core.autocrlf=true` 曾致 `npm test` 失败）。
- Windows CI：`tests/pixels.mjs` 改用 `fileURLToPath` 解析模块路径；`URL.pathname` 在 Windows 上返回 `/D:/...`，拼出的非法临时目录路径使该测试进程直接崩溃。
- 上传接口竞态：写入流改为惰性创建、`.part` 清理等待 fd 关闭，空上传或提前失败的请求不再可能残留孤儿 `.part` 文件。

### Security

- DashScope 凭据在网络请求发出前绑定到阿里云官方 HTTPS 域名，阻止错误协议配置把 API Key 发给第三方端点。
- POSIX 上统一以 `0700` 目录和 `0600` 文件保存 Iris 配置、任务、上传及产物；启动时收紧既有 Iris 树且不跟随符号链接。
- `/iris/*` 默认只接受回环 Host；LAN/反向代理需显式配置 `IRIS_TRUSTED_HOSTS`，公开文档明确该列表不替代身份认证。

## [0.1.0] - 2026-09-04

### Added

- 增加文生图、文生视频、图生视频和 S2V 数字人视频能力。
- 增加文本转语音和独立的音频转写能力。
- 增加看图问答、附件重看、长图 OCR、目标定位、图片裁剪和像素差异分析。
- 增加视频抽帧和多模态视频摘要；缺少 `ffmpeg` 时只影响相关工具。
- 增加 Iris 工作台及悬浮泡泡入口，可管理供应商、能力分配、文件输入和任务历史。
- 增加浏览器上传与会话附件选择，支持在不同文件系统之间传递输入文件。
- 增加异步任务跟踪、重启恢复、状态事件推送和带授权令牌的音视频播放。
- 为图生视频和 S2V 动作补充回归测试。
- 增加仓库级 `iris-verify-ui` 与 `iris-compose-media` Skills：前者执行可重复的 UI 视觉验收，后者编排多步骤媒体工作流。
- 增加面向安装、供应商、模型池、能力分配和文件输入的 `user_guide.md`。

### Changed

- npm 发布包改用 `@mokuyoaxis/dsh-iris`，避开已被其他项目占用的无 scope 包名；运行时插件 ID 和工具名保持不变。
- 模型引用升级为 `providerId::modelId`，避免不同供应商下的同名模型发生碰撞。
- 图像、视频、语音、转写和视觉能力分别配置，不再复用含义不同的能力槽位。
- 工作台和 Agent 的视频生成统一使用同一套动作实现和参数校验。
- 生成类故障转移只发生在上传、提交或同步生成失败时；远端受理后不再自动重提。
- 供应商更新采用字段级合并，未提交的字段会保留原值。
- npm 包显式包含 README、用户指南、变更记录和 `docs/`，Node.js 版本要求调整为 `>=20.9.0`。

### Fixed

- 修复新版 Qwen Image、Wan 2.6/2.7 和 Z-Image 被错误发送到旧文生图端点的问题，并兼容新版图片结果结构。
- 纯图像编辑模型不再被自动分配给文生图能力。
- 修复文件转写使用错误模型与请求字段、未下载 `transcription_url` 结果的问题。
- 修复局部更新供应商配置时覆盖已有配置的问题。
- 修复旧任务附件在索引裁剪或重启后无法正确查找的问题。
- 修复上传中断遗留临时文件、过期上传未及时回收和文件权限不一致的问题。
- 修复取消信号未完整传递到上传、生成等待和后台轮询的问题。
- 修复 SSE 测试依赖固定等待时间而偶发失败的问题。
- 修复工作台与 Agent 视频参数和返回结果不一致的问题。

### Security

- HTML 截图页面改为不具备同源权限的沙箱环境，页面脚本无法访问 Iris 或宿主 API。
- 上传采用流式限额、临时 `.part` 文件和原子落盘，失败时会清理未完成文件。
- 修改状态的路由拒绝明确的跨站请求，媒体文件继续使用随机能力令牌访问。

[Unreleased]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.4.101...HEAD
[0.4.101]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.4.0...v0.4.101
[0.4.0]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.3.10...v0.4.0
[0.4.0-beta.2]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.4.0-beta.1...v0.4.0-beta.2
[0.4.0-beta.1]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.4.0-alpha.2...v0.4.0-beta.1
[0.4.0-alpha.2]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.4.0-alpha.1...v0.4.0-alpha.2
[0.4.0-alpha.1]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.3.10...v0.4.0-alpha.1
[0.3.10]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.3.9...v0.3.10
[0.3.9]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.3.8...v0.3.9
[0.3.8]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.3.7...v0.3.8
[0.3.7]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.3.6...v0.3.7
[0.3.6]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.3.5...v0.3.6
[0.3.5]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.3.4...v0.3.5
[0.3.4]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.3.3...v0.3.4
[0.3.3]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.3.2...v0.3.3
[0.3.2]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.2.7...v0.3.0
[0.3.0-beta.3]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.3.0-beta.2...v0.3.0-beta.3
[0.3.0-beta.2]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.3.0-beta.1...v0.3.0-beta.2
[0.3.0-beta.1]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.3.0-alpha.1...v0.3.0-beta.1
[0.3.0-alpha.1]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.2.7...v0.3.0-alpha.1
[0.2.7]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.2.6...v0.2.7
[0.2.6]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.2.5...v0.2.6
[0.2.5]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.1.4...v0.2.0
[0.1.4]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/mokuyoaxis/dsh-iris/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/mokuyoaxis/dsh-iris/releases/tag/v0.1.0
