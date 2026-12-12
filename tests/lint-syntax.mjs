import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { resolveLintConcurrency, runSyntaxChecks, startSyntaxCheck } from '../scripts/lint-syntax.mjs';
import { useTempDshHome } from './test-env.js';

const { root } = useTempDshHome('iris-lint-syntax');
const valid = path.join(root, 'valid module 中文.mjs'), marker = path.join(root, 'must-not-execute');
fs.writeFileSync(valid, `import fs from 'node:fs';fs.writeFileSync(${JSON.stringify(marker)},'executed');throw Error('must not execute');\n`);
const good = startSyntaxCheck(valid);
assert(Number.isInteger(good.pid)); assert.equal((await good.completion).status, 0);
assert.equal(fs.existsSync(marker), false, 'syntax checks must not execute module code');
const invalid = path.join(root, 'invalid.mjs'); fs.writeFileSync(invalid, 'export const broken = ;\n');
const bad = await startSyntaxCheck(invalid).completion;
assert.equal(bad.status, 1); assert.match(bad.stderr, /SyntaxError/); assert.equal(bad.timedOut, false);

let parentTimerRan = false, launch;
const timer = setTimeout(() => { parentTimerRan = true; }, 50);
const stalled = startSyntaxCheck(valid, { timeoutMs: 350, execute(program, args, options, done) {
  launch = { program, args, options };
  return execFile(program, ['--eval', 'setInterval(()=>{},1000)'], options, done);
} });
const timedOut = await stalled.completion; clearTimeout(timer);
assert.equal(parentTimerRan, true, 'waiting for the parser must not block lint timers');
assert.deepEqual(launch.args, ['--check', valid]); assert.equal(launch.options.shell, false);
assert.equal(timedOut.timedOut, true); assert.equal(timedOut.errorCode, 'ETIMEDOUT');
assert.equal(timedOut.signal, 'SIGKILL'); assert.equal(timedOut.status, null);
assert.throws(() => process.kill(stalled.pid, 0), { code: 'ESRCH' }, 'completion requires an OS-reaped child');

const missing = await startSyntaxCheck(valid, { execute(_program, _args, options, done) {
  return execFile(path.join(root, 'missing-node'), [], options, done);
} }).completion;
assert.equal(missing.errorCode, 'ENOENT'); assert.equal(missing.timedOut, false);
const overflow = await startSyntaxCheck(valid, { execute(program, _args, options, done) {
  return execFile(program, ['--eval', 'process.stdout.write("x".repeat(2*1024*1024))'], options, done);
} }).completion;
assert.equal(overflow.errorCode, 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'); assert.equal(overflow.timedOut, false);

// Bounded concurrency, deterministic ordering, and stop-scheduling on timeout.
assert.equal(resolveLintConcurrency({ IRIS_LINT_CONCURRENCY: '3' }), 3);
assert.equal(resolveLintConcurrency({ IRIS_LINT_CONCURRENCY: '8' }), 8);
const fallback = resolveLintConcurrency({ IRIS_LINT_CONCURRENCY: '0' });
assert(Number.isInteger(fallback) && fallback >= 1 && fallback <= 4);
assert.equal(resolveLintConcurrency({ IRIS_LINT_CONCURRENCY: '9' }), fallback);
assert.equal(resolveLintConcurrency({ IRIS_LINT_CONCURRENCY: 'invalid' }), fallback);

let active = 0, peakActive = 0;
const delays = [60, 10, 40, 5, 30, 15];
const batchFiles = delays.map((_, i) => `file-${i + 1}.mjs`);
const seenEvents = [];
const ordered = await runSyntaxChecks(batchFiles, {
  concurrency: 2,
  onStart({ sequence, file }) { seenEvents.push(`start:${sequence}:${file}`); },
  startCheck(file) {
    const idx = batchFiles.indexOf(file);
    active++;
    peakActive = Math.max(peakActive, active);
    return {
      pid: 1000 + idx,
      completion: new Promise(resolve => setTimeout(() => {
        active--;
        resolve({ pid: 1000 + idx, status: idx === 2 ? 1 : 0, signal: null, stdout: '', stderr: idx === 2 ? 'SyntaxError' : '', timedOut: false });
      }, delays[idx]))
    };
  }
});
assert.equal(peakActive, 2, 'worker pool must bound peak concurrency');
assert.deepEqual(ordered.map(r => r.sequence), [1, 2, 3, 4, 5, 6], 'results must retain original input order');
assert.deepEqual(ordered.map(r => r.status), [0, 0, 1, 0, 0, 0]);
assert.equal(seenEvents.length, 6);

let launchedOnTimeout = 0;
const stopped = await runSyntaxChecks(['a.mjs', 'b.mjs', 'c.mjs', 'd.mjs', 'e.mjs'], {
  concurrency: 2,
  startCheck(file) {
    launchedOnTimeout++;
    const isSlow = file === 'a.mjs';
    return {
      pid: 2000 + launchedOnTimeout,
      completion: new Promise(resolve => setTimeout(() => {
        resolve({ pid: 2000 + launchedOnTimeout, status: isSlow ? null : 0, signal: isSlow ? 'SIGKILL' : null,
          stdout: '', stderr: '', timedOut: isSlow, ...(isSlow ? { errorCode: 'ETIMEDOUT' } : {}) });
      }, isSlow ? 10 : 40))
    };
  }
});
assert.equal(launchedOnTimeout, 2, 'timeout must stop scheduling queued files');
assert.equal(stopped.length, 2);
assert.equal(stopped[0].timedOut, true);
assert.deepEqual(await runSyntaxChecks([], { concurrency: 4 }), []);

console.log('PASS async syntax checks: real Node parsing without execution, literal paths, syntax errors, responsive parent, bounded SIGKILL/OS close, startup failure, output limit and bounded concurrency');
