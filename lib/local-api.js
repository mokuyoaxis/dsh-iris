import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createApplicationRuntime } from './application-runtime.js';
import { normalizeCoreOptions } from './core-contract.js';
import { createCoreRuntime } from './core-runtime.js';
import { inspectFlowRoot, listFlowRuns, readFlowRun } from './flow-store.js';
import { inspectCoreArtifactMetadata, readCoreArtifactBytes, listCoreArtifacts } from './core-artifacts.js';
import { isPluginSourceImage, isPluginSourceArtifact, pluginOperationAllowedInputKinds, pluginArtifactMediaKind } from './plugin-source-image.js';
import { imageCandidatesFromCatalog, videoCandidatesFromCatalog, visionCandidatesFromCatalog, visionTaskBinding, ttsCandidatesFromCatalog, transcribeCandidatesFromCatalog, musicCandidatesFromCatalog, loadProviderCatalog, providerTaskBinding } from './provider-catalog.js';
import { videoModelSupportsMode } from './video-input.js';
import { AUDIO_TYPES, MAX_AUDIO_INPUT_BYTES, isAudioRecipe } from './audio-flow-input.js';
import { CREATION_KINDS } from './creation-request-store.js';
import { supportsImageEdit, supportsVideoMode, supportedVideoModes } from './provider-protocol.js';
import { projectComfyWorkflow, compileComfyWorkflow } from './comfyui-workflow.js';
import { projectLocalApiFlow, projectLocalApiRunSummary } from './local-api-projection.js';
import { inspectCreationRoot } from './creation-request-store.js';
import { MAX_IMPORT_IMAGE_BYTES } from './image-import.js';
import { DEFAULT_PANEL, LOCAL_WEB_CSP } from './local-web-assets.js';
import { loadPanelExtension } from './panel-extension.js';
import { createPluginPanelAssembly } from './plugin-web-assets.js';
import { executeConfigCommand } from './provider-config-service.js';
import { projectProviderDiagnostics, providerDependencies, providerRemovalImpact } from './provider-diagnostics.js';
import { createProviderMonitor } from './provider-monitor.js';
import { configuredImagePorts } from './configured-image-runtime.js';
import { ProviderContractError } from './provider-contract.js';
import { createProviderRegistry } from './provider-extensions.js';
import { createOperationRunner } from './operation-runner.js';
import { inspectExecutionRoot } from './operation-store.js';
import { readConnectionGrants, createConnectionRegistry } from './core-connections.js';
import { createManagedConnectionStore } from './core-connection-store.js';
import { CONNECTION_TEMPLATE_EXAMPLE } from './connection-template.js';
import { checkedBridgeCapabilities, DEFAULT_BRIDGE_CAPABILITIES } from './core-bridge-selection.js';
import { createCoreCapabilityCatalog, projectCoreSessionOperations, CORE_CAPABILITY_GROUPS } from './core-capability-catalog.js';
import { MCP_CONNECTION_PRESETS, MCP_CONFIG_FORMATS } from './mcp-delivery.js';
import { VIDEO_RECIPE, VIDEO_TYPES, MAX_VIDEO_BYTES, isVideoRecipe } from './video-flow-input.js';
import { isMusicRecipe } from './music-flow-input.js';
import { isVisionRecipe, parseOcrReport, parseLocateResult } from './vision-flow-input.js';
import { checkedPluginSelection, hasPluginSelection } from './plugin-selection.js';
import { readAllOperations, projectOperation } from './operation-store.js';
import { createWorkbenchAuth, WorkbenchAuthError } from './workbench-auth.js';
import { createProviderNetworkManager } from './network-routing.js';
import { providerNetworkRequirement } from './network-policy.js';
import { networkManagementSettings, manageNetworkResources, NETWORK_MANAGEMENT_ACTIONS } from './network-management.js';
import { networkDoctor, probeNetworkRoute } from './network-doctor.js';
import { createMediaScheduler } from './media-scheduler.js';
import { resolveInboxDirectory, listInboxFiles, readInboxFile } from './inbox-store.js';
import { exportOutboxArtifact, listOutboxFiles, resolveOutboxDirectory } from './outbox-store.js';
import { createChromiumBrowser } from './chromium-browser.js';
import { imageGeometry, PixelError } from './pixels.js';
import { listWorkspaceArtifacts, inspectArtifactLineage, inspectRunLineage } from './core-lineage.js';
import { createWorkbenchPromptText, PromptTextError, PROMPT_TEXT_JSON_BYTES, PROMPT_TEXT_PATH } from './workbench-prompt-text.js';

export const MAX_LOCAL_API_IMAGE_BYTES = 64 * 1024 * 1024;
const RUN = /^run_[a-f0-9]{24}$/;
const ARTIFACT = /^artifact_[a-f0-9]{24}$/;
const KEY = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const IMAGE_TYPES = new Map([['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp']]);
const AUDIO_MEDIA_TYPES = new Map(Object.entries(AUDIO_TYPES));
const GALLERY_SEARCH_ALIASES = {
  'image-edit/v0': '图片流程',
  'image-generate/v0': '图片流程',
  'speech/v0': 'VOICE',
  'video-generate/v0': '视频生成 T2V',
  'vision/v0': '看图问答'
};
const RUN_SEARCH_LABELS = new Map(CORE_CAPABILITY_GROUPS.filter(group => group.recipe).map(group => [
  group.recipe, [group.id, group.title, group.label, group.shortTitle, GALLERY_SEARCH_ALIASES[group.recipe]].filter(Boolean).join(' ').toLowerCase()
]));
const OUTBOX_ERRORS = {
  IRIS_OUTBOX_INPUT_INVALID: 400, IRIS_OUTBOX_KEY_CONFLICT: 409, IRIS_OUTBOX_FILE_EXISTS: 409,
  IRIS_OUTBOX_UNCONFIRMED: 409, IRIS_OUTBOX_UNAVAILABLE: 503
};
const digest = value => crypto.createHash('sha256').update(value).digest();
const CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

export class LocalApiError extends Error {
  constructor(code, message, status = 400) { super(message); this.name = 'LocalApiError'; this.code = code; this.status = status; }
}
function fail(code, message, status) { throw new LocalApiError(code, message, status); }

function httpError(error) {
  if (error instanceof LocalApiError) return error;
  if (error instanceof PromptTextError) return new LocalApiError(error.code, error.message, error.status);
  if (error instanceof WorkbenchAuthError) return new LocalApiError(error.code, error.message, error.status);
  if (error instanceof ProviderContractError && error.category === 'invalid_request') return new LocalApiError('IRIS_CONFIG_INPUT_INVALID',
    '供应商配置或参数无效，请核对所选协议要求的 API 根地址、模型和参数', 400);
  if (/^IRIS_NETWORK_/.test(error?.code || '')) return new LocalApiError(error.code, error.message, 409);
  if (/^IRIS_PLUGIN_/.test(error?.code || '')) return new LocalApiError(error.code,
    error.code === 'IRIS_PLUGIN_INPUT_INVALID' ? '业务输入不符合当前插件参数要求' : '插件业务未授权、缺失或版本不一致；请读取原 Operation 并核对准确插件版本',
    error.code === 'IRIS_PLUGIN_INPUT_INVALID' ? 400 : error.code === 'IRIS_PLUGIN_OPERATION_DENIED' ? 403 : 409);
  if (['IRIS_CONFIG_CHANGED', 'IRIS_CONFIG_BUSY'].includes(error?.code)) return new LocalApiError(error.code,
    '配置已变化或有其他写入，请保留草稿并重新读取后核对', 409);
  if (error?.code === 'IRIS_PROVIDER_CREDENTIAL_UNAVAILABLE') return new LocalApiError(error.code,
    '环境凭据未就绪，请由所有者检查 Core 进程中的指定变量；不会改绑或重新提交任务', 409);
  if (error?.providerCode === 'IRIS_PROVIDER_DIRECTORY_CREDENTIALS') return new LocalApiError(error.providerCode,
    '上游模型目录包含认证内容，已拒绝读取与保存；请检查该服务的目录响应', 502);
  if (error?.code === 'IRIS_CONFIG_INPUT_INVALID' || error?.code === 'IRIS_FUNCTION_POLICY_INVALID') return new LocalApiError('IRIS_CONFIG_INPUT_INVALID',
    '设置无效，请检查地址、协议、模型用途和密钥动作', 400);
  if (error?.code === 'IRIS_OPERATION_NOT_FOUND') return new LocalApiError(error.code, 'Operation 不存在', 404);
  if (error?.code === 'IRIS_OPERATION_KEY_CONFLICT') return new LocalApiError(error.code, '该 UUID 已绑定其他业务、输入或依赖，请先查询原操作', 409);
  if (error?.code === 'IRIS_OPERATION_QUEUE_FULL') return new LocalApiError(error.code, '活动操作已达上限，本次未接收', 429);
  if (/^IRIS_SCHEDULER_(?:QUEUE_FULL|QUEUE_TIMEOUT)$/.test(error?.code || '')) return new LocalApiError(error.code, error.message, 429);
  if (['IRIS_APP_OPERATION_BUSY', 'IRIS_PROVIDER_TASK_BUSY'].includes(error?.code)) return new LocalApiError(error.code, '原 Run 或 Task 正在执行，请查询原操作', 409);
  if (error?.code === 'IRIS_OPERATION_INPUT_INVALID' || error?.code === 'IRIS_OPERATION_KEY_INVALID') return new LocalApiError(error.code, 'Operation 输入无效', 400);
  if (/^IRIS_CONNECTION_/.test(error?.code || '')) {
    const status = error.code === 'IRIS_CONNECTION_AUTH_REQUIRED' ? 401 : error.code === 'IRIS_CONNECTION_CAPABILITY_DENIED' ? 403
      : error.code === 'IRIS_CONNECTION_BUSY' ? 429 : error.code === 'IRIS_CONNECTION_INPUT_INVALID' ? 400 : 409;
    const message = {
      IRIS_CONNECTION_AUTH_REQUIRED: '连接凭据无效或已撤销，请由所有者核对并重新导出配置',
      IRIS_CONNECTION_CAPABILITY_DENIED: '所选功能、工具或权限未开放，请核对已保存授权和服务开关',
      IRIS_CONNECTION_INPUT_INVALID: '连接请求无效，请核对功能、权限与配置格式；预设或模板不能与手动格式混用',
      IRIS_CONNECTION_CONFIG_CHANGED: '连接或模板配置已变化，请刷新后核对原记录',
      IRIS_CONNECTION_REVOKED: '连接已撤销，无法继续导出或使用',
      IRIS_CONNECTION_HANDSHAKE_REQUIRED: '连接握手已失效，请重新连接原 Core 服务'
    }[error.code];
    return new LocalApiError(error.code, message || '连接身份、授权或握手状态不符合当前服务要求', status);
  }
  if (/^IRIS_EXECUTION_/.test(error?.code || '')) return new LocalApiError(error.code, '执行服务未就绪，请保留原 Operation 并在本机检查', 503);
  if (error?.code === 'IRIS_CORE_DATA_ROOT_BUSY') return new LocalApiError('IRIS_API_ROOT_BUSY', '该数据根已有活动写者，请稍后显式重试', 409);
  if (error?.code === 'IRIS_CREATION_RESULT_UNAVAILABLE') return new LocalApiError('IRIS_API_RESULT_UNAVAILABLE', '原创建结果已不可用；同 Key 不会重新创建或复活作品', 409);
  if (error?.code === 'IRIS_CREATION_KEY_CONFLICT') return new LocalApiError('IRIS_API_KEY_CONFLICT', '该 Key 已绑定其他输入', 409);
  if (error?.code === 'IRIS_CREATION_NOT_FOUND') return new LocalApiError('IRIS_API_NOT_FOUND', '该实例中没有此创建请求', 404);
  if (['IRIS_CREATION_KEY_INVALID', 'IRIS_CREATION_INPUT_INVALID', 'IRIS_GENERATION_INPUT_INVALID',
    'IRIS_IMAGE_IMPORT_INVALID', 'IRIS_IMAGE_EDIT_INPUT_INVALID', 'IRIS_FLOW_INPUT_INVALID', 'IRIS_VISION_FLOW_INPUT_INVALID', 'IRIS_VIDEO_FLOW_INPUT_INVALID', 'IRIS_MUSIC_FLOW_INPUT_INVALID', 'IRIS_COMFYUI_PARAMETERS_INVALID', 'IRIS_COMMAND_INPUT_INVALID'].includes(error?.code)) {
    return new LocalApiError('IRIS_API_INPUT_INVALID', error?.code === 'IRIS_COMMAND_INPUT_INVALID' ? '本地媒体检视参数或像素区域无效，请核对图片尺寸与输入范围' : '创作输入或静态图片无效，请检查来源、模型和参数', 400);
  }
  if (error?.code === 'IRIS_COMMAND_FFMPEG_UNAVAILABLE') return new LocalApiError('IRIS_LOCAL_MEDIA_UNAVAILABLE', '本地音视频处理需要 Core 宿主安装 ffmpeg 与 ffprobe', 503);
  if (error?.code === 'IRIS_COMMAND_OUTPUT_TOO_LARGE') return new LocalApiError('IRIS_LOCAL_MEDIA_TOO_LARGE', '本地合轨输出超过 32 MiB 上限', 413);
  if (error?.code === 'IRIS_COMMAND_PROCESSING_TIMEOUT') return new LocalApiError('IRIS_LOCAL_MEDIA_FAILED', '本地音视频合轨超时，请缩短素材时长后重试', 504);
  if (error?.code === 'IRIS_COMMAND_PROCESSING_FAILED') return new LocalApiError('IRIS_LOCAL_MEDIA_FAILED', '本地媒体处理失败，请确认来源作品完整且格式受支持', 422);
  if (error?.code === 'IRIS_BROWSER_INPUT_INVALID') return new LocalApiError('IRIS_API_INPUT_INVALID', 'HTML 截图尺寸超过限制（边长 16384，4000 万像素）或输入无效', 400);
  if (['IRIS_BROWSER_REQUIRED', 'IRIS_COMMAND_BROWSER_REQUIRED'].includes(error?.code)) return new LocalApiError('IRIS_HTML_RENDER_UNAVAILABLE', '无头 HTML 截图需要显式配置可用的 Chromium 浏览器', 503);
  if (error?.code === 'IRIS_BROWSER_FAILED') return new LocalApiError('IRIS_HTML_RENDER_FAILED', '无头 Chromium 渲染 HTML 截图失败，请检查页面内容与本机浏览器运行环境', 502);
  if (error?.code === 'IRIS_INBOX_CONFIG_INVALID') return new LocalApiError('IRIS_API_CONFIG_INVALID', '收件目录配置无效或与私有目录重叠', 400);
  if (error?.code === 'IRIS_INBOX_INPUT_INVALID') return new LocalApiError('IRIS_API_INPUT_INVALID', '收件文件名或筛选参数无效，仅接受顶层普通文件', 400);
  if (error?.code === 'IRIS_INBOX_NOT_FOUND') return new LocalApiError('IRIS_API_NOT_FOUND', '收件目录中不存在该文件', 404);
  if (error?.code === 'IRIS_INBOX_MEDIA_UNSUPPORTED') return new LocalApiError('IRIS_API_MEDIA_UNSUPPORTED', '仅支持 PNG/JPEG/WebP 图片或 WAV/MP3/OGG/FLAC 音频文件', 415);
  if (error?.code === 'IRIS_INBOX_TOO_LARGE') return new LocalApiError('IRIS_API_INPUT_TOO_LARGE', '收件文件超过 20 MiB 上限', 413);
  if (error?.code === 'IRIS_INBOX_UNAVAILABLE') return new LocalApiError('IRIS_INBOX_UNAVAILABLE', '收件目录当前不可访问', 503);
  if (Object.hasOwn(OUTBOX_ERRORS, error?.code)) return new LocalApiError(error.code, error.message, OUTBOX_ERRORS[error.code]);
  if (error?.code === 'IRIS_CREATION_MEDIA_MISMATCH') return new LocalApiError('IRIS_API_MEDIA_UNSUPPORTED', '图片真实格式与 Content-Type 不一致', 415);
  if (/^IRIS_CREATION_/.test(error?.code || '')) return new LocalApiError('IRIS_API_RECORD_CONFLICT', '创建请求证据不一致，请在本机检查原记录', 409);
  if (['IRIS_FLOW_NOT_FOUND', 'IRIS_ARTIFACT_NOT_FOUND'].includes(error?.code)) {
    return new LocalApiError('IRIS_API_NOT_FOUND', '该实例中没有此流程或作品', 404);
  }
  if (error?.code === 'IRIS_FLOW_REVISION_CONFLICT') return new LocalApiError('IRIS_API_RUN_CHANGED', '流程已更新，请读取当前版本后重新选择', 409);
  if (error?.code === 'IRIS_FLOW_NOT_READY') return new LocalApiError('IRIS_API_RUN_NOT_READY', '请先保存任务结果；图片编辑还需完成比较', 409);
  if (error?.code === 'IRIS_FLOW_GENERATION_ROOT_REQUIRED') return new LocalApiError(error.code, '文生图需要新建 image-generation 执行根；已有根不自动迁移', 409);
  if (error?.code === 'IRIS_FLOW_AUDIO_ROOT_REQUIRED') return new LocalApiError(error.code, '音频需要新建 execution init --audio 执行根；已有根不自动迁移', 409);
  if (error?.code === 'IRIS_FLOW_MUSIC_ROOT_REQUIRED') return new LocalApiError(error.code, '音乐需要 v3 及以上执行根（execution init --audio / --video / --vision）；已有根不自动迁移', 409);
  if (error?.code === 'IRIS_FLOW_VISION_ROOT_REQUIRED') return new LocalApiError(error.code, '看图和OCR需要新建 execution init --vision 执行根；已有根不自动迁移', 409);
  if (error?.code === 'IRIS_AUDIO_INPUT_INVALID') return new LocalApiError(error.code, '音频或创作输入无效：请核对模型、文字及WAV/MP3/OGG/FLAC容器和类型', 400);
  if (error?.code === 'IRIS_FLOW_SELECTION_INVALID') return new LocalApiError('IRIS_API_SELECTION_INVALID', '只能选择此流程的原图或生成结果', 409);
  if (/^IRIS_PROVIDER_/.test(error?.code || '')) {
    return new LocalApiError('IRIS_API_CONFIG_UNAVAILABLE', '模型配置不可用，请在本机检查显式配置', 500);
  }
  if (error?.code === 'IRIS_APP_CLOSED' || error?.name === 'AbortError' || /^IRIS_CORE_DATA_ROOT_/.test(error?.code || '')) {
    return new LocalApiError('IRIS_API_UNAVAILABLE', '服务正在关闭或数据根不可用', 503);
  }
  if (/^IRIS_(?:FLOW|ARTIFACT|TASK|OPERATION)_/.test(error?.code || '')) {
    return new LocalApiError('IRIS_API_RECORD_CONFLICT', '流程、作品或操作记录不一致，请在本机核对原记录', 409);
  }
  return new LocalApiError('IRIS_API_INTERNAL', '操作失败，请使用关联 ID 核对本机诊断', 500);
}

