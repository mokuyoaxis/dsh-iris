import { execFile } from 'node:child_process';
import os from 'node:os';

// Keep lint responsive while Node parses one file. The outer test deadline is unchanged.
export function startSyntaxCheck(file, { timeoutMs = 30000, execute = execFile } = {}) {
  let child;
  const completion = new Promise(resolve => {
    child = execute(process.execPath, ['--check', file], {
      encoding: 'utf8', shell: false, windowsHide: true,
      timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024
    }, (error, stdout, stderr) => {
      const timedOut = Boolean(error?.killed && error.signal === 'SIGKILL' && error.code === null);
      resolve({ pid: child.pid, status: error ? typeof error.code === 'number' ? error.code : null : 0,
        signal: error?.signal ?? null, stdout, stderr, timedOut,
        ...(error ? { message: error.message } : {}),
        ...(timedOut ? { errorCode: 'ETIMEDOUT' } : typeof error?.code === 'string' ? { errorCode: error.code } : {}) });
    });
  });
  return { pid: child.pid, completion };
}

export function resolveLintConcurrency(env = process.env) {
  const raw = env?.IRIS_LINT_CONCURRENCY;
  if (raw !== undefined && raw !== '') {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 8) return parsed;
  }
  const available = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  return Math.min(4, Math.max(1, available || 1));
}

export async function runSyntaxChecks(files, {
  concurrency = resolveLintConcurrency(),
  timeoutMs = 30000,
  startCheck = startSyntaxCheck,
  onStart, onSpawned, onEnd
} = {}) {
  if (!files.length) return [];
  const results = new Array(files.length);
  let nextIndex = 0;
  let stopScheduling = false;

  async function worker() {
    while (!stopScheduling) {
      const index = nextIndex++;
      if (index >= files.length) return;
      const file = files[index];
      const sequence = index + 1;
      const before = performance.now();
      onStart?.({ index, sequence, file });
      const check = startCheck(file, { timeoutMs });
      onSpawned?.({ index, sequence, file, childPid: check.pid, timeoutMs });
      const result = await check.completion;
      const durationMs = Math.round(performance.now() - before);
      results[index] = { file, sequence, durationMs, ...result };
      onEnd?.({ index, sequence, file, durationMs, result });
      if (result.timedOut) stopScheduling = true;
    }
  }

  const workers = Math.min(Math.max(1, Math.trunc(concurrency)), files.length);
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return results.filter(Boolean);
}
