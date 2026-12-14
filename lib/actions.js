'use strict';
import { visionInputLimits } from './vision-image-input.js';
/**
 * Iris 动作执行层（阶段 5 GUI 操作面板）。
 *
 * 把工具与 GUI 共用的执行逻辑收敛为 action 函数，供：
 * ① `POST /iris/api/actions/:name` 路由（GUI 直连，submit-only 不等待）
 * ② 工具 execute 体（Agent 调用，可等待）
 *
 * 每个 action 接收 `(host, args, { signal, core })`，显式使用所属实例，
 * 结果只有可序列化 JSON（无 live 对象）。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as adapters from './adapters.js';
import * as store from './config.js';
import * as cap from './capability.js';
import * as models from './models.js';
import * as tasks from './tasks.js';
import * as artifacts from './artifacts.js';
import { registerMedia, mediaLinksOf, webBase } from './media.js';
import { RED_TEST_IMAGE } from './vision.js';
import { runVisionRequest, readVisionImageFile, probeVisionModel, visionImageFromDataUrl } from './vision-model-routing.js';
import { HOST_CONTRACT_VERSION, HOST_PORTS, defineHostAdapter, hasHostPort, requireHostPort } from './host-contract.js';
import { runLocateRequest, runSummaryRequest } from './composite-vision-routing.js';
import { normalizeSummarySource, summaryFrameRecords, summaryTimelineLabel } from './summary-input.js';
import { normalizeVisionImageSource } from './vision-input.js';
import { formatOcrResult } from './ocr.js';
import { runOcrRequest } from './ocr-model-routing.js';
import { ffmpegAvailable, extractFrames, probeVideo } from './media-probe.js';
import { ensurePrivateDir, writePrivateFile } from './private-storage.js';
import { selectMediaProtocol, selectImageProtocol, providerForImageModel, providerApiKey, supportsImageEdit, supportsModelCapability, dashscopeTtsProtocolIssue, dashscopeTtsInputIssue } from './provider-protocol.js';
import { musicCandidatesFromCatalog, providerTaskBinding } from './provider-catalog.js';
import { invokeProviderOperation, providerPollTaskView, prepareProviderInput } from './provider-adapter.js';
import { createConfiguredProviderAdapter as createProviderAdapter } from './provider-adapters.js';
import { deriveUserState } from './task-semantics.js';
import { normalizeGenerationInput } from './generation-input.js';
import { videoTaskCandidates } from './video-input.js';
import { normalizeDshProvider, withDshProviderConfig } from './dsh-provider-config.js';
import { modelDirectorySummary, modelUnavailableReason } from './model-directory.js';
import { ModelPortError } from './model-port-contract.js';
import { compileComfyWorkflow, projectComfyWorkflow } from './comfyui-workflow.js';
import { createComfyUiClient } from './comfyui-client.js';
import { inspectComfyWorkflow } from './comfyui-inspection.js';
import { createProviderSecretScrubber } from './provider-credentials.js';

const PROVIDER_ACTIONS = new Set(['image', 'image_edit', 'video', 'music', 'tts', 'transcribe', 'look', 'relook',
  'locate', 'ocr', 'media_summarize', 'task_reobserve', 'task_redeliver', 'task_manual_retry',
  'providers_discover', 'providers_sync_directory', 'providers_test_vision', 'providers_test_model', 'providers_check_comfy_workflow']);
const AUTO_DIRECTORY_ACTIONS = new Set(['image', 'image_edit', 'video', 'music', 'tts', 'transcribe', 'look', 'relook',
  'locate', 'ocr', 'media_summarize']);
const VISION_ACTIONS = new Set(['look', 'relook', 'locate', 'ocr', 'media_summarize']);

const MEDIA_TYPES = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif'
};

function createConfiguredProviderAdapter(provider, options = {}) {
  return createProviderAdapter(provider, { ...options,
    onModelAvailability: event => store.recordAvailability(event),
    onRateLimit: options.allowRateLimited ? undefined : store.recordRateLimit });
}

function imageRoutingForModel(provider, modelId) {
  const routing = selectImageProtocol(provider, modelId);
  return { ...routing, editSupported: supportsImageEdit(routing.mediaProtocol, modelId) };
}

function comfySummaryForModel(provider, modelId) {
  const route = providerForImageModel(provider, modelId);
  return route.mediaProtocol === 'comfyui' && route.comfyWorkflow !== undefined
    ? { comfyWorkflow: projectComfyWorkflow(route.comfyWorkflow) } : {};
}

const EMPTY_ACTION_HOST = defineHostAdapter({
  id: 'iris-hostless',
  ports: {},
  unavailable: Object.fromEntries(HOST_PORTS.map((name) => [name, {
    kind: 'unavailable', reason: '当前动作没有宿主能力'
  }]))
});

function actionHost(value) {
  if (!value || (typeof value === 'object' && Object.keys(value).length === 0)) return EMPTY_ACTION_HOST;
  if (value.contractVersion === HOST_CONTRACT_VERSION && value.ports && value.unavailable) {
    try { return defineHostAdapter(value); } catch (_) { /* 统一为 Command 边界错误 */ }
  }
  throw new TypeError('Iris Action 只接受有效的 Host Adapter，不接受原始 ctx');
}

// 工作台清空可选文本框会发送空字符串；在 Host 边界解释为未提供，保持默认值。
function optionalActionText(value) { return value === '' ? undefined : value; }

/* ---------------- IO 目录 ---------------- */
function outputDir() {
  const dir = path.join(store.irisHome(), 'outputs');
  return ensurePrivateDir(dir);
}

function throwIfAborted(signal) {
  if (signal && signal.aborted) {
    const err = new Error('已取消');
    err.name = 'AbortError';
    throw err;
  }
}

/**
 * 生成类 failover 只覆盖“上传/提交/同步生成”阶段。远端一旦受理即绑定该任务，
 * 不因后续轮询或结果下载失败重提，避免同一请求重复计费。
 */
function selectProviders(capability, label, requestedModelRef) {
  const policy = models.functionPolicy(store.assignments()[capability], capability);
  if (policy.mode === 'disabled') throw new Error('iris: 没有可用' + label + '模型：此功能已停用，请在功能池中选择调用方式');
  let providers = store.pickAllFor(capability);
  const requested = String(requestedModelRef || '').trim();
  if (requested) {
    const pool = models.orderedModels(models.functionModelPool(store.providers(), capability, store.assignments()[capability]), capability, store.assignments()[capability], { includeRateLimited: true, includeUnavailable: true });
    const selected = models.resolvePoolModel(pool, requested, capability);
    if (selected?.unavailableCapabilities?.includes(capability)) throw new Error('iris: ' + modelUnavailableReason());
    if (selected?.rateLimited) throw Object.assign(new Error(store.modelHealth(selected.providerId, selected.id, capability).retryAt
      ? 'iris: 指定模型正在限流冷却，请稍后使用或手动实测'
      : 'iris: 指定模型额度或预算耗尽，请手动实测成功后再使用'), {
      code: 'IRIS_PROVIDER_MODEL_RATE_LIMITED'
    });
    const field = models.CAP_FIELD[capability];
    providers = selected ? providers.filter((p) => p.id === selected.providerId && p[field] === selected.id) : [];
    if (!providers.length) throw new Error('iris: 指定模型未分配给该功能、不可用或不具备' + label + '能力');
  }
  if (!providers.length) throw new Error('iris: 没有可用' + label + '模型：请检查连接、已确认的模型用途、协议和冷却状态；手选模式还需选择模型');
  return providers;
}

function configuredModel(provider, capability, requested) {
  const ref = models.resolveModelRef(provider, capability, requested);
  if (!ref) throw new Error('iris: 未配置可用模型，请发现或手工添加并标注对应能力');
  return models.parseModelRef(ref).modelId;
}

function routeSelectionReason(provider, capability, requested) {
  if (String(requested || '').trim()) return 'explicit';
  const field = models.CAP_FIELD[capability];
  const selectedRef = field && provider?.[field]
    ? models.modelRef(provider.id, provider[field]) : '';
  return models.selectionReasonForModel(
    models.modelPool(store.providers()),
    capability,
    store.assignments()[capability],
    selectedRef
  ) || 'pool';
}

function imageRoute(provider, args) {
  const model = configuredModel(provider, cap.CAPABILITIES.IMAGE, args.model);
  provider = providerForImageModel(provider, model);
  const protocol = selectMediaProtocol(provider).mediaProtocol;
  return {
    provider, protocol, model, modelRef: models.modelRef(provider.id, model),
    selectionReason: routeSelectionReason(provider, cap.CAPABILITIES.IMAGE, args.model),
    adapter: createConfiguredProviderAdapter(provider, { protocol })
  };
}

function taskActionError(taskId, message, details) {
  const diagnostic = details?.safeMessage ? '：' + details.safeMessage : '';
  const error = new Error('iris: ' + message + '（task: ' + taskId + '）' + diagnostic);
  error.taskId = taskId;
  if (details) error.details = details;
  return error;
}

function recordProviderHealthSafe(providerId, modelId, capability, result) {
  try {
    store.recordProviderHealth(providerId, modelId, capability, { source: 'task', ...result });
  } catch (error) {
    console.warn('[iris] Provider 健康事实记录失败：', String(error && error.message || error));
  }
}

async function observeProviderCapability(route, capability, operation, { recordSuccess = true } = {}) {
  try {
    const result = await operation();
    if (recordSuccess && result && ['accepted', 'completed', 'pending', 'succeeded'].includes(result.kind)) {
      recordProviderHealthSafe(route.provider.id, route.model, capability, {
        ok: true, stage: 'poll',
        category: 'success',
        note: result.kind === 'accepted' ? '任务已受理' : '供应商请求成功'
      });
    } else if (result && result.error) {
      recordProviderHealthSafe(route.provider.id, route.model, capability, {
        ok: false, stage: 'poll',
        category: result.error.category,
        httpStatus: result.error.httpStatus,
        note: result.error.safeMessage
      });
    }
    return result;
  } catch (error) {
    recordProviderHealthSafe(route.provider.id, route.model, capability, {
      ok: false, stage: 'poll',
      category: error && error.category,
      httpStatus: error && (error.httpStatus ?? error.status),
      note: String(error && (error.safeMessage || error.message) || error)
    });
    throw error;
  }
}

function recordVisionHealth(errors) {
  for (const error of errors || []) {
    if (error && error.kind === 'selfstack') {
      recordProviderHealthSafe(error.backendId, error.model, cap.CAPABILITIES.VISION, {
        ok: false,
        category: error.category,
        httpStatus: error.status,
        note: error.message
      });
    }
  }
}

async function askSingleVisionWithHealth(host, request) {
  try {
    const result = await runVisionRequest(host, { providers: store.pickAllFor(cap.CAPABILITIES.VISION), onRateLimit: store.recordRateLimit,
      onModelAvailability: store.recordAvailability, ...request });
    recordVisionHealth(result.errors);
    if (result.via === 'selfstack') recordProviderHealthSafe(result.backendId, result.model, cap.CAPABILITIES.VISION, {
      ok: true, category: 'success', note: '视觉请求成功'
    });
    return result;
  } catch (error) { recordVisionHealth(error?.errors); throw error; }
}

function recordCoreTaskAttemptHealth(task, capability) {
  const label = capability === cap.CAPABILITIES.VIDEO ? '视频' : '图片';
  for (const attempt of task?.attempts || []) {
    const parsed = models.parseModelRef(attempt.model);
    if (!parsed) continue;
    if (attempt.acceptance === 'accepted') {
      recordProviderHealthSafe(attempt.providerId, parsed.modelId, capability, {
        ok: true, category: 'success',
        note: attempt.resultKind === 'completed' ? `同步${label}生成成功` : `${label}任务已受理`
      });
    } else if (attempt.error) {
      recordProviderHealthSafe(attempt.providerId, parsed.modelId, capability, {
        ok: false, category: attempt.error.category, httpStatus: attempt.error.httpStatus,
        note: attempt.error.safeMessage
      });
    }
  }
}

