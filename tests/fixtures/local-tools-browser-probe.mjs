import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { createApplicationRuntime } from '../../lib/application-runtime.js';
import { createCoreArtifact } from '../../lib/core-artifact-store.js';
import { readCoreArtifactBytes } from '../../lib/core-artifacts.js';
import { writeLocalApiTokenFile } from '../../lib/local-api.js';
import { AUDIO_WAV } from './audio-flow-fixture.mjs';
import { FLOW_MODEL, FLOW_SOURCE, imageFlowFixture } from './image-flow-fixture.mjs';

export async function verifyLocalToolsBrowser({ out, executable, noSandbox, cdp, evaluate, click, wait, chooseToken, readyRun,
  report, save, dimensions, measure, capture, downloads, pausedResponses, restart }) {
  const root = path.join(out, 'local-tools-core');
  const fixture = imageFlowFixture(root);
  const app = createApplicationRuntime({ dataRoot: root, ...fixture });

  let sourceA, exif6Art, editRun1, editRun2;
  try {
    await app.execute('flow.init', {});
    await app.execute('execution.init', { vision: true });

    // Keep the original outside the first page, then add a contrasting EXIF-6 JPEG.
    const imported = { kind: 'import', mediaType: 'image/png', bytes: FLOW_SOURCE, metadata: { width: 48, height: 32 } };
    sourceA = await app.run('writer', runtime => runtime.run('execute', ({ dataRoot }) => {
      const original = createCoreArtifact(dataRoot, { ...imported, createdAt: '2000-01-01T00:00:00.000Z' });
      for (let i = 0; i < 50; i++) createCoreArtifact(dataRoot, { ...imported, createdAt: '2020-01-01T00:00:00.000Z' });
      return original;
    }));
    const redBlock = await sharp({ create: { width: 30, height: 20, channels: 3, background: '#e63946' } }).png().toBuffer();
    const rawExifPng = await sharp({ create: { width: 120, height: 60, channels: 3, background: '#1d3557' } })
      .composite([{ input: redBlock, left: 70, top: 10 }])
      .png().toBuffer();
    const exif6Bytes = await sharp(rawExifPng).withMetadata({ orientation: 6 }).jpeg({ quality: 98 }).toBuffer();
    exif6Art = (await app.execute('artifact.import', { image_bytes: exif6Bytes })).artifact;

    // Seed Run 1 (image-edit on sourceA) -> output, then Run 2 consuming Run 1's output so lineage has upstream + downstream!
    const draft1 = await app.execute('flow.create', { source_artifact_id: sourceA.id, model_ref: FLOW_MODEL, prompt: 'local-tools seed run 1' });
    editRun1 = (await app.execute('flow.continue', { run_id: draft1.run.id })).run;
    const draft2 = await app.execute('flow.create', { source_artifact_id: editRun1.output.artifactId, model_ref: FLOW_MODEL, prompt: 'local-tools seed run 2' });
    editRun2 = draft2.run;
  } finally {
    await app.dispose();
  }

  const evalFn = (fn, ...args) => evaluate('(' + fn.toString() + ')(' + args.map(arg => JSON.stringify(arg)).join(',') + ')');
  const fields = values => evalFn(values => {
    for (const [selector, value] of Object.entries(values)) {
      const el = document.querySelector(selector);
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }, values);
  const waitFor = (label, expression, timeoutMs) => wait(() => evaluate(expression), label, timeoutMs);
  const mark = text => { report.checks.push(text); save(); };
  const postCount = route => report.requests.filter(r => r.method === 'POST' && new URL(r.url).pathname === route).length;
  const responsePattern = (session, route) => ({ urlPattern: session.origin + route, requestStage: 'Response' });
  const artifactContent = id => '/api/v0/artifacts/' + id + '/content';
  const svgRect = selector => evalFn(selector => {
    const rect = document.querySelector(selector);
    return ['x', 'y', 'width', 'height'].map(attr => Number(rect.getAttribute(attr)));
  }, selector);

  async function login(session, label, hash = '') {
    const token = path.join(out, 'local-tools-token-' + label);
    writeLocalApiTokenFile(token, session.accessToken, root);
    await cdp('Page.navigate', { url: session.origin + '/' + hash });
    const at = await evaluate('performance.timeOrigin');
    await cdp('Page.reload');
    await waitFor('login mount ' + label, 'performance.timeOrigin!==' + at + "&&document.querySelector('#connection')?.hidden===false");
    await chooseToken(token);
    await waitFor('connected ' + label, "document.body.classList.contains('connected')");
  }

  // --- Phase 1: Local writes enabled, NO browserExecutable (HTML render must stay gated) ---
  let session = await restart(root, { allowLocalWrites: true });
  report.requestRootVersion = 5;
  await login(session, 'rw-no-browser', '#' + editRun1.id);
  await readyRun(editRun1.id);

  // Verify B3 Run Lineage starts collapsed with ZERO lineage GET requests before expanding!
  const lineageRequestsBefore = report.requests.filter(r => new URL(r.url).pathname.endsWith('/lineage')).length;
  assert.equal(lineageRequestsBefore, 0, 'lineage must not fetch before user expands #run-lineage');
  assert.equal(await evaluate("!document.querySelector('#run-lineage').hidden&&!document.querySelector('#run-lineage').open"), true);

  // Open Local Tools via sidebar tab.
  await click('#tools-tab');
  await waitFor('first local tools page loaded', "document.querySelector('#tool-crop-select').options.length===51&&!document.querySelector('#tools-more').hidden");
  assert.equal(await evalFn(id => Boolean(document.querySelector(`#tool-crop-select option[value="${id}"]`)), sourceA.id), false);

  // --- Tool 1: Arbitrary EXIF-6 Crop ---
  await fields({ '#tool-crop-select': exif6Art.id });
  await waitFor('EXIF-6 crop image decoded', "!document.querySelector('#tool-crop-stage-frame').hidden&&document.querySelector('#tool-crop-image').naturalWidth===60&&document.querySelector('#tool-crop-image').naturalHeight===120");
  assert.equal(await evaluate("document.querySelector('#tool-crop-overlay').getAttribute('viewBox')"), '0 0 60 120');
  assert.equal(await evaluate("document.querySelector('#tool-crop-dimensions').textContent.includes('EXIF 方向 6')"), true);

  // Adjust crop rect to raw (left=70, top=10, width=30, height=20).
  // For EXIF 6 on raw 120x60: displayRect = (bottomMargin=60-10-20=30, left=70, width=height=20, height=width=30)!
  await fields({ '#tool-crop-left': '70', '#tool-crop-top': '10', '#tool-crop-width': '30', '#tool-crop-height': '20' });
  assert.deepEqual(await svgRect('#tool-crop-overlay .locate-crop-preview-stroke'), [30, 70, 20, 30]);

  // Zoom into lightbox and verify #expanded-overlay carries the exact same EXIF-6 rect!
  await click('#tool-crop-stage-preview');
  await waitFor('lightbox overlay rendered', "document.querySelector('#image-dialog').open&&Boolean(document.querySelector('#expanded-overlay .locate-crop-preview-stroke'))");
  assert.deepEqual(await svgRect('#expanded-overlay .locate-crop-preview-stroke'), [30, 70, 20, 30]);
  await click('#close-image-dialog');

  // Corrupt only the preview response after a successful crop, then recover the same saved artifact.
  const cropPosts = postCount('/api/v0/local-media/crop');
  await cdp('Fetch.enable', { patterns: [responsePattern(session, artifactContent('*'))] });
  await click('#tool-crop-submit');
  await wait(() => pausedResponses.length > 0, 'held crop preview response');
  await cdp('Fetch.fulfillRequest', { requestId: pausedResponses.shift(), responseCode: 200,
    responseHeaders: [{ name: 'Content-Type', value: 'image/png' }], body: Buffer.from('unavailable preview').toString('base64') });
  await cdp('Fetch.disable');
  await waitFor('saved crop can retry an undecodable preview', "!document.querySelector('#tool-crop-reload').hidden&&!document.querySelector('#tool-crop-reload').disabled&&document.querySelector('#tool-crop-download').disabled&&document.querySelector('#tool-crop-feedback').classList.contains('error')");
  const cropMetaText = await evaluate("document.querySelector('#tool-crop-result-meta').textContent");
  const cropId = /(artifact_[a-f0-9]{24})/.exec(cropMetaText)?.[1];
  assert(cropId, 'crop result should display saved artifactId');
  await click('#tool-crop-reload');
  await waitFor('local crop result decoded', "!document.querySelector('#tool-crop-result-image').hidden&&document.querySelector('#tool-crop-result-image').naturalWidth===30&&document.querySelector('#tool-crop-result-image').naturalHeight===20");
  assert.equal(postCount('/api/v0/local-media/crop'), cropPosts + 1);
  assert.equal(await evaluate("document.querySelector('#tool-crop-result-meta').textContent"), cropMetaText);
  const crop = readCoreArtifactBytes(root, cropId);
  assert.equal(crop.artifact.kind, 'crop');
  const { data: pixels, info } = await sharp(crop.bytes).raw().toBuffer({ resolveWithObject: true });
  const center = (10 * info.width + 15) * info.channels;
  assert(pixels[center] > 180 && pixels[center + 1] < 100 && pixels[center + 2] < 140, 'raw selection must contain the red block');

  await click('#tool-crop-download');
  const cropDownloadPath = path.join(downloads, 'iris-' + cropId + '.png');
  await wait(() => fs.existsSync(cropDownloadPath) && fs.readFileSync(cropDownloadPath).equals(readCoreArtifactBytes(root, cropId).bytes), 'exact crop PNG download');

  // Inspect inline lineage for the newly cropped artifact -> parent is exif6Art!
  await click('#tool-crop-lineage');
  await waitFor('crop inline lineage loaded', `!document.querySelector('#tool-lineage-panel').hidden&&document.querySelector('#tool-lineage-body').textContent.includes(${JSON.stringify(exif6Art.id)})`);
  await capture('local-tools-crop-desktop');
  mark('EXIF-6 crop aligns canvas and lightbox, saves the selected pixels and retries a failed preview without another write');

  const previousObjectUrl = await evaluate("document.querySelector('#tool-crop-image').src");
  await click('#studio-tab');
  await click('#run-lineage > summary');
  const sourceCropButton = `#run-lineage-body [data-lineage-crop="${sourceA.id}"]`;
  await waitFor('original is shown in Run lineage', `Boolean(document.querySelector(${JSON.stringify(sourceCropButton)}))`);
  await click(sourceCropButton);
  await waitFor('direct handoff to an image outside the first page', `document.body.dataset.page==='tools'&&document.querySelector('#tool-crop-select').value===${JSON.stringify(sourceA.id)}&&!document.querySelector('#tool-crop-stage-frame').hidden&&document.querySelector('#tool-crop-image').naturalWidth===48`);
  assert.equal(await evalFn(url => window.testBlobs.has(url), previousObjectUrl), false);
  await click('#tools-refresh');
  await waitFor('refresh finished', "!document.querySelector('#tools-refresh').disabled");
  assert.equal(await evaluate("document.querySelector('#tool-crop-select').value"), sourceA.id);
  await click('#tools-more');
  await waitFor('older images are available in the diff picker', `Boolean(document.querySelector('#tool-diff-a option[value="${sourceA.id}"]'))&&document.querySelector('#tools-more').hidden`);
  mark('directory pagination and a direct lineage handoff load older images and keep the selected source through refresh');

  // --- Tool 2: Two-Image Pixel Diff Heatmap ---
  await click('[data-local-tool-tab="diff"]');
  await fields({ '#tool-diff-a': sourceA.id, '#tool-diff-b': editRun1.output.artifactId, '#tool-diff-grid': '4', '#tool-diff-regions-limit': '2' });
  await waitFor('diff thumbs decoded', "!document.querySelector('#tool-diff-preview-a').hidden&&!document.querySelector('#tool-diff-preview-b').hidden");
  await cdp('Fetch.enable', { patterns: [responsePattern(session, artifactContent(exif6Art.id))] });
  await fields({ '#tool-diff-a': exif6Art.id });
  await wait(() => pausedResponses.length > 0, 'held replacement diff source');
  assert.equal(await evaluate("document.querySelector('#tool-diff-preview-a').hidden&&document.querySelector('#tool-diff-submit').disabled"), true);
  await cdp('Fetch.continueRequest', { requestId: pausedResponses.shift() });
  await cdp('Fetch.disable');
  await waitFor('replacement diff source decoded', "!document.querySelector('#tool-diff-submit').disabled");
  await fields({ '#tool-diff-a': sourceA.id });
  await waitFor('original diff source decoded', "!document.querySelector('#tool-diff-submit').disabled");
  await click('#tool-diff-submit');
  await waitFor('diff heatmap decoded', "!document.querySelector('#tool-diff-result').hidden&&document.querySelector('#tool-diff-heatmap').naturalWidth===48&&document.querySelectorAll('#tool-diff-regions li').length===2");
  const diffSummary = await evaluate("document.querySelector('#tool-diff-summary').textContent");
  const diffId = /(artifact_[a-f0-9]{24})/.exec(diffSummary)?.[1];
  assert(diffId, 'diff summary should include heatmap artifactId');
  assert.equal(readCoreArtifactBytes(root, diffId).artifact.kind, 'pixel-diff');
  assert.equal(await evaluate("document.querySelector('#tool-diff-sources').textContent"), `来源图片 ${sourceA.id} · ${editRun1.output.artifactId}`);
  assert.equal(await evaluate("document.querySelector('#tool-diff-result').textContent.includes('不代表质量评分')"), true);
  await click('#tool-diff-download');
  const diffDownloadPath = path.join(downloads, 'iris-' + diffId + '.png');
  await wait(() => fs.existsSync(diffDownloadPath) && fs.readFileSync(diffDownloadPath).equals(readCoreArtifactBytes(root, diffId).bytes), 'exact heatmap PNG download');
  await capture('local-tools-diff-desktop');
  mark('two-image pixel diff generates heatmap PNG, worst regions and exact download with zero provider calls');

  // --- Tool 3 (Disabled Gate): HTML/SVG Render without --browser-executable ---
  const htmlPostsBefore = report.requests.filter(r => r.method === 'POST' && new URL(r.url).pathname === '/api/v0/html-render').length;
  await click('[data-local-tool-tab="html"]');
  assert.equal(await evaluate("!document.querySelector('#tool-html-unavailable').hidden&&document.querySelector('#tool-html-unavailable').textContent.includes('--browser-executable')&&document.querySelector('#tool-html-form').hidden"), true);
  assert.equal(report.requests.filter(r => r.method === 'POST' && new URL(r.url).pathname === '/api/v0/html-render').length, htmlPostsBefore);
  mark('HTML render tab stays strictly gated with opt-in guidance when --browser-executable is absent');

  // --- B3: Read-Only Run & Multi-Hop Artifact Lineage ---
  await click('#studio-tab');
  await waitFor('studio panel visible', "!document.querySelector('#workspace').hidden&&!document.querySelector('#run-view').hidden");
  await readyRun(editRun1.id);
  await click('#run-lineage-refresh');
  await waitFor('Run 1 lineage rendered', `document.querySelector('#run-lineage').open&&document.querySelector('#run-lineage-body').textContent.includes(${JSON.stringify(editRun2.id)})&&document.querySelector('#run-lineage-body').textContent.includes(${JSON.stringify(diffId)})`);

  // Drill into the diff heatmap artifact lineage from Run 1 -> verify both parent artifacts appear -> click back!
  const backButton = '#run-lineage-body [data-lineage-back="true"]';
  const downstreamButton = `#run-lineage-body [data-lineage-run="${editRun2.id}"]`;
  await click(`#run-lineage-body [data-lineage-artifact="${diffId}"]`);
  await waitFor('artifact drill-down rendered', `Boolean(document.querySelector(${JSON.stringify(backButton)}))&&document.querySelector('#run-lineage-body .lineage-artifact-header strong')?.textContent.endsWith(${JSON.stringify(diffId)})`);
  const parents = await evalFn(() => [...document.querySelectorAll('#run-lineage-body .lineage-group:first-of-type [data-lineage-artifact]')]
    .map(button => button.dataset.lineageArtifact));
  assert.deepEqual(new Set(parents), new Set([sourceA.id, editRun1.output.artifactId]));
  await click(backButton);
  await waitFor('back to Run 1 lineage', `!document.querySelector(${JSON.stringify(backButton)})&&Boolean(document.querySelector(${JSON.stringify(downstreamButton)}))`);

  // Jump directly to downstream Run 2 via lineage button and expand Run 2's lineage to verify upstream Run 1!
  await cdp('Fetch.enable', { patterns: [responsePattern(session, artifactContent(sourceA.id))] });
  await click(`#run-lineage-body [data-lineage-preview="${sourceA.id}"]`);
  await wait(() => pausedResponses.length > 0, 'held original Run lineage preview');
  const previewRequest = pausedResponses.shift();
  await click(downstreamButton);
  try { await cdp('Fetch.continueRequest', { requestId: previewRequest }); }
  catch (error) { assert.match(error.message, /Invalid [Ii]nterception[Ii]d/); }
  await cdp('Fetch.disable');
  await readyRun(editRun2.id);
  assert.equal(await evaluate("document.querySelector('#image-dialog').open"), false, 'a previous Run preview must stay closed after navigation');
  assert.equal(await evaluate("!document.querySelector('#run-lineage').open"), true, 'switching Runs collapses #run-lineage');
  await click('#run-lineage > summary');
  await waitFor('Run 2 upstream lineage rendered', `document.querySelector('#run-lineage-body').textContent.includes(${JSON.stringify(editRun1.id)})`);
  await capture('run-lineage-desktop');
  mark('Run lineage loads on expand, drills into artifact parents, and cancels the previous preview when switching Runs');

  await click('#disconnect');
  await waitFor('local tools and lineage cleared at logout', "!document.body.classList.contains('connected')&&window.testBlobs.size===0");
  assert.equal(await evalFn(() => ['#tool-crop-result-meta', '#tool-diff-summary', '#tool-diff-sources', '#tool-lineage-body', '#run-lineage-body']
    .every(selector => !document.querySelector(selector).textContent) && !document.querySelector('#tool-crop-width').value), true);
  mark('logout clears local tool receipts, selections and lineage along with all object URLs');

  // --- Phase 2: Restart WITH real Chromium --browser-executable -> verify real sandbox HTML render! ---
  session = await restart(root, { allowLocalWrites: true, browserExecutable: executable, browserNoSandbox: noSandbox });
  await login(session, 'rw-html-render');
  await click('#tools-tab');
  await click('[data-local-tool-tab="html"]');
  await waitFor('HTML render form enabled', "document.querySelector('#tool-html-unavailable').hidden&&!document.querySelector('#tool-html-form').hidden");

  const sampleHtml = '<!doctype html><html><body style="margin:0;padding:24px;background:#1d3557;color:#f1faee;font:700 28px sans-serif">Iris Sandbox PNG</body></html>';
  await fields({ '#tool-html-input': sampleHtml, '#tool-html-width': '360', '#tool-html-height': '200' });
  await evalFn(() => { document.querySelector('#tool-html-fullpage').checked = false; });
  await click('#tool-html-submit');
  await waitFor('real Chromium HTML PNG or render feedback', "(!document.querySelector('#tool-html-result').hidden&&!document.querySelector('#tool-html-preview').hidden)||document.querySelector('#tool-html-feedback').classList.contains('error')", 40000);
  const screenshotSize = await evalFn(() => {
    const image = document.querySelector('#tool-html-preview');
    return [image.naturalWidth, image.naturalHeight];
  });
  assert.deepEqual(screenshotSize, [360, 200], await evaluate("document.querySelector('#tool-html-feedback').textContent"));
  const htmlMetaText = await evaluate("document.querySelector('#tool-html-meta').textContent");
  const htmlArtId = /(artifact_[a-f0-9]{24})/.exec(htmlMetaText)?.[1];
  assert(htmlArtId, 'HTML render result should display artifactId');
  assert.equal(readCoreArtifactBytes(root, htmlArtId).artifact.kind, 'html-screenshot');

  // Verify responsive 320px layout on local tools panel without overflow!
  await dimensions(320, 844);
  await measure('local-tools-html-320');
  await capture('local-tools-html-320');
  await click('[data-local-tool-tab="crop"]');
  await measure('local-tools-crop-320');

  // Handoff HTML screenshot directly into Arbitrary Crop tool!
  await click('[data-local-tool-tab="html"]');
  await click('#tool-html-result [data-tool-handoff="crop"]');
  await waitFor('HTML screenshot handed off to crop tool', `document.querySelector('#tool-crop-select').value===${JSON.stringify(htmlArtId)}&&document.querySelector('#tool-crop-image').naturalWidth===360`);

  // Logout must clear HTML source textarea & revoke previews.
  await click('#disconnect');
  await waitFor('disconnected cleanly', "document.querySelector('#connection').hidden===false");
  assert.equal(await evaluate("document.querySelector('#tool-html-input').value"), '');
  assert.equal(await evaluate("!document.querySelector('#tool-html-meta').textContent&&window.testBlobs.size===0"), true);
  mark('real headless Chromium sandbox renders HTML to PNG, supports 320px layout, hands off to crop and clears textarea on logout');

  // --- Phase 3: Read-only mode hides write buttons while preserving crop EXIF preview & read-only lineage ---
  await dimensions(1366, 900);
  session = await restart(root, { allowLocalWrites: false, browserExecutable: executable, browserNoSandbox: noSandbox });
  await login(session, 'readonly', '#' + editRun1.id);
  await readyRun(editRun1.id);
  await click('#run-lineage > summary');
  await waitFor('read-only Run lineage works', `document.querySelector('#run-lineage-body').textContent.includes(${JSON.stringify(editRun2.id)})`);
  assert.equal(await evaluate("document.querySelectorAll('#run-lineage-body [data-lineage-crop]').length"), 0, 'read-only lineage hides crop write shortcuts');
  await click('#tools-tab');
  await waitFor('read-only local tools directory loaded', "document.querySelector('#tool-crop-select').options.length>3");
  await fields({ '#tool-crop-select': exif6Art.id });
  await waitFor('read-only EXIF crop preview works', "!document.querySelector('#tool-crop-stage-frame').hidden&&!document.querySelector('#tool-crop-readonly-note').hidden&&document.querySelector('#tool-crop-submit').hidden");
  await click('[data-local-tool-tab="diff"]');
  assert.equal(await evaluate("!document.querySelector('#tool-diff-readonly-note').hidden&&document.querySelector('#tool-diff-submit').hidden"), true);
  await click('[data-local-tool-tab="html"]');
  assert.equal(await evaluate("!document.querySelector('#tool-html-unavailable').hidden&&document.querySelector('#tool-html-unavailable').textContent.includes('只读模式')&&document.querySelector('#tool-html-form').hidden"), true);
  mark('read-only mode keeps EXIF preview and lineage available while hiding all write actions');

  // Phase 4: overview inbox actions must preserve an unrelated studio draft.
  const inboxDir = path.join(out, 'crop-inbox'), outboxDir = path.join(out, 'crop-outbox');
  for (const dir of [inboxDir, outboxDir]) fs.mkdirSync(dir, { mode: 0o700 });
  fs.writeFileSync(path.join(inboxDir, 'sample.png'), FLOW_SOURCE);
  fs.writeFileSync(path.join(inboxDir, 'audio.wav'), AUDIO_WAV);
  await sharp({ create: { width: 80, height: 50, channels: 3, background: '#215877' } }).png().toFile(path.join(inboxDir, 'second.png'));
  session = await restart(root, { allowLocalWrites: true, inboxDir, outboxDir });
  await login(session, 'inbox-crop');
  const importRoute = '/api/v0/inbox/import', exportRoute = '/api/v0/outbox/export';
  const imports = () => postCount(importRoute), initial = imports();
  const create = '[data-overview-inbox-import="second.png"]', cropShortcut = '[data-overview-inbox-crop="second.png"]';
  const idle = "document.querySelector('[data-overview-inbox-import]')?.disabled===false";
  const confirmOpen = "document.querySelector('#inbox-replace').open";
  const paired = () => evalFn(() => document.querySelector('[data-creation-mode="video-s2v"]').ariaPressed === 'true'
    && document.querySelector('#file-name').textContent.includes('sample.png')
    && document.querySelector('#audio-file-name').textContent.includes('audio.wav')
    && document.querySelector('#video-resolution').value === '720p');
  await click('#studio-tab');
  await click('#new-run');
  await click('#overview-tab');
  await waitFor('inbox actions ready', idle);
  assert.equal(await evaluate("!!document.querySelector('[data-overview-inbox-crop=\"audio.wav\"]')"), false);
  // Replay the WebKit sequence observed on a gap. The compatibility click
  // changes both pointer type and target, with no intervening pointerdown.
  const displacedClick = selector => evalFn(selector => {
    const button = document.querySelector(selector), gap = button.parentElement;
    const rect = button.getBoundingClientRect();
    for (const type of ['pointerdown', 'pointerup']) {
      gap.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', pointerId: 2,
        isPrimary: true, clientX: rect.right + 2, clientY: rect.top + 10 }));
    }
    return button.dispatchEvent(new PointerEvent('click', { bubbles: true, cancelable: true,
      pointerType: 'mouse', pointerId: 1, detail: 1, clientX: rect.right - 2, clientY: rect.top + 6 }));
  }, selector);
  assert.equal(await displacedClick(create), false);
  assert.equal(imports(), initial);
  assert.equal(await evaluate('document.body.dataset.page'), 'overview');
  mark('a touch in the blank draft gap retargeted as a mouse click does not import');
  await click('[data-overview-inbox-import="sample.png"]');
  await waitFor('direct import on blank draft', idle + "&&document.body.dataset.page==='studio'&&document.querySelector('#input-preview').naturalWidth===48");
  assert.equal(imports(), initial + 1);
  await click('[data-creation-mode="video-s2v"]');
  await click('#inbox-picker > summary');
  const picker = '#inbox-picker-list [data-inbox-name="audio.wav"] button';
  await waitFor('audio available', 'document.querySelector(' + JSON.stringify(picker) + ')?.disabled===false');
  await click(picker);
  await waitFor('audio selected', idle + "&&!document.querySelector('#inbox-picker').open");
  await fields({ '#video-resolution': '720p' });
  assert(await paired());
  assert.equal(imports(), initial + 2);
  mark('blank draft imports directly, studio picker pairs audio with the first frame, audio has no crop shortcut');

  await click('#overview-tab');
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  const actionBounds = (first, second) => evalFn(async (first, second) => {
    const button = document.querySelector(first);
    button.scrollIntoView({ block: 'center', behavior: 'instant' });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const a = button.getBoundingClientRect(), b = document.querySelector(second).getBoundingClientRect();
    const y = a.top + a.height / 2;
    if (b.left <= a.right || document.elementFromPoint((a.right + b.left) / 2, y).closest('button')) throw Error('Expected a gap between actions');
    return { left: a.right, right: b.left, center: a.left + a.width / 2, y };
  }, first, second);
  const touch = async (x, y, end = 'touchEnd', moveTo) => {
    await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    if (moveTo) await cdp('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: moveTo, y }] });
    await cdp('Input.dispatchTouchEvent', { type: end, touchPoints: [] });
    await evalFn(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
  };
  const row = await actionBounds(create, cropShortcut);
  for (const x of [row.left + 2, (row.left + row.right) / 2, row.right - 2]) {
    await touch(x, row.y);
    assert.equal(await evaluate(confirmOpen), false);
    assert.equal(imports(), initial + 2);
    assert(await paired());
  }
  await touch(row.center, row.y);
  await waitFor('intentional tap opens replacement', confirmOpen);
  const buttons = await actionBounds('#inbox-keep', '#inbox-confirm');
  assert.equal(await displacedClick('#inbox-keep'), false);
  assert(await evaluate(confirmOpen));
  await touch(buttons.left + 2, buttons.y);
  await touch((buttons.left + buttons.right) / 2, buttons.y);
  await touch(buttons.right - 2, buttons.y);
  await touch(buttons.right + 2, buttons.y, 'touchEnd', buttons.right - 2);
  await touch(buttons.right + 12, buttons.y, 'touchCancel');
  assert.equal(imports(), initial + 2);
  assert(await paired());
  mark('both inbox gaps, sliding out and cancelling a touch do not replace the draft or start a write');
  await waitFor('safe default focus', confirmOpen + "&&document.activeElement.id==='inbox-keep'");
  assert.match(await evaluate("document.querySelector('#inbox-replace-detail').textContent"), /second.png.*修改图片.*首帧图片.*驱动音频.*自定义设置/);
  await capture('inbox-replace-390');
  for (const [key, code] of [['Enter', 13], ['Escape', 27]]) {
    if (key === 'Escape') await click(create);
    for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code, text: key === 'Enter' && type === 'keyDown' ? '\r' : '' });
    await waitFor('keep draft with ' + key, '!' + confirmOpen);
    assert(await paired());
    assert.equal(imports(), initial + 2);
  }
  await click(create);
  await click('#inbox-keep');
  await waitFor('mouse keeps draft', '!' + confirmOpen);
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
  await dimensions(1366, 900);
  assert(await paired());
  assert.equal(imports(), initial + 2);
  mark('touch near the creation button, default Enter, Escape and keep leave both inputs intact without an import');

  await click(cropShortcut);
  await waitFor('direct crop', idle + "&&document.body.dataset.page==='tools'&&document.querySelector('#tool-crop-image').naturalWidth===80");
  assert(await paired());
  assert.equal(imports(), initial + 3);
  await fields({ '#tool-crop-width': '31' });
  await click('#overview-tab');
  // Decline the native crop confirmation without changing the harness policy for unexpected dialogs.
  const warning = await evalFn(() => {
    const original = window.confirm;
    let message;
    try {
      window.confirm = text => { message = text; return false; };
      document.querySelector('[data-overview-inbox-crop="sample.png"]').click();
    } finally { window.confirm = original; }
    return message;
  });
  assert.match(warning, /未保存的裁剪选区/);
  assert.equal(await evaluate("document.querySelector('#tool-crop-width').value"), '31');
  assert.equal(imports(), initial + 3);
  mark('direct crop retains both studio inputs and cancelling a second crop keeps the unsaved selection');

  await cdp('Fetch.enable', { patterns: [responsePattern(session, importRoute)] });
  await click(create);
  await click('#inbox-confirm');
  await wait(() => pausedResponses.length, 'held confirmed import');
  await click('#studio-tab');
  await fields({ '#video-resolution': '1080p' });
  await click('#overview-tab');
  await cdp('Fetch.continueRequest', { requestId: pausedResponses.shift() });
  await cdp('Fetch.disable');
  await waitFor('late import disclosed', idle + "&&document.querySelector('#overview-import-status').textContent.includes('已保留当前草稿')");
  assert.equal(await evaluate("document.body.dataset.page==='overview'&&document.querySelector('#video-resolution').value==='1080p'"), true);
  assert.equal(imports(), initial + 4);
  await click(create);
  await click('#inbox-confirm');
  await waitFor('explicit replacement', idle + "&&document.body.dataset.page==='studio'&&document.querySelector('#input-preview').naturalWidth===80&&document.querySelector('[data-creation-mode=edit]').ariaPressed==='true'");
  assert.equal(imports(), initial + 5);
  mark('confirmed late response cannot overwrite edits after leaving and returning, explicit replacement imports once');

  await click('#tools-tab');
  await click('#tool-crop-submit');
  await waitFor('saved crop', "document.querySelector('#tool-crop-result-image').naturalWidth===31&&!document.querySelector('#tool-crop-submit').disabled");
  const form = '#tool-crop-outbox ', submit = form + '[data-outbox-submit]';
  const exported = path.join(outboxDir, 'output.png'), exportsBefore = postCount(exportRoute);
  await click(form + '[data-outbox-trigger]');
  await fields({ [form + 'input']: 'output.png' });
  await cdp('Fetch.enable', { patterns: [responsePattern(session, exportRoute)] });
  await click(submit);
  await wait(() => pausedResponses.length, 'held export after write');
  const saved = fs.readFileSync(exported), stat = fs.statSync(exported, { bigint: true });
  await cdp('Fetch.failRequest', { requestId: pausedResponses.shift(), errorReason: 'Failed' });
  await cdp('Fetch.disable');
  await waitFor('recover lost export', "document.querySelector('#tool-crop-outbox [data-outbox-submit]').textContent.includes('原 UUID')");
  await click('#overview-tab');
  await click('[data-overview-inbox-crop="sample.png"]');
  await waitFor('pending export prevents crop replacement', "document.querySelector('#overview-import-status').classList.contains('error')");
  assert.equal(imports(), initial + 5);
  await click('#tools-tab');
  await click(submit);
  await waitFor('export replay confirmed', "document.querySelector('#tool-crop-outbox [role=status]').textContent.includes('已安全落盘')");
  assert.equal(postCount(exportRoute), exportsBefore + 2);
  assert.deepEqual(fs.readdirSync(outboxDir), ['output.png']);
  assert.deepEqual(fs.readFileSync(exported), saved);
  const after = fs.statSync(exported, { bigint: true });
  assert.equal(after.ino, stat.ino);
  assert.equal(after.mtimeNs, stat.mtimeNs);
  mark('lost export response blocks changing the source until replay, without duplicating or rewriting the PNG');

  // Phase 5: a delayed studio import may update only the chosen source of the same draft.
  const pickImage = '#inbox-picker-list [data-inbox-name="second.png"] button';
  const pickerStatus = "document.querySelector('#inbox-picker-status').textContent";
  async function holdImage() {
    await click('#studio-tab');
    await click('#new-run');
    await click('[data-creation-mode="edit"]');
    await fields({ '#edit-prompt': 'before import' });
    if (!await evaluate("document.querySelector('#inbox-picker').open")) await click('#inbox-picker > summary');
    await waitFor('image picker ready', "!document.querySelector('#inbox-refresh').disabled&&!document.querySelector('#inbox-picker-list [data-inbox-name=\"audio.wav\"]')&&" +
      'document.querySelector(' + JSON.stringify(pickImage) + ')?.disabled===false');
    await cdp('Fetch.enable', { patterns: [responsePattern(session, importRoute)] });
    await click(pickImage);
    await wait(() => pausedResponses.length, 'held studio picker response');
  }
  async function resumeImage(selected) {
    await cdp('Fetch.continueRequest', { requestId: pausedResponses.shift() });
    await cdp('Fetch.disable');
    await waitFor('receipt for imported image', idle + '&&' + pickerStatus + ".includes('artifact_')&&" +
      pickerStatus + ".includes('" + (selected ? '已选用' : '未更改当前草稿') + "')");
  }
  await holdImage();
  await fields({ '#edit-prompt': 'keep this edit', '#edit-size': '800x600' });
  await resumeImage(true);
  await waitFor('image ready with live edits', "document.querySelector('#input-preview').naturalWidth===80&&document.querySelector('#edit-prompt').value==='keep this edit'&&document.querySelector('#edit-size').value==='800x600'");
  assert.equal(imports(), initial + 6);
  mark('a pending studio import updates the image without reverting prompt or size edits');

  await holdImage();
  await click('#new-run');
  await click('[data-creation-mode="tts"]');
  await fields({ '#edit-prompt': 'new speech draft' });
  await resumeImage(false);
  assert(await evaluate("document.querySelector('[data-creation-mode=tts]').ariaPressed==='true'&&document.querySelector('#edit-prompt').value==='new speech draft'&&document.querySelector('#input-preview').hidden"));
  for (const back of [false, true]) {
    await holdImage();
    await click('#overview-tab');
    if (back) await click('#studio-tab');
    await resumeImage(false);
    assert.equal(await evaluate('document.body.dataset.page'), back ? 'studio' : 'overview');
    assert(await evaluate("document.querySelector('#edit-prompt').value==='before import'&&document.querySelector('#input-preview').hidden"));
  }
  assert.equal(imports(), initial + 9);
  mark('late picker responses respect a new draft, navigation and returning to the same page');
  // The preview can fail after import. Keep the saved ID and accept the paired audio.
  await click('#new-run');
  await click('[data-creation-mode="video-s2v"]');
  if (!await evaluate("document.querySelector('#inbox-picker').open")) await click('#inbox-picker > summary');
  await waitFor('both media available', "!document.querySelector('#inbox-refresh').disabled && " +
    'document.querySelector(' + JSON.stringify(picker) + ')?.disabled===false');
  await cdp('Fetch.enable', { patterns: [responsePattern(session, artifactContent('*'))] });
  await click(pickImage);
  await wait(() => pausedResponses.length, 'held inbox preview');
  await waitFor('preview does not block another selection', idle + "&&!document.querySelector('#inbox-image-note').hidden" +
    "&&!document.querySelector('#creation-help').textContent.includes('正在导入')");
  const savedId = (await evaluate(pickerStatus)).match(/artifact_[a-f0-9]{24}/)[0];
  await click('#inbox-picker > summary');
  await click(picker);
  await waitFor('audio while first frame is pending', idle + "&&!document.querySelector('#audio-input-preview').hidden");
  assert.equal(imports(), initial + 11);
  await cdp('Fetch.fulfillRequest', { requestId: pausedResponses.shift(), responseCode: 200,
    responseHeaders: [{ name: 'Content-Type', value: 'image/png' }], body: Buffer.from('broken image').toString('base64') });
  await cdp('Fetch.disable');
  await waitFor('image decode error offers read-only retry', "!document.querySelector('#inbox-image-reload').hidden");
  await click('#inbox-image-reload');
  await waitFor('saved first frame and audio ready', "document.querySelector('#input-preview').naturalWidth===80" +
    "&&document.querySelector('#draft-preview').naturalWidth===80&&!document.querySelector('#audio-input-preview').hidden");
  assert.equal(imports(), initial + 11);
  assert.equal(report.requests.filter(r => r.method === 'GET' && new URL(r.url).pathname === artifactContent(savedId)).length, 2);
  mark('a pending first frame allows audio import and a broken preview retries the original GET without another write');
  await click('#disconnect');
  await waitFor('picker receipt cleared on disconnect', "!" + pickerStatus + "&&!document.body.classList.contains('connected')");
}
