import { promptChanges, formatPromptChangeText } from '../prompt-changes.js';
import { formatPromptBody, joinPromptParts } from '../prompt-local-format.js';

const $ = selector => document.querySelector(selector);
function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

/** Edits a draft in the browser. The caller supplies only the draft identity and apply callback. */
export function createPromptEditor({ prompt, draftIdentity, applied }) {
  const opener = $('#prompt-editor-open'), dialog = $('#prompt-editor-dialog');
  const prefix = $('#prompt-editor-prefix'), suffix = $('#prompt-editor-suffix');
  const preview = $('#prompt-editor-preview'), original = $('#prompt-editor-original');
  const review = $('#prompt-editor-changes'), apply = $('#prompt-editor-apply'), note = $('#prompt-editor-note');
  let snapshot, assembly, prepared = false;

  function current() {
    return dialog.open && snapshot && draftIdentity() === snapshot.identity && prompt.value === snapshot.text;
  }
  function feedback(text, error = false) {
    note.textContent = text;
    note.classList.toggle('error', error);
  }
  function clear() {
    snapshot = assembly = undefined;
    prepared = false;
    prefix.value = suffix.value = preview.value = original.value = '';
    $('#prompt-editor-rules').open = $('#prompt-editor-source').open = false;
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
  }
  function render() {
    const text = preview.value;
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
        preview.value = text.slice(0, change.start) + change.removed + text.slice(change.end);
        render();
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
    const left = prefix.value.trim() ? prefix.value : '';
    const right = suffix.value.trim() ? suffix.value : '';
    const base = joinPromptParts(left, snapshot.text, right);
    if (base.length > prompt.maxLength) {
      prepared = false;
      apply.disabled = true;
      feedback('组装后超过 ' + prompt.maxLength + ' 字符，请缩短原稿或前后缀。', true);
      return;
    }
    const available = prompt.maxLength - (base.length - snapshot.text.length);
    const body = format ? formatPromptBody(snapshot.text, available).body : snapshot.text;
    assembly = { prefix: left, suffix: right };
    preview.value = joinPromptParts(left, body, right);
    prepared = true;
    render();
    feedback(format && body === snapshot.text ? '已保留原文。' : '已更新预览。');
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
  dialog.addEventListener('close', () => { if (!dialog.open) clear(); });
  $('#prompt-editor-format').addEventListener('click', () => compose(true));
  $('#prompt-editor-assemble').addEventListener('click', () => compose(false));
  for (const rule of [prefix, suffix]) rule.addEventListener('input', () => {
    prepared = false;
    apply.disabled = true;
    for (const button of review.querySelectorAll('button')) button.disabled = true;
    feedback('请先生成包含这些前后缀的预览。');
  });
  preview.addEventListener('input', () => {
    if (!current()) { close(); return; }
    render();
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
