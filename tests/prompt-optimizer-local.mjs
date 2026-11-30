import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { useTempDshHome } from './test-env.js';
useTempDshHome('iris-prompt-local');
import { normalizePromptInput, tryLocalPromptOptimization, preparePromptOptimization, runPromptOptimization, PROMPT_TARGETS } from '../lib/prompt-optimizer-core.js';
import { formatPromptChangeText } from '../lib/prompt-changes.js';
import { createFakeModelPort } from './fixtures/fake-model-port.mjs';
const { optimizePrompt } = await import('../lib/prompt-optimizer.js');
const store = await import('../lib/prompt-optimizer-config.js');

const unreachable = new Proxy({}, { get() { throw new Error('must not access model/Host'); } });
const texts = ['  一只猫，不要帽子。  ', 'Keep "琉璃色" and the original wording.',
  '如果下雨，先等雨停。然后再出门，否则保持室内。',
  '```js\nconst value = "保留。不要拆散";\n```',
  '{"target":"image","prompt":"原文","path":"C:\\\\refs\\\\iris"}', '  ' + String.raw`C:\refs\iris | \n | \" | \\ | \u4e00` + '  '];
const rules = [{ id: 'p', label: '前缀', kind: 'output', position: 'prefix', text: '  开头  ' },
  { id: 's', label: '后缀', kind: 'output', position: 'suffix', text: '末尾\n保持' }];
