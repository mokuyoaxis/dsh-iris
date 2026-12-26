import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FLOW_MODEL, FLOW_SOURCE, FLOW_RESULT, imageFlowFixture } from './fixtures/image-flow-fixture.mjs';
import { SPEECH_MODEL, audioFlowFixture } from './fixtures/audio-flow-fixture.mjs';
import { VIDEO_MODEL, videoFlowFixture } from './fixtures/video-flow-fixture.mjs';
import { useTempDshHome } from './test-env.js';

const { root: temp } = useTempDshHome('iris-upgrade-0310');
const root = path.join(temp, 'workspace');
fs.mkdirSync(root);
const dataRoot = path.join(root, 'core');
const repo = fileURLToPath(new URL('../', import.meta.url));
const old = path.dirname(fileURLToPath(import.meta.resolve('iris-0310/package.json')));
const ga = path.join(temp, 'ga');
const pkg = dir => JSON.parse(fs.readFileSync(path.join(dir, 'package.json')));
assert.equal(pkg(old).version, '0.3.10');
fs.cpSync(path.join(repo, 'lib'), path.join(ga, 'lib'), { recursive: true, filter: file => path.basename(file) !== 'web' });
fs.writeFileSync(path.join(ga, 'package.json'), JSON.stringify({ ...pkg(repo), version: '0.4.0' }));
fs.symlinkSync(path.join(repo, 'node_modules'), path.join(ga, 'node_modules'), 'junction');
const load = (dir, name) => import(pathToFileURL(path.join(dir, 'lib', name + '.js')));
const config = path.join(root, 'providers.json');
const tools = ['iris_core_runs'];
const ports = { ...imageFlowFixture(dataRoot), resolveAudioCandidates: audioFlowFixture().resolveAudioCandidates,
  resolveVideoCandidates: videoFlowFixture().resolveVideoCandidates,
  resolveMusicCandidates: ({ modelRef }) => [{ model: modelRef, adapter: { id: 'draft' }, providerBinding: 'sha256:' + 'a'.repeat(64) }] };

function snapshot() {
  return Object.fromEntries(fs.readdirSync(root, { recursive: true, withFileTypes: true })
    .map(entry => {
      const file = path.join(entry.parentPath, entry.name);
      return [path.relative(root, file), [fs.statSync(file, { bigint: true }).mtimeNs,
        entry.isFile() ? createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null]];
    }));
}

async function seed() {
  const { createApplicationRuntime } = await load(old, 'application-runtime');
  const app = createApplicationRuntime({ dataRoot, ...ports });
  const task = await load(old, 'core-tasks');
  const { operationId } = await load(old, 'operation-store');
  const { acceptPluginOperation } = await load(old, 'plugin-operation-store');
  const maintenance = await load(old, 'core-maintenance');
  const { createConnectionPair } = await load(old, 'core-connections');
  try {
    await app.execute('flow.init', {});
    const marker = (await app.execute('execution.init', { vision: true })).root;
    const source = (await app.execute('artifact.import', { image_bytes: FLOW_SOURCE })).artifact;
    const retired = (await app.execute('artifact.import', { image_bytes: FLOW_RESULT })).artifact;
    const crop = (await app.execute('crop', { artifact_id: source.id, left: 1, top: 1, width: 12, height: 12 })).artifact;
    const runs = [];
    for (const [kind, value] of [
      ['generate', { modelRef: FLOW_MODEL, prompt: 'image' }],
      ['speech', { modelRef: SPEECH_MODEL, voice: 'Cherry', text: 'audio' }],
      ['video', { modelRef: VIDEO_MODEL, prompt: 'video' }],
      ['music', { modelRef: 'draft::music', prompt: 'music' }]
    ]) runs.push((await app.execute('creation.' + kind, { key: randomUUID(), value })).flow.run);
    const request = { runId: runs[0].id, expectedRunRevision: runs[0].revision, ownerInstanceId: randomUUID(), key: randomUUID() };
    const builtin = (await app.execute('operation.accept', request)).operation;
    const write = fn => app.transaction(runtime => runtime.run('execute', fn));
    const plugin = await write(() => acceptPluginOperation(dataRoot, marker, operationId(marker, randomUUID()), {
      operationId: 'fixture.history.copy', input: { source: source.id }, sourceArtifactIds: [source.id], ownerInstanceId: randomUUID(),
      dependency: { contractVersion: 0, kind: 'operations', pluginId: 'fixture.history', pluginVersion: '1.0.0',
        contributionId: 'fixture.history.copy', contributionVersion: '1.0.0' }
    }));
    for (const { id } of [builtin, plugin]) await app.execute('operation.transition', { id, state: 'canceled', expectedRevision: 1 });
    const tasks = await write(() => ['unknown', 'accepted', 'not_accepted', 'completed', 'delivery-failed'].map(kind => {
      const { id } = task.createCoreTask(dataRoot, { capability: 'image' });
      const attempt = task.beginCoreAttempt(dataRoot, id, { providerId: 'fake', model: 'fake::image', providerBinding: 'sha256:' + 'a'.repeat(64) });
      const acceptance = ['unknown', 'not_accepted'].includes(kind) ? kind : 'accepted';
      task.recordCoreAttemptResult(dataRoot, id, { ...attempt, acceptance,
        resultKind: kind === 'delivery-failed' ? 'completed' : kind === 'unknown' ? 'acceptance_unknown' : kind,
        ...(kind === 'accepted' ? { remoteTaskId: 'remote-original' } : {}) });
      if (kind === 'not_accepted') task.finalizeCoreNoAcceptance(dataRoot, id, Error('rejected'));
      if (kind === 'completed') {
        task.beginCoreDelivery(dataRoot, id);
        task.completeCoreDelivery(dataRoot, id, [source.id]);
      }
      if (kind === 'delivery-failed') task.failCoreDelivery(dataRoot, id, Error('offline'));
      return task.inspectCoreTask(dataRoot, id);
    }));
    await write(() => maintenance.quarantineCoreFiles(dataRoot, maintenance.planCoreDeletion(dataRoot, { artifact_ids: [retired.id] })));
    const pairs = ['generic', 'dsh'].map(harnessKind => createConnectionPair({
      dataRoot, harnessKind, directory: path.join(root, harnessKind), origin: 'http://127.0.0.1:3182',
      label: 'Reader', tools, capabilities: ['image-edit']
    }));
    fs.writeFileSync(config, JSON.stringify({ schemaVersion: 1, providers: [{ id: 'test', name: 'Test', enabled: true,
      baseUrl: 'http://127.0.0.1:3182/v1', mediaProtocol: 'openai-chat-images', models: [{ id: 'sample', capabilities: ['image-gen'] }] }],
      assignments: { 'image-gen': { mode: 'manual', models: ['test::sample'] } } }), { mode: 0o600 });
    return { runs, tasks, source, crop, pairs, operations: [builtin, plugin], trash: maintenance.inspectCoreTransactions(dataRoot) };
  } finally { await app.dispose(); }
}

