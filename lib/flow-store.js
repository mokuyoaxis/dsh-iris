'use strict';

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { atomicCreatePrivate, atomicWritePrivate } from './private-storage.js';
import { WRITER_LEASE_DIR, WRITER_INTENT_FILE, isAbandonedWriterPreparation } from './core-writer-lease.js';
import { normalizeGenerationInput } from './generation-input.js';
import { parseModelRef } from './models.js';
import { inspectLocalRequestRoot } from './local-request-root.js';
import { normalizeComfyParameters } from './comfyui-workflow.js';
import { AUDIO_RECIPES, isAudioRecipe, normalizeAudioFlowInput } from './audio-flow-input.js';
import { VIDEO_RECIPE, VIDEO_I2V_RECIPE, VIDEO_S2V_RECIPE, isVideoRecipe, normalizeVideoFlowInput } from './video-flow-input.js';
import { MUSIC_RECIPE, isMusicRecipe, normalizeMusicFlowInput } from './music-flow-input.js';
import { isVisionRecipe, normalizeVisionFlowInput } from './vision-flow-input.js';
import { checkedNetworkRequirement } from './network-policy.js';

const RUN = /^run_[a-f0-9]{24}$/;
const TASK = /^task_[a-f0-9]{24}$/;
const ARTIFACT = /^artifact_[a-f0-9]{24}$/;
const SHA = /^[a-f0-9]{64}$/;
const BINDING = /^sha256:[a-f0-9]{64}$/;
const RECIPE = 'image-edit/v0';
const MAX_FLOW_RECORD_BYTES = 128 * 1024;
const RUN_SCAN_BATCH_SIZE = 32;
export const IMAGE_GENERATE_RECIPE = 'image-generate/v0';

export class FlowError extends Error {
  constructor(code, message) { super(message); this.name = 'FlowError'; this.code = code; }
}
export function flowFail(code, message) { throw new FlowError(code, message); }

function keys(value, allowed, required = allowed) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every(key => allowed.includes(key)) && required.every(key => Object.hasOwn(value, key)));
}
function iso(value) { return typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value; }
const copy = value => Object.freeze(structuredClone(value));
export const flowId = prefix => prefix + '_' + crypto.randomBytes(12).toString('hex');
export const flowSha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
export const flowStepId = run => run.recipe === 'vision/v0' ? 'analyze' : run.recipe === 'ocr/v0' ? 'ocr' : run.recipe === 'locate/v0' ? 'locate' : run.recipe === 'summarize/v0' ? 'summarize' : isVideoRecipe(run.recipe) ? 'video' : isMusicRecipe(run.recipe) ? 'music' : isAudioRecipe(run.recipe) ? AUDIO_RECIPES[run.recipe].step : run.recipe === IMAGE_GENERATE_RECIPE ? 'generate' : 'edit';
export const flowCapability = run => isVisionRecipe(run.recipe) ? 'vision' : isVideoRecipe(run.recipe) ? 'video' : isMusicRecipe(run.recipe) ? 'music' : isAudioRecipe(run.recipe) ? AUDIO_RECIPES[run.recipe].capability : 'image';
export const flowStep = run => run[flowStepId(run)];
export function requireImageGenerationRoot(root) {
  if (![2, 3, 4, 5].includes(inspectLocalRequestRoot(root, { allowAbsent: true })?.schemaVersion)) {
    flowFail('IRIS_FLOW_GENERATION_ROOT_REQUIRED', '文生图需要新的专用执行根：execution init --image-generation；不迁移已有根');
  }
}
export function requireAudioRoot(root) {
  if (![3, 4, 5].includes(inspectLocalRequestRoot(root, { allowAbsent: true })?.schemaVersion)) {
    flowFail('IRIS_FLOW_AUDIO_ROOT_REQUIRED', '音频需要新的专用执行根：execution init --audio；不迁移已有根');
  }
}
export function requireMusicRoot(root) {
  if (![3, 4, 5].includes(inspectLocalRequestRoot(root, { allowAbsent: true })?.schemaVersion)) {
    flowFail('IRIS_FLOW_MUSIC_ROOT_REQUIRED', '音乐流程需要 v3 及以上专用执行根（execution init --audio / --video / --vision）；原根不迁移');
  }
}

export function requireVideoRoot(root) {
  if (![4, 5].includes(inspectLocalRequestRoot(root, { allowAbsent: true })?.schemaVersion)) {
    flowFail('IRIS_FLOW_VIDEO_ROOT_REQUIRED', '视频流程需要新的专用 execution init --video 根；原根不迁移');
  }
}

export function requireVisionRoot(root) {
  if (inspectLocalRequestRoot(root, { allowAbsent: true })?.schemaVersion !== 5) {
    flowFail('IRIS_FLOW_VISION_ROOT_REQUIRED', '看图/OCR需要新的专用 execution init --vision 根；原根不迁移');
  }
}

