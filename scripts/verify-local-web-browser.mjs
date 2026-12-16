/** Real Chromium + real local HTTP/Core, with controlled Provider fixtures only. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createApplicationRuntime } from '../lib/application-runtime.js';
import { createLocalReadApi, writeLocalApiTokenFile } from '../lib/local-api.js';
import { FLOW_MODEL, FLOW_SOURCE, FLOW_RESULT, imageFlowFixture, readFlowEvents } from '../tests/fixtures/image-flow-fixture.mjs';
import { httpMcpClient } from '../tests/fixtures/mcp-http-client.mjs';
import { verifyWebRecoveryBrowser } from '../tests/fixtures/web-recovery-browser-probe.mjs';
import { verifyWebCreationBrowser } from '../tests/fixtures/web-creation-browser-probe.mjs';
import { verifyWebModeBrowser } from '../tests/fixtures/web-mode-browser-probe.mjs';
import { verifyPanelC3Browser } from '../tests/fixtures/panel-c3-browser-probe.mjs';
import { verifyImageGenerationBrowser } from '../tests/fixtures/image-generation-browser-probe.mjs';
import { verifyCoreComfyBrowser } from '../tests/fixtures/core-comfyui-browser-probe.mjs';
import { verifyPanelFeedbackBrowser } from '../tests/fixtures/panel-feedback-browser-probe.mjs';
import { verifyWebLoginBrowser } from '../tests/fixtures/web-login-browser-probe.mjs';
import { verifyVideoBrowser } from '../tests/fixtures/video-browser-probe.mjs';
import { verifyAudioBrowser } from '../tests/fixtures/audio-browser-probe.mjs';
import { verifyVisionBrowser } from '../tests/fixtures/vision-browser-probe.mjs';
import { verifyLocateBrowser } from '../tests/fixtures/locate-browser-probe.mjs';
import { verifySummaryBrowser } from '../tests/fixtures/summary-browser-probe.mjs';
import { verifyOverviewBrowser } from '../tests/fixtures/workbench-overview-browser-probe.mjs';
import { verifyCapabilityCatalogBrowser } from '../tests/fixtures/capability-catalog-browser-probe.mjs';
import { verifyMcpOnboardingBrowser } from '../tests/fixtures/mcp-onboarding-browser-probe.mjs';
import { verifyPluginPanelBrowser } from '../tests/fixtures/plugin-panel-browser-probe.mjs';
import { verifyPluginBusinessBrowser } from '../tests/fixtures/plugin-business-browser-probe.mjs';
import { verifyWorkbenchPasswordBrowser } from '../tests/fixtures/workbench-password-browser-probe.mjs';
import { verifyProviderWorkbenchBrowser } from '../tests/fixtures/provider-workbench-browser-probe.mjs';
import { verifyProviderCredentialsBrowser } from '../tests/fixtures/provider-credentials-browser-probe.mjs';
import { verifyPluginStatusBrowser } from '../tests/fixtures/plugin-status-browser-probe.mjs';
import { verifyPluginStarterBrowser } from '../tests/fixtures/plugin-starter-browser-probe.mjs';
import { verifyNetworkBrowser } from '../tests/fixtures/network-browser-probe.mjs';
import { verifySchedulingBrowser } from '../tests/fixtures/scheduling-browser-probe.mjs';
import { verifyLocalToolsBrowser } from '../tests/fixtures/local-tools-browser-probe.mjs';
import { verifyV033Browser } from '../tests/fixtures/v033-browser-probe.mjs';

const args = process.argv.slice(2);
const coldStart = args[4] === '--cold-start';
if (coldStart) args.splice(4, 1);
const visionMode = args.slice(4).find(flag => ['--vision', '--locate', '--summarize'].includes(flag));
if (visionMode) {
  assert(args.slice(4).every(flag => ['--no-sandbox', visionMode].includes(flag)) && new Set(args.slice(4)).size === args.slice(4).length,
    visionMode + ' runs only its focused scenarios');
  args.splice(args.indexOf(visionMode), 1);
}
const localTools = args.includes('--local-tools');
if (localTools) {
  assert(args.slice(4).every(flag => ['--no-sandbox', '--local-tools'].includes(flag)) && new Set(args.slice(4)).size === args.slice(4).length,
    '--local-tools runs only its focused scenarios');
  args.splice(args.indexOf('--local-tools'), 1);
}
const v033Mode = args.includes('--v033');
if (v033Mode) {
  assert(args.slice(4).every(flag => ['--no-sandbox', '--v033'].includes(flag)) && new Set(args.slice(4)).size === args.slice(4).length,
    '--v033 runs only its focused scenarios');
  args.splice(args.indexOf('--v033'), 1);
}
const schedulingWorkbench = args.includes('--scheduling');
if (schedulingWorkbench) {
  assert(args.slice(4).every(flag => ['--no-sandbox', '--scheduling'].includes(flag)) && new Set(args.slice(4)).size === args.slice(4).length,
    '--scheduling runs only its focused scenarios');
  args.splice(args.indexOf('--scheduling'), 1);
}
const networkWorkbench = args.includes('--network');
assert(args.length >= 4 && args.slice(4).every(flag => ['--no-sandbox', '--execution-root', '--connection-management', '--allow-selection', '--recovery', '--creation', '--mode-closure', '--panel-c3', '--image-generation', '--comfyui', '--panel-feedback', '--login', '--password-login', '--provider-workbench', '--video', '--audio', '--overview', '--capability-catalog', '--mcp-onboarding', '--plugin-panel', '--plugin-business', '--plugin-status', '--plugin-starter', '--provider-credentials', '--network'].includes(flag)) && new Set(args.slice(4)).size === args.slice(4).length,
  'Usage: --browser-executable <absolute-path> --output <new-absolute-directory> [--no-sandbox] [--execution-root] [--connection-management] [--allow-selection] [--recovery] [--creation] [--mode-closure|--panel-c3|--image-generation|--comfyui|--panel-feedback|--login|--password-login|--provider-workbench|--video|--audio|--vision|--locate|--summarize|--overview|--capability-catalog|--mcp-onboarding|--plugin-panel|--plugin-business|--plugin-status|--plugin-starter|--provider-credentials]');
const webLogin = args.includes('--login');
const passwordLogin = args.includes('--password-login');
const providerWorkbench = args.includes('--provider-workbench');
const providerCredentials = args.includes('--provider-credentials');
assert(!networkWorkbench || args.slice(4).every(flag => ['--no-sandbox', '--network'].includes(flag)), '--network runs only its focused scenarios');
assert(!providerCredentials || args.slice(4).every(flag => ['--no-sandbox', '--provider-credentials'].includes(flag)), '--provider-credentials runs only its focused scenarios');
assert(!providerWorkbench || args.slice(4).every(flag => ['--no-sandbox', '--provider-workbench'].includes(flag)), '--provider-workbench runs only its focused scenarios');
assert(!passwordLogin || args.slice(4).every(flag => ['--no-sandbox', '--password-login'].includes(flag)), '--password-login runs only its focused scenarios');
const video = args.includes('--video');
assert(!video || args.slice(4).every(flag => ['--no-sandbox', '--video'].includes(flag)), '--video runs only its focused scenarios');
const audio = args.includes('--audio');
const overview = args.includes('--overview');
const capabilityCatalog = args.includes('--capability-catalog');
const mcpOnboarding = args.includes('--mcp-onboarding');
const pluginPanel = args.includes('--plugin-panel');
const pluginBusiness = args.includes('--plugin-business');
const pluginStatus = args.includes('--plugin-status');
const pluginStarter = args.includes('--plugin-starter');
assert(!pluginStarter || args.slice(4).every(flag => ['--no-sandbox', '--plugin-starter'].includes(flag)), '--plugin-starter runs only its focused scenarios');
assert(!pluginStatus || args.slice(4).every(flag => ['--no-sandbox', '--plugin-status'].includes(flag)), '--plugin-status runs only its focused scenarios');
assert(!pluginBusiness || args.slice(4).every(flag => ['--no-sandbox', '--plugin-business'].includes(flag)), '--plugin-business runs only its focused scenarios');
assert(!pluginPanel || args.slice(4).every(flag => ['--no-sandbox', '--plugin-panel'].includes(flag)), '--plugin-panel runs only its focused scenarios');
assert(!mcpOnboarding || args.slice(4).every(flag => ['--no-sandbox', '--mcp-onboarding'].includes(flag)), '--mcp-onboarding runs only its focused scenarios');
assert(!capabilityCatalog || args.slice(4).every(flag => ['--no-sandbox', '--capability-catalog'].includes(flag)), '--capability-catalog runs only its focused scenarios');
assert(!overview || args.slice(4).every(flag => ['--no-sandbox', '--overview'].includes(flag)), '--overview runs only its focused scenarios');
assert(!audio || args.slice(4).every(flag => ['--no-sandbox', '--audio'].includes(flag)), '--audio runs only its focused scenarios');
assert(!webLogin || args.slice(4).every(flag => ['--no-sandbox', '--login'].includes(flag)), '--login runs only its focused scenarios');
const modeClosure = args.includes('--mode-closure');
const panelC3 = args.includes('--panel-c3');
const imageGeneration = args.includes('--image-generation');
const comfyui = args.includes('--comfyui');
const panelFeedback = args.includes('--panel-feedback');
assert(!panelFeedback || args.slice(4).every(flag => ['--no-sandbox', '--panel-feedback'].includes(flag)), '--panel-feedback runs only its focused scenarios');
assert(!comfyui || args.slice(4).every(flag => ['--no-sandbox', '--comfyui'].includes(flag)), '--comfyui runs only its focused scenarios');
assert(!modeClosure || args.slice(4).every(flag => ['--no-sandbox', '--mode-closure'].includes(flag)), '--mode-closure runs only its focused scenarios');
assert(!panelC3 || args.slice(4).every(flag => ['--no-sandbox', '--panel-c3'].includes(flag)), '--panel-c3 runs only its focused scenarios');
assert(!imageGeneration || args.slice(4).every(flag => ['--no-sandbox', '--image-generation'].includes(flag)), '--image-generation runs only its focused scenarios');
assert.equal(args[0], '--browser-executable'); assert.equal(args[2], '--output');
assert(path.isAbsolute(args[1]) && path.isAbsolute(args[3]));
const executable = fs.realpathSync(args[1]), out = args[3];
const management = args.includes('--connection-management');
fs.mkdirSync(out, { mode: 0o700 });
const report = { status: 'running', checks: [], browserErrors: [], requests: [], layout: {}, screenshots: [],
  actualPaidCalls: 0, realApiImplemented: true, dailyDshBooted: false, noSandbox: args.includes('--no-sandbox'),
  connectionManagement: management, selectionEnabled: args.includes('--allow-selection'), requestRootVersion: args.includes('--execution-root') || management || args.includes('--recovery') || modeClosure || panelC3 || panelFeedback || capabilityCatalog || mcpOnboarding || pluginPanel || pluginStatus || providerWorkbench || providerCredentials || networkWorkbench ? 1 : null };
if (schedulingWorkbench) report.requestRootVersion = 1;
const save = () => fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
function tree(root) {
  return Object.fromEntries(fs.readdirSync(root, { recursive: true }).map(name => {
    const file = path.join(root, name), stat = fs.lstatSync(file);
    return [name, { mode: stat.mode & 0o777, ...(stat.isFile() ? { sha256: digest(fs.readFileSync(file)) }
      : stat.isDirectory() ? { directory: true } : { link: fs.readlinkSync(file) }) }];
  }));
}
save();
const dataRoot = path.join(out, 'core'), fixture = imageFlowFixture(dataRoot);
const app = createApplicationRuntime({ dataRoot, ...fixture });
let api, session, browser, socket, sequence = 0, browserClosed = false, closed, navigation;
const loadedDocuments = new Set();
const pending = new Map(), pausedResponses = [], profile = path.join(out, 'browser-profile'), downloads = path.join(out, 'downloads');
fs.mkdirSync(downloads, { mode: 0o700 });
const browserLog = fs.createWriteStream(path.join(out, 'browser.log'), { mode: 0o600 });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function wait(check, label, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) { if (await check()) return; await sleep(80); }
  throw new Error('Timed out: ' + label);
}
function sendCdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence, started = performance.now(), wallStarted = Date.now(), cpu = process.cpuUsage();
    const timeoutError = new Error('CDP timeout: ' + method);
    const timer = setTimeout(() => {
      (report.cdpTimeouts ??= []).push({ id, method, timeoutMs: 12000,
        elapsedMs: Math.round(performance.now() - started), wallElapsedMs: Date.now() - wallStarted,
        driverCpuMicros: process.cpuUsage(cpu), pendingMethods: [...pending.values()].map(item => item.method),
        callsite: timeoutError.stack });
      pending.delete(id); reject(timeoutError);
    }, 12000);
    pending.set(id, { resolve, reject, timer, method }); socket.send(JSON.stringify({ id, method, params }));
  });
}
async function cdp(method, params = {}) {
  if (method !== 'Page.reload' && method !== 'Page.navigate') return sendCdp(method, params);
  const before = (await sendCdp('Page.getFrameTree')).frameTree.frame;
  const result = await sendCdp(method, params);
  if (result.errorText) throw new Error(method + ': ' + result.errorText);
  navigation = method === 'Page.reload' ? { method, frameId: before.id, previousLoader: before.loaderId }
    : result.loaderId ? { method, frameId: result.frameId, loaderId: result.loaderId } : undefined;
  return result;
}
async function documentLoaded() {
  if (!navigation) return;
  const expected = navigation;
  await wait(async () => {
    const frame = (await cdp('Page.getFrameTree')).frameTree.frame;
    const loader = expected.loaderId || (frame.loaderId !== expected.previousLoader && frame.loaderId);
    return frame.id === expected.frameId && Boolean(loader) && loadedDocuments.has(loader);
  }, expected.method + ' document load');
}
async function waitForMount(label) {
  // The previous document can still have a theme when Page.reload returns.
  await documentLoaded();
  await wait(() => evaluate("Boolean(document.documentElement?.dataset.theme)"), label);
}
async function evaluate(expression) {
  const result = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}
async function click(selector) {
  await cdp('Page.bringToFront');
  let point;
  await wait(async () => {
    const current = await evaluate(`(() => {const n=document.querySelector(${JSON.stringify(selector)});if(!n||n.disabled)throw Error('Control unavailable: '+${JSON.stringify(selector)});n.scrollIntoView({block:'center'});const r=n.getBoundingClientRect();const point={x:r.x+r.width/2,y:r.y+r.height/2};if(!n.contains(document.elementFromPoint(point.x,point.y)))throw Error('Control obscured: '+${JSON.stringify(selector)});return point})()`);
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...current });
    const afterMove = await evaluate(`(() => {const n=document.querySelector(${JSON.stringify(selector)}),r=n.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    const stable = point && Math.abs(current.x - point.x) < .5 && Math.abs(current.y - point.y) < .5;
    point = current; return stable && Math.abs(afterMove.x - current.x) < .5 && Math.abs(afterMove.y - current.y) < .5;
  }, 'stable pointer target ' + selector);
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
}
async function toggleTheme() {
  const next = await evaluate("document.documentElement.dataset.theme==='dark'?'light':'dark'");
  await click('#appearance-open');
  await evaluate(`(()=>{const n=document.querySelector('#appearance-theme');n.value=${JSON.stringify(next)};n.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await click('#appearance-close');
}
async function check(name, expression) { assert.equal(await evaluate(expression), true, name); report.checks.push(name); save(); }
async function dimensions(width, height = 844) {
  await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(80);
}
async function measure(name) {
  report.layout[name] = await evaluate(`(() => {
    const visible=n=>n.getClientRects().length&&getComputedStyle(n).visibility!=='hidden';
    return {width:innerWidth,scrollWidth:document.documentElement.scrollWidth,
      overflows:[...document.querySelectorAll('button,input,summary')].filter(visible).filter(n=>n.getBoundingClientRect().right>innerWidth+1||n.getBoundingClientRect().left< -1).map(n=>n.id||n.tagName),
      detailsOpen:document.querySelector('#run-details').open};})()`);
  assert(report.layout[name].scrollWidth <= report.layout[name].width, name + ' horizontal overflow');
  assert.deepEqual(report.layout[name].overflows, [], name + ' clipped controls'); save();
}
async function capture(name) {
  await evaluate('window.scrollTo(0,0)'); await sleep(80);
  const metrics = await cdp('Page.getLayoutMetrics');
  const shot = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: metrics.cssContentSize.width, height: metrics.cssContentSize.height, scale: 1 } });
  fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(shot.data, 'base64'), { mode: 0o600 });
  report.screenshots.push(name + '.png'); save();
}
async function chooseToken(file) {
  await documentLoaded();
  const document = await cdp('DOM.getDocument');
  const input = await cdp('DOM.querySelector', { nodeId: document.root.nodeId, selector: '#token-file' });
  await cdp('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [file] });
}
async function readyRun(id) {
  await documentLoaded();
  await wait(() => evaluate(`(() => { const viewer=document.querySelector('#viewer'), run=document.querySelector('#run-view'); return location.hash===${JSON.stringify('#' + id)}&&Boolean(viewer&&run)&&viewer.getAttribute('aria-busy')==='false'&&!run.hidden; })()`), 'real Run ' + id);
}

function onCdpMessage(event) {
  const value = JSON.parse(event.data);
  if (value.id) {
    const request = pending.get(value.id); if (!request) return;
    pending.delete(value.id); clearTimeout(request.timer);
    if (value.error) request.reject(new Error(request.method + ': ' + value.error.message)); else request.resolve(value.result);
  }
  if (value.method === 'Runtime.exceptionThrown') report.browserErrors.push(value.params.exceptionDetails.exception?.description || value.params.exceptionDetails.text);
  if (value.method === 'Log.entryAdded' && /Content Security Policy|Refused to/.test(value.params.entry.text)) report.browserErrors.push(value.params.entry.text);
  if (value.method === 'Page.javascriptDialogOpening') report.browserErrors.push('Unexpected native dialog');
  if (value.method === 'Network.requestWillBeSent') {
    const url = new URL(value.params.request.url);
    if (url.hash.startsWith('#login=')) url.hash = '#login=[redacted]';
    report.requests.push({ method: value.params.request.method, url: url.href });
  }
  if (value.method === 'Fetch.requestPaused') pausedResponses.push(value.params.requestId);
  if (value.method === 'Page.lifecycleEvent' && value.params.name === 'load') loadedDocuments.add(value.params.loaderId);
}

// Keep arbitrary browser output (paths, URLs and credentials) out of the startup summary.
function stderrCategory(chunk) {
  const line = chunk.toString('utf8').trimStart().split('\n', 1)[0];
  if (line.startsWith('DevTools listening on ')) return 'devtools-listening';
  if (line.includes('dbus/bus.cc')) return 'dbus';
  return line.match(/:(FATAL|ERROR|WARNING|INFO):/)?.[1] ?? 'other';
}

async function startBrowser() {
  const startup = report.browserStartup = { status: 'starting', stage: 'spawn', coldStart,
    timeoutMs: coldStart ? 20000 : 12000, startedAt: new Date().toISOString() };
  const started = performance.now(), wall = Date.now(), cpu = process.cpuUsage();
  const elapsed = () => Math.round(performance.now() - started);
  const portFile = path.join(profile, 'DevToolsActivePort');
  const controller = new AbortController(), { signal } = controller;
  const stop = (status, message) => {
    if (startup.status !== 'starting') return;
    startup.status = status;
    controller.abort(new Error(message));
  };
  browser = spawn(executable, ['--headless=new', ...(report.noSandbox ? ['--no-sandbox'] : []), '--disable-gpu',
    '--disable-dev-shm-usage', '--disable-background-networking', '--disable-extensions', '--disable-sync', '--no-first-run',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], detached: process.platform !== 'win32' });
  browser.stderr.pipe(browserLog, { end: false });
  closed = new Promise(resolve => browser.once('close', (code, signal) => { browserClosed = true; report.browserExit = { code, signal }; resolve(); }));
  browser.once('spawn', () => {
    startup.spawnedAfterMs = elapsed();
    startup.stage = 'port_file';
  });
  browser.stderr.once('data', chunk => {
    if (startup.status !== 'starting') return;
    startup.firstStderrAfterMs = elapsed();
    startup.firstStderrCategory = stderrCategory(chunk);
    save();
  });
  browser.once('exit', (code, signal) => {
    if (startup.status !== 'starting') return;
    startup.exitBeforeReady = { code, signal, elapsedMs: elapsed() };
    stop('exited_before_ready', 'Chromium exited before CDP became ready: ' + JSON.stringify(startup.exitBeforeReady));
  });
  browser.on('error', error => {
    report.browserErrors.push(error.message);
    if (startup.status !== 'starting') return;
    startup.spawnError = { code: error.code, message: error.message };
    stop('spawn_failed', 'Chromium startup failed: ' + error.message);
  });

  // A single deadline covers the port file, target creation, WebSocket and first CDP reply.
  const timeout = setTimeout(() => stop('timed_out', 'Chromium startup timed out at ' + startup.stage),
    Math.max(0, startup.timeoutMs - (performance.now() - started)));
  try {
    save();
    let port;
    while (!port) {
      signal.throwIfAborted();
      if (fs.existsSync(portFile)) {
        startup.portFileAfterMs ??= elapsed();
        startup.stage = 'port_contents';
        // The file can be observed between creation and the first complete line.
        const contents = fs.readFileSync(portFile, 'utf8');
        if (contents.includes('\n')) {
          port = Number(contents.split('\n', 1)[0]);
          assert(Number.isInteger(port) && port > 0 && port <= 65535, 'Invalid DevTools port');
          break;
        }
      }
      await sleep(80);
    }
    startup.portReadyAfterMs = elapsed();
    startup.stage = 'target';
    save();
    const response = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT', signal });
    assert(response.ok, 'DevTools target HTTP ' + response.status);
    const target = await response.json();
    signal.throwIfAborted();
    startup.targetAfterMs = elapsed();
    startup.stage = 'websocket';
    socket = new WebSocket(target.webSocketDebuggerUrl);
    socket.addEventListener('message', onCdpMessage);
    socket.addEventListener('error', () => stop('connection_failed', 'DevTools WebSocket error'), { once: true });
    socket.addEventListener('close', () => stop('connection_failed', 'DevTools WebSocket closed before CDP was ready'), { once: true });
    const stopped = new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    await Promise.race([new Promise(resolve => socket.addEventListener('open', resolve, { once: true })), stopped]);
    startup.webSocketAfterMs = elapsed();
    startup.stage = 'cdp';
    report.browser = await Promise.race([cdp('Browser.getVersion'), stopped]);
    startup.cdpReadyAfterMs = elapsed();
    startup.status = startup.stage = 'ready';
    return port;
  } catch (error) {
    if (startup.status === 'starting') startup.status = 'connection_failed';
    throw signal.reason ?? error;
  } finally {
    clearTimeout(timeout);
    Object.assign(startup, { elapsedMs: elapsed(), wallElapsedMs: Date.now() - wall, driverCpuMicros: process.cpuUsage(cpu),
      portFileExists: fs.existsSync(portFile),
      process: { pid: browser.pid ?? null, exitCode: browser.exitCode, signalCode: browser.signalCode, closed: browserClosed } });
    save();
  }
}

try {
  await app.execute('flow.init', {});
  if (report.requestRootVersion === 1) await app.execute('execution.init', {});
  const source = (await app.execute('artifact.import', { image_bytes: FLOW_SOURCE })).artifact;
  const create = prompt => app.execute('flow.create', { source_artifact_id: source.id, model_ref: FLOW_MODEL, prompt });
  const chosen = await create('保留主体，调整背景。<img src=x onerror=alert(1)>');
  const completed = await app.execute('flow.continue', { run_id: chosen.run.id });
  await app.execute('flow.select', { run_id: chosen.run.id, artifact_id: completed.run.output.artifactId });
  const unstarted = await create('保留轮廓，使用柔和的颜色。');
  const before = tree(dataRoot), eventsBefore = readFlowEvents(dataRoot);
  const tokenFile = path.join(out, 'session-token');
  const apiOptions = { dataRoot, serveWorkbench: true, allowSelection: report.selectionEnabled, ...(management ? {
    allowConnectionManagement: true, connectionStore: path.join(out, 'managed-connections'), allowMcp: true } : {}),
    ...(passwordLogin ? { workbenchAuth: { directory: path.join(out, 'password-auth') } } : {}) };
  api = createLocalReadApi(apiOptions); session = await api.start();
  writeLocalApiTokenFile(tokenFile, session.accessToken, dataRoot);
  const port = await startBrowser();
  await cdp('Runtime.enable'); await cdp('Page.enable'); await cdp('Network.enable'); await cdp('Log.enable');
  await cdp('Page.setLifecycleEventsEnabled', { enabled: true });
  await cdp('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.testBlobs=new Set();const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);URL.createObjectURL=b=>{const u=create(b);testBlobs.add(u);return u};URL.revokeObjectURL=u=>{testBlobs.delete(u);return revoke(u)}` });
  await dimensions(1366, 900);
  await cdp('Page.navigate', { url: session.origin + '/#' + chosen.run.id });
  await wait(() => evaluate("document.readyState!=='loading'&&document.querySelector('#connection')?.hidden===false"), 'login mount');
  await evaluate('document.fonts.ready');
  if (passwordLogin) {
    await verifyWorkbenchPasswordBrowser({ session, debugOrigin: `http://127.0.0.1:${port}`, cdp, evaluate, click, wait, report, save, dimensions, measure, capture, pausedResponses,
      restart: async () => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi(apiOptions); session = await api.start({ port }); return session;
      }, reset: async () => {
        const response = await fetch(session.origin + '/api/v0/workbench/password-reset', { method: 'POST', headers: {
          Authorization: 'Bearer ' + session.accessToken, 'Content-Type': 'application/json' }, body: '{}' });
        assert.equal(response.status, 200); return (await response.json()).setupUrl;
      } });
    assert.deepEqual(report.browserErrors, [], 'password workbench has no browser exceptions or CSP violations');
  } else if (schedulingWorkbench) {
    await verifySchedulingBrowser({ out, cdp, evaluate, click, wait, report, save, dimensions, measure, capture, pausedResponses,
      restart: async options => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi({ serveWorkbench: true, ...options }); session = await api.start({ port }); return session;
      } });
    assert.deepEqual(report.browserErrors, [], 'scheduling workbench has no browser exceptions or CSP violations');
  } else if (networkWorkbench) {
    await verifyNetworkBrowser({ out, cdp, evaluate, click, wait, report, save, dimensions, measure, capture,
      restart: async options => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi({ dataRoot, serveWorkbench: true, ...options }); session = await api.start({ port }); return session;
      } });
    assert.deepEqual(report.browserErrors, [], 'network workbench has no browser exceptions or CSP violations');
  } else if (providerCredentials) {
    await verifyProviderCredentialsBrowser({ out, cdp, evaluate, click, wait, report, save, dimensions, measure, capture,
      restart: async providerConfigPath => {
        await api.dispose(); api = createLocalReadApi({ dataRoot, serveWorkbench: true, providerConfigPath, allowProviderManagement: true });
        session = await api.start(); return session;
      } });
    assert.deepEqual(report.browserErrors, [], 'Credential workbench has no browser exceptions or CSP violations');
  } else if (providerWorkbench) {
    await verifyProviderWorkbenchBrowser({ out, dataRoot, tokenFile, session, cdp, evaluate, click, wait, chooseToken, report, save, dimensions, measure, capture,
      restart: async providerConfigPath => {
        await api.dispose(); api = createLocalReadApi({ dataRoot, serveWorkbench: true, providerConfigPath, allowProviderManagement: true,
          allowExecution: true, allowSelection: true, allowConnectionManagement: true, connectionStore: path.join(out, 'provider-connections') });
        session = await api.start(); return session;
      } });
    assert.deepEqual(report.browserErrors, [], 'provider workbench has no browser exceptions or CSP violations');
  } else if (pluginStatus) {
    await verifyPluginStatusBrowser({ out, dataRoot, cdp, evaluate, click, wait, chooseToken, report, save, dimensions, measure, capture, pausedResponses, tree,
      restart: async options => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi({ dataRoot, serveWorkbench: true, ...options });
        session = await api.start({ port }); return session;
      } });
    assert.deepEqual(report.browserErrors, [], 'plugin status has no browser exceptions or CSP violations');
  } else if (pluginStarter) {
    await verifyPluginStarterBrowser({ out, cdp, evaluate, click, wait, report, save, dimensions, measure, capture });
    assert.deepEqual(report.browserErrors, [], 'Independent starter has no browser exceptions or CSP violations');
  } else if (pluginBusiness) {
    await verifyPluginBusinessBrowser({ cdp, evaluate, click, wait, report, save, dimensions, measure, capture });
    assert.deepEqual(report.browserErrors, [], 'Business Panel has no browser exceptions or CSP violations');
  } else if (pluginPanel) {
    await verifyPluginPanelBrowser({ out, dataRoot, chosenRunId: chosen.run.id, cdp, evaluate, click, wait, chooseToken, readyRun,
      report, save, dimensions, measure, capture, pausedResponses,
      restart: async options => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi({ dataRoot, serveWorkbench: true, ...options });
        session = await api.start({ port }); return session;
      } });
    assert.deepEqual(report.browserErrors, [], 'Plugin Panel has no browser exceptions or CSP violations');
  } else if (mcpOnboarding) {
    await verifyMcpOnboardingBrowser({ out, dataRoot, cdp, evaluate, click, wait, chooseToken, report, save, dimensions, measure, capture, downloads, pausedResponses, tree,
      restart: async allowMcp => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi({ dataRoot, serveWorkbench: true, allowMcp,
          allowConnectionManagement: true, connectionStore: path.join(out, 'onboarding-connections') });
        session = await api.start({ port }); return session;
      } });
    assert.deepEqual(report.browserErrors, [], 'MCP onboarding has no browser exceptions or CSP violations');
  } else if (capabilityCatalog) {
    await verifyCapabilityCatalogBrowser({ out, dataRoot, cdp, evaluate, click, wait, chooseToken, report, save, dimensions, measure, capture,
      restart: async pluginRegistry => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi({ dataRoot, serveWorkbench: true, allowLocalWrites: true, pluginRegistry,
          allowConnectionManagement: true, connectionStore: path.join(out, 'catalog-connections'), allowMcp: true });
        session = await api.start({ port }); return session;
      } });
    assert.deepEqual(report.browserErrors, [], 'capability catalog has no browser exceptions or CSP violations');
  } else if (overview) {
    await verifyOverviewBrowser({ out, dataRoot, chosenRunId: chosen.run.id, tokenFile, cdp, evaluate, click, wait, chooseToken, readyRun, report, save, dimensions, measure, capture, tree,
      restart: async (root, providerConfigPath, modes = {}) => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi({ dataRoot: root, serveWorkbench: true, providerConfigPath, ...modes });
        session = await api.start({ port }); return session;
      } });
    assert.deepEqual(report.browserErrors, [], 'overview has no browser exceptions or CSP violations');
  } else if (video) {
    await verifyVideoBrowser({ out, tokenFile, cdp, evaluate, click, wait, chooseToken, report, save, dimensions, measure, capture, downloads, pausedResponses,
      restart: async (root, providerConfigPath, executionPorts, modes = {}) => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi({ dataRoot: root, serveWorkbench: true, providerConfigPath, allowExecution: true,
          allowSelection: true, executionPorts, ...modes });
        session = await api.start({ port }); return session;
      } });
    assert.deepEqual(report.browserErrors, [], 'video has no browser exceptions or CSP violations');
  } else if (v033Mode) {
    await verifyV033Browser({ out, cdp, evaluate, click, wait, chooseToken, report, save, dimensions, measure, capture,
      restart: async options => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi({ serveWorkbench: true, ...options });
        session = await api.start({ port }); return session;
      } });
    assert.deepEqual(report.browserErrors, [], '--v033 has no browser exceptions or CSP violations');
  } else if (localTools) {
    await verifyLocalToolsBrowser({ out, executable, noSandbox: report.noSandbox, cdp, evaluate, click, wait, chooseToken, readyRun, report, save, dimensions, measure, capture, downloads, pausedResponses,
      restart: async (root, modes = {}) => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi({ dataRoot: root, serveWorkbench: true, ...modes });
        session = await api.start({ port }); return session;
      } });
    assert.deepEqual(report.browserErrors, [], '--local-tools has no browser exceptions or CSP violations');
  } else if (visionMode) {
    const verify = { '--locate': verifyLocateBrowser, '--summarize': verifySummaryBrowser, '--vision': verifyVisionBrowser }[visionMode];
    await verify({ out, cdp, evaluate, click, wait, chooseToken, readyRun, report, save, dimensions, measure, capture, downloads, pausedResponses,
      restart: async (root, providerConfigPath, executionPorts, modes) => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi({ dataRoot: root, serveWorkbench: true, providerConfigPath, allowExecution: true, executionPorts, ...modes });
        session = await api.start({ port }); return session;
      } });
    assert.deepEqual(report.browserErrors, [], visionMode + ' has no browser exceptions or CSP violations');
  } else if (audio) {
    await verifyAudioBrowser({ out, tokenFile, cdp, evaluate, click, wait, chooseToken, readyRun, report, save, dimensions, measure, capture, downloads, pausedResponses,
      restart: async (root, providerConfigPath, executionPorts, modes = {}) => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi({ dataRoot: root, serveWorkbench: true, providerConfigPath, allowExecution: true, allowSelection: true, executionPorts, ...modes });
        session = await api.start({ port }); return session;
      } });
    assert.deepEqual(report.browserErrors, [], 'audio has no browser exceptions or CSP violations');
  } else if (webLogin) {
    await verifyWebLoginBrowser({ out, dataRoot, session, tokenFile, cdp, evaluate, click, wait, chooseToken, report, save,
      dimensions, measure, capture, pausedResponses, tree, restart: async () => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi({ dataRoot, serveWorkbench: true }); session = await api.start({ port }); return session;
      } });
    assert.deepEqual(report.browserErrors, [], 'one-click login has no browser exceptions or CSP violations');
  } else if (panelFeedback) {
    await verifyPanelFeedbackBrowser({ out, tokenFile, cdp, evaluate, click, wait, chooseToken, report, save, dimensions, measure, capture,
      restart: async providerConfigPath => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi({ dataRoot, serveWorkbench: true, providerConfigPath, allowProviderManagement: true,
          allowExecution: true, allowSelection: true, allowConnectionManagement: true, connectionStore: path.join(out, 'feedback-connections'), allowMcp: true });
        session = await api.start({ port }); return session;
      } });
    assert.deepEqual(report.browserErrors, [], 'Panel feedback has no uncaught browser errors');
  } else if (comfyui) {
    await verifyCoreComfyBrowser({ out, cdp, evaluate, click, wait, chooseToken, report, save, dimensions, measure, capture,
      restart: async (root, providerConfigPath, modes = {}) => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi({ dataRoot: root, serveWorkbench: true, providerConfigPath, allowProviderManagement: true,
          allowExecution: true, allowSelection: true, ...modes }); session = await api.start({ port }); return session;
      } });
    assert.deepEqual(report.browserErrors, [], 'ComfyUI has no browser exceptions or CSP violations');
  } else if (imageGeneration) {
    await verifyImageGenerationBrowser({ out, cdp, evaluate, click, wait, chooseToken, readyRun, tree, report, save,
      dimensions, measure, capture, pausedResponses, restart: async (root, providerConfigPath, executionPorts, modes = {}) => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi({ dataRoot: root, serveWorkbench: true, providerConfigPath, allowProviderManagement: true,
          allowExecution: true, allowSelection: true, executionPorts, ...modes });
        session = await api.start({ port }); return session;
      } });
    assert.deepEqual(report.browserErrors, [], 'image generation has no browser errors');
  } else if (panelC3) {
    await verifyPanelC3Browser({ out, dataRoot, tokenFile, cdp, evaluate, click, wait, chooseToken, readyRun, report, save,
      dimensions, measure, capture, pausedResponses, restart: async providerConfigPath => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi({ dataRoot, serveWorkbench: true, providerConfigPath, allowProviderManagement: true, allowExecution: true, allowSelection: true });
        session = await api.start({ port }); return session;
      } });
    assert.deepEqual(report.browserErrors, [], 'Panel/C3 has no uncaught browser exceptions or CSP violations');
  } else if (modeClosure) {
    await verifyWebModeBrowser({ out, dataRoot, chosenRunId: chosen.run.id, unstartedRunId: unstarted.run.id, fixture: imageFlowFixture(dataRoot),
      cdp, evaluate, click, wait, chooseToken, readyRun, tree, report, save, capture, pausedResponses,
      restart: async (root, executionPorts, providerConfigPath, modes = {}) => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi({ dataRoot: root, serveWorkbench: true, allowExecution: true, allowSelection: true,
          ...modes, executionPorts, providerConfigPath }); session = await api.start({ port }); return session;
      } });
    assert.deepEqual(report.browserErrors, [], 'mode closure has no browser errors');
  } else {
  await check('public shell starts disconnected, with no stored credential', "!document.querySelector('#connection').hidden&&document.querySelector('#workspace').hidden&&localStorage.length===0&&sessionStorage.length===0&&!location.search");
  await measure('desktop-login'); await capture('desktop-login');
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await check('keyboard focus is visible', "document.activeElement!==document.body&&document.activeElement.matches(':focus-visible')");
  await chooseToken(tokenFile); await readyRun(chosen.run.id);
  const initialTheme = await evaluate('document.documentElement.dataset.theme');
  await evaluate('window.qaSavedRaf=requestAnimationFrame;window.requestAnimationFrame=()=>1');
  try {
    await toggleTheme();
    await check('pointer clicks remain usable without animation callbacks', `document.documentElement.dataset.theme!==${JSON.stringify(initialTheme)}`);
  } finally {
    await evaluate('window.requestAnimationFrame=qaSavedRaf;delete window.qaSavedRaf');
    if (await evaluate('document.documentElement.dataset.theme') !== initialTheme) await toggleTheme();
  }
  if (report.selectionEnabled) {
    await check('selection-enabled owner session remains usable for browsing without implicit page writes', `document.querySelector('#mode-badge').textContent===${JSON.stringify(management ? 'Core 工作台' : '可选择作品')}&&!document.querySelector('#workspace').hidden`);
  }
  await check('file connection reads real history, original images and stored selection', "document.querySelectorAll('.history-item').length===2&&document.querySelector('#status-title').textContent==='已选择结果'&&!document.querySelector('#download').disabled&&document.querySelector('#source-dimensions').textContent==='48 × 32'&&document.querySelector('#output-dimensions').textContent==='48 × 32'");
  await check('prompt is literal text, details collapsed, missing config is nonblocking', "document.querySelector('#prompt').textContent.includes('<img src=x')&&document.querySelectorAll('[onerror]').length===0&&!document.querySelector('#run-details').open&&!document.querySelector('#model-panel').open&&document.querySelector('#model-summary').textContent==='未指定配置'");
  await check('owner login is kept only in tab storage, never the URL, form or localStorage', `!location.search&&!document.querySelector('#token').value&&!document.querySelector('#token-file').value&&Object.keys(localStorage).every(k=>k==='iris.panel.appearance.v0')&&Object.keys(sessionStorage).every(k=>k==='iris.workbench.session.v0')&&sessionStorage.getItem('iris.workbench.session.v0')===${JSON.stringify(session.accessToken)}`);
  await measure('desktop-selected'); await capture('desktop-selected');
  await click('#run-details>summary');
  await wait(() => evaluate("document.querySelector('#run-details .disclosure').textContent==='收起'"), 'expanded disclosure text');
  await check('expanded details have one correct disclosure label', "document.querySelector('#run-details').open&&document.querySelector('#run-details .disclosure').textContent==='收起'");
  await click('#run-details>summary');
  await wait(() => evaluate("document.querySelector('#run-details .disclosure').textContent==='展开'"), 'collapsed disclosure text');
  await check('collapsed details have one correct disclosure label', "!document.querySelector('#run-details').open&&document.querySelector('#run-details .disclosure').textContent==='展开'");
  await click('#download');
  await wait(() => fs.readdirSync(downloads).some(file => file.endsWith('.png')), 'real selected download');
  const downloaded = fs.readdirSync(downloads).find(file => file.endsWith('.png'));
  assert.deepEqual(fs.readFileSync(path.join(downloads, downloaded)), FLOW_RESULT);
  report.download = { name: downloaded, sha256: digest(fs.readFileSync(path.join(downloads, downloaded))) };
  report.checks.push('download exactly matches the selected Core artifact bytes'); save();
  await check('download feedback acknowledges the browser handoff', "document.querySelector('#feedback').textContent.includes('交给浏览器')");
  let managedConnectionId, exportedToken;
  if (management) {
    await click('#connections-tab');
    await click('#connection-new');
    await wait(() => evaluate("!document.querySelector('#connection-fields').disabled"), 'connection form ready');
    await check('connection center separates usable media from five folded future groups and keeps tools collapsed', "document.querySelectorAll('#connection-media input').length===1&&document.querySelectorAll('#connection-media-unavailable input:disabled').length===5&&!document.querySelector('#connection-future').open&&!document.querySelector('#connection-tool-details').open&&document.querySelector('#connection-tool-count').textContent==='8 个可用'");
    const label = '<img src=x onerror=alert(1)> / My own harness';
    await cdp('Fetch.enable', { patterns: [{ urlPattern: session.origin + '/api/v0/connection-management/connections', requestStage: 'Response' }] });
    await evaluate(`document.querySelector('#connection-name').value=${JSON.stringify(label)}`); await click('#connection-save');
    await wait(() => pausedResponses.length > 0, 'held create response after commit');
    assert.equal(fs.readdirSync(path.join(out, 'managed-connections/profiles')).length, 1);
    report.checks.push('real create commits exactly once before its response is lost');
    await cdp('Fetch.failRequest', { requestId: pausedResponses.shift(), errorReason: 'ConnectionReset' }); await cdp('Fetch.disable');
    await wait(() => evaluate("document.querySelector('#connections-feedback').textContent.includes('尚未确认')&&!document.querySelector('#connection-save').disabled"), 'unknown create outcome feedback');
    await check('lost create response stays unconfirmed and retains the draft for same-key retry', "document.querySelectorAll('.connection-item').length===0&&document.querySelector('#connection-name').value.includes('<img src=x')&&document.querySelector('#connections-feedback').classList.contains('error')");
    await evaluate(`document.querySelector('#connection-name').value=${JSON.stringify(label)};document.querySelector('#connection-save').click();document.querySelector('#connection-save').click()`);
    await wait(() => evaluate("document.querySelectorAll('.connection-item').length===1&&!document.querySelector('#connection-save').disabled"), 'durable connection created');
    managedConnectionId = await evaluate("document.querySelector('.connection-item').dataset.connectionId");
    assert.equal(fs.readdirSync(path.join(out, 'managed-connections/profiles')).length, 1, 'retry reuses the committed UUID and credential');
    await check('double click creates exactly one named connection and renders labels as text', "document.querySelectorAll('.connection-item').length===1&&document.querySelector('.connection-item strong').textContent.includes('<img src=x')&&!document.querySelector('[onerror]')&&document.querySelector('#connection-state').textContent==='尚未使用'&&document.querySelector('#connections-feedback').textContent.includes('已创建')");
    await measure('connections-desktop'); await capture('connections-desktop');
    await click('#connection-export-button');
    await wait(() => evaluate("!document.querySelector('#connection-export-result').hidden"), 'stdio export');
    const stdio = JSON.parse(await evaluate("document.querySelector('#connection-configuration').value"));
    assert.equal(stdio.mcpServers.iris.command, process.execPath);
    const stdioArgs = stdio.mcpServers.iris.args, clientPath = stdioArgs[stdioArgs.indexOf('--connection-file') + 1];
    assert.equal(fs.statSync(clientPath).mode & 0o777, 0o600);
    await check('template import and skill instructions start collapsed', "!document.querySelector('#connection-skill-details').open&&document.querySelector('#connection-skill-result').hidden&&!document.querySelector('#connection-template-file').closest('details').open");
    const templateFile = path.join(out, 'client-template.json');
    fs.writeFileSync(templateFile, JSON.stringify({ schemaVersion: 0, title: '<img onerror=alert(1)> · My client', transport: 'stdio', format: 'entry' }));
    const documentNode = await cdp('DOM.getDocument'), templateInput = await cdp('DOM.querySelector', { nodeId: documentNode.root.nodeId, selector: '#connection-template-file' });
    await cdp('DOM.setFileInputFiles', { nodeId: templateInput.nodeId, files: [templateFile] });
    await wait(() => evaluate("document.querySelector('#connection-template').value.length===64&&!document.querySelector('#connection-template-import').disabled"), 'persisted pure data template');
    await check('template import selects only format and transport, preserving the saved grant', "document.querySelector('#connection-format').value==='entry'&&document.querySelector('#connection-transport').value==='stdio'&&document.querySelector('#connection-transport').disabled&&document.querySelector('#connection-tool-count').textContent==='8 个可用'&&document.querySelector('#connection-template').selectedOptions[0].textContent.includes('<img onerror')&&!document.querySelector('[onerror]')");
    await click('#connection-export-button'); await wait(() => evaluate("!document.querySelector('#connection-export-result').hidden"), 'template-selected config');
    assert.equal(JSON.parse(await evaluate("document.querySelector('#connection-configuration').value")).command, process.execPath);
    await click('#connection-skill-details>summary'); await click('#connection-skill-generate');
    await wait(() => evaluate("!document.querySelector('#connection-skill-result').hidden"), 'matched skill preview');
    await check('skill preview uses selected read tools with English instructions and Chinese headings', "document.querySelector('#connection-skill-preview').value.includes('Available tools · 可用工具')&&document.querySelector('#connection-skill-preview').value.includes('iris_core_image')&&!document.querySelector('#connection-skill-preview').value.includes('iris_core_continue')&&!document.querySelector('#connection-skill-preview').value.includes('onerror')");
    await click('#connection-skill-download'); await wait(() => fs.existsSync(path.join(downloads, 'iris-skill.json')), 'real skill descriptor download');
    const skillBundle = JSON.parse(fs.readFileSync(path.join(downloads, 'iris-skill.json')));
    assert.equal(skillBundle.connectionId, managedConnectionId); assert.equal(skillBundle.tools.length, 8); assert(!Object.hasOwn(skillBundle, 'accessToken')); assert(!Object.hasOwn(skillBundle, 'files'));
    await check('skill download clears its preview and accurately reports not installed', "document.querySelector('#connection-skill-result').hidden&&!document.querySelector('#connection-skill-preview').value&&document.querySelector('#connections-feedback').textContent.includes('尚未安装')");
    await evaluate("document.querySelector('#connection-template').value='';document.querySelector('#connection-template').dispatchEvent(new Event('change'));document.querySelector('#connection-format').value='mcpServers'");
    await evaluate("document.querySelector('#connection-transport').value='http';document.querySelector('#connection-transport').dispatchEvent(new Event('input'))");
    await check('changing export options clears the old preview', "document.querySelector('#connection-export-result').hidden&&!document.querySelector('#connection-configuration').value");
    await click('#connection-export-button'); await wait(() => evaluate("!document.querySelector('#connection-export-result').hidden"), 'http export');
    const exported = JSON.parse(await evaluate("document.querySelector('#connection-configuration').value"));
    exportedToken = exported.mcpServers.iris.headers.Authorization.slice(7);
    assert.equal(exported.mcpServers.iris.url, session.origin + '/mcp');
    await check('exported HTTP credentials are labelled and never enter login or persistent storage', `document.querySelector('#connection-export-note').textContent.includes('密钥')&&Object.keys(localStorage).every(k=>k==='iris.panel.appearance.v0')&&Object.keys(sessionStorage).every(k=>k==='iris.workbench.session.v0')&&sessionStorage.getItem('iris.workbench.session.v0')===${JSON.stringify(session.accessToken)}&&!JSON.stringify(sessionStorage).includes(${JSON.stringify(exportedToken)})&&!location.search`);
    await click('#connection-download');
    await wait(() => fs.existsSync(path.join(downloads, 'iris-mcp.json')), 'real configuration download');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(downloads, 'iris-mcp.json'))), exported);
    await check('download clears the credential preview', "document.querySelector('#connection-export-result').hidden&&!document.querySelector('#connection-configuration').value");
    const remote = httpMcpClient(session.origin, exportedToken, { name: 'Any brand / actual MCP' });
    await remote.initialize(); await remote.call('iris_core_models', {});
    await click('#connections-refresh');
    await wait(() => evaluate("document.querySelector('#connection-state').textContent==='使用过'"), 'declared client fact');
    await check('real MCP declaration is separate from bridge and unproven liveness', "document.querySelector('#connection-facts').textContent.includes('Any brand / actual MCP')&&document.querySelector('#connection-facts').textContent.includes('Iris HTTP MCP bridge')&&document.querySelector('#connection-facts').textContent.includes('iris.mcp')&&document.querySelector('#connection-facts').textContent.includes('不表示持续在线')");
    await click('[data-connection-view="settings"]'); await evaluate("document.querySelector('#connection-name').value='Renamed workspace'");
    await click('#connection-media input[value="image"]'); await click('#connection-save');
    await wait(() => evaluate("document.querySelector('.connection-item strong').textContent==='Renamed workspace'&&!document.querySelector('#connection-save').disabled"), 'save changed grant');
    assert.equal((await remote.request('tools/list')).tools.length, 2);
    await check('saved capability change is visible and tools remain collapsed', "document.querySelector('#connection-tool-count').textContent==='2 个可用'&&!document.querySelector('#connection-tool-details').open&&document.querySelector('#connections-feedback').textContent.includes('已保存')");
    // Hold an actual export response. A hidden-and-reopened tab must not reveal it later.
    await click('[data-connection-view="delivery"]');
    await cdp('Fetch.enable', { patterns: [{ urlPattern: session.origin + '/api/v0/connection-management/connections/*/export', requestStage: 'Response' }] });
    await click('#connection-export-button'); await wait(() => pausedResponses.length > 0, 'held export response');
    await click('#media-tab'); await click('#connections-tab');
    await cdp('Fetch.continueRequest', { requestId: pausedResponses.shift() }); await cdp('Fetch.disable');
    await wait(() => evaluate("!document.querySelector('#connection-export-button').disabled"), 'released export response');
    await check('a late export cannot reveal credentials after leaving the tab', "document.querySelector('#connection-export-result').hidden&&!document.querySelector('#connection-configuration').value");
    await click('#connection-skill-details>summary');
    await cdp('Fetch.enable', { patterns: [{ urlPattern: session.origin + '/api/v0/connection-management/connections/*/skill', requestStage: 'Response' }] });
    await click('#connection-skill-generate'); await wait(() => pausedResponses.length > 0, 'held skill response');
    await click('#media-tab'); await click('#connections-tab');
    await cdp('Fetch.continueRequest', { requestId: pausedResponses.shift() }); await cdp('Fetch.disable');
    await wait(() => evaluate("!document.querySelector('#connection-skill-generate').disabled"), 'released skill response');
    await check('a late skill snapshot clears pending feedback without repopulating a cleared view', "document.querySelector('#connection-skill-result').hidden&&!document.querySelector('#connection-skill-preview').value&&!document.querySelector('#connections-feedback').textContent.includes('正在处理')");
    await click('[data-connection-view="settings"]');
    for (const width of [390, 320]) {
      await dimensions(width); await measure('connections-mobile-' + width); await capture('connections-mobile-' + width);
      await click('#connection-tool-details>summary');
      await wait(() => evaluate("document.querySelector('#connection-tool-details .disclosure').textContent==='收起'"), 'tool disclosure toggle event');
      await check('tool disclosure expands once at ' + width, "document.querySelector('#connection-tool-details').open&&document.querySelector('#connection-tool-details .disclosure').textContent==='收起'");
      await measure('connections-mobile-expanded-' + width); await click('#connection-tool-details>summary');
    }
    await toggleTheme(); await capture('connections-dark'); await toggleTheme();
    await click('[data-connection-view="details"]'); await click('#connection-revoke');
    await check('revocation requires an explicit local confirmation', "!document.querySelector('#connection-revoke-confirm').hidden&&document.querySelector('#connection-state').textContent==='使用过'");
    await click('#connection-revoke-yes');
    await wait(() => evaluate("document.querySelector('#connection-state').textContent==='已撤销'"), 'revoked connection');
    await assert.rejects(remote.request('tools/list'), error => error.status === 401);
    await check('revoked connection keeps history and disables export/edit', "document.querySelectorAll('.connection-item').length===1&&document.querySelector('#connection-fields').disabled&&document.querySelector('#connection-export').hidden");
    await click('#connection-new'); await evaluate("document.querySelector('#connection-name').value='Renamed workspace'"); await click('#connection-save');
    await wait(() => evaluate("document.querySelectorAll('.connection-item').length===2&&!document.querySelector('#connection-save').disabled"), 'second same named profile');
    assert.notEqual(await evaluate("document.querySelector('.connection-item[aria-current=true]').dataset.connectionId"), managedConnectionId);
    await click('#studio-tab'); await dimensions(1366, 900);
  }
  await click(`[data-run-id="${unstarted.run.id}"]`); await readyRun(unstarted.run.id);
  await check('unstarted real Run stays unsubmitted and disables download', "document.querySelector('#status-title').textContent==='已保存，尚未开始'&&document.querySelector('#download').disabled&&document.querySelector('#output-image').hidden&&testBlobs.size===1");
  // Rapid switches exercise request cancellation and stale-response ownership against the real API.
  await evaluate(`for(let i=0;i<6;i++)document.querySelector('[data-run-id="'+${JSON.stringify(chosen.run.id)}+'"]').click();document.querySelector('[data-run-id="'+${JSON.stringify(unstarted.run.id)}+'"]').click()`);
  await readyRun(unstarted.run.id);
  await check('late history responses cannot replace the final Run', `document.querySelector('#status-title').textContent==='已保存，尚未开始'&&location.hash===${JSON.stringify('#' + unstarted.run.id)}`);
  await click(`[data-run-id="${chosen.run.id}"]`); await readyRun(chosen.run.id);
  await click('#refresh'); await readyRun(chosen.run.id);
  await check('refresh preserves the same Run and local selection', `location.hash===${JSON.stringify('#' + chosen.run.id)}&&document.querySelector('#status-title').textContent==='已选择结果'`);
  // Hold a genuine list response to prove that a later explicit history click wins over refresh.
  await wait(() => evaluate("!document.querySelector('#refresh').disabled"), 'refresh finished');
  await cdp('Fetch.enable', { patterns: [{ urlPattern: session.origin + '/api/v0/runs?limit=20', requestStage: 'Response' }] });
  await click('#refresh'); await wait(() => pausedResponses.length > 0, 'held history response');
  await click(`[data-run-id="${unstarted.run.id}"]`); await readyRun(unstarted.run.id);
  await cdp('Fetch.continueRequest', { requestId: pausedResponses.shift() }); await cdp('Fetch.disable');
  await wait(() => evaluate("!document.querySelector('#refresh').disabled"), 'released history response');
  await check('a late refresh cannot undo a newer explicit history selection', `location.hash===${JSON.stringify('#' + unstarted.run.id)}&&document.querySelector('#status-title').textContent==='已保存，尚未开始'`);
  await click(`[data-run-id="${chosen.run.id}"]`); await readyRun(chosen.run.id);
  for (const width of [390, 320]) {
    await dimensions(width); await measure('mobile-' + width); await capture('mobile-' + width);
    await click('#run-details>summary'); await measure('mobile-' + width + '-expanded'); await click('#run-details>summary');
  }
  await toggleTheme(); await capture('mobile-320-dark'); await toggleTheme();
  await click('#disconnect');
  await check('disconnect releases Blob URLs and private view contents', "testBlobs.size===0&&document.querySelector('#workspace').hidden&&!document.querySelector('#prompt').textContent&&!document.querySelector('#token').value");
  await click('#paste-panel>summary');
  await evaluate(`document.querySelector('#token').value=${JSON.stringify(session.accessToken)}`); await click('#connect'); await readyRun(chosen.run.id);
  await cdp('Page.reload');
  await waitForMount('reload mount'); await readyRun(chosen.run.id);
  await check('reload validates the retained tab login and restores the original Run', `location.hash===${JSON.stringify('#' + chosen.run.id)}&&document.querySelector('#connection').hidden&&!document.querySelector('#token').value&&Object.keys(localStorage).every(k=>k==='iris.panel.appearance.v0')&&sessionStorage.getItem('iris.workbench.session.v0')===${JSON.stringify(session.accessToken)}`);
  const oldPort = Number(new URL(session.origin).port);
  await api.dispose(); api = createLocalReadApi(apiOptions); session = await api.start({ port: oldPort });
  const newToken = path.join(out, 'restarted-token'); writeLocalApiTokenFile(newToken, session.accessToken, dataRoot);
  await click('#refresh');
  await wait(() => evaluate("!document.querySelector('#connection').hidden&&document.querySelector('#feedback').textContent.includes('失效')"), 'token invalidation after service restart');
  await chooseToken(newToken); await readyRun(chosen.run.id);
  if (management) {
    await click('#connections-tab');
    await wait(() => evaluate("document.querySelectorAll('.connection-item').length===2"), 'restored managed profiles');
    await click('[data-connection-id="' + managedConnectionId + '"]');
    await check('service restart preserves revoked profile and clears runtime instances', "document.querySelector('#connection-state').textContent==='已撤销'&&document.querySelector('#connection-facts').textContent.includes('无握手实例')");
    await check('service restart preserves imported templates without scanning the client', "document.querySelector('#connection-template').options.length===2&&document.querySelector('#connection-template').options[1].textContent.includes('My client')");
    await assert.rejects(httpMcpClient(session.origin, exportedToken).request('tools/list'), error => error.status === 401);
    await click('#studio-tab');
  }
  report.checks.push('service restart invalidates the old token; reconnect restores the same durable Run');
  assert(report.requests.every(request => request.method === 'GET' || management && request.method === 'POST'
    && /^\/api\/v0\/connection-management\/(?:templates|connections(?:\/[a-f0-9-]{36}\/(?:update|revoke|export|skill))?)$/.test(new URL(request.url).pathname)), 'browser writes are limited to explicit owner connection management');
  assert(report.requests.every(request => request.url.startsWith('blob:') || new URL(request.url).origin === session.origin), 'no external requests');
  assert(report.requests.every(request => !request.url.includes(session.accessToken)), 'token never appears in request URLs');
  assert.deepEqual(report.browserErrors, [], 'no uncaught browser exceptions or native dialogs');
  assert.deepEqual(tree(dataRoot), before); assert.deepEqual(readFlowEvents(dataRoot), eventsBefore);
  report.checks.push('browser navigation, refresh, download and restart leave Core and Provider events unchanged');
  report.core = { before, after: tree(dataRoot), eventsBefore, eventsAfter: readFlowEvents(dataRoot) };
  if (args.includes('--recovery')) {
    await verifyWebRecoveryBrowser({ out, dataRoot, chosenRunId: chosen.run.id, cdp, evaluate, click, wait, chooseToken, readyRun,
      tree, report, save, dimensions, measure, capture, restart: async (root, executionPorts) => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi({ dataRoot: root, serveWorkbench: true, allowExecution: true, allowSelection: true, executionPorts });
        session = await api.start({ port }); return session;
      } });
    assert.deepEqual(report.browserErrors, [], 'recovery has no uncaught browser exceptions or dialogs');
  }
  if (args.includes('--creation')) {
    await verifyWebCreationBrowser({ out, cdp, evaluate, click, wait, waitForMount, chooseToken, readyRun, report, save, tree,
      dimensions, measure, capture, pausedResponses, restart: async (root, executionPorts, providerConfigPath, modes = {}) => {
        const port = Number(new URL(session.origin).port); await api.dispose();
        api = createLocalReadApi({ dataRoot: root, serveWorkbench: true, allowExecution: true, allowSelection: true,
          ...modes, executionPorts, providerConfigPath }); session = await api.start({ port }); return session;
      } });
  }
  }
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.failure = error.stack; process.exitCode = 1;
  save();
  if (report.browserStartup?.status === 'ready' && socket?.readyState === WebSocket.OPEN) {
    try { report.failureView = await evaluate("({detailsOpen:document.querySelector('#run-details')?.open,disclosure:document.querySelector('#run-details .disclosure')?.textContent,feedback:document.querySelector('#feedback')?.textContent,hash:location.hash,connectionState:document.querySelector('#connection-state')?.textContent,connectionFeedback:document.querySelector('#connections-feedback')?.textContent,selectedConnection:document.querySelector('.connection-item[aria-current=true]')?.dataset.connectionId,toolsOpen:document.querySelector('#connection-tool-details')?.open,toolDisclosure:document.querySelector('#connection-tool-details .disclosure')?.textContent,fieldsetDisabled:document.querySelector('#connection-fields')?.disabled})"); }
    catch (diagnosticError) { report.diagnosticError = diagnosticError.message; }
  }
} finally {
  if (browser) report.browserCleanup = { before: { closed: browserClosed, exitCode: browser.exitCode, signalCode: browser.signalCode,
    portFileExists: fs.existsSync(path.join(profile, 'DevToolsActivePort')) }, signalsRequested: [] };
  if (socket) socket.close();
  for (const request of pending.values()) { clearTimeout(request.timer); request.reject(new Error('Browser verification ended')); }
  pending.clear();
  if (browser?.pid && !browserClosed) {
    report.browserCleanup.signalsRequested.push('SIGTERM');
    try { if (process.platform === 'win32') browser.kill('SIGTERM'); else process.kill(-browser.pid, 'SIGTERM'); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
    await Promise.race([closed, sleep(4000)]);
    if (!browserClosed) { report.browserCleanup.signalsRequested.push('SIGKILL'); browser.kill('SIGKILL'); await closed; }
  }
  if (api) await api.dispose(); await app.dispose(); await new Promise(resolve => browserLog.end(resolve)); save();
  console.log(JSON.stringify({ status: report.status, checks: report.checks.length, screenshots: report.screenshots.length, output: out,
    ...(report.modeClosure ? { modeChecks: report.modeClosure.checks.length } : {}),
    ...(report.panelC3 ? { panelChecks: report.panelC3.checks.length } : {}),
    ...(report.imageGeneration ? { generationChecks: report.imageGeneration.checks.length } : {}),
    ...(report.comfyui ? { comfyChecks: report.comfyui.checks.length } : {}),
    ...(report.panelFeedback ? { feedbackChecks: report.panelFeedback.checks.length } : {}),
    ...(report.webLogin ? { loginChecks: report.webLogin.checks.length } : {}),
    ...(report.audio ? { audioChecks: report.audio.checks.length } : {}),
    ...(report.overview ? { overviewChecks: report.overview.checks.length } : {}),
    ...(report.capabilityCatalog ? { catalogChecks: report.capabilityCatalog.checks.length } : {}),
    ...(report.mcpOnboarding ? { onboardingChecks: report.mcpOnboarding.checks.length } : {}),
    ...(report.pluginPanel ? { pluginPanelChecks: report.pluginPanel.checks.length } : {}),
    ...(report.pluginBusiness ? { pluginBusinessChecks: report.pluginBusiness.checks.length } : {}),
    ...(report.pluginStarter ? { pluginStarterChecks: report.pluginStarter.checks.length } : {}),
    ...(report.providerCredentials ? { credentialChecks: report.providerCredentials.checks.length } : {}),
    ...(report.pluginStatus ? { pluginStatusChecks: report.pluginStatus.checks.length } : {}),
    ...(report.failure ? { failure: report.failure } : {}) }, null, 2));
}
