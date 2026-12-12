import { CONNECTION_TEMPLATE_EXAMPLE } from '../connection-template.js';
import { checkedBridgeCapabilities, DEFAULT_BRIDGE_CAPABILITIES } from '../core-bridge-selection.js';
import { MCP_CONFIG_FORMATS, MCP_CONNECTION_PRESETS } from '../mcp-delivery.js';
import { networkDoctor, probeNetworkRoute } from '../network-doctor.js';
import { manageNetworkResources, NETWORK_MANAGEMENT_ACTIONS, networkManagementSettings } from '../network-management.js';
import { checkedPluginSelection, hasPluginSelection } from '../plugin-selection.js';
import { loadProviderCatalog } from '../provider-catalog.js';
import { executeConfigCommand } from '../provider-config-service.js';
import { ProviderContractError } from '../provider-contract.js';
import { projectProviderDiagnostics, providerDependencies, providerRemovalImpact } from '../provider-diagnostics.js';
import { createProviderMonitor } from '../provider-monitor.js';
import { fail, json, query, readSmallJson } from './http.js';

export function createManagementHandlers(ctx) {
  function managementFacts() {
    const runtime = ctx.connections.list().connections, stored = ctx.managed.list(), ids = new Set(stored.map(item => item.connectionId));
    return { contractVersion: 0, connections: [
      ...stored.map(item => ({ ...item, instances: runtime.find(value => value.connectionId === item.connectionId)?.instances || [] })),
      ...runtime.filter(item => !ids.has(item.connectionId)).map(item => ({ ...item, managed: false, state: 'configured' }))
    ] };
  }

  async function manageProviders(request, response, url, caller) {
    if (!caller.owner) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '只有工作台所有者可以管理供应商', 403);
    if (!ctx.allowProviderManagement) fail('IRIS_API_READ_ONLY', '此服务未开启供应商管理', 405);
    query(url);
    if (['GET', 'HEAD'].includes(request.method) && url.pathname === '/api/v0/provider-management/settings') {
      return json(request, response, await executeConfigCommand(ctx.providerConfigPath, 'settings.show', {}, { registry: ctx.registry }));
    }
    const monitor = () => ctx.providerMonitor ||= createProviderMonitor({ configPath: ctx.providerConfigPath, registry: ctx.registry, resolveProviderNetwork: ctx.resolveProviderNetwork });
    if (['GET', 'HEAD'].includes(request.method) && url.pathname === '/api/v0/provider-management/diagnostics') {
      const settings = await executeConfigCommand(ctx.providerConfigPath, 'settings.show', {}, { registry: ctx.registry });
      return json(request, response, { ...projectProviderDiagnostics(loadProviderCatalog(ctx.providerConfigPath), ctx.registry), revision: settings.revision,
        monitors: monitor().snapshot(), execution: ctx.allowExecution, imageGeneration: ctx.imageGenerationEnabled, audio: ctx.audioEnabled, video: ctx.videoEnabled, vision: ctx.visionEnabled });
    }
    const command = { '/api/v0/provider-management/save': 'settings.save', '/api/v0/provider-management/discover': 'settings.discover',
      '/api/v0/provider-management/policies': 'settings.policies', '/api/v0/provider-management/enabled': 'settings.enabled',
      '/api/v0/provider-management/remove': 'settings.remove', '/api/v0/provider-management/impact': 'impact',
      '/api/v0/provider-management/check': 'check', '/api/v0/provider-management/monitor': 'monitor',
      '/api/v0/provider-management/workflow-check': 'settings.workflow-check' }[url.pathname];
    if (request.method !== 'POST' || !command) fail('IRIS_API_NOT_FOUND', '没有此供应商管理操作', 404);
    if (ctx.providerManagementBusy) fail('IRIS_API_BUSY', '供应商设置正在处理，请等待完成后再操作', 429);
    ctx.providerManagementBusy = true;
    const controller = new AbortController(), aborted = () => { if (!response.writableFinished) controller.abort(); };
    response.once('close', aborted);
    try {
      const value = await readSmallJson(request, ctx.isOpen, 64 * 1024);
      controller.signal.throwIfAborted();
      if (['impact', 'check', 'monitor'].includes(command)) {
        const fields = command === 'monitor' ? ['expectedRevision', 'providerId', 'enabled', 'intervalSeconds'] : ['expectedRevision', 'providerId'];
        if (!value || Array.isArray(value) || Object.keys(value).length !== fields.length || fields.some(key => !Object.hasOwn(value, key))) fail('IRIS_API_INPUT_INVALID', '供应商操作字段无效');
        const settings = await executeConfigCommand(ctx.providerConfigPath, 'settings.show', {}, { registry: ctx.registry });
        if (value.expectedRevision !== settings.revision) fail('IRIS_CONFIG_CHANGED', '配置已变化，请重新读取后操作', 409);
        if (!settings.providers.some(provider => provider.id === value.providerId)) fail('IRIS_API_INPUT_INVALID', '供应商不存在');
        if (command === 'check') return json(request, response, await monitor().check(value.providerId, value.expectedRevision, { signal: controller.signal }));
        if (command === 'monitor') return json(request, response, monitor().configure(value));
        const dependencies = await ctx.application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) => providerDependencies(dataRoot, value.providerId)), { signal: controller.signal });
        return json(request, response, { contractVersion: 0, revision: settings.revision, providerId: value.providerId,
          ...providerRemovalImpact(loadProviderCatalog(ctx.providerConfigPath), value.providerId), ...dependencies });
      }
      if (command === 'settings.remove') {
        if (!value || Array.isArray(value) || Object.keys(value).sort().join(',') !== 'confirm,expectedRevision,providerId'
            || typeof value.providerId !== 'string' || !value.providerId || value.confirm !== true) fail('IRIS_API_INPUT_INVALID', '删除需要明确供应商、修订和确认');
        const result = await ctx.application.run('writer', runtime => runtime.run('execute', async ({ dataRoot }) => {
          const dependencies = providerDependencies(dataRoot, value.providerId);
          if (dependencies.blockingTasks.length || dependencies.blockingRuns.length) fail('IRIS_PROVIDER_REFERENCED', '当前工作区仍有未完成或可恢复流程依赖此供应商，请先处理原任务', 409);
          return executeConfigCommand(ctx.providerConfigPath, command, value, { registry: ctx.registry, signal: controller.signal, resolveProviderNetwork: ctx.resolveProviderNetwork });
        }), { signal: controller.signal });
        ctx.providerMonitor?.snapshot(); return json(request, response, result);
      }
      const result = await executeConfigCommand(ctx.providerConfigPath, command, value, { registry: ctx.registry, signal: controller.signal, resolveProviderNetwork: ctx.resolveProviderNetwork });
      if (command === 'settings.enabled' || command === 'settings.save') ctx.providerMonitor?.snapshot();
      return await json(request, response, result);
    } catch (error) {
      if (command === 'settings.workflow-check') {
        controller.signal.throwIfAborted();
        if (error instanceof ProviderContractError) fail('IRIS_COMFYUI_CHECK_UNAVAILABLE', '只读检查未完成，请核对 ComfyUI 服务、地址和认证；未提交生成', error.category === 'timeout' ? 504 : 502);
      }
      throw error;
    } finally { response.off('close', aborted); ctx.providerManagementBusy = false; }
  }

  async function manageNetworks(request, response, url, caller) {
    if (!caller.owner) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '只有工作台所有者可以管理和检测网络出口', 403);
    if (!ctx.allowNetworkManagement) fail('IRIS_API_READ_ONLY', '此服务未开启网络出口管理', 405);
    query(url);
    const options = { networkConfigPath: ctx.networkConfigPath, providerConfigPath: ctx.providerConfigPath, registry: ctx.registry, resolveProviderNetwork: ctx.resolveProviderNetwork };
    const action = url.pathname.slice('/api/v0/network-management/'.length);
    if (['GET', 'HEAD'].includes(request.method) && ['settings', 'doctor'].includes(action)) {
      return json(request, response, action === 'settings' ? networkManagementSettings(options) : { ...networkDoctor(options), instanceId: ctx.instanceId });
    }
    if (request.method !== 'POST' || ![...NETWORK_MANAGEMENT_ACTIONS, 'probe'].includes(action)) fail('IRIS_API_NOT_FOUND', '没有此网络管理操作', 404);
    if (ctx.providerManagementBusy) fail('IRIS_API_BUSY', '供应商或出口设置正在处理，请等待完成', 429);
    ctx.providerManagementBusy = true;
    const controller = new AbortController(), aborted = () => { if (!response.writableFinished) controller.abort(); };
    response.once('close', aborted);
    try {
      const input = await readSmallJson(request, ctx.isOpen, 64 * 1024);
      controller.signal.throwIfAborted();
      const result = action === 'probe' ? await probeNetworkRoute(options, input, { signal: controller.signal })
        : manageNetworkResources(options, action, input, { signal: controller.signal });
      return await json(request, response, { ...result, instanceId: ctx.instanceId });
    } finally { response.off('close', aborted); ctx.providerManagementBusy = false; }
  }

  async function manageConnections(request, response, url, caller) {
    if (!caller.owner) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '只有工作台所有者可以管理连接', 403);
    if (!ctx.allowConnectionManagement) fail('IRIS_API_READ_ONLY', '此服务未开启连接管理', 405);
    query(url);
    if (['GET', 'HEAD'].includes(request.method)) {
      if (url.pathname === '/api/v0/connection-management/connections') return json(request, response, managementFacts());
      if (url.pathname === '/api/v0/connection-management/templates') return json(request, response, { contractVersion: 0, templates: ctx.managed.listTemplates(), presets: MCP_CONNECTION_PRESETS, formats: MCP_CONFIG_FORMATS });
      if (url.pathname === '/api/v0/connection-management/catalog') return json(request, response, { contractVersion: 0, availableScopes: ctx.availableScopes, availableTools: ctx.availableTools(),
        httpEnabled: ctx.allowMcp, templateExample: CONNECTION_TEMPLATE_EXAMPLE,
        ...ctx.capabilityFacts(), defaults: { capabilities: DEFAULT_BRIDGE_CAPABILITIES } });
      fail('IRIS_API_NOT_FOUND', '没有此连接管理接口', 404);
    }
    const value = await readSmallJson(request, ctx.isOpen);
    if (value?.capabilities !== undefined && checkedBridgeCapabilities(value.capabilities).some(id => !ctx.availableCapabilities().some(group => group.id === id))) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '此工作区尚未开启所选媒体功能', 403);
    if (value?.pluginOperations !== undefined) {
      const pins = checkedPluginSelection(value.pluginOperations);
      const updating = /^\/api\/v0\/connection-management\/connections\/([a-f0-9-]{36})\/update$/.exec(url.pathname);
      const retained = updating ? ctx.managed.list().find(item => item.connectionId === updating[1])?.pluginOperations || [] : [];
      if (pins.some(pin => !hasPluginSelection(ctx.selectedOperations.map(item => item.dependency), pin) && !hasPluginSelection(retained, pin))) {
        fail('IRIS_CONNECTION_CAPABILITY_DENIED', '只能选择此服务已启用的准确业务版本；旧连接可保留原依赖以读取历史记录', 403);
      }
    }
    if (url.pathname === '/api/v0/connection-management/templates') {
      const result = ctx.managed.importTemplate(value);
      return json(request, response, { contractVersion: 0, ...result }, result.idempotentReplay ? 200 : 201);
    }
    if (url.pathname === '/api/v0/connection-management/connections') {
      if (!Array.isArray(value?.scopes) || value.scopes.some(scope => !ctx.availableScopes.includes(scope))) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '选择了当前服务未开启的操作权限', 403);
      const result = ctx.managed.create(value);
      // A brand-new grant has no cached bridge to invalidate on its first later rename.
      ctx.changedAuthorizations.delete(result.connectionId);
      return json(request, response, { contractVersion: 0, ...result }, result.idempotentReplay ? 200 : 201);
    }
    const action = /^\/api\/v0\/connection-management\/connections\/([a-f0-9-]{36})\/(update|revoke|delete|export|skill)$/.exec(url.pathname);
    if (!action) fail('IRIS_API_NOT_FOUND', '没有此连接管理操作', 404);
    const [, id, verb] = action;
    if (verb === 'export') {
      if (ctx.managed.resolveExport(value).transport === 'http' && !ctx.allowMcp) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '此服务未开启 HTTP MCP', 403);
      return json(request, response, { contractVersion: 0, ...ctx.managed.exportConfig(id, value) });
    }
    if (verb === 'skill') return json(request, response, { contractVersion: 0, ...ctx.managed.exportSkill(id, value) });
    if (verb === 'update' && (!Array.isArray(value?.scopes) || value.scopes.some(scope => !ctx.availableScopes.includes(scope)))) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '选择了当前服务未开启的操作权限', 403);
    let result;
    try { result = verb === 'update' ? ctx.managed.update(id, value) : verb === 'delete' ? ctx.managed.remove(id, value) : ctx.managed.revoke(id, value); }
    finally { if (ctx.changedAuthorizations.delete(id)) await ctx.mcp?.invalidateConnection(id); }
    return json(request, response, { contractVersion: 0, ...result });
  }

  return Object.freeze({ managementFacts, manageProviders, manageNetworks, manageConnections });
}
