import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createApplicationRuntime } from './application-runtime.js';
import { AUDIO_TYPES, isAudioRecipe } from './audio-flow-input.js';
import { createChromiumBrowser } from './chromium-browser.js';
import { compileComfyWorkflow } from './comfyui-workflow.js';
import { configuredImagePorts } from './configured-image-runtime.js';
import { inspectCoreArtifactMetadata, listCoreArtifacts, readCoreArtifactBytes } from './core-artifacts.js';
import { createCoreCapabilityCatalog, projectCoreSessionOperations } from './core-capability-catalog.js';
import { createManagedConnectionStore } from './core-connection-store.js';
import { createConnectionRegistry, readConnectionGrants } from './core-connections.js';
import { normalizeCoreOptions } from './core-contract.js';
import { inspectArtifactLineage, inspectRunLineage, listWorkspaceArtifacts } from './core-lineage.js';
import { createCoreRuntime } from './core-runtime.js';
import { CREATION_KINDS, inspectCreationRoot } from './creation-request-store.js';
import { inspectFlowRoot } from './flow-store.js';
import { MAX_IMPORT_IMAGE_BYTES } from './image-import.js';
import { listInboxFiles, resolveInboxDirectory } from './inbox-store.js';
import { projectLocalApiFlow } from './local-api-projection.js';
import { DEFAULT_PANEL, LOCAL_WEB_CSP } from './local-web-assets.js';
import { createMediaScheduler } from './media-scheduler.js';
import { isMusicRecipe } from './music-flow-input.js';
import { providerNetworkRequirement } from './network-policy.js';
import { createProviderNetworkManager } from './network-routing.js';
import { createOperationRunner } from './operation-runner.js';
import { inspectExecutionRoot, projectOperation, scanOperationHistory } from './operation-store.js';
import { listOutboxFiles, resolveOutboxDirectory } from './outbox-store.js';
import { loadPanelExtension } from './panel-extension.js';
import { PixelError, imageGeometry } from './pixels.js';
import { checkedPluginSelection, hasPluginSelection } from './plugin-selection.js';
import { isPluginSourceArtifact, pluginArtifactMediaKind, pluginOperationAllowedInputKinds } from './plugin-source-image.js';
import { createPluginPanelAssembly } from './plugin-web-assets.js';
import {
  imageCandidatesFromCatalog,
  loadProviderCatalog,
  musicCandidatesFromCatalog,
  providerTaskBinding,
  transcribeCandidatesFromCatalog,
  ttsCandidatesFromCatalog,
  videoCandidatesFromCatalog,
  visionCandidatesFromCatalog,
  visionTaskBinding
} from './provider-catalog.js';
import { createProviderRegistry } from './provider-extensions.js';
import { supportsImageEdit, supportsVideoMode } from './provider-protocol.js';
import { VIDEO_TYPES, isVideoRecipe } from './video-flow-input.js';
import { isVisionRecipe, parseLocateResult, parseOcrReport } from './vision-flow-input.js';
import { createWorkbenchAuth } from './workbench-auth.js';
import { PROMPT_TEXT_JSON_BYTES, PROMPT_TEXT_PATH, createWorkbenchPromptText } from './workbench-prompt-text.js';
import { createLocalApiAuth } from './local-api/auth.js';
import { CREATION_TOOLS, createCreationHandler } from './local-api/creation.js';
import {
  ARTIFACT, IMAGE_TYPES, KEY, LocalApiError, MAX_LOCAL_API_IMAGE_BYTES, RUN,
  digest, fail, headerCount, httpError, json, query, readSmallJson, reportUnexpected, send
} from './local-api/http.js';
import { createManagementHandlers } from './local-api/management.js';
import { createMediaOpHandlers } from './local-api/media-ops.js';
import { createModelReaders } from './local-api/models.js';
import { createRunsListHandler } from './local-api/runs.js';

export { LocalApiError, MAX_LOCAL_API_IMAGE_BYTES };

