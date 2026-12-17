import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/dsh-iris.js', import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-cli-startup-'));
const entry = path.join(root, 'extension.mjs');
const events = path.join(root, 'events');
const policy = path.join(root, 'policy.json');

// Reject unrelated modules in the actual child process. No timing threshold or
// dependency on Node's human-readable module debug logs.
function run(args, status, forbidden = []) {
  const hook = `export async function resolve(specifier, context, next) {
    const result = await next(specifier, context);
    if (${JSON.stringify(forbidden)}.some(name => result.url.endsWith('/lib/' + name + '.js')))
      throw new Error('Unexpected CLI import: ' + result.url);
    return result;
  }`;
  const preload = "import {register} from 'node:module'; register(" +
    JSON.stringify('data:text/javascript,' + encodeURIComponent(hook)) + ');';
  const child = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(preload), cli, ...args],
    { encoding: 'utf8', env: { ...process.env, DSH_HOME: path.join(root, 'unused') } });
  assert.ifError(child.error);
  assert.equal(child.status, status, child.stderr);
  return child;
}

try {
  const local = ['local-api', 'doctor', 'plugin-launch', 'headless-vision', 'provider-extensions'];
  const help = run(['--help'], 0, local);
  assert.match(help.stdout, /^Usage:/);
  assert.equal(help.stderr, '');
  for (const args of [[], ['-h'], ['vision', 'look', '--help'], ['--provider-extension', entry, '--help']]) {
    const result = run(args, args.length ? 0 : 2, local);
    assert.equal(result.stdout, help.stdout);
    assert.equal(result.stderr, '');
  }
  for (const [args, message] of [
    [['--network-config', 'relative', '--provider-extension'], '--provider-extension 缺少入口路径'],
    [['--network-config', 'relative', '--help'], 'network-config 需要唯一、明确的绝对路径'],
    [['--scheduler-config', policy, '-h'], 'scheduler-config 首片仅用于 api/web serve；单次 CLI 和 DSH 独立路径保持原行为']
  ]) {
    const result = run(args, 2, local);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, 'IRIS_CLI_USAGE: ' + message + '\n\n' + help.stdout);
  }
  const serve = ['web', 'serve', '--scheduler-config', policy, '--help'];
  // Node 22.1 can print its JSON module warning before the CLI diagnostic.
  assert.match(run(serve, 1, local).stderr, /^IRIS_SCHEDULER_CONFIG_IO: /m);
  fs.writeFileSync(policy, '{"schemaVersion":1}', { mode: 0o600 });
  assert.equal(run(serve, 0, local).stdout, help.stdout);
  const presets = run(['mcp', 'presets'], 0, local).stdout;
  assert.equal(JSON.parse(presets).contractVersion, 0);
  const invalid = run(['vision', 'look', '--input', '{}'], 1,
    ['command-service', 'core-runtime', 'doctor', 'local-api', 'plugin-launch', 'chromium-browser']);
  assert.match(invalid.stderr, /^IRIS_COMMAND_INPUT_INVALID: /m);

  fs.writeFileSync(entry, `
    import fs from 'node:fs';
    const record = value => fs.appendFileSync(${JSON.stringify(events)}, value);
    export default function() {
      record('open ');
      return { contractVersion: 0, id: 'test.startup', version: '1.0.0', dispose() { record('close '); },
        protocols: [{ id: 'startup', label: 'Startup', capabilities: ['image-gen'], normalizeEndpoint() {}, createAdapter() {} }] };
    }
  `);
  const extension = ['--provider-extension', entry];
  assert.equal(run([...extension, 'mcp', 'presets'], 0).stdout, presets);
  assert.match(run([...extension, 'mcp', 'unknown'], 2).stderr, /^IRIS_CLI_USAGE: /m);
  assert.equal(fs.readFileSync(events, 'utf8'), 'open close open close ');
  assert(!fs.existsSync(path.join(root, 'unused')));
  console.log('PASS CLI lazy imports, global option order, help output and extension lifecycle');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