export function validFlowBinding(value) {
  return keys(value, ['runId', 'stepId', 'inputDigest']) && RUN.test(value.runId)
    && ['edit', 'generate', 'speak', 'transcribe', 'video', 'music', 'analyze', 'ocr', 'locate', 'summarize'].includes(value.stepId) && BINDING.test(value.inputDigest);
}
export function flowTaskBinding(run) { return { runId: run.id, stepId: flowStepId(run), inputDigest: run.inputDigest }; }

function legacyInputDigest(run) {
  if (isVisionRecipe(run.recipe)) return 'sha256:' + flowSha256(JSON.stringify([run.recipe, run.providerBinding,
    normalizeVisionFlowInput(run.recipe, run.input),
    run.recipe === 'summarize/v0' ? run.sources.map(item => item.sha256) : run.source.sha256, run.plan ?? null]));
  if (run.recipe === VIDEO_RECIPE) return 'sha256:' + flowSha256(JSON.stringify([VIDEO_RECIPE, run.providerBinding, normalizeVideoFlowInput(run.input)]));
  if (run.recipe === VIDEO_I2V_RECIPE) return 'sha256:' + flowSha256(JSON.stringify([VIDEO_I2V_RECIPE, run.providerBinding,
    normalizeVideoFlowInput(run.input, VIDEO_I2V_RECIPE), run.source.sha256]));
  if (run.recipe === VIDEO_S2V_RECIPE) return 'sha256:' + flowSha256(JSON.stringify([VIDEO_S2V_RECIPE, run.providerBinding,
    normalizeVideoFlowInput(run.input, VIDEO_S2V_RECIPE), run.sources.map(item => item.sha256)]));
  if (isMusicRecipe(run.recipe)) return 'sha256:' + flowSha256(JSON.stringify([MUSIC_RECIPE, run.providerBinding,
    normalizeMusicFlowInput(run.input), run.retriedFrom?.runId ?? null, run.retriedFrom?.taskId ?? null, run.retriedFrom?.artifactId ?? null]));
  if (isAudioRecipe(run.recipe)) return 'sha256:' + flowSha256(JSON.stringify([run.recipe, run.providerBinding,
    normalizeAudioFlowInput(run.recipe, run.input), run.source?.sha256 ?? null]));
  if (run.recipe === IMAGE_GENERATE_RECIPE) return 'sha256:' + flowSha256(JSON.stringify([IMAGE_GENERATE_RECIPE,
    run.input.model_ref, run.providerBinding, run.input.prompt, run.input.size ?? null, 1,
    ...(run.input.workflow_parameters !== undefined ? [['comfyui-parameters/v0', normalizeComfyParameters(run.input.workflow_parameters)]] : [])]));
  return 'sha256:' + flowSha256(JSON.stringify([RECIPE, run.source.artifactId, run.source.sha256,
    run.input.model_ref, run.providerBinding, run.input.prompt, run.input.size ?? null, 1]));
}

function networkPart(value) {
  if (value?.networkRequirement === undefined) return {};
  try { return { networkRequirement: checkedNetworkRequirement(value.networkRequirement) }; }
  catch (_) { flowFail('IRIS_FLOW_RECORD_INVALID', '流程网络要求身份或版本无效'); }
}
function inputDigest(run) {
  const base = legacyInputDigest(run);
  return run.networkRequirement === undefined ? base
    : 'sha256:' + flowSha256(JSON.stringify(['network-flow/v1', base, networkPart(run).networkRequirement]));
}

function reference(value) { return keys(value, ['artifactId', 'sha256']) && ARTIFACT.test(value.artifactId) && SHA.test(value.sha256); }
function validateVision(run, expectedId) {
  let normalized;
  try { normalized = normalizeVisionFlowInput(run.recipe, run.input); }
  catch (_) { flowFail('IRIS_FLOW_RECORD_INVALID', '视觉流程输入无效'); }
  const ocr = run.recipe === 'ocr/v0', summarize = run.recipe === 'summarize/v0', step = flowStepId(run);
  if (!keys(run, ['schemaVersion', 'recipe', 'id', 'revision', 'createdAt', 'updatedAt', 'input', 'providerBinding',
    'inputDigest', ...(summarize ? ['sources'] : ['source']), step, 'output', 'networkRequirement', ...(ocr ? ['plan', 'report'] : [])],
  ['schemaVersion', 'recipe', 'id', 'revision', 'createdAt', 'updatedAt', 'input', 'providerBinding', 'inputDigest', ...(summarize ? ['sources'] : ['source']), step, ...(ocr ? ['plan'] : [])])
      || run.schemaVersion !== 5 || run.id !== expectedId || !RUN.test(run.id) || !Number.isSafeInteger(run.revision) || run.revision < 1
      || !iso(run.createdAt) || !iso(run.updatedAt) || !BINDING.test(run.providerBinding)
      || JSON.stringify(normalized) !== JSON.stringify(run.input)
      || (summarize
        ? !Array.isArray(run.sources) || run.sources.length !== run.input.frame_artifact_ids.length
          || run.sources.some((item, index) => !reference(item) || item.artifactId !== run.input.frame_artifact_ids[index])
        : !reference(run.source) || run.source.artifactId !== run.input.source_artifact_id)
      || !keys(run[step], ['taskId', 'claimed']) || !TASK.test(run[step].taskId) || typeof run[step].claimed !== 'boolean'
      || ocr && (!keys(run.plan, ['sourceWidth', 'sourceHeight', 'width', 'height', 'totalChunks'])
        || Object.values(run.plan).some(value => !Number.isSafeInteger(value) || value < 1) || run.plan.totalChunks > 32)
      || run.inputDigest !== inputDigest(run)
      || run.output !== undefined && (!reference(run.output) || !run[step].claimed
        || (summarize ? run.sources.some(item => item.artifactId === run.output.artifactId) : run.output.artifactId === run.source.artifactId))
      || ocr && (Boolean(run.report) !== Boolean(run.output) || run.report && (!reference(run.report) || run.report.artifactId === run.output.artifactId))) {
    flowFail('IRIS_FLOW_RECORD_INVALID', '视觉流程记录或绑定摘要冲突');
  }
  return run;
}

