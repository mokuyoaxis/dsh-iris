import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createApplicationRuntime } from '../lib/application-runtime.js';
import { createConnectionPair, readConnectionGrants } from '../lib/core-connections.js';
import { runArtifactRoles } from '../lib/core-lineage.js';
import { planCoreDeletion, quarantineCoreFiles } from '../lib/core-maintenance.js';
import { commitFlowCreation, flowId, prepareFlowCreation, updateFlowRun } from '../lib/flow-store.js';
import { createLocalReadApi } from '../lib/local-api.js';
import { FLOW_BINDING, FLOW_MODEL, FLOW_SOURCE, imageFlowFixture, readFlowEvents } from './fixtures/image-flow-fixture.mjs';
import { useTempDshHome } from './test-env.js';

const { root } = useTempDshHome('iris-gallery-search');
const dataRoot = path.join(root, 'core');
const app = createApplicationRuntime({ dataRoot, ...imageFlowFixture(dataRoot) });
let api, session;

async function request(route, { headers, ...options } = {}) {
  const response = await fetch(session.origin + '/api/v0' + route, { signal: AbortSignal.timeout(8000), ...options,
    headers: { Authorization: 'Bearer ' + session.accessToken, Connection: 'close', ...headers } });
  return { status: response.status, body: await response.json() };
}
async function page(params = {}) {
  const response = await request('/runs?' + new URLSearchParams(params));
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body;
}
const ids = result => result.runs.map(run => run.id);
const snapshot = () => fs.readdirSync(dataRoot, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
  .map(entry => path.join(entry.parentPath, entry.name)).sort()
  .map(file => [file, crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')]);

try {
  await app.execute('flow.init', {});
  await app.execute('execution.init', { vision: true });
  const { artifact: source } = await app.execute('artifact.import', { image_bytes: FLOW_SOURCE });
  const create = () => app.execute('flow.create', { source_artifact_id: source.id, model_ref: FLOW_MODEL, prompt: 'PRIVATE_GALLERY_PROMPT' });
  const { run: oldest } = await create();
  const { run: completed } = await app.execute('flow.continue', { run_id: oldest.id });
  await app.execute('flow.select', { run_id: oldest.id, artifact_id: completed.output.artifactId });
  const { run: unselected } = await create();
  const { artifact: unused } = await app.execute('artifact.import', { image_bytes: FLOW_SOURCE });
  await app.dispose();

  // Core can quarantine unreferenced artifacts, never a Run or its live source.
  assert.equal(planCoreDeletion(dataRoot, { artifact_ids: [source.id] }).allowed, false);
  const deletion = planCoreDeletion(dataRoot, { artifact_ids: [unused.id] });
  assert.equal(quarantineCoreFiles(dataRoot, deletion).state, 'committed');

  for (const recipe of ['image-generate/v0', 'video-generate/v0', 'music/v0']) {
    for (let i = 0; i < 45; i++) {
      const intent = prepareFlowCreation({ recipe, providerBinding: FLOW_BINDING,
        input: { model_ref: 'fixture::gallery-search', prompt: 'fixture input', ...(recipe === 'image-generate/v0' ? { n: 1 } : {}) } });
      // Pairs share a timestamp so cursor tests exercise the secondary ID sort.
      intent.createdAt = new Date(Date.parse(oldest.createdAt) + 1000 + Math.floor(i / 2)).toISOString();
      commitFlowCreation(dataRoot, intent);
    }
  }
  const speech = commitFlowCreation(dataRoot, prepareFlowCreation({ recipe: 'speech/v0', providerBinding: FLOW_BINDING,
    input: { model_ref: 'fixture::reader', text: 'Read this aloud' } }));
  const ocrBase = commitFlowCreation(dataRoot, prepareFlowCreation({ recipe: 'ocr/v0', providerBinding: FLOW_BINDING,
    source: { artifactId: source.id, sha256: source.digest.value },
    plan: { sourceWidth: 100, sourceHeight: 200, width: 100, height: 200, totalChunks: 1 },
    input: { model_ref: 'fixture::ocr-model', source_artifact_id: source.id, chunk_height: 1200, overlap: 120, max_dimension: 2048, max_invocations: 8 } }));
  const ocrOutRef = { artifactId: flowId('artifact'), sha256: 'a'.repeat(64) };
  const ocrReportRef = { artifactId: flowId('artifact'), sha256: 'b'.repeat(64) };
  const ocrRun = updateFlowRun(dataRoot, ocrBase, {
    ocr: { taskId: ocrBase.ocr.taskId, claimed: true }, output: ocrOutRef, report: ocrReportRef
  });
  const originMusicRunId = flowId('run');
  const frames = [ocrBase.source, completed.output];
  assert.deepEqual(runArtifactRoles({ sources: [...frames, frames[0]] }).get(source.id), ['source']);
  const modelOnly = flowId('artifact');
  const summary = commitFlowCreation(dataRoot, prepareFlowCreation({ recipe: 'summarize/v0', providerBinding: FLOW_BINDING,
    sources: frames, input: { model_ref: 'fixture::' + modelOnly, frame_artifact_ids: frames.map(ref => ref.artifactId) } }));
  const originMusicTaskId = flowId('task');
  const originMusicArtId = flowId('artifact');
  const retriedMusic = commitFlowCreation(dataRoot, prepareFlowCreation({ recipe: 'music/v0', providerBinding: FLOW_BINDING,
    input: { model_ref: 'fixture::music-retry', prompt: 'PRIVATE_MUSIC_RETRY_PROMPT', retried_from_run_id: originMusicRunId },
    retriedFrom: { runId: originMusicRunId, taskId: originMusicTaskId, artifactId: originMusicArtId } }));
  const pair = createConnectionPair({ dataRoot, directory: path.join(root, 'grant'), origin: 'http://127.0.0.1:1',
    label: 'Gallery search', harnessKind: 'generic', scopes: ['read'], capabilities: ['image-edit'] });
  api = createLocalReadApi({ dataRoot, connectionsFile: pair.serverFile });
  session = await api.start();
  const grant = readConnectionGrants(pair.serverFile)[0], runtimeInstanceId = crypto.randomUUID();
  const scoped = { Authorization: 'Bearer ' + grant.accessToken, 'Iris-Connection-Id': grant.connectionId, 'Iris-Runtime-Id': runtimeInstanceId };
  const handshake = await request('/connections/' + grant.connectionId + '/handshake', { method: 'POST',
    headers: { ...scoped, 'Content-Type': 'application/json' }, body: JSON.stringify({ contractVersion: 0, adapterId: pair.adapterId,
      harnessKind: pair.harnessKind, runtimeInstanceId, harnessVersion: '1.0.0', requestedScopes: ['read'], requestedCapabilities: ['image-edit'] }) });
  assert.equal(handshake.status, 200, JSON.stringify(handshake.body));

  const before = snapshot(), providerEvents = readFlowEvents(dataRoot);
  const { openSync, readFileSync } = fs;
  const runDir = path.join(fs.realpathSync.native(dataRoot), 'flow-store', 'v0', 'runs');
  const runReads = [];
  fs.readFileSync = (file, ...args) => {
    if (typeof file === 'string' && path.dirname(file) === runDir) runReads.push(path.basename(file));
    return readFileSync(file, ...args);
  };
  try {
    const detail = await request('/runs/' + oldest.id);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.id, oldest.id);
    assert.equal(detail.body.selection.artifactId, completed.output.artifactId);
    assert.deepEqual(runReads, [oldest.id + '.json']);
  } finally { fs.readFileSync = readFileSync; }
  assert.equal((await request('/runs/' + oldest.id, { headers: { Authorization: '' } })).status, 401);
  assert.equal((await request('/runs/' + oldest.id, { headers: scoped })).status, 200);
  for (const [route, headers, status, code] of [
    ['/runs/' + speech.id, scoped, 403, 'IRIS_CONNECTION_CAPABILITY_DENIED'],
    ['/runs/' + originMusicRunId, {}, 404, 'IRIS_API_NOT_FOUND'],
    ['/runs/run_invalid', {}, 400, 'IRIS_API_INPUT_INVALID'],
    ['/artifacts/' + unused.id + '/content', {}, 404, 'IRIS_API_NOT_FOUND']
  ]) {
    const result = await request(route, { headers });
    assert.equal(result.status, status);
    assert.equal(result.body.error.code, code);
  }
  const fromObjectStore = file => typeof file === 'string' && file.includes(`${path.sep}objects${path.sep}`);
  fs.openSync = (file, ...args) => { assert.equal(fromObjectStore(file), false, 'search opened media bytes'); return openSync(file, ...args); };
  fs.readFileSync = (file, ...args) => { assert.equal(fromObjectStore(file), false, 'search read media bytes'); return readFileSync(file, ...args); };
  try {
    const first = await page({ kind: 'image' });
    assert.equal(first.total, 47);
    assert.equal(first.runs.length, 20);
    assert.equal(ids(first).includes(oldest.id), false);
    assert.deepEqual(await page({ kind: 'image', q: ' \t ' }), first);
    assert.deepEqual(ids(await page({ kind: 'image', q: oldest.id.toUpperCase() })), [oldest.id]);
    const output = completed.output.artifactId;
    const hit = await page({ kind: 'image', q: '  ' + output.toUpperCase() + ' ' });
    assert.deepEqual(ids(hit), [oldest.id]);
    assert.deepEqual(hit.runs[0].matchRoles, ['output', 'selection']);
    delete hit.runs[0].matchRoles;
    assert.deepEqual(await page({ kind: 'image', q: output.slice(1) }), hit);
    assert.deepEqual(await page({ kind: 'image', q: oldest.id }), hit);
    assert.deepEqual((await page({ kind: 'image', selection: 'selected' })).runs, hit.runs);
    assert.equal((await page({ q: unselected.compare.artifactId })).total, 0);
    const byModel = await page({ q: modelOnly });
    assert.deepEqual(ids(byModel), [summary.id]);
    assert.ok(!('matchRoles' in byModel.runs[0]));
    const byFrame = await page({ kind: 'summarize', q: output });
    assert.deepEqual(byFrame.runs[0].matchRoles, ['source']);
    let cursor;
    for (let i = 0; i < 2; i++) {
      const params = { kind: 'image', limit: 1, ...(cursor ? { cursor } : {}) };
      const exact = await page({ ...params, q: source.id });
      assert.deepEqual(exact.runs[0].matchRoles, ['source']);
      assert.equal(Boolean(exact.nextCursor), i === 0);
      cursor = exact.nextCursor;
      delete exact.runs[0].matchRoles;
      assert.deepEqual(exact, await page({ ...params, q: source.id.slice(1) }));
    }
    assert.deepEqual(new Set(ids(await page({ kind: 'image', q: source.id }))), new Set([oldest.id, unselected.id]));
    assert.deepEqual(await page({ kind: 'image', q: 'PRIVATE_GALLERY_PROMPT' }), {
      contractVersion: 0, total: 0, counts: { all: 0, selected: 0, unselected: 0 }, runs: [], nextCursor: null
    });
    const selected = await page({ kind: 'image', q: ' FLOW-FIXTURE::EDIT ', selection: 'selected' });
    assert.deepEqual(selected.counts, { all: 2, selected: 1, unselected: 1 });
    assert.equal(selected.total, 1);
    assert.deepEqual(ids(selected), [oldest.id]);
    assert.deepEqual(ids(await page({ kind: 'image', q: FLOW_MODEL, selection: 'unselected' })), [unselected.id]);
    assert.equal((await page({ kind: 'video', q: '文生视频' })).total, 45);
    assert.equal((await page({ kind: 'music', q: '音乐生成' })).total, 46);
    assert.equal((await page({ kind: 'video', q: '音乐生成' })).total, 0);
    assert.deepEqual(ids(await page({ kind: 'speech', q: 'VOICE' })), [speech.id]);

    // Extended copyable IDs + kind=all cross-category search (still excluding private prompt/text).
    assert.deepEqual(ids(await page({ kind: 'all', q: completed.edit.taskId })), [oldest.id]);
    for (const [q, id, role] of [[completed.comparison.artifactId, oldest.id, 'comparison'],
      [ocrReportRef.artifactId, ocrRun.id, 'report'], [originMusicArtId, retriedMusic.id, 'retried-from']]) {
      const result = await page({ kind: 'all', q });
      assert.deepEqual(ids(result), [id]);
      assert.deepEqual(result.runs[0].matchRoles, [role]);
    }
    assert.deepEqual(ids(await page({ kind: 'all', q: ocrRun.ocr.taskId })), [ocrRun.id]);
    assert.deepEqual(ids(await page({ kind: 'all', q: originMusicRunId })), [retriedMusic.id]);
    assert.deepEqual(ids(await page({ kind: 'all', q: originMusicTaskId })), [retriedMusic.id]);
    assert.deepEqual(ids(await page({ kind: 'all', q: speech.speak.taskId })), [speech.id]);
    assert.equal((await page({ kind: 'all', q: 'gallery-search' })).total, 135);
    assert.equal((await page({ kind: 'all', q: 'PRIVATE_GALLERY_PROMPT' })).total, 0);
    assert.equal((await page({ kind: 'all', q: 'PRIVATE_MUSIC_RETRY_PROMPT' })).total, 0);
    assert.equal((await page({ kind: 'all', q: 'Read this aloud' })).total, 0);

    for (const kind of ['image', 'video', 'music']) {
      const results = [];
      let cursor;
      const lengths = [];
      do {
        const result = await page({ kind, q: 'gallery-search', ...(cursor ? { cursor } : {}) });
        assert.equal(result.total, 45);
        lengths.push(result.runs.length);
        results.push(...result.runs);
        cursor = result.nextCursor;
      } while (cursor && lengths.length < 4);
      assert.deepEqual(lengths, [20, 20, 5]);
      assert.equal(new Set(results.map(run => run.id)).size, 45);
      assert.deepEqual(results, results.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)));
    }
    assert.equal((await request('/runs?q=edit&cursor=' + first.nextCursor)).status, 400);
    assert.equal((await request('/runs?q=' + 'a'.repeat(129))).status, 400);
    assert.equal((await request('/runs?q=edit&q=music')).status, 400);
    assert.equal((await request('/runs?q=edit', { headers: { Authorization: '' } })).status, 401);
    const scopedList = await request('/runs', { headers: scoped });
    assert.equal(scopedList.status, 200);
    assert.deepEqual(new Set(ids(scopedList.body)), new Set([oldest.id, unselected.id]));
    assert.equal((await request('/runs?q=edit', { headers: scoped })).status, 403);
    assert.equal((await request('/runs?q=' + output, { headers: scoped })).status, 403);
    assert.ok(scopedList.body.runs.every(run => !('matchRoles' in run)));
  } finally {
    fs.openSync = openSync;
    fs.readFileSync = readFileSync;
  }
  assert.deepEqual(snapshot(), before, 'search and inspect must not change the data root');
  assert.deepEqual(readFlowEvents(dataRoot), providerEvents, 'search and inspect must not call the provider');
} finally {
  await api?.dispose();
  await app.dispose();
}
