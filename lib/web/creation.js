// Finite user actions; reopening a Run never invokes continue.
import { renderWorkflowParameters, inspectionMessage } from './comfyui.js';
import { CREATIONS, IMPORTS } from './media-client.js';
import { createPromptEditor } from './prompt-editor.js';

const $ = selector => document.querySelector(selector);
const ACTIVE = new Set(['queued', 'running']);
const labels = { not_started: '开始改图', running: '查看原任务', delivery_failed: '恢复原结果', needs_comparison: '完成比较', needs_result: '接回结果' };
const OCR_FIELDS = [['chunkHeight', 'ocr-chunk-height', 1200], ['overlap', 'ocr-overlap', 120], ['maxDimension', 'ocr-max-dimension', 2048], ['maxInvocations', 'ocr-max-invocations', 32]];
const INBOX_TYPE_TAG = { 'image/png': 'PNG', 'image/jpeg': 'JPG', 'image/webp': 'WEBP', 'audio/wav': 'WAV', 'audio/mpeg': 'MP3', 'audio/ogg': 'OGG', 'audio/flac': 'FLAC' };
const formatBytes = bytes => bytes < 1024 ? bytes + ' B' : bytes < 1024 * 1024 ? (bytes / 1024).toFixed(1) + ' KiB' : (bytes / (1024 * 1024)).toFixed(2) + ' MiB';
export function createCreationPanel({ openRun, refreshHistory, gallery, showDraft, describe, recover, renderOperation, onInboxBusy }) {
  let client, media, session, view = null, draft = {}, models = [], epoch = 0, intent = 0;
  let busy = false, stopping = false, loading = false, visible = true, job = null, activeOperation = null, timer, watchTicket = 0;
  let preview, audioPreview, retryAction = null, recoveryAfterLoad = null;
  let pendingSummary = null;
  let comfyForm = null, comfyKey = '', inspection = null;
  let inboxLoading = false, inboxImporting = false, inboxEntries = null, inboxKindLoaded = null, inboxAttemptedKind = null, inboxController = null;
  const inboxKeys = new Map();
  let pickerIntent = null;
  const cap = name => Boolean(session?.operations.includes(name));
  const mode = () => view ? ({ 'image-edit/v0': 'edit', 'image-generate/v0': 'generate', 'speech/v0': 'tts', 'transcribe/v0': 'transcribe', 'music/v0': 'music', 'video-generate/v0': 'video', 'video-i2v/v0': 'video-i2v', 'video-s2v/v0': 'video-s2v', 'vision/v0': 'vision', 'ocr/v0': 'ocr', 'locate/v0': 'locate', 'summarize/v0': 'summarize' })[view.recipe] : draft.mode || 'edit';
  const generating = () => mode() === 'generate';
  const video = () => ['video', 'video-i2v', 'video-s2v'].includes(mode());
  const music = () => mode() === 'music';
  const audio = () => ['tts', 'transcribe'].includes(mode());
  const vision = () => ['vision', 'ocr', 'locate', 'summarize'].includes(mode());
  const needsImage = () => ['edit', 'video-i2v', 'video-s2v', 'vision', 'ocr', 'locate'].includes(mode());
  const needsAudio = () => ['transcribe', 'video-s2v'].includes(mode());
  const createCapabilities = { generate: 'generations.create', edit: 'runs.create', tts: 'speeches.create', transcribe: 'transcriptions.create', music: 'music.create',
    video: 'videos.create', 'video-i2v': 'videos-i2v.create', 'video-s2v': 'videos-s2v.create',
    vision: 'visions.create', ocr: 'ocrs.create', locate: 'locates.create', summarize: 'summaries.create' };
  const createCapability = () => createCapabilities[mode()];
  const candidates = () => models.filter(model => vision() ? model.capability === 'vision'
    : music() ? model.capability === 'music-gen'
    : video() ? model.capability === 'video-gen' && (!model.videoModes || model.videoModes.includes(mode() === 'video-i2v' ? 'i2v' : mode() === 'video-s2v' ? 's2v' : 't2v'))
    : audio() ? model.capability === mode()
    : !model.capability && (generating() || model.supportsImageEdit));
  const valid = at => at === epoch && Boolean(client);
  const validJob = task => valid(task.epoch) && task.intent === intent && visible && job === task;
  function feedback(text = '', error = false) {
    $('#creation-feedback').hidden = !text; $('#creation-feedback').textContent = text;
    $('#creation-feedback').classList.toggle('error', error);
  }
  const promptEditor = createPromptEditor({
    prompt: $('#edit-prompt'),
    draftIdentity: () => client && visible && !view && !busy && !loading
      && (mode() === 'edit' || generating()) && cap(createCapability()) ? intent : null,
    textCapability: () => session?.promptText,
    optimize: (value, signal) => client.optimizePrompt({ ...value, target: generating() ? 'image' : 'image-edit' }, { signal }),
    size: () => $('#edit-size').disabled ? '' : $('#edit-size').value,
    applied: () => feedback('提示词已应用到当前草稿。')
  });
  const imageSource = sourcePreview(false), audioSource = sourcePreview(true);
  function stopWatch() { clearTimeout(timer); watchTicket++; }
  const selectedComfy = () => !view && generating() ? models.find(model => model.modelRef === $('#model').value && model.comfyWorkflow)?.comfyWorkflow : null;
  function invalidateInspection() {
    inspection?.controller.abort(); inspection = null;
    $('#comfy-creation-note').textContent = '尚未检查；生成前会核对实际参数，不会自动生成。';
  }
  function renderComfy(force = false, values = {}, checked = []) {
    const workflow = selectedComfy(), key = workflow ? $('#model').value + ':' + workflow.sha256 : '';
    if (!force && key === comfyKey) return;
    const preserveOpen = key === comfyKey;
    const updated = comfyKey && key && comfyKey !== key;
    invalidateInspection(); comfyKey = key; comfyForm = null;
    $('#comfy-creation').hidden = !workflow;
    if (!workflow) { $('#comfy-creation-fields').replaceChildren(); return; }
    const parameters = workflow.parameters || [];
    $('#comfy-creation-summary').textContent = parameters.length + ' 个开放参数 · 其余输入沿用工作流';
    comfyForm = renderWorkflowParameters($('#comfy-creation-fields'), parameters, { values, checked, preserveOpen, onChange() {
      invalidateInspection(); try { comfyForm.read(); } catch (error) { $('#comfy-creation-note').textContent = error.message; } controls();
    } });
    $('#comfy-creation-check').hidden = !session?.providerManagement;
    if (!workflow.sizeNode) $('#edit-size').value = '';
    if (updated) $('#comfy-creation-note').textContent = '已切换工作流，参数已按当前模板重新载入，请核对。';
  }
  async function checkComfy() {
    if (!client || busy || inspection || !selectedComfy() || !session.providerManagement) return;
    let values; try { values = comfyForm.read(); } catch (error) { feedback(error.message, true); return; }
    const job = { controller: new AbortController(), key: comfyKey, client, modelRef: $('#model').value };
    const workflow = selectedComfy(); inspection = job; controls(); $('#comfy-creation-note').textContent = '正在检查参数…';
    try {
      const settings = await job.client.get('/api/v0/provider-management/settings', { signal: job.controller.signal });
      if (inspection !== job) return;
      const current = settings.providers.flatMap(provider => provider.models.map(model => ({ ref: encodeURIComponent(provider.id) + '::' + encodeURIComponent(model.id), workflow: model.comfyWorkflow }))).find(item => item.ref === job.modelRef);
      if (current?.workflow?.sha256 !== workflow.sha256) throw new Error('工作流已变化，请重新读取模型后核对参数。');
      const result = await job.client.postProvider('workflow-check', { expectedRevision: settings.revision, modelRef: job.modelRef,
        ...(Object.keys(values).length ? { workflowParameters: values } : {}) }, { signal: job.controller.signal });
      if (inspection !== job) return;
      renderComfy(true, values, result.parameters);
      $('#comfy-creation-note').textContent = inspectionMessage(result);
    } catch (error) { if (inspection === job) $('#comfy-creation-note').textContent = describe(error); }
    finally { if (inspection === job) inspection = null; controls(); }
  }
  function controls() {
    const generate = generating(), currentMode = mode(), isAudio = audio(), isMusic = music(), isVideo = video(), isVision = vision(), ocr = currentMode === 'ocr', locate = currentMode === 'locate', transcribe = currentMode === 'transcribe';
    const isI2v = currentMode === 'video-i2v', isS2v = currentMode === 'video-s2v', hasImageInput = needsImage(), hasAudioInput = needsAudio();
    const summarize = currentMode === 'summarize', frameIds = view?.input.frameArtifactIds || draft.frameArtifactIds || [];
    $('#studio-title').textContent = summarize ? '视频摘要' : locate ? '在图里找到目标。' : ocr ? '让图片，成为文字。' : currentMode === 'vision' ? '看看图片里的信息。' : isI2v ? '让画面，动起来。' : isS2v ? '让肖像，开口说话。' : isVideo ? '让想法，动起来。' : isMusic ? '让旋律，留下来。' : currentMode === 'tts' ? '让文字，有声音。' : transcribe ? '让声音，成文字。' : '让想法，有画面。';
    $('#studio-note').textContent = summarize ? '从视频中选择帧，可附上已有字幕或转写。' : locate ? '选一张图片并描述目标，返回像素定位框，可一键零计费裁剪。' : ocr ? '保存原图与识别计划，留下可核对的文字。' : currentMode === 'vision' ? '选一张图片，写下你想知道的问题。' : isI2v ? '选一张首帧图片与图生视频模型，可选填写镜头或动作描述。' : isS2v ? '选一张首帧肖像与一段驱动音频，由明确数字人模型合成视频。' : isVideo ? '从一段描述开始，接回原任务的视频作品。' : isMusic ? '写下音乐风格与要求，单次有限提交不自动重试 502。' : currentMode === 'tts' ? '写下要说的话，留下你的声音作品。' : transcribe ? '听见的内容，留成可以继续使用的文字。' : '保留喜欢的部分，试一点新的可能。';
    const needsSource = hasImageInput || hasAudioInput, needsPrompt = !['transcribe', 'ocr', 'video-s2v'].includes(currentMode), promptOptional = ['summarize', 'video-i2v'].includes(currentMode);
    const pending = media?.snapshot(), unresolved = pending?.actions.some(action => CREATIONS.includes(action.kind)
      || view && action.runId === view.id);
    const rootBusy = activeOperation?.state === 'queued' && activeOperation.scheduling?.phase === 'root_busy';
    const original = pending?.actions.find(action => action.kind === 'continue' && action.operationId === activeOperation?.id);
    const pendingStop = pending?.actions.some(action => action.kind === 'stop' && action.operationId === activeOperation?.id);
    $('#draft-fields').disabled = !client || busy || loading || Boolean(view) || !Object.values(createCapabilities).some(cap);
    for (const button of document.querySelectorAll('[data-creation-mode]')) {
      button.setAttribute('aria-pressed', String(button.dataset.creationMode === currentMode));
      button.disabled = !cap(createCapabilities[button.dataset.creationMode]);
      if (['tts', 'transcribe'].includes(button.dataset.creationMode)) button.hidden = !session?.audio;
      if (button.dataset.creationMode === 'music') button.hidden = !session?.music;
      if (['video', 'video-i2v', 'video-s2v'].includes(button.dataset.creationMode)) button.hidden = !session?.video;
      if (['vision', 'ocr', 'locate', 'summarize'].includes(button.dataset.creationMode)) button.hidden = !session?.vision;
    }
    for (const group of document.querySelectorAll('#creation-modes .creation-mode-group')) {
      group.hidden = [...group.querySelectorAll('[data-creation-mode]')].every(button => button.hidden);
    }
    $('#music-retry-banner').hidden = !isMusic || Boolean(view) || !draft.retriedFromRunId;
    $('#music-retry-banner').classList.toggle('error', Boolean(draft.retriedFromUnknown));
    $('#music-retry-text').textContent = !draft.retriedFromRunId ? ''
      : draft.retriedFromUnknown
        ? '注意：原流程 ' + draft.retriedFromRunId + ' 受理或结果未知，供应商可能已受理或已计费；继续提交将创建新请求并可能产生重复计费（将通过 retried-from 血缘链接至原流程）。'
        : '重试草稿：将通过 retried-from 血缘链接至原流程 ' + draft.retriedFromRunId;
    $('#source-input').hidden = !hasImageInput; $('#audio-source-input').hidden = !hasAudioInput;
    $('#source-input-label').textContent = isI2v || isS2v ? '首帧图片' : '原图';
    $('#audio-source-label').textContent = isS2v ? '驱动音频' : '原音频';
    $('#summary-inputs').hidden = !summarize;
    $('#summary-frame-count').textContent = frameIds.length ? frameIds.length + ' 帧'
      : '打开已保存的视频抽帧，然后选择要带入摘要的帧。';
    const showInbox = Boolean(session?.inbox && cap('inbox.list') && cap('inbox.import') && !view && needsSource);
    const desiredInboxKind = isS2v ? 'all' : transcribe ? 'audio' : 'image';
    $('#inbox-picker').hidden = !showInbox;
    if (showInbox) {
      $('#inbox-picker-summary').textContent = isS2v ? '只读目录 · 图片与音频 ≤20 MiB' : transcribe ? '只读目录 · 音频 ≤20 MiB' : '只读目录 · 图片 ≤20 MiB';
      $('#inbox-refresh').disabled = busy || loading || inboxLoading || inboxImporting;
      for (const item of document.querySelectorAll('#inbox-picker-list button')) item.disabled = busy || loading || inboxLoading || inboxImporting;
      if ($('#inbox-picker').open && inboxAttemptedKind !== desiredInboxKind && !inboxLoading) void loadInbox(false);
    }
    $('#prompt-label').hidden = !needsPrompt; $('#edit-prompt').hidden = !needsPrompt; $('#edit-prompt').required = needsPrompt && !promptOptional;
    $('#ocr-settings').hidden = !ocr; $('#ocr-settings').disabled = !ocr;
    $('#ocr-plan-note').textContent = view?.plan ? '预计 ' + view.plan.totalChunks + ' 块 · 最多调用 ' + view.input.maxInvocations + ' 次模型。预算不足时只保留已识别部分。'
      : '先保存任务，核对实际分块计划后再开始识别。每块最多调用一次模型。';
    $('#edit-size-field').hidden = isS2v || isMusic;
    $('#video-resolution-field').hidden = !isI2v && !isS2v;
    $('#video-duration-field').hidden = currentMode !== 'video' && !isI2v;
    $('#music-timeout-field').hidden = !isMusic;
    $('#speech-options').hidden = currentMode !== 'tts'; $('#advanced-settings').hidden = isAudio || isVision;
    $('#model-label').firstChild.textContent = isVision ? '视觉模型 ' : isVideo ? '视频模型 ' : isMusic ? '音乐模型 ' : currentMode === 'tts' ? '语音模型 ' : transcribe ? '转写模型 ' : '图片模型 ';
    $('#prompt-label').textContent = summarize ? '摘要问题（可选）' : locate ? '想定位图里的什么？' : currentMode === 'vision' ? '想了解图片里的什么？' : isI2v ? '动作或镜头描述（可选）' : isVideo ? '想让什么动起来？' : isMusic ? '音乐风格与描述' : currentMode === 'tts' ? '要朗读的文字' : generate ? '想画些什么？' : '想改些什么？';
    $('#edit-prompt').maxLength = locate ? 200 : isVision ? 8192 : isAudio ? 20000 : isVideo || isMusic ? 16000 : 12000;
    $('#edit-prompt').placeholder = summarize ? '例如：按画面顺序概括关键动作。' : locate ? '例如：右上角的红色按钮、页面底部的二维码（最多 200 字）' : currentMode === 'vision' ? '例如：图中有哪些物品？请按从左到右描述。' : isI2v ? '可选：描述镜头运动、表情与氛围…' : isVideo ? '描述主体、动作、镜头与氛围…' : isMusic ? '描述风格、乐器、情绪、节奏或主题…' : currentMode === 'tts' ? '写下希望朗读的内容…' : generate ? '描述画面、人物、色彩与风格…' : '描述想保留的细节，以及想尝试的变化…';
    const promptValue = $('#edit-prompt').value.trim();
    const promptValid = promptOptional || !needsPrompt || Boolean(promptValue) && (!locate || promptValue.length <= 200);
    const imageReady = !hasImageInput || Boolean(draft.file || draft.artifactId) && (Boolean(draft.artifactId) || cap('images.create'));
    const audioReady = !hasAudioInput || Boolean(draft.audioFile || draft.audioArtifactId) && (Boolean(draft.audioArtifactId) || cap('audio.create'));
    const inputsReady = summarize ? frameIds.length > 0 : imageReady && audioReady;
    const canCreate = cap(createCapability()) && (isVision || cap('runs.continue')) && inputsReady && Boolean($('#model').value) && promptValid;
    const canContinue = view && cap('runs.continue') && Object.hasOwn(labels, view.status);
    const canRetry = retryAction && (IMPORTS.includes(retryAction.kind) ? cap(retryAction.kind === 'audio-import' ? 'audio.create' : 'images.create') && Boolean(retryAction.kind === 'audio-import' ? draft.audioFile : draft.file)
      : CREATIONS.includes(retryAction.kind) ? cap(createCapability()) && Boolean((!hasImageInput || draft.artifactId) && (!hasAudioInput || draft.audioArtifactId)
        && (!summarize || frameIds.length) && $('#model').value && promptValid)
        : cap(retryAction.kind === 'stop' ? 'operations.stop' : 'runs.continue'));
    $('#start-edit').disabled = !client || pickerIntent === intent || busy || stopping || loading || pending?.blocked || unresolved && !retryAction
      || Boolean(activeOperation && ACTIVE.has(activeOperation.state)) || Boolean(inspection) || comfyForm && !comfyForm.valid()
      || !(retryAction ? canRetry : view ? canContinue : canCreate);
    $('#start-edit').textContent = busy ? '正在处理…' : retryAction ? '按原 Key 接回' : view && view.status !== 'not_started'
      ? labels[view.status] || '查看已有作品' : summarize ? view ? '开始摘要' : '保存摘要任务'
        : isVision ? view ? ocr ? '开始识别' : locate ? '开始定位' : '开始看图' : ocr ? '保存OCR任务' : locate ? '保存定位任务' : '保存看图任务' : isMusic ? '开始生成音乐' : currentMode === 'tts' ? '合成语音' : transcribe ? '开始转写' : generate || isVideo ? '开始生成' : '开始改图';
    $('#locked-note').hidden = !view;
    $('#reuse-selected').disabled = busy || loading || !cap('runs.create') || !view?.selection;
    for (const kind of ['source', 'output']) {
      $('#select-' + kind).disabled = busy || stopping || loading || !view?.[kind] || !cap('runs.select') || !['awaiting_selection', 'selected'].includes(view?.status);
    }
    $('#stop-operation').hidden = !cap('operations.stop') || !activeOperation || !ACTIVE.has(activeOperation.state);
    $('#stop-operation').disabled = stopping; $('#stop-operation').textContent = stopping ? '正在停止…' : '停止等待';
    $('#retry-operation').hidden = !rootBusy || !cap('runs.continue');
    $('#retry-operation').disabled = busy || stopping || loading || pending?.busy || pending?.blocked || !original || pendingStop;
    $('#creation-help').textContent = !client ? '读取权限中…' : loading ? '当前流程尚未确认，读取完成前暂停操作。可重新读取或新建流程。'
      : pickerIntent === intent ? '正在导入素材，可继续编辑，提交已暂停。'
      : retryAction ? '使用原身份与原输入接回。明确执行仍可能产生供应商费用。'
      : pending?.blocked ? '恢复记录需要先明确处理，暂不接收新动作。'
        : rootBusy ? pendingStop ? '停止尚未保存。写权限释放后，请再次点击“停止等待”。'
          : original ? '写权限释放后，可点击“重试原操作”，沿原身份继续。' : '请回到发起操作的标签页重试，或停止等待。'
        : !cap('runs.continue') ? isVision ? !view && cap(createCapability()) ? locate ? '可保存定位任务；开始定位需要开启执行服务。' : '可保存任务；执行识别需要开启执行服务。' : locate ? '当前服务未开启执行，可查看已保存的定位框和坐标。' : '当前服务未开启执行，可查看已保存的任务和识别文字。' : isVideo ? '当前服务只读，可播放和下载已保存的视频。' : isMusic ? '当前服务只读，可试听和下载已保存的音乐。' : isAudio ? '当前服务只读，可浏览和下载已保存的音频或文字。'
          : cap('runs.select') ? '当前可选择已有图片。开始创作需要显式开启执行服务。' : '当前服务只读，可浏览图片流程和下载已选作品。'
          : !view && !candidates().length ? isVision ? '尚无已确认的视觉候选。请在模型服务中确认视觉用途并加入功能池。' : isI2v ? '尚无支持图生视频（i2v）的视频候选。请在模型服务中配置对应模型。' : isS2v ? '尚无支持数字人（s2v）的视频候选。请在模型服务中配置对应模型。' : isVideo ? '尚无文生视频候选。请在模型服务中配置并分配视频用途。' : isMusic ? '尚无已配置的音乐候选。请在模型服务中配置音乐模型与协议。' : isAudio ? '尚无此音频功能的可用候选。请在模型服务中配置并分配用途。' : '尚无可用图片候选。可在供应商页配置模型。'
            : view?.status === 'needs_attention' ? '先核对原任务；受理未知时请避免重复生成。'
              : isVision && !view ? summarize ? '保存后核对帧数和模型，再明确开始摘要。' : locate ? '先保存定位任务，不会调用模型；核对原图与目标后再明确开始定位。' : '先保存任务，不会调用模型；核对后再明确开始识别。'
              : '明确执行可能产生供应商费用。刷新不会自动生成。';
    $('#creation-settings').dataset.fixed = String(Boolean(view));
    $('#comfy-creation-check').disabled = Boolean(inspection) || busy || loading;
    $('#comfy-creation-check').textContent = inspection ? '正在检查…' : '检查参数并读取选项';
    const workflow = selectedComfy(); $('#edit-size').disabled = Boolean(workflow && !workflow.sizeNode);
    promptEditor.sync();
    $('#edit-size-note').textContent = workflow && !workflow.sizeNode ? '此工作流未绑定尺寸节点，沿用模板尺寸。' : '填写模型支持的尺寸；留空使用默认值。';
  }
  function fillModels(selected = '') {
    const choices = candidates(), label = vision() ? '视觉' : video() ? '视频' : music() ? '音乐' : mode() === 'tts' ? '语音' : mode() === 'transcribe' ? '转写' : '图片';
    $('#model').replaceChildren(new Option(choices.length ? '选择一个' + label + '模型' : '没有可用' + label + '候选', ''));
    for (const model of choices) $('#model').append(new Option(model.displayName + ' · ' + model.modelRef, model.modelRef));
    if (selected && !choices.some(model => model.modelRef === selected)) $('#model').append(new Option(selected + ' · 原流程模型', selected));
    $('#model').value = selected;
  }
  function cancelChain() { intent++; stopWatch(); }
  function beginDraft({ file, artifactId, audioFile, audioArtifactId, frameArtifactIds, label, audioLabel, modelRef = '', prompt = '', timeoutMs, retriedFromRunId, retriedFromUnknown = false, mode = file || artifactId ? 'edit' : cap('generations.create') ? 'generate' : 'edit' } = {}) {
    cancelChain(); pickerStatus(); loading = false; recoveryAfterLoad = null; retryAction = null; activeOperation = null; view = null;
    const isTranscribe = mode === 'transcribe';
    const imgFile = isTranscribe ? undefined : file;
    const imgArtifactId = isTranscribe ? undefined : artifactId;
    const sndFile = audioFile ?? (isTranscribe ? file : undefined);
    const sndArtifactId = audioArtifactId ?? (isTranscribe ? artifactId : undefined);
    draft = { file: imgFile, artifactId: imgArtifactId, audioFile: sndFile, audioArtifactId: sndArtifactId, frameArtifactIds, retriedFromRunId, retriedFromUnknown: Boolean(retriedFromUnknown), mode };
    if (!imageSource.owns(imgArtifactId)) imageSource.clear();
    if (!audioSource.owns(sndArtifactId)) audioSource.clear();
    if (imgFile) { $('#input-preview').src = preview = URL.createObjectURL(imgFile); $('#input-preview').hidden = false; }
    if (sndFile) { $('#audio-input-preview').src = audioPreview = URL.createObjectURL(sndFile); $('#audio-input-preview').hidden = false; }
    $('#audio-file').value = ''; $('#speech-voice').value = '';
    $('#audio-file-name').textContent = audioLabel || (isTranscribe ? label : '') || sndFile?.name || (sndArtifactId ? '已保存的音频 · ' + sndArtifactId : 'WAV / MP3 / OGG / FLAC，最大20 MiB。');
    $('#file-name').textContent = (!isTranscribe ? label : '') || imgFile?.name || (imgArtifactId ? '已选作品' : '选择一张图片');
    $('#image-file').value = ''; $('#edit-prompt').value = prompt || ''; $('#edit-size').value = ''; $('#video-resolution').value = ''; $('#video-duration').value = ''; $('#music-timeout').value = timeoutMs !== undefined ? String(timeoutMs) : ''; $('#summary-transcript').value = ''; fillModels(modelRef); renderComfy(true);
    for (const [, id, value] of OCR_FIELDS) $('#' + id).value = value;
    $('#input-summary').textContent = mode === 'summarize' ? '选帧与视觉模型' : mode === 'locate' ? '在图里指定要定位的目标' : mode === 'vision' ? '写下想了解的图片信息' : mode === 'ocr' ? '保存原图与识别计划' : mode === 'video-i2v' ? '从一张首帧图片开始' : mode === 'video-s2v' ? '选择首帧肖像与驱动音频' : mode === 'video' ? '从一段动态描述开始' : mode === 'music' ? (retriedFromRunId ? '重试原音乐描述' : '写下想听到的旋律与风格') : mode === 'tts' ? '让文字成为声音' : mode === 'transcribe' ? '把声音留成文字' : mode === 'generate' ? '从一句想法开始' : imgFile || imgArtifactId ? '填写你的修改要求' : '从一张图片开始';
    $('#creation-settings').open = true; $('#advanced-settings').open = false; feedback();
    showDraft(preview, mode); controls();
  }
  async function chooseFile(file) {
    if (!client || busy || loading || view || !file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > (session.limits?.uploadBytes || 20 * 1024 * 1024)) {
      feedback('请选择不超过 20 MiB 的静态 PNG、JPEG 或 WebP 图片。', true); return;
    }
    const originalRetry = retryAction, modelRef = $('#model').value, prompt = $('#edit-prompt').value, size = $('#edit-size').value, resolution = $('#video-resolution').value, duration = $('#video-duration').value, currentMode = mode();
    const settings = OCR_FIELDS.map(([, id]) => [id, $('#' + id).value]);
    const keepAudio = currentMode === 'video-s2v' ? { audioFile: draft.audioFile, audioArtifactId: draft.audioArtifactId, audioLabel: $('#audio-file-name').textContent } : {};
    const targetMode = ['vision', 'ocr', 'locate', 'video-i2v', 'video-s2v'].includes(currentMode) ? currentMode : 'edit';
    beginDraft({ file, modelRef, mode: targetMode, ...keepAudio });
    $('#edit-prompt').value = prompt; $('#edit-size').value = size; $('#video-resolution').value = resolution; $('#video-duration').value = duration;
    for (const [id, value] of settings) $('#' + id).value = value;
    retryAction = originalRetry; controls();
  }
  function chooseAudio(file) {
    if (!client || busy || loading || view || !file) return;
    const types = { 'audio/x-wav': 'audio/wav', 'audio/mp3': 'audio/mpeg', 'audio/x-flac': 'audio/flac', 'application/ogg': 'audio/ogg' };
    const byExtension = { wav: 'audio/wav', mp3: 'audio/mpeg', ogg: 'audio/ogg', flac: 'audio/flac' };
    const type = types[file.type] || file.type || byExtension[file.name?.split('.').at(-1).toLowerCase()];
    if (!['audio/wav', 'audio/mpeg', 'audio/ogg', 'audio/flac'].includes(type) || file.size > 20 * 1024 * 1024) { feedback('请选择最多20 MiB的WAV、MP3、OGG或FLAC音频。', true); return; }
    const original = retryAction, currentMode = mode(), resolution = $('#video-resolution').value;
    const normalizedFile = type === file.type ? file : new Blob([file], { type });
    if (currentMode === 'video-s2v') {
      beginDraft({ mode: 'video-s2v', file: draft.file, artifactId: draft.artifactId, label: $('#file-name').textContent, audioFile: normalizedFile, audioLabel: file.name, modelRef: $('#model').value });
      $('#video-resolution').value = resolution;
    } else {
      beginDraft({ mode: 'transcribe', audioFile: normalizedFile, audioLabel: file.name, modelRef: $('#model').value });
    }
    retryAction = original; controls();
  }
  async function finishOperation(operation, at, ticket) {
    if (!valid(at) || ticket !== watchTicket || !visible) return;
    activeOperation = operation; renderOperation(operation);
    if (ACTIVE.has(operation.state)) { controls(); return; }
    stopWatch(); await recover();
    if (!valid(at) || !visible || view?.id !== operation.runId) return;
    await openRun(operation.runId, { fromAction: true });
    if (!valid(at)) return;
    if (view?.id === operation.runId && (audio() || music() || video()) && operation.state === 'succeeded') feedback();
    await refreshHistory(); controls();
  }
  function watch(operation) {
    stopWatch(); activeOperation = operation; renderOperation(operation); controls();
    if (!ACTIVE.has(operation.state)) { void finishOperation(operation, epoch, watchTicket).catch(error => feedback(describe(error), true)); return; }
    const at = epoch, ticket = watchTicket; let reads = 0;
    const poll = async () => {
      if (!valid(at) || ticket !== watchTicket || !visible || document.hidden || view?.id !== operation.runId) return;
      try {
        const result = await client.getOperation(operation.id);
        if (!valid(at) || ticket !== watchTicket) return;
        await finishOperation(result.operation, at, ticket);
        if (valid(at) && ticket === watchTicket && ACTIVE.has(result.operation.state)) {
          if (++reads < 40) timer = setTimeout(poll, 1500);
          else feedback('自动读取已暂停。可点“刷新”核对原操作，不会重新提交。');
        }
      } catch (error) { if (valid(at) && ticket === watchTicket) { stopWatch(); feedback('进度读取已暂停。' + describe(error), true); } }
    };
    if (visible && !document.hidden) timer = setTimeout(poll, 350);
  }
  async function execute() {
    if ($('#start-edit').disabled) return;
    let parameters;
    try { if (selectedComfy()) parameters = comfyForm.read(); } catch (error) { feedback(error.message, true); return; }
    const task = { epoch, intent, runId: view?.id }; job = task; busy = true; controls();
    const generate = generating(), currentMode = mode(), isAudio = audio(), isMusic = music(), isVideo = video(), isVision = vision(), transcribe = currentMode === 'transcribe';
    const isI2v = currentMode === 'video-i2v', isS2v = currentMode === 'video-s2v', hasImageInput = needsImage(), hasAudioInput = needsAudio();
    const summarize = currentMode === 'summarize', question = $('#edit-prompt').value.trim(), transcript = $('#summary-transcript').value.trim();
    const resolution = $('#video-resolution').value.trim(), musicTimeout = $('#music-timeout').value;
    const input = summarize ? { modelRef: $('#model').value, frameArtifactIds: draft.frameArtifactIds,
      ...(question && { question }), ...(transcript && { transcript }) }
      : isVision ? { modelRef: $('#model').value, sourceArtifactId: draft.artifactId,
      ...(currentMode === 'vision' ? { question: $('#edit-prompt').value }
        : currentMode === 'locate' ? { target: $('#edit-prompt').value }
        : Object.fromEntries(OCR_FIELDS.filter(([, id]) => $('#' + id).value !== '').map(([key, id]) => [key, Number($('#' + id).value)]))) }
      : isMusic ? { modelRef: $('#model').value, prompt: $('#edit-prompt').value,
        ...(musicTimeout !== '' ? { timeoutMs: Number(musicTimeout) } : {}),
        ...(draft.retriedFromRunId ? { retriedFromRunId: draft.retriedFromRunId } : {}) }
      : isAudio ? { modelRef: $('#model').value, ...(transcribe ? { sourceArtifactId: draft.audioArtifactId }
      : { text: $('#edit-prompt').value, ...($('#speech-voice').value.trim() ? { voice: $('#speech-voice').value.trim() } : {}) }) }
      : isI2v ? { modelRef: $('#model').value, sourceArtifactId: draft.artifactId,
        ...(question ? { prompt: $('#edit-prompt').value } : {}),
        ...($('#edit-size').value.trim() ? { size: $('#edit-size').value.trim() } : {}),
        ...(resolution ? { resolution } : {}),
        ...($('#video-duration').value !== '' ? { duration: Number($('#video-duration').value) } : {}) }
      : isS2v ? { modelRef: $('#model').value, sourceArtifactId: draft.artifactId, audioArtifactId: draft.audioArtifactId,
        ...(resolution ? { resolution } : {}) }
      : { ...(!generate && !isVideo ? { sourceArtifactId: draft.artifactId } : {}), modelRef: $('#model').value, prompt: $('#edit-prompt').value,
      ...($('#edit-size').value.trim() ? { size: $('#edit-size').value.trim() } : {}),
      ...(parameters && Object.keys(parameters).length ? { workflowParameters: parameters } : {}),
      ...(isVideo && $('#video-duration').value !== '' ? { duration: Number($('#video-duration').value) } : {}) };
    const file = draft.file, audioFile = draft.audioFile, original = retryAction;
    try {
      if (original) {
        const retryPayload = original.kind === 'audio-import' ? audioFile : IMPORTS.includes(original.kind) ? file : CREATIONS.includes(original.kind) ? input : undefined;
        gallery.invalidate();
        const value = await media.retry(original.id, retryPayload);
        if (!validJob(task)) return;
        retryAction = null;
        if (IMPORTS.includes(original.kind)) {
          if (original.kind === 'audio-import') draft.audioArtifactId = value.artifact.artifactId;
          else draft.artifactId = value.artifact.artifactId;
          feedback('原素材已接回。再次明确开始时才会创建并执行。');
        }
        else if (CREATIONS.includes(original.kind)) { await openRun(value.flow.id, { fromAction: true }); feedback('原流程已接回，尚未自动开始。'); }
        else { watch(value.operation); feedback('已接回原操作。'); }
        await recover(); return;
      }
      if (!view) {
        if (hasImageInput && !input.sourceArtifactId) {
          feedback('正在保存图片素材…'); const imported = await media.uploadImage(file);
          if (!validJob(task)) return; draft.artifactId = input.sourceArtifactId = imported.artifact.artifactId;
        }
        if (hasAudioInput && !(isS2v ? input.audioArtifactId : input.sourceArtifactId)) {
          feedback('正在保存音频素材…'); const imported = await media.uploadAudio(audioFile);
          if (!validJob(task)) return;
          draft.audioArtifactId = imported.artifact.artifactId;
          if (isS2v) input.audioArtifactId = imported.artifact.artifactId; else input.sourceArtifactId = imported.artifact.artifactId;
        }
        feedback('正在建立流程…'); const created = await media[({ generate: 'createGeneration', edit: 'createRun', tts: 'createSpeech', transcribe: 'createTranscription', music: 'createMusic', video: 'createVideo', 'video-i2v': 'createVideoI2v', 'video-s2v': 'createVideoS2v', vision: 'createVision', ocr: 'createOcr', locate: 'createLocate', summarize: 'createSummary' })[currentMode]](input);
        if (!validJob(task)) return; task.runId = created.flow.id;
        await openRun(created.flow.id, { fromAction: true });
        if (!validJob(task)) return;
        if (isVision) { feedback(summarize ? '摘要任务已保存。请核对帧数和模型，再点击“开始摘要”。' : currentMode === 'locate' ? '定位任务已保存，尚未调用模型。请核对原图与目标，再明确开始定位。' : '任务已保存，尚未调用模型。请核对输入与计划，再明确开始。'); await refreshHistory(); return; }
      }
      feedback('正在提交本次操作…');
      gallery.invalidate();
      const accepted = await media.continueRun(view.id, view.revision);
      if (!validJob(task)) return;
      feedback('已接收。正在读取本地进度…'); watch(accepted.operation); await refreshHistory();
    } catch (error) {
      if (valid(task.epoch) && task.intent === intent) {
        if (summarize && !view) {
          const action = media.snapshot().actions.find(item => item.kind === 'summarize-create');
          if (action) pendingSummary = { id: action.id, input };
        }
        feedback('本次动作未确认完成，请先核对原结果。' + describe(error), true);
        await recover();
      }
    } finally { if (job === task) { job = null; busy = false; if (valid(task.epoch)) controls(); } }
  }
  async function select(kind) {
    if (!view || $('#select-' + kind).disabled) return;
    const at = epoch, id = view.id, artifactId = view[kind].artifactId, revision = view.revision;
    busy = true; controls(); $('#selection-feedback').textContent = '正在保存选择…';
    try {
      const saved = await media.selectRun(id, artifactId, revision);
      if (!valid(at)) return;
      if (view?.id !== id || !visible) { gallery.invalidate(); return; }
      gallery.syncRun(saved);
      await openRun(id, { fromAction: true });
      if (!valid(at) || view?.id !== id) return;
      $('#selection-feedback').textContent = '选择已保存，可以下载原始图片。'; await refreshHistory();
    } catch (error) {
      if (!valid(at) || view?.id !== id) return;
      await recover();
      if (!valid(at) || !visible || view?.id !== id) return;
      await openRun(id, { fromAction: true });
      $('#selection-feedback').textContent = '已核对当前选择；请确认后再决定。' + describe(error);
    } finally { if (valid(at)) { busy = false; controls(); } }
  }
  async function stop() {
    if (!activeOperation || stopping) return;
    const at = epoch, operation = activeOperation; stopping = true; controls();
    try {
      const original = media.snapshot().actions.find(action => action.kind === 'stop' && action.operationId === operation.id);
      const result = await (original ? media.retry(original.id) : media.stopOperation(operation.id));
      if (!valid(at)) return; activeOperation = result.operation;
      stopWatch(); await recover();
      if (view?.id === operation.runId && visible) { await openRun(operation.runId, { fromAction: true }); renderOperation(result.operation); }
      feedback('已停止本地等待；远端取消未请求，不代表退款或未计费。');
    } catch (error) { if (valid(at)) {
      feedback(error.code === 'IRIS_API_ROOT_BUSY' ? '数据根仍被占用，停止尚未保存；释放后请再次点击“停止等待”。' : '停止结果待核对。' + describe(error), true);
      await recover();
    } }
    finally { if (valid(at)) { stopping = false; controls(); } }
  }
  async function retryOperation() {
    if ($('#retry-operation').hidden || $('#retry-operation').disabled) return;
    const original = media.snapshot().actions.find(action => action.kind === 'continue' && action.operationId === activeOperation.id);
    if (!original) { controls(); return; }
    const task = { epoch, intent, runId: view?.id }; job = task; busy = true; controls();
    try {
      gallery.invalidate();
      const result = await media.retry(original.id);
      if (!validJob(task)) return;
      watch(result.operation); feedback('已按原身份重试，正在读取原操作。'); await recover();
    } catch (error) {
      if (valid(task.epoch) && task.intent === intent) { feedback('重试结果待核对。' + describe(error), true); await recover(); }
    } finally { if (job === task) { job = null; busy = false; if (valid(task.epoch)) controls(); } }
  }
  async function reuse(targetMode = 'edit') {
    if (!view?.selection || busy || loading || !cap(createCapabilities[targetMode])) return;
    const at = epoch, original = view, marker = intent; busy = true; controls();
    try {
      const file = await client.get('/api/v0/artifacts/' + original.selection.artifactId + '/content', { binary: true });
      if (valid(at) && intent === marker && visible) {
        beginDraft({
          file,
          artifactId: original.selection.artifactId,
          mode: targetMode,
          modelRef: targetMode === 'edit' ? original.input.modelRef : '',
          label: '已选作品 · 新流程'
        });
      }
    } catch (error) { if (valid(at)) feedback(describe(error), true); }
    finally { if (valid(at)) { busy = false; controls(); } }
  }
  async function loadInbox(force = false) {
    if (!client || !session?.inbox || !cap('inbox.list')) return;
    const desiredKind = mode() === 'video-s2v' ? 'all' : mode() === 'transcribe' ? 'audio' : 'image';
    if (!force && inboxEntries && inboxKindLoaded === desiredKind) { inboxAttemptedKind = desiredKind; return; }
    inboxController?.abort();
    const controller = inboxController = new AbortController(), at = epoch;
    inboxAttemptedKind = desiredKind;
    inboxLoading = true; controls();
    const note = $('#inbox-picker-note');
    note.hidden = false; note.classList.remove('error'); note.textContent = '正在读取收件目录…';
    try {
      const result = await client.listInbox({ kind: desiredKind, limit: 50 }, { signal: controller.signal });
      if (!valid(at) || inboxController !== controller) return;
      inboxEntries = result.files || [];
      inboxKindLoaded = desiredKind;
      const list = $('#inbox-picker-list');
      list.replaceChildren(...inboxEntries.map(entry => {
        const row = document.createElement('li'); row.className = 'inbox-file-row'; row.dataset.inboxName = entry.name;
        const pill = document.createElement('span'); pill.className = 'inbox-kind-pill'; pill.textContent = INBOX_TYPE_TAG[entry.mediaType] || entry.kind.toUpperCase();
        const meta = document.createElement('span'); meta.className = 'inbox-file-meta';
        const title = document.createElement('strong'); title.textContent = entry.name; title.title = entry.name;
        const sub = document.createElement('small'); sub.textContent = formatBytes(entry.size);
        meta.append(title, sub);
        const button = document.createElement('button'); button.type = 'button'; button.className = 'secondary'; button.textContent = '导入使用';
        button.disabled = busy || loading || inboxImporting;
        button.addEventListener('click', () => { void pickInboxSource(entry); });
        row.append(pill, meta, button);
        return row;
      }));
      if (result.truncated) {
        note.hidden = false;
        note.textContent = inboxEntries.length
          ? `收件目录顶层条目过多，仅扫描了部分条目（当前显示 ${inboxEntries.length} 个）；建议精简目录。`
          : `收件目录顶层条目过多，仅扫描了部分条目，未在已扫描范围内找到可导入的${desiredKind === 'audio' ? '音频' : '图片'}文件；建议精简目录。`;
      } else if (!inboxEntries.length) {
        note.hidden = false; note.textContent = '收件目录顶层暂无可导入的' + (desiredKind === 'audio' ? '音频' : '图片') + '文件。';
      } else if ((result.total ?? 0) > inboxEntries.length) {
        note.hidden = false; note.textContent = `已列出前 ${inboxEntries.length} 个文件（共 ${result.total} 个符合条件）。`;
      } else {
        note.hidden = true; note.textContent = '';
      }
    } catch (error) {
      if (valid(at) && inboxController === controller && !controller.signal.aborted) {
        inboxEntries = null; inboxKindLoaded = null;
        $('#inbox-picker-list').replaceChildren();
        note.hidden = false; note.classList.add('error'); note.textContent = '收件目录读取失败：' + describe(error);
      }
    } finally {
      if (valid(at) && inboxController === controller) { inboxLoading = false; controls(); }
    }
  }
  async function receiveInboxFile(entry, report, accept) {
    if (!client || !session?.inbox || !cap('inbox.import') || !entry?.name) return;
    if (busy || loading || inboxImporting) {
      report('正在处理其他操作，请稍后再试。', true);
      return;
    }
    const at = epoch, key = inboxKeys.get(entry.name) || crypto.randomUUID();
    inboxKeys.set(entry.name, key);
    inboxImporting = true; controls(); onInboxBusy(true);
    report('正在从收件目录导入「' + entry.name + '」…');
    try {
      const imported = await client.importInboxFile(entry.name, { key });
      if (!valid(at)) return;
      inboxKeys.delete(entry.name);
      return accept(imported.artifact);
    } catch (error) {
      if (valid(at)) report('收件目录导入失败：' + describe(error), true);
    } finally {
      if (valid(at)) { inboxImporting = false; controls(); onInboxBusy(false); }
    }
  }
  function pickerStatus(message = '', error = false) {
    const status = $('#inbox-picker-status');
    status.hidden = !message;
    status.textContent = message;
    status.classList.toggle('error', error);
  }
  function inboxLabel(entry, artifact) {
    const dims = artifact.width && artifact.height ? ` · ${artifact.width} × ${artifact.height}` : '';
    return '收件目录 · ' + entry.name + dims;
  }
  // Preview reads belong to one input, independently of the shared import lock.
  function sourcePreview(sound) {
    const kind = sound ? 'audio' : 'image', label = sound ? '音频' : '图片';
    const note = $('#inbox-' + kind + '-note'), retry = $('#inbox-' + kind + '-reload');
    const selected = () => sound ? draft.audioArtifactId : draft.artifactId;
    const elements = sound ? [$('#audio-input-preview')] : [$('#input-preview'), $('#draft-preview')];
    let id, controller;
    function status(text = '', error = false) {
      note.textContent = text; note.hidden = !text;
      note.classList.toggle('error', error);
      retry.hidden = !error;
    }
    function release() {
      controller?.abort(); controller = null;
      if (sound) elements[0].pause();
      for (const el of elements) { el.hidden = true; el.removeAttribute('src'); }
      if (sound) elements[0].load();
      const url = sound ? audioPreview : preview;
      if (url) URL.revokeObjectURL(url);
      if (sound) audioPreview = null;
      else preview = null;
    }
    function clear() { release(); id = undefined; status(); }
    async function read() {
      if (!client || view || loading || !id || selected() !== id) return;
      controller = new AbortController();
      const { signal } = controller;
      const at = epoch;
      const current = () => !signal.aborted && valid(at) && !view && !loading && selected() === id;
      status('正在读取' + label + '预览…');
      const failed = () => {
        if (!current()) return;
        release();
        status(label + '已选用，预览加载失败。', true);
      };
      try {
        const blob = await client.get('/api/v0/artifacts/' + id + (sound ? '/audio' : '/content'), { binary: true, signal });
        if (!current()) return;
        const url = URL.createObjectURL(blob);
        if (sound) audioPreview = url;
        else preview = url;
        for (const el of elements) {
          el.addEventListener('error', failed, { signal, once: true });
          el.src = url; el.hidden = false;
        }
        status();
      } catch (_) { failed(); }
    }
    retry.addEventListener('click', () => { if (!retry.hidden) void read(); });
    return {
      clear,
      owns: value => Boolean(id && id === value),
      select(value) {
        if (value === id) return;
        clear(); id = value; void read();
      }
    };
  }
  // Update only the chosen source. Never restore a snapshot over edits made during import.
  async function pickInboxSource(entry) {
    const sound = entry.kind === 'audio';
    if (!visible || view || busy || loading || inboxLoading || inboxImporting || (sound ? !needsAudio() : !needsImage())) return;
    const marker = intent;
    pickerIntent = marker;
    try {
      await receiveInboxFile(entry, pickerStatus, artifact => {
        const receipt = '已导入「' + entry.name + '」（' + artifact.artifactId + '）。';
        if (marker !== intent || !visible || view || busy || loading) {
          pickerStatus(receipt + '未更改当前草稿。');
          return;
        }
        const label = inboxLabel(entry, artifact);
        if (sound) {
          draft.audioFile = undefined; draft.audioArtifactId = artifact.artifactId;
          $('#audio-file-name').textContent = label;
        } else {
          draft.file = undefined; draft.artifactId = artifact.artifactId;
          $('#file-name').textContent = label;
          if (mode() === 'edit') $('#input-summary').textContent = '填写你的修改要求';
        }
        retryAction = null;
        $('#inbox-picker').open = false;
        pickerStatus(receipt + '已选用，原文件未修改。');
        (sound ? audioSource : imageSource).select(artifact.artifactId);
      });
    } finally {
      if (pickerIntent === marker) { pickerIntent = null; controls(); }
    }
  }
  // Only overview actions replace the whole draft.
  function inboxDraftLoss(entry, targetMode) {
    if (view) return [];
    const lost = [], current = mode();
    const pair = current === 'video-s2v' && targetMode === current;
    if ((draft.file || draft.artifactId) && !(pair && entry.kind === 'audio')) {
      lost.push(video() ? '首帧图片' : '原图');
    }
    if ((draft.audioFile || draft.audioArtifactId) && !(pair && entry.kind === 'image')) {
      lost.push(current === 'video-s2v' ? '驱动音频' : '音频');
    }
    if (draft.frameArtifactIds?.length) lost.push('视频帧');
    const keepFields = canKeepInboxFields(entry, targetMode);
    const prompt = $('#edit-prompt').value;
    if (prompt.trim() && (!keepFields || (targetMode === 'locate' && prompt.length > 200))) lost.push('文字');
    if ($('#summary-transcript').value.trim()) lost.push('字幕');
    if (draft.retriedFromRunId || retryAction) lost.push('重试信息');
    const keepModel = keepFields || pair || (targetMode === 'transcribe' && current === targetMode);
    const loseOcr = current === 'ocr' && targetMode !== 'ocr'
      && OCR_FIELDS.some(([, id, value]) => $('#' + id).value !== String(value));
    const loseVideo = (video() && !['video-i2v', 'video-s2v'].includes(targetMode) && $('#video-resolution').value)
      || (video() && targetMode !== 'video-i2v' && $('#video-duration').value);
    if (loseOcr || loseVideo || selectedComfy() || $('#speech-voice').value || $('#music-timeout').value ||
        (!keepModel && $('#model').value) || (!keepFields && $('#edit-size').value)) lost.push('自定义设置');
    return lost;
  }
  function canKeepInboxFields(entry, targetMode) {
    return entry.kind !== 'audio' && !audio() && ['edit', 'video-i2v', 'vision', 'ocr', 'locate'].includes(targetMode);
  }
  async function importFromInbox(entry, { targetMode: nextMode, isCurrent, report }) {
    const isAudioEntry = entry.kind === 'audio', currentMode = mode();
    if (!cap(createCapabilities[nextMode])) { report('当前工作区不支持此类型素材的创作流程。', true); return; }
    const keepFields = canKeepInboxFields(entry, nextMode);
    const savedModel = $('#model').value, savedPrompt = $('#edit-prompt').value, savedSize = $('#edit-size').value, savedResolution = $('#video-resolution').value, savedDuration = $('#video-duration').value;
    const savedOcr = OCR_FIELDS.map(([, id]) => [id, $('#' + id).value]);
    const prevS2v = nextMode === 'video-s2v' && currentMode === 'video-s2v'
      ? { file: draft.file, artifactId: draft.artifactId, label: $('#file-name').textContent, audioFile: draft.audioFile, audioArtifactId: draft.audioArtifactId, audioLabel: $('#audio-file-name').textContent }
      : {};
    return receiveInboxFile(entry, report, artifact => {
      if (!isCurrent()) {
        report('已导入「' + entry.name + '」（' + artifact.artifactId + '）。已保留当前草稿。');
        return;
      }
      report();
      const entryLabel = inboxLabel(entry, artifact);
      if (nextMode === 'video-s2v') {
        beginDraft({
          ...prevS2v,
          mode: 'video-s2v',
          modelRef: currentMode === 'video-s2v' ? savedModel : '',
          ...(isAudioEntry ? { audioFile: undefined, audioArtifactId: artifact.artifactId, audioLabel: entryLabel } : { file: undefined, artifactId: artifact.artifactId, label: entryLabel })
        });
        $('#video-resolution').value = savedResolution;
      } else {
        beginDraft({
          ...(isAudioEntry ? { audioArtifactId: artifact.artifactId, audioLabel: entryLabel } : { artifactId: artifact.artifactId, label: entryLabel }),
          mode: nextMode,
          modelRef: keepFields || isAudioEntry && currentMode === 'transcribe' ? savedModel : ''
        });
      }
      if (keepFields) {
        $('#edit-prompt').value = nextMode === 'locate' && savedPrompt.length > 200 ? '' : savedPrompt; $('#edit-size').value = savedSize; $('#video-resolution').value = savedResolution; $('#video-duration').value = savedDuration;
        for (const [id, value] of savedOcr) $('#' + id).value = value;
      }
      $('#inbox-picker').open = false;
      feedback('已从收件目录导入「' + entry.name + '」（' + artifact.artifactId + '），原文件未修改。');
      (isAudioEntry ? audioSource : imageSource).select(artifact.artifactId);
    });
  }
  function recovered(results) {
    if (results.some(item => item.action.id === pendingSummary?.id && item.status === 'confirmed')) pendingSummary = null;
    if (loading) { recoveryAfterLoad = results; controls(); return; }
    if (!view) { controls(); return; }
    const active = results.find(item => item.status === 'active' && item.result.operation.runId === view.id);
    if (active) watch(active.result.operation); else controls();
  }
  $('#edit-form').addEventListener('submit', event => { event.preventDefault(); void execute(); });
  $('#inbox-picker').addEventListener('toggle', () => { if ($('#inbox-picker').open) void loadInbox(); });
  $('#inbox-refresh').addEventListener('click', () => { void loadInbox(true); });
  for (const button of document.querySelectorAll('[data-creation-mode]')) button.addEventListener('click', () => {
    if (busy || loading || view || button.disabled || draft.mode === button.dataset.creationMode) return;
    const prevMode = mode(), nextMode = button.dataset.creationMode;
    const prompt = $('#edit-prompt').value, size = $('#edit-size').value, resolution = $('#video-resolution').value, duration = $('#video-duration').value;
    const imgModes = ['edit', 'video-i2v', 'video-s2v', 'vision', 'ocr', 'locate'];
    const audioModes = ['transcribe', 'video-s2v'];
    const textPromptModes = ['edit', 'generate', 'video', 'video-i2v', 'music', 'vision', 'locate', 'summarize'];
    const keepImage = imgModes.includes(prevMode) && imgModes.includes(nextMode);
    const keepAudio = audioModes.includes(prevMode) && audioModes.includes(nextMode);
    const keepPrompt = textPromptModes.includes(prevMode) && textPromptModes.includes(nextMode);
    const keepModel = (vision() && ['vision', 'ocr', 'locate'].includes(nextMode))
      || (video() && ['video', 'video-i2v', 'video-s2v'].includes(nextMode));
    const source = {
      ...(keepImage ? { file: draft.file, artifactId: draft.artifactId, label: $('#file-name').textContent } : {}),
      ...(keepAudio ? { audioFile: draft.audioFile, audioArtifactId: draft.audioArtifactId, audioLabel: $('#audio-file-name').textContent } : {}),
      ...(keepModel ? { modelRef: $('#model').value } : {})
    };
    beginDraft({ mode: nextMode, ...source });
    if (keepPrompt) {
      if (nextMode === 'locate' && prompt.length > 200) {
        $('#edit-prompt').value = '';
        feedback('定位目标最多 200 字，原较长描述未带入。');
      } else {
        $('#edit-prompt').value = prompt;
      }
    }
    if (['edit', 'generate', 'video', 'video-i2v'].includes(prevMode) && ['edit', 'generate', 'video', 'video-i2v'].includes(nextMode)) {
      $('#edit-size').value = size;
    }
    if (['video-i2v', 'video-s2v'].includes(prevMode) && ['video-i2v', 'video-s2v'].includes(nextMode)) {
      $('#video-resolution').value = resolution;
    }
    if (['video', 'video-i2v'].includes(prevMode) && ['video', 'video-i2v'].includes(nextMode)) {
      $('#video-duration').value = duration;
    }
    controls();
  });
  $('#music-retry-clear').addEventListener('click', () => {
    if (busy || view) return;
    draft.retriedFromRunId = undefined;
    draft.retriedFromUnknown = false;
    controls();
  });
  $('#image-file').addEventListener('change', event => { void chooseFile(event.target.files[0]); event.target.value = ''; });
  $('#model').addEventListener('change', () => { renderComfy(); controls(); });
  for (const id of ['model', 'edit-prompt', 'edit-size', 'speech-voice', 'video-resolution', 'video-duration', 'music-timeout']) $('#' + id).addEventListener('input', () => { if (id === 'model') renderComfy(); else invalidateInspection(); controls(); });
  for (const [, id] of OCR_FIELDS) $('#' + id).addEventListener('input', controls);
  $('#audio-file').addEventListener('change', event => { const file = event.target.files[0]; event.target.value = ''; chooseAudio(file); });
  $('#comfy-creation-check').addEventListener('click', () => { void checkComfy(); });
  $('#image-drop').addEventListener('dragover', event => { event.preventDefault(); if (!view && !busy) $('#image-drop').classList.add('dragging'); });
  $('#image-drop').addEventListener('dragleave', () => $('#image-drop').classList.remove('dragging'));
  $('#image-drop').addEventListener('drop', event => { event.preventDefault(); $('#image-drop').classList.remove('dragging'); void chooseFile(event.dataTransfer.files[0]); });
  $('#select-source').addEventListener('click', () => { void select('source'); });
  $('#select-output').addEventListener('click', () => { void select('output'); });
  $('#stop-operation').addEventListener('click', () => { void stop(); });
  $('#retry-operation').addEventListener('click', () => { void retryOperation(); });
  $('#reuse-selected').addEventListener('click', () => { void reuse(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopWatch(); });
  matchMedia('(max-width:640px)').addEventListener('change', event => { if (view) $('#creation-settings').open = !event.matches || vision() && view.status === 'not_started'; });
  return Object.freeze({
    connect(http, coordinator, info) { client = http; media = coordinator; session = info; visible = true; inboxEntries = null; inboxKindLoaded = null; inboxAttemptedKind = null; inboxKeys.clear(); controls(); },
    setModels(values) { const selected = $('#model').value; models = values; fillModels(selected); renderComfy(); controls(); },
    beginDraft,
    importFromInbox,
    inboxDraftLoss,
    get inboxBusy() { return inboxImporting; },
    importForCrop(entry, report) {
      if (entry.kind !== 'image' || !cap('local-media.crop')) return;
      return receiveInboxFile(entry, report, artifact => artifact.artifactId);
    },
    reuse,
    async prepareVerification({ capability, modelRef }) {
      if (!client || busy || !cap('runs.continue')) return;
      const at = epoch, next = capability === 'vision' ? 'vision' : capability === 'video-gen' ? 'video' : capability === 'music-gen' ? 'music' : capability === 'tts' ? 'tts' : capability === 'transcribe' ? 'transcribe' : cap('generations.create') ? 'generate' : 'edit';
      if (!cap(createCapabilities[next])) { feedback('当前工作区没有此验证流程，请使用已接入的 CLI / DSH 功能。', true); return; }
      let file;
      if (next === 'edit' || next === 'vision') {
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 256;
        const context = canvas.getContext('2d'); context.fillStyle = '#fff'; context.fillRect(0, 0, 256, 256);
        context.fillStyle = '#e03131'; context.beginPath(); context.arc(128, 128, 64, 0, Math.PI * 2); context.fill();
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        if (!blob) { feedback('无法准备测试图片，请手动选择素材。', true); return; }
        file = new File([blob], 'iris-test-circle.png', { type: 'image/png' });
      }
      if (!valid(at)) return;
      beginDraft({ mode: next, modelRef, file });
      $('#edit-prompt').value = next === 'vision' ? '图片中的圆形是什么颜色？' : next === 'music' ? 'A calm, short acoustic piano melody.' : next === 'tts' ? '你好' : next === 'edit' ? '将红色圆形改为蓝色，保留白色背景。' : next === 'generate' ? 'A simple red circle on a plain white background.' : next === 'video' ? 'A purple iris flower swaying gently in the breeze.' : '';
      feedback(next === 'vision' ? '验证草稿已准备。先保存任务，核对后再点击开始看图，可能产生费用。' : next === 'transcribe' ? '验证草稿已准备。请选择实际音频，确认后点击开始转写，可能产生费用。'
        : '验证草稿已准备。请核对模型及参数，再明确点击生成；可能产生供应商费用。'); controls();
    },
    loading() { imageSource.clear(); audioSource.clear(); pickerStatus(); loading = true; recoveryAfterLoad = null; stopWatch(); invalidateInspection(); controls(); },
    view(value, { sameRun = false } = {}) {
      const changed = view?.id !== value.id;
      loading = false; view = value; retryAction = null;
      if (changed) { activeOperation = null; stopWatch(); }
      if (!sameRun) { fillModels(value.input.modelRef); $('#edit-prompt').value = value.input.question ?? value.input.target ?? value.input.text ?? value.input.prompt ?? ''; $('#edit-size').value = value.input.size || ''; $('#speech-voice').value = value.input.voice || ''; $('#video-resolution').value = value.input.resolution || ''; $('#video-duration').value = value.input.duration ?? ''; $('#music-timeout').value = value.input.timeoutMs ?? ''; $('#summary-transcript').value = value.input.transcript || '';
        for (const [key, id, fallback] of OCR_FIELDS) $('#' + id).value = value.input[key] ?? fallback;
        $('#input-summary').textContent = value.input.modelRef; $('#file-name').textContent = '流程原图';
        if (matchMedia('(max-width:640px)').matches) $('#creation-settings').open = vision() && value.status === 'not_started'; }
      renderComfy(); controls();
      if (recoveryAfterLoad) { const results = recoveryAfterLoad; recoveryAfterLoad = null; recovered(results); }
    },
    source(url) { $('#input-preview').src = url; $('#input-preview').hidden = false; },
    sourceAudio(url) { $('#audio-input-preview').src = url; $('#audio-input-preview').hidden = false; },
    cancelChain,
    show(value) {
      const returning = value && !visible; visible = value;
      if (!value) cancelChain(); else if (returning && client) void recover();
      promptEditor.sync();
    },
    recovered,
    canRetrySummary(action, runId) { return Boolean(runId || pendingSummary?.id === action.id); },
    retry(action) {
      if (busy) return;
      if (['continue', 'stop'].includes(action.kind)) { retryAction = action; feedback('将使用原身份接回此操作，请确认后点击。'); controls(); return; }
      if (action.kind === 'summarize-create') {
        const inputs = pendingSummary?.id === action.id ? pendingSummary.input
          : view?.recipe === 'summarize/v0' && view.id === action.runId ? view.input : null;
        if (!inputs) return;
        beginDraft({ mode: 'summarize', frameArtifactIds: inputs.frameArtifactIds, modelRef: inputs.modelRef });
        $('#edit-prompt').value = inputs.question || '';
        $('#summary-transcript').value = inputs.transcript || '';
      } else {
        beginDraft({ artifactId: ['flow-create', 'video-i2v-create', 'video-s2v-create', 'vision-create', 'ocr-create', 'locate-create'].includes(action.kind) ? action.artifactId : undefined,
          audioArtifactId: action.kind === 'transcription-create' ? action.artifactId : action.kind === 'video-s2v-create' ? action.audioArtifactId : undefined,
          mode: ({ 'generation-create': 'generate', 'video-create': 'video', 'video-i2v-create': 'video-i2v', 'video-s2v-create': 'video-s2v', 'music-create': 'music', 'audio-import': 'transcribe', 'transcription-create': 'transcribe', 'speech-create': 'tts', 'vision-create': 'vision', 'ocr-create': 'ocr', 'locate-create': 'locate' })[action.kind] || 'edit' });
      }
      retryAction = action; feedback(IMPORTS.includes(action.kind) ? '请重新提供原素材字节，再按原 Key 接回。' : '请重新提供原模型、要求与参数，再按原 Key 接回。'); controls();
    },
    async refresh() { if (activeOperation && ACTIVE.has(activeOperation.state)) watch(activeOperation); controls(); },
    disconnect() {
      pickerIntent = null; pickerStatus();
      epoch++; intent++; stopWatch(); inboxController?.abort(); inboxController = null; inboxLoading = false; inboxImporting = false; inboxEntries = null; inboxKindLoaded = null; inboxAttemptedKind = null; inboxKeys.clear();
      $('#inbox-picker').open = false; $('#inbox-picker').hidden = true; $('#inbox-picker-list').replaceChildren(); $('#inbox-picker-note').hidden = true; $('#inbox-picker-note').textContent = '';
      client = media = session = null; view = null; draft = {}; models = []; busy = stopping = loading = false; job = activeOperation = retryAction = recoveryAfterLoad = pendingSummary = null;
      imageSource.clear(); audioSource.clear(); $('#image-file').value = '';
      $('#audio-file').value = ''; $('#audio-file-name').textContent = 'WAV / MP3 / OGG / FLAC，最大20 MiB。'; $('#speech-voice').value = '';
      $('#edit-prompt').value = ''; $('#edit-size').value = ''; $('#video-resolution').value = ''; $('#video-duration').value = ''; $('#music-timeout').value = ''; $('#summary-transcript').value = ''; fillModels(); renderComfy(true); feedback(); controls();
    }
  });
}
