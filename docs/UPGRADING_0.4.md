# 升级到 Iris 0.4（当前 0.4.0-beta.2 预发布）

> [!NOTE]
> **预发布与稳定通道区分**：`0.4.0-beta.2` 发布于 npm `beta` 通道（`@mokuyoaxis/dsh-iris@0.4.0-beta.2` 或 `@mokuyoaxis/dsh-iris@beta`），当前稳定版 `latest` 仍为 **Iris 0.3.10**（[0.3.10 发行说明](releases/0.3.10.md) · [0.3 升级指南](UPGRADING_0.3.md)）。本文提前固化 `0.3.x → 0.4.0` 的正式升级路径、第三方插件版本门禁与 DSH `0.4` 集成行为，供升级前核对与预发布验证。

Iris 0.4 延续 `0.3.10` 的独立 Core 工作台、通用 MCP、Headless CLI、原生 DSH 插件与 `contractVersion: 0` 插件契约，在**零新增生产依赖、零 Core 数据根格式变更**的前提下，接入 DSH `0.4.0+` 按任务辅助模型槽位与多目录工作区隔离，统一受限连接的插件来源鉴权，并收口宿主托管自动表单的刷新体验与失败诊断边界。

## 升级前检查

- **Node.js 版本**：Iris 自身最低要求 **Node.js ≥22.1.0**。若运行原生 DSH 插件，请同时满足对应宿主版本要求：DSH `0.2.2-*` 要求 `>=24.9.0`；DSH `0.3.0-alpha.1`、`0.3.0-rc.1`–`rc.5` 与 `0.4.0-alpha.1`–`alpha.3` / `0.4.0-rc.1` 要求 **`^24.22.3 || >=26.13.1`**。
- **DSH 兼容范围**：核对 `dsh --version` 与 [DSH 兼容矩阵](DSH_COMPATIBILITY.md)。Iris `0.4.0-beta.2` 支持 **35 个经实测准确版本**（在 `0.4.0-beta.1` 的 32 版基础上新增 DSH `0.4.0-alpha.2`、`0.4.0-alpha.3` 与 `0.4.0-rc.1`；`0.2.3-alpha.*` 及后续未逐版验证版本暂未纳入）。稳定版 `0.3.10` 与先前 `0.4.0-beta.1` 仍为 32 个版本。
- **排空并备份**：等待在途任务完成后再正常停止旧写者，并做好数据根、私有供应商配置、认证目录与连接目录的备份。切勿手动删除租约、任务记录或旧工作区。
- **保留历史任务 UUID**：记下状态未知或仍在等待的 Task / Operation 原 UUID。升级、刷新或重连后，始终凭原 ID 只读查询进度，不要直接重新生成。

## 从 0.3.10（及 0.3.3–0.3.9）升级

0.4 系列对 `0.3.10`（及 `0.3.3`–`0.3.9`）保持**就地兼容**：