/** DSH 图片入口：同步和异步候选共用一份 Core Task/Attempt/Artifact 事实。 */
async function submitCoreImage(core, routes, providerInput, signal, sourceArtifactId) {
  const submitted = await core.submitProviderTaskForDsh({
    capability: 'image',
    candidates: routes.map((route) => ({
      adapter: route.adapter,
      model: route.modelRef,
      selectionReason: route.selectionReason,
      providerBinding: providerTaskBinding(route.provider)
    })),
    providerInput,
    sourceArtifactId,
    signal
  });
  const task = submitted.task;
  recordCoreTaskAttemptHealth(task, cap.CAPABILITIES.IMAGE);
  if (submitted.localError) throw taskActionError(task.id, 'Core 提交结果未能可靠落盘，已停止后续候选', submitted.localError);
  if (task.acceptance === 'unknown') throw taskActionError(task.id, '供应商受理状态未知，禁止自动重提', task.lastError);
  if (task.acceptance === 'not_accepted') throw taskActionError(task.id, '所有候选均明确未受理', task.attempts);
  if (task.outcome === 'succeeded' && task.deliveryState === 'failed') {
    throw taskActionError(task.id, '图像已生成，但 Core Artifact 交付失败；禁止重新生成', task.lastError);
  }
  const selected = routes.find((route) => route.provider.id === task.providerId && route.modelRef === task.modelRef);
  if (!selected) throw taskActionError(task.id, 'Core Task 的供应商身份无法映射回当前路由', task);
  if (task.acceptance === 'accepted' && task.remoteTaskId
      && ['none', 'unknown'].includes(task.outcome) && task.phase !== 'terminal') {
    await core.watchProviderTaskForDsh({ taskId: task.id, signal });
  } else if (task.outcome !== 'succeeded' || task.deliveryState !== 'ready' || !task.artifactIds.length) {
    throw taskActionError(task.id, '图片路由没有得到可观察任务或可交付产物；事实已保留在 Core，未回退重提', task);
  }
  return { task, provider: selected.provider, model: selected.model };
}

/**
 * DSH 视频入口（E 阶段）：t2v/i2v 共用 Core Task/Attempt/Artifact 事实轴，
 * 不共用图片状态机——视频走自己的交付 Profile（video/mp4 / generated-video）。
 * s2v 在写前 Attempt 之后按账号上传首帧和音频，交付复用视频 Profile。
 */
async function submitCoreVideo(core, routes, frame, prompt, args, signal) {
  const normalized = normalizeGenerationInput('video', {
    ...(prompt ? { prompt } : {}),
    ...(frame ? { first_frame_path: frame.absPath } : {}),
    ...(args.audio_path ? { audio_path: args.audio_path, resolution: args.resolution } : {}),
    size: optionalActionText(args.size),
    duration: args.duration
  }, { allowVideoPaths: true });
  const submitted = await core.submitProviderTaskForDsh({
    capability: 'video',
    candidates: videoTaskCandidates(routes.map((route) => ({
      adapter: route.adapter,
      model: route.modelRef,
      selectionReason: route.selectionReason,
      providerBinding: providerTaskBinding(route.provider)
    })), normalized),
    providerInput: normalized.providerInput,
    signal
  });
  const task = submitted.task;
  recordCoreTaskAttemptHealth(task, cap.CAPABILITIES.VIDEO);
  if (submitted.localError) throw taskActionError(task.id, 'Core 提交结果未能可靠落盘，已停止后续候选', submitted.localError);
  if (task.acceptance === 'unknown') throw taskActionError(task.id, '供应商受理状态未知，禁止自动重提', task.lastError);
  if (task.acceptance === 'not_accepted') throw taskActionError(task.id, '所有候选均明确未受理', task.attempts);
  if (task.outcome === 'succeeded' && task.deliveryState === 'failed') {
    throw taskActionError(task.id, '视频已生成，但 Core Artifact 交付失败；禁止重新生成', task.lastError);
  }
  const selected = routes.find((route) => route.provider.id === task.providerId && route.modelRef === task.modelRef);
  if (!selected) throw taskActionError(task.id, 'Core Task 的供应商身份无法映射回当前路由', task);
  if (task.acceptance === 'accepted' && task.remoteTaskId
      && ['none', 'unknown'].includes(task.outcome) && task.phase !== 'terminal') {
    await core.watchProviderTaskForDsh({ taskId: task.id, signal });
  } else if (task.outcome !== 'succeeded' || task.deliveryState !== 'ready' || !task.artifactIds.length) {
    throw taskActionError(task.id, '视频路由没有得到可观察任务或可交付产物；事实已保留在 Core，未回退重提', task);
  }
  return { task, provider: selected.provider, model: selected.model, mode: selected.mode };
}

function findGeneratedAttachment(attachmentId) {
  for (const t of tasks.all()) {
    for (const a of t.attachments || []) {
      if (a.attachmentId === attachmentId) {
        return { absPath: path.join(outputDir(), a.file), mediaType: a.mediaType };
      }
    }
  }
  return null;
}

async function resolveFirstFrameFile(host, args, signal) {
  if (args.first_frame_attachment_id) {
    const hit = findGeneratedAttachment(String(args.first_frame_attachment_id).trim());
    if (hit) {
      if (!fs.existsSync(hit.absPath)) throw new Error('iris: 首帧图片的本地缓存已被清理');
      return hit;
    }
    const sessions = requireHostPort(host, 'sessions', '读取首帧附件');
    const attachments = requireHostPort(host, 'attachments', '读取首帧附件');
    const ref = await sessions.findImageAttachment(args.session_id, String(args.first_frame_attachment_id).trim());
    if (!ref) throw new Error('iris: 找不到本会话中的 first_frame_attachment_id');
    const stored = await attachments.readImage(ref, signal);
    signal?.throwIfAborted();
    const mediaType = stored.mediaType || ref.mediaType;
    const extension = Object.keys(MEDIA_TYPES).find(key => MEDIA_TYPES[key] === mediaType);
    if (!extension) throw new Error('iris: 不支持的首帧图片格式');
    const bytes = Buffer.from(stored.data);
    const file = path.join(store.irisHome(), 'uploads', 'frame-' + crypto.createHash('sha256').update(bytes).digest('hex') + extension);
    if (!fs.existsSync(file)) writePrivateFile(file, bytes, { flag: 'wx' });
    return { absPath: file, mediaType };
  }
  if (args.first_frame_path) {
    const p = String(args.first_frame_path).trim();
    if (!path.isAbsolute(p)) throw new Error('iris: first_frame_path 必须是绝对路径');
    const mediaType = MEDIA_TYPES[path.extname(p).toLowerCase()];
    if (!mediaType) throw new Error('iris: 不支持的首帧图片格式');
    if (!fs.existsSync(p)) throw new Error('iris: 首帧文件不存在：' + p);
    return { absPath: p, mediaType };
  }
  return null;
}

function videoRoute(provider, args, frame) {
  const model = configuredModel(provider, cap.CAPABILITIES.VIDEO, args.model);
  const protocol = selectMediaProtocol(provider).mediaProtocol;
  // B-7：必须区分两件事——
  //   s2vModel  : 该模型【本身】是否是数字人模型（决定它能否接受 audio_path）
  //   isS2V     : 本次【请求】是否应走 s2v 链路（显式 audio_path 意图 或 模型本身是 s2v）
  // 旧实现只有 isS2V 且只看模型名，导致 audio_path + 非 s2v 模型被静默降级为 t2v。
  const s2vModel = /s2v/i.test(model);
  const isS2V = Boolean(String(args.audio_path || '').trim()) || s2vModel;
  const mode = isS2V ? 's2v' : (frame ? 'i2v' : 't2v');
  return {
    provider, model, modelRef: models.modelRef(provider.id, model), isS2V, s2vModel, mode, protocol,
    adapter: createConfiguredProviderAdapter(provider, { protocol }),
    selectionReason: routeSelectionReason(provider, cap.CAPABILITIES.VIDEO, args.model)
  };
}

function simpleModelRoute(provider, args, capability) {
  const protocol = selectMediaProtocol(provider).mediaProtocol;
  const model = configuredModel(provider, capability, args.model);
  return {
    provider, model, modelRef: models.modelRef(provider.id, model), protocol,
    adapter: createConfiguredProviderAdapter(provider, { protocol }),
    selectionReason: routeSelectionReason(provider, capability, args.model)
  };
}



/** 重新观察/交付与启动恢复共享的远端查询和本地落盘依赖。 */
export function taskPollDeps(provider, task) {
  if (!provider || !task) return null;
  if (!['image', 'video', 'transcribe'].includes(task.cap)) return null;
  const protocol = task.protocol || (task.cap === 'image'
    ? selectMediaProtocol(provider).mediaProtocol
    : 'dashscope');
  let providerAdapter;
  try {
    providerAdapter = createConfiguredProviderAdapter(provider, { protocol,
      modelId: models.parseModelRef(String(task.modelRef || task.model || ''))?.modelId || String(task.model || '') });
  } catch (_) {
    return null;
  }
  const healthCapability = task.cap === 'image'
    ? cap.CAPABILITIES.IMAGE
    : (task.cap === 'video' ? cap.CAPABILITIES.VIDEO : cap.CAPABILITIES.TRANSCRIBE);
  const parsedTaskModel = models.parseModelRef(String(task.model || ''));
  const healthRoute = {
    provider,
    model: parsedTaskModel?.modelId || String(task.model || provider[models.CAP_FIELD[healthCapability]] || '')
  };
  if (task.cap === 'transcribe') {
    return {
      poll: ({ remoteTaskId, signal }) => observeProviderCapability(
        healthRoute, healthCapability,
        () => invokeProviderOperation(providerAdapter, 'poll', {
          capability: 'transcribe', remoteTaskId, signal
        }),
        { recordSuccess: false }
      ),
      intervalMs: 2500,
      allowEmptyResult: true,
      onSuccess: async (record, result) => {
        tasks.update(record.id, { transcribeText: (result.urls && result.urls.join('')) || '' });
        return [];
      }
    };
  }
  return {
    poll: ({ remoteTaskId, signal }) => observeProviderCapability(
      healthRoute, healthCapability,
      () => invokeProviderOperation(providerAdapter, 'poll', {
        capability: task.cap, remoteTaskId, signal
      }),
      { recordSuccess: false }
    ),
    intervalMs: task.cap === 'video' ? 6000 : 2500,
    onSuccess: async (record, result) => {
      const names = [];
      for (const url of result.urls || []) {
        const fallback = task.cap === 'video' ? 'mp4' : 'png';
        const name = record.id + '-' + names.length + '.' + adapters.extFromUrl(url, fallback);
        await invokeProviderOperation(providerAdapter, 'download', {
          artifact: { kind: 'remote-url', url }, targetPath: path.join(outputDir(), name)
        });
        names.push(name);
      }
      for (const name of names) registerMedia(record.id, path.join(outputDir(), name));
      return names;
    }
  };
}

/* ---------------- 动作注册表 ---------------- */

const actions = {};

/**
 * 注册一个 action。
 * @param {string} name 动作名（用于路由）
 * @param {Function} fn (host, args, { signal }) => { ok, text?, imageDataUrl?, taskId?, blocks? }
 */
function register(name, fn) {
  actions[name] = fn;
}

/** 获取已注册的动作名列表 */
export function listActions() {
  return Object.keys(actions);
}

