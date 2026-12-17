#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

let cliNetworkConfigPath, cliNetworkManager, cliScheduler, cliSchedulerConfigPath;

class CliUsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CliUsageError';
    this.code = 'IRIS_CLI_USAGE';
  }
}

function usage() {
  return [
    'Usage:',
    '  JSON input: --input <json>, --input-file <path>, or --input - (stdin).',
    '  --provider-extension <absolute-js-or-mjs-entry> explicitly loads trusted Provider code; repeat for multiple extensions. Experimental v0, no installation or directory discovery.',
    '  dsh-iris providers protocols [--provider-extension <absolute-entry>] lists protocol/configuration descriptions without credentials or model calls.',
    '  dsh-iris plugins list',
    '  dsh-iris plugins inspect --plugin-config <absolute-startup.json>',
    '    Explicit trusted plugin entries, versions, contributions and selections; inspect imports/activates trusted code but does not start Core or grant connections.',
    '  dsh-iris web serve ... --plugin-config <absolute-startup.json> [--auth-store <absolute-private-directory>]',
    '    entries load plugins; operations enables exact business IDs; panel selects pages/settings/renderers. MCP grants remain separate. Do not combine with --provider-extension.',
    '  dsh-iris skills <install|status|uninstall> --target kimi [--directory <absolute-skills-directory>]',
    '  dsh-iris skills <install|status|uninstall> --directory <absolute-skills-directory>',
    '  dsh-iris skills <install|status|uninstall> --bundle <absolute-connection-skill.json> --directory <absolute-skills-directory> [--dry-run]',
    '    install/uninstall accept --dry-run. Copy only iris-core; preserve local changes and archive managed updates/removals outside the scan directory. status is read-only and does not verify host discovery.',
    '  dsh-iris doctor [--data-root <absolute-path>] [--json]',
    '  dsh-iris api init --data-root <empty-existing-flow-root>',
    '  dsh-iris execution init --data-root <empty-existing-flow-root> [--image-generation|--audio|--video|--vision]',
    '    Initialize a NEW v1 request container, v2 with --image-generation, v3 with --audio, v4 with --video, or v5 with --vision (all previous flows + vision/OCR). Existing roots are never migrated.',
    '  dsh-iris execution inspect --data-root <v1-flow-root>',
    '  dsh-iris execution recover-lease --data-root <v1-flow-root> --confirm-stale-pid <pid>',
    '  dsh-iris connection create --data-root <execution-flow-root> --directory <new-private-directory> --origin <http://127.0.0.1:port> --label <name> [--harness <generic|kimi|dsh>] [--scopes <read,create,execute,stop>] [--capabilities <image-edit,image-generate,tts,transcribe,video-generate,vision,ocr,vision-locate,media-summarize,local-media,inbox,html-render,outbox|none>] [--tools <comma-separated-names|none>]',
    '  dsh-iris api serve ... --allow-execution --provider-config <absolute-path> [--connections-file <private-grants-file>] [--inbox-dir <readonly-absolute-directory-outside-core>] [--browser-executable <absolute-chromium-path> [--browser-no-sandbox]]',
    '  dsh-iris api|web serve ... --allow-local-writes --outbox-dir <writable-absolute-directory-outside-core>',
    '    Controlled Artifact export requires the outbox capability and an explicit export tool grant.',
    '  dsh-iris mcp serve --connection-file <private-client-json> [--scopes <read,create,execute,stop>] [--capabilities <image-edit,image-generate,tts,transcribe,video-generate,vision,ocr,vision-locate,media-summarize,local-media,inbox,html-render,outbox|none>] [--tools <comma-separated-names|none>]',
    '    Official SDK stdio bridge to an already running Core service. Read-only by default; stdout contains MCP messages only.',
    '  dsh-iris mcp capabilities',
    '  dsh-iris mcp presets',
    '  dsh-iris mcp config --connection-file <private-client-json> [--preset <generic|claude|codex|kimi>-<stdio|http> | --transport <stdio|http> --format <mcpServers|entry|claude-json|codex-toml>] [--output <new-absolute-path>]',
    '  dsh-iris mcp check --connection-file <private-client-json> [--scopes <read,create,execute,stop>]',
    '    stdio config also accepts scopes/capabilities/tools. HTTP config includes credentials and requires a new file inside the connection private directory.',
    '  dsh-iris api serve ... --connections-file <private-grants-file> --allow-mcp',
    '  dsh-iris web serve ... --connection-store <private-directory-outside-core> --allow-connection-management [--allow-mcp] [--allow-execution --provider-config <absolute-path>]',
    '  dsh-iris web serve ... --provider-config <private-config> --allow-provider-management [--panel <trusted-panel-manifest.json>]',
    '  dsh-iris api|web serve ... --network-config <private-config> --allow-network-management',
    '  dsh-iris web serve ... --allow-local-writes --prompt-text-config <absolute-private-path>',
    '  dsh-iris api|web serve ... --scheduler-config <absolute-private-json> enables bounded media scheduling (HTTP concurrency <=4, rolling RPS and remote outstanding limits).',
    '    Explicit standard Streamable HTTP endpoint at /mcp; default remains disabled. Uses the existing Core service and user-selected connection tools.',
    '  dsh-iris operation list --data-root <execution-root> [--run-id <run-id>] [--limit <1..30>] [--cursor <operation-id>]',
    '  dsh-iris operation inspect <operation-id> --data-root <execution-root>',
    '  dsh-iris api serve --data-root <existing-flow-root> --token-file <new-absolute-path-outside-root> [--provider-config <absolute-path>] [--port <0..65535>] [--allow-local-writes] [--allow-selection]',
    '    Explicit loopback-only API, read-only by default. Local writes import images/audio and create Runs within the root capabilities, without generation. The session token is saved privately; stdout contains no token.',
    '  dsh-iris web serve --data-root <existing-flow-root> [--auth-store <absolute-private-directory>] [--provider-config <absolute-path>] [--port <0..65535>] [--allow-local-writes] [--allow-execution] [--allow-selection]',
    '    Default: set one access password, then sign in at origin. Remembered browser sessions survive normal restarts. No Token file is required.',
    '    Auth state defaults to $IRIS_HOME/web-auth/<root-key> ($IRIS_HOME defaults to ~/.iris). Open the initial loginUrl once to set your password.',
    '  dsh-iris web login --data-root <existing-flow-root> [--auth-store <absolute-private-directory>]',
    '  dsh-iris web password reset --data-root <existing-flow-root> [--auth-store <absolute-private-directory>]',
    '    Reset only the workbench password/browser sessions; Core work and MCP grants remain intact. Prints a setup link while the service is running.',
    '    Explicit --token-file or --token-dir keeps the legacy Token/link login mode. Do not combine them with --auth-store. api serve still requires one of these Token options.',
    '  dsh-iris web login --origin <http://127.0.0.1:port> --token-file <current-session-token-file>',
    '    Get a fresh one-time login link without restarting the workbench.',
    '    Workbench media APIs are read-only by default; explicit write flags do not require connection management. --allow-selection permits owner-only, revision-checked image selection. Execution enables supported image/speech/transcription/video/vision/OCR flows; Provider management uses its own owner-only flag.',
    '  dsh-iris runtime recover --data-root <absolute-path> --confirm-stale-pid <pid>',
    '  dsh-iris providers list --provider-config <absolute-path>',
    '  dsh-iris capabilities list --provider-config <absolute-path>',
    '  dsh-iris config <init|show|check> --provider-config <absolute-path>',
    '  dsh-iris network <init|show|check> --network-config <absolute-private-path>',
    '  dsh-iris network routing <init|copy> --network-config <new-private-path> [--input <json with source>]',
    '  dsh-iris network catalog create --network-config <v2-path> --provider-config <source-path> --output <new-private-path>',
    '  dsh-iris network bindings <list|set|remove> --network-config <v2-path> [--provider-config <wrapped-path> --input <json>]',
    '    Media/flow/tasks/web accept --network-config with wrapped Provider catalogs. Explicit policy failures never silently inherit or replay generation.',
    '  dsh-iris network <nodes|pools> list --network-config <absolute-private-path>',
    '  dsh-iris network <nodes|pools> <add|set|remove> --network-config <absolute-private-path> --input <json>',
    '    Owner-only resources use environment credential references and revision-checked mutations. Resources alone do not change routes; wrapped catalogs and explicit --network-config enable bound policies.',
    '  dsh-iris providers <add|set> --provider-config <absolute-path> --input <provider-json>',
    '  dsh-iris providers remove <provider-id> --provider-config <absolute-path>',
    '  dsh-iris models list --provider-config <absolute-path>',
    '  dsh-iris models <add|remove|caps|protocol|music-protocol|vision-input> <providerId::modelId> --provider-config <absolute-path> [--input <json>]',
    '  dsh-iris models discover <provider-id> --provider-config <absolute-path> [--apply <true|false>]',
    '  dsh-iris models test <providerId::modelId> --capability <vision|tts|image-gen|video-gen|transcribe> --provider-config <absolute-path> [--data-root <absolute-path>]',
    '  dsh-iris assignments <list|set|clear> --provider-config <absolute-path> [--input <json>]',
    '  dsh-iris vision <look|locate|ocr|summarize> --provider-config <absolute-path> --input <json> [--model-ref <providerId::modelId>] [--format <json|text>] [--output <path>] [--timeout-ms <1..120000>]',
    '    Core artifact_id / frame_artifact_ids inputs or transcribe=true require --data-root <absolute-path>; summarize supports --sheet-output <path>.',
    '  dsh-iris run crop --data-root <absolute-path> --input <json>',
    '  dsh-iris media diff --data-root <absolute-path> --input <json>',
    '  dsh-iris media frames --data-root <absolute-path> --input <json>',
    '  dsh-iris media mux --data-root <absolute-path> --input <json>',
    '  dsh-iris media html --data-root <absolute-path> --input <json> --browser-executable <absolute-path> [--browser-no-sandbox <true|false>] [--output <absolute-path>]',
    '  dsh-iris run image --data-root <absolute-path> --provider-config <absolute-path> --input <json>',
    '  dsh-iris run video --data-root <absolute-path> --provider-config <absolute-path> --input <json>',
    '  dsh-iris run tts --data-root <absolute-path> --provider-config <absolute-path> --input <json>',
    '  dsh-iris run music --data-root <absolute-path> --provider-config <absolute-path> --input <json>',
    '    retry_502 in --input sets extra requests after HTTP 502 (0–5, default 0). Each retry may incur another charge.',
    '  dsh-iris run transcribe --data-root <absolute-path> --provider-config <absolute-path> --input <json>',
    '  dsh-iris task inspect <id> --data-root <absolute-path>',
    '  dsh-iris task list --data-root <absolute-path>',
    '    list supports --offset, --limit, --status, --capability, --provider-id, --model-ref, --outcome, --delivery-state.',
    '  dsh-iris <task|artifact> inspect-many --data-root <absolute-path> --input <json>',
    '  dsh-iris task observe <id> --data-root <absolute-path> --provider-config <absolute-path>',
    '  dsh-iris task wait <id> --data-root <absolute-path> [--provider-config <absolute-path>] [--timeout-ms <1..1200000>] [--poll-interval-ms <50..60000>]',
    '  dsh-iris task redeliver <id> --data-root <absolute-path> [--provider-config <absolute-path>]',
    '  dsh-iris task cancel <id> --data-root <absolute-path> --provider-config <absolute-path>',
    '  dsh-iris task retry <id> --data-root <absolute-path> --provider-config <absolute-path> --input <json> --confirm-billing [--model-ref <providerId::modelId>]',
    '  dsh-iris artifact inspect <id> --data-root <absolute-path>',
    '  dsh-iris artifact import --data-root <absolute-path> --input <json with image_path>',
    '  dsh-iris artifact list --data-root <absolute-path>',
    '    artifact list supports --offset, --limit, --kind, --media-type, --task-id.',
    '  dsh-iris artifact export-many --data-root <absolute-path> --input <json> --output <absolute-directory>',
    '  dsh-iris artifact export <id> --data-root <absolute-path> --output <absolute-path>',
    '  dsh-iris artifact rebuild --data-root <absolute-path>',
    '  dsh-iris flow init --data-root <new-absolute-path>',
    '  dsh-iris flow create --data-root <absolute-path> --provider-config <absolute-path> --input <image-json>',
    '  dsh-iris models workflow-check <provider::workflow> --provider-config <absolute-path> [--input <workflow_parameters-json>] (read-only)',
    '    Use explicit model_ref and n=1. Edits require an imported source; text-to-image requires a new execution init --image-generation root. create saves private inputs but never submits.',
    '  dsh-iris flow <list|inspect> [run-id] --data-root <absolute-path>',
    '  dsh-iris flow continue <run-id> --data-root <absolute-path> [--provider-config <absolute-path>]',
    '  dsh-iris flow select <run-id> --data-root <absolute-path> --input <json with artifact_id>',
    '  dsh-iris flow export <run-id> --data-root <absolute-path> --output <absolute-path>',
    '  dsh-iris core <delete|cleanup> --data-root <absolute-path> [--input <json>] [--confirm-delete]',
    '    Default is a read-only preview. delete selects task_ids/artifact_ids; cleanup executes only explicitly selected preview paths.',
    '  dsh-iris core transactions --data-root <absolute-path>',
    '  dsh-iris core restore <transaction-id> --data-root <absolute-path>',
    '',
    'Commands never start DSH. run image and the task observe/redeliver/cancel/retry verbs contact a provider only when explicitly requested; provider configuration comes from a private file; explicit environment key references are resolved in this process. observe polls once, redeliver only re-downloads, and cancel is recorded as canceled only when the provider explicitly confirms; none of them ever submits an existing task again. task retry creates a NEW task that may incur duplicate generation billing and requires --confirm-billing; the prompt must be supplied again because Task records never persist prompts. Flow inputs do retain the prompt privately. flow continue may perform the first submission or observe/redeliver the original task, but never resubmits a task with an Attempt.'
  ].join('\n');
}