async function sendOperationHistory(request, response, readPage) {
  if (response.destroyed) return;
  const controller = new AbortController();
  const disconnect = () => controller.abort();
  response.once('close', disconnect);
  try {
    const page = await readPage(controller.signal);
    if (!controller.signal.aborted) return await json(request, response, page);
  } catch (error) {
    if (controller.signal.aborted && error.name === 'AbortError') return;
    throw error;
  } finally { response.off('close', disconnect); }
}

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

  let server, browserPort = null, runnerStarted = false, panel = DEFAULT_PANEL, pluginPanel;
  let startPromise, disposal, closeRequested = false, cleanupFailed = false;
  const jobs = new Set(), instanceId = crypto.randomUUID();
  let resolveClosed;
  const closed = new Promise(resolve => { resolveClosed = resolve; });

  const availableScopes = ['read', ...(allowLocalWrites ? ['create'] : []), ...(allowExecution || pluginExecution ? ['execute', 'stop'] : [])];
  const ctx = {
    instanceId,
    providerConfigPath,
    networkConfigPath,
    allowLocalWrites,
    serveWorkbench,
    allowExecution,
    allowSelection,
    allowMcp,
    allowConnectionManagement,
    allowProviderManagement,
    allowNetworkManagement,
    pluginExecution,
    selectedOperations,
    allowedPluginIds,
    availableScopes,
    resolveProviderNetwork,
    changedAuthorizations: new Set(),
    state: 'new',
    origin: null,
    tokenDigest: null,
    application: undefined,
    physicalRoot: undefined,
    physicalInbox: null,
    physicalOutbox: null,
    browserAuth: undefined,
    providerMonitor: undefined,
    runner: undefined,
    connections: undefined,
    mcp: undefined,
    managed: undefined,
    registry: suppliedRegistry,
    imageGenerationEnabled: false,
    audioEnabled: false,
    videoEnabled: false,
    visionEnabled: false,
    inboxEnabled: false,
    outboxEnabled: false,
    htmlRenderEnabled: false,
    providerManagementBusy: false,
    activeReads: 0,
    activeUploads: 0,
    activeBrowserRenders: 0,
    localWrites: 0,
    isOpen: () => ctx.state === 'open',
    capabilityFacts: () => capabilityCatalog.snapshot({
      audioEnabled: ctx.audioEnabled, videoEnabled: ctx.videoEnabled, visionEnabled: ctx.visionEnabled,
      inboxEnabled: ctx.inboxEnabled, outboxEnabled: ctx.outboxEnabled, htmlRenderEnabled: ctx.htmlRenderEnabled,
      selectionEnabled: allowSelection && allowLocalWrites, panelContributions: pluginPanel?.selection, allowedOperations: allowedPluginIds
    }),
    // Sharing the execute scope with plugin businesses must not enable the read-only media runner.
    availableTools: () => {
      const facts = ctx.capabilityFacts();
      return [...facts.tools, ...facts.pluginTools].filter(tool => tool.scope !== 'execute'
        || (tool.name === 'iris_core_plugin_call' ? pluginExecution : !pluginExecution || allowExecution)).map(tool => tool.name);
    },
    availableCapabilities: () => ctx.capabilityFacts().groups,
    auth: null
  };

  ctx.auth = createLocalApiAuth(ctx);
  const { manageProviders, manageNetworks, manageConnections } = createManagementHandlers(ctx);
  const { models, audioModels, musicModels, videoModels, visionModels } = createModelReaders(ctx);
  const { exportOutbox, importInbox, htmlRender, localMedia, selectRun, readArtifactMedia } = createMediaOpHandlers(ctx);
  const { create } = createCreationHandler(ctx);
  const { listRuns } = createRunsListHandler(ctx);

  const snapshot = () => Object.freeze({ contractVersion: 0, state: ctx.state, origin: ctx.origin, readOnly: !allowLocalWrites && !allowSelection, activeReads: ctx.activeReads,
    ...(cleanupFailed ? { cleanupFailed: true } : {}),
    ...(allowMcp ? { mcpEndpoint: ctx.origin && ctx.origin + '/mcp' } : {}),
    ...(ctx.inboxEnabled ? { inboxEnabled: true } : {}),
    ...(ctx.outboxEnabled ? { outboxEnabled: true } : {}),
    ...(ctx.htmlRenderEnabled ? { htmlRenderEnabled: true } : {}),
    ...(allowExecution || pluginExecution ? { executionEnabled: ctx.runner?.snapshot().executionEnabled === true } : {}) });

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
        const input = await readSmallJson(request, ctx.isOpen, PROMPT_TEXT_JSON_BYTES);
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
      ctx.auth.scope(caller, 'execute', 'iris_core_plugin_call');
      if (headerCount(request, 'idempotency-key') !== 1 || !KEY.test(request.headers['idempotency-key'] || '')) fail('IRIS_API_INPUT_INVALID', '需要稳定 UUIDv4 Key');
      const value = await readSmallJson(request, ctx.isOpen, 65536);
      if (!value || Object.keys(value).sort().join(',') !== 'dependency,input,operationId') fail('IRIS_API_INPUT_INVALID', '需要准确业务、依赖和输入');
      const pin = checkedPluginSelection([value.dependency])[0];
      ctx.auth.requirePluginChoice(caller, pin);
      if (pin.contributionId !== value.operationId) fail('IRIS_API_INPUT_INVALID', '业务与依赖不一致');
      const authorize = () => {
        if (!allowedPluginIds.includes(value.operationId)) fail('IRIS_PLUGIN_OPERATION_DENIED', '此业务未被服务明确启用', 403);
        if (!caller.owner) ctx.connections.authorizePlugin(caller.connectionId, pin);
      };
      let inspectableSourceIds;
      if (!caller.owner) {
        inspectableSourceIds = new Set();
        const operation = selectedOperations.find(item => item.id === value.operationId);
        const candidates = [];
        if (operation?.artifactInputs?.length && value.input && typeof value.input === 'object' && !Array.isArray(value.input)) {
          for (const field of operation.artifactInputs) {
            const raw = value.input[field];
            for (const item of raw === undefined ? [] : Array.isArray(raw) ? raw : [raw]) {
              if (typeof item === 'string' && ARTIFACT.test(item) && candidates.length < 32) candidates.push(item);
            }
          }
        }
        for (const artifactId of new Set(candidates)) {
          try {
            await ctx.auth.requireArtifactCapability(caller, artifactId);
            inspectableSourceIds.add(artifactId);
          } catch (_) { /* Never disclose existence or metadata of unauthorized or missing artifacts. */ }
        }
      }
      return json(request, response, await ctx.runner.submit({ ...value, key: request.headers['idempotency-key'] }, { authorize, inspectableSourceIds }), 202);
    }
    if (url.pathname.startsWith('/api/v0/connection-management')) return manageConnections(request, response, url, caller);
    if (url.pathname.startsWith('/api/v0/provider-management')) return manageProviders(request, response, url, caller);
    if (url.pathname.startsWith('/api/v0/network-management')) return manageNetworks(request, response, url, caller);
    const selecting = /^\/api\/v0\/runs\/([^/]+)\/selection$/.exec(url.pathname);
    if (selecting) return selectRun(request, response, selecting[1], caller);
    const connection = /^\/api\/v0\/connections\/([a-f0-9-]{36})\/(handshake|disconnect|client-info)$/.exec(url.pathname);
    if (connection && ctx.connections) {
      const value = await readSmallJson(request, ctx.isOpen);
      if (caller.owner && connection[2] === 'disconnect') {
        if (!value || Object.keys(value).length !== 1 || typeof value.runtimeInstanceId !== 'string') fail('IRIS_API_INPUT_INVALID', '需要明确断开的 runtimeInstanceId');
        return json(request, response, ctx.connections.disconnect(connection[1], value.runtimeInstanceId));
      }
      if (caller.owner || caller.connectionId !== connection[1] || headerCount(request, 'iris-runtime-id') !== 1) fail('IRIS_API_AUTH_REQUIRED', '连接身份不一致', 401);
      if (connection[2] === 'handshake') {
        if (value?.runtimeInstanceId !== caller.runtimeInstanceId) fail('IRIS_API_INPUT_INVALID', '实例头字段与握手不一致');
        return json(request, response, ctx.connections.handshake(caller.connectionId, value));
      }
      if (connection[2] === 'client-info') return json(request, response, ctx.connections.clientInfo(caller.connectionId, caller.runtimeInstanceId, value));
      if (!value || Array.isArray(value) || Object.keys(value).length) fail('IRIS_API_INPUT_INVALID', '断开操作只接受空对象');
      return json(request, response, ctx.connections.disconnect(caller.connectionId, caller.runtimeInstanceId));
    }
    const continuing = /^\/api\/v0\/runs\/(run_[a-f0-9]{24})\/continue$/.exec(url.pathname);
    const stopping = /^\/api\/v0\/operations\/(op_[a-f0-9]{64})\/cancel$/.exec(url.pathname);
    if ((allowExecution && continuing) || (allowExecution || pluginExecution) && stopping) {
      ctx.auth.scope(caller, continuing ? 'execute' : 'stop', continuing ? 'iris_core_continue' : 'iris_core_stop');
      const value = await readSmallJson(request, ctx.isOpen);
      if (!value || typeof value !== 'object' || Array.isArray(value)
          || (continuing ? Object.keys(value).length !== 1 || !Object.hasOwn(value, 'expectedRevision')
            : Object.keys(value).length)) fail('IRIS_API_INPUT_INVALID', '操作正文包含不支持的字段');
      if (stopping) {
        const original = await ctx.application.execute('operation.inspect', { id: stopping[1] });
        await ctx.auth.requireOperationCapability(caller, original.operation);
        return json(request, response, await ctx.runner.stop(stopping[1]));
      }
      if (headerCount(request, 'idempotency-key') !== 1 || !KEY.test(request.headers['idempotency-key'] || '')) fail('IRIS_API_INPUT_INVALID', '需要单个小写 UUIDv4 Key');
      await ctx.auth.requireFlowCapability(caller, continuing[1]);
      const result = await ctx.runner.submit({ key: request.headers['idempotency-key'], runId: continuing[1], expectedRunRevision: value.expectedRevision });
      return json(request, response, result, result.idempotentReplay ? 200 : 202);
    }
    if (url.pathname === '/api/v0/inbox/import') {
      if (!ctx.inboxEnabled) fail('IRIS_API_NOT_FOUND', '此服务未配置只读收件目录', 404);
      ctx.auth.scope(caller, 'create', 'iris_core_import_inbox_file');
      return importInbox(request, response, url, caller);
    }
    if (url.pathname === '/api/v0/outbox/export') {
      if (!ctx.physicalOutbox) fail('IRIS_API_NOT_FOUND', '此服务未配置出件目录', 404);
      return exportOutbox(request, response, caller);
    }
    if (url.pathname === '/api/v0/html-render') {
      if (!ctx.htmlRenderEnabled) fail('IRIS_API_NOT_FOUND', '此服务未配置无头 HTML 截图浏览器', 404);
      ctx.auth.scope(caller, 'create', 'iris_core_render_html');
      return htmlRender(request, response, url, caller);
    }
    const localMediaTool = ({ '/api/v0/local-media/crop': 'iris_core_crop',
      '/api/v0/local-media/diff': 'iris_core_pixel_diff',
      '/api/v0/local-media/frames': 'iris_core_video_frames',
      '/api/v0/local-media/mux': 'iris_core_mux_video_audio' })[url.pathname];
    if (localMediaTool) {
      ctx.auth.scope(caller, 'create', localMediaTool);
      return localMedia(request, response, url, caller, localMediaTool);
    }
    const creationTool = CREATION_TOOLS[url.pathname];
    ctx.auth.scope(caller, 'create', creationTool);
    return create(request, response, url, caller, creationTool);
  }

  async function route(request, response) {
    if (ctx.state !== 'open') fail('IRIS_API_UNAVAILABLE', '服务正在关闭', 503);
    if (await ctx.auth.handleWorkbenchAuthRoutes(request, response)) return;
    const rawPathname = request.url.split('?')[0];
    if (allowMcp && rawPathname === '/mcp') {
      ctx.auth.authorizeOrigin(request); query(new URL(request.url, ctx.origin));
      const match = headerCount(request, 'authorization') === 1 && /^Bearer +([A-Za-z0-9_-]{43})$/i.exec(request.headers.authorization || '');
      if (!match) fail('IRIS_CONNECTION_AUTH_REQUIRED', '需要有效的 MCP 连接凭据', 401);
      if (request.headers['iris-connection-id'] !== undefined || request.headers['iris-runtime-id'] !== undefined) fail('IRIS_CONNECTION_INPUT_INVALID', 'MCP 仅使用标准连接头');
      return ctx.mcp.handle(request, response, match[1]);
    }
    if (serveWorkbench && (panel.has(rawPathname) || pluginPanel?.has(rawPathname))) {
      // The shell contains no private data. API and image requests still require Bearer auth.
      ctx.auth.authorizeOrigin(request, rawPathname === '/' && request.method === 'GET');
      if (!['GET', 'HEAD'].includes(request.method)) fail('IRIS_API_READ_ONLY', '页面资源仅支持 GET/HEAD', 405);
      if (request.headers['transfer-encoding'] !== undefined || (request.headers['content-length'] !== undefined && request.headers['content-length'] !== '0')) {
        fail('IRIS_API_INPUT_INVALID', '页面请求不接受正文');
      }
      const url = new URL(request.url, ctx.origin);
      query(url);
      const asset = panel.has(url.pathname) ? await panel.read(url.pathname) : await pluginPanel.read(url.pathname);
      if (!asset) fail('IRIS_API_UNAVAILABLE', '插件资源已关闭', 503);
      const bytes = ctx.browserAuth && url.pathname === '/' && panel.identity.id === 'iris.default-panel'
        ? Buffer.from(asset.bytes.toString('utf8').replace('data-auth="token"', 'data-auth="password"')) : asset.bytes;
      return send(request, response, 200, bytes, { 'Content-Type': asset.mediaType,
        'Content-Security-Policy': LOCAL_WEB_CSP, 'Cross-Origin-Resource-Policy': 'same-origin' });
    }
    const caller = ctx.auth.authorize(request);
    const connectionPost = ctx.connections && /^\/api\/v0\/connections\/[a-f0-9-]{36}\/(?:handshake|disconnect|client-info)$/.test(rawPathname);
    const managementPost = allowConnectionManagement && rawPathname.startsWith('/api/v0/connection-management/');
    const providerPost = allowProviderManagement && rawPathname.startsWith('/api/v0/provider-management/');
    const networkPost = allowNetworkManagement && rawPathname.startsWith('/api/v0/network-management/');
    const pluginPost = pluginExecution && (rawPathname === '/api/v0/plugin-operations' || /^\/api\/v0\/operations\/op_[a-f0-9]{64}\/cancel$/.test(rawPathname));
    const outboxPost = rawPathname === '/api/v0/outbox/export';
    const promptPost = serveWorkbench && rawPathname === PROMPT_TEXT_PATH;
    if (!['GET', 'HEAD'].includes(request.method) && !((allowLocalWrites || allowSelection || connectionPost || managementPost || providerPost || networkPost || pluginPost || outboxPost || promptPost) && request.method === 'POST')) {
      fail('IRIS_API_READ_ONLY', allowLocalWrites || allowSelection ? '仅支持 GET/HEAD 与明确开启的 POST 操作' : '当前接口仅支持只读 GET/HEAD', 405);
    }
    if (request.method !== 'POST' && (request.headers['transfer-encoding'] !== undefined || (request.headers['content-length'] !== undefined && request.headers['content-length'] !== '0'))) {
      fail('IRIS_API_INPUT_INVALID', '只读请求不接受正文');
    }
    if (!request.url.startsWith('/') || request.url.startsWith('//')) fail('IRIS_API_INPUT_INVALID', '请求路径无效');
    const url = new URL(request.url, ctx.origin);
    if (url.pathname !== rawPathname) fail('IRIS_API_INPUT_INVALID', '请求路径无效');
    if (request.method === 'POST') return specialPost(request, response, url, caller);
    if (url.pathname.startsWith('/api/v0/connection-management')) return manageConnections(request, response, url, caller);
    if (url.pathname.startsWith('/api/v0/provider-management')) return manageProviders(request, response, url, caller);
    if (url.pathname.startsWith('/api/v0/network-management')) return manageNetworks(request, response, url, caller);
    const callerScopes = ctx.auth.scope(caller, 'read');
    const matchRun = /^\/api\/v0\/runs\/([^/]+)(\/download)?$/.exec(url.pathname);
    const matchRunLineage = /^\/api\/v0\/runs\/([^/]+)\/lineage$/.exec(url.pathname);
    const matchArtifactsList = url.pathname === '/api/v0/artifacts';
    const matchArtifactMeta = /^\/api\/v0\/artifacts\/([^/]+)\/meta$/.exec(url.pathname);
    const matchArtifactLineage = /^\/api\/v0\/artifacts\/([^/]+)\/lineage$/.exec(url.pathname);
    const matchImage = /^\/api\/v0\/artifacts\/([^/]+)\/content$/.exec(url.pathname);
    const matchMedia = (ctx.audioEnabled || pluginExecution) && /^\/api\/v0\/artifacts\/([^/]+)\/(audio|text)$/.exec(url.pathname)
      || (ctx.videoEnabled || pluginExecution) && /^\/api\/v0\/artifacts\/([^/]+)\/(video)$/.exec(url.pathname)
      || pluginExecution && /^\/api\/v0\/artifacts\/([^/]+)\/(json)$/.exec(url.pathname)
      || ctx.visionEnabled && /^\/api\/v0\/artifacts\/([^/]+)\/(vision-text|ocr-report|locate-result)$/.exec(url.pathname);
    const operation = (allowExecution || pluginExecution) && /^\/api\/v0\/operations\/(op_[a-f0-9]{64})$/.exec(url.pathname);
    const runOperations = allowExecution && /^\/api\/v0\/runs\/(run_[a-f0-9]{24})\/operations$/.exec(url.pathname);
    const operationLookup = (allowExecution || pluginExecution) && url.pathname === '/api/v0/operations';
    const pluginCatalog = pluginExecution && url.pathname === '/api/v0/plugin-operations/catalog';
    const pluginHistory = pluginExecution && url.pathname === '/api/v0/plugin-operations';
    const inboxList = ctx.inboxEnabled && url.pathname === '/api/v0/inbox';
    const outboxFiles = ctx.physicalOutbox !== null && url.pathname === '/api/v0/outbox/files';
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
    if (readTool) ctx.auth.scope(caller, 'read', readTool);
    if (matchRun?.[2] && !caller.owner && !ctx.connections.selection(caller.connectionId, caller.runtimeInstanceId).tools
      .some(name => ['iris_core_image', 'iris_core_audio', 'iris_core_transcript', 'iris_core_video', 'iris_core_vision_text', 'iris_core_locate_result'].includes(name))) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '未选择作品交付工具', 403);
    if (ctx.activeReads >= 2) fail('IRIS_API_BUSY', '读取繁忙，请稍后再试', 429);
    ctx.activeReads++;
    try {
      if (matchArtifactsList) {
        const kind = url.searchParams.get('kind') ?? 'image';
        const limitText = url.searchParams.get('limit') ?? '30';
        const offsetText = url.searchParams.get('offset') ?? '0';
        if (!['image', 'audio', 'video', 'text', 'json', 'all'].includes(kind)) fail('IRIS_API_INPUT_INVALID', '作品类别仅支持 image、audio、video、text、json 或 all');
        if (!/^(?:[1-9]|[1-4][0-9]|50)$/.test(limitText) || !/^(?:0|[1-9][0-9]{0,5})$/.test(offsetText)) {
          fail('IRIS_API_INPUT_INVALID', '分页参数 limit(1–50) 或 offset 无效');
        }
        const facts = await ctx.application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) =>
          listWorkspaceArtifacts(dataRoot, { kind, limit: Number(limitText), offset: Number(offsetText) })));
        return await json(request, response, { contractVersion: 0, ...facts });
      }
      if (matchArtifactMeta) {
        const id = matchArtifactMeta[1];
        const facts = await ctx.application.run('reader', runtime => runtime.run('inspect', async ({ dataRoot }) => {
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
        const facts = await ctx.application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) =>
          inspectArtifactLineage(dataRoot, matchArtifactLineage[1])));
        return await json(request, response, { contractVersion: 0, ...facts });
      }
      if (matchRunLineage) {
        const facts = await ctx.application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) =>
          inspectRunLineage(dataRoot, matchRunLineage[1])));
        return await json(request, response, { contractVersion: 0, ...facts });
      }
      if (outboxFiles) {
        const limitText = url.searchParams.get('limit') ?? '50';
        if (!/^(?:[1-9]|[1-9][0-9]|100)$/.test(limitText)) fail('IRIS_API_INPUT_INVALID', 'limit 必须是 1–100 的整数');
        return await json(request, response, { contractVersion: 0, configured: true,
          ...listOutboxFiles(ctx.physicalOutbox, { limit: Number(limitText) }) });
      }
      if (inboxList) {
        const kind = url.searchParams.get('kind') ?? 'all';
        const limitText = url.searchParams.get('limit') ?? '30';
        if (!/^(?:[1-9]|[1-4][0-9]|50)$/.test(limitText)) fail('IRIS_API_INPUT_INVALID', 'limit 必须是 1–50 的整数');
        return await json(request, response, { contractVersion: 0, configured: true, audioEnabled: ctx.audioEnabled,
          ...listInboxFiles(ctx.physicalInbox, { audioEnabled: ctx.audioEnabled, kind, limit: Number(limitText) }) });
      }
      if (pluginCatalog) {
        const pins = caller.owner ? selectedOperations.map(item => item.dependency) : ctx.connections.selection(caller.connectionId, caller.runtimeInstanceId).pluginOperations || [];
        const limit = Number(url.searchParams.get('limit') ?? 20), offset = Number(url.searchParams.get('offset') ?? 0);
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 30 || !Number.isSafeInteger(offset) || offset < 0) fail('IRIS_API_INPUT_INVALID', '作品分页无效');
        const catalog = ctx.capabilityFacts();
        const entries = pins.map(pin => { const found = catalog.contributions.operations.find(item => hasPluginSelection([pin], item.dependency));
          return catalog.state === 'active' && found && allowedPluginIds.includes(found.id) ? { ...found, available: true } : { id: pin.contributionId, dependency: pin, available: false }; });
        const inputEntries = entries.filter(item => item.available && item.artifactInputs?.length);
        const artifacts = inputEntries.length ? await ctx.application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) => {
          const value = listCoreArtifacts(dataRoot, { offset, limit });
          const matchesAny = artifact => inputEntries.some(item => isPluginSourceArtifact(artifact, pluginOperationAllowedInputKinds(item)));
          return { ...value, nextOffset: offset + value.artifacts.length < value.total ? offset + value.artifacts.length : null,
            artifacts: value.artifacts.filter(matchesAny)
            .map(item => ({ id: item.id, kind: item.kind, mediaType: item.mediaType, mediaKind: pluginArtifactMediaKind(item), size: item.size, createdAt: item.createdAt })) };
        })) : { artifacts: [], total: 0 };
        return json(request, response, { contractVersion: 0, operations: entries, ...artifacts });
      }
      if (pluginHistory) {
        const limit = Number(url.searchParams.get('limit') ?? 20), cursor = url.searchParams.get('cursor');
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 30 || cursor !== null && !/^op_[a-f0-9]{64}$/.test(cursor)) fail('IRIS_API_INPUT_INVALID', '业务记录分页无效');
        return await sendOperationHistory(request, response, async signal => {
          const history = await ctx.application.run('reader', runtime => runtime.run('inspect', context =>
            scanOperationHistory(context.dataRoot, context.signal)), { signal });
          const pins = caller.owner ? null : ctx.connections.selection(caller.connectionId, caller.runtimeInstanceId).pluginOperations || [];
          const records = history.filter(item => item.action === 'plugin.execute' && (!pins || hasPluginSelection(pins, item.dependency)))
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
          const offset = cursor === null ? 0 : records.findIndex(item => item.id === cursor) + 1;
          if (cursor !== null && offset === 0) fail('IRIS_API_INPUT_INVALID', '游标不属于此连接的业务记录');
          const page = records.slice(offset, offset + limit);
          return { contractVersion: 0, operations: page.map(projectOperation), total: records.length,
            nextCursor: offset + page.length < records.length ? page.at(-1).id : null };
        });
      }
      if (url.pathname === '/api/v0/capabilities') {
        if (!caller.owner) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '只有工作台所有者可以查看完整贡献目录', 403);
        return await json(request, response, ctx.capabilityFacts());
      }
      if (url.pathname === '/api/v0/session') {
        const selection = caller.owner ? null : ctx.connections.selection(caller.connectionId, caller.runtimeInstanceId);
        const identity = caller.owner ? await ctx.application.execute('creation.root', {}) : null;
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
          ...(ctx.audioEnabled ? { audio: true, music: true } : {}), ...(ctx.videoEnabled ? { video: true } : {}), ...(ctx.visionEnabled ? { vision: true } : {}), ...(ctx.inboxEnabled ? { inbox: true } : {}), ...(ctx.outboxEnabled || ctx.physicalOutbox !== null ? { outbox: true } : {}), ...(ctx.htmlRenderEnabled ? { htmlRender: true } : {}),
          operations: projectCoreSessionOperations({ scopes: callerScopes, ...(selection ? { tools: selection.tools } : {}),
            imageGeneration: ctx.imageGenerationEnabled, audio: ctx.audioEnabled, video: ctx.videoEnabled, vision: ctx.visionEnabled, inbox: ctx.inboxEnabled, outbox: ctx.physicalOutbox !== null, htmlRender: ctx.htmlRenderEnabled, execution: allowExecution, pluginExecution,
            creationLookup: Boolean(identity?.rootId), selection: canSelect }),
          ...(selection || {}),
          ...(allowExecution || pluginExecution ? { executionEnabled: ctx.runner.snapshot().executionEnabled } : {}),
          ...(caller.owner && scheduler ? { scheduling: scheduler.snapshot(ctx.physicalRoot) } : {}),
          limits: { runPageSize: 30, imageBytes: MAX_LOCAL_API_IMAGE_BYTES, activeReads: 2,
            ...(allowLocalWrites ? { uploadBytes: MAX_IMPORT_IMAGE_BYTES, jsonBytes: 64 * 1024, activeUploads: 1, localWrites: 9,
              ...(ctx.htmlRenderEnabled ? { htmlBytes: 1024 * 1024 } : {}) } : {}) } });
      }
      if (ctx.connections && ['/api/v0/connections', '/api/v0/adapters'].includes(url.pathname)) {
        const facts = ctx.connections.list(caller.owner ? undefined : caller.connectionId);
        return await json(request, response, url.pathname.endsWith('/adapters') ? { contractVersion: 0, adapters: facts.adapters } : facts);
      }
      if (operation) {
        const result = await ctx.application.execute('operation.inspect', { id: operation[1] });
        await ctx.auth.requireOperationCapability(caller, result.operation);
        if (ctx.runner?.scheduling(operation[1])) result.operation.scheduling = ctx.runner.scheduling(operation[1]);
        return await json(request, response, result);
      }
      if (creationLookup) {
        const kind = url.searchParams.get('kind'), key = url.searchParams.get('key');
        if (!CREATION_KINDS.includes(kind) || !KEY.test(key || '')) fail('IRIS_API_INPUT_INVALID', '需要明确的创建类型与原 UUIDv4 Key');
        return await json(request, response, await ctx.application.execute('creation.lookup', { kind, key }));
      }
      if (operationLookup) {
        if (!KEY.test(url.searchParams.get('key') || '')) fail('IRIS_API_INPUT_INVALID', '需要原 Operation Key');
        const result = await ctx.application.execute('operation.lookup', { key: url.searchParams.get('key') });
        await ctx.auth.requireOperationCapability(caller, result.operation);
        if (ctx.runner?.scheduling(result.operation.id)) result.operation.scheduling = ctx.runner.scheduling(result.operation.id);
        return await json(request, response, result);
      }
      if (runOperations) {
        await ctx.auth.requireFlowCapability(caller, runOperations[1]);
        const limit = url.searchParams.get('limit'), cursor = url.searchParams.get('cursor');
        if (limit !== null && !/^(?:[1-9]|[12][0-9]|30)$/.test(limit)) fail('IRIS_API_INPUT_INVALID', 'limit 必须是 1–30');
        return await sendOperationHistory(request, response, signal => ctx.application.execute('operation.list', {
          runId: runOperations[1], ...(limit !== null ? { limit: Number(limit) } : {}), ...(cursor !== null ? { cursor } : {})
        }, { signal }));
      }
      if (url.pathname === '/api/v0/models') return await json(request, response, models());
      if (url.pathname === '/api/v0/video-models' && ctx.videoEnabled) {
        const mode = url.searchParams.get('mode');
        if (mode !== null && !['t2v', 'i2v', 's2v'].includes(mode)) fail('IRIS_API_INPUT_INVALID', '视频模式仅支持 t2v、i2v 或 s2v');
        return await json(request, response, videoModels(mode));
      }
      if (url.pathname === '/api/v0/audio-models' && ctx.audioEnabled) return await json(request, response, audioModels(caller));
      if (url.pathname === '/api/v0/music-models' && ctx.audioEnabled) return await json(request, response, musicModels());
      if (url.pathname === '/api/v0/vision-models' && ctx.visionEnabled) return await json(request, response, visionModels());
      if (url.pathname === '/api/v0/runs') return await listRuns(request, response, url, caller);
      let artifactId, mediaKind = matchMedia ? matchMedia[2] : 'image';
      if (matchRun) {
        await ctx.auth.requireFlowCapability(caller, matchRun[1]);
        const view = projectLocalApiFlow(await ctx.application.execute('flow.inspect', { run_id: matchRun[1] }));
        if (!matchRun[2]) return await json(request, response, view);
        const audio = isAudioRecipe(view.recipe), music = isMusicRecipe(view.recipe), video = isVideoRecipe(view.recipe), vision = isVisionRecipe(view.recipe);
        if (audio || music || video || vision) {
          mediaKind = view.recipe === 'locate/v0' ? 'locate-result' : vision ? 'vision-text' : video ? 'video' : (music || view.recipe === 'speech/v0') ? 'audio' : 'text';
          ctx.auth.scope(caller, 'read', mediaKind === 'locate-result' ? 'iris_core_locate_result' : vision ? 'iris_core_vision_text' : mediaKind === 'video' ? 'iris_core_video' : mediaKind === 'audio' ? 'iris_core_audio' : 'iris_core_transcript');
          if (!view.output) fail('IRIS_API_SELECTION_REQUIRED', '请先接回原任务结果', 409);
          artifactId = view.output.artifactId;
        } else {
          ctx.auth.scope(caller, 'read', 'iris_core_image');
          if (!view.selection) fail('IRIS_API_SELECTION_REQUIRED', '请先明确选择要下载的作品', 409);
          artifactId = view.selection.artifactId;
        }
      } else if (matchImage) artifactId = matchImage[1];
      else if (matchMedia) artifactId = matchMedia[1];
      else fail('IRIS_API_NOT_FOUND', '没有此只读接口', 404);
      await ctx.auth.requireArtifactCapability(caller, artifactId);
      const result = await readArtifactMedia(artifactId, mediaKind);
      if (mediaKind === 'json' && result.artifact.kind !== 'plugin-json') {
        fail('IRIS_API_MEDIA_UNSUPPORTED', '该入口仅用于插件保存的 JSON 作品', 415);
      }
      if (['text', 'vision-text', 'ocr-report', 'locate-result'].includes(mediaKind)) {
        const taskId = result.artifact.metadata?.taskId;
        const task = taskId ? (await ctx.application.execute('task.inspect', { task_id: taskId })).task : null;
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
    } finally { ctx.activeReads--; }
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
      ['provider-monitor', () => ctx.providerMonitor?.dispose()],
      ['http', closeServer], ['mcp', () => ctx.mcp?.dispose()], ['runner', () => runnerStarted ? ctx.runner.dispose() : undefined],
      ['application', () => ctx.application?.dispose()], ['requests', () => Promise.all([...jobs])],
      ['connections-store', () => ctx.managed?.dispose()], ['connections', () => ctx.connections?.dispose()],
      ['workbench-auth', () => ctx.browserAuth?.dispose()],
      ['providers', () => suppliedRegistry ? undefined : ctx.registry?.dispose()],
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
    if (ctx.state !== 'new') return Promise.reject(new LocalApiError('IRIS_API_LIFECYCLE', '服务只能显式启动一次', 409));
    if (!Number.isInteger(port) || port < 0 || port > 65535) return Promise.reject(new LocalApiError('IRIS_API_INPUT_INVALID', '端口必须是 0–65535 的整数'));
    ctx.state = 'starting';
    const result = (async () => {
      try {
        if (pluginRegistry && pluginRegistry.snapshot().state !== 'active') fail('IRIS_API_CONFIG_INVALID', '插件注册实例须处于活动状态');
        ctx.registry ||= await createProviderRegistry();
        if (panelManifestPath) panel = loadPanelExtension(panelManifestPath);
        if (panelContributions !== undefined) pluginPanel = createPluginPanelAssembly(pluginRegistry, panelContributions);
        if (allowProviderManagement) loadProviderCatalog(providerConfigPath);
        const reader = createCoreRuntime({ dataRoot: suppliedRoot, mode: 'reader' });
        try {
          reader.start();
          ctx.physicalRoot = await reader.run('inspect', ({ dataRoot: root }) => {
            inspectFlowRoot(root);
            const version = inspectCreationRoot(root, { allowAbsent: !allowLocalWrites })?.schemaVersion;
            ctx.imageGenerationEnabled = [2, 3, 4, 5].includes(version); ctx.audioEnabled = [3, 4, 5].includes(version); ctx.videoEnabled = [4, 5].includes(version); ctx.visionEnabled = version === 5;
            return root;
          });
        } finally { await reader.dispose(); }
        if (closeRequested) fail('IRIS_API_UNAVAILABLE', '启动已取消', 503);
        if (inboxDir !== undefined) {
          try {
            ctx.physicalInbox = resolveInboxDirectory(inboxDir, [ctx.physicalRoot, connectionStore, connectionsFile, providerConfigPath, networkConfigPath, workbenchAuth?.directory, panelManifestPath, promptTextConfigPath]);
            ctx.inboxEnabled = true;
          } catch (error) {
            if (error?.code === 'IRIS_INBOX_CONFIG_INVALID') fail('IRIS_API_CONFIG_INVALID', error.message);
            throw error;
          }
        }
        if (outboxDir !== undefined) {
          ctx.physicalOutbox = resolveOutboxDirectory(outboxDir, [ctx.physicalRoot, ctx.physicalInbox, connectionStore, connectionsFile,
            providerConfigPath, networkConfigPath, workbenchAuth?.directory, panelManifestPath, browserExecutable, promptTextConfigPath, ...privateConfigPaths]);
          ctx.outboxEnabled = allowLocalWrites;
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
          const relative = path.relative(ctx.physicalRoot, realExecutable);
          if (!relative || !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) {
            fail('IRIS_API_CONFIG_INVALID', '浏览器可执行文件须放在数据根之外');
          }
          browserPort = createChromiumBrowser({ executable: realExecutable, noSandbox: browserNoSandbox, timeoutMs: browserTimeoutMs ?? 30000 });
          ctx.htmlRenderEnabled = true;
        } else if (browser !== undefined) {
          browserPort = browser;
          ctx.htmlRenderEnabled = true;
        }
        if (workbenchAuth) { ctx.browserAuth = createWorkbenchAuth({ ...workbenchAuth, dataRoot: ctx.physicalRoot }); ctx.browserAuth.start(); }
        let ports = {};
        if (allowExecution) {
          if (!executionPorts) loadProviderCatalog(providerConfigPath); // Static validation only; no discovery or model call.
          ports = executionPorts || configuredImagePorts(providerConfigPath, ctx.registry, { resolveProviderNetwork, deferCooling: Boolean(scheduler) });
        }
        let grants = [];
        if (connectionsFile) {
          const file = fs.realpathSync.native(connectionsFile), relative = path.relative(ctx.physicalRoot, file);
          if (!relative || !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) fail('IRIS_API_CONFIG_INVALID', '授权文件须放在数据根之外');
          grants = readConnectionGrants(connectionsFile); const marker = inspectExecutionRoot(ctx.physicalRoot);
          if (grants.some(grant => grant.rootId !== marker.rootId)) fail('IRIS_API_CONFIG_INVALID', '连接授权属于另一数据空间');
        }
        if (connectionsFile || allowConnectionManagement) ctx.connections = createConnectionRegistry(grants, availableScopes,
          { availableCapabilities: ctx.availableCapabilities().map(group => group.id), availableTools: ctx.availableTools(), onClientInfo: (id, contact) => ctx.managed?.observe(id, contact) });
        if (allowConnectionManagement) {
          const marker = inspectExecutionRoot(ctx.physicalRoot);
          ctx.managed = createManagedConnectionStore({ directory: connectionStore, dataRoot: ctx.physicalRoot, rootId: marker.rootId,
            getOrigin: () => ctx.origin, availableScopes, availableTools: ctx.availableTools(), beforeCreate: id => {
              const active = ctx.connections.list().connections;
              if (active.some(item => item.connectionId === id)) fail('IRIS_CONNECTION_CONFIG_CHANGED', '连接身份与现有授权冲突', 409);
              if (active.length >= 32) fail('IRIS_CONNECTION_BUSY', '活动连接已达 32 项，请先撤销不用的连接', 429);
            }, onChange: (grant, id) => {
              if (!grant) { ctx.connections.revoke(id); ctx.changedAuthorizations.add(id); }
              else if (ctx.connections.setGrant(grant).authorizationChanged) ctx.changedAuthorizations.add(id);
            } });
          const dynamic = await ctx.managed.start();
          if (grants.length + dynamic.length > 32 || dynamic.some(value => grants.some(item => item.connectionId === value.connectionId || item.accessToken === value.accessToken))) {
            fail('IRIS_CONNECTION_CONFIG_CHANGED', '静态与面板授权冲突或超过容量', 409);
          }
          for (const grant of dynamic) ctx.connections.setGrant(grant);
        }
        ctx.application = createApplicationRuntime({ dataRoot: ctx.physicalRoot, ...ports, ...(browserPort ? { browser: browserPort } : {}), scheduler,
          ...(!allowExecution && allowLocalWrites && providerConfigPath ? { resolveVisionCandidates: ({ modelRef }) =>
            visionCandidatesFromCatalog(loadProviderCatalog(providerConfigPath), modelRef, ctx.registry).map(route => ({
              adapter: { id: route.provider.id, protocol: 'openai-vision', networkRequirement: providerNetworkRequirement(route.provider) }, model: route.modelRef,
              providerBinding: visionTaskBinding(route.provider, route.model), selectionReason: 'explicit' })),
          resolveVideoCandidates: ({ modelRef, mode = 't2v' }) => videoCandidatesFromCatalog(loadProviderCatalog(providerConfigPath), modelRef, ctx.registry).map(route => ({
            adapter: { id: route.provider.id, protocol: route.provider.mediaProtocol, networkRequirement: providerNetworkRequirement(route.provider) }, model: route.modelRef,
            supportsVideoMode: supportsVideoMode(route.provider.mediaProtocol, route.model, mode, ctx.registry),
            providerBinding: providerTaskBinding(route.provider, ctx.registry), selectionReason: 'explicit' })),
          resolveMusicCandidates: ({ modelRef }) => musicCandidatesFromCatalog(loadProviderCatalog(providerConfigPath), modelRef, ctx.registry).map(route => ({
            adapter: { id: route.provider.id, protocol: route.provider.mediaProtocol, networkRequirement: providerNetworkRequirement(route.provider) }, model: route.modelRef,
            providerBinding: providerTaskBinding(route.provider, ctx.registry), selectionReason: 'explicit' })),
          resolveAudioCandidates: ({ capability, modelRef }) => {
            const select = capability === 'tts' ? ttsCandidatesFromCatalog : transcribeCandidatesFromCatalog;
            return select(loadProviderCatalog(providerConfigPath), modelRef, ctx.registry).map(route => ({
              adapter: { id: route.provider.id, protocol: route.provider.mediaProtocol, networkRequirement: providerNetworkRequirement(route.provider) }, model: route.modelRef,
              providerBinding: providerTaskBinding(route.provider, ctx.registry), selectionReason: 'explicit'
            }));
          }, resolveImageCandidates: ({ modelRef, input }) =>
            imageCandidatesFromCatalog(loadProviderCatalog(providerConfigPath), modelRef, ctx.registry).map(route => {
              if (input?.workflow_parameters !== undefined) {
                if (route.provider.mediaProtocol !== 'comfyui') throw Object.assign(new TypeError('工作流参数仅用于 ComfyUI 模板'), { code: 'IRIS_COMFYUI_PARAMETERS_INVALID' });
                compileComfyWorkflow(route.provider.comfyWorkflow, input);
              }
              return {
                adapter: { id: route.provider.id, protocol: route.provider.mediaProtocol, networkRequirement: providerNetworkRequirement(route.provider) }, model: route.modelRef,
                supportsImageEdit: supportsImageEdit(route.provider.mediaProtocol, route.model, ctx.registry),
                providerBinding: providerTaskBinding(route.provider, ctx.registry), selectionReason: 'explicit'
              };
            }) } : {}) });
        if (allowExecution || pluginExecution) {
          ctx.runner = createOperationRunner({ dataRoot: ctx.physicalRoot, application: ctx.application, ...ports, onExecutionError: reportUnexpected, pluginRegistry, allowedOperations: allowedPluginIds });
          await ctx.runner.start(); runnerStarted = true;
        }
        if (allowMcp) {
          const { createMcpHttpGateway } = await import('./mcp-http.js');
          const manifest = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
          ctx.mcp = createMcpHttpGateway({ getOrigin: () => ctx.origin, authenticate: token => ctx.connections.identifyMcp(token),
            availableScopes, version: manifest.version });
          await ctx.mcp.start();
        }
        server = http.createServer({ maxHeaderSize: 8192, headersTimeout: 10000, requestTimeout: 15000 }, (request, response) => {
          const job = handle(request, response).catch(error => {
            reportUnexpected(error, crypto.randomUUID()); response.destroy();
          });
          jobs.add(job); void job.then(() => jobs.delete(job));
        });
        server.keepAliveTimeout = 1000; server.maxConnections = 32;
        server.setTimeout(ctx.htmlRenderEnabled ? Math.max(15000, (browserTimeoutMs ?? 30000) + 5000) : 15000, socket => socket.destroy());
        server.on('upgrade', (_request, socket) => socket.destroy());
        server.on('connect', (_request, socket) => socket.destroy());
        await new Promise((resolve, reject) => {
          const onError = error => { server.off('listening', onListening); reject(error); };
          const onListening = () => { server.off('error', onError); resolve(); };
          server.once('error', onError); server.once('listening', onListening); server.listen(port, '127.0.0.1');
        });
        ctx.origin = `http://127.0.0.1:${server.address().port}`;
        const accessToken = crypto.randomBytes(32).toString('base64url');
        ctx.tokenDigest = digest(accessToken);
        if (closeRequested) fail('IRIS_API_UNAVAILABLE', '启动已取消', 503);
        if (ctx.browserAuth) ctx.browserAuth.bindControl({ origin: ctx.origin, accessToken });
        ctx.state = 'open';
        return Object.freeze({ origin: ctx.origin, accessToken,
          ...(ctx.browserAuth ? { authentication: ctx.browserAuth.info(), loginUrl: ctx.browserAuth.info().configured ? ctx.origin : ctx.browserAuth.setupLink(ctx.origin) }
            : serveWorkbench ? ctx.auth.issueLoginLink() : {}), ...(allowMcp ? { mcpEndpoint: ctx.origin + '/mcp' } : {}) });
      } catch (error) {
        try { await cleanupResources(); }
        catch (cleanup) { throw Object.assign(new AggregateError([error, cleanup], '本地服务启动与释放均失败'), { code: 'IRIS_API_STARTUP_CLEANUP_FAILED' }); }
        finally { ctx.state = closeRequested ? 'closing' : 'closed'; if (!closeRequested) resolveClosed(snapshot()); }
        throw error;
      }
    })();
    // Retain only completion for lifecycle coordination; not the private start result containing the token.
    startPromise = result.then(() => undefined, () => undefined);
    return result;
  }

  function dispose() {
    if (disposal) return disposal;
    closeRequested = true; ctx.state = 'closing'; ctx.tokenDigest?.fill(0); ctx.auth.clearSessions();
    for (const controller of promptRequests) controller.abort();
    disposal = (async () => {
      if (startPromise) await startPromise.catch(() => {}); // start's caller retains the original failure.
      try { await cleanupResources(); }
      finally { ctx.state = 'closed'; resolveClosed(snapshot()); }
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