/** 执行一个动作 */
export async function runAction(host, name, args, { signal, core } = {}) {
  const fn = actions[name];
  if (!fn) throw new Error('iris: 未知动作 "' + name + '"');
  const adapter = actionHost(host);
  const owned = structuredClone(args || {});
  return core.runHostOperation(operationSignal => {
    const execute = async () => {
      if (AUTO_DIRECTORY_ACTIONS.has(name) && !owned.model) await store.refreshAutomaticDirectories({
        capability: ({ image: 'image-gen', image_edit: 'image-gen', video: 'video-gen', music: 'music-gen', tts: 'tts', transcribe: 'transcribe' })[name] || 'vision', signal: operationSignal
      });
      operationSignal.throwIfAborted();
      return fn(adapter, owned, { signal: operationSignal, core });
    };
    return PROVIDER_ACTIONS.has(name) ? withDshProviderConfig(adapter, execute, { signal: operationSignal }) : execute();
  }, { signal }).catch(error => {
    // Ownership can stop the request before it enters the Model Port's error boundary.
    if (VISION_ACTIONS.has(name) && signal?.aborted && error === signal.reason) {
      throw new ModelPortError('IRIS_MODEL_ABORTED');
    }
    throw error;
  });
}

/* ============ 动作实现 ============ */

register('image_import', async (_host, args, { signal, core }) => {
  if (args.image_path !== undefined && args.image_bytes !== undefined) throw new Error('图片导入只能选择一个来源');
  const { artifact } = await core.importImageForDsh({ imagePath: args.image_path, imageBytes: args.image_bytes, signal });
  const imageUrl = '/iris/api/core/artifact/' + artifact.id + '/media';
  const text = `已导入图片（${artifact.metadata.width}×${artifact.metadata.height}），原文件保留。\n作品ID：${artifact.id}`;
  return { ok: true, storage: 'core', artifact, artifactId: artifact.id, artifactIds: [artifact.id], imageUrl, text,
    blocks: [{ type: 'text', text: text + `\n图片：${imageUrl}` }] };
});

/* ---------- 🖼️ 画图 ---------- */
async function imageAction(host, args, { signal, core }, editing = false) {
  if (editing && !args.source_artifact_id) throw new Error('iris: 改图必须提供 source_artifact_id');
  const { providerInput, sourceArtifactId } = normalizeGenerationInput('image', {
    prompt: args.prompt, size: optionalActionText(args.size), n: args.n,
    ...(args.workflow_parameters !== undefined ? { model_ref: args.model, workflow_parameters: args.workflow_parameters } : {}),
    ...(editing ? { source_artifact_id: args.source_artifact_id } : {})
  });

  const imageProviders = selectProviders(cap.CAPABILITIES.IMAGE, '图像', args.model);
  const routes = imageProviders.map((provider) => imageRoute(provider, args));
  if (args.workflow_sha !== undefined && (typeof args.workflow_sha !== 'string' || routes.length !== 1
      || projectComfyWorkflow(routes[0].provider.comfyWorkflow)?.sha256 !== args.workflow_sha)) {
    throw Object.assign(new Error('工作流已变化，请重新选择并核对参数'), { code: 'IRIS_CONFIG_CHANGED' });
  }
  if (providerInput.workflow_parameters !== undefined) {
    if (!models.parseModelRef(args.model) || routes.length !== 1 || routes[0].protocol !== 'comfyui') {
      throw new TypeError('工作流参数需要明确选择一个 ComfyUI 工作流');
    }
    compileComfyWorkflow(routes[0].provider.comfyWorkflow, providerInput);
  }
  const submitted = await submitCoreImage(core, routes, providerInput, signal, sourceArtifactId);
  const firstArtifactId = submitted.task.artifactIds[0];
  const ready = submitted.task.outcome === 'succeeded'
    && submitted.task.deliveryState === 'ready' && Boolean(firstArtifactId);
  return {
    ok: true, storage: 'core', taskId: submitted.task.id, model: submitted.model,
    providerId: submitted.provider.id, remoteTaskId: submitted.task.remoteTaskId || null,
    artifactIds: submitted.task.artifactIds,
    ...(sourceArtifactId ? { sourceArtifactId } : {}),
    ...(ready ? { imageUrl: '/iris/api/core/artifact/' + encodeURIComponent(firstArtifactId) + '/media' } : {}),
    text: ready
      ? '[iris] 图像任务已完成（' + submitted.model + '，Core task: ' + submitted.task.id + '）'
      : '[iris] 图像任务已提交并由 Core 后台观察（' + submitted.model + '，Core task: ' + submitted.task.id + '）'
  };
}
register('image', imageAction);
register('image_edit', (host, args, context) => imageAction(host, args, context, true));

/* ---------- 🎬 视频生成 ---------- */
register('video', async (host, args, { signal, core }) => {
  const prompt = String(args.prompt || '').trim();
  const frame = await resolveFirstFrameFile(host, args, signal);
  const providers = selectProviders(cap.CAPABILITIES.VIDEO, '视频', args.model);
  const routes = providers.map((provider) => videoRoute(provider, args, frame));
  // 请求子类型决定候选过滤；池中存在 s2v 不影响普通视频。
  const hasAudioPath = Boolean(String(args.audio_path || '').trim());
  const s2v = hasAudioPath || (args.model && /s2v/i.test(String(args.model)));
  // B-7：audio_path 与选中模型必须语义一致。若用户提供了音频却选中非 s2v 模型，
  // 旧实现会落入 else 分支静默丢弃 audio_path 并生成普通视频（可能产生非预期计费）。
  // 这里在受理边界与任何网络调用之前明确拒绝，不猜测用户意图。
  if (hasAudioPath && args.model && routes.some((route) => !route.s2vModel)) {
    const mismatched = routes.filter((route) => !route.s2vModel).map((route) => route.model).join(', ');
    throw new Error('iris: audio_path 只能配合支持 s2v 数字人的模型；当前候选 ' + mismatched
      + ' 不是 s2v 模型。请改用 s2v 模型（如 wan2.2-s2v），或移除 audio_path 走文生/图生视频。');
  }
  const coreRoutes = routes.filter((route) => route.isS2V === Boolean(s2v));
  if (!coreRoutes.length) {
    throw new Error(s2v ? 'iris: 未配置可用 s2v 数字人模型' : 'iris: 当前视频候选只有 s2v 数字人模型；请使用 audio_path 的数字人入口');
  }
  const submitted = await submitCoreVideo(core, coreRoutes, frame, prompt, args, signal);
  const firstArtifactId = submitted.task.artifactIds[0];
  const ready = submitted.task.outcome === 'succeeded'
    && submitted.task.deliveryState === 'ready' && Boolean(firstArtifactId);
  return {
    ok: true, storage: 'core', taskId: submitted.task.id, model: submitted.model, mode: submitted.mode,
    providerId: submitted.provider.id, remoteTaskId: submitted.task.remoteTaskId || null,
    artifactIds: submitted.task.artifactIds,
    ...(ready ? { videoUrl: '/iris/api/core/artifact/' + encodeURIComponent(firstArtifactId) + '/media' } : {}),
    text: ready
      ? '[iris] 视频任务已完成（' + submitted.model + '，Core task: ' + submitted.task.id + '）'
      : '[iris] 视频任务已提交并由 Core 后台观察（' + submitted.model + '，Core task: ' + submitted.task.id + '）'
  };
});

/**
 * DSH 语音合成入口（E2）：TTS 是同步完成型——submit 内 completed，同一次调用
 * 直接交付 generated-audio Artifact（无 remote 长轮询）。整条候选链共用一个
 * voice（Core providerInput 静态；legacy 曾按候选各自取 provider.ttsVoice）。
 */
async function submitCoreTts(core, routes, normalizedInput, signal) {
  const voice = normalizedInput.voice || String(routes[0].provider.ttsVoice || '').trim();
  const { providerInput } = normalizeGenerationInput('tts', {
    text: normalizedInput.text, ...(voice ? { voice } : {})
  });
  const submitted = await core.submitProviderTaskForDsh({
    capability: 'tts',
    candidates: routes.map((route) => ({
      adapter: route.adapter,
      model: route.modelRef,
      selectionReason: route.selectionReason,
      providerBinding: providerTaskBinding(route.provider)
    })),
    providerInput,
    signal
  });
  const task = submitted.task;
  recordCoreTaskAttemptHealth(task, cap.CAPABILITIES.TTS);
  if (submitted.localError) throw taskActionError(task.id, 'Core 提交结果未能可靠落盘，已停止后续候选', submitted.localError);
  if (task.acceptance === 'unknown') throw taskActionError(task.id, '语音合成受理状态未知，禁止自动重提', task.lastError);
  if (task.acceptance === 'not_accepted') throw taskActionError(task.id, '所有候选均明确未受理', task.attempts);
  if (task.outcome === 'succeeded' && task.deliveryState === 'failed') {
    throw taskActionError(task.id, '语音已合成，但 Core Artifact 交付失败；禁止重新生成', task.lastError);
  }
  if (task.outcome !== 'succeeded' || task.deliveryState !== 'ready' || !task.artifactIds.length) {
    throw taskActionError(task.id, '语音合成没有得到可交付产物；事实已保留在 Core，未回退重提', task);
  }
  const selected = routes.find((route) => route.provider.id === task.providerId && route.modelRef === task.modelRef);
  if (!selected) throw taskActionError(task.id, 'Core Task 的供应商身份无法映射回当前路由', task);
  return { task, provider: selected.provider, model: selected.model };
}

/* ---------- 音乐生成 ---------- */
register('music', async (host, args, { signal, core }) => {
  const normalized = normalizeGenerationInput('music', {
    prompt: args.prompt,
    ...(optionalActionText(args.timeout_ms) !== undefined ? { timeout_ms: args.timeout_ms } : {}),
    ...(optionalActionText(args.retry_502) !== undefined ? { retry_502: args.retry_502 } : {}),
    ...(optionalActionText(args.retry_delay_ms) !== undefined ? { retry_delay_ms: args.retry_delay_ms } : {})
  });
  const routes = musicCandidatesFromCatalog({ providers: store.runtimeProviders(), assignments: store.assignments() }, args.model);
  const submitted = await core.submitMusicForDsh({
    candidates: routes.map(route => ({ adapter: createConfiguredProviderAdapter(route.provider), model: route.modelRef,
      selectionReason: route.selectionReason, providerBinding: providerTaskBinding(route.provider) })),
    providerInput: normalized.providerInput, musicOptions: normalized.musicOptions, signal
  });
  const task = submitted.task;
  recordCoreTaskAttemptHealth(task, cap.CAPABILITIES.MUSIC);
  if (submitted.localError) throw taskActionError(task.id, 'Music 结果未能可靠落盘', submitted.localError);
  if (task.outcome !== 'succeeded' || task.deliveryState !== 'ready') {
    if (task.outcome === 'succeeded') {
      throw taskActionError(task.id, '音乐已返回，但交付失败；可从缓存重新交付', task.lastError);
    }
    const warning = task.lastError?.httpStatus === 502 ? '。HTTP 502，无法确认上游是否已受理，重新生成可能重复计费' : '';
    throw taskActionError(task.id, `音乐未取得产物（已重试${submitted.retries}次）` + warning, task.lastError);
  }
  return { ok: true, storage: 'core', taskId: task.id, taskIds: submitted.taskIds, retries: submitted.retries,
    model: task.modelRef, providerId: task.providerId, artifactIds: task.artifactIds,
    audioUrl: '/iris/api/core/artifact/' + encodeURIComponent(task.artifactIds[0]) + '/media',
    text: `[iris] 音乐已生成（${task.modelRef}，重试${submitted.retries}次，Core task: ${task.id}）` };
});