function validateAudio(run, expectedId) {
  let normalized;
  try { normalized = normalizeAudioFlowInput(run.recipe, run.input); }
  catch (_) { flowFail('IRIS_FLOW_RECORD_INVALID', '音频流程输入无效'); }
  const step = flowStepId(run), transcribe = run.recipe === 'transcribe/v0';
  if (!keys(run, ['schemaVersion', 'recipe', 'id', 'revision', 'createdAt', 'updatedAt', 'input', 'providerBinding', 'inputDigest', step, 'source', 'output', 'networkRequirement'],
    ['schemaVersion', 'recipe', 'id', 'revision', 'createdAt', 'updatedAt', 'input', 'providerBinding', 'inputDigest', step, ...(transcribe ? ['source'] : [])])
      || run.schemaVersion !== 3 || !RUN.test(run.id) || run.id !== expectedId || !Number.isSafeInteger(run.revision) || run.revision < 1
      || !iso(run.createdAt) || !iso(run.updatedAt) || !BINDING.test(run.providerBinding)
      || JSON.stringify(run.input) !== JSON.stringify(normalized)
      || transcribe && (!reference(run.source) || run.source.artifactId !== run.input.source_artifact_id)
      || !transcribe && run.source !== undefined
      || !keys(run[step], ['taskId', 'claimed']) || !TASK.test(run[step].taskId) || typeof run[step].claimed !== 'boolean'
      || run.inputDigest !== inputDigest(run) || run.output !== undefined && (!reference(run.output) || !run[step].claimed)) {
    flowFail('IRIS_FLOW_RECORD_INVALID', '音频流程记录结构或绑定摘要冲突');
  }
  return run;
}
function validateGeneration(run, expectedId, normalized) {
  if (!keys(run, ['schemaVersion', 'recipe', 'id', 'revision', 'createdAt', 'updatedAt', 'input', 'providerBinding',
    'inputDigest', 'generate', 'output', 'selection', 'networkRequirement'],
  ['schemaVersion', 'recipe', 'id', 'revision', 'createdAt', 'updatedAt', 'input', 'providerBinding', 'inputDigest', 'generate'])
      || run.schemaVersion !== (run.input?.workflow_parameters === undefined ? 1 : 2) || run.recipe !== IMAGE_GENERATE_RECIPE || !RUN.test(run.id) || run.id !== expectedId
      || !Number.isSafeInteger(run.revision) || run.revision < 1 || !iso(run.createdAt) || !iso(run.updatedAt)
      || !BINDING.test(run.providerBinding) || !parseModelRef(run.input.model_ref)
      || !keys(run.input, ['prompt', 'model_ref', 'n', 'size', 'workflow_parameters'], ['prompt', 'model_ref', 'n'])
      || normalized.modelRef !== run.input.model_ref || normalized.sourceArtifactId !== undefined
      || run.input.prompt !== normalized.providerInput.prompt || run.input.n !== 1
      || run.input.size !== normalized.providerInput.size
      || !keys(run.generate, ['taskId', 'claimed']) || !TASK.test(run.generate.taskId) || typeof run.generate.claimed !== 'boolean'
      || run.inputDigest !== inputDigest(run)
      || run.output !== undefined && (!reference(run.output) || !run.generate.claimed)
      || run.selection !== undefined && (!reference(run.selection) || !run.output
        || run.selection.artifactId !== run.output.artifactId || run.selection.sha256 !== run.output.sha256)) {
    flowFail('IRIS_FLOW_RECORD_INVALID', '文生图记录结构或绑定摘要冲突');
  }
  return run;
}
function validateVideo(run, expectedId) {
  let normalized;
  try { normalized = normalizeVideoFlowInput(run.input, run.recipe); }
  catch (_) { flowFail('IRIS_FLOW_RECORD_INVALID', '视频流程输入无效'); }
  const i2v = run.recipe === VIDEO_I2V_RECIPE, s2v = run.recipe === VIDEO_S2V_RECIPE;
  const sourceField = i2v ? ['source'] : s2v ? ['sources'] : [];
  if (!keys(run, ['schemaVersion', 'recipe', 'id', 'revision', 'createdAt', 'updatedAt', 'input', 'providerBinding', 'inputDigest', ...sourceField, 'video', 'output', 'networkRequirement'],
    ['schemaVersion', 'recipe', 'id', 'revision', 'createdAt', 'updatedAt', 'input', 'providerBinding', 'inputDigest', ...sourceField, 'video'])
      || run.schemaVersion !== 4 || run.id !== expectedId || !RUN.test(run.id) || !Number.isSafeInteger(run.revision) || run.revision < 1
      || !iso(run.createdAt) || !iso(run.updatedAt) || !BINDING.test(run.providerBinding)
      || JSON.stringify(run.input) !== JSON.stringify(normalized) || run.inputDigest !== inputDigest(run)
      || i2v && (!reference(run.source) || run.source.artifactId !== run.input.source_artifact_id)
      || s2v && (!Array.isArray(run.sources) || run.sources.length !== 2 || !reference(run.sources[0]) || !reference(run.sources[1])
        || run.sources[0].artifactId !== run.input.source_artifact_id || run.sources[1].artifactId !== run.input.audio_artifact_id)
      || !keys(run.video, ['taskId', 'claimed']) || !TASK.test(run.video.taskId) || typeof run.video.claimed !== 'boolean'
      || run.output !== undefined && (!reference(run.output) || !run.video.claimed
        || i2v && run.output.artifactId === run.source.artifactId
        || s2v && run.sources.some(item => item.artifactId === run.output.artifactId))) {
    flowFail('IRIS_FLOW_RECORD_INVALID', '视频流程记录或绑定摘要冲突');
  }
  return run;
}

