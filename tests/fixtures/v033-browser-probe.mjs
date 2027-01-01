import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createApplicationRuntime } from '../../lib/application-runtime.js';
import { createCoreArtifact } from '../../lib/core-artifacts.js';
import { commitFlowCreation, prepareFlowCreation } from '../../lib/flow-store.js';
import { writeLocalApiTokenFile } from '../../lib/local-api.js';
import { ffmpegAvailable } from '../../lib/media-probe.js';
import { definePlugin, createCorePluginRegistry } from '../../lib/plugins.js';
import { FLOW_BINDING, FLOW_MODEL, FLOW_SOURCE, imageFlowFixture } from './image-flow-fixture.mjs';
import { AUDIO_WAV, SPEECH_MODEL, TRANSCRIBE_MODEL, audioFlowFixture } from './audio-flow-fixture.mjs';

/** Real Chromium probe for 0.3.3: video i2v/s2v UI, music/v0 + informed retry lineage, outbox overview, and Host-Owned Schema Auto Form. */
export async function verifyV033Browser({ out, cdp, evaluate, click, wait, chooseToken, report, save, dimensions, measure, capture, restart }) {
  const result = report.v033 = { status: 'running', checks: [], actualPaidCalls: 0 };
  const check = async (name, expression) => { assert.equal(await evaluate(expression), true, name); result.checks.push(name); save(); };
  const field = (selector, value) => evaluate(`(()=>{const n=document.querySelector(${JSON.stringify(selector)});n.value=${JSON.stringify(value)};n.dispatchEvent(new Event('input',{bubbles:true}));n.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  const status = title => wait(() => evaluate(`document.body.dataset.page==='studio'&&document.querySelector('#viewer').getAttribute('aria-busy')==='false'&&!document.querySelector('#run-view').hidden&&document.querySelector('#status-title').textContent===${JSON.stringify(title)}`), title);

  let musicCalls = 0, musicMode = '502';
  const musicServer = http.createServer(async (req, res) => {
    for await (const _chunk of req) { /* drain */ }
    musicCalls++;
    if (musicMode === '502') {
      musicMode = 'ok';
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'controlled 502' } }));
      return;
    }
    if (musicMode === 'drop') {
      musicMode = 'ok';
      req.socket.destroy();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'data:audio/wav;base64,' + AUDIO_WAV.toString('base64') } }] }));
  });
  await new Promise(resolve => musicServer.listen(0, '127.0.0.1', resolve));

  // Zero-frontend-code multimodal plugin: NO pages/settings/renderers, ONLY an operation with typed enum + nested object + artifactInputTypes + ui!
  const autoFormPlugin = definePlugin({
    manifest: {
      contractVersion: 0, id: 'example.auto-mm', version: '1.0.0',
      compatibility: { min: '0.3.0-alpha.1', maxExclusive: '0.5.0' },
      contributions: {
        operations: [{
          id: 'analyze', version: '1.0.0', title: '音频特征摘要（零前端）', mode: 'writer',
          commands: ['artifact.read', 'artifact.lineage', 'artifact.import'],
          artifactInputs: ['audioId', 'extraRefs'],
          artifactInputTypes: { audioId: ['audio'], extraRefs: ['image'] },
          artifactOutputKinds: ['json'],
          ui: { category: 'local-tool', summary: '宿主托管表单：读取音频并输出 JSON 特征摘要。' },
          inputSchema: {
            type: 'object',
            properties: {
              audioId: { type: 'string', pattern: '^artifact_[a-f0-9]{24}$', title: '输入音频' },
              extraRefs: { type: 'array', items: { type: 'string', pattern: '^artifact_[a-f0-9]{24}$' }, minItems: 0, title: '附加参考图' },
              profile: { type: 'string', enum: ['quick', 'full'], title: '分析档位' },
              buckets: { type: 'integer', minimum: 1, maximum: 16, title: '分桶数量' },
              strictMode: { type: 'boolean', enum: [false, true], title: '严格模式' },
              tags: { type: 'array', items: { type: 'string' }, title: '标签列表' },
              options: {
                type: 'object',
                properties: { tag: { type: 'string' }, weight: { type: 'integer', minimum: 1, maximum: 10 } },
                additionalProperties: false,
                title: '扩展选项'
              }
            },
            required: ['audioId', 'extraRefs', 'profile', 'strictMode', 'tags', 'options'],
            additionalProperties: false
          }
        }]
      }
    },
    activate() {
      return {
        operations: {
          async analyze(input, { core }) {
            const read = await core.execute('artifact.read', { artifact_id: input.audioId });
            const lineage = await core.execute('artifact.lineage', { artifact_id: input.audioId });
            const bytes = Buffer.from(read.bytesBase64, 'base64');
            const summary = {
              source: input.audioId, extraRefs: input.extraRefs, mediaType: read.mediaType, bytes: bytes.length,
              profile: input.profile, buckets: input.buckets ?? 4,
              strictMode: input.strictMode, tags: input.tags, options: input.options,
              parents: lineage.totalParents, runs: lineage.totalRuns
            };
            const saved = await core.execute('artifact.import', {
              media_type: 'application/json',
              bytes: Buffer.from(JSON.stringify(summary), 'utf8')
            });
            return { summary, artifactId: saved.artifact.id };
          }
        }
      };
    }
  });

  const root = path.join(out, 'v033-core');
  const outboxDir = path.join(out, 'v033-outbox');
  fs.mkdirSync(outboxDir, { mode: 0o700 });
  fs.writeFileSync(path.join(outboxDir, 'demo-export.png'), FLOW_SOURCE);
  fs.writeFileSync(path.join(outboxDir, '.staging-hidden'), 'skip');
  const config = path.join(out, 'v033-providers.json');
  fs.writeFileSync(config, JSON.stringify({
    providers: [
      {
        id: 'dash', enabled: true, apiKey: 'LOCAL_ONLY_KEY',
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', mediaProtocol: 'dashscope',
        models: [
          { id: 'wan2.2-t2v-plus', capabilities: ['video-gen'] },
          { id: 'wan2.6-i2v', capabilities: ['video-gen'] },
          { id: 'wan2.2-s2v', capabilities: ['video-gen'] }
        ]
      },
      {
        id: 'music-box', enabled: true, apiKey: 'LOCAL_ONLY_KEY',
        baseUrl: 'http://127.0.0.1:' + musicServer.address().port + '/v1',
        models: [{ id: 'piano-v1', capabilities: ['music-gen'], musicProtocol: 'gemini-web-music' }]
      }
    ],
    assignments: {
      'video-gen': ['dash::wan2.2-t2v-plus', 'dash::wan2.6-i2v', 'dash::wan2.2-s2v'],
      'music-gen': ['music-box::piano-v1']
    }
  }), { mode: 0o600 });

  const images = imageFlowFixture(root), audio = audioFlowFixture();
  const app = createApplicationRuntime({ dataRoot: root, ...audio, resolveImageCandidates: images.resolveImageCandidates,
    resolveTaskAdapter: task => task.capability === 'image' ? images.resolveTaskAdapter(task) : audio.resolveTaskAdapter(task) });
  const registry = await createCorePluginRegistry({ plugins: [autoFormPlugin] });
  try {
    await app.execute('flow.init', {});
    await app.execute('execution.init', { video: true });
    const { artifact: image } = await app.execute('artifact.import', { image_bytes: FLOW_SOURCE });
    const { run: edit } = await app.execute('flow.create', { source_artifact_id: image.id, model_ref: FLOW_MODEL, prompt: 'gallery cursor' });
    await app.execute('flow.continue', { run_id: edit.id });
    const speech = await app.execute('creation.speech', { key: crypto.randomUUID(), value: { modelRef: SPEECH_MODEL, text: '作品库' } });
    const { run: voice } = await app.execute('flow.continue', { run_id: speech.flow.run.id });
    for (let i = 0; i < 2; i++) {
      await app.execute('creation.transcribe', { key: crypto.randomUUID(),
        value: { modelRef: TRANSCRIBE_MODEL, sourceArtifactId: voice.output.artifactId } });
    }
    const seededAudio = (await app.execute('creation.audio', { key: crypto.randomUUID(), bytes: AUDIO_WAV, mediaType: 'audio/wav' })).artifact;
    let seededVideo = null;
    if (ffmpegAvailable()) {
      const sampleMp4 = path.join(out, 'v033-sample.mp4');
      const gen = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=purple:s=160x120:d=1.2:r=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', sampleMp4], { encoding: 'utf8' });
      assert.equal(gen.status, 0, gen.stderr || 'sample mp4 generation failed');
      seededVideo = await app.run('writer', rt => rt.run('execute', ({ dataRoot: r }) =>
        createCoreArtifact(r, { bytes: fs.readFileSync(sampleMp4), mediaType: 'video/mp4', kind: 'generated-video' })));
    }

    const session = await restart({
      dataRoot: root, providerConfigPath: config, allowExecution: true, allowSelection: true,
      outboxDir, pluginRegistry: registry, allowedOperations: ['example.auto-mm.analyze']
    });
    const token = path.join(out, 'v033-owner-token');
    writeLocalApiTokenFile(token, session.accessToken, root);
    await cdp('Page.navigate', { url: 'about:blank' });
    await cdp('Page.navigate', { url: session.origin + '/#overview' });
    await wait(() => evaluate("document.querySelector('#connection')?.hidden===false"), 'v033 login screen');
    await chooseToken(token);
    await wait(() => evaluate("document.body.classList.contains('connected')&&!document.querySelector('#overview-panel').hidden"), 'v033 overview connected');
    await wait(() => evaluate("!document.querySelector('#overview-outbox').hidden&&document.querySelector('#overview-outbox-list').children.length===1"), 'outbox overview rendered');

    // 1. Overview outbox status (zero host path, accurate bytes & timestamp!) + video 3 modes + music card connected
    await check('overview shows controlled outbox bare filename, size and zero host paths', `document.querySelector('#overview-outbox-list').textContent.includes('demo-export.png')&&/(?:B|KiB|MiB)/.test(document.querySelector('#overview-outbox-list').textContent)&&!document.querySelector('#overview-outbox').textContent.includes('.staging-hidden')&&!document.querySelector('#overview-outbox').textContent.includes(${JSON.stringify(outboxDir)})`);
    await check('overview exposes video t2v/i2v/s2v and music creation shortcuts', "['video','video-i2v','video-s2v','music'].every(m=>!document.querySelector('[data-overview-create=\"'+m+'\"]').disabled)");

    // 2. Grouped creation modes + Video i2v & s2v creation forms + model mode filtering
    await click('[data-overview-create="video-i2v"]');
    await check('creation modes are organized into semantic media groups', "['image','video','audio'].every(g=>!document.querySelector('.creation-mode-group[data-mode-group=\"'+g+'\"]').hidden)&&document.querySelector('.creation-mode-group[data-mode-group=\"vision\"]').hidden");
    await check('video-i2v filters models to i2v-capable, makes prompt optional and shows resolution', "document.querySelector('[data-creation-mode=\"video-i2v\"]').getAttribute('aria-pressed')==='true'&&!document.querySelector('#edit-prompt').required&&!document.querySelector('#source-input').hidden&&document.querySelector('#audio-source-input').hidden&&!document.querySelector('#video-resolution-field').hidden&&[...document.querySelector('#model').options].map(o=>o.value).filter(Boolean).join(',')==='dash::wan2.6-i2v'");

    await click('[data-creation-mode="video-s2v"]');
    await check('video-s2v filters models to s2v-capable, hides prompt and shows both image and audio inputs', "document.querySelector('[data-creation-mode=\"video-s2v\"]').getAttribute('aria-pressed')==='true'&&document.querySelector('#edit-prompt').hidden&&!document.querySelector('#source-input').hidden&&!document.querySelector('#audio-source-input').hidden&&[...document.querySelector('#model').options].map(o=>o.value).filter(Boolean).join(',')==='dash::wan2.2-s2v'");

    // 3. Music creation -> controlled HTTP 502 (single submission!) -> informed retry button -> ready audio + retried-from lineage + Web outbox export + cross-mode reuse!
    await click('[data-creation-mode="music"]');
    await field('#model', 'music-box::piano-v1');
    await field('#edit-prompt', 'Gentle rain acoustic piano');
    await click('#start-edit');
    await status('需要核对原任务');
    const failedRunId = await evaluate('location.hash.slice(1)');
    assert.equal(musicCalls, 1, 'Core music/v0 must never silently retry HTTP 502');
    await check('failed music run exposes informed retry button', "!document.querySelector('#retry-music-draft').hidden");

    await click('#retry-music-draft');
    await check('informed retry pre-populates prompt and displays retried-from banner', `!document.querySelector('#music-retry-banner').hidden&&document.querySelector('#music-retry-text').textContent.includes(${JSON.stringify(failedRunId)})&&document.querySelector('#edit-prompt').value==='Gentle rain acoustic piano'`);
    await click('#start-edit');
    await status('音乐已就绪');
    assert.equal(musicCalls, 2);
    const musicId = await evaluate('location.hash.slice(1)');
    const { run: music } = await app.execute('flow.inspect', { run_id: musicId });
    const input = { model_ref: music.input.model_ref, prompt: music.input.prompt };
    const imageIds = [];
    const datedModel = 'flow-fixture::image-model-pro-2026-06-22';
    await app.run('writer', rt => rt.run('execute', ({ dataRoot }) => {
      // The selectable edit is #60, the cursor for the last five rows.
      for (let i = 0; i < 65; i++) {
        if (i === 59) { imageIds.push(edit.id); continue; }
        const intent = prepareFlowCreation({ providerBinding: FLOW_BINDING,
          source: { artifactId: image.id, sha256: image.digest.value },
          input: { model_ref: i === 0 ? datedModel : FLOW_MODEL, source_artifact_id: image.id, prompt: 'gallery page', n: 1 } });
        intent.createdAt = new Date(Date.parse(edit.createdAt) + 59 - i).toISOString();
        imageIds.push(commitFlowCreation(dataRoot, intent).id);
      }
      for (let i = 0; i < 41; i++) {
        const intent = prepareFlowCreation({ recipe: music.recipe, providerBinding: music.providerBinding, input });
        intent.createdAt = new Date(Date.parse(music.createdAt) + 1000 + i).toISOString();
        commitFlowCreation(dataRoot, intent);
      }
    }));

    const cards = "document.querySelectorAll('#gallery-grid .gallery-card')";
    const galleryIdle = "document.querySelector('#gallery-grid').getAttribute('aria-busy')==='false'";
    const feedback = "document.querySelector('#gallery-feedback').textContent";
    const more = "document.querySelector('#gallery-more')";
    await dimensions(320, 844);
    await click('#media-tab');
    await wait(() => evaluate(galleryIdle), 'image gallery loaded at 320px');
    await measure('v035-gallery-image-320');
    await dimensions(390, 844);
    await measure('v035-gallery-image-390');
    await check('dated model fits beside or above the timestamp at 390px', `(() => {
      const meta = ${cards}[0].querySelector('.gallery-meta'), model = meta.querySelector('.gallery-model');
      return meta.title === '${datedModel}' && model.textContent === 'image-model-pro-2026-06-22'
        && model.scrollWidth <= model.clientWidth && model.scrollHeight <= model.clientHeight
        && meta.querySelector('.gallery-date').textContent.endsWith(' · flow-fixture');
    })()`);
    const labels = "document.querySelectorAll('#gallery-grid .gallery-match')";
    await field('#gallery-search', image.id);
    await wait(() => evaluate(`${galleryIdle}&&${labels}.length===20&&!${more}.hidden`), 'image source matches the first page');
    await click('[data-filter="unselected"]');
    await wait(() => evaluate(`${galleryIdle}&&${labels}.length===20`), 'unselected image search');
    for (const count of [40, 60]) {
      await click('#gallery-more');
      await wait(() => evaluate(`${galleryIdle}&&${labels}.length===${count}&&!${more}.hidden`), 'image source matches ' + count + ' rows');
    }
    await check('each image card describes the matching source', `[...${cards}].every(n=>n.getAttribute('aria-description')==='匹配作品 · 用作来源')`);
    const listRequests = () => report.requests.filter(item => new URL(item.url).pathname === '/api/v0/runs').length;
    const details = id => report.requests.filter(item => new URL(item.url).pathname === '/api/v0/runs/' + id).length;
    const directStart = report.requests.length, beforeDirect = listRequests(), beforeDetail = details(failedRunId);
    const pasted = ' ' + failedRunId.toUpperCase() + ' ';
    const searchInput = "document.querySelector('#gallery-search')";
    await evaluate(`(() => {
      const input = ${searchInput};
      for (const value of ['${failedRunId.slice(0, -1)}', '${pasted}']) {
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    })()`);
    await evaluate(`${searchInput}.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true}))`);
    await dimensions(320, 844);
    await measure('gallery-open-run-320');
    await dimensions(390, 844);
    await measure('gallery-open-run-390');
    await evaluate('new Promise(resolve=>setTimeout(resolve,250))');
    await check('a complete ID offers both actions and leaves the current list intact',
      `${galleryIdle}&&${cards}.length===60&&!document.querySelector('#gallery-run-actions').hidden`);
    assert.equal(listRequests(), beforeDirect);
    assert.equal(details(failedRunId), beforeDetail, 'IME confirmation must not open a Run');
    await click('#gallery-open');
    await status('需要核对原任务');
    await check('direct ID opens the exact original across filters, not its retry', `location.hash==='#${failedRunId}'`);
    assert.equal(details(failedRunId), beforeDetail + 1);
    await click('#gallery-return');
    await check('direct return restores the input, pages and original filter without a removal notice',
      `document.activeElement===${searchInput}&&${searchInput}.value==='${pasted}'&&${cards}.length===60&&!${more}.hidden&&${labels}.length===60
      &&document.querySelector('[data-filter=unselected]').getAttribute('aria-pressed')==='true'&&!${feedback}.includes('已移除')`);
    const missing = 'run_' + '0'.repeat(24);
    await field('#gallery-search', missing);
    await click('#gallery-open');
    await wait(() => evaluate("document.querySelector('#gallery-run-status').textContent.includes('IRIS_API_NOT_FOUND')"), 'missing ID feedback');
    await check('missing ID stays editable in the gallery', `document.activeElement===${searchInput}&&${searchInput}.value==='${missing}'&&${cards}.length===60`);
    assert.equal(details(missing), 1);
    assert.equal(listRequests(), beforeDirect, 'input, direct read, return and missing ID must not list Runs');
    assert(report.requests.slice(directStart).every(item => item.method === 'GET'));
    await field('#gallery-search', image.id);
    const editCard = '[data-gallery-run="' + edit.id + '"]';
    await click(editCard);
    await status('图片已就绪');
    const beforeReturn = listRequests();
    await dimensions(320, 844);
    await click('#gallery-return');
    await check('return restores 60 cards and focus across a resize', `${cards}.length===60&&document.activeElement===${cards}[59]&&document.activeElement.getBoundingClientRect().top<innerHeight`);
    assert.equal(listRequests(), beforeReturn);
    await click(editCard);
    await status('图片已就绪');
    await click('#select-source');
    await status('已选择原图');
    await wait(() => evaluate("document.querySelector('#selection-feedback').textContent.includes('选择已保存')"), 'selection saved');
    await click('#media-tab');
    await check('selecting the cursor removes only that card and restores filter focus',
      `${cards}.length===59&&document.activeElement.dataset.filter==='unselected'&&document.querySelector('[data-filter=selected] span').textContent==='1'&&document.querySelector('[data-filter=unselected] span').textContent==='64'`);
    await click('#gallery-more');
    await wait(() => evaluate(`${galleryIdle}&&${cards}.length===64&&${more}.hidden`), 'load remaining items after the cursor leaves the filter');
    assert.deepEqual(await evaluate(`[...${cards}].map(n=>n.dataset.galleryRun)`), imageIds.filter(id => id !== edit.id));
    await click('[data-filter="all"]');
    await wait(() => evaluate(`${galleryIdle}&&${cards}.length===20`), 'reset to the first page');
    await field('#gallery-search', edit.id);
    await click('#gallery-open');
    await status('已选择原图');
    await click('#select-output');
    await status('已选择结果');
    await wait(() => evaluate("document.querySelector('#selection-feedback').textContent.includes('选择已保存')"), 'off-page selection saved');
    await click('#gallery-return');
    await wait(() => evaluate(`${galleryIdle}&&${feedback}.includes('已重新读取')`), 'off-page selection refreshes the original result set');
    await check('off-page selection keeps accurate counts and focus',
      `document.activeElement===${searchInput}&&${cards}.length===20&&document.querySelector('[data-filter=selected] span').textContent==='1'`);
    await field('#gallery-search', image.id);
    // Send a real cursor from another category to exercise server rejection.
    await evaluate(`(() => {
      const original = window.fetch;
      window.fetch = (url, options) => {
        const page = new URL(url, location.origin);
        if (page.pathname !== '/api/v0/runs' || !page.searchParams.has('cursor')) return original(url, options);
        window.fetch = original;
        page.searchParams.set('cursor', '${voice.id}');
        return original(page.href, options);
      };
    })()`);
    await click('#gallery-more');
    await wait(() => evaluate(`${galleryIdle}&&${feedback}.includes('分页位置已失效')`), 'invalid cursor resets the gallery');
    await check('invalid cursor replaces the list without duplicates', `${cards}.length===20&&${cards}[0].dataset.galleryRun==='${imageIds[0]}'`);
    await dimensions(390, 844);
    // Pasting a music artifact ID while on default image tab offers one-click cross-category search.
    const artifactSearch = music.output.artifactId.toUpperCase();
    await field('#gallery-search', artifactSearch);
    await wait(() => evaluate(`${galleryIdle}&&${feedback}==='找到 0 个流程'&&!document.querySelector('#gallery-search-all').hidden`), 'single-category zero result offers all-category search shortcut');
    await click('#gallery-search-all');
    await wait(() => evaluate(`${galleryIdle}&&${cards}.length===1&&${feedback}==='找到 1 个流程'&&document.querySelector('[data-gallery-kind="all"]').getAttribute('aria-pressed')==='true'&&document.querySelector('#gallery-filters').hidden`), 'all-category shortcut switches to kind=all and finds music run');
    await check('all-category search finds the original music run', `Boolean(document.querySelector('[data-gallery-run="${musicId}"]'))`);
    await check('music output role is visible', `${labels}[0].innerText==='匹配作品 · 本流程产出'`);
    await check('music card preserves the searchable reference', `${cards}[0].querySelector('.gallery-meta').title===${JSON.stringify(music.input.model_ref)}`);
    await field('#gallery-search', music.music.taskId);
    await wait(() => evaluate(`${galleryIdle}&&${labels}.length===0&&${cards}.length===1&&${feedback}==='找到 1 个流程'&&Boolean(document.querySelector('[data-gallery-run="${musicId}"]'))`), 'taskId search drops the artifact role');
    await field('#gallery-search', voice.output.artifactId);
    await wait(() => evaluate(`${galleryIdle}&&${labels}.length===3`), 'shared audio returns three matches');
    for (const width of [1366, 390, 320]) {
      await dimensions(width, 844);
      await measure('gallery-shared-audio-' + width);
      await check('two sources precede the original speech at ' + width,
        `[...${labels}].map(n=>n.innerText).join('|')==='匹配作品 · 用作来源|匹配作品 · 用作来源|匹配作品 · 本流程产出'&&${cards}[2].dataset.galleryRun==='${voice.id}'`);
    }
    await evaluate(`${cards}[2].querySelector('button').focus()`);
    const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
    await cdp('Input.dispatchKeyEvent', { ...enter, type: 'keyDown', text: '\r' });
    await cdp('Input.dispatchKeyEvent', { ...enter, type: 'keyUp' });
    await status('语音已就绪');
    await check('Enter opens the original speech', `location.hash.slice(1)==='${voice.id}'`);
    await click('#media-tab');
    await wait(() => evaluate(`${galleryIdle}&&${labels}.length===3`), 'return restores shared audio matches');
    await check('audio return focuses the open button', `document.activeElement===${cards}[2].querySelector('button')`);
    await dimensions(390, 844);
    await field('#gallery-search', '');
    await wait(() => evaluate(`${galleryIdle}&&${labels}.length===0&&${cards}.length===20`), 'clearing search drops all match labels');
    await click('[data-gallery-kind="music"]');
    await wait(() => evaluate(`${galleryIdle}&&${cards}.length===20&&${feedback}.includes('43')`), 'gallery shows the first 20 of 43 music runs');
    await check('the target run is beyond the first gallery page', `!document.querySelector('[data-gallery-run="${musicId}"]')`);
    await field('#gallery-search', music.input.model_ref);
    await wait(() => evaluate(`${galleryIdle}&&${cards}.length===20&&${feedback}==='找到 43 个流程'`), 'search by model returns paginated music runs');
    await click('#gallery-more');
    await wait(() => evaluate(`${galleryIdle}&&${cards}.length===40&&!${more}.hidden`), 'search loads its second page');

    const beforeRelated = listRequests(), beforeEnter = details(failedRunId);
    await field('#gallery-search', failedRunId);
    await click('#gallery-related');
    await wait(() => evaluate(`${galleryIdle}&&${cards}.length===2`), 'explicit related Run search');
    assert.deepEqual(new Set(await evaluate(`[...${cards}].map(n=>n.dataset.galleryRun)`)), new Set([failedRunId, musicId]));
    await capture('gallery-run-actions-390');
    assert.equal(listRequests(), beforeRelated + 1);
    await evaluate(`${searchInput}.focus()`);
    await cdp('Input.dispatchKeyEvent', { ...enter, type: 'keyDown', text: '\r' });
    await cdp('Input.dispatchKeyEvent', { ...enter, type: 'keyUp' });
    await status('需要核对原任务');
    await click('#media-tab');
    await check('Enter opens the original and returns to related results', `document.activeElement===${searchInput}&&${cards}.length===2`);
    assert.equal(details(failedRunId), beforeEnter + 1);
    assert.equal(listRequests(), beforeRelated + 1);
    await field('#gallery-search', failedRunId.slice(0, -1));
    await wait(() => evaluate(`${galleryIdle}&&document.querySelector('#gallery-run-actions').hidden&&${cards}.length===2`), 'partial IDs use ordinary search');
    assert.equal(listRequests(), beforeRelated + 2);

    // Hold an old response past the browser's abort to exercise the gallery's own response isolation.
    await evaluate(`(() => {
      const fetchPage=window.fetch;
      window.fetch=(url,options)=>{
        if (new URL(url,location.origin).searchParams.get('q')!=='obsolete-query-xyz') return fetchPage(url,options);
        window.obsoleteSearchSignal=options.signal;
        return new Promise(resolve=>{
          window.finishObsoleteSearch=()=>{
            window.fetch=fetchPage;
            resolve(Response.json({contractVersion:0,counts:{all:0,selected:0,unselected:0},runs:[],total:0,nextCursor:null}));
          };
        });
      };
    })()`);
    await field('#gallery-search', 'obsolete-query-xyz');
    await wait(() => evaluate("typeof window.finishObsoleteSearch==='function'"), 'old query is in flight');
    await check('a new search hides pagination from the previous query', `${more}.hidden&&${cards}.length===0`);
    await field('#gallery-search', failedRunId);
    await check('a complete ID aborts an obsolete search and clears busy', `window.obsoleteSearchSignal.aborted&&${galleryIdle}`);
    const beforeNoPage = listRequests();
    await click('#gallery-open');
    await status('需要核对原任务');
    await click('#gallery-return');
    await check('return after an interrupted search does not apply the ID or show stale results',
      `${galleryIdle}&&document.activeElement===${searchInput}&&${feedback}===''&&document.querySelector('#gallery-empty').hidden`);
    assert.equal(listRequests(), beforeNoPage);
    await field('#gallery-search', artifactSearch);
    await wait(() => evaluate(`${galleryIdle}&&${cards}.length===1&&${feedback}==='找到 1 个流程'`), 'search finds an older run by its output artifact');
    await evaluate(`(async()=>{window.finishObsoleteSearch(); await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));})()`);
    await check('late search response cannot replace the current results', `${cards}.length===1&&${labels}[0].innerText==='匹配作品 · 本流程产出'&&${feedback}==='找到 1 个流程'&&${more}.hidden`);
    // Return a real detail after the user has edited the input. An ignored
    // fetch abort must not navigate away from the newer choice.
    await evaluate(`(() => {
      const original = window.fetch;
      window.fetch = async (url, options) => {
        if (new URL(url, location.origin).pathname !== '/api/v0/runs/${musicId}') return original(url, options);
        window.fetch = original;
        window.oldDetailSignal = options.signal;
        const response = await original(url, { ...options, signal: undefined });
        return new Promise(resolve => { window.finishOldDetail = () => resolve(response); });
      };
    })()`);
    await field('#gallery-search', musicId);
    await click('#gallery-open');
    await wait(() => evaluate("typeof window.finishOldDetail==='function'"), 'held detail response');
    await field('#gallery-search', failedRunId);
    await evaluate(`(async()=>{window.finishOldDetail(); await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));})()`);
    await check('superseded detail cannot open the wrong Run', `window.oldDetailSignal.aborted&&${galleryIdle}
      &&document.body.dataset.page==='gallery'&&${searchInput}.value==='${failedRunId}'&&!document.querySelector('#gallery-open').disabled`);
    await field('#gallery-search', artifactSearch);
    assert.equal(musicCalls, 2, 'gallery search must never call the music provider');
    await measure('v035-gallery-search-mobile');
    await click('#gallery-grid .gallery-card button');
    await status('音乐已就绪');
    await check('search result opens the original music run', `location.hash.slice(1)===${JSON.stringify(musicId)}`);
    await click('#media-tab');
    await wait(() => evaluate(`${galleryIdle}&&${cards}.length===1&&document.querySelector('#gallery-search').value===${JSON.stringify(artifactSearch)}`), 'gallery preserves search on return from the run');
    await field('#gallery-search', 'no-such-model-xyz');
    await wait(() => evaluate(`${galleryIdle}&&${feedback}==='找到 0 个流程'`), 'unmatched query completes');
    await check('zero results show the gallery empty state', `${cards}.length===0&&!document.querySelector('#gallery-empty').hidden`);
    await field('#gallery-search', '');
    await wait(() => evaluate(`${galleryIdle}&&${cards}.length===20&&${feedback}.includes('43')`), 'clearing search restores the unfiltered first page');
    await field('#gallery-search', artifactSearch);
    await wait(() => evaluate(`${galleryIdle}&&${cards}.length===1&&${feedback}==='找到 1 个流程'`), 'reopen music output from search');
    await click('#gallery-grid .gallery-card button');
    await status('音乐已就绪');
    await dimensions(1366, 900);

    await wait(() => evaluate("!document.querySelector('#audio-output-result').hidden&&document.querySelector('#output-audio').src.startsWith('blob:')"), 'music audio preview loaded');
    await click('#run-lineage > summary');
    await wait(() => evaluate(`document.querySelector('#run-lineage-body').textContent.includes(${JSON.stringify(failedRunId)})&&document.querySelector('#run-lineage-body').textContent.includes('重试自')`), 'music retried-from lineage displayed');
    const lineageRequests = () => report.requests.filter(item => new URL(item.url).pathname.endsWith('/lineage')).length;
    const beforeRevisit = { list: listRequests(), lineage: lineageRequests(), detail: details(musicId) };
    await click('#gallery-return');
    await field('#gallery-search', musicId);
    await click('#gallery-open');
    await status('音乐已就绪');
    await check('reopening the same ID leaves expensive lineage reads opt-in', "!document.querySelector('#run-lineage').open");
    assert.equal(lineageRequests(), beforeRevisit.lineage);
    assert.equal(listRequests(), beforeRevisit.list);
    assert.equal(details(musicId), beforeRevisit.detail + 1);
    await click('#run-lineage > summary');
    await wait(() => evaluate(`document.querySelector('#run-lineage-body').textContent.includes('${failedRunId}')`), 'lineage still loads on demand');
    assert.equal(lineageRequests(), beforeRevisit.lineage + 1);
    // Verify Copy ID buttons rendered in Run Details & Lineage
    await click('#run-details > summary');
    await check('run details and lineage provide one-click Copy ID controls', "document.querySelectorAll('#run-facts .copy-id-button').length>=2&&document.querySelectorAll('#run-lineage-body .copy-id-button').length>=1");
    // Verify Web-initiated Outbox Export right from the music Run!
    await wait(() => evaluate("!document.querySelector('#run-outbox-export .outbox-export-control').hidden"), 'run outbox export control visible');
    await click('#run-outbox-export [data-outbox-trigger]');
    await field('#run-outbox-export [data-outbox-filename]', 'piano-web-export.wav');
    await click('#run-outbox-export [data-outbox-submit]');
    await wait(() => evaluate("document.querySelector('#run-outbox-export .outbox-export-form .field-note')?.textContent.includes('已安全落盘到出件目录：piano-web-export.wav')"), 'music exported to outbox from web');
    assert.ok(fs.existsSync(path.join(outboxDir, 'piano-web-export.wav')), 'piano-web-export.wav published to outbox');
    await capture('v033-music-ready');
    // Verify cross-mode handoff from music output into video-s2v draft!
    await check('music run exposes cross-mode handoff buttons for s2v and mux', "!document.querySelector('#reuse-audio-s2v').hidden&&!document.querySelector('#reuse-audio-mux').hidden");
    await click('#reuse-audio-s2v');
    await wait(() => evaluate("document.querySelector('[data-creation-mode=\"video-s2v\"]').getAttribute('aria-pressed')==='true'&&document.querySelector('#audio-file-name').textContent.includes('生成音乐')"), 'music handoff opens s2v draft with audio prefilled');

    // Also verify Issue #4 in real Chromium: unknown acceptance music run carries duplicate-billing warning into the retry draft!
    musicMode = 'drop';
    await click('#new-run');
    await click('[data-creation-mode="music"]');
    await field('#model', 'music-box::piano-v1');
    await field('#edit-prompt', 'Midnight rain unknown acceptance');
    await click('#start-edit');
    await status('需要核对原任务');
    await check('unknown-acceptance music run still exposes retry button', "!document.querySelector('#retry-music-draft').hidden");
    await click('#retry-music-draft');
    await check('retrying unknown-acceptance music run displays explicit duplicate-billing warning', "!document.querySelector('#music-retry-banner').hidden&&document.querySelector('#music-retry-banner').classList.contains('error')&&document.querySelector('#music-retry-text').textContent.includes('可能产生重复计费')");

    // 4. Local Tools: Zero-cost Video + Audio Mux (when ffmpeg available) + Host-Owned Schema Auto Form under strict style-src 'self' CSP!
    await click('#tools-tab');
    if (seededVideo) {
      await wait(() => evaluate("!document.querySelector('[data-local-tool-tab=\"mux\"]').hidden"), 'local mux tab visible on v4 root');
      await click('[data-local-tool-tab="mux"]');
      await wait(() => evaluate(`Boolean(document.querySelector('#tool-mux-video option[value="${seededVideo.id}"]'))&&Boolean(document.querySelector('#tool-mux-audio option[value="${seededAudio.id}"]'))`), 'mux video & audio pickers populated');
      await field('#tool-mux-video', seededVideo.id);
      await field('#tool-mux-audio', seededAudio.id);
      await field('#tool-mux-fit', 'loop_audio');
      await click('#tool-mux-submit');
      await wait(() => evaluate("!document.querySelector('#tool-mux-result').hidden&&document.querySelector('#tool-mux-output').src.startsWith('blob:')"), 'local mux produced playable MP4');
      await click('#tool-mux-lineage');
      await wait(() => evaluate(`!document.querySelector('#tool-lineage-panel').hidden&&document.querySelector('#tool-lineage-body').textContent.includes(${JSON.stringify(seededVideo.id)})&&document.querySelector('#tool-lineage-body').textContent.includes(${JSON.stringify(seededAudio.id)})`), 'muxed MP4 displays dual video+audio lineage');
      await click('#tool-mux-outbox [data-outbox-trigger]');
      await field('#tool-mux-outbox [data-outbox-filename]', 'browser-mux.mp4');
      await click('#tool-mux-outbox [data-outbox-submit]');
      await wait(() => evaluate("document.querySelector('#tool-mux-outbox .outbox-export-form .field-note')?.textContent.includes('已安全落盘到出件目录：browser-mux.mp4')"), 'muxed MP4 exported to outbox from Local Tools');
      assert.ok(fs.existsSync(path.join(outboxDir, 'browser-mux.mp4')), 'browser-mux.mp4 published to outbox');
      await measure('v033-local-mux-desktop');
      await capture('v033-local-mux-desktop');
      await click('#tool-lineage-close');
    }

    await wait(() => evaluate("!document.querySelector('[data-local-tool-tab=\"plugins\"]').hidden"), 'plugin auto-form tab visible');
    await click('[data-local-tool-tab="plugins"]');
    await wait(() => evaluate(`Boolean(document.querySelector('#tool-plugin-op-fields select[data-plugin-field="audioId"] option[value="${seededAudio.id}"]'))`), 'multimodal audio artifact picker populated');
    await field('#tool-plugin-op-fields [data-plugin-field="audioId"]', seededAudio.id);
    await field('#tool-plugin-op-fields [data-plugin-field="profile"]', 'full');
    await field('#tool-plugin-op-fields [data-plugin-field="buckets"]', '8');
    // Blocker #3 + lossless JSON array: select boolean enum 'false', preserve whitespace in JSON string array & nested JSON object!
    await field('#tool-plugin-op-fields [data-plugin-field="strictMode"]', '0');
    await field('#tool-plugin-op-fields [data-plugin-field="tags"]', '["  padded  ", ""]');
    await field('#tool-plugin-op-fields [data-plugin-field="options"]', '{"tag":"iris","weight":3}');
    await evaluate("window.__preRunAudioSelect = document.querySelector('#tool-plugin-op-fields [data-plugin-field=\"audioId\"]');");
    await click('#tool-plugin-op-submit');
    await wait(() => evaluate("!document.querySelector('#tool-plugin-op-result').hidden&&document.querySelector('#tool-plugin-op-artifacts .plugin-op-artifact-card pre')?.textContent.includes('\"buckets\": 8')&&document.querySelector('#tool-plugin-op-fields [data-plugin-field=\"audioId\"]')!==window.__preRunAudioSelect"), 'auto-form plugin executed, refreshed artifact picker DOM, and previewed JSON artifact');
    await check('auto-form preserves boolean enum false, required empty artifact array [], exact string array whitespace and nested JSON object', "(()=>{const text=document.querySelector('#tool-plugin-op-artifacts .plugin-op-artifact-card pre')?.textContent||'';const data=JSON.parse(text);return data.strictMode===false&&Array.isArray(data.extraRefs)&&data.extraRefs.length===0&&Array.isArray(data.tags)&&data.tags.length===2&&data.tags[0]==='  padded  '&&data.tags[1]===''&&data.options?.tag==='iris'&&data.options?.weight===3&&data.runs===0;})()");
    // 0.4.0-beta.1 A1 regression: after terminal refresh rebuilt DOM, ALL valid selections & parameters MUST be auto-preserved (NO manual refilling of audioId / buckets / strictMode)!
    await check('auto-form automatically preserves selected source artifact and parameters across post-run artifact refresh', `(()=>{const q=f=>document.querySelector('#tool-plugin-op-fields [data-plugin-field="'+f+'"]')?.value;return q('audioId')===${JSON.stringify(seededAudio.id)}&&q('profile')==='full'&&q('buckets')==='8'&&q('strictMode')==='0'&&q('tags')==='["  padded  ", ""]'&&q('options')==='{"tag":"iris","weight":3}';})()`);
    // Tweak ONLY profile, tags and options (leaving preserved audioId, buckets=8 and strictMode=0 untouched) and rerun immediately!
    await field('#tool-plugin-op-fields [data-plugin-field="profile"]', 'quick');
    await field('#tool-plugin-op-fields [data-plugin-field="tags"]', '[]');
    await field('#tool-plugin-op-fields [data-plugin-field="options"]', '{"tag":"empty","weight":1}');
    await click('#tool-plugin-op-submit');
    await wait(() => evaluate(`(()=>{const text=document.querySelector('#tool-plugin-op-artifacts .plugin-op-artifact-card pre')?.textContent||'';if(!text)return false;const data=JSON.parse(text);return data.source===${JSON.stringify(seededAudio.id)}&&data.profile==='quick'&&data.buckets===8&&data.strictMode===false&&data.options?.tag==='empty'&&Array.isArray(data.tags)&&data.tags.length===0;})()`), 'auto-form rerun preserves untouched fields and accepts required empty array []');
    await click('#tool-plugin-op-artifacts .plugin-op-artifact-card [data-plugin-lineage]');
    await wait(() => evaluate(`!document.querySelector('#tool-lineage-panel').hidden&&document.querySelector('#tool-lineage-body').textContent.includes(${JSON.stringify(seededAudio.id)})`), 'auto-form artifact lineage opens inline');
    await measure('v033-plugin-autoform-desktop');
    await capture('v033-plugin-autoform-desktop');

    await dimensions(320, 844);
    await measure('v033-plugin-autoform-320');
    await capture('v033-plugin-autoform-320');
    await dimensions(1366, 900);

    // 5. Logout releases all blobs and clears forms
    await click('#disconnect');
    await wait(() => evaluate("document.querySelector('#connection').hidden===false&&window.testBlobs.size===0"), 'logout releases all object URLs');

    // Issue #5 + recheck #2 regression in real Chromium (after disconnect so host listener is inactive):
    // auto-poll pause unlocks lookup button, switching to another operation PRESERVES original Key & lookup button, and lookup recovers + unlocks submit!
    const pollPauseOk = await evaluate(`(async () => {
      const { createPluginOpForm } = await import('/plugin-op-form.js');
      const opId = 'op_' + '1'.repeat(64);
      const depA = { contractVersion: 0, pluginId: 'example.pause', pluginVersion: '1.0.0', kind: 'operations', contributionId: 'example.pause.slow', contributionVersion: '1.0.0' };
      const depB = { contractVersion: 0, pluginId: 'example.pause', pluginVersion: '1.0.0', kind: 'operations', contributionId: 'example.pause.other', contributionVersion: '1.0.0' };
      const catalog = { contractVersion: 0, operations: [
        { id: 'example.pause.slow', title: 'Slow', dependency: depA, available: true, inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
        { id: 'example.pause.other', title: 'Other', dependency: depB, available: true, inputSchema: { type: 'object', properties: {}, additionalProperties: false } }
      ] };
      let polls = 0, lookups = 0, submittedKey = null, lookedUpKey = null;
      const fakeClient = {
        get: async path => path.includes('catalog') ? catalog : { contractVersion: 0, artifacts: [] },
        listArtifacts: async () => ({ contractVersion: 0, artifacts: [] }),
        callPlugin: async ({ key }) => { submittedKey = key; return { operation: { id: opId, operationId: 'example.pause.slow', state: 'running', dependency: depA } }; },
        getOperation: async () => { polls++; return { operation: { id: opId, operationId: 'example.pause.slow', state: 'running', dependency: depA } }; },
        lookupOperation: async key => { lookups++; lookedUpKey = key; return { operation: { id: opId, operationId: 'example.pause.slow', state: 'succeeded', dependency: depA, result: { value: { recovered: true }, artifactIds: [] } } }; }
      };
      const form = createPluginOpForm({ describe: e => String(e?.message || e), pollLimit: 2, pollIntervalMs: 10, firstPollMs: 10 });
      form.connect(fakeClient, { pluginExecution: true, pluginOperations: [depA, depB], operations: ['operations.stop'] });
      await form.activate();
      document.querySelector('#tool-plugin-op-form').requestSubmit();
      await new Promise(r => setTimeout(r, 120));
      const select = document.querySelector('#tool-plugin-op-select');
      const lookupBtn = document.querySelector('#tool-plugin-op-lookup');
      const submitBtn = document.querySelector('#tool-plugin-op-submit');
      const feedbackText = document.querySelector('#tool-plugin-op-feedback').textContent;
      const unlockedBeforeSwitch = polls >= 2 && feedbackText.includes('自动读取已暂停') && !lookupBtn.hidden && !lookupBtn.disabled && submitBtn.disabled;
      // Switch to second operation while original task is still running & paused: lookup button MUST stay visible & retain original key!
      select.value = 'example.pause.other';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      const preservedAfterSwitch = !lookupBtn.hidden && !lookupBtn.disabled && submitBtn.disabled && lookupBtn.textContent.includes('example.pause.slow');
      lookupBtn.click();
      await new Promise(r => setTimeout(r, 80));
      const recovered = lookups === 1 && lookedUpKey === submittedKey
        && document.querySelector('#tool-plugin-op-json').textContent.includes('"recovered": true')
        && !submitBtn.disabled;
      form.disconnect();

      // Lost-receipt regression: when op A's POST receipt is lost, switching to op B MUST block B's submit and preserve A's Key until lookup resolves!
      const calls = [];
      let lookupMode = '404';
      const lostClient = {
        get: async path => path.includes('catalog') ? catalog : { contractVersion: 0, artifacts: [] },
        listArtifacts: async () => ({ contractVersion: 0, artifacts: [] }),
        callPlugin: async ({ key, operationId }) => {
          calls.push({ key, operationId });
          if (calls.length === 1) throw new Error('controlled lost receipt');
          return { operation: { id: opId, operationId, state: 'succeeded', dependency: operationId === 'example.pause.slow' ? depA : depB, result: { value: { ok: operationId }, artifactIds: [] } } };
        },
        lookupOperation: async key => {
          if (lookupMode === '404') throw Object.assign(new Error('not found'), { status: 404 });
          return { operation: { id: opId, operationId: 'example.pause.slow', state: 'succeeded', dependency: depA, result: { value: { lookedUp: key }, artifactIds: [] } } };
        }
      };
      const form2 = createPluginOpForm({ describe: e => String(e?.message || e), pollLimit: 2, pollIntervalMs: 10, firstPollMs: 10 });
      form2.connect(lostClient, { pluginExecution: true, pluginOperations: [depA, depB], operations: [] });
      await form2.activate();
      // 1) Submit A -> receipt lost -> keyA retained
      document.querySelector('#tool-plugin-op-form').requestSubmit();
      await new Promise(r => setTimeout(r, 40));
      const keyA = calls[0]?.key;
      // 2) Switch to B -> submit MUST be disabled, programmatic submit MUST NOT fire or overwrite keyA
      select.value = 'example.pause.other';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      const bBlocked = submitBtn.disabled && !lookupBtn.hidden && lookupBtn.textContent.includes('example.pause.slow');
      document.querySelector('#tool-plugin-op-form').requestSubmit();
      await new Promise(r => setTimeout(r, 30));
      const noOverwrite = calls.length === 1;
      // 3) Switch back to A -> submitting A MUST reuse exact keyA (zero duplicate execution)!
      select.value = 'example.pause.slow';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      const aReenabled = !submitBtn.disabled;
      document.querySelector('#tool-plugin-op-form').requestSubmit();
      await new Promise(r => setTimeout(r, 40));
      const reusedKeyA = calls.length === 2 && calls[1].operationId === 'example.pause.slow' && calls[1].key === keyA;
      form2.disconnect();
      // 4) Also verify 404 lookup unlocks switching to B cleanly!
      calls.length = 0;
      const form3 = createPluginOpForm({ describe: e => String(e?.message || e), pollLimit: 2, pollIntervalMs: 10, firstPollMs: 10 });
      form3.connect(lostClient, { pluginExecution: true, pluginOperations: [depA, depB], operations: [] });
      await form3.activate();
      document.querySelector('#tool-plugin-op-form').requestSubmit();
      await new Promise(r => setTimeout(r, 40));
      select.value = 'example.pause.other';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      const blockedBefore404 = submitBtn.disabled;
      lookupBtn.click();
      await new Promise(r => setTimeout(r, 40));
      const unlockedAfter404 = !submitBtn.disabled;
      document.querySelector('#tool-plugin-op-form').requestSubmit();
      await new Promise(r => setTimeout(r, 40));
      const bSucceededAfter404 = calls.length === 2 && calls[1].operationId === 'example.pause.other' && calls[1].key !== calls[0].key;
      form3.disconnect();
      // 5) Result-card renderer picker: defaults to built-in preview, mounts chosen renderer on demand, and cleans up on revert or deactivate!
      const rendererEvents = [];
      const jsonId = 'artifact_' + 'a'.repeat(24);
      const rendererClient = {
        get: async path => path.includes('catalog')
          ? { contractVersion: 0, operations: [catalog.operations[0]] }
          : path.endsWith('/json') ? new Blob([JSON.stringify({ format: 'probe-v1', ok: true })], { type: 'application/json' })
            : { contractVersion: 0, artifacts: [] },
        getArtifactMeta: async id => ({ artifactId: id, kind: 'plugin-json', mediaType: 'application/json', size: 32 }),
        listArtifacts: async () => ({ contractVersion: 0, artifacts: [] }),
        callPlugin: async () => ({ operation: { id: opId, operationId: 'example.pause.slow', state: 'succeeded', dependency: depA, result: { value: {}, artifactIds: [jsonId] } } })
      };
      const form4 = createPluginOpForm({
        describe: e => String(e?.message || e),
        renderersFor: mediaType => mediaType === 'application/json' ? [{ id: 'example.probe.json', title: 'Probe JSON' }] : [],
        mountRenderer: (slot, rendererId, artifact) => {
          rendererEvents.push('mount:' + rendererId + ':' + artifact.id);
          const badge = document.createElement('p'); badge.textContent = 'CUSTOM:' + rendererId; slot.append(badge);
          return () => { rendererEvents.push('stop:' + rendererId); slot.replaceChildren(); };
        },
        pollLimit: 2, pollIntervalMs: 10, firstPollMs: 10
      });
      form4.connect(rendererClient, { pluginExecution: true, pluginOperations: [depA], operations: [] });
      await form4.activate();
      document.querySelector('#tool-plugin-op-form').requestSubmit();
      await new Promise(r => setTimeout(r, 60));
      const picker = document.querySelector('#tool-plugin-op-artifacts [data-plugin-op-renderer="' + jsonId + '"]');
      const slot = document.querySelector('#tool-plugin-op-artifacts [data-plugin-op-renderer-slot="' + jsonId + '"]');
      const defaultBox = document.querySelector('#tool-plugin-op-artifacts .plugin-op-default-preview');
      const rendererDefaultOk = Boolean(picker) && picker.value === '' && slot?.hidden === true && defaultBox?.hidden === false && rendererEvents.length === 0;
      picker.value = 'example.probe.json';
      picker.dispatchEvent(new Event('change', { bubbles: true }));
      const rendererMountedOk = slot?.hidden === false && defaultBox?.hidden === true && slot.textContent.includes('CUSTOM:example.probe.json') && rendererEvents.at(-1) === 'mount:example.probe.json:' + jsonId;
      form4.deactivate();
      const rendererDeactivatedOk = picker.value === '' && slot?.hidden === true && defaultBox?.hidden === false && rendererEvents.at(-1) === 'stop:example.probe.json';
      form4.disconnect();

      // 6) 0.4.0-beta.1 A1 real-DOM preservation & eviction lifecycle:
      //    typed enum/const raw DOM value retention, >50 out-of-page valid artifact preservation,
      //    confirmed 404 eviction, non-404 metadata error retention + warning, op-switch clear, and reconnect DOM/snapshot clear!
      const artInPage = 'artifact_' + '1'.repeat(24);
      const artOutValid = 'artifact_' + '2'.repeat(24);
      const artOut404 = 'artifact_' + '3'.repeat(24);
      const artOut500 = 'artifact_' + '4'.repeat(24);
      const artImg = 'artifact_' + '5'.repeat(24);
      const depPreserveA = { contractVersion: 0, pluginId: 'example.preserve', pluginVersion: '1.0.0', kind: 'operations', contributionId: 'example.preserve.a', contributionVersion: '1.0.0' };
      const depPreserveB = { contractVersion: 0, pluginId: 'example.preserve', pluginVersion: '1.0.0', kind: 'operations', contributionId: 'example.preserve.b', contributionVersion: '1.0.0' };
      const preserveCatalog = { contractVersion: 0, operations: [
        {
          id: 'example.preserve.a', title: 'Preserve A', dependency: depPreserveA, available: true,
          artifactInputs: ['audioId', 'refs'],
          artifactInputTypes: { audioId: ['audio'], refs: ['image', 'audio'] },
          inputSchema: {
            type: 'object',
            properties: {
              audioId: { type: 'string', pattern: '^artifact_[a-f0-9]{24}$', title: 'Audio' },
              refs: { type: 'array', items: { type: 'string', pattern: '^artifact_[a-f0-9]{24}$' }, minItems: 0, title: 'Refs' },
              strict: { type: 'boolean', enum: [false, true], title: 'Strict' },
              level: { type: 'integer', enum: [1, 2, 4], title: 'Level' },
              fixedOff: { const: false, title: 'FixedOff' },
              enabled: { type: 'boolean', title: 'Enabled' },
              note: { type: 'string', title: 'Note' }
            },
            required: ['audioId', 'refs', 'strict', 'level', 'fixedOff'],
            additionalProperties: false
          }
        },
        {
          id: 'example.preserve.b', title: 'Preserve B', dependency: depPreserveB, available: true,
          inputSchema: {
            type: 'object',
            properties: {
              note: { type: 'string', default: 'default-b', title: 'Note B' }
            },
            additionalProperties: false
          }
        }
      ] };
      let artifactList = [
        { artifactId: artInPage, kind: 'audio-import', mediaType: 'audio/wav', size: 100 },
        { artifactId: artOutValid, kind: 'audio-import', mediaType: 'audio/wav', size: 200 },
        { artifactId: artOut404, kind: 'audio-import', mediaType: 'audio/wav', size: 300 },
        { artifactId: artOut500, kind: 'audio-import', mediaType: 'audio/wav', size: 400 },
        { artifactId: artImg, kind: 'image-import', mediaType: 'image/png', size: 500 }
      ];
      let metaMode = 'valid';
      const submittedPayloads = [];
      const preserveClientA = {
        get: async path => path.includes('catalog') ? preserveCatalog : { contractVersion: 0, artifacts: [] },
        listArtifacts: async () => ({ contractVersion: 0, artifacts: artifactList }),
        getArtifactMeta: async id => {
          if (id === artOutValid) {
            if (metaMode === 'valid') return { artifactId: id, kind: 'audio-import', mediaType: 'audio/wav', size: 200 };
            if (metaMode === 'wrong_kind') return { artifactId: id, kind: 'image-import', mediaType: 'image/png', size: 200 };
          }
          if (id === artOut404) throw Object.assign(new Error('not found'), { status: 404, code: 'IRIS_ARTIFACT_NOT_FOUND' });
          if (id === artOut500) throw Object.assign(new Error('temporary error'), { status: 503 });
          return { artifactId: id, kind: 'audio-import', mediaType: 'audio/wav', size: 100 };
        },
        callPlugin: async ({ input }) => {
          submittedPayloads.push(input);
          return { operation: { id: opId, operationId: 'example.preserve.a', state: 'succeeded', dependency: depPreserveA, result: { value: { ok: true }, artifactIds: [] } } };
        }
      };
      const form5 = createPluginOpForm({ describe: e => String(e?.message || e), pollLimit: 2, pollIntervalMs: 10, firstPollMs: 10 });
      form5.connect(preserveClientA, { pluginExecution: true, pluginOperations: [depPreserveA, depPreserveB], operations: [] });
      await form5.activate();
      const qField = name => document.querySelector('#tool-plugin-op-fields [data-plugin-field="' + name + '"]');
      // Select artOutValid in audioId, check artImg + artOut404 + artOut500 in refs, set non-string enum/const/bool/text
      qField('audioId').value = artOutValid;
      qField('strict').value = '0';
      qField('level').value = '2';
      qField('fixedOff').value = '0';
      qField('enabled').checked = true;
      qField('note').value = 'keep-across-refresh';
      for (const box of qField('refs').querySelectorAll('input[type="checkbox"]')) {
        if ([artImg, artOut404, artOut500].includes(box.value)) box.checked = true;
      }
      // Simulate page roll: only artInPage & artImg remain in first 50 items; artOutValid is >50 valid, artOut404 is deleted 404, artOut500 fails transiently with 503!
      artifactList = [
        { artifactId: artInPage, kind: 'audio-import', mediaType: 'audio/wav', size: 100 },
        { artifactId: artImg, kind: 'image-import', mediaType: 'image/png', size: 500 }
      ];
      form5.deactivate();
      await form5.activate();
      const refsChecked = [...qField('refs').querySelectorAll('input:checked')].map(n => n.value);
      const feedbackWarn = document.querySelector('#tool-plugin-op-feedback').textContent;
      const preserveDomOk = qField('audioId').value === artOutValid
        && Boolean(qField('audioId').querySelector('option[value="' + artOutValid + '"][data-preserved-artifact="true"]'))
        && refsChecked.includes(artImg) && refsChecked.includes(artOut500) && !refsChecked.includes(artOut404)
        && qField('strict').value === '0' && qField('level').value === '2' && qField('fixedOff').value === '0'
        && qField('enabled').checked === true && qField('note').value === 'keep-across-refresh'
        && feedbackWarn.includes('暂时无法核对');
      // Submitting after out-of-page preservation sends exact typed values (strict:false, level:4, fixedOff:false, audioId:artOutValid)!
      document.querySelector('#tool-plugin-op-form').requestSubmit();
      await new Promise(r => setTimeout(r, 60));
      const preservedSubmitOk = submittedPayloads.length === 1
        && submittedPayloads[0].audioId === artOutValid
        && submittedPayloads[0].strict === false
        && submittedPayloads[0].level === 4
        && submittedPayloads[0].fixedOff === false
        && submittedPayloads[0].enabled === true
        && submittedPayloads[0].note === 'keep-across-refresh';
      // Media-kind mismatch evicts out-of-page scalar selection
      metaMode = 'wrong_kind';
      await form5.activate();
      const wrongKindEvictedOk = qField('audioId').value === '';
      // Switching operation clears snapshot (does NOT bleed note='keep-across-refresh' into Preserve B or back into Preserve A!)
      select.value = 'example.preserve.b';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      const opSwitchClearedB = qField('note')?.value === 'default-b';
      select.value = 'example.preserve.a';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      const opSwitchClearedA = qField('note')?.value === '';
      // Calling connect() directly with a new client without disconnect() clears residual DOM and snapshot!
      qField('note').value = 'stale-session-a';
      const preserveClientB = {
        get: async path => path.includes('catalog') ? preserveCatalog : { contractVersion: 0, artifacts: [] },
        listArtifacts: async () => ({ contractVersion: 0, artifacts: artifactList }),
        getArtifactMeta: async id => ({ artifactId: id, kind: 'audio-import', mediaType: 'audio/wav', size: 100 })
      };
      form5.connect(preserveClientB, { pluginExecution: true, pluginOperations: [depPreserveA, depPreserveB], operations: [] });
      const connectClearedDom = document.querySelector('#tool-plugin-op-fields').children.length === 0;
      await form5.activate();
      const connectIsolatedSnapshot = qField('note')?.value === '';
      form5.disconnect();

      return unlockedBeforeSwitch && preservedAfterSwitch && recovered
        && Boolean(keyA) && bBlocked && noOverwrite && aReenabled && reusedKeyA
        && blockedBefore404 && unlockedAfter404 && bSucceededAfter404
        && rendererDefaultOk && rendererMountedOk && rendererDeactivatedOk
        && preserveDomOk && preservedSubmitOk && wrongKindEvictedOk
        && opSwitchClearedB && opSwitchClearedA && connectClearedDom && connectIsolatedSnapshot;
    })()`);
    assert.equal(pollPauseOk, true, 'auto-poll pause, result-card renderer picker, and A1 form preservation lifecycle must pass');
    result.checks.push('auto-poll pause, result-card renderer picker, and A1 form preservation/eviction/reset lifecycle pass'); save();
    result.status = 'passed'; save();
  } finally {
    await registry.dispose();
    await app.dispose();
    await new Promise(resolve => musicServer.close(resolve));
  }
}
