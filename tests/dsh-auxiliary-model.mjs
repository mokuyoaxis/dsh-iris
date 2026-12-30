import assert from 'node:assert/strict';
import sharp from 'sharp';
import { useTempDshHome } from './test-env.js';

useTempDshHome('iris-dsh-auxiliary-model');

const {
  IRIS_AUXILIARY_SLOTS,
  IRIS_AUXILIARY_SLOT_IDS,
  bindDshAuxiliarySlots,
  getDshAuxiliarySlot,
  listBoundDshAuxiliarySlotIds
} = await import('../lib/dsh-auxiliary-slots.js');
const { createDshHostAdapter } = await import('../lib/dsh-host-adapter.js');
const { optimizePrompt, resolvePromptOptimizerRouteAsync } = await import('../lib/prompt-optimizer.js');
const configStore = await import('../lib/prompt-optimizer-config.js');
const { runVisionRequest } = await import('../lib/vision-model-routing.js');
const { HOST_VISION_REF } = await import('../lib/models.js');
const { hostDoctor } = await import('../lib/doctor.js');
const {
  EXPECTED_IRIS_CLIENT_SEATS,
  EXPECTED_IRIS_ROUTES,
  EXPECTED_IRIS_SKILLS,
  EXPECTED_IRIS_TOOLS,
  HOST_CLIENT_PROTOCOL_VERSION,
  IRIS_PLUGIN_ID,
  beginHostRuntime,
  hostRuntimeEvidence,
  recordHostAuxiliarySlots,
  recordHostClient,
  recordHostRoutes,
  recordHostSkills,
  recordHostTool,
  resetHostRuntimeForTests
} = await import('../lib/host-runtime.js');

function createMockAuxiliaryService(state) {
  const registered = new Map();
  const stats = { resolveCalls: 0, configureCalls: 0, warnings: [] };
  class MockAuxiliaryModel {
    static bindSlot(ctx, task, page) {
      const descriptor = { ...task, settingsNs: 'auxiliary-model-' + task.id, page };
      registered.set(task.id, descriptor);
      if (typeof ctx.effect === 'function') {
        ctx.effect(() => () => { registered.delete(task.id); });
      }
      return {
        async resolve(primary, signal) {
          stats.resolveCalls++;
          signal?.throwIfAborted();
          if (state.resolveError) throw state.resolveError;
          const pref = state.preferences[task.id];
          const source = pref?.model ?? task.defaultModel;
          const selection = source === 'auxiliary' ? state.sharedModel : source;
          const inheritShared = source === 'auxiliary' && task.defaultEffort === 'inherit' && pref?.reasoningEffort === undefined;
          const effort = inheritShared ? state.sharedEffort : pref?.reasoningEffort;
          let target;
          if (selection && typeof selection === 'object') target = selection;
          else target = typeof primary === 'function' ? await primary() : primary;
          if (!target) {
            throw Object.assign(new Error('No auxiliary or primary model'), { code: 'AUXILIARY_MODEL_UNAVAILABLE' });
          }
          return {
            route: { provider: target.provider, model: target.model },
            ...(effort !== undefined ? { requestedEffort: effort } : {}),
            configure(controls, info) {
              stats.configureCalls++;
              const efforts = info?.reasoning?.efforts || [];
              if (effort !== undefined) {
                const match = efforts.find((item) => item.id === effort);
                if (match) return { ...controls, reasoningEffort: match.id };
                if (!inheritShared) {
                  throw Object.assign(new Error('Unsupported effort'), { code: 'UNSUPPORTED_REASONING_EFFORT' });
                }
                stats.warnings.push(`${task.id}: unsupported inherited effort ${effort}`);
              }
              if (task.defaultEffort === 'lowest' && efforts[0]) {
                return { ...controls, reasoningEffort: efforts[0].id };
              }
              return controls;
            }
          };
        }
      };
    }
    list() { return [...registered.values()]; }
  }
  return { instance: new MockAuxiliaryModel(), registered, stats };
}

