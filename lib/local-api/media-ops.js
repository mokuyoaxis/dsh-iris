import { MAX_AUDIO_INPUT_BYTES } from '../audio-flow-input.js';
import { inspectCoreArtifactMetadata, readCoreArtifactBytes } from '../core-artifacts.js';
import { createCoreRuntime } from '../core-runtime.js';
import { readFlowRun } from '../flow-store.js';
import { MAX_IMPORT_IMAGE_BYTES } from '../image-import.js';
import { readInboxFile } from '../inbox-store.js';
import { projectLocalApiFlow } from '../local-api-projection.js';
import { exportOutboxArtifact } from '../outbox-store.js';
import { MAX_VIDEO_BYTES, VIDEO_TYPES } from '../video-flow-input.js';
import {
  ARTIFACT, AUDIO_MEDIA_TYPES, IMAGE_TYPES, KEY, MAX_LOCAL_API_IMAGE_BYTES, RUN,
  digest, fail, headerCount, json, query, readSmallJson
} from './http.js';

export function createMediaOpHandlers(ctx) {
  async function exportOutbox(request, response, caller) {
    const authorize = () => ctx.auth.scope(caller, 'create', 'iris_core_export_outbox');
    authorize();
    const key = request.headers['idempotency-key'];
    if (headerCount(request, 'idempotency-key') !== 1 || !KEY.test(key || '')) {
      fail('IRIS_API_INPUT_INVALID', 'Idempotency-Key 须为单个小写 UUIDv4');
    }
    if (ctx.localWrites >= 9) fail('IRIS_API_BUSY', '本地写入繁忙，请保留原 UUID 后重试', 429);
    ctx.localWrites++;
    const controller = new AbortController();
    const disconnect = () => { if (!response.writableFinished) controller.abort(); };
    response.once('close', disconnect);
    try {
      const value = await readSmallJson(request, ctx.isOpen, 2048);
      if (!value || Object.keys(value).sort().join(',') !== 'artifactId,name'
          || typeof value.artifactId !== 'string' || !ARTIFACT.test(value.artifactId) || typeof value.name !== 'string') {
        fail('IRIS_API_INPUT_INVALID', '出件只接受当前数据根中的 Artifact ID 和文件名');
      }
      await ctx.auth.requireArtifactCapability(caller, value.artifactId, ctx.auth.artifactAuthorization(true));
      const { receipt, replay } = await ctx.application.run('writer', runtime => runtime.run('execute', ({ dataRoot, signal }) =>
        exportOutboxArtifact(dataRoot, ctx.physicalOutbox, { key, ...value }, { signal, authorize })), { signal: controller.signal });
      const { name, artifactId, mediaType, bytes, sha256 } = receipt;
      return await json(request, response, { contractVersion: 0, name, artifactId, mediaType, bytes, sha256 }, replay ? 200 : 201);
    } finally {
      response.off('close', disconnect);
      ctx.localWrites--;
    }
  }

  async function importInbox(request, response, url, caller) {
    query(url);
    if (headerCount(request, 'idempotency-key') !== 1 || !KEY.test(request.headers['idempotency-key'] || '')) {
      fail('IRIS_API_INPUT_INVALID', 'Idempotency-Key 须为单个小写 UUIDv4');
    }
    if (ctx.activeUploads >= 1 || ctx.localWrites >= 9) fail('IRIS_API_BUSY', '本地创建繁忙，请使用原 Key 稍后重试', 429);
    ctx.activeUploads++;
    ctx.localWrites++;
    const controller = new AbortController();
    let prepared = false;
    const disconnect = () => { if (!prepared) controller.abort(); };
    response.once('close', disconnect);
    try {
      const value = await readSmallJson(request, ctx.isOpen, 2048);
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 1 || typeof value.name !== 'string') {
        fail('IRIS_API_INPUT_INVALID', '收件目录导入只接受单个顶层文件名 name');
      }
      const file = readInboxFile(ctx.physicalInbox, value.name, { audioEnabled: ctx.audioEnabled });
      ctx.auth.scope(caller, 'create', 'iris_core_import_inbox_file');
      const command = file.kind === 'audio' ? 'creation.audio' : 'creation.image';
      const result = await ctx.application.execute(command, {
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
      ctx.localWrites--;
      ctx.activeUploads--;
    }
  }

  async function htmlRender(request, response, url, caller) {
    query(url);
    if (ctx.activeBrowserRenders >= 1 || ctx.localWrites >= 9) fail('IRIS_API_BUSY', 'HTML 截图繁忙，请等待当前渲染完成后重试', 429);
    ctx.activeBrowserRenders++;
    ctx.localWrites++;
    const controller = new AbortController();
    const disconnect = () => { if (!response.writableFinished) controller.abort(); };
    response.once('close', disconnect);
    try {
      const value = await readSmallJson(request, ctx.isOpen, 2 * 1024 * 1024);
      if (!value || typeof value !== 'object' || Array.isArray(value)) fail('IRIS_API_INPUT_INVALID', 'HTML 截图需要 JSON 对象');
      const allowed = ['html', 'width', 'height', 'fullPage'];
      if (Object.keys(value).some(k => !allowed.includes(k)) || typeof value.html !== 'string' || !value.html.trim()
          || Buffer.byteLength(value.html, 'utf8') > 1024 * 1024
          || value.width !== undefined && (!Number.isSafeInteger(value.width) || value.width < 1 || value.width > 4096)
          || value.height !== undefined && (!Number.isSafeInteger(value.height) || value.height < 1 || value.height > 4096)
          || value.fullPage !== undefined && typeof value.fullPage !== 'boolean') {
        fail('IRIS_API_INPUT_INVALID', 'HTML 截图需要非空 html（≤1 MiB）及可选 width/height(1-4096)/fullPage(boolean)');
      }
      ctx.auth.scope(caller, 'create', 'iris_core_render_html');
      const result = await ctx.application.execute('media.html', {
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
      ctx.localWrites--;
      ctx.activeBrowserRenders--;
    }
  }

  async function localMedia(request, response, url, caller, tool) {
    query(url);
    if (ctx.localWrites >= 9) fail('IRIS_API_BUSY', '本地媒体处理繁忙，请稍后再试', 429);
    ctx.localWrites++;
    const controller = new AbortController();
    const disconnect = () => { if (!response.writableFinished) controller.abort(); };
    response.once('close', disconnect);
    try {
      const value = await readSmallJson(request, ctx.isOpen, 8192);
      if (!value || typeof value !== 'object' || Array.isArray(value)) fail('IRIS_API_INPUT_INVALID', '本地媒体检视需要 JSON 对象');
      const inspectSource = async (id, kind) => {
        if (typeof id !== 'string' || !ARTIFACT.test(id)) fail('IRIS_API_INPUT_INVALID', '需要当前数据根中的有效 Artifact ID');
        await ctx.auth.requireArtifactCapability(caller, id);
        ctx.auth.scope(caller, 'create', tool);
        const metadata = await ctx.application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) => inspectCoreArtifactMetadata(dataRoot, id)));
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
        const result = await ctx.application.execute('crop', {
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
        const result = await ctx.application.execute('media.diff', {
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
        const result = await ctx.application.execute('media.mux', {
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
      const result = await ctx.application.execute('media.frames', {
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
      ctx.localWrites--;
    }
  }

  async function selectRun(request, response, runId, caller) {
    if (!ctx.allowSelection) fail('IRIS_API_READ_ONLY', '此服务没有开启作品选择', 405);
    if (!caller.owner) ctx.auth.scope(caller, 'create', 'iris_core_select_run');
    if (!RUN.test(runId)) fail('IRIS_API_INPUT_INVALID', '流程 ID 无效');
    const controller = new AbortController();
    const disconnect = () => { if (!response.writableFinished) controller.abort(); };
    response.once('close', disconnect);
    try {
      const value = await readSmallJson(request, ctx.isOpen);
      const validSelection = caller.owner ? typeof value?.artifactId === 'string' && ARTIFACT.test(value.artifactId)
        : ['source', 'output'].includes(value?.choice);
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 2
          || !validSelection || !Number.isSafeInteger(value.expectedRevision) || value.expectedRevision < 1) {
        fail('IRIS_API_INPUT_INVALID', caller.owner ? '选择需要作品 ID 与正整数 expectedRevision'
          : '选择需要 source 或 output 与正整数 expectedRevision');
      }
      let artifactId = value.artifactId;
      if (!caller.owner) {
        const run = await ctx.application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) => readFlowRun(dataRoot, runId)),
          { signal: controller.signal });
        ctx.auth.scope(caller, 'create', 'iris_core_select_run');
        if (!['image-edit/v0', 'image-generate/v0'].includes(run.recipe) || !ctx.auth.allowsRun(caller, run)) {
          fail('IRIS_CONNECTION_CAPABILITY_DENIED', '此连接未选择原图片流程所需的媒体能力', 403);
        }
        artifactId = run[value.choice]?.artifactId;
      }
      if (response.destroyed) controller.abort();
      controller.signal.throwIfAborted();
      const writes = ctx.application.snapshot(), execution = ctx.runner?.snapshot();
      if (writes.activeWrites || writes.queuedWrites || execution?.active || execution?.queued) {
        fail('IRIS_API_ROOT_BUSY', '当前有活动写入，请读取状态后明确重试选择', 409);
      }
      const facts = await ctx.application.execute('flow.select', { run_id: runId, artifact_id: artifactId,
        expected_revision: value.expectedRevision }, { signal: controller.signal });
      return await json(request, response, projectLocalApiFlow(facts));
    } catch (error) {
      if (error?.code === 'ECONNRESET' && request.aborted) { controller.abort(); controller.signal.throwIfAborted(); }
      throw error;
    } finally { response.off('close', disconnect); }
  }

  async function readArtifactMedia(artifactId, kind = 'image') {
    // Use an operation-owned reader, with no writer lease or local export path.
    const reader = createCoreRuntime({ dataRoot: ctx.physicalRoot, mode: 'reader' });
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

  return Object.freeze({ exportOutbox, importInbox, htmlRender, localMedia, selectRun, readArtifactMedia });
}