/* ---------- 🔊 语音合成 ---------- */
register('tts', async (host, args, { signal, core }) => {
  const { providerInput } = normalizeGenerationInput('tts', {
    text: args.text, voice: optionalActionText(args.voice)
  });
  const providers = selectProviders(cap.CAPABILITIES.TTS, '语音', args.model);
  const routes = providers.map((provider) => simpleModelRoute(provider, args, cap.CAPABILITIES.TTS));
  const submitted = await submitCoreTts(core, routes, providerInput, signal);
  const firstArtifactId = submitted.task.artifactIds[0];
  return {
    ok: true, storage: 'core', taskId: submitted.task.id, model: submitted.model,
    providerId: submitted.provider.id,
    artifactIds: submitted.task.artifactIds,
    audioUrl: '/iris/api/core/artifact/' + encodeURIComponent(firstArtifactId) + '/media',
    text: '[iris] 语音已合成（' + submitted.model + '，Core task: ' + submitted.task.id + '）'
  };
});

/**
 * DSH 转写入口（E3）：上传型异步——音频先在 Host 边界上传到首选候选的临时存储
 * （签名 URL 只进 providerInput，绝不落 Core 记录），再经受理边界提交；观察/接管
 * 与人工控制面复用同一 Task/Attempt 轴；正文物化为 text/plain transcript Artifact。
 * 已知边界：临时音频 URL 属于首选候选的账号，failover 到不同账号时如实记录失败。
 */
async function submitCoreTranscribe(core, routes, normalized, signal) {
  let providerInput = normalized.providerInput;
  if (normalized.audioPath) {
    const prepared = await prepareProviderInput(routes[0].adapter, {
      model: routes[0].model, filePath: normalized.audioPath, signal
    });
    providerInput = normalizeGenerationInput('transcribe', { audio_url: prepared.url }).providerInput;
  }
  const submitted = await core.submitProviderTaskForDsh({
    capability: 'transcribe',
    candidates: routes.map((route) => ({
      adapter: route.adapter,
      model: route.modelRef,
      selectionReason: route.selectionReason,
      providerBinding: providerTaskBinding(route.provider)
    })),
    providerInput,
    signal
  });
  const task = submitted.task;
  recordCoreTaskAttemptHealth(task, cap.CAPABILITIES.TRANSCRIBE);
  if (submitted.localError) throw taskActionError(task.id, 'Core 提交结果未能可靠落盘，已停止后续候选', submitted.localError);
  if (task.acceptance === 'unknown') throw taskActionError(task.id, '转写受理状态未知，禁止自动重提', task.lastError);
  if (task.acceptance === 'not_accepted') throw taskActionError(task.id, '所有候选均明确未受理', task.attempts);
  if (task.outcome === 'succeeded' && task.deliveryState === 'failed') {
    throw taskActionError(task.id, '转写已完成，但 Core Artifact 交付失败；禁止重新生成', task.lastError);
  }
  const selected = routes.find((route) => route.provider.id === task.providerId && route.modelRef === task.modelRef);
  if (!selected) throw taskActionError(task.id, 'Core Task 的供应商身份无法映射回当前路由', task);
  if (task.acceptance === 'accepted' && task.remoteTaskId
      && ['none', 'unknown'].includes(task.outcome) && task.phase !== 'terminal') {
    await core.watchProviderTaskForDsh({ taskId: task.id, signal });
  } else if (task.outcome !== 'succeeded' || task.deliveryState !== 'ready' || !task.artifactIds.length) {
    throw taskActionError(task.id, '转写路由没有得到可观察任务或可交付产物；事实已保留在 Core，未回退重提', task);
  }
  return { task, provider: selected.provider, model: selected.model };
}

/* ---------- 👁 看图 ---------- */
register('look', async (host, args, { signal, core }) => {
  const source = normalizeVisionImageSource(args);
  const p = String(args.image_path || '').trim();
  const mt = MEDIA_TYPES[path.extname(p).toLowerCase()];
  if (source === 'image_path') {
    if (!p || !path.isAbsolute(p)) throw new Error('iris: image_path 必须是绝对路径');
    if (!mt || mt === 'image/gif') throw new Error('iris: 不支持的图片格式');
    if (!fs.existsSync(p)) throw new Error('iris: 图片不存在');
  }
  const { answer, via, model } = await askSingleVisionWithHealth(host, { model: args.model,
    question: String(args.question || '').trim() || '详细描述这张图片。',
    prepareImage: operationSignal => source === 'artifact_id'
      ? core.visionImageForDsh({ artifactId: args.artifact_id, signal: operationSignal }) : readVisionImageFile(p, mt, operationSignal), signal });
  const viaLabel = via === 'selfstack' ? 'iris 自持栈' : 'DSH 全局视觉模型';
  return { ok: true, ...(args.artifact_id ? { artifactId: args.artifact_id } : {}),
    text: `[iris] 看图回答（${model} · ${viaLabel}）：\n${answer}` };
});

/* ---------- ✂️ 裁剪 ---------- */
register('crop', async (host, args, { signal, core }) => {
  const p = String(args.image_path || '').trim();
  if (!p || !path.isAbsolute(p)) throw new Error('iris: image_path 必须是绝对路径');
  if (!fs.existsSync(p)) throw new Error('iris: 图片不存在');
  const result = await core.cropForDsh({
    imagePath: p, left: args.left, top: args.top, width: args.width, height: args.height, signal
  });
  const b64 = result.bytes.toString('base64');
  return { ok: true, text: `[iris] 裁剪完成：${result.width}x${result.height}（原区域 ${args.left},${args.top},${args.width},${args.height}）`, imageDataUrl: `data:${result.mediaType};base64,${b64}` };
});

/* ---------- 📷 像素 diff ---------- */
register('diff', async (host, args, { signal, core }) => {
  if (!args.image_a_path || !args.image_b_path) throw new Error('iris: 需要 image_a_path 和 image_b_path');
  const result = await core.diffForDsh({
    imageA: { imagePath: args.image_a_path }, imageB: { imagePath: args.image_b_path },
    grid: args.grid, topRegions: args.top_regions, signal
  });
  const { ratio, diffPixels, totalPixels, width, height, worstRegions } = result.metrics;
  const pct = (ratio * 100).toFixed(2);
  const regions = worstRegions.map((r) => `(col ${r.col},row ${r.row}) ${(r.score * 100).toFixed(1)}%`).join(' ');
  return {
    ok: true,
    artifactIds: [result.artifact.id],
    text: `[iris] 像素差异 ${pct}%（${diffPixels}/${totalPixels}px，归一化 ${width}x${height}）\n最差区域（${worstRegions.length} 格）: ${regions}`,
    imageDataUrl: `data:${result.mediaType};base64,${result.bytes.toString('base64')}`
  };
});

/* ---------- 📍 定位 ---------- */
register('locate', async (host, args, { signal, core }) => {
  const source = normalizeVisionImageSource(args);
  const p = String(args.image_path || '').trim();
  if (source === 'image_path' && (!p || !path.isAbsolute(p))) throw new Error('iris: image_path 必须是绝对路径');
  const mt = MEDIA_TYPES[path.extname(p).toLowerCase()] || 'image/png';
  const r = await runLocateRequest(host, { providers: store.pickAllFor(cap.CAPABILITIES.VISION), onRateLimit: store.recordRateLimit,
    onModelAvailability: store.recordAvailability, model: args.model,
    target: args.target, prepareImage: operationSignal => source === 'artifact_id'
      ? core.visionImageForDsh({ artifactId: args.artifact_id, signal: operationSignal }) : readVisionImageFile(p, mt, operationSignal), signal });
  const { width, height } = r;
  const provenance = args.artifact_id ? { artifactId: args.artifact_id } : {};
  if (!r.found) return { ok: true, ...provenance, text: `[iris] 在图片中未找到「${args.target}」` };
  return { ok: true, ...provenance, text: `[iris] 定位「${args.target}」：bbox (${r.x1},${r.y1},${r.x2},${r.y2}) / ${width}x${height}（${r.via} · ${r.model}）` };
});
/* ---------- 🖼️ HTML 截图 ---------- */
register('html', async (host, args, { signal, core }) => {
  const html = String(args.html || '').trim();
  if (!html) throw new Error('iris: html 不能为空');
  const browser = requireHostPort(host, 'browser', 'HTML 截图');
  const rendered = await core.htmlForDsh({ browser, html, width: args.width, height: args.height,
    fullPage: args.fullPage !== false, signal });
  const png = Buffer.from(rendered.bytes);
  return { ok: true, storage: 'core', artifactIds: [rendered.artifact.id], text: `[iris] HTML 截图完成（fullPage: ${args.fullPage !== false}）`, imageDataUrl: `data:image/png;base64,${png.toString('base64')}` };
});

/* ---------- 📄 长截图 OCR ---------- */
register('ocr', async (host, args, { signal, core }) => {
  const source = normalizeVisionImageSource(args);
  const p = String(args.image_path || '').trim();
  const mediaType = MEDIA_TYPES[path.extname(p).toLowerCase()];
  if (source === 'image_path') {
    if (!p || !path.isAbsolute(p)) throw new Error('iris: image_path 必须是绝对路径');
    if (!mediaType || mediaType === 'image/gif') throw new Error('iris: 不支持的图片格式（png/jpg/jpeg/webp）');
  }
  const result = await runOcrRequest(host, { providers: store.pickAllFor(cap.CAPABILITIES.VISION),
    onRateLimit: store.recordRateLimit, onModelAvailability: store.recordAvailability,
    prepareImage: operationSignal => source === 'artifact_id'
      ? core.visionImageForDsh({ artifactId: args.artifact_id, signal: operationSignal }) : readVisionImageFile(p, mediaType, operationSignal),
    chunkHeight: args.chunk_height, overlap: args.overlap, signal });
  return { ok: result.status !== 'failed', status: result.status,
    totalChunks: result.totalChunks, successfulChunks: result.successfulChunks,
    failedChunks: result.failedChunks, skippedChunks: result.skippedChunks,
    ...(args.artifact_id ? { artifactId: args.artifact_id } : {}), text: formatOcrResult(result) };
});

