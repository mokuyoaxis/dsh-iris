import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createApplicationRuntime } from '../lib/application-runtime.js';
import { createConnectionPair, readConnectionGrants } from '../lib/core-connections.js';
import { createLocalReadApi } from '../lib/local-api.js';
import { PROMPT_TEXT_PATH, PROMPT_TEXT_JSON_BYTES } from '../lib/workbench-prompt-text.js';
import { useTempDshHome } from './test-env.js';
import { imageFlowFixture } from './fixtures/image-flow-fixture.mjs';

const { root } = useTempDshHome('iris-workbench-prompt-text');
const dataRoot = path.join(root, 'core'), promptTextConfigPath = path.join(root, 'prompt-text.json');
const networkConfigPath = path.join(root, 'network.json');
const app = createApplicationRuntime({ dataRoot }), apis = [];
const key = 'synthetic-text-key';
process.env.IRIS_TEST_TEXT_KEY = key;
const requests = [];
const frame = value => 'data: ' + JSON.stringify(value) + '\n\n';
const completion = (content, finish_reason = 'stop') => frame({ choices: [{ delta: { content }, finish_reason }] }) + 'data: [DONE]\n\n';
const upstream = http.createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const userMessage = body.messages.at(-1).content;
  const item = { url: request.url, authorization: request.headers.authorization, body, closed: false };
  requests.push(item);
  response.on('close', () => { item.closed = true; });
  if (userMessage.includes('upstream rejected')) {
    response.writeHead(403, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: key }));
    return;
  }
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  if (userMessage.includes('hold response')) {
    response.flushHeaders();
    return;
  }
  if (userMessage.includes('truncated')) response.end(completion('partial rewrite', 'length'));
  else if (userMessage.includes('tool call')) response.end(frame({ choices: [{ delta: { tool_calls: [] }, finish_reason: 'tool_calls' }] }));
  else if (body.messages[0].content.includes('本次输出协议：可选补充建议')) {
    response.end(completion(JSON.stringify({ suggestions: [{ label: '取景', text: '使用低机位取景', kind: 'direction', effect: '突出花瓣' }], questions: [] })));
  } else response.end(completion('A single red flower. ' + key));
});
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
const config = { version: 1, protocol: 'openai-chat-completions', auth: 'bearer', apiKeyEnv: 'IRIS_TEST_TEXT_KEY', model: 'fixture/model' };
const start = async options => {
  const api = createLocalReadApi({ dataRoot, serveWorkbench: true, ...options });
  apis.push(api);
  return { api, ...await api.start() };
};
const rewrite = { text: 'A red flower', target: 'image', editing: 'rewrite' };
async function read(session, route, options = {}) {
  const response = await fetch(session.origin + route, { signal: AbortSignal.timeout(8000), ...options,
    headers: { Authorization: 'Bearer ' + session.accessToken, ...options.headers } });
  return { status: response.status, body: await response.json() };
}
const optimize = (session, input = rewrite, options = {}) => read(session, PROMPT_TEXT_PATH, {
  ...options, method: 'POST', body: JSON.stringify(input), headers: { 'Content-Type': 'application/json', ...options.headers }
});
async function waitFor(condition) {
  const timeout = AbortSignal.timeout(7500);
  while (!condition()) await delay(20, undefined, { signal: timeout });
}
const tree = () => Object.fromEntries(fs.readdirSync(dataRoot, { recursive: true, withFileTypes: true })
  .filter(item => item.isFile()).map(item => [path.join(item.parentPath, item.name),
    crypto.createHash('sha256').update(fs.readFileSync(path.join(item.parentPath, item.name))).digest('hex')]));

