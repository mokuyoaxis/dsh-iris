/**
 * dsh-iris 真实 lint（阶段 0：把占位脚本换成可执行的检查）。
 * 运行：npm run lint   （= node tests/lint.mjs）
 *
 * 三层检查，零依赖：
 *   ① 语法：对 lib/、plugins/、tests/ 及开发脚本/模板的 .js/.mjs 逐个 node --check；
 *   ② 结构防回归：守卫本阶段刚做的可靠性契约，防止未来改动悄悄退化：
 *      - api.js 不再泄露绝对路径（buildState 无 home: 字段）
 *      - media.js 具备 Accept-Ranges / createReadStream（Range 流式在）
 *      - tasks.js / config.js 具备 .corrupted- 损坏隔离
 *      - client.js 只有一份状态轮询（三个座位共享 pub/sub）
 *   ③ 文档守卫：README/CHANGELOG/docs 的相对链接不得指向仓库外（发布后必死链，
 *      曾漏掉 ../ai-paint）、仓库内目标必须真实存在；且折叠进 CHANGELOG 的里程碑明细
 *      不得回流 README。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLintTrace, recordLintTrace } from '../scripts/lint-trace.mjs';
import { resolveLintConcurrency, runSyntaxChecks } from '../scripts/lint-syntax.mjs';
import { DSH_SUPPORT_RANGE } from '../lib/dsh-compatibility.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const failures = [];
const traceFile = process.env.IRIS_LINT_TRACE_FILE || createLintTrace(root);
const started = performance.now();
let phase;
const trace = (event, details = {}) => recordLintTrace(traceFile, event, {
  elapsedMs: Math.round(performance.now() - started), phase, ...details
});
const stage = (name, details = {}) => {
  phase = name;
  trace('stage', details);
  console.log(`[lint] ${name} (${Math.round(performance.now() - started)} ms)`);
};
trace('start', { parentPid: process.ppid, node: process.version, platform: process.platform, arch: process.arch });
console.log(`[lint] 现场日志：${path.relative(root, traceFile)}`);
process.once('beforeExit', () => trace('beforeExit'));
process.once('exit', code => trace('exit', { code }));
stage('discovery');

function walk(dir) {
  trace('walk', { directory: path.relative(root, dir) });
  const out = [];
  for (const f of fs.readdirSync(dir)) {
    if (f === 'node_modules') continue;
    const p = path.join(dir, f);
    const st = fs.statSync(p);
    if (st.isDirectory()) out.push(...walk(p));
    else if (/\.(js|mjs)$/.test(f)) out.push(p);
  }
  return out;
}

/* ---------- ① 语法检查 ---------- */
const files = [...walk(path.join(root, 'lib')), ...walk(path.join(root, 'bin')), ...walk(path.join(root, 'tests')), ...walk(path.join(root, 'scripts')),
  ...walk(path.join(root, 'prototypes/workbench')), ...walk(path.join(root, 'templates')), ...walk(path.join(root, 'plugins'))];
const syntaxConcurrency = resolveLintConcurrency();
stage('syntax', { files: files.length, concurrency: syntaxConcurrency });
const syntaxResults = await runSyntaxChecks(files, {
  concurrency: syntaxConcurrency,
  timeoutMs: 30000,
  onStart({ sequence, file }) {
    trace('syntax-start', { sequence, file: path.relative(root, file) });
  },
  onSpawned({ sequence, file, childPid, timeoutMs }) {
    trace('syntax-spawned', { sequence, file: path.relative(root, file), childPid, timeoutMs });
  },
  onEnd({ sequence, file, durationMs, result }) {
    const rel = path.relative(root, file);
    trace('syntax-end', {
      sequence, file: rel, childPid: result.pid, durationMs,
      status: result.status, signal: result.signal, ...(result.errorCode ? { errorCode: result.errorCode } : {})
    });
    if (durationMs >= 1000) console.warn(`[lint] 慢检查：${rel} (${durationMs} ms)`);
  }
});
for (const r of syntaxResults) {
  if (r.status !== 0) {
    const rel = path.relative(root, r.file);
    failures.push(`${r.timedOut ? '语法检查超过30秒' : '语法检查失败'} ${rel}:\n${(r.stderr || r.stdout || r.message || '').trim()}`);
  }
}
if (files.length === 0) failures.push('未找到任何 .js/.mjs 文件');

/* ---------- ② 结构防回归 ---------- */
stage('structure');
const read = (rel) => {
  trace('read', { file: rel });
  return fs.readFileSync(path.join(root, rel), 'utf8');
};

const localApiModules = fs.readdirSync(path.join(root, 'lib', 'local-api'))
  .filter(name => name.endsWith('.js')).sort().map(name => `lib/local-api/${name}`);