/* ---------- 📋 任务查询 ---------- */
register('status', async (host, args, { signal, core }) => {
  const requestedId = String(args.task_id || '').trim();
  if (requestedId) {
    const queryStatus = '[iris] 任务状态查询成功（读取已保存记录）。';
    const legacy = tasks.get(requestedId);
    if (legacy) {
      const lines = [queryStatus, `[${legacy.cap}] ${legacy.id} · ${legacy.status}${legacy.progress ? ' · ' + legacy.progress : ''} · ${legacy.model}`];
      if (legacy.prompt) lines.push('prompt: ' + String(legacy.prompt).slice(0, 120));
      if (legacy.error) lines.push('历史任务错误: ' + legacy.error);
      if ((legacy.files || []).length) lines.push('files:\n' + legacy.files.map((f) => path.join(outputDir(), f)).join('\n'));
      const links = mediaLinksOf(legacy);
      if (links.length) lines.push('links:\n' + links.join('\n'));
      return { ok: true, storage: 'legacy', taskId: legacy.id, text: lines.join('\n') };
    }
    if (/^task_[a-f0-9]{24}$/.test(requestedId)) {
      try {
        const coreTask = await core.inspectProviderTaskForDsh(requestedId, { signal });
        const lines = [queryStatus, `[${coreTask.capability}] ${coreTask.id} · Core ${coreTask.phase} · ${coreTask.outcome} / ${coreTask.deliveryState} · ${coreTask.modelRef || '未选择模型'}`];
        if (coreTask.lastError) lines.push('历史任务错误: ' + coreTask.lastError.safeMessage);
        if (coreTask.remoteTaskId) lines.push('remoteTask: ' + coreTask.remoteTaskId);
        if (coreTask.artifactIds.length) {
          lines.push('artifacts:\n' + coreTask.artifactIds.map((id) => id + ' · /iris/api/core/artifact/' + encodeURIComponent(id) + '/media').join('\n'));
        }
        return { ok: true, storage: 'core', taskId: coreTask.id, artifactIds: coreTask.artifactIds, text: lines.join('\n') };
      } catch (_) { /* 对外统一为不存在，不暴露 Core 数据根 */ }
    }
    throw new Error('iris: 没有这个任务：' + args.task_id);
  }

  const legacyRows = tasks.list().slice(0, 5).map((task) => ({
    at: task.createdAt,
    text: `[${task.cap}] ${task.id} · ${task.status} · ${task.model}`
  }));
  let coreRows = [];
  try {
    const snapshot = await core.coreSnapshotForDsh({ limit: 5, signal });
    coreRows = (snapshot.tasks.recent || []).map((task) => ({
      at: task.updatedAt,
      text: `[${task.capability}] ${task.id} · Core ${task.phase} · ${task.outcome} / ${task.deliveryState} · ${task.modelRef || '未选择模型'}`
    }));
  } catch (_) { /* legacy 查询仍然可用 */ }
  const rows = legacyRows.concat(coreRows)
    .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
    .slice(0, 5);
  return { ok: true, text: rows.length ? rows.map((item) => item.text).join('\n') : '[iris] 还没有生成任务记录。' };
});

/* ---------- Task v2 人工接管 ---------- */
register('task_reobserve', async (host, args) => {
  const id = String(args.task_id || '').trim();
  const task = tasks.get(id);
  if (!task || !tasks.isV2Task(task)) throw new Error('iris: 找不到可接管的 Task v2');
  if (task.acceptance !== 'accepted' || !task.remoteTaskId) throw new Error('iris: 缺少已受理证据或远端任务 ID，不能重新观察');
  if (task.outcome === 'succeeded') throw new Error('iris: 生成已经成功，请使用重新交付');
  if (task.outcome === 'failed' || task.outcome === 'canceled') throw new Error('iris: 任务已有明确终态，不能重新观察');
  const provider = store.providerById(task.providerId);
  const deps = provider && taskPollDeps(provider, task);
  if (!deps) throw new Error('iris: 对应供应商或轮询协议不可用');
  tasks.watch(task, deps);
  return { ok: true, taskId: id, text: '[iris] 已重新观察远端任务；不会重新提交生成请求。' };
});

register('task_redeliver', async (host, args, { signal, core }) => {
  const id = String(args.task_id || '').trim();
  const task = tasks.get(id);
  if (!task || !tasks.isV2Task(task)) throw new Error('iris: 找不到可重新交付的 Task v2');
  if (task.outcome !== 'succeeded' || task.deliveryState !== 'failed') throw new Error('iris: 任务不处于生成成功但交付失败状态');
  if (!task.remoteTaskId) throw new Error('iris: 该同步结果没有可重新获取的远端任务 ID，请重新从原始输入发起');
  const provider = store.providerById(task.providerId);
  const deps = provider && taskPollDeps(provider, task);
  if (!deps || task.cap === 'transcribe') throw new Error('iris: 对应供应商或产物交付协议不可用');
  tasks.prepareRedelivery(id);
  try {
    tasks.beginDelivery(id);
    const result = providerPollTaskView(await deps.poll({ remoteTaskId: task.remoteTaskId, signal }));
    if (!result.done) throw new Error('远端结果暂未就绪，请先重新观察');
    if (!result.ok) throw new Error(result.message || '供应商当前无法返回成功产物');
    if (!(result.urls || []).length) throw new Error('供应商未返回可交付的结果 URL');
    const files = await deps.onSuccess(tasks.get(id), result);
    tasks.completeDelivery(id, files);
    return { ok: true, taskId: id, files, text: '[iris] 产物已重新交付；未重新生成。' };
  } catch (error) {
    const current = tasks.get(id);
    if (current && current.outcome === 'succeeded' && current.deliveryState !== 'failed') tasks.failDelivery(id, error);
    throw new Error('iris: 重新交付失败：' + String((error && error.message) || error));
  }
});

register('task_ack_attention', async (_host, args) => {
  const id = String(args.task_id || '').trim();
  const task = tasks.get(id);
  if (!task || !tasks.isV2Task(task)) throw new Error('iris: 找不到可标为已读的 Task v2');
  tasks.acknowledgeAttention(id, 'read');
  return { ok: true, taskId: id, text: '[iris] 提醒已标为已读；任务事实未改变，可在历史详情中恢复提醒。' };
});

register('task_restore_attention', async (_host, args) => {
  const id = String(args.task_id || '').trim();
  const task = tasks.get(id);
  if (!task || !tasks.isV2Task(task)) throw new Error('iris: 找不到可恢复提醒的 Task v2');
  tasks.restoreAttention(id);
  return { ok: true, taskId: id, text: '[iris] 已恢复任务提醒。' };
});

register('task_manual_retry', async (host, args, { signal, core }) => {
  const id = String(args.task_id || '').trim();
  if (args.confirm_duplicate_charge !== true) throw new Error('iris: 必须明确确认本次操作可能产生重复任务或重复费用');
  const task = tasks.get(id);
  if (!task || !tasks.isV2Task(task)) throw new Error('iris: 找不到可重试的 Task v2');
  const state = deriveUserState(task);
  if (!['needs_attention', 'failed', 'canceled'].includes(state)) throw new Error('iris: 当前状态不需要重新生成');
  if (tasks.attentionDisposition(task).status === 'acknowledged') {
    throw new Error('iris: 该提醒已经处理；如需再次操作，请先恢复提醒');
  }
  let action;
  let retryArgs;
  if (task.cap === 'image' && task.prompt) {
    action = 'image';
    retryArgs = { prompt: task.prompt, size: task.size || undefined, n: task.count || 1 };
  } else if (task.cap === 'video' && task.mode === 't2v' && task.prompt) {
    action = 'video';
    retryArgs = { prompt: task.prompt, size: task.size || undefined, duration: task.duration || undefined };
  } else {
    throw new Error('iris: 该任务的原始输入无法无损重建，请从原始文件或文本手动发起新任务');
  }
  if (task.modelRef) retryArgs.model = task.modelRef;
  retryArgs._retryOf = id;
  try {
    const result = await runAction(host, action, retryArgs, { signal, core });
    if (result.taskId) tasks.linkManualRetry(id, result.taskId);
    return { ...result, retryOf: id, text: (result.text || '[iris] 已创建新任务')
      + '\n[iris] 原任务提醒已归档，并保留新旧任务关联；本次新任务可能与远端未知任务重复。' };
  } catch (error) {
    if (error && error.taskId) {
      try { tasks.linkManualRetry(id, error.taskId); } catch (_) {}
    }
    throw error;
  }
});

/* ---------- 🧹 任务清理（阶段 4 续：元数据删除，产物文件默认保留） ---------- */

/** 扫描 outputs/ 里不被任何任务记录引用的孤儿文件（files[] + media[].file 并集） */
function scanOrphanArtifacts() {
  const dir = outputDir();
  if (!fs.existsSync(dir)) return { files: [], bytes: 0 };
  const referenced = new Set();
  for (const t of tasks.all()) {
    for (const f of t.files || []) referenced.add(path.basename(f));
    for (const m of t.media || []) referenced.add(path.basename(m.file));
    for (const a of t.attachments || []) if (a.file) referenced.add(path.basename(a.file));
  }
  for (const item of artifacts.all()) referenced.add(path.basename(item.file));
  const files = [];
  let bytes = 0;
  for (const name of fs.readdirSync(dir)) {
    const abs = path.join(dir, name);
    let st;
    try { st = fs.statSync(abs); } catch (_) { continue; }
    if (!st.isFile()) continue;
    if (referenced.has(name)) continue;
    files.push({ name, bytes: st.size });
    bytes += st.size;
  }
  return { files, bytes };
}

/** 删除单条任务记录（仅终态；运行中须先取消）。只删元数据，产物文件保留。 */
register('tasks_delete', async (host, args) => {
  const id = String(args.task_id || '').trim();
  if (!id) throw new Error('iris: task_id 不能为空');
  const r = tasks.remove(id);
  if (!r.ok) throw new Error('iris: ' + r.reason);
  return { ok: true, removed: 1, text: `[iris] 已删除任务记录 ${id}（产物文件保留在 outputs/）` };
});

/**
 * 批量清理任务记录：scope = completed（所有终态）| older_than（早于 days 天）| all（等同 completed，运行中受保护）。
 * 只删元数据，绝不动运行中任务，产物文件默认保留。
 */
register('tasks_clear', async (host, args) => {
  const scope = String(args.scope || 'completed').trim();
  if (!['completed', 'older_than', 'all'].includes(scope)) throw new Error('iris: scope 需为 completed/older_than/all');
  let removed;
  if (scope === 'older_than') {
    const days = Number(args.days);
    if (!Number.isFinite(days) || days < 0) throw new Error('iris: days 需为非负数字');
    const cutoff = Date.now() - days * 86400000;
    removed = tasks.prune((t) => new Date(t.createdAt).getTime() < cutoff);
  } else {
    // completed / all：删除全部终态记录（运行中永不被 prune 命中）
    removed = tasks.prune(() => true);
  }
  return { ok: true, removed: removed.length, text: `[iris] 已清理 ${removed.length} 条任务记录（作品仍可在作品库查看）` };
});

/** 重新扫描 outputs/，补录旧作品并移除已经不存在的索引。 */
register('artifacts_reindex', async () => {
  const result = artifacts.reindex();
  return { ok: true, ...result, text: `[iris] 作品库已刷新：找回 ${result.added} 个，移除 ${result.missing} 个失效索引，共 ${result.total} 个作品` };
});

/** 删除一件作品及其文件；任务历史不会随之删除。 */
register('artifacts_delete', async (_host, args) => {
  const id = String(args.artifact_id || '').trim();
  if (!id) throw new Error('iris: artifact_id 不能为空');
  const result = artifacts.remove(id);
  if (!result.ok) throw new Error('iris: ' + result.reason);
  return { ok: true, removed: 1, text: `[iris] 已删除作品 ${result.file}；任务历史保留` };
});

/** 清空作品库及其文件；客户端必须单独二次确认。 */
register('artifacts_clear', async () => {
  const result = artifacts.clear();
  return { ok: result.failed === 0, ...result, text: `[iris] 已删除 ${result.deleted} 个作品，释放 ${(result.bytes / 1048576).toFixed(1)}MB${result.failed ? `；${result.failed} 个删除失败并保留索引` : ''}` };
});

/** 孤儿产物报告：outputs/ 里无任务引用的文件 + 总占用（只读，不删） */
register('tasks_orphans', async () => {
  const { files, bytes } = scanOrphanArtifacts();
  const mb = (bytes / 1048576).toFixed(1);
  if (!files.length) return { ok: true, count: 0, bytes: 0, text: '[iris] 没有孤儿产物，outputs/ 干净。' };
  const preview = files.slice(0, 12).map((f) => `  ${f.name} (${(f.bytes / 1024).toFixed(0)}KB)`).join('\n');
  return {
    ok: true, count: files.length, bytes,
    text: `[iris] ${files.length} 个孤儿产物，共 ${mb}MB：\n${preview}${files.length > 12 ? `\n  … 另 ${files.length - 12} 个` : ''}`
  };
});

