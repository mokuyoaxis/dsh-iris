import { promptChanges, formatPromptChangeText, promptRatioPattern, shiftPromptSuggestion, trackPromptSuggestion } from '../prompt-changes.js';
import { formatPromptBody, joinPromptParts } from '../prompt-local-format.js';

const $ = selector => document.querySelector(selector);
function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function promptRatioConflict(text, size) {
  const form = /^(\d{1,5})\s*[xX×*]\s*(\d{1,5})$/.exec(size.trim());
  if (!form || !Number(form[1]) || !Number(form[2])) return false;
  const ratios = [...text.matchAll(promptRatioPattern())].filter(match =>
    /(?:画幅|宽高比|长宽比|比例|aspect\s+ratio|--ar)\s*[:：]?\s*$/i.test(text.slice(Math.max(0, match.index - 24), match.index))
  );
  if (ratios.length !== 1) return false;
  const [width, height] = ratios[0][0].split(/[:：]/).map(Number);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return false;
  const promptRatio = width / height, formRatio = Number(form[1]) / Number(form[2]);
  return Math.abs(promptRatio - formRatio) / Math.max(promptRatio, formRatio) > 0.04;
}

export function createPromptEditor({ prompt, draftIdentity, textCapability, optimize, size, applied }) {
  const opener = $('#prompt-editor-open'), dialog = $('#prompt-editor-dialog');
  const prefix = $('#prompt-editor-prefix'), suffix = $('#prompt-editor-suffix');
  const preview = $('#prompt-editor-preview'), original = $('#prompt-editor-original');
  const review = $('#prompt-editor-changes'), apply = $('#prompt-editor-apply'), note = $('#prompt-editor-note');
  const modelActions = $('#prompt-editor-model-actions'), modelNote = $('#prompt-editor-model-note');
  const rewrite = $('#prompt-editor-rewrite'), suggest = $('#prompt-editor-suggest'), cancel = $('#prompt-editor-cancel');
  const rewriteRule = $('#prompt-editor-rewrite-rule'), ratio = $('#prompt-editor-ratio'), cards = $('#prompt-editor-suggestions');
  let snapshot, assembly, prepared = false, revision = 0, pending, suggestions, direction, renderedPreview;
  const adopted = new Map();

  function trackSuggestions(before, after) {
    direction = trackPromptSuggestion(direction, before, after) || undefined;
    for (const [key, range] of adopted) {
      const tracked = trackPromptSuggestion(range, before, after);
      if (tracked) adopted.set(key, tracked);
      else adopted.delete(key);
    }
  }

  function current() {
    return dialog.open && snapshot && draftIdentity() === snapshot.identity && prompt.value === snapshot.text;
  }
  function feedback(text, error = false) {
    note.textContent = text;
    note.classList.toggle('error', error);
  }
  function modelControls() {
    const capability = textCapability();
    modelActions.hidden = !capability?.enabled;
    const ready = ['ready', 'none'].includes(capability?.credentialStatus);
    rewrite.disabled = suggest.disabled = !ready || Boolean(pending);
    cancel.hidden = !pending;
    modelNote.textContent = capability ? capability.model + (ready
      ? ' · 调用模型可能产生费用' : ' · 文本模型凭据未就绪') : '';
  }
  function cancelRequest() {
    pending?.controller.abort();
    pending = undefined;
    modelControls();
  }
  function clearCards() {
    suggestions = undefined;
    adopted.clear();
    cards.replaceChildren();
    cards.hidden = true;
  }
  function clear() {
    cancelRequest();
    clearCards();
    direction = undefined;
    snapshot = assembly = undefined;
    prepared = false;
    prefix.value = suffix.value = preview.value = original.value = rewriteRule.value = '';
    $('#prompt-editor-rules').open = $('#prompt-editor-source').open = $('#prompt-editor-rewrite-rules').open = false;
    ratio.hidden = true;
    review.replaceChildren();
    apply.disabled = true;
    feedback('');
  }
  function close() {
    if (dialog.open) dialog.close();
    clear();
  }
  function sync() {
    opener.hidden = draftIdentity() === null;
    opener.disabled = opener.hidden || !prompt.value.trim();
    if (dialog.open && !current()) close();
    if (dialog.open) renderRatio();
  }
  function renderRatio() {
    const conflict = promptRatioConflict(preview.value, size());
    ratio.hidden = !conflict;
    ratio.textContent = conflict ? '请核对预览里的比例与表单所选尺寸。生成时使用表单尺寸。' : '';
  }
  function render() {
    const text = preview.value;
    renderedPreview = text;
    renderRatio();
    apply.disabled = !prepared || !text.trim() || text.length > prompt.maxLength;
    const { changes, coarse } = promptChanges(snapshot.text, text, assembly);
    const fragment = document.createDocumentFragment();
    fragment.append(element('p', changes.length ? '改动 · ' + changes.length + ' 处' : '与原稿相同', 'field-note'));
    if (coarse) fragment.append(element('p', '这次改动较多，按较大的区段显示。', 'field-note'));
    changes.forEach((change, index) => {
      const row = element('div', '', 'prompt-editor-change');
      if (change.assembly) row.append(element('p', change.assembly, 'field-note'));
      if (change.labels?.length) row.append(element('p', '请核对' + change.labels.join('、'), 'field-note'));
      const content = element('div', '', 'prompt-editor-change-text');
      if (change.context) content.append(element('span', change.context, 'muted'));
      if (change.removed) content.append(element('del', formatPromptChangeText(change.removed, change.assembly)));
      if (change.added) content.append(element('ins', formatPromptChangeText(change.added, change.assembly)));
      if (change.following) content.append(element('span', change.following, 'muted'));
      const restore = element('button', '恢复此处原文', 'quiet');
      restore.type = 'button';
      restore.disabled = !prepared;
      restore.setAttribute('aria-label', '恢复第 ' + (index + 1) + ' 处原文');
      restore.addEventListener('click', () => {
        if (!current() || !prepared || preview.value !== text) return;
        revision++;
        preview.value = text.slice(0, change.start) + change.removed + text.slice(change.end);
        trackSuggestions(text, preview.value);
        render();
        if (suggestions) renderCards();
        feedback('已恢复这一处，请核对预览。');
        (review.querySelectorAll('button')[index] || apply).focus();
      });
      row.append(content, restore);
      fragment.append(row);
    });
    review.replaceChildren(fragment);
  }
  function compose(format) {
    if (!current()) { close(); return; }
    revision++;
    const left = prefix.value.trim() ? prefix.value : '';
    const right = suffix.value.trim() ? suffix.value : '';
    const base = joinPromptParts(left, snapshot.text, right);
    if (base.length > prompt.maxLength) {
      prepared = false;
      apply.disabled = true;
      if (suggestions) renderCards();
      feedback('组装后超过 ' + prompt.maxLength + ' 字符，请缩短原稿或前后缀。', true);
      return;
    }
    const available = prompt.maxLength - (base.length - snapshot.text.length);
    const body = format ? formatPromptBody(snapshot.text, available).body : snapshot.text;
    direction = undefined;
    adopted.clear();
    assembly = { prefix: left, suffix: right };
    preview.value = joinPromptParts(left, body, right);
    prepared = true;
    render();
    if (suggestions) renderCards();
    feedback(format && body === snapshot.text ? '已保留原文。' : '已更新预览。');
  }

  function adopt(item) {
    if (!current() || !prepared) return;
    const before = preview.value;
    let next, start;
    if (item.kind === 'direction' && direction) {
      start = direction.start;
      if (start === null) {
        feedback('预览中的方向已修改，请先手工处理该段。', true);
        return;
      }
      next = before.slice(0, start) + item.text + before.slice(direction.end);
    } else {
      next = joinPromptParts('', before, item.text);
      start = next.length - item.text.length;
    }
    if (next.length > prompt.maxLength) {
      feedback('加入建议后超过草稿长度上限，请先缩短预览。', true);
      return;
    }
    revision++;
    if (item.kind === 'direction') {
      if (direction) {
        const delta = next.length - before.length;
        for (const [key, range] of adopted) adopted.set(key, shiftPromptSuggestion(range, direction.end, delta));
      }
      direction = { text: item.text, start, end: start + item.text.length };
    } else adopted.set(item.text, { text: item.text, start, end: start + item.text.length });
    preview.value = next;
    render();
    renderCards();
    feedback('已将建议加入预览。');
    preview.focus();
  }

  function renderCards() {
    const fragment = document.createDocumentFragment();
    const changedDirection = direction?.start === null;
    if (changedDirection) {
      const row = element('div', '', 'prompt-editor-change');
      const release = element('button', '解除方向关联', 'quiet');
      release.type = 'button';
      release.addEventListener('click', () => {
        if (!current()) return;
        direction = undefined;
        renderCards();
        feedback('已解除原方向关联，预览文字保留。');
      });
      row.append(element('p', '预览中的方向已手动修改。处理该段后可解除关联，再选择新方向。', 'field-note'), release);
      fragment.append(row);
    }
    for (const item of suggestions.suggestions) {
      const row = element('div', '', 'prompt-editor-change');
      const isDirection = item.kind === 'direction';
      const detail = isDirection ? undefined : adopted.get(item.text);
      const changedDetail = detail?.start === null;
      const selected = isDirection ? !changedDirection && direction?.text === item.text : Boolean(detail);
      row.append(element('strong', item.label), element('p', item.text));
      if (item.effect) row.append(element('p', item.effect, 'field-note'));
      if (changedDetail) {
        const release = element('button', '解除细节关联', 'quiet');
        release.type = 'button';
        release.addEventListener('click', () => {
          if (!current()) return;
          adopted.delete(item.text);
          renderCards();
          feedback('已解除此细节关联，预览文字保留。');
        });
        row.append(element('p', '已手动修改', 'field-note'), release);
      } else {
        const label = selected ? '已加入预览' : isDirection && direction && !changedDirection ? '切换到此方向' : '加入预览';
        const button = element('button', label, 'quiet');
        button.type = 'button';
        button.disabled = selected || !prepared || (isDirection && changedDirection);
        button.addEventListener('click', () => adopt(item));
        row.append(button);
      }
      fragment.append(row);
    }
    if (suggestions.questions.length) {
      const questions = element('ul', '');
      for (const question of suggestions.questions) questions.append(element('li', question));
      fragment.append(element('strong', '待核对问题'), questions);
    }
    cards.replaceChildren(fragment);
    cards.hidden = !cards.childElementCount;
  }

  async function request(editing) {
    if (!current() || pending || rewrite.disabled) return;
    const operation = { controller: new AbortController(), revision };
    const rules = [
      { id: 'rewrite', label: '本次改写规则', kind: 'optimization', text: rewriteRule.value },
      { id: 'prefix', label: '前缀', kind: 'output', text: prefix.value, position: 'prefix' },
      { id: 'suffix', label: '后缀', kind: 'output', text: suffix.value, position: 'suffix' }
    ].filter(rule => rule.text.trim());
    pending = operation;
    modelControls();
    feedback('等候文本模型返回…');
    try {
      const result = await optimize({ text: snapshot.text, editing, ...(editing === 'rewrite' && { rules }) }, operation.controller.signal);
      if (pending !== operation || !current()) return;
      if (operation.revision !== revision) {
        feedback('等待期间预览或规则已有变化，已保留当前编辑。');
        return;
      }
      if (editing === 'rewrite') {
        if (result.optimized.length > prompt.maxLength) {
          feedback('改写结果超过草稿长度上限，已保留现有预览。', true);
          return;
        }
        clearCards();
        direction = undefined;
        assembly = result.assembly;
        preview.value = result.optimized;
        prepared = true;
        render();
        feedback('已生成改写预览，请核对改动。');
      } else {
        suggestions = result;
        renderCards();
        feedback(cards.hidden ? '模型没有补充建议。' : prepared ? '可选择建议加入预览。' : '请先组装前后缀，再选择建议。');
      }
    } catch (error) {
      if (pending === operation && current()) feedback(error.message, true);
    } finally {
      if (pending === operation) {
        pending = undefined;
        modelControls();
      }
    }
  }

  opener.addEventListener('click', () => {
    const identity = draftIdentity();
    if (identity === null || !prompt.value.trim() || dialog.open) return;
    clear();
    snapshot = { identity, text: prompt.value };
    original.value = preview.value = snapshot.text;
    preview.maxLength = prompt.maxLength;
    dialog.showModal();
    compose(true);
  });
  $('#prompt-editor-close').addEventListener('click', close);
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.addEventListener('close', () => { if (!dialog.open) clear(); });
  $('#prompt-editor-format').addEventListener('click', () => compose(true));
  $('#prompt-editor-assemble').addEventListener('click', () => compose(false));
  rewrite.addEventListener('click', () => void request('rewrite'));
  suggest.addEventListener('click', () => void request('suggestions'));
  cancel.addEventListener('click', () => { cancelRequest(); feedback('已取消请求，现有预览保留。'); });
  rewriteRule.addEventListener('input', () => { revision++; });
  for (const rule of [prefix, suffix]) rule.addEventListener('input', () => {
    revision++;
    prepared = false;
    apply.disabled = true;
    for (const button of review.querySelectorAll('button')) button.disabled = true;
    if (suggestions) renderCards();
    feedback('请先生成包含这些前后缀的预览。');
  });
  preview.addEventListener('input', () => {
    if (!current()) { close(); return; }
    revision++;
    trackSuggestions(renderedPreview, preview.value);
    render();
    if (suggestions) renderCards();
    if (prepared) feedback('');
  });
  apply.addEventListener('click', () => {
    if (!current()) { close(); return; }
    const text = preview.value;
    if (!prepared || !text.trim() || text.length > prompt.maxLength) return;
    close();
    prompt.value = text;
    prompt.dispatchEvent(new Event('input', { bubbles: true }));
    applied();
  });
  return { sync };
}