function validateRetriedFrom(value, expectedRunId) {
  if (expectedRunId === undefined) return value === undefined;
  if (!keys(value, ['runId', 'taskId', 'artifactId'], ['runId', 'taskId'])) return false;
  if (value.runId !== expectedRunId || !RUN.test(value.runId) || !TASK.test(value.taskId)) return false;
  if (value.artifactId !== undefined && !ARTIFACT.test(value.artifactId)) return false;
  return true;
}

function validateMusic(run, expectedId) {
  let normalized;
  try { normalized = normalizeMusicFlowInput(run.input); }
  catch (_) { flowFail('IRIS_FLOW_RECORD_INVALID', '音乐流程输入无效'); }
  if (!keys(run, ['schemaVersion', 'recipe', 'id', 'revision', 'createdAt', 'updatedAt', 'input', 'providerBinding', 'inputDigest', 'music', 'output', 'retriedFrom', 'networkRequirement'],
    ['schemaVersion', 'recipe', 'id', 'revision', 'createdAt', 'updatedAt', 'input', 'providerBinding', 'inputDigest', 'music'])
      || run.schemaVersion !== 3 || run.id !== expectedId || !RUN.test(run.id) || !Number.isSafeInteger(run.revision) || run.revision < 1
      || !iso(run.createdAt) || !iso(run.updatedAt) || !BINDING.test(run.providerBinding)
      || JSON.stringify(run.input) !== JSON.stringify(normalized)
      || !validateRetriedFrom(run.retriedFrom, run.input.retried_from_run_id)
      || !keys(run.music, ['taskId', 'claimed']) || !TASK.test(run.music.taskId) || typeof run.music.claimed !== 'boolean'
      || run.inputDigest !== inputDigest(run)
      || run.output !== undefined && (!reference(run.output) || !run.music.claimed)) {
    flowFail('IRIS_FLOW_RECORD_INVALID', '音乐流程记录结构或绑定摘要冲突');
  }
  return run;
}

