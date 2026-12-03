import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createApplicationRuntime } from '../lib/application-runtime.js';
import { createConnectionPair, readConnectionGrants } from '../lib/core-connections.js';
import { commitFlowCreation, prepareFlowCreation } from '../lib/flow-store.js';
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
  await app.execute('execution.init', { video: true });
  const { artifact: source } = await app.execute('artifact.import', { image_bytes: FLOW_SOURCE });
  const create = () => app.execute('flow.create', { source_artifact_id: source.id, model_ref: FLOW_MODEL, prompt: 'PRIVATE_GALLERY_PROMPT' });
  const { run: oldest } = await create();
  const { run: completed } = await app.execute('flow.continue', { run_id: oldest.id });
  await app.execute('flow.select', { run_id: oldest.id, artifact_id: completed.output.artifactId });
  const { run: unselected } = await create();
  await app.dispose();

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
    assert.deepEqual(ids(await page({ kind: 'image', q: completed.output.artifactId })), [oldest.id]);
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
    assert.equal((await page({ kind: 'music', q: '音乐生成' })).total, 45);
    assert.equal((await page({ kind: 'video', q: '音乐生成' })).total, 0);
    assert.deepEqual(ids(await page({ kind: 'speech', q: 'VOICE' })), [speech.id]);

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
  } finally {
    fs.openSync = openSync;
    fs.readFileSync = readFileSync;
  }
  assert.deepEqual(snapshot(), before, 'search must not change the data root');
  assert.deepEqual(readFlowEvents(dataRoot), providerEvents, 'search must not call the provider');
} finally {
  await api?.dispose();
  await app.dispose();
}
