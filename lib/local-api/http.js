import crypto from 'node:crypto';
import path from 'node:path';
import { AUDIO_TYPES } from '../audio-flow-input.js';
import { ProviderContractError } from '../provider-contract.js';
import { WorkbenchAuthError } from '../workbench-auth.js';
import { PromptTextError } from '../workbench-prompt-text.js';

export const MAX_LOCAL_API_IMAGE_BYTES = 64 * 1024 * 1024;
export const RUN = /^run_[a-f0-9]{24}$/;
export const ARTIFACT = /^artifact_[a-f0-9]{24}$/;
export const KEY = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const IMAGE_TYPES = new Map([['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp']]);
export const AUDIO_MEDIA_TYPES = new Map(Object.entries(AUDIO_TYPES));
export const OUTBOX_ERRORS = {
  IRIS_OUTBOX_INPUT_INVALID: 400, IRIS_OUTBOX_KEY_CONFLICT: 409, IRIS_OUTBOX_FILE_EXISTS: 409,
  IRIS_OUTBOX_UNCONFIRMED: 409, IRIS_OUTBOX_UNAVAILABLE: 503
};
export const CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

export const digest = value => crypto.createHash('sha256').update(value).digest();

export class LocalApiError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'LocalApiError';
    this.code = code;
    this.status = status;
  }
}

export function fail(code, message, status) {
  throw new LocalApiError(code, message, status);
}

export function httpError(error) {
  if (error instanceof LocalApiError) return error;
  if (error instanceof PromptTextError) return new LocalApiError(error.code, error.message, error.status);
  if (error instanceof WorkbenchAuthError) return new LocalApiError(error.code, error.message, error.status);
  if (error instanceof ProviderContractError && error.category === 'invalid_request') return new LocalApiError('IRIS_CONFIG_INPUT_INVALID',
    '供应商配置或参数无效，请核对所选协议要求的 API 根地址、模型和参数', 400);
  if (/^IRIS_NETWORK_/.test(error?.code || '')) return new LocalApiError(error.code, error.message, 409);
  if (/^IRIS_PLUGIN_/.test(error?.code || '')) {
    const detail = error.code === 'IRIS_PLUGIN_INPUT_INVALID' && typeof error.publicMessage === 'string' && error.publicMessage
      ? '：' + error.publicMessage : '';
    return new LocalApiError(error.code,
      error.code === 'IRIS_PLUGIN_INPUT_INVALID' ? '业务输入不符合当前插件参数要求' + detail : '插件业务未授权、缺失或版本不一致；请读取原 Operation 并核对准确插件版本',
      error.code === 'IRIS_PLUGIN_INPUT_INVALID' ? 400 : error.code === 'IRIS_PLUGIN_OPERATION_DENIED' ? 403 : 409);
  }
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

export function reportUnexpected(error, requestId) {
  // Keep call sites for diagnosis, without the potentially private exception message or directory names.
  const frames = String(error?.stack || '').split('\n').slice(1, 7)
    .map(line => line.replace(/(?:file:\/\/)?(?:\/[^\s()]+)+(?=:\d+:\d+)/g, value => path.basename(value)));
  const code = ['IRIS_SCHEDULER_QUEUE_TIMEOUT', 'IRIS_SCHEDULER_QUEUE_FULL', 'IRIS_SCHEDULER_CLOSED'].includes(error?.code) ? error.code : undefined;
  console.error(JSON.stringify({ event: 'iris_local_api_error', requestId, ...(code ? { code } : {}), frames }));
}

export function headerCount(request, name) {
  let count = 0;
  for (let index = 0; index < request.rawHeaders.length; index += 2) {
    if (request.rawHeaders[index].toLowerCase() === name) count++;
  }
  return count;
}

export function query(url, allowed = []) {
  for (const name of url.searchParams.keys()) {
    if (!allowed.includes(name) || url.searchParams.getAll(name).length !== 1) {
      fail('IRIS_API_INPUT_INVALID', '查询参数无效或重复');
    }
  }
}

export function send(request, response, status, bytes, headers = {}) {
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

export const json = (request, response, value, status = 200) => send(request, response, status, Buffer.from(JSON.stringify(value)));

export async function readSmallJson(request, isOpen, limit = 8192) {
  if (headerCount(request, 'content-type') !== 1 || !/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers['content-type'])
      || request.headers['content-encoding'] !== undefined) fail('IRIS_API_INPUT_INVALID', '需要 UTF-8 JSON 正文');
  if (request.headers['content-length'] !== undefined && Number(request.headers['content-length']) > limit) fail('IRIS_API_INPUT_TOO_LARGE', '正文过大', 413);
  const chunks = []; let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length; if (size > limit) fail('IRIS_API_INPUT_TOO_LARGE', '正文过大', 413); chunks.push(chunk);
  }
  if (Object.keys(request.trailers).length || !isOpen()) fail('IRIS_API_INPUT_INVALID', '请求已失效');
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size))); }
  catch (_) { fail('IRIS_API_INPUT_INVALID', '需要有效 JSON'); }
}