function createFakeCtx(services = {}) {
  const map = new Map(Object.entries(services));
  const injectors = [];
  const effects = [];
  const ctx = {
    get(name) { return map.get(name); },
    inject(deps, callback) {
      injectors.push({ deps, callback });
      if (deps.every((dep) => map.has(dep))) callback(ctx);
    },
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') effects.push(dispose);
      return dispose;
    },
    provideService(name, value) {
      map.set(name, value);
      for (const item of injectors) {
        if (item.deps.every((dep) => map.has(dep))) item.callback(ctx);
      }
    },
    dispose() {
      for (const fn of effects.reverse()) fn();
    }
  };
  return ctx;
}

const samplePng = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#ff0000' } }).png().toBuffer();

// 1. Legacy DSH without auxiliaryModel: bindDshAuxiliarySlots is a clean no-op with zero errors,
//    and prompt optimizer retains current-session -> host-default routing.
{
  const legacyRequests = [];
  const legacyCtx = createFakeCtx({
    llm: {
      async resolveModelInfo(provider, model) {
        return { provider, id: model, inputModalities: ['text'], reasoning: { efforts: [{ id: 'off' }, { id: 'high' }] } };
      },
      async *stream(request) {
        legacyRequests.push(request);
        yield { type: 'text-delta', index: 0, text: 'legacy refined' };
        yield { type: 'finish', reason: { kind: 'stop' } };
      }
    },
    agentDefaultModel: { currentSelection: () => ({ provider: 'legacy', model: 'main' }) }
  });
  let boundCount = 0;
  assert.equal(bindDshAuxiliarySlots(legacyCtx, { onBound: () => { boundCount++; } }), false);
  assert.equal(boundCount, 0);
  assert.deepEqual(listBoundDshAuxiliarySlotIds(legacyCtx), []);
  const legacyHost = createDshHostAdapter(legacyCtx, { version: '0.3.0-rc.5' });
  assert.equal(legacyHost.ports.textModel.auxiliaryModelAvailable, false);
  assert.equal(legacyHost.ports.textModel.resolveAuxiliaryRoute, undefined);

  const resolvedDefault = await resolvePromptOptimizerRouteAsync(legacyHost, configStore.DEFAULT_PROMPT_OPTIMIZER_CONFIG, null);
  assert.equal(resolvedDefault.source, 'host-default');
  assert.equal(resolvedDefault.provider, 'legacy');
  assert.equal(resolvedDefault.model, 'main');

  const resolvedSession = await resolvePromptOptimizerRouteAsync(legacyHost, configStore.DEFAULT_PROMPT_OPTIMIZER_CONFIG, {
    provider: 'session-prov', model: 'session-model'
  });
  assert.equal(resolvedSession.source, 'current-session');
  assert.equal(resolvedSession.provider, 'session-prov');
  assert.equal(resolvedSession.model, 'session-model');

  const legacyOut = await optimizePrompt(legacyHost, { text: 'legacy prompt', target: 'general' });
  assert.equal(legacyOut.route.source, 'host-default');
  assert.equal(legacyOut.route.reasoningPolicy, 'off-if-supported');
  assert.equal(legacyOut.route.reasoningEffort, 'off');
  assert.equal(legacyRequests.at(-1).reasoningEffort, 'off');
}

