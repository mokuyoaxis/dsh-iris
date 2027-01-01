// node scripts/benchmark-workspace.mjs [run-count] [--drafts]
// Isolated, offline fixture. Emit JSON lines as each phase finishes. No production root argument.
// The default is half completed image Runs and half drafts. --drafts uses a read-only service.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createApplicationRuntime } from '../lib/application-runtime.js';
import { refreshCoreArtifactInventory } from '../lib/core-artifact-store.js';
import { creationRequestId } from '../lib/creation-request-store.js';
import { flowId, flowSha256, prepareFlowCreation, validateFlowCreation } from '../lib/flow-store.js';
import { createLocalReadApi } from '../lib/local-api.js';
import { operationId } from '../lib/operation-store.js';
import { FLOW_BINDING, FLOW_MODEL, imageFlowFixture, readFlowEvents } from '../tests/fixtures/image-flow-fixture.mjs';
import { useTempDshHome } from '../tests/test-env.js';

const [amount = '100', option] = process.argv.slice(2);
const size = Number(amount);
assert(Number.isSafeInteger(size) && size >= 40 && size <= 10000 && process.argv.length <= 4
  && (!option || option === '--drafts'), 'Usage: node scripts/benchmark-workspace.mjs [40..10000] [--drafts]');
const completed = option === '--drafts' ? 0 : Math.floor(size / 2);
const { root } = useTempDshHome('iris-workspace-benchmark');
const dataRoot = path.join(root, 'workspace');
const fixture = imageFlowFixture(dataRoot);
const app = createApplicationRuntime({ dataRoot, ...fixture });
const log = fields => console.log(JSON.stringify({ size, completed, ...fields }));
const request = run => ({ key: randomUUID(), ownerInstanceId: randomUUID(), runId: run.id, expectedRunRevision: run.revision });

// Build one complete transaction through Core. Replicate its records offline to avoid
// measuring thousands of writer startups during setup. The service validates the bindings.
async function seedCompleted(marker) {
  const created = await app.execute('creation.generate', { key: randomUUID(), value: { modelRef: FLOW_MODEL, prompt: 'fixture' } });
  const input = request(created.flow.run);
  const { operation } = await app.execute('operation.accept', input);
  await app.execute('operation.transition', { id: operation.id, state: 'running', expectedRevision: 1 });
  const { run } = await app.execute('flow.continue', { run_id: input.runId });
  await app.execute('operation.transition', { id: operation.id, state: 'succeeded', expectedRevision: 2 });
  const templates = new Map();
  for (const dir of ['creation-requests/v5/operations', 'creation-requests/v5/requests', 'flow-store/v0/runs',
    'task-store/v0/tasks', 'artifact-store/v0/objects', 'artifact-store/v0/manifests', 'artifact-store/v0/records']) {
    const folder = path.join(dataRoot, dir), names = fs.readdirSync(folder);
    assert.equal(names.length, 1, dir);
    const file = path.join(folder, names[0]);
    templates.set(path.basename(dir), { file, data: fs.readFileSync(file, file.endsWith('.json') ? 'utf8' : null) });
  }
  const creation = JSON.parse(templates.get('requests').data);
  const stored = JSON.parse(templates.get('operations').data);
  const attempt = JSON.parse(templates.get('tasks').data).attempts[0].id;
  for (let i = 1; i < completed; i++) {
    const id = flowId('run');
    const replacements = [
      [operation.id, operationId(marker, randomUUID())],
      [stored.inputDigest, 'sha256:' + flowSha256(JSON.stringify(['operation-call/v0', 'flow.continue', id, input.expectedRunRevision]))],
      [creation.id, creationRequestId(marker, creation.kind, randomUUID())],
      [run.id, id], [run.generate.taskId, flowId('task')], [attempt, flowId('attempt')], [run.output.artifactId, flowId('artifact')]
    ];
    const replace = text => replacements.reduce((s, [from, to]) => s.replaceAll(from, to), text);
    for (const { file, data } of templates.values()) {
      fs.writeFileSync(replace(file), typeof data === 'string' ? replace(data) : data, { flag: 'wx', mode: 0o600 });
    }
  }
  assert.equal(refreshCoreArtifactInventory(dataRoot).total, completed);
  return { run, operation, key: input.key };
}

