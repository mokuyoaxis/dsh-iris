import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { useTempDshHome } from './test-env.js';

const { root } = useTempDshHome('iris-browser-startup');
const verifier = fileURLToPath(new URL('../scripts/verify-local-web-browser.mjs', import.meta.url));
async function verify(name, executable, { coldStart = false, portFile = false } = {}) {
  const out = path.join(root, name);
  const child = spawn(process.execPath, [verifier, '--browser-executable', executable, '--output', out,
    ...(coldStart ? ['--cold-start'] : []), '--no-sandbox', '--overview'],
    { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '', timedOut = false;
  child.stdout.on('data', bytes => { output += bytes; }); child.stderr.on('data', bytes => { output += bytes; });
  const deadline = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, 35000);
  try {
    const result = await new Promise((resolve, reject) => {
      child.once('error', reject); child.once('close', (code, signal) => resolve({ code, signal }));
    });
    assert.equal(timedOut, false, name + ': verifier failed to close\n' + output);
    assert.equal(result.code, 1, JSON.stringify(result) + '\n' + output);
    const report = JSON.parse(fs.readFileSync(path.join(out, 'report.json')));
    assert.equal(report.status, 'failed'); assert.equal(report.actualPaidCalls, 0);
    assert.equal(report.browserStartup.coldStart, coldStart);
    assert.equal(report.browserStartup.timeoutMs, coldStart ? 20000 : 12000);
    assert.equal(report.browserStartup.portFileExists, portFile);
    assert.equal(report.browserStartup.cdpReadyAfterMs, undefined);
    console.log(JSON.stringify({ case: name, startup: report.browserStartup, cleanup: report.browserCleanup, exit: report.browserExit }));
    return report;
  } finally { clearTimeout(deadline); }
}

// A real executable that rejects Chromium flags must be reported as an early
// process exit, before cleanup can obscure the original exit status.
const early = await verify('early-exit', process.execPath);
assert.equal(early.browserStartup.status, 'exited_before_ready');
assert.equal(early.browserStartup.stage, 'port_file');
assert.equal(typeof early.browserStartup.exitBeforeReady.code, 'number');
assert.notEqual(early.browserStartup.exitBeforeReady.code, 0);
assert.equal(early.browserStartup.process.exitCode, early.browserStartup.exitBeforeReady.code);
assert.equal(early.browserExit.code, early.browserStartup.exitBeforeReady.code);

if (process.platform !== 'win32') {
  const denied = path.join(root, 'non executable browser'); fs.writeFileSync(denied, 'fixture', { mode: 0o600 });
  const failed = await verify('spawn-error', denied);
  assert.equal(failed.browserStartup.status, 'spawn_failed'); assert.equal(failed.browserStartup.spawnError.code, 'EACCES');
  assert.equal(failed.browserStartup.stage, 'spawn');

  const hanging = path.join(root, 'hanging browser'); fs.writeFileSync(hanging, '#!/bin/sh\nexec sleep 25\n', { mode: 0o700 });
  const timeout = await verify('startup-timeout', hanging);
  assert.equal(timeout.browserStartup.status, 'timed_out');
  assert.equal(timeout.browserStartup.stage, 'port_file');
  assert.equal(timeout.browserStartup.firstStderrAfterMs, undefined);
  assert(timeout.browserStartup.elapsedMs >= 12000);
  assert.equal(timeout.browserStartup.process.exitCode, null); assert.equal(timeout.browserStartup.process.closed, false);
  assert.equal(timeout.browserStartup.exitBeforeReady, undefined);
  assert.equal(timeout.browserCleanup.before.exitCode, null); assert.equal(timeout.browserCleanup.before.closed, false);
  assert.deepEqual(timeout.browserCleanup.signalsRequested, ['SIGTERM']);
  assert.equal(timeout.browserExit.signal, 'SIGTERM', 'cleanup signals must not masquerade as an early startup exit');

  // Publish an empty file first, then a real loopback port. Neither one proves CDP readiness.
  const target = path.join(root, 'devtools-fixture.cjs');
  fs.writeFileSync(target, `#!/usr/bin/env node
const fs = require('node:fs'), http = require('node:http'), path = require('node:path');
const profile = process.argv.find(arg => arg.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
fs.mkdirSync(profile);
const file = path.join(profile, 'DevToolsActivePort');
console.error('[fixture:ERROR:dbus/bus.cc:405] PRIVATE_STDERR https://example.invalid/?token=PRIVATE_TOKEN');
fs.writeFileSync(file, '');
const server = http.createServer((req, res) => {
  if (profile.includes('target-denied')) res.writeHead(503).end();
  if (profile.includes('cdp-closed')) res.end(JSON.stringify({ webSocketDebuggerUrl: 'ws://127.0.0.1:' + server.address().port + '/page' }));
});
// Complete the handshake but disconnect on the first command, before giving any CDP reply.
server.on('upgrade', (request, socket) => {
  const accept = require('node:crypto').createHash('sha1')
    .update(request.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: ' + accept + '\\r\\n\\r\\n');
  socket.once('data', () => socket.destroy());
});
server.listen(0, '127.0.0.1', () => setTimeout(() => {
  fs.writeFileSync(file, server.address().port + '\\n/devtools/browser/fixture');
}, 400));
`, { mode: 0o700 });
  const deniedTarget = await verify('target-denied', target, { coldStart: true, portFile: true });
  const startup = deniedTarget.browserStartup;
  assert.equal(startup.status, 'connection_failed');
  assert.equal(startup.stage, 'target');
  assert.match(deniedTarget.failure, /DevTools target HTTP 503/);
  assert.equal(startup.firstStderrCategory, 'dbus');
  assert(startup.firstStderrAfterMs >= 0 && startup.firstStderrAfterMs <= startup.elapsedMs);
  assert(startup.portFileAfterMs >= 0 && startup.portFileAfterMs <= startup.portReadyAfterMs);
  assert.doesNotMatch(JSON.stringify(deniedTarget), /PRIVATE_STDERR|PRIVATE_TOKEN|example\.invalid/);
  const stalled = await verify('target-stalled', target, { portFile: true });
  assert.equal(stalled.browserStartup.status, 'timed_out');
  assert.equal(stalled.browserStartup.stage, 'target');
  assert.equal(stalled.browserStartup.targetAfterMs, undefined);
  assert.equal(stalled.browserExit.signal, 'SIGTERM');
  const disconnected = await verify('cdp-closed', target, { portFile: true });
  assert.equal(disconnected.browserStartup.status, 'connection_failed');
  assert.equal(disconnected.browserStartup.stage, 'cdp');
  assert(disconnected.browserStartup.webSocketAfterMs >= disconnected.browserStartup.targetAfterMs);
  assert.equal(disconnected.diagnosticError, undefined);
} else console.log('SKIP POSIX permission and shell timeout fixtures on Windows; early-exit verification still runs');
console.log('PASS Chromium startup diagnostics cover early exit, spawn failure, port and target timeouts, redaction and cleanup');