function validate(run, expectedId) {
  networkPart(run);
  if (isVisionRecipe(run?.recipe)) return validateVision(run, expectedId);
  if (isVideoRecipe(run?.recipe)) return validateVideo(run, expectedId);
  if (isMusicRecipe(run?.recipe)) return validateMusic(run, expectedId);
  if (isAudioRecipe(run?.recipe)) return validateAudio(run, expectedId);
  let normalized;
  try { normalized = normalizeGenerationInput('image', run?.input); }
  catch (_) { flowFail('IRIS_FLOW_RECORD_INVALID', '流程创作输入无效'); }
  if (run.recipe === IMAGE_GENERATE_RECIPE) return validateGeneration(run, expectedId, normalized);
  if (!keys(run, ['schemaVersion', 'recipe', 'id', 'revision', 'createdAt', 'updatedAt', 'source', 'input', 'providerBinding',
    'inputDigest', 'edit', 'compare', 'output', 'comparison', 'selection', 'networkRequirement'],
  ['schemaVersion', 'recipe', 'id', 'revision', 'createdAt', 'updatedAt', 'source', 'input', 'providerBinding', 'inputDigest', 'edit', 'compare'])
      || run.schemaVersion !== 0 || run.recipe !== RECIPE || !RUN.test(run.id) || run.id !== expectedId
      || !Number.isSafeInteger(run.revision) || run.revision < 1 || !iso(run.createdAt) || !iso(run.updatedAt)
      || !reference(run.source) || !BINDING.test(run.providerBinding)
      || !parseModelRef(run.input.model_ref) || normalized.modelRef !== run.input.model_ref
      || run.input.prompt !== normalized.providerInput.prompt || run.input.n !== 1
      || (run.input.size !== undefined && run.input.size !== normalized.providerInput.size)
      || normalized.sourceArtifactId !== run.source.artifactId
      || !keys(run.edit, ['taskId', 'claimed']) || !TASK.test(run.edit.taskId) || typeof run.edit.claimed !== 'boolean'
      || !keys(run.compare, ['artifactId']) || !ARTIFACT.test(run.compare.artifactId)
      || run.compare.artifactId === run.source.artifactId || run.inputDigest !== inputDigest(run)
      || (run.output !== undefined && (!reference(run.output) || !run.edit.claimed
        || [run.source.artifactId, run.compare.artifactId].includes(run.output.artifactId)))
      || (run.comparison !== undefined && (!reference(run.comparison) || !run.output || run.comparison.artifactId !== run.compare.artifactId))
      || (run.selection !== undefined && (!reference(run.selection) || !run.comparison
        || ![run.source, run.output].some(item => item.artifactId === run.selection.artifactId && item.sha256 === run.selection.sha256)))) {
    flowFail('IRIS_FLOW_RECORD_INVALID', '流程记录结构或绑定摘要冲突');
  }
  return run;
}

function directory(root, leaf, create = false) {
  let current = root;
  for (const segment of ['flow-store', 'v0', ...(leaf ? [leaf] : [])]) {
    current = path.join(current, segment);
    if (create && !fs.existsSync(current)) fs.mkdirSync(current, { mode: 0o700 });
    const stat = fs.lstatSync(current);
    if (!stat.isDirectory() || stat.isSymbolicLink()) flowFail('IRIS_FLOW_STORE_UNSAFE', '流程存储目录不安全');
  }
  return current;
}
function jsonFile(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FLOW_RECORD_BYTES) flowFail('IRIS_FLOW_RECORD_INVALID', '流程记录不是受支持的普通文件');
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (_) { flowFail('IRIS_FLOW_RECORD_INVALID', '流程记录不是有效 JSON'); }
}

export function inspectFlowRoot(root) {
  let marker;
  try { marker = jsonFile(path.join(directory(root), 'root.json')); }
  catch (error) {
    if (error.code === 'ENOENT') flowFail('IRIS_FLOW_ROOT_REQUIRED', '请先在新的专用数据根执行 flow init，再导入图片');
    throw error;
  }
  if (!keys(marker, ['schemaVersion', 'kind', 'createdAt']) || marker.schemaVersion !== 0
      || marker.kind !== 'iris-image-flow-root' || !iso(marker.createdAt)) flowFail('IRIS_FLOW_RECORD_INVALID', '流程根声明无效或版本不受支持');
  directory(root, 'runs');
  return copy(marker);
}

export function initializeFlowRoot(root) {
  try { fs.lstatSync(path.join(root, 'flow-store')); return inspectFlowRoot(root); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (fs.readdirSync(root).some(name => ![WRITER_LEASE_DIR, WRITER_INTENT_FILE].includes(name) && !isAbandonedWriterPreparation(root, name))) {
    flowFail('IRIS_FLOW_ROOT_NOT_EMPTY', '流程只在新的专用数据根启用；不迁移已有 Task/Artifact 数据根');
  }
  directory(root, 'runs', true);
  const marker = { schemaVersion: 0, kind: 'iris-image-flow-root', createdAt: new Date().toISOString() };
  atomicCreatePrivate(path.join(directory(root), 'root.json'), JSON.stringify(marker, null, 2) + '\n');
  return copy(marker);
}

const MAX_RUN_CACHE_ENTRIES = 8192;
const MAX_RUN_CACHE_TEXT_BYTES = 16 * 1024 * 1024;
const runRecordCache = new Map();
let cachedRunTextBytes = 0;

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}

function runFilename(id) {
  if (typeof id !== 'string' || !RUN.test(id)) flowFail('IRIS_FLOW_ID_INVALID', 'Run ID 格式无效');
  return id + '.json';
}
function recordFile(root, id) {
  return path.join(directory(root, 'runs'), runFilename(id));
}