// 2. DSH 0.4.0+ late-injected auxiliaryModel: prompt optimizer (all 4 route modes + configure() + effort precedence),
//    vision gate, cancellation, Host Doctor zero-call invariant, and unload cleanup.
{
  const auxState = {
    sharedModel: { provider: 'aux-prov', model: 'aux-fast' },
    sharedEffort: undefined,
    preferences: {},
    resolveError: null
  };
  const { instance: auxService, registered, stats: auxStats } = createMockAuxiliaryService(auxState);
  const requests = [];
  let resolveInfoCalls = 0;
  const models = {
    'primary-prov::primary-vision': {
      provider: 'primary-prov', id: 'primary-vision', inputModalities: ['text', 'image'],
      reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] }
    },
    // Efforts[0] is 'minimal' while efforts[1] is 'off' — proves configure() drove 'lowest', NOT Iris offId heuristic!
    'aux-prov::aux-fast': {
      provider: 'aux-prov', id: 'aux-fast', inputModalities: ['text'],
      reasoning: { efforts: [{ id: 'minimal' }, { id: 'off' }, { id: 'high' }] }
    },
    'aux-prov::aux-custom': {
      provider: 'aux-prov', id: 'aux-custom', inputModalities: ['text'],
      reasoning: { efforts: [{ id: 'off' }, { id: 'low' }, { id: 'high' }] }
    },
    'aux-prov::aux-no-reasoning': {
      provider: 'aux-prov', id: 'aux-no-reasoning', inputModalities: ['text']
    },
    'vision-prov::vl-dedicated': {
      provider: 'vision-prov', id: 'vl-dedicated', inputModalities: ['text', 'image'],
      reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] }
    }
  };
  const storedAttachments = new Map();
  let defaultSelection = { provider: 'primary-prov', model: 'primary-vision' };
  const ctx = createFakeCtx({
    llm: {
      async resolveModelInfo(provider, model) {
        resolveInfoCalls++;
        const info = models[provider + '::' + model];
        if (!info) throw new Error('unknown model');
        return info;
      },
      async *stream(request) {
        requests.push(request);
        yield { type: 'text-delta', index: 0, text: 'refined output' };
        yield { type: 'block-end', index: 0, block: { type: 'text', text: 'refined output' } };
        yield { type: 'finish', reason: { kind: 'stop' } };
      }
    },
    agentDefaultModel: { currentSelection: () => defaultSelection },
    attachments: {
      async saveImage({ data, mediaType, name }) {
        const ref = { attachmentId: 'att_' + (storedAttachments.size + 1), mediaType, name, bytes: data.byteLength };
        storedAttachments.set(ref.attachmentId, { data: new Uint8Array(data), mediaType });
        return ref;
      },
      async readImage(ref) { return storedAttachments.get(ref.attachmentId); }
    }
  });

  // Bind BEFORE auxiliaryModel arrives to verify late Cordis injection works seamlessly.
  resetHostRuntimeForTests();
  beginHostRuntime({ version: '0.4.0-alpha.1' });
  for (const name of EXPECTED_IRIS_TOOLS) recordHostTool(name);
  recordHostSkills(EXPECTED_IRIS_SKILLS);
  recordHostRoutes(EXPECTED_IRIS_ROUTES);
  recordHostClient({ pluginId: IRIS_PLUGIN_ID, version: '0.4.0-alpha.1', protocolVersion: HOST_CLIENT_PROTOCOL_VERSION, seats: EXPECTED_IRIS_CLIENT_SEATS });
  let boundIds = [];
  assert.equal(bindDshAuxiliarySlots(ctx, { onBound: (ids) => { boundIds = ids; recordHostAuxiliarySlots(ids); } }), false);
  ctx.provideService('auxiliaryModel', auxService);
  assert.deepEqual(boundIds, [...IRIS_AUXILIARY_SLOT_IDS]);
  assert.equal(registered.size, IRIS_AUXILIARY_SLOTS.length);
  assert.equal(registered.get('iris-prompt-optimize').defaultModel, 'auxiliary');
  assert.equal(registered.get('iris-prompt-optimize').defaultEffort, 'lowest');
  assert.equal(registered.get('iris-prompt-optimize').page, 'bundle');
  assert.equal(registered.get('iris-vision').defaultModel, 'primary');
  assert.equal(registered.get('iris-vision').defaultEffort, 'inherit');

  const host = () => createDshHostAdapter(ctx, { version: '0.4.0-alpha.1' });

  // 2a. Normal auxiliary slot resolution: Iris default 'off-if-supported' delegates to DSH configure({}, metadata).
  //     aux-fast has efforts: [minimal, off, high]; configure() picks efforts[0] = 'minimal', proving configure() ran.
  const routeChildCtx = { root: ctx, get: (name) => ctx.get(name) };
  const routeChildHost = createDshHostAdapter(routeChildCtx, { version: '0.4.0-alpha.1' });
  assert.equal(routeChildHost.ports.textModel.auxiliaryModelAvailable, true);
  assert.equal(typeof routeChildHost.ports.textModel.resolveAuxiliaryRoute, 'function');
  const cfgBefore1 = auxStats.configureCalls;
  const out1 = await optimizePrompt(routeChildHost, {
    text: 'draw a cat', target: 'image',
    route: { provider: 'primary-prov', model: 'primary-vision', reasoningEffort: 'high' }
  });
  assert.equal(auxStats.configureCalls, cfgBefore1 + 1, 'host-auxiliary under default off-if-supported MUST invoke configure()');
  assert.equal(out1.route.source, 'host-auxiliary');
  assert.equal(out1.route.provider, 'aux-prov');
  assert.equal(out1.route.model, 'aux-fast');
  assert.equal(out1.route.reasoningPolicy, 'host-auxiliary');
  assert.equal(out1.route.reasoningEffort, 'minimal');
  assert.equal(requests.at(-1).provider, 'aux-prov');
  assert.equal(requests.at(-1).model, 'aux-fast');
  assert.equal(requests.at(-1).reasoningEffort, 'minimal');

  // 2a-2. Model without reasoning efforts -> configure() returns {} -> outgoing request omits reasoningEffort.
  auxState.preferences['iris-prompt-optimize'] = { model: { provider: 'aux-prov', model: 'aux-no-reasoning' } };
  const outNoReason = await optimizePrompt(host(), { text: 'no reasoning model', target: 'general' });
  assert.equal(outNoReason.route.reasoningPolicy, 'host-auxiliary');
  assert.equal(outNoReason.route.reasoningEffort, 'provider-default');
  assert.equal(requests.at(-1).reasoningEffort, undefined);

  // 2b. Per-task override with explicit supported reasoningEffort -> configure() returns exact effort.
  auxState.preferences['iris-prompt-optimize'] = { model: { provider: 'aux-prov', model: 'aux-custom' }, reasoningEffort: 'low' };
  const cfgBefore2 = auxStats.configureCalls;
  const out2 = await optimizePrompt(host(), { text: 'draw a dog', target: 'image' });
  assert.equal(auxStats.configureCalls, cfgBefore2 + 1);
  assert.equal(out2.route.provider, 'aux-prov');
  assert.equal(out2.route.model, 'aux-custom');
  assert.equal(out2.route.reasoningPolicy, 'host-auxiliary');
  assert.equal(out2.route.reasoningEffort, 'low');
  assert.equal(requests.at(-1).reasoningEffort, 'low');

  // 2c. Unsupported explicit per-task effort -> configure() throws -> IRIS_MODEL_UNSUPPORTED, 0 model calls.
  const callsBeforeUnsupported = requests.length;
  auxState.preferences['iris-prompt-optimize'] = { model: { provider: 'aux-prov', model: 'aux-custom' }, reasoningEffort: 'nonexistent-level' };
  await assert.rejects(
    optimizePrompt(host(), { text: 'should not invoke', target: 'general' }),
    (err) => err.code === 'IRIS_MODEL_UNSUPPORTED' && err.invocation === 'not_invoked'
  );
  assert.equal(requests.length, callsBeforeUnsupported, 'unsupported effort must never call model');

  // 2c-2. Explicit Iris generation.reasoningEffort overrides supersede host auxiliary configure():
  //       (i) 'provider-default' suppresses reasoningEffort without calling configure(),
  //       (ii) explicit supported effort ('high') wins over host 'low',
  //       (iii) explicit 'inherit' uses caller requestedRoute.reasoningEffort,
  //       (iv) explicit unsupported effort rejects with 0 model calls!
  auxState.preferences['iris-prompt-optimize'] = { model: { provider: 'aux-prov', model: 'aux-custom' }, reasoningEffort: 'low' };
  configStore.importPromptOptimizerConfig({
    version: 1,
    generation: { reasoningEffort: 'provider-default' }
  });
  const cfgBeforeProvDef = auxStats.configureCalls;
  const outProvDef = await optimizePrompt(host(), { text: 'iris provider default', target: 'general' });
  assert.equal(auxStats.configureCalls, cfgBeforeProvDef, 'explicit Iris provider-default must not delegate to host configure()');
  assert.equal(outProvDef.route.source, 'host-auxiliary');
  assert.equal(outProvDef.route.reasoningPolicy, 'provider-default');
  assert.equal(outProvDef.route.reasoningEffort, 'provider-default');
  assert.equal(requests.at(-1).reasoningEffort, undefined);

  configStore.importPromptOptimizerConfig({
    version: 1,
    generation: { reasoningEffort: 'high' }
  });
  const cfgBeforeFixedEffort = auxStats.configureCalls;
  const outFixedEffort = await optimizePrompt(host(), { text: 'iris fixed effort', target: 'general' });
  assert.equal(auxStats.configureCalls, cfgBeforeFixedEffort);
  assert.equal(outFixedEffort.route.source, 'host-auxiliary');
  assert.equal(outFixedEffort.route.reasoningPolicy, 'fixed');
  assert.equal(outFixedEffort.route.reasoningEffort, 'high');
  assert.equal(requests.at(-1).reasoningEffort, 'high');

  configStore.importPromptOptimizerConfig({
    version: 1,
    generation: { reasoningEffort: 'inherit' }
  });
  const outInheritEffort = await optimizePrompt(host(), {
    text: 'iris inherit effort', target: 'general',
    route: { provider: 'primary-prov', model: 'primary-vision', reasoningEffort: 'high' }
  });
  assert.equal(outInheritEffort.route.source, 'host-auxiliary');
  assert.equal(outInheritEffort.route.reasoningPolicy, 'inherit');
  assert.equal(outInheritEffort.route.reasoningEffort, 'high');
  assert.equal(requests.at(-1).reasoningEffort, 'high');

  configStore.importPromptOptimizerConfig({
    version: 1,
    generation: { reasoningEffort: 'unsupported-iris-level' }
  });
  const callsBeforeBadIrisEffort = requests.length;
  await assert.rejects(
    optimizePrompt(host(), { text: 'bad iris effort', target: 'general' }),
    (err) => err.code === 'IRIS_MODEL_UNSUPPORTED' && err.invocation === 'not_invoked'
  );
  assert.equal(requests.length, callsBeforeBadIrisEffort);
  configStore.resetPromptOptimizerConfig();
  delete auxState.preferences['iris-prompt-optimize'];

  // 2d. Explicit fixed route in prompt-optimizer.json ALWAYS supersedes DSH auxiliary model (0 slot.resolve calls!).
  configStore.importPromptOptimizerConfig({
    version: 1,
    route: { mode: 'fixed', provider: 'primary-prov', model: 'primary-vision' }
  });
  const resolveBeforeFixed = auxStats.resolveCalls;
  const fixedOut = await optimizePrompt(host(), { text: 'fixed wins', target: 'general' });
  assert.equal(auxStats.resolveCalls, resolveBeforeFixed, 'fixed route must NEVER consult auxiliary slot');
  assert.equal(fixedOut.route.source, 'iris-fixed');
  assert.equal(fixedOut.route.provider, 'primary-prov');
  assert.equal(fixedOut.route.model, 'primary-vision');
  configStore.resetPromptOptimizerConfig();

  // 2d-2. Slot resolution failures: AUXILIARY_MODEL_UNAVAILABLE, generic discovery failure, and abort.
  //       None of them may fall back silently or call the model!
  const callsBeforeFailures = requests.length;
  const savedShared = auxState.sharedModel;
  auxState.sharedModel = null;
  defaultSelection = null;
  await assert.rejects(
    optimizePrompt(host(), { text: 'no aux and no primary', target: 'general' }),
    (err) => err.message.includes('找不到可用文本模型')
  );
  assert.equal(requests.length, callsBeforeFailures);

  auxState.sharedModel = savedShared;
  defaultSelection = { provider: 'primary-prov', model: 'primary-vision' };
  auxState.resolveError = new Error('provider discovery timeout');
  await assert.rejects(
    optimizePrompt(host(), { text: 'discovery error must fail closed', target: 'general' }),
    (err) => err.code === 'IRIS_MODEL_UNAVAILABLE' && err.invocation === 'not_invoked'
  );
  assert.equal(requests.length, callsBeforeFailures);
  auxState.resolveError = null;

  const abortedPrompt = new AbortController();
  abortedPrompt.abort();
  await assert.rejects(
    optimizePrompt(host(), { text: 'canceled prompt', target: 'general' }, { signal: abortedPrompt.signal }),
    (err) => err.code === 'IRIS_MODEL_ABORTED'
  );
  assert.equal(requests.length, callsBeforeFailures);

  // 2e. Vision slot defaults to 'primary' (never silently falls onto text-only shared auxiliary model!).
  const visionPrimary = await runVisionRequest(host(), {
    providers: [{ id: HOST_VISION_REF }],
    question: 'what color?',
    image: { bytes: new Uint8Array(samplePng), mediaType: 'image/png' }
  });
  assert.equal(visionPrimary.model, 'primary-vision');
  assert.equal(requests.at(-1).provider, 'primary-prov');
  assert.equal(requests.at(-1).model, 'primary-vision');

  // 2f. Explicit multimodal override on iris-vision routes cleanly & forwards configure() reasoningEffort.
  auxState.preferences['iris-vision'] = { model: { provider: 'vision-prov', model: 'vl-dedicated' }, reasoningEffort: 'low' };
  const cfgBeforeVision = auxStats.configureCalls;
  const visionOverride = await runVisionRequest(host(), {
    providers: [{ id: HOST_VISION_REF }],
    question: 'what color?',
    image: { bytes: new Uint8Array(samplePng), mediaType: 'image/png' }
  });
  assert.equal(auxStats.configureCalls, cfgBeforeVision + 1);
  assert.equal(visionOverride.model, 'vl-dedicated');
  assert.equal(requests.at(-1).provider, 'vision-prov');
  assert.equal(requests.at(-1).model, 'vl-dedicated');
  assert.equal(requests.at(-1).reasoningEffort, 'low');

  // 2f-2. Vision slot pointing to multimodal shared auxiliary model with unsupported inherited effort:
  //       configure() warns and falls back gracefully without crashing.
  auxState.sharedModel = { provider: 'vision-prov', model: 'vl-dedicated' };
  auxState.sharedEffort = 'unsupported-inherited';
  auxState.preferences['iris-vision'] = { model: 'auxiliary' };
  const warningsBefore = auxStats.warnings.length;
  const visionInheritedFallback = await runVisionRequest(host(), {
    providers: [{ id: HOST_VISION_REF }],
    question: 'inherited fallback',
    image: { bytes: new Uint8Array(samplePng), mediaType: 'image/png' }
  });
  assert.equal(visionInheritedFallback.model, 'vl-dedicated');
  assert.equal(requests.at(-1).reasoningEffort, undefined);
  assert.equal(auxStats.warnings.length, warningsBefore + 1);
  auxState.sharedModel = savedShared;
  auxState.sharedEffort = undefined;

  // 2g. Text-only override on iris-vision (even with an unsupported effort!) MUST reject with IRIS_MODEL_INCOMPATIBLE
  //     BEFORE calling model (0 calls).
  const callsBeforeTextVision = requests.length;
  auxState.preferences['iris-vision'] = { model: { provider: 'aux-prov', model: 'aux-fast' }, reasoningEffort: 'bad-effort' };
  await assert.rejects(
    runVisionRequest(host(), {
      providers: [{ id: HOST_VISION_REF }],
      question: 'must reject text-only vision override',
      image: { bytes: new Uint8Array(samplePng), mediaType: 'image/png' }
    }),
    (err) => err.code === 'IRIS_MODEL_INCOMPATIBLE' && err.invocation === 'not_invoked'
  );
  assert.equal(requests.length, callsBeforeTextVision);

  // 2h. Unsupported effort override on multimodal iris-vision MUST reject with IRIS_MODEL_UNSUPPORTED (0 calls).
  auxState.preferences['iris-vision'] = { model: { provider: 'vision-prov', model: 'vl-dedicated' }, reasoningEffort: 'bad-effort' };
  await assert.rejects(
    runVisionRequest(host(), {
      providers: [{ id: HOST_VISION_REF }],
      question: 'must reject bad effort',
      image: { bytes: new Uint8Array(samplePng), mediaType: 'image/png' }
    }),
    (err) => err.code === 'IRIS_MODEL_UNSUPPORTED' && err.invocation === 'not_invoked'
  );
  assert.equal(requests.length, callsBeforeTextVision);

  // 2h-2. Canceled vision request rejects with IRIS_MODEL_ABORTED and 0 model calls.
  delete auxState.preferences['iris-vision'];
  const abortedVision = new AbortController();
  abortedVision.abort();
  await assert.rejects(
    runVisionRequest(host(), {
      providers: [{ id: HOST_VISION_REF }],
      question: 'canceled vision',
      image: { bytes: new Uint8Array(samplePng), mediaType: 'image/png' },
      signal: abortedVision.signal
    }),
    (err) => err.code === 'IRIS_MODEL_ABORTED'
  );
  assert.equal(requests.length, callsBeforeTextVision);

  // 2i. Host Doctor reports auxiliary-model cleanly with ZERO slot.resolve, ZERO resolveModelInfo, ZERO stream calls.
  const callsBeforeDoctor = requests.length;
  const resolvesBeforeDoctor = auxStats.resolveCalls;
  const infoBeforeDoctor = resolveInfoCalls;
  const doctorOk = hostDoctor(host(), hostRuntimeEvidence(), { packageVersion: '0.4.0-alpha.1' });
  const auxCheckOk = doctorOk.checks.find((c) => c.id === 'auxiliary-model');
  assert.equal(auxCheckOk?.status, 'ok');
  assert.match(auxCheckOk.summary, /iris-prompt-optimize/);
  assert.match(auxCheckOk.summary, /iris-vision/);
  assert.equal(requests.length, callsBeforeDoctor);
  assert.equal(auxStats.resolveCalls, resolvesBeforeDoctor, 'Doctor must never trigger auxiliary model discovery');
  assert.equal(resolveInfoCalls, infoBeforeDoctor, 'Doctor must never call resolveModelInfo');

  const doctorMissingSlots = hostDoctor(host(), { ...hostRuntimeEvidence(), auxiliarySlots: [] }, { packageVersion: '0.4.0-alpha.1' });
  const auxCheckWarn = doctorMissingSlots.checks.find((c) => c.id === 'auxiliary-model');
  assert.equal(auxCheckWarn?.status, 'warn');
  assert.equal(requests.length, callsBeforeDoctor);
  assert.equal(auxStats.resolveCalls, resolvesBeforeDoctor);

  // 2j. Unload removes registered slots and WeakMap binding.
  ctx.dispose();
  assert.equal(registered.size, 0);
  assert.equal(getDshAuxiliarySlot(ctx, 'iris-prompt-optimize'), null);
}