/** 删除孤儿产物文件（不可逆，客户端须二次确认）。任务记录不动。 */
register('tasks_purge_orphans', async () => {
  const { files, bytes } = scanOrphanArtifacts();
  const dir = outputDir();
  let deleted = 0;
  for (const f of files) {
    try { fs.rmSync(path.join(dir, f.name), { force: true }); deleted++; } catch (_) { /* 单个失败不阻断 */ }
  }
  return { ok: true, deleted, bytes, text: `[iris] 已删除 ${deleted} 个孤儿产物，释放 ${(bytes / 1048576).toFixed(1)}MB` };
});

/* ---------- 👁 重看（GUI：只查 iris 自己的任务产物，无会话上下文） ---------- */
register('relook', async (host, args, { signal, core }) => {
  const id = String(args.attachment_id || '').trim();
  if (!id) throw new Error('iris: attachment_id 不能为空');
  const question = String(args.question || '').trim();
  if (!question) throw new Error('iris: question 不能为空');
  const { answer, via, model } = await askSingleVisionWithHealth(host, { question, model: args.model,
    async prepareImage(operationSignal) {
      // GUI 没有会话上下文；记录扫描也在预取消检查及整体预算之后执行。
      let hit;
      for (const task of tasks.all()) {
        for (const attachment of task.attachments || []) {
          if (attachment.attachmentId === id) {
            const absPath = path.join(store.irisHome(), 'outputs', attachment.file);
            if (fs.existsSync(absPath)) { hit = { absPath, mediaType: attachment.mediaType }; break; }
          }
        }
        if (hit) break;
      }
      if (!hit) throw new Error('iris: 图片引用不可用');
      const mt = hit.mediaType || MEDIA_TYPES[path.extname(hit.absPath).toLowerCase()] || 'image/png';
      return readVisionImageFile(hit.absPath, mt, operationSignal);
    }, signal });
  const viaLabel = via === 'selfstack' ? 'iris 自持栈' : 'DSH 全局视觉模型';
  return { ok: true, text: `[iris] 重看回答（${model} · ${viaLabel}）：\n${answer}` };
});

/* ============ 供应商管理动作（阶段 6 条目 3-5） ============ */

/** 列出全部供应商及其模型池（管理 GUI 用；apiKey 只给 hint） */
register('providers_list', async (host, args) => {
  const list = store.allProviders();
  const connections = list.some(provider => provider.dshProvider) && hasHostPort(host, 'providerConnections')
    ? await host.ports.providerConnections.list() : [];
  return {
    ok: true,
    setupSuggested: Object.keys(store.assignments()).length === 0 && list.every(provider => models.providerModels(provider).length === 0),
    providers: list.map((p) => ({
      id: p.id,
      name: p.name || p.id,
      type: p.type || 'openai',
      baseUrl: p.dshProvider ? (connections.find(item => item.provider === p.dshProvider.provider
        && item.settingsNs === p.dshProvider.settingsNs)?.baseUrl || '') : p.baseUrl,
      ...(p.dshProvider ? { dshProvider: p.dshProvider,
        connection: connections.find(item => item.provider === p.dshProvider.provider && item.settingsNs === p.dshProvider.settingsNs)
          || { available: false, reason: 'DSH 原连接不可用，请检查宿主供应商设置' } } : {}),
      mediaBaseUrl: p.mediaBaseUrl || '',
      enabled: p.enabled !== false,
      auth: p.auth === 'none' ? 'none' : 'bearer',
      ...selectMediaProtocol(p),
      visionInput: p.visionInput || null,
      directory: modelDirectorySummary(p),
      apiKeyHint: p.dshProvider ? '由 DSH 管理' : p.apiKeyEnv ? '由环境变量提供' : String(p.apiKey || '').length <= 8 ? '****' : String(p.apiKey).slice(0, 3) + '****' + String(p.apiKey).slice(-4),
      models: models.providerModelsWithDirectory(p).map((m) => ({
        id: m.id,
        capabilities: m.capabilities,
        ...(m.directoryOnly ? { directoryOnly: true } : {}),
        ...(m.catalogStatus ? { catalogStatus: m.catalogStatus } : {}),
        ...(m.imageProtocol !== undefined ? { imageProtocol: m.imageProtocol } : {}),
        ...comfySummaryForModel(p, m.id),
        ...(m.musicProtocol !== undefined ? { musicProtocol: m.musicProtocol } : {}),
        ...(m.visionInput !== undefined ? { visionInput: m.visionInput } : {}),
        ...(m.capabilities.includes(cap.CAPABILITIES.VISION) ? { visionInputEffective: visionInputLimits(p, m.id) } : {}),
        ...(m.capabilities.includes(cap.CAPABILITIES.IMAGE) ? { imageRouting: imageRoutingForModel(p, m.id) } : {}),
        verified: m.verified || null,
        health: Object.fromEntries(m.capabilities.map((capability) => [
          capability, store.modelHealth(p.id, m.id, capability)
        ])),
        source: m.source || 'auto'
      })),
      capabilities: store.capabilitiesOf(p)
    }))
  };
});

register('providers_host_connections', async host => {
  if (!hasHostPort(host, 'providerConnections')) return { ok: true, connections: [],
    note: '当前 DSH 未提供连接复用接口，请手动添加 Iris 供应商' };
  return { ok: true, connections: await host.ports.providerConnections.list() };
});

/** Explicit template save; no provider request or model execution. */
register('providers_save_comfy_workflow', async (_host, args) => {
  if (Object.keys(args).some(key => !['id', 'model_id', 'workflow', 'expectedSha', 'enableAutomatic'].includes(key))) throw new TypeError('工作流保存包含不支持的字段');
  const entry = store.setComfyWorkflow(args.id, args.model_id, args.workflow, {
    expectedSha: args.expectedSha, enableAutomatic: args.enableAutomatic
  });
  return { ok: true, modelId: entry.id, comfyWorkflow: projectComfyWorkflow(entry.comfyWorkflow),
    text: '工作流已保存；未执行生成' + (args.enableAutomatic ? '，图片功能已使用自动池' : '，功能池设置保持') };
});

/** Uses only an already saved connection. /object_info never enqueues a prompt. */
register('providers_check_comfy_workflow', async (_host, args, { signal }) => {
  if (Object.keys(args).some(key => !['id', 'model_id', 'workflow', 'workflow_parameters'].includes(key))
      || (args.workflow !== undefined) === (args.model_id !== undefined)) throw new TypeError('请选择已保存工作流或导入一份草稿进行检查');
  const provider = store.providerById(args.id);
  if (!provider) throw new TypeError('请先保存并启用 ComfyUI 连接');
  const route = args.workflow !== undefined ? provider : providerForImageModel(provider, args.model_id);
  if (route.mediaProtocol !== 'comfyui') throw new TypeError('此检查仅用于 ComfyUI 连接');
  const file = path.join(store.irisHome(), 'providers.json'), before = fs.readFileSync(file);
  const workflow = compileComfyWorkflow(args.workflow !== undefined ? args.workflow : route.comfyWorkflow,
    { workflow_parameters: args.workflow_parameters });
  const scrub = createProviderSecretScrubber([route]);
  const report = await inspectComfyWorkflow(createComfyUiClient(route), workflow, { signal });
  signal?.throwIfAborted();
  if (!fs.readFileSync(file).equals(before)) throw Object.assign(new Error('检查期间配置已变化，请重新检查'), { code: 'IRIS_CONFIG_CHANGED' });
  return { ok: true, report: scrub(report) };
});

/** 新增/更新供应商 */
register('providers_upsert', async (host, args) => {
  const id = args.id || undefined;
  const patch = { id };
  const allowed = ['auth', 'name', 'type', 'baseUrl', 'mediaBaseUrl', 'apiKey', 'enabled', 'mediaProtocol',
    'imageModel', 'videoModel', 'ttsModel', 'transcribeModel', 'visionModel', 'visionInput', 'models'];
  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(args, key)) patch[key] = args[key];
  }
  if (Object.hasOwn(patch, 'auth') && !['none', 'bearer'].includes(patch.auth)) throw new TypeError('认证方式必须为 bearer 或 none');
  if (Object.hasOwn(args, 'dshProvider')) {
    patch.dshProvider = normalizeDshProvider(args.dshProvider);
    const source = requireHostPort(host, 'providerConnections', '复用 DSH 供应商连接');
    const connection = (await source.list()).find(item => item.provider === patch.dshProvider.provider
      && item.settingsNs === patch.dshProvider.settingsNs);
    if (!connection?.available) throw new Error(connection?.reason || 'DSH 连接不可用');
    if (!['dashscope', 'openai-images', 'openai-chat-images', 'openai-responses-images'].includes(patch.mediaProtocol)) {
      throw new Error('复用 DSH 连接时请明确选择媒体协议');
    }
  }
  if (!id && !Object.prototype.hasOwnProperty.call(patch, 'enabled')) patch.enabled = true;
  const saved = store.upsert(patch);
  return { ok: true, providerId: saved.id };
});

/** 删除供应商 */
register('providers_remove', async (host, args) => {
  const ok = store.removeProvider(String(args.id || ''));
  return { ok, removed: ok };
});

/** 设置某供应商的模型池（覆盖显式 models） */
register('providers_set_models', async (host, args) => {
  const p = store.setProviderModels(String(args.id || ''), Array.isArray(args.models) ? args.models : []);
  if (!p) throw new Error('iris: 供应商不存在');
  return { ok: true };
});

/**
 * 模型发现：读取供应商目录 → 明确能力元数据 → 合并模型池。
 * 免费只读；拉不到/不支持则原样保留现有池（优雅降级），报人话错误。
 */
register('providers_discover', async (host, args, { signal, core }) => {
  const p = store.providerById(String(args.id || ''));
  if (!p) throw new Error('iris: 供应商不存在或未启用');
  const [updated] = await store.refreshProviderDirectories({ providerId: p.id, force: true, signal });
  if (updated.error) throw new Error('iris: 模型发现失败（保留现有池）：' + updated.error);
  const entries = updated.directory.models;
  const mediaCount = entries.filter((model) => model.capabilities.length).length;
  store.mergeDiscoveredModels(p.id, entries);
  return { ok: true, total: entries.length, media: mediaCount,
    text: `[iris] ${p.name}：发现 ${entries.length} 个模型，${mediaCount} 个有能力声明；未标注模型请在模型池中设置能力` };
});

/** 只更新目录快照；新增项在管理视图待确认，不改模型用途与功能名单。 */
register('providers_sync_directory', async (host, args, { signal, core }) => {
  const id = String(args.id || '').trim();
  if (!store.providerById(id)) throw new Error('iris: 供应商不存在或连接未就绪');
  const [result] = await store.refreshProviderDirectories({ providerId: id, force: args.force === true, signal });
  if (result.error) return { ok: true, synced: false, error: result.error,
    text: '目录同步失败，已保留上次完整目录：' + result.error };
  return { ok: true, synced: true, refreshed: result.refreshed,
    text: result.refreshed ? '模型目录已同步；新模型仍需确认用途' : '目录仍在有效期内',
    directory: modelDirectorySummary(store.providerById(id)) };
});

