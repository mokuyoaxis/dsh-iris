/**
 * DSH 0.4.0+ 宿主能力探测（fail-closed）：
 * - 辅助模型（@deepseek-ai/dsh-auxiliary-model）与多目录工作区（@deepseek-ai/dsh-workspace + @deepseek-ai/dsh-session-environment）分别探测；
 * - 已知低于 0.4.0-alpha.1 的宿主仅允许因 MODULE_NOT_FOUND 显式记录跳过原因；
 * - 0.4.0-alpha.1 及以上宿主，以及任何模块加载异常、挂载失败或缺少预期方法的情况，一律报错失败，绝不静默当成旧宿主。
 */
import { pathToFileURL } from 'node:url';

export const DSH_04_CAPABILITY_MIN_VERSION = '0.4.0-alpha.1';

function isModuleNotFound(error) {
  return error?.code === 'MODULE_NOT_FOUND' || error?.code === 'ERR_MODULE_NOT_FOUND';
}

export function expectsDsh04Capabilities(dshVersion, compareVersions) {
  return compareVersions(dshVersion, DSH_04_CAPABILITY_MIN_VERSION) >= 0;
}

function resolveOptional(specifier, resolveModule) {
  try {
    return { found: true, resolved: resolveModule(specifier) };
  } catch (error) {
    if (isModuleNotFound(error)) return { found: false, error };
    throw error;
  }
}

export async function detectAuxiliaryModelCapability({
  dshVersion,
  compareVersions,
  resolveModule,
  importModule = (resolved) => import(pathToFileURL(resolved).href)
}) {
  const expected = expectsDsh04Capabilities(dshVersion, compareVersions);
  const probe = resolveOptional('@deepseek-ai/dsh-auxiliary-model', resolveModule);
  if (!probe.found) {
    if (expected) {
      throw new Error(`DSH ${dshVersion} 预期提供 @deepseek-ai/dsh-auxiliary-model，但模块未找到`);
    }
    return {
      available: false,
      expected: false,
      skipped: true,
      reason: `DSH ${dshVersion} (< ${DSH_04_CAPABILITY_MIN_VERSION}) 未提供 @deepseek-ai/dsh-auxiliary-model`
    };
  }
  const mod = await importModule(probe.resolved);
  const AuxiliaryModel = mod?.AuxiliaryModel || mod?.default;
  if (typeof AuxiliaryModel !== 'function'
      || typeof AuxiliaryModel.bindSlot !== 'function'
      || typeof AuxiliaryModel.prototype?.list !== 'function'
      || typeof AuxiliaryModel.prototype?.registerPreference !== 'function') {
    throw new Error(`DSH ${dshVersion} 的 @deepseek-ai/dsh-auxiliary-model 缺少预期接口（bindSlot/list/registerPreference）`);
  }
  return { available: true, expected, skipped: false, AuxiliaryModel };
}

export async function detectMultiDirectoryWorkspaceCapability({
  dshVersion,
  compareVersions,
  resolveModule,
  importModule = (resolved) => import(pathToFileURL(resolved).href)
}) {
  const expected = expectsDsh04Capabilities(dshVersion, compareVersions);
  const envProbe = resolveOptional('@deepseek-ai/dsh-session-environment', resolveModule);
  if (!envProbe.found) {
    if (expected) {
      throw new Error(`DSH ${dshVersion} 预期提供 @deepseek-ai/dsh-session-environment（多目录工作区环境服务），但模块未找到`);
    }
    return {
      available: false,
      expected: false,
      skipped: true,
      reason: `DSH ${dshVersion} (< ${DSH_04_CAPABILITY_MIN_VERSION}) 未提供 @deepseek-ai/dsh-session-environment（多目录工作区环境服务）`
    };
  }

  const loadRequired = async (specifier) => {
    const resolved = resolveModule(specifier);
    return importModule(resolved);
  };

  const [
    sessionEnvMod,
    workspaceMod,
    storageMod,
    jsonStorageMod,
    storageDomainMod,
    jsonlPersistMod,
    persistedSessionDataMod,
    sessionStoreMod,
    sessionProjectionMod,
    fsLocalMod,
    sandboxPolicyMod
  ] = await Promise.all([
    importModule(envProbe.resolved),
    loadRequired('@deepseek-ai/dsh-workspace'),
    loadRequired('@deepseek-ai/dsh-storage'),
    loadRequired('@deepseek-ai/dsh-storage-json'),
    loadRequired('@deepseek-ai/dsh-storage-domain'),
    loadRequired('@deepseek-ai/dsh-session-persistence-jsonl'),
    loadRequired('@deepseek-ai/dsh-session-data-persisted'),
    loadRequired('@deepseek-ai/dsh-session-store'),
    loadRequired('@deepseek-ai/dsh-session-projection'),
    loadRequired('@deepseek-ai/dsh-fs-local'),
    loadRequired('@deepseek-ai/dsh-sandbox-policy')
  ]);

  const WorkspaceRegistry = workspaceMod?.WorkspaceRegistry || workspaceMod?.default;
  const Storage = storageMod?.Storage || storageMod?.default;
  const PersistedSessionDataService = persistedSessionDataMod?.PersistedSessionDataService || persistedSessionDataMod?.default;
  const SessionStore = sessionStoreMod?.SessionStore || sessionStoreMod?.default;
  const SessionProjectionRegistry = sessionProjectionMod?.SessionProjectionRegistry || sessionProjectionMod?.default;
  const LocalFileSystem = fsLocalMod?.LocalFileSystem || fsLocalMod?.default;
  const SandboxPolicyService = sandboxPolicyMod?.SandboxPolicyService || sandboxPolicyMod?.default;

  if (typeof sessionEnvMod?.apply !== 'function' || !Array.isArray(sessionEnvMod?.inject)) {
    throw new Error(`DSH ${dshVersion} 的 @deepseek-ai/dsh-session-environment 缺少预期插件导出（apply/inject）`);
  }
  if (typeof WorkspaceRegistry !== 'function'
      || typeof WorkspaceRegistry.prototype?.create !== 'function'
      || typeof WorkspaceRegistry.prototype?.resolveBySession !== 'function') {
    throw new Error(`DSH ${dshVersion} 的 @deepseek-ai/dsh-workspace 缺少预期接口（WorkspaceRegistry.create/resolveBySession）`);
  }
  if (typeof Storage !== 'function'
      || typeof jsonStorageMod?.apply !== 'function'
      || typeof storageDomainMod?.apply !== 'function'
      || typeof jsonlPersistMod?.apply !== 'function'
      || typeof PersistedSessionDataService !== 'function'
      || typeof SessionStore !== 'function'
      || typeof SessionStore.prototype?.prepare !== 'function'
      || typeof SessionStore.prototype?.enter !== 'function'
      || typeof SessionStore.prototype?.announce !== 'function'
      || typeof SessionProjectionRegistry !== 'function'
      || typeof LocalFileSystem !== 'function'
      || typeof SandboxPolicyService !== 'function'
      || typeof SandboxPolicyService.prototype?.resolve !== 'function') {
    throw new Error(`DSH ${dshVersion} 的工作区及会话环境依赖服务缺少预期接口`);
  }

  return {
    available: true,
    expected,
    skipped: false,
    services: {
      sessionEnvMod,
      WorkspaceRegistry,
      Storage,
      jsonStorageMod,
      storageDomainMod,
      jsonlPersistMod,
      PersistedSessionDataService,
      SessionStore,
      SessionProjectionRegistry,
      LocalFileSystem,
      SandboxPolicyService
    }
  };
}
