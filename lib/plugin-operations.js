// Internal Core invocation boundary. No Provider implementations, Zod, module loading or filesystem.
import { PluginContractError, freezePluginValue, pluginJson, pluginFail } from './plugin-contract.js';

const registries = new WeakMap();
export function registerPluginOperations(registry, state) { registries.set(registry, state); }

function safeKey(value) {
  const text = String(value ?? '').replace(/[\x00-\x1f\x7f]/g, '').trim();
  return text.length > 64 ? text.slice(0, 64) + '…' : text;
}

function schemaAtPath(rootSchema, segments) {
  let node = rootSchema;
  for (const segment of segments) {
    if (!node || typeof node !== 'object') return null;
    if (typeof segment === 'number') node = node.items;
    else if (node.properties && Object.hasOwn(node.properties, segment)) node = node.properties[segment];
    else return null;
  }
  return node && typeof node === 'object' ? node : null;
}

function valueAtPath(rootValue, segments) {
  let current = rootValue;
  for (const segment of segments) {
    if (current === null || typeof current !== 'object') return undefined;
    current = current[segment];
  }
  return current;
}

/** Public-safe summary derived strictly from JSON Schema constraints and field names; never echoes user values. */
export function describePluginSchemaFailure(rootSchema, normalizedInput, issues) {
  const issue = Array.isArray(issues) ? issues[0] : null;
  if (!issue || typeof issue !== 'object') return '';
  const pathSegments = Array.isArray(issue.path) ? issue.path.filter(seg => typeof seg === 'string' || typeof seg === 'number') : [];
  const fieldPath = pathSegments.map(seg => typeof seg === 'number' ? `[${seg}]` : safeKey(seg)).join('.').replace(/\.\[/g, '[');
  const prefix = fieldPath ? `字段 ${fieldPath} ` : '';
  const prop = schemaAtPath(rootSchema, pathSegments);

  if (issue.code === 'unrecognized_keys' && Array.isArray(issue.keys) && issue.keys.length) {
    const names = issue.keys.slice(0, 3).map(safeKey).filter(Boolean);
    const suffix = issue.keys.length > 3 ? ` 等 ${issue.keys.length} 项` : '';
    return `${prefix}包含未声明字段 ${names.join('、')}${suffix}`;
  }
  if (issue.code === 'invalid_type') {
    if (fieldPath && valueAtPath(normalizedInput, pathSegments) === undefined) return `缺少必填字段 ${fieldPath}`;
    const expected = prop?.type || (issue.expected === 'int' ? 'integer' : safeKey(issue.expected || '有效类型'));
    return `${prefix}类型无效（期望 ${expected}）`;
  }
  if (issue.code === 'too_big' || issue.code === 'too_small') {
    const isBig = issue.code === 'too_big';
    const bound = isBig ? issue.maximum : issue.minimum;
    if (issue.origin === 'number' || ['number', 'integer'].includes(prop?.type)) {
      const cmp = isBig ? (issue.inclusive === false ? '必须小于' : '不能大于') : (issue.inclusive === false ? '必须大于' : '不能小于');
      const range = Number.isFinite(prop?.minimum) && Number.isFinite(prop?.maximum)
        ? `（允许范围 ${prop.minimum}–${prop.maximum}）` : '';
      return `${prefix}${cmp} ${bound}${range}`;
    }
    if (issue.origin === 'string' || prop?.type === 'string') {
      const cmp = isBig ? `长度不能超过 ${bound}` : `长度不能少于 ${bound}`;
      const range = Number.isSafeInteger(prop?.minLength) && Number.isSafeInteger(prop?.maxLength)
        ? `（允许长度 ${prop.minLength}–${prop.maxLength}）` : '';
      return `${prefix}${cmp}${range}`;
    }
    if (issue.origin === 'array' || prop?.type === 'array') {
      const cmp = isBig ? `最多允许 ${bound} 项` : `至少需要 ${bound} 项`;
      const range = Number.isSafeInteger(prop?.minItems) && Number.isSafeInteger(prop?.maxItems)
        ? `（允许数量 ${prop.minItems}–${prop.maxItems}）` : '';
      return `${prefix}${cmp}${range}`;
    }
  }
  if (issue.code === 'invalid_value' && Array.isArray(issue.values) && issue.values.length) {
    const allowed = issue.values.slice(0, 6).map(v => JSON.stringify(v)).join('、');
    const more = issue.values.length > 6 ? ' 等' : '';
    return `${prefix}必须是允许值之一（${allowed}${more}）`;
  }
  if (issue.code === 'not_multiple_of' && Number.isFinite(issue.divisor)) {
    return `${prefix}必须是 ${issue.divisor} 的倍数`;
  }
  if (issue.code === 'invalid_format') {
    return `${prefix}格式不符合 Schema 约束`;
  }
  return fieldPath ? `字段 ${fieldPath} 不符合 Schema 约束` : '';
}

/** Reserve across the Core queue; the public registry never exposes an executable handler. */
export function reservePluginOperation(registry, id, input, allowedOperations, expectedDependency) {
  const owned = registries.get(registry);
  if (!owned) pluginFail('IRIS_PLUGIN_INVALID', '需要当前插件注册实例');
  owned.requireActive();
  const operation = owned.operations.get(id);
  if (!operation) pluginFail('IRIS_PLUGIN_CONTRIBUTION_MISSING', '业务贡献未加载');
  if (!Array.isArray(allowedOperations) || !allowedOperations.includes(id)) pluginFail('IRIS_PLUGIN_OPERATION_DENIED', '业务贡献未获本次 Core 装配授权');
  const dependency = registry.dependency('operations', id);
  if (expectedDependency !== undefined) {
    registry.assertDependency(expectedDependency);
    if (expectedDependency.kind !== 'operations' || expectedDependency.contributionId !== id) pluginFail('IRIS_PLUGIN_DEPENDENCY_MISMATCH', '不能用其他贡献的持久依赖执行当前业务');
  }
  const normalized = pluginJson(input);
  const checked = operation.schema.safeParse(normalized);
  if (!checked.success) {
    const detail = describePluginSchemaFailure(operation.descriptor.inputSchema, normalized, checked.error?.issues);
    const error = new PluginContractError('IRIS_PLUGIN_INPUT_INVALID', detail ? `输入不符合 ${id} 的 Schema：${detail}` : `输入不符合 ${id} 的 Schema`);
    if (detail) Object.defineProperty(error, 'publicMessage', { value: detail, enumerable: false });
    throw error;
  }
  let release;
  const done = new Promise(resolve => { release = () => { owned.active.delete(done); resolve(); }; });
  owned.active.add(done);
  return { mode: operation.descriptor.mode, commands: operation.descriptor.commands, artifactInputs: operation.descriptor.artifactInputs || [],
    artifactInputTypes: operation.descriptor.artifactInputTypes || null,
    artifactOutputKinds: operation.descriptor.artifactOutputKinds || null,
    input: freezePluginValue(checked.data), dependency, release,
    async invoke(context) { return { dependency, value: pluginJson(await operation.handler(freezePluginValue(checked.data), context)) }; } };
}