function flags(args, allowed) {
  const parsed = {};
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const name = typeof flag === 'string' && flag.startsWith('--') ? flag.slice(2) : '';
    if (!name || !(allowed.includes(name) || name === 'input-file' && allowed.includes('input')) || index + 1 >= args.length || String(args[index + 1]).startsWith('--')) {
      throw new CliUsageError('参数无效：' + String(flag || ''));
    }
    if (Object.prototype.hasOwnProperty.call(parsed, name)) throw new CliUsageError('参数重复：--' + name);
    parsed[name] = args[index + 1];
  }
  if (parsed['input-file']) {
    if (parsed.input !== undefined) throw new CliUsageError('--input 与 --input-file 只能选一个');
    parsed.input = readJsonSource(parsed['input-file']);
  } else if (parsed.input === '-') parsed.input = readJsonSource(0);
  return parsed;
}

function readJsonSource(file) {
  let fd;
  try {
    fd = file === 0 ? 0 : fs.openSync(file, 'r');
    const bytes = Buffer.alloc(2 * 1024 * 1024 + 1);
    let offset = 0, count;
    while (offset < bytes.length && (count = fs.readSync(fd, bytes, offset, bytes.length - offset, null))) offset += count;
    if (offset === bytes.length) throw new Error('too large');
    return bytes.subarray(0, offset).toString('utf8');
  } catch (_) { throw new CliUsageError('无法读取 JSON 输入，或大小超过 2 MiB'); }
  finally { if (fd !== undefined && fd !== 0) fs.closeSync(fd); }
}

function required(value, flag) {
  if (!String(value || '').trim()) throw new CliUsageError('缺少参数：--' + flag);
  return String(value);
}

function jsonInput(value) {
  try {
    const parsed = JSON.parse(required(value, 'input'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not object');
    return parsed;
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError('--input 必须是 JSON 对象');
  }
}

/** C-8: catchable signals dispose active runtimes before the CLI exits. */
const activeRuntimes = new Set();
const cliAbortController = new AbortController();
let cliProviderRegistry;
let shuttingDown = false;

function registerRuntime(runtime) {
  activeRuntimes.add(runtime);
  return () => activeRuntimes.delete(runtime);
}

async function disposeActiveRuntimes() {
  await Promise.allSettled([...activeRuntimes].map((runtime) => runtime.dispose().catch(() => {})));
  activeRuntimes.clear();
  try { await cliProviderRegistry?.dispose(); }
  finally { try { await cliNetworkManager?.dispose(); } finally { cliScheduler?.dispose(); } }
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    const exitCode = signal === 'SIGINT' ? 130 : 143;
    if (shuttingDown) process.exit(exitCode);
    shuttingDown = true;
    cliAbortController.abort();
    disposeActiveRuntimes()
      .catch(() => {})
      .finally(() => process.exit(exitCode));
  });
}

async function withRawRuntime(mode, dataRoot, callback) {
  const { createCoreRuntime } = await import('../lib/core-runtime.js');
  const runtime = createCoreRuntime({ dataRoot: required(dataRoot, 'data-root'), mode });
  const unregister = registerRuntime(runtime);
  try {
    runtime.start();
    return await callback(runtime);
  } finally {
    try { await runtime.dispose(); } finally { unregister(); }
  }
}

async function withRuntime(mode, dataRoot, callback, ports = {}) {
  const { createCommandService } = await import('../lib/command-service.js');
  return withRawRuntime(mode, dataRoot, (runtime) => callback(createCommandService(runtime, ports)));
}

async function withApplication(dataRoot, callback, ports = {}) {
  const { createApplicationRuntime } = await import('../lib/application-runtime.js');
  const application = createApplicationRuntime({ dataRoot: required(dataRoot, 'data-root'), ...ports });
  const unregister = registerRuntime(application);
  try { return await callback(application); }
  finally { try { await application.dispose(); } finally { unregister(); } }
}

/** Own the service and its plugin registry in order, including cancellation during import/start. */
async function withCliLaunch(pluginConfig, launchOptions, callback) {
  const { loadPluginLaunch } = await import('../lib/plugin-launch.js');
  let loading, launch, api, disposal, startupFailure;
  const detail = error => ({ code: error.code || 'IRIS_CLI_FAILED', message: error.message || String(error),
    ...(error instanceof AggregateError ? { errors: error.errors.map(detail) } : {}) });
  const lifetime = { dispose() {
    if (!disposal) disposal = (async () => {
      if (loading) await Promise.allSettled([loading]); // main retains the original startup error.
      const failures = [];
      try { await api?.dispose(); } catch (error) { failures.push({ stage: 'core-stop', error }); }
      try { await launch?.dispose(); } catch (error) { failures.push({ stage: 'plugin-stop', error }); }
      if (failures.length) {
        const error = Object.assign(new AggregateError(failures.map(item => item.error), 'Core 服务或插件释放失败；已尝试两阶段收尾'), { code: 'IRIS_CLI_SERVICE_CLEANUP_FAILED' });
        error.diagnostic = { code: error.code, stage: 'shutdown', message: error.message, ...(pluginConfig ? { file: pluginConfig } : {}),
          errors: failures.map(item => ({ stage: item.stage, ...detail(item.error) })) };
        if (cliAbortController.signal.aborted) console.error(JSON.stringify(error.diagnostic));
        throw error;
      }
    })();
    return disposal;
  } };
  const unregister = registerRuntime(lifetime);
  try {
    loading = pluginConfig ? loadPluginLaunch(pluginConfig, launchOptions).then(value => (launch = value)) : Promise.resolve();
    await loading; cliAbortController.signal.throwIfAborted();
    return await callback(launch, value => { api = value; });
  } catch (error) { startupFailure = error; throw error; }
  finally {
    try { await lifetime.dispose(); }
    catch (error) { if (startupFailure) error.diagnostic.startup = detail(startupFailure); throw error; }
    finally { unregister(); }
  }
}

async function loadProviders(entries) {
  const { loadProviderRegistry } = await import('../lib/provider-extensions.js');
  cliProviderRegistry = await loadProviderRegistry(entries);
}

