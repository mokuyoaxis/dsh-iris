function promptTokens(text, byLine) {
  const pattern = byLine ? /[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g
    : /(?:https?:\/\/|www\.)[^\s<>“”「」。！？、，]+|(?:[a-zA-Z]:[\\/]|\/)[\w.~-]+(?:[\\/][\w.~-]+)+|(?:f\/)?\d+(?:[.:：]\d+)*|[a-zA-Z_]+(?:['’-][a-zA-Z_]+)*|\s+|./gsu;
  return Array.from(text.matchAll(pattern), match => ({ text: match[0], offset: match.index }));
}

// 有界 Myers 搜索。每层保存前沿以恢复匹配位置，预算用尽时交给粗粒度对照。
function promptTokenMatches(before, after) {
  if (before.length + after.length > 20000) return null;
  const trace = [];
  let frontier = new Map([[1, 0]]), comparisons = 0;
  for (let distance = 0; distance <= 64; distance++) {
    trace.push(frontier);
    const next = new Map();
    for (let diagonal = -distance; diagonal <= distance; diagonal += 2) {
      const down = frontier.get(diagonal + 1) ?? -1;
      const right = frontier.get(diagonal - 1) ?? -1;
      let x = down > right ? down : right + 1;
      let y = x - diagonal;
      while (x < before.length && y < after.length && before[x].text === after[y].text) {
        if (++comparisons > 100000) return null;
        x++; y++;
      }
      if (x === before.length && y === after.length) {
        const matches = [];
        for (let step = distance; step >= 0; step--) {
          const previous = trace[step];
          const k = x - y;
          const previousK = (previous.get(k + 1) ?? -1) > (previous.get(k - 1) ?? -1) ? k + 1 : k - 1;
          const previousX = previous.get(previousK);
          const previousY = step ? previousX - previousK : 0;
          while (x > previousX && y > previousY) matches.push([--x, --y]);
          x = previousX; y = previousY;
        }
        return matches.reverse();
      }
      next.set(diagonal, x);
    }
    frontier = next;
  }
  return null;
}

export function promptRatioPattern() { return /\d+\s*[:：]\s*\d+/g; }

export function shiftPromptSuggestion(range, after, shift) {
  if (!range || range.start === null || range.start < after || !shift) return range;
  return { ...range, start: range.start + shift, end: range.end + shift };
}

export function trackPromptSuggestion(range, previous, next) {
  if (!range || range.start === null || previous === next) return range;
  let start = 0, oldEnd = previous.length, newEnd = next.length;
  while (start < oldEnd && start < newEnd && previous[start] === next[start]) start++;
  while (oldEnd > start && newEnd > start && previous[oldEnd - 1] === next[newEnd - 1]) { oldEnd--; newEnd--; }
  if (start >= range.end) return range;
  if (oldEnd <= range.start) return shiftPromptSuggestion(range, oldEnd, next.length - previous.length);
  if (start <= range.start && oldEnd >= range.end && start === newEnd) return null;
  return { ...range, start: null, end: null };
}

function promptConstraintSpans(text) {
  const patterns = [
    ['比例', promptRatioPattern()],
    ['数字或数量', /(?:f\/)?\d+(?:\.\d+)?(?:%|秒|分钟|厘米|毫米|像素|px|p\b|s\b)?|[零〇一二两三四五六七八九十百千]+(?=[个朵只条张位名棵盏辆枚扇双组次点秒])/gi],
    ['方位', /左侧|右侧|左边|右边|左上|左下|右上|右下|上方|下方|前方|后方|左|右|居中|前景|背景|\b(?:left|right|top|bottom|center|foreground|background)\b/gi],
    ['否定措辞', /不要|不得|禁止|避免|不含|无|\b(?:no|not|without|avoid|never|don['’]t)\b/gi]
  ];
  return patterns.flatMap(([label, pattern]) => Array.from(text.matchAll(pattern), match => ({
    label, start: match.index, end: match.index + match[0].length
  })));
}

export function promptChanges(original, edited, assembly) {
  if (original === edited) return { changes: [], coarse: false };
  const prefixText = assembly?.prefix ? assembly.prefix + '\n\n' : '';
  const suffixText = assembly?.suffix ? '\n\n' + assembly.suffix : '';
  const prefix = prefixText && edited.startsWith(prefixText) ? prefixText : '';
  const suffix = suffixText && edited.length >= prefix.length + suffixText.length && edited.endsWith(suffixText) ? suffixText : '';
  const body = edited.slice(prefix.length, edited.length - suffix.length);
  const beforeSpans = promptConstraintSpans(original), afterSpans = promptConstraintSpans(body);
  const changes = [];
  function append(aStart, aEnd, bStart, bEnd) {
    const removed = original.slice(aStart, aEnd), added = body.slice(bStart, bEnd);
    if (removed === added) return;
    const labels = new Set();
    for (const [spans, start, end] of [[beforeSpans, aStart, aEnd], [afterSpans, bStart, bEnd]]) {
      for (const span of spans) if (start < end && span.start < end && span.end > start) labels.add(span.label);
    }
    if (labels.has('比例') && /^\d+\s*[:：]\s*\d+$/.test(removed || added)
        && (!removed || !added || /^\d+\s*[:：]\s*\d+$/.test(added))) labels.delete('数字或数量');
    changes.push({ removed, added, start: prefix.length + bStart, end: prefix.length + bEnd,
      context: original.slice(Math.max(0, aStart - 18), aStart),
      following: original.slice(aEnd, aEnd + 18), labels: [...labels] });
  }
  if (prefix) changes.push({ removed: '', added: prefix, start: 0, end: prefix.length, assembly: '程序组装的前缀' });
  let coarse = false;
  if (original !== body) {
    for (const byLine of [false, true]) {
      coarse = byLine;
      const before = promptTokens(original, byLine), after = promptTokens(body, byLine);
      const matches = promptTokenMatches(before, after);
      if (!matches) {
        if (byLine) append(0, original.length, 0, body.length);
        continue;
      }
      // 合并改动之间零碎的汉字或拉丁字母匹配。保留标点分隔，便于独立恢复相邻约束。
      const anchors = matches.filter(([a, b], i) => {
        if (!/^[\p{Script=Han}a-zA-Z]$/u.test(before[a].text)) return true;
        const previous = matches[i - 1], following = matches[i + 1];
        return a === 0 || b === 0 || a === before.length - 1 || b === after.length - 1
          || (previous?.[0] === a - 1 && previous[1] === b - 1)
          || (following?.[0] === a + 1 && following[1] === b + 1);
      });
      let aIndex = 0, bIndex = 0;
      for (const [a, b] of [...anchors, [before.length, after.length]]) {
        if (a !== aIndex || b !== bIndex) append(before[aIndex]?.offset ?? original.length,
          before[a]?.offset ?? original.length, after[bIndex]?.offset ?? body.length, after[b]?.offset ?? body.length);
        aIndex = a + 1; bIndex = b + 1;
      }
      break;
    }
  }
  if (suffix) changes.push({ removed: '', added: suffix, start: edited.length - suffix.length, end: edited.length, assembly: '程序组装的后缀' });
  return { changes, coarse };
}

export function formatPromptChangeText(text, assembly) {
  if (!text) return '';
  if (assembly === '程序组装的前缀' && text.endsWith('\n\n')) return text.slice(0, -2);
  if (assembly === '程序组装的后缀' && text.startsWith('\n\n')) return text.slice(2);
  if (/^[ \t\r\n]+$/.test(text)) {
    const breaks = text.match(/\r\n|\r|\n/g);
    if (breaks) return breaks.length >= 2 ? '↵↵ 分段换行' : '↵ 换行';
    return text.includes('\t') ? '空白' : '空格';
  }
  const leading = text.match(/^[ \t]*(?:\r\n|\r|\n)[ \t\r\n]*/);
  if (leading) {
    const count = (leading[0].match(/\r\n|\r|\n/g) || []).length;
    return '↵'.repeat(Math.min(count, 2)) + ' ' + text.slice(leading[0].length);
  }
  return text;
}