function forgetRunRecord(file) {
  const cached = runRecordCache.get(file);
  if (!cached) return;
  cachedRunTextBytes -= cached.textBytes;
  runRecordCache.delete(file);
}

function hasRunCacheSpace(textBytes) {
  return runRecordCache.size < MAX_RUN_CACHE_ENTRIES && cachedRunTextBytes + textBytes <= MAX_RUN_CACHE_TEXT_BYTES;
}

function readRunRecord(filename, id, { evictOnInsert = false } = {}) {
  const file = path.resolve(filename);
  let raw;
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FLOW_RECORD_BYTES) {
      flowFail('IRIS_FLOW_RECORD_INVALID', '流程记录不是受支持的普通文件');
    }
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    forgetRunRecord(file);
    if (error.code === 'ENOENT') flowFail('IRIS_FLOW_NOT_FOUND', '流程记录不存在');
    throw error;
  }
  const cached = runRecordCache.get(file);
  if (cached && cached.raw === raw) return cached.record;
  forgetRunRecord(file);
  let record;
  try { record = JSON.parse(raw); }
  catch (_) { flowFail('IRIS_FLOW_RECORD_INVALID', '流程记录不是有效 JSON'); }
  const validated = deepFreeze(validate(record, id));
  const textBytes = raw.length * 2;
  // Scans fill free space. A directory larger than the cache must not evict the entries it is about to reuse.
  if (evictOnInsert) {
    while (runRecordCache.size && !hasRunCacheSpace(textBytes)) forgetRunRecord(runRecordCache.keys().next().value);
  }
  if (hasRunCacheSpace(textBytes)) {
    runRecordCache.set(file, { raw, record: validated, textBytes });
    cachedRunTextBytes += textBytes;
  }
  return validated;
}

function requireRecipeRoot(root, recipe) {
  if (isVisionRecipe(recipe)) requireVisionRoot(root);
  else if (isVideoRecipe(recipe)) requireVideoRoot(root);
  else if (isMusicRecipe(recipe)) requireMusicRoot(root);
  else if (isAudioRecipe(recipe)) requireAudioRoot(root);
  else if (recipe === IMAGE_GENERATE_RECIPE) requireImageGenerationRoot(root);
}

export function readFlowRun(root, id) {
  inspectFlowRoot(root);
  const record = readRunRecord(recordFile(root, id), id, { evictOnInsert: true });
  requireRecipeRoot(root, record.recipe);
  return record;
}

// Use only within a synchronous batch. Never retain directory checks across a yield.
export function createFlowRunBatchReader(root) {
  inspectFlowRoot(root);
  const runsDir = directory(root, 'runs'), checkedRecipes = new Set();
  return id => {
    const record = readRunRecord(path.join(runsDir, runFilename(id)), id);
    if (!checkedRecipes.has(record.recipe)) {
      requireRecipeRoot(root, record.recipe);
      checkedRecipes.add(record.recipe);
    }
    return record;
  };
}

/** Internal immutable creation intent; HTTP callers cannot choose these identities. */
export function prepareFlowCreation({ source, sources, input, providerBinding, recipe, networkRequirement, plan, retriedFrom }) {
  const network = networkPart({ networkRequirement });
  if (isVisionRecipe(recipe)) return { ...network, recipe, runId: flowId('run'), taskId: flowId('task'),
    createdAt: new Date().toISOString(), ...(recipe === 'summarize/v0' ? { sources } : { source }), input, providerBinding, ...(plan ? { plan } : {}) };
  if (isVideoRecipe(recipe)) return { ...network, recipe, runId: flowId('run'), taskId: flowId('task'), createdAt: new Date().toISOString(),
    ...(recipe === VIDEO_I2V_RECIPE ? { source } : recipe === VIDEO_S2V_RECIPE ? { sources } : {}), input, providerBinding };
  if (isMusicRecipe(recipe)) return { ...network, recipe, runId: flowId('run'), taskId: flowId('task'), createdAt: new Date().toISOString(),
    input, providerBinding, ...(retriedFrom ? { retriedFrom } : {}) };
  if (isAudioRecipe(recipe)) return { ...network, recipe, runId: flowId('run'), taskId: flowId('task'), createdAt: new Date().toISOString(),
    ...(source ? { source } : {}), input, providerBinding };
  if (!source) return { ...network, recipe: IMAGE_GENERATE_RECIPE, runId: flowId('run'), taskId: flowId('task'),
    createdAt: new Date().toISOString(), input, providerBinding };
  return { ...network, runId: flowId('run'), taskId: flowId('task'), comparisonArtifactId: flowId('artifact'),
    createdAt: new Date().toISOString(), source, input, providerBinding };
}

