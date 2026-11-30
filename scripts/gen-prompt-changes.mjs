import fs from 'node:fs';

const clientPath = new URL('../lib/client.js', import.meta.url);
const sharedPath = new URL('../lib/prompt-changes.js', import.meta.url);
const begin = '    // BEGIN GENERATED PROMPT CHANGES\n';
const end = '\n    // END GENERATED PROMPT CHANGES';
const client = fs.readFileSync(clientPath, 'utf8');
const [head, block, extra] = client.split(begin);
const [previous, tail, extraEnd] = (block ?? '').split(end);
if (block === undefined || tail === undefined || extra !== undefined || extraEnd !== undefined) throw new Error('DSH 对照片段边界无效');
const shared = fs.readFileSync(sharedPath, 'utf8').trimEnd()
  .replace(/^export function /gm, 'function ').split('\n').map(line => line ? '    ' + line : '').join('\n');
if (process.argv[2] === '--check') {
  if (previous !== shared) throw new Error('DSH 对照片段过期，请运行 node scripts/gen-prompt-changes.mjs');
} else if (process.argv.length === 2) {
  if (previous !== shared) fs.writeFileSync(clientPath, head + begin + shared + end + tail);
} else throw new Error('Usage: node scripts/gen-prompt-changes.mjs [--check]');