function reportUnexpected(error, requestId) {
  // Keep call sites for diagnosis, without the potentially private exception message or directory names.
  const frames = String(error?.stack || '').split('\n').slice(1, 7)
    .map(line => line.replace(/(?:file:\/\/)?(?:\/[^\s()]+)+(?=:\d+:\d+)/g, value => path.basename(value)));
  const code = ['IRIS_SCHEDULER_QUEUE_TIMEOUT', 'IRIS_SCHEDULER_QUEUE_FULL', 'IRIS_SCHEDULER_CLOSED'].includes(error?.code) ? error.code : undefined;
  console.error(JSON.stringify({ event: 'iris_local_api_error', requestId, ...(code ? { code } : {}), frames }));
}

function headerCount(request, name) {
  let count = 0;
  for (let index = 0; index < request.rawHeaders.length; index += 2) {
    if (request.rawHeaders[index].toLowerCase() === name) count++;
  }
  return count;
}

function query(url, allowed = []) {
  for (const name of url.searchParams.keys()) {
    if (!allowed.includes(name) || url.searchParams.getAll(name).length !== 1) {
      fail('IRIS_API_INPUT_INVALID', '查询参数无效或重复');
    }
  }
}

function matchesRunSearch(run, search) {
  return [run.id, run.recipe, run.input.model_ref, run.source?.artifactId, run.output?.artifactId, run.selection?.artifactId,
    ...(run.sources || []).map(source => source.artifactId)].some(value => value?.toLowerCase().includes(search))
    || RUN_SEARCH_LABELS.get(run.recipe)?.includes(search);
}

function send(request, response, status, bytes, headers = {}) {
  if (response.destroyed) return Promise.resolve();
  return new Promise(resolve => {
    let cleanupRequest = () => {};
    const finish = () => { cleanupRequest(); response.off('finish', finish); response.off('close', finish); resolve(); };
    response.once('finish', finish); response.once('close', finish);
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': bytes.length,
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': CSP,
      'Referrer-Policy': 'no-referrer', ...headers });
    if (status >= 400 && !request.complete && !request.destroyed) {
      // Deliver the complete error before closing an upload with unread bytes. Closing immediately
      // can reset the socket on Windows before the client receives the response. Discard the rest
      // without buffering; the server's request/idle timeouts and dispose still bound the connection.
      const end = () => { cleanupRequest(); response.end(); };
      cleanupRequest = () => { request.off('end', end); request.off('close', end); };
      request.once('end', end); request.once('close', end);
      if (request.method === 'HEAD') response.flushHeaders();
      else response.write(bytes);
      request.resume();
    } else response.end(request.method === 'HEAD' ? undefined : bytes);
  });
}
const json = (request, response, value, status = 200) => send(request, response, status, Buffer.from(JSON.stringify(value)));