// 3. Fail-closed capability detection for verify-dsh-host.mjs (P0.3).
{
  const { comparePluginVersions } = await import('../lib/plugin-contract.js');
  const {
    detectAuxiliaryModelCapability,
    detectMultiDirectoryWorkspaceCapability
  } = await import('../scripts/dsh-host-capabilities.mjs');

  const notFound = (name) => Object.assign(new Error('Cannot find module ' + name), { code: 'MODULE_NOT_FOUND' });

  // 3a. Pre-0.4.0 host missing modules records explicit skip reasons separately.
  const auxSkip = await detectAuxiliaryModelCapability({
    dshVersion: '0.3.0-rc.5',
    compareVersions: comparePluginVersions,
    resolveModule: (id) => { throw notFound(id); }
  });
  assert.equal(auxSkip.available, false);
  assert.equal(auxSkip.skipped, true);
  assert.match(auxSkip.reason, /0\.3\.0-rc\.5/);

  const wsSkip = await detectMultiDirectoryWorkspaceCapability({
    dshVersion: '0.3.0-rc.5',
    compareVersions: comparePluginVersions,
    resolveModule: (id) => { throw notFound(id); }
  });
  assert.equal(wsSkip.available, false);
  assert.equal(wsSkip.skipped, true);
  assert.match(wsSkip.reason, /dsh-session-environment/);

  // 3b. Even on pre-0.4.0 host, non-MODULE_NOT_FOUND load/import errors MUST fail loudly (never misclassified as skip).
  await assert.rejects(
    detectAuxiliaryModelCapability({
      dshVersion: '0.3.0-rc.5',
      compareVersions: comparePluginVersions,
      resolveModule: () => '/fake/aux.js',
      importModule: async () => { throw new SyntaxError('broken module'); }
    }),
    SyntaxError
  );
  await assert.rejects(
    detectMultiDirectoryWorkspaceCapability({
      dshVersion: '0.3.0-rc.5',
      compareVersions: comparePluginVersions,
      resolveModule: () => '/fake/env.js',
      importModule: async () => { throw new SyntaxError('broken env module'); }
    }),
    SyntaxError
  );

  // 3c. On 0.4.0-alpha.1+ hosts, missing module MUST hard fail (fail-closed!).
  for (const version of ['0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-alpha.3', '0.4.0-rc.1', '0.4.0-rc.2', '0.4.0', '0.4.1-alpha.1', '0.4.1']) {
    await assert.rejects(
      detectAuxiliaryModelCapability({
        dshVersion: version,
        compareVersions: comparePluginVersions,
        resolveModule: (id) => { throw notFound(id); }
      }),
      /预期提供 @deepseek-ai\/dsh-auxiliary-model/
    );
    await assert.rejects(
      detectMultiDirectoryWorkspaceCapability({
        dshVersion: version,
        compareVersions: comparePluginVersions,
        resolveModule: (id) => { throw notFound(id); }
      }),
      /预期提供 @deepseek-ai\/dsh-session-environment/
    );
  }

  // 3d. Missing expected methods on loaded modules MUST hard fail.
  await assert.rejects(
    detectAuxiliaryModelCapability({
      dshVersion: '0.4.0-alpha.1',
      compareVersions: comparePluginVersions,
      resolveModule: () => '/fake/aux.js',
      importModule: async () => ({ AuxiliaryModel: class BrokenAux {} })
    }),
    /缺少预期接口/
  );
  await assert.rejects(
    detectMultiDirectoryWorkspaceCapability({
      dshVersion: '0.4.0-alpha.1',
      compareVersions: comparePluginVersions,
      resolveModule: (id) => '/fake/' + id,
      importModule: async () => ({ default: class Broken {} })
    }),
    /缺少预期/
  );
}

console.log('ALL OK —— DSH 0.4 auxiliary model slots, configure() precedence, error/cancel gates, Host Doctor, fail-closed detection & cleanup passed');
