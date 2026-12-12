import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createApplicationRuntime } from '../lib/application-runtime.js';
import { listFlowRuns, prepareFlowCreation, readFlowRun, scanFlowRuns, updateFlowRun, validateFlowCreation } from '../lib/flow-store.js';
import { FLOW_MODEL, FLOW_SOURCE, imageFlowFixture } from './fixtures/image-flow-fixture.mjs';
import { useTempDshHome } from './test-env.js';

const { root } = useTempDshHome('iris-flow-store-cache');
const dataRoot = path.join(root, 'core');
const app = createApplicationRuntime({ dataRoot, ...imageFlowFixture(dataRoot) });

const snapshot = () => fs.readdirSync(dataRoot, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
  .map(entry => path.join(entry.parentPath, entry.name)).sort()
  .map(file => [file, crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')]);

try {
  await app.execute('flow.init', {});
  const { artifact: source } = await app.execute('artifact.import', { image_bytes: FLOW_SOURCE });
  const { run } = await app.execute('flow.create', { source_artifact_id: source.id, model_ref: FLOW_MODEL, prompt: 'cache test prompt' });
  await app.dispose();

  const beforeRead = snapshot();
  const firstList = listFlowRuns(dataRoot);
  const secondList = listFlowRuns(dataRoot);
  const direct = readFlowRun(dataRoot, run.id);
  const signal = new AbortController().signal;

  assert.equal(firstList.length, 1);
  assert.strictEqual(firstList[0], secondList[0], 'unchanged run file must reuse frozen cached record');
  assert.strictEqual(direct, firstList[0], 'readFlowRun and listFlowRuns share exact-content cache');
  assert.strictEqual((await scanFlowRuns(dataRoot, signal))[0], direct, 'HTTP scan reuses the same validated record');
  assert.strictEqual((await scanFlowRuns(dataRoot))[0], direct, 'scanFlowRuns also works when AbortSignal is omitted');
  assert.equal(Object.isFrozen(direct), true);
  assert.equal(Object.isFrozen(direct.input), true);
  assert.throws(() => { direct.input.prompt = 'mutated'; }, TypeError, 'cached record must be deeply frozen');
  assert.deepEqual(snapshot(), beforeRead, 'cache reads must never write to disk');

  // Legitimate update invalidates cached content immediately.
  const updated = updateFlowRun(dataRoot, direct, { edit: { taskId: direct.edit.taskId, claimed: true } });
  assert.equal(updated.revision, direct.revision + 1);
  const afterUpdate = readFlowRun(dataRoot, run.id);
  assert.equal(afterUpdate.revision, updated.revision);
  assert.equal(afterUpdate.edit.claimed, true);
  assert.notStrictEqual(afterUpdate, direct);

  // Same-inode, same-byte-length, same-mtime in-place tampering must NEVER hit stale cache!
  const runFile = path.join(dataRoot, 'flow-store', 'v0', 'runs', `${run.id}.json`);
  const origRaw = fs.readFileSync(runFile, 'utf8');
  const origStat = fs.lstatSync(runFile);
  const tampered = origRaw.replace(afterUpdate.inputDigest, afterUpdate.inputDigest.slice(0, -1) + (afterUpdate.inputDigest.endsWith('0') ? '1' : '0'));
  assert.equal(Buffer.byteLength(tampered, 'utf8'), Buffer.byteLength(origRaw, 'utf8'), 'tampered payload has identical byte size');
  fs.writeFileSync(runFile, tampered, 'utf8');
  fs.utimesSync(runFile, origStat.atime, origStat.mtime);
  assert.throws(() => readFlowRun(dataRoot, run.id), { code: 'IRIS_FLOW_RECORD_INVALID' }, 'same-mtime same-size tamper must fail validation');
  assert.throws(() => listFlowRuns(dataRoot), { code: 'IRIS_FLOW_RECORD_INVALID' }, 'listFlowRuns must also reject tampered record');
  await assert.rejects(scanFlowRuns(dataRoot, signal), { code: 'IRIS_FLOW_RECORD_INVALID' });

  // Restoring valid bytes recovers cleanly.
  fs.writeFileSync(runFile, origRaw, 'utf8');
  assert.equal(readFlowRun(dataRoot, run.id).id, run.id);

  // Replacing with a symlink must fail lstatSync security check even after warm cache.
  const outside = path.join(root, 'outside.json');
  fs.writeFileSync(outside, origRaw, 'utf8');
  fs.unlinkSync(runFile);
  fs.symlinkSync(outside, runFile);
  assert.throws(() => readFlowRun(dataRoot, run.id), { code: 'IRIS_FLOW_RECORD_INVALID' }, 'symlink swap must be rejected');
  await assert.rejects(scanFlowRuns(dataRoot, signal), { code: 'IRIS_FLOW_RECORD_INVALID' });

  // Deleting record immediately reflects ENOENT -> IRIS_FLOW_NOT_FOUND.
  fs.unlinkSync(runFile);
  assert.throws(() => readFlowRun(dataRoot, run.id), { code: 'IRIS_FLOW_NOT_FOUND' });
  assert.deepEqual(listFlowRuns(dataRoot), []);

  // Keep the scan small while exceeding the cache's text budget with valid JSON whitespace.
  for (let index = 0; index < 72; index++) {
    const record = validateFlowCreation(prepareFlowCreation({ source: run.source, input: run.input, providerBinding: run.providerBinding }));
    const file = path.join(path.dirname(runFile), record.id + '.json');
    fs.writeFileSync(file, JSON.stringify(record).padEnd(120 * 1024, ' '), { flag: 'wx', mode: 0o600 });
  }
  const controller = new AbortController();
  const interrupted = scanFlowRuns(dataRoot, controller.signal);
  controller.abort();
  await assert.rejects(interrupted, { name: 'AbortError' }, 'a batched scan yields before completing and can be cancelled');
  const largeList = await scanFlowRuns(dataRoot, signal);
  const repeated = await scanFlowRuns(dataRoot, signal);
  assert.equal(largeList.length, 72);
  assert.equal(repeated.length, 72);
  const cachedById = new Map(largeList.map(record => [record.id, record]));
  const reused = repeated.filter(record => cachedById.get(record.id) === record).length;
  assert(reused > 0 && reused < 72, 'over-budget scans keep existing hits and leave some records uncached');

  console.log('PASS flow-store read cache: zero-write exact-content reuse, mutation detection, deletion, batched cancellation and bounded cache admission');
} finally {
  await app.dispose();
}
