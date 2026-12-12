import { MAX_AUDIO_INPUT_BYTES } from '../audio-flow-input.js';
import { MAX_IMPORT_IMAGE_BYTES } from '../image-import.js';
import { projectLocalApiFlow } from '../local-api-projection.js';
import { ARTIFACT, AUDIO_MEDIA_TYPES, IMAGE_TYPES, KEY, RUN, fail, headerCount, json, query } from './http.js';

export const CREATION_TOOLS = Object.freeze({
  '/api/v0/images': 'iris_core_import_image',
  '/api/v0/runs': 'iris_core_create_run',
  '/api/v0/generations': 'iris_core_create_generation',
  '/api/v0/audio': 'iris_core_import_audio',
  '/api/v0/speeches': 'iris_core_create_speech',
  '/api/v0/transcriptions': 'iris_core_create_transcription',
  '/api/v0/music': 'iris_core_create_music',
  '/api/v0/videos': 'iris_core_create_video',
  '/api/v0/videos/i2v': 'iris_core_create_video_i2v',
  '/api/v0/videos/s2v': 'iris_core_create_video_s2v',
  '/api/v0/visions': 'iris_core_create_vision',
  '/api/v0/ocrs': 'iris_core_create_ocr',
  '/api/v0/locates': 'iris_core_create_locate',
  '/api/v0/summaries': 'iris_core_create_summarize'
});

const CREATION_COMMANDS = Object.freeze({
  '/api/v0/images': 'creation.image',
  '/api/v0/audio': 'creation.audio',
  '/api/v0/runs': 'creation.flow',
  '/api/v0/generations': 'creation.generate',
  '/api/v0/speeches': 'creation.speech',
  '/api/v0/transcriptions': 'creation.transcribe',
  '/api/v0/music': 'creation.music',
  '/api/v0/videos': 'creation.video',
  '/api/v0/videos/i2v': 'creation.videoI2v',
  '/api/v0/videos/s2v': 'creation.videoS2v',
  '/api/v0/visions': 'creation.vision',
  '/api/v0/ocrs': 'creation.ocr',
  '/api/v0/locates': 'creation.locate',
  '/api/v0/summaries': 'creation.summarize'
});

export function createCreationHandler(ctx) {
  async function create(request, response, url, caller, creationTool) {
    query(url);
    if (!Object.hasOwn(CREATION_COMMANDS, url.pathname)) fail('IRIS_API_NOT_FOUND', '没有此本地创建接口', 404);
    if (['/api/v0/visions', '/api/v0/ocrs', '/api/v0/locates', '/api/v0/summaries'].includes(url.pathname) && !ctx.visionEnabled) fail('IRIS_FLOW_VISION_ROOT_REQUIRED', '需要新的 execution init --vision 根；原根不迁移', 409);
    if (['/api/v0/videos', '/api/v0/videos/i2v', '/api/v0/videos/s2v'].includes(url.pathname) && !ctx.videoEnabled) fail('IRIS_FLOW_VIDEO_ROOT_REQUIRED', '需要新的 execution init --video 根；原根不迁移', 409);
    const isImage = url.pathname === '/api/v0/images', isAudio = url.pathname === '/api/v0/audio', upload = isImage || isAudio;
    if (!ctx.audioEnabled && url.pathname === '/api/v0/music') fail('IRIS_FLOW_MUSIC_ROOT_REQUIRED', '音乐需要 v3 及以上执行根；原根不迁移', 409);
    if (!ctx.audioEnabled && ['/api/v0/audio', '/api/v0/speeches', '/api/v0/transcriptions'].includes(url.pathname)) fail('IRIS_FLOW_AUDIO_ROOT_REQUIRED', '请使用新的音频执行根；原根不迁移', 409);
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
    if (upload && ctx.activeUploads >= 1 || ctx.localWrites >= 9) fail('IRIS_API_BUSY', '本地创建繁忙，请使用原 Key 稍后重试', 429);
    if (upload) ctx.activeUploads++;
    ctx.localWrites++;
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
      if (ctx.state !== 'open') fail('IRIS_API_UNAVAILABLE', '服务正在关闭', 503);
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
        await ctx.auth.requireArtifactCapability(caller, value.sourceArtifactId);
        ctx.auth.scope(caller, 'create', creationTool);
      } else if (url.pathname === '/api/v0/videos/s2v') {
        if (!value || typeof value !== 'object' || Array.isArray(value)
            || typeof value.sourceArtifactId !== 'string' || !ARTIFACT.test(value.sourceArtifactId)
            || typeof value.audioArtifactId !== 'string' || !ARTIFACT.test(value.audioArtifactId)) {
          fail('IRIS_API_INPUT_INVALID', '数字人视频需要当前数据根中的有效首帧图片与音频 Artifact ID');
        }
        await ctx.auth.requireArtifactCapability(caller, value.sourceArtifactId);
        await ctx.auth.requireArtifactCapability(caller, value.audioArtifactId);
        ctx.auth.scope(caller, 'create', creationTool);
      } else if (url.pathname === '/api/v0/music' && value?.retriedFromRunId !== undefined) {
        if (typeof value.retriedFromRunId !== 'string' || !RUN.test(value.retriedFromRunId)) {
          fail('IRIS_API_INPUT_INVALID', 'retriedFromRunId 必须是有效的原 Run ID');
        }
        await ctx.auth.requireFlowCapability(caller, value.retriedFromRunId);
        ctx.auth.scope(caller, 'create', creationTool);
      } else if (url.pathname === '/api/v0/summaries') {
        if (!value || typeof value !== 'object' || Array.isArray(value)
            || !Array.isArray(value.frameArtifactIds) || !value.frameArtifactIds.length || value.frameArtifactIds.length > 20
            || !value.frameArtifactIds.every(id => typeof id === 'string' && ARTIFACT.test(id))
            || new Set(value.frameArtifactIds).size !== value.frameArtifactIds.length) {
          fail('IRIS_API_INPUT_INVALID', '需要 1–20 个不重复的有效图片/视频帧 Artifact ID');
        }
        for (const frameId of value.frameArtifactIds) await ctx.auth.requireArtifactCapability(caller, frameId);
        ctx.auth.scope(caller, 'create', creationTool);
      }
      const command = CREATION_COMMANDS[url.pathname];
      const result = await ctx.application.execute(command, {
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
      response.off('close', disconnect); ctx.localWrites--;
      if (upload) ctx.activeUploads--;
    }
  }

  return Object.freeze({ create });
}