async function main(args, entries) {
  if (!args.length || args.includes('--help') || args.includes('-h')) {
    console.log(usage());
    return args.length ? 0 : 2;
  }

  // Explicit extensions must run even for local commands and invalid subcommands.
  if (entries.length) await loadProviders(entries);

  if (args[0] === 'plugins') {
    if (args[1] === 'list') {
      flags(args.slice(2), []);
      const { builtinLaunchPlugins } = await import('../lib/plugin-launch.js');
      console.log(JSON.stringify({ contractVersion: 0, builtins: builtinLaunchPlugins(), automaticDiscovery: false })); return 0;
    }
    if (args[1] !== 'inspect') throw new CliUsageError('plugins 仅支持 list/inspect');
    const options = flags(args.slice(2), ['plugin-config']);
    return withCliLaunch(required(options['plugin-config'], 'plugin-config'), {}, async launch => {
      console.log(JSON.stringify(launch.summary, null, 2)); return 0;
    });
  }

  if (args[0] === 'skills') {
    const rest = args.slice(2), dryRunFlags = rest.filter(value => value === '--dry-run');
    if (dryRunFlags.length > 1) throw new CliUsageError('参数重复：--dry-run');
    const options = flags(rest.filter(value => value !== '--dry-run'), ['target', 'directory', 'bundle']);
    const { manageCoreSkill } = await import('../lib/skill-installation.js');
    let result;
    try {
      result = manageCoreSkill({ action: args[1], target: options.target, directory: options.directory, bundle: options.bundle, dryRun: dryRunFlags.length === 1 });
    } catch (error) {
      if (error.code === 'IRIS_SKILL_OPTIONS_INVALID') throw new CliUsageError(error.message);
      throw error;
    }
    console.log(JSON.stringify(result, null, 2));
    return args[1] === 'status' && result.status !== 'current' ? 1 : 0;
  }

  if (args[0] === 'mcp') {
    if (args[1] === 'presets') {
      flags(args.slice(2), []);
      const { MCP_CONNECTION_PRESETS } = await import('../lib/mcp-delivery.js');
      console.log(JSON.stringify({ contractVersion: 0, presets: MCP_CONNECTION_PRESETS, installationDetected: false }, null, 2)); return 0;
    }
    if (args[1] === 'capabilities') {
      flags(args.slice(2), []);
      const { BRIDGE_CAPABILITIES, BRIDGE_CONTROL_TOOLS } = await import('../lib/core-bridge-selection.js');
      console.log(JSON.stringify({ contractVersion: 0, capabilities: BRIDGE_CAPABILITIES, controlTools: BRIDGE_CONTROL_TOOLS,
        implementedMedia: BRIDGE_CAPABILITIES.map(group => group.recipe).filter(Boolean), selectionDoesNotGenerate: true }, null, 2)); return 0;
    }
    if (!['serve', 'config', 'check'].includes(args[1])) throw new CliUsageError('mcp 支持 serve/config/check/capabilities/presets');
    const options = flags(args.slice(2), ['connection-file', 'scopes', 'capabilities', 'tools', ...(args[1] === 'config' ? ['transport', 'format', 'preset', 'output'] : [])]);
    const list = value => value === 'none' ? [] : value.split(',');
    const selected = { ...(options.capabilities !== undefined ? { capabilities: list(options.capabilities) } : {}),
      ...(options.tools !== undefined ? { tools: list(options.tools) } : {}) };
    if (args[1] === 'check') {
      const { checkMcpConnection } = await import('../lib/mcp-check.js');
      const result = await checkMcpConnection({ connectionFile: required(options['connection-file'], 'connection-file'),
        ...(options.scopes !== undefined ? { scopes: options.scopes.split(',') } : {}), ...selected });
      console.log(JSON.stringify(result, null, 2)); return result.ok ? 0 : 1;
    }
    if (args[1] === 'config') {
      const { exportMcpConfiguration } = await import('../lib/mcp-config.js');
      const result = exportMcpConfiguration({ connectionFile: required(options['connection-file'], 'connection-file'), ...selected,
        ...(options.scopes !== undefined ? { scopes: options.scopes.split(',') } : {}), transport: options.transport, format: options.format, presetId: options.preset, output: options.output });
      process.stdout.write(typeof result === 'string' ? result : JSON.stringify(result, null, 2) + '\n');
      return 0;
    }
    const { createMcpBridge } = await import('../lib/mcp-bridge.js');
    const manifest = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    const bridge = createMcpBridge({ connectionFile: required(options['connection-file'], 'connection-file'),
      requestedScopes: (options.scopes === undefined ? 'read' : options.scopes).split(','), ...selected, version: manifest.version });
    const unregister = registerRuntime(bridge);
    try { await bridge.start(); await bridge.closed; return 0; }
    finally { try { await bridge.dispose(); } finally { unregister(); } }
  }
  if (args[0] === 'connection') {
    if (args[1] !== 'create') throw new CliUsageError('connection 只支持显式 create');
    const options = flags(args.slice(2), ['data-root', 'directory', 'origin', 'harness', 'label', 'scopes', 'capabilities', 'tools']);
    const { createConnectionPair } = await import('../lib/core-connections.js');
    const result = createConnectionPair({ dataRoot: required(options['data-root'], 'data-root'), directory: required(options.directory, 'directory'), origin: required(options.origin, 'origin'),
      harnessKind: options.harness === undefined ? 'generic' : options.harness, label: required(options.label, 'label'),
      ...(options.scopes !== undefined ? { scopes: options.scopes.split(',') } : {}),
      ...(options.capabilities !== undefined ? { capabilities: options.capabilities === 'none' ? [] : options.capabilities.split(',') } : {}),
      ...(options.tools !== undefined ? { tools: options.tools === 'none' ? [] : options.tools.split(',') } : {}) });
    console.log(JSON.stringify(result, null, 2)); return 0;
  }
  if (args[0] === 'execution' || args[0] === 'operation') {
    if (args[0] === 'execution') {
      if (['inspect', 'recover-lease'].includes(args[1])) {
        const options = flags(args.slice(2), ['data-root', ...(args[1] === 'recover-lease' ? ['confirm-stale-pid'] : [])]);
        const dataRoot = required(options['data-root'], 'data-root');
        if (args[1] === 'recover-lease' && !/^[1-9][0-9]*$/.test(options['confirm-stale-pid'] || '')) throw new CliUsageError('需要明确回显 stale owner PID');
        const { inspectExecutionLease, recoverExecutionLease } = await import('../lib/operation-runner.js');
        const result = args[1] === 'inspect' ? inspectExecutionLease(dataRoot)
          : recoverExecutionLease(dataRoot, { confirmStalePid: Number(options['confirm-stale-pid']) });
        console.log(JSON.stringify(result, null, 2)); return 0;
      }
      if (args[1] !== 'init') throw new CliUsageError('不支持的 execution 子命令');
      const initArgs = args.slice(2), generationFlags = initArgs.filter(value => value === '--image-generation'), audioFlags = initArgs.filter(value => value === '--audio'), videoFlags = initArgs.filter(value => value === '--video'), visionFlags = initArgs.filter(value => value === '--vision');
      if (generationFlags.length + audioFlags.length + videoFlags.length + visionFlags.length > 1) throw new CliUsageError('初始化开关重复或冲突；vision包含视频、音频和图片，video包含音频和图片');
      const options = flags(initArgs.filter(value => !['--image-generation', '--audio', '--video', '--vision'].includes(value)), ['data-root']);
      const suppliedRoot = required(options['data-root'], 'data-root');
      if (!path.isAbsolute(suppliedRoot)) throw new CliUsageError('data-root 必须是已初始化的空 Flow 根绝对路径');
      let dataRoot;
      try { dataRoot = fs.realpathSync(suppliedRoot); }
      catch (_) { throw new CliUsageError('请先在新的专用数据根执行 flow init'); }
      const result = await withApplication(dataRoot, application =>
        application.execute('execution.init', visionFlags.length ? { vision: true } : videoFlags.length ? { video: true } : audioFlags.length ? { audio: true } : generationFlags.length ? { imageGeneration: true } : {}, { signal: cliAbortController.signal }));
      console.log(JSON.stringify(result, null, 2)); return 0;
    }
    if (!['list', 'inspect'].includes(args[1])) throw new CliUsageError('operation 只支持只读 list/inspect');
    const inspecting = args[1] === 'inspect';
    if (inspecting && (!args[2] || args[2].startsWith('--'))) throw new CliUsageError('缺少 Operation ID');
    const options = flags(args.slice(inspecting ? 3 : 2), ['data-root', ...(inspecting ? [] : ['run-id', 'limit', 'cursor'])]);
    if (options.limit !== undefined && !/^(?:[1-9]|[12][0-9]|30)$/.test(options.limit)) throw new CliUsageError('limit 必须是 1–30 的整数');
    const input = inspecting ? { id: args[2] } : { ...(options['run-id'] ? { runId: options['run-id'] } : {}),
      ...(options.limit !== undefined ? { limit: Number(options.limit) } : {}), ...(options.cursor ? { cursor: options.cursor } : {}) };
    const result = await withApplication(required(options['data-root'], 'data-root'), application =>
      application.execute('operation.' + args[1], input, { signal: cliAbortController.signal }));
    console.log(JSON.stringify(result, null, 2)); return 0;
  }

  if (args[0] === 'doctor') {
    const rest = args.slice(1);
    if (rest.filter((arg) => arg === '--json').length > 1) throw new CliUsageError('参数重复：--json');
    const options = flags(rest.filter((arg) => arg !== '--json'), ['data-root']);
    const { doctor, formatDoctorReport } = await import('../lib/doctor.js');
    const report = await doctor({ ...(options['data-root'] ? { dataRoot: options['data-root'] } : {}) });
    console.log(rest.includes('--json') ? JSON.stringify(report, null, 2) : formatDoctorReport(report));
    return report.exitCode;
  }

  if (args[0] === 'runtime' && args[1] === 'recover') {
    const options = flags(args.slice(2), ['data-root', 'confirm-stale-pid']);
    const confirmStalePid = Number(required(options['confirm-stale-pid'], 'confirm-stale-pid'));
    if (!Number.isSafeInteger(confirmStalePid) || confirmStalePid <= 0) {
      throw new CliUsageError('--confirm-stale-pid 必须是 Doctor 报告中的正整数 PID');
    }
    const { recoverCoreWriterLease } = await import('../lib/core-lease-recovery.js');
    const result = recoverCoreWriterLease(required(options['data-root'], 'data-root'), { confirmStalePid });
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  if (args[0] === 'core' && ['delete', 'cleanup', 'transactions', 'restore'].includes(args[1])) {
    const verb = args[1], restoring = verb === 'restore', selecting = ['delete', 'cleanup'].includes(verb);
    const rest = args.slice(restoring ? 3 : 2);
    const confirmation = rest.filter(arg => arg === '--confirm-delete').length;
    if (confirmation > 1 || (confirmation && !selecting)) throw new CliUsageError('--confirm-delete 参数无效或重复');
    const options = flags(rest.filter(arg => arg !== '--confirm-delete'), ['data-root', ...(selecting ? ['input'] : [])]);
    const input = restoring ? { transaction_id: required(args[2], 'transaction-id') } : selecting
      ? { ...(options.input ? jsonInput(options.input) : {}), confirm_delete: confirmation === 1 } : {};
    const result = await withRuntime(restoring || confirmation ? 'writer' : 'reader', options['data-root'], commands => commands.execute('core.' + verb, input));
    console.log(JSON.stringify(result, null, 2));
    return result.allowed === false ? 1 : 0;
  }

  if (args[0] === 'media' && args[1] === 'html') {
    const options = flags(args.slice(2), ['data-root', 'input', 'browser-executable', 'browser-no-sandbox', 'output']);
    if (options['browser-no-sandbox'] !== undefined && !['true', 'false'].includes(options['browser-no-sandbox'])) throw new CliUsageError('--browser-no-sandbox 必须是 true 或 false');
    const { createChromiumBrowser } = await import('../lib/chromium-browser.js');
    const browser = createChromiumBrowser({ executable: options['browser-executable'] || process.env.IRIS_BROWSER_EXECUTABLE,
      noSandbox: options['browser-no-sandbox'] === 'true' });
    const input = jsonInput(options.input);
    if (options.output && (!path.isAbsolute(options.output) || fs.existsSync(options.output))) throw new CliUsageError('--output 必须是未存在的绝对路径');
    const result = await withRuntime('writer', options['data-root'], async commands => {
      const rendered = await commands.execute('media.html', input);
      return options.output ? { ...rendered, export: await commands.execute('artifact.export', { artifact_id: rendered.artifact.id, output_path: options.output }) } : rendered;
    }, { browser });
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  if (args[0] === 'media' && ['diff', 'frames', 'mux'].includes(args[1])) {
    const options = flags(args.slice(2), ['data-root', 'input']);
    const input = jsonInput(options.input);
    const command = args[1] === 'diff' ? 'media.diff' : args[1] === 'mux' ? 'media.mux' : 'media.frames';
    const result = args[1] === 'diff'
      ? await withApplication(options['data-root'], application => application.execute(command, input, { signal: cliAbortController.signal }))
      : await withRuntime('writer', options['data-root'], commands => commands.execute(command, input));
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  if (args[0] === 'run' && args[1] === 'crop') {
    const options = flags(args.slice(2), ['data-root', 'input']);
    const input = jsonInput(options.input);
    const result = await withRuntime('writer', options['data-root'], (commands) =>
      commands.execute('crop', input));
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  if (args[0] === 'task' && args[1] === 'inspect' && args[2]) {
    const options = flags(args.slice(3), ['data-root']);
    const result = await withApplication(options['data-root'], application =>
      application.execute('task.inspect', { task_id: args[2] }, { signal: cliAbortController.signal }));
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  if (args[0] === 'task' && args[1] === 'list') {
    const options = flags(args.slice(2), ['data-root', 'offset', 'limit', 'status', 'capability', 'provider-id', 'model-ref', 'outcome', 'delivery-state']);
    const input = Object.fromEntries(Object.entries(options).filter(([key]) => key !== 'data-root').map(([key, value]) => [key.replaceAll('-', '_'), ['offset', 'limit'].includes(key) ? Number(value) : value]));
    const result = await withRuntime('reader', options['data-root'], (commands) =>
      commands.execute('task.list', input));
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  if (args[0] === 'artifact' && args[1] === 'import') {
    const options = flags(args.slice(2), ['data-root', 'input']);
    const result = await withApplication(options['data-root'], application =>
      application.execute('artifact.import', jsonInput(options.input), { signal: cliAbortController.signal }));
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  if (args[0] === 'artifact' && args[1] === 'inspect' && args[2]) {
    const options = flags(args.slice(3), ['data-root']);
    const result = await withApplication(options['data-root'], application =>
      application.execute('artifact.inspect', { artifact_id: args[2] }, { signal: cliAbortController.signal }));
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  if (args[0] === 'artifact' && args[1] === 'list') {
    const options = flags(args.slice(2), ['data-root', 'offset', 'limit', 'kind', 'media-type', 'task-id']);
    const input = Object.fromEntries(Object.entries(options).filter(([key]) => key !== 'data-root').map(([key, value]) => [key.replaceAll('-', '_'), ['offset', 'limit'].includes(key) ? Number(value) : value]));
    const result = await withApplication(options['data-root'], application =>
      application.execute('artifact.list', input, { signal: cliAbortController.signal }));
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  if (['task', 'artifact'].includes(args[0]) && ['inspect-many', 'export-many'].includes(args[1])) {
    if (args[0] === 'task' && args[1] === 'export-many') throw new CliUsageError('仅 Artifact 支持 export-many');
    const exporting = args[1] === 'export-many';
    const options = flags(args.slice(2), ['data-root', 'input', ...(exporting ? ['output'] : [])]);
    const input = { ...jsonInput(options.input), ...(exporting ? { output_directory: required(options.output, 'output') } : {}) };
    const result = await withRuntime(exporting ? 'writer' : 'reader', options['data-root'], commands => commands.execute(args[0] + '.' + args[1], input));
    console.log(JSON.stringify(result, null, 2));
    return result.results.some(entry => entry.error) ? 1 : 0;
  }

  if (args[0] === 'artifact' && args[1] === 'rebuild') {
    const options = flags(args.slice(2), ['data-root']);
    const result = await withRuntime('writer', options['data-root'], (commands) =>
      commands.execute('artifact.rebuild', {}));
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  if (args[0] === 'artifact' && args[1] === 'export' && args[2]) {
    const options = flags(args.slice(3), ['data-root', 'output']);
    const result = await withApplication(options['data-root'], application =>
      application.execute('artifact.export', {
        artifact_id: args[2],
        output_path: required(options.output, 'output')
      }, { signal: cliAbortController.signal }));
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  if (!cliProviderRegistry) await loadProviders([]);
  return runProviderCommand(args, cliProviderRegistry);
}

async function runProviderCommand(args, providerRegistry) {
  const { createProviderNetworkManager } = await import('../lib/network-routing.js');

  if (args[0] === 'providers' && args[1] === 'protocols') {
    flags(args.slice(2), []);
    console.log(JSON.stringify(providerRegistry.snapshot(), null, 2)); return 0;
  }

  if (args[0] === 'api' || args[0] === 'web') {
    const serveWorkbench = args[0] === 'web';
    if (serveWorkbench && args[1] === 'password') {
      if (args[2] !== 'reset') throw new CliUsageError('web password 仅支持 reset');
      const options = flags(args.slice(3), ['data-root', 'auth-store']);
      const dataRoot = required(options['data-root'], 'data-root');
      if (!path.isAbsolute(dataRoot)) throw new CliUsageError('data-root 必须是工作台数据根的绝对路径');
      const { manageWorkbenchPassword } = await import('../lib/workbench-auth-cli.js');
      console.log(JSON.stringify(await manageWorkbenchPassword({ dataRoot, directory: options['auth-store'], reset: true, signal: cliAbortController.signal })));
      return 0;
    }
    if (serveWorkbench && args[1] === 'login') {
      const options = flags(args.slice(2), ['origin', 'token-file', 'data-root', 'auth-store']);
      if (options['data-root'] !== undefined) {
        if (options.origin !== undefined || options['token-file'] !== undefined) throw new CliUsageError('口令登录用 data-root，旧 Token 登录用 origin/token-file，不能混用');
        if (!path.isAbsolute(options['data-root'])) throw new CliUsageError('data-root 必须是工作台数据根的绝对路径');
        const { manageWorkbenchPassword } = await import('../lib/workbench-auth-cli.js');
        console.log(JSON.stringify(await manageWorkbenchPassword({ dataRoot: options['data-root'], directory: options['auth-store'], signal: cliAbortController.signal })));
        return 0;
      }
      if (options['auth-store'] !== undefined) throw new CliUsageError('auth-store 需要同时明确 data-root');
      const origin = required(options.origin, 'origin'), tokenFile = required(options['token-file'], 'token-file');
      if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin) || Number(origin.split(':').at(-1)) > 65535) throw new CliUsageError('origin 必须是启动时输出的 http://127.0.0.1:端口');
      if (!path.isAbsolute(tokenFile)) throw new CliUsageError('token-file 必须是当前启动文件的绝对路径');
      let token;
      const fd = fs.openSync(tokenFile, 'r');
      try {
        const info = fs.fstatSync(fd);
        if (!info.isFile() || info.size > 256) throw new CliUsageError('请选择当前启动生成的小型 Token 文本文件');
        token = fs.readFileSync(fd, 'utf8').trim();
      } finally { fs.closeSync(fd); }
      if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new CliUsageError('Token 文件内容无效，请使用当前启动生成的文件');
      const response = await fetch(origin + '/api/v0/workbench/login-link', { method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: '{}',
        redirect: 'error', signal: AbortSignal.any([cliAbortController.signal, AbortSignal.timeout(15000)]) });
      if (!response.ok) throw new CliUsageError(response.status === 401 ? 'Token 已失效，请使用当前服务启动时生成的 Token 文件'
        : response.status === 404 || response.status === 405 ? '此服务不支持登录链接，请确认地址属于新版 web serve 工作台' : '无法获取登录链接，请检查本机工作台状态');
      const result = await response.json();
      if (result.contractVersion !== 0 || typeof result.loginUrl !== 'string' || !result.loginUrl.startsWith(origin + '/#login=')
          || !/^[A-Za-z0-9_-]{43}$/.test(result.loginUrl.slice((origin + '/#login=').length)) || !Number.isFinite(Date.parse(result.loginExpiresAt))) {
        throw new CliUsageError('工作台返回的登录链接无效');
      }
      console.log(JSON.stringify({ ...result, message: '打开 loginUrl 即可进入；链接 10 分钟内有效、仅用一次，刷新无需重新登录。' }));
      return 0;
    }
    if (!serveWorkbench && args[1] === 'init') {
      const options = flags(args.slice(2), ['data-root']);
      const suppliedRoot = required(options['data-root'], 'data-root');
      if (!path.isAbsolute(suppliedRoot)) throw new CliUsageError('data-root 必须是已初始化的空 Flow 根绝对路径');
      let dataRoot;
      try { dataRoot = fs.realpathSync(suppliedRoot); }
      catch (_) { throw new CliUsageError('请先在新的专用数据根执行 flow init'); }
      const initialized = await withApplication(dataRoot, application => application.execute('creation.init', {}, { signal: cliAbortController.signal }));
      console.log(JSON.stringify(initialized));
      return 0;
    }
    if (args[1] !== 'serve') throw new CliUsageError(`不支持的 ${args[0]} 子命令`);
    const rest = args.slice(2), localWriteFlags = rest.filter(value => value === '--allow-local-writes'), executionFlags = rest.filter(value => value === '--allow-execution'), selectionFlags = rest.filter(value => value === '--allow-selection'), mcpFlags = rest.filter(value => value === '--allow-mcp'), managementFlags = rest.filter(value => value === '--allow-connection-management'), providerFlags = rest.filter(value => value === '--allow-provider-management'), networkFlags = rest.filter(value => value === '--allow-network-management'), browserNoSandboxFlags = rest.filter(value => value === '--browser-no-sandbox');
    if (localWriteFlags.length > 1 || executionFlags.length > 1 || selectionFlags.length > 1 || mcpFlags.length > 1 || managementFlags.length > 1 || providerFlags.length > 1 || networkFlags.length > 1 || browserNoSandboxFlags.length > 1) throw new CliUsageError('写入/执行/选择/MCP/管理/浏览器参数重复');
    const allowExecution = executionFlags.length === 1, allowLocalWrites = localWriteFlags.length === 1 || allowExecution;
    const allowSelection = selectionFlags.length === 1;
    const allowConnectionManagement = managementFlags.length === 1;
    const options = flags(rest.filter(value => !['--allow-local-writes', '--allow-execution', '--allow-selection', '--allow-mcp', '--allow-connection-management', '--allow-provider-management', '--allow-network-management', '--browser-no-sandbox'].includes(value)), ['data-root', 'token-file', 'token-dir', 'auth-store', 'provider-config', 'port', 'connections-file', 'connection-store', 'panel', 'plugin-config', 'inbox-dir', 'outbox-dir', 'browser-executable', ...(serveWorkbench ? ['prompt-text-config'] : [])]);
    const suppliedRoot = required(options['data-root'], 'data-root');
    const passwordMode = serveWorkbench && options['token-file'] === undefined && options['token-dir'] === undefined;
    if (!passwordMode && Boolean(options['token-file']) === Boolean(options['token-dir'])) throw new CliUsageError('请选择且只选择 --token-file 或 --token-dir');
    if (options['auth-store'] !== undefined && !passwordMode) throw new CliUsageError('auth-store 仅用于默认口令工作台；不能与 Token 参数或 api serve 混用');
    if (!path.isAbsolute(suppliedRoot) || !passwordMode && !path.isAbsolute(options['token-file'] || options['token-dir'])) throw new CliUsageError('data-root 与 token-file/token-dir 必须是绝对路径');
    if (options['inbox-dir'] !== undefined && !path.isAbsolute(options['inbox-dir'])) throw new CliUsageError('inbox-dir 必须是已存在的绝对目录路径');
    if (options['outbox-dir'] !== undefined && !path.isAbsolute(options['outbox-dir'])) throw new CliUsageError('outbox-dir 必须是已存在的绝对目录路径');
    if (options['browser-executable'] !== undefined && !path.isAbsolute(options['browser-executable'])) throw new CliUsageError('browser-executable 必须是 Chromium 可执行文件的绝对路径');
    if (options['prompt-text-config'] !== undefined && !path.isAbsolute(options['prompt-text-config'])) throw new CliUsageError('prompt-text-config 必须是绝对路径');
    if (browserNoSandboxFlags.length === 1 && options['browser-executable'] === undefined) throw new CliUsageError('browser-no-sandbox 需要同时明确指定 --browser-executable');
    let tokenFile = options['token-file'];
    if (options.port !== undefined && (!/^\d+$/.test(options.port) || Number(options.port) > 65535)) throw new CliUsageError('port 必须是 0–65535 的整数');
    // Pin the physical root for both the server and the outside-root credential check.
    let dataRoot;
    try { dataRoot = fs.realpathSync(suppliedRoot); }
    catch (_) { throw new CliUsageError('data-root 必须是已初始化且可读取的 Flow 根'); }
    const { resolveWorkbenchAuthDirectory } = await import('../lib/workbench-auth.js');
    const { checkLocalApiTokenDirectory, writeLocalApiTokenDirectory } = await import('../lib/local-api-token-directory.js');
    const { createLocalReadApi, writeLocalApiTokenFile } = await import('../lib/local-api.js');
    const authDirectory = passwordMode ? resolveWorkbenchAuthDirectory(dataRoot, options['auth-store']) : undefined;
    if (options['token-dir']) checkLocalApiTokenDirectory(options['token-dir'], dataRoot);
    return withCliLaunch(options['plugin-config'], { serveWorkbench, panelManifestPath: options.panel }, async (launch, ownApi) => {
      const api = createLocalReadApi({ dataRoot, providerConfigPath: options['provider-config'], allowLocalWrites, serveWorkbench,
        promptTextConfigPath: options['prompt-text-config'],
        ...(cliNetworkConfigPath || cliScheduler ? { networkConfigPath: cliNetworkConfigPath,
          networkManager: cliNetworkManager ||= createProviderNetworkManager({ networkConfigPath: cliNetworkConfigPath, scheduler: cliScheduler }), scheduler: cliScheduler } : {}),
        ...(passwordMode ? { workbenchAuth: { directory: authDirectory } } : {}),
        ...(options['inbox-dir'] !== undefined ? { inboxDir: options['inbox-dir'] } : {}),
        ...(options['outbox-dir'] !== undefined ? { outboxDir: options['outbox-dir'],
          privateConfigPaths: [options['token-file'], options['token-dir'], options['plugin-config'], cliSchedulerConfigPath] } : {}),
        ...(options['browser-executable'] !== undefined ? { browserExecutable: options['browser-executable'], browserNoSandbox: browserNoSandboxFlags.length === 1 } : {}),
        allowExecution, allowSelection, allowMcp: mcpFlags.length === 1, connectionsFile: options['connections-file'], allowConnectionManagement, connectionStore: options['connection-store'], providerRegistry,
        ...(launch ? { pluginRegistry: launch.registry, providerRegistry: launch.registry.providers, allowedOperations: launch.allowedOperations,
          panelContributions: launch.panelContributions } : {}),
        allowProviderManagement: providerFlags.length === 1, allowNetworkManagement: networkFlags.length === 1, panelManifestPath: options.panel });
      ownApi(api);
      const started = await api.start({ port: options.port === undefined ? 0 : Number(options.port) });
      if (!passwordMode) {
        if (options['token-dir']) tokenFile = writeLocalApiTokenDirectory(options['token-dir'], started.accessToken, dataRoot);
        else writeLocalApiTokenFile(tokenFile, started.accessToken, dataRoot);
      }
      console.log(JSON.stringify({ contractVersion: 0, readOnly: !allowLocalWrites && !allowSelection, origin: started.origin,
        ...(passwordMode ? { authentication: started.authentication, authStore: authDirectory } : { tokenFile }),
        ...(launch ? { pluginLaunch: launch.summary } : {}),
        ...(serveWorkbench ? { loginUrl: started.loginUrl, loginExpiresAt: started.loginExpiresAt } : {}),
        ...(allowConnectionManagement ? { connectionManagement: true } : {}),
        ...(providerFlags.length ? { providerManagement: true } : {}),
        ...(networkFlags.length ? { networkManagement: true } : {}),
        ...(options['inbox-dir'] !== undefined ? { inboxEnabled: true } : {}),
        ...(api.snapshot().outboxEnabled ? { outboxEnabled: true } : {}),
        ...(options['browser-executable'] !== undefined ? { htmlRenderEnabled: true } : {}),
        ...(started.mcpEndpoint ? { mcpEndpoint: started.mcpEndpoint } : {}),
        message: passwordMode ? (started.authentication.configured ? '工作台已启动，打开 origin 用访问口令登录；记住设备后可跨正常重启继续使用。'
          : '首次使用请打开 loginUrl 设置访问口令；之后打开普通地址即可登录，无需 Token 文件。')
          : serveWorkbench ? (providerFlags.length ? 'Core 工作台与供应商管理已启动；打开 loginUrl 即可进入。配置保存不生成媒体。'
          : allowConnectionManagement ? 'Core 工作台与连接管理已启动；打开 loginUrl 即可进入。配置连接不执行媒体。'
          : allowLocalWrites || allowSelection ? 'Core 工作台已启动；打开 loginUrl 即可进入。媒体 API 按显式开关开放。'
          : launch?.allowedOperations !== undefined ? 'Core 工作台已启动；打开 loginUrl 即可进入。插件业务按启动选择开放，媒体 API 保持只读。'
          : '只读工作台已启动；打开 loginUrl 即可进入。')
          : allowExecution ? '有限执行 API 已启动；显式继续才执行，停止只中止本地等待，重启不自动重提。'
          : allowLocalWrites ? '本地创建 API 已启动；只上传/创建，不执行生成。会话 Token 在指定私有文件中，退出后失效。'
          : allowSelection ? '本地选择 API 已启动；只更新已完成流程的选择，不执行生成。会话 Token 在指定私有文件中，退出后失效。'
          : launch?.allowedOperations !== undefined ? '插件业务 API 已启动；按启动选择执行，媒体 API 保持只读。会话 Token 在指定私有文件中，退出后失效。'
          : '只读本地 API 已启动；会话 Token 在指定私有文件中，退出后失效。' }));
      await api.closed;
      return 0;
    });
  }

  const { providerNetworkRequirement, networkPolicyError } = await import('../lib/network-policy.js');

  function cliResolveNetwork({ provider, ...context }) {
    const requirement = context.networkRequirement || providerNetworkRequirement(provider);
    if (requirement === undefined && !cliScheduler) return undefined;
    cliNetworkManager ||= createProviderNetworkManager({ networkConfigPath: cliNetworkConfigPath, scheduler: cliScheduler });
    return cliNetworkManager.resolveProviderNetwork({ ...context, networkRequirement: requirement });
  }

  if (args[0] === 'flow') {
    const verb = args[1];
    if (!['init', 'create', 'list', 'inspect', 'continue', 'select', 'export'].includes(verb)) throw new CliUsageError('不支持的 flow 子命令');
    const needsId = ['inspect', 'continue', 'select', 'export'].includes(verb);
    if (needsId && (!args[2] || args[2].startsWith('--'))) throw new CliUsageError('缺少 Run ID');
    const allowed = ['data-root', ...(['create', 'continue'].includes(verb) ? ['provider-config'] : []),
      ...(['create', 'select'].includes(verb) ? ['input'] : []), ...(verb === 'export' ? ['output'] : [])];
    const options = flags(args.slice(needsId ? 3 : 2), allowed);
    const input = ['create', 'select'].includes(verb) ? jsonInput(options.input) : {};
    if (verb === 'select' && Object.keys(input).some(key => key !== 'artifact_id')) throw new CliUsageError('flow select 只接受 artifact_id');
    if (needsId) input.run_id = args[2];
    if (verb === 'export') input.output_path = required(options.output, 'output');
    const { configuredImagePorts } = await import('../lib/configured-image-runtime.js');
    const { GenerationInputError } = await import('../lib/generation-input.js');
    const ports = options['provider-config'] ? configuredImagePorts(options['provider-config'], providerRegistry,
      { resolveProviderNetwork: cliResolveNetwork }) : {};
    let result;
    try {
      result = await withApplication(options['data-root'], application =>
        application.execute('flow.' + verb, input, { signal: cliAbortController.signal }), ports);
    } catch (error) {
      if (error instanceof GenerationInputError) throw new CliUsageError(error.message);
      throw error;
    }
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  const { loadProviderCatalog, providerCatalogSnapshot, catalogCapabilitySnapshot, imageCandidatesFromCatalog, musicCandidatesFromCatalog, providerForTaskFromCatalog, providerTaskBinding, transcribeCandidatesFromCatalog, ttsCandidatesFromCatalog, videoCandidatesFromCatalog } = await import('../lib/provider-catalog.js');

  if (['providers', 'capabilities'].includes(args[0]) && args[1] === 'list') {
    const options = flags(args.slice(2), ['provider-config']);
    const catalog = loadProviderCatalog(required(options['provider-config'], 'provider-config'));
    const report = args[0] === 'providers' ? providerCatalogSnapshot(catalog) : catalogCapabilitySnapshot(catalog, providerRegistry);
    console.log(JSON.stringify(report, null, 2));
    return 0;
  }

  if (args[0] === 'network') {
    const group = args[1];
    const collection = ['nodes', 'pools', 'bindings', 'routing', 'catalog'].includes(group);
    const verb = collection ? args[2] : group;
    const verbs = group === 'routing' ? ['init', 'copy'] : group === 'catalog' ? ['create'] : group === 'bindings' ? ['list', 'set', 'remove'] : collection ? ['list', 'add', 'set', 'remove'] : ['init', 'show', 'check'];
    if (!verbs.includes(verb)) {
      throw new CliUsageError('未知网络资源命令');
    }
    const mutation = collection && verb !== 'list' && !(group === 'routing' && verb === 'init') && group !== 'catalog';
    let options;
    try { options = flags(args.slice(collection ? 3 : 2), ['network-config', ...(mutation ? ['input'] : []),
      ...(['catalog', 'bindings'].includes(group) ? ['provider-config'] : []), ...(group === 'catalog' ? ['output'] : [])]); }
    catch (error) {
      if (!(error instanceof CliUsageError)) throw error;
      throw new CliUsageError('网络参数无效：请使用 --network-config；写入内容通过 --input、--input-file 或 --input - 提供。代理地址请在节点 JSON 中分别填写 host/port，认证使用环境变量引用');
    }
    const file = required(options['network-config'], 'network-config');
    const { readNetworkConfig, executeNetworkConfigCommand } = await import('../lib/network-config-service.js');
    if (group === 'catalog') {
      const { atomicCreatePrivate } = await import('../lib/private-storage.js');
      const { encodeProviderConfig, wrapProviderCatalog } = await import('../lib/provider-config-format.js');
      const network = readNetworkConfig(file).config;
      if (network.schemaVersion !== 2) throw networkPolicyError('IRIS_NETWORK_CONFIG_VERSION', '网络目录需使用显式新建或另存的 v2 网络文件');
      const source = loadProviderCatalog(required(options['provider-config'], 'provider-config'));
      const requirement = { schemaVersion: 1, configId: network.configId, catalogId: crypto.randomUUID() };
      const output = required(options.output, 'output');
      if (!path.isAbsolute(output)) throw new CliUsageError('output 必须是新私有文件的绝对路径');
      atomicCreatePrivate(output, JSON.stringify(encodeProviderConfig(wrapProviderCatalog(source, requirement)), null, 2) + '\n');
      console.log(JSON.stringify({ created: true, networkRequirement: requirement }));
      return 0;
    }
    let input = mutation ? jsonInput(options.input) : {};
    if (group === 'bindings' && verb === 'remove' && !options['provider-config']) {
      if (Object.keys(input).some(key => !['expectedRevision', 'catalogId', 'providerId', 'confirm'].includes(key))) throw new CliUsageError('解除遗留绑定需要明确目录身份、供应商、修订与确认');
    } else if (group === 'bindings' && verb !== 'list') {
      const catalog = loadProviderCatalog(required(options['provider-config'], 'provider-config'));
      const requirement = providerNetworkRequirement(catalog), network = readNetworkConfig(file).config;
      if (!requirement || requirement.configId !== network.configId) throw networkPolicyError('IRIS_NETWORK_CONFIG_MISMATCH', '绑定需要匹配的新版供应商目录与网络文件');
      const allowed = verb === 'set' ? ['expectedRevision', 'providerId', 'poolId'] : ['expectedRevision', 'providerId', 'confirm'];
      if (Object.keys(input).some(key => !allowed.includes(key)) || catalog.providers.filter(provider => provider.id === input.providerId).length !== 1) throw new CliUsageError('绑定输入需要该目录中明确且唯一的供应商身份');
      input = { ...input, catalogId: requirement.catalogId };
    }
    const result = executeNetworkConfigCommand(file, collection ? group + '.' + verb : verb, input, { signal: cliAbortController.signal });
    console.log(JSON.stringify(result, null, 2));
    return result.valid === false ? 1 : 0;
  }

  const { GenerationInputError, normalizeGenerationInput } = await import('../lib/generation-input.js');

  function generationInput(capability, input, options) {
    try { return normalizeGenerationInput(capability, input, options); }
    catch (error) {
      if (error instanceof GenerationInputError) throw new CliUsageError(error.message);
      throw error;
    }
  }

  if (['config', 'providers', 'models', 'assignments'].includes(args[0])) {
    const { parseModelRef, modelRef: qualifiedModelRef } = await import('../lib/models.js');
    const { executeConfigCommand } = await import('../lib/provider-config-service.js');
    const [group, verb] = args;
    const verbs = { config: ['init', 'show', 'check'], providers: ['add', 'set', 'remove'], models: ['list', 'add', 'remove', 'caps', 'protocol', 'music-protocol', 'vision-input', 'discover', 'test', 'workflow-check'], assignments: ['list', 'set', 'clear'] };
    if (!verbs[group].includes(verb)) throw new CliUsageError('未知配置命令');
    const positional = (group === 'providers' && verb === 'remove') || (group === 'models' && verb !== 'list');
    const id = positional ? required(args[2], group === 'providers' || verb === 'discover' ? 'provider-id' : 'model-ref') : undefined;
    const options = flags(args.slice(positional ? 3 : 2), ['provider-config', 'input', 'apply', 'capability', 'data-root']);
    if (options.apply !== undefined && !['true', 'false'].includes(options.apply)) throw new CliUsageError('--apply 必须是 true 或 false');
    let input = options.input ? jsonInput(options.input) : {};
    const probeInput = { ...input };
    if (group === 'providers') input = ['add', 'set'].includes(verb) ? { provider: jsonInput(options.input) } : { provider_id: id };
    if (group === 'models' && positional) {
      if (verb === 'discover') input = { provider_id: id, apply: options.apply === 'true' };
      else {
        if (!parseModelRef(id)) throw new CliUsageError('模型必须用 providerId::modelId 复合引用');
        input = { ...input, model_ref: id, ...(verb === 'test' ? { capability: required(options.capability, 'capability') } : {}) };
      }
    }
    const result = await executeConfigCommand(required(options['provider-config'], 'provider-config'), group === 'config' ? verb : group + '.' + verb, input, {
      signal: cliAbortController.signal, registry: providerRegistry, resolveProviderNetwork: cliResolveNetwork,
      probe: async ({ provider, modelId, capability, signal }) => {
        if (capability === 'music-gen') return { skipped: true, ok: false, reason: 'Music 不发起小样本探测；请使用 run music 提交创作要求' };
        if (capability === 'vision') {
          const { probeVisionModel } = await import('../lib/vision-model-routing.js');
          const { RED_TEST_IMAGE } = await import('../lib/vision.js');
          return probeVisionModel(provider, modelId, { bytes: Buffer.from(RED_TEST_IMAGE.split(',')[1], 'base64'), mediaType: 'image/png' }, { signal });
        }
        if (['video-gen', 'transcribe'].includes(capability) && !options.input) return {
          skipped: true, ok: false, reason: '请用 models test --input 提供与 run video/transcribe 相同的真实素材；未发起请求'
        };
        const { providerForImageModel, selectMediaProtocol, dashscopeTtsInputIssue } = await import('../lib/provider-protocol.js');
        if (capability === 'tts' && selectMediaProtocol(provider).mediaProtocol === 'dashscope') {
          const issue = dashscopeTtsInputIssue(modelId, probeInput.voice || provider.ttsVoice);
          if (issue) return { skipped: true, ok: false, reason: issue };
        }
        return withRawRuntime('writer', options['data-root'], async runtime => {
          const { createCommandService } = await import('../lib/command-service.js');
          const { createConfiguredProviderAdapter } = await import('../lib/provider-adapters.js');
          const { prepareProviderInput } = await import('../lib/provider-adapter.js');
          const { createProviderTaskRunner } = await import('../lib/provider-task-runner.js');
          const { videoTaskCandidates } = await import('../lib/video-input.js');
          const mediaCapability = capability === 'image-gen' ? 'image' : capability === 'video-gen' ? 'video' : capability;
          if (mediaCapability === 'image') provider = providerForImageModel(provider, modelId, providerRegistry);
          const adapter = createConfiguredProviderAdapter(provider, { allowRateLimited: true, modelId, registry: providerRegistry,
            network: cliResolveNetwork({ provider, providerId: provider.id }) });
          let providerInput = mediaCapability === 'image'
            ? { prompt: 'red circle', n: 1, ...(['openai-chat-images', 'openai-responses-images', 'comfyui'].includes(adapter.protocol) ? {} : {
              size: adapter.protocol === 'openai-images' ? '256x256' : '512*512'
            }) }
            : { text: '你好', voice: probeInput.voice || provider.ttsVoice || 'Cherry' };
          let candidates = [{ adapter, model: qualifiedModelRef(provider.id, modelId), selectionReason: 'explicit', providerBinding: providerTaskBinding(provider, providerRegistry) }];
          if (['video', 'transcribe'].includes(mediaCapability)) {
            const normalized = generationInput(mediaCapability, { ...probeInput, model_ref: qualifiedModelRef(provider.id, modelId) },
              { allowVideoPaths: true, allowAudioPath: true });
            providerInput = normalized.providerInput;
            if (mediaCapability === 'video') candidates = videoTaskCandidates(candidates, normalized);
            else if (normalized.audioPath) {
              if (adapter.networkRequirement) candidates = candidates.map(candidate => ({ ...candidate, prepareInput: async ({ signal, taskId, attemptId, networkBudget, recordNetworkRoute }) => {
                const prepared = await prepareProviderInput(adapter, { model: modelId, filePath: normalized.audioPath, signal }, { taskId, attemptId, networkBudget, recordNetworkRoute });
                return { audioUrl: prepared.url };
              } }));
              else {
                const prepared = await prepareProviderInput(adapter, { model: modelId, filePath: normalized.audioPath, signal });
                providerInput = generationInput('transcribe', { audio_url: prepared.url }).providerInput;
              }
            }
          }
          const submitted = await createProviderTaskRunner(runtime).submit({ capability: mediaCapability,
            candidates, providerInput });
          const waited = await createCommandService(runtime, { resolveTaskAdapter: () => adapter }).execute('task.wait', {
            task_id: submitted.task.id, timeout_ms: 60000, poll_interval_ms: 1000 });
          const task = waited.task;
          return { ok: task.outcome === 'succeeded' && task.deliveryState === 'ready', taskId: task.id,
            category: task.lastError?.category, httpStatus: task.lastError?.httpStatus, providerCode: task.lastError?.providerCode };
        });
      }
    });
    console.log(JSON.stringify(result, null, 2));
    return result.valid === false || result.passed === false ? 1 : 0;
  }

  async function generationCatalog(options, capability, modelRef, signal = cliAbortController.signal) {
    const file = required(options['provider-config'], 'provider-config');
    const catalog = loadProviderCatalog(file);
    if (!modelRef) {
      const { refreshCatalogDirectories } = await import('../lib/provider-config-service.js');
      await refreshCatalogDirectories(file, catalog, capability, { signal, registry: providerRegistry, resolveProviderNetwork: cliResolveNetwork });
    }
    return catalog;
  }

  if (args[0] === 'vision' && ['look', 'locate', 'ocr', 'summarize'].includes(args[1])) {
    const command = args[1];
    const options = flags(args.slice(2), ['provider-config', 'input', 'model-ref', 'format', 'output', 'sheet-output', 'data-root', 'timeout-ms']);
    const { executeVisionCommand, normalizeVisionInput } = await import('../lib/headless-vision.js');
    const input = normalizeVisionInput(command, jsonInput(options.input));
    const format = options.format || 'json';
    if (!['json', 'text'].includes(format)) throw new CliUsageError('--format 只支持 json 或 text');
    if (options['sheet-output'] && command !== 'summarize') throw new CliUsageError('--sheet-output 仅适用于 summarize');
    const outputs = [options.output, options['sheet-output']].filter(Boolean).map(file => path.resolve(file));
    if (new Set(outputs).size !== outputs.length) throw new CliUsageError('结果文件与拼图文件不能是同一路径');
    for (const file of outputs) {
      try {
        if (fs.existsSync(file) || !fs.statSync(path.dirname(file)).isDirectory()) throw new Error();
        fs.accessSync(path.dirname(file), fs.constants.W_OK);
      } catch (_) { throw new CliUsageError('输出文件已存在或父目录不可写'); }
    }
    const { recordCatalogRateLimit, recordCatalogAvailability, refreshCatalogDirectories } = await import('../lib/provider-config-service.js');
    const catalog = await generationCatalog(options, 'vision', options['model-ref'] || input.model_ref);
    if (input.transcribe && !input.transcribe_model_ref) await refreshCatalogDirectories(options['provider-config'], catalog, 'transcribe', { signal: cliAbortController.signal, registry: providerRegistry });
    const execute = runtime => executeVisionCommand({ command, input, catalog, runtime, registry: providerRegistry,
      onRateLimit: event => recordCatalogRateLimit(options['provider-config'], event),
      onModelAvailability: event => recordCatalogAvailability(options['provider-config'], event),
      modelRef: options['model-ref'] || '', signal: cliAbortController.signal,
      ...(options['timeout-ms'] !== undefined ? { timeoutMs: Number(options['timeout-ms']) } : {}) });
    const completed = input.transcribe
      ? await withRawRuntime('writer', options['data-root'], execute)
      : input.artifact_id || input.frame_artifact_ids ? await withRawRuntime('reader', options['data-root'], execute) : await execute();
    if (cliAbortController.signal.aborted) return 130;
    const rendered = (format === 'text' ? completed.text : JSON.stringify(completed.result, null, 2)) + '\n';
    try {
      if (options.output) fs.writeFileSync(path.resolve(options.output), rendered, { flag: 'wx', mode: 0o600 });
      if (options['sheet-output']) fs.writeFileSync(path.resolve(options['sheet-output']), completed.sheetBuffer, { flag: 'wx', mode: 0o600 });
    } catch (_) { throw new CliUsageError('无法保存输出文件（不会覆盖已有文件）'); }
    process.stdout.write(rendered);
    return completed.exitCode;
  }

  const { createTrackedProviderAdapter } = await import('../lib/configured-image-runtime.js');
  function trackedProviderAdapter(provider, options, task) {
    return createTrackedProviderAdapter(provider, options['provider-config'], task, providerRegistry, {
      network: cliResolveNetwork({ provider, providerId: provider.id, taskId: task?.id }) });
  }

  if (args[0] === 'run' && args[1] === 'image') {
    const options = flags(args.slice(2), ['data-root', 'provider-config', 'input']);
    const input = jsonInput(options.input);
    const { supportsImageEdit } = await import('../lib/provider-protocol.js');
    const resolveImageCandidates = async ({ modelRef, signal }) => {
      const catalog = await generationCatalog(options, 'image-gen', modelRef, signal);
      return imageCandidatesFromCatalog(catalog, modelRef, providerRegistry).map(route => ({
        adapter: trackedProviderAdapter(route.provider, options), model: route.modelRef,
        supportsImageEdit: supportsImageEdit(route.provider.mediaProtocol, route.model, providerRegistry),
        selectionReason: route.selectionReason,
        providerBinding: providerTaskBinding(route.provider, providerRegistry)
      }));
    };
    let result;
    try {
      result = await withApplication(options['data-root'], application =>
        application.generateImage(input, { signal: cliAbortController.signal }), { resolveImageCandidates });
    } catch (error) {
      if (error instanceof GenerationInputError) throw new CliUsageError(error.message);
      throw error;
    }
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  // 视频共用 Core；本地首帧/音频按实际候选在 Attempt 内准备。
  const { createProviderTaskRunner } = await import('../lib/provider-task-runner.js');
  if (args[0] === 'run' && args[1] === 'video') {
    const options = flags(args.slice(2), ['data-root', 'provider-config', 'input']);
    const { videoTaskCandidates } = await import('../lib/video-input.js');
    const normalized = generationInput('video', jsonInput(options.input), { allowVideoPaths: true });
    const { providerInput, modelRef } = normalized;
    const catalog = await generationCatalog(options, 'video-gen', modelRef);
    const routes = videoCandidatesFromCatalog(catalog, modelRef, providerRegistry);
    await withRawRuntime('writer', options['data-root'], async (runtime) => {
      const candidates = videoTaskCandidates(routes.map((route) => ({
        adapter: trackedProviderAdapter(route.provider, options), model: route.modelRef,
        selectionReason: route.selectionReason,
        providerBinding: providerTaskBinding(route.provider, providerRegistry)
      })), normalized);
      const result = await createProviderTaskRunner(runtime).submit({
        capability: 'video', candidates,
        providerInput
      });
      console.log(JSON.stringify(result, null, 2));
    });
    return 0;
  }

  // 语音合成输入冻结（E2 Profile）：同步完成型，一次命令内完成 Task → Artifact。
  if (args[0] === 'run' && args[1] === 'music') {
    const options = flags(args.slice(2), ['data-root', 'provider-config', 'input']);
    const { generateMusicTask } = await import('../lib/music-generation.js');
    const normalized = generationInput('music', jsonInput(options.input));
    const catalog = await generationCatalog(options, 'music-gen', normalized.modelRef);
    const routes = musicCandidatesFromCatalog(catalog, normalized.modelRef, providerRegistry);
    let result;
    await withRawRuntime('writer', options['data-root'], async runtime => {
      result = await generateMusicTask({ runner: createProviderTaskRunner(runtime),
        candidates: routes.map(route => ({ adapter: trackedProviderAdapter(route.provider, options), model: route.modelRef,
          selectionReason: route.selectionReason, providerBinding: providerTaskBinding(route.provider, providerRegistry) })),
        providerInput: normalized.providerInput, options: normalized.musicOptions, signal: cliAbortController.signal });
      console.log(JSON.stringify(result, null, 2));
    });
    return result.task.outcome === 'succeeded' && result.task.deliveryState === 'ready' ? 0 : 1;
  }

  if (args[0] === 'run' && args[1] === 'tts') {
    const options = flags(args.slice(2), ['data-root', 'provider-config', 'input']);
    const { providerInput, modelRef } = generationInput('tts', jsonInput(options.input));
    const catalog = await generationCatalog(options, 'tts', modelRef);
    const routes = ttsCandidatesFromCatalog(catalog, modelRef, providerRegistry);
    await withRawRuntime('writer', options['data-root'], async (runtime) => {
      const candidates = routes.map((route) => ({
        adapter: trackedProviderAdapter(route.provider, options), model: route.modelRef,
        selectionReason: route.selectionReason,
        providerBinding: providerTaskBinding(route.provider, providerRegistry)
      }));
      const result = await createProviderTaskRunner(runtime).submit({
        capability: 'tts', candidates,
        providerInput
      });
      console.log(JSON.stringify(result, null, 2));
    });
    return 0;
  }

  // 转写输入冻结（E3 Profile）：上传型异步——audio_url（公网/oss://）或
  // audio_path（本地文件，在写者与原 Attempt 建立后按实际候选上传，签名 URL 不落 Core）。
  if (args[0] === 'run' && args[1] === 'transcribe') {
    const options = flags(args.slice(2), ['data-root', 'provider-config', 'input']);
    const { prepareProviderInput } = await import('../lib/provider-adapter.js');
    const normalized = generationInput('transcribe', jsonInput(options.input), { allowAudioPath: true });
    const catalog = await generationCatalog(options, 'transcribe', normalized.modelRef);
    const routes = transcribeCandidatesFromCatalog(catalog, normalized.modelRef, providerRegistry);
    if (normalized.audioPath && !fs.existsSync(normalized.audioPath)) throw new CliUsageError('音频文件不存在');
    await withRawRuntime('writer', options['data-root'], async (runtime) => {
      const candidates = routes.map(route => {
        const adapter = trackedProviderAdapter(route.provider, options);
        return { adapter, model: route.modelRef,
        selectionReason: route.selectionReason,
        providerBinding: providerTaskBinding(route.provider, providerRegistry),
        ...(normalized.audioPath ? { prepareInput: async ({ signal, taskId, attemptId, networkBudget, recordNetworkRoute, modelRef, providerId }) => {
          const prepared = await prepareProviderInput(adapter, { model: route.model, filePath: normalized.audioPath, signal },
            { taskId, attemptId, networkBudget, recordNetworkRoute, modelRef, providerId });
          return { audioUrl: prepared.url };
        } } : {}) };
      });
      if (normalized.audioPath && candidates.every(candidate => typeof candidate.adapter.prepareInput !== 'function')) {
        throw Object.assign(new Error('所选协议未实现临时音频上传；请使用支持上传的转写协议或重新提供 audio_url'), {
          code: 'IRIS_PROVIDER_INPUT_PREPARATION_UNSUPPORTED'
        });
      }
      const result = await createProviderTaskRunner(runtime).submit({
        capability: 'transcribe', candidates,
        providerInput: normalized.providerInput
      });
      console.log(JSON.stringify(result, null, 2));
    });
    return 0;
  }

  if (args[0] === 'task' && args[1] === 'wait' && args[2]) {
    const options = flags(args.slice(3), ['data-root', 'provider-config', 'timeout-ms', 'poll-interval-ms']);
    const input = { task_id: args[2], ...(options['timeout-ms'] !== undefined ? { timeout_ms: Number(options['timeout-ms']) } : {}),
      ...(options['poll-interval-ms'] !== undefined ? { poll_interval_ms: Number(options['poll-interval-ms']) } : {}) };
    const inspected = await withRuntime('reader', options['data-root'], commands => commands.execute('task.inspect', { task_id: args[2] }));
    const { coreTaskWaitFinished } = await import('../lib/task-wait.js');
    const catalog = coreTaskWaitFinished(inspected.task) ? null : loadProviderCatalog(required(options['provider-config'], 'provider-config'));
    const result = await withRuntime(catalog ? 'writer' : 'reader', options['data-root'], commands => commands.execute('task.wait', input), {
      ...(catalog ? { resolveTaskAdapter: task => trackedProviderAdapter(providerForTaskFromCatalog(catalog, task, providerRegistry), options, task) } : {}) });
    console.log(JSON.stringify(result, null, 2));
    return result.timedOut ? 3 : result.ready ? 0 : 1;
  }

  if (args[0] === 'task' && args[1] === 'observe' && args[2]) {
    const options = flags(args.slice(3), ['data-root', 'provider-config']);
    const catalog = loadProviderCatalog(required(options['provider-config'], 'provider-config'));
    await withRuntime('reader', options['data-root'], (commands) => commands.execute('task.inspect', { task_id: args[2] }));
    const result = await withRuntime('writer', options['data-root'], (commands) => commands.execute('task.observe', { task_id: args[2] }), {
      resolveTaskAdapter: (task) => trackedProviderAdapter(providerForTaskFromCatalog(catalog, task, providerRegistry), options, task)
    });
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  if (args[0] === 'task' && args[1] === 'redeliver' && args[2]) {
    const options = flags(args.slice(3), ['data-root', 'provider-config']);
    const catalog = options['provider-config'] ? loadProviderCatalog(options['provider-config']) : null;
    await withRuntime('reader', options['data-root'], (commands) => commands.execute('task.inspect', { task_id: args[2] }));
    const result = await withRuntime('writer', options['data-root'], (commands) => commands.execute('task.redeliver', { task_id: args[2] }), {
      ...(catalog ? { resolveTaskAdapter: (task) => trackedProviderAdapter(providerForTaskFromCatalog(catalog, task, providerRegistry), options, task) } : {})
    });
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  if (args[0] === 'task' && args[1] === 'cancel' && args[2]) {
    const options = flags(args.slice(3), ['data-root', 'provider-config']);
    const catalog = loadProviderCatalog(required(options['provider-config'], 'provider-config'));
    await withRuntime('reader', options['data-root'], (commands) => commands.execute('task.inspect', { task_id: args[2] }));
    const result = await withRuntime('writer', options['data-root'], (commands) => commands.execute('task.cancel', { task_id: args[2] }), {
      resolveTaskAdapter: (task) => trackedProviderAdapter(providerForTaskFromCatalog(catalog, task, providerRegistry), options, task)
    });
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  if (args[0] === 'task' && args[1] === 'retry' && args[2]) {
    const rest = args.slice(3);
    const confirmBilling = rest.includes('--confirm-billing');
    const options = flags(rest.filter((arg) => arg !== '--confirm-billing'),
      ['data-root', 'provider-config', 'input', 'model-ref']);
    const input = jsonInput(options.input);
    const catalog = loadProviderCatalog(required(options['provider-config'], 'provider-config'));
    const dataRoot = required(options['data-root'], 'data-root');
    await withRuntime('reader', dataRoot, (commands) => commands.execute('task.inspect', { task_id: args[2] }));
    const result = await withRuntime('writer', dataRoot, (commands) => commands.execute('task.retry', {
      task_id: args[2],
      provider_input: input,
      model_ref: options['model-ref'],
      confirm_billing: confirmBilling
    }), {
      resolveTaskCandidates: async ({ capability, modelRef }) => {
        const catalog = await generationCatalog(options, { image: 'image-gen', video: 'video-gen', music: 'music-gen' }[capability] || capability, modelRef);
        return (capability === 'video'
        ? videoCandidatesFromCatalog(catalog, modelRef || undefined, providerRegistry)
        : capability === 'tts'
          ? ttsCandidatesFromCatalog(catalog, modelRef || undefined, providerRegistry)
          : capability === 'music'
            ? musicCandidatesFromCatalog(catalog, modelRef || undefined, providerRegistry)
          : capability === 'transcribe'
            ? transcribeCandidatesFromCatalog(catalog, modelRef || undefined, providerRegistry)
            : imageCandidatesFromCatalog(catalog, modelRef || undefined, providerRegistry)
      ).map((route) => ({
        adapter: trackedProviderAdapter(route.provider, options),
        model: route.modelRef,
        selectionReason: route.selectionReason,
        providerBinding: providerTaskBinding(route.provider, providerRegistry)
      }));
      }
    });
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  throw new CliUsageError('未知命令');
}

try {
  const args = [], entries = [], raw = process.argv.slice(2);
  for (let index = 0; index < raw.length; index++) {
    if (raw[index] !== '--provider-extension') args.push(raw[index]);
    else {
      const entry = raw[++index];
      if (!entry || entry.startsWith('--')) throw new CliUsageError('--provider-extension 缺少入口路径');
      entries.push(entry);
    }
  }
  if (args[0] !== 'network') for (let index = 0; index < args.length; index++) {
    if (args[index] !== '--network-config') continue;
    if (cliNetworkConfigPath !== undefined || !args[index + 1] || !path.isAbsolute(args[index + 1])) throw new CliUsageError('network-config 需要唯一、明确的绝对路径');
    cliNetworkConfigPath = args[index + 1]; args.splice(index, 2); index--;
  }
  for (let index = 0; index < args.length; index++) {
    if (args[index] !== '--scheduler-config') continue;
    if (!['api', 'web'].includes(args[0]) || args[1] !== 'serve') throw new CliUsageError('scheduler-config 首片仅用于 api/web serve；单次 CLI 和 DSH 独立路径保持原行为');
    if (cliSchedulerConfigPath !== undefined || !args[index + 1]) throw new CliUsageError('scheduler-config 需要唯一、明确的绝对路径');
    cliSchedulerConfigPath = args[index + 1]; args.splice(index, 2); index--;
  }
  if (cliSchedulerConfigPath !== undefined) {
    const { readSchedulingPolicy } = await import('../lib/scheduling-policy.js');
    const { createMediaScheduler } = await import('../lib/media-scheduler.js');
    cliScheduler = createMediaScheduler(readSchedulingPolicy(cliSchedulerConfigPath));
  }
  try {
    if (entries.length && args.includes('--plugin-config')) throw new CliUsageError('--plugin-config 与 --provider-extension 不能混用；Provider 插件应通过同一插件装配实例加载');
    process.exitCode = await main(args, entries);
  } finally { try { await cliProviderRegistry?.dispose(); } finally { try { await cliNetworkManager?.dispose(); } finally { cliScheduler?.dispose(); } } }
} catch (error) {
  const code = error && error.code || (error?.providerCode === 'IRIS_PROVIDER_DIRECTORY_CREDENTIALS' ? error.providerCode : 'IRIS_CLI_FAILED');
  const message = error && error.message || '命令执行失败';
  if (error.diagnostic) console.error(JSON.stringify(error.diagnostic));
  else console.error(code + ': ' + message);
  if (error instanceof CliUsageError) console.error('\n' + usage());
  process.exitCode = error instanceof CliUsageError ? 2 : 1;
}