/* Core 候选不得反向导入 DSH/Cordis 运行时。 */
for (const rel of [
  'lib/application-runtime.js', 'lib/flow-store.js', 'lib/image-flow.js', 'lib/local-api.js', ...localApiModules, 'lib/local-api-projection.js',
  'lib/creation-request-store.js', 'lib/local-creation.js',
  'lib/local-request-root.js', 'lib/operation-store.js', 'lib/local-operations.js',
  'lib/operation-runner.js', 'lib/execution-ownership.js', 'lib/configured-image-runtime.js',
  'lib/core-connections.js', 'lib/core-connection-store.js', 'lib/core-service-client.js', 'lib/core-bridge-tools.js', 'lib/dsh-service-bridge.js',
  'lib/connection-template.js', 'lib/connection-skill.js',
  'lib/mcp-bridge.js', 'lib/mcp-server.js', 'lib/mcp-http.js', 'lib/mcp-config.js', 'lib/core-bridge-selection.js',
  'lib/model-port-contract.js', 'lib/model-invoker.js', 'lib/prompt-optimizer-core.js', 'lib/vision-core.js',
  'lib/model-call-runtime.js', 'lib/http-vision-model-adapter.js', 'lib/dsh-vision-model-adapter.js', 'lib/vision-model-routing.js',
  'lib/ocr.js', 'lib/ocr-model-routing.js',
  'lib/vision-flow-input.js', 'lib/vision-provider-adapter.js',
  'lib/locate.js', 'lib/summarize.js', 'lib/summary-input.js', 'lib/vision-input.js', 'lib/composite-vision-routing.js',
  'lib/generation-input.js', 'lib/headless-vision.js', 'lib/video-input.js', 'lib/chromium-browser.js', 'lib/provider-config-service.js', 'lib/task-wait.js', 'lib/core-maintenance.js',
  'lib/task-semantics.js', 'lib/provider-contract.js', 'lib/provider-adapter.js',
  'lib/provider-adapters.js', 'lib/provider-task-runner.js', 'lib/host-contract.js', 'lib/host-runtime.js', 'lib/core-contract.js', 'lib/core-runtime.js', 'lib/core-tasks.js', 'lib/core-artifacts.js', 'lib/core-artifact-store.js', 'lib/command-service.js', 'lib/doctor.js', 'lib/core-user-projection.js'
]) {
  const source = read(rel);
  if (/@deepseek-ai\/|from ['"](?:cordis|dsh)/.test(source)) {
    failures.push(rel + ' 不得导入 DSH/Cordis 运行时');
  }
}

for (const rel of ['lib/local-api.js', ...localApiModules, 'lib/local-api-projection.js']) {
  if (/\bfrom\s+['"][^'"]*prototypes\//.test(read(rel))) failures.push(rel + ' 不得依赖不入包的 Demo 源码');
}

// 已迁移消费者不能重新进入 legacy 视觉模型链。
for (const rel of ['lib/index.js', 'lib/actions.js', 'lib/locate.js', 'lib/summarize.js', 'lib/ocr.js']) {
  if (/\b(?:askWithBackends|buildVisionBackends)\s*\(/.test(read(rel))) {
    failures.push(rel + ' 不得调用 legacy 视觉模型链');
  }
}

// Model Port 共享层只能依赖本轮纯契约，不可反向读取 Host、配置、Store 或协议。
for (const rel of ['lib/model-port-contract.js', 'lib/model-invoker.js', 'lib/prompt-optimizer-core.js', 'lib/prompt-local-format.js', 'lib/prompt-changes.js', 'lib/vision-core.js', 'lib/model-call-runtime.js']) {
  const source = read(rel);
  const imports = [...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map(match => match[1]);
  const expected = rel.endsWith('prompt-optimizer-core.js') ? ['./model-invoker.js', './model-port-contract.js', './prompt-local-format.js']
    : rel.endsWith('vision-core.js') ? ['./model-invoker.js', './model-port-contract.js']
    : rel.endsWith('model-call-runtime.js') ? ['./model-port-contract.js']
    : rel.endsWith('model-invoker.js') ? ['./model-port-contract.js'] : [];
  if (JSON.stringify(imports) !== JSON.stringify(expected)
      || /\b(?:require|import)\s*\(|\bimport\s*['"]/.test(source)
      || /\bprocess\.(?:env|cwd)|\bfetch\s*\(/.test(source)) {
    failures.push(rel + ' 不得引入 Host、配置、Store、动态依赖或网络副作用');
  }
}

const actionSource = read('lib/actions.js');
const vendorName = /\b(?:dashscope|aliyun|wan\d|qwen-|gpt-image|gemini|grok|Cherry)/i;
const codeLines = (source) => source.split('\n').filter((line) => !/^\s*(?:\/\/|\/\*|\*)/.test(line));
for (const rel of [
  ...fs.readdirSync(path.join(root, 'lib')).filter((name) => /^core-.*\.js$/.test(name)).map((name) => 'lib/' + name),
  'lib/command-service.js', 'lib/generation-input.js', 'lib/provider-contract.js', 'lib/provider-adapter.js',
  'lib/model-port-contract.js', 'lib/model-invoker.js', 'lib/prompt-optimizer-core.js', 'lib/vision-core.js'
]) {
  const lines = codeLines(read(rel)).filter((line) =>
    // Credential redaction recognizes vendor prefixes; it never selects a provider or model.
    !(rel === 'lib/provider-contract.js' && line.startsWith('const SECRET_VENDOR = ')));
  if (lines.some((line) => vendorName.test(line))) failures.push(rel + ' 的 Core 契约不得包含厂商选型字面量');
}
const modelLiteral = /\b(?:wan\d|qwen-|gpt-image|Cherry)/i;
for (const [start, end] of [
  ['function selectProviders(', 'function taskActionError('],
  ['function videoRoute(', 'function simpleModelRoute('],
  ['function simpleModelRoute(', '/** 重新观察'],
  ['async function submitCoreTts(', '/* ----------'],
  ["register('tts',", "register('"],
  ["register('transcribe',", "register('"]
]) {
  const from = actionSource.indexOf(start);
  const next = actionSource.indexOf(end, from + start.length);
  const selected = actionSource.slice(from, next < 0 ? undefined : next);
  if (from < 0 || codeLines(selected).some((line) => modelLiteral.test(line))) {
    failures.push('Host 选型必须使用配置模型：' + start);
  }
}
const visionSource = read('lib/vision.js');
if (codeLines(visionSource).some((line) => modelLiteral.test(line))) failures.push('视觉选型不得注入厂商默认模型');
if (!modelLiteral.test("const model = configured || 'qwen-test';")
    || !vendorName.test("const protocol = 'dashscope';")) failures.push('厂商选型守卫反向校验失败');
for (const rel of ['lib/actions.js', 'bin/dsh-iris.js']) {
  const source = read(rel);
  const bypassedProviderOps = source.match(/\b(?:submitImage|generateImageMultimodal|openAiGenerateImage|startImageGeneration|submitVideo|submitTranscription|synthesizeTts|pollTask|pollTranscriptionTask|downloadTo|listModels|uploadTempFile)\b/g) || [];
  if (bypassedProviderOps.length) {
    failures.push(rel + ' 的 Provider 生命周期与输入准备必须经 Provider Adapter：' + [...new Set(bypassedProviderOps)].join(', '));
  }
}

/* Host 消费者只接收命名端口；原始 ctx 访问只允许留在 DSH Adapter/入口。 */
for (const rel of ['lib/actions.js', 'lib/api.js', 'lib/prompt-optimizer.js', 'lib/vision.js', 'lib/bundled-skills.js']) {
  const source = read(rel);
  if (/ctx\.get|ctx\.(?:tools|skills|slots)/.test(source)) {
    failures.push(rel + ' 不得读取原始 DSH ctx 服务');
  }
}
const clientSource = read('lib/client.js');
if (!clientSource.includes('function clientSlotsPort(ctx)')
    || (clientSource.match(/ctx\.slots/g) || []).length !== 1) {
  failures.push('lib/client.js 的 ctx.slots 只能存在于 clientSlotsPort 适配边界及其说明');
}
const packageJson = JSON.parse(read('package.json'));
/* npm 11 会在发布清单中把 `./` 前缀归一化掉，因此这里比较归一化后的相对路径，
   而不是要求某一种字面写法；包内真实路径仍必须是 bin/dsh-iris.js 与 lib/doctor.js。 */
const relativePath = (value) => (typeof value === 'string' ? value.replace(/^\.\//, '') : value);
if (!packageJson.bin
    || relativePath(packageJson.bin['dsh-iris']) !== 'bin/dsh-iris.js'
    || relativePath(packageJson.exports?.['./doctor']) !== 'lib/doctor.js') {
  failures.push('package.json 缺少离线 dsh-iris CLI 或 ./doctor 公开导出');
}
if (!clientSource.includes("var IRIS_CLIENT_VERSION = '" + packageJson.version + "'")) {
  failures.push('lib/client.js 的 Host Doctor 客户端版本必须与 package.json 一致');
}
const cliSource = read('bin/dsh-iris.js');
for (const phrase of ['run crop', 'media diff', 'media frames', 'run image', 'run video', 'run tts', 'run transcribe', 'task inspect', 'task list', 'task observe', 'task redeliver', 'task cancel', 'task retry', '--confirm-billing', 'artifact inspect', 'artifact list', 'artifact export', 'artifact rebuild', '--data-root']) {
  if (!cliSource.includes(phrase)) failures.push('bin/dsh-iris.js 缺少 headless CLI 契约：' + phrase);
}


const api = read('lib/api.js');
if (/iris\.home\b/.test(api)) {
  failures.push('lib/api.js buildState 仍泄露 iris.home 绝对路径');
}
if (!/serveTaskDetail/.test(api) || !/\/iris\/api\/task\//.test(api)) {
  failures.push('lib/api.js 缺少 /iris/api/task/:id 详情端点（阶段 4 抽屉）');
}
if (!/state\/events/.test(api) || !/serveSse/.test(api) || !/closeAllSse/.test(api)) {
  failures.push('lib/api.js 缺少 SSE 状态推送端点（阶段 4：/iris/api/state/events + serveSse + closeAllSse）');
}
if (!api.includes('/iris/api/doctor') || !api.includes('/iris/api/host-client') || !/hostRuntimeEvidence/.test(api)) {
  failures.push('lib/api.js 缺少零网络 Host Doctor 或受限客户端握手端点');
}

if (!api.includes('/iris/api/core/snapshot') || !/coreSnapshotForDsh/.test(api)) {
  failures.push('lib/api.js 缺少阶段六 Core Task/Artifact 只读快照端点');
}

const media = read('lib/media.js');
if (!/'Accept-Ranges'/.test(media) || !/createReadStream/.test(media) || !/parseRange/.test(media)) {
  failures.push('lib/media.js 缺少 Range 流式契约（Accept-Ranges / createReadStream / parseRange）');
}

const adapters = read('lib/adapters.js');
if (!/dashscopeApiBase\(baseUrl\)/.test(adapters) || /res\.arrayBuffer\(\)/.test(adapters)) {
  failures.push('lib/adapters.js 必须绑定 DashScope 官方端点并保持下载流式落盘');
}

const guardSrc = read('lib/guard.js');
if (!/IRIS_TRUSTED_HOSTS/.test(guardSrc) || !/isTrustedHost/.test(guardSrc)) {
  failures.push('lib/guard.js 必须默认执行 Host 信任边界');
}

const privateStorage = read('lib/private-storage.js');
if (!/hardenPrivateTree/.test(privateStorage) || !/0o700/.test(privateStorage) || !/0o600/.test(privateStorage)) {
  failures.push('lib/private-storage.js 缺少 0700/0600 与既有树收紧契约');
}

const tasks = read('lib/tasks.js');
const config = read('lib/config.js');
if (!/privateSibling\(file, 'corrupted'\)/.test(tasks) || !/privateSibling\(file, 'corrupted'\)/.test(config)) {
  failures.push('tasks.js / config.js 必须包含 .corrupted- 损坏隔离');
}

const client = read('lib/client.js');
const pollCount = (client.match(/setInterval\(load/g) || []).length;
if (pollCount !== 1) {
  failures.push(`lib/client.js 状态轮询应为 1 份兜底（SSE 为主通道），实际 setInterval(load) 出现 ${pollCount} 次`);
}
if (!/new EventSource\(['"]\/iris\/api\/state\/events['"]\)/.test(client)) {
  failures.push('lib/client.js 缺少 SSE 主通道（EventSource /iris/api/state/events）');
}
if (!/sharedSource\.close\(\)/.test(client)) {
  failures.push('lib/client.js 缺少 SSE 连接清理（sharedSource.close()）');
}
if (!/sharedSource\.onmessage/.test(client)) {
  failures.push('lib/client.js 缺少 SSE onmessage 处理');
}
if (!/setInterval\(load, 30000\)/.test(client)) {
  failures.push('lib/client.js 缺少兜底轮询（setInterval(load, 30000)）');
}
if (!/closest\(['\"]\.iris-bubble-btn['\"]\)/.test(client)) {
  failures.push('lib/client.js 缺少面板交互隔离（.iris-bubble-btn closest 守卫）');
}
if (!/addEventListener\(['\"]resize['\"]/.test(client)) {
  failures.push('lib/client.js 缺少窗口 resize 重约束监听');
}

if (!/function CoreRuntimePanel\(\)/.test(client)
    || !client.includes("fetch('/iris/api/core/snapshot?limit=12')")
    || !client.includes("fetch('/iris/api/core/snapshot?limit=200')")
    || !client.includes("React.createElement(CoreRuntimePanel, {})")
    || !/function coreTaskState\(task\)/.test(client)
    || !client.includes("var openPair = React.useState(false)")
    || !client.includes("'复制 Task ID'")
    || !client.includes("'打开作品'")) {
  failures.push('lib/client.js 缺少统一 Core 作品视图或只读运行事实接线');
}

const index = read('lib/index.js');
const dshCoreAdapter = read('lib/dsh-core-adapter.js');
if (/cropImage\s*\(/.test(actionSource) || /cropImage\s*\(/.test(index)
    || !/cropForDsh\s*\(/.test(actionSource) || !/cropForDsh\s*\(/.test(index)) {
  failures.push('DSH crop 消费者必须经 dsh-core-adapter，而不是直接调用像素层');
}
if (/pixelDiff\s*\(/.test(actionSource) || /pixelDiff\s*\(/.test(index)
    || !/diffForDsh\s*\(/.test(actionSource) || !/diffForDsh\s*\(/.test(index)) {
  failures.push('DSH diff 消费者必须经 dsh-core-adapter 调用 Core Command');
}
for (const [source, start, end] of [
  [actionSource, "register('video_frames',", "register('media_summarize',"],
  [index, "name: 'iris_video_frames'", "name: 'iris_media_summarize'"]
]) {
  const section = source.slice(source.indexOf(start), source.indexOf(end));
  if (!/framesForDsh\s*\(/.test(section) || /(?:extractFrames|probeVideo)\s*\(/.test(section)) {
    failures.push('DSH 独立抽帧消费者必须经 Core Command，摘要链保持原有边界');
  }
}
for (const rel of ['bin/dsh-iris.js', 'lib/actions.js', 'lib/command-service.js']) {
  const source = read(rel);
  const importsNormalizer = rel === 'bin/dsh-iris.js'
    ? /\{[^}]*\bnormalizeGenerationInput\b[^}]*\}\s*=\s*await import\(['"]\.\.\/lib\/generation-input\.js['"]\)/.test(source)
    : /import\s*\{[^}]*\bnormalizeGenerationInput\b[^}]*\}\s*from\s*['"]\.\/generation-input\.js['"]/.test(source);
  if (!importsNormalizer || !/normalizeGenerationInput\s*\(/.test(source)) {
    failures.push(rel + ' 的生成/重试参数必须消费共享规范化边界');
  }
}
if (!/createCommandService/.test(dshCoreAdapter) || !/dshCoreDataRoot/.test(dshCoreAdapter)
    || /@deepseek-ai\/|from ['"](?:cordis|dsh)/.test(dshCoreAdapter)) {
  failures.push('lib/dsh-core-adapter.js 必须只负责 profile 数据根、Command 调用和宿主投影');
}
if (!/export function createDshRuntime\(/.test(dshCoreAdapter)
    || !/createApplicationRuntime\(/.test(dshCoreAdapter) || !/application\.run\(/.test(dshCoreAdapter)
    || /\bcreateCoreRuntime\b|\bwriterTail\b|\bproviderHost\b/.test(dshCoreAdapter)
    || /\b(?:let|new Map)\b/.test(dshCoreAdapter.slice(0, dshCoreAdapter.indexOf('export function createDshRuntime(')))) {
  failures.push('DSH Core 装配必须使用实例 Application Runtime，禁止恢复模块级写队列或宿主引用');
}
const dshEntry = read('lib/index.js');
if (!/ctx\.provide\('irisRuntime', core\)/.test(dshEntry) || !/return core\.dispose\(\)/.test(dshEntry)) {
  failures.push('DSH 插件必须持有并异步释放自己的运行时实例');
}
for (const rel of ['lib/actions.js', 'lib/api.js', 'lib/workbench-artifacts.js', 'lib/workbench-management.js']) {
  if (/from ['"]\.\/dsh-core-adapter\.js['"]/.test(read(rel))) {
    failures.push(rel + ' 必须显式接收所属 DSH 实例，禁止模块级适配函数');
  }
}
for (const name of [
  'submitProviderTaskForDsh', 'observeProviderTaskForDsh',
  'inspectProviderTaskForDsh', 'projectCoreTaskForDsh'
]) {
  if (!dshCoreAdapter.includes('function ' + name + '(')) {
    failures.push('lib/dsh-core-adapter.js 缺少阶段六 Provider/Host 投影：' + name);
  }
}
if (!/requireHostPort\(host, 'attachments'/.test(dshCoreAdapter)
    || !/readCoreArtifactBytes/.test(dshCoreAdapter)) {
  failures.push('DSH Core Task 投影必须从已校验 Artifact 读取，并只经命名 attachments 端口输出');
}

/* B 阶段：Core Task 用户侧只读投影收口的结构守卫。 */
const userProjection = read('lib/core-user-projection.js');
if (!/export function projectCoreTaskUserView/.test(userProjection)) {
  failures.push('lib/core-user-projection.js 缺少五类用户状态投影入口');
}
for (const phrase of ['observation_paused', 'delivery_failed', '远端可能仍在运行', 'core:']) {
  if (!userProjection.includes(phrase)) failures.push('lib/core-user-projection.js 缺少投影契约：' + phrase);
}
if (/node:(fs|net|http)/.test(userProjection) || /fetch\s*\(/.test(userProjection)) {
  failures.push('lib/core-user-projection.js 必须是零 IO 纯投影（不得读文件或访问网络）');
}
if (!/projectCoreTaskUserRow/.test(dshCoreAdapter) || !/userTasks/.test(dshCoreAdapter) || !/skipInvalid/.test(dshCoreAdapter)) {
  failures.push('lib/dsh-core-adapter.js 快照必须携带 userTasks 安全投影并支持局部降级');
}
if (!/userState/.test(clientSource) || !/useCoreUserTasks/.test(clientSource)) {
  failures.push('lib/client.js 任务区必须消费 Core userTasks 投影');
}

/* v0.2.0 D1：reobserve 人工单步观察必须全链路同一份 Command Service 实现。 */
{
  const commandService = read('lib/command-service.js');
  if (commandService.includes("'task.reobserve'") !== true
      || !/name === 'task\.observe' \|\| name === 'task\.reobserve'/.test(commandService)) {
    failures.push('lib/command-service.js task.reobserve 必须是 task.observe 的同实现命令名');
  }
  if (!/reobserveProviderTaskForDsh/.test(dshCoreAdapter)
      || !/resolveTaskAdapter: task => configuredAdapterForTask\(task, runtime\.signal\)/.test(dshCoreAdapter)) {
    failures.push('lib/dsh-core-adapter.js reobserve 必须与 Host 观察节拍共用 adapter/binding 解析');
  }
  if (!api.includes("(reobserve|redeliver)") || !/handleCoreTaskManual/.test(api)
      || !/reobserveProviderTaskForDsh/.test(api)) {
    failures.push('lib/api.js 缺少 POST /iris/api/core/task/:id/reobserve（D1 人工单步观察）');
  }
  if (!/export function coreTaskObservable/.test(userProjection) || !/observable:/.test(userProjection)) {
    failures.push('lib/core-user-projection.js 行 DTO 必须携带 observable（与 task.observe 同一受理事实门）');
  }
  if (!/function CoreReobserveButton/.test(clientSource)
      || !clientSource.includes("action: 'reobserve'") || !clientSource.includes('重新观察')) {
    failures.push('lib/client.js 任务区/高级诊断必须提供「重新观察」显式动作');
  }
}

/* v0.2.0 D2：redeliver 重新取回产物必须全链路同一份 Command Service 实现，绝不重新生成。 */
{
  const commandService = read('lib/command-service.js');
  if (commandService.includes("'task.redeliver'") !== true
      || !/name === 'task\.redeliver'/.test(commandService)
      || !/IRIS_TASK_NOT_REDELIVERABLE/.test(commandService)) {
    failures.push('lib/command-service.js 缺少 task.redeliver（succeeded+failed 门，绝不重新生成）');
  }
  if (!/redeliverProviderTaskForDsh/.test(dshCoreAdapter)
      || !dshCoreAdapter.includes("manualTaskCommandForDsh('task.redeliver'")) {
    failures.push('lib/dsh-core-adapter.js redeliver 必须与 Host 观察节拍共用 adapter/binding 解析');
  }
  if (!/redeliver: \{ command: 'task\.redeliver'/.test(api)) {
    failures.push('lib/api.js 缺少 POST /iris/api/core/task/:id/redeliver（D2 重新取回产物）');
  }
  if (!/export function coreTaskRedeliverable/.test(userProjection) || !/redeliverable:/.test(userProjection)) {
    failures.push('lib/core-user-projection.js 行 DTO 必须携带 redeliverable（与 task.redeliver 同一交付事实门）');
  }
  if (!/function CoreRedeliverButton/.test(clientSource)
      || !clientSource.includes("action: 'redeliver'") || !clientSource.includes('重新取回作品')) {
    failures.push('lib/client.js 任务区/高级诊断必须提供「重新取回作品」显式动作');
  }
}

/* v0.2.0 D3：cancel 必须全链路同一份 Command Service 实现，unsupported/unknown 绝不伪造已取消。 */
{
  const commandService = read('lib/command-service.js');
  if (commandService.includes("'task.cancel'") !== true
      || !/name === 'task\.cancel'/.test(commandService)
      || !/IRIS_TASK_NOT_CANCELABLE/.test(commandService)
      || !/IRIS_TASK_CANCEL_ALREADY_REQUESTED/.test(commandService)) {
    failures.push('lib/command-service.js 缺少 task.cancel（受理事实门 + 已请求防重）');
  }
  const coreTasks = read('lib/core-tasks.js');
  if (!/远端事实优先/.test(coreTasks)
      || !/not_supported[\s\S]{0,400}cancelState = 'none'/.test(coreTasks)
      || !/远端事实优先[\s\S]{0,500}succeeded/.test(coreTasks)) {
    failures.push('lib/core-tasks.js recordCoreCancelResult 必须保留三分支与终态竞态守卫（远端事实优先）');
  }
  if (!/cancelProviderTaskForDsh/.test(dshCoreAdapter)
      || !dshCoreAdapter.includes("manualTaskCommandForDsh('task.cancel'")) {
    failures.push('lib/dsh-core-adapter.js cancel 必须与 Host 观察节拍共用 adapter/binding 解析');
  }
  if (!/cancel: \{ command: 'task\.cancel'/.test(api)) {
    failures.push('lib/api.js 缺少 POST /iris/api/core/task/:id/cancel（D3 人工取消）');
  }
  if (!/export function coreTaskCancelable/.test(userProjection) || !/cancelable:/.test(userProjection)) {
    failures.push('lib/core-user-projection.js 行 DTO 必须携带 cancelable（与 task.cancel 同一受理事实门）');
  }
  if (!/function CoreCancelButton/.test(clientSource)
      || !clientSource.includes("action: 'cancel'") || !clientSource.includes('取消任务')
      || !clientSource.includes('window.confirm(props.confirm)')
      || !clientSource.includes('绝不伪造已取消')) {
    failures.push('lib/client.js 取消动作必须带二次确认且明示不伪造已取消');
  }
  if (!clientSource.includes('coreCancelLabel') || !clientSource.includes('供应商已明确确认取消')
      || !clientSource.includes('已请求取消，远端结果未确认')) {
    failures.push('lib/client.js 诊断层必须如实区分取消三种结果态（不得把未确认显示成已取消）');
  }
}

/* v0.2.0 D4：retry as new task 产生新的真实计费——三层都必须有显式确认门，且 Core 不持久化 Prompt。 */
{
  const commandService = read('lib/command-service.js');
  if (commandService.includes("'task.retry'") !== true
      || !/name === 'task\.retry'/.test(commandService)
      || !/IRIS_COMMAND_BILLING_CONFIRM_REQUIRED/.test(commandService)
      || !/confirm_billing !== true/.test(commandService)
      || !/IRIS_TASK_NOT_RETRYABLE/.test(commandService)) {
    failures.push('lib/command-service.js 缺少 task.retry（计费确认门 + 终态未成功交付门）');
  }
  const coreTasks = read('lib/core-tasks.js');
  if (!/retriedFrom/.test(coreTasks) || /prompt\s*[:=]/i.test(coreTasks)) {
    failures.push('lib/core-tasks.js 必须支持 retriedFrom 关系字段且绝不持久化 Prompt');
  }
  const runner = read('lib/provider-task-runner.js');
  if (/prompt/i.test(runner) || !/retriedFrom: input\.retriedFrom/.test(runner)) {
    failures.push('lib/provider-task-runner.js 必须把 retriedFrom 透传给新 Task 且绝不接触 Prompt');
  }
  if (!/retryProviderTaskForDsh/.test(dshCoreAdapter)
      || !/resolveTaskCandidates/.test(dshCoreAdapter)) {
    failures.push('lib/dsh-core-adapter.js retry 必须按当前 assignments/池实况重新解析候选链');
  }
  if (!api.includes('/retry\\/?$') || !/handleCoreTaskRetry/.test(api)
      || !api.includes('confirmBilling !== true')) {
    failures.push('lib/api.js 缺少 POST /iris/api/core/task/:id/retry（请求体必须显式 confirmBilling:true）');
  }
  if (!/export function coreTaskRetryable/.test(userProjection) || !/retryable:/.test(userProjection)) {
    failures.push('lib/core-user-projection.js 行 DTO 必须携带 retryable（终态且未成功交付门）');
  }
    if (!/function CoreRetryButton/.test(clientSource)
      || !clientSource.includes("action: 'retry'") || !clientSource.includes('重试为新任务')
      || !clientSource.includes('将创建一个新任务并可能产生重复生成费用')
      || !clientSource.includes('window.prompt(') || !clientSource.includes('confirmBilling: true')) {
    failures.push('lib/client.js retry 入口必须二次确认重复计费并用 window.prompt 重新收集生成指令');
  }
}

/* v0.2.0 T-10：模型选择原因必须是 Attempt 写前事实，禁止用当前 assignment 事后猜测。 */
{
  const modelsSrc = read('lib/models.js');
  const catalog = read('lib/provider-catalog.js');
  const coreTasks = read('lib/core-tasks.js');
  const runner = read('lib/provider-task-runner.js');
  const cli = read('bin/dsh-iris.js');
  const actions = read('lib/actions.js');
  if (!/export function selectionReasonForModel/.test(modelsSrc)
      || !/selectionReason: 'explicit'/.test(catalog)
      || !/selectionReasonForModel\(configuredPool, capability, assignment, item\)/.test(catalog)) {
    failures.push('模型候选必须在构造时记录 explicit / assignment，保留旧 pool 事实，不能在 task.inspect 时重算');
  }
  if (!/ATTEMPT_SELECTION_REASONS/.test(coreTasks)
      || !/selectionReason: fields\.selectionReason/.test(coreTasks)
      || !/candidate\.selectionReason/.test(runner)) {
    failures.push('selectionReason 必须在 Provider submit 前写入对应 Core Attempt，并保持旧记录可选兼容');
  }
  if ((cli.match(/selectionReason: route\.selectionReason/g) || []).length < 5
      || (actions.match(/selectionReason: route\.selectionReason/g) || []).length < 4
      || !/selectionReason: route\.selectionReason/.test(dshCoreAdapter)) {
    failures.push('CLI、DSH 四类媒体与 retry 候选必须把 selectionReason 透传给同一 Provider runner');
  }
}

/* 0.2.x 补丁：Core 注意力处置属于 Host 偏好——零 Core 写入、可派生自动静默。 */
{
  let attention = '';
  try {
    attention = read('lib/core-attention.js');
  } catch (_) {
    failures.push('缺少 lib/core-attention.js（Core 注意力处置偏好层）');
  }
  if (attention) {
    if (/from ['"][\.\/]+(?:core-tasks|core-artifact|core-artifact-store|provider-task-runner|command-service)\.js['"]/.test(attention)
        || /core-v0|dshCoreDataRoot/.test(attention)) {
      failures.push('lib/core-attention.js 必须是纯 Host 偏好层：不得导入 Core 写入 API 或触碰 Core 数据根');
    }
    if (!attention.includes('core-attention.json') || !/atomicWritePrivate/.test(attention)
        || !/applyCoreAttentionAction/.test(attention)) {
      failures.push('lib/core-attention.js 必须原子写 core-attention.json 并导出处置动作');
    }
  }
  if (!/disposeCoreTaskAttention/.test(dshCoreAdapter)
      || !/decorateCoreUserRows/.test(dshCoreAdapter)
      || !/suppressedByRetrySuccess/.test(dshCoreAdapter)
      || !/retriedFrom/.test(dshCoreAdapter)) {
    failures.push('lib/dsh-core-adapter.js 快照必须合并处置偏好并从 retriedFrom 派生自动静默');
  }
  for (const act of ['acknowledge', 'restore', 'hide', 'unhide']) {
    if (!api.includes(act + ": { command: 'attention." + act + "'")) {
      failures.push('lib/api.js 缺少 Core 注意力处置动作：' + act);
    }
  }
  if (!/CoreDispositionButtons/.test(clientSource)
      || !clientSource.includes("disposition === 'hidden'")
      || !clientSource.includes('不再提醒') || !clientSource.includes('恢复显示')
      || !clientSource.includes('仅在本机隐藏')) {
    failures.push('lib/client.js 必须提供 Core 注意力处置入口与文案边界');
  }
  const coreScope = clientSource.slice(clientSource.indexOf('function CoreReobserveButton'),
    clientSource.indexOf('function coreTaskMini'));
  if (coreScope.includes('删除任务')) {
    failures.push('lib/client.js Core 处置路径不得出现"删除任务"文案');
  }
}

/* v0.2.0 E 阶段视频迁移：视频走独立交付 Profile，t2v/i2v 全链 Core、零 legacy 双写，s2v 保留 legacy。 */
{
  const runner = read('lib/provider-task-runner.js');
  if (!/DELIVERY_PROFILES/.test(runner)
      || !runner.includes("video: Object.freeze({ kind: 'generated-video'")
      || !runner.includes("'video/mp4'")) {
    failures.push('lib/provider-task-runner.js 必须有视频交付 Profile（generated-video + video/mp4 白名单）');
  }
  const catalog = read('lib/provider-catalog.js');
  if (!/export function videoCandidatesFromCatalog/.test(catalog)
      || !/只开放图片/.test(catalog)) {
    failures.push('lib/provider-catalog.js 必须提供 videoCandidatesFromCatalog 并对视频开放恢复解析');
  }
  if (!/WATCHABLE_CAPABILITIES/.test(dshCoreAdapter) || !dshCoreAdapter.includes("'video'")
      || !/WATCH_INTERVAL_BY_CAPABILITY/.test(dshCoreAdapter)
      || !dshCoreAdapter.includes("'video/mp4'")) {
    failures.push('lib/dsh-core-adapter.js 必须把视频纳入观察接管、长轮询档与同源媒体路由');
  }
  const actionsSrc = read('lib/actions.js');
  if (!/submitCoreVideo/.test(actionsSrc) || !actionsSrc.includes("storage: 'core'")
      || !/videoTaskCandidates/.test(actionsSrc) || /await submitVideoV2\(/.test(actionsSrc)) {
    failures.push('lib/actions.js 视频动作必须 t2v/i2v/s2v 走 Core，不得调用 legacy 提交');
  }
  if (!/capability: 'video'/.test(cliSource) || !cliSource.includes('run video')) {
    failures.push('bin/dsh-iris.js 缺少 run video（E 阶段视频 CLI）');
  }
  const projection = read('lib/core-user-projection.js');
  if (/capability === 'image'/.test(projection)) {
    failures.push('lib/core-user-projection.js 五类投影必须保持 capability 无关（视频任务自动纳入）');
  }
}

/* v0.2.0 E2 阶段 TTS 迁移：同步完成型语音走独立交付 Profile，零 legacy 双写。 */
{
  const runner = read('lib/provider-task-runner.js');
  if (!runner.includes("tts: Object.freeze({ kind: 'generated-audio'")
      || !runner.includes("'audio/mpeg'")) {
    failures.push('lib/provider-task-runner.js 必须有 TTS 交付 Profile（generated-audio + 音频白名单）');
  }
  const catalog = read('lib/provider-catalog.js');
  if (!/export function ttsCandidatesFromCatalog/.test(catalog)
      || !catalog.includes('语音')) {
    failures.push('lib/provider-catalog.js 必须提供 ttsCandidatesFromCatalog 并对语音开放恢复解析');
  }
  const adapters = read('lib/provider-adapters.js');
  if (!/kind: 'completed', value, artifacts/.test(adapters)
      || !/inline-base64/.test(adapters)) {
    failures.push('lib/provider-adapters.js TTS submit 必须物化产物（remote-url 或 inline-base64）');
  }
  const actionsSrc = read('lib/actions.js');
  if (!/submitCoreTts/.test(actionsSrc) || /submitTtsV2/.test(actionsSrc)) {
    failures.push('lib/actions.js 语音动作必须走 submitCoreTts（legacy submitTtsV2 已移除）');
  }
  if (!cliSource.includes('run tts') || !/capability: 'tts'/.test(cliSource)) {
    failures.push('bin/dsh-iris.js 缺少 run tts（E2 阶段语音 CLI）');
  }
  if (!dshCoreAdapter.includes("'audio/'")) {
    failures.push('lib/dsh-core-adapter.js 同源媒体路由必须放行音频 Artifact');
  }
}

/* v0.2.0 E3 阶段转写迁移：上传型异步转写走 Core，文本物化为 transcript Artifact。 */
{
  const runner = read('lib/provider-task-runner.js');
  if (!runner.includes("transcribe: Object.freeze({ kind: 'transcript'")
      || !runner.includes("'text/plain'")) {
    failures.push('lib/provider-task-runner.js 必须有转写交付 Profile（transcript + text/plain）');
  }
  const catalog = read('lib/provider-catalog.js');
  if (!/export function transcribeCandidatesFromCatalog/.test(catalog) || !catalog.includes('转写')) {
    failures.push('lib/provider-catalog.js 必须提供 transcribeCandidatesFromCatalog 并对转写开放恢复解析');
  }
  const adapters = read('lib/provider-adapters.js');
  if (!/kind: 'succeeded',[\s\S]{0,200}mediaType: 'text\/plain'/.test(adapters)) {
    failures.push('lib/provider-adapters.js 转写 poll 成功必须把正文物化为 text/plain artifact');
  }
  const actionsSrc = read('lib/actions.js');
  if (!/submitCoreTranscribe/.test(actionsSrc) || /submitTranscriptionV2/.test(actionsSrc)
      || !/audio_url/.test(actionsSrc)) {
    failures.push('lib/actions.js 转写动作必须走 submitCoreTranscribe（legacy submitTranscriptionV2 已移除）');
  }
  if (!/normalizeGenerationInput\(before\.capability, suppliedInput,/.test(read('lib/command-service.js'))
      || !/let suppliedInput = input\.provider_input/.test(read('lib/command-service.js'))
      || !/providerInput\.audioUrl = audioUrl/.test(read('lib/generation-input.js'))
      || !/providerInput\.imgDataUrl = imgDataUrl/.test(read('lib/generation-input.js'))) {
    failures.push('retry 必须经共享边界保留转写地址与视频首帧，不得直接透传外部字段');
  }
  if (!cliSource.includes('run transcribe') || !/capability: 'transcribe'/.test(cliSource)) {
    failures.push('bin/dsh-iris.js 缺少 run transcribe（E3 阶段转写 CLI）');
  }
  if (!dshCoreAdapter.includes("'text/plain'")) {
    failures.push('lib/dsh-core-adapter.js 同源媒体路由必须放行纯文本 Artifact');
  }
}
if (/required:\s*true/.test(index)) {
  failures.push('lib/index.js 工具参数属性内不得出现 required: true（JSON Schema 属性级 required 必须是字符串数组）');
}
if (!/name: 'iris_crop'/.test(index) || !/name: 'iris_pixel_diff'/.test(index)) {
  failures.push('lib/index.js 缺少阶段 2 工具注册（iris_crop / iris_pixel_diff）');
}
if (!/name: 'iris_locate'/.test(index)) {
  failures.push('lib/index.js 缺少阶段 3A 工具注册（iris_locate）');
}
if (!/name: 'iris_html_screenshot'/.test(index)) {
  failures.push('lib/index.js 缺少阶段 3C 工具注册（iris_html_screenshot）');
}
if (!/name: 'iris_long_ocr'/.test(index)) {
  failures.push('lib/index.js 缺少阶段 3B 工具注册（iris_long_ocr）');
}
if (!/serveAction/.test(api) && !/handleAction/.test(api) && !/runAction/.test(index)) {
  failures.push('lib/index.js / api.js 缺少阶段 5 actions 路由（runAction / handleAction）');
}
if (!/name: 'iris_transcribe_audio'/.test(index)) {
  failures.push('lib/index.js 缺少阶段 7.2 工具注册（iris_transcribe_audio）');
}
if (!/name: 'iris_video_frames'/.test(index)) {
  failures.push('lib/index.js 缺少阶段 7.1 工具注册（iris_video_frames）');
}

// 阶段 7.1：视频抽帧后端必须存在且可离线测试
let mediaProbe = '';
try {
  mediaProbe = read('lib/media-probe.js');
} catch (_) {
  failures.push('缺少 lib/media-probe.js（阶段 7.1 视频抽帧后端）');
}
if (mediaProbe) {
  if (!/export function ffmpegAvailable/.test(mediaProbe) || !/export function probeVideo/.test(mediaProbe) || !/export async function extractFrames/.test(mediaProbe)) {
    failures.push('lib/media-probe.js 必须导出 ffmpegAvailable / probeVideo / extractFrames');
  }
  if (!/MAX_FRAMES\s*=\s*20/.test(mediaProbe)) {
    failures.push('lib/media-probe.js 必须有帧数上限（MAX_FRAMES=20）');
  }
  if (!/normalizeFramesOptions/.test(mediaProbe)) {
    failures.push('lib/media-probe.js 必须有参数校验/clamp（normalizeFramesOptions）');
  }
  if (!/scaledDimensions/.test(mediaProbe)) {
    failures.push('lib/media-probe.js 必须有缩放尺寸计算（scaledDimensions）');
  }
}
if (!/register\('video_frames'/.test(read('lib/actions.js'))) {
  failures.push('lib/actions.js 缺少阶段 7.1 动作（video_frames）');
}

// 阶段 7.3：多模态摘要后端 + 工具 + 动作 + 卡片
let summarize = '';
try {
  summarize = read('lib/summarize.js');
} catch (_) {
  failures.push('缺少 lib/summarize.js（阶段 7.3 多模态摘要后端）');
}
if (summarize) {
  if (!/export async function buildContactSheet/.test(summarize) || !/export async function summarizeMedia/.test(summarize)) {
    failures.push('lib/summarize.js 必须导出 buildContactSheet / summarizeMedia');
  }
  if (!/export function buildSummaryPrompt/.test(summarize)) {
    failures.push('lib/summarize.js 必须导出 buildSummaryPrompt');
  }
}
if (!/name: 'iris_media_summarize'/.test(index)) {
  failures.push('lib/index.js 缺少阶段 7.3 工具注册（iris_media_summarize）');
}
if (!/register\('media_summarize'/.test(read('lib/actions.js'))) {
  failures.push('lib/actions.js 缺少阶段 7.3 动作（media_summarize）');
}

// M4 OCR：图片业务仅消费字节与共享 Vision Ports，不反向读取 Host/Store/网络。
let ocr = '';
try {
  ocr = read('lib/ocr.js');
} catch (_) {
  failures.push('缺少 lib/ocr.js（阶段 3B OCR 后端）');
}
if (ocr && !/export async function longOcr/.test(ocr)) {
  failures.push('lib/ocr.js 必须导出 longOcr');
}
if (ocr) {
  const imports = [...ocr.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map(match => match[1]);
  if (JSON.stringify(imports) !== JSON.stringify(['sharp', './vision-core.js', './model-invoker.js', './model-port-contract.js', './model-call-runtime.js'])
      || /\b(?:require|import)\s*\(|\bprocess\.|\bfetch\s*\(|askWithBackends/.test(ocr)) {
    failures.push('lib/ocr.js 只能依赖 Sharp 和共享模型模块，不得读取 Host/配置/Store/网络');
  }
}

// 阶段 2：像素后端必须存在且不引入 TypeScript/打包器特性
let pixels = '';
try {
  pixels = read('lib/pixels.js');
} catch (_) {
  failures.push('缺少 lib/pixels.js（阶段 2 像素后端）');
}
if (pixels) {
  if (!/export async function cropImage/.test(pixels) || !/export async function pixelDiff/.test(pixels)) {
    failures.push('lib/pixels.js 必须导出 cropImage 与 pixelDiff');
  }
  if (/PixelError/.test(pixels) === false) {
    failures.push('lib/pixels.js 缺少 PixelError（边界错误要有类型）');
  }
}

// 阶段 3A：定位模块必须存在且契约完整
let locate = '';
try {
  locate = read('lib/locate.js');
} catch (_) {
  failures.push('缺少 lib/locate.js（阶段 3A 定位后端）');
}
if (locate) {
  if (!/export async function locateObject/.test(locate) || !/export function extractBboxJson/.test(locate)) {
    failures.push('lib/locate.js 必须导出 locateObject 与 extractBboxJson');
  }
  if (/x1<x2/.test(locate) === false) {
    failures.push('lib/locate.js 必须校验 x1<x2 且 y1<y2（原像素 bbox 契约）');
  }
}

// 阶段 6：模型发现模块必须存在且被 config 使用
let models = '';
try {
  models = read('lib/models.js');
} catch (_) {
  failures.push('缺少 lib/models.js（阶段 6 模型发现）');
}
if (models) {
  if (!/export function capabilitiesOfModel/.test(models) || !/export function providerModels/.test(models) || !/export function modelPool/.test(models)) {
    failures.push('lib/models.js 必须导出 capabilitiesOfModel / providerModels / modelPool');
  }
  if (!/export function pickModel/.test(models)) {
    failures.push('lib/models.js 必须导出 pickModel（从池按能力选模型）');
  }
}
if (!/from '\.\/models\.js'/.test(read('lib/config.js'))) {
  failures.push('lib/config.js 必须使用 lib/models.js（阶段 6 模型池调度）');
}

// 孤儿任务防线（2026-09-03 修复）：提交段守卫 + 启动兜底清理 + progress 收尾
let tasksLib = '';
try {
  tasksLib = read('lib/tasks.js');
} catch (_) {
  failures.push('缺少 lib/tasks.js');
}
if (tasksLib) {
  if (!/export async function submitGuard/.test(tasksLib)) {
    failures.push('lib/tasks.js 必须导出 submitGuard（提交失败即标 failed，不留 running 孤儿）');
  }
  if (!/无远程任务 id/.test(tasksLib)) {
    failures.push('lib/tasks.js resumePending 必须有孤儿记录兜底清理（running 且无 remoteTaskId → failed）');
  }
  if (!/status: 'succeeded', files, progress: '100%'/.test(tasksLib)) {
    failures.push('lib/tasks.js 盯守成功必须把 progress 收尾为 100%（不残留轮询期 RUNNING 文本）');
  }
}
{
  const actionsSrc = read('lib/actions.js');
  const creates = (actionsSrc.match(/tasks\.create\(/g) || []).length;
  const guards = (actionsSrc.match(/tasks\.submitGuard\(/g) || []).length;
  if (guards < creates) {
    failures.push(`lib/actions.js 每个 tasks.create 站点必须套 submitGuard（create ${creates} 处，守卫仅 ${guards} 处）`);
  }
  for (const action of ['image', 'video', 'tts', 'transcribe']) {
    if (!index.includes("runAction(dshHost(ctx), '" + action + "'")) {
      failures.push('lib/index.js Agent ' + action + ' 必须复用 lib/actions.js 共享动作（避免双实现漂移）');
    }
  }
}

// 网络与路由健壮性（2026-09-03 健康检查）
{
  const adaptersSrc = read('lib/adapters.js');
  // The instance network boundary renamed raw fetch calls to the injected fetchPort.
  const fetches = (adaptersSrc.match(/\b(?:fetch|fetchPort)\(/g) || []).length;
  const signals = (adaptersSrc.match(/signal:/g) || []).length;
  if (fetches === 0 || signals < fetches) {
    failures.push(`lib/adapters.js 每个 fetch 必须带超时 signal（fetch ${fetches} 处，signal ${signals} 处）——挂死连接会冻住盯守 tick`);
  }
  if (!/AbortSignal\.timeout/.test(adaptersSrc) || !/T_POLL = 15000/.test(adaptersSrc)) {
    failures.push('lib/adapters.js 必须有分层超时档位常量（T_SUBMIT/T_POLL/T_DOWNLOAD…）');
  }
  if (!/renameSync/.test(adaptersSrc)) {
    failures.push('lib/adapters.js downloadTo 必须原子落盘（.tmp + rename，失败不留半截产物）');
  }
  const idxSrc = index;
  const recoverySrc = read('lib/actions.js');
  if (!/function taskPollDeps[\s\S]{0,1200}capability: 'transcribe'/.test(recoverySrc)
      || !/function taskPollDeps[\s\S]{0,1600}invokeProviderOperation\(providerAdapter, 'poll'/.test(recoverySrc)
      || !/return taskPollDeps\(provider, \{ cap \}\)/.test(idxSrc)) {
    failures.push('启动恢复与人工接管必须共用 actions.taskPollDeps，并经 Provider Adapter 保留 transcribe 专用轮询');
  }
  const apiSrc = read('lib/api.js');
  if (!/MAX_BODY_BYTES/.test(apiSrc) || !/totalBytes/.test(apiSrc)) {
    failures.push('lib/api.js POST body 限长必须按字节计（MAX_BODY_BYTES/totalBytes）——body.length 是块数不是字节数');
  }
  if (!/writableEnded \|\| res\.destroyed/.test(apiSrc)) {
    failures.push('lib/api.js sendJson 必须有 writableEnded/destroyed 守卫（防 end 后二次写）');
  }
  if (!/closeAllSse[\s\S]{0,500}unbindChangeBus\(\)/.test(apiSrc)) {
    failures.push('lib/api.js closeAllSse 必须退订状态变化总线（副作用可逆纪律：不留悬挂监听）');
  }
  if (!/new AbortController\(\)/.test(apiSrc) || !/(?:signal:\s*controller\.signal|execute\(body,\s*controller\.signal\))/.test(apiSrc)) {
    failures.push('lib/api.js GUI action 必须把客户端断开传播为 AbortSignal');
  }
  if (!/UPLOAD_TTL_MS/.test(apiSrc) || !/purgeStaleUploads/.test(apiSrc) || !/\.part/.test(apiSrc)) {
    failures.push('lib/api.js 上传必须具备 TTL 清理和 .part 原子生命周期');
  }
  const renderSrc = read('lib/render.js');
  if (!/Content-Security-Policy/.test(renderSrc) || !/sandbox; default-src \u0027none\u0027/.test(renderSrc)) {
    failures.push('lib/render.js HTML 截图页必须用 CSP sandbox 隔离同源脚本权限');
  }
  const mediaSrc = read('lib/media.js');
  if ((mediaSrc.match(/res\.on\('close', \(\) => \{ if \(!res\.writableEnded\) stream\.destroy\(\)/g) || []).length < 2) {
    failures.push('lib/media.js 两个流式分支都必须断开即毁流（客户端中途断开不留 fd 到 EOF）');
  }
  if (!/writableEnded \|\| res\.destroyed/.test(mediaSrc)) {
    failures.push('lib/media.js sendText 必须有 writableEnded/destroyed 守卫');
  }
}

// 阶段 6 条目 4：能力有序分配（数据层 + 动作 + UI）
{
  const configSrc = read('lib/config.js');
  if (!/export function assignmentOrder/.test(configSrc) || !/export function setAssignmentOrder/.test(configSrc)) {
    failures.push('lib/config.js 必须导出 assignmentOrder / setAssignmentOrder（有序 failover 分配）');
  }
  if (!/export function pickFor\(capability\)\s*\{\s*return pickAllFor\(capability\)\[0\] \|\| null;/.test(configSrc)) {
    failures.push('lib/config.js pickFor 必须与严格有序名单共用选择入口');
  }
  if (!/export function pickAllFor\(capability(?:,[^\n]*)?\)[\s\S]{0,300}models\.orderedModels\(pool, capability, assignments\(\)\[capability\](?:,[^\n;]*)?\)/.test(configSrc)) {
    failures.push('lib/config.js pickAllFor 必须复用 orderedModels（严格功能分配名单）');
  }
  const modelsSrc = read('lib/models.js');
  const orderedBody = modelsSrc.match(/export function orderedModels\(pool, capability, assignments(?:,[^\n]*)?\)[\s\S]*?return ordered;/)?.[0] || '';
  if (!/resolvePoolModel\(pool, raw, capability\)/.test(orderedBody)
      || !/seen\.has\(model\.ref\)/.test(orderedBody)
      || !/policy\.mode === 'auto'/.test(orderedBody)
      || !/model\.source !== 'discovered'/.test(orderedBody)
      || !/policy\.mode === 'manual'/.test(orderedBody)) {
    failures.push('lib/models.js orderedModels 必须区分自动池与手工名单、排除待确认发现项并保持去重');
  }
  const actionsSrc = read('lib/actions.js');
  if (!/Array\.isArray\(args\.model_refs\)/.test(actionsSrc) || !/store\.setAssignmentOrder/.test(actionsSrc)) {
    failures.push('lib/actions.js assignments_set 必须优先支持 model_refs 复合引用数组（兼容 model_ids/model_id 旧写法）');
  }
  if (!/order\[c\] = store\.assignmentOrder\(c\)/.test(actionsSrc)) {
    failures.push('lib/actions.js assignments_get 必须返回归一化 order');
  }
  if (!/qwen\\d\?-vl/.test(modelsSrc)) {
    failures.push('lib/models.js 的非权威名称建议须识别 qwen?-vl；不要求默认厂商模型目录');
  }
}

// O2 授权边界：三条 /iris 路由必须全部包守卫
{
  if (!/from '\.\/guard\.js'/.test(index) || (index.match(/guarded\(/g) || []).length < 3) {
    failures.push('lib/index.js 三条 /iris 前缀路由必须全部包 guarded()（Host/Origin 授权边界）');
  }
  let guardSrc = '';
  try {
    guardSrc = read('lib/guard.js');
  } catch (_) {
    failures.push('缺少 lib/guard.js（O2 请求守卫）');
  }
  if (guardSrc && (!/export function checkRequest/.test(guardSrc)
      || !/浏览器的读请求同样可能泄露媒体与状态/.test(guardSrc)
      || !/cross-site request denied/.test(guardSrc)
      || guardSrc.includes("if (method !== 'POST') return { ok: true }"))) {
    failures.push('lib/guard.js 必须让浏览器 GET/HEAD/POST 共用 Host、Sec-Fetch-Site 与 Origin 来源守卫');
  }
}

// 阶段 4 续：任务清理 + 泡泡瘦身
{
  const tasksSrc = read('lib/tasks.js');
  if (!/const MAX_TASKS = 500/.test(tasksSrc)) {
    failures.push('lib/tasks.js MAX_TASKS 应为 500（后台保存更多历史）');
  }
  if (!/export function remove/.test(tasksSrc) || !/export function prune/.test(tasksSrc) || !/export function all/.test(tasksSrc)) {
    failures.push('lib/tasks.js 必须导出 remove/prune/all（清理原语，running 强制保护）');
  }
  if (!/export function taskRecordRemovable/.test(tasksSrc)
      || !/taskRecordRemovable\(t\) && pred\(t\)/.test(tasksSrc)) {
    failures.push('lib/tasks.js prune 必须复用可删除契约（保护活跃/未处理任务，允许已归档 Task v2）');
  }
  const actionsSrc = read('lib/actions.js');
  for (const act of ['tasks_delete', 'tasks_clear', 'tasks_orphans', 'tasks_purge_orphans']) {
    if (!actionsSrc.includes("register('" + act + "'")) failures.push('lib/actions.js 缺少清理动作 ' + act);
  }
  const apiSrc = read('lib/api.js');
  if (!/recentTotal: terminal\.length/.test(apiSrc)) {
    failures.push('lib/api.js buildState 必须返回 recentTotal（泡泡查看全部计数不受截断）');
  }
  const clientSrc = read('lib/client.js');
  if (!/var\s+CARD_DEFS\s*=/.test(clientSrc) || !/CARD_DEFS\.map\(renderCard\)/.test(clientSrc)) {
    failures.push('lib/client.js 操作卡片必须走 CARD_DEFS 注册表（单一来源：设置全量/泡泡子集/选择器）');
  }
  if (!/function\s+BubblePanel/.test(clientSrc) || !/iris-bubble-cards/.test(clientSrc)) {
    failures.push('lib/client.js 泡泡必须是标签页 BubblePanel + 常用卡片 localStorage');
  }
}

// P2 模型发现：listModels 适配器 + providers_discover 动作 + 扩规则 + UI 按钮
{
  const adaptersSrc = read('lib/adapters.js');
  if (!/export async function listModels/.test(adaptersSrc)
      || !/base \+ '\/models'/.test(adaptersSrc)
      || !/dashscopeApiBase\(base\) \+ '\/models'/.test(adaptersSrc)) {
    failures.push('lib/adapters.js 必须同时保留 OpenAI GET /models 与 DashScope GET /api/v1/models 发现');
  }
  const actionsSrc = read('lib/actions.js');
  if (!/register\('providers_discover'/.test(actionsSrc)) {
    failures.push('lib/actions.js 缺少 providers_discover 动作');
  }
  const modelsSrc = read('lib/models.js');
  if (!/qwen-image|cosyvoice|z-image/.test(modelsSrc)) {
    failures.push('lib/models.js MODEL_CAP_RULES 未覆盖真实命名族（qwen-image/cosyvoice/z-image…）');
  }
  const clientSrc = read('lib/client.js');
  if (!/providers_sync_directory/.test(clientSrc) || !/同步目录/.test(clientSrc) || !/data-provider-directory/.test(clientSrc)) {
    failures.push('lib/client.js ProviderManager 缺少可折叠的模型目录同步入口');
  }
}

// P3 模型池逐模型管理：config CRUD + verified + 动作注册
{
  const configSrc = read('lib/config.js');
  for (const fn of ['addProviderModel', 'removeProviderModel', 'setModelCapabilities', 'setModelVerified']) {
    if (!configSrc.includes('export function ' + fn)) failures.push('lib/config.js 缺少 ' + fn);
  }
  if (!/entry\.verified\[capability\]/.test(configSrc)) {
    failures.push('lib/config.js setModelVerified 必须按能力存 verified');
  }
  const actionsSrc = read('lib/actions.js');
  for (const act of ['providers_add_model', 'providers_remove_model', 'providers_set_model_caps', 'providers_test_model']) {
    if (!actionsSrc.includes("register('" + act + "'")) failures.push('lib/actions.js 缺少模型管理动作 ' + act);
  }
  if (!/async function probeModel/.test(actionsSrc)) {
    failures.push('lib/actions.js 缺少 probeModel（按能力逐模型实测探针）');
  }
  const clientSrc = read('lib/client.js');
  if (!/function\s+ModelPool/.test(clientSrc) || !/providers_test_model/.test(clientSrc) || !/providers_confirm_model/.test(clientSrc)) {
    failures.push('lib/client.js 模型池 UI 缺 ModelPool/逐模型测试/手动添加');
  }
}

// 阶段 10：文件选择器（L1 附件枚举/导出 + L2 上传 + FileField）
{
  const actionsSrc = read('lib/actions.js');
  if (!/register\('attachments_list'/.test(actionsSrc) || !/register\('attachment_export'/.test(actionsSrc)) {
    failures.push('lib/actions.js 缺少文件选择器动作 attachments_list/attachment_export');
  }
  const apiSrc = read('lib/api.js');
  if (!/\/iris\/api\/upload/.test(apiSrc) || !/function handleUpload/.test(apiSrc) || !/MAX_UPLOAD_BYTES/.test(apiSrc)) {
    failures.push('lib/api.js 缺少上传路由 handleUpload（独立大 body 上限）');
  }
  const clientSrc = read('lib/client.js');
  if (!/function\s+FileField/.test(clientSrc) || !/\/iris\/api\/upload/.test(clientSrc) || !/ctx\.sessions|sessions\.list/.test(clientSrc)) {
    failures.push('lib/client.js 缺 FileField/上传调用/当前会话读取');
  }
}

/* ---------- ③ 文档守卫：相对链接必须存在 + 折叠不回流 ---------- */
stage('documents');
{
  const docFiles = ['README.md', 'README.en.md', 'user_guide.md', 'CHANGELOG.md']
    .concat(fs.readdirSync(path.join(root, 'docs')).filter((f) => /\.md$/.test(f)).map((f) => path.join('docs', f)));
  for (const rel of docFiles) {
    const raw = read(rel);
    // 先剥掉围栏代码块与行内代码：文档里用反引号举例"已删除的死链"不是真链接
    //（否则守卫会对示例误报，而误报的守卫早晚被人绕过去废掉）
    const src = raw.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
    // [text](target) —— 跳过 http(s)/mailto/纯锚点
    const links = [...src.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1])
      .filter((t) => !/^(https?:|mailto:|#)/.test(t));
    for (const link of links) {
      const target = link.split('#')[0];
      if (!target) continue;
      const abs = path.resolve(path.dirname(path.join(root, rel)), target);
      // 规则一：不得指向仓库外。发布物里没有兄弟目录，`../ai-paint` 在本机存在却是对外死链
      //（负向实测：只查 existsSync 会放过它，因为开发机上那个目录真的在）。
      if (abs !== root && !abs.startsWith(root + path.sep)) {
        failures.push(`${rel} 链接指向仓库外：(${link}) —— 发布后必为死链，改为纯文本说明`);
        continue;
      }
      // 规则二：仓库内的目标必须真实存在
      if (!fs.existsSync(abs)) {
        failures.push(`${rel} 相对链接失效：(${link}) → ${path.relative(root, abs)} 不存在`);
      }
    }
  }
  // 公开文档保持可导航，并保留面向使用者的稳定结构。
  const readme = read('README.md');
  if (/^- \[x\] \*\*M1\*\*/m.test(readme)) {
    failures.push('README.md 不应包含内部里程碑清单');
  }
  if (!readme.includes('user_guide.md') || !readme.includes('CHANGELOG.md') || !readme.includes('ROADMAP.md')) {
    failures.push('README.md 缺少指向用户指南、CHANGELOG 或 ROADMAP 的文档链接');
  }
  const badgeCount = (readme.match(/https:\/\/img\.shields\.io\//g) || []).length;
  if (badgeCount < 3) {
    failures.push('README.md 至少应包含版本、运行时和许可证等基础徽章');
  }
  const generatedExample = 'docs/assets/examples/iris-flower-generated.webp';
  if (!readme.includes(generatedExample) || !fs.existsSync(path.join(root, generatedExample))) {
    failures.push('README.md 必须包含可追溯的真实 Iris 生成图片证据');
  }
  if (!readme.includes('docs/screenshots.md') || !fs.existsSync(path.join(root, 'docs/screenshots.md'))) {
    failures.push('README.md 必须链接真实设备截图画廊');
  }
  for (const contract of ['dsh plugin --profile web add @mokuyoaxis/dsh-iris', 'dsh web', '最小指令']) {
    if (!readme.includes(contract)) failures.push(`README.md 缺少快速开始契约：${contract}`);
  }
  for (const contract of ['IRIS_IMPORT_WORKBENCH_CONFIG', 'user_guide.md#从旧工作台显式导入']) {
    if (!readme.includes(contract)) failures.push(`README.md 缺少 ai-paint 配置分离契约：${contract}`);
  }
  const userGuide = read('user_guide.md');
  for (const section of ['安装', '最快配置：DashScope', '供应商与协议', '模型池', '能力分配和故障转移', '高级配置文件', '文件输入', '最小指令', '常见问题']) {
    if (!userGuide.includes(`## ${section}`)) failures.push(`user_guide.md 缺少「${section}」节`);
  }
  for (const contract of ['mediaProtocol', 'providerId::modelId', '64 MB', 'iris_task_status']) {
    if (!userGuide.includes(contract)) failures.push(`user_guide.md 缺少配置契约：${contract}`);
  }
  for (const contract of ['IRIS_IMPORT_WORKBENCH_CONFIG', '值只是来源配置文件的路径，不包含 API Key']) {
    if (!userGuide.includes(contract)) failures.push(`user_guide.md 缺少旧配置安全迁移契约：${contract}`);
  }
  const changelog = read('CHANGELOG.md');
  if (!/^## \[Unreleased\]/m.test(changelog)) {
    failures.push('CHANGELOG.md 缺少 [Unreleased] 节');
  }
  for (const sec of ['Added', 'Changed', 'Fixed', 'Security']) {
    if (!new RegExp(`^### ${sec}$`, 'm').test(changelog)) {
      failures.push(`CHANGELOG.md 缺少「${sec}」节`);
    }
  }
  const roadmap = read('docs/ROADMAP.md');
  for (const sec of ['当前状态', '近期优先：插件契约与真实接入', '兼容性与限制', '质量要求', '暂不计划']) {
    if (!roadmap.includes(sec)) failures.push(`docs/ROADMAP.md 缺少「${sec}」节`);
  }
  const pkg = JSON.parse(read('package.json'));
  if (pkg.name !== '@mokuyoaxis/dsh-iris') {
    failures.push('package.json name 必须使用未被占用的 @mokuyoaxis/dsh-iris');
  }
  const lock = JSON.parse(read('package-lock.json'));
  if (lock.name !== pkg.name || lock.packages?.['']?.name !== pkg.name || lock.version !== pkg.version || lock.packages?.['']?.version !== pkg.version) {
    failures.push('package-lock.json 根包名和版本必须与 package.json 保持一致');
  }
  if (pkg.scripts?.prepublishOnly !== 'npm test') failures.push('package.json 发布前必须运行完整 npm test');
  if (!fs.existsSync(path.join(root, '.github', 'workflows', 'ci.yml'))) failures.push('缺少 GitHub Actions CI workflow');
  const cordisPatch = read('cordis.patch.yml');
  if (!cordisPatch.includes("name: '@mokuyoaxis/dsh-iris'")) {
    failures.push('cordis.patch.yml 必须使用 scoped npm 包名');
  }
  if (!/^\s*- id: mokuyoaxis-dsh-iris$/m.test(cordisPatch)) {
    failures.push('cordis.patch.yml 必须使用唯一运行时 ID mokuyoaxis-dsh-iris');
  }
  if (/^\s*- id: dsh-iris$/m.test(cordisPatch)) {
    failures.push('cordis.patch.yml 不得使用会与 RangeKing/dsh-iris 冲突的短 ID');
  }
  const packed = Array.isArray(pkg.files) ? pkg.files : [];
  if (!packed.includes('user_guide.md') || !packed.includes('CHANGELOG.md') || !packed.includes('docs')) {
    failures.push('package.json files 必须包含 user_guide.md、CHANGELOG.md 与 docs（README 发布链接不可失效）');
  }
  if (!packed.includes('screenshots.json')) failures.push('package.json files 必须包含插件市场截图清单 screenshots.json');
  const screenshotManifest = JSON.parse(read('screenshots.json'));
  if (!Array.isArray(screenshotManifest) || screenshotManifest.length < 1 || screenshotManifest.length > 8) {
    failures.push('screenshots.json 必须是含 1–8 张图片的数组');
  } else {
    for (const rel of screenshotManifest) {
      if (typeof rel !== 'string' || path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..') || !/\.(png|jpe?g|webp|gif)$/i.test(rel)) {
        failures.push('screenshots.json 含非法相对图片路径：' + String(rel));
      } else if (!fs.existsSync(path.join(root, rel))) {
        failures.push('screenshots.json 图片不存在：' + rel);
      }
    }
  }
  for (const rel of ['docs/assets/screenshots/prompt-general-before.webp', 'docs/assets/screenshots/prompt-general-after.webp', 'docs/assets/screenshots/image-task-succeeded.webp']) {
    if (!readme.includes(rel)) failures.push('README.md 首屏缺少真机截图：' + rel);
  }
  const release012 = read('docs/releases/0.1.2.md');
  if (!release012.includes('# Iris Media for DSH v0.1.2') || /[\u3400-\u9fff]/.test(release012)) {
    failures.push('docs/releases/0.1.2.md 必须存在且使用英文 Release 文案');
  }
  if (!/^## \[0\.1\.2\] - 2026-09-06$/m.test(changelog)) failures.push('CHANGELOG.md 缺少已冻结的 0.1.2 章节');
  const release014 = read('docs/releases/0.1.4.md');
  if (!release014.includes('## Iris Media for DSH 0.1.4') || /[\u3400-\u9fff]/.test(release014)) {
    failures.push('docs/releases/0.1.4.md 必须存在且使用英文 Release 文案');
  }
  if (!/^## \[0\.1\.4\] - 2026-09-10$/m.test(changelog)) failures.push('CHANGELOG.md 缺少 0.1.4 候选章节');
  if (!changelog.includes(`[Unreleased]: https://github.com/mokuyoaxis/dsh-iris/compare/v${pkg.version}...HEAD`)) {
    failures.push('CHANGELOG.md Unreleased 比较链接必须从当前包版本开始');
  }
  if (!fs.existsSync(path.join(root, 'lib', 'bundled-skills.js'))) {
    failures.push('缺少随插件启用的嵌入式 Skill 注册器 lib/bundled-skills.js');
  }
  for (const skill of ['iris-use', 'iris-compose-media', 'iris-verify-ui']) {
    if (!packed.includes('.dsh/skills/' + skill)) {
      failures.push('package.json files 必须包含仓库级 ' + skill + ' Skill');
    }
    if (!readme.includes('.dsh/skills/' + skill + '/SKILL.md')) {
      failures.push('README.md 必须链接仓库级 ' + skill + ' Skill');
    }
  }
  if (!pkg.engines || pkg.engines.node !== '>=22.1.0') {
    failures.push('package.json 必须声明当前候选最低 Node >=22.1.0');
  }
  if (pkg.engines?.dsh !== DSH_SUPPORT_RANGE || pkg.dsh?.engines?.dsh !== DSH_SUPPORT_RANGE) {
    failures.push('package.json 顶层/嵌套 DSH engines 必须与已验证宿主范围一致');
  }
  if (lock.packages?.['']?.engines?.dsh !== DSH_SUPPORT_RANGE) {
    failures.push('package-lock.json 根 DSH engines 必须与 package.json 一致');
  }
  const expectedClientPeers = [
    '@deepseek-ai/dsh-client-locale',
    '@deepseek-ai/dsh-client-ui-conversation',
    '@deepseek-ai/dsh-client-ui-renderer',
    '@deepseek-ai/dsh-client-ui-session',
    '@deepseek-ai/dsh-client-ui-settings'
  ];
  for (const name of expectedClientPeers) {
    if (pkg.peerDependencies?.[name] !== DSH_SUPPORT_RANGE) {
      failures.push(`package.json ${name} 必须覆盖已验证的客户端 SDK 版本`);
    }
    if (lock.packages?.['']?.peerDependencies?.[name] !== pkg.peerDependencies?.[name]) {
      failures.push(`package-lock.json ${name} peer 范围必须与 package.json 一致`);
    }
    if (pkg.dependencies?.[name]) {
      failures.push(`package.json 不得把 DSH 官方包 ${name} 放入 dependencies`);
    }
  }
  if (pkg.dsh?.client?.inject?.some((name) => /dsh-client-runtime|dsh-client-ui-slots/.test(name))) {
    failures.push('package.json dsh.client.inject 不得恢复已移除的 Runtime/Slots 图入口');
  }
}

/* ---------- 汇总 ---------- */
stage('summary', { failures: failures.length, files: files.length });
if (failures.length) {
  console.error(`lint 失败（${failures.length} 项）：`);
  for (const f of failures) console.error(' - ' + f.replace(/\n/g, '\n   '));
  process.exit(1);
}
console.log(`lint OK —— ${files.length} 个文件语法通过 + 结构契约守卫通过`);
trace('complete', { files: files.length });