/** 能力实测（红色测试图）：对某供应商的 vision 模型跑 testVisionCapability */
register('providers_test_vision', async (host, args, { signal, core }) => {
  const p = store.providerById(String(args.id || ''));
  if (!p) throw new Error('iris: 供应商不存在');
  const vision = models.providerModels(p).find(m => m.capabilities.includes(cap.CAPABILITIES.VISION));
  if (!vision) return { ok: true, tested: false, text: '该供应商未配置 vision 模型，跳过' };
  const model = vision.id;
  if (args.confirm_paid !== true) throw new Error('iris: 视觉实测会发起真实供应商请求，请先明确确认');
  const r = await probeVisionModel(p, model, visionImageFromDataUrl(RED_TEST_IMAGE), { timeoutMs: 15000, signal, onModelAvailability: store.recordAvailability });
  store.setModelVerified(p.id, model, cap.CAPABILITIES.VISION, {
    ok: r.ok,
    note: r.ok ? '认出红色测试图' : (r.error || '未识别出红色'),
    category: r.category,
    status: r.status
  });
  return {
    ok: true,
    tested: true,
    passed: r.ok,
    text: r.ok
      ? `[iris] 视觉能力实测通过：模型认出红色测试图（${model}）`
      : `[iris] 视觉能力实测未通过：${r.error || '未识别出红色'}`
  };
});

/* ============ 模型池逐模型管理（阶段 9 P3：手动增删改 + 逐能力实测） ============ */

/** 按能力实测单个模型；返回 {ok, note}。真实调用仅在 UI 明确确认后执行。 */
async function probeModel(host, p, modelId, capability, signal) {
  if (capability === cap.CAPABILITIES.MUSIC) {
    return { skipped: true, ok: false, note: 'Music 不发起小样本探测；请通过音乐功能提交实际创作要求' };
  }
  if (capability === cap.CAPABILITIES.VISION) {
    const r = await probeVisionModel(p, modelId, visionImageFromDataUrl(RED_TEST_IMAGE), { timeoutMs: 15000, signal, onModelAvailability: store.recordAvailability });
    return {
      ok: r.ok,
      note: r.ok ? '认出红色测试图' : (r.error || '未识别出红色'),
      category: r.category,
      status: r.status
    };
  }
  if (capability === cap.CAPABILITIES.TRANSCRIBE) {
    return { skipped: true, ok: false, note: '需真实音频；可用 CLI models test --capability transcribe --input 提供素材进行实测恢复' };
  }
  if (capability === cap.CAPABILITIES.TTS) {
    const issue = selectMediaProtocol(p).mediaProtocol === 'dashscope' && dashscopeTtsInputIssue(modelId);
    if (issue) return { skipped: true, ok: false, note: issue };
    const providerAdapter = createConfiguredProviderAdapter(p, { allowRateLimited: true });
    const submitted = await invokeProviderOperation(providerAdapter, 'submit', {
      capability: 'tts', model: modelId, input: { text: '你好' }, signal
    });
    const value = submitted.kind === 'completed' ? submitted.value : null;
    const ok = Boolean(value && (value.audioUrl || value.audioB64));
    return { ok, note: ok ? '合成返回音频' : (submitted.error?.safeMessage || '无音频返回'),
      category: submitted.error?.category, httpStatus: submitted.error?.httpStatus };
  }
  if (capability === cap.CAPABILITIES.IMAGE) {
    p = providerForImageModel(p, modelId);
    if (p.mediaProtocol === 'comfyui') return { skipped: true, ok: false, note: 'ComfyUI 请在画图表单选择工作流验证，以持久 Task 保留受理与结果；只读工作流检查不生成图片' };
    const providerAdapter = createConfiguredProviderAdapter(p, { allowRateLimited: true, modelId });
    const submitted = await invokeProviderOperation(providerAdapter, 'submit', {
      capability: 'image', model: modelId,
      input: {
        prompt: providerAdapter.protocol === 'openai-images' ? 'red circle' : '红色圆形',
        ...(['openai-chat-images', 'openai-responses-images'].includes(providerAdapter.protocol) ? {} : {
          size: providerAdapter.protocol === 'openai-images' ? '256x256' : '512*512'
        }),
        n: 1
      },
      signal
    });
    if (submitted.kind === 'completed') {
      const items = Array.isArray(submitted.value?.items) ? submitted.value.items : [];
      return { ok: items.length > 0, note: items.length ? '生成返回图片' : '无图片返回' };
    }
    if (submitted.kind !== 'accepted') {
      return {
        ok: false,
        note: submitted.error?.safeMessage || '提交未被确认受理',
        category: submitted.error?.category,
        httpStatus: submitted.error?.httpStatus
      };
    }
    for (let i = 0; i < 20; i++) {
      throwIfAborted(signal);
      await new Promise((resolve) => setTimeout(resolve, 3000));
      const polled = await invokeProviderOperation(providerAdapter, 'poll', {
        capability: 'image', remoteTaskId: submitted.remoteTaskId, signal
      });
      if (polled.kind === 'pending') continue;
      if (polled.kind === 'succeeded') {
        return { ok: polled.artifacts.length > 0, note: polled.artifacts.length ? '生成成功' : '无图片返回' };
      }
      return {
        ok: false,
        note: polled.error?.safeMessage || ('生成终态：' + polled.kind),
        category: polled.error?.category,
        httpStatus: polled.error?.httpStatus
      };
    }
    return { ok: false, note: '生成超时（>60s）' };
  }
  if (capability === cap.CAPABILITIES.VIDEO) {
    return { skipped: true, ok: false, note: '视频提交即可能计费；可用 CLI models test --capability video-gen --input 提供素材进行实测恢复' };
  }
  return { ok: false, note: '未知能力' };
}

/** 手动添加模型到池；省略或清空能力时保留未标注模型。 */
register('providers_add_model', async (host, args) => {
  const id = String(args.id || '');
  const modelId = String(args.model_id || '').trim();
  if (!modelId) throw new Error('iris: model_id 不能为空');
  const caps = Array.isArray(args.capabilities)
    ? args.capabilities.filter((c) => cap.isKnownCapability(c))
    : undefined;
  const entry = store.addProviderModel(id, modelId, caps);
  if (!entry) throw new Error('iris: 供应商不存在');
  return { ok: true, text: `[iris] 已添加模型 ${modelId}（能力：${(caps || []).join(',') || '未标注'}）` };
});

register('providers_confirm_model', async (_host, args) => {
  const entry = store.confirmModelUsage(args.id, args.model_id, args.capabilities, {
    enableAutomatic: args.enableAutomatic, musicProtocol: args.musicProtocol
  });
  return { ok: true, model_id: entry.id, text: args.enableAutomatic
    ? '已确认模型用途，并启用所选功能的自动池' : '已确认模型用途；已有调用方式保持' };
});

/** 从池移除模型 */
register('providers_remove_model', async (host, args) => {
  const ok = store.removeProviderModel(String(args.id || ''), String(args.model_id || ''));
  if (!ok) throw new Error('iris: 模型不在池中');
  return { ok: true, text: `[iris] 已移除模型 ${args.model_id}` };
});

/** 纠正某模型的能力标签 */
register('providers_set_model_caps', async (host, args) => {
  const caps = (Array.isArray(args.capabilities) ? args.capabilities : []).filter((c) => cap.isKnownCapability(c));
  const ok = store.setModelCapabilities(String(args.id || ''), String(args.model_id || ''), caps);
  if (!ok) throw new Error('iris: 模型不在池中');
  return { ok: true, text: `[iris] ${args.model_id} 能力已设为：${caps.join(',') || '（空）'}` };
});

register('providers_set_model_image_protocol', async (host, args) => {
  const ok = store.setModelImageProtocol(String(args.id || ''), String(args.model_id || ''), args.imageProtocol);
  if (!ok) throw new Error('iris: 模型不在池中');
  return { ok: true, text: '[iris] 模型图片协议已更新' };
});

register('providers_set_model_music_protocol', async (host, args) => {
  const ok = store.setModelMusicProtocol(String(args.id || ''), String(args.model_id || ''), args.musicProtocol);
  if (!ok) throw new Error('iris: 模型不在池中');
  return { ok: true, text: '[iris] 模型音乐协议已更新' };
});

register('providers_set_model_vision_input', async (host, args) => {
  if (!Object.hasOwn(args, 'visionInput')) throw new Error('iris: 需要 visionInput 对象或 null');
  const ok = store.setModelVisionInput(String(args.id || ''), String(args.model_id || ''), args.visionInput);
  if (!ok) throw new Error('iris: 模型不在池中');
  return { ok: true, text: '[iris] 模型看图输入预算已更新' };
});

/** 逐模型实测某能力 → 存 verified（"test it, don't guess it"；用户手动触发，发现不自动跑） */
register('providers_test_model', async (host, args, { signal, core }) => {
  const p = store.providerById(String(args.id || ''));
  if (!p) throw new Error('iris: 供应商不存在或未启用');
  const modelId = String(args.model_id || '').trim();
  const capability = String(args.capability || '').trim();
  if (!modelId || !cap.isKnownCapability(capability)) throw new Error('iris: 需 model_id 与合法 capability');
  if (![cap.CAPABILITIES.VIDEO, cap.CAPABILITIES.TRANSCRIBE, cap.CAPABILITIES.MUSIC].includes(capability) && args.confirm_paid !== true) {
    throw new Error('iris: 模型实测会发起真实供应商请求，请先明确确认');
  }
  let result;
  try {
    result = await probeModel(host, p, modelId, capability, signal);
  } catch (err) {
    result = {
      ok: false,
      note: String(err && (err.safeMessage || err.message) || err),
      category: err && err.category,
      httpStatus: err && (err.httpStatus ?? err.status)
    };
  }
  if (result.skipped) {
    return { ok: true, skipped: true, passed: false, text: `[iris] ${modelId} · ${capability} 已跳过：${result.note}` };
  }
  store.setModelVerified(p.id, modelId, capability, result);
  return {
    ok: true,
    passed: result.ok,
    text: `[iris] ${modelId} · ${capability} 实测${result.ok ? '通过' : '未通过'}：${result.note}`
  };
});

/* ============ 能力分配动作（阶段 6 条目 4） ============ */