- **零生产依赖新增、零数据根迁移**：直接沿用既有 Core 数据根（v0–v5）、`providers.json`、认证存储、连接目录与启动命令；不新增磁盘格式或流程配方，不自动迁移旧根。
- **权限零静默扩张**：已保存的 MCP 连接维持原有工具名单、能力分组与权限 scope，不会因升级自动开放新分组或写权限。
- **可安全回退至 `0.3.10` 的实际边界**：
  - `0.4.0-beta.2` 与 `0.4.0` 保持 `contractVersion: 0` 与持久化 `failureCode` 枚举（`dependency_unavailable` / `permission_denied` / `execution_failed`）不变；
  - 自动化回归已用真实发布的 `@mokuyoaxis/dsh-iris@0.3.10` 包初始化 v5 视觉执行根，并构造图片、语音、视频、音乐与插件操作的混合历史，验证从 `0.3.10` 升级至 `0.4.0` 写入新记录后再由 `0.3.10` 就地完整回读通过；
  - 需要回退至 `0.3.10` 时，正常排空并停止写者后切回 `0.3.10` 即可继续读取原根（仍建议保留升级前常规备份）。
  - 若拟跨版本回退至 `0.3.2` 或更早版本，仍须遵守 [0.3 升级指南](UPGRADING_0.3.md#从-030--031--032-升级到-033) 的备份回滚限制（写入 `0.3.3+` 新配方或 `plugin-*` 产物后无法被 `0.3.2` 就地读取）。

### 从 0.4.0-alpha.1 / 0.4.0-alpha.2 / 0.4.0-beta.1 升级到 0.4.0-beta.2

无需迁移数据或调整启动参数；升级并在 DSH 模式下重载插件、刷新浏览器页面即可生效：

- 若从 `0.4.0-beta.1` 升级：主要新增对 DSH `0.4.0-alpha.2`、`0.4.0-alpha.3` 与 `0.4.0-rc.1` 的原生宿主准入（共 35 个准确版本）；既有宿主组合无需调整配置。
- 若从 `0.4.0-alpha.1` / `0.4.0-alpha.2` 升级：一并获得 `beta.1` 的扩展业务自动表单刷新保留（支持首屏 50 条之外的有效作品核验保留，仅剔除确认 `404` 或媒体类别不符项，切换业务/断连/重连自动清理旧快照）与失败诊断约定。

## 第三方插件作者必读（0.4.0 正式版门禁）

### 1. `contractVersion: 0` 延续不变，但须提前放宽 `maxExclusive` 与 `peerDependencies`

0.4 线延续 `contractVersion: 0`，第三方插件无需重写 `definePlugin` 结构或适配器签名。但请务必区分**运行时 SemVer 区间校验**与 **npm `peerDependencies` 解析**两道门禁：

- **运行时 `compatibility` 校验**（闭开区间 `min <= coreVersion < maxExclusive`）：
  - 仍声明 `maxExclusive: '0.4.0'` 的旧插件在 **`0.4.0-alpha.*` 与 `0.4.0-beta.*` 预发布期仍可正常装载**（按 SemVer 规则，预发布版本小于正式版 `0.4.0`）；
  - 一旦升级到 **`0.4.0` 正式版**，声明 `maxExclusive: '0.4.0'` 的插件会被加载器直接拒绝（错误码 `IRIS_PLUGIN_INCOMPATIBLE`）。
- **npm `peerDependencies` 校验**：
  - 旧范围 `>=0.3.0-alpha.1 <0.4.0` 在 `npm install` 时无法匹配 `0.4.0-alpha.*` / `0.4.0-beta.*` 与 `0.4.0` 正式版。

如需同时兼容 `0.3.x` 与 `0.4.x`（含 `0.4.0` 预发布与正式版），请在插件清单与 `package.json` 中同步更新为：

```json
// 插件 manifest.compatibility（运行时精确闭开区间，不支持 ^ / ~ / ||）
{
  "min": "0.3.0-alpha.1",
  "maxExclusive": "0.5.0"
}
```

```json
// 插件包 package.json
{
  "peerDependencies": {
    "@mokuyoaxis/dsh-iris": ">=0.3.0-alpha.1 <0.4.0 || >=0.4.0-alpha.1 <0.5.0"
  }
}
```

### 2. 受限连接插件来源鉴权统一返回 `404`

自 `0.4.0-alpha.2` 起，当受限 HTTP 或 MCP 连接提交 `POST /api/v0/plugin-operations` 新请求时，Core 会在入队前校验全部声明的来源作品：

- 只要任一声明来源对当前连接不可见或不存在，统一返回 HTTP **`404 IRIS_API_NOT_FOUND`**（MCP 返回同一错误码），**不创建 Operation，也不占用 `Idempotency-Key`**；
- 当所有声明来源对当前连接均可见时，媒体类别或体积上限不符继续同步返回 **`400 IRIS_PLUGIN_INPUT_INVALID`** 的公开安全诊断（不回显私有输入值）；
- 已受理的同 Key 同输入请求仍可按原授权查回，变更输入仍返回冲突。

### 3. 持久化 `failureCode` 冻结与公开导出边界

- 持久化 `failureCode` 枚举维持 `dependency_unavailable` / `permission_denied` / `execution_failed` 不变（保障 `0.3.10 ↔ 0.4.0` 就地回退兼容）。插件侧如何区分外部工具缺失、运行超时与协作取消并在本机日志留痕，详见 [插件契约 · 失败诊断约定](PLUGINS.md#失败诊断约定与边界)。
- 第三方插件与 Node 消费者统一从 `@mokuyoaxis/dsh-iris/plugins` 导入；`@mokuyoaxis/dsh-iris/client` 仅面向 DSH 浏览器 `ModuleLoader` 入口与 TypeScript `import type` 类型引用，不可在 Node.js 运行时直接 `import`。

## DSH 0.4 新宿主集成行为

当插件运行在 DSH `0.4.0-alpha.1`–`alpha.3` 或 `0.4.0-rc.1`（或后续具备对应服务的 DSH `0.4` 宿主）时，Iris 自动启用以下集成能力；在旧版 DSH 宿主上静默跳过、不破坏既有行为：

- **按任务辅助模型槽位**（检测到 `ctx.auxiliaryModel` 时自动注册）：
  - **`iris-prompt-optimize`**：面向 `🫧` 提示词优化，默认偏好 `auxiliary` 槽位与 `lowest` 推理强度；
  - **`iris-vision`**：面向宿主视觉回退路径，默认偏好 `primary` 槽位与 `inherit` 推理强度。
  - **双轴优先级**：模型选择轴遵循 `fixed`（用户显式固定模型） > 辅助槽位 > 当前会话模型 > 宿主默认模型；推理强度轴遵循 Iris 显式策略 > 默认下交由宿主 `configure()` 决定。
  - **视觉硬门禁与零调用失败边界**：视觉槽位严格校验 `inputModalities.includes('image')`；选型失败、能力不满足或请求已取消时绝不发起上游模型请求。
  - **Host Doctor**：新增零网络调用的只读 `auxiliary-model` 检查项，便于确认槽位绑定状态。
- **多目录工作区隔离与显式导出边界**：
  - Iris 的 Core 数据根、配置、凭据与任务始终严格隔离在 `$DSH_HOME` 内，绝不向 DSH 会话主目录或 `otherDirectories` 隐式写入文件；
  - 工具接收本机文件参数时继续强制要求显式绝对路径，拒绝相对路径；
  - 面板“导出到当前会话工作区”经 DSH `0.4.0-alpha.1` 只读宿主核查确认当前宿主尚缺服务端可验证的活跃会话绑定、稳定目录代次及无 `mkdir -p` 副作用的独立导出策略，已正式后置至 **`0.4.1+`**，`0.4.0` 继续保持 `--outbox-dir` 单一显式受控出件模型。

## 安装与体验命令（Beta 通道）

```bash
# 独立 CLI / Core 工作台（npm beta 通道）
npm install @mokuyoaxis/dsh-iris@0.4.0-beta.2
npx dsh-iris --help

# 原生 DSH 插件（核对 dsh --version 在 35 个已验证版本内）
dsh plugin --profile web add @mokuyoaxis/dsh-iris@0.4.0-beta.2
dsh web
```

如需继续使用稳定版，请保持安装 `@mokuyoaxis/dsh-iris@0.3.10`（或默认 `@latest`）。

## 升级后验证建议

1. 核对安装版本、Node.js 版本以及 CLI `--help` 或 DSH Host Doctor（在 DSH `0.4.0+` 上确认只读 `auxiliary-model` 检查项）。
2. 先对既有 Task / Artifact、Run 与 Operation 执行只读查询，确认混合历史正常可读。
3. 若启用了第三方业务插件，核对清单 `compatibility.maxExclusive` 是否已放宽至 `'0.5.0'`（避免正式版 `0.4.0` 升级时被拒），并在「本地工具 → 扩展业务」验证一次运行与调参重跑。
4. 若有受限 MCP / HTTP 连接调用插件业务，核对来源权限配置与 `404 IRIS_API_NOT_FOUND` 错误处理。

更多细节见 [0.4.0-beta.2 预发布说明](releases/0.4.0-beta.2.md) · [0.4.0-beta.1 预发布说明](releases/0.4.0-beta.1.md) · [插件契约](PLUGINS.md) · [本地 API 契约](LOCAL_API_CONTRACT.md) · [支持范围与兼容约定](BETA_SCOPE.md) · [0.3 升级指南](UPGRADING_0.3.md)。