try {
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  config.baseUrl = 'http://127.0.0.1:' + upstream.address().port + '/v1';
  write(promptTextConfigPath, config);
  await app.execute('flow.init', {});
  await app.execute('execution.init', { imageGeneration: true });
  await app.dispose();

  const pair = createConnectionPair({ dataRoot, directory: path.join(root, 'grant'), origin: 'http://127.0.0.1:1',
    label: 'Text boundary', harnessKind: 'generic', scopes: ['read', 'create', 'execute'], capabilities: ['image-edit'] });
  for (const options of [{ allowLocalWrites: true }, { promptTextConfigPath }, { promptTextConfigPath, allowSelection: true }]) {
    const session = await start(options);
    assert.equal((await read(session, '/api/v0/session')).body.promptText, undefined);
    assert.equal((await optimize(session)).status, 403);
    await session.api.dispose();
  }
  const stoppedTree = tree();
  const session = await start({ promptTextConfigPath, allowExecution: true, executionPorts: imageFlowFixture(dataRoot),
    allowMcp: true, connectionsFile: pair.serverFile });
  const grant = readConnectionGrants(pair.serverFile)[0];
  const runtimeInstanceId = crypto.randomUUID();
  const scoped = { Authorization: 'Bearer ' + grant.accessToken, 'Iris-Connection-Id': grant.connectionId, 'Iris-Runtime-Id': runtimeInstanceId };
  const handshaken = await read(session, '/api/v0/connections/' + grant.connectionId + '/handshake', { method: 'POST',
    headers: { ...scoped, 'Content-Type': 'application/json' },
    body: JSON.stringify({ contractVersion: 0, adapterId: pair.adapterId, harnessKind: pair.harnessKind, runtimeInstanceId,
      harnessVersion: '1.0.0', requestedScopes: ['read', 'create', 'execute'], requestedCapabilities: ['image-edit'] }) });
  assert.equal(handshaken.status, 200, JSON.stringify(handshaken.body));
  const scopedSession = await read(session, '/api/v0/session', { headers: scoped });
  assert.equal(scopedSession.status, 200);
  assert.equal(scopedSession.body.promptText, undefined);
  const denied = await optimize(session, rewrite, { headers: scoped });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, 'IRIS_PROMPT_TEXT_DENIED');
  const info = await read(session, '/api/v0/session');
  assert.deepEqual(info.body.promptText, { enabled: true, credentialStatus: 'ready', model: config.model,
    editing: ['rewrite', 'suggestions'], suggestionFormat: 'directions-v1' });
  for (const privateValue of [config.baseUrl, config.apiKeyEnv, key]) assert(!JSON.stringify(info.body).includes(privateValue));
  for (const input of [{ ...rewrite, model: 'override' }, { ...rewrite, target: 'video' }, { ...rewrite, editing: 'local-format' },
    { ...rewrite, text: '' }, { ...rewrite, editing: 'suggestions', rules: [{}] }]) {
    assert.equal((await optimize(session, input)).status, 400);
  }
  assert.equal((await optimize(session, { ...rewrite, text: 'a'.repeat(PROMPT_TEXT_JSON_BYTES) })).status, 413);
  delete process.env.IRIS_TEST_TEXT_KEY;
  assert.equal((await read(session, '/api/v0/session')).body.promptText.credentialStatus, 'missing');
  assert.equal((await optimize(session)).body.error.code, 'IRIS_PROVIDER_CREDENTIAL_UNAVAILABLE');
  process.env.IRIS_TEST_TEXT_KEY = key;
  assert.equal(requests.length, 0);

  const runningTree = tree();
  const rewritten = await optimize(session, { ...rewrite, rules: [{ id: 'prefix', label: '前缀', kind: 'output', position: 'prefix', text: 'Postcard' }] });
  assert.deepEqual(rewritten, { status: 200, body: { contractVersion: 0, optimized: 'Postcard\n\nA single red flower. [redacted]',
    assembly: { prefix: 'Postcard', suffix: '' } } });
  assert.equal(requests.length, 1);
  const suggested = await optimize(session, { text: '仅改变机位', target: 'image-edit', editing: 'suggestions' });
  assert.deepEqual(suggested, { status: 200, body: { contractVersion: 0,
    suggestions: [{ id: 'suggestion-1', label: '取景', text: '使用低机位取景', kind: 'direction', effect: '突出花瓣' }], questions: [] } });
  assert.equal(requests.length, 2);
  for (const item of requests) {
    assert.equal(item.url, '/v1/chat/completions');
    assert.equal(item.authorization, 'Bearer ' + key);
    assert.equal(item.body.model, config.model);
    assert.equal(item.body.stream, true);
    assert.equal(typeof item.body.messages[1].content, 'string');
    assert.equal(item.body.tools, undefined);
  }
  assert(!JSON.stringify(requests[0].body.messages).includes('Postcard'));
  for (const [text, code] of [['truncated', 'IRIS_MODEL_OUTPUT_LIMIT'], ['tool call', 'IRIS_MODEL_UNEXPECTED_TOOL'], ['upstream rejected', 'IRIS_MODEL_AUTH_FAILED']]) {
    const rejected = await optimize(session, { ...rewrite, text });
    assert.equal(rejected.status, 502);
    assert.equal(rejected.body.error.code, code);
    assert(!JSON.stringify(rejected.body).includes(key));
  }
  assert.equal(requests.length, 5);
  assert.deepEqual(tree(), runningTree);

  const held = [new AbortController(), new AbortController()];
  const pending = held.map((controller, index) => optimize(session, { ...rewrite, text: 'hold response ' + index }, { signal: controller.signal })
    .catch(error => error.name));
  await waitFor(() => requests.length === 7);
  assert.equal((await optimize(session)).status, 429);
  assert.equal(requests.length, 7);
  held[0].abort();
  assert.equal(await pending[0], 'AbortError');
  await waitFor(() => requests[5].closed && !requests[6].closed || requests[6].closed && !requests[5].closed);
  assert.equal((await optimize(session)).status, 200);
  assert.deepEqual(tree(), runningTree);
  await session.api.dispose();
  await waitFor(() => requests[5].closed && requests[6].closed);
  assert.equal(typeof await pending[1], 'string');
  assert.deepEqual(tree(), stoppedTree);

  const configId = crypto.randomUUID();
  write(promptTextConfigPath, { ...config, configId, networkPoolId: 'text' });
  const cases = [
    [undefined, 'IRIS_NETWORK_CONTEXT_REQUIRED'],
    [{ configId: crypto.randomUUID(), pools: [] }, 'IRIS_NETWORK_CONFIG_MISMATCH'],
    [{ pools: [{ id: 'text', mode: 'fixed', enabled: false, candidates: [{ kind: 'direct' }] }] }, 'IRIS_NETWORK_POOL_UNAVAILABLE'],
    [{ pools: [{ id: 'text', mode: 'fixed', candidates: [] }] }, 'IRIS_NETWORK_POOL_UNAVAILABLE'],
    [{ nodes: [{ id: 'disabled', protocol: 'http', host: '127.0.0.1', port: 1, enabled: false }],
      pools: [{ id: 'text', mode: 'fixed', candidates: [{ kind: 'node', nodeId: 'disabled' }] }] }, 'IRIS_NETWORK_POOL_EXHAUSTED'],
    [{ pools: [{ id: 'text', mode: 'fixed', candidates: [{ kind: 'direct' }] }] }, null]
  ];
  for (const [network, code] of cases) {
    if (network) write(networkConfigPath, { schemaVersion: 2, configId, generation: 1, nodes: [], bindings: [], ...network });
    const routed = await start({ promptTextConfigPath, allowLocalWrites: true, ...(network && { networkConfigPath }) });
    const count = requests.length;
    const result = await optimize(routed);
    assert.equal(result.status, code ? 409 : 200, JSON.stringify(result.body));
    assert.equal(result.body.error?.code, code ?? undefined);
    assert.equal(requests.length, count + (code ? 0 : 1));
    await routed.api.dispose();
  }
  console.log('PASS Core Web text prompt opt-in, scoped authorization, single dispatch, SSE termination, secret handling, disconnect, admission and explicit network routing');
} finally {
  for (const api of apis) await api.dispose();
  await app.dispose();
  upstream.closeAllConnections();
  await new Promise(resolve => upstream.close(resolve));
}
