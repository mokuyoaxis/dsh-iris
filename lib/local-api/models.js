import { projectComfyWorkflow } from '../comfyui-workflow.js';
import {
  imageCandidatesFromCatalog,
  loadProviderCatalog,
  musicCandidatesFromCatalog,
  transcribeCandidatesFromCatalog,
  ttsCandidatesFromCatalog,
  videoCandidatesFromCatalog,
  visionCandidatesFromCatalog
} from '../provider-catalog.js';
import { supportsImageEdit, supportedVideoModes } from '../provider-protocol.js';

export function createModelReaders(ctx) {
  function models() {
    if (!ctx.providerConfigPath) return { contractVersion: 0, configured: false, models: [], total: 0 };
    const catalog = loadProviderCatalog(ctx.providerConfigPath);
    let candidates;
    try { candidates = imageCandidatesFromCatalog(catalog, '', ctx.registry); }
    catch (error) {
      if (error.code === 'IRIS_PROVIDER_IMAGE_PROTOCOL_INVALID') {
        return { contractVersion: 0, configured: true, models: [], total: 0, gap: 'protocol_unavailable' };
      }
      if (error.code === 'IRIS_PROVIDER_CREDENTIAL_UNAVAILABLE') return { contractVersion: 0, configured: true, models: [], total: 0, gap: 'credential_unavailable' };
      if (error.code !== 'IRIS_PROVIDER_MODEL_UNAVAILABLE') throw error;
      candidates = [];
    }
    const entries = candidates.map(route => ({ modelRef: route.modelRef, displayName: route.model,
      ...(route.provider.mediaProtocol === 'comfyui' ? { comfyWorkflow: projectComfyWorkflow(route.provider.comfyWorkflow) } : {}),
      supportsImageEdit: supportsImageEdit(route.provider.mediaProtocol, route.model, ctx.registry) }));
    return { contractVersion: 0, configured: true, models: entries, total: entries.length };
  }

  function audioModels(caller) {
    if (!ctx.providerConfigPath) return { contractVersion: 0, configured: false, models: [], total: 0 };
    const catalog = loadProviderCatalog(ctx.providerConfigPath), entries = [];
    const capabilities = caller.owner ? ['tts', 'transcribe'] : ctx.connections.selection(caller.connectionId, caller.runtimeInstanceId).capabilities;
    for (const [capability, select] of [['tts', ttsCandidatesFromCatalog], ['transcribe', transcribeCandidatesFromCatalog]]) {
      if (!capabilities.includes(capability)) continue;
      let candidates;
      try { candidates = select(catalog, '', ctx.registry); }
      catch (error) { if (!['IRIS_PROVIDER_MODEL_UNAVAILABLE', 'IRIS_PROVIDER_CREDENTIAL_UNAVAILABLE'].includes(error.code)) throw error; candidates = []; }
      entries.push(...candidates.map(route => ({ capability, modelRef: route.modelRef, displayName: route.model })));
    }
    return { contractVersion: 0, configured: true, models: entries, total: entries.length };
  }

  function musicModels() {
    if (!ctx.providerConfigPath) return { contractVersion: 0, configured: false, models: [], total: 0 };
    let candidates;
    try { candidates = musicCandidatesFromCatalog(loadProviderCatalog(ctx.providerConfigPath), '', ctx.registry); }
    catch (error) {
      if (!['IRIS_PROVIDER_MODEL_UNAVAILABLE', 'IRIS_PROVIDER_CREDENTIAL_UNAVAILABLE', 'IRIS_PROVIDER_MUSIC_PROTOCOL_INVALID'].includes(error.code)) throw error;
      candidates = [];
    }
    const entries = candidates.map(route => ({ modelRef: route.modelRef, displayName: route.model, protocol: route.provider.mediaProtocol }));
    return { contractVersion: 0, configured: true, models: entries, total: entries.length };
  }

  function videoModels(mode = null) {
    if (!ctx.providerConfigPath) return { contractVersion: 0, configured: false, models: [], total: 0 };
    let candidates;
    try { candidates = videoCandidatesFromCatalog(loadProviderCatalog(ctx.providerConfigPath), '', ctx.registry); }
    catch (error) { if (!['IRIS_PROVIDER_MODEL_UNAVAILABLE', 'IRIS_PROVIDER_CREDENTIAL_UNAVAILABLE'].includes(error.code)) throw error; candidates = []; }
    const entries = candidates
      .map(route => ({ modelRef: route.modelRef, displayName: route.model, videoModes: supportedVideoModes(route.provider.mediaProtocol, route.model, ctx.registry) }))
      .filter(entry => mode ? entry.videoModes.includes(mode) : entry.videoModes.length > 0);
    return { contractVersion: 0, configured: true, models: entries, total: entries.length };
  }

  function visionModels() {
    if (!ctx.providerConfigPath) return { contractVersion: 0, configured: false, models: [], total: 0 };
    let candidates;
    try { candidates = visionCandidatesFromCatalog(loadProviderCatalog(ctx.providerConfigPath), '', ctx.registry); }
    catch (error) { if (!['IRIS_PROVIDER_MODEL_UNAVAILABLE', 'IRIS_PROVIDER_CREDENTIAL_UNAVAILABLE'].includes(error.code)) throw error; candidates = []; }
    const entries = candidates.filter(route => !route.provider.type || route.provider.type === 'openai')
      .map(route => ({ modelRef: route.modelRef, displayName: route.model }));
    return { contractVersion: 0, configured: true, models: entries, total: entries.length };
  }

  return Object.freeze({ models, audioModels, musicModels, videoModels, visionModels });
}