const file = store.promptOptimizerConfigFile();
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, '{broken config'); store.resetPromptOptimizerConfigCache();
const before = fs.readFileSync(file), directoryBefore = fs.readdirSync(path.dirname(file));
for (const text of texts) for (const target of PROMPT_TARGETS) {
  const input = { text, target, editing: 'faithful', rules, route: { provider: 'invalid-route' } };
  const local = tryLocalPromptOptimization(normalizePromptInput(input));
  assert(local); assert.equal(local.assembly.body, text);
  assert.equal(local.optimized, '  开头  \n\n' + text + '\n\n末尾\n保持');
  assert.deepEqual(local.editing, { strategy: 'faithful', coverage: 'exact', order: 'preserved', groups: [['s1']] });
  assert.deepEqual(local.execution, { modelInvocations: 0, reason: 'single-part-faithful' });
  const out = await optimizePrompt(unreachable, input);
  assert.equal(out.optimized, local.optimized); assert.equal(out.mode, 'optimize');
  assert.equal(out.route, null); assert.equal(out.configSource, 'not-loaded');
  assert.equal(out.processing, undefined);
  const plan = preparePromptOptimization(input, store.DEFAULT_PROMPT_OPTIMIZER_CONFIG);
  assert.equal(plan.parts.length, 1);
  assert.equal((await runPromptOptimization(unreachable, plan)).optimized, local.optimized);
}
assert.deepEqual(fs.readFileSync(file), before, '单片段不触发损坏配置隔离或恢复');
assert.deepEqual(fs.readdirSync(path.dirname(file)), directoryBefore);
const multi = { text: '左眼泪痣。右鬓发饰。', editing: 'faithful' };
assert.equal(tryLocalPromptOptimization(normalizePromptInput(multi)), null);
const plan = preparePromptOptimization(multi, store.DEFAULT_PROMPT_OPTIMIZER_CONFIG);
const f = createFakeModelPort({ steps: [{ text: '{"groups":[["s1"],["s2"]]}' }] });
assert.equal((await runPromptOptimization(f.port, plan)).optimized, '左眼泪痣。\n\n右鬓发饰。');
assert.equal(f.stats.invocations, 1, '多片段继续让模型决定连续分组');
for (const editing of ['rewrite', 'suggestions']) assert.equal(tryLocalPromptOptimization(normalizePromptInput({ text: '原稿', editing })), null);
for (const input of [{ text: 'x'.repeat(16001), editing: 'faithful' },
  { text: 'x'.repeat(15999), editing: 'faithful', rules }]) {
  await assert.rejects(optimizePrompt(unreachable, input), e => e.code === 'IRIS_MODEL_OUTPUT_LIMIT' && e.invocation === 'not_invoked');
}
await assert.rejects(optimizePrompt(unreachable, { text: '原稿', editing: 'faithful', rules: [
  { id: 'bad', label: '改写', kind: 'optimization', text: '加细节' }
] }), /忠实整理不执行改写规则/);
const canceled = new AbortController(); canceled.abort();
await assert.rejects(optimizePrompt(unreachable, { text: '原稿', editing: 'faithful' }, { signal: canceled.signal }), e => e.code === 'IRIS_MODEL_ABORTED');
for (const text of [
  '  一朵蓝紫色鸢尾。花瓣挂着水珠。背景用浅绿色。  ',
  'Show Dr. Lee’s garden. Don’t use a flash. Use f/2.8. Show blue irises. Keep the background soft.',
  'E.g. blue irises in glass. Dr. Lee picks an iris. The label says "Keep v0.3.3.". Use f/2.8. Frame the whole flower.',
  '一朵鸢尾。\r\n雨滴挂在花瓣边缘。\r\n用浅绿色背景。'
]) {
  const formatted = await optimizePrompt(unreachable, { text, target: 'image', editing: 'local-format' });
  assert.equal(formatted.execution.modelInvocations, 0);
  assert(formatted.editing.breaks.length > 0, text);
  assert(!formatted.assembly.body.includes('\n\n '), '英文分段后新段落不带前导空格');
  assert(!formatted.assembly.body.startsWith('E.g.\n\n'), '句首 E.g. 不误分段');
  let restored = formatted.assembly.body;
  let addition = formatted.editing.breaks.reduce((length, entry) => length + entry.text.length, 0);
  for (const entry of formatted.editing.breaks.toReversed()) {
    addition -= entry.text.length;
    const at = entry.offset + addition;
    assert.equal(restored.slice(at, at + entry.text.length), entry.text);
    restored = restored.slice(0, at) + restored.slice(at + entry.text.length);
  }
  assert.equal(restored, text);
}
for (const text of ['20 字以内的简短稿。保留原文。', '先抬手。然后放下。最后朝左看。',
  '一朵花。\n\n背景虚化。光线柔和。', '- 一朵花。\n- 背景虚化。\n- 光线柔和。', '这是一段“没结束的引文。另一句话。再次强调。']) {
  const formatted = await optimizePrompt(unreachable, { text, editing: 'local-format' });
  assert.equal(formatted.optimized, text);
  assert.equal(formatted.execution.reason, 'local-format-unchanged');
}
const fullDraft = '一朵花。浅色背景。'.padEnd(16000, 'x');
const formatted = await optimizePrompt(unreachable, { text: fullDraft, editing: 'local-format' });
assert.equal(formatted.optimized, fullDraft);
assert.deepEqual(formatted.editing.breaks, []);
for (const input of [{ text: fullDraft + 'x' }, { text: fullDraft, rules }]) {
  await assert.rejects(optimizePrompt(unreachable, { editing: 'local-format', ...input }),
    error => error.code === 'IRIS_MODEL_OUTPUT_LIMIT');
}
assert.equal(formatPromptChangeText(' \n\n'), '↵↵ 分段换行');
assert.equal(formatPromptChangeText('\t\r\n\r\n'), '↵↵ 分段换行');
assert.equal(formatPromptChangeText(' \n'), '↵ 换行');
assert.equal(formatPromptChangeText(' '), '空格');
assert.equal(formatPromptChangeText('\t'), '空白');
assert.equal(formatPromptChangeText(' \n\nThird sentence.'), '↵↵ Third sentence.');
console.log('PASS 忠实整理与本地排版：五用途、原文还原、零 Host/配置/模型、换行与限额');