/** 查询：全部分配 + 每个能力可用的模型池（client 渲染下拉/排序） */
register('assignments_get', async (host, args) => {
  const providers = store.allProviders();
  const configured = new Set(store.providers().map(provider => provider.id));
  const connections = providers.some(provider => provider.dshProvider) && hasHostPort(host, 'providerConnections')
    ? await host.ports.providerConnections.list() : [];
  for (const provider of providers) {
    if (provider.enabled !== false && provider.dshProvider && connections.some(item => item.available
        && item.provider === provider.dshProvider.provider && item.settingsNs === provider.dshProvider.settingsNs)) {
      configured.add(provider.id);
    }
  }
  const previewProviders = providers.map(provider => provider.dshProvider ? { ...provider,
    baseUrl: connections.find(item => item.provider === provider.dshProvider.provider
      && item.settingsNs === provider.dshProvider.settingsNs)?.baseUrl } : provider);
  const pool = models.modelPool(providers, { includeHostVision: true });
  const byCap = {};
  for (const m of pool) {
    for (const c of m.capabilities) {
      if (!byCap[c]) byCap[c] = [];
      const provider = previewProviders.find(provider => provider.id === m.providerId);
      const hostResource = m.ref === models.HOST_VISION_REF;
      const protocolSupported = hostResource || supportsModelCapability(provider, m.id, c);
      const modelUnavailable = m.unavailableCapabilities?.includes(c) === true;
      const connected = hostResource ? hasHostPort(host, 'textModel') : configured.has(m.providerId);
      byCap[c].push({ ref: m.ref, id: m.id, providerId: m.providerId,
        label: m.ref === models.HOST_VISION_REF ? 'DSH 当前默认模型' : m.id + ' · ' + m.providerId,
        unavailable: !connected || !protocolSupported || m.rateLimited === true || modelUnavailable,
        modelUnavailable,
        pendingConfirmation: m.source === 'discovered', protocolSupported,
        reason: !connected ? '连接未就绪，请检查供应商或宿主服务' : !protocolSupported
          ? (c === cap.CAPABILITIES.TTS && selectMediaProtocol(provider).mediaProtocol === 'dashscope'
            && dashscopeTtsProtocolIssue(m.id)) || '当前接口协议不支持此功能'
          : modelUnavailable ? modelUnavailableReason() : m.rateLimited ? '限流冷却或额度不可用，请稍后或检查账号' : m.source === 'discovered' ? '已发现，待确认模型用途' : '',
        ...(c === cap.CAPABILITIES.IMAGE && provider ? { imageRouting: imageRoutingForModel(provider, m.id), ...comfySummaryForModel(provider, m.id) } : {}) });
    }
  }
  // order：归一化的有序分配列表（GUI 直接渲染 failover 顺序，无需处理单字符串旧格式）
  const order = {};
  for (const c of Object.values(cap.CAPABILITIES)) order[c] = store.assignmentOrder(c);
  const policies = {}, readiness = {};
  for (const capability of Object.values(cap.CAPABILITIES)) {
    const assignment = store.assignments()[capability];
    const policy = models.functionPolicy(assignment, capability);
    policies[capability] = policy;
    if (policy.mode === 'auto') order[capability] = models.orderedModels(
      models.functionModelPool(previewProviders, capability, assignment, { includeHostVision: true }),
      capability, assignment, { includeRateLimited: true, includeUnavailable: true }).map(model => model.ref);
    const options = byCap[capability] || [];
    const candidates = options.filter(model => order[capability].includes(model.ref) && !model.unavailable);
    let note = '';
    if (policy.mode === 'disabled') note = '此功能已停用，可选择自动池或手选模型';
    else if (policy.mode === 'manual' && !order[capability].length) note = '尚未选择模型，可添加所选项或改用自动池';
    else if (!options.length) note = '请先添加模型，并确认它可用于此功能';
    else if (!candidates.length) note = options.some(model => model.pendingConfirmation)
      ? '发现的模型尚待确认用途，请在供应商中确认功能'
      : options.find(model => model.reason)?.reason || '当前没有匹配的候选，请检查功能范围和模型';
    readiness[capability] = { mode: policy.mode, candidateCount: candidates.length, note };
  }
  return { ok: true, assignments: store.assignments(), order, poolByCapability: byCap, policies, readiness };
});

/**
 * 设置某能力分配：
 *   model_refs 数组 = Provider+模型复合引用的有序 failover 列表；
 *   model_ids/model_id 保留为旧客户端兼容入口。
 */
register('assignments_set', async (host, args) => {
  const capability = String(args.capability || '').trim();
  if (!capability) throw new Error('iris: capability 不能为空');
  if (Object.hasOwn(args, 'mode')) {
    const policy = store.setFunctionPolicy(capability, args.mode, { hostVision: args.hostVision });
    return { ok: true, capability, mode: policy.mode, model_refs: store.assignmentOrder(capability) };
  }
  const listArg = Array.isArray(args.model_refs) ? args.model_refs : args.model_ids;
  if (Array.isArray(listArg)) {
    const refs = listArg.map((x) => String(x || '').trim()).filter(Boolean);
    if (!store.setAssignmentOrder(capability, refs)) {
      throw new Error('iris: 分配列表含不在全局池中或不具备该能力的模型');
    }
    return { ok: true, capability, model_refs: store.assignmentOrder(capability) };
  }
  const ref = args.model_ref ? String(args.model_ref).trim() : (args.model_id ? String(args.model_id).trim() : '');
  const ok = ref ? store.setAssignment(capability, ref) : store.clearAssignment(capability);
  if (!ok) throw new Error('iris: 该模型复合引用不在全局池中或不具备此能力');
  return { ok: true, capability, model_ref: store.assignmentOrder(capability)[0] || '' };
});

/* ============ 文件选择器 L1：会话附件枚举（阶段 10） ============ */

/**
 * 枚举可选附件：当前会话的 image 附件（readSession）+ iris 自有产物（全局，兜底）。
 * 客户端传当前会话 id；读不到会话也不报错，退化为只列 iris 产物。
 */
register('attachments_list', async (host, args) => {
  const items = [];
  const seen = new Set();
  const sessionId = String(args.session_id || '').trim();
  const sessions = hasHostPort(host, 'sessions') ? host.ports.sessions : undefined;
  if (sessionId && sessions) {
    try {
      for (const a of await sessions.listImageAttachments(sessionId)) {
        if (!seen.has(a.attachmentId)) { seen.add(a.attachmentId); items.push({ ...a, source: 'session' }); }
      }
    } catch (_) {
      /* 读不到会话 → 只列 iris 产物 */
    }
  }
  // iris 自有产物（生成的图）：任何会话都能用
  for (const t of tasks.all()) {
    for (const a of t.attachments || []) {
      if (seen.has(a.attachmentId)) continue;
      seen.add(a.attachmentId);
      items.push({ attachmentId: a.attachmentId, mediaType: a.mediaType || 'image/png', name: a.file || '', source: 'iris' });
    }
  }
  return { ok: true, attachments: items };
});

/**
 * 把一个附件（会话 image 或 iris 产物）导出为宿主可读的文件路径，供工具消费。
 * iris 产物直接返回其 outputs 路径；会话附件读字节存 uploads/（按 attachmentId 哈希缓存，不重复落盘）。
 */
register('attachment_export', async (host, args, { signal, core }) => {
  const id = String(args.attachment_id || '').trim();
  if (!id) throw new Error('iris: attachment_id 不能为空');
  // 1) iris 自有产物：文件已在 outputs/
  for (const t of tasks.all()) {
    for (const a of t.attachments || []) {
      if (a.attachmentId === id) {
        const abs = path.join(store.irisHome(), 'outputs', a.file);
        if (fs.existsSync(abs)) return { ok: true, path: abs, name: a.file };
      }
    }
  }
  // 2) 会话附件：readSession 找 ref → readImage 读字节 → 存 uploads/（缓存）
  const uploads = path.join(store.irisHome(), 'uploads');
  const cached = path.join(uploads, 'att-' + id.replace(/[^a-z0-9]/gi, '').slice(-40));
  if (fs.existsSync(cached)) return { ok: true, path: cached, name: path.basename(cached) };
  const sessionId = String(args.session_id || '').trim();
  if (!sessionId) throw new Error('iris: 非 Iris 产物必须提供 session_id');
  const sessions = requireHostPort(host, 'sessions', '导出会话附件');
  const attachments = requireHostPort(host, 'attachments', '导出会话附件');
  let ref = null;
  try { ref = await sessions.findImageAttachment(sessionId, id); } catch (_) { /* 统一为未找到 */ }
  if (!ref) throw new Error('iris: 该 attachment 不在本会话中、也不是 iris 产物：' + id);
  const stored = await attachments.readImage(ref, signal);
  ensurePrivateDir(uploads);
  writePrivateFile(cached, Buffer.from(stored.data));
  return { ok: true, path: cached, name: ref.name || path.basename(cached) };
});

/* ============ 音频转写（阶段 7.2） ============ */

register('transcribe', async (host, args, { signal, core }) => {
  const normalized = normalizeGenerationInput('transcribe', {
    audio_url: args.audio_url, audio_path: args.audio_path
  }, { allowAudioPath: true });
  if (normalized.audioPath && !fs.existsSync(normalized.audioPath)) throw new Error('iris: 音频文件不存在');
  const providers = selectProviders(cap.CAPABILITIES.TRANSCRIBE, '转写', args.model);
  const routes = providers.map((provider) =>
    simpleModelRoute(provider, args, cap.CAPABILITIES.TRANSCRIBE)
  );
  const submitted = await submitCoreTranscribe(core, routes, normalized, signal);
  const firstArtifactId = submitted.task.artifactIds[0];
  const ready = submitted.task.outcome === 'succeeded'
    && submitted.task.deliveryState === 'ready' && Boolean(firstArtifactId);
  return {
    ok: true, storage: 'core', taskId: submitted.task.id, model: submitted.model,
    providerId: submitted.provider.id, remoteTaskId: submitted.task.remoteTaskId || null,
    artifactIds: submitted.task.artifactIds,
    ...(ready ? { transcriptUrl: '/iris/api/core/artifact/' + encodeURIComponent(firstArtifactId) + '/media' } : {}),
    text: ready
      ? '[iris] 音频转写已完成（' + submitted.model + '，Core task: ' + submitted.task.id + '）'
      : '[iris] 音频转写任务已提交并由 Core 后台观察（' + submitted.model + '，Core task: ' + submitted.task.id + '）'
  };
});

/* ============ 视频抽帧（阶段 7.1） ============ */

register('video_frames', async (host, args, { signal, core }) => {
  const { media: meta, frames } = await core.framesForDsh({
    videoPath: args.video_path, maxFrames: args.max_frames, targetWidth: args.target_width,
    format: optionalActionText(args.format), quality: args.quality, signal
  });
  const mime = frames[0].mediaType;
  const summary = frames.map((f, i) =>
    `帧${i + 1} @${f.atSec.toFixed(1)}s  ${f.width}x${f.height}  ${(f.bytes.length / 1024).toFixed(0)}KB`
  ).join('\n');
  // 首帧预览 base64
  const firstFrame = `data:${mime};base64,${frames[0].bytes.toString('base64')}`;
  return {
    ok: true,
    artifactIds: frames.map((frame) => frame.artifact.id),
    text: `[iris] 视频抽帧完成：${frames.length} 帧（${meta.durationSec.toFixed(1)}s ${meta.width}x${meta.height}，${mime === 'image/png' ? 'PNG' : 'JPEG'}）\n${summary}\n\n（预览为首帧；全部帧请用对话工具 iris_video_frames 获取 attachment）`,
    imageDataUrl: firstFrame
  };
});

/* ============ 多模态视频摘要（阶段 7.3，GUI 同步快速版） ============ */

register('media_summarize', async (host, args, { signal, core }) => {
  const source = normalizeSummarySource(args);
  const p = String(args.video_path || '').trim();
  if (source === 'video') {
    if (!p || !path.isAbsolute(p)) throw new Error('iris: video_path 必须是绝对路径');
    if (!fs.existsSync(p)) throw new Error('iris: 视频文件不存在');
    if (!ffmpegAvailable()) throw new Error('iris: ffmpeg/ffprobe 不可用，无法分析视频（可选安装 ffmpeg 后启用）');
  }
  const { answer, via, model, sheet, meta, frames } = await runSummaryRequest(host, {
    onRateLimit: store.recordRateLimit, onModelAvailability: store.recordAvailability,
    providers: store.pickAllFor(cap.CAPABILITIES.VISION), model: args.model, question: args.question, signal,
    async prepareMedia(operationSignal) {
      if (source === 'core-artifacts') {
        return { ...await core.summaryFramesForDsh({ frameArtifactIds: args.frame_artifact_ids, signal: operationSignal }), transcript: args.transcribe_text };
      }
      const meta = probeVideo(p);
      const frames = await extractFrames({ inputPath: p, maxFrames: Math.min(Number(args.max_frames) || 8, 12),
        targetWidth: args.target_width, format: 'jpeg', quality: 70, signal: operationSignal });
      return { meta, frames, transcript: args.transcribe_text };
    }
  });
  const viaLabel = via === 'selfstack' ? 'iris 自持栈' : 'DSH 全局视觉模型';
  const hasTrans = args.transcribe_text && String(args.transcribe_text).trim();
  return {
    ok: true,
    frames: summaryFrameRecords(frames),
    text: `[iris] 视频摘要完成（${model} · ${viaLabel}，${summaryTimelineLabel(meta)} / ${frames.length} 帧联系表${hasTrans ? ' + 转写文本' : ''}）：\n${answer}`,
    imageDataUrl: `data:image/png;base64,${sheet.buffer.toString('base64')}`
  };
});