async function seed() {
  await app.execute('flow.init', {});
  const { root: marker } = await app.execute('execution.init', { vision: true });
  const sample = completed ? await seedCompleted(marker) : {};
  for (let i = 0; i < size - completed; i++) {
    const image = { model_ref: FLOW_MODEL, prompt: 'fixture', n: 1 };
    const spec = !completed ? { input: image }
      : i === 0 ? { source: sample.run.output, input: { ...image, source_artifact_id: sample.run.output.artifactId } }
        : i % 2 ? { recipe: 'speech/v0', input: { model_ref: 'fixture::voice', text: 'sample' } }
          : { recipe: 'video-generate/v0', input: { model_ref: 'fixture::video', prompt: 'sample' } };
    const intent = prepareFlowCreation({ ...spec, providerBinding: FLOW_BINDING });
    if (!completed || i) intent.createdAt = new Date(Date.UTC(2025, 0, 1) + i * 1000).toISOString();
    const draft = validateFlowCreation(intent);
    fs.writeFileSync(path.join(dataRoot, 'flow-store/v0/runs', draft.id + '.json'), JSON.stringify(draft, null, 2) + '\n',
      { flag: 'wx', mode: 0o600 });
    if (!completed && !i) sample.run = draft;
    if (completed && !i) sample.child = draft.id;
  }
  return sample;
}

// Application-level synchronous record reads, not physical disk I/O.
async function measure(phase, fn, round) {
  const physicalPrefix = fs.realpathSync.native(dataRoot) + path.sep, rawPrefix = dataRoot + path.sep;
  const read = fs.readFileSync, reads = { runs: 0, operations: 0, requests: 0, tasks: 0, manifests: 0, records: 0, objects: 0 };
  fs.readFileSync = (file, ...args) => {
    if (typeof file === 'string' && (file.startsWith(physicalPrefix) || file.startsWith(rawPrefix))) {
      const dir = path.basename(path.dirname(file));
      if (Object.hasOwn(reads, dir)) reads[dir]++;
    }
    return read(file, ...args);
  };
  try {
    const start = performance.now();
    const result = await fn();
    log({ phase, round, ms: Math.round((performance.now() - start) * 10) / 10, reads });
    if (phase === 'detail') assert.equal(reads.runs, 1, 'detail must read only the requested Run');
    return result;
  } finally { fs.readFileSync = read; }
}

let api;
try {
  log({ phase: 'environment', node: process.version, platform: process.platform, arch: process.arch });
  const { run, operation, key, child } = await seed();
  const events = readFlowEvents(dataRoot);
  assert.equal(events.length, completed ? 1 : 0);
  let origin, accessToken;
  async function start(round) {
    api = createLocalReadApi({ dataRoot, ...(completed ? { allowExecution: true, executionPorts: fixture } : {}) });
    ({ origin, accessToken } = await measure('api-start', () => api.start(), round));
    await measure('session', () => get('/session'), round);
  }
  async function get(route) {
    const response = await fetch(origin + '/api/v0' + route, {
      headers: { Authorization: 'Bearer ' + accessToken }, signal: AbortSignal.timeout(180000)
    });
    const body = await response.json();
    assert.equal(response.status, 200, body.error?.code);
    return body;
  }
  await start(1);
  const ids = page => page.runs.map(row => row.id);
  const target = '/runs/' + run.id;
  let first;
  for (let round = 1; round <= 3; round++) {
    const page = await measure('first20', () => get('/runs?limit=20'), round);
    assert.equal(page.total, size);
    assert.equal(page.runs.length, 20);
    first ??= page;
    assert.deepEqual(page, first);
    const next = await measure('next20', () => get('/runs?limit=20&cursor=' + page.nextCursor), round);
    assert.equal(next.runs.length, 20);
    assert.equal(new Set([...ids(page), ...ids(next)]).size, 40);
    assert.deepEqual(ids(await measure('search', () => get('/runs?q=' + run.id), round)), [run.id]);
    assert.equal((await measure('detail', () => get(target), round)).id, run.id);
    if (completed) {
      const history = await measure('history', () => get(target + '/operations?limit=1'), round);
      assert.equal(history.total, 1);
      assert.equal(history.operations[0].id, operation.id);
      assert.equal((await measure('lookup', () => get('/operations?key=' + key), round)).operation.id, operation.id);
      const lineage = await measure('lineage', () => get(target + '/lineage'), round);
      assert.equal(lineage.runId, run.id);
      assert.deepEqual(lineage.downstreamRuns.map(item => item.runId), [child]);
    }
  }
  await api.dispose();
  // Restart on the same data before adding any new records. The first service
  // serves all query rounds so repeated reads stay separate from restart cost.
  for (const round of [2, 3]) {
    await start(round);
    await api.dispose();
  }
  api = undefined;
  if (completed) {
    // Includes writer acquisition. Each round leaves one additional canceled record.
    for (let round = 1; round <= 3; round++) {
      const accepted = await measure('accept', () => app.execute('operation.accept', request(run)), round);
      assert.equal(accepted.operation.state, 'queued');
      assert.equal(accepted.idempotentReplay, false);
      const canceled = await measure('cancel', () => app.execute('operation.transition',
        { id: accepted.operation.id, expectedRevision: 1, state: 'canceled' }), round);
      assert.equal(canceled.operation.state, 'canceled');
    }
  }
  assert.deepEqual(readFlowEvents(dataRoot), events);
  log({ phase: 'done', extraFixtureCalls: 0 });
} finally { await api?.dispose(); await app.dispose(); }