const history = await seed();
assert.equal(history.trash.length, 1);
assert.ok(history.tasks.every(task => task.semanticsVersion === 2));
assert.deepEqual(history.tasks.map(task => task.outcome), ['unknown', 'none', 'failed', 'succeeded', 'succeeded']);
assert.equal(history.tasks[4].deliveryState, 'failed');
async function verify(dir, added) {
  const before = snapshot();
  const { createApplicationRuntime } = await load(dir, 'application-runtime');
  const { inspectArtifactLineage } = await load(dir, 'core-lineage');
  const { inspectCoreTransactions } = await load(dir, 'core-maintenance');
  const { readConnectionGrants, createConnectionRegistry } = await load(dir, 'core-connections');
  const { loadProviderCatalog } = await load(dir, 'provider-catalog');
  const { assertPluginCompatibility, comparePluginVersions } = await load(dir, 'plugin-contract');
  const version = pkg(dir).version;
  const check = maxExclusive => assertPluginCompatibility({ id: 'fixture.copy', compatibility: { min: '0.3.0', maxExclusive } }, version);
  check('0.5.0');
  if (comparePluginVersions(version, '0.4.0') < 0) check('0.4.0');
  else assert.throws(() => check('0.4.0'), { code: 'IRIS_PLUGIN_INCOMPATIBLE' });
  const app = createApplicationRuntime({ dataRoot });
  try {
    for (const run of history.runs) assert.deepEqual((await app.execute('flow.inspect', { run_id: run.id })).run, run);
    for (const task of history.tasks) assert.deepEqual((await app.execute('task.inspect', { task_id: task.id })).task, task);
    for (const op of history.operations) assert.equal((await app.execute('operation.inspect', { id: op.id })).operation.state, 'canceled');
    for (const artifact of [history.source, history.crop, ...added]) {
      assert.equal((await app.execute('artifact.inspect', { artifact_id: artifact.id })).artifact.id, artifact.id);
    }
    assert.equal(inspectArtifactLineage(dataRoot, history.crop.id).parents[0].artifactId, history.source.id);
    assert.deepEqual(inspectCoreTransactions(dataRoot), history.trash);
    assert.deepEqual(loadProviderCatalog(config).assignments['image-gen'].models, ['test::sample']);
    const grants = history.pairs.flatMap(pair => readConnectionGrants(pair.serverFile));
    const registry = createConnectionRegistry(grants, ['read']);
    for (const { connectionId, adapterId, harnessKind } of history.pairs) {
      const runtimeInstanceId = randomUUID();
      const { instance } = registry.handshake(connectionId, { contractVersion: 0, adapterId, harnessKind, runtimeInstanceId,
        harnessVersion: 'fixture', requestedScopes: ['read'] });
      assert.deepEqual(instance.tools, tools);
      assert.deepEqual(instance.capabilities, ['image-edit']);
      registry.authorize(connectionId, runtimeInstanceId, 'read', tools[0]);
      assert.throws(() => registry.authorize(connectionId, runtimeInstanceId, 'read', 'iris_core_select_run'), { code: 'IRIS_CONNECTION_CAPABILITY_DENIED' });
      const other = history.pairs.find(pair => pair.connectionId !== connectionId);
      assert.throws(() => registry.authorize(other.connectionId, runtimeInstanceId, 'read'), { code: 'IRIS_CONNECTION_HANDSHAKE_REQUIRED' });
    }
  } finally { await app.dispose(); }
  assert.deepEqual(snapshot(), before);
}

const before = snapshot();
await verify(repo, []);
await verify(ga, []);
const { createApplicationRuntime } = await load(ga, 'application-runtime');
const writer = createApplicationRuntime({ dataRoot });
const added = [];
try { added.push((await writer.execute('artifact.import', { image_bytes: FLOW_RESULT })).artifact); }
finally { await writer.dispose(); }
const after = snapshot();
// Adding an artifact updates its index and parent directories, never historical files.
for (const [file, values] of Object.entries(before)) {
  if (values[1] && file !== path.join('core', 'artifact-store', 'v0', 'index.json')) assert.deepEqual(after[file], values, file);
}
await verify(old, added);
console.log('0.3.10 → current → simulated 0.4.0 → 0.3.10 mixed history and grants passed');
