import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { createApplicationRuntime } from '../lib/application-runtime.js';
import { createLocalReadApi } from '../lib/local-api.js';
import { createOperationRunner } from '../lib/operation-runner.js';
import { inspectCoreWriterLease } from '../lib/core-runtime.js';
import { operationId, readOperation } from '../lib/operation-store.js';
import { FLOW_MODEL, imageFlowFixture, readFlowEvents } from './fixtures/image-flow-fixture.mjs';
import { useTempDshHome } from './test-env.js';

const { root } = useTempDshHome('iris-operation-history');
const dataRoot = path.join(root, 'core'), fixture = imageFlowFixture(dataRoot);
const app = createApplicationRuntime({ dataRoot, ...fixture });
const runner = createOperationRunner({ dataRoot, application: app, ...fixture });
const read = fs.readFileSync;
const size = 24;
let reads = 0;
try {
  await app.execute('flow.init', {});
  const marker = (await app.execute('execution.init', { imageGeneration: true })).root;
  const { flow: { run } } = await app.execute('creation.generate', {
    key: randomUUID(), value: { modelRef: FLOW_MODEL, prompt: 'history' }
  });
  const request = () => ({ key: randomUUID(), runId: run.id, expectedRunRevision: run.revision, ownerInstanceId: randomUUID() });
  const cancel = id => app.execute('operation.transition', { id, expectedRevision: 1, state: 'canceled' });
  const { operation } = await app.execute('operation.accept', request());
  const queued = readOperation(dataRoot, operation.id);
  await cancel(operation.id);
  const canceled = readOperation(dataRoot, operation.id);
  const directory = path.join(dataRoot, 'creation-requests', 'v2', 'operations');
  const file = id => path.join(directory, id + '.json');
  function addHistory(count) {
    for (let i = 0; i < count; i++) {
      const id = operationId(marker, randomUUID());
      fs.writeFileSync(file(id), JSON.stringify({ ...canceled, id }), { flag: 'wx', mode: 0o600 });
    }
  }
  addHistory(size - 1);

  fs.readFileSync = (name, ...args) => {
    if (path.basename(path.dirname(String(name))) === 'operations') reads++;
    return read(name, ...args);
  };
  await runner.start();
  assert.equal(reads, size, 'runner startup validates every operation once');
  await runner.dispose();

  // The first record changes after its batch. Return the current state, not the stale queued one.
  const first = fs.readdirSync(directory)[0].slice(0, -5);
  fs.writeFileSync(file(first), JSON.stringify({ ...queued, id: first }));
  reads = 0;
  const pending = app.execute('operation.list', { runId: run.id, limit: 30 });
  await yieldTurn();
  assert(reads > 0 && reads < size, 'history must let other requests run before it finishes');
  await cancel(first);
  const page = await pending;
  assert.equal(page.total, size);
  assert.equal(page.operations.find(item => item.id === first).state, 'canceled');
  assert.deepEqual(page.operations.map(item => item.id), page.operations.map(item => item.id).sort((a, b) => b.localeCompare(a)));

  reads = 0;
  const controller = new AbortController();
  const interrupted = app.execute('operation.list', { limit: 1 }, { signal: controller.signal });
  await yieldTurn();
  controller.abort();
  await assert.rejects(interrupted, { name: 'AbortError' });
  assert(reads > 0 && reads < size);
  assert.equal(app.snapshot().activeReaders, 0);

  // Directory checks are scoped to a synchronous batch. Inspect the root again on resume.
  const markerFile = path.join(dataRoot, 'flow-store', 'v0', 'root.json');
  const savedMarker = read(markerFile);
  const changed = app.execute('operation.list', { limit: 1 });
  await yieldTurn();
  fs.writeFileSync(markerFile, 'broken');
  await assert.rejects(changed, { code: 'IRIS_FLOW_RECORD_INVALID' });
  fs.writeFileSync(markerFile, savedMarker);

  reads = 0;
  const input = request();
  const accepted = await app.execute('operation.accept', input);
  assert.equal(reads, size, 'acceptance reuses only its own writer startup scan');
  assert.equal((await app.execute('operation.accept', input)).operation.id, accepted.operation.id);
  await assert.rejects(app.execute('operation.accept', request()), { code: 'IRIS_OPERATION_RUN_BUSY' });
  await cancel(accepted.operation.id);

  // Leave enough batches for the loopback connection to close after the first read.
  const count = 128;
  addHistory(count - size - 1);
  const api = createLocalReadApi({ dataRoot, allowExecution: true, executionPorts: fixture, allowedOperations: [] });
  try {
    const { origin, accessToken } = await api.start();
    const headers = { Authorization: 'Bearer ' + accessToken, Connection: 'close' };
    for (const route of ['/runs/' + run.id + '/operations', '/plugin-operations']) {
      const client = new AbortController();
      reads = 0;
      fs.readFileSync = (name, ...args) => {
        if (path.basename(path.dirname(String(name))) === 'operations' && ++reads === 1) client.abort();
        return read(name, ...args);
      };
      await assert.rejects(fetch(origin + '/api/v0' + route, { headers, signal: client.signal }), { name: 'AbortError' });
      while (api.snapshot().activeReads) await yieldTurn();
      assert(reads > 0 && reads < count, route + ' must stop scanning on disconnect');
    }
    const session = await fetch(origin + '/api/v0/session', { headers });
    assert.equal(session.status, 200);
    await session.json();
  } finally {
    fs.readFileSync = read;
    await api.dispose();
  }

  // A new writer and a limited page must both see unrelated corruption.
  fs.writeFileSync(file(first), 'broken');
  await assert.rejects(app.execute('operation.accept', request()), { code: 'IRIS_OPERATION_STORE_INVALID' });
  await assert.rejects(app.execute('operation.list', { limit: 1 }), { code: 'IRIS_OPERATION_STORE_INVALID' });
  assert.equal(inspectCoreWriterLease(dataRoot).status, 'absent');
  assert.deepEqual(readFlowEvents(dataRoot), []);
  console.log('Operation history: one startup scan, refresh, cancellation, replay, conflict and corruption checks passed');
} finally {
  fs.readFileSync = read;
  await runner.dispose();
  await app.dispose();
}
