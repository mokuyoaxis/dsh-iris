# 独立本地 API 契约（0.3 / I4）

**beta.3**在显式新v5根另有[视觉/OCR契约](VISION_FLOWS.md#有限-http-入口)：`vision-models/visions/ocrs`、独立作品文字/报告读取与FlowView完成度。沿用原UUID与scope/tools边界，旧根和beta.2不含这些入口。

0.3.0保留从0.2.7提供的 **I4A默认只读**与 **I4B显式本地创建**：显式本机监听、Bearer/Host/Origin、受控流程/媒体，以及主动启用的上传/创建与持久身份接回，见[只读API](LOCAL_API.md)和[本地创建](LOCAL_CREATION.md)。0.3另提供[有限执行服务](CORE_SERVICE.md)、[连接握手](CORE_CONNECTIONS.md)与[owner持久选择](LOCAL_SELECTION.md)。HTTP契约未因此冻结为完整公开SDK；历史0.2.7只包含上述I4A/I4B入口，下文beta标记说明功能加入阶段。

固定流程可通过[CLI](IMAGE_FLOW.md)或0.3的Core服务使用；[独立Web Demo](WEB_PROTOTYPE.md)保留为纯内存演示，没有接入只读API，不作为真实服务或写操作已实现的依据。

0.3 beta另有 [Core 工作台](LOCAL_WEB.md)，通过显式 `web serve` 同源提供固定静态资源；登录页不包含私有数据，API/图片仍要求 Bearer。默认只读，创建、执行和选择分别显式开启，不要求连接管理；页面按能力接入改图、比较、选择、停止和下载。npm 0.2.7 尚不含，不改变下方已发布 I4A/I4B 的能力边界。

源码另实现 [Operation 存储与版本门禁](LOCAL_OPERATIONS.md)，只在新专用根主动初始化；显式 `api serve --allow-execution` 装配 runner、持久接收/查询与本地停止，默认模式与刷新恢复仍只读。v1 根复用零生成创建，写者拒绝损坏记录；具体执行与握手以服务指南为准。

0.3 beta的 [Core 音频流程](AUDIO_FLOWS.md)另在新 v3 根增加 `/audio-models`、`/audio`、`/speeches`、`/transcriptions`、作品 `/audio` 和 `/text`，以及 Run 类别筛选。音频与图片共用原 runner/Task/Key；现有图片 `/content` 保持图片类型限制。播放/下载最多64 MiB音频或1 MiB文本，输入音频最多20 MiB且核对容器/MIME，不接收任意路径/URL。下方 I4A/I4B 表继续描述已发布图片切片，不能据此把音频入口用于旧根。

**beta.1 / 0.3.3**在显式新v4+根提供[视频流程](VIDEO_FLOWS.md)的 `/video-models`（支持可选 `?mode=t2v|i2v|s2v`）、`/videos`（`video-generate/v0`）、`/videos/i2v`（`video-i2v/v0`）、`/videos/s2v`（`video-s2v/v0`）与作品 `/video`（MP4/WebM ≤32 MiB）；在 v3+ 根提供[持久音乐流程](MUSIC.md)的 `/music-models` 与 `/music`（`music/v0`，单次提交不自动重试 502，支持 `retriedFromRunId` 血缘链接）；同时开放 owner 专用 `GET/HEAD /api/v0/outbox/files`（仅列常规裸名/大小/时间，不含宿主机路径）与 `GET/HEAD /api/v0/artifacts/:id/json`（读取 ≤1 MiB 插件 JSON 产物）。旧根不自动升级。

源码另有 owner 专用只读 `GET/HEAD /api/v0/capabilities`：返回 `contractVersion:0,state,scopeOptions,controlTools,groups,tools,media,plugins,contributions`，装配插件时附 Core 版本及准确贡献依赖。无模型密钥、数据根或可加载脚本路径；无凭据401，连接凭据403，未知查询参数400。此完整目录不表示当前用户授权或媒体健康。连接管理目录复用同一投影并另附 availableScopes/defaults 等服务选项；`session.operations` 由 Core 的 Web 映射和实际根版本、开关、授权交集生成。详情见 [插件目录](PLUGINS.md#core-能力目录与授权)，不改变已发布 I4A/I4B 的契约范围。

## 1. 实例与启动

一个服务实例显式绑定一个已初始化的专用 Flow 根和一个 Application Runtime。Provider 配置来源可显式提供，省略时仍可查看已有流程/图片，启用本地写入后也可上传；模型列表返回未配置，不能创建新 Run。由用户主动启动，固定仅监听 `127.0.0.1`；首次不支持远程监听、代理转发或自动扫描 DSH 配置。CLI 的 `flow init` 仍负责初始化新根，浏览器不能指定根路径或初始化旧根。beta.1 C3 另以独立开关提供 owner 供应商管理，只操作启动时固定的配置，见 [管理契约](PROVIDER_SETTINGS.md)。

API 使用 `/api/v0` 前缀，后续静态页面须与 API 同源。只有 HTTP 适配器负责验证外部输入、生成受控 DTO 和管理请求；不得把 `application.execute(name, input)`、现有 DSH `serveApi` 或 CLI 参数作为通用 HTTP 转发口。模型来自显式配置中允许改图的候选，Flow 继续绑定单一明确模型与 `n=1`。

I4B 的上传与 Run 创建均不生成，完成本地提交后返回 201，同 Key 接回返回 200。`api init` 先在空的已初始化 Flow 根建立请求区，`api serve --allow-local-writes` 才开放这两个 POST，不自动转换已有创作根。默认启动仍只读。

## 2. 身份与浏览器边界

- `api serve` 每次启动产生32字节随机 owner Token，CLI 通过 `--token-file` 或 `--token-dir` 写入新的根外私有文件（POSIX0600），不打印 Token。服务鉴权使用摘要和等时比较；调用进程读取私有文件，以 `Authorization: Bearer …` 发送，不进入 URL、命令行参数、Run、日志或错误文本。普通 `web serve` 改由根外私有认证存储管理口令与浏览器会话；记住设备时浏览器独立凭据保存在 origin 隔离的 localStorage，普通模式用 sessionStorage，不保存口令或 owner/MCP 密钥。刷新先 GET 验证，不开始生成，见[工作台登录](WORKBENCH_LOGIN.md)。
- 模型列表、业务状态、媒体与管理 API 均要求 Bearer 身份；owner Token 使用摘要及等时比较。不使用 Cookie，也不建立“同源就已认证”的假设。工作台主动退出经服务确认后撤销当前浏览器会话，401清除失效的客户端登录；口令模式的有效浏览器会话跨正常重启保留，进程 owner 控制令牌仍轮换。
- 普通 `web serve` 的有限登录入口为 `GET/HEAD /api/v0/workbench/auth`、严格同源 `POST /setup`、`POST /password-login`、`POST /logout`（后三者均在 `/api/v0/workbench` 下），字段和权限见[口令接口](WORKBENCH_LOGIN.md#接口与装配)。首次设置要求启动器交付的随机片段票据，没有10分钟窗口，成功后失效。`POST /setup-link` 与 `/password-reset` 只接受本机 owner 控制令牌，浏览器及 MCP 凭据不可调用。
- 显式 `--token-file` / `--token-dir` 的旧工作台模式保留 `POST /api/v0/workbench/login`、`/login-link` 和10分钟一次性链接；票据与浏览器身份仅在进程内保留摘要，服务重启失效。口令模式拒绝这两个旧接口。`api serve` 不开放工作台登录入口，MCP仍使用连接专属凭据。
- `Host` 必须精确匹配实际监听 authority。带 `Origin` 的请求仅允许该页面精确 origin；`Origin: null`、外站 origin 和不匹配 Host 拒绝，不采信 `Forwarded` 或 `X-Forwarded-*`。无 Origin 的本机 CLI 请求仍须通过 Host 与 Token 检查。不同 origin 的 OPTIONS 不开放 CORS。
- 公开工作台首页允许外站顶层GET导航，以便直接点击登录链接；必须是document/navigate，不把此例外用于iframe、脚本、外站fetch或业务API，Host和已有Origin检查仍保留。
- 当前 API 响应使用限制性 CSP。未来页面的脚本/样式只从本站加载，无内联脚本、第三方资源、对象、框架嵌入或表单提交；用户内容用文本节点展示，媒体通过带认证的 fetch 获取 Blob 后展示/下载，不将 Token 放入 `<img>` URL。
- JSON、状态、媒体和错误响应使用 `Cache-Control: no-store`、`X-Content-Type-Options: nosniff`；API 不重定向到 Provider URL。首切片仅为意外服务错误记录净化调用帧与关联 ID。若增加访问日志，只记录方法、固定路由类型、状态、随机关联 ID 与耗时，不记录 Authorization、正文、查询参数或绝对路径。

Bearer、Host/Origin 与 CSP 是不同边界，不能相互替代。静态预览器没有凭据或 Core 权限，它的验证不等于这里的认证验收。

## 3. 有限路由

实验性公开插件工作台可通过 `allowedOperations` 开启持久 `plugin.execute`；媒体执行仍独立开关。它增加以下有限路由，逐请求核对 scope/tools/准确依赖，插件处理器只能调用已声明的 Core 子集；不是通用命令转发。

| 方法与路径 | 输入 | 语义 |
|---|---|---|
| `GET /plugin-operations/catalog` | `offset`、`limit=1..30` | 当前连接选择的业务、准确依赖、输入 Schema、available及现有图片；分页沿用作品库 offset/total，过滤不支持类型及超过8 MiB的图片，nextOffset用于继续读取 |
| `POST /plugin-operations` | UUIDv4 `Idempotency-Key`，`{operationId,dependency,input}`，正文最多64 KiB | 需要 execute 和 plugin_call。受理后返回 202，同 Key 同输入读原记录，变更冲突。对受限连接，新请求中任一声明来源不可见或不存在时统一返回 `404 IRIS_API_NOT_FOUND`，不创建操作或绑定 Key；全部来源均可见时，媒体类型或大小不符返回公开安全的 `400 IRIS_PLUGIN_INPUT_INVALID` |
| `GET /plugin-operations` | `limit=1..30`、`cursor` | 按当前准确业务选择过滤后分页的持久历史；owner可读全部，不要求插件实现仍安装 |
| `GET /operations/:id`、`GET /operations?key=…`、`POST /operations/:id/cancel` | 原 ID/UUID；cancel正文 `{}` | 复用原查询/接回/本地停止，按记录的准确依赖鉴权；新业务结果含Core确认的artifactIds |

会话附 `pluginExecution/pluginOperations` 和允许的 plugins.catalog/plugins.execute 等别名。工作台有内建业务记录页，插件缺失仍可查原作品。启动将遗留在途记录标为 interrupted，不自动重做；业务 succeeded 仅表示处理器返回及Core命令完成。持久化 `failureCode` 枚举冻结为 `dependency_unavailable` / `permission_denied` / `execution_failed`（外部工具缺失、子进程超时等运行期异常均落入 `execution_failed`，协作取消记录为 `state: "canceled"`），远端响应绝不透传原始 `stderr` 或宿主绝对路径，详细堆栈仅保留在本机服务端日志（`iris_local_api_error`）。详见[真实业务](CONTACT_SHEET.md)、[插件失败诊断约定](PLUGINS.md#失败诊断约定与边界)与 [0.4 升级指南](UPGRADING_0.4.md)。

下列 GET/HEAD 已有实现。Operation 路由需显式执行模式（内置流程为 `--allow-execution`，插件业务为显式选入 `allowedOperations`）。I4B 提供 images/runs 两个 POST，执行模式另含 continue/cancel，selection 需独立 `--allow-selection`。JSON 响应含 `contractVersion: 0`。列表最多 30 项，摘要不含 Prompt。创建 JSON 上限 64 KiB，执行、选择与连接 JSON 上限 8 KiB。未知或重复查询参数和带正文的只读请求拒绝。

| 方法与路径 | 输入 | 语义 |
|---|---|---|
| `GET /session` | 无 | 返回实例标识、契约版本、允许的操作与输入上限；owner 会话另有稳定 rootId（无请求区为 null），默认 Panel 显式选中扩展时附 panelContributions（身份、准确依赖、本站资源 URL）；连接凭据不获此清单，不返回根路径、Key 或端点 |
| `GET /creation-requests`（0.3 beta） | `kind=image-import/flow-create`、原 UUIDv4 `key` | 仅 owner；默认只读也可核对已有请求，返回 kind/state 与经核验的结果引用或 null，不补写或生成 |
| `GET /models` | 无 | 返回当前可选的 `modelRef`、显示名和是否支持改图；不会探测 Provider、同步目录或修改用途 |
| `POST /images`（I4B） | 原始 PNG/JPEG/WebP 字节、匹配的 Content-Type、Idempotency-Key | 本地提交后返回 201 和 Artifact 引用，同 Key 接回返回 200；不接受文件路径、URL、目录或 SVG |
| `GET /runs` | `cursor`、`limit`（1–30）、`kind`、`selection=all/selected/unselected`，可选 `q`（仅 owner） | 已有流程摘要。`counts` 反映当前类别和查询的全部／已选／未选计数，`total` 和游标再应用选择筛选 |
| `POST /runs`（I4B） | `{sourceArtifactId, modelRef, prompt, size?}`、Idempotency-Key | 固定 `image-edit/v0` / `n=1`，只保存输入与身份，零生成请求；本地提交后 201，同 Key 接回 200 |
| `GET /runs/:id` | 无 | 返回下述 FlowView；只读，不创建 Task、补交付或继续步骤 |
| `POST /runs/:id/continue`（0.3 beta执行模式） | `{expectedRevision}`、Idempotency-Key | 持久接收后 202，同 Key 200；一次首次提交/观察/补交付/比较，不重提已有 Attempt |
| `POST /runs/:id/selection` | owner 使用 `{artifactId, expectedRevision}`；0.3.2 中的 MCP 连接使用 `{choice, expectedRevision}` | 同一 writer 核对修订并保存选择，成功返回 200，过期修订返回 409。MCP 另需本地写入、`create` scope、明确的 `iris_core_select_run` 工具授权及该 Run 的图片分组 |
| `GET /artifacts/:id/content` | 无 | 按已验证 Artifact ID 和清单读取该根内媒体字节，不接受 path/URL 参数；不写文件 |
| `GET /runs/:id/download` | 无 | 返回已选择图片的原字节及受控附件名；未选择则冲突，不接受服务器输出路径 |
| `GET /operations/:id`（0.3 beta执行模式） | 无 | 查询持久状态，不能借此继续操作；原 Key 查询和 Run 列表见服务指南 |
| `POST /operations/:id/cancel`（0.3 beta执行模式） | 空 JSON | 原 ID 幂等停止本地排队/等待，终态落盘后 200；不代表远端已取消或已退款 |

`GET /runs` 的 `q` 上限为 128 个 UTF-16 代码单元。去除首尾空白后，按不区分大小写的子串匹配流程 ID、关联 Task ID、模型标识、流程类型，以及流程中关联的素材、产出、对比图、OCR 报告、所选作品与重试来源 ID（不搜索私有 Prompt 或正文内容）。空查询等同于普通列表。游标与原类别、选择筛选和查询一同使用。查询仅读取本地流程记录，范围限于上述字段。

工作台所有者的 `q` 经上述规范化后为完整 Artifact ID（`artifact_` 加 24 位十六进制字符）时，列表项可包含 `matchRoles`。仅按作品引用全等匹配，按 `source`（含多来源）、`output`、`comparison`（已生成）、`selection`、`report`、`retried-from` 的顺序去重。重试来源只说明搜索命中，不增加血缘关系。仅模型名命中、片段查询、普通列表和流程详情均省略此字段。受限连接携带 `q` 仍返回 403。

例如，搜索已选用的图片产出时，同一条 `runs[]` 摘要包含以下字段（其余字段略）。

```json
{
  "recipe": "image-edit/v0",
  "output": { "artifactId": "artifact_0123456789abcdef01234567" },
  "selection": { "artifactId": "artifact_0123456789abcdef01234567" },
  "matchRoles": ["output", "selection"]
}
```

流程列表分批校验和读取。批次之间可以处理其他已授权的读取请求，连接断开后会结束该列表的扫描。

上传累积读取限制使用现有 `MAX_IMPORT_IMAGE_BYTES = 20 MiB`，不能只相信 Content-Length；最终交给 `readImportImage({imageBytes}, signal)` 检查实际格式和静态图片要求。连接关闭、超量与解析失败不留下临时可服务文件，不把 filename 当服务器路径。并发上传上限 1，超过返回忙；用户显式重试复用原 Key。

上传复用现有图片验证与 Artifact 预留 ID 提交；请求与作品在同一次 writer 内保存。上述I4A/I4B图片读取/下载限64 MiB，类型PNG/JPEG/WebP，先检查清单大小再校验内容哈希，最多两个活动读取。当前独立API的媒体入口仍采用有限整读、不支持Range；新增音频与beta.1视频入口分别见上方说明。DSH媒体路由的流式发送与这个独立API分开实现。下载不调用服务器本地 `flow.export(output_path)`；浏览器是否保存成功不属于持久 Run 事实。

0.3 beta HTTP列表摘要保留 id/recipe/createdAt/modelRef/source，另投影 updatedAt、revision、output/selection 引用（无值为 null），不附 Prompt、Task、供应商绑定或路径；CLI/MCP 列表保持原语义。省略 selection 等于 all，未知/重复参数或不属于筛选结果的 cursor 返回400。图库封面使用 selection，否则 source。

### 受控出件（0.3.2 / 0.3.3）

挂载 `--outbox-dir <现有可写绝对目录>` 后，`POST /api/v0/outbox/export` 接收单个小写 UUIDv4 `Idempotency-Key` 和最多 2 KiB 的 JSON `{ artifactId, name }`。请求需启用本地写入。工作台 owner 在 `GET /api/v0/session` 中看到 `outbox: true` 且 `operations` 含 `outbox.export` 时，可直接经此入口将作品落盘到受控出件目录（同时 `GET/HEAD /api/v0/outbox/files` 仅向 owner 返回脱敏文件摘要）。MCP 连接另需 `outbox` 分组、`create` scope、明确的 `iris_core_export_outbox` 授权，以及读取该作品及派生来源的权限。

### 本地零计费媒体工具扩展（0.3.3）

在已有 `POST /api/v0/local-media/crop`、`diff` 与 `frames` 基础上，0.3.3 补充两项受控本地媒体能力（同样要求 `--allow-local-writes`、单写者租约与来源能力校验，零模型计费）：

- **`POST /api/v0/local-media/frames`**：新增可选参数 `mode: "uniform" | "last"`（默认 `"uniform"`）；传入 `"last"` 时使用 `ffmpeg` 末尾定位提取单张尾帧（保留 `derived-from` 血缘边，自动继承来源视频能力授权）。
- **`POST /api/v0/local-media/mux`**：接收 `{ videoArtifactId, audioArtifactId, audioFit?: "shortest" | "loop_audio" | "pad_silence", audioMode?: "replace" | "mix", audioVolume?: 0.1..2.0 }`（JSON 上限 8 KiB），使用宿主 `ffmpeg`/`ffprobe` 合成带音轨的 H.264/AAC MP4 作品（`kind: "muxed-video"`，上限 **32 MiB**，60s 超时）并原子记录指向视频与音频的双 `derived-from` 血缘边；超限返回 `413 IRIS_LOCAL_MEDIA_TOO_LARGE`，超时返回 `504`。MCP 连接须授权 `local-media` 分组、`create` scope、`iris_core_mux_video_audio` 工具，且同时拥有来源视频与音频的读取权限。

启动时核对目录的物理身份，禁止出件目录自身为符号链接，且与数据根、收件目录、运行配置和凭据路径隔离。文件名只允许顶层安全裸名，UTF-8 最长 255 字节。扩展名须匹配已保存作品的媒体类型，支持常用图片、音视频、TXT 和 JSON。Core 将核验过的字节以 POSIX 0600 写入同目录暂存文件，完整同步后以硬链接原子创建最终名。部署的目标文件系统必须支持该操作。

成功返回 `{ contractVersion: 0, name, artifactId, mediaType, bytes, sha256 }`，新请求返回 201，同 UUID 查回返回 200。出件回执具有原请求身份，外部取走文件后回执仍可读取。暂存阶段中断后，同 UUID 可在核对暂存文件身份后续接。最终名发布后、回执保存前中断时，Core 核对暂存链接与最终文件身份、字节数及 SHA-256，再确认原回执。若异常退出留下单写者租约，所有者先按[现有租约恢复流程](CORE_SERVICE.md)确认失效租约。

| HTTP 状态与错误码 | 含义 |
|---|---|
| 404 `IRIS_API_NOT_FOUND` | 目录未配置或作品不存在 |
| 405 `IRIS_API_READ_ONLY` / 403 `IRIS_CONNECTION_CAPABILITY_DENIED` | 本地写入关闭，或连接缺少工具、权限、分组或来源读取权 |
| 400 `IRIS_OUTBOX_INPUT_INVALID` | 文件名不安全或扩展名不匹配 |
| 409 `IRIS_OUTBOX_FILE_EXISTS` / `IRIS_OUTBOX_KEY_CONFLICT` | 同名项已存在，或同 UUID 绑定到其他作品或文件名 |
| 409 `IRIS_OUTBOX_UNCONFIRMED` | 原落盘归属待核对，保留原 UUID 和现场 |
| 503 `IRIS_OUTBOX_UNAVAILABLE` | 目录身份变化，或文件系统无法完成安全的写入及核对 |

### 所有者只读作品目录、几何元数据与血缘（0.3.2）

为支持工作台「本地工具」与只读血缘视图，0.3.2 新增以下四个 **owner 专用只读** `GET/HEAD` 入口；非 owner 的 MCP 连接访问一律返回 `403 IRIS_CONNECTION_CAPABILITY_DENIED`，不扩大已有 MCP 授权面，也不迁移旧数据根：

| 方法与路径 | 输入 | 语义 |
|---|---|---|
| `GET/HEAD /artifacts` | `kind=image\|audio\|video\|text\|json\|all`、`limit=1..50`、`offset=0..999999` | 按创建时间倒序返回作品摘要，用 `nextOffset` 续页。支持按图片、音频、视频、纯文本、JSON 或全部筛选 |
| `GET/HEAD /artifacts/:id/meta` | 无 | 返回作品基础元数据。≤20 MiB 的 PNG/JPEG/WebP 候选图片会核对实际格式、静态编码和 4000 万像素上限。通过后附带 `image: { width, height, orientation }`（原始编码像素与 EXIF 方向 1–8）。校验失败返回 `415 IRIS_API_MEDIA_UNSUPPORTED` |
| `GET/HEAD /artifacts/:id/lineage` | 无 | 基于已有 `Artifact.relations` 与 `FlowRun` 引用投影该作品的上游来源、直接派生作品与关联流程（各上限 50 项） |
| `GET/HEAD /runs/:id/lineage` | 无 | 返回本流程引用的作品及其角色，最多各列出 50 项上游流程、上游来源作品、直接派生作品和下游流程。流程间的上下游由产物、对比图或报告的生产与消费关系确定 |

### 工作台可选提示词文本优化（0.3.4）

当 `web serve` 显式传入私有 `--prompt-text-config <绝对路径>`（普通文件、≤16 KiB、POSIX `0600`，与 `providers.json` 独立）且拥有草稿创建权限（`--allow-local-writes` 或 `--allow-execution`）时，向工作台所有者开放以下能力（不创建 Core Run/Task/Artifact，不占用 writer 租约；只读工作台可带该配置启动但不暴露能力，只读会话与任何 MCP 连接调用端点一律返回 `403`）：

- **`GET /api/v0/session`**：仅向 `caller.owner && allowLocalWrites`（`--allow-local-writes` 或 `--allow-execution`）投影只读 `promptText: { enabled: true, model, credentialStatus, editing: ["rewrite", "suggestions"], suggestionFormat: "directions-v1" }`（不返回 `baseUrl`、`apiKeyEnv` 或密钥）。
- **`POST /api/v0/prompt-editor/optimize`**：接收有界 JSON `{ text, target: "image" | "image-edit", editing: "rewrite" | "suggestions", rules? }` 并返回普通 JSON（`{ contractVersion: 0, optimized, assembly }` 或 `{ contractVersion: 0, suggestions, questions }`）；拒绝其他目标、`local-format`/`assemble` 或任意未授权调用（非所有者或未启用返回 `403 IRIS_PROMPT_TEXT_DENIED`）。单实例并发上限 2（超限返回 `429 IRIS_PROMPT_TEXT_BUSY`）；上游通过 `createHttpTextModelPort` 走 OpenAI Chat Completions SSE 并严格校验 `finish_reason: "stop"`（拒绝 `length` 截断与 `tool_calls`，返回脱敏结果和受控错误）；配置中绑定 `configId` 与 `networkPoolId` 时走 `resolveTextNetwork` 故障关闭解析（出口池不可用或候选预检耗尽返回 `409` 且未发送模型生成请求；预检阶段仍可能执行 TCP 或代理 CONNECT 探测）。客户端断开或服务关闭立即通过 `AbortController` 中止在途调用。

## 4. FlowView 与操作反馈

浏览器只消费白名单投影，不直接接收磁盘 Run、完整 Task、Attempt、Provider 错误对象或配置。完整详情是用户创作数据，需要认证；摘要不包含 Prompt。

```text
FlowView {
  contractVersion: 0,
  id, recipe: "image-edit/v0", revision, createdAt, updatedAt,
  status: not_started | running | needs_attention | delivery_failed |
          needs_comparison | awaiting_selection | selected,
  input: { prompt, modelRef, size? },
  source: { artifactId },
  output: { artifactId } | null,
  comparison: { artifactId } | null,
  selection: { artifactId } | null,
  task: { id, acceptance, outcome, deliveryState, attemptCount,
          errorSummary?: { category, message, stage?, httpStatus? } } | null,
  metrics: { ratio, diffPixels, totalPixels, width, height } | null
}
```

ID 继续使用当前 `run_` / `task_` / `artifact_` 加 24 位小写十六进制。DTO 不带绝对路径、端点、绑定摘要、远端任务 ID 或任意媒体 URL。媒体信息如格式/尺寸应由独立受控投影提供，不信任用户文件名。`metrics` 仅来自实际已提交比较作品；像素差异不是质量评分。

当前源码为 HTTP / MCP 共用 Run 详情增加可选 `task.errorSummary`，仅在 Task 有保存的错误时出现。`category` 沿用受控 Provider 错误分类，如 `rate_limit`、`network`、`aborted`；`message` 是 Core 按已知类别生成的固定说明，已知模型不存在的404（含历史视觉 `IRIS_MODEL_UNAVAILABLE/404`）显示固定的所选模型不可用提示，普通路径404不适用。`stage` 仅返回已知阶段，`httpStatus` 仅返回100–599的整数。例：`{category:"rate_limit",message:"请求受到限流。",stage:"submit",httpStatus:429}`。摘要不复制 `safeMessage`、`providerCode`、原始响应、重试标志或完整错误记录。

这是任务最近保存的诊断，读取它仍是成功的只读查询。摘要不改变 Task 的受理 / 结果 / 交付事实，不等于重试授权；受理未知仍不得自动重提。没有错误时字段省略，旧持久记录和根版本不迁移。

| `status` | 首要操作与文案边界 |
|---|---|
| `not_started` | “开始生成”；可能产生费用，输入已经固定 |
| `running` | “查看原任务”；每次显式操作至多观察一次，页面不自行调用 continue |
| `needs_attention` | 显示受理未知/失败/取消等事实；无自动重提。需要新生成时明确新建 Run |
| `delivery_failed` | “恢复结果”；生成已经成功，恢复原缓存/远端结果，不新生成 |
| `needs_comparison` | “完成比较”；执行本地步骤，不新生成 |
| `awaiting_selection` | 选择原图或新版；下载仍禁用 |
| `selected` | 可下载；不能据此声称文件已经保存到用户设备 |

I4B 的上传与创建同步完成本地提交，以 201/200 返回 Artifact/FlowView 和 `idempotentReplay`，不返回持久排队的 202，也不开放 Operation 查询或取消。相同 Key 保证原业务身份与效果；已有 Run 的返回状态可以随真实进度变化，不承诺重放完全相同的响应字节。

0.3 beta执行模式在原子接收后返回 `202 {contractVersion:0, operation, idempotentReplay:false}`；重放返回 200，状态为 `queued | running | succeeded | failed | canceled | interrupted`。GET 不驱动 Provider；每次显式继续至多一次观察。单根最多 8 条 queued/running，同 Run 最多一条；writer 忙时拒绝新接收，不声称已排队。停止直接中止控制器，随后在同 writer 下落盘并返回 200；不伪造远端 Task canceled。此模式不随 I4B 或只读 Web 自动开启。

0.3.0-beta.2：已经接收、但派发时遇到其他写者的 Operation 保持 `queued`。授权后的单项与原 Key 查询附带临时 `operation.scheduling = {"phase":"root_busy"}`，不修改持久 schema。该阶段记录本实例最近一次派发受阻的原因，不证明竞争写者此刻仍持锁；释放后须用原 Key、原 Run/revision 明确重试，接回同一个 Operation，读取和刷新不会派发。停止的终态写入同样受租约约束，忙时返回 `409 IRIS_API_ROOT_BUSY`，不能据此声明已经取消。阶段在下一次派发时重新计算，终态与服务重启后不保留。

## 5. 上传与持久创建幂等（I4B）

I2 保证相同 Run 使用原 Task；I4B 另保证同 Key 创建请求接回原 Artifact/Run。前端禁用按钮、内存 Map 和“成功后才写 Key → Run 映射”不能代替持久意图。

新空专用根使用 `creation-requests/v0/root.json` 和 `requests/req_<64 hex>.json`，没有数据库或已有创作根迁移；现有 Task/Artifact/Run 格式保持。具体约定为：

1. 客户端每次明确动作使用一个不带引号的小写 UUIDv4 `Idempotency-Key`。请求区保存稳定 rootId；命名空间按 rootId、操作种类和 Key 计算 SHA256，**不使用随重启变化的服务 instanceId、Token、端口或本机路径**。原始 Key 不持久保存或记录。
2. 输入摘要来自规范化内容：图片的真实字节摘要、大小与 Content-Type；Run 的来源 ID、模型引用、规范化 Prompt/size、固定 recipe/n。对象键序不影响摘要，不额外改写正文。同 Key 不同内容 409；已发布意图不因模型池或端点变化另选身份。
3. 同一个 operation-owned Core writer 内，先校验新输入并**排他发布 prepared 意图与全部预留身份**，再提交 Artifact/Run，最后原子更新 succeeded。不能通过两个独立 writer 或“先创建后补 Key 映射”实现。创建 Run 需内部受控的预留 Run/Task/比较作品 ID，浏览器不能指定它们。
4. 已存在的 Run 按原始输入、来源/binding、创建时间和预留身份核对；允许后续 revision、输出或选择已经推进，返回当前事实，绝不覆盖回初始状态。图片复用现有 Artifact 重入提交及内容校验；未完成上传不另存原件，需客户端同 Key 重新提供相同字节。
5. 意图发布前的验证失败、busy 或排队取消不消费 Key；发布后的断线不撤销已经接受的本地提交。启动、GET 和刷新不自动修复/重放；显式同 Key POST 才核对或补完。存储损坏或身份冲突保留现场，不能回退成随机新建；不永久缓存通用 500 并把原对象藏起来。
6. prepared 引用保护包括预留上传对象、Flow 来源/Task/比较身份；succeeded 保留请求身份和原结果 ID，但不额外禁止显式删除未使用的上传，真实 Run/Task 引用仍保护。成功目标不可用时，同 Key 返回 `409 IRIS_API_RESULT_UNAVAILABLE`，不复活作品或重建 Run。损坏/未知请求阻止误清理，不能当作空引用；首版没有请求删除、TTL 或自动 GC，权限沿用私有约定。
7. 新版 writer 和维护入口必须识别请求格式，未知/半初始化请求区拒绝写入。已发布旧程序没有这些新检查，不能靠一个标记保证其拒绝该根；此专用根只支持已验收的 request-aware writer，回退使用完整副本，不删除请求区伪装降级。已提交 Flow/图片仍可只读查看。
8. 复用现有原子发布和重入能力，验证范围限进程异常退出/SIGKILL；不据此承诺断电、操作系统崩溃或共享存储下的跨文件事务。请求区本身不触发 Provider 目录刷新、探测、生成或任务观察。

0.3 beta continue/Operation 使用独立 runner 与持久身份，显式启动只记录遗留中断，**不能自动重放 continue**。I4B 创建证据与执行验收分开；Web 的连接管理写入见 [连接契约](CORE_CONNECTIONS.md)。选择复用 Run 原子提交：当前版本的同目标选择不重写，旧版本即使目标相同也冲突；没有持久 Key/选择收据，响应丢失先 GET 核对，见 [持久选择](LOCAL_SELECTION.md)。源码已实现 [原创建 Key 查询、稳定根身份及浏览器恢复](WEB_RECOVERY.md)和真实创作按钮；刷新或找回创建成功均不自动首次执行。

## 6. 错误与验收

统一错误外形为 `{contractVersion:0, error:{code, message, requestId}}`，不附堆栈、配置或 Provider 原始响应。网络错误只返回已脱敏的有限分类；取消/断线不把未知改写为失败未计费。

| HTTP | 类别 |
|---|---|
| 400 / 413 / 415 | 输入无效、正文过大、图片格式不支持 |
| 401 / 403 | 身份无效、Host/Origin 不可信 |
| 404 | 合法 ID 在该实例不存在 |
| 409 | Key 输入冲突、原任务状态冲突、根被占用、同一 Run 操作活跃、尚未选择 |
| 429 | 有界队列/上传已满，显式重试可复用原 Key |
| 503 | 正在关闭；不再接收新写操作 |
| 500 | 无法分类的内部错误，保留服务端关联证据并停止相应操作，不静默回退 |

I4 必须实际验证：错误 Token/Host/Origin、媒体绕过、超量流式上传/损坏图片/路径参数、双击/不同 Key 并发、同 Key 响应丢失/重启、未知受理不重提、只读重连、取消时序、停机与租约释放。之后才让 [Web 原型](WEB_PROTOTYPE.md)换成真实传输并验收无 DSH 的端到端路径。本稿和静态预览不等于第二个生产 Host 已完成。