/** Internal Host, read-only by default. Construction performs no I/O and never binds a port. */
export function createLocalReadApi({ dataRoot, providerConfigPath, allowLocalWrites = false, serveWorkbench = false,
  allowExecution = false, allowSelection = false, allowMcp = false, connectionsFile, executionPorts, allowConnectionManagement = false, connectionStore, providerRegistry, pluginRegistry,
  allowProviderManagement = false, allowNetworkManagement = false, panelManifestPath, panelContributions, allowedOperations, workbenchAuth, networkConfigPath, networkManager,
  scheduling, scheduler: suppliedScheduler, inboxDir, outboxDir, privateConfigPaths = [], browserExecutable, browserNoSandbox = false, browserTimeoutMs, browser,
  promptTextConfigPath } = {}) {
  if (typeof allowExecution !== 'boolean') throw new TypeError('allowExecution 必须是布尔值');
  if (typeof allowSelection !== 'boolean') throw new TypeError('allowSelection 必须是布尔值');
  if (typeof allowMcp !== 'boolean') throw new TypeError('allowMcp 必须是布尔值');
  if (typeof allowConnectionManagement !== 'boolean') throw new TypeError('allowConnectionManagement 必须是布尔值');
  if (allowConnectionManagement !== Boolean(connectionStore)) fail('IRIS_API_CONFIG_INVALID', '连接管理须显式开启并指定专用目录');
  if (allowMcp && !connectionsFile && !connectionStore) fail('IRIS_API_CONFIG_INVALID', 'MCP HTTP 需要明确的连接授权文件或管理目录');
  if (allowExecution) allowLocalWrites = true;
  if (typeof allowLocalWrites !== 'boolean') throw new TypeError('allowLocalWrites 必须是布尔值');
  if (typeof serveWorkbench !== 'boolean') throw new TypeError('serveWorkbench 必须是布尔值');
  if (workbenchAuth !== undefined && (!serveWorkbench || !workbenchAuth || Object.keys(workbenchAuth).join(',') !== 'directory'
      || typeof workbenchAuth.directory !== 'string' || !path.isAbsolute(workbenchAuth.directory))) {
    fail('IRIS_API_CONFIG_INVALID', '工作台口令认证只接受明确的私有 directory，且仅用于 web serve');
  }
  if (typeof allowProviderManagement !== 'boolean') throw new TypeError('allowProviderManagement 必须是布尔值');
  if (typeof allowNetworkManagement !== 'boolean') throw new TypeError('allowNetworkManagement 必须是布尔值');
  if (allowNetworkManagement && !networkConfigPath) fail('IRIS_API_CONFIG_INVALID', '网络管理需要显式network-config路径');
  if (pluginRegistry && providerRegistry && providerRegistry !== pluginRegistry.providers) fail('IRIS_API_CONFIG_INVALID', '插件与 Provider 注册器须来自同一装配实例');
  const suppliedRegistry = pluginRegistry?.providers ?? providerRegistry;
  if (networkConfigPath !== undefined && (typeof networkConfigPath !== 'string' || !path.isAbsolute(networkConfigPath))) fail('IRIS_API_CONFIG_INVALID', '网络文件必须是显式绝对路径');
  if (networkManager && (typeof networkManager.resolveProviderNetwork !== 'function' || typeof networkManager.dispose !== 'function')) throw new TypeError('networkManager 需要实例解析与释放方法');
  if ((networkConfigPath || scheduling || suppliedScheduler) && suppliedRegistry && !networkManager) fail('IRIS_API_CONFIG_INVALID', '借用 Provider 注册器并使用网络或调度配置时，请同时传入由调用者持有的网络管理实例，按顺序统一释放');
  const capabilityCatalog = createCoreCapabilityCatalog({ registry: pluginRegistry });
  const pluginExecution = allowedOperations !== undefined;
  const selectedOperations = pluginExecution ? capabilityCatalog.selectOperations(allowedOperations) : [];
  const allowedPluginIds = Object.freeze(selectedOperations.map(item => item.id));
  if (allowProviderManagement && !providerConfigPath) fail('IRIS_API_CONFIG_INVALID', '供应商管理需要显式 Provider 配置');
  if (panelManifestPath !== undefined && (!serveWorkbench || typeof panelManifestPath !== 'string' || !path.isAbsolute(panelManifestPath))) fail('IRIS_API_CONFIG_INVALID', '替代 Panel 只用于工作台，须指定绝对清单路径');
  if (panelContributions !== undefined && (!serveWorkbench || panelManifestPath !== undefined)) fail('IRIS_API_CONFIG_INVALID', '组合贡献用于默认工作台；请在组合挂载与整套 Panel 替换之间明确选择');
  const suppliedRoot = normalizeCoreOptions({ dataRoot, mode: 'reader' }).dataRoot;
  if (providerConfigPath !== undefined && (typeof providerConfigPath !== 'string' || !path.isAbsolute(providerConfigPath))) {
    throw new LocalApiError('IRIS_API_CONFIG_INVALID', 'Provider 配置必须是显式绝对路径');
  }
  if (allowExecution && !providerConfigPath && !executionPorts) fail('IRIS_API_CONFIG_INVALID', '执行模式需要显式 Provider 配置');
  if (connectionsFile !== undefined && (typeof connectionsFile !== 'string' || !path.isAbsolute(connectionsFile))) fail('IRIS_API_CONFIG_INVALID', '连接授权须为显式根外文件');
  if (inboxDir !== undefined && (typeof inboxDir !== 'string' || !path.isAbsolute(inboxDir))) fail('IRIS_API_CONFIG_INVALID', '收件目录必须是显式绝对路径');
  if (outboxDir !== undefined && (typeof outboxDir !== 'string' || !path.isAbsolute(outboxDir))) fail('IRIS_API_CONFIG_INVALID', '出件目录必须是显式绝对路径');
  if (browserExecutable !== undefined && browser !== undefined) fail('IRIS_API_CONFIG_INVALID', 'browserExecutable 与自定义 browser 只能明确提供一种');
  if (browserExecutable !== undefined && (typeof browserExecutable !== 'string' || !path.isAbsolute(browserExecutable))) fail('IRIS_API_CONFIG_INVALID', '浏览器可执行文件必须是显式绝对路径');
  if (typeof browserNoSandbox !== 'boolean') throw new TypeError('browserNoSandbox 必须是布尔值');
  if (browserNoSandbox && browserExecutable === undefined && browser === undefined) fail('IRIS_API_CONFIG_INVALID', 'browserNoSandbox 需要同时明确指定浏览器可执行文件');
  if (browserTimeoutMs !== undefined && (!Number.isSafeInteger(browserTimeoutMs) || browserTimeoutMs < 1 || browserTimeoutMs > 60000)) fail('IRIS_API_CONFIG_INVALID', 'browserTimeoutMs 必须是 1–60000 的整数毫秒');
  if (browser !== undefined && typeof browser?.renderHtml !== 'function') throw new TypeError('browser 需要显式提供 renderHtml 方法');
  let state = 'new', origin = null, tokenDigest = null, application, server, physicalRoot, physicalInbox = null, physicalOutbox = null, browserPort = null;
  const scheduler = suppliedScheduler || networkManager?.scheduler || (scheduling ? createMediaScheduler(scheduling) : undefined);
  if (scheduler && networkManager && networkManager.scheduler !== scheduler) fail('IRIS_API_CONFIG_INVALID', '应用与网络管理必须共用同一调度实例');
  const ownedScheduler = Boolean(scheduler && !suppliedScheduler && !networkManager?.scheduler);
  const ownedNetwork = !networkManager && (networkConfigPath !== undefined || Boolean(scheduler));
  const networks = networkManager || (ownedNetwork ? createProviderNetworkManager({ networkConfigPath, scheduler }) : undefined);
  if (promptTextConfigPath !== undefined && !serveWorkbench) fail('IRIS_API_CONFIG_INVALID', '文本模型配置仅用于 Core 工作台');
  const promptText = promptTextConfigPath === undefined ? undefined : createWorkbenchPromptText(promptTextConfigPath, networks);
  const promptRequests = new Set();
  const canOptimizePrompt = caller => Boolean(promptText && caller.owner && allowLocalWrites);
  const resolveProviderNetwork = ({ provider, ...context }) => networks?.resolveProviderNetwork({ ...context,
    networkRequirement: context.networkRequirement || providerNetworkRequirement(provider) });
  let browserAuth;
  let providerMonitor;
  let runner, runnerStarted = false, connections, mcp, managed, imageGenerationEnabled = false, audioEnabled = false, videoEnabled = false, visionEnabled = false,
    inboxEnabled = false, outboxEnabled = false, htmlRenderEnabled = false;
  let registry = suppliedRegistry, panel = DEFAULT_PANEL, pluginPanel, providerManagementBusy = false;
  const capabilityFacts = () => capabilityCatalog.snapshot({ audioEnabled, videoEnabled, visionEnabled, inboxEnabled, outboxEnabled, htmlRenderEnabled,
    selectionEnabled: allowSelection && allowLocalWrites, panelContributions: pluginPanel?.selection, allowedOperations: allowedPluginIds });
  const changedAuthorizations = new Set();
  let loginTicket = null;
  const browserSessions = new Set();
  let startPromise, disposal, closeRequested = false, cleanupFailed = false, activeReads = 0, activeUploads = 0, activeBrowserRenders = 0, localWrites = 0;
  const jobs = new Set(), instanceId = crypto.randomUUID();
  let resolveClosed;
  const closed = new Promise(resolve => { resolveClosed = resolve; });
  const snapshot = () => Object.freeze({ contractVersion: 0, state, origin, readOnly: !allowLocalWrites && !allowSelection, activeReads,
    ...(cleanupFailed ? { cleanupFailed: true } : {}),
    ...(allowMcp ? { mcpEndpoint: origin && origin + '/mcp' } : {}),
    ...(inboxEnabled ? { inboxEnabled: true } : {}),
    ...(outboxEnabled ? { outboxEnabled: true } : {}),
    ...(htmlRenderEnabled ? { htmlRenderEnabled: true } : {}),
    ...(allowExecution || pluginExecution ? { executionEnabled: runner?.snapshot().executionEnabled === true } : {}) });
  const availableScopes = ['read', ...(allowLocalWrites ? ['create'] : []), ...(allowExecution || pluginExecution ? ['execute', 'stop'] : [])];
  // Sharing the execute scope with plugin businesses must not enable the read-only media runner.
  const availableTools = () => {
    const facts = capabilityFacts();
    return [...facts.tools, ...facts.pluginTools].filter(tool => tool.scope !== 'execute'
      || (tool.name === 'iris_core_plugin_call' ? pluginExecution : !pluginExecution || allowExecution)).map(tool => tool.name);
  };
  const availableCapabilities = () => capabilityFacts().groups;

  function issueLoginLink() {
    const ticket = crypto.randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + 10 * 60 * 1000;
    loginTicket = { digest: digest(ticket), expiresAt };
    return { loginUrl: origin + '/#login=' + ticket, loginExpiresAt: new Date(expiresAt).toISOString() };
  }

  function redeemLoginLink(ticket) {
    if (!loginTicket || Date.now() >= loginTicket.expiresAt || !crypto.timingSafeEqual(digest(ticket), loginTicket.digest)) {
      fail('IRIS_WEB_LOGIN_EXPIRED', '登录链接已失效或已使用，请从启动终端获取新链接，或展开备用登录', 401);
    }
    if (browserSessions.size >= 32) fail('IRIS_WEB_LOGIN_LIMIT', '本次服务的浏览器登录已达上限，请使用备用 Token 登录', 429);
    // Consume synchronously, before any response I/O; concurrent redemption can succeed only once.
    loginTicket = null;
    const accessToken = crypto.randomBytes(32).toString('base64url');
    browserSessions.add(digest(accessToken).toString('hex'));
    return { accessToken };
  }

  function authorizeOrigin(request, documentNavigation = false) {
    const headers = request.headers;
    if (headerCount(request, 'host') !== 1 || headers.host !== new URL(origin).host) {
      fail('IRIS_API_HOST_DENIED', '请求地址不可信，请使用启动时给出的本机地址', 403);
    }
    if (headerCount(request, 'origin') > 1 || (headers.origin !== undefined && headers.origin !== origin)
        || (headers['sec-fetch-site'] !== undefined && !['same-origin', 'none'].includes(headers['sec-fetch-site'])
          && !(documentNavigation && headers['sec-fetch-mode'] === 'navigate' && headers['sec-fetch-dest'] === 'document'))) {
      fail('IRIS_API_ORIGIN_DENIED', '请求来源不可信', 403);
    }
  }

  function authorize(request) {
    authorizeOrigin(request);
    const headers = request.headers;
    const match = headerCount(request, 'authorization') === 1 && /^Bearer +([A-Za-z0-9_-]{43})$/i.exec(headers.authorization || '');
    if (match && headerCount(request, 'iris-connection-id') === 1 && connections) {
      return { connectionId: connections.identify(headers['iris-connection-id'], match[1]), runtimeInstanceId: headers['iris-runtime-id'] };
    }
    if (!match || !crypto.timingSafeEqual(digest(match[1]), tokenDigest) && !browserSessions.has(digest(match[1]).toString('hex')) && !browserAuth?.authenticate(match[1])) {
      fail('IRIS_API_AUTH_REQUIRED', browserAuth ? '请用访问口令重新登录工作台' : '需要有效的本机会话 Token', 401);
    }
    if (headers['iris-connection-id'] !== undefined || headers['iris-runtime-id'] !== undefined) fail('IRIS_API_AUTH_REQUIRED', '连接头字段无效', 401);
    return { owner: true };
  }
  function scope(caller, required, tool) {
    if (!availableScopes.includes(required)) fail('IRIS_API_READ_ONLY', '此服务没有开启该操作', 405);
    return caller.owner ? availableScopes : connections.authorize(caller.connectionId, caller.runtimeInstanceId, required, tool);
  }
  async function requireFlowCapability(caller, runId) {
    if (caller.owner) return;
    const run = await application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) => readFlowRun(dataRoot, runId)));
    if (!allowsRun(caller, run)) {
      fail('IRIS_CONNECTION_CAPABILITY_DENIED', '此连接未选择原流程所需的媒体能力', 403);
    }
  }
  function requirePluginChoice(caller, dependency) {
    if (!caller.owner && !hasPluginSelection(connections.selection(caller.connectionId, caller.runtimeInstanceId).pluginOperations || [], dependency)) {
      fail('IRIS_CONNECTION_CAPABILITY_DENIED', '此连接没有选择该业务及准确版本', 403);
    }
  }
  async function requireOperationCapability(caller, operation) {
    if (operation.action === 'plugin.execute') return requirePluginChoice(caller, operation.dependency);
    return requireFlowCapability(caller, operation.runId);
  }
  function allowsRun(caller, run) {
    return caller.owner || CORE_CAPABILITY_GROUPS.some(group => group.recipe === run.recipe
      && connections.selection(caller.connectionId, caller.runtimeInstanceId).capabilities.includes(group.id));
  }
  async function verifyArtifactCapability(caller, artifactId, state) {
    const metadata = await application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) => inspectCoreArtifactMetadata(dataRoot, artifactId)));
    scope(caller, 'read'); // A revocation during the metadata read invalidates the original handshake too.
    const selection = connections.selection(caller.connectionId, caller.runtimeInstanceId);
    const localDerived = ['crop', 'pixel-diff', 'video-frame', 'muxed-video'].includes(metadata.kind);
    const parents = localDerived || state.checkReferencedSources
      ? metadata.relations.filter(rel => ['derived-from', 'frame-of'].includes(rel.type) && ARTIFACT.test(rel.artifactId)) : [];
    const additionalSources = state.checkReferencedSources ? parents : [];
    if ((selection.pluginOperations || []).some(pin => selectedOperations.some(item => hasPluginSelection([pin], item.dependency) && item.artifactInputs?.length && isPluginSourceArtifact(metadata, pluginOperationAllowedInputKinds(item))))) return additionalSources;
    if (metadata.metadata?.pluginOperationId) {
      const record = await application.execute('operation.inspect', { id: metadata.metadata.pluginOperationId });
      requirePluginChoice(caller, record.operation.dependency);
      return additionalSources;
    }
    const references = await application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) => listFlowRuns(dataRoot)))
      .then(runs => runs.filter(run => [run.source, ...(run.sources || []), run.output, run.comparison, run.selection, run.report].some(ref => ref?.artifactId === artifactId)));
    if (references.length) {
      if (!references.some(run => allowsRun(caller, run))) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '此作品所属流程的媒体能力未被选择', 403);
      return additionalSources;
    }
    // Delivery can commit a Task artifact before the Run's output checkpoint is saved.
    if (metadata.metadata?.taskId) {
      const task = await application.execute('task.inspect', { task_id: metadata.metadata.taskId });
      if (task.task.flowBinding) {
        await requireFlowCapability(caller, task.task.flowBinding.runId);
        return additionalSources;
      }
    }
    // Local-media derived artifacts inherit capability authorization from all their source artifacts.
    if (localDerived && parents.length) return parents;
    // Unbound imports use the existing media/tool grant. Plugin control tools
    // alone only grant the declared eligible source images handled above.
    if (CORE_CAPABILITY_GROUPS.some(group => selection.capabilities.includes(group.id)
        && (metadata.mediaType.startsWith('image/')
          ? (['image', 'vision', 'local-media'].includes(group.media)
            || ['video-i2v', 'video-s2v'].includes(group.id)
            || group.media === 'html-render' && metadata.kind === 'html-screenshot')
          : metadata.mediaType.startsWith('video/') ? group.media === 'video'
            : metadata.mediaType.startsWith('audio/') ? (group.requiresAudio || group.id === 'video-s2v')
              : metadata.mediaType === 'text/plain' && group.media === 'transcribe'))) return additionalSources;
    fail('IRIS_CONNECTION_CAPABILITY_DENIED', '此连接没有选择该作品的媒体功能或图片来源用途', 403);
  }
  function artifactAuthorization(checkReferencedSources = false) {
    return { active: new Set(), verified: new Set(), visited: 0, checkReferencedSources };
  }
  async function requireArtifactCapability(caller, artifactId, state = artifactAuthorization()) {
    if (caller.owner || state.verified.has(artifactId)) return;
    if (state.active.has(artifactId) || state.active.size >= 16 || state.visited >= 64) {
      fail('IRIS_CONNECTION_CAPABILITY_DENIED', '作品派生链过深或存在循环', 403);
    }
    state.active.add(artifactId);
    state.visited++;
    try {
      const parents = await verifyArtifactCapability(caller, artifactId, state);
      for (const parent of parents) await requireArtifactCapability(caller, parent.artifactId, state);
      state.verified.add(artifactId);
    } finally {
      state.active.delete(artifactId);
    }
  }

  async function smallJson(request, limit = 8192) {
    if (headerCount(request, 'content-type') !== 1 || !/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers['content-type'])
        || request.headers['content-encoding'] !== undefined) fail('IRIS_API_INPUT_INVALID', '需要 UTF-8 JSON 正文');
    if (request.headers['content-length'] !== undefined && Number(request.headers['content-length']) > limit) fail('IRIS_API_INPUT_TOO_LARGE', '正文过大', 413);
    const chunks = []; let size = 0;
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      size += chunk.length; if (size > limit) fail('IRIS_API_INPUT_TOO_LARGE', '正文过大', 413); chunks.push(chunk);
    }
    if (Object.keys(request.trailers).length || state !== 'open') fail('IRIS_API_INPUT_INVALID', '请求已失效');
    try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size))); }
    catch (_) { fail('IRIS_API_INPUT_INVALID', '需要有效 JSON'); }
  }

  async function specialPost(request, response, url, caller) {
    query(url);
    if (serveWorkbench && url.pathname === PROMPT_TEXT_PATH) {
      if (!canOptimizePrompt(caller)) fail('IRIS_PROMPT_TEXT_DENIED', '文本编辑需要所有者、草稿创建权限和显式文本模型配置', 403);
      if (promptRequests.size >= 2) fail('IRIS_PROMPT_TEXT_BUSY', '已有两个文本请求在处理，请稍后再试', 429);
      const controller = new AbortController();
      const disconnect = () => { if (!response.writableFinished) controller.abort(); };
      promptRequests.add(controller);
      response.once('close', disconnect);
      try {
        const input = await smallJson(request, PROMPT_TEXT_JSON_BYTES);
        if (controller.signal.aborted) return;
        const result = await promptText.optimize(input, controller.signal);
        if (!controller.signal.aborted) return await json(request, response, { contractVersion: 0, ...result });
      } catch (error) {
        if (!controller.signal.aborted) throw error;
      } finally {
        response.off('close', disconnect);
        promptRequests.delete(controller);
      }
      return;
    }
    if (url.pathname === '/api/v0/plugin-operations' && pluginExecution) {
      scope(caller, 'execute', 'iris_core_plugin_call');
      if (headerCount(request, 'idempotency-key') !== 1 || !KEY.test(request.headers['idempotency-key'] || '')) fail('IRIS_API_INPUT_INVALID', '需要稳定 UUIDv4 Key');
      const value = await smallJson(request, 65536);
      if (!value || Object.keys(value).sort().join(',') !== 'dependency,input,operationId') fail('IRIS_API_INPUT_INVALID', '需要准确业务、依赖和输入');
      const pin = checkedPluginSelection([value.dependency])[0];
      requirePluginChoice(caller, pin);
      if (pin.contributionId !== value.operationId) fail('IRIS_API_INPUT_INVALID', '业务与依赖不一致');
      const authorize = () => {
        if (!allowedPluginIds.includes(value.operationId)) fail('IRIS_PLUGIN_OPERATION_DENIED', '此业务未被服务明确启用', 403);
        if (!caller.owner) connections.authorizePlugin(caller.connectionId, pin);
      };
      return json(request, response, await runner.submit({ ...value, key: request.headers['idempotency-key'] }, { authorize }), 202);
    }
    if (url.pathname.startsWith('/api/v0/connection-management')) return manage(request, response, url, caller);
    if (url.pathname.startsWith('/api/v0/provider-management')) return manageProviders(request, response, url, caller);
    if (url.pathname.startsWith('/api/v0/network-management')) return manageNetworks(request, response, url, caller);
    const selecting = /^\/api\/v0\/runs\/([^/]+)\/selection$/.exec(url.pathname);
    if (selecting) return selectRun(request, response, selecting[1], caller);
    const connection = /^\/api\/v0\/connections\/([a-f0-9-]{36})\/(handshake|disconnect|client-info)$/.exec(url.pathname);
    if (connection && connections) {
      const value = await smallJson(request);
      if (caller.owner && connection[2] === 'disconnect') {
        if (!value || Object.keys(value).length !== 1 || typeof value.runtimeInstanceId !== 'string') fail('IRIS_API_INPUT_INVALID', '需要明确断开的 runtimeInstanceId');
        return json(request, response, connections.disconnect(connection[1], value.runtimeInstanceId));
      }
      if (caller.owner || caller.connectionId !== connection[1] || headerCount(request, 'iris-runtime-id') !== 1) fail('IRIS_API_AUTH_REQUIRED', '连接身份不一致', 401);
      if (connection[2] === 'handshake') {
        if (value?.runtimeInstanceId !== caller.runtimeInstanceId) fail('IRIS_API_INPUT_INVALID', '实例头字段与握手不一致');
        return json(request, response, connections.handshake(caller.connectionId, value));
      }
      if (connection[2] === 'client-info') return json(request, response, connections.clientInfo(caller.connectionId, caller.runtimeInstanceId, value));
      if (!value || Array.isArray(value) || Object.keys(value).length) fail('IRIS_API_INPUT_INVALID', '断开操作只接受空对象');
      return json(request, response, connections.disconnect(caller.connectionId, caller.runtimeInstanceId));
    }
    const continuing = /^\/api\/v0\/runs\/(run_[a-f0-9]{24})\/continue$/.exec(url.pathname);
    const stopping = /^\/api\/v0\/operations\/(op_[a-f0-9]{64})\/cancel$/.exec(url.pathname);
    if ((allowExecution && continuing) || (allowExecution || pluginExecution) && stopping) {
      scope(caller, continuing ? 'execute' : 'stop', continuing ? 'iris_core_continue' : 'iris_core_stop');
      const value = await smallJson(request);
      if (!value || typeof value !== 'object' || Array.isArray(value)
          || (continuing ? Object.keys(value).length !== 1 || !Object.hasOwn(value, 'expectedRevision')
            : Object.keys(value).length)) fail('IRIS_API_INPUT_INVALID', '操作正文包含不支持的字段');
      if (stopping) {
        const original = await application.execute('operation.inspect', { id: stopping[1] });
        await requireOperationCapability(caller, original.operation);
        return json(request, response, await runner.stop(stopping[1]));
      }
      if (headerCount(request, 'idempotency-key') !== 1 || !KEY.test(request.headers['idempotency-key'] || '')) fail('IRIS_API_INPUT_INVALID', '需要单个小写 UUIDv4 Key');
      await requireFlowCapability(caller, continuing[1]);
      const result = await runner.submit({ key: request.headers['idempotency-key'], runId: continuing[1], expectedRunRevision: value.expectedRevision });
      return json(request, response, result, result.idempotentReplay ? 200 : 202);
    }
    if (url.pathname === '/api/v0/inbox/import') {
      if (!inboxEnabled) fail('IRIS_API_NOT_FOUND', '此服务未配置只读收件目录', 404);
      scope(caller, 'create', 'iris_core_import_inbox_file');
      return importInbox(request, response, url, caller);
    }
    if (url.pathname === '/api/v0/outbox/export') {
      if (!physicalOutbox) fail('IRIS_API_NOT_FOUND', '此服务未配置出件目录', 404);
      return exportOutbox(request, response, caller);
    }
    if (url.pathname === '/api/v0/html-render') {
      if (!htmlRenderEnabled) fail('IRIS_API_NOT_FOUND', '此服务未配置无头 HTML 截图浏览器', 404);
      scope(caller, 'create', 'iris_core_render_html');
      return htmlRender(request, response, url, caller);
    }
    const localMediaTool = ({ '/api/v0/local-media/crop': 'iris_core_crop',
      '/api/v0/local-media/diff': 'iris_core_pixel_diff',
      '/api/v0/local-media/frames': 'iris_core_video_frames',
      '/api/v0/local-media/mux': 'iris_core_mux_video_audio' })[url.pathname];
    if (localMediaTool) {
      scope(caller, 'create', localMediaTool);
      return localMedia(request, response, url, caller, localMediaTool);
    }
    const creationTool = ({ '/api/v0/images': 'iris_core_import_image', '/api/v0/runs': 'iris_core_create_run',
      '/api/v0/generations': 'iris_core_create_generation', '/api/v0/audio': 'iris_core_import_audio',
      '/api/v0/speeches': 'iris_core_create_speech', '/api/v0/transcriptions': 'iris_core_create_transcription', '/api/v0/music': 'iris_core_create_music',
      '/api/v0/videos': 'iris_core_create_video', '/api/v0/videos/i2v': 'iris_core_create_video_i2v', '/api/v0/videos/s2v': 'iris_core_create_video_s2v',
      '/api/v0/visions': 'iris_core_create_vision', '/api/v0/ocrs': 'iris_core_create_ocr',
      '/api/v0/locates': 'iris_core_create_locate', '/api/v0/summaries': 'iris_core_create_summarize' })[url.pathname];
    scope(caller, 'create', creationTool);
    return create(request, response, url, caller, creationTool);
  }

  async function exportOutbox(request, response, caller) {
    const authorize = () => scope(caller, 'create', 'iris_core_export_outbox');
    authorize();
    const key = request.headers['idempotency-key'];
    if (headerCount(request, 'idempotency-key') !== 1 || !KEY.test(key || '')) {
      fail('IRIS_API_INPUT_INVALID', 'Idempotency-Key 须为单个小写 UUIDv4');
    }
    if (localWrites >= 9) fail('IRIS_API_BUSY', '本地写入繁忙，请保留原 UUID 后重试', 429);
    localWrites++;
    const controller = new AbortController();
    const disconnect = () => { if (!response.writableFinished) controller.abort(); };
    response.once('close', disconnect);
    try {
      const value = await smallJson(request, 2048);
      if (!value || Object.keys(value).sort().join(',') !== 'artifactId,name'
          || typeof value.artifactId !== 'string' || !ARTIFACT.test(value.artifactId) || typeof value.name !== 'string') {
        fail('IRIS_API_INPUT_INVALID', '出件只接受当前数据根中的 Artifact ID 和文件名');
      }
      await requireArtifactCapability(caller, value.artifactId, artifactAuthorization(true));
      const { receipt, replay } = await application.run('writer', runtime => runtime.run('execute', ({ dataRoot, signal }) =>
        exportOutboxArtifact(dataRoot, physicalOutbox, { key, ...value }, { signal, authorize })), { signal: controller.signal });
      const { name, artifactId, mediaType, bytes, sha256 } = receipt;
      return await json(request, response, { contractVersion: 0, name, artifactId, mediaType, bytes, sha256 }, replay ? 200 : 201);
    } finally {
      response.off('close', disconnect);
      localWrites--;
    }
  }

  async function importInbox(request, response, url, caller) {
    query(url);
    if (headerCount(request, 'idempotency-key') !== 1 || !KEY.test(request.headers['idempotency-key'] || '')) {
      fail('IRIS_API_INPUT_INVALID', 'Idempotency-Key 须为单个小写 UUIDv4');
    }
    if (activeUploads >= 1 || localWrites >= 9) fail('IRIS_API_BUSY', '本地创建繁忙，请使用原 Key 稍后重试', 429);
    activeUploads++;
    localWrites++;
    const controller = new AbortController();
    let prepared = false;
    const disconnect = () => { if (!prepared) controller.abort(); };
    response.once('close', disconnect);
    try {
      const value = await smallJson(request, 2048);
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 1 || typeof value.name !== 'string') {
        fail('IRIS_API_INPUT_INVALID', '收件目录导入只接受单个顶层文件名 name');
      }
      const file = readInboxFile(physicalInbox, value.name, { audioEnabled });
      scope(caller, 'create', 'iris_core_import_inbox_file');
      const command = file.kind === 'audio' ? 'creation.audio' : 'creation.image';
      const result = await application.execute(command, {
        key: request.headers['idempotency-key'], bytes: file.bytes, mediaType: file.mediaType
      }, { signal: controller.signal, onPrepared: () => { prepared = true; } });
      const body = {
        contractVersion: 0,
        idempotentReplay: result.idempotentReplay,
        sourceName: file.name,
        artifact: {
          artifactId: result.artifact.id,
          mediaType: result.artifact.mediaType,
          size: result.artifact.size,
          ...(file.kind === 'image' ? { width: result.artifact.metadata.width, height: result.artifact.metadata.height } : {})
        }
      };
      return await json(request, response, body, result.idempotentReplay ? 200 : 201);
    } catch (error) {
      if (request.aborted && !prepared) fail('IRIS_API_REQUEST_INTERRUPTED', '上传连接已中断，未接受本次创建');
      throw error;
    } finally {
      response.off('close', disconnect);
      localWrites--;
      activeUploads--;
    }
  }

  async function htmlRender(request, response, url, caller) {
    query(url);
    if (activeBrowserRenders >= 1 || localWrites >= 9) fail('IRIS_API_BUSY', 'HTML 截图繁忙，请等待当前渲染完成后重试', 429);
    activeBrowserRenders++;
    localWrites++;
    const controller = new AbortController();
    const disconnect = () => { if (!response.writableFinished) controller.abort(); };
    response.once('close', disconnect);
    try {
      const value = await smallJson(request, 2 * 1024 * 1024);
      if (!value || typeof value !== 'object' || Array.isArray(value)) fail('IRIS_API_INPUT_INVALID', 'HTML 截图需要 JSON 对象');
      const allowed = ['html', 'width', 'height', 'fullPage'];
      if (Object.keys(value).some(k => !allowed.includes(k)) || typeof value.html !== 'string' || !value.html.trim()
          || Buffer.byteLength(value.html, 'utf8') > 1024 * 1024
          || value.width !== undefined && (!Number.isSafeInteger(value.width) || value.width < 1 || value.width > 4096)
          || value.height !== undefined && (!Number.isSafeInteger(value.height) || value.height < 1 || value.height > 4096)
          || value.fullPage !== undefined && typeof value.fullPage !== 'boolean') {
        fail('IRIS_API_INPUT_INVALID', 'HTML 截图需要非空 html（≤1 MiB）及可选 width/height(1-4096)/fullPage(boolean)');
      }
      scope(caller, 'create', 'iris_core_render_html');
      const result = await application.execute('media.html', {
        html: value.html,
        ...(value.width !== undefined ? { width: value.width } : {}),
        ...(value.height !== undefined ? { height: value.height } : {}),
        ...(value.fullPage !== undefined ? { full_page: value.fullPage } : {})
      }, { signal: controller.signal });
      return await json(request, response, {
        contractVersion: 0,
        artifact: {
          artifactId: result.artifact.id,
          mediaType: result.artifact.mediaType,
          size: result.artifact.size,
          width: result.artifact.metadata.width,
          height: result.artifact.metadata.height
        }
      }, 201);
    } catch (error) {
      if (error?.name === 'TimeoutError') fail('IRIS_HTML_RENDER_TIMEOUT', 'HTML 截图超时，请精简页面内容或缩小尺寸后重试', 504);
      throw error;
    } finally {
      response.off('close', disconnect);
      localWrites--;
      activeBrowserRenders--;
    }
  }

  async function localMedia(request, response, url, caller, tool) {
    query(url);
    if (localWrites >= 9) fail('IRIS_API_BUSY', '本地媒体处理繁忙，请稍后再试', 429);
    localWrites++;
    const controller = new AbortController();
    const disconnect = () => { if (!response.writableFinished) controller.abort(); };
    response.once('close', disconnect);
    try {
      const value = await smallJson(request, 8192);
      if (!value || typeof value !== 'object' || Array.isArray(value)) fail('IRIS_API_INPUT_INVALID', '本地媒体检视需要 JSON 对象');
      const inspectSource = async (id, kind) => {
        if (typeof id !== 'string' || !ARTIFACT.test(id)) fail('IRIS_API_INPUT_INVALID', '需要当前数据根中的有效 Artifact ID');
        await requireArtifactCapability(caller, id);
        scope(caller, 'create', tool);
        const metadata = await application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) => inspectCoreArtifactMetadata(dataRoot, id)));
        const validType = kind === 'video' ? Object.hasOwn(VIDEO_TYPES, metadata.mediaType)
          : kind === 'audio' ? AUDIO_MEDIA_TYPES.has(metadata.mediaType)
            : IMAGE_TYPES.has(metadata.mediaType);
        if (!validType) fail('IRIS_API_MEDIA_UNSUPPORTED', kind === 'video' ? '仅支持 MP4/WebM 视频作品' : kind === 'audio' ? '仅支持 WAV/MP3/OGG/FLAC 音频作品' : '本地图片检视仅支持静态 PNG/JPEG/WebP 作品', 415);
        if (metadata.size > (kind === 'video' ? MAX_VIDEO_BYTES : kind === 'audio' ? MAX_AUDIO_INPUT_BYTES : MAX_IMPORT_IMAGE_BYTES)) fail('IRIS_API_MEDIA_TOO_LARGE', '来源作品超过本地媒体处理上限', 413);
      };
      if (tool === 'iris_core_crop') {
        const fields = ['artifactId', 'left', 'top', 'width', 'height'];
        if (Object.keys(value).length !== fields.length || fields.some(k => !Object.hasOwn(value, k))
            || !Number.isSafeInteger(value.left) || value.left < 0 || !Number.isSafeInteger(value.top) || value.top < 0
            || !Number.isSafeInteger(value.width) || value.width < 1 || !Number.isSafeInteger(value.height) || value.height < 1) {
          fail('IRIS_API_INPUT_INVALID', '裁剪需要 artifactId 与非负/正整数像素区域 left/top/width/height');
        }
        await inspectSource(value.artifactId, 'image');
        const result = await application.execute('crop', {
          artifact_id: value.artifactId, left: value.left, top: value.top, width: value.width, height: value.height
        }, { signal: controller.signal });
        return await json(request, response, { contractVersion: 0, artifact: {
          artifactId: result.artifact.id, mediaType: result.artifact.mediaType, size: result.artifact.size,
          width: result.artifact.metadata.width, height: result.artifact.metadata.height, sourceArtifactId: value.artifactId
        } }, 201);
      }
      if (tool === 'iris_core_pixel_diff') {
        const allowed = ['imageAArtifactId', 'imageBArtifactId', 'grid', 'topRegions'];
        if (Object.keys(value).some(k => !allowed.includes(k)) || !Object.hasOwn(value, 'imageAArtifactId') || !Object.hasOwn(value, 'imageBArtifactId')
            || value.grid !== undefined && (!Number.isSafeInteger(value.grid) || value.grid < 1 || value.grid > 64)
            || value.topRegions !== undefined && (!Number.isSafeInteger(value.topRegions) || value.topRegions < 1 || value.topRegions > 100)) {
          fail('IRIS_API_INPUT_INVALID', '像素对比需要 imageAArtifactId、imageBArtifactId 及可选 grid(1-64)/topRegions(1-100)');
        }
        await inspectSource(value.imageAArtifactId, 'image');
        await inspectSource(value.imageBArtifactId, 'image');
        const result = await application.execute('media.diff', {
          image_a_artifact_id: value.imageAArtifactId, image_b_artifact_id: value.imageBArtifactId,
          ...(value.grid !== undefined ? { grid: value.grid } : {}),
          ...(value.topRegions !== undefined ? { top_regions: value.topRegions } : {})
        }, { signal: controller.signal });
        return await json(request, response, { contractVersion: 0, metrics: result.metrics, artifact: {
          artifactId: result.artifact.id, mediaType: result.artifact.mediaType, size: result.artifact.size,
          width: result.metrics.width, height: result.metrics.height, sourceArtifactIds: [value.imageAArtifactId, value.imageBArtifactId]
        } }, 201);
      }
      if (tool === 'iris_core_mux_video_audio') {
        const allowed = ['videoArtifactId', 'audioArtifactId', 'audioFit', 'audioMode', 'audioVolume'];
        if (Object.keys(value).some(k => !allowed.includes(k)) || !Object.hasOwn(value, 'videoArtifactId') || !Object.hasOwn(value, 'audioArtifactId')
            || value.audioFit !== undefined && !['shortest', 'loop_audio', 'pad_silence'].includes(value.audioFit)
            || value.audioMode !== undefined && !['replace', 'mix'].includes(value.audioMode)
            || value.audioVolume !== undefined && (typeof value.audioVolume !== 'number' || !Number.isFinite(value.audioVolume) || value.audioVolume < 0.1 || value.audioVolume > 2)) {
          fail('IRIS_API_INPUT_INVALID', '音视频合轨需要 videoArtifactId、audioArtifactId 及可选 audioFit(shortest|loop_audio|pad_silence)/audioMode(replace|mix)/audioVolume(0.1-2.0)');
        }
        await inspectSource(value.videoArtifactId, 'video');
        await inspectSource(value.audioArtifactId, 'audio');
        const result = await application.execute('media.mux', {
          video_artifact_id: value.videoArtifactId,
          audio_artifact_id: value.audioArtifactId,
          ...(value.audioFit !== undefined ? { audio_fit: value.audioFit } : {}),
          ...(value.audioMode !== undefined ? { audio_mode: value.audioMode } : {}),
          ...(value.audioVolume !== undefined ? { audio_volume: value.audioVolume } : {})
        }, { signal: controller.signal });
        return await json(request, response, {
          contractVersion: 0,
          videoArtifactId: value.videoArtifactId,
          audioArtifactId: value.audioArtifactId,
          media: result.media,
          options: result.options,
          artifact: {
            artifactId: result.artifact.id,
            mediaType: result.artifact.mediaType,
            size: result.artifact.size,
            durationSec: result.media.durationSec,
            width: result.media.width,
            height: result.media.height,
            sourceArtifactIds: [value.videoArtifactId, value.audioArtifactId]
          }
        }, 201);
      }
      const allowed = ['artifactId', 'maxFrames', 'targetWidth', 'quality', 'format', 'mode'];
      if (Object.keys(value).some(k => !allowed.includes(k)) || !Object.hasOwn(value, 'artifactId')
          || value.mode !== undefined && !['uniform', 'last'].includes(value.mode)
          || value.mode === 'last' && value.maxFrames !== undefined && value.maxFrames !== 1
          || value.maxFrames !== undefined && (!Number.isSafeInteger(value.maxFrames) || value.maxFrames < 1 || value.maxFrames > 20)
          || value.targetWidth !== undefined && (!Number.isSafeInteger(value.targetWidth) || value.targetWidth < 16 || value.targetWidth > 4096)
          || value.quality !== undefined && (!Number.isSafeInteger(value.quality) || value.quality < 1 || value.quality > 100)
          || value.format !== undefined && !['jpeg', 'png'].includes(value.format)) {
        fail('IRIS_API_INPUT_INVALID', '视频抽帧需要 artifactId 及可选有界参数 mode(uniform|last)/maxFrames(1-20)/targetWidth(16-4096)/quality(1-100)/format(jpeg|png)');
      }
      await inspectSource(value.artifactId, 'video');
      const result = await application.execute('media.frames', {
        artifact_id: value.artifactId,
        ...(value.maxFrames !== undefined ? { max_frames: value.maxFrames } : {}),
        ...(value.targetWidth !== undefined ? { target_width: value.targetWidth } : {}),
        ...(value.quality !== undefined ? { quality: value.quality } : {}),
        ...(value.format !== undefined ? { format: value.format } : {}),
        ...(value.mode !== undefined ? { mode: value.mode } : {})
      }, { signal: controller.signal });
      return await json(request, response, { contractVersion: 0, sourceArtifactId: value.artifactId, media: result.media,
        frames: result.artifacts.map(item => ({
          artifactId: item.id, mediaType: item.mediaType, size: item.size,
          frameIndex: item.metadata.frameIndex, atSec: item.metadata.atSec, width: item.metadata.width, height: item.metadata.height,
          sampleMode: item.metadata.sampleMode || value.mode || 'uniform'
        })) }, 201);
    } finally {
      response.off('close', disconnect);
      localWrites--;
    }
  }

  async function selectRun(request, response, runId, caller) {
    if (!allowSelection) fail('IRIS_API_READ_ONLY', '此服务没有开启作品选择', 405);
    if (!caller.owner) scope(caller, 'create', 'iris_core_select_run');
    if (!RUN.test(runId)) fail('IRIS_API_INPUT_INVALID', '流程 ID 无效');
    const controller = new AbortController();
    const disconnect = () => { if (!response.writableFinished) controller.abort(); };
    response.once('close', disconnect);
    try {
      const value = await smallJson(request);
      const validSelection = caller.owner ? typeof value?.artifactId === 'string' && ARTIFACT.test(value.artifactId)
        : ['source', 'output'].includes(value?.choice);
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 2
          || !validSelection || !Number.isSafeInteger(value.expectedRevision) || value.expectedRevision < 1) {
        fail('IRIS_API_INPUT_INVALID', caller.owner ? '选择需要作品 ID 与正整数 expectedRevision'
          : '选择需要 source 或 output 与正整数 expectedRevision');
      }
      let artifactId = value.artifactId;
      if (!caller.owner) {
        const run = await application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) => readFlowRun(dataRoot, runId)),
          { signal: controller.signal });
        scope(caller, 'create', 'iris_core_select_run');
        if (!['image-edit/v0', 'image-generate/v0'].includes(run.recipe) || !allowsRun(caller, run)) {
          fail('IRIS_CONNECTION_CAPABILITY_DENIED', '此连接未选择原图片流程所需的媒体能力', 403);
        }
        artifactId = run[value.choice]?.artifactId;
      }
      if (response.destroyed) controller.abort();
      controller.signal.throwIfAborted();
      const writes = application.snapshot(), execution = runner?.snapshot();
      if (writes.activeWrites || writes.queuedWrites || execution?.active || execution?.queued) {
        fail('IRIS_API_ROOT_BUSY', '当前有活动写入，请读取状态后明确重试选择', 409);
      }
      const facts = await application.execute('flow.select', { run_id: runId, artifact_id: artifactId,
        expected_revision: value.expectedRevision }, { signal: controller.signal });
      return await json(request, response, projectLocalApiFlow(facts));
    } catch (error) {
      if (error?.code === 'ECONNRESET' && request.aborted) { controller.abort(); controller.signal.throwIfAborted(); }
      throw error;
    } finally { response.off('close', disconnect); }
  }

  function managementFacts() {
    const runtime = connections.list().connections, stored = managed.list(), ids = new Set(stored.map(item => item.connectionId));
    return { contractVersion: 0, connections: [
      ...stored.map(item => ({ ...item, instances: runtime.find(value => value.connectionId === item.connectionId)?.instances || [] })),
      ...runtime.filter(item => !ids.has(item.connectionId)).map(item => ({ ...item, managed: false, state: 'configured' }))
    ] };
  }
  async function manageProviders(request, response, url, caller) {
    if (!caller.owner) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '只有工作台所有者可以管理供应商', 403);
    if (!allowProviderManagement) fail('IRIS_API_READ_ONLY', '此服务未开启供应商管理', 405);
    query(url);
    if (['GET', 'HEAD'].includes(request.method) && url.pathname === '/api/v0/provider-management/settings') {
      return json(request, response, await executeConfigCommand(providerConfigPath, 'settings.show', {}, { registry }));
    }
    const monitor = () => providerMonitor ||= createProviderMonitor({ configPath: providerConfigPath, registry, resolveProviderNetwork });
    if (['GET', 'HEAD'].includes(request.method) && url.pathname === '/api/v0/provider-management/diagnostics') {
      const settings = await executeConfigCommand(providerConfigPath, 'settings.show', {}, { registry });
      return json(request, response, { ...projectProviderDiagnostics(loadProviderCatalog(providerConfigPath), registry), revision: settings.revision,
        monitors: monitor().snapshot(), execution: allowExecution, imageGeneration: imageGenerationEnabled, audio: audioEnabled, video: videoEnabled, vision: visionEnabled });
    }
    const command = { '/api/v0/provider-management/save': 'settings.save', '/api/v0/provider-management/discover': 'settings.discover',
      '/api/v0/provider-management/policies': 'settings.policies', '/api/v0/provider-management/enabled': 'settings.enabled',
      '/api/v0/provider-management/remove': 'settings.remove', '/api/v0/provider-management/impact': 'impact',
      '/api/v0/provider-management/check': 'check', '/api/v0/provider-management/monitor': 'monitor',
      '/api/v0/provider-management/workflow-check': 'settings.workflow-check' }[url.pathname];
    if (request.method !== 'POST' || !command) fail('IRIS_API_NOT_FOUND', '没有此供应商管理操作', 404);
    if (providerManagementBusy) fail('IRIS_API_BUSY', '供应商设置正在处理，请等待完成后再操作', 429);
    providerManagementBusy = true;
    const controller = new AbortController(), aborted = () => { if (!response.writableFinished) controller.abort(); };
    response.once('close', aborted);
    try {
      const value = await smallJson(request, 64 * 1024);
      controller.signal.throwIfAborted();
      if (['impact', 'check', 'monitor'].includes(command)) {
        const fields = command === 'monitor' ? ['expectedRevision', 'providerId', 'enabled', 'intervalSeconds'] : ['expectedRevision', 'providerId'];
        if (!value || Array.isArray(value) || Object.keys(value).length !== fields.length || fields.some(key => !Object.hasOwn(value, key))) fail('IRIS_API_INPUT_INVALID', '供应商操作字段无效');
        const settings = await executeConfigCommand(providerConfigPath, 'settings.show', {}, { registry });
        if (value.expectedRevision !== settings.revision) fail('IRIS_CONFIG_CHANGED', '配置已变化，请重新读取后操作', 409);
        if (!settings.providers.some(provider => provider.id === value.providerId)) fail('IRIS_API_INPUT_INVALID', '供应商不存在');
        if (command === 'check') return json(request, response, await monitor().check(value.providerId, value.expectedRevision, { signal: controller.signal }));
        if (command === 'monitor') return json(request, response, monitor().configure(value));
        const dependencies = await application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) => providerDependencies(dataRoot, value.providerId)), { signal: controller.signal });
        return json(request, response, { contractVersion: 0, revision: settings.revision, providerId: value.providerId,
          ...providerRemovalImpact(loadProviderCatalog(providerConfigPath), value.providerId), ...dependencies });
      }
      if (command === 'settings.remove') {
        if (!value || Array.isArray(value) || Object.keys(value).sort().join(',') !== 'confirm,expectedRevision,providerId'
            || typeof value.providerId !== 'string' || !value.providerId || value.confirm !== true) fail('IRIS_API_INPUT_INVALID', '删除需要明确供应商、修订和确认');
        const result = await application.run('writer', runtime => runtime.run('execute', async ({ dataRoot }) => {
          const dependencies = providerDependencies(dataRoot, value.providerId);
          if (dependencies.blockingTasks.length || dependencies.blockingRuns.length) fail('IRIS_PROVIDER_REFERENCED', '当前工作区仍有未完成或可恢复流程依赖此供应商，请先处理原任务', 409);
          return executeConfigCommand(providerConfigPath, command, value, { registry, signal: controller.signal, resolveProviderNetwork });
        }), { signal: controller.signal });
        providerMonitor?.snapshot(); return json(request, response, result);
      }
      const result = await executeConfigCommand(providerConfigPath, command, value, { registry, signal: controller.signal, resolveProviderNetwork });
      if (command === 'settings.enabled' || command === 'settings.save') providerMonitor?.snapshot();
      return await json(request, response, result);
    } catch (error) {
      if (command === 'settings.workflow-check') {
        controller.signal.throwIfAborted();
        if (error instanceof ProviderContractError) fail('IRIS_COMFYUI_CHECK_UNAVAILABLE', '只读检查未完成，请核对 ComfyUI 服务、地址和认证；未提交生成', error.category === 'timeout' ? 504 : 502);
      }
      throw error;
    } finally { response.off('close', aborted); providerManagementBusy = false; }
  }
  async function manageNetworks(request, response, url, caller) {
    if (!caller.owner) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '只有工作台所有者可以管理和检测网络出口', 403);
    if (!allowNetworkManagement) fail('IRIS_API_READ_ONLY', '此服务未开启网络出口管理', 405);
    query(url);
    const options = { networkConfigPath, providerConfigPath, registry, resolveProviderNetwork };
    const action = url.pathname.slice('/api/v0/network-management/'.length);
    if (['GET', 'HEAD'].includes(request.method) && ['settings', 'doctor'].includes(action)) {
      return json(request, response, action === 'settings' ? networkManagementSettings(options) : { ...networkDoctor(options), instanceId });
    }
    if (request.method !== 'POST' || ![...NETWORK_MANAGEMENT_ACTIONS, 'probe'].includes(action)) fail('IRIS_API_NOT_FOUND', '没有此网络管理操作', 404);
    if (providerManagementBusy) fail('IRIS_API_BUSY', '供应商或出口设置正在处理，请等待完成', 429);
    providerManagementBusy = true;
    const controller = new AbortController(), aborted = () => { if (!response.writableFinished) controller.abort(); };
    response.once('close', aborted);
    try {
      const input = await smallJson(request, 64 * 1024);
      controller.signal.throwIfAborted();
      const result = action === 'probe' ? await probeNetworkRoute(options, input, { signal: controller.signal })
        : manageNetworkResources(options, action, input, { signal: controller.signal });
      return await json(request, response, { ...result, instanceId });
    } finally { response.off('close', aborted); providerManagementBusy = false; }
  }
  async function manage(request, response, url, caller) {
    if (!caller.owner) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '只有工作台所有者可以管理连接', 403);
    if (!allowConnectionManagement) fail('IRIS_API_READ_ONLY', '此服务未开启连接管理', 405);
    query(url);
    if (['GET', 'HEAD'].includes(request.method)) {
      if (url.pathname === '/api/v0/connection-management/connections') return json(request, response, managementFacts());
      if (url.pathname === '/api/v0/connection-management/templates') return json(request, response, { contractVersion: 0, templates: managed.listTemplates(), presets: MCP_CONNECTION_PRESETS, formats: MCP_CONFIG_FORMATS });
      if (url.pathname === '/api/v0/connection-management/catalog') return json(request, response, { contractVersion: 0, availableScopes, availableTools: availableTools(),
        httpEnabled: allowMcp, templateExample: CONNECTION_TEMPLATE_EXAMPLE,
        ...capabilityFacts(), defaults: { capabilities: DEFAULT_BRIDGE_CAPABILITIES } });
      fail('IRIS_API_NOT_FOUND', '没有此连接管理接口', 404);
    }
    const value = await smallJson(request);
    if (value?.capabilities !== undefined && checkedBridgeCapabilities(value.capabilities).some(id => !availableCapabilities().some(group => group.id === id))) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '此工作区尚未开启所选媒体功能', 403);
    if (value?.pluginOperations !== undefined) {
      const pins = checkedPluginSelection(value.pluginOperations);
      const updating = /^\/api\/v0\/connection-management\/connections\/([a-f0-9-]{36})\/update$/.exec(url.pathname);
      const retained = updating ? managed.list().find(item => item.connectionId === updating[1])?.pluginOperations || [] : [];
      if (pins.some(pin => !hasPluginSelection(selectedOperations.map(item => item.dependency), pin) && !hasPluginSelection(retained, pin))) {
        fail('IRIS_CONNECTION_CAPABILITY_DENIED', '只能选择此服务已启用的准确业务版本；旧连接可保留原依赖以读取历史记录', 403);
      }
    }
    if (url.pathname === '/api/v0/connection-management/templates') {
      const result = managed.importTemplate(value);
      return json(request, response, { contractVersion: 0, ...result }, result.idempotentReplay ? 200 : 201);
    }
    if (url.pathname === '/api/v0/connection-management/connections') {
      if (!Array.isArray(value?.scopes) || value.scopes.some(scope => !availableScopes.includes(scope))) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '选择了当前服务未开启的操作权限', 403);
      const result = managed.create(value);
      // A brand-new grant has no cached bridge to invalidate on its first later rename.
      changedAuthorizations.delete(result.connectionId);
      return json(request, response, { contractVersion: 0, ...result }, result.idempotentReplay ? 200 : 201);
    }
    const action = /^\/api\/v0\/connection-management\/connections\/([a-f0-9-]{36})\/(update|revoke|delete|export|skill)$/.exec(url.pathname);
    if (!action) fail('IRIS_API_NOT_FOUND', '没有此连接管理操作', 404);
    const [, id, verb] = action;
    if (verb === 'export') {
      if (managed.resolveExport(value).transport === 'http' && !allowMcp) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '此服务未开启 HTTP MCP', 403);
      return json(request, response, { contractVersion: 0, ...managed.exportConfig(id, value) });
    }
    if (verb === 'skill') return json(request, response, { contractVersion: 0, ...managed.exportSkill(id, value) });
    if (verb === 'update' && (!Array.isArray(value?.scopes) || value.scopes.some(scope => !availableScopes.includes(scope)))) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '选择了当前服务未开启的操作权限', 403);
    let result;
    try { result = verb === 'update' ? managed.update(id, value) : verb === 'delete' ? managed.remove(id, value) : managed.revoke(id, value); }
    finally { if (changedAuthorizations.delete(id)) await mcp?.invalidateConnection(id); }
    return json(request, response, { contractVersion: 0, ...result });
  }

  async function image(artifactId, kind = 'image') {
    // Use an operation-owned reader, with no writer lease or local export path.
    const reader = createCoreRuntime({ dataRoot: physicalRoot, mode: 'reader' });
    try {
      reader.start();
      return await reader.run('inspect', ({ dataRoot: physicalRoot }) => {
        const metadata = inspectCoreArtifactMetadata(physicalRoot, artifactId);
        if (!(kind === 'image' ? IMAGE_TYPES.has(metadata.mediaType) : kind === 'video' ? Object.hasOwn(VIDEO_TYPES, metadata.mediaType) : kind === 'audio' ? AUDIO_MEDIA_TYPES.has(metadata.mediaType) : ['ocr-report', 'locate-result', 'json'].includes(kind) ? metadata.mediaType === 'application/json' : metadata.mediaType === 'text/plain')) {
          fail('IRIS_API_MEDIA_UNSUPPORTED', '此入口不支持该作品类型', 415);
        }
        if (metadata.size > (['text', 'vision-text', 'ocr-report', 'locate-result', 'json'].includes(kind) ? 1024 * 1024 : kind === 'video' ? MAX_VIDEO_BYTES : MAX_LOCAL_API_IMAGE_BYTES)) fail('IRIS_API_MEDIA_TOO_LARGE', '作品超过此读取入口的大小上限', 413);
        const result = readCoreArtifactBytes(physicalRoot, artifactId);
        if (result.bytes.length > (kind === 'video' ? MAX_VIDEO_BYTES : MAX_LOCAL_API_IMAGE_BYTES) || result.bytes.length !== result.artifact.size
            || digest(result.bytes).toString('hex') !== result.artifact.digest.value) {
          fail('IRIS_API_RECORD_CONFLICT', '图片字节与已保存记录不一致', 409);
        }
        return result;
      });
    } finally { await reader.dispose(); }
  }

  function models() {
    if (!providerConfigPath) return { contractVersion: 0, configured: false, models: [], total: 0 };
    const catalog = loadProviderCatalog(providerConfigPath);
    let candidates;
    try { candidates = imageCandidatesFromCatalog(catalog, '', registry); }
    catch (error) {
      if (error.code === 'IRIS_PROVIDER_IMAGE_PROTOCOL_INVALID') {
        return { contractVersion: 0, configured: true, models: [], total: 0, gap: 'protocol_unavailable' };
      }
      if (error.code === 'IRIS_PROVIDER_CREDENTIAL_UNAVAILABLE') return { contractVersion: 0, configured: true, models: [], total: 0, gap: 'credential_unavailable' };
      if (error.code !== 'IRIS_PROVIDER_MODEL_UNAVAILABLE') throw error;
      candidates = [];
    }
    const entries = candidates.map(route => ({ modelRef: route.modelRef, displayName: route.model,
      ...(route.provider.mediaProtocol === 'comfyui' ? { comfyWorkflow: projectComfyWorkflow(route.provider.comfyWorkflow) } : {}),
      supportsImageEdit: supportsImageEdit(route.provider.mediaProtocol, route.model, registry) }));
    return { contractVersion: 0, configured: true, models: entries, total: entries.length };
  }

  function audioModels(caller) {
    if (!providerConfigPath) return { contractVersion: 0, configured: false, models: [], total: 0 };
    const catalog = loadProviderCatalog(providerConfigPath), entries = [];
    const capabilities = caller.owner ? ['tts', 'transcribe'] : connections.selection(caller.connectionId, caller.runtimeInstanceId).capabilities;
    for (const [capability, select] of [['tts', ttsCandidatesFromCatalog], ['transcribe', transcribeCandidatesFromCatalog]]) {
      if (!capabilities.includes(capability)) continue;
      let candidates;
      try { candidates = select(catalog, '', registry); }
      catch (error) { if (!['IRIS_PROVIDER_MODEL_UNAVAILABLE', 'IRIS_PROVIDER_CREDENTIAL_UNAVAILABLE'].includes(error.code)) throw error; candidates = []; }
      entries.push(...candidates.map(route => ({ capability, modelRef: route.modelRef, displayName: route.model })));
    }
    return { contractVersion: 0, configured: true, models: entries, total: entries.length };
  }

  function musicModels() {
    if (!providerConfigPath) return { contractVersion: 0, configured: false, models: [], total: 0 };
    let candidates;
    try { candidates = musicCandidatesFromCatalog(loadProviderCatalog(providerConfigPath), '', registry); }
    catch (error) {
      if (!['IRIS_PROVIDER_MODEL_UNAVAILABLE', 'IRIS_PROVIDER_CREDENTIAL_UNAVAILABLE', 'IRIS_PROVIDER_MUSIC_PROTOCOL_INVALID'].includes(error.code)) throw error;
      candidates = [];
    }
    const entries = candidates.map(route => ({ modelRef: route.modelRef, displayName: route.model, protocol: route.provider.mediaProtocol }));
    return { contractVersion: 0, configured: true, models: entries, total: entries.length };
  }

  function videoModels(mode = null) {
    if (!providerConfigPath) return { contractVersion: 0, configured: false, models: [], total: 0 };
    let candidates;
    try { candidates = videoCandidatesFromCatalog(loadProviderCatalog(providerConfigPath), '', registry); }
    catch (error) { if (!['IRIS_PROVIDER_MODEL_UNAVAILABLE', 'IRIS_PROVIDER_CREDENTIAL_UNAVAILABLE'].includes(error.code)) throw error; candidates = []; }
    const entries = candidates
      .map(route => ({ modelRef: route.modelRef, displayName: route.model, videoModes: supportedVideoModes(route.provider.mediaProtocol, route.model, registry) }))
      .filter(entry => mode ? entry.videoModes.includes(mode) : entry.videoModes.length > 0);
    return { contractVersion: 0, configured: true, models: entries, total: entries.length };
  }

  function visionModels() {
    if (!providerConfigPath) return { contractVersion: 0, configured: false, models: [], total: 0 };
    let candidates;
    try { candidates = visionCandidatesFromCatalog(loadProviderCatalog(providerConfigPath), '', registry); }
    catch (error) { if (!['IRIS_PROVIDER_MODEL_UNAVAILABLE', 'IRIS_PROVIDER_CREDENTIAL_UNAVAILABLE'].includes(error.code)) throw error; candidates = []; }
    const entries = candidates.filter(route => !route.provider.type || route.provider.type === 'openai')
      .map(route => ({ modelRef: route.modelRef, displayName: route.model }));
    return { contractVersion: 0, configured: true, models: entries, total: entries.length };
  }

  async function create(request, response, url, caller, creationTool) {
    query(url);
    if (!['/api/v0/images', '/api/v0/runs', '/api/v0/generations', '/api/v0/audio', '/api/v0/speeches', '/api/v0/transcriptions', '/api/v0/music', '/api/v0/videos', '/api/v0/videos/i2v', '/api/v0/videos/s2v', '/api/v0/visions', '/api/v0/ocrs', '/api/v0/locates', '/api/v0/summaries'].includes(url.pathname)) fail('IRIS_API_NOT_FOUND', '没有此本地创建接口', 404);
    if (['/api/v0/visions', '/api/v0/ocrs', '/api/v0/locates', '/api/v0/summaries'].includes(url.pathname) && !visionEnabled) fail('IRIS_FLOW_VISION_ROOT_REQUIRED', '需要新的 execution init --vision 根；原根不迁移', 409);
    if (['/api/v0/videos', '/api/v0/videos/i2v', '/api/v0/videos/s2v'].includes(url.pathname) && !videoEnabled) fail('IRIS_FLOW_VIDEO_ROOT_REQUIRED', '需要新的 execution init --video 根；原根不迁移', 409);
    const isImage = url.pathname === '/api/v0/images', isAudio = url.pathname === '/api/v0/audio', upload = isImage || isAudio;
    if (!audioEnabled && url.pathname === '/api/v0/music') fail('IRIS_FLOW_MUSIC_ROOT_REQUIRED', '音乐需要 v3 及以上执行根；原根不迁移', 409);
    if (!audioEnabled && ['/api/v0/audio', '/api/v0/speeches', '/api/v0/transcriptions'].includes(url.pathname)) fail('IRIS_FLOW_AUDIO_ROOT_REQUIRED', '请使用新的音频执行根；原根不迁移', 409);
    if (headerCount(request, 'idempotency-key') !== 1 || !KEY.test(request.headers['idempotency-key'] || '')) {
      fail('IRIS_API_INPUT_INVALID', 'Idempotency-Key 须为单个小写 UUIDv4');
    }
    if (headerCount(request, 'content-type') !== 1 || request.headers['content-encoding'] !== undefined) {
      fail('IRIS_API_INPUT_INVALID', '正文需要单个 Content-Type，且不接受 Content-Encoding');
    }
    const mediaType = request.headers['content-type'];
    if (upload ? !(isImage ? IMAGE_TYPES : AUDIO_MEDIA_TYPES).has(mediaType) : !/^application\/json(?:;\s*charset=utf-8)?$/i.test(mediaType)) {
      fail('IRIS_API_MEDIA_UNSUPPORTED', isAudio ? '请提供WAV/MP3/OGG/FLAC原字节与匹配的Content-Type' : '请提供静态 PNG/JPEG/WebP 原字节或 UTF-8 JSON', 415);
    }
    const limit = isAudio ? MAX_AUDIO_INPUT_BYTES : isImage ? MAX_IMPORT_IMAGE_BYTES : 64 * 1024;
    if (request.headers['content-length'] !== undefined && Number(request.headers['content-length']) > limit) {
      fail('IRIS_API_INPUT_TOO_LARGE', '正文超过允许的大小', 413);
    }
    if (upload && activeUploads >= 1 || localWrites >= 9) fail('IRIS_API_BUSY', '本地创建繁忙，请使用原 Key 稍后重试', 429);
    if (upload) activeUploads++;
    localWrites++;
    const controller = new AbortController();
    let prepared = false;
    const disconnect = () => { if (!prepared) controller.abort(); };
    response.once('close', disconnect);
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > limit) fail('IRIS_API_INPUT_TOO_LARGE', '正文超过允许的大小', 413);
        chunks.push(chunk);
      }
      if (Object.keys(request.trailers).length || size === 0) fail('IRIS_API_INPUT_INVALID', '正文不能为空或包含尾部头字段');
      if (state !== 'open') fail('IRIS_API_UNAVAILABLE', '服务正在关闭', 503);
      const bytes = Buffer.concat(chunks, size);
      let value;
      if (!upload) {
        try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
        catch (_) { fail('IRIS_API_INPUT_INVALID', '需要有效的 UTF-8 JSON'); }
      }
      if (['/api/v0/runs', '/api/v0/transcriptions', '/api/v0/videos/i2v', '/api/v0/visions', '/api/v0/ocrs', '/api/v0/locates'].includes(url.pathname)) {
        if (!value || typeof value !== 'object' || Array.isArray(value)
            || typeof value.sourceArtifactId !== 'string' || !ARTIFACT.test(value.sourceArtifactId)) {
          fail('IRIS_API_INPUT_INVALID', '需要当前数据根中的有效来源 Artifact ID');
        }
        // Input reuse follows the existing media/shared-source grant. Knowing an ID
        // does not authorize a new Run to read or upload another capability's media.
        await requireArtifactCapability(caller, value.sourceArtifactId);
        scope(caller, 'create', creationTool);
      } else if (url.pathname === '/api/v0/videos/s2v') {
        if (!value || typeof value !== 'object' || Array.isArray(value)
            || typeof value.sourceArtifactId !== 'string' || !ARTIFACT.test(value.sourceArtifactId)
            || typeof value.audioArtifactId !== 'string' || !ARTIFACT.test(value.audioArtifactId)) {
          fail('IRIS_API_INPUT_INVALID', '数字人视频需要当前数据根中的有效首帧图片与音频 Artifact ID');
        }
        await requireArtifactCapability(caller, value.sourceArtifactId);
        await requireArtifactCapability(caller, value.audioArtifactId);
        scope(caller, 'create', creationTool);
      } else if (url.pathname === '/api/v0/music' && value?.retriedFromRunId !== undefined) {
        if (typeof value.retriedFromRunId !== 'string' || !RUN.test(value.retriedFromRunId)) {
          fail('IRIS_API_INPUT_INVALID', 'retriedFromRunId 必须是有效的原 Run ID');
        }
        await requireFlowCapability(caller, value.retriedFromRunId);
        scope(caller, 'create', creationTool);
      } else if (url.pathname === '/api/v0/summaries') {
        if (!value || typeof value !== 'object' || Array.isArray(value)
            || !Array.isArray(value.frameArtifactIds) || !value.frameArtifactIds.length || value.frameArtifactIds.length > 20
            || !value.frameArtifactIds.every(id => typeof id === 'string' && ARTIFACT.test(id))
            || new Set(value.frameArtifactIds).size !== value.frameArtifactIds.length) {
          fail('IRIS_API_INPUT_INVALID', '需要 1–20 个不重复的有效图片/视频帧 Artifact ID');
        }
        for (const frameId of value.frameArtifactIds) await requireArtifactCapability(caller, frameId);
        scope(caller, 'create', creationTool);
      }
      const command = { '/api/v0/images': 'creation.image', '/api/v0/audio': 'creation.audio', '/api/v0/runs': 'creation.flow',
        '/api/v0/generations': 'creation.generate', '/api/v0/speeches': 'creation.speech', '/api/v0/transcriptions': 'creation.transcribe', '/api/v0/music': 'creation.music',
        '/api/v0/videos': 'creation.video', '/api/v0/videos/i2v': 'creation.videoI2v', '/api/v0/videos/s2v': 'creation.videoS2v',
        '/api/v0/visions': 'creation.vision', '/api/v0/ocrs': 'creation.ocr', '/api/v0/locates': 'creation.locate', '/api/v0/summaries': 'creation.summarize' }[url.pathname];
      const result = await application.execute(command, {
        key: request.headers['idempotency-key'], ...(upload ? { bytes, mediaType } : { value })
      }, { signal: controller.signal, onPrepared: () => { prepared = true; } });
      const body = { contractVersion: 0, idempotentReplay: result.idempotentReplay,
        ...(upload ? { artifact: { artifactId: result.artifact.id, mediaType: result.artifact.mediaType,
          size: result.artifact.size, ...(isImage ? { width: result.artifact.metadata.width, height: result.artifact.metadata.height } : {}) } }
          : { flow: projectLocalApiFlow(result.flow) }) };
      return await json(request, response, body, result.idempotentReplay ? 200 : 201);
    } catch (error) {
      if (request.aborted && !prepared) fail('IRIS_API_REQUEST_INTERRUPTED', '上传连接已中断，未接受本次创建');
      throw error;
    } finally {
      response.off('close', disconnect); localWrites--;
      if (upload) activeUploads--;
    }
  }

  async function route(request, response) {
    if (state !== 'open') fail('IRIS_API_UNAVAILABLE', '服务正在关闭', 503);
    const passwordPath = browserAuth && /^\/api\/v0\/workbench\/(auth|setup|password-login|logout|setup-link|password-reset)$/.exec(request.url.split('?')[0]);
    if (passwordPath) {
      authorizeOrigin(request); query(new URL(request.url, origin));
      const action = passwordPath[1];
      if (action === 'auth') {
        if (!['GET', 'HEAD'].includes(request.method)) throw Object.assign(new LocalApiError('IRIS_API_METHOD_DENIED', '登录状态仅支持 GET/HEAD', 405), { allow: 'GET, HEAD' });
        if (request.headers['transfer-encoding'] !== undefined || request.headers['content-length'] && request.headers['content-length'] !== '0') fail('IRIS_API_INPUT_INVALID', '登录状态请求不接受正文');
        return json(request, response, { contractVersion: 0, ...browserAuth.info() });
      }
      if (request.method !== 'POST') fail('IRIS_API_METHOD_DENIED', '登录操作仅支持 POST', 405);
      const control = ['setup-link', 'password-reset'].includes(action);
      if (control) {
        const match = headerCount(request, 'authorization') === 1 && /^Bearer +([A-Za-z0-9_-]{43})$/i.exec(request.headers.authorization || '');
        if (!match || !crypto.timingSafeEqual(digest(match[1]), tokenDigest)
            || request.headers['iris-connection-id'] !== undefined || request.headers['iris-runtime-id'] !== undefined) {
          fail('IRIS_API_AUTH_REQUIRED', '此操作需要本机工作台控制权限，请通过 CLI 执行', 401);
        }
      } else if (request.headers.origin !== origin) fail('IRIS_API_ORIGIN_DENIED', '请在当前工作台页面登录或退出', 403);
      const value = await smallJson(request, 1024);
      const keys = action === 'setup' ? ['ticket', 'password', 'remember'] : action === 'password-login' ? ['password', 'remember'] : [];
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) {
        fail('IRIS_API_INPUT_INVALID', '登录请求字段无效');
      }
      if (action === 'setup') return json(request, response, { contractVersion: 0, ...await browserAuth.setup(value) });
      if (action === 'password-login') return json(request, response, { contractVersion: 0, ...await browserAuth.login(value) });
      if (action === 'logout') {
        const match = headerCount(request, 'authorization') === 1 && /^Bearer +([A-Za-z0-9_-]{43})$/i.exec(request.headers.authorization || '');
        if (!match) fail('IRIS_API_AUTH_REQUIRED', '需要当前浏览器会话', 401);
        return json(request, response, { contractVersion: 0, ...browserAuth.logout(match[1]) });
      }
      if (action === 'password-reset') await browserAuth.reset();
      return json(request, response, { contractVersion: 0, setupUrl: browserAuth.setupLink(origin) });
    }
    const loginPath = serveWorkbench && /^\/api\/v0\/workbench\/(login|login-link)$/.exec(request.url.split('?')[0]);
    if (loginPath) {
      authorizeOrigin(request); query(new URL(request.url, origin));
      if (browserAuth) fail('IRIS_WEB_PASSWORD_REQUIRED', '请在工作台普通地址用访问口令登录；首次设置可运行 web login --data-root', 409);
      if (request.method !== 'POST') fail('IRIS_API_METHOD_DENIED', '登录入口仅接受 POST', 405);
      if (loginPath[1] === 'login') {
        if (request.headers.origin !== origin) fail('IRIS_API_ORIGIN_DENIED', '请在本机工作台打开登录链接', 403);
      } else if (!authorize(request).owner) fail('IRIS_API_AUTH_REQUIRED', '只有工作台所有者可以获取登录链接', 403);
      const value = await smallJson(request, 256);
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== (loginPath[1] === 'login' ? 1 : 0)
          || loginPath[1] === 'login' && (typeof value.ticket !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value.ticket))) {
        fail('IRIS_API_INPUT_INVALID', '登录请求无效');
      }
      return json(request, response, { contractVersion: 0, ...(loginPath[1] === 'login' ? redeemLoginLink(value.ticket) : issueLoginLink()) });
    }
    if (allowMcp && request.url.split('?')[0] === '/mcp') {
      authorizeOrigin(request); query(new URL(request.url, origin));
      const match = headerCount(request, 'authorization') === 1 && /^Bearer +([A-Za-z0-9_-]{43})$/i.exec(request.headers.authorization || '');
      if (!match) fail('IRIS_CONNECTION_AUTH_REQUIRED', '需要有效的 MCP 连接凭据', 401);
      if (request.headers['iris-connection-id'] !== undefined || request.headers['iris-runtime-id'] !== undefined) fail('IRIS_CONNECTION_INPUT_INVALID', 'MCP 仅使用标准连接头');
      return mcp.handle(request, response, match[1]);
    }
    if (serveWorkbench && (panel.has(request.url.split('?')[0]) || pluginPanel?.has(request.url.split('?')[0]))) {
      // The shell contains no private data. API and image requests still require Bearer auth.
      authorizeOrigin(request, request.url.split('?')[0] === '/' && request.method === 'GET');
      if (!['GET', 'HEAD'].includes(request.method)) fail('IRIS_API_READ_ONLY', '页面资源仅支持 GET/HEAD', 405);
      if (request.headers['transfer-encoding'] !== undefined || (request.headers['content-length'] !== undefined && request.headers['content-length'] !== '0')) {
        fail('IRIS_API_INPUT_INVALID', '页面请求不接受正文');
      }
      const url = new URL(request.url, origin);
      query(url);
      const asset = panel.has(url.pathname) ? await panel.read(url.pathname) : await pluginPanel.read(url.pathname);
      if (!asset) fail('IRIS_API_UNAVAILABLE', '插件资源已关闭', 503);
      const bytes = browserAuth && url.pathname === '/' && panel.identity.id === 'iris.default-panel'
        ? Buffer.from(asset.bytes.toString('utf8').replace('data-auth="token"', 'data-auth="password"')) : asset.bytes;
      return send(request, response, 200, bytes, { 'Content-Type': asset.mediaType,
        'Content-Security-Policy': LOCAL_WEB_CSP, 'Cross-Origin-Resource-Policy': 'same-origin' });
    }
    const caller = authorize(request);
    const connectionPost = connections && /^\/api\/v0\/connections\/[a-f0-9-]{36}\/(?:handshake|disconnect|client-info)$/.test(request.url.split('?')[0]);
    const managementPost = allowConnectionManagement && request.url.split('?')[0].startsWith('/api/v0/connection-management/');
    const providerPost = allowProviderManagement && request.url.split('?')[0].startsWith('/api/v0/provider-management/');
    const networkPost = allowNetworkManagement && request.url.split('?')[0].startsWith('/api/v0/network-management/');
    const pluginPost = pluginExecution && (request.url.split('?')[0] === '/api/v0/plugin-operations' || /^\/api\/v0\/operations\/op_[a-f0-9]{64}\/cancel$/.test(request.url.split('?')[0]));
    const outboxPost = request.url.split('?')[0] === '/api/v0/outbox/export';
    const promptPost = serveWorkbench && request.url.split('?')[0] === PROMPT_TEXT_PATH;
    if (!['GET', 'HEAD'].includes(request.method) && !((allowLocalWrites || allowSelection || connectionPost || managementPost || providerPost || networkPost || pluginPost || outboxPost || promptPost) && request.method === 'POST')) {
      fail('IRIS_API_READ_ONLY', allowLocalWrites || allowSelection ? '仅支持 GET/HEAD 与明确开启的 POST 操作' : '当前接口仅支持只读 GET/HEAD', 405);
    }
    if (request.method !== 'POST' && (request.headers['transfer-encoding'] !== undefined || (request.headers['content-length'] !== undefined && request.headers['content-length'] !== '0'))) {
      fail('IRIS_API_INPUT_INVALID', '只读请求不接受正文');
    }
    if (!request.url.startsWith('/') || request.url.startsWith('//')) fail('IRIS_API_INPUT_INVALID', '请求路径无效');
    const url = new URL(request.url, origin);
    if (url.pathname !== request.url.split('?')[0]) fail('IRIS_API_INPUT_INVALID', '请求路径无效');
    if (request.method === 'POST') return specialPost(request, response, url, caller);
    if (url.pathname.startsWith('/api/v0/connection-management')) return manage(request, response, url, caller);
    if (url.pathname.startsWith('/api/v0/provider-management')) return manageProviders(request, response, url, caller);
    if (url.pathname.startsWith('/api/v0/network-management')) return manageNetworks(request, response, url, caller);
    const callerScopes = scope(caller, 'read');
    const matchRun = /^\/api\/v0\/runs\/([^/]+)(\/download)?$/.exec(url.pathname);
    const matchRunLineage = /^\/api\/v0\/runs\/([^/]+)\/lineage$/.exec(url.pathname);
    const matchArtifactsList = url.pathname === '/api/v0/artifacts';
    const matchArtifactMeta = /^\/api\/v0\/artifacts\/([^/]+)\/meta$/.exec(url.pathname);
    const matchArtifactLineage = /^\/api\/v0\/artifacts\/([^/]+)\/lineage$/.exec(url.pathname);
    const matchImage = /^\/api\/v0\/artifacts\/([^/]+)\/content$/.exec(url.pathname);
    const matchMedia = (audioEnabled || pluginExecution) && /^\/api\/v0\/artifacts\/([^/]+)\/(audio|text)$/.exec(url.pathname)
      || (videoEnabled || pluginExecution) && /^\/api\/v0\/artifacts\/([^/]+)\/(video)$/.exec(url.pathname)
      || pluginExecution && /^\/api\/v0\/artifacts\/([^/]+)\/(json)$/.exec(url.pathname)
      || visionEnabled && /^\/api\/v0\/artifacts\/([^/]+)\/(vision-text|ocr-report|locate-result)$/.exec(url.pathname);
    const operation = (allowExecution || pluginExecution) && /^\/api\/v0\/operations\/(op_[a-f0-9]{64})$/.exec(url.pathname);
    const runOperations = allowExecution && /^\/api\/v0\/runs\/(run_[a-f0-9]{24})\/operations$/.exec(url.pathname);
    const operationLookup = (allowExecution || pluginExecution) && url.pathname === '/api/v0/operations';
    const pluginCatalog = pluginExecution && url.pathname === '/api/v0/plugin-operations/catalog';
    const pluginHistory = pluginExecution && url.pathname === '/api/v0/plugin-operations';
    const inboxList = inboxEnabled && url.pathname === '/api/v0/inbox';
    const outboxFiles = physicalOutbox !== null && url.pathname === '/api/v0/outbox/files';
    const creationLookup = url.pathname === '/api/v0/creation-requests';
    if (creationLookup && !caller.owner) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '只有工作台所有者可以定位原创建请求', 403);
    if ((matchArtifactsList || matchArtifactMeta || matchArtifactLineage || matchRunLineage || outboxFiles) && !caller.owner) {
      fail('IRIS_CONNECTION_CAPABILITY_DENIED', '只有工作台所有者可以读取工作区作品目录、几何元数据、血缘关系与出件列表', 403);
    }
    query(url, pluginCatalog ? ['limit', 'offset'] : pluginHistory ? ['limit', 'cursor'] : inboxList ? ['kind', 'limit'] : outboxFiles ? ['limit'] : matchArtifactsList ? ['kind', 'limit', 'offset'] : url.pathname === '/api/v0/video-models' ? ['mode'] : url.pathname === '/api/v0/runs' ? ['limit', 'cursor', 'selection', 'kind', 'q'] : runOperations ? ['limit', 'cursor']
      : creationLookup ? ['kind', 'key'] : operationLookup ? ['key'] : []);
    if (matchRun && !RUN.test(matchRun[1]) || matchRunLineage && !RUN.test(matchRunLineage[1])
        || matchImage && !ARTIFACT.test(matchImage[1]) || matchMedia && !ARTIFACT.test(matchMedia[1])
        || matchArtifactMeta && !ARTIFACT.test(matchArtifactMeta[1]) || matchArtifactLineage && !ARTIFACT.test(matchArtifactLineage[1])) {
      fail('IRIS_API_INPUT_INVALID', '流程或图片 ID 格式无效');
    }
    const readTool = pluginCatalog ? 'iris_core_plugin_catalog' : pluginHistory ? 'iris_core_operation' : operation ? 'iris_core_operation' : runOperations ? 'iris_core_run_operations' : operationLookup ? 'iris_core_lookup' : inboxList ? 'iris_core_inbox'
      : matchMedia ? ({ video: 'iris_core_video', audio: 'iris_core_audio', text: 'iris_core_transcript', json: 'iris_core_operation', 'vision-text': 'iris_core_vision_text', 'ocr-report': 'iris_core_ocr_result', 'locate-result': 'iris_core_locate_result' })[matchMedia[2]]
        : matchImage ? 'iris_core_image' : matchRun ? matchRun[2] ? null : 'iris_core_run'
          : ({ '/api/v0/models': 'iris_core_models', '/api/v0/video-models': 'iris_core_video_models', '/api/v0/audio-models': 'iris_core_audio_models', '/api/v0/music-models': 'iris_core_music_models', '/api/v0/vision-models': 'iris_core_vision_models', '/api/v0/runs': 'iris_core_runs', '/api/v0/connections': 'iris_core_connections', '/api/v0/adapters': 'iris_core_connection' })[url.pathname];
    if (readTool) scope(caller, 'read', readTool);
    if (matchRun?.[2] && !caller.owner && !connections.selection(caller.connectionId, caller.runtimeInstanceId).tools
      .some(name => ['iris_core_image', 'iris_core_audio', 'iris_core_transcript', 'iris_core_video', 'iris_core_vision_text', 'iris_core_locate_result'].includes(name))) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '未选择作品交付工具', 403);
    if (activeReads >= 2) fail('IRIS_API_BUSY', '读取繁忙，请稍后再试', 429);
    activeReads++;
    try {
      if (matchArtifactsList) {
        const kind = url.searchParams.get('kind') ?? 'image';
        const limitText = url.searchParams.get('limit') ?? '30';
        const offsetText = url.searchParams.get('offset') ?? '0';
        if (!['image', 'audio', 'video', 'text', 'json', 'all'].includes(kind)) fail('IRIS_API_INPUT_INVALID', '作品类别仅支持 image、audio、video、text、json 或 all');
        if (!/^(?:[1-9]|[1-4][0-9]|50)$/.test(limitText) || !/^(?:0|[1-9][0-9]{0,5})$/.test(offsetText)) {
          fail('IRIS_API_INPUT_INVALID', '分页参数 limit(1–50) 或 offset 无效');
        }
        const facts = await application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) =>
          listWorkspaceArtifacts(dataRoot, { kind, limit: Number(limitText), offset: Number(offsetText) })));
        return await json(request, response, { contractVersion: 0, ...facts });
      }
      if (matchArtifactMeta) {
        const id = matchArtifactMeta[1];
        const facts = await application.run('reader', runtime => runtime.run('inspect', async ({ dataRoot }) => {
          const meta = inspectCoreArtifactMetadata(dataRoot, id);
          let imageInfo = null;
          if (IMAGE_TYPES.has(meta.mediaType) && meta.size > 0 && meta.size <= MAX_IMPORT_IMAGE_BYTES) {
            const { bytes } = readCoreArtifactBytes(dataRoot, id);
            try { imageInfo = await imageGeometry(bytes, meta.mediaType); }
            catch (error) {
              if (error instanceof PixelError) fail('IRIS_API_MEDIA_UNSUPPORTED', error.message, 415);
              throw error;
            }
          }
          return {
            artifactId: meta.id, kind: meta.kind, mediaType: meta.mediaType, size: meta.size, createdAt: meta.createdAt,
            ...(imageInfo ? { image: imageInfo } : {})
          };
        }));
        return await json(request, response, { contractVersion: 0, ...facts });
      }
      if (matchArtifactLineage) {
        const facts = await application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) =>
          inspectArtifactLineage(dataRoot, matchArtifactLineage[1])));
        return await json(request, response, { contractVersion: 0, ...facts });
      }
      if (matchRunLineage) {
        const facts = await application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) =>
          inspectRunLineage(dataRoot, matchRunLineage[1])));
        return await json(request, response, { contractVersion: 0, ...facts });
      }
      if (outboxFiles) {
        const limitText = url.searchParams.get('limit') ?? '50';
        if (!/^(?:[1-9]|[1-9][0-9]|100)$/.test(limitText)) fail('IRIS_API_INPUT_INVALID', 'limit 必须是 1–100 的整数');
        return await json(request, response, { contractVersion: 0, configured: true,
          ...listOutboxFiles(physicalOutbox, { limit: Number(limitText) }) });
      }
      if (inboxList) {
        const kind = url.searchParams.get('kind') ?? 'all';
        const limitText = url.searchParams.get('limit') ?? '30';
        if (!/^(?:[1-9]|[1-4][0-9]|50)$/.test(limitText)) fail('IRIS_API_INPUT_INVALID', 'limit 必须是 1–50 的整数');
        return await json(request, response, { contractVersion: 0, configured: true, audioEnabled,
          ...listInboxFiles(physicalInbox, { audioEnabled, kind, limit: Number(limitText) }) });
      }
      if (pluginCatalog) {
        const pins = caller.owner ? selectedOperations.map(item => item.dependency) : connections.selection(caller.connectionId, caller.runtimeInstanceId).pluginOperations || [];
        const limit = Number(url.searchParams.get('limit') ?? 20), offset = Number(url.searchParams.get('offset') ?? 0);
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 30 || !Number.isSafeInteger(offset) || offset < 0) fail('IRIS_API_INPUT_INVALID', '作品分页无效');
        const catalog = capabilityFacts();
        const entries = pins.map(pin => { const found = catalog.contributions.operations.find(item => hasPluginSelection([pin], item.dependency));
          return catalog.state === 'active' && found && allowedPluginIds.includes(found.id) ? { ...found, available: true } : { id: pin.contributionId, dependency: pin, available: false }; });
        const inputEntries = entries.filter(item => item.available && item.artifactInputs?.length);
        const artifacts = inputEntries.length ? await application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) => {
          const value = listCoreArtifacts(dataRoot, { offset, limit });
          const matchesAny = artifact => inputEntries.some(item => isPluginSourceArtifact(artifact, pluginOperationAllowedInputKinds(item)));
          return { ...value, nextOffset: offset + value.artifacts.length < value.total ? offset + value.artifacts.length : null,
            artifacts: value.artifacts.filter(matchesAny)
            .map(item => ({ id: item.id, kind: item.kind, mediaType: item.mediaType, mediaKind: pluginArtifactMediaKind(item), size: item.size, createdAt: item.createdAt })) };
        })) : { artifacts: [], total: 0 };
        return json(request, response, { contractVersion: 0, operations: entries, ...artifacts });
      }
      if (pluginHistory) {
        const pins = caller.owner ? null : connections.selection(caller.connectionId, caller.runtimeInstanceId).pluginOperations || [];
        const limit = Number(url.searchParams.get('limit') ?? 20), cursor = url.searchParams.get('cursor');
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 30 || cursor !== null && !/^op_[a-f0-9]{64}$/.test(cursor)) fail('IRIS_API_INPUT_INVALID', '业务记录分页无效');
        const facts = await application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) => {
          const records = readAllOperations(dataRoot).filter(item => item.action === 'plugin.execute' && (!pins || hasPluginSelection(pins, item.dependency)))
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
          const offset = cursor === null ? 0 : records.findIndex(item => item.id === cursor) + 1;
          if (cursor !== null && offset === 0) fail('IRIS_API_INPUT_INVALID', '游标不属于此连接的业务记录');
          const page = records.slice(offset, offset + limit);
          return { operations: page.map(projectOperation), total: records.length, nextCursor: offset + page.length < records.length ? page.at(-1).id : null };
        }));
        return json(request, response, { contractVersion: 0, ...facts });
      }
      if (url.pathname === '/api/v0/capabilities') {
        if (!caller.owner) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '只有工作台所有者可以查看完整贡献目录', 403);
        return await json(request, response, capabilityFacts());
      }
      if (url.pathname === '/api/v0/session') {
        const selection = caller.owner ? null : connections.selection(caller.connectionId, caller.runtimeInstanceId);
        const identity = caller.owner ? await application.execute('creation.root', {}) : null;
        const canSelect = Boolean(caller.owner && allowSelection);
        const mediaReadOnly = !callerScopes.includes('create') && !(allowExecution && callerScopes.includes('execute')) && !canSelect;
        return await json(request, response, { contractVersion: 0, instanceId, readOnly: mediaReadOnly,
          ...(identity ? { rootId: identity.rootId } : {}),
          ...(canOptimizePrompt(caller) ? { promptText: promptText.describe() } : {}),
          connectionManagement: Boolean(caller.owner && allowConnectionManagement), workbenchMediaReadOnly: serveWorkbench && mediaReadOnly,
          providerManagement: Boolean(caller.owner && allowProviderManagement), networkManagement: Boolean(caller.owner && allowNetworkManagement),
          ...(serveWorkbench && caller.owner ? { panel: panel.identity } : {}),
          ...(pluginPanel && caller.owner ? { panelContributions: pluginPanel.manifest } : {}),
          ...(pluginExecution ? { pluginExecution: true, pluginOperations: caller.owner ? selectedOperations.map(item => item.dependency) : selection?.pluginOperations || [] } : {}),
          ...(audioEnabled ? { audio: true, music: true } : {}), ...(videoEnabled ? { video: true } : {}), ...(visionEnabled ? { vision: true } : {}), ...(inboxEnabled ? { inbox: true } : {}), ...(outboxEnabled || physicalOutbox !== null ? { outbox: true } : {}), ...(htmlRenderEnabled ? { htmlRender: true } : {}),
          operations: projectCoreSessionOperations({ scopes: callerScopes, ...(selection ? { tools: selection.tools } : {}),
            imageGeneration: imageGenerationEnabled, audio: audioEnabled, video: videoEnabled, vision: visionEnabled, inbox: inboxEnabled, outbox: physicalOutbox !== null, htmlRender: htmlRenderEnabled, execution: allowExecution, pluginExecution,
            creationLookup: Boolean(identity?.rootId), selection: canSelect }),
          ...(selection || {}),
          ...(allowExecution || pluginExecution ? { executionEnabled: runner.snapshot().executionEnabled } : {}),
          ...(caller.owner && scheduler ? { scheduling: scheduler.snapshot(physicalRoot) } : {}),
          limits: { runPageSize: 30, imageBytes: MAX_LOCAL_API_IMAGE_BYTES, activeReads: 2,
            ...(allowLocalWrites ? { uploadBytes: MAX_IMPORT_IMAGE_BYTES, jsonBytes: 64 * 1024, activeUploads: 1, localWrites: 9,
              ...(htmlRenderEnabled ? { htmlBytes: 1024 * 1024 } : {}) } : {}) } });
      }
      if (connections && ['/api/v0/connections', '/api/v0/adapters'].includes(url.pathname)) {
        const facts = connections.list(caller.owner ? undefined : caller.connectionId);
        return await json(request, response, url.pathname.endsWith('/adapters') ? { contractVersion: 0, adapters: facts.adapters } : facts);
      }
      if (operation) {
        const result = await application.execute('operation.inspect', { id: operation[1] });
        await requireOperationCapability(caller, result.operation);
        if (runner?.scheduling(operation[1])) result.operation.scheduling = runner.scheduling(operation[1]);
        return await json(request, response, result);
      }
      if (creationLookup) {
        const kind = url.searchParams.get('kind'), key = url.searchParams.get('key');
        if (!CREATION_KINDS.includes(kind) || !KEY.test(key || '')) fail('IRIS_API_INPUT_INVALID', '需要明确的创建类型与原 UUIDv4 Key');
        return await json(request, response, await application.execute('creation.lookup', { kind, key }));
      }
      if (operationLookup) {
        if (!KEY.test(url.searchParams.get('key') || '')) fail('IRIS_API_INPUT_INVALID', '需要原 Operation Key');
        const result = await application.execute('operation.lookup', { key: url.searchParams.get('key') });
        await requireOperationCapability(caller, result.operation);
        if (runner?.scheduling(result.operation.id)) result.operation.scheduling = runner.scheduling(result.operation.id);
        return await json(request, response, result);
      }
      if (runOperations) {
        await requireFlowCapability(caller, runOperations[1]);
        const limit = url.searchParams.get('limit'), cursor = url.searchParams.get('cursor');
        if (limit !== null && !/^(?:[1-9]|[12][0-9]|30)$/.test(limit)) fail('IRIS_API_INPUT_INVALID', 'limit 必须是 1–30');
        return await json(request, response, await application.execute('operation.list', { runId: runOperations[1],
          ...(limit !== null ? { limit: Number(limit) } : {}), ...(cursor !== null ? { cursor } : {}) }));
      }
      if (url.pathname === '/api/v0/models') return await json(request, response, models());
      if (url.pathname === '/api/v0/video-models' && videoEnabled) {
        const mode = url.searchParams.get('mode');
        if (mode !== null && !['t2v', 'i2v', 's2v'].includes(mode)) fail('IRIS_API_INPUT_INVALID', '视频模式仅支持 t2v、i2v 或 s2v');
        return await json(request, response, videoModels(mode));
      }
      if (url.pathname === '/api/v0/audio-models' && audioEnabled) return await json(request, response, audioModels(caller));
      if (url.pathname === '/api/v0/music-models' && audioEnabled) return await json(request, response, musicModels());
      if (url.pathname === '/api/v0/vision-models' && visionEnabled) return await json(request, response, visionModels());
      if (url.pathname === '/api/v0/runs') {
        const rawSearch = url.searchParams.get('q');
        if (rawSearch !== null && !caller.owner) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '只有工作台所有者可以搜索流程', 403);
        if (rawSearch?.length > 128) fail('IRIS_API_INPUT_INVALID', '搜索词最多 128 个字符');
        const search = rawSearch?.trim().toLowerCase();
        const limitText = url.searchParams.get('limit') ?? '20';
        if (!/^(?:[1-9]|[12][0-9]|30)$/.test(limitText)) fail('IRIS_API_INPUT_INVALID', 'limit 必须是 1–30 的整数');
        const cursor = url.searchParams.get('cursor');
        if (cursor !== null && !RUN.test(cursor)) fail('IRIS_API_INPUT_INVALID', '游标无效');
        const selection = url.searchParams.get('selection') ?? 'all';
        if (!['all', 'selected', 'unselected'].includes(selection)) fail('IRIS_API_INPUT_INVALID', '选择筛选无效');
        const kind = url.searchParams.get('kind') ?? 'all';
        if (!['all', 'image', 'speech', 'transcribe', 'music', 'video', 'vision', 'ocr', 'locate', 'summarize'].includes(kind)) fail('IRIS_API_INPUT_INVALID', '作品类别无效');
        const records = (await application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) => listFlowRuns(dataRoot))))
          .filter(run => allowsRun(caller, run) && (kind === 'all' || kind === 'image' && !isAudioRecipe(run.recipe) && !isMusicRecipe(run.recipe) && !isVisionRecipe(run.recipe) && !isVideoRecipe(run.recipe)
            || kind === 'video' && isVideoRecipe(run.recipe) || kind === 'music' && isMusicRecipe(run.recipe) || kind === 'speech' && run.recipe === 'speech/v0' || kind === 'transcribe' && run.recipe === 'transcribe/v0'
            || kind === 'vision' && run.recipe === 'vision/v0' || kind === 'ocr' && run.recipe === 'ocr/v0'
            || kind === 'locate' && run.recipe === 'locate/v0' || kind === 'summarize' && run.recipe === 'summarize/v0') && (!search || matchesRunSearch(run, search)));
        const selected = records.filter(run => Boolean(run.selection)).length;
        const counts = { all: records.length, selected, unselected: records.length - selected };
        const ordered = records.filter(run => selection === 'all' || Boolean(run.selection) === (selection === 'selected'))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
        const index = cursor === null ? 0 : ordered.findIndex(run => run.id === cursor) + 1;
        if (cursor !== null && index === 0) fail('IRIS_API_INPUT_INVALID', '游标已失效，请重新读取列表');
        const page = ordered.slice(index, index + Number(limitText));
        return await json(request, response, { contractVersion: 0, total: ordered.length, counts,
          runs: page.map(projectLocalApiRunSummary), nextCursor: index + page.length < ordered.length ? page.at(-1).id : null });
      }
      let artifactId, mediaKind = matchMedia ? matchMedia[2] : 'image';
      if (matchRun) {
        await requireFlowCapability(caller, matchRun[1]);
        const view = projectLocalApiFlow(await application.execute('flow.inspect', { run_id: matchRun[1] }));
        if (!matchRun[2]) return await json(request, response, view);
        const audio = isAudioRecipe(view.recipe), music = isMusicRecipe(view.recipe), video = isVideoRecipe(view.recipe), vision = isVisionRecipe(view.recipe);
        if (audio || music || video || vision) {
          mediaKind = view.recipe === 'locate/v0' ? 'locate-result' : vision ? 'vision-text' : video ? 'video' : (music || view.recipe === 'speech/v0') ? 'audio' : 'text';
          scope(caller, 'read', mediaKind === 'locate-result' ? 'iris_core_locate_result' : vision ? 'iris_core_vision_text' : mediaKind === 'video' ? 'iris_core_video' : mediaKind === 'audio' ? 'iris_core_audio' : 'iris_core_transcript');
          if (!view.output) fail('IRIS_API_SELECTION_REQUIRED', '请先接回原任务结果', 409);
          artifactId = view.output.artifactId;
        } else {
          scope(caller, 'read', 'iris_core_image');
          if (!view.selection) fail('IRIS_API_SELECTION_REQUIRED', '请先明确选择要下载的作品', 409);
          artifactId = view.selection.artifactId;
        }
      } else if (matchImage) artifactId = matchImage[1];
      else if (matchMedia) artifactId = matchMedia[1];
      else fail('IRIS_API_NOT_FOUND', '没有此只读接口', 404);
      await requireArtifactCapability(caller, artifactId);
      const result = await image(artifactId, mediaKind);
      if (mediaKind === 'json' && result.artifact.kind !== 'plugin-json') {
        fail('IRIS_API_MEDIA_UNSUPPORTED', '该入口仅用于插件保存的 JSON 作品', 415);
      }
      if (['text', 'vision-text', 'ocr-report', 'locate-result'].includes(mediaKind)) {
        const taskId = result.artifact.metadata?.taskId;
        const task = taskId ? (await application.execute('task.inspect', { task_id: taskId })).task : null;
        if (mediaKind === 'text' ? task?.capability === 'vision' : task?.capability !== 'vision'
            || mediaKind === 'ocr-report' && task.flowBinding?.stepId !== 'ocr'
            || mediaKind === 'locate-result' && task.flowBinding?.stepId !== 'locate') fail('IRIS_API_MEDIA_UNSUPPORTED', '作品不属于所选文字或报告入口', 415);
      }
      if (mediaKind === 'json') return await json(request, response, JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(result.bytes)));
      if (mediaKind === 'ocr-report') return await json(request, response, parseOcrReport(result.bytes));
      if (mediaKind === 'locate-result') {
        const parsed = parseLocateResult(result.bytes);
        if (!matchRun) return await json(request, response, parsed);
      }
      return await send(request, response, 200, result.bytes, { 'Content-Type': result.artifact.mediaType,
        ...(matchRun ? { 'Content-Disposition': `attachment; filename="iris-${artifactId}.${IMAGE_TYPES.get(result.artifact.mediaType) || AUDIO_TYPES[result.artifact.mediaType] || VIDEO_TYPES[result.artifact.mediaType] || (result.artifact.mediaType === 'application/json' ? 'json' : 'txt')}"` } : {}) });
    } finally { activeReads--; }
  }

  async function handle(request, response) {
    const requestId = crypto.randomUUID();
    try { await route(request, response); }
    catch (error) {
      const safe = httpError(error);
      if (safe.code === 'IRIS_API_INTERNAL') reportUnexpected(error, requestId);
      await send(request, response, safe.status, Buffer.from(JSON.stringify({ contractVersion: 0,
        error: { code: safe.code, message: safe.message, requestId } })), {
        Connection: 'close', ...(safe.status === 401 ? { 'WWW-Authenticate': 'Bearer realm="iris-local"' } : {}),
        ...(safe.status === 405 ? { Allow: safe.allow || (safe.code === 'IRIS_API_METHOD_DENIED' ? 'POST'
          : allowLocalWrites || allowSelection || allowConnectionManagement || allowProviderManagement || allowNetworkManagement ? 'GET, HEAD, POST' : 'GET, HEAD') } : {}) });
    }
  }

  async function closeServer() {
    if (!server?.listening) return;
    const completion = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server.closeAllConnections();
    await completion;
  }

  async function cleanupResources() {
    const failures = [];
    for (const [stage, close] of [
      ['provider-monitor', () => providerMonitor?.dispose()],
      ['http', closeServer], ['mcp', () => mcp?.dispose()], ['runner', () => runnerStarted ? runner.dispose() : undefined],
      ['application', () => application?.dispose()], ['requests', () => Promise.all([...jobs])],
      ['connections-store', () => managed?.dispose()], ['connections', () => connections?.dispose()],
      ['workbench-auth', () => browserAuth?.dispose()],
      ['providers', () => suppliedRegistry ? undefined : registry?.dispose()],
      ['network', () => ownedNetwork ? networks.dispose() : undefined],
      ['scheduler', () => ownedScheduler ? scheduler.dispose() : undefined]
    ]) {
      try { await close(); } catch (error) { failures.push({ stage, error }); }
    }
    if (failures.length) {
      cleanupFailed = true;
      throw Object.assign(new AggregateError(failures.map(item => item.error), '本地服务释放失败：' + failures.map(item => item.stage).join(', ')),
        { code: 'IRIS_API_CLEANUP_FAILED', stages: failures.map(item => item.stage) });
    }
  }

  function start({ port = 0 } = {}) {
    if (state !== 'new') return Promise.reject(new LocalApiError('IRIS_API_LIFECYCLE', '服务只能显式启动一次', 409));
    if (!Number.isInteger(port) || port < 0 || port > 65535) return Promise.reject(new LocalApiError('IRIS_API_INPUT_INVALID', '端口必须是 0–65535 的整数'));
    state = 'starting';
    const result = (async () => {
      try {
        if (pluginRegistry && pluginRegistry.snapshot().state !== 'active') fail('IRIS_API_CONFIG_INVALID', '插件注册实例须处于活动状态');
        registry ||= await createProviderRegistry();
        if (panelManifestPath) panel = loadPanelExtension(panelManifestPath);
        if (panelContributions !== undefined) pluginPanel = createPluginPanelAssembly(pluginRegistry, panelContributions);
        if (allowProviderManagement) loadProviderCatalog(providerConfigPath);
        const reader = createCoreRuntime({ dataRoot: suppliedRoot, mode: 'reader' });
        try {
          reader.start();
          physicalRoot = await reader.run('inspect', ({ dataRoot: root }) => {
            inspectFlowRoot(root);
            const version = inspectCreationRoot(root, { allowAbsent: !allowLocalWrites })?.schemaVersion;
            imageGenerationEnabled = [2, 3, 4, 5].includes(version); audioEnabled = [3, 4, 5].includes(version); videoEnabled = [4, 5].includes(version); visionEnabled = version === 5;
            return root;
          });
        } finally { await reader.dispose(); }
        if (closeRequested) fail('IRIS_API_UNAVAILABLE', '启动已取消', 503);
        if (inboxDir !== undefined) {
          try {
            physicalInbox = resolveInboxDirectory(inboxDir, [physicalRoot, connectionStore, connectionsFile, providerConfigPath, networkConfigPath, workbenchAuth?.directory, panelManifestPath, promptTextConfigPath]);
            inboxEnabled = true;
          } catch (error) {
            if (error?.code === 'IRIS_INBOX_CONFIG_INVALID') fail('IRIS_API_CONFIG_INVALID', error.message);
            throw error;
          }
        }
        if (outboxDir !== undefined) {
          physicalOutbox = resolveOutboxDirectory(outboxDir, [physicalRoot, physicalInbox, connectionStore, connectionsFile,
            providerConfigPath, networkConfigPath, workbenchAuth?.directory, panelManifestPath, browserExecutable, promptTextConfigPath, ...privateConfigPaths]);
          outboxEnabled = allowLocalWrites;
        }
        if (browserExecutable !== undefined) {
          let realExecutable;
          try {
            realExecutable = fs.realpathSync.native(browserExecutable);
            const stat = fs.statSync(realExecutable);
            if (!stat.isFile()) throw new Error('not a file');
            if (process.platform !== 'win32') fs.accessSync(realExecutable, fs.constants.X_OK);
          } catch (_) {
            fail('IRIS_API_CONFIG_INVALID', '浏览器可执行文件不存在、不是常规文件或不可执行');
          }
          const relative = path.relative(physicalRoot, realExecutable);
          if (!relative || !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) {
            fail('IRIS_API_CONFIG_INVALID', '浏览器可执行文件须放在数据根之外');
          }
          browserPort = createChromiumBrowser({ executable: realExecutable, noSandbox: browserNoSandbox, timeoutMs: browserTimeoutMs ?? 30000 });
          htmlRenderEnabled = true;
        } else if (browser !== undefined) {
          browserPort = browser;
          htmlRenderEnabled = true;
        }
        if (workbenchAuth) { browserAuth = createWorkbenchAuth({ ...workbenchAuth, dataRoot: physicalRoot }); browserAuth.start(); }
        let ports = {};
        if (allowExecution) {
          if (!executionPorts) loadProviderCatalog(providerConfigPath); // Static validation only; no discovery or model call.
          ports = executionPorts || configuredImagePorts(providerConfigPath, registry, { resolveProviderNetwork, deferCooling: Boolean(scheduler) });
        }
        let grants = [];
        if (connectionsFile) {
          const file = fs.realpathSync.native(connectionsFile), relative = path.relative(physicalRoot, file);
          if (!relative || !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) fail('IRIS_API_CONFIG_INVALID', '授权文件须放在数据根之外');
          grants = readConnectionGrants(connectionsFile); const marker = inspectExecutionRoot(physicalRoot);
          if (grants.some(grant => grant.rootId !== marker.rootId)) fail('IRIS_API_CONFIG_INVALID', '连接授权属于另一数据空间');
        }
        if (connectionsFile || allowConnectionManagement) connections = createConnectionRegistry(grants, availableScopes,
          { availableCapabilities: availableCapabilities().map(group => group.id), availableTools: availableTools(), onClientInfo: (id, contact) => managed?.observe(id, contact) });
        if (allowConnectionManagement) {
          const marker = inspectExecutionRoot(physicalRoot);
          managed = createManagedConnectionStore({ directory: connectionStore, dataRoot: physicalRoot, rootId: marker.rootId,
            getOrigin: () => origin, availableScopes, availableTools: availableTools(), beforeCreate: id => {
              const active = connections.list().connections;
              if (active.some(item => item.connectionId === id)) fail('IRIS_CONNECTION_CONFIG_CHANGED', '连接身份与现有授权冲突', 409);
              if (active.length >= 32) fail('IRIS_CONNECTION_BUSY', '活动连接已达 32 项，请先撤销不用的连接', 429);
            }, onChange: (grant, id) => {
              if (!grant) { connections.revoke(id); changedAuthorizations.add(id); }
              else if (connections.setGrant(grant).authorizationChanged) changedAuthorizations.add(id);
            } });
          const dynamic = await managed.start();
          if (grants.length + dynamic.length > 32 || dynamic.some(value => grants.some(item => item.connectionId === value.connectionId || item.accessToken === value.accessToken))) {
            fail('IRIS_CONNECTION_CONFIG_CHANGED', '静态与面板授权冲突或超过容量', 409);
          }
          for (const grant of dynamic) connections.setGrant(grant);
        }
        application = createApplicationRuntime({ dataRoot: physicalRoot, ...ports, ...(browserPort ? { browser: browserPort } : {}), scheduler,
          ...(!allowExecution && allowLocalWrites && providerConfigPath ? { resolveVisionCandidates: ({ modelRef }) =>
            visionCandidatesFromCatalog(loadProviderCatalog(providerConfigPath), modelRef, registry).map(route => ({
              adapter: { id: route.provider.id, protocol: 'openai-vision', networkRequirement: providerNetworkRequirement(route.provider) }, model: route.modelRef,
              providerBinding: visionTaskBinding(route.provider, route.model), selectionReason: 'explicit' })),
          resolveVideoCandidates: ({ modelRef, mode = 't2v' }) => videoCandidatesFromCatalog(loadProviderCatalog(providerConfigPath), modelRef, registry).map(route => ({
            adapter: { id: route.provider.id, protocol: route.provider.mediaProtocol, networkRequirement: providerNetworkRequirement(route.provider) }, model: route.modelRef,
            supportsVideoMode: supportsVideoMode(route.provider.mediaProtocol, route.model, mode, registry),
            providerBinding: providerTaskBinding(route.provider, registry), selectionReason: 'explicit' })),
          resolveMusicCandidates: ({ modelRef }) => musicCandidatesFromCatalog(loadProviderCatalog(providerConfigPath), modelRef, registry).map(route => ({
            adapter: { id: route.provider.id, protocol: route.provider.mediaProtocol, networkRequirement: providerNetworkRequirement(route.provider) }, model: route.modelRef,
            providerBinding: providerTaskBinding(route.provider, registry), selectionReason: 'explicit' })),
          resolveAudioCandidates: ({ capability, modelRef }) => {
            const select = capability === 'tts' ? ttsCandidatesFromCatalog : transcribeCandidatesFromCatalog;
            return select(loadProviderCatalog(providerConfigPath), modelRef, registry).map(route => ({
              adapter: { id: route.provider.id, protocol: route.provider.mediaProtocol, networkRequirement: providerNetworkRequirement(route.provider) }, model: route.modelRef,
              providerBinding: providerTaskBinding(route.provider, registry), selectionReason: 'explicit'
            }));
          }, resolveImageCandidates: ({ modelRef, input }) =>
            imageCandidatesFromCatalog(loadProviderCatalog(providerConfigPath), modelRef, registry).map(route => {
              if (input?.workflow_parameters !== undefined) {
                if (route.provider.mediaProtocol !== 'comfyui') throw Object.assign(new TypeError('工作流参数仅用于 ComfyUI 模板'), { code: 'IRIS_COMFYUI_PARAMETERS_INVALID' });
                compileComfyWorkflow(route.provider.comfyWorkflow, input);
              }
              return {
                adapter: { id: route.provider.id, protocol: route.provider.mediaProtocol, networkRequirement: providerNetworkRequirement(route.provider) }, model: route.modelRef,
                supportsImageEdit: supportsImageEdit(route.provider.mediaProtocol, route.model, registry),
                providerBinding: providerTaskBinding(route.provider, registry), selectionReason: 'explicit'
              };
            }) } : {}) });
        if (allowExecution || pluginExecution) {
          runner = createOperationRunner({ dataRoot: physicalRoot, application, ...ports, onExecutionError: reportUnexpected, pluginRegistry, allowedOperations: allowedPluginIds });
          await runner.start(); runnerStarted = true;
        }
        if (allowMcp) {
          const { createMcpHttpGateway } = await import('./mcp-http.js');
          const manifest = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
          mcp = createMcpHttpGateway({ getOrigin: () => origin, authenticate: token => connections.identifyMcp(token),
            availableScopes, version: manifest.version });
          await mcp.start();
        }
        server = http.createServer({ maxHeaderSize: 8192, headersTimeout: 10000, requestTimeout: 15000 }, (request, response) => {
          const job = handle(request, response).catch(error => {
            reportUnexpected(error, crypto.randomUUID()); response.destroy();
          });
          jobs.add(job); void job.then(() => jobs.delete(job));
        });
        server.keepAliveTimeout = 1000; server.maxConnections = 32;
        server.setTimeout(htmlRenderEnabled ? Math.max(15000, (browserTimeoutMs ?? 30000) + 5000) : 15000, socket => socket.destroy());
        server.on('upgrade', (_request, socket) => socket.destroy());
        server.on('connect', (_request, socket) => socket.destroy());
        await new Promise((resolve, reject) => {
          const onError = error => { server.off('listening', onListening); reject(error); };
          const onListening = () => { server.off('error', onError); resolve(); };
          server.once('error', onError); server.once('listening', onListening); server.listen(port, '127.0.0.1');
        });
        origin = `http://127.0.0.1:${server.address().port}`;
        const accessToken = crypto.randomBytes(32).toString('base64url');
        tokenDigest = digest(accessToken);
        if (closeRequested) fail('IRIS_API_UNAVAILABLE', '启动已取消', 503);
        if (browserAuth) browserAuth.bindControl({ origin, accessToken });
        state = 'open';
        return Object.freeze({ origin, accessToken,
          ...(browserAuth ? { authentication: browserAuth.info(), loginUrl: browserAuth.info().configured ? origin : browserAuth.setupLink(origin) }
            : serveWorkbench ? issueLoginLink() : {}), ...(allowMcp ? { mcpEndpoint: origin + '/mcp' } : {}) });
      } catch (error) {
        try { await cleanupResources(); }
        catch (cleanup) { throw Object.assign(new AggregateError([error, cleanup], '本地服务启动与释放均失败'), { code: 'IRIS_API_STARTUP_CLEANUP_FAILED' }); }
        finally { state = closeRequested ? 'closing' : 'closed'; if (!closeRequested) resolveClosed(snapshot()); }
        throw error;
      }
    })();
    // Retain only completion for lifecycle coordination; not the private start result containing the token.
    startPromise = result.then(() => undefined, () => undefined);
    return result;
  }

  function dispose() {
    if (disposal) return disposal;
    closeRequested = true; state = 'closing'; tokenDigest?.fill(0); loginTicket = null; browserSessions.clear();
    for (const controller of promptRequests) controller.abort();
    disposal = (async () => {
      if (startPromise) await startPromise.catch(() => {}); // start's caller retains the original failure.
      try { await cleanupResources(); }
      finally { state = 'closed'; resolveClosed(snapshot()); }
      return snapshot();
    })();
    return disposal;
  }
  return Object.freeze({ start, dispose, snapshot, closed });
}

/** Explicit credential output, outside Core. Existing files and parent permissions are untouched. */
export function writeLocalApiTokenFile(file, token, dataRoot) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) fail('IRIS_API_TOKEN_FILE_INVALID', '会话 Token 文件必须是新的绝对路径');
  let fd;
  try {
    const root = fs.realpathSync.native(dataRoot), parent = fs.realpathSync(path.dirname(file));
    const destination = path.join(parent, path.basename(file));
    const relative = path.relative(root, path.join(fs.realpathSync.native(parent), path.basename(file)));
    if (!relative || !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) {
      fail('IRIS_API_TOKEN_FILE_INVALID', '会话 Token 文件必须放在 Core 数据根之外');
    }
    fd = fs.openSync(destination, 'wx', 0o600);
    fs.writeFileSync(fd, token + '\n', 'utf8');
  } catch (error) {
    if (error instanceof LocalApiError) throw error;
    fail('IRIS_API_TOKEN_FILE_UNAVAILABLE', '会话 Token 文件不可写或已存在，请指定新的根外文件');
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}
