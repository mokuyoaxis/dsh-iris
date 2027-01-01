# Core 插件贡献契约 v0（实验性）

`@mokuyoaxis/dsh-iris/plugins`（随附完整 TypeScript 类型声明）为第三方开发者提供可组合的扩展机制，支持在一个独立插件中贡献 **Provider 协议**、**持久业务操作**、**工作台页面**、**设置表单**与 **Artifact 预览器**。

> [!NOTE]
> 本文描述插件贡献的 [最小兼容面](BETA_SCOPE.md#最小插件兼容面)。想直接从可运行示例起步，请参考[独立插件开发与验收](PLUGIN_DEVELOPMENT.md)、[`templates/plugin-starter`](../templates/plugin-starter/README.md) 与 [`templates/provider-starter`](../templates/provider-starter/README.md)；准备升级至 `0.4.x` 时请核对 [0.4 升级指南](UPGRADING_0.4.md)。
>
> **公开子路径边界**：第三方插件与 Node 宿主统一导入 `@mokuyoaxis/dsh-iris/plugins`（不要依赖 `lib/` 内部文件）。`@mokuyoaxis/dsh-iris/client` 仅面向 DSH 浏览器 `ModuleLoader` 入口与 TypeScript `import type` 类型引用，不可在 Node.js 运行时直接 `import`。

## 贡献类型与设计分工

| 贡献字段 | 能力说明 | 边界与说明 |
|---|---|---|
| `providers` | 接入自定义媒体 Provider，复用 Core 任务执行、目录与恢复 | 能力范围对应既定媒体协议类型，通过工厂上下文 v1 接收凭据与网络客户端 |
| `operations` | 声明输入 Schema、模式与有限 Core 命令，接入 `plugin.execute` | 支持 `createCorePluginHost` 本地调用，或经 Web / 通用 MCP 授权执行 |
| `pages` | 注册为工作台左侧导航页，共享主题、登录与受控 Core API | 显式在启动配置选入后挂载 |
| `settings` | 注册为默认折叠的设置模块 | 开启供应商管理后可读写 Core Provider 配置（无任意插件私有仓库） |
| `renderers` | 按精确 MIME 类型（如 `image/png`）注册作品预览器 | 只读获取原始 Artifact 字节 |

**分工原则**：插件负责实现业务或协议逻辑；Core 负责输入校验、单根写入队列、Operation 持久化、权限拦截与资源释放；客户端接入权由用户在工作台单独授予。

如需继续使用原有的独立 CLI 参数（`--provider-extension` 或 `--panel`），请参阅 [Provider 扩展](PROVIDER_EXTENSIONS.md) 与 [整套 Panel 替换](PANEL_EXTENSIONS.md)；新插件统一通过[启动选择配置](PLUGIN_STARTUP.md)或下方公开 SDK 装配。

## 最小业务插件示例

```js
import { definePlugin } from '@mokuyoaxis/dsh-iris/plugins';

export default definePlugin({
  manifest: {
    contractVersion: 0,
    id: 'example.library',
    version: '1.0.0',
    compatibility: { min: '0.3.0-alpha.1', maxExclusive: '0.5.0' },
    contributions: {
      operations: [{
        id: 'count',
        version: '1.0.0',
        title: 'Count saved artifacts',
        mode: 'reader',
        commands: ['artifact.list'],
        inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false }
      }]
    }
  },
  activate({ onDispose }) {
    // 尽早注册清理回调，确保激活失败或服务关闭时也能有序释放资源
    onDispose(async () => { /* release resources owned by this instance */ });
    return {
      operations: {
        async count(_input, { core }) {
          const result = await core.execute('artifact.list', {});
          return { count: result.total };
        }
      }
    };
  }
});
```

在 Node 宿主中加载并调用：

```js
import { loadCorePluginRegistry, createCorePluginHost } from '@mokuyoaxis/dsh-iris/plugins';

const registry = await loadCorePluginRegistry({ entries: ['/absolute/my-plugin/index.mjs'] });
const host = createCorePluginHost({
  dataRoot: '/absolute/existing-core',
  registry,
  allowedOperations: ['example.library.count']
});

try {
  const result = await host.call('example.library.count', {});
  console.log(result); // { dependency: ..., value: { count: ... } }
} finally {
  await host.dispose();
  await registry.dispose(); // 先关闭所有 Host/工作台，最后释放共享注册器
}
```

> [!IMPORTANT]
> **区分运行时版本比较与 npm `peerDependencies` 解析**（完整升级步骤见 [0.4 升级指南](UPGRADING_0.4.md#第三方插件作者必读040-正式版门禁已生效)）：
> - **运行时 `compatibility`** 使用 SemVer 闭开区间（`min <= coreVersion < maxExclusive`），不支持 npm 的 `^`/`~`/`||` 语法。`0.4.x` 延续 `contractVersion: 0` 平滑兼容：声明 `maxExclusive: '0.4.0'` 的旧插件在运行时仍允许装载于 `0.4.0-alpha.*` / `0.4.0-beta.*` 预发布期，但在 `0.4.0` 正式版将被 `IRIS_PLUGIN_INCOMPATIBLE` 拒绝；涵盖 `0.3.x` 与 `0.4.x` 的插件可声明 `min: '0.3.0-alpha.1', maxExclusive: '0.5.0'`（同一比较规则允许 `0.5.0-alpha.1`，拒绝 `0.5.0`）。
> - **npm `peerDependencies`** 遵循 npm SemVer 范围规则：旧范围 `>=0.3.0-alpha.1 <0.4.0` 在 `npm install` 时不匹配 `0.4.0-alpha.*` / `0.4.0-beta.*` 与 `0.4.0` 正式版；需要同时支持 `0.3.x` 与 `0.4.x`（含预发布）安装的独立包可声明 `">=0.3.0-alpha.1 <0.4.0 || >=0.4.0-alpha.1 <0.5.0"`。第三方插件作者可按需保留原有声明，升级至 `0.4.0` 正式版前再显式扩宽窗口。

## Core 能力目录与授权

所有内置工具、能力分组、权限 scope 与插件贡献均汇总在统一的能力目录中，确保 Web、MCP 与连接专属 Skill 使用同一份真相来源：

```js
import { createCoreCapabilityCatalog } from '@mokuyoaxis/dsh-iris/plugins';

const catalog = createCoreCapabilityCatalog({ registry });
const declared = catalog.snapshot({ audioEnabled: true, videoEnabled: true, visionEnabled: true });
const selected = catalog.selectOperations(['example.library.count']);
```

- `catalog.snapshot()` 返回只读的能力分组与贡献接入状态（`access` 反映是否被服务选入装配，不代表客户端已获授权或服务已实测）。
- `catalog.selectOperations()` 校验本次装配显式开启的业务 ID 列表；注册器已关闭或存在未知/重复 ID 时直接拒绝。

## 身份、版本与兼容规则

- **契约与命名**：当前 `contractVersion` 为 `0`；完整贡献 ID 格式为 `pluginId.localId`（最多 80 字符，允许小写字母、数字、点、连字符与下划线，`iris` / `iris.*` 及 Core 命令前缀保留）。重复 ID 会报错而非覆盖。
- **独立语义版本**：插件与每项贡献分别声明 SemVer 版本；同一版本应保持可观察契约与持久语义不变。
- **激活前校验**：清单格式、兼容区间与输入 Schema 在调用 `activate` 前校验（注意 `import()` 仍会执行模块顶层代码，请只加载受信任插件）。

## 业务操作

- **有限 Core 命令与严格类型推导**：`commands` 可从 `artifact.inspect`、`artifact.read`、`artifact.list`、`artifact.lineage`、`task.inspect`、`task.list` 及写者专用的 `artifact.import` 中按需声明；`reader` 模式禁止声明写命令。TypeScript 消费者调用 `core.execute(command, input)` 时按命令名自动校验入参并推导返回类型（无需手写 `as` 断言）。
- **多模态来源输入与产出（0.3.3+）**：
  - `artifactInputs` 声明顶层字符串或字符串数组作品 ID 字段。未声明 `artifactInputTypes` 的旧插件保持默认仅限 ≤8 MiB 静态图片（零静默扩权）。
  - 新插件可通过可选的 `artifactInputTypes` 为每个输入字段声明允许的媒体类型（`image` / `audio` / `video` / `text` / `json`，由公开常量 `PLUGIN_MEDIA_KINDS` 导出），并通过可选的 `artifactOutputKinds` 声明预期的输出媒体类型（同 `PLUGIN_MEDIA_KINDS`，持久化入库时自动归类为 `plugin-image` / `plugin-audio` / `plugin-video` / `plugin-text` / `plugin-json`）。
  - 声明对应类型后，`artifact.read` 返回 `{ artifact, mediaType, bytesBase64, ...(imageBase64?) }`，有界读取上限按类型区分（图片 ≤20 MiB、音频 ≤20 MiB、视频 ≤32 MiB、文本/JSON ≤1 MiB；未声明 `artifactInputTypes` 的旧插件仍保持图片 ≤8 MiB）；`artifact.import` 严格接受 `{ image_bytes }` 或 `{ media_type, bytes }`（拒绝路径或额外字段），自动核验容器字节与 UTF-8/JSON 合法性，并由 Core 自动归类为 `plugin-*` 作品类型与写入 `derived-from` 血缘边。
  - `artifact.lineage` 为只读命令，返回单件作品的上下游派生与关联流程血缘。
- **宿主托管自动表单（`ui` 提示）与结果卡渲染器**：业务可声明可选 `ui: { category?, summary? }`。即使插件不编写任何前端页面代码，只要服务端在 `--plugin-config` 的 `operations` 中启用该业务，工作台「本地工具 → 扩展业务」也会基于其封闭 `inputSchema` 与 `artifactInputTypes` 自动渲染 CSP 安全的原生表单，支持多模态作品选择、UUID 幂等提交与产物预览/血缘查看；执行完成刷新作品列表或切换标签切回时，自动保留当前业务仍有效的来源作品（含首屏 50 条之外经核验仍存在的作品）与已填参数（仅对确认 `404` 或媒体类别不符的作品剔除）。若服务同时启用了匹配产物 MIME 类型的 `renderers`，结果卡会保留「默认预览」并提供「查看方式」下拉选择器，按用户主动选择挂载自定义渲染器。
- **封闭 JSON Schema**：支持 `type`、`title`、`description`、`properties`、`required`、`additionalProperties`（必须为 `false`）、`items`、`anyOf`、`enum`、`const`、数字上下界 / `multipleOf`、字符串长度 / `pattern` 与数组长度；不支持 `$ref`、默认值与隐式类型转换。
- **执行、同步校验与 202 异步失败查回**：`createCorePluginHost().call()` 为本地直接调用；而通过工作台或 CLI 开启 `allowedOperations` 后，调用进入单根持久 runner，记录 `plugin.execute` 与请求 UUID，支持中断查回（详见[多图对照板](CONTACT_SHEET.md)）：
  - **同步 `400`（`IRIS_PLUGIN_INPUT_INVALID`）**：参数未通过 Schema 校验，或调用方有权读取的已声明来源作品不符合媒体类别/大小上限时，在入队前同步拒绝并返回可公开的字段名、Schema 界限及期望/实际媒体类别（不回显用户私有输入值，也不向受限连接泄露未授权或不存在作品的元信息）。
  - **同步 `404`（`IRIS_API_NOT_FOUND`）**：对受限连接，新请求中任一声明来源不可见或不存在时，返回相同的错误，不创建 Operation，也不占用请求 Key。已受理的同 Key 同输入请求仍可按原授权查回。
  - **异步 `202` 与终态查回**：受理后返回 `202` 与 `operation.id`；调用方通过 `GET /api/v0/operations/:id` 或 `GET /api/v0/operations?key=<uuid>` 轮询至非 `queued`/`running` 终态。若终态为 `failed`，通过 `failureCode`（`dependency_unavailable` / `permission_denied` / `execution_failed`）判断公开原因；插件执行期抛出的底层异常与调用栈仅记录在本机服务端日志（`iris_local_api_error`），不透传给远端客户端。

### 失败诊断约定与边界

为保持 `contractVersion: 0` 与 `0.3.10 ↔ 0.4.0` 就地回退兼容，持久化 `failureCode` 枚举严格冻结为 `dependency_unavailable`、`permission_denied` 与 `execution_failed`，不向磁盘记录新增未冻结枚举值，也不向远端 HTTP/MCP 响应透传原始 `stderr` 或宿主机绝对路径：

- **插件作者最佳实践**：
  - 在处理器内部明确区分「环境前置条件不满足 / 外部工具缺失（如 `ffprobe`、`ffmpeg`）」「子进程超时」与「输入介质损坏」，在本机服务日志输出结构化、脱敏（不含密钥/令牌）的排障摘要后抛出简洁错误，由 Core 统一归类为 `failureCode: 'execution_failed'`；
  - 严格传递并响应 `context.signal`（`AbortSignal`），在收到中止信号时尽快终止子进程并抛出中止异常，使 Core 准确记录为 `state: 'canceled'` 而非普通执行失败；
  - 对依赖本机外部二进制工具的业务，建议在重 I/O 之前快速探测可用性，并在插件 README 与 `ui.summary` 中写明前置工具要求。
- **调用方排障方式**：
  - 结合 Operation 终态（`failed`、`canceled`、`interrupted`）、公开 `failureCode`（`dependency_unavailable` 表示插件缺失或版本不匹配，`permission_denied` 表示授权或 scope 被拒，`execution_failed` 表示插件运行期异常、外部工具缺失或超时）以及响应中的 `operation.id` / `requestId`，到 Core 本机服务端日志（`iris_local_api_error`）定位底层异常详情。

## Provider 贡献

- **清单与工厂上下文 v1**：声明 `{id, version, title, capabilities, configuration?}`，并在 `activate` 中实现 `normalizeEndpoint` 与 `createAdapter(provider, context)`（`PROVIDER_FACTORY_CONTEXT_VERSION === 1`）。可按需实现可选钩子 `supportsModel`、`supportsImageEdit`、`supportsVideoMode?(modelId, mode)`（声明 `t2v` / `i2v` / `s2v` 支持）与 `modelParameters?({ provider, modelId, capability })`（声明模型开放标量参数）。
- **Core 托管网络、多模态输入与凭据**：`context` 传入只读的 `{contractVersion: 1, network: {fetch}, modelId?}`，并已解析好当次凭据。多模态提交时，Core 通过 `ProviderSubmitRequest.input` 传入受控的 `ProviderMediaInput`（`firstFrame`、`audio`、`imgDataUrl`、`audioUrl`、`resolution`、`duration`、`timeoutMs`）。插件仅在方法执行期间借用 `context.network.fetch`，无需自建队列、调度或存储索引（完整规范见 [Provider 最小契约](PROVIDER_PLUGIN_CONTRACT.md)与 [Provider Adapter 契约](PROVIDER_ADAPTER_CONTRACT.md)）。
- **精确依赖持久化**：新插件 Provider 提交任务前，Core 会将 `pluginDependency` 写入 Task/Attempt 与端点绑定中。若插件缺失或版本变化，Core 会拒绝观察或重提以免误匹配；恢复原精确版本后可继续原任务，历史记录与作品始终可读。

统一依赖对象格式如下：

```json
{
  "contractVersion": 0,
  "pluginId": "example.media",
  "pluginVersion": "1.0.0",
  "kind": "providers",
  "contributionId": "example.media.images",
  "contributionVersion": "1.0.0"
}
```

## Web 贡献和生命周期

- **声明与资源固定**：`pages` / `settings` 声明 `{id, version, title, entry, styles?}`，`renderers` 另声明精确 `mediaTypes` 数组。入口须为插件目录内的本地 JS/MJS（样式为 CSS，单文件 ≤8 MiB，插件合计 ≤16 MiB），激活前即由加载器固定字节并打包隔离。工作台在流程详情与「本地工具 → 扩展业务」结果卡均默认使用内置预览，仅在用户主动切换「查看方式」时挂载匹配的自定义渲染器。
- **按内容识别（推荐用于 `application/json` 等通用 MIME）**：因渲染器按精确 MIME 匹配，对 `application/json` 或 `text/plain` 渲染器建议先校验显式格式标记（例如 `data?.format === 'palette-v1'`），遇到非本插件产物时展示可读提示而不强行渲染或报错。
- **浏览器上下文 `mount(context)`**：模块导出 `mount(context)` 并可返回清理函数（或 Promise）。`context` 提供 `container`（Shadow DOM 隔离样式）、`signal`、`dependency`、`session`（含 `audio`/`music`/`video`/`vision`/`inbox`/`outbox`/`htmlRender` 能力标志）、`theme`、宿主导航 `host`（`openRun` / `openArtifactLineage` / `sendToStudio` / `sendToLocalTool` 含 `crop`/`diff`/`html`/`mux`/`plugins`，仅导航或填充草稿，绝不代为提交）与受控 `api`（含 `runs`/`run`/`runLineage`/`artifacts`/`artifactMeta`/`artifactLineage`/`models`/`audioModels`/`musicModels`/`videoModels`/`visionModels`/`artifact`，开启供应商管理时的设置模块额外拥有 `api.providers`，开启业务执行时额外拥有 `api.pluginOperations`）；渲染器另附 `artifact` 对象。
- **卸载清理**：切换页面、折叠组件或退出登录时，宿主会触发 `signal` 中止并执行清理函数；插件需自行释放 Blob URL、事件监听与定时器。

通过公开 SDK 装配带有 Web 贡献的独立工作台：

```js
import { loadCorePluginRegistry, createCorePluginWorkbench } from '@mokuyoaxis/dsh-iris/plugins';

const registry = await loadCorePluginRegistry({ entries: ['/absolute/my-plugin/index.mjs'] });
const web = createCorePluginWorkbench({
  dataRoot: '/absolute/existing-core',
  registry,
  workbenchAuth: { directory: '/absolute/private-auth' },
  panelContributions: {
    pages: ['example.library.browse'],
    settings: ['example.library.connection'],
    renderers: ['example.library.png']
  }
});

try {
  const started = await web.start();
  await new Promise(resolve => process.once('SIGINT', resolve));
} finally {
  await web.dispose();
  await registry.dispose();
}
```

> [!WARNING]
> 同进程 Node 插件拥有当前进程权限，同源 Web 模块拥有页面脚本权限。Shadow DOM、CSP 与有限 Core 命令用于规范接口边界而非安全沙箱，请只装配经过审查的可信插件。
