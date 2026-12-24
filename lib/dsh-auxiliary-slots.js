'use strict';

/**
 * DSH 0.4.0+ 可选辅助模型槽位边界（仅由 DSH Host Adapter / 入口使用，Core 层不接触）。
 *
 * 零生产依赖：通过运行中 DSH 提供的 ctx.auxiliaryModel（及其静态 bindSlot）按需绑定；
 * 在 DSH 0.1.2–0.3.0 等不含 auxiliaryModel 服务的宿主上自动静默跳过，保持主对话/默认模型行为。
 */

export const IRIS_AUXILIARY_SLOTS = Object.freeze([
  Object.freeze({
    id: 'iris-prompt-optimize',
    defaultModel: 'auxiliary',
    defaultEffort: 'lowest',
    label: Object.freeze({
      en: 'Iris prompt editor',
      zh: 'Iris 提示词编辑'
    })
  }),
  Object.freeze({
    id: 'iris-vision',
    defaultModel: 'primary',
    defaultEffort: 'inherit',
    label: Object.freeze({
      en: 'Iris host vision',
      zh: 'Iris 宿主视觉'
    })
  })
]);

export const IRIS_AUXILIARY_SLOT_IDS = Object.freeze(IRIS_AUXILIARY_SLOTS.map((slot) => slot.id));

const BOUND_BY_ROOT = new WeakMap();

function rootKey(ctx) {
  if (!ctx || typeof ctx !== 'object') return null;
  try {
    let cur = ctx;
    const seen = new Set();
    let walked = false;
    while (cur && typeof cur === 'object' && !seen.has(cur)) {
      seen.add(cur);
      const parent = cur.fiber?.parent;
      if (!parent || parent === cur) break;
      cur = parent;
      walked = true;
    }
    if (cur?.fiber && typeof cur.fiber === 'object') return cur.fiber;
    if (walked) return cur;
  } catch (_) { /* 非 Cordis 测试上下文无 fiber */ }
  try {
    if (ctx.root && typeof ctx.root === 'object') return ctx.root;
  } catch (_) { /* Cordis 4.2 对未注入属性会抛错 */ }
  return ctx;
}

function safeService(ctx, name) {
  if (!ctx || typeof ctx !== 'object') return undefined;
  if (typeof ctx.get === 'function') {
    try {
      const value = ctx.get(name);
      if (value) return value;
    } catch (_) { /* 可选服务尚未注入 */ }
  }
  try { return ctx[name]; } catch (_) { return undefined; }
}

function validModelId(value) {
  return typeof value === 'string'
    && value.trim().length > 0
    && value.trim().length <= 256
    && !/[\u0000-\u001f\u007f]/.test(value)
    && !value.trim().startsWith('/')
    && !value.includes('://');
}

function resolveBindSlotFn(auxiliaryService) {
  if (!auxiliaryService || typeof auxiliaryService !== 'object') return null;
  if (typeof auxiliaryService.constructor?.bindSlot === 'function') {
    return (ctx, task, page) => auxiliaryService.constructor.bindSlot(ctx, task, page);
  }
  if (typeof auxiliaryService.bindSlot === 'function') {
    return (ctx, task, page) => auxiliaryService.bindSlot(ctx, task, page);
  }
  return null;
}

/**
 * 将 Iris 辅助模型槽位绑定到 DSH 宿主上下文。
 * 若宿主尚未加载 auxiliaryModel，通过 ctx.inject 延迟响应；旧版 DSH 永不触发且零报错。
 */
export function bindDshAuxiliarySlots(ctx, { onBound } = {}) {
  if (!ctx || typeof ctx !== 'object') return false;
  let bound = false;

  const attach = (targetCtx) => {
    if (bound) return;
    const aux = safeService(targetCtx, 'auxiliaryModel') || safeService(ctx, 'auxiliaryModel');
    const bindSlot = resolveBindSlotFn(aux);
    if (!bindSlot) return;
    const slots = new Map();
    const boundIds = [];
    for (const descriptor of IRIS_AUXILIARY_SLOTS) {
      const handle = bindSlot(ctx, {
        id: descriptor.id,
        label: { ...descriptor.label },
        defaultModel: descriptor.defaultModel,
        defaultEffort: descriptor.defaultEffort
      }, 'bundle');
      if (handle && typeof handle.resolve === 'function') {
        slots.set(descriptor.id, handle);
        boundIds.push(descriptor.id);
      }
    }
    if (!slots.size) return;
    bound = true;
    const key = rootKey(ctx);
    BOUND_BY_ROOT.set(key, slots);
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => () => {
        if (BOUND_BY_ROOT.get(key) === slots) BOUND_BY_ROOT.delete(key);
      }, 'iris: auxiliary model slots');
    }
    try { onBound?.(boundIds); } catch (_) { /* 诊断账本不阻断宿主装载 */ }
  };

  if (typeof ctx.inject === 'function') {
    ctx.inject(['auxiliaryModel'], (child) => attach(child));
  }
  attach(ctx);
  return bound;
}

export function getDshAuxiliarySlot(ctx, taskId) {
  const key = rootKey(ctx);
  if (!key) return null;
  const slots = BOUND_BY_ROOT.get(key);
  if (!slots) return null;
  return slots.get(String(taskId || '')) || null;
}

export function listBoundDshAuxiliarySlotIds(ctx) {
  const key = rootKey(ctx);
  if (!key) return [];
  const slots = BOUND_BY_ROOT.get(key);
  return slots ? [...slots.keys()] : [];
}

/** 规范化 DSH AuxiliarySlot.resolve() 返回值；拒绝非法模型路由或控制字符。 */
export function normalizeAuxiliaryResolution(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw Object.assign(new Error('DSH 辅助模型返回了无效的选择结果'), { code: 'IRIS_HOST_CAPABILITY_INCOMPATIBLE' });
  }
  const route = value.route;
  if (!route || typeof route !== 'object' || !validModelId(route.provider) || !validModelId(route.model)) {
    throw Object.assign(new Error('DSH 辅助模型未返回有效的 provider/model 路由'), { code: 'IRIS_HOST_CAPABILITY_INCOMPATIBLE' });
  }
  const out = {
    route: Object.freeze({ provider: route.provider.trim(), model: route.model.trim() })
  };
  if (value.requestedEffort !== undefined) {
    if (typeof value.requestedEffort !== 'string' || !value.requestedEffort.trim()
        || value.requestedEffort.trim().length > 128 || /[\u0000-\u001f\u007f]/.test(value.requestedEffort)) {
      throw Object.assign(new Error('DSH 辅助模型返回了无效的 reasoningEffort'), { code: 'IRIS_HOST_CAPABILITY_INCOMPATIBLE' });
    }
    out.requestedEffort = value.requestedEffort.trim();
  }
  if (typeof value.configure === 'function') out.configure = value.configure;
  return Object.freeze(out);
}