export function validateFlowCreation(intent) {
  if (!intent || typeof intent !== 'object' || Array.isArray(intent)) flowFail('IRIS_FLOW_RECORD_INVALID', '流程创建意图无效');
  const network = networkPart(intent);
  const { networkRequirement, ...payload } = intent;
  intent = payload;
  if (isVisionRecipe(intent?.recipe)) {
    const ocr = intent.recipe === 'ocr/v0', summarize = intent.recipe === 'summarize/v0';
    if (!keys(intent, ['recipe', 'runId', 'taskId', 'createdAt', summarize ? 'sources' : 'source', 'input', 'providerBinding', ...(ocr ? ['plan'] : [])])) {
      flowFail('IRIS_FLOW_RECORD_INVALID', '视觉创建意图无效');
    }
    const record = { ...network, schemaVersion: 5, recipe: intent.recipe, id: intent.runId, revision: 1,
      createdAt: intent.createdAt, updatedAt: intent.createdAt, ...(summarize ? { sources: intent.sources } : { source: intent.source }), input: intent.input,
      providerBinding: intent.providerBinding, [flowStepId(intent)]: { taskId: intent.taskId, claimed: false }, ...(ocr ? { plan: intent.plan } : {}) };
    record.inputDigest = inputDigest(record); return validate(record, record.id);
  }
  if (isVideoRecipe(intent?.recipe)) {
    const i2v = intent.recipe === VIDEO_I2V_RECIPE, s2v = intent.recipe === VIDEO_S2V_RECIPE;
    const sourceField = i2v ? ['source'] : s2v ? ['sources'] : [];
    if (!keys(intent, ['recipe', 'runId', 'taskId', 'createdAt', ...sourceField, 'input', 'providerBinding'])) flowFail('IRIS_FLOW_RECORD_INVALID', '视频创建意图无效');
    const record = { ...network, schemaVersion: 4, recipe: intent.recipe, id: intent.runId, revision: 1, createdAt: intent.createdAt, updatedAt: intent.createdAt,
      ...(i2v ? { source: intent.source } : s2v ? { sources: intent.sources } : {}), input: intent.input, providerBinding: intent.providerBinding, video: { taskId: intent.taskId, claimed: false } };
    record.inputDigest = inputDigest(record); return validate(record, record.id);
  }
  if (isMusicRecipe(intent?.recipe)) {
    if (!keys(intent, ['recipe', 'runId', 'taskId', 'createdAt', 'input', 'providerBinding', 'retriedFrom'],
      ['recipe', 'runId', 'taskId', 'createdAt', 'input', 'providerBinding'])) flowFail('IRIS_FLOW_RECORD_INVALID', '音乐创建意图无效');
    const record = { ...network, schemaVersion: 3, recipe: MUSIC_RECIPE, id: intent.runId, revision: 1, createdAt: intent.createdAt, updatedAt: intent.createdAt,
      input: intent.input, providerBinding: intent.providerBinding, ...(intent.retriedFrom ? { retriedFrom: intent.retriedFrom } : {}), music: { taskId: intent.taskId, claimed: false } };
    record.inputDigest = inputDigest(record); return validate(record, record.id);
  }
  if (isAudioRecipe(intent?.recipe)) {
    if (!keys(intent, ['recipe', 'runId', 'taskId', 'createdAt', 'input', 'providerBinding', 'source'],
      ['recipe', 'runId', 'taskId', 'createdAt', 'input', 'providerBinding', ...(intent.recipe === 'transcribe/v0' ? ['source'] : [])])) {
      flowFail('IRIS_FLOW_RECORD_INVALID', '音频创建意图无效');
    }
    const record = { ...network, schemaVersion: 3, recipe: intent.recipe, id: intent.runId, revision: 1,
      createdAt: intent.createdAt, updatedAt: intent.createdAt, input: intent.input, providerBinding: intent.providerBinding,
      ...(intent.source ? { source: intent.source } : {}), [AUDIO_RECIPES[intent.recipe].step]: { taskId: intent.taskId, claimed: false } };
    record.inputDigest = inputDigest(record);
    return validate(record, record.id);
  }
  if (intent?.recipe === IMAGE_GENERATE_RECIPE) {
    if (!keys(intent, ['recipe', 'runId', 'taskId', 'createdAt', 'input', 'providerBinding'])) {
      flowFail('IRIS_FLOW_RECORD_INVALID', '文生图创建意图无效');
    }
    const record = { ...network, schemaVersion: intent.input?.workflow_parameters === undefined ? 1 : 2, recipe: IMAGE_GENERATE_RECIPE, id: intent.runId, revision: 1,
      createdAt: intent.createdAt, updatedAt: intent.createdAt, input: intent.input,
      providerBinding: intent.providerBinding, generate: { taskId: intent.taskId, claimed: false } };
    record.inputDigest = inputDigest(record);
    return validate(record, record.id);
  }
  if (!keys(intent, ['runId', 'taskId', 'comparisonArtifactId', 'createdAt', 'source', 'input', 'providerBinding'])) {
    flowFail('IRIS_FLOW_RECORD_INVALID', '流程创建意图无效');
  }
  const record = { ...network, schemaVersion: 0, recipe: RECIPE, id: intent.runId, revision: 1,
    createdAt: intent.createdAt, updatedAt: intent.createdAt, source: intent.source, input: intent.input,
    providerBinding: intent.providerBinding, edit: { taskId: intent.taskId, claimed: false },
    compare: { artifactId: intent.comparisonArtifactId } };
  record.inputDigest = inputDigest(record);
  return validate(record, record.id);
}

