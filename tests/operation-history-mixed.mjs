import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createApplicationRuntime } from '../lib/application-runtime.js';
import { createOperationRunner } from '../lib/operation-runner.js';
import { operationId, readOperation } from '../lib/operation-store.js';
import { acceptPluginOperation } from '../lib/plugin-operation-store.js';
import { FLOW_MODEL, FLOW_SOURCE, imageFlowFixture } from './fixtures/image-flow-fixture.mjs';
import { SPEECH_MODEL, audioFlowFixture } from './fixtures/audio-flow-fixture.mjs';
import { VIDEO_MODEL, videoFlowFixture } from './fixtures/video-flow-fixture.mjs';
import { useTempDshHome } from './test-env.js';

const { root } = useTempDshHome('iris-history-mixed');
const dataRoot = path.join(root, 'core');
const sent = Promise.withResolvers(), release = Promise.withResolvers();
const images = imageFlowFixture(dataRoot, { afterSend() { sent.resolve(); return release.promise; } });
const audio = audioFlowFixture(), video = videoFlowFixture();
const draft = ({ modelRef }) => [{ model: modelRef, adapter: { id: 'draft' }, providerBinding: 'sha256:' + 'a'.repeat(64) }];
const ports = { ...images, resolveAudioCandidates: audio.resolveAudioCandidates, resolveVideoCandidates: video.resolveVideoCandidates,
  resolveMusicCandidates: draft, resolveVisionCandidates: draft };
const app = createApplicationRuntime({ dataRoot, ...ports, scheduling: {
  schemaVersion: 1, requestsPerSecond: 100, remoteLimit: 4, queueTimeoutMs: 3000
} });
const runner = createOperationRunner({ dataRoot, application: app, ...ports });
const request = run => ({ key: randomUUID(), runId: run.id, expectedRunRevision: run.revision });
const cancel = id => app.execute('operation.transition', { id, state: 'canceled', expectedRevision: 1 });
const create = async (name, value) => (await app.execute(name, { key: randomUUID(), value })).flow.run;
function snapshot() {
  return fs.readdirSync(dataRoot, { recursive: true, withFileTypes: true }).filter(item => item.isFile()).map(item => {
    const file = path.join(item.parentPath, item.name);
    return [file, fs.statSync(file).mtimeMs, fs.readFileSync(file)];
  }).sort(([a], [b]) => a.localeCompare(b));
}
try {
  await app.execute('flow.init', {});
  const marker = (await app.execute('execution.init', { vision: true })).root;
  const source = (await app.execute('artifact.import', { image_bytes: FLOW_SOURCE })).artifact;
  const image = await create('creation.generate', { modelRef: FLOW_MODEL, prompt: 'scheduled' });
  const runs = [
    await create('creation.video', { modelRef: VIDEO_MODEL, prompt: 'video' }),
    await create('creation.speech', { modelRef: SPEECH_MODEL, text: 'audio', voice: 'Cherry' }),
    await create('creation.music', { modelRef: 'draft::music', prompt: 'music' }),
    await create('creation.vision', { modelRef: 'draft::vision', sourceArtifactId: source.id, question: 'Describe' })
  ];
  const plugin = await app.transaction(runtime => runtime.run('execute', () => acceptPluginOperation(
    dataRoot, marker, operationId(marker, randomUUID()), {
      operationId: 'fixture.history.copy', input: { source: source.id }, sourceArtifactIds: [source.id], ownerInstanceId: randomUUID(),
      dependency: { contractVersion: 0, kind: 'operations', pluginId: 'fixture.history', pluginVersion: '1.0.0',
        contributionId: 'fixture.history.copy', contributionVersion: '1.0.0' }
    })));
  await cancel(plugin.id);
  await runner.start();
  const input = request(image);
  const running = await runner.submit(input);
  await sent.promise;
  // Keep one real writer lease parked in provider I/O while successive turns accept and cancel work.
  for (let round = 0; round < 4; round++) {
    for (const run of runs) {
      const queued = await app.execute('operation.accept', { ...request(run), ownerInstanceId: randomUUID() });
      await assert.rejects(runner.submit(request(run)),
        { code: 'IRIS_OPERATION_RUN_BUSY', operationId: queued.operation.id });
      await cancel(queued.operation.id);
    }
  }
  assert.equal((await runner.submit(input)).idempotentReplay, true);
  const before = snapshot();
  const page = await app.execute('operation.list', { limit: 30 });
  assert.equal(page.total, 18);
  assert.equal(page.operations.find(op => op.id === plugin.id).state, 'canceled');
  assert.equal(page.operations.find(op => op.id === running.operation.id).state, 'running');
  for (const run of runs) {
    const history = await app.execute('operation.list', { runId: run.id, limit: 2 });
    assert.equal(history.total, 4);
    assert.equal(history.operations.length, 2);
    assert(history.operations.every(op => op.runId === run.id && op.state === 'canceled'));
  }
  assert.deepEqual(snapshot(), before);
  release.resolve();
  await runner.idle();
  assert.equal(readOperation(dataRoot, running.operation.id).state, 'succeeded');
  assert.equal(images.calls.submit.length, 1);
  assert.equal(audio.calls.submit.length + video.calls.submit.length, 0);
  console.log('Mixed operation history: five recipes, plugin, scheduled writer turns, replay and read-only pagination passed');
} finally {
  release.resolve();
  await runner.dispose();
  await app.dispose();
}
