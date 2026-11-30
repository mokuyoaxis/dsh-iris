// 切分候选按 UTF-16 偏移记录，排版仅插入分隔符。
const protectedLayout = /(?:^|\r?\n)(?: {4}|\t| {0,3}(?:[-*+] |\d+[.)] |#+ |>|[|]|`{3,}|~{3,}))|<[a-z/][^>]*>/i;
const linkedInstructions = /如果|若(?:是|有|要|没有)|除非|否则|仅当|先[\s\S]{0,80}(?:再|然后)|\b(?:if|unless|otherwise|first[\s\S]{0,80}then)\b/i;
const continuation = /^\s*(?:她|他|它|其|这|那|上述|该|同时|然后|再|但是|但|否则|其中|不要|不得|禁止|避免|仅|只|并|\b(?:it|they|this|that|then|however|also|do not|don't|never|without)\b)/i;
const pairs = new Map([['“', '”'], ['‘', '’'], ['「', '」'], ['『', '』'], ['《', '》'], ['〈', '〉'], ['（', '）'],
  ['(', ')'], ['[', ']'], ['{', '}'], ['"', '"'], ["'", "'"]]);
const closing = new Set(pairs.values());
const newline = /\r\n?|\n/;

function sentenceBoundaries(text) {
  const boundaries = [];
  const stack = [];
  const separator = text.match(newline)?.[0] || '\n';
  const contentStart = text.search(/\S/);
  const contentEnd = text.trimEnd().length;
  // 优先匹配正文里的不可切分区间，再扫描引文、括号与句末。
  const tokens = /`+[^`\r\n]+`+|\\[^\r\n]|(?:https?:\/\/|www\.)[^\s<>()\[\]{}"'“”「」。，！？、；：）]+|[\w.+-]{1,64}@[\w.-]+\.[a-z]+|\bv?\d+(?:\.\d+)+|\b(?:Mr|Mrs|Ms|Dr|Prof|[eE]\.g|[iI]\.e|[vV]s|[eE]tc|Fig|No|[A-Z](?:\.[A-Z])+)\.|\.\.\.+|……|[a-zA-Z0-9_]+|\r\n|./gsu;
  for (const match of text.matchAll(tokens)) {
    const token = match[0];
    const end = match.index + token.length;
    if ((token === "'" || token === '’') && /[\p{L}\p{N}]/u.test(text[match.index - 1] || '')
        && /[\p{L}\p{N}]/u.test(text[end] || '')) continue;
    if (stack.at(-1) === token) {
      stack.pop();
      continue;
    }
    if (pairs.has(token)) {
      stack.push(pairs.get(token));
      continue;
    }
    if (closing.has(token) || token === '`') return [];
    if (stack.length || match.index < contentStart || end >= contentEnd || !/^(?:\r\n|[\r\n。！？!?.])$/.test(token)) continue;
    const after = text.slice(end);
    if (continuation.test(after)) continue;
    if (newline.test(token)) {
      boundaries.push({ offset: end, text: token });
    } else if (!/^[。！？!?]|^[ \t]*(?:\r|\n)/.test(after)
        && (token !== '.' || /^[ \t]+[A-Z\p{Script=Han}“"「]/u.test(after))) {
      const space = after.match(/^[ \t]+/)?.[0].length || 0;
      boundaries.push({ offset: end + space, text: separator + separator });
    }
  }
  return stack.length ? [] : boundaries;
}

function promptParagraphBreaks(text) {
  if (protectedLayout.test(text) || linkedInstructions.test(text) || text.trim().split(newline).some(line => !line.trim())) return [];
  const candidates = sentenceBoundaries(text);
  if (candidates.length < 2 && (text.length < 120 || !candidates.length)) return [];
  const selected = [];
  let previousOffset = 0, sentences = 0;
  for (const candidate of candidates) {
    if (++sentences === 2 || candidate.offset - previousOffset >= 120) {
      selected.push(candidate);
      previousOffset = candidate.offset;
      sentences = 0;
    }
  }
  return selected;
}

export function formatPromptBody(original, maxLength) {
  const breaks = promptParagraphBreaks(original);
  const addedChars = breaks.reduce((sum, entry) => sum + entry.text.length, 0);
  if (!breaks.length || original.length + addedChars > maxLength) return { body: original, breaks: [] };
  let body = '', offset = 0;
  for (const entry of breaks) {
    body += original.slice(offset, entry.offset) + entry.text;
    offset = entry.offset;
  }
  return { body: body + original.slice(offset), breaks };
}

export function joinPromptParts(prefix, body, suffix) {
  return [prefix, body, suffix].filter(value => value.length).join('\n\n');
}