export function commitFlowCreation(root, intent, { allowCreate = true } = {}) {
  inspectFlowRoot(root);
  const record = validateFlowCreation(intent);
  if (isVisionRecipe(record.recipe)) requireVisionRoot(root);
  if (isVideoRecipe(record.recipe)) requireVideoRoot(root);
  if (isMusicRecipe(record.recipe)) requireMusicRoot(root);
  if (isAudioRecipe(record.recipe)) requireAudioRoot(root);
  if (record.recipe === IMAGE_GENERATE_RECIPE) requireImageGenerationRoot(root);
  let current;
  try { current = readFlowRun(root, record.id); }
  catch (error) { if (error.code !== 'IRIS_FLOW_NOT_FOUND') throw error; }
  if (current) {
    if (current.createdAt !== record.createdAt || current.inputDigest !== record.inputDigest
        || current.recipe !== record.recipe || flowStep(current).taskId !== flowStep(record).taskId
        || current.compare?.artifactId !== record.compare?.artifactId) {
      flowFail('IRIS_FLOW_INPUT_CONFLICT', '原流程与预留创建身份不一致');
    }
    return current;
  }
  if (!allowCreate) flowFail('IRIS_FLOW_NOT_FOUND', '原流程记录已不可用');
  atomicCreatePrivate(recordFile(root, record.id), JSON.stringify(record, null, 2) + '\n');
  return copy(record);
}

export function createFlowRun(root, input) {
  return commitFlowCreation(root, prepareFlowCreation(input));
}

export function updateFlowRun(root, previous, patch) {
  const current = readFlowRun(root, previous.id);
  if (current.revision !== previous.revision) flowFail('IRIS_FLOW_REVISION_CONFLICT', '流程在本次操作期间已改变');
  const allowed = isVisionRecipe(current.recipe) ? [flowStepId(current), 'output', ...(current.recipe === 'ocr/v0' ? ['report'] : [])]
    : isAudioRecipe(current.recipe) || isVideoRecipe(current.recipe) || isMusicRecipe(current.recipe) ? [flowStepId(current), 'output']
    : current.recipe === IMAGE_GENERATE_RECIPE ? ['generate', 'output', 'selection'] : ['edit', 'output', 'comparison', 'selection'];
  if (!keys(patch, allowed, [])) throw new TypeError('未知流程更新字段');
  const record = { ...current, ...patch, revision: current.revision + 1, updatedAt: new Date().toISOString() };
  validate(record, current.id);
  atomicWritePrivate(recordFile(root, record.id), JSON.stringify(record, null, 2) + '\n');
  return copy(record);
}

function* readRunDirectory(root) {
  inspectFlowRoot(root);
  const runsDir = directory(root, 'runs');
  const checkedRecipes = new Set();
  for (const name of fs.readdirSync(runsDir)) {
    if (/^run_[a-f0-9]{24}\.json\.tmp-[1-9][0-9]*-[a-f0-9]{12}$/.test(name)) continue; // 保留未发布的原子写现场。
    if (!/^run_[a-f0-9]{24}\.json$/.test(name)) flowFail('IRIS_FLOW_RECORD_INVALID', '流程目录包含未知记录，停止盘点');
    const record = readRunRecord(path.join(runsDir, name), name.slice(0, -5));
    if (!checkedRecipes.has(record.recipe)) {
      requireRecipeRoot(root, record.recipe);
      checkedRecipes.add(record.recipe);
    }
    yield record;
  }
}

export function listFlowRuns(root) {
  return Array.from(readRunDirectory(root)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Allow concurrent HTTP requests and cancellation between batches. The caller orders the results. */
export async function scanFlowRuns(root, signal) {
  signal?.throwIfAborted();
  const records = [];
  for (const record of readRunDirectory(root)) {
    records.push(record);
    if (records.length % RUN_SCAN_BATCH_SIZE === 0) await setImmediate(undefined, signal ? { signal } : undefined);
  }
  return records;
}

/** 管理入口不能忽略损坏/未知的流程根，从而丢掉引用。普通 Core 根保持零写。 */
export function flowReferences(root) {
  try { fs.lstatSync(path.join(root, 'flow-store')); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  return listFlowRuns(root).map(run => ({ run, taskIds: [flowStep(run).taskId],
    artifactIds: [...new Set([run.source?.artifactId, ...(run.sources?.map(item => item.artifactId) || []), run.compare?.artifactId, run.output?.artifactId, run.report?.artifactId, run.selection?.artifactId].filter(Boolean))] }));
}
