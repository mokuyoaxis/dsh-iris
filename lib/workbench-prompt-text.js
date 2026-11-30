import fs from 'node:fs';
import path from 'node:path';
import { createHttpTextModelPort } from './http-vision-model-adapter.js';
import { ModelPortError, modelErrorRecord } from './model-port-contract.js';
import { DEFAULT_PROMPT_OPTIMIZER_CONFIG, normalizePromptOptimizerConfig } from './prompt-optimizer-config.js';
import { MAX_PROMPT_INPUT_BYTES, MAX_PROMPT_RULE_BYTES, preparePromptOptimization, runPromptOptimization } from './prompt-optimizer-core.js';
import { createProviderSecretScrubber, providerCredentialStatus, providerCredentialValue, validateProviderCredential } from './provider-credentials.js';

export const PROMPT_TEXT_PATH = '/api/v0/prompt-editor/optimize';
export const PROMPT_TEXT_JSON_BYTES = 6 * (MAX_PROMPT_INPUT_BYTES + MAX_PROMPT_RULE_BYTES + 12 * 128) + 4096;
const providerId = 'workbench-prompt-text';
const editing = Object.freeze(['rewrite', 'suggestions']);
const suggestionFormat = 'directions-v1';
const poolId = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const objectWith = (value, fields) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).every(key => fields.includes(key));

export class PromptTextError extends Error {
  constructor(code, message, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function invalidConfig(message) { throw new PromptTextError('IRIS_PROMPT_TEXT_CONFIG_INVALID', message, 400); }

function readConfig(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) invalidConfig('prompt-text-config 需要绝对路径');
  let config;
  try {
    const info = fs.lstatSync(file);
    if (!info.isFile() || info.size > 16384 || (process.platform !== 'win32' && (info.mode & 0o077) !== 0)) {
      invalidConfig('prompt-text-config 需要至多 16 KiB 的私有普通文件');
    }
    config = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(file)));
  } catch (error) {
    if (error instanceof PromptTextError) throw error;
    invalidConfig('无法读取 prompt-text-config，请检查文件及 UTF-8 JSON 格式');
  }
  const model = typeof config?.model === 'string' ? config.model.trim() : '';
  if (!objectWith(config, ['version', 'protocol', 'baseUrl', 'model', 'auth', 'apiKeyEnv', 'generation', 'configId', 'networkPoolId'])
      || config.version !== 1 || config.protocol !== 'openai-chat-completions'
      || !model || model.length > 256 || /[\x00-\x1f\x7f]/.test(model) || model.startsWith('/') || model.includes('://')
      || !['bearer', 'none'].includes(config.auth)
      || (config.auth === 'bearer' ? typeof config.apiKeyEnv !== 'string' : config.apiKeyEnv !== undefined)) {
    invalidConfig('文本配置需要 version 1、OpenAI Chat Completions 协议、模型和明确的认证方式');
  }
  const url = typeof config.baseUrl === 'string' ? URL.parse(config.baseUrl) : null;
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash || url.search) {
    invalidConfig('baseUrl 需要不含认证、查询或片段的 HTTP(S) API 根地址');
  }
  if ((config.configId !== undefined || config.networkPoolId !== undefined)
      && (typeof config.configId !== 'string' || !uuid.test(config.configId)
        || typeof config.networkPoolId !== 'string' || !poolId.test(config.networkPoolId))) {
    invalidConfig('选择文本出口池时需要有效的 configId 与 networkPoolId');
  }
  const generation = config.generation === undefined ? {} : config.generation;
  if (!objectWith(generation, ['temperature', 'maxOutputTokens', 'timeoutMs'])
      || ['maxOutputTokens', 'timeoutMs'].some(key => generation[key] !== undefined && !Number.isInteger(generation[key]))) {
    invalidConfig('generation 仅接受 temperature 及整数 maxOutputTokens、timeoutMs');
  }
  validateProviderCredential(config);
  const { generation: budget } = normalizePromptOptimizerConfig({ generation });
  return { ...config, baseUrl: url.href, model, generation: budget };
}

export function createWorkbenchPromptText(file, networks) {
  const config = readConfig(file);
  const templates = { ...DEFAULT_PROMPT_OPTIMIZER_CONFIG, generation: config.generation };
  const credentialStatus = () => config.auth === 'none' ? 'none' : providerCredentialStatus(config);
  return Object.freeze({
    describe() {
      return { enabled: true, model: createProviderSecretScrubber([config])(config.model),
        credentialStatus: credentialStatus(), editing, suggestionFormat };
    },
    async optimize(input, signal) {
      if (!objectWith(input, ['text', 'target', 'editing', 'rules'])
          || !['image', 'image-edit'].includes(input.target) || !editing.includes(input.editing)) {
        throw new PromptTextError('IRIS_PROMPT_TEXT_INPUT_INVALID', '需要生图或改图草稿及支持的编辑方式', 400);
      }
      let plan;
      try {
        plan = preparePromptOptimization({ ...input, ...(input.editing === 'suggestions' ? { suggestionFormat } : {}) }, templates);
      } catch (error) {
        throw new PromptTextError('IRIS_PROMPT_TEXT_INPUT_INVALID', error.message, 400);
      }
      const apiKey = providerCredentialValue(config);
      if (config.auth === 'bearer' && !apiKey) {
        throw new PromptTextError('IRIS_PROVIDER_CREDENTIAL_UNAVAILABLE', '文本模型的环境凭据未就绪，请检查工作台进程配置', 409);
      }
      if (config.networkPoolId && !networks) {
        throw new PromptTextError('IRIS_NETWORK_CONTEXT_REQUIRED', '配置文本出口池需要显式 network-config', 409);
      }
      const network = networks?.resolveTextNetwork({ providerId, modelRef: config.model, configId: config.configId, networkPoolId: config.networkPoolId });
      const scrub = createProviderSecretScrubber([config]);
      let preflightError;
      const complete = async fetch => {
        const port = createHttpTextModelPort({ providerId, modelId: config.model, baseUrl: config.baseUrl, apiKey,
          ...(fetch && { fetch: async (...args) => {
            try { return await fetch(...args); }
            catch (error) {
              if (['IRIS_NETWORK_POOL_EXHAUSTED', 'IRIS_NETWORK_CLIENT_UNAVAILABLE'].includes(error.code)) preflightError = error;
              throw error;
            }
          } }) });
        return runPromptOptimization(port, plan, { signal });
      };
      let result;
      try {
        result = await (network ? network.run(complete, { operation: 'prepareInput' }) : complete());
      } catch (error) {
        if (!signal.aborted && preflightError) throw preflightError;
        if (!(error instanceof ModelPortError)) throw error;
        const { code, message } = modelErrorRecord(error);
        throw new PromptTextError(code, code === 'IRIS_MODEL_OUTPUT_LIMIT' ? '文本输出预算耗尽，已保留现有预览' : message,
          code === 'IRIS_MODEL_TIMEOUT' ? 504 : code === 'IRIS_MODEL_RATE_LIMITED' ? 429 : 502);
      }
      if (input.editing === 'rewrite') return { optimized: scrub(result.optimized),
        assembly: { prefix: scrub(result.assembly.prefix), suffix: scrub(result.assembly.suffix) } };
      return { suggestions: result.suggestions.map(({ label, text, effect, ...item }) => ({
        ...item, label: scrub(label), text: scrub(text), ...(effect && { effect: scrub(effect) })
      })), questions: result.questions.map(scrub) };
    }
  });
}
